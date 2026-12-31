import AVFoundation
import CryptoKit
import ExpoModulesCore
import Foundation

struct TinyAsrPackRecord: Record {
  @Field var id: String = ""
  @Field var filename: String = ""
  @Field var url: String = ""
  @Field var sha256: String = ""
  @Field var bytes: Double = 0
}

struct TinyAsrStartOptions: Record {
  @Field var lang: String? = nil
  @Field var allowedLanguages: [String]? = nil
  @Field var iosVoiceProcessingEnabled: Bool? = nil
}

private final class TinyAsrDownloadDelegate: NSObject, URLSessionDownloadDelegate {
  private let lock = NSLock()
  private let onProgress: (Int64) -> Void
  private var continuation: CheckedContinuation<URL, Error>?
  private var destinationDir: URL
  private var savedTempUrl: URL?

  init(destinationDir: URL, onProgress: @escaping (Int64) -> Void) {
    self.destinationDir = destinationDir
    self.onProgress = onProgress
  }

  func download(from url: URL, using session: URLSession) async throws -> URL {
    return try await withCheckedThrowingContinuation { continuation in
      self.lock.lock()
      self.continuation = continuation
      self.lock.unlock()
      let task = session.downloadTask(with: url)
      task.resume()
    }
  }

  private func finish(with result: Result<URL, Error>) {
    lock.lock()
    let cont = continuation
    continuation = nil
    lock.unlock()
    cont?.resume(with: result)
  }

  func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didWriteData bytesWritten: Int64,
    totalBytesWritten: Int64,
    totalBytesExpectedToWrite: Int64
  ) {
    onProgress(totalBytesWritten)
  }

  func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didFinishDownloadingTo location: URL
  ) {
    if let http = downloadTask.response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
      finish(with: .failure(NSError(domain: "DovoTinyAsr", code: http.statusCode, userInfo: [
        NSLocalizedDescriptionKey: "Language pack download failed (HTTP \(http.statusCode))."
      ])))
      return
    }
    let copied = destinationDir.appendingPathComponent(".dl-\(UUID().uuidString).gz.tmp")
    do {
      if FileManager.default.fileExists(atPath: copied.path) {
        try FileManager.default.removeItem(at: copied)
      }
      try FileManager.default.moveItem(at: location, to: copied)
      savedTempUrl = copied
      finish(with: .success(copied))
    } catch {
      finish(with: .failure(error))
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if let error = error {
      finish(with: .failure(error))
    } else if savedTempUrl == nil {
      finish(with: .failure(NSError(domain: "DovoTinyAsr", code: -1, userInfo: [
        NSLocalizedDescriptionKey: "Download ended without saving file."
      ])))
    }
  }
}

public class DovoTinyAsrModule: Module {
  private let engineQueue = DispatchQueue(label: "com.dovo.tinyasr.engine", qos: .userInitiated)
  private let stateLock = NSLock()

  private var state: String = "inactive"
  private var canceled: Bool = false
  private var audioEngine: AVAudioEngine?
  private var interruptionObserver: NSObjectProtocol?
  private var lastVolumeEmitTime: TimeInterval = 0
  private var pendingSamples: [Int16] = []

  #if DOVO_TINYASR_ENABLED
  private var asrSession: OpaquePointer?
  #endif

  private let downloadLock = NSLock()
  private var isDownloading: Bool = false
  private var downloadedBytes: Int64 = 0
  private var downloadTotalBytes: Int64 = 0
  private var downloadCanceled: Bool = false
  private var activeDownloadSession: URLSession?

  public func definition() -> ModuleDefinition {
    Name("DovoTinyAsr")

    Events("start", "result", "error", "audioend", "end", "volumechange", "downloadProgress")

    Function("isAvailable") { () -> Bool in
      return self.engineReady()
    }

    AsyncFunction("getStateAsync") { () -> String in
      return self.currentState()
    }

    AsyncFunction("getStatusAsync") { () -> [String: Any] in
      return self.buildStatus()
    }

    AsyncFunction("requestPermissionsAsync") { (promise: Promise) in
      AVAudioSession.sharedInstance().requestRecordPermission { granted in
        promise.resolve([
          "granted": granted,
          "restricted": false,
        ])
      }
    }

    AsyncFunction("downloadPacksAsync") { (packs: [TinyAsrPackRecord], promise: Promise) in
      Task {
        do {
          let result = try await self.downloadPacks(packs)
          promise.resolve(result)
        } catch {
          promise.reject("ERR_TINYASR_DOWNLOAD", error.localizedDescription)
        }
      }
    }

    Function("cancelDownload") {
      self.downloadLock.lock()
      self.downloadCanceled = true
      let session = self.activeDownloadSession
      self.downloadLock.unlock()
      session?.invalidateAndCancel()
    }

    Function("start") { (options: TinyAsrStartOptions) in
      self.startRecognition(options: options)
    }

    Function("stop") {
      self.stopRecognition()
    }

    Function("abort") {
      self.abortRecognition()
    }

    OnDestroy {
      self.abortRecognition()
    }
  }

  private func bundledModelsDir() -> URL? {
    let moduleBundle = Bundle(for: DovoTinyAsrModule.self)
    if let resourceUrl = moduleBundle.url(forResource: "DovoTinyAsrModels", withExtension: "bundle"),
       let modelsBundle = Bundle(url: resourceUrl),
       let resourcePath = modelsBundle.resourceURL {
      return resourcePath
    }
    if let mainResourceUrl = Bundle.main.url(forResource: "DovoTinyAsrModels", withExtension: "bundle"),
       let modelsBundle = Bundle(url: mainResourceUrl),
       let resourcePath = modelsBundle.resourceURL {
      return resourcePath
    }
    return nil
  }

  private func userModelsDir() -> URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    let dir = base.appendingPathComponent("dovo-tinyasr", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  private func engineReady() -> Bool {
    #if DOVO_TINYASR_ENABLED
    guard let bundled = bundledModelsDir() else { return false }
    let vad = bundled.appendingPathComponent("silero_vad.onnx")
    let starter = bundled.appendingPathComponent("en-es-it-pt.tzf")
    return FileManager.default.fileExists(atPath: vad.path)
      && FileManager.default.fileExists(atPath: starter.path)
    #else
    return false
    #endif
  }

  private func installedPackIds() -> [String] {
    var packs = Set<String>()
    let dirs = [bundledModelsDir(), userModelsDir()].compactMap { $0 }
    for dir in dirs {
      guard let files = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else {
        continue
      }
      for name in files where name.hasSuffix(".tzf") {
        let stem = String(name.dropLast(4))
        if !stem.isEmpty {
          packs.insert(stem)
        }
      }
    }
    return packs.sorted()
  }

  private func buildStatus() -> [String: Any] {
    downloadLock.lock()
    let downloading = isDownloading
    let downloaded = downloadedBytes
    let total = downloadTotalBytes
    downloadLock.unlock()

    let ready = engineReady()
    let packs = installedPackIds()
    return [
      "engine": ready,
      "model": ready && !packs.isEmpty,
      "installedTinyAsrPacks": packs,
      "downloading": downloading,
      "downloaded": downloaded,
      "downloadTotalBytes": total,
    ]
  }

  private func currentState() -> String {
    stateLock.lock()
    defer { stateLock.unlock() }
    return state
  }

  private func setState(_ next: String) {
    stateLock.lock()
    state = next
    stateLock.unlock()
  }

  private func sha256Hex(fileAt url: URL) throws -> String {
    let reader = try FileHandle(forReadingFrom: url)
    defer { try? reader.close() }
    var hasher = SHA256()
    while true {
      let chunk = try reader.read(upToCount: 256 * 1024)
      guard let data = chunk, !data.isEmpty else { break }
      hasher.update(data: data)
    }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
  }

  private func downloadPacks(_ packs: [TinyAsrPackRecord]) async throws -> [String: Any] {
    downloadLock.lock()
    if isDownloading {
      downloadLock.unlock()
      throw NSError(domain: "DovoTinyAsr", code: 1, userInfo: [
        NSLocalizedDescriptionKey: "Language pack download already in progress."
      ])
    }
    let installed = Set(installedPackIds())
    let pending = packs.filter { !$0.id.isEmpty && !installed.contains($0.id) }
    let totalBytes = pending.reduce(Int64(0)) { sum, item in
      sum + Int64(max(0, item.bytes))
    }
    isDownloading = true
    downloadedBytes = 0
    downloadTotalBytes = totalBytes
    downloadCanceled = false
    downloadLock.unlock()

    defer {
      downloadLock.lock()
      isDownloading = false
      activeDownloadSession = nil
      downloadLock.unlock()
      sendEvent("downloadProgress", buildStatus())
    }

    sendEvent("downloadProgress", buildStatus())
    let destDir = userModelsDir()
    var completedBase: Int64 = 0

    for item in pending {
      downloadLock.lock()
      let wasCanceled = downloadCanceled
      downloadLock.unlock()
      if wasCanceled {
        throw NSError(domain: "DovoTinyAsr", code: NSURLErrorCancelled, userInfo: [
          NSLocalizedDescriptionKey: "Download cancelled."
        ])
      }

      guard !item.filename.isEmpty,
            !item.sha256.isEmpty,
            item.url.hasPrefix("https://huggingface.co/TelegramMessenger/TinyASR/"),
            let url = URL(string: item.url)
      else {
        throw NSError(domain: "DovoTinyAsr", code: 2, userInfo: [
          NSLocalizedDescriptionKey: "Invalid TinyASR language pack specification."
        ])
      }
      let expectedBytes = Int64(max(0, item.bytes))
      let destPath = destDir.appendingPathComponent(item.filename)
      if FileManager.default.fileExists(atPath: destPath.path) {
        completedBase += expectedBytes
        continue
      }

      let tempOut = destDir.appendingPathComponent(".\(item.filename).\(UUID().uuidString).tmp")
      var tempGz: URL?
      defer {
        if let gz = tempGz {
          try? FileManager.default.removeItem(at: gz)
        }
        try? FileManager.default.removeItem(at: tempOut)
      }

      let progressLock = NSLock()
      var lastEmit: TimeInterval = 0
      let baseForFile = completedBase
      let delegate = TinyAsrDownloadDelegate(destinationDir: destDir) { [weak self] written in
        guard let self = self else { return }
        self.downloadLock.lock()
        self.downloadedBytes = baseForFile + written
        self.downloadLock.unlock()

        let now = Date().timeIntervalSince1970
        progressLock.lock()
        let shouldEmit = now - lastEmit >= 0.15
        if shouldEmit { lastEmit = now }
        progressLock.unlock()
        if shouldEmit {
          self.sendEvent("downloadProgress", self.buildStatus())
        }
      }

      let config = URLSessionConfiguration.default
      config.timeoutIntervalForRequest = 60
      config.timeoutIntervalForResource = 600
      let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
      downloadLock.lock()
      activeDownloadSession = session
      downloadLock.unlock()
      defer { session.finishTasksAndInvalidate() }

      let downloadedUrl = try await delegate.download(from: url, using: session)
      tempGz = downloadedUrl

      downloadLock.lock()
      let stoppedAfterDownload = downloadCanceled
      downloadLock.unlock()
      if stoppedAfterDownload {
        throw NSError(domain: "DovoTinyAsr", code: NSURLErrorCancelled, userInfo: [
          NSLocalizedDescriptionKey: "Download cancelled."
        ])
      }

      let digest = try sha256Hex(fileAt: downloadedUrl)
      if digest != item.sha256 {
        throw NSError(domain: "DovoTinyAsr", code: 3, userInfo: [
          NSLocalizedDescriptionKey: "Language pack integrity check failed for \(item.filename)."
        ])
      }

      let gunzipStatus = downloadedUrl.path.withCString { srcPtr in
        tempOut.path.withCString { dstPtr in
          dovo_tinyasr_gunzip_file(srcPtr, dstPtr)
        }
      }
      if gunzipStatus != 0 {
        throw NSError(domain: "DovoTinyAsr", code: Int(gunzipStatus), userInfo: [
          NSLocalizedDescriptionKey: "Could not decompress language pack \(item.filename)."
        ])
      }

      if FileManager.default.fileExists(atPath: destPath.path) {
        try FileManager.default.removeItem(at: destPath)
      }
      try FileManager.default.moveItem(at: tempOut, to: destPath)

      let attrs = try? FileManager.default.attributesOfItem(atPath: downloadedUrl.path)
      let fileBytes = (attrs?[.size] as? NSNumber)?.int64Value ?? expectedBytes
      completedBase += max(expectedBytes, fileBytes)
      downloadLock.lock()
      downloadedBytes = completedBase
      downloadLock.unlock()
      sendEvent("downloadProgress", buildStatus())
    }

    return buildStatus()
  }

  private func startRecognition(options: TinyAsrStartOptions) {
    #if !DOVO_TINYASR_ENABLED
    sendEvent("error", [
      "error": "service-not-allowed",
      "message": "TinyASR is not bundled in this build."
    ])
    sendEvent("end", [:])
    return
    #else
    guard currentState() == "inactive" else {
      sendEvent("error", [
        "error": "busy",
        "message": "The speech recognizer is busy."
      ])
      return
    }
    guard let bundledDir = bundledModelsDir() else {
      sendEvent("error", [
        "error": "service-not-allowed",
        "message": "Bundled TinyASR models were not found."
      ])
      sendEvent("end", [:])
      return
    }

    stateLock.lock()
    state = "starting"
    canceled = false
    pendingSamples.removeAll(keepingCapacity: true)
    lastVolumeEmitTime = 0
    stateLock.unlock()

    let lang = options.lang ?? "auto"
    let allowed = options.allowedLanguages?.joined(separator: ",") ?? ""
    let voiceProcessing = options.iosVoiceProcessingEnabled ?? false
    let userDir = userModelsDir()

    engineQueue.async { [weak self] in
      guard let self = self else { return }
      var errBuf = [CChar](repeating: 0, count: 512)
      let threads = Int32(max(2, min(4, ProcessInfo.processInfo.activeProcessorCount)))
      let handle = bundledDir.path.withCString { bundledPtr in
        userDir.path.withCString { userPtr in
          lang.withCString { langPtr in
            allowed.withCString { allowedPtr in
              dovo_tinyasr_session_create(
                bundledPtr,
                userPtr,
                langPtr,
                allowedPtr,
                threads,
                &errBuf,
                errBuf.count
              )
            }
          }
        }
      }

      guard let validHandle = handle else {
        let message = String(cString: errBuf)
        self.setState("inactive")
        self.sendEvent("error", [
          "error": "service-not-allowed",
          "message": message.isEmpty ? "Could not start TinyASR." : message
        ])
        self.sendEvent("end", [:])
        return
      }

      self.stateLock.lock()
      if self.canceled {
        self.state = "inactive"
        self.stateLock.unlock()
        dovo_tinyasr_session_destroy(validHandle)
        self.sendEvent("end", [:])
        return
      }
      self.asrSession = validHandle
      self.stateLock.unlock()

      do {
        try self.startAudioCapture(voiceProcessing: voiceProcessing)
        self.setState("recognizing")
        self.sendEvent("start", [:])
      } catch {
        self.cleanupAudio()
        self.stateLock.lock()
        let toFree = self.asrSession
        self.asrSession = nil
        self.state = "inactive"
        self.stateLock.unlock()
        if let toFree = toFree {
          dovo_tinyasr_session_destroy(toFree)
        }
        self.sendEvent("error", [
          "error": "audio-capture",
          "message": error.localizedDescription
        ])
        self.sendEvent("end", [:])
      }
    }
    #endif
  }

  #if DOVO_TINYASR_ENABLED
  private func startAudioCapture(voiceProcessing: Bool) throws {
    let audioSession = AVAudioSession.sharedInstance()
    let mode: AVAudioSession.Mode = voiceProcessing ? .voiceChat : .measurement
    try audioSession.setCategory(
      .playAndRecord,
      mode: mode,
      options: [.allowBluetooth, .defaultToSpeaker, .duckOthers]
    )
    try audioSession.setActive(true, options: .notifyOthersOnDeactivation)

    let engine = AVAudioEngine()
    let inputNode = engine.inputNode
    let inputFormat = inputNode.outputFormat(forBus: 0)
    guard inputFormat.sampleRate > 0, inputFormat.channelCount > 0 else {
      throw NSError(domain: "DovoTinyAsr", code: 10, userInfo: [
        NSLocalizedDescriptionKey: "Microphone input format is unavailable."
      ])
    }

    guard let targetFormat = AVAudioFormat(
      commonFormat: .pcmFormatInt16,
      sampleRate: 16000,
      channels: 1,
      interleaved: true
    ), let converter = AVAudioConverter(from: inputFormat, to: targetFormat) else {
      throw NSError(domain: "DovoTinyAsr", code: 11, userInfo: [
        NSLocalizedDescriptionKey: "Could not create 16 kHz audio converter."
      ])
    }

    let ratio = 16000.0 / inputFormat.sampleRate
    inputNode.installTap(onBus: 0, bufferSize: 2048, format: inputFormat) { [weak self] buffer, _ in
      guard let self = self else { return }
      let frameCapacity = AVAudioFrameCount(max(64, ceil(Double(buffer.frameLength) * ratio) + 64))
      guard let converted = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: frameCapacity) else {
        return
      }
      var error: NSError?
      var supplied = false
      let status = converter.convert(to: converted, error: &error) { _, outStatus in
        if supplied {
          outStatus.pointee = .noDataNow
          return nil
        }
        supplied = true
        outStatus.pointee = .haveData
        return buffer
      }
      guard status != .error, error == nil, converted.frameLength > 0,
            let channelData = converted.int16ChannelData else {
        return
      }
      let count = Int(converted.frameLength)
      let samples = Array(UnsafeBufferPointer(start: channelData[0], count: count))
      self.emitVolume(samples: samples)
      self.enqueueSamples(samples)
    }

    engine.prepare()
    try engine.start()

    let observer = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification,
      object: audioSession,
      queue: nil
    ) { [weak self] notification in
      guard let self = self,
            let typeValue = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            let type = AVAudioSession.InterruptionType(rawValue: typeValue),
            type == .began else { return }
      self.stopRecognition()
    }

    stateLock.lock()
    self.audioEngine = engine
    self.interruptionObserver = observer
    stateLock.unlock()
  }

  private func emitVolume(samples: [Int16]) {
    let now = Date().timeIntervalSince1970
    stateLock.lock()
    if now - lastVolumeEmitTime < 0.08 {
      stateLock.unlock()
      return
    }
    lastVolumeEmitTime = now
    stateLock.unlock()

    var sumSquares: Double = 0
    for s in samples {
      let n = Double(s) / 32768.0
      sumSquares += n * n
    }
    let rms = sqrt(sumSquares / Double(max(1, samples.count)))
    let value = min(10.0, max(0.0, rms * 35.0))
    sendEvent("volumechange", ["value": value])
  }

  private func enqueueSamples(_ samples: [Int16]) {
    engineQueue.async { [weak self] in
      guard let self = self else { return }
      self.stateLock.lock()
      let active = self.state == "recognizing" && !self.canceled
      let handle = self.asrSession
      self.stateLock.unlock()
      guard active, let validHandle = handle else { return }

      self.pendingSamples.append(contentsOf: samples)
      guard self.pendingSamples.count >= 3200 else { return }
      let chunk = self.pendingSamples
      self.pendingSamples.removeAll(keepingCapacity: true)
      self.feedChunk(handle: validHandle, samples: chunk)
    }
  }

  private func feedChunk(handle: OpaquePointer, samples: [Int16]) {
    var outBuf = [CChar](repeating: 0, count: 65536)
    var errBuf = [CChar](repeating: 0, count: 512)
    let written = samples.withUnsafeBufferPointer { ptr -> Int32 in
      guard let base = ptr.baseAddress else { return 0 }
      return dovo_tinyasr_session_feed(
        handle,
        base,
        ptr.count,
        &outBuf,
        outBuf.count,
        &errBuf,
        errBuf.count
      )
    }
    if written > 0 {
      let text = String(cString: outBuf)
      sendEvent("result", [
        "isFinal": false,
        "results": [["transcript": text]],
      ])
    } else if written < 0 {
      let msg = String(cString: errBuf)
      sendEvent("error", [
        "error": "audio-capture",
        "message": msg.isEmpty ? "TinyASR failed while transcribing." : msg,
      ])
      abortRecognition()
    }
  }
  #endif

  private func cleanupAudio() {
    stateLock.lock()
    let engine = self.audioEngine
    self.audioEngine = nil
    let observer = self.interruptionObserver
    self.interruptionObserver = nil
    stateLock.unlock()

    if let observer = observer {
      NotificationCenter.default.removeObserver(observer)
    }
    if let engine = engine {
      engine.inputNode.removeTap(onBus: 0)
      engine.stop()
    }
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func stopRecognition() {
    stateLock.lock()
    if state == "inactive" || state == "stopping" {
      stateLock.unlock()
      return
    }
    state = "stopping"
    stateLock.unlock()

    cleanupAudio()
    sendEvent("audioend", [:])

    #if DOVO_TINYASR_ENABLED
    engineQueue.async { [weak self] in
      guard let self = self else { return }
      self.stateLock.lock()
      let handle = self.asrSession
      self.asrSession = nil
      let wasCanceled = self.canceled
      self.stateLock.unlock()

      if let validHandle = handle {
        if !wasCanceled {
          if !self.pendingSamples.isEmpty {
            let tail = self.pendingSamples
            self.pendingSamples.removeAll()
            self.feedChunk(handle: validHandle, samples: tail)
          }
          var outBuf = [CChar](repeating: 0, count: 65536)
          var errBuf = [CChar](repeating: 0, count: 512)
          let written = dovo_tinyasr_session_finish(
            validHandle,
            &outBuf,
            outBuf.count,
            &errBuf,
            errBuf.count
          )
          if written > 0 {
            let finalText = String(cString: outBuf)
            self.sendEvent("result", [
              "isFinal": true,
              "results": [["transcript": finalText]],
            ])
          } else if written < 0 {
            let msg = String(cString: errBuf)
            self.sendEvent("error", [
              "error": "audio-capture",
              "message": msg.isEmpty ? "TinyASR failed to finalize transcript." : msg,
            ])
          }
        }
        dovo_tinyasr_session_destroy(validHandle)
      }

      self.pendingSamples.removeAll()
      self.setState("inactive")
      self.sendEvent("end", [:])
    }
    #else
    setState("inactive")
    sendEvent("end", [:])
    #endif
  }

  private func abortRecognition() {
    stateLock.lock()
    let wasInactive = state == "inactive"
    canceled = true
    state = "inactive"
    stateLock.unlock()

    cleanupAudio()

    #if DOVO_TINYASR_ENABLED
    engineQueue.async { [weak self] in
      guard let self = self else { return }
      self.stateLock.lock()
      let handle = self.asrSession
      self.asrSession = nil
      self.stateLock.unlock()
      if let validHandle = handle {
        dovo_tinyasr_session_destroy(validHandle)
      }
      self.pendingSamples.removeAll()
      if !wasInactive {
        self.sendEvent("end", [:])
      }
    }
    #else
    if !wasInactive {
      sendEvent("end", [:])
    }
    #endif
  }
}
