import AVFoundation
import Foundation
import Speech

/// Transcribes 16 kHz mono Float32 PCM captured by `KeyboardMicrophone` using Dovo Studio's
/// existing dictation stack:
/// 1. Paired Dovo Studio computer (`POST /api/dictation/transcribe` with raw 16 kHz Int16LE PCM)
///    when configured in Dovo Studio's Speech settings and reachable over direct HTTP(S).
/// 2. On-device Apple Speech (`SpeechTranscriber` + `SpeechAnalyzer` on iOS 26+, with
///    `SFSpeechRecognizer` + `SFSpeechAudioBufferRecognitionRequest` fallback) when "This phone"
///    is selected or the paired computer isn't reachable directly.
actor KeyboardLocalSpeechTranscriber {
  enum TranscriberError: LocalizedError {
    case bufferCreationFailed
    case formatConversionFailed
    case speechUnavailable(String)

    var errorDescription: String? {
      switch self {
      case .bufferCreationFailed:
        return "Could not prepare audio buffer for speech recognition."
      case .formatConversionFailed:
        return "Could not convert audio for Apple Speech."
      case .speechUnavailable(let detail):
        return detail
      }
    }
  }

  func transcribe(samples: [Float], localeIdentifier: String) async throws -> String {
    guard samples.count >= 3_200 else { return "" }

    #if compiler(>=6.2)
    if #available(iOS 26.0, *) {
      if let text = try await transcribeWithSpeechAnalyzer(samples: samples, localeIdentifier: localeIdentifier) {
        return text
      }
    }
    #endif

    return try await transcribeWithLegacySpeechRecognizer(samples: samples, localeIdentifier: localeIdentifier)
  }

  #if compiler(>=6.2)
  @available(iOS 26.0, *)
  private func transcribeWithSpeechAnalyzer(samples: [Float], localeIdentifier: String) async throws -> String? {
    guard SpeechTranscriber.isAvailable else { return nil }
    guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: localeIdentifier)) else {
      return nil
    }
    let module = SpeechTranscriber(locale: locale, preset: .transcription)
    try await AssetInventory.reserve(locale: locale)
    if let request = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
      try await request.downloadAndInstall()
    }
    let analyzer = SpeechAnalyzer(modules: [module])
    let resultsTask = Task {
      var text = ""
      for try await result in module.results {
        text += String(result.text.characters)
      }
      return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    do {
      let buffer = try Self.makePCMBuffer(samples: samples)
      guard
        let targetFormat = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]),
        let converter = AVAudioConverter(from: buffer.format, to: targetFormat),
        let converted = AVAudioPCMBuffer(
          pcmFormat: targetFormat,
          frameCapacity: AVAudioFrameCount(
            ceil(Double(samples.count) * targetFormat.sampleRate / buffer.format.sampleRate)
          ) + 256
        )
      else {
        throw TranscriberError.formatConversionFailed
      }
      var provided = false
      var conversionError: NSError?
      let status = converter.convert(to: converted, error: &conversionError) { _, outStatus in
        if provided {
          outStatus.pointee = .endOfStream
          return nil
        }
        provided = true
        outStatus.pointee = .haveData
        return buffer
      }
      if let conversionError { throw conversionError }
      guard status != .error, converted.frameLength > 0 else {
        throw TranscriberError.formatConversionFailed
      }
      let (input, continuation) = AsyncStream<AnalyzerInput>.makeStream()
      continuation.yield(AnalyzerInput(buffer: converted))
      continuation.finish()
      try await analyzer.start(inputSequence: input)
      try await analyzer.finalizeAndFinishThroughEndOfInput()
      return try await resultsTask.value
    } catch {
      resultsTask.cancel()
      await analyzer.cancelAndFinishNow()
      throw error
    }
  }
  #endif

  private func transcribeWithLegacySpeechRecognizer(
    samples: [Float],
    localeIdentifier: String
  ) async throws -> String {
    let authStatus = await requestSpeechAuthorization()
    guard authStatus == .authorized else {
      throw TranscriberError.speechUnavailable(
        "Allow Speech Recognition for Dovo Studio in iOS Settings."
      )
    }
    guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeIdentifier))
      ?? SFSpeechRecognizer(),
      recognizer.isAvailable
    else {
      throw TranscriberError.speechUnavailable("Apple Speech is unavailable for \(localeIdentifier).")
    }

    let buffer = try Self.makePCMBuffer(samples: samples)
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = false
    request.addsPunctuation = true
    if recognizer.supportsOnDeviceRecognition {
      request.requiresOnDeviceRecognition = true
    }

    return try await withCheckedThrowingContinuation { continuation in
      var settled = false
      var latestText = ""
      var recognitionTask: SFSpeechRecognitionTask?
      recognitionTask = recognizer.recognitionTask(with: request) { result, error in
        if let result {
          latestText = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
          if result.isFinal && !settled {
            settled = true
            recognitionTask = nil
            continuation.resume(returning: latestText)
          }
          return
        }
        if let error, !settled {
          settled = true
          recognitionTask = nil
          if !latestText.isEmpty {
            continuation.resume(returning: latestText)
          } else {
            continuation.resume(throwing: error)
          }
        }
      }
      request.append(buffer)
      request.endAudio()
      // Safety timeout so the extension never hangs waiting on a quiet audio clip.
      DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + 15) {
        if !settled {
          settled = true
          recognitionTask?.cancel()
          recognitionTask = nil
          continuation.resume(returning: latestText)
        }
      }
    }
  }

  private func requestSpeechAuthorization() async -> SFSpeechRecognizerAuthorizationStatus {
    let current = SFSpeechRecognizer.authorizationStatus()
    if current != .notDetermined { return current }
    return await withCheckedContinuation { continuation in
      SFSpeechRecognizer.requestAuthorization { status in
        continuation.resume(returning: status)
      }
    }
  }

  private static func makePCMBuffer(samples: [Float]) throws -> AVAudioPCMBuffer {
    guard
      let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1),
      let buffer = AVAudioPCMBuffer(
        pcmFormat: format,
        frameCapacity: AVAudioFrameCount(samples.count)
      ),
      let channel = buffer.floatChannelData?.pointee
    else {
      throw TranscriberError.bufferCreationFailed
    }
    buffer.frameLength = AVAudioFrameCount(samples.count)
    samples.withUnsafeBufferPointer { source in
      if let base = source.baseAddress {
        channel.update(from: base, count: source.count)
      }
    }
    return buffer
  }
}
