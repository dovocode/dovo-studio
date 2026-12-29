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
  let status: String?
  let queueCount: Int?
}

struct DovoWatchDecisionDeckItem: Codable, Identifiable, Equatable {
  let id: String
  let kind: String
  let runtimeId: String
  let machineName: String
  let taskId: String?
  let title: String
  let summary: String
  let urgency: String
  let createdAt: String
}

struct DovoWatchCatalog: Codable {
  let updatedAt: String
  let selectedMachineId: String?
  let machines: [DovoWatchMachine]
  let attentionItems: [DovoWatchAttentionItem]?
  let recentThreads: [DovoWatchRecentThread]?
  let decisionDeckItems: [DovoWatchDecisionDeckItem]?
  let panicKillSwitchSupported: Bool?
}

/// Summary the app writes for its widgets. `DovoWatchComplication.swift` declares the same fields
/// because the widget extension is a separate target.
struct DovoWatchWidgetSnapshot: Codable, Equatable {
  let waitingCount: Int
  let runningCount: Int
  let onlineMachines: Int
  let totalMachines: Int
  let selectedMachineName: String?
  let topAttentionTitle: String?
  let topAttentionThread: String?
  let topAttentionMachine: String?
  let topAttentionKind: String?
  let topRunningTitle: String?
  let topRunningProject: String?
  let topRunningMachine: String?
  let updatedAt: String

  init(
    catalog: DovoWatchCatalog?,
    attentionItems: [DovoWatchAttentionItem],
    selectedMachineName: String?,
    updatedAt: String
  ) {
    let machines = catalog?.machines ?? []
    let threads = catalog?.recentThreads ?? []
    let running = threads.filter { $0.status == "running" }
    let topAttention = attentionItems.first
    let topThread = running.first ?? threads.first
    self.waitingCount = attentionItems.count
    self.runningCount = running.count
    self.onlineMachines = machines.filter { $0.online }.count
    self.totalMachines = machines.count
    self.selectedMachineName = selectedMachineName
    self.topAttentionTitle = topAttention?.title
    self.topAttentionThread = topAttention?.threadTitle
    self.topAttentionMachine = topAttention?.machineName
    self.topAttentionKind = topAttention?.kind
    self.topRunningTitle = topThread?.title
    self.topRunningProject = topThread?.projectName
    self.topRunningMachine = topThread?.machineName
    self.updatedAt = updatedAt
  }
}

struct WatchStartedThread: Identifiable, Codable {
  let id: String
  let prompt: String
  let projectName: String
  let machineName: String
  let createdAt: Date
  var queued: Bool
  var error: String?
  var status: String? = nil
}

/// Part of the app that a widget tap brings into view.
enum WatchFocusTarget: String {
  case start
  case attention
  case panic

  init?(url: URL) {
    guard url.scheme == "dovo-watch", let host = url.host else { return nil }
    self.init(rawValue: host)
  }
}

/// One reply to an attention item, in the forms that the iPhone and the runtime accept.
private struct WatchAttentionReply {
  let relayMessage: [String: Any]
  let request: WatchRuntimeRequest
  let sentStatus: String
  let queuedStatus: String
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
  @Published var isPanicExecuting: Bool = false
  @Published var focusTarget: WatchFocusTarget?

  private static let catalogStorageKey = "dovo.watch.catalogJson"
  private static let recentStorageKey = "dovo.watch.recentThreads"
  private static let pendingDraftStorageKey = "dovo.watch.pendingDraft"
  private static let selectedMachineStorageKey = "dovo.watch.selectedMachineId"
  private static let selectedProjectStorageKey = "dovo.watch.selectedProjectId"
  private static let selectedModelStorageKey = "dovo.watch.selectedModelId"
  private static let widgetSnapshotKey = "dovo.watch.widgetSnapshot"
  // Widgets from earlier builds read these two keys.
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
    if let data = UserDefaults.standard.data(forKey: Self.recentStorageKey),
      let items = try? JSONDecoder().decode([WatchStartedThread].self, from: data)
    {
      recentThreads = items
    }
    if let json = UserDefaults.standard.string(forKey: Self.catalogStorageKey),
      let data = json.data(using: .utf8),
      let decoded = try? JSONDecoder().decode(DovoWatchCatalog.self, from: data)
    {
      applyCatalog(decoded)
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
    updateComplicationSummary()
  }

  private func updateComplicationSummary() {
    let snapshot = DovoWatchWidgetSnapshot(
      catalog: catalog,
      attentionItems: visibleAttentionItems,
      selectedMachineName: selectedMachine?.name,
      updatedAt: ISO8601DateFormatter().string(from: Date())
    )
    let waiting = snapshot.waitingCount
    let summary = waiting > 0 ? "\(waiting) need you" : "All clear"
    let snapshotJson = (try? JSONEncoder().encode(snapshot)).flatMap {
      String(data: $0, encoding: .utf8)
    }
    let stores = [UserDefaults.standard, UserDefaults(suiteName: "group.com.dovo.studio")]
    for store in stores.compactMap({ $0 }) {
      store.set(waiting, forKey: Self.complicationWaitingKey)
      store.set(summary, forKey: Self.complicationSummaryKey)
      store.set(snapshotJson, forKey: Self.widgetSnapshotKey)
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
            error: nil,
            status: item.status
          )
        )
      }
      if recentThreads.count > 12 {
        recentThreads = Array(recentThreads.prefix(12))
      }
    }
    let statuses = Dictionary(
      (next.recentThreads ?? []).map { ($0.id, $0.status) },
      uniquingKeysWith: { first, _ in first }
    )
    recentThreads = recentThreads.map { thread in
      var updated = thread
      updated.status = statuses[thread.id] ?? nil
      return updated
    }
    ensureValidSelection()
    updateComplicationSummary()
  }

  /// Stores per-machine tokens in Watch Keychain and strips them before persisting catalog JSON in UserDefaults.
  private func persistCatalogJson(_ json: String) {
    guard let data = json.data(using: .utf8),
      let decoded = try? JSONDecoder().decode(DovoWatchCatalog.self, from: data)
    else { return }
    for machine in decoded.machines where !machine.token.isEmpty {
      WatchTokenKeychain.save(token: machine.token, for: machine.id)
    }
    let sanitizedMachines = decoded.machines.map { machine in
      var sanitized = machine
      sanitized.token = ""
      return sanitized
    }
    let sanitized = DovoWatchCatalog(
      updatedAt: decoded.updatedAt,
      selectedMachineId: decoded.selectedMachineId,
      machines: sanitizedMachines,
      attentionItems: decoded.attentionItems,
      recentThreads: decoded.recentThreads,
      decisionDeckItems: decoded.decisionDeckItems,
      panicKillSwitchSupported: decoded.panicKillSwitchSupported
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

  var visibleDecisionDeckItems: [DovoWatchDecisionDeckItem] {
    (catalog?.decisionDeckItems ?? []).filter { !dismissedAttentionIds.contains($0.id) }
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

  func selectModel(_ model: DovoWatchModel) {
    selectedModelId = model.id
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

    let machine = selectedMachine
    let project = selectedProject
    let model = selectedModel
    let machineId = machine?.id
    let projectId = project?.id
    let modelId = model?.id
    // Every route and retry of this start repeats the same IDs and creation time.
    let now = Date()
    let draft =
      existingDraft?.continuing(
        machineId: machineId, projectId: projectId, modelId: modelId, now: now)
      ?? WatchPendingDraft(
        prompt: prompt, machineId: machineId, projectId: projectId, modelId: modelId, now: now)
    savePendingDraft(draft)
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
        "createdAt": draft.createdAt,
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
    if let machine, machine.route.isDirect, let project, let model,
      !tokenForMachine(machine).isEmpty
    {
      do {
        try await WatchRuntimeRequest.send(
          WatchRuntimeRequest.startThread(
            taskId: draft.taskId,
            messageId: draft.messageId,
            createdAt: draft.createdAt,
            prompt: prompt,
            machine: machine,
            project: project,
            model: model
          ),
          to: machine,
          token: tokenForMachine(machine)
        )
        savePendingDraft(nil)
        statusIsError = false
        statusMessage =
          projectLabel == "No Project" ? "Started on \(machine.name)" : "Started in \(projectLabel)"
        recordStartedThread(
          WatchStartedThread(
            id: draft.taskId,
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
      } catch is KeyboardRuntimeRoute.Failure {
        // Nothing was sent, so the iPhone can still deliver the start later.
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
        "createdAt": draft.createdAt,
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
    await deliver(
      WatchAttentionReply(
        relayMessage: [
          "action": "respondApproval",
          "machineId": item.runtimeId,
          "requestId": item.id,
          "allow": allow,
        ],
        request: .approval(requestId: item.id, allow: allow),
        sentStatus: allow ? "Allowed" : "Denied",
        queuedStatus: allow ? "Allow once queued for iPhone" : "Deny queued for iPhone"
      ),
      for: item
    )
  }

  /// Answer a pending agent question via Watch quick-reply or dictation, with offline transferUserInfo queue (#43).
  func answerQuestion(_ item: DovoWatchAttentionItem, answer: String) async {
    let trimmed = answer.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    let fieldId = item.fieldId ?? "0"
    await deliver(
      WatchAttentionReply(
        relayMessage: [
          "action": "answerQuestion",
          "machineId": item.runtimeId,
          "taskId": item.taskId,
          "questionId": item.id,
          "fieldId": fieldId,
          "answer": trimmed,
        ],
        request: .answer(
          taskId: item.taskId, questionId: item.id, fieldId: fieldId, value: trimmed),
        sentStatus: "Reply sent",
        queuedStatus: "Reply queued for iPhone"
      ),
      for: item
    )
  }

  /// Resolve a Fleet Decision Deck card with distinct Watch haptic feedback (#284).
  func resolveDecisionDeckItem(_ item: DovoWatchDecisionDeckItem, decision: String) async {
    let requestId = UUID().uuidString.lowercased()
    let resolvedAt = WatchPendingDraft.timestamp(Date())
    let synthetic = DovoWatchAttentionItem(
      id: item.id,
      kind: item.kind,
      taskId: item.taskId ?? "",
      runtimeId: item.runtimeId,
      machineName: item.machineName,
      threadTitle: item.title,
      title: item.title,
      detail: item.summary,
      fieldId: nil
    )
    let sentStatus: String
    switch decision {
    case "approve": sentStatus = "Approved"
    case "deny": sentStatus = "Denied"
    case "snooze": sentStatus = "Snoozed"
    default: sentStatus = "Updated"
    }
    await deliver(
      WatchAttentionReply(
        relayMessage: [
          "action": "resolveDecisionDeck",
          "machineId": item.runtimeId,
          "itemId": item.id,
          "requestId": requestId,
          "decision": decision,
        ],
        request: .decisionDeckResolve(
          itemId: item.id,
          requestId: requestId,
          decision: decision,
          resolvedAt: resolvedAt
        ),
        sentStatus: sentStatus,
        queuedStatus: "\(sentStatus) queued for iPhone"
      ),
      for: synthetic
    )
  }

  /// Emergency kill-switch: pause all agents and relock every paired computer (#284).
  func triggerPanicPauseAndRelock() async {
    guard !isPanicExecuting else { return }
    isPanicExecuting = true
    statusIsError = false
    statusMessage = "Pausing all agents & relocking…"
    defer { isPanicExecuting = false }

    let reason = "Apple Watch emergency kill-switch"
    let session: WCSession? =
      WCSession.isSupported() && WCSession.default.activationState == .activated
      ? WCSession.default : nil

    if let session, session.isReachable {
      let response: [String: Any]? = await withCheckedContinuation { continuation in
        session.sendMessage(
          ["action": "panicPauseAll", "reason": reason],
          replyHandler: { continuation.resume(returning: $0) },
          errorHandler: { _ in continuation.resume(returning: nil) }
        )
      }
      if (response?["ok"] as? Bool) == true {
        let count = (response?["paused"] as? Int) ?? 1
        statusIsError = false
        statusMessage = "Paused & relocked (\(count))"
        WKInterfaceDevice.current().play(.notification)
        return
      }
    }

    var pausedCount = 0
    for machine in catalog?.machines ?? [] where machine.route.isDirect {
      let token = tokenForMachine(machine)
      guard !token.isEmpty else { continue }
      do {
        try await WatchRuntimeRequest.send(
          [.panicPauseAndRelock(reason: reason)], to: machine, token: token)
        pausedCount += 1
      } catch {
        continue
      }
    }
    if pausedCount > 0 {
      statusIsError = false
      statusMessage = "Paused & relocked (\(pausedCount))"
      WKInterfaceDevice.current().play(.notification)
      return
    }

    if let session {
      session.transferUserInfo(["action": "panicPauseAll", "reason": reason])
      statusIsError = false
      statusMessage = "Panic pause queued for iPhone"
      WKInterfaceDevice.current().play(.notification)
      return
    }

    showFailure("Could not reach paired computers.")
  }

  /// Tries the iPhone, then a direct connection, then the iPhone queue.
  private func deliver(_ reply: WatchAttentionReply, for item: DovoWatchAttentionItem) async {
    guard busyAttentionId == nil else { return }
    busyAttentionId = item.id
    defer { busyAttentionId = nil }
    let session: WCSession? =
      WCSession.isSupported() && WCSession.default.activationState == .activated
      ? WCSession.default : nil

    var phoneError: String?
    if let session, session.isReachable {
      let response: [String: Any]? = await withCheckedContinuation { continuation in
        session.sendMessage(
          reply.relayMessage,
          replyHandler: { continuation.resume(returning: $0) },
          errorHandler: { _ in continuation.resume(returning: nil) }
        )
      }
      if (response?["ok"] as? Bool) == true {
        finishAttention(item, status: reply.sentStatus, haptic: .success)
        requestSyncFromPhone()
        return
      }
      phoneError = response.map { ($0["error"] as? String) ?? "Could not send from iPhone." }
    }

    if let machine = catalog?.machines.first(where: { $0.id == item.runtimeId }),
      machine.route.isDirect
    {
      let token = tokenForMachine(machine)
      if !token.isEmpty {
        do {
          try await WatchRuntimeRequest.send([reply.request], to: machine, token: token)
          finishAttention(item, status: reply.sentStatus, haptic: .success)
          return
        } catch is KeyboardRuntimeRoute.Failure {
          // Nothing was sent, so the iPhone can still deliver the reply later.
        } catch {
          showFailure(error.localizedDescription)
          return
        }
      }
    }

    // The iPhone already tried and failed, so a queued copy would fail in the same way.
    if let phoneError {
      showFailure(phoneError)
      return
    }
    guard let session else {
      showFailure("iPhone not reachable.")
      return
    }
    session.transferUserInfo(reply.relayMessage)
    finishAttention(item, status: reply.queuedStatus, haptic: .notification)
  }

  private func finishAttention(
    _ item: DovoWatchAttentionItem, status: String, haptic: WKHapticType
  ) {
    dismissedAttentionIds.insert(item.id)
    updateComplicationSummary()
    statusIsError = false
    statusMessage = status
    WKInterfaceDevice.current().play(haptic)
  }

  private func showFailure(_ message: String) {
    statusIsError = true
    statusMessage = message
    WKInterfaceDevice.current().play(.failure)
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
    if (userInfo["action"] as? String) == "queuedInputFailed" {
      let itemId = userInfo["itemId"] as? String ?? ""
      let message = userInfo["error"] as? String ?? "Could not send from iPhone."
      Task { @MainActor in
        self.dismissedAttentionIds.remove(itemId)
        self.updateComplicationSummary()
        self.showFailure(message)
      }
      return
    }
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
struct PanicPauseFleetWatchIntent: AppIntent {
  static var title: LocalizedStringResource = "Pause All Agents & Relock"
  static var description = IntentDescription(
    "Emergency kill-switch pausing all Dovo Studio agents and relocking paired computers."
  )
  static var openAppWhenRun: Bool = false

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    await DovoWatchSessionManager.shared.triggerPanicPauseAndRelock()
    let msg = DovoWatchSessionManager.shared.statusMessage ?? "Paused all agents."
    return .result(dialog: IntentDialog(stringLiteral: msg))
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
    AppShortcut(
      intent: PanicPauseFleetWatchIntent(),
      phrases: [
        "Pause all agents in \(.applicationName)",
        "Emergency stop \(.applicationName)",
      ],
      shortTitle: "Panic Pause",
      systemImageName: "hand.raised.fill"
    )
  }
}

@main
struct DovoWatchApp: App {
  @StateObject private var manager = DovoWatchSessionManager.shared

  var body: some Scene {
    WindowGroup {
      WatchStartThreadView(manager: manager)
        .onOpenURL { url in
          manager.focusTarget = WatchFocusTarget(url: url)
        }
    }
  }
}
