import SwiftUI

struct WatchStartThreadView: View {
  @ObservedObject var manager: DovoWatchSessionManager
  @State private var showProjectPicker = false
  @State private var showMachinePicker = false
  @State private var showModelPicker = false

  private var projectLabel: String {
    guard let proj = manager.selectedProject else { return "No Project" }
    return proj.kind == "scratch" ? "No Project" : proj.name
  }

  private var machineLabel: String {
    guard let m = manager.selectedMachine else { return "No computer" }
    return "\(m.online ? "● " : "○ ")\(m.name)"
  }

  private var modelLabel: String {
    manager.selectedModel?.label ?? "Default model"
  }

  var body: some View {
    NavigationStack {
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
                  .font(.system(size: 16, weight: .semibold))
              }
              Text(manager.isSending ? "Starting…" : "Start Thread")
                .font(.system(size: 15, weight: .semibold))
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
            .foregroundStyle(.black)
            .background(Color(red: 0.435, green: 0.659, blue: 0.875), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
          } onSubmit: { text in
            Task {
              await manager.startThread(prompt: text)
            }
          }
          .buttonStyle(.plain)
          .disabled(manager.isSending)

          if let status = manager.statusMessage {
            Text(status)
              .font(.caption2)
              .foregroundStyle(manager.statusIsError ? .red : Color(red: 0.435, green: 0.659, blue: 0.875))
              .multilineTextAlignment(.center)
              .frame(maxWidth: .infinity)
          }

          if let draft = manager.pendingDraft, !manager.isSending {
            VStack(alignment: .leading, spacing: 6) {
              Text("Saved draft")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(.orange)
              Text(draft.prompt)
                .font(.caption2)
                .lineLimit(3)
              HStack(spacing: 6) {
                Button("Retry") {
                  Task { await manager.retryPendingDraft() }
                }
                .buttonStyle(.borderedProminent)
                .tint(Color(red: 0.435, green: 0.659, blue: 0.875))
                Button("Clear") {
                  manager.discardPendingDraft()
                }
                .buttonStyle(.bordered)
              }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(8)
            .background(Color.orange.opacity(0.14), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
          }

          if !manager.visibleAttentionItems.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
              Text("Needs You (\(manager.visibleAttentionItems.count))")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.orange)
                .padding(.top, 2)
              ForEach(manager.visibleAttentionItems.prefix(4)) { item in
                VStack(alignment: .leading, spacing: 4) {
                  Text(item.title)
                    .font(.caption2.weight(.semibold))
                    .lineLimit(2)
                  Text("\(item.threadTitle) · \(item.machineName)")
                    .font(.system(size: 10))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                  if !item.detail.isEmpty {
                    Text(item.detail)
                      .font(.system(size: 10))
                      .foregroundStyle(.secondary)
                      .lineLimit(2)
                  }
                  if item.kind == "approval" {
                    HStack(spacing: 6) {
                      Button("Allow once") {
                        Task { await manager.respondToApproval(item, allow: true) }
                      }
                      .buttonStyle(.borderedProminent)
                      .tint(.green)
                      .disabled(manager.busyAttentionId != nil)
                      Button("Deny") {
                        Task { await manager.respondToApproval(item, allow: false) }
                      }
                      .buttonStyle(.bordered)
                      .tint(.red)
                      .disabled(manager.busyAttentionId != nil)
                    }
                    .padding(.top, 2)
                  } else if item.kind == "question" {
                    HStack(spacing: 6) {
                      Button("Yes") {
                        Task { await manager.answerQuestion(item, answer: "Yes") }
                      }
                      .buttonStyle(.borderedProminent)
                      .disabled(manager.busyAttentionId != nil)
                      Button("Continue") {
                        Task { await manager.answerQuestion(item, answer: "Continue") }
                      }
                      .buttonStyle(.bordered)
                      .disabled(manager.busyAttentionId != nil)
                    }
                    .padding(.top, 2)
                    TextFieldLink(prompt: Text("Dictate reply…")) {
                      Label("Dictate reply", systemImage: "mic.fill")
                        .font(.caption2)
                    } onSubmit: { spoken in
                      Task { await manager.answerQuestion(item, answer: spoken) }
                    }
                    .disabled(manager.busyAttentionId != nil)
                  }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(8)
                .background(Color.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
              }
            }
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
              selectorRow(title: "Project", value: projectLabel, icon: "folder") {
                showProjectPicker = true
              }
              selectorRow(title: "Computer", value: machineLabel, icon: "desktopcomputer") {
                showMachinePicker = true
              }
              selectorRow(title: "Model", value: modelLabel, icon: "sparkles") {
                showModelPicker = true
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
                VStack(alignment: .leading, spacing: 2) {
                  Text(item.prompt)
                    .font(.caption2)
                    .lineLimit(2)
                  Text(
                    "\(item.projectName) · \(item.machineName)"
                      + (item.error != nil ? " · Failed" : (item.queued ? " · Queued" : ""))
                  )
                    .font(.system(size: 10))
                    .foregroundStyle(item.error != nil ? .red : .secondary)
                    .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(8)
                .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
              }
            }
          }
        }
        .padding(.horizontal, 4)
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

  private func selectorRow(
    title: String,
    value: String,
    icon: String,
    action: @escaping () -> Void
  ) -> some View {
    Button(action: action) {
      HStack(spacing: 8) {
        Image(systemName: icon)
          .font(.system(size: 12, weight: .medium))
          .foregroundStyle(.secondary)
          .frame(width: 16)
        VStack(alignment: .leading, spacing: 1) {
          Text(title)
            .font(.system(size: 10))
            .foregroundStyle(.secondary)
          Text(value)
            .font(.system(size: 13, weight: .medium))
            .lineLimit(1)
        }
        Spacer(minLength: 2)
        Image(systemName: "chevron.right")
          .font(.system(size: 10, weight: .semibold))
          .foregroundStyle(.tertiary)
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 7)
      .background(Color.white.opacity(0.10), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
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
                Image(systemName: "checkmark").foregroundStyle(.blue)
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
                Image(systemName: "checkmark").foregroundStyle(.blue)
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
                    Text("\(machine.online ? "● " : "○ ")\(machine.name)")
                      .font(.caption2)
                      .foregroundStyle(.secondary)
                      .lineLimit(1)
                  }
                  Spacer()
                  if manager.selectedMachineId == machine.id && manager.selectedProjectId == proj.id {
                    Image(systemName: "checkmark").foregroundStyle(.blue)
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
            Text("\(machine.online ? "● " : "○ ")\(machine.name)")
              .lineLimit(1)
            Spacer()
            if manager.selectedMachineId == machine.id {
              Image(systemName: "checkmark").foregroundStyle(.blue)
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
          manager.selectedModelId = model.id
          isPresented = false
        } label: {
          HStack {
            Text(model.label).lineLimit(1)
            Spacer()
            if manager.selectedModelId == model.id {
              Image(systemName: "checkmark").foregroundStyle(.blue)
            }
          }
        }
      }
    }
    .navigationTitle("Model")
  }
}
