import Foundation

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

// The iPhone bridge and the Watch app both compile this file. The runtime compares every field of a
// repeated thread start, so both must build the same request.

struct DovoWatchProject: Codable, Identifiable, Equatable {
  let id: String
  let name: String
  let branch: String?
  let kind: String
  let pinned: Bool
}

struct DovoWatchModel: Codable, Identifiable, Equatable {
  let id: String
  let label: String
  let agentId: String
  let provider: String
  let model: String
  let reasoning: String
  let acpInstallationId: String?
  let args: [String]?
  let instructions: String
  let endpoint: String
  let permission: String
  let approvalPolicy: String?
  let sandboxMode: String?
}

struct DovoWatchMachine: Codable, Identifiable, Equatable {
  let id: String
  let name: String
  let address: String
  /// Missing in a catalog from an older app.
  let alternateAddresses: [String]?
  let runtimeId: String?
  var token: String
  let online: Bool
  let quickAiSupported: Bool
  let threadStartSupported: Bool
  let autoProjectSupported: Bool
  let decisionDeckSupported: Bool?
  /// Missing or false when the runtime stops only locked-use turns during a panic relock.
  let panicRelockPauseAllAgentsSupported: Bool?
  let scratchRepositoryId: String
  let projects: [DovoWatchProject]
  let models: [DovoWatchModel]
  let defaultModelId: String?

  static func destination(
    in machines: [Self], selectedId: String?, machineId: String?, projectId: String?, modelId: String?
  ) throws -> Self {
    let machine: Self?
    if let machineId {
      machine = machines.first { $0.id == machineId }
    } else {
      machine = machines.first { $0.id == selectedId && $0.online }
        ?? machines.first { $0.online } ?? machines.first
    }
    guard let machine,
      projectId == nil || machine.projects.contains(where: { $0.id == projectId }),
      modelId == nil || machine.models.contains(where: { $0.id == modelId })
    else {
      throw WatchRequestError(message: "Choose an available computer, project and model, then retry.")
    }
    return machine
  }

  var route: KeyboardRuntimeRoute {
    KeyboardRuntimeRoute(
      address: address, alternateAddresses: alternateAddresses, runtimeId: runtimeId)
  }
}

/// One thread start that the user can retry. The IDs and the creation time stay the same for the
/// same request, so the runtime recognizes a repeated start instead of creating a second thread.
struct WatchPendingDraft: Codable, Equatable {
  let taskId: String
  let messageId: String
  let prompt: String
  let createdAt: String
  private(set) var machineId: String?
  private(set) var projectId: String?
  private(set) var modelId: String?

  init(prompt: String, machineId: String?, projectId: String?, modelId: String?, now: Date) {
    taskId = UUID().uuidString.lowercased()
    messageId = UUID().uuidString.lowercased()
    self.prompt = prompt
    createdAt = Self.timestamp(now)
    self.machineId = machineId
    self.projectId = projectId
    self.modelId = modelId
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    taskId = try values.decode(String.self, forKey: .taskId)
    messageId = try values.decode(String.self, forKey: .messageId)
    prompt = try values.decode(String.self, forKey: .prompt)
    // A draft from an earlier build has no creation time.
    createdAt =
      try values.decodeIfPresent(String.self, forKey: .createdAt) ?? Self.timestamp(Date())
    machineId = try values.decodeIfPresent(String.self, forKey: .machineId)
    projectId = try values.decodeIfPresent(String.self, forKey: .projectId)
    modelId = try values.decodeIfPresent(String.self, forKey: .modelId)
  }

  /// Returns this draft while the selection is unchanged. Another computer, project or model is a
  /// different request, which the runtime would refuse under the same IDs.
  func continuing(
    machineId: String?, projectId: String?, modelId: String?, now: Date
  ) -> WatchPendingDraft {
    let hasNoSelection = self.machineId == nil && self.projectId == nil && self.modelId == nil
    if hasNoSelection {
      var draft = self
      draft.machineId = machineId
      draft.projectId = projectId
      draft.modelId = modelId
      return draft
    }
    if self.machineId == machineId, self.projectId == projectId, self.modelId == modelId {
      return self
    }
    return WatchPendingDraft(
      prompt: prompt, machineId: machineId, projectId: projectId, modelId: modelId, now: now)
  }

  static func timestamp(_ date: Date) -> String {
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return format.string(from: date)
  }
}

struct WatchRequestError: LocalizedError {
  let message: String
  var errorDescription: String? { message }
}

/// The parts of a runtime response that decide what the Watch reports.
struct WatchRuntimeReply: Equatable {
  /// A runtime can answer HTTP 200 with `ok: false` when it did not complete the action.
  let accepted: Bool
  let pausedAllAgents: Bool
  let detail: String?

  private struct PanicConfirmation: Decodable {
    let ok: Bool
    let relocked: Bool
    let pausedAllAgents: Bool?
  }

  init(data: Data, panic: Bool = false) {
    let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    let confirmation = panic ? try? JSONDecoder().decode(PanicConfirmation.self, from: data) : nil
    accepted = panic
      ? confirmation?.ok == true && confirmation?.relocked == true
      : (json?["ok"] as? Bool) != false
    pausedAllAgents = accepted && confirmation?.pausedAllAgents == true
    let details = [json?["error"] as? String, json?["message"] as? String].compactMap { $0 }
    detail = details.first { !$0.isEmpty }
  }
}

struct WatchRuntimeRequest {
  let method: String
  let path: String
  let body: [String: Any]

  static func approval(requestId: String, allow: Bool) -> WatchRuntimeRequest {
    WatchRuntimeRequest(
      method: "POST", path: "/api/approvals",
      body: ["id": requestId, "allow": allow, "decision": allow ? "approve" : "deny"])
  }

  static func answer(
    taskId: String, questionId: String, fieldId: String, value: String
  ) -> WatchRuntimeRequest {
    WatchRuntimeRequest(
      method: "POST", path: "/api/notifications/answer",
      body: ["taskId": taskId, "id": questionId, "fieldId": fieldId, "value": value])
  }

  static func decisionDeckResolve(
    itemId: String, requestId: String, decision: String, resolvedAt: String, note: String? = nil
  ) -> WatchRuntimeRequest {
    var payload: [String: Any] = [
      "itemId": itemId,
      "requestId": requestId,
      "decision": decision,
      "resolvedAt": resolvedAt,
      "deviceId": "apple-watch",
    ]
    if let note, !note.isEmpty { payload["note"] = note }
    return WatchRuntimeRequest(
      method: "POST", path: "/api/decision-deck/resolve", body: payload)
  }

  static func panicPauseAndRelock(reason: String = "Apple Watch emergency kill-switch")
    -> WatchRuntimeRequest
  {
    WatchRuntimeRequest(
      method: "POST",
      path: "/api/locked-use/panic-relock",
      body: ["pauseAllAgents": true, "reason": reason]
    )
  }

  static func startThread(
    taskId: String, messageId: String, createdAt: String, prompt: String,
    machine: DovoWatchMachine, project: DovoWatchProject, model: DovoWatchModel
  ) -> [WatchRuntimeRequest] {
    var turnSettings: [String: Any] = [
      "provider": model.provider,
      "model": model.model,
      "reasoning": model.reasoning,
    ]
    if let acp = model.acpInstallationId, !acp.isEmpty { turnSettings["acpInstallationId"] = acp }

    var harness = turnSettings
    harness["instructions"] = model.instructions
    harness["endpoint"] = model.endpoint
    harness["permission"] = model.permission
    if let args = model.args, !args.isEmpty { harness["args"] = args }
    if let policy = model.approvalPolicy, !policy.isEmpty { harness["approvalPolicy"] = policy }
    if let sandbox = model.sandboxMode, !sandbox.isEmpty { harness["sandboxMode"] = sandbox }

    var task: [String: Any] = [
      "id": taskId,
      "repositoryId": project.kind == "project" ? project.id : machine.scratchRepositoryId,
      "title": String(prompt.prefix(80)),
      "agentId": model.agentId,
      "harness": harness,
      "execution": "main",
      "status": "draft",
      "createdAt": createdAt,
      "messages": [Any](),
      "files": [Any](),
      "draft": "",
      "example": false,
    ]
    if project.kind == "auto" { task["autoProject"] = true }

    var message: [String: Any] = [
      "id": taskId,
      "messageId": messageId,
      "text": prompt,
      "attachmentIds": [Any](),
      "turnSettings": turnSettings,
    ]
    if machine.threadStartSupported {
      message["createTask"] = task
      return [WatchRuntimeRequest(method: "POST", path: "/api/tasks/message", body: message)]
    }
    return [
      WatchRuntimeRequest(
        method: "PATCH", path: "/api/workspace",
        body: ["collection": "tasks", "id": taskId, "create": task, "changes": [String: Any]()]),
      WatchRuntimeRequest(method: "POST", path: "/api/tasks/message", body: message),
    ]
  }

  /// Sends the requests of one action in order, all to the address that was verified first, and
  /// returns the last reply. A `KeyboardRuntimeRoute.Failure` means that nothing was sent.
  @discardableResult
  static func send(
    _ requests: [WatchRuntimeRequest], to machine: DovoWatchMachine, token: String
  ) async throws -> WatchRuntimeReply {
    let base = try await machine.route.resolve()
    var reply = WatchRuntimeReply(data: Data())
    for request in requests { reply = try await request.send(to: base, token: token) }
    return reply
  }

  private func send(to base: URL, token: String) async throws -> WatchRuntimeReply {
    guard let url = URL(string: base.absoluteString + path) else {
      throw WatchRequestError(message: "Computer address is invalid.")
    }
    var request = URLRequest(url: url, timeoutInterval: 25)
    request.httpMethod = method
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: body)
    let (data, response) = try await KeyboardRuntimeSession.shared.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    let reply = WatchRuntimeReply(data: data, panic: path == "/api/locked-use/panic-relock")
    guard (200..<300).contains(status) else {
      throw WatchRequestError(message: reply.detail ?? "Request failed (HTTP \(status)).")
    }
    guard reply.accepted else {
      throw WatchRequestError(message: reply.detail ?? "The computer did not confirm this action.")
    }
    return reply
  }
}

/// What a panic request did on each computer, by computer name.
struct WatchPanicReport: Equatable {
  private(set) var pausedAll: [String] = []
  /// An older runtime relocks the computer and stops only its locked-use turns.
  private(set) var relockedOnly: [String] = []
  private(set) var unconfirmed: [String] = []

  /// Asks every computer, including those without a direct route, so none is left out of the report.
  static func run(on machines: [DovoWatchMachine], reason: String) async -> WatchPanicReport {
    var report = WatchPanicReport()
    for machine in machines {
      do {
        let reply = try await WatchRuntimeRequest.send(
          [.panicPauseAndRelock(reason: reason)], to: machine, token: machine.token)
        if reply.pausedAllAgents {
          report.pausedAll.append(machine.name)
        } else {
          report.relockedOnly.append(machine.name)
        }
      } catch {
        report.unconfirmed.append(machine.name)
      }
    }
    return report
  }

  private(set) var legacyPaused: Int?
  private(set) var legacyFailed = 0

  var relockedAny: Bool { !pausedAll.isEmpty || !relockedOnly.isEmpty || (legacyPaused ?? 0) > 0 }
  /// False while an agent may still run on a computer that the user asked to stop.
  var isComplete: Bool { !pausedAll.isEmpty && relockedOnly.isEmpty && unconfirmed.isEmpty }

  var summary: String {
    if let legacyPaused {
      return "iPhone acknowledged \(legacyPaused), failed \(legacyFailed). Check the computers to confirm which agents stopped."
    }
    var lines: [String] = []
    if !pausedAll.isEmpty {
      lines.append("Paused all agents and relocked \(Self.list(pausedAll)).")
    }
    if !relockedOnly.isEmpty {
      lines.append(
        "Relocked \(Self.list(relockedOnly)). Only locked-use turns stopped. Other agents may still run."
      )
    }
    if !unconfirmed.isEmpty {
      lines.append("Not confirmed on \(Self.list(unconfirmed)). Check by hand.")
    }
    return lines.joined(separator: " ")
  }

  private static func list(_ names: [String]) -> String { names.joined(separator: ", ") }
}

/// The report crosses WatchConnectivity as a property list.
extension WatchPanicReport {
  var message: [String: Any] {
    [
      "ok": relockedAny, "pausedAll": pausedAll, "relockedOnly": relockedOnly,
      "unconfirmed": unconfirmed,
      "paused": legacyPaused ?? (pausedAll.count + relockedOnly.count),
      "failed": legacyPaused == nil ? unconfirmed.count : legacyFailed,
    ]
  }

  init?(message: [String: Any]) {
    guard let pausedAll = message["pausedAll"] as? [String],
      let relockedOnly = message["relockedOnly"] as? [String],
      let unconfirmed = message["unconfirmed"] as? [String]
    else {
      guard message["ok"] as? Bool == true, let paused = message["paused"] as? Int, paused > 0,
        let failed = message["failed"] as? Int, failed >= 0
      else { return nil }
      self.init(legacyPaused: paused, legacyFailed: failed)
      return
    }
    guard message["ok"] as? Bool == (!pausedAll.isEmpty || !relockedOnly.isEmpty) else { return nil }
    self.init(pausedAll: pausedAll, relockedOnly: relockedOnly, unconfirmed: unconfirmed)
  }
}

/// The panic copy before the tap, which must not promise more than the computers support.
struct WatchPanicCopy: Equatable {
  let button: String
  let confirmation: String
  let progress: String

  init(machines: [DovoWatchMachine]) {
    let limited = machines.filter { $0.panicRelockPauseAllAgentsSupported != true }.map(\.name)
    if limited.isEmpty {
      button = "Pause All Agents & Relock"
      confirmation = "Pause all agents and relock every computer?"
      progress = "Pausing all agents & relocking…"
    } else if limited.count == machines.count {
      button = "Relock Computers"
      confirmation = "Relock every computer? Only locked-use turns stop. Other agents keep running."
      progress = "Relocking…"
    } else {
      button = "Pause All Agents & Relock"
      confirmation =
        "Pause all agents and relock every computer? \(limited.joined(separator: ", ")) may stop only locked-use turns."
      progress = "Pausing all agents & relocking…"
    }
  }
}

/// How much the last synced catalog proves about waiting agents.
enum WatchAttentionStatus: Equatable {
  case waiting(Int)
  case clear(online: Int)
  /// The catalog is missing, too old, or has no online computer, so nothing waiting is a guess.
  case unconfirmed

  static let freshFor: TimeInterval = 15 * 60

  init(waiting: Int, online: Int, updatedAt: String?, now: Date) {
    if waiting > 0 {
      self = .waiting(waiting)
    } else if online > 0, let synced = updatedAt.flatMap(Self.date),
      now.timeIntervalSince(synced) < Self.freshFor
    {
      self = .clear(online: online)
    } else {
      self = .unconfirmed
    }
  }

  private static func date(_ value: String) -> Date? {
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return format.date(from: value) ?? ISO8601DateFormatter().date(from: value)
  }
}

/// Requests that the user already handled on the Watch. The catalog still lists them until the next
/// sync. A snoozed request returns after an hour, as it does on the computer.
struct WatchHandledItems: Equatable {
  static let snoozeLength: TimeInterval = 60 * 60

  private var hiddenUntil: [String: Date] = [:]

  init() {}

  func isHidden(_ id: String, now: Date) -> Bool {
    hiddenUntil[id].map { now < $0 } ?? false
  }

  mutating func hide(_ id: String, snoozed: Bool, now: Date) {
    hiddenUntil[id] = snoozed ? now.addingTimeInterval(Self.snoozeLength) : .distantFuture
  }

  mutating func show(_ id: String) { hiddenUntil[id] = nil }
}
