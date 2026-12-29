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
  let scratchRepositoryId: String
  let projects: [DovoWatchProject]
  let models: [DovoWatchModel]
  let defaultModelId: String?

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

  /// Sends the requests of one action in order, all to the address that was verified first.
  /// A `KeyboardRuntimeRoute.Failure` means that nothing was sent.
  static func send(
    _ requests: [WatchRuntimeRequest], to machine: DovoWatchMachine, token: String
  ) async throws {
    let base = try await machine.route.resolve()
    for request in requests { try await request.send(to: base, token: token) }
  }

  private func send(to base: URL, token: String) async throws {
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
    guard (200..<300).contains(status) else {
      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
      let detail = (json?["error"] as? String) ?? (json?["message"] as? String) ?? ""
      throw WatchRequestError(
        message: detail.isEmpty ? "Request failed (HTTP \(status))." : detail)
    }
  }
}
