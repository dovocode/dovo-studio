import SwiftUI

/// Dovo's dark palette on the Watch.
private enum WatchPalette {
  static let surface = Color(red: 0.102, green: 0.110, blue: 0.125)
  static let border = Color(red: 0.153, green: 0.165, blue: 0.176)
  static let text = Color(red: 0.906, green: 0.918, blue: 0.925)
  static let muted = Color(red: 0.710, green: 0.722, blue: 0.737)
  static let accent = Color(red: 0.463, green: 0.745, blue: 0.914)
  static let success = Color(red: 0.443, green: 0.824, blue: 0.616)
  static let warning = Color(red: 0.886, green: 0.698, blue: 0.329)
  static let error = Color(red: 1.000, green: 0.596, blue: 0.647)
}

extension View {
  fileprivate func watchCard(
    fill: Color = WatchPalette.surface,
    border: Color = WatchPalette.border
  ) -> some View {
    let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
    return self
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 10)
      .padding(.vertical, 8)
      .background(fill, in: shape)
      .overlay(shape.strokeBorder(border, lineWidth: 1))
  }
}

private struct WatchStatusDot: View {
  let color: Color

  var body: some View {
    Circle()
      .fill(color)
      .frame(width: 6, height: 6)
      .accessibilityHidden(true)
  }
}

private struct WatchMachineLabel: View {
  let machine: DovoWatchMachine

  var body: some View {
    HStack(spacing: 5) {
      WatchStatusDot(color: machine.online ? WatchPalette.success : WatchPalette.muted.opacity(0.5))
      Text(machine.name)
        .lineLimit(1)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(machine.name), \(machine.online ? "online" : "offline")")
  }
}

private struct WatchRecentThreadRow: View {
  let thread: WatchStartedThread

  private var status: (label: String, color: Color)? {
    if thread.error != nil { return ("Failed", WatchPalette.error) }
    if thread.queued { return ("Queued", WatchPalette.warning) }
    if thread.status == "running" { return ("Working", WatchPalette.accent) }
    return nil
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(thread.prompt)
        .font(.caption2.weight(.medium))
        .foregroundStyle(WatchPalette.text)
        .lineLimit(2)
      Text("\(thread.projectName) · \(thread.machineName)")
        .font(.caption2)
        .foregroundStyle(WatchPalette.muted)
        .lineLimit(1)
      if let status {
        HStack(spacing: 4) {
          WatchStatusDot(color: status.color)
          Text(status.label)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(status.color)
        }
      }
    }
    .watchCard()
    .accessibilityElement(children: .combine)
  }
}

/// The replies that the computer accepts for this question. The full form stays on the iPhone.
private struct WatchQuestionReply: View {
  let item: DovoWatchAttentionItem
  @ObservedObject var manager: DovoWatchSessionManager

  var body: some View {
    Group {
      switch item.question?.mode {
      case "choice":
        VStack(spacing: 6) {
          ForEach(item.question?.choices ?? [], id: \.value) { choice in
            Button {
              reply(choice.value)
            } label: {
              Text(choice.label)
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .tint(WatchPalette.accent)
          }
        }
      case "text":
        TextFieldLink(prompt: Text("Dictate reply…")) {
          Label("Dictate reply", systemImage: "mic.fill")
            .font(.caption2)
        } onSubmit: { spoken in
          reply(spoken)
        }
      default:
        Text("Answer on iPhone")
          .font(.caption2.weight(.semibold))
          .foregroundStyle(WatchPalette.muted)
      }
    }
    .disabled(manager.busyAttentionId != nil)
    .padding(.top, 2)
  }

  private func reply(_ answer: String) {
    Task { await manager.answerQuestion(item, answer: answer) }
  }
}

struct WatchStartThreadView: View {
  @ObservedObject var manager: DovoWatchSessionManager
  @State private var showProjectPicker = false
  @State private var showMachinePicker = false
  @State private var showModelPicker = false
  @State private var panicArmed = false
  @State private var highlightedTarget: WatchFocusTarget?

  private var projectLabel: String {
    guard let proj = manager.selectedProject else { return "No Project" }
    return proj.kind == "scratch" ? "No Project" : proj.name
  }

  private var modelLabel: String {
    manager.selectedModel?.label ?? "Default model"
  }

  var body: some View {
    NavigationStack {
      ScrollViewReader { scroll in
        ScrollView {
          VStack(spacing: 10) {
            // Primary one-tap voice dictation / Scribble trigger
            TextFieldLink(prompt: Text("What would you like to work on?")) {
              HStack(spacing: 6) {
                if manager.isSending {
                  ProgressView()
                    .tint(.black)
                } else {
                  Image(systemName: "mic.fill")
                    .font(.body.weight(.semibold))
                }
                Text(manager.isSending ? "Starting…" : "Start Thread")
                  .font(.body.weight(.semibold))
              }
              .frame(maxWidth: .infinity)
              .padding(.vertical, 10)
              .foregroundStyle(.black)
              .background(WatchPalette.accent, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
              .overlay {
                if highlightedTarget == .start {
                  RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(.white, lineWidth: 2)
                }
              }
            } onSubmit: { text in
              Task {
                await manager.startThread(prompt: text)
              }
            }
            .buttonStyle(.plain)
            .disabled(manager.isSending || manager.pendingDraft != nil)
            .id(WatchFocusTarget.start)

            if let status = manager.statusMessage {
              Text(status)
                .font(.caption2)
                .foregroundStyle(manager.statusIsError ? WatchPalette.error : WatchPalette.accent)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
            }

            if let draft = manager.pendingDraft, !manager.isSending {
              VStack(alignment: .leading, spacing: 6) {
                Text(manager.draftQueued ? "Queued for iPhone" : "Saved draft")
                  .font(.caption2.weight(.semibold))
                  .foregroundStyle(WatchPalette.warning)
                Text(draft.prompt)
                  .font(.caption2)
                  .lineLimit(3)
                HStack(spacing: 6) {
                  Button("Retry") {
                    Task { await manager.retryPendingDraft() }
                  }
                  .buttonStyle(.borderedProminent)
                  .tint(WatchPalette.accent)
                  .foregroundStyle(.black)
                  Button("Clear") {
                    manager.discardPendingDraft()
                  }
                  .buttonStyle(.bordered)
                }
                .disabled(manager.draftQueued)
              }
              .watchCard(
                fill: WatchPalette.warning.opacity(0.14),
                border: WatchPalette.warning.opacity(0.35)
              )
            }

            if !manager.visibleDecisionDeckItems.isEmpty {
              VStack(alignment: .leading, spacing: 6) {
                Text("Decision Deck (\(manager.visibleDecisionDeckItems.count))")
                  .font(.caption2.weight(.semibold))
                  .foregroundStyle(WatchPalette.accent)
                  .padding(.top, 2)
                ForEach(manager.visibleDecisionDeckItems.prefix(3)) { card in
                  VStack(alignment: .leading, spacing: 4) {
                    Text(card.title)
                      .font(.caption2.weight(.semibold))
                      .foregroundStyle(WatchPalette.text)
                      .lineLimit(2)
                    Text("\(card.machineName) · \(card.urgency)")
                      .font(.caption2)
                      .foregroundStyle(
                        card.urgency == "critical" ? WatchPalette.error : WatchPalette.muted
                      )
                      .lineLimit(1)
                    if !card.summary.isEmpty {
                      Text(card.summary)
                        .font(.caption2)
                        .foregroundStyle(WatchPalette.muted)
                        .lineLimit(2)
                    }
                    if card.kind == "question",
                      card.actionChoices?.contains(where: { $0.id == "answer" }) == true
                    {
                      if let question = manager.visibleAttentionItems.first(where: {
                        $0.kind == "question" && $0.id == card.id && $0.runtimeId == card.runtimeId
                      }) {
                        WatchQuestionReply(item: question, manager: manager)
                      } else {
                        Text("Answer on iPhone")
                      }
                    }
                    HStack(spacing: 4) {
                      ForEach(card.actionChoices ?? []) { choice in
                        if choice.id == "snooze" ||
                          (card.kind == "approval" && ["approve", "deny"].contains(choice.id)) {
                          Button(choice.label) {
                            Task { await manager.resolveDecisionDeckItem(card, decision: choice.id) }
                          }
                          .buttonStyle(.bordered)
                          .tint(choice.id == "deny" ? WatchPalette.error : WatchPalette.accent)
                          .disabled(manager.busyAttentionId != nil)
                        }
                      }
                    }
                    .padding(.top, 2)
                  }
                  .watchCard(
                    border: card.urgency == "critical" ? WatchPalette.error : WatchPalette.border
                  )
                }
              }
            }

            if !manager.visibleAttentionItems.isEmpty {
              VStack(alignment: .leading, spacing: 6) {
                Text("Needs You (\(manager.pendingCount))")
                  .font(.caption2.weight(.semibold))
                  .foregroundStyle(WatchPalette.warning)
                  .padding(.top, 2)
                ForEach(manager.visibleAttentionItems.prefix(4)) { item in
                  VStack(alignment: .leading, spacing: 4) {
                    Text(item.title)
                      .font(.caption2.weight(.semibold))
                      .foregroundStyle(WatchPalette.text)
                      .lineLimit(2)
                    Text("\(item.threadTitle) · \(item.machineName)")
                      .font(.caption2)
                      .foregroundStyle(WatchPalette.muted)
                      .lineLimit(1)
                    if !item.detail.isEmpty {
                      Text(item.detail)
                        .font(.caption2)
                        .foregroundStyle(WatchPalette.muted)
                        .lineLimit(2)
                    }
                    if item.kind == "approval" {
                      HStack(spacing: 6) {
                        Button("Allow once") {
                          Task { await manager.respondToApproval(item, allow: true) }
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(WatchPalette.success)
                        .foregroundStyle(manager.busyAttentionId == nil ? .black : WatchPalette.muted)
                        .disabled(manager.busyAttentionId != nil)
                        Button("Deny") {
                          Task { await manager.respondToApproval(item, allow: false) }
                        }
                        .buttonStyle(.bordered)
                        .tint(WatchPalette.error)
                        .disabled(manager.busyAttentionId != nil)
                      }
                      .padding(.top, 2)
                    } else if item.kind == "question" {
                      WatchQuestionReply(item: item, manager: manager)
                    } else if item.kind == "secureInput" {
                      Button("Open on iPhone") { manager.openOnPhone(item) }
                        .buttonStyle(.bordered)
                    }
                  }
                  .watchCard(
                    border: highlightedTarget == .attention
                      ? WatchPalette.warning : WatchPalette.border
                  )
                }
              }
              .id(WatchFocusTarget.attention)
            }

            if manager.catalog?.machines.isEmpty != false {
              VStack(spacing: 6) {
                Text("Open Dovo Studio on your iPhone to sync computers & projects.")
                  .font(.footnote)
                  .foregroundStyle(.secondary)
                  .multilineTextAlignment(.center)
                Button("Refresh") {
                  manager.requestSyncFromPhone()
                }
                .buttonStyle(.bordered)
              }
              .padding(.top, 4)
            } else {
              VStack(spacing: 6) {
                selectorRow(title: "Project", icon: "folder") {
                  showProjectPicker = true
                } value: {
                  Text(projectLabel)
                }
                selectorRow(title: "Computer", icon: "desktopcomputer") {
                  showMachinePicker = true
                } value: {
                  if let machine = manager.selectedMachine {
                    WatchMachineLabel(machine: machine)
                  } else {
                    Text("No computer")
                  }
                }
                selectorRow(title: "Model", icon: "sparkles") {
                  showModelPicker = true
                } value: {
                  Text(modelLabel)
                }
              }
            }

            if !manager.recentThreads.isEmpty {
              VStack(alignment: .leading, spacing: 4) {
                Text("Recent")
                  .font(.caption2.weight(.semibold))
                  .foregroundStyle(.secondary)
                  .padding(.top, 4)
                ForEach(manager.recentThreads.prefix(3)) { item in
                  WatchRecentThreadRow(thread: item)
                }
              }
            }

            if manager.catalog?.machines.isEmpty == false {
              VStack(alignment: .leading, spacing: 6) {
                if panicArmed {
                  Text(manager.panicCopy.confirmation)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(WatchPalette.error)
                  HStack(spacing: 6) {
                    Button("Confirm") {
                      panicArmed = false
                      Task { await manager.triggerPanicPauseAndRelock() }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(WatchPalette.error)
                    .foregroundStyle(.black)
                    .disabled(manager.isPanicExecuting)
                    Button("Cancel") {
                      panicArmed = false
                    }
                    .buttonStyle(.bordered)
                  }
                } else {
                  Button {
                    panicArmed = true
                  } label: {
                    HStack(spacing: 6) {
                      Image(systemName: "hand.raised.fill")
                        .font(.footnote.weight(.semibold))
                      Text(manager.panicCopy.button)
                        .font(.footnote.weight(.semibold))
                    }
                    .frame(maxWidth: .infinity)
                    .foregroundStyle(WatchPalette.error)
                  }
                  .buttonStyle(.bordered)
                  .tint(WatchPalette.error)
                  .disabled(manager.isPanicExecuting)
                }
              }
              .watchCard(
                fill: WatchPalette.error.opacity(0.12),
                border: WatchPalette.error.opacity(0.45)
              )
              .id(WatchFocusTarget.panic)
            }
          }
          .padding(.horizontal, 4)
        }
        .task(id: manager.focusTarget) {
          await showFocusTarget(using: scroll)
        }
      }
      .navigationTitle("Dovo")
      .onAppear {
        manager.requestSyncFromPhone()
      }
      .sheet(isPresented: $showProjectPicker) {
        WatchProjectPickerSheet(manager: manager, isPresented: $showProjectPicker)
      }
      .sheet(isPresented: $showMachinePicker) {
        WatchMachinePickerSheet(manager: manager, isPresented: $showMachinePicker)
      }
      .sheet(isPresented: $showModelPicker) {
        WatchModelPickerSheet(manager: manager, isPresented: $showModelPicker)
      }
    }
  }

  private func showFocusTarget(using scroll: ScrollViewProxy) async {
    guard let requested = manager.focusTarget else { return }
    let target = manager.visibleAttentionItems.isEmpty ? .start : requested
    showProjectPicker = false
    showMachinePicker = false
    showModelPicker = false
    withAnimation {
      scroll.scrollTo(target, anchor: .top)
      highlightedTarget = target
    }
    try? await Task.sleep(for: .seconds(1.5))
    // A newer widget tap owns the highlight now.
    guard !Task.isCancelled else { return }
    withAnimation { highlightedTarget = nil }
    manager.focusTarget = nil
  }

  private func selectorRow<Value: View>(
    title: String,
    icon: String,
    action: @escaping () -> Void,
    @ViewBuilder value: () -> Value
  ) -> some View {
    let value = value()
    return Button(action: action) {
      HStack(spacing: 8) {
        Image(systemName: icon)
          .font(.footnote.weight(.medium))
          .foregroundStyle(WatchPalette.accent)
          .frame(minWidth: 16)
        VStack(alignment: .leading, spacing: 1) {
          Text(title)
            .font(.caption2)
            .foregroundStyle(WatchPalette.muted)
          value
            .foregroundStyle(WatchPalette.text)
            .font(.footnote.weight(.medium))
            .lineLimit(1)
        }
        Spacer(minLength: 2)
        Image(systemName: "chevron.right")
          .font(.caption2.weight(.semibold))
          .foregroundStyle(.tertiary)
      }
      .watchCard()
    }
    .buttonStyle(.plain)
  }
}

private struct WatchProjectPickerSheet: View {
  @ObservedObject var manager: DovoWatchSessionManager
  @Binding var isPresented: Bool

  var body: some View {
    List {
      if let machine = manager.selectedMachine {
        if let scratch = machine.projects.first(where: { $0.kind == "scratch" }) {
          Button {
            manager.selectProject(scratch, on: machine)
            isPresented = false
          } label: {
            HStack {
              Text("No Project")
              Spacer()
              if manager.selectedProjectId == scratch.id {
                Image(systemName: "checkmark").foregroundStyle(WatchPalette.accent)
              }
            }
          }
        }
        if let autoProj = machine.projects.first(where: { $0.kind == "auto" }) {
          Button {
            manager.selectProject(autoProj, on: machine)
            isPresented = false
          } label: {
            HStack {
              Text("Auto Scope")
              Spacer()
              if manager.selectedProjectId == autoProj.id {
                Image(systemName: "checkmark").foregroundStyle(WatchPalette.accent)
              }
            }
          }
        }
      }

      if let machines = manager.catalog?.machines {
        Section("All Projects") {
          ForEach(machines) { machine in
            ForEach(machine.projects.filter { $0.kind == "project" }) { proj in
              Button {
                manager.selectProject(proj, on: machine)
                isPresented = false
              } label: {
                HStack {
                  VStack(alignment: .leading, spacing: 1) {
                    Text(proj.name).lineLimit(1)
                    WatchMachineLabel(machine: machine)
                      .font(.caption2)
                      .foregroundStyle(WatchPalette.muted)
                  }
                  Spacer()
                  if manager.selectedMachineId == machine.id && manager.selectedProjectId == proj.id {
                    Image(systemName: "checkmark").foregroundStyle(WatchPalette.accent)
                  }
                }
              }
            }
          }
        }
      }
    }
    .navigationTitle("Project")
  }
}

private struct WatchMachinePickerSheet: View {
  @ObservedObject var manager: DovoWatchSessionManager
  @Binding var isPresented: Bool

  var body: some View {
    List {
      ForEach(manager.catalog?.machines ?? []) { machine in
        Button {
          manager.selectMachine(machine)
          isPresented = false
        } label: {
          HStack {
            WatchMachineLabel(machine: machine)
            Spacer()
            if manager.selectedMachineId == machine.id {
              Image(systemName: "checkmark").foregroundStyle(WatchPalette.accent)
            }
          }
        }
      }
    }
    .navigationTitle("Computer")
  }
}

private struct WatchModelPickerSheet: View {
  @ObservedObject var manager: DovoWatchSessionManager
  @Binding var isPresented: Bool

  var body: some View {
    List {
      ForEach(manager.selectedMachine?.models ?? []) { model in
        Button {
          manager.selectModel(model)
          isPresented = false
        } label: {
          HStack {
            Text(model.label).lineLimit(1)
            Spacer()
            if manager.selectedModelId == model.id {
              Image(systemName: "checkmark").foregroundStyle(WatchPalette.accent)
            }
          }
        }
      }
    }
    .navigationTitle("Model")
  }
}
