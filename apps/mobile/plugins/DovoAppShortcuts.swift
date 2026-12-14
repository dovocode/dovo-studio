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
  }
}
