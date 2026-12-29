import Foundation

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

func check(_ condition: Bool, _ message: String, line: UInt = #line) {
  guard condition else {
    print("FAILED line \(line): \(message)")
    exit(1)
  }
}

actor Probes {
  private(set) var addresses: [String] = []
  func record(_ url: URL) { addresses.append(url.absoluteString) }
}

let lan = "http://192.168.1.20:51464"
let vpn = "http://100.64.0.9:51464"
let peer = "http://" + String(repeating: "a", count: 64) + ".p2p.invalid"

func resolve(
  address: String, alternates: [String]?, runtimeId: String?, identities: [String: String],
  slow: Set<String> = []
) async -> (result: Result<String, Error>, probed: [String]) {
  let probes = Probes()
  let route = KeyboardRuntimeRoute(
    address: address, alternateAddresses: alternates, runtimeId: runtimeId)
  do {
    let url = try await route.resolve { url in
      await probes.record(url)
      if slow.contains(url.absoluteString) { try? await Task.sleep(nanoseconds: 2_000_000_000) }
      return identities[url.absoluteString]
    }
    return (.success(url.absoluteString), await probes.addresses)
  } catch {
    return (.failure(error), await probes.addresses)
  }
}

func failure(_ result: Result<String, Error>) -> KeyboardRuntimeRoute.Failure? {
  if case .failure(let error) = result { return error as? KeyboardRuntimeRoute.Failure }
  return nil
}

func checkRoutes() async {
  let home = await resolve(
    address: lan, alternates: [vpn], runtimeId: "mac", identities: [lan: "mac", vpn: "mac"])
  check((try? home.result.get()) == lan, "the saved address is preferred")
  check(home.probed == [lan], "a reachable saved address needs no other probe")

  let away = await resolve(
    address: lan, alternates: [vpn], runtimeId: "mac", identities: [vpn: "mac"])
  check((try? away.result.get()) == vpn, "a verified VPN address is used when the LAN is down")

  let started = Date()
  let blackhole = await resolve(
    address: lan, alternates: [vpn], runtimeId: "mac", identities: [vpn: "mac"], slow: [lan])
  check((try? blackhole.result.get()) == vpn, "a silent LAN address does not block the VPN")
  check(Date().timeIntervalSince(started) < 1, "the VPN starts after a short head start")

  let wrong = await resolve(
    address: lan, alternates: [vpn], runtimeId: "mac", identities: [lan: "other", vpn: "other"])
  check(failure(wrong.result) == .unreachable, "another computer is never selected")

  let connectOnly = await resolve(
    address: peer, alternates: [], runtimeId: "mac", identities: [peer: "mac"])
  check(failure(connectOnly.result) == .connectOnly, "a Dovo Connect address is not plain HTTP")
  check(connectOnly.probed.isEmpty, "nothing is sent to a Dovo Connect address")
  let legacyPeer = await resolve(
    address: "dovo-peer://room", alternates: nil, runtimeId: nil, identities: [:])
  check(failure(legacyPeer.result) == .connectOnly, "a dovo-peer address is not plain HTTP")

  let optedIn = await resolve(
    address: peer, alternates: [lan], runtimeId: "mac", identities: [lan: "mac"])
  check((try? optedIn.result.get()) == lan, "an opted-in computer is reachable on its LAN")

  let olderCatalog = await resolve(
    address: lan + "/", alternates: nil, runtimeId: nil, identities: [:])
  check((try? olderCatalog.result.get()) == lan, "an older catalog keeps its saved address")
  check(olderCatalog.probed.isEmpty, "an older catalog sends as before")
  let unverifiable = await resolve(
    address: peer, alternates: [lan], runtimeId: nil, identities: [lan: "mac"])
  check(failure(unverifiable.result) == .connectOnly, "an alternate needs an identity to compare")
  check(
    KeyboardRuntimeRoute.directAddress("http://user:secret@192.168.1.20") == nil,
    "an address with credentials is refused")
}

func checkRecording() throws {
  let directory = FileManager.default.temporaryDirectory
    .appendingPathComponent("dovo-dictation-test-\(UUID().uuidString)", isDirectory: true)
  defer { try? FileManager.default.removeItem(at: directory) }
  func files() -> [String] {
    (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []
  }

  // Values at and past both limits, then enough audio to span several chunks.
  let samples: [Float] =
    [0, 1, -1, 1.5, -1.5, 0.5] + (0..<100_001).map { Float(sin(Double($0) / 9)) }
  // The payload the keyboard built in memory before this change.
  var expected = Data(capacity: samples.count * 2)
  for sample in samples {
    let clamped = max(-1.0, min(1.0, sample))
    var value = Int16(clamping: Int((clamped * 32767.0).rounded())).littleEndian
    withUnsafeBytes(of: &value) { expected.append(contentsOf: $0) }
  }
  let recording = try KeyboardDictationRecording(directory: directory)
  for start in stride(from: 0, to: samples.count, by: 4096) {
    try recording.append(Array(samples[start..<min(start + 4096, samples.count)]))
  }
  try recording.finish()
  check(recording.sampleCount == samples.count, "every sample is recorded")
  let body = try recording.writeTranscriptionBody(
    id: "session", language: "nl \"quoted\"", modelId: "whisper")
  let payload = try JSONSerialization.jsonObject(with: Data(contentsOf: body)) as? [String: String]
  check(
    payload == [
      "id": "session", "language": "nl \"quoted\"", "format": "pcm", "modelId": "whisper",
      "data": expected.base64EncodedString(),
    ], "the streamed request equals the request built in memory")
  var restored: [Int16] = []
  try recording.forEachChunk { restored += $0 }
  check(restored.count == samples.count, "the on-device fallback reads every sample")
  check(restored[1] == 32767 && restored[2] == -32767, "full scale is preserved")
  check(files().count == 2, "a transcription uses two files")
  recording.discard()
  recording.discard()
  check(files().isEmpty, "discard removes both files")

  let cancelled = try KeyboardDictationRecording(directory: directory)
  try cancelled.append([0.1])
  cancelled.discard()
  try cancelled.append([0.2])
  check(files().isEmpty, "a cancelled recording leaves and accepts nothing")

  var dropped: KeyboardDictationRecording? = try KeyboardDictationRecording(directory: directory)
  try dropped?.append([0.1])
  check(files().count == 1, "a recording owns one file")
  dropped = nil
  check(files().isEmpty, "a released recording removes its file")

  let limited = try KeyboardDictationRecording(directory: directory)
  let minute = [Float](repeating: 0, count: 16_000 * 60)
  try limited.append(minute)
  try limited.append(minute)
  try limited.append(minute)
  check(limited.sampleCount == 1_920_000 && limited.isFull, "a recording stops at two minutes")
  limited.discard()

  let stale = directory.appendingPathComponent("stale.pcm")
  let active = directory.appendingPathComponent("active.pcm")
  for file in [stale, active] { try Data([1]).write(to: file) }
  try FileManager.default.setAttributes(
    [.modificationDate: Date(timeIntervalSinceNow: -301)], ofItemAtPath: stale.path)
  KeyboardDictationRecording.removeStaleFiles(in: directory)
  check(files() == ["active.pcm"], "only files from an earlier keyboard are removed")
}

struct Received: Decodable, Equatable {
  let method: String
  let path: String
  let authorized: Bool
  let credentials: Bool
  let body: String
}

struct Computers: Decodable {
  let good: String
  let other: String
  let dropping: String
  let redirecting: String
  let down: String
}

/// Requests after the last call, so each case reads only its own traffic.
final class Traffic {
  private var read: [String: Int] = [:]

  func next(_ address: String) async throws -> [Received] {
    let (data, _) = try await URLSession.shared.data(from: URL(string: address + "/requests")!)
    let all = try JSONDecoder().decode([Received].self, from: data)
    defer { read[address] = all.count }
    return Array(all.dropFirst(read[address] ?? 0))
  }
}

func client(
  _ address: String, alternates: [String]? = nil, runtimeId: String? = "mac",
  threadStart: Bool = true, quickAi: Bool = true
) throws -> KeyboardRuntimeClient {
  var fields: [String: Any] = [
    "id": "profile", "name": "Mac", "address": address, "token": "device-token", "online": true,
    "quickAiSupported": quickAi, "threadStartSupported": threadStart, "autoProjectSupported": false,
    "scratchRepositoryId": "scratch", "projects": [Any](), "models": [Any](),
    "quickAiModels": [Any](),
  ]
  fields["alternateAddresses"] = alternates
  fields["runtimeId"] = runtimeId
  let data = try JSONSerialization.data(withJSONObject: fields)
  let machine = try JSONDecoder().decode(KeyboardMachineItem.self, from: data)
  return KeyboardRuntimeClient(machine: machine, token: machine.token)
}

func attempt(
  after previous: KeyboardThreadAttempt? = nil, prompt: String = "Fix the build",
  attachment: KeyboardAttachmentPayload? = nil, createdAt: String
) throws -> KeyboardThreadAttempt {
  let project = KeyboardProjectItem(
    id: "scratch", name: "No Project", branch: nil, kind: "scratch", pinned: true)
  let model = try JSONDecoder().decode(
    KeyboardModelItem.self,
    from: Data(
      #"{"id":"m","label":"M","agentId":"a","provider":"codex","model":"gpt","reasoning":"high","instructions":"","endpoint":"","permission":"workspace-write"}"#
        .utf8))
  return KeyboardThreadAttempt.continuing(
    previous, machineId: "profile", project: project, model: model, reasoning: "high",
    prompt: prompt, attachment: attachment, createdAt: createdAt)
}

func fails(_ work: () async throws -> String) async -> Bool {
  do {
    _ = try await work()
    return false
  } catch { return true }
}

func json(_ body: String) -> NSDictionary {
  (try? JSONSerialization.jsonObject(with: Data(body.utf8)) as? NSDictionary) ?? [:]
}

func checkClient(_ computers: Computers) async throws {
  let traffic = Traffic()

  // The LAN is down and the verified alternate answers.
  let first = try attempt(createdAt: "2026-01-01T00:00:00.000Z")
  let away = try client(computers.down, alternates: [computers.good])
  let started = try await away.startQuickThread(first)
  check(started == first.taskId, "a thread starts through the verified alternate")
  var sent = try await traffic.next(computers.good)
  check(sent.map(\.path) == ["/health", "/api/tasks/message"], "identity is checked first")
  check(!sent[0].credentials && sent[1].authorized, "only the verified request has the token")

  // Another computer took over the saved address.
  let moved = try client(computers.other, alternates: [computers.good])
  let answer = try await moved.runQuickAI(question: "Why?", context: nil)
  check(answer == "forty-two", "Quick AI uses the verified alternate")
  _ = try await traffic.next(computers.good)
  let mismatched = try client(computers.other, alternates: [computers.other + "/"])
  let refused = await fails { try await mismatched.startQuickThread(first) }
  check(refused, "a mismatched computer is refused")
  sent = try await traffic.next(computers.other)
  check(
    !sent.isEmpty && sent.allSatisfy { $0.path == "/health" && !$0.credentials },
    "a mismatched computer never receives the token")

  // The write may have arrived, so it is reported and not repeated on the other route.
  let uncertain = try client(computers.dropping, alternates: [computers.good])
  let lost = await fails { try await uncertain.startQuickThread(first) }
  check(lost, "a lost response is reported")
  sent = try await traffic.next(computers.dropping)
  let writes = sent.filter { $0.path != "/health" }
  check(!writes.isEmpty, "the write reached the first route")
  let repeated = try await traffic.next(computers.good)
  check(repeated.allSatisfy { $0.path == "/health" }, "an uncertain write stays on one route")

  let redirected = try client(computers.redirecting)
  let followed = await fails { try await redirected.startQuickThread(first) }
  check(followed, "a redirect is not followed")
  sent = try await traffic.next(computers.other)
  check(sent.isEmpty, "a redirect target receives nothing")

  // Pressing Start again repeats every byte that identifies the attempt.
  let clip = KeyboardAttachmentPayload(name: "clip.txt", base64Data: "aGk=", summary: "Clip")
  let direct = try client(computers.good)
  let draft = try attempt(attachment: clip, createdAt: "2026-01-01T00:00:00.000Z")
  _ = try await direct.startQuickThread(draft)
  let original = try await traffic.next(computers.good)
  let retry = try attempt(after: draft, attachment: clip, createdAt: "2026-01-01T00:05:00.000Z")
  _ = try await direct.startQuickThread(retry)
  let replay = try await traffic.next(computers.good)
  check(
    original.map(\.path) == [
      "/health", "/api/workspace", "/api/attachments/upload", "/api/tasks/message",
    ], "an attachment uses the three-step path")
  check(
    original.dropFirst().map { json($0.body) } == replay.dropFirst().map { json($0.body) },
    "a retry repeats the task, message, attachment and creation time")
  let changed = try attempt(
    after: draft,
    attachment: KeyboardAttachmentPayload(name: "clip.txt", base64Data: "eW8=", summary: "Clip"),
    createdAt: "2026-01-01T00:05:00.000Z")
  check(changed.taskId != draft.taskId, "different attachment content is a new attempt")

  // A catalog written by an older app has neither runtimeId nor alternateAddresses.
  let older = try client(computers.good, runtimeId: nil)
  let olderAnswer = try await older.runQuickAI(question: "Why?", context: nil)
  check(olderAnswer == "forty-two", "an older catalog decodes and keeps working")
  sent = try await traffic.next(computers.good)
  check(sent.allSatisfy { $0.path != "/health" }, "an older catalog sends no probe")

  let repoAnswer = try await direct.queryRepo(
    question: "Where is auth handled?", context: "401 Unauthorized", projectName: "dovocode")
  check(repoAnswer == "forty-two", "Query repo sends through Quick AI on verified route")
  sent = try await traffic.next(computers.good)
  let repoBody = json(sent.last?.body ?? "")
  check(
    (repoBody["question"] as? String)?.contains("Query repository dovocode:") == true,
    "Query repo includes selected repository scope")
  check(
    KeyboardRuntimeClient.fixPrompt(from: "Crash on nil", projectName: "dovocode")
      == "Start fix in dovocode:\nCrash on nil",
    "Start fix formats a repo-scoped fix prompt")

  let withoutQuickAi = try client(computers.good, quickAi: false)
  do {
    _ = try await withoutQuickAi.runQuickAI(question: "Why?", context: nil)
    check(false, "a computer without Quick AI is refused")
  } catch {
    check(
      error.localizedDescription
        == "Mac does not support Quick AI yet. Update Dovo Studio on that computer.",
      "the user learns how to get Quick AI")
  }
  sent = try await traffic.next(computers.good)
  check(sent.isEmpty, "a computer without Quick AI receives nothing")

  let recording = try KeyboardDictationRecording()
  try recording.append([Float](repeating: 0.5, count: 4_000))
  try recording.finish()
  let text = try await direct.transcribeDictation(recording, language: "", modelId: "ignored")
  recording.discard()
  check(text == "hello", "a dictation is transcribed")
  sent = try await traffic.next(computers.good)
  let body = json(sent.last?.body ?? "")
  check(body["language"] as? String == "auto" && body["modelId"] == nil, "fields are unchanged")
  let audio = (body["data"] as? String).flatMap { Data(base64Encoded: $0) }
  check(audio?.count == 8_000, "the whole recording is uploaded")

  let failing = try KeyboardDictationRecording()
  try failing.append([Float](repeating: 0.5, count: 4_000))
  try failing.finish()
  let dropped = try client(computers.dropping)
  let failed = await fails {
    try await dropped.transcribeDictation(failing, language: "en", modelId: nil)
  }
  check(failed && failing.sampleCount == 4_000, "a failed upload keeps audio for the fallback")
  failing.discard()
}

func checkHandoff() {
  let link = KeyboardHandoff.thread(prompt: " 1 + 1 & é? \n")
  check(
    link == "dovo://task?text=1%20%2B%201%20%26%20%C3%A9%3F&title=1%20%2B%201%20%26%20%C3%A9%3F",
    "a draft survives the link")
  check(KeyboardHandoff.thread(prompt: "  ") == nil, "an empty draft has no link")
  check(
    KeyboardHandoff.thread(prompt: String(repeating: "a", count: 12_001)) == nil,
    "a draft that Dovo Studio would refuse stays in the keyboard")
  check(
    KeyboardHandoff.quickAi(question: "Why?", context: nil, machineId: "mac")
      == "dovo://quick-ai?question=Why%3F&runtimeId=mac", "a question survives the link")
  check(
    KeyboardHandoff.repoQuery(context: "Stack trace", projectName: "dovocode", machineId: "mac")?
      .contains("dovo://quick-ai?") == true, "repoQuery builds a Quick AI handoff link")
  check(
    KeyboardHandoff.startFix(context: "Null crash", projectName: "dovocode")?
      .contains("dovo://task?") == true, "startFix builds a task handoff link")
}

func checkClipboardRules() {
  func clip(_ id: String, _ source: String) -> KeyboardClipboardEntry {
    KeyboardClipboardEntry(
      id: id, text: id, source: source, sourceLabel: nil, pinned: false, createdAt: "", updatedAt: "")
  }
  // The keyboard recorded both local clips when it appeared, before the panel opened.
  let history = [clip("copied", "local"), clip("shared", "synced"), clip("earlier", "local")]
  check(
    KeyboardClipboardRules.clipsToShare(history, autoShare: true).map(\.id) == ["copied", "earlier"],
    "auto share sends every clip that is only on this phone")
  check(
    KeyboardClipboardRules.clipsToShare(history, autoShare: false).isEmpty,
    "nothing is sent without auto share")
}

func checkSpeechLocale() {
  let cases = [
    ("en-GB", "en", "en-GB"), ("nl-BE", "en", "nl-BE"), ("en_AU", "nl", "en-AU"),
    ("en", "nl", "en-US"), ("nl", "en", "nl-NL"), ("auto", "nl", "nl-NL"), ("auto", "en", "en-US"),
  ]
  for (dictation, keyboard, expected) in cases {
    let locale = KeyboardSpeechLocale.identifier(
      dictationLanguage: dictation, keyboardLanguage: keyboard)
    check(locale == expected, "\(dictation) on a \(keyboard) keyboard uses \(expected)")
  }
}

#if os(Linux)
  func residentKilobytes(_ field: String) throws -> Int {
    let status = try String(contentsOfFile: "/proc/self/status", encoding: .utf8)
    let line = status.split(separator: "\n").first { $0.hasPrefix(field) }
    return Int(line?.split(whereSeparator: { !$0.isNumber }).first ?? "") ?? 0
  }

  /// A full two-minute dictation must not hold its audio in memory.
  func checkMemory() throws {
    let directory = FileManager.default.temporaryDirectory
      .appendingPathComponent("dovo-dictation-memory-\(UUID().uuidString)", isDirectory: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let block = [Float](repeating: 0.25, count: 4096)
    let recording = try KeyboardDictationRecording(directory: directory)
    // Loads Foundation's file and JSON code, which does not depend on the recording length.
    let short = try KeyboardDictationRecording(directory: directory)
    try short.append(block)
    try short.finish()
    _ = try short.writeTranscriptionBody(id: "session", language: "en", modelId: nil)
    let before = try residentKilobytes("VmHWM")
    while !recording.isFull { try recording.append(block) }
    try recording.finish()
    _ = try recording.writeTranscriptionBody(id: "session", language: "en", modelId: nil)
    let growth = try residentKilobytes("VmHWM") - before
    print("Peak memory growth for two minutes of dictation: \(growth) KB")
    check(growth < 3_000, "a two-minute dictation stays out of memory")
  }
#endif

#if os(Linux)
  // First, because the peak is measured for the whole process.
  try checkMemory()
#endif
await checkRoutes()
try checkRecording()
checkHandoff()
checkClipboardRules()
checkSpeechLocale()
let computers = ProcessInfo.processInfo.environment["DOVO_KEYBOARD_COMPUTERS"] ?? "{}"
try await checkClient(JSONDecoder().decode(Computers.self, from: Data(computers.utf8)))
print("Keyboard runtime and dictation checks passed")
