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

struct Computers: Decodable {
  let other: String
  let good: String
  let down: String
  let pausing: String
  let refusing: String
}

struct Received: Decodable {
  let method: String
  let path: String
  let authorized: Bool
  let body: String

  var json: NSDictionary {
    (try? JSONSerialization.jsonObject(with: Data(body.utf8)) as? NSDictionary) ?? [:]
  }
}

func requests(at address: String) async throws -> [Received] {
  let (data, _) = try await URLSession.shared.data(from: URL(string: address + "/requests")!)
  return try JSONDecoder().decode([Received].self, from: data).filter { $0.path != "/health" }
}

func machine(
  _ address: String, alternates: [String]? = nil, runtimeId: String? = "mac",
  threadStart: Bool = true, name: String = "Mac", pausesAllAgents: Bool? = nil
) throws -> DovoWatchMachine {
  var fields: [String: Any] = [
    "id": "profile", "name": name, "address": address, "token": "device-token", "online": true,
    "quickAiSupported": true, "threadStartSupported": threadStart, "autoProjectSupported": false,
    "scratchRepositoryId": "scratch",
    "projects": [["id": "app", "name": "App", "kind": "project", "pinned": false]],
    "models": [
      [
        "id": "m", "label": "M", "agentId": "a", "provider": "acp", "model": "gpt",
        "reasoning": "high", "acpInstallationId": "custom", "args": ["--profile", "work"],
        "instructions": "", "endpoint": "", "permission": "workspace-write",
      ]
    ],
  ]
  fields["alternateAddresses"] = alternates
  fields["runtimeId"] = runtimeId
  fields["panicRelockPauseAllAgentsSupported"] = pausesAllAgents
  return try JSONDecoder().decode(
    DovoWatchMachine.self, from: JSONSerialization.data(withJSONObject: fields))
}

func start(_ draft: WatchPendingDraft, on machine: DovoWatchMachine) async throws {
  try await WatchRuntimeRequest.send(
    WatchRuntimeRequest.startThread(
      taskId: draft.taskId, messageId: draft.messageId, createdAt: draft.createdAt,
      prompt: draft.prompt, machine: machine, project: machine.projects[0],
      model: machine.models[0]),
    to: machine, token: machine.token)
}

func routeFailure(_ work: () async throws -> Void) async -> KeyboardRuntimeRoute.Failure? {
  do {
    try await work()
    return nil
  } catch { return error as? KeyboardRuntimeRoute.Failure }
}

func checkDraft() throws {
  let created = Date(timeIntervalSince1970: 1_800_000_000)
  let later = created.addingTimeInterval(300)
  let draft = WatchPendingDraft(
    prompt: "Fix the build", machineId: "mac", projectId: "app", modelId: "m", now: created)
  check(draft.createdAt == "2027-01-15T08:00:00.000Z", "the creation time has milliseconds")
  let stored = try JSONDecoder().decode(
    WatchPendingDraft.self, from: JSONEncoder().encode(draft))
  check(stored == draft, "a stored draft keeps every field")
  check(
    stored.continuing(machineId: "mac", projectId: "app", modelId: "m", now: later) == draft,
    "a retry of the same request repeats its IDs and creation time")
  let moved = stored.continuing(machineId: "pc", projectId: "app", modelId: "m", now: later)
  check(
    moved.taskId != draft.taskId && moved.messageId != draft.messageId
      && moved.createdAt == "2027-01-15T08:05:00.000Z" && moved.prompt == draft.prompt,
    "another computer gets a new request with the same prompt")

  let earlier = try JSONDecoder().decode(
    WatchPendingDraft.self,
    from: Data(#"{"taskId":"t","messageId":"m1","prompt":"Fix the build"}"#.utf8))
  let adopted = earlier.continuing(machineId: "mac", projectId: "app", modelId: "m", now: later)
  check(adopted.taskId == "t" && adopted.messageId == "m1", "a draft from an earlier build is kept")
  check(
    adopted.continuing(machineId: "mac", projectId: "app", modelId: "m", now: later) == adopted,
    "its next retry is unchanged")
}

func checkPanic(_ computers: Computers) async throws {
  let machines = [
    try machine(computers.pausing, runtimeId: nil, name: "Mac", pausesAllAgents: true),
    try machine(computers.good, runtimeId: nil, name: "Old PC"),
    try machine(computers.refusing, runtimeId: nil, name: "NAS", pausesAllAgents: true),
    try machine(computers.down, name: "Laptop"),
    try machine("http://" + String(repeating: "a", count: 64) + ".p2p.invalid", name: "Connect"),
  ]
  for ids in [("gone", "app", "m"), ("profile", "gone", "m"), ("profile", "app", "gone")] {
    let target = try? DovoWatchMachine.destination(
      in: machines, selectedId: "profile", machineId: ids.0, projectId: ids.1, modelId: ids.2)
    check(target == nil, "missing explicit destinations cannot fall back")
  }
  let target = try DovoWatchMachine.destination(
    in: machines, selectedId: nil, machineId: "profile", projectId: "app", modelId: "m")
  check(target == machines[0], "the selected destination is available")
  let report = await WatchPanicReport.run(on: machines, reason: "Test")
  check(report.pausedAll == ["Mac"], "only a confirmed pause counts as all agents paused")
  check(report.relockedOnly == ["Old PC"], "an older runtime is reported as relocked only")
  check(
    report.unconfirmed == ["NAS", "Laptop", "Connect"],
    "ok:false, offline, and Connect computers are named as not confirmed")
  check(!report.isComplete && report.relockedAny, "a partial panic is not reported as complete")
  check(
    report.summary
      == "Paused all agents and relocked Mac. Relocked Old PC. Only locked-use turns stopped. "
      + "Other agents may still run. Not confirmed on NAS, Laptop, Connect. Check by hand.",
    "the summary names every computer")
  check(WatchPanicReport(message: report.message) == report, "the report survives the iPhone relay")
  check(WatchPanicReport(message: ["ok": true]) == nil, "an unknown reply is not a report")

  check(report.message["paused"] as? Int == 2 && report.message["failed"] as? Int == 3,
    "older watches receive the acknowledged and failed counts")
  let legacy = WatchPanicReport(message: ["ok": true, "paused": 1, "failed": 1])
  check(legacy?.relockedAny == true && legacy?.isComplete == false,
    "older phone acknowledgment prevents replay without claiming a full pause")
  for json in [#"{"ok":true}"#, #"{"relocked":true}"#, #"{"ok":1,"relocked":true}"#,
    #"{"ok":true,"relocked":false,"pausedAllAgents":true}"#] {
    check(!WatchRuntimeReply(data: Data(json.utf8), panic: true).accepted,
      "panic needs both explicit confirmations")
  }
  let unrelated = try machine(computers.other, runtimeId: nil)
  let invalid = await WatchPanicReport.run(on: [unrelated], reason: "Test")
  check(!invalid.relockedAny && invalid.unconfirmed == ["Mac"], "unrelated HTTP 200 is not a relock")

  let everyone = await WatchPanicReport.run(on: [machines[0]], reason: "Test")
  check(everyone.isComplete, "a panic that every computer confirms is complete")

  check(
    WatchPanicCopy(machines: [machines[0]]).confirmation
      == "Pause all agents and relock every computer?", "supported computers get the full promise")
  check(
    WatchPanicCopy(machines: [machines[1]]).button == "Relock Computers",
    "older computers do not promise a pause")
  check(
    WatchPanicCopy(machines: Array(machines.prefix(2))).confirmation.contains("Old PC may stop only"),
    "a mixed fleet names the limited computer")

  let refused = await failureMessage {
    try await WatchRuntimeRequest.send(
      [.approval(requestId: "r", allow: true)], to: machines[2], token: machines[2].token)
  }
  check(refused == "Relock is not confirmed", "ok:false fails with the computer's reason")
}

func failureMessage(_ work: () async throws -> Void) async -> String? {
  do {
    try await work()
    return nil
  } catch { return error.localizedDescription }
}

func checkAttention() {
  let now = Date(timeIntervalSince1970: 1_800_000_000)
  func status(_ waiting: Int, _ online: Int, _ updatedAt: String?) -> WatchAttentionStatus {
    WatchAttentionStatus(waiting: waiting, online: online, updatedAt: updatedAt, now: now)
  }
  // 1_800_000_000 is 2027-01-15T08:00:00Z.
  check(status(0, 2, "2027-01-15T07:50:00.000Z") == .clear(online: 2), "fresh data can be clear")
  check(status(0, 2, "2027-01-15T07:50:00Z") == .clear(online: 2), "both time formats are read")
  check(status(0, 2, "2027-01-15T07:45:00.000Z") == .unconfirmed, "old data is not clear")
  check(status(0, 0, "2027-01-15T07:59:00.000Z") == .unconfirmed, "offline computers are not clear")
  check(status(0, 1, nil) == .unconfirmed, "a missing catalog is not clear")
  check(status(3, 0, nil) == .waiting(3), "waiting requests are always shown")
}

func checkHandledItems() {
  let now = Date(timeIntervalSince1970: 1_800_000_000)
  var handled = WatchHandledItems()
  handled.hide("snoozed", snoozed: true, now: now)
  handled.hide("answered", snoozed: false, now: now)
  check(handled.isHidden("snoozed", now: now.addingTimeInterval(3599)), "a snooze hides an item")
  check(!handled.isHidden("snoozed", now: now.addingTimeInterval(3600)), "it returns after an hour")
  check(handled.isHidden("answered", now: now.addingTimeInterval(7200)), "an answer stays hidden")
  handled.show("answered")
  check(!handled.isHidden("answered", now: now), "a failed queued answer is shown again")
}

func checkRequests(_ computers: Computers) async throws {
  let draft = WatchPendingDraft(
    prompt: "Fix the build", machineId: "profile", projectId: "app", modelId: "m", now: Date())

  // The saved address is down, for example a LAN address away from home.
  let away = try machine(computers.down, alternates: [computers.good])
  try await start(draft, on: away)
  try await start(draft, on: away)
  var received = try await requests(at: computers.good)
  check(received.map(\.path) == ["/api/tasks/message", "/api/tasks/message"], "the VPN is used")
  check(received.allSatisfy(\.authorized), "the runtime receives the device token")
  check(received[0].json == received[1].json, "a repeated start sends an identical request")
  let task = received[0].json["createTask"] as? [String: Any]
  let harness = task?["harness"] as? [String: Any]
  check(harness?["args"] as? [String] == ["--profile", "work"], "custom agent arguments are sent")
  check(harness?["acpInstallationId"] as? String == "custom", "the custom agent is sent")
  check(task?["repositoryId"] as? String == "app", "the selected project is sent")
  check(task?["createdAt"] as? String == draft.createdAt, "the draft's creation time is sent")

  let older = try machine(computers.good, runtimeId: nil, threadStart: false)
  try await start(draft, on: older)
  received = Array(try await requests(at: computers.good).dropFirst(2))
  check(
    received.map { "\($0.method) \($0.path)" } == [
      "PATCH /api/workspace", "POST /api/tasks/message",
    ], "an older runtime gets the task before its message")
  check(received[1].json["createTask"] == nil, "an older runtime gets no createTask")

  try await WatchRuntimeRequest.send(
    [
      .approval(requestId: "r", allow: true), .approval(requestId: "r", allow: false),
      .answer(taskId: "t", questionId: "q", fieldId: "0", value: "Yes"),
      .decisionDeckResolve(
        itemId: "deck-1", requestId: "req-1", decision: "approve",
        resolvedAt: "2026-12-29T10:00:00.000Z"),
      .panicPauseAndRelock(reason: "Watch panic"),
    ], to: older, token: older.token)
  received = Array(try await requests(at: computers.good).dropFirst(4))
  check(
    received.map(\.path) == [
      "/api/approvals", "/api/approvals", "/api/notifications/answer",
      "/api/decision-deck/resolve", "/api/locked-use/panic-relock",
    ], "approvals, answers, Decision Deck resolutions, and panic kill-switch hit exact endpoints")
  check(
    received.map(\.json) == [
      ["id": "r", "allow": true, "decision": "approve"],
      ["id": "r", "allow": false, "decision": "deny"],
      ["taskId": "t", "id": "q", "fieldId": "0", "value": "Yes"],
      [
        "itemId": "deck-1", "requestId": "req-1", "decision": "approve",
        "resolvedAt": "2026-12-29T10:00:00.000Z", "deviceId": "apple-watch",
      ],
      ["pauseAllAgents": true, "reason": "Watch panic"],
    ], "approvals, answers, Decision Deck, and panic relock use exact runtime payloads")

  // A Dovo Connect address is stored as plain HTTP but has no route from the Watch.
  let peer = "http://" + String(repeating: "a", count: 64) + ".p2p.invalid"
  let connectOnly = try machine(peer)
  check(!connectOnly.route.isDirect, "a Dovo Connect computer is not direct")
  let refused = await routeFailure { try await start(draft, on: connectOnly) }
  check(refused == .connectOnly, "a Dovo Connect computer is refused before a request")
  let offline = try machine(computers.down)
  let unreachable = await routeFailure { try await start(draft, on: offline) }
  check(unreachable == .unreachable, "an unreachable computer is reported before a request")
}

try checkDraft()
checkAttention()
checkHandledItems()
let computers = ProcessInfo.processInfo.environment["DOVO_KEYBOARD_COMPUTERS"] ?? "{}"
let fakes = try JSONDecoder().decode(Computers.self, from: Data(computers.utf8))
try await checkRequests(fakes)
try await checkPanic(fakes)
print("Watch request checks passed")
