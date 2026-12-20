import AppIntents
import Foundation
import Security
import SwiftUI
import WatchConnectivity
import WatchKit
import WidgetKit

// MARK: - Watch Keychain for Device Tokens

private enum WatchTokenKeychain {
  private static let service = "com.dovo.studio.watch.runtimeTokens"

  static func save(token: String, for machineId: String) {
    guard !token.isEmpty, let data = token.data(using: .utf8) else { return }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: machineId,
    ]
    SecItemDelete(query as CFDictionary)
    var add = query
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(add as CFDictionary, nil)
  }

  static func load(for machineId: String) -> String? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: machineId,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: AnyObject?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
      let data = item as? Data,
      let token = String(data: data, encoding: .utf8),
      !token.isEmpty
    else { return nil }
    return token
  }
}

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

struct DovoWatchAttentionItem: Codable, Identifiable, Equatable {
  let id: String
  let kind: String
  let taskId: String
  let runtimeId: String
  let machineName: String
  let threadTitle: String
  let title: String
  let detail: String
  let fieldId: String?
}

struct DovoWatchRecentThread: Codable, Identifiable, Equatable {
  let id: String
  let runtimeId: String
  let title: String
  let projectName: String
  let machineName: String
}

struct DovoWatchCatalog: Codable {
  let updatedAt: String
  let selectedMachineId: String?
  let machines: [DovoWatchMachine]
  let attentionItems: [DovoWatchAttentionItem]?
  let recentThreads: [DovoWatchRecentThread]?
}

struct WatchPendingDraft: Codable, Equatable {
  let taskId: String
  let messageId: String
  let prompt: String
}

struct WatchStartedThread: Identifiable, Codable {
  let id: String
  let prompt: String
  let projectName: String
  let machineName: String
  let createdAt: Date
  var queued: Bool
  var error: String?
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
  @Published var pendingDraft: WatchPendingDraft?
  @Published var dismissedAttentionIds: Set<String> = []
  @Published var busyAttentionId: String?

  private static let catalogStorageKey = "dovo.watch.catalogJson"
  private static let recentStorageKey = "dovo.watch.recentThreads"
  private static let pendingDraftStorageKey = "dovo.watch.pendingDraft"
  private static let selectedMachineStorageKey = "dovo.watch.selectedMachineId"
  private static let selectedProjectStorageKey = "dovo.watch.selectedProjectId"
  private static let selectedModelStorageKey = "dovo.watch.selectedModelId"
  private static let complicationWaitingKey = "dovo.watch.waitingCount"
  private static let complicationSummaryKey = "dovo.watch.complicationSummary"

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
    selectedMachineId = UserDefaults.standard.string(forKey: Self.selectedMachineStorageKey)
    selectedProjectId = UserDefaults.standard.string(forKey: Self.selectedProjectStorageKey)
    selectedModelId = UserDefaults.standard.string(forKey: Self.selectedModelStorageKey)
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
    if let data = UserDefaults.standard.data(forKey: Self.pendingDraftStorageKey),
      let draft = try? JSONDecoder().decode(WatchPendingDraft.self, from: data)
    {
      pendingDraft = draft
    }
  }

  private func savePendingDraft(_ draft: WatchPendingDraft?) {
    pendingDraft = draft
    if let draft, let data = try? JSONEncoder().encode(draft) {
      UserDefaults.standard.set(data, forKey: Self.pendingDraftStorageKey)
    } else {
      UserDefaults.standard.removeObject(forKey: Self.pendingDraftStorageKey)
    }
  }

  private func persistSelections() {
    UserDefaults.standard.set(selectedMachineId, forKey: Self.selectedMachineStorageKey)
    UserDefaults.standard.set(selectedProjectId, forKey: Self.selectedProjectStorageKey)
    UserDefaults.standard.set(selectedModelId, forKey: Self.selectedModelStorageKey)
  }

  private func updateComplicationSummary() {
    let waiting = visibleAttentionItems.count
    let summary = waiting > 0 ? "\(waiting) need you" : "All clear"
    UserDefaults.standard.set(waiting, forKey: Self.complicationWaitingKey)
    UserDefaults.standard.set(summary, forKey: Self.complicationSummaryKey)
    if let shared = UserDefaults(suiteName: "group.com.dovo.studio") {
      shared.set(waiting, forKey: Self.complicationWaitingKey)
      shared.set(summary, forKey: Self.complicationSummaryKey)
    }
    WidgetCenter.shared.reloadAllTimelines()
  }

  private func applyCatalog(_ next: DovoWatchCatalog) {
    catalog = next
    if let synced = next.recentThreads, !synced.isEmpty {
      let existingIds = Set(recentThreads.map { $0.id })
      for item in synced where !existingIds.contains(item.id) {
        recentThreads.append(
          WatchStartedThread(
            id: item.id,
            prompt: item.title,
            projectName: item.projectName,
            machineName: item.machineName,
            createdAt: Date(),
            queued: false,
            error: nil
          )
        )
      }
      if recentThreads.count > 12 {
        recentThreads = Array(recentThreads.prefix(12))
      }
    }
    ensureValidSelection()
    updateComplicationSummary()
  }

  /// Stores per-machine tokens in Watch Keychain and strips them before persisting catalog JSON in UserDefaults.
  private func persistCatalogJson(_ json: String) {
    guard let data = json.data(using: .utf8),
      let decoded = try? JSONDecoder().decode(DovoWatchCatalog.self, from: data)
    else { return }
    var sanitizedMachines: [DovoWatchMachine] = []
    for m in decoded.machines {
      if !m.token.isEmpty {
        WatchTokenKeychain.save(token: m.token, for: m.id)
      }
      sanitizedMachines.append(
        DovoWatchMachine(
          id: m.id,
          name: m.name,
          address: m.address,
          token: "",
          online: m.online,
          quickAiSupported: m.quickAiSupported,
          threadStartSupported: m.threadStartSupported,
          autoProjectSupported: m.autoProjectSupported,
          scratchRepositoryId: m.scratchRepositoryId,
          projects: m.projects,
          models: m.models,
          defaultModelId: m.defaultModelId
        )
      )
    }
    let sanitized = DovoWatchCatalog(
      updatedAt: decoded.updatedAt,
      selectedMachineId: decoded.selectedMachineId,
      machines: sanitizedMachines,
      attentionItems: decoded.attentionItems,
      recentThreads: decoded.recentThreads
    )
    if let encoded = try? JSONEncoder().encode(sanitized),
      let safeJson = String(data: encoded, encoding: .utf8)
    {
      UserDefaults.standard.set(safeJson, forKey: Self.catalogStorageKey)
    }
    applyCatalog(sanitized)
  }

  private func tokenForMachine(_ machine: DovoWatchMachine) -> String {
    if !machine.token.isEmpty { return machine.token }
    return WatchTokenKeychain.load(for: machine.id) ?? ""
  }

  var visibleAttentionItems: [DovoWatchAttentionItem] {
    (catalog?.attentionItems ?? []).filter { !dismissedAttentionIds.contains($0.id) }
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
    persistSelections()
    WKInterfaceDevice.current().play(.click)
  }

  func selectMachine(_ machine: DovoWatchMachine) {
    selectedMachineId = machine.id
    selectedProjectId =
      machine.projects.first(where: { $0.kind == "scratch" })?.id ?? machine.projects.first?.id
    selectedModelId = machine.defaultModelId ?? machine.models.first?.id
    persistSelections()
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

  func retryPendingDraft() async {
    guard let draft = pendingDraft else { return }
    await startThread(prompt: draft.prompt, existingDraft: draft)
  }

  func discardPendingDraft() {
    savePendingDraft(nil)
    if statusIsError {
      statusMessage = nil
      statusIsError = false
    }
  }

  func startThread(prompt rawPrompt: String, existingDraft: WatchPendingDraft? = nil) async {
    let prompt = rawPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !prompt.isEmpty, !isSending else { return }
    isSending = true
    statusIsError = false
    statusMessage = "Starting…"
    defer { isSending = false }

    // Generate taskId & messageId ONCE per draft attempt and reuse across all routes & retries.
    let draft =
      existingDraft
      ?? WatchPendingDraft(
        taskId: UUID().uuidString.lowercased(),
        messageId: UUID().uuidString.lowercased(),
        prompt: prompt
      )
    savePendingDraft(draft)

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
      var payload: [String: Any] = [
        "action": "startThread",
        "prompt": prompt,
        "taskId": draft.taskId,
        "messageId": draft.messageId,
      ]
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
          let taskId = (response["taskId"] as? String) ?? draft.taskId
          let mName = (response["machineName"] as? String) ?? machineLabel
          let pName = (response["projectName"] as? String) ?? projectLabel
          savePendingDraft(nil)
          statusIsError = false
          statusMessage = pName == "No Project" ? "Started on \(mName)" : "Started in \(pName)"
          recordStartedThread(
            WatchStartedThread(
              id: taskId,
              prompt: prompt,
              projectName: pName,
              machineName: mName,
              createdAt: Date(),
              queued: false,
              error: nil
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
        // Fall through to standalone Wi-Fi HTTP(S) or background queue with the SAME taskId & messageId.
        break
      }
    }

    // Route 2: Direct HTTP(S) from Apple Watch on Wi-Fi (preserves HTTP for LAN/VPN; treats `online` as a hint only).
    if let machine, !machine.address.isEmpty,
      !machine.address.hasPrefix("dovo-peer://"), let project, let model,
      !tokenForMachine(machine).isEmpty
    {
      do {
        let taskId = try await startDirectlyOverHTTP(
          machine: machine,
          project: project,
          model: model,
          draft: draft
        )
        savePendingDraft(nil)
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
            queued: false,
            error: nil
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
      var userInfo: [String: Any] = [
        "action": "startThread",
        "prompt": prompt,
        "taskId": draft.taskId,
        "messageId": draft.messageId,
      ]
      if let machineId { userInfo["machineId"] = machineId }
      if let projectId { userInfo["projectId"] = projectId }
      if let modelId { userInfo["modelId"] = modelId }
      WCSession.default.transferUserInfo(userInfo)
      savePendingDraft(nil)
      statusIsError = false
      statusMessage = "Queued for iPhone"
      recordStartedThread(
        WatchStartedThread(
          id: draft.taskId,
          prompt: prompt,
          projectName: projectLabel,
          machineName: machineLabel,
          createdAt: Date(),
          queued: true,
          error: nil
        )
      )
      WKInterfaceDevice.current().play(.notification)
      return
    }

    statusIsError = true
    statusMessage = "Open Dovo Studio on iPhone to sync."
    WKInterfaceDevice.current().play(.failure)
  }

  func respondToApproval(_ item: DovoWatchAttentionItem, allow: Bool) async {
    guard busyAttentionId == nil else { return }
    busyAttentionId = item.id
    defer { busyAttentionId = nil }

    // Try iPhone relay first.
    if WCSession.isSupported(), WCSession.default.activationState == .activated,
      WCSession.default.isReachable
    {
      let reply: Result<[String: Any], Error> = await withCheckedContinuation { continuation in
        WCSession.default.sendMessage(
          [
            "action": "respondApproval",
            "machineId": item.runtimeId,
            "requestId": item.id,
            "allow": allow,
          ],
          replyHandler: { continuation.resume(returning: .success($0)) },
          errorHandler: { continuation.resume(returning: .failure($0)) }
        )
      }
      if case .success(let res) = reply, (res["ok"] as? Bool) == true {
        dismissedAttentionIds.insert(item.id)
        statusIsError = false
        statusMessage = allow ? "Allowed" : "Denied"
        WKInterfaceDevice.current().play(.success)
        requestSyncFromPhone()
        return
      }
    }

    // Fallback: direct HTTP(S) from Watch.
    if let machine = catalog?.machines.first(where: { $0.id == item.runtimeId }),
      !machine.address.isEmpty,
      !machine.address.hasPrefix("dovo-peer://")
    {
      let token = tokenForMachine(machine)
      if !token.isEmpty {
        do {
          try await sendWatchJSON(
            baseAddress: machine.address,
            token: token,
            path: "/api/approvals",
            method: "POST",
            body: ["id": item.id, "allow": allow, "decision": allow ? "approve" : "deny"]
          )
          dismissedAttentionIds.insert(item.id)
          updateComplicationSummary()
          statusIsError = false
          statusMessage = allow ? "Allow once sent" : "Denied"
          WKInterfaceDevice.current().play(.success)
          return
        } catch {
          statusIsError = true
          statusMessage = error.localizedDescription
          WKInterfaceDevice.current().play(.failure)
          return
        }
      }
    }

    // Offline fallback: queue approval via WCSession.transferUserInfo so iPhone delivers it on reconnect (#43).
    if WCSession.isSupported(), WCSession.default.activationState == .activated {
      WCSession.default.transferUserInfo([
        "action": "respondApproval",
        "machineId": item.runtimeId,
        "requestId": item.id,
        "allow": allow,
      ])
      dismissedAttentionIds.insert(item.id)
      updateComplicationSummary()
      statusIsError = false
      statusMessage = allow ? "Allow once queued for iPhone" : "Deny queued for iPhone"
      WKInterfaceDevice.current().play(.notification)
      return
    }

    statusIsError = true
    statusMessage = "iPhone not reachable."
    WKInterfaceDevice.current().play(.failure)
  }

  /// Answer a pending agent question via Watch quick-reply or dictation, with offline transferUserInfo queue (#43).
  func answerQuestion(_ item: DovoWatchAttentionItem, answer: String) async {
    let trimmed = answer.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, busyAttentionId == nil else { return }
    busyAttentionId = item.id
    defer { busyAttentionId = nil }

    if WCSession.isSupported(), WCSession.default.activationState == .activated,
      WCSession.default.isReachable
    {
      let reply: Result<[String: Any], Error> = await withCheckedContinuation { continuation in
        WCSession.default.sendMessage(
          [
            "action": "answerQuestion",
            "machineId": item.runtimeId,
            "taskId": item.taskId,
            "questionId": item.id,
            "fieldId": item.fieldId ?? "0",
            "answer": trimmed,
          ],
          replyHandler: { continuation.resume(returning: .success($0)) },
          errorHandler: { continuation.resume(returning: .failure($0)) }
        )
      }
      if case .success(let res) = reply, (res["ok"] as? Bool) == true {
        dismissedAttentionIds.insert(item.id)
        updateComplicationSummary()
        statusIsError = false
        statusMessage = "Reply sent"
        WKInterfaceDevice.current().play(.success)
        requestSyncFromPhone()
        return
      }
    }

    if let machine = catalog?.machines.first(where: { $0.id == item.runtimeId }),
      !machine.address.isEmpty,
      !machine.address.hasPrefix("dovo-peer://")
    {
      let token = tokenForMachine(machine)
      if !token.isEmpty {
        do {
          try await sendWatchJSON(
            baseAddress: machine.address,
            token: token,
            path: "/api/notifications/answer",
            method: "POST",
            body: ["taskId": item.taskId, "id": item.id, "fieldId": item.fieldId ?? "0", "value": trimmed]
          )
          dismissedAttentionIds.insert(item.id)
          updateComplicationSummary()
          statusIsError = false
          statusMessage = "Reply sent"
          WKInterfaceDevice.current().play(.success)
          return
        } catch {
          statusIsError = true
          statusMessage = error.localizedDescription
          WKInterfaceDevice.current().play(.failure)
          return
        }
      }
    }

    if WCSession.isSupported(), WCSession.default.activationState == .activated {
      WCSession.default.transferUserInfo([
        "action": "answerQuestion",
        "machineId": item.runtimeId,
        "taskId": item.taskId,
        "questionId": item.id,
        "fieldId": item.fieldId ?? "0",
        "answer": trimmed,
      ])
      dismissedAttentionIds.insert(item.id)
      updateComplicationSummary()
      statusIsError = false
      statusMessage = "Reply queued for iPhone"
      WKInterfaceDevice.current().play(.notification)
      return
    }
  }

  private func sendWatchJSON(
    baseAddress: String,
    token: String,
    path: String,
    method: String,
    body: [String: Any]
  ) async throws {
    let base = baseAddress.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard let url = URL(string: "\(base)\(path)") else {
      throw NSError(domain: "DovoWatch", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid computer address."])
    }
    var req = URLRequest(url: url, timeoutInterval: 25)
    req.httpMethod = method
    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = try JSONSerialization.data(withJSONObject: body)
    let (_, response) = try await URLSession.shared.data(for: req)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard (200..<300).contains(status) else {
      throw NSError(domain: "DovoWatch", code: status, userInfo: [NSLocalizedDescriptionKey: "HTTP \(status)"])
    }
  }

  private func startDirectlyOverHTTP(
    machine: DovoWatchMachine,
    project: DovoWatchProject,
    model: DovoWatchModel,
    draft: WatchPendingDraft
  ) async throws -> String {
    let taskId = draft.taskId
    let messageId = draft.messageId
    let prompt = draft.prompt
    let token = tokenForMachine(machine)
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

    // Gate atomic `createTask` on `threadStartSupported` so older runtimes fall back cleanly.
    if machine.threadStartSupported {
      try await sendWatchJSON(
        baseAddress: machine.address,
        token: token,
        path: "/api/tasks/message",
        method: "POST",
        body: [
          "id": taskId,
          "messageId": messageId,
          "text": prompt,
          "attachmentIds": [],
          "turnSettings": turnSettings,
          "createTask": taskObj,
        ]
      )
    } else {
      try await sendWatchJSON(
        baseAddress: machine.address,
        token: token,
        path: "/api/workspace",
        method: "PATCH",
        body: [
          "collection": "tasks",
          "id": taskId,
          "create": taskObj,
          "changes": [:],
        ]
      )
      try await sendWatchJSON(
        baseAddress: machine.address,
        token: token,
        path: "/api/tasks/message",
        method: "POST",
        body: [
          "id": taskId,
          "messageId": messageId,
          "text": prompt,
          "attachmentIds": [],
          "turnSettings": turnSettings,
        ]
      )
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

  nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    guard (userInfo["action"] as? String) == "queuedStartStatus" else { return }
    let taskId = userInfo["taskId"] as? String ?? ""
    let ok = (userInfo["ok"] as? Bool) ?? false
    let errMsg = userInfo["error"] as? String
    Task { @MainActor in
      if let idx = self.recentThreads.firstIndex(where: { $0.id == taskId }) {
        self.recentThreads[idx].queued = false
        self.recentThreads[idx].error = ok ? nil : (errMsg ?? "Failed on iPhone")
        if let data = try? JSONEncoder().encode(self.recentThreads) {
          UserDefaults.standard.set(data, forKey: Self.recentStorageKey)
        }
      }
      if !ok, let errMsg {
        self.statusIsError = true
        self.statusMessage = errMsg
        WKInterfaceDevice.current().play(.failure)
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

@available(watchOS 10.0, *)
struct CheckWatchAttentionIntent: AppIntent {
  static var title: LocalizedStringResource = "Check Dovo Attention"
  static var description = IntentDescription("Check how many Dovo Studio agents need you right now.")
  static var openAppWhenRun: Bool = false

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let count = DovoWatchSessionManager.shared.visibleAttentionItems.count
    let summary = count > 0 ? "\(count) need you in Dovo Studio." : "All clear in Dovo Studio."
    return .result(dialog: IntentDialog(stringLiteral: summary))
  }
}

@available(watchOS 10.0, *)
struct DovoWatchShortcutsProvider: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: StartThreadOnWatchIntent(),
      phrases: [
        "Start a thread in \(.applicationName)",
        "Dictate a thread in \(.applicationName)",
      ],
      shortTitle: "Start Thread",
      systemImageName: "mic.fill"
    )
    AppShortcut(
      intent: CheckWatchAttentionIntent(),
      phrases: [
        "Who needs me in \(.applicationName)",
        "Check \(.applicationName) agents",
      ],
      shortTitle: "Needs You",
      systemImageName: "bell.badge"
    )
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
