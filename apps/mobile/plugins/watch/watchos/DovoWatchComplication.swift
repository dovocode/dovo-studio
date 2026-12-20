import SwiftUI
import WidgetKit

/// Apple Watch complication showing live waiting count ("N need you" / "All clear") (#45).
struct DovoWatchComplicationEntry: TimelineEntry {
  let date: Date
  let waitingCount: Int
  let summary: String
}

struct DovoWatchComplicationProvider: TimelineProvider {
  private func loadEntry() -> DovoWatchComplicationEntry {
    let shared = UserDefaults(suiteName: "group.com.dovo.studio") ?? .standard
    let waiting = shared.integer(forKey: "dovo.watch.waitingCount")
    let summary =
      shared.string(forKey: "dovo.watch.complicationSummary")
      ?? (waiting > 0 ? "\(waiting) need you" : "All clear")
    return DovoWatchComplicationEntry(date: Date(), waitingCount: waiting, summary: summary)
  }

  func placeholder(in context: Context) -> DovoWatchComplicationEntry {
    DovoWatchComplicationEntry(date: Date(), waitingCount: 0, summary: "All clear")
  }

  func getSnapshot(in context: Context, completion: @escaping (DovoWatchComplicationEntry) -> Void) {
    completion(loadEntry())
  }

  func getTimeline(
    in context: Context,
    completion: @escaping (Timeline<DovoWatchComplicationEntry>) -> Void
  ) {
    let entry = loadEntry()
    let next = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
    completion(Timeline(entries: [entry], policy: .after(next)))
  }
}

struct DovoWatchComplicationView: View {
  @Environment(\.widgetFamily) private var family
  let entry: DovoWatchComplicationEntry

  var body: some View {
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Text(entry.waitingCount > 0 ? "\(entry.waitingCount)" : "✓")
            .font(.headline.bold())
          Text("Dovo")
            .font(.system(size: 8))
        }
      }
    case .accessoryInline:
      Text(entry.waitingCount > 0 ? "Dovo · \(entry.waitingCount) need you" : "Dovo · All clear")
    case .accessoryCorner:
      Text(entry.waitingCount > 0 ? "\(entry.waitingCount)" : "✓")
        .font(.headline.bold())
        .widgetLabel {
          Text(entry.summary)
        }
    default:
      VStack(alignment: .leading, spacing: 2) {
        Text("Dovo Studio")
          .font(.caption2.weight(.semibold))
          .foregroundStyle(.secondary)
        Text(entry.summary)
          .font(.headline)
          .lineLimit(1)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

@main
struct DovoWatchComplicationWidget: Widget {
  let kind: String = "DovoWatchComplication"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: DovoWatchComplicationProvider()) { entry in
      DovoWatchComplicationView(entry: entry)
    }
    .configurationDisplayName("Dovo Attention")
    .description("Shows how many Dovo Studio agents need your input.")
    .supportedFamilies([
      .accessoryCircular,
      .accessoryRectangular,
      .accessoryInline,
      .accessoryCorner,
    ])
  }
}
