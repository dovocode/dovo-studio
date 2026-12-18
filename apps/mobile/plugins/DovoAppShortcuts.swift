import AppIntents
internal import Expo
import Foundation
import UIKit

@available(iOS 16.4, *)
private enum DovoShortcutURLRouter {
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

  static func threadURL(threadId: String, message: String? = nil) -> URL? {
    guard let cleanedId = clamped(threadId, limit: 200) else { return nil }
    var components = URLComponents()
    components.scheme = "dovo"
    components.host = "thread"
    var items: [URLQueryItem] = [URLQueryItem(name: "id", value: cleanedId)]
    if let cleanedMessage = clamped(message, limit: maxQuickAiTextLength) {
      items.append(URLQueryItem(name: "draft", value: cleanedMessage))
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

  static func automationURL(flowId: String) -> URL? {
    guard let cleanedId = clamped(flowId, limit: 200) else { return nil }
    var components = URLComponents()
    components.scheme = "dovo"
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

  @MainActor
  func perform() async throws -> some IntentResult {
    if let url = DovoShortcutURLRouter.automationURL(flowId: automationId) {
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
  let recentThreads: [ThreadItem]?
}

@available(iOS 16.4, *)
private enum DovoShortcutThreadCache {
  static func loadRecentThreads() -> [DovoThreadEntity] {
    let groupId =
      (Bundle.main.object(forInfoDictionaryKey: "DovoKeyboardAppGroupId") as? String)
      ?? "group.com.dovo.studio"
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupId) else {
      return []
    }
    let url = container.appendingPathComponent("dovo-keyboard/catalog.json")
    guard let data = try? Data(contentsOf: url),
      let parsed = try? JSONDecoder().decode(ShortcutCatalogFile.self, from: data)
    else { return [] }
    return (parsed.recentThreads ?? []).map {
      DovoThreadEntity(
        id: $0.id,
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
    if let url = DovoShortcutURLRouter.threadURL(threadId: thread.id, message: message) {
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
