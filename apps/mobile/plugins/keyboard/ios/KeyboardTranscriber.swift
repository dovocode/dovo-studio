import AVFoundation
import Foundation
import Speech

/// Transcribes 16 kHz mono Int16 PCM captured by `KeyboardMicrophone` using Dovo Studio's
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

  func transcribe(recording: KeyboardDictationRecording, localeIdentifier: String) async throws -> String {
    guard recording.sampleCount >= 3_200 else { return "" }

    #if compiler(>=6.2)
    if #available(iOS 26.0, *) {
      if let text = try await transcribeWithSpeechAnalyzer(recording: recording, localeIdentifier: localeIdentifier) {
        return text
      }
    }
    #endif

    return try await transcribeWithLegacySpeechRecognizer(recording: recording, localeIdentifier: localeIdentifier)
  }

  #if compiler(>=6.2)
  @available(iOS 26.0, *)
  private func transcribeWithSpeechAnalyzer(recording: KeyboardDictationRecording, localeIdentifier: String) async throws -> String? {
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
      let buffer = try Self.makePCMBuffer(recording: recording)
      guard
        let targetFormat = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]),
        let converter = AVAudioConverter(from: buffer.format, to: targetFormat),
        let converted = AVAudioPCMBuffer(
          pcmFormat: targetFormat,
          frameCapacity: AVAudioFrameCount(
            ceil(Double(recording.sampleCount) * targetFormat.sampleRate / buffer.format.sampleRate)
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
    recording: KeyboardDictationRecording,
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

    let buffer = try Self.makePCMBuffer(recording: recording)
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = false
    request.addsPunctuation = true
    guard recognizer.supportsOnDeviceRecognition else {
      throw TranscriberError.speechUnavailable("On-device speech is unavailable for \(localeIdentifier).")
    }
    request.requiresOnDeviceRecognition = true

    // The callback and timeout can finish concurrently. A stream accepts only the first finish.
    let (results, continuation) = AsyncThrowingStream<String, Error>.makeStream()
    let task = recognizer.recognitionTask(with: request) { result, error in
      if let result {
        continuation.yield(result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines))
        if result.isFinal {
          continuation.finish()
          return
        }
      }
      if let error { continuation.finish(throwing: error) }
    }
    request.append(buffer)
    request.endAudio()
    let timeout = DispatchWorkItem { continuation.finish() }
    DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + 15, execute: timeout)
    defer {
      timeout.cancel()
      task.cancel()
    }
    var latestText = ""
    do {
      for try await text in results { latestText = text }
    } catch {
      if latestText.isEmpty { throw error }
    }
    return latestText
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

  /// Int16 needs half the memory of Float32, and the file is read in chunks.
  private static func makePCMBuffer(recording: KeyboardDictationRecording) throws -> AVAudioPCMBuffer {
    guard
      let format = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true),
      let buffer = AVAudioPCMBuffer(
        pcmFormat: format, frameCapacity: AVAudioFrameCount(recording.sampleCount)),
      let channel = buffer.int16ChannelData?.pointee
    else {
      throw TranscriberError.bufferCreationFailed
    }
    var offset = 0
    try recording.forEachChunk { samples in
      let accepted = min(samples.count, recording.sampleCount - offset)
      samples.withUnsafeBufferPointer { source in
        if let base = source.baseAddress { channel.advanced(by: offset).update(from: base, count: accepted) }
      }
      offset += accepted
    }
    buffer.frameLength = AVAudioFrameCount(offset)
    return buffer
  }
}
