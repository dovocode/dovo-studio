import AppIntents
import Foundation
import Security
import UIKit
import WatchConnectivity

private enum DovoBridgeTokenKeychain {
  static let service = "com.dovo.studio.keyboard.runtimeTokens"

  static func load(for machineId: String, accessGroup: String?) -> String? {
    guard !machineId.isEmpty else { return nil }
    let attempts: [String?] = accessGroup != nil ? [accessGroup, nil] : [nil]
    for group in attempts {
      var query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrAccount as String: machineId,
        kSecReturnData as String: true,
        kSecMatchLimit as String: kSecMatchLimitOne,
      ]
      if let g = group, !g.isEmpty { query[kSecAttrAccessGroup as String] = g }
      var item: AnyObject?
      if SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
        let data = item as? Data,
        let token = String(data: data, encoding: .utf8),
        !token.isEmpty
      {
        return token
      }
    }
    return nil
  }
}

// MARK: - Shared Catalog Models (reads group.com.dovo.studio/dovo-keyboard/catalog.json)

private struct WatchProjectItem: Codable {
  let id: String
  let name: String
  let branch: String?
  let kind: String
  let pinned: Bool
}

private struct WatchModelItem: Codable {
  let id: String
  let label: String
  let agentId: String
  let provider: String
  let model: String
  let reasoning: String
  let acpInstallationId: String?
  let instructions: String
  let endpoint: String
  let permission: String
  let approvalPolicy: String?
  let sandboxMode: String?
}

private struct WatchMachineItem: Codable {
  let id: String
  let name: String
  let address: String
  let token: String
  let online: Bool
  let quickAiSupported: Bool
  let threadStartSupported: Bool
  let autoProjectSupported: Bool
  let scratchRepositoryId: String
  let projects: [WatchProjectItem]
  let models: [WatchModelItem]
  let defaultModelId: String?
}

private struct WatchRuntimeCatalog: Codable {
  let updatedAt: String
  let selectedMachineId: String?
  let machines: [WatchMachineItem]
}

// MARK: - Shared Thread Start Runner (used by Watch AppIntent + WatchConnectivity bridge)

enum DovoWatchError: LocalizedError {
  case missingCatalog
  case noOnlineMachine
  case peerOnlyMachine(String)
  case emptyPrompt
  case invalidAddress
  case server(String)

  var errorDescription: String? {
    switch self {
    case .missingCatalog:
      return "Open Dovo Studio on your iPhone once to sync your computers and projects."
    case .noOnlineMachine:
      return "No paired Dovo Studio computer is online right now."
    case .peerOnlyMachine(let name):
      return "\(name) uses Dovo Connect — pair over LAN or VPN to start from Apple Watch."
    case .emptyPrompt:
      return "Say or type what you want the thread to work on."
    case .invalidAddress:
      return "Computer address is invalid."
    case .server(let detail):
      return detail
    }
  }
}

struct DovoWatchStartResult {
  let taskId: String
  let machineName: String
  let projectName: String
}

enum DovoWatchStore {
  static let appGroupId = "group.com.dovo.studio"

  private struct CachedCatalog {
    let path: String
    let modifiedAt: Date?
    let fileSize: Int?
    let data: Data
  }
  private static let cacheLock = NSLock()
  private static var cachedCatalog: CachedCatalog?

  static func catalogURL() -> URL? {
    let groupId =
      (Bundle.main.object(forInfoDictionaryKey: "DovoKeyboardAppGroupId") as? String)
      ?? (Bundle.main.object(forInfoDictionaryKey: "ExpoShareIntoAppGroupId") as? String)
      ?? appGroupId
    return FileManager.default
      .containerURL(forSecurityApplicationGroupIdentifier: groupId)?
      .appendingPathComponent("dovo-keyboard/catalog.json")
  }

  static func loadCatalogData() -> Data? {
    guard let url = catalogURL() else { return nil }
    let resourceValues = try? url.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
    let modifiedAt = resourceValues?.contentModificationDate
    let fileSize = resourceValues?.fileSize
    cacheLock.lock()
    if let cached = cachedCatalog,
      cached.path == url.path,
      cached.modifiedAt == modifiedAt,
      cached.fileSize == fileSize
    {
      let data = cached.data
      cacheLock.unlock()
      return data
    }
    cacheLock.unlock()

    guard let raw = try? Data(contentsOf: url) else { return nil }
    // Hydrate Keychain-backed tokens into Watch sync payload in memory only (#37).
    var result = raw
    if var obj = try? JSONSerialization.jsonObject(with: raw) as? [String: Any],
      var machines = obj["machines"] as? [[String: Any]]
    {
      let groupId =
        (Bundle.main.object(forInfoDictionaryKey: "DovoKeyboardAppGroupId") as? String)
        ?? (Bundle.main.object(forInfoDictionaryKey: "ExpoShareIntoAppGroupId") as? String)
        ?? appGroupId
      var hydrated = false
      for idx in machines.indices {
        let existing = (machines[idx]["token"] as? String) ?? ""
        if existing.isEmpty, let id = machines[idx]["id"] as? String,
          let token = DovoBridgeTokenKeychain.load(for: id, accessGroup: groupId)
        {
          machines[idx]["token"] = token
          hydrated = true
        }
      }
      if hydrated {
        obj["machines"] = machines
        if let reencoded = try? JSONSerialization.data(withJSONObject: obj) {
          result = reencoded
        }
      }
    }
    cacheLock.lock()
    cachedCatalog = CachedCatalog(
      path: url.path,
      modifiedAt: modifiedAt,
      fileSize: fileSize,
      data: result
    )
    cacheLock.unlock()
    return result
  }

  fileprivate static func loadCatalog() -> WatchRuntimeCatalog? {
    guard let data = loadCatalogData() else { return nil }
    return try? JSONDecoder().decode(WatchRuntimeCatalog.self, from: data)
  }

  static func startThread(
    prompt: String,
    machineId: String?,
    projectId: String?,
    modelId: String?,
    taskId providedTaskId: String? = nil,
    messageId providedMessageId: String? = nil
  ) async throws -> DovoWatchStartResult {
    let trimmed = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { throw DovoWatchError.emptyPrompt }
    guard let catalog = loadCatalog(), !catalog.machines.isEmpty else {
      throw DovoWatchError.missingCatalog
    }

    let resolvedMachine: WatchMachineItem? = {
      if let id = machineId, let exact = catalog.machines.first(where: { $0.id == id }) {
        return exact
      }
      if let sel = catalog.selectedMachineId,
        let match = catalog.machines.first(where: { $0.id == sel && $0.online })
      {
        return match
      }
      return catalog.machines.first(where: { $0.online }) ?? catalog.machines.first
    }()

    // Treat cached `online` as a hint only: still attempt direct HTTP if an address is configured.
    guard let machine = resolvedMachine, !machine.address.isEmpty else {
      throw DovoWatchError.noOnlineMachine
    }
    if machine.address.hasPrefix("dovo-peer://") {
      throw DovoWatchError.peerOnlyMachine(machine.name)
    }

    let project: WatchProjectItem =
      (projectId.flatMap { pid in machine.projects.first(where: { $0.id == pid }) })
      ?? machine.projects.first(where: { $0.kind == "scratch" })
      ?? machine.projects.first
      ?? WatchProjectItem(
        id: machine.scratchRepositoryId,
        name: "No Project",
        branch: nil,
        kind: "scratch",
        pinned: true
      )

    let model: WatchModelItem =
      (modelId.flatMap { mid in machine.models.first(where: { $0.id == mid }) })
      ?? (machine.defaultModelId.flatMap { mid in machine.models.first(where: { $0.id == mid }) })
      ?? machine.models.first
      ?? WatchModelItem(
        id: "default",
        label: "Default",
        agentId: "",
        provider: "codex",
        model: "",
        reasoning: "",
        acpInstallationId: nil,
        instructions: "",
        endpoint: "",
        permission: "workspace-write",
        approvalPolicy: nil,
        sandboxMode: nil
      )

    let taskId =
      providedTaskId?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
      ? providedTaskId!.trimmingCharacters(in: .whitespacesAndNewlines)
      : UUID().uuidString.lowercased()
    let messageId =
      providedMessageId?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
      ? providedMessageId!.trimmingCharacters(in: .whitespacesAndNewlines)
      : UUID().uuidString.lowercased()
    let title = String(trimmed.prefix(80))
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let now = iso.string(from: Date())
    let isAuto = project.kind == "auto"
    let repoId = project.kind == "project" ? project.id : machine.scratchRepositoryId

    var harness: [String: Any] = [
      "provider": model.provider,
      "model": model.model,
      "reasoning": model.reasoning,
      "instructions": model.instructions,
      "endpoint": model.endpoint,
      "permission": model.permission,
    ]
    if let acp = model.acpInstallationId, !acp.isEmpty { harness["acpInstallationId"] = acp }
    if let ap = model.approvalPolicy, !ap.isEmpty { harness["approvalPolicy"] = ap }
    if let sm = model.sandboxMode, !sm.isEmpty { harness["sandboxMode"] = sm }

    var taskObj: [String: Any] = [
      "id": taskId,
      "repositoryId": repoId,
      "title": title,
      "agentId": model.agentId,
      "harness": harness,
      "execution": "main",
      "status": "draft",
      "createdAt": now,
      "messages": [],
      "files": [],
      "draft": "",
      "example": false,
    ]
    if isAuto { taskObj["autoProject"] = true }

    var turnSettings: [String: Any] = [
      "provider": model.provider,
      "model": model.model,
      "reasoning": model.reasoning,
    ]
    if let acp = model.acpInstallationId, !acp.isEmpty {
      turnSettings["acpInstallationId"] = acp
    }

    if machine.threadStartSupported {
      let body: [String: Any] = [
        "id": taskId,
        "messageId": messageId,
        "text": trimmed,
        "attachmentIds": [],
        "turnSettings": turnSettings,
        "createTask": taskObj,
      ]
      try await sendJSON(machine: machine, path: "/api/tasks/message", method: "POST", body: body)
    } else {
      let patchBody: [String: Any] = [
        "collection": "tasks",
        "id": taskId,
        "create": taskObj,
        "changes": [:],
      ]
      try await sendJSON(machine: machine, path: "/api/workspace", method: "PATCH", body: patchBody)
      let msgBody: [String: Any] = [
        "id": taskId,
        "messageId": messageId,
        "text": trimmed,
        "attachmentIds": [],
        "turnSettings": turnSettings,
      ]
      try await sendJSON(machine: machine, path: "/api/tasks/message", method: "POST", body: msgBody)
    }

    let projectDisplay = project.kind == "scratch" ? "No Project" : project.name
    return DovoWatchStartResult(
      taskId: taskId,
      machineName: machine.name,
      projectName: projectDisplay
    )
  }

  static func answerQuestion(
    machineId: String,
    taskId: String,
    questionId: String,
    fieldId: String,
    answer: String
  ) async throws {
    let trimmed = answer.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { throw DovoWatchError.emptyPrompt }
    let resolvedFieldId = fieldId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "0" : fieldId
    guard let catalog = loadCatalog(),
      let machine = catalog.machines.first(where: { $0.id == machineId }),
      !machine.address.isEmpty
    else {
      throw DovoWatchError.noOnlineMachine
    }
    if machine.address.hasPrefix("dovo-peer://") {
      throw DovoWatchError.peerOnlyMachine(machine.name)
    }
    let base = machine.address.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard let url = URL(string: "\(base)/api/notifications/answer") else {
      throw DovoWatchError.invalidAddress
    }
    var req = URLRequest(url: url, timeoutInterval: 12)
    req.httpMethod = "POST"
    req.setValue("Bearer \(machine.token)", forHTTPHeaderField: "Authorization")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = try JSONSerialization.data(withJSONObject: [
      "taskId": taskId,
      "id": questionId,
      "fieldId": resolvedFieldId,
      "value": trimmed,
    ])
    let (_, response) = try await URLSession.shared.data(for: req)
    guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
      throw DovoWatchError.server("Could not send question reply.")
    }
  }

  static func respondToApproval(
    machineId: String,
    requestId: String,
    allow: Bool
  ) async throws {
    guard let catalog = loadCatalog(),
      let machine = catalog.machines.first(where: { $0.id == machineId }),
      !machine.address.isEmpty
    else {
      throw DovoWatchError.noOnlineMachine
    }
    if machine.address.hasPrefix("dovo-peer://") {
      throw DovoWatchError.peerOnlyMachine(machine.name)
    }
    let body: [String: Any] = [
      "id": requestId,
      "allow": allow,
      "decision": allow ? "once" : "deny",
    ]
    try await sendJSON(machine: machine, path: "/api/approvals", method: "POST", body: body)
  }

  private static func sendJSON(
    machine: WatchMachineItem,
    path: String,
    method: String,
    body: [String: Any]
  ) async throws {
    let base = machine.address.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard let url = URL(string: "\(base)\(path)") else {
      throw DovoWatchError.invalidAddress
    }
    var req = URLRequest(url: url, timeoutInterval: 30)
    req.httpMethod = method
    req.setValue("Bearer \(machine.token)", forHTTPHeaderField: "Authorization")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = try JSONSerialization.data(withJSONObject: body)
    let (data, response) = try await URLSession.shared.data(for: req)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard (200..<300).contains(status) else {
      if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        let msg = (json["error"] as? String) ?? (json["message"] as? String),
        !msg.isEmpty
      {
        throw DovoWatchError.server(msg)
      }
      throw DovoWatchError.server("Request failed (HTTP \(status)).")
    }
  }
}

// MARK: - Headless Apple Watch App Intents (works immediately on Watch Siri, Action Button & Watch Shortcuts)

@available(iOS 16.4, *)
struct DovoWatchProjectEntity: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Project"
  static var defaultQuery = DovoWatchProjectQuery()

  /// Composite identifier: `<machineId>::<projectId>` so picking any project auto-selects its computer.
  let id: String
  let machineId: String
  let projectId: String
  let name: String
  let subtitle: String

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(name)", subtitle: "\(subtitle)")
  }
}

@available(iOS 16.4, *)
struct DovoWatchProjectQuery: EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [DovoWatchProjectEntity] {
    let wanted = Set(identifiers)
    return allEntities().filter { wanted.contains($0.id) }
  }

  func entities(matching string: String) async throws -> [DovoWatchProjectEntity] {
    let q = string.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !q.isEmpty else { return allEntities() }
    return allEntities().filter {
      $0.name.lowercased().contains(q) || $0.subtitle.lowercased().contains(q)
    }
  }

  func suggestedEntities() async throws -> [DovoWatchProjectEntity] {
    allEntities()
  }

  private func allEntities() -> [DovoWatchProjectEntity] {
    guard let catalog = DovoWatchStore.loadCatalog() else { return [] }
    var items: [DovoWatchProjectEntity] = []
    if let primary = catalog.machines.first(where: { $0.id == catalog.selectedMachineId && $0.online })
      ?? catalog.machines.first(where: { $0.online })
      ?? catalog.machines.first
    {
      if let scratch = primary.projects.first(where: { $0.kind == "scratch" }) {
        items.append(
          DovoWatchProjectEntity(
            id: "\(primary.id)::\(scratch.id)",
            machineId: primary.id,
            projectId: scratch.id,
            name: "No Project",
            subtitle: primary.name
          )
        )
      }
      if let autoProj = primary.projects.first(where: { $0.kind == "auto" }) {
        items.append(
          DovoWatchProjectEntity(
            id: "\(primary.id)::\(autoProj.id)",
            machineId: primary.id,
            projectId: autoProj.id,
            name: "Auto Scope",
            subtitle: primary.name
          )
        )
      }
    }
    for machine in catalog.machines {
      for proj in machine.projects where proj.kind == "project" {
        let dot = machine.online ? "● " : "○ "
        let branch = proj.branch.map { " · \($0)" } ?? ""
        items.append(
          DovoWatchProjectEntity(
            id: "\(machine.id)::\(proj.id)",
            machineId: machine.id,
            projectId: proj.id,
            name: proj.name,
            subtitle: "\(dot)\(machine.name)\(branch)"
          )
        )
      }
    }
    return items
  }
}

@available(iOS 16.4, *)
struct DovoWatchMachineEntity: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Computer"
  static var defaultQuery = DovoWatchMachineQuery()

  let id: String
  let name: String
  let online: Bool

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(name)", subtitle: online ? "Online" : "Offline")
  }
}

@available(iOS 16.4, *)
struct DovoWatchMachineQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [DovoWatchMachineEntity] {
    let wanted = Set(identifiers)
    return allMachines().filter { wanted.contains($0.id) }
  }

  func suggestedEntities() async throws -> [DovoWatchMachineEntity] {
    allMachines()
  }

  private func allMachines() -> [DovoWatchMachineEntity] {
    guard let catalog = DovoWatchStore.loadCatalog() else { return [] }
    return catalog.machines.map {
      DovoWatchMachineEntity(id: $0.id, name: $0.name, online: $0.online)
    }
  }
}

@available(iOS 16.4, *)
struct StartThreadFromWatchIntent: AppIntent {
  static var title: LocalizedStringResource = "Start Thread (Watch / Siri)"
  static var description = IntentDescription(
    "Dictate or send a prompt from Apple Watch or Siri to start a coding thread immediately on your paired Dovo Studio computer without opening your iPhone."
  )
  static var openAppWhenRun: Bool = false

  @Parameter(
    title: "Prompt",
    requestValueDialog: IntentDialog("What would you like to work on?")
  )
  var prompt: String

  @Parameter(title: "Project")
  var project: DovoWatchProjectEntity?

  @Parameter(title: "Computer")
  var computer: DovoWatchMachineEntity?

  static var parameterSummary: some ParameterSummary {
    Summary("Start thread \(\.$prompt)") {
      \.$project
      \.$computer
    }
  }

  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let targetMachineId = computer?.id ?? project?.machineId
    let targetProjectId = project?.projectId
    let result = try await DovoWatchStore.startThread(
      prompt: prompt,
      machineId: targetMachineId,
      projectId: targetProjectId,
      modelId: nil
    )
    let dialog: IntentDialog =
      result.projectName == "No Project"
      ? "Started thread on \(result.machineName)."
      : "Started in \(result.projectName) on \(result.machineName)."
    return .result(value: result.taskId, dialog: dialog)
  }
}

// MARK: - iPhone WatchConnectivity Bridge (syncs catalog & handles Watch startThread requests)

@objc(DovoWatchSessionBridge)
public final class DovoWatchSessionBridge: NSObject, WCSessionDelegate {
  @objc public static let shared = DovoWatchSessionBridge()
  public static let catalogUpdatedNotification = Notification.Name("DovoCatalogDidUpdate")

  @objc public static func startBridge() {
    shared.start()
  }

  @objc public static func syncCatalogNow() {
    shared.start()
    shared.pushCatalogToWatch()
  }

  private var started = false

  private override init() {
    super.init()
  }

  @objc public func start() {
    guard !started else { return }
    started = true
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleCatalogUpdated),
      name: Self.catalogUpdatedNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleCatalogUpdated),
      name: UIApplication.didBecomeActiveNotification,
      object: nil
    )
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    session.delegate = self
    session.activate()
  }

  private let pushLock = NSLock()
  private var lastPushedCatalogData: Data?

  @objc public func pushCatalogToWatch() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    guard session.activationState == .activated else { return }
    guard session.isPaired, session.isWatchAppInstalled else { return }
    guard let data = DovoWatchStore.loadCatalogData(),
      let jsonString = String(data: data, encoding: .utf8)
    else { return }
    pushLock.lock()
    let unchanged = lastPushedCatalogData == data
    if !unchanged { lastPushedCatalogData = data }
    pushLock.unlock()
    if unchanged { return }
    try? session.updateApplicationContext([
      "catalogJson": jsonString,
      "pushedAt": Date().timeIntervalSince1970,
    ])
  }

  @objc private func handleCatalogUpdated() {
    pushCatalogToWatch()
  }

  // MARK: - WCSessionDelegate

  public func session(
    _ session: WCSession,
    activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    if activationState == .activated {
      pushCatalogToWatch()
    }
  }

  public func sessionDidBecomeInactive(_ session: WCSession) {}

  public func sessionDidDeactivate(_ session: WCSession) {
    session.activate()
  }

  public func sessionWatchStateDidChange(_ session: WCSession) {
    pushCatalogToWatch()
  }

  public func session(
    _ session: WCSession,
    didReceiveMessage message: [String: Any],
    replyHandler: @escaping ([String: Any]) -> Void
  ) {
    let action = message["action"] as? String ?? ""
    if action == "syncCatalog" {
      if let data = DovoWatchStore.loadCatalogData(),
        let jsonString = String(data: data, encoding: .utf8)
      {
        pushLock.lock()
        lastPushedCatalogData = data
        pushLock.unlock()
        replyHandler(["ok": true, "catalogJson": jsonString])
      } else {
        replyHandler(["ok": false, "error": DovoWatchError.missingCatalog.localizedDescription])
      }
      return
    }
    if action == "respondApproval" {
      let machineId = message["machineId"] as? String ?? ""
      let requestId = message["requestId"] as? String ?? ""
      let allow = (message["allow"] as? Bool) ?? false
      Task {
        do {
          try await DovoWatchStore.respondToApproval(
            machineId: machineId,
            requestId: requestId,
            allow: allow
          )
          replyHandler(["ok": true])
        } catch {
          replyHandler(["ok": false, "error": error.localizedDescription])
        }
      }
      return
    }
    if action == "answerQuestion" {
      let machineId = message["machineId"] as? String ?? ""
      let taskId = message["taskId"] as? String ?? ""
      let questionId = message["questionId"] as? String ?? ""
      let fieldId = message["fieldId"] as? String ?? "0"
      let answer = message["answer"] as? String ?? ""
      Task {
        do {
          try await DovoWatchStore.answerQuestion(
            machineId: machineId,
            taskId: taskId,
            questionId: questionId,
            fieldId: fieldId,
            answer: answer
          )
          replyHandler(["ok": true])
        } catch {
          replyHandler(["ok": false, "error": error.localizedDescription])
        }
      }
      return
    }
    guard action == "startThread" else {
      replyHandler(["ok": false, "error": "Unsupported Watch action."])
      return
    }
    let prompt = message["prompt"] as? String ?? ""
    let machineId = message["machineId"] as? String
    let projectId = message["projectId"] as? String
    let modelId = message["modelId"] as? String
    let taskId = message["taskId"] as? String
    let messageId = message["messageId"] as? String
    Task {
      do {
        let result = try await DovoWatchStore.startThread(
          prompt: prompt,
          machineId: machineId,
          projectId: projectId,
          modelId: modelId,
          taskId: taskId,
          messageId: messageId
        )
        replyHandler([
          "ok": true,
          "taskId": result.taskId,
          "machineName": result.machineName,
          "projectName": result.projectName,
        ])
      } catch {
        replyHandler([
          "ok": false,
          "error": error.localizedDescription,
        ])
      }
    }
  }

  public func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    let action = userInfo["action"] as? String ?? ""
    if action == "respondApproval" {
      let machineId = userInfo["machineId"] as? String ?? ""
      let requestId = userInfo["requestId"] as? String ?? ""
      let allow = (userInfo["allow"] as? Bool) ?? false
      Task {
        _ = try? await DovoWatchStore.respondToApproval(
          machineId: machineId,
          requestId: requestId,
          allow: allow
        )
      }
      return
    }
    if action == "answerQuestion" {
      let machineId = userInfo["machineId"] as? String ?? ""
      let taskId = userInfo["taskId"] as? String ?? ""
      let questionId = userInfo["questionId"] as? String ?? ""
      let fieldId = userInfo["fieldId"] as? String ?? "0"
      let answer = userInfo["answer"] as? String ?? ""
      Task {
        _ = try? await DovoWatchStore.answerQuestion(
          machineId: machineId,
          taskId: taskId,
          questionId: questionId,
          fieldId: fieldId,
          answer: answer
        )
      }
      return
    }
    guard action == "startThread" else { return }
    let prompt = userInfo["prompt"] as? String ?? ""
    let machineId = userInfo["machineId"] as? String
    let projectId = userInfo["projectId"] as? String
    let modelId = userInfo["modelId"] as? String
    let taskId = userInfo["taskId"] as? String
    let messageId = userInfo["messageId"] as? String
    Task {
      do {
        let result = try await DovoWatchStore.startThread(
          prompt: prompt,
          machineId: machineId,
          projectId: projectId,
          modelId: modelId,
          taskId: taskId,
          messageId: messageId
        )
        session.transferUserInfo([
          "action": "queuedStartStatus",
          "taskId": result.taskId,
          "ok": true,
          "machineName": result.machineName,
          "projectName": result.projectName,
        ])
      } catch {
        session.transferUserInfo([
          "action": "queuedStartStatus",
          "taskId": taskId ?? "",
          "ok": false,
          "error": error.localizedDescription,
        ])
      }
    }
  }
}
