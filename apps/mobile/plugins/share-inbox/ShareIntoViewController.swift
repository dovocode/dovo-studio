import Darwin
import UIKit
import Social
import UniformTypeIdentifiers

private struct ShareDestinationOption {
  let id: String
  let runtimeId: String?
  let title: String
}

private enum ShareActionIntent: String, CaseIterable {
  case draft
  case queryRepo = "query_repo"
  case startFix = "start_fix"

  var title: String {
    switch self {
    case .draft: return "Attach to draft"
    case .queryRepo: return "Query repo"
    case .startFix: return "Start fix"
    }
  }
}

// Each extension invocation owns its directory. Identical intentional shares remain distinct.
class ShareIntoViewController: SLComposeServiceViewController {
  private var started = false
  private let handoffId = UUID().uuidString
  private var remaining: Int64 = 50 * 1024 * 1024
  private var directory: URL!
  private var destinations: [ShareDestinationOption] = []
  private var selectedDestinationIndex = 0
  private var selectedIntentIndex = 0

  override func viewDidLoad() {
    super.viewDidLoad()
    placeholder = "Add a note for Dovo Studio (optional)"
    destinations = loadShareDestinations()
  }

  override func isContentValid() -> Bool { true }

  /// In-sheet destination and copilot action pickers letting users target a recent thread
  /// or choose Attach to draft, Query repo, or Start fix (#50, #283).
  override func configurationItems() -> [Any]! {
    if destinations.isEmpty {
      destinations = loadShareDestinations()
    }
    var items: [SLComposeSheetConfigurationItem] = []
    if let destinationItem = SLComposeSheetConfigurationItem() {
      let current = destinations.indices.contains(selectedDestinationIndex)
        ? destinations[selectedDestinationIndex]
        : ShareDestinationOption(id: "", runtimeId: nil, title: "New thread")
      destinationItem.title = "Destination"
      destinationItem.value = current.title
      destinationItem.tapHandler = { [weak self] in
        guard let self, !self.destinations.isEmpty else { return }
        self.selectedDestinationIndex = (self.selectedDestinationIndex + 1) % self.destinations.count
        self.reloadConfigurationItems()
      }
      items.append(destinationItem)
    }
    if let actionItem = SLComposeSheetConfigurationItem() {
      let intents = ShareActionIntent.allCases
      let currentIntent = intents.indices.contains(selectedIntentIndex)
        ? intents[selectedIntentIndex]
        : .draft
      actionItem.title = "Action"
      actionItem.value = currentIntent.title
      actionItem.tapHandler = { [weak self] in
        guard let self else { return }
        self.selectedIntentIndex = (self.selectedIntentIndex + 1) % intents.count
        self.reloadConfigurationItems()
      }
      items.append(actionItem)
    }
    return items
  }

  private func loadShareDestinations() -> [ShareDestinationOption] {
    var list = [ShareDestinationOption(id: "", runtimeId: nil, title: "New thread")]
    let group = (Bundle.main.object(forInfoDictionaryKey: "AppGroupId") as? String) ?? "group.com.dovo.studio"
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
      return list
    }
    let catalogUrl = container.appendingPathComponent("dovo-keyboard/catalog.json")
    guard let data = try? Data(contentsOf: catalogUrl),
      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let recent = obj["recentThreads"] as? [[String: Any]]
    else { return list }
    for entry in recent.prefix(8) {
      if let id = entry["id"] as? String, !id.isEmpty,
        let title = entry["title"] as? String, !title.isEmpty
      {
        list.append(
          ShareDestinationOption(
            id: id,
            runtimeId: entry["runtimeId"] as? String,
            title: String(title.prefix(48))
          )
        )
      }
    }
    return list
  }

  override func didSelectPost() { receive() }
  private func receive() {
    guard !started else { return }
    started = true
    Task { @MainActor in
      do {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "AppGroupId") as? String,
          let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
          throw failure("Shared draft storage is unavailable.")
        }
        let root = container.appendingPathComponent("dovo-share-inbox", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let descriptor = open(root.appendingPathComponent(".lock").path, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
        guard descriptor >= 0 else { throw failure("Could not lock shared draft storage.") }
        defer { Darwin.close(descriptor) }
        guard flock(descriptor, LOCK_EX) == 0 else { throw failure("Could not lock shared draft storage.") }
        defer { flock(descriptor, LOCK_UN) }
        if let enumerator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.fileSizeKey, .isRegularFileKey]) {
          for case let file as URL in enumerator {
            let values = try file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            if values.isRegularFile == true { remaining -= Int64(values.fileSize ?? 0) }
          }
        }
        directory = root.appendingPathComponent(handoffId, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var payloads: [[String: String]] = []
        var issue: String?
        do {
          let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
          var fileCount = 0
          for provider in items.flatMap({ $0.attachments ?? [] }) {
            if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) && !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
              let value = try await loadValue(provider, identifier: UTType.url.identifier)
              payloads.append(["shareType": "url", "value": value])
            } else if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) ||
                [UTType.image, .movie, .audio, .pdf].contains(where: { provider.hasItemConformingToTypeIdentifier($0.identifier) }) {
              fileCount += 1
              guard fileCount <= 5 else { throw failure("Attach up to 5 files per message.") }
              payloads.append(try await loadFile(provider, index: fileCount))
            } else if provider.hasItemConformingToTypeIdentifier(UTType.text.identifier) {
              payloads.append(["shareType": "text", "value": try await loadValue(provider, identifier: UTType.text.identifier)])
            } else if provider.hasItemConformingToTypeIdentifier(UTType.data.identifier) {
              fileCount += 1
              guard fileCount <= 5 else { throw failure("Attach up to 5 files per message.") }
              payloads.append(try await loadFile(provider, index: fileCount))
            } else { throw failure("This shared item is not a supported file or text.") }
          }
        } catch { issue = error.localizedDescription; payloads = [] }
        var manifest: [String: Any] = ["id": handoffId, "payloads": payloads]
        let intents = ShareActionIntent.allCases
        let selectedIntent = intents.indices.contains(selectedIntentIndex)
          ? intents[selectedIntentIndex]
          : .draft
        manifest["shareIntent"] = selectedIntent.rawValue
        let chosen = destinations.indices.contains(selectedDestinationIndex)
          ? destinations[selectedDestinationIndex]
          : nil
        if let chosen, !chosen.id.isEmpty {
          var destination = ["kind": "existing", "threadId": chosen.id]
          destination["runtimeId"] = chosen.runtimeId
          manifest["destination"] = destination
          manifest["targetThreadId"] = chosen.id
          if let runtimeId = chosen.runtimeId, !runtimeId.isEmpty {
            manifest["targetRuntimeId"] = runtimeId
          }
        } else {
          manifest["destination"] = ["kind": "new"]
        }
        let note = contentText.trimmingCharacters(in: .whitespacesAndNewlines)
        if !note.isEmpty {
          manifest["note"] = note
        }
        if let issue {
          manifest["error"] = issue
          for file in try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) {
            try FileManager.default.removeItem(at: file)
          }
        }
        try JSONSerialization.data(withJSONObject: manifest).write(to: directory.appendingPathComponent("handoff.json"), options: .atomic)
        openParentApp()
      } catch {
        let alert = UIAlertController(title: "Could not save share", message: error.localizedDescription, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Close", style: .default) { _ in self.extensionContext?.cancelRequest(withError: error) })
        present(alert, animated: true)
      }
    }
  }
  private func failure(_ message: String) -> NSError {
    NSError(domain: "DovoShareInbox", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }
  private func loadValue(_ provider: NSItemProvider, identifier: String) async throws -> String {
    try await withCheckedThrowingContinuation { continuation in
      provider.loadItem(forTypeIdentifier: identifier, options: nil) { item, error in
        if let error { continuation.resume(throwing: error) }
        else if let url = item as? URL { continuation.resume(returning: url.absoluteString) }
        else if let text = item as? String { continuation.resume(returning: text) }
        else { continuation.resume(throwing: self.failure("Could not read shared text.")) }
      }
    }
  }
  private func loadFile(_ provider: NSItemProvider, index: Int) async throws -> [String: String] {
    let identifier = provider.registeredTypeIdentifiers.first { value in
      guard let type = UTType(value) else { return false }
      return type.conforms(to: .data) && !type.conforms(to: .url)
    } ?? UTType.fileURL.identifier
    return try await withCheckedThrowingContinuation { continuation in
      let copy: (URL?, Error?) -> Void = { url, error in
        do {
          if let error { throw error }
          guard let url else { throw self.failure("Could not read shared file.") }
          let scoped = url.startAccessingSecurityScopedResource()
          defer { if scoped { url.stopAccessingSecurityScopedResource() } }
          let values = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
          guard values.isRegularFile == true else { throw self.failure("Share files rather than folders.") }
          let size = Int64(values.fileSize ?? 0)
          guard size <= self.remaining else { throw self.failure("Shared drafts can use up to 50 MB. Open or discard a saved share first.") }
          let fallbackExt = UTType(identifier)?.preferredFilenameExtension ?? ""
          let ext = url.pathExtension.isEmpty ? fallbackExt : url.pathExtension
          let suggested = provider.suggestedName.flatMap { $0.isEmpty ? nil : $0 } ?? url.lastPathComponent
          let name = (suggested as NSString).pathExtension.isEmpty && !ext.isEmpty ? "\(suggested).\(ext)" : suggested
          let baseDest = self.directory.appendingPathComponent("file-\(index)")
          let destination = ext.isEmpty ? baseDest : baseDest.appendingPathExtension(ext)
          try FileManager.default.copyItem(at: url, to: destination)
          self.remaining -= size
          let mimeType =
            (!ext.isEmpty ? UTType(filenameExtension: ext)?.preferredMIMEType : nil)
            ?? UTType(identifier)?.preferredMIMEType
            ?? "application/octet-stream"
          continuation.resume(returning: ["shareType": "file", "value": destination.absoluteString, "name": name, "mimeType": mimeType])
        } catch { continuation.resume(throwing: error) }
      }
      if identifier == UTType.fileURL.identifier {
        provider.loadItem(forTypeIdentifier: identifier, options: nil) { item, error in copy(item as? URL, error) }
      } else {
        provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, error in
          if url != nil || !provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            copy(url, error)
            return
          }
          // Fallback for apps sharing an in-memory UIImage without a file representation.
          provider.loadItem(forTypeIdentifier: UTType.image.identifier, options: nil) { item, imgError in
            do {
              if let imgError { throw imgError }
              if let imageUrl = item as? URL {
                copy(imageUrl, nil)
                return
              }
              guard let image = item as? UIImage, let data = image.pngData() else {
                throw error ?? self.failure("Could not read shared image.")
              }
              let size = Int64(data.count)
              guard size <= self.remaining else {
                throw self.failure("Shared drafts can use up to 50 MB. Open or discard a saved share first.")
              }
              let suggested = provider.suggestedName.flatMap { $0.isEmpty ? nil : $0 } ?? "image-\(index)"
              let name = (suggested as NSString).pathExtension.isEmpty ? "\(suggested).png" : suggested
              let destination = self.directory.appendingPathComponent("file-\(index).png")
              try data.write(to: destination, options: .atomic)
              self.remaining -= size
              continuation.resume(returning: ["shareType": "file", "value": destination.absoluteString, "name": name, "mimeType": "image/png"])
            } catch { continuation.resume(throwing: error) }
          }
        }
      }
    }
  }
  @MainActor private func openParentApp() {
    guard let scheme = Bundle.main.object(forInfoDictionaryKey: "MainTargetUrlScheme") as? String,
      let url = URL(string: "\(scheme)://expo-sharing") else { return }
    var responder: UIResponder? = self
    while let current = responder {
      if let application = current as? UIApplication { application.open(url, options: [:], completionHandler: nil); break }
      responder = current.next
    }
    extensionContext?.completeRequest(returningItems: nil)
  }
}
