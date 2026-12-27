import Foundation

/// One dictation kept on disk as 16 kHz mono Int16LE PCM. The keyboard extension has about 48 MB,
/// and two minutes of samples, PCM, base64 and JSON in memory took about 22 MB of it.
final class KeyboardDictationRecording: @unchecked Sendable {
  static let sampleRate = 16_000
  static let maxSamples = sampleRate * 120
  /// Longer than one recording and its transcription, so another keyboard process keeps its file.
  static let staleAge: TimeInterval = 5 * 60
  /// A multiple of 3 bytes, so each chunk becomes base64 without padding, and of 2, so it holds
  /// whole samples.
  private static let chunkBytes = 48 * 1024

  static var directory: URL {
    FileManager.default.temporaryDirectory
      .appendingPathComponent("dovo-dictation", isDirectory: true)
  }

  private(set) var sampleCount = 0
  private let pcmFile: URL
  private let bodyFile: URL
  private let writerLock = NSLock()
  private var writer: FileHandle?

  init(directory: URL = KeyboardDictationRecording.directory) throws {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    Self.removeStaleFiles(in: directory)
    let id = UUID().uuidString.lowercased()
    pcmFile = directory.appendingPathComponent("\(id).pcm")
    bodyFile = directory.appendingPathComponent("\(id).json")
    writer = try Self.createFile(pcmFile)
  }

  deinit { discard() }

  var isFull: Bool { sampleCount >= Self.maxSamples }

  func append(_ samples: [Float]) throws {
    writerLock.lock()
    defer { writerLock.unlock() }
    guard let writer else { return }
    let accepted = samples.prefix(Self.maxSamples - sampleCount)
    var pcm = Data(capacity: accepted.count * 2)
    for sample in accepted {
      let clamped = max(-1.0, min(1.0, sample))
      let value = Int16(clamping: Int((clamped * 32767.0).rounded())).littleEndian
      withUnsafeBytes(of: value) { pcm.append(contentsOf: $0) }
    }
    try writer.write(contentsOf: pcm)
    sampleCount += accepted.count
  }

  func finish() throws {
    writerLock.lock()
    defer { writerLock.unlock() }
    try writer?.close()
    writer = nil
  }

  /// Reads the samples in order, one chunk at a time.
  func forEachChunk(_ body: ([Int16]) throws -> Void) throws {
    try forEachDataChunk { data in
      try body(
        data.withUnsafeBytes { bytes in
          bytes.bindMemory(to: Int16.self).map { Int16(littleEndian: $0) }
        })
    }
  }

  /// Writes the JSON that `/api/dictation/transcribe` accepts, without holding the audio in memory.
  func writeTranscriptionBody(id: String, language: String, modelId: String?) throws -> URL {
    var fields = ["id": id, "language": language, "format": "pcm"]
    fields["modelId"] = modelId
    var opening = try JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])
    opening.removeLast()
    opening.append(Data(#","data":""#.utf8))
    let output = try Self.createFile(bodyFile)
    defer { try? output.close() }
    try output.write(contentsOf: opening)
    try forEachDataChunk { try output.write(contentsOf: $0.base64EncodedData()) }
    try output.write(contentsOf: Data(#""}"#.utf8))
    return bodyFile
  }

  /// Safe to call more than once and from any thread: on success, on failure and on cancel.
  func discard() {
    try? finish()
    try? FileManager.default.removeItem(at: pcmFile)
    try? FileManager.default.removeItem(at: bodyFile)
  }

  /// Removes what a terminated keyboard left behind.
  static func removeStaleFiles(
    in directory: URL = KeyboardDictationRecording.directory, now: Date = Date()
  ) {
    let files =
      (try? FileManager.default.contentsOfDirectory(
        at: directory, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
    for file in files {
      let modified = try? file.resourceValues(forKeys: [.contentModificationDateKey])
        .contentModificationDate
      if let modified, now.timeIntervalSince(modified) < staleAge { continue }
      try? FileManager.default.removeItem(at: file)
    }
  }

  private func forEachDataChunk(_ body: (Data) throws -> Void) throws {
    let input = try FileHandle(forReadingFrom: pcmFile)
    defer { try? input.close() }
    var more = true
    while more {
      more = try Self.releasingTemporaries {
        guard let chunk = try input.read(upToCount: Self.chunkBytes), !chunk.isEmpty else {
          return false
        }
        try body(chunk)
        return true
      }
    }
  }

  private static func releasingTemporaries<T>(_ work: () throws -> T) rethrows -> T {
    #if canImport(ObjectiveC)
      return try autoreleasepool(invoking: work)
    #else
      return try work()
    #endif
  }

  private static func createFile(_ url: URL) throws -> FileHandle {
    #if os(iOS)
      let attributes: [FileAttributeKey: Any]? = [
        .protectionKey: FileProtectionType.completeUnlessOpen
      ]
    #else
      let attributes: [FileAttributeKey: Any]? = [.posixPermissions: 0o600]
    #endif
    guard
      FileManager.default.createFile(atPath: url.path, contents: nil, attributes: attributes)
    else { throw CocoaError(.fileWriteUnknown) }
    return try FileHandle(forWritingTo: url)
  }
}

enum KeyboardSpeechLocale {
  /// The locale for on-device speech. A language with a region, such as `en-GB`, keeps its region.
  static func identifier(dictationLanguage: String, keyboardLanguage: String) -> String {
    let language = dictationLanguage.replacingOccurrences(of: "_", with: "-")
    if language.contains("-") { return language }
    switch language.lowercased() {
    case "nl": return "nl-NL"
    case "en": return "en-US"
    default: return keyboardLanguage == "nl" ? "nl-NL" : "en-US"
    }
  }
}
