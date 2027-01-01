import AppIntents
import CoreSpotlight
internal import Expo
import Foundation
import Security
import UIKit
import UniformTypeIdentifiers

@available(iOS 16.4, *)
enum DovoShortcutURLRouter {
  static let maxQuickAiTextLength = 16_000
  static let maxSearchQueryLength = 500

  static func clamped(_ value: String?, limit: Int) -> String? {
    guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines),
      !trimmed.isEmpty
    else {
      return nil
    }
    return String(trimmed.prefix(limit))
  }

  // Foundation allows literal plus signs in queries. The launcher's URLSearchParams reads them as spaces.
  static func launcherURL(_ input: URLComponents) -> URL? {
    var components = input
    components.percentEncodedQuery = input.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
    return components.url
  }

  static func quickAiURL(question: String?, context: String?) -> URL? {
    var components = URLComponents()
    components.scheme = "dovo"
    components.host = "quick-ai"
    var items: [URLQueryItem] = []
    if let cleanedQuestion = clamped(question, limit: maxQuickAiTextLength) {
      items.append(URLQueryItem(name: "question", value: cleanedQuestion))
    }
    if let cleanedContext = clamped(context, limit: maxQuickAiTextLength) {
      items.append(URLQueryItem(name: "context", value: cleanedContext))
    }
    if !items.isEmpty {
      components.queryItems = items
    }
    return launcherURL(components)
  }

  static func searchURL(query: String?) -> URL? {
    var components = URLComponents()
    components.scheme = "dovo"
    components.host = "search"
    if let cleanedQuery = clamped(query, limit: maxSearchQueryLength) {
      components.queryItems = [URLQueryItem(name: "query", value: cleanedQuery)]
    }
    return launcherURL(components)
  }

  static func threadURL(threadId: String, runtimeId: String? = nil, message: String? = nil) -> URL? {
    guard let cleanedId = clamped(threadId, limit: 200) else { return nil }
    var components = URLComponents()
    components.scheme = "dovo"
    components.host = "thread"
    var items: [URLQueryItem] = [URLQueryItem(name: "id", value: cleanedId)]
    if let cleanedRuntimeId = clamped(runtimeId, limit: 200) {
      items.append(URLQueryItem(name: "runtimeId", value: cleanedRuntimeId))
    }
    if let cleanedMessage = clamped(message, limit: maxQuickAiTextLength) {
      items.append(URLQueryItem(name: "draft", value: cleanedMessage))
      items.append(URLQueryItem(name: "receipt", value: UUID().uuidString))
    }
    components.queryItems = items
    return launcherURL(components)
  }

  static func newThreadURL(project: String?, message: String?) -> URL? {
    var components = URLComponents()
    components.scheme = "dovo"
    components.host = "new"
    var items: [URLQueryItem] = []
    if let cleanedProject = clamped(project, limit: 200) {
      items.append(URLQueryItem(name: "project", value: cleanedProject))
    }
    if let cleanedMessage = clamped(message, limit: maxQuickAiTextLength) {
      items.append(URLQueryItem(name: "draft", value: cleanedMessage))
    }
    if !items.isEmpty { components.queryItems = items }
    return launcherURL(components)
  }

  /// Automations belong to one computer, so only a link with a computer opens the automation itself.
  static func automationURL(flowId: String, runtimeId: String?) -> URL? {
    guard let cleanedId = clamped(flowId, limit: 200) else { return nil }
    var components = URLComponents()
    components.scheme = "dovo"
    var segment = CharacterSet.urlPathAllowed
    segment.remove("/")
    if let cleanedRuntimeId = clamped(runtimeId, limit: 200),
      let runtime = cleanedRuntimeId.addingPercentEncoding(withAllowedCharacters: segment),
      let flow = cleanedId.addingPercentEncoding(withAllowedCharacters: segment)
    {
      components.host = "settings"
      components.percentEncodedPath = "/automations/\(runtime)/\(flow)"
      return components.url
    }
    components.host = "automation"
    components.queryItems = [URLQueryItem(name: "id", value: cleanedId)]
    return launcherURL(components)
  }

  static func checkAgentsURL() -> URL? {
    var components = URLComponents()
    components.scheme = "dovo"
    components.host = "agents"
    return launcherURL(components)
  }

  @MainActor
  static func open(_ url: URL) {
    if let appDelegate = UIApplication.shared.delegate as? AppDelegate {
      _ = appDelegate.application(UIApplication.shared, open: url, options: [:])
      return
    }
    UIApplication.shared.open(url, options: [:], completionHandler: nil)
  }
}

@available(iOS 16.4, *)
struct OpenDovoQuickAIIntent: AppIntent {
  static var title: LocalizedStringResource = "Ask Dovo Quick AI"
  static var description = IntentDescription(
    "Open Dovo Quick AI to review and ask a question on a paired computer without starting a thread."
  )
  static var openAppWhenRun: Bool = true

  @Parameter(
    title: "Question",
    description: "Optional question to prefill in Quick AI. Dovo opens for review and never sends automatically."
  )
  var question: String?

  @Parameter(
    title: "Attached Text",
    description: "Optional context to attach in Quick AI before you review and ask."
  )
  var context: String?

  static var parameterSummary: some ParameterSummary {
    Summary("Open Dovo Quick AI") {
      \.$question
      \.$context
    }
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    if let url = DovoShortcutURLRouter.quickAiURL(question: question, context: context) {
      DovoShortcutURLRouter.open(url)
    }
    return .result()
  }
}

@available(iOS 16.4, *)
struct OpenDovoSearchIntent: AppIntent {
  static var title: LocalizedStringResource = "Search Dovo"
  static var description = IntentDescription(
    "Open Dovo launcher search to find threads, terminals, projects, and commands."
  )
  static var openAppWhenRun: Bool = true

  @Parameter(
    title: "Query",
    description: "Optional search text to prefill in the Dovo launcher."
  )
  var query: String?

  static var parameterSummary: some ParameterSummary {
    Summary("Search Dovo") {
      \.$query
    }
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    if let url = DovoShortcutURLRouter.searchURL(query: query) {
      DovoShortcutURLRouter.open(url)
    }
    return .result()
  }
}

@available(iOS 16.4, *)
struct SendMessageToThreadIntent: AppIntent {
  static var title: LocalizedStringResource = "Send Message to Agent"
  static var description = IntentDescription(
    "Open a Dovo thread with a prefilled message ready for review."
  )
  static var openAppWhenRun: Bool = true

  @Parameter(title: "Thread ID")
  var threadId: String

  @Parameter(title: "Message")
  var message: String

  @MainActor
  func perform() async throws -> some IntentResult {
    if let url = DovoShortcutURLRouter.threadURL(threadId: threadId, message: message) {
      DovoShortcutURLRouter.open(url)
    }
    return .result()
  }
}

@available(iOS 16.4, *)
struct StartThreadIntent: AppIntent {
  static var title: LocalizedStringResource = "Start Chat"
  static var description = IntentDescription(
    "Start a new coding thread in Dovo Studio for a project."
  )
  static var openAppWhenRun: Bool = true

  @Parameter(title: "Project")
  var project: String?

  @Parameter(title: "Message")
  var message: String?

  @MainActor
  func perform() async throws -> some IntentResult {
    if let url = DovoShortcutURLRouter.newThreadURL(project: project, message: message) {
      DovoShortcutURLRouter.open(url)
    }
    return .result()
  }
}

@available(iOS 16.4, *)
struct RunAutomationIntent: AppIntent {
  static var title: LocalizedStringResource = "Run Scheduled Task"
  static var description = IntentDescription(
    "Open an automation in Dovo Studio to run or review it."
  )
  static var openAppWhenRun: Bool = true

  @Parameter(title: "Automation ID")
  var automationId: String

  @Parameter(title: "Computer")
  var computer: DovoWatchMachineEntity?

  @MainActor
  func perform() async throws -> some IntentResult {
    let computers = try await DovoWatchMachineQuery().suggestedEntities()
    let owner: DovoWatchMachineEntity?
    if let computer {
      owner = computer
    } else if computers.count > 1 {
      owner = try await $computer.requestDisambiguation(
        among: computers, dialog: "Which computer has this automation?")
    } else {
      owner = computers.first
    }
    if let url = DovoShortcutURLRouter.automationURL(flowId: automationId, runtimeId: owner?.id) {
      DovoShortcutURLRouter.open(url)
    }
    return .result()
  }
}

@available(iOS 16.4, *)
struct OpenThreadIntent: AppIntent {
  static var title: LocalizedStringResource = "Open Thread"
  static var description = IntentDescription("Jump straight to a Dovo Studio thread.")
  static var openAppWhenRun: Bool = true

  @Parameter(title: "Thread ID")
  var threadId: String

  @MainActor
  func perform() async throws -> some IntentResult {
    if let url = DovoShortcutURLRouter.threadURL(threadId: threadId) {
      DovoShortcutURLRouter.open(url)
    }
    return .result()
  }
}

@available(iOS 16.4, *)
private struct ShortcutCatalogFile: Decodable {
  struct ThreadItem: Decodable {
    let id: String
    let runtimeId: String
    let title: String
    let projectName: String
    let machineName: String
  }
  struct ProjectItem: Decodable {
    let id: String
    let name: String
  }
  struct MachineItem: Decodable {
    let id: String
    let name: String
    let address: String
    let token: String
    let online: Bool
    let projects: [ProjectItem]
  }
  struct AttentionItem: Decodable {
    let id: String
    let title: String
  }
  let updatedAt: String?
  let recentThreads: [ThreadItem]?
  let machines: [MachineItem]?
  let attentionItems: [AttentionItem]?
  let pendingCount: Int?
}

@available(iOS 16.4, *)
enum DovoSpotlightIndexer {
  static let domainIdentifier = "com.dovo.studio.threads"

  /// Index recent threads into iOS Spotlight (`CSSearchableIndex`) (#49). Replaces the whole domain,
  /// so a deleted thread or a removed computer leaves no result that opens nothing.
  static func indexRecentThreads() {
    // Without a readable catalog, the current entries are the best ones available.
    guard DovoShortcutThreadCache.loadCatalog() != nil else { return }
    let threads = DovoShortcutThreadCache.loadRecentThreads()
    let items: [CSSearchableItem] = threads.prefix(50).map { thread in
      let attrs = CSSearchableItemAttributeSet(contentType: UTType.text)
      attrs.title = thread.title
      attrs.contentDescription = thread.subtitle
      attrs.keywords = ["Dovo", "Thread", thread.title, thread.subtitle]
      return CSSearchableItem(
        uniqueIdentifier: "dovo-thread:\(thread.runtimeId):\(thread.id)",
        domainIdentifier: domainIdentifier,
        attributeSet: attrs
      )
    }
    let index = CSSearchableIndex.default()
    index.deleteSearchableItems(withDomainIdentifiers: [domainIdentifier]) { error in
      guard error == nil, !items.isEmpty else { return }
      index.indexSearchableItems(items, completionHandler: nil)
    }
  }
}

@available(iOS 16.4, *)
struct DovoProjectEntity: AppEntity, Identifiable {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Project"
  static var defaultQuery = DovoProjectQuery()

  let id: String
  let name: String
  let machineName: String

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(name)", subtitle: "\(machineName)")
  }
}

@available(iOS 16.4, *)
struct DovoProjectQuery: EntityQuery, EntityStringQuery {
  private func loadAll() -> [DovoProjectEntity] {
    guard let catalog = DovoShortcutThreadCache.loadCatalog() else { return [] }
    return (catalog.machines ?? []).flatMap { machine in
      machine.projects.map { DovoProjectEntity(id: $0.id, name: $0.name, machineName: machine.name) }
    }
  }
  func entities(for identifiers: [String]) async throws -> [DovoProjectEntity] {
    loadAll().filter { identifiers.contains($0.id) }
  }
  func entities(matching string: String) async throws -> [DovoProjectEntity] {
    let q = string.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return q.isEmpty ? loadAll() : loadAll().filter { $0.name.lowercased().contains(q) }
  }
  func suggestedEntities() async throws -> [DovoProjectEntity] { loadAll() }
}

@available(iOS 16.4, *)
struct CheckAgentsHeadlessIntent: AppIntent {
  static var title: LocalizedStringResource = "Agent Status (Headless)"
  static var description = IntentDescription("Report how many coding agents need input without opening Dovo Studio.")
  static var openAppWhenRun: Bool = false

  func perform() async throws -> some IntentResult & ProvidesDialog {
    DovoSpotlightIndexer.indexRecentThreads()
    let catalog = DovoShortcutThreadCache.loadCatalog()
    let online = (catalog?.machines ?? []).filter { $0.online }.count
    let status = WatchAttentionStatus(
      waiting: catalog?.pendingCount ?? catalog?.attentionItems?.count ?? 0, online: online,
      updatedAt: catalog?.updatedAt, now: Date())
    let dialog: String
    switch status {
    case .waiting(let waiting):
      dialog =
        "\(waiting) agent \(waiting == 1 ? "item needs" : "items need") you across \(online) online \(online == 1 ? "computer" : "computers")."
    case .clear:
      dialog = "All clear across \(online) online \(online == 1 ? "computer" : "computers")."
    case .unconfirmed:
      dialog = "No recent status from your computers. Open Dovo Studio to check."
    }
    return .result(dialog: IntentDialog(stringLiteral: dialog))
  }
}

@available(iOS 16.4, *)
private enum DovoShortcutThreadCache {
  static func loadCatalog() -> ShortcutCatalogFile? {
    let groupId =
      (Bundle.main.object(forInfoDictionaryKey: "DovoKeyboardAppGroupId") as? String)
      ?? "group.com.dovo.studio"
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupId) else {
      return nil
    }
    let url = container.appendingPathComponent("dovo-keyboard/catalog.json")
    guard let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(ShortcutCatalogFile.self, from: data)
  }

  static func loadRecentThreads() -> [DovoThreadEntity] {
    guard let parsed = loadCatalog() else { return [] }
    return (parsed.recentThreads ?? []).map {
      DovoThreadEntity(
        id: $0.id,
        runtimeId: $0.runtimeId,
        title: $0.title,
        subtitle: "\($0.projectName) · \($0.machineName)"
      )
    }
  }
}

@available(iOS 16.4, *)
struct DovoThreadEntity: AppEntity, Identifiable {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Thread"
  static var defaultQuery = DovoThreadQuery()

  let id: String
  let runtimeId: String
  let title: String
  let subtitle: String

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(title)", subtitle: "\(subtitle)")
  }
}

@available(iOS 16.4, *)
struct DovoThreadQuery: EntityQuery, EntityStringQuery {
  func entities(for identifiers: [String]) async throws -> [DovoThreadEntity] {
    let all = DovoShortcutThreadCache.loadRecentThreads()
    return all.filter { identifiers.contains($0.id) }
  }

  func entities(matching string: String) async throws -> [DovoThreadEntity] {
    let query = string.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let all = DovoShortcutThreadCache.loadRecentThreads()
    guard !query.isEmpty else { return all }
    return all.filter {
      $0.title.lowercased().contains(query) || $0.subtitle.lowercased().contains(query)
    }
  }

  func suggestedEntities() async throws -> [DovoThreadEntity] {
    DovoShortcutThreadCache.loadRecentThreads()
  }
}

@available(iOS 16.4, *)
struct OpenRecentThreadIntent: AppIntent {
  static var title: LocalizedStringResource = "Open Recent Thread"
  static var description = IntentDescription("Pick a recent Dovo Studio thread by name and open it.")
  static var openAppWhenRun: Bool = true

  @Parameter(title: "Thread")
  var thread: DovoThreadEntity

  @Parameter(title: "Draft Message")
  var message: String?

  static var parameterSummary: some ParameterSummary {
    Summary("Open \(\.$thread)") {
      \.$message
    }
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    if let url = DovoShortcutURLRouter.threadURL(
      threadId: thread.id,
      runtimeId: thread.runtimeId,
      message: message
    ) {
      DovoShortcutURLRouter.open(url)
    }
    return .result()
  }
}

@available(iOS 16.4, *)
struct CheckAgentsIntent: AppIntent {
  static var title: LocalizedStringResource = "Check Agents"
  static var description = IntentDescription(
    "Open Dovo Studio to see active coding agents and threads needing input."
  )
  static var openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    if let url = DovoShortcutURLRouter.checkAgentsURL() {
      DovoShortcutURLRouter.open(url)
    }
    return .result()
  }
}

@available(iOS 17.0, *)
struct DovoLiveActivityActionIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Dovo Live Activity Action"
  static var description = IntentDescription("Allow, deny, or stop a running Dovo agent from the Live Activity.")
  static var openAppWhenRun: Bool = false

  @Parameter(title: "Runtime ID")
  var runtimeId: String

  @Parameter(title: "Target ID")
  var targetId: String

  @Parameter(title: "Action")
  var action: String

  /// The run that Stop ends. A Live Activity from an older version does not have it.
  @Parameter(title: "Run ID")
  var runId: String?

  init() {
    self.runtimeId = ""
    self.targetId = ""
    self.action = "allow"
  }

  init(runtimeId: String, targetId: String, action: String, runId: String? = nil) {
    self.runtimeId = runtimeId
    self.targetId = targetId
    self.action = action
    self.runId = runId
  }

  func perform() async throws -> some IntentResult {
    guard !runtimeId.isEmpty, !targetId.isEmpty else { return .result() }
    let normalized = action == "deny" ? "deny" : action == "stop" ? "stop" : "allow"
    if normalized != "stop" {
      do {
        try await DovoWatchStore.respondToApproval(
          machineId: runtimeId,
          requestId: targetId,
          allow: normalized == "allow"
        )
        return .result()
      } catch {
        // The app sends the saved reply when it opens, and shows why if the computer refuses it.
      }
    }
    let groupId =
      (Bundle.main.object(forInfoDictionaryKey: "DovoKeyboardAppGroupId") as? String)
      ?? "group.com.dovo.studio"
    if let container = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: groupId
    ) {
      let dir = container.appendingPathComponent("dovo-keyboard", isDirectory: true)
      try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      let file = dir.appendingPathComponent("pending-live-action.json")
      var record: [String: Any] = [
        "runtimeId": runtimeId,
        "taskId": normalized == "stop" ? targetId : "",
        "targetId": targetId,
        "action": normalized,
        "createdAt": ISO8601DateFormatter().string(from: Date()),
      ]
      if let runId, !runId.isEmpty { record["runId"] = runId }
      if let data = try? JSONSerialization.data(withJSONObject: record) {
        try? data.write(to: file, options: [.atomic])
      }
    }
    NotificationCenter.default.post(
      name: Notification.Name("DovoLiveActivityAction"),
      object: nil,
      userInfo: ["runtimeId": runtimeId, "targetId": targetId, "action": normalized]
    )
    return .result()
  }
}

@available(iOS 16.4, *)
struct DovoAppShortcuts: AppShortcutsProvider {
  static var shortcutTileColor: ShortcutTileColor = .navy

  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: OpenDovoQuickAIIntent(),
      phrases: [
        "Ask \(.applicationName) Quick AI",
        "Ask Quick AI in \(.applicationName)",
        "Open Quick AI in \(.applicationName)",
        "Quick AI in \(.applicationName)",
      ],
      shortTitle: "Quick AI",
      systemImageName: "sparkles"
    )
    AppShortcut(
      intent: OpenDovoSearchIntent(),
      phrases: [
        "Search \(.applicationName)",
        "Search in \(.applicationName)",
        "Open \(.applicationName) Search",
        "Open launcher in \(.applicationName)",
      ],
      shortTitle: "Search",
      systemImageName: "magnifyingglass"
    )
    AppShortcut(
      intent: CheckAgentsIntent(),
      phrases: [
        "Check agents in \(.applicationName)",
        "Check my agents in \(.applicationName)",
      ],
      shortTitle: "Check Agents",
      systemImageName: "cpu"
    )
    AppShortcut(
      intent: StartThreadFromWatchIntent(),
      phrases: [
        "Voice start thread in \(.applicationName)",
        "Dictate a thread in \(.applicationName)",
        "Start thread hands free in \(.applicationName)",
      ],
      shortTitle: "Voice Thread",
      systemImageName: "mic.fill"
    )
    AppShortcut(
      intent: StartThreadIntent(),
      phrases: [
        "Start a chat in \(.applicationName)",
        "New thread in \(.applicationName)",
      ],
      shortTitle: "Start Chat",
      systemImageName: "plus.bubble"
    )
    AppShortcut(
      intent: CheckAgentsHeadlessIntent(),
      phrases: [
        "Who needs me in \(.applicationName)",
        "Agent status in \(.applicationName)",
      ],
      shortTitle: "Agent Status",
      systemImageName: "bell.badge"
    )
    AppShortcut(
      intent: OpenRecentThreadIntent(),
      phrases: [
        "Open a thread in \(.applicationName)",
        "Resume thread in \(.applicationName)",
      ],
      shortTitle: "Open Thread",
      systemImageName: "bubble.left.and.bubble.right"
    )
  }
}
