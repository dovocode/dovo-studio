import AppIntents
import Foundation
import SwiftUI
import WatchConnectivity
import WatchKit

// MARK: - Watch Catalog Models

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
  let token: String
  let online: Bool
  let quickAiSupported: Bool
  let threadStartSupported: Bool
  let autoProjectSupported: Bool
  let scratchRepositoryId: String
  let projects: [DovoWatchProject]
  let models: [DovoWatchModel]
  let defaultModelId: String?
}

struct DovoWatchCatalog: Codable {
  let updatedAt: String
  let selectedMachineId: String?
  let machines: [DovoWatchMachine]
}

struct WatchStartedThread: Identifiable, Codable {
  let id: String
  let prompt: String
  let projectName: String
  let machineName: String
  let createdAt: Date
  let queued: Bool
}

// MARK: - WatchConnectivity + Direct HTTP(S) Session Manager

@MainActor
final class DovoWatchSessionManager: NSObject, ObservableObject, WCSessionDelegate {
  static let shared = DovoWatchSessionManager()

  @Published var catalog: DovoWatchCatalog?
  @Published var selectedMachineId: String?
  @Published var selectedProjectId: String?
  @Published var selectedModelId: String?
  @Published var isReachable: Bool = false
  @Published var isSending: Bool = false
  @Published var statusMessage: String?
  @Published var statusIsError: Bool = false
  @Published var recentThreads: [WatchStartedThread] = []

  private static let catalogStorageKey = "dovo.watch.catalogJson"
  private static let recentStorageKey = "dovo.watch.recentThreads"

  private override init() {
    super.init()
    loadCachedState()
    activateSession()
  }

  private func activateSession() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    session.delegate = self
    session.activate()
  }

  private func loadCachedState() {
    if let json = UserDefaults.standard.string(forKey: Self.catalogStorageKey),
      let data = json.data(using: .utf8),
      let decoded = try? JSONDecoder().decode(DovoWatchCatalog.self, from: data)
    {
      applyCatalog(decoded)
    }
    if let data = UserDefaults.standard.data(forKey: Self.recentStorageKey),
      let items = try? JSONDecoder().decode([WatchStartedThread].self, from: data)
    {
      recentThreads = items
    }
  }

  private func applyCatalog(_ next: DovoWatchCatalog) {
    catalog = next
    ensureValidSelection()
  }

  private func persistCatalogJson(_ json: String) {
    UserDefaults.standard.set(json, forKey: Self.catalogStorageKey)
    if let data = json.data(using: .utf8),
      let decoded = try? JSONDecoder().decode(DovoWatchCatalog.self, from: data)
    {
      applyCatalog(decoded)
    }
  }

  private func recordStartedThread(_ entry: WatchStartedThread) {
    recentThreads.insert(entry, at: 0)
    if recentThreads.count > 10 {
      recentThreads = Array(recentThreads.prefix(10))
    }
    if let data = try? JSONEncoder().encode(recentThreads) {
      UserDefaults.standard.set(data, forKey: Self.recentStorageKey)
    }
  }

  func ensureValidSelection() {
    guard let machines = catalog?.machines, !machines.isEmpty else {
      selectedMachineId = nil
      selectedProjectId = nil
      selectedModelId = nil
      return
    }
    if selectedMachineId == nil || !machines.contains(where: { $0.id == selectedMachineId }) {
      selectedMachineId =
        catalog?.selectedMachineId
        ?? machines.first(where: { $0.online })?.id
        ?? machines.first?.id
    }
    guard let machine = selectedMachine else { return }
    if selectedProjectId == nil || !machine.projects.contains(where: { $0.id == selectedProjectId }) {
      selectedProjectId =
        machine.projects.first(where: { $0.kind == "scratch" })?.id
        ?? machine.projects.first?.id
    }
    if selectedModelId == nil || !machine.models.contains(where: { $0.id == selectedModelId }) {
      selectedModelId = machine.defaultModelId ?? machine.models.first?.id
    }
  }

  var selectedMachine: DovoWatchMachine? {
    guard let machines = catalog?.machines else { return nil }
    if let id = selectedMachineId, let match = machines.first(where: { $0.id == id }) {
      return match
    }
    return machines.first(where: { $0.online }) ?? machines.first
  }

  var selectedProject: DovoWatchProject? {
    guard let machine = selectedMachine else { return nil }
    if let id = selectedProjectId, let match = machine.projects.first(where: { $0.id == id }) {
      return match
    }
    return machine.projects.first(where: { $0.kind == "scratch" }) ?? machine.projects.first
  }

  var selectedModel: DovoWatchModel? {
    guard let machine = selectedMachine else { return nil }
    if let id = selectedModelId, let match = machine.models.first(where: { $0.id == id }) {
      return match
    }
    return machine.models.first
  }

  func selectProject(_ project: DovoWatchProject, on machine: DovoWatchMachine) {
    let machineChanged = selectedMachineId != machine.id
    selectedMachineId = machine.id
    selectedProjectId = project.id
    if machineChanged {
      selectedModelId = machine.defaultModelId ?? machine.models.first?.id
    }
    WKInterfaceDevice.current().play(.click)
  }

  func selectMachine(_ machine: DovoWatchMachine) {
    selectedMachineId = machine.id
    selectedProjectId =
      machine.projects.first(where: { $0.kind == "scratch" })?.id ?? machine.projects.first?.id
    selectedModelId = machine.defaultModelId ?? machine.models.first?.id
    WKInterfaceDevice.current().play(.click)
  }

  func requestSyncFromPhone() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    guard session.activationState == .activated, session.isReachable else { return }
    session.sendMessage(
      ["action": "syncCatalog"],
      replyHandler: { [weak self] reply in
        Task { @MainActor in
          if let json = reply["catalogJson"] as? String {
            self?.persistCatalogJson(json)
          }
        }
      },
      errorHandler: { _ in }
    )
  }

  func startThread(prompt rawPrompt: String) async {
    let prompt = rawPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !prompt.isEmpty, !isSending else { return }
    isSending = true
    statusIsError = false
    statusMessage = "Starting…"
    defer { isSending = false }

    let machine = selectedMachine
    let project = selectedProject
    let model = selectedModel
    let machineId = machine?.id
    let projectId = project?.id
    let modelId = model?.id
    let projectLabel = project?.kind == "scratch" ? "No Project" : (project?.name ?? "No Project")
    let machineLabel = machine?.name ?? "Computer"

    // Route 1: Interactive iPhone relay via WatchConnectivity (works over Bluetooth + iPhone Tailscale/NetBird/LAN).
    if WCSession.isSupported(), WCSession.default.activationState == .activated,
      WCSession.default.isReachable
    {
      var payload: [String: Any] = ["action": "startThread", "prompt": prompt]
      if let machineId { payload["machineId"] = machineId }
      if let projectId { payload["projectId"] = projectId }
      if let modelId { payload["modelId"] = modelId }

      let reply: Result<[String: Any], Error> = await withCheckedContinuation { continuation in
        WCSession.default.sendMessage(
          payload,
          replyHandler: { response in
            continuation.resume(returning: .success(response))
          },
          errorHandler: { error in
            continuation.resume(returning: .failure(error))
          }
        )
      }

      switch reply {
      case .success(let response):
        if (response["ok"] as? Bool) == true {
          let taskId = (response["taskId"] as? String) ?? UUID().uuidString.lowercased()
          let mName = (response["machineName"] as? String) ?? machineLabel
          let pName = (response["projectName"] as? String) ?? projectLabel
          statusIsError = false
          statusMessage = pName == "No Project" ? "Started on \(mName)" : "Started in \(pName)"
          recordStartedThread(
            WatchStartedThread(
              id: taskId,
              prompt: prompt,
              projectName: pName,
              machineName: mName,
              createdAt: Date(),
              queued: false
            )
          )
          WKInterfaceDevice.current().play(.success)
          return
        }
        let errMsg = (response["error"] as? String) ?? "Could not start thread."
        statusIsError = true
        statusMessage = errMsg
        WKInterfaceDevice.current().play(.failure)
        return
      case .failure:
        // Fall through to standalone Wi-Fi HTTP(S) or background queue.
        break
      }
    }

    // Route 2: Direct HTTP(S) from Apple Watch on Wi-Fi (preserves HTTP for LAN/VPN).
    if let machine, machine.online, !machine.address.isEmpty,
      !machine.address.hasPrefix("dovo-peer://"), let project, let model
    {
      do {
        let taskId = try await startDirectlyOverHTTP(
          machine: machine,
          project: project,
          model: model,
          prompt: prompt
        )
        statusIsError = false
        statusMessage =
          projectLabel == "No Project" ? "Started on \(machine.name)" : "Started in \(projectLabel)"
        recordStartedThread(
          WatchStartedThread(
            id: taskId,
            prompt: prompt,
            projectName: projectLabel,
            machineName: machine.name,
            createdAt: Date(),
            queued: false
          )
        )
        WKInterfaceDevice.current().play(.success)
        return
      } catch {
        statusIsError = true
        statusMessage = error.localizedDescription
        WKInterfaceDevice.current().play(.failure)
        return
      }
    }

    // Route 3: Queue for iPhone background delivery via WatchConnectivity transferUserInfo.
    if WCSession.isSupported(), WCSession.default.activationState == .activated {
      var userInfo: [String: Any] = ["action": "startThread", "prompt": prompt]
      if let machineId { userInfo["machineId"] = machineId }
      if let projectId { userInfo["projectId"] = projectId }
      if let modelId { userInfo["modelId"] = modelId }
      WCSession.default.transferUserInfo(userInfo)
      statusIsError = false
      statusMessage = "Queued for iPhone"
      recordStartedThread(
        WatchStartedThread(
          id: UUID().uuidString.lowercased(),
          prompt: prompt,
          projectName: projectLabel,
          machineName: machineLabel,
          createdAt: Date(),
          queued: true
        )
      )
      WKInterfaceDevice.current().play(.notification)
      return
    }

    statusIsError = true
    statusMessage = "Open Dovo Studio on iPhone to sync."
    WKInterfaceDevice.current().play(.failure)
  }

  private func startDirectlyOverHTTP(
    machine: DovoWatchMachine,
    project: DovoWatchProject,
    model: DovoWatchModel,
    prompt: String
  ) async throws -> String {
    let taskId = UUID().uuidString.lowercased()
    let messageId = UUID().uuidString.lowercased()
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
      "title": String(prompt.prefix(80)),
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
    if let acp = model.acpInstallationId, !acp.isEmpty { turnSettings["acpInstallationId"] = acp }

    let base = machine.address.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard let url = URL(string: "\(base)/api/tasks/message") else {
      throw NSError(domain: "DovoWatch", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid computer address."])
    }
    var req = URLRequest(url: url, timeoutInterval: 25)
    req.httpMethod = "POST"
    req.setValue("Bearer \(machine.token)", forHTTPHeaderField: "Authorization")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    let body: [String: Any] = [
      "id": taskId,
      "messageId": messageId,
      "text": prompt,
      "attachmentIds": [],
      "turnSettings": turnSettings,
      "createTask": taskObj,
    ]
    req.httpBody = try JSONSerialization.data(withJSONObject: body)
    let (_, response) = try await URLSession.shared.data(for: req)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard (200..<300).contains(status) else {
      throw NSError(domain: "DovoWatch", code: status, userInfo: [NSLocalizedDescriptionKey: "HTTP \(status)"])
    }
    return taskId
  }

  // MARK: - WCSessionDelegate

  nonisolated func session(
    _ session: WCSession,
    activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    Task { @MainActor in
      self.isReachable = session.isReachable
      if let json = session.receivedApplicationContext["catalogJson"] as? String {
        self.persistCatalogJson(json)
      }
      if activationState == .activated && session.isReachable {
        self.requestSyncFromPhone()
      }
    }
  }

  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    Task { @MainActor in
      self.isReachable = session.isReachable
      if session.isReachable {
        self.requestSyncFromPhone()
      }
    }
  }

  nonisolated func session(
    _ session: WCSession,
    didReceiveApplicationContext applicationContext: [String: Any]
  ) {
    Task { @MainActor in
      if let json = applicationContext["catalogJson"] as? String {
        self.persistCatalogJson(json)
      }
    }
  }
}

// MARK: - Watch-Native AppIntent (Apple Watch Ultra Action Button & Smart Stack)

@available(watchOS 10.0, *)
struct StartThreadOnWatchIntent: AppIntent {
  static var title: LocalizedStringResource = "Start Dovo Thread"
  static var description = IntentDescription("Dictate a prompt on Apple Watch to start a Dovo Studio thread.")
  static var openAppWhenRun: Bool = false

  @Parameter(
    title: "Prompt",
    requestValueDialog: IntentDialog("What would you like to work on?")
  )
  var prompt: String

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await DovoWatchSessionManager.shared.startThread(prompt: prompt)
    let msg = DovoWatchSessionManager.shared.statusMessage ?? "Started thread."
    return .result(dialog: IntentDialog(stringLiteral: msg))
  }
}

@main
struct DovoWatchApp: App {
  @StateObject private var manager = DovoWatchSessionManager.shared

  var body: some Scene {
    WindowGroup {
      WatchStartThreadView(manager: manager)
    }
  }
}
