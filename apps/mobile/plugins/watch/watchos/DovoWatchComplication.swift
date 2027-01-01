import SwiftUI
import WidgetKit

// MARK: - Snapshot written by the Watch app

/// `DovoWatchApp.swift` declares and writes the same fields.
struct DovoWatchWidgetSnapshot: Codable, Equatable {
  var waitingCount: Int = 0
  var runningCount: Int = 0
  var onlineMachines: Int = 0
  var totalMachines: Int = 0
  var selectedMachineName: String?
  var topAttentionTitle: String?
  var topAttentionThread: String?
  var topAttentionMachine: String?
  var topAttentionKind: String?
  var topRunningTitle: String?
  var topRunningProject: String?
  var topRunningMachine: String?
  var updatedAt: String = ""

  static func load() -> DovoWatchWidgetSnapshot {
    let store = UserDefaults(suiteName: "group.com.dovo.studio") ?? .standard
    if let json = store.string(forKey: "dovo.watch.widgetSnapshot"),
      let snapshot = try? JSONDecoder().decode(
        DovoWatchWidgetSnapshot.self,
        from: Data(json.utf8)
      )
    {
      return snapshot
    }
    // The app has not written a snapshot since the update. Earlier builds stored only these keys.
    let waiting = store.integer(forKey: "dovo.watch.waitingCount")
    return DovoWatchWidgetSnapshot(
      waitingCount: waiting,
      topAttentionTitle: waiting > 0
        ? store.string(forKey: "dovo.watch.complicationSummary") : nil
    )
  }
}

// MARK: - Presentation

private enum DovoWidgetColor {
  static let accent = Color(red: 0.463, green: 0.745, blue: 0.914)
  static let success = Color(red: 0.443, green: 0.824, blue: 0.616)
  static let warning = Color(red: 0.886, green: 0.698, blue: 0.329)
  static let muted = Color(red: 0.710, green: 0.722, blue: 0.737)
}

private enum DovoWidgetStatus {
  case waiting(Int)
  case running(Int)
  case clear
  /// The summary is too old, or no computer was online, so nothing waiting is a guess.
  case unconfirmed

  init(_ snapshot: DovoWatchWidgetSnapshot, now: Date) {
    if snapshot.waitingCount > 0 {
      self = .waiting(snapshot.waitingCount)
    } else if snapshot.runningCount > 0 {
      self = .running(snapshot.runningCount)
    } else if snapshot.onlineMachines > 0, let staleAt = snapshot.staleAt, now < staleAt {
      self = .clear
    } else {
      self = .unconfirmed
    }
  }

  var symbol: String {
    switch self {
    case .waiting: return "bell.badge.fill"
    case .running: return "terminal.fill"
    case .clear: return "checkmark"
    case .unconfirmed: return "questionmark"
    }
  }

  var color: Color {
    switch self {
    case .waiting: return DovoWidgetColor.warning
    case .running: return DovoWidgetColor.accent
    case .clear: return DovoWidgetColor.success
    case .unconfirmed: return DovoWidgetColor.muted
    }
  }

  var label: String {
    switch self {
    case .waiting(let count): return "\(count) need you"
    case .running(let count): return "\(count) working"
    case .clear: return "All clear"
    case .unconfirmed: return "Open to check"
    }
  }

  var count: Int? {
    switch self {
    case .waiting(let count), .running(let count): return count
    case .clear, .unconfirmed: return nil
    }
  }
}

private func joined(_ parts: String?...) -> String? {
  let visible = parts.compactMap { $0 }.filter { !$0.isEmpty }
  return visible.isEmpty ? nil : visible.joined(separator: " · ")
}

extension DovoWatchWidgetSnapshot {
  /// `WatchAttentionStatus.freshFor` in the Watch app uses the same length.
  private static let freshFor: TimeInterval = 15 * 60

  fileprivate var staleAt: Date? {
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let synced = format.date(from: updatedAt) ?? ISO8601DateFormatter().date(from: updatedAt)
    return synced?.addingTimeInterval(Self.freshFor)
  }

  fileprivate var headline: String {
    let title = waitingCount > 0 ? topAttentionTitle : topRunningTitle
    return joined(title) ?? "Ready for a new thread"
  }

  fileprivate var context: String {
    if waitingCount > 0, let detail = joined(topAttentionThread, topAttentionMachine) {
      return detail
    }
    if runningCount > 0, let detail = joined(topRunningProject, topRunningMachine) {
      return detail
    }
    return totalMachines > 0 ? "\(onlineMachines)/\(totalMachines) online" : "Open Dovo to sync"
  }

  fileprivate var computerLine: String {
    guard totalMachines > 0 else { return "Tap to dictate" }
    if onlineMachines == totalMachines, let name = joined(selectedMachineName) {
      return "\(name) · Online"
    }
    return "\(onlineMachines)/\(totalMachines) online"
  }
}

// MARK: - Timeline

struct DovoWatchWidgetEntry: TimelineEntry {
  let date: Date
  let snapshot: DovoWatchWidgetSnapshot
}

struct DovoWatchWidgetProvider: TimelineProvider {
  func placeholder(in context: Context) -> DovoWatchWidgetEntry {
    DovoWatchWidgetEntry(date: Date(), snapshot: DovoWatchWidgetSnapshot())
  }

  func getSnapshot(in context: Context, completion: @escaping (DovoWatchWidgetEntry) -> Void) {
    completion(DovoWatchWidgetEntry(date: Date(), snapshot: .load()))
  }

  func getTimeline(
    in context: Context,
    completion: @escaping (Timeline<DovoWatchWidgetEntry>) -> Void
  ) {
    let now = Date()
    let snapshot = DovoWatchWidgetSnapshot.load()
    let changes = [now] + [snapshot.staleAt].compactMap { $0 }.filter { $0 > now }
    let entries = changes.map { DovoWatchWidgetEntry(date: $0, snapshot: snapshot) }
    completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(900))))
  }
}

// MARK: - Attention widget

struct DovoWatchComplicationView: View {
  @Environment(\.widgetFamily) private var family
  let entry: DovoWatchWidgetEntry

  private var status: DovoWidgetStatus { DovoWidgetStatus(entry.snapshot, now: entry.date) }

  var body: some View {
    content
      .containerBackground(.fill.tertiary, for: .widget)
      .widgetURL(URL(string: "dovo-watch://attention"))
  }

  @ViewBuilder
  private var content: some View {
    switch family {
    case .accessoryCircular: circular
    case .accessoryCorner: corner
    case .accessoryInline: Label("Dovo · \(status.label)", systemImage: status.symbol)
    default: rectangular
    }
  }

  private var circular: some View {
    ZStack {
      AccessoryWidgetBackground()
      Circle()
        .strokeBorder(status.color, lineWidth: 2.5)
        .widgetAccentable()
      VStack(spacing: 0) {
        Image(systemName: status.symbol)
          .font(status.count == nil ? .title3.bold() : .caption2.bold())
        if let count = status.count {
          Text("\(count)")
            .font(.system(.title3, design: .rounded).bold())
            .minimumScaleFactor(0.6)
            .lineLimit(1)
        }
      }
      .foregroundStyle(status.color)
      .widgetAccentable()
      .padding(5)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Dovo, \(status.label)")
  }

  private var corner: some View {
    Group {
      if let count = status.count {
        Text("\(count)")
          .font(.system(.title2, design: .rounded).bold())
      } else {
        Image(systemName: status.symbol)
          .font(.title3.bold())
      }
    }
    .foregroundStyle(status.color)
    .widgetAccentable()
    .widgetLabel {
      Text(status.label)
    }
  }

  private var rectangular: some View {
    VStack(alignment: .leading, spacing: 1) {
      HStack(spacing: 4) {
        Image(systemName: status.symbol)
          .foregroundStyle(status.color)
          .widgetAccentable()
        Text("Dovo")
          .foregroundStyle(.secondary)
        Spacer(minLength: 4)
        Text(status.label)
          .foregroundStyle(status.color)
          .widgetAccentable()
      }
      .font(.caption2.weight(.semibold))
      .lineLimit(1)
      Text(entry.snapshot.headline)
        .font(.headline)
        .lineLimit(1)
      Text(entry.snapshot.context)
        .font(.caption2)
        .foregroundStyle(.secondary)
        .lineLimit(1)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

struct DovoWatchComplicationWidget: Widget {
  let kind: String = "DovoWatchComplication"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: DovoWatchWidgetProvider()) { entry in
      DovoWatchComplicationView(entry: entry)
    }
    .configurationDisplayName("Dovo Attention")
    .description("Shows which Dovo Studio agents need you or are working.")
    .supportedFamilies([
      .accessoryCircular,
      .accessoryRectangular,
      .accessoryInline,
      .accessoryCorner,
    ])
  }
}

// MARK: - Quick start widget

struct DovoWatchQuickStartView: View {
  @Environment(\.widgetFamily) private var family
  let entry: DovoWatchWidgetEntry

  var body: some View {
    content
      .containerBackground(.fill.tertiary, for: .widget)
      .widgetURL(URL(string: "dovo-watch://start"))
  }

  @ViewBuilder
  private var content: some View {
    switch family {
    case .accessoryCircular: circular
    case .accessoryCorner: corner
    case .accessoryInline: Label("Start Dovo thread", systemImage: "mic.fill")
    default: rectangular
    }
  }

  private var circular: some View {
    ZStack {
      AccessoryWidgetBackground()
      VStack(spacing: 1) {
        Image(systemName: "mic.fill")
          .font(.title3.weight(.semibold))
          .foregroundStyle(DovoWidgetColor.accent)
          .widgetAccentable()
        Text("Dovo")
          .font(.caption2.weight(.semibold))
          .minimumScaleFactor(0.6)
          .lineLimit(1)
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Start Dovo thread")
  }

  private var corner: some View {
    Image(systemName: "mic.fill")
      .font(.title3.weight(.semibold))
      .foregroundStyle(DovoWidgetColor.accent)
      .widgetAccentable()
      .widgetLabel {
        Text("Start thread")
      }
  }

  private var rectangular: some View {
    HStack(spacing: 8) {
      ZStack {
        Circle()
          .fill(DovoWidgetColor.accent.opacity(0.22))
        Image(systemName: "mic.fill")
          .font(.body.weight(.semibold))
          .foregroundStyle(DovoWidgetColor.accent)
          .widgetAccentable()
      }
      .frame(width: 32, height: 32)
      VStack(alignment: .leading, spacing: 1) {
        Text("Start Thread")
          .font(.headline)
          .lineLimit(1)
        Text(entry.snapshot.computerLine)
          .font(.caption2)
          .foregroundStyle(.secondary)
          .lineLimit(1)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

struct DovoWatchQuickStartWidget: Widget {
  let kind: String = "DovoWatchQuickStart"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: DovoWatchWidgetProvider()) { entry in
      DovoWatchQuickStartView(entry: entry)
    }
    .configurationDisplayName("Dovo Quick Start")
    .description("Start a Dovo Studio thread from your watch face or Smart Stack.")
    .supportedFamilies([
      .accessoryCircular,
      .accessoryRectangular,
      .accessoryInline,
      .accessoryCorner,
    ])
  }
}

@main
struct DovoWatchWidgetBundle: WidgetBundle {
  var body: some Widget {
    DovoWatchComplicationWidget()
    DovoWatchQuickStartWidget()
  }
}
