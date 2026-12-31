import Foundation

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

struct KeyboardProjectItem: Codable {
  let id: String
  let name: String
  let branch: String?
  let kind: String
  let pinned: Bool
}

struct KeyboardReasoningOption: Codable {
  let id: String
  let name: String
}

struct KeyboardModelItem: Codable {
  let id: String
  let label: String
  let harnessName: String?
  let iconProvider: String?
  let favorite: Bool?
  let reasoningOptions: [KeyboardReasoningOption]?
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

  func validReasoning(_ value: String) -> String {
    guard !value.isEmpty else { return "" }
    guard let options = reasoningOptions, !options.isEmpty else { return reasoning }
    if options.contains(where: { $0.id == value }) { return value }
    return options.contains(where: { $0.id == reasoning }) ? reasoning : ""
  }
}

struct KeyboardThemeModeColors: Codable {
  let background: String
  let surface: String
  let elevated: String
  let border: String
  let text: String
  let muted: String
  let accent: String
  let selection: String
  let onAccent: String
}

struct KeyboardThemePalette: Codable {
  let dark: KeyboardThemeModeColors
  let light: KeyboardThemeModeColors
}

struct KeyboardQuickAiModel: Codable {
  let id: String
  let name: String
}

struct KeyboardMachineItem: Codable {
  let id: String
  let name: String
  let address: String
  let runtimeId: String?
  let alternateAddresses: [String]?
  let token: String
  let online: Bool
  let quickAiSupported: Bool
  let threadStartSupported: Bool
  let autoProjectSupported: Bool
  let runtimeDictationSupported: Bool?
  let dictationModelSelectionSupported: Bool?
  let tinyAsrSupported: Bool?
  let scratchRepositoryId: String
  let projects: [KeyboardProjectItem]
  let models: [KeyboardModelItem]
  let quickAiModels: [KeyboardQuickAiModel]
  let defaultModelId: String?

  var route: KeyboardRuntimeRoute {
    KeyboardRuntimeRoute(
      address: address, alternateAddresses: alternateAddresses, runtimeId: runtimeId)
  }
}

struct KeyboardRuntimeCatalog: Codable {
  let updatedAt: String
  let selectedMachineId: String?
  let dictationMode: String?
  let dictationMachineId: String?
  let dictationModelId: String?
  let dictationLanguage: String?
  let theme: KeyboardThemePalette?
  let machines: [KeyboardMachineItem]
}

struct KeyboardClipboardEntry: Codable {
  let id: String
  let text: String
  var source: String
  var sourceLabel: String?
  var pinned: Bool
  let createdAt: String
  var updatedAt: String
}

enum KeyboardClipboardRules {
  /// Clips that auto share sends when the clipboard panel opens. Dovo Studio uses the same rule. A
  /// clip is usually recorded before that, when the keyboard appears, and stays `local` until sent.
  static func clipsToShare(
    _ entries: [KeyboardClipboardEntry], autoShare: Bool
  ) -> [KeyboardClipboardEntry] {
    autoShare ? entries.filter { $0.source == "local" } : []
  }
}

struct KeyboardAttachmentPayload: Equatable {
  let name: String
  let base64Data: String
  let summary: String
}

/// One Quick Thread submission. A retry after a lost response must repeat the same IDs, creation
/// time and settings, because the runtime compares the whole draft before it accepts a replay.
struct KeyboardThreadAttempt {
  struct Request: Equatable {
    let machineId: String
    let projectId: String
    let modelId: String
    let reasoning: String
    let prompt: String
    let attachment: KeyboardAttachmentPayload?
  }

  let request: Request
  let project: KeyboardProjectItem
  let model: KeyboardModelItem
  let createdAt: String
  let taskId = UUID().uuidString.lowercased()
  let messageId = UUID().uuidString.lowercased()
  let attachmentId = UUID().uuidString.lowercased()

  /// Returns the previous attempt while the user submits the same request again.
  static func continuing(
    _ previous: KeyboardThreadAttempt?,
    machineId: String,
    project: KeyboardProjectItem,
    model: KeyboardModelItem,
    reasoning: String,
    prompt: String,
    attachment: KeyboardAttachmentPayload?,
    createdAt: String
  ) -> KeyboardThreadAttempt {
    let request = Request(
      machineId: machineId,
      projectId: project.id,
      modelId: model.id,
      reasoning: model.validReasoning(reasoning),
      prompt: prompt.trimmingCharacters(in: .whitespacesAndNewlines),
      attachment: attachment
    )
    if let previous, previous.request == request { return previous }
    return KeyboardThreadAttempt(
      request: request,
      project: project,
      model: model,
      createdAt: createdAt
    )
  }
}

struct KeyboardRequestError: LocalizedError {
  let message: String
  var errorDescription: String? { message }

  init(message: String) { self.message = message }

  init(data: Data?, status: Int) {
    let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
    let detail = (json?["error"] as? String) ?? (json?["message"] as? String) ?? ""
    message = detail.isEmpty ? "Request failed (HTTP \(status))." : detail
  }
}

/// Runs one keyboard action on a paired computer. Every request of an action uses the address
/// that was resolved at its start. A failed request is reported and never sent to another address.
struct KeyboardRuntimeClient {
  let machine: KeyboardMachineItem
  let token: String

  func runQuickAI(question: String, context: String?) async throws -> String {
    guard machine.quickAiSupported else {
      throw KeyboardRequestError(
        message: "\(machine.name) does not support Quick AI yet. Update Dovo Studio on that computer.")
    }
    let base = try await machine.route.resolve()
    var payload: [String: Any] = [
      "model": try await quickAiModelId(at: base),
      "question": question,
      "history": [],
    ]
    if let context = context?.trimmingCharacters(in: .whitespacesAndNewlines), !context.isEmpty {
      payload["context"] = String(context.prefix(16_000))
    }
    let response = try await send(
      "POST", "/api/desktop/quick-ai", to: base, body: payload, timeout: 60)
    guard let answer = response["answer"] as? String else {
      throw KeyboardRequestError(message: "Quick AI returned an empty answer.")
    }
    return answer
  }

  /// Query the selected project's codebase over the paired computer's verified LAN/VPN route (#283).
  func queryRepo(question: String, context: String?, projectName: String?) async throws -> String {
    let trimmedQuestion = question.trimmingCharacters(in: .whitespacesAndNewlines)
    let scopedPrefix: String
    if let project = projectName?.trimmingCharacters(in: .whitespacesAndNewlines),
      !project.isEmpty, project != "No Project", project != "Auto Scope"
    {
      scopedPrefix = "Query repository \(project): "
    } else {
      scopedPrefix = "Query repository: "
    }
    let prompt =
      trimmedQuestion.isEmpty
      ? "\(scopedPrefix)Explain what in the repository relates to the provided context."
      : "\(scopedPrefix)\(trimmedQuestion)"
    return try await runQuickAI(question: prompt, context: context)
  }

  static func fixPrompt(from context: String, projectName: String?) -> String {
    let clean = context.trimmingCharacters(in: .whitespacesAndNewlines)
    let header: String
    if let project = projectName?.trimmingCharacters(in: .whitespacesAndNewlines),
      !project.isEmpty, project != "No Project", project != "Auto Scope"
    {
      header = "Start fix in \(project):"
    } else {
      header = "Start fix:"
    }
    return clean.isEmpty ? header : "\(header)\n\(clean)"
  }

  private func quickAiModelId(at base: URL) async throws -> String {
    if let cached = machine.quickAiModels.first?.id, !cached.isEmpty { return cached }
    let response = try await send("GET", "/api/desktop/quick-ai", to: base, timeout: 15)
    guard let id = (response["models"] as? [[String: Any]])?.first?["id"] as? String else {
      throw KeyboardRequestError(message: "No Quick AI model configured.")
    }
    return id
  }

  func startQuickThread(_ attempt: KeyboardThreadAttempt) async throws -> String {
    let prompt = attempt.request.prompt
    let attachment = attempt.request.attachment
    guard !prompt.isEmpty || attachment != nil else {
      throw KeyboardRequestError(message: "Enter a prompt or attach a clip first.")
    }
    let base = try await machine.route.resolve()
    let title = String((prompt.isEmpty ? "New thread" : prompt).prefix(80))
    let task = taskDraft(attempt, title: title)
    var message: [String: Any] = [
      "id": attempt.taskId,
      "messageId": attempt.messageId,
      "text": prompt,
      "attachmentIds": [String](),
      "turnSettings": turnSettings(attempt),
      "initialTitle": ["before": "New thread", "after": title],
    ]
    if machine.threadStartSupported && attachment == nil {
      message["createTask"] = task
    } else {
      let create: [String: Any] = [
        "collection": "tasks", "id": attempt.taskId, "create": task, "changes": [String: Any](),
      ]
      _ = try await send("PATCH", "/api/workspace", to: base, body: create, timeout: 25)
    }
    if let attachment {
      let upload: [String: Any] = [
        "taskId": attempt.taskId,
        "id": attempt.attachmentId,
        "name": attachment.name,
        "data": attachment.base64Data,
      ]
      _ = try await send("POST", "/api/attachments/upload", to: base, body: upload, timeout: 40)
      message["attachmentIds"] = [attempt.attachmentId]
    }
    _ = try await send("POST", "/api/tasks/message", to: base, body: message)
    return attempt.taskId
  }

  private func taskDraft(_ attempt: KeyboardThreadAttempt, title: String) -> [String: Any] {
    let project = attempt.project
    let model = attempt.model
    var harness: [String: Any] = [
      "provider": model.provider,
      "model": model.model,
      "reasoning": attempt.request.reasoning,
      "instructions": model.instructions,
      "permission": model.permission,
      "endpoint": model.endpoint,
    ]
    if let id = model.acpInstallationId, !id.isEmpty { harness["acpInstallationId"] = id }
    if let args = model.args, !args.isEmpty { harness["args"] = args }
    if let approval = model.approvalPolicy, !approval.isEmpty {
      harness["approvalPolicy"] = approval
    }
    if let sandbox = model.sandboxMode, !sandbox.isEmpty { harness["sandboxMode"] = sandbox }
    var task: [String: Any] = [
      "id": attempt.taskId,
      "repositoryId": project.kind == "project" ? project.id : machine.scratchRepositoryId,
      "title": title,
      "agentId": model.agentId,
      "harness": harness,
      "execution": "main",
      "status": "draft",
      "createdAt": attempt.createdAt,
      "messages": [String](),
      "files": [String](),
      "draft": "",
      "example": false,
    ]
    if project.kind == "auto" { task["autoProject"] = true }
    return task
  }

  private func turnSettings(_ attempt: KeyboardThreadAttempt) -> [String: Any] {
    let model = attempt.model
    var settings: [String: Any] = [
      "provider": model.provider,
      "model": model.model,
      "reasoning": attempt.request.reasoning,
    ]
    if let id = model.acpInstallationId, !id.isEmpty { settings["acpInstallationId"] = id }
    return settings
  }

  /// Uploads from a file, so the base64 audio never has to fit in the keyboard's memory.
  func transcribeDictation(
    _ recording: KeyboardDictationRecording, language: String, modelId: String?
  ) async throws -> String {
    let base = try await machine.route.resolve()
    let effectiveModelId: String? = {
      guard machine.dictationModelSelectionSupported == true else { return nil }
      guard let raw = modelId, !raw.isEmpty else { return nil }
      if raw == "tinyasr" && machine.tinyAsrSupported != true { return "cohere-2.0" }
      return raw
    }()
    let body = try recording.writeTranscriptionBody(
      id: UUID().uuidString.lowercased(),
      language: language.isEmpty ? "auto" : language,
      modelId: effectiveModelId
    )
    let request = try makeRequest("POST", "/api/dictation/transcribe", to: base, timeout: 60)
    let (data, response) = try await KeyboardRuntimeSession.shared.upload(
      for: request, fromFile: body)
    guard let text = try decode(data, response)["text"] as? String else {
      throw KeyboardRequestError(message: "The computer returned no transcription.")
    }
    return text.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private func makeRequest(
    _ method: String, _ path: String, to base: URL, timeout: TimeInterval
  ) throws -> URLRequest {
    guard let url = URL(string: base.absoluteString + path) else {
      throw KeyboardRequestError(message: "Invalid computer address.")
    }
    var request = URLRequest(url: url, timeoutInterval: timeout)
    request.httpMethod = method
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    return request
  }

  private func send(
    _ method: String, _ path: String, to base: URL, body: [String: Any]? = nil,
    timeout: TimeInterval = 30
  ) async throws -> [String: Any] {
    var request = try makeRequest(method, path, to: base, timeout: timeout)
    request.httpBody = try body.map { try JSONSerialization.data(withJSONObject: $0) }
    let (data, response) = try await KeyboardRuntimeSession.shared.data(for: request)
    return try decode(data, response)
  }

  private func decode(_ data: Data, _ response: URLResponse) throws -> [String: Any] {
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard (200..<300).contains(status) else {
      throw KeyboardRequestError(data: data, status: status)
    }
    return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
  }
}

/// Opens an unsent draft in Dovo Studio, which can use Dovo Connect. The app only prefills it.
enum KeyboardHandoff {
  /// Dovo Studio refuses a longer thread draft, so the text stays in the keyboard instead.
  static let maxThreadCharacters = 12_000

  static func thread(prompt: String) -> String? {
    let text = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, text.utf16.count <= maxThreadCharacters else { return nil }
    return link("task", ["title": String(text.prefix(80)), "text": text])
  }

  static func quickAi(question: String, context: String?, machineId: String) -> String? {
    var fields = ["question": question, "runtimeId": machineId]
    fields["context"] = context
    return link("quick-ai", fields)
  }

  static func repoQuery(context: String, projectName: String?, machineId: String) -> String? {
    let clean = context.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return nil }
    let target = projectName.flatMap { $0.isEmpty ? nil : $0 }
    let question =
      target.map { "Query repository \($0): investigate this snippet." }
      ?? "Query repository: investigate this snippet."
    return quickAi(question: question, context: clean, machineId: machineId)
  }

  static func startFix(context: String, projectName: String?) -> String? {
    let prompt = KeyboardRuntimeClient.fixPrompt(from: context, projectName: projectName)
    return thread(prompt: prompt)
  }

  private static func link(_ host: String, _ fields: [String: String]) -> String? {
    // The app reads "+" as a space, so only unreserved characters stay unescaped.
    let allowed = CharacterSet(
      charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
    let query = fields.sorted { $0.key < $1.key }.compactMap { key, value in
      value.addingPercentEncoding(withAllowedCharacters: allowed).map { "\(key)=\($0)" }
    }
    return "dovo://\(host)?\(query.joined(separator: "&"))"
  }
}
