import Foundation
import ImageIO
import UIKit

struct KeyboardClipboardEntry: Codable {
  let id: String
  let text: String
  let source: String
  let sourceLabel: String?
  var pinned: Bool
  let createdAt: String
  var updatedAt: String
}

struct KeyboardSnippet: Codable {
  let id: String
  let title: String
  let text: String
  let shortcut: String?
  let createdAt: String
  let updatedAt: String
}

struct KeyboardConfig: Codable {
  var language: String
  var secondaryLanguage: String
  var keyHeight: String
  var showNumberRow: Bool
  var keyPreviewPopup: Bool
  var autoCorrection: Bool
  var autoCapitalization: Bool
  var doubleSpacePeriod: Bool
  var textReplacements: Bool
  var quickPasteBar: Bool
  var spacebarTrackpad: Bool
  var showToolbar: Bool
  var showSuggestions: Bool
  var clipboardCaptureEnabled: Bool
  var hapticFeedback: Bool
  var hapticStrength: String
  var dictationEnabled: Bool
  var quickAiEnabled: Bool
  var quickThreadEnabled: Bool
  var gifProvider: String
  var gifApiKey: String?
  var defaultMachineId: String?
  var defaultProjectId: String?
  var defaultModelId: String?

  static let defaultValue = KeyboardConfig(
    language: "en",
    secondaryLanguage: "nl",
    keyHeight: "normal",
    showNumberRow: false,
    keyPreviewPopup: true,
    autoCorrection: true,
    autoCapitalization: true,
    doubleSpacePeriod: true,
    textReplacements: true,
    quickPasteBar: true,
    spacebarTrackpad: true,
    showToolbar: true,
    showSuggestions: true,
    clipboardCaptureEnabled: true,
    hapticFeedback: true,
    hapticStrength: "light",
    dictationEnabled: true,
    quickAiEnabled: true,
    quickThreadEnabled: true,
    gifProvider: "klipy",
    gifApiKey: nil,
    defaultMachineId: nil,
    defaultProjectId: nil,
    defaultModelId: nil
  )

  init(
    language: String,
    secondaryLanguage: String,
    keyHeight: String,
    showNumberRow: Bool,
    keyPreviewPopup: Bool,
    autoCorrection: Bool,
    autoCapitalization: Bool,
    doubleSpacePeriod: Bool,
    textReplacements: Bool,
    quickPasteBar: Bool,
    spacebarTrackpad: Bool,
    showToolbar: Bool,
    showSuggestions: Bool,
    clipboardCaptureEnabled: Bool,
    hapticFeedback: Bool,
    hapticStrength: String,
    dictationEnabled: Bool,
    quickAiEnabled: Bool,
    quickThreadEnabled: Bool,
    gifProvider: String = "klipy",
    gifApiKey: String? = nil,
    defaultMachineId: String?,
    defaultProjectId: String?,
    defaultModelId: String?
  ) {
    self.language = language
    self.secondaryLanguage = secondaryLanguage
    self.keyHeight = keyHeight
    self.showNumberRow = showNumberRow
    self.keyPreviewPopup = keyPreviewPopup
    self.autoCorrection = autoCorrection
    self.autoCapitalization = autoCapitalization
    self.doubleSpacePeriod = doubleSpacePeriod
    self.textReplacements = textReplacements
    self.quickPasteBar = quickPasteBar
    self.spacebarTrackpad = spacebarTrackpad
    self.showToolbar = showToolbar
    self.showSuggestions = showSuggestions
    self.clipboardCaptureEnabled = clipboardCaptureEnabled
    self.hapticFeedback = hapticFeedback
    self.hapticStrength = hapticStrength
    self.dictationEnabled = dictationEnabled
    self.quickAiEnabled = quickAiEnabled
    self.quickThreadEnabled = quickThreadEnabled
    self.gifProvider = gifProvider
    self.gifApiKey = gifApiKey
    self.defaultMachineId = defaultMachineId
    self.defaultProjectId = defaultProjectId
    self.defaultModelId = defaultModelId
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    let def = Self.defaultValue
    language = (try? c.decodeIfPresent(String.self, forKey: .language)) ?? def.language
    secondaryLanguage = (try? c.decodeIfPresent(String.self, forKey: .secondaryLanguage)) ?? def.secondaryLanguage
    keyHeight = (try? c.decodeIfPresent(String.self, forKey: .keyHeight)) ?? def.keyHeight
    showNumberRow = (try? c.decodeIfPresent(Bool.self, forKey: .showNumberRow)) ?? def.showNumberRow
    keyPreviewPopup = (try? c.decodeIfPresent(Bool.self, forKey: .keyPreviewPopup)) ?? def.keyPreviewPopup
    autoCorrection = (try? c.decodeIfPresent(Bool.self, forKey: .autoCorrection)) ?? def.autoCorrection
    autoCapitalization = (try? c.decodeIfPresent(Bool.self, forKey: .autoCapitalization)) ?? def.autoCapitalization
    doubleSpacePeriod = (try? c.decodeIfPresent(Bool.self, forKey: .doubleSpacePeriod)) ?? def.doubleSpacePeriod
    textReplacements = (try? c.decodeIfPresent(Bool.self, forKey: .textReplacements)) ?? def.textReplacements
    quickPasteBar = (try? c.decodeIfPresent(Bool.self, forKey: .quickPasteBar)) ?? def.quickPasteBar
    spacebarTrackpad = (try? c.decodeIfPresent(Bool.self, forKey: .spacebarTrackpad)) ?? def.spacebarTrackpad
    showToolbar = (try? c.decodeIfPresent(Bool.self, forKey: .showToolbar)) ?? def.showToolbar
    showSuggestions = (try? c.decodeIfPresent(Bool.self, forKey: .showSuggestions)) ?? def.showSuggestions
    clipboardCaptureEnabled = (try? c.decodeIfPresent(Bool.self, forKey: .clipboardCaptureEnabled)) ?? def.clipboardCaptureEnabled
    let legacyHaptic = (try? c.decodeIfPresent(Bool.self, forKey: .hapticFeedback)) ?? def.hapticFeedback
    let strength = (try? c.decodeIfPresent(String.self, forKey: .hapticStrength)) ?? (legacyHaptic ? "light" : "off")
    hapticStrength = strength
    hapticFeedback = strength != "off"
    dictationEnabled = (try? c.decodeIfPresent(Bool.self, forKey: .dictationEnabled)) ?? def.dictationEnabled
    quickAiEnabled = (try? c.decodeIfPresent(Bool.self, forKey: .quickAiEnabled)) ?? def.quickAiEnabled
    quickThreadEnabled = (try? c.decodeIfPresent(Bool.self, forKey: .quickThreadEnabled)) ?? def.quickThreadEnabled
    let rawGifProvider = (try? c.decodeIfPresent(String.self, forKey: .gifProvider)) ?? def.gifProvider
    gifProvider = (rawGifProvider == "giphy" || rawGifProvider == "tenor") ? rawGifProvider : "klipy"
    gifApiKey = (try? c.decodeIfPresent(String.self, forKey: .gifApiKey))?.trimmingCharacters(in: .whitespacesAndNewlines)
    defaultMachineId = try? c.decodeIfPresent(String.self, forKey: .defaultMachineId)
    defaultProjectId = try? c.decodeIfPresent(String.self, forKey: .defaultProjectId)
    defaultModelId = try? c.decodeIfPresent(String.self, forKey: .defaultModelId)
  }
}

struct KeyboardProjectItem: Codable {
  let id: String
  let name: String
  let branch: String?
  let kind: String
  let pinned: Bool
}

struct KeyboardReasoningOption: Codable {
  let id: String
  let name: String
}

struct KeyboardModelItem: Codable {
  let id: String
  let label: String
  let harnessName: String?
  let iconProvider: String?
  let favorite: Bool?
  let reasoningOptions: [KeyboardReasoningOption]?
  let agentId: String
  let provider: String
  let model: String
  let reasoning: String
  let acpInstallationId: String?
  let args: [String]?
  let instructions: String
  let endpoint: String
  let permission: String
  let approvalPolicy: String?
  let sandboxMode: String?

  func validReasoning(_ value: String) -> String {
    guard !value.isEmpty else { return "" }
    guard let options = reasoningOptions, !options.isEmpty else { return reasoning }
    if options.contains(where: { $0.id == value }) { return value }
    return options.contains(where: { $0.id == reasoning }) ? reasoning : ""
  }
}

struct KeyboardThemeModeColors: Codable {
  let background: String
  let surface: String
  let elevated: String
  let border: String
  let text: String
  let muted: String
  let accent: String
  let selection: String
  let onAccent: String
}

struct KeyboardThemePalette: Codable {
  let dark: KeyboardThemeModeColors
  let light: KeyboardThemeModeColors
}

struct KeyboardQuickAiModel: Codable {
  let id: String
  let name: String
}

struct KeyboardMachineItem: Codable {
  let id: String
  let name: String
  let address: String
  let token: String
  let online: Bool
  let quickAiSupported: Bool
  let threadStartSupported: Bool
  let autoProjectSupported: Bool
  let runtimeDictationSupported: Bool?
  let dictationModelSelectionSupported: Bool?
  let scratchRepositoryId: String
  let projects: [KeyboardProjectItem]
  let models: [KeyboardModelItem]
  let quickAiModels: [KeyboardQuickAiModel]
  let defaultModelId: String?
}

struct KeyboardRuntimeCatalog: Codable {
  let updatedAt: String
  let selectedMachineId: String?
  let dictationMode: String?
  let dictationMachineId: String?
  let dictationModelId: String?
  let dictationLanguage: String?
  let theme: KeyboardThemePalette?
  let machines: [KeyboardMachineItem]
}

struct KeyboardPendingDictation: Codable {
  let id: String
  let text: String
  let createdAt: String
}

struct KeyboardAttachmentPayload: Equatable {
  let name: String
  let base64Data: String
  let summary: String
}

final class KeyboardSharedStore {
  static let appGroupId = "group.com.dovo.studio"
  private static let maxClipboardItems = 50
  private static let maxClipboardChars = 8000
  private static let maxImageBytes = 4 * 1024 * 1024

  private let encoder: JSONEncoder = {
    let e = JSONEncoder()
    return e
  }()

  private let decoder = JSONDecoder()

  private lazy var isoFormatter: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
  }()

  private var directoryURL: URL? {
    let groupId =
      (Bundle.main.object(forInfoDictionaryKey: "DovoKeyboardAppGroupId") as? String)
      ?? Self.appGroupId
    guard
      let container = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: groupId
      )
    else {
      return nil
    }
    let dir = container.appendingPathComponent("dovo-keyboard", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  private func fileURL(_ name: String) -> URL? {
    directoryURL?.appendingPathComponent(name)
  }

  func nowIso() -> String {
    isoFormatter.string(from: Date())
  }

  func writeHeartbeat(hasFullAccess: Bool) {
    guard let url = fileURL("extension-status.json") else { return }
    let payload: [String: Any] = [
      "hasFullAccess": hasFullAccess,
      "updatedAt": nowIso(),
    ]
    if let data = try? JSONSerialization.data(withJSONObject: payload) {
      try? data.write(to: url, options: .atomic)
    }
  }

  func loadConfig() -> KeyboardConfig {
    guard let url = fileURL("config.json"),
      let data = try? Data(contentsOf: url),
      let config = try? decoder.decode(KeyboardConfig.self, from: data)
    else {
      return .defaultValue
    }
    return config
  }

  func saveConfig(_ config: KeyboardConfig) {
    guard let url = fileURL("config.json"),
      let data = try? encoder.encode(config)
    else { return }
    try? data.write(to: url, options: .atomic)
  }

  func loadClipboardHistory() -> [KeyboardClipboardEntry] {
    guard let url = fileURL("clipboard-history.json"),
      let data = try? Data(contentsOf: url),
      let entries = try? decoder.decode([KeyboardClipboardEntry].self, from: data)
    else {
      return []
    }
    return sortClipboard(entries)
  }

  func saveClipboardHistory(_ entries: [KeyboardClipboardEntry]) {
    guard let url = fileURL("clipboard-history.json"),
      let data = try? encoder.encode(trimClipboard(entries))
    else { return }
    try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  /// Returns true when the pasteboard carries a concealed/transient marker (e.g. password managers).
  @MainActor
  static func isPasteboardConcealed(_ pasteboard: UIPasteboard = .general) -> Bool {
    let sensitiveTypes: Set<String> = [
      "org.nspasteboard.ConcealedType",
      "org.nspasteboard.TransientType",
      "org.nspasteboard.AutoGeneratedType",
      "com.agilebits.onepassword",
      "de.petermaurer.TransientPasteboardType",
    ]
    for item in pasteboard.items {
      if item.keys.contains(where: { sensitiveTypes.contains($0) }) {
        return true
      }
    }
    return false
  }

  @MainActor
  @discardableResult
  func captureSystemClipboardIfNeeded(hasFullAccess: Bool, enabled: Bool) -> [KeyboardClipboardEntry] {
    var entries = loadClipboardHistory()
    guard hasFullAccess, enabled else { return entries }
    guard !Self.isPasteboardConcealed() else { return entries }
    guard let raw = UIPasteboard.general.string else { return entries }
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return entries }
    let clipped = String(trimmed.prefix(Self.maxClipboardChars))
    let now = nowIso()

    if let existingIdx = entries.firstIndex(where: { $0.text == clipped }) {
      entries[existingIdx].updatedAt = now
    } else {
      entries.insert(
        KeyboardClipboardEntry(
          id: UUID().uuidString,
          text: clipped,
          source: "local",
          sourceLabel: nil,
          pinned: false,
          createdAt: now,
          updatedAt: now
        ),
        at: 0
      )
    }
    entries = trimClipboard(entries)
    saveClipboardHistory(entries)
    return entries
  }

  func toggleClipboardPin(id: String) -> [KeyboardClipboardEntry] {
    var entries = loadClipboardHistory()
    if let idx = entries.firstIndex(where: { $0.id == id }) {
      entries[idx].pinned.toggle()
      entries[idx].updatedAt = nowIso()
    }
    entries = trimClipboard(entries)
    saveClipboardHistory(entries)
    return entries
  }

  func deleteClipboardEntry(id: String) -> [KeyboardClipboardEntry] {
    let entries = loadClipboardHistory().filter { $0.id != id }
    saveClipboardHistory(entries)
    return entries
  }

  private func sortClipboard(_ entries: [KeyboardClipboardEntry]) -> [KeyboardClipboardEntry] {
    entries.sorted { a, b in
      if a.pinned != b.pinned { return a.pinned && !b.pinned }
      return a.updatedAt > b.updatedAt
    }
  }

  private func trimClipboard(_ entries: [KeyboardClipboardEntry]) -> [KeyboardClipboardEntry] {
    let sorted = sortClipboard(entries)
    if sorted.count <= Self.maxClipboardItems { return sorted }
    let pinned = sorted.filter { $0.pinned }.prefix(Self.maxClipboardItems)
    let remaining = max(0, Self.maxClipboardItems - pinned.count)
    let unpinned = sorted.filter { !$0.pinned }.prefix(remaining)
    return Array(pinned) + Array(unpinned)
  }

  func loadSnippets() -> [KeyboardSnippet] {
    guard let url = fileURL("snippets.json"),
      let data = try? Data(contentsOf: url),
      let items = try? decoder.decode([KeyboardSnippet].self, from: data)
    else {
      return []
    }
    return items
  }

  func loadCatalog() -> KeyboardRuntimeCatalog? {
    guard let url = fileURL("catalog.json"),
      let data = try? Data(contentsOf: url),
      let catalog = try? decoder.decode(KeyboardRuntimeCatalog.self, from: data)
    else {
      return nil
    }
    return catalog
  }

  func peekPendingDictation() -> KeyboardPendingDictation? {
    guard let url = fileURL("pending-dictation.json"),
      let data = try? Data(contentsOf: url),
      !data.isEmpty,
      let item = try? decoder.decode(KeyboardPendingDictation.self, from: data),
      !item.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    else {
      return nil
    }
    return item
  }

  func clearPendingDictation() {
    guard let url = fileURL("pending-dictation.json") else { return }
    try? Data().write(to: url, options: .atomic)
  }

  // MARK: - Recent Emojis & GIF Search

  func loadRecentEmojis() -> [String] {
    guard let url = fileURL("recent-emojis.json"),
      let data = try? Data(contentsOf: url),
      let list = try? decoder.decode([String].self, from: data)
    else { return [] }
    return list
  }

  @discardableResult
  func recordRecentEmoji(_ emoji: String) -> [String] {
    var list = loadRecentEmojis().filter { $0 != emoji }
    list.insert(emoji, at: 0)
    if list.count > 32 { list = Array(list.prefix(32)) }
    if let url = fileURL("recent-emojis.json"), let data = try? encoder.encode(list) {
      try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    return list
  }

  struct KeyboardGifItem {
    let id: String
    let title: String
    let previewUrl: String
    let gifUrl: String
  }

  func searchGifs(
    provider: String,
    apiKey: String,
    query: String,
    completion: @escaping (Result<[KeyboardGifItem], Error>) -> Void
  ) {
    let trimmedKey = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedKey.isEmpty else {
      completion(.failure(NSError(domain: "DovoGif", code: 1, userInfo: [NSLocalizedDescriptionKey: "Add a free Klipy, GIPHY, or Tenor API key in Settings → Keyboard."])))
      return
    }
    let trimmedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines)
    let encodedQuery = trimmedQuery.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
    let encodedKey = trimmedKey.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? trimmedKey

    let urlString: String
    switch provider {
    case "giphy":
      urlString = trimmedQuery.isEmpty
        ? "https://api.giphy.com/v1/gifs/trending?api_key=\(encodedKey)&limit=16&rating=pg-13"
        : "https://api.giphy.com/v1/gifs/search?api_key=\(encodedKey)&q=\(encodedQuery)&limit=16&rating=pg-13"
    case "tenor":
      urlString = trimmedQuery.isEmpty
        ? "https://tenor.googleapis.com/v2/featured?key=\(encodedKey)&limit=16&media_filter=tinygif,gif"
        : "https://tenor.googleapis.com/v2/search?key=\(encodedKey)&q=\(encodedQuery)&limit=16&media_filter=tinygif,gif"
    default:
      urlString = trimmedQuery.isEmpty
        ? "https://api.klipy.com/api/v1/\(encodedKey)/gifs/trending?per_page=16"
        : "https://api.klipy.com/api/v1/\(encodedKey)/gifs/search?q=\(encodedQuery)&per_page=16"
    }
    guard let url = URL(string: urlString) else {
      completion(.failure(NSError(domain: "DovoGif", code: 2, userInfo: [NSLocalizedDescriptionKey: "Invalid GIF search URL."])))
      return
    }
    var req = URLRequest(url: url, timeoutInterval: 12)
    req.setValue("application/json", forHTTPHeaderField: "Accept")
    URLSession.shared.dataTask(with: req) { data, response, error in
      if let error {
        completion(.failure(error))
        return
      }
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      guard (200..<300).contains(status), let data else {
        completion(.failure(NSError(domain: "DovoGif", code: status, userInfo: [NSLocalizedDescriptionKey: "GIF search failed (HTTP \(status)). Check your API key in Settings."])))
        return
      }
      let items = Self.parseGifSearchResponse(data: data, provider: provider)
      completion(.success(items))
    }.resume()
  }

  private static func parseGifSearchResponse(data: Data, provider: String) -> [KeyboardGifItem] {
    guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [] }
    var items: [KeyboardGifItem] = []

    if provider == "giphy", let rows = json["data"] as? [[String: Any]] {
      for row in rows {
        let id = (row["id"] as? String) ?? UUID().uuidString
        let title = (row["title"] as? String) ?? "GIF"
        let images = row["images"] as? [String: Any]
        let preview = ((images?["fixed_height_small_still"] as? [String: Any])?["url"] as? String)
          ?? ((images?["fixed_height_small"] as? [String: Any])?["url"] as? String)
          ?? ((images?["downsized_medium"] as? [String: Any])?["url"] as? String)
        let gif = ((images?["downsized_medium"] as? [String: Any])?["url"] as? String)
          ?? ((images?["fixed_height"] as? [String: Any])?["url"] as? String)
          ?? ((images?["original"] as? [String: Any])?["url"] as? String)
        if let preview, let gif, !preview.isEmpty, !gif.isEmpty {
          items.append(KeyboardGifItem(id: id, title: title, previewUrl: preview, gifUrl: gif))
        }
      }
      return items
    }

    if let rows = json["results"] as? [[String: Any]] {
      // Tenor v2 / Klipy v2 compatible response.
      for row in rows {
        let id = (row["id"] as? String) ?? UUID().uuidString
        let title = (row["content_description"] as? String) ?? (row["title"] as? String) ?? "GIF"
        let formats = row["media_formats"] as? [String: Any]
        let preview = ((formats?["tinygif"] as? [String: Any])?["url"] as? String)
          ?? ((formats?["nanogif"] as? [String: Any])?["url"] as? String)
          ?? ((formats?["gif"] as? [String: Any])?["url"] as? String)
        let gif = ((formats?["gif"] as? [String: Any])?["url"] as? String)
          ?? ((formats?["tinygif"] as? [String: Any])?["url"] as? String)
        if let preview, let gif, !preview.isEmpty, !gif.isEmpty {
          items.append(KeyboardGifItem(id: id, title: title, previewUrl: preview, gifUrl: gif))
        }
      }
      return items
    }

    // Klipy v1 response: { data: { data: [ { id, title, file: { sm/md/hd: { jpg/gif: { url } } } } ] } }
    let klipyRows: [[String: Any]]? =
      ((json["data"] as? [String: Any])?["data"] as? [[String: Any]])
      ?? (json["data"] as? [[String: Any]])
    if let klipyRows {
      for row in klipyRows {
        let id = (row["id"].map { "\($0)" }) ?? UUID().uuidString
        let title = (row["title"] as? String) ?? "GIF"
        let file = row["file"] as? [String: Any]
        let sm = file?["sm"] as? [String: Any]
        let md = file?["md"] as? [String: Any]
        let hd = file?["hd"] as? [String: Any]
        let preview = ((sm?["jpg"] as? [String: Any])?["url"] as? String)
          ?? ((sm?["gif"] as? [String: Any])?["url"] as? String)
          ?? ((md?["jpg"] as? [String: Any])?["url"] as? String)
          ?? ((md?["gif"] as? [String: Any])?["url"] as? String)
        let gif = ((md?["gif"] as? [String: Any])?["url"] as? String)
          ?? ((sm?["gif"] as? [String: Any])?["url"] as? String)
          ?? ((hd?["gif"] as? [String: Any])?["url"] as? String)
        if let preview, let gif, !preview.isEmpty, !gif.isEmpty {
          items.append(KeyboardGifItem(id: id, title: title, previewUrl: preview, gifUrl: gif))
        }
      }
    }
    return items
  }

  func fetchGifThumbnail(urlString: String, completion: @escaping (UIImage?) -> Void) {
    guard let url = URL(string: urlString) else { completion(nil); return }
    URLSession.shared.dataTask(with: url) { data, _, _ in
      guard let data,
        let source = CGImageSourceCreateWithData(data as CFData, nil),
        let cg = CGImageSourceCreateThumbnailAtIndex(
          source,
          0,
          [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 220,
            kCGImageSourceShouldCacheImmediately: false,
          ] as CFDictionary
        )
      else {
        completion(nil)
        return
      }
      completion(UIImage(cgImage: cg))
    }.resume()
  }

  func fetchGifData(urlString: String, completion: @escaping (Data?) -> Void) {
    guard let url = URL(string: urlString) else { completion(nil); return }
    URLSession.shared.dataTask(with: url) { data, _, _ in
      guard let data, !data.isEmpty, data.count <= Self.maxImageBytes else {
        completion(nil)
        return
      }
      completion(data)
    }.resume()
  }

  /// Downsamples encoded image bytes via ImageIO before full RGBA decode so 12MP clipboard photos
  /// never spike memory inside the 48 MB iOS keyboard extension sandbox.
  private static func downsampleImageData(_ raw: Data, maxPixelSize: Int = 1600) -> Data? {
    guard let source = CGImageSourceCreateWithData(raw as CFData, nil) else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
      kCGImageSourceShouldCacheImmediately: false,
    ]
    guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
      return nil
    }
    return UIImage(cgImage: cgImage).jpegData(compressionQuality: 0.78)
  }

  /// Reads the current system clipboard image (PNG/JPEG) or text clip for Quick-Start Thread attachment.
  @MainActor
  func readClipboardAttachment(hasFullAccess: Bool) -> KeyboardAttachmentPayload? {
    guard hasFullAccess, !Self.isPasteboardConcealed() else { return nil }
    let imageTypes = ["public.jpeg", "public.png", "public.heic", "public.image"]
    for typeId in imageTypes {
      if let raw = UIPasteboard.general.data(forPasteboardType: typeId), !raw.isEmpty {
        let compressed =
          (raw.count <= Self.maxImageBytes && typeId == "public.jpeg")
          ? raw
          : Self.downsampleImageData(raw)
        if let data = compressed, data.count <= Self.maxImageBytes {
          let kb = max(1, data.count / 1024)
          return KeyboardAttachmentPayload(
            name: "clipboard-image.jpg",
            base64Data: data.base64EncodedString(),
            summary: "Clipboard image (\(kb) KB)"
          )
        }
      }
    }
    if let image = UIPasteboard.general.image {
      let imageData =
        image.jpegData(compressionQuality: 0.78)
        ?? image.pngData()
      if let data = imageData, data.count <= Self.maxImageBytes {
        let kb = max(1, data.count / 1024)
        return KeyboardAttachmentPayload(
          name: "clipboard-image.jpg",
          base64Data: data.base64EncodedString(),
          summary: "Clipboard image (\(kb) KB)"
        )
      }
    }
    if let text = UIPasteboard.general.string?.trimmingCharacters(in: .whitespacesAndNewlines),
      !text.isEmpty,
      let data = text.data(using: .utf8)
    {
      let preview = String(text.prefix(28)).replacingOccurrences(of: "\n", with: " ")
      return KeyboardAttachmentPayload(
        name: "clipboard-clip.txt",
        base64Data: data.base64EncodedString(),
        summary: "Clip: \(preview)"
      )
    }
    return nil
  }

  // MARK: - Paired Runtime HTTP(S) Calls (preserves HTTP for LAN/Tailscale/NetBird)

  private func makeRequest(
    machine: KeyboardMachineItem,
    path: String,
    method: String,
    bodyObject: Any? = nil,
    timeout: TimeInterval = 30
  ) -> URLRequest? {
    let base = machine.address.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard let url = URL(string: "\(base)\(path)") else { return nil }
    var request = URLRequest(url: url, timeoutInterval: timeout)
    request.httpMethod = method
    request.setValue("Bearer \(machine.token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    if let bodyObject = bodyObject {
      request.httpBody = try? JSONSerialization.data(withJSONObject: bodyObject)
    }
    return request
  }

  func runQuickAI(
    machine: KeyboardMachineItem,
    question: String,
    context: String?,
    completion: @escaping (Result<String, Error>) -> Void
  ) {
    // First resolve a Quick AI model id (cached in catalog or fetched via GET /api/desktop/quick-ai).
    let dispatchPost: (String) -> Void = { modelId in
      var payload: [String: Any] = [
        "model": modelId,
        "question": question,
        "history": [],
      ]
      if let ctx = context?.trimmingCharacters(in: .whitespacesAndNewlines), !ctx.isEmpty {
        payload["context"] = String(ctx.prefix(16000))
      }
      guard
        let req = self.makeRequest(
          machine: machine,
          path: "/api/desktop/quick-ai",
          method: "POST",
          bodyObject: payload,
          timeout: 60
        )
      else {
        completion(.failure(self.apiError("Invalid computer address.")))
        return
      }
      URLSession.shared.dataTask(with: req) { data, response, error in
        if let error = error {
          completion(.failure(error))
          return
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status),
          let data = data,
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let answer = json["answer"] as? String
        else {
          completion(.failure(self.extractError(data: data, status: status)))
          return
        }
        completion(.success(answer))
      }.resume()
    }

    if let cachedModel = machine.quickAiModels.first?.id, !cachedModel.isEmpty {
      dispatchPost(cachedModel)
      return
    }

    guard
      let getReq = makeRequest(
        machine: machine,
        path: "/api/desktop/quick-ai",
        method: "GET",
        timeout: 15
      )
    else {
      completion(.failure(apiError("Invalid computer address.")))
      return
    }
    URLSession.shared.dataTask(with: getReq) { data, response, error in
      if let error = error {
        completion(.failure(error))
        return
      }
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      guard (200..<300).contains(status),
        let data = data,
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        let models = json["models"] as? [[String: Any]],
        let firstId = models.first?["id"] as? String
      else {
        completion(.failure(self.extractError(data: data, status: status)))
        return
      }
      dispatchPost(firstId)
    }.resume()
  }

  func startQuickThread(
    machine: KeyboardMachineItem,
    project: KeyboardProjectItem,
    model: KeyboardModelItem,
    reasoningOverride: String? = nil,
    promptText: String,
    attachment: KeyboardAttachmentPayload?,
    completion: @escaping (Result<String, Error>) -> Void
  ) {
    let trimmed = promptText.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty || attachment != nil else {
      completion(.failure(apiError("Enter a prompt or attach a clip first.")))
      return
    }

    let taskId = UUID().uuidString.lowercased()
    let messageId = UUID().uuidString.lowercased()
    let title = String((trimmed.isEmpty ? "New thread" : trimmed).prefix(80))
    let isAuto = project.kind == "auto"
    let repositoryId = project.kind == "project" ? project.id : machine.scratchRepositoryId
    let effectiveReasoning = model.validReasoning(reasoningOverride ?? model.reasoning)

    var harness: [String: Any] = [
      "provider": model.provider,
      "model": model.model,
      "reasoning": effectiveReasoning,
      "instructions": model.instructions,
      "permission": model.permission,
      "endpoint": model.endpoint,
    ]
    if let acpId = model.acpInstallationId, !acpId.isEmpty {
      harness["acpInstallationId"] = acpId
    }
    if let args = model.args, !args.isEmpty {
      harness["args"] = args
    }
    if let approval = model.approvalPolicy, !approval.isEmpty {
      harness["approvalPolicy"] = approval
    }
    if let sandbox = model.sandboxMode, !sandbox.isEmpty {
      harness["sandboxMode"] = sandbox
    }

    var taskObj: [String: Any] = [
      "id": taskId,
      "repositoryId": repositoryId,
      "title": title,
      "agentId": model.agentId,
      "harness": harness,
      "execution": "main",
      "status": "draft",
      "createdAt": nowIso(),
      "messages": [],
      "files": [],
      "draft": "",
      "example": false,
    ]
    if isAuto {
      taskObj["autoProject"] = true
    }

    var turnSettings: [String: Any] = [
      "provider": model.provider,
      "model": model.model,
      "reasoning": effectiveReasoning,
    ]
    if let acpId = model.acpInstallationId, !acpId.isEmpty {
      turnSettings["acpInstallationId"] = acpId
    }

    let sendMessage: ([String], Bool) -> Void = { attachmentIds, includeCreateTask in
      var msgPayload: [String: Any] = [
        "id": taskId,
        "messageId": messageId,
        "text": trimmed,
        "attachmentIds": attachmentIds,
        "turnSettings": turnSettings,
        "initialTitle": ["before": "New thread", "after": title],
      ]
      if includeCreateTask {
        msgPayload["createTask"] = taskObj
      }
      guard
        let req = self.makeRequest(
          machine: machine,
          path: "/api/tasks/message",
          method: "POST",
          bodyObject: msgPayload,
          timeout: 30
        )
      else {
        completion(.failure(self.apiError("Invalid computer address.")))
        return
      }
      URLSession.shared.dataTask(with: req) { data, response, error in
        if let error = error {
          completion(.failure(error))
          return
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
          completion(.failure(self.extractError(data: data, status: status)))
          return
        }
        completion(.success(taskId))
      }.resume()
    }

    // Fast atomic path when runtime supports threadStartSupported and there is no attachment.
    if machine.threadStartSupported && attachment == nil {
      sendMessage([], true)
      return
    }

    // Two/three-step path: PATCH /api/workspace -> optional POST /api/attachments/upload -> POST /api/tasks/message.
    let patchBody: [String: Any] = [
      "collection": "tasks",
      "id": taskId,
      "create": taskObj,
      "changes": [String: Any](),
    ]
    guard
      let patchReq = makeRequest(
        machine: machine,
        path: "/api/workspace",
        method: "PATCH",
        bodyObject: patchBody,
        timeout: 25
      )
    else {
      completion(.failure(apiError("Invalid computer address.")))
      return
    }
    URLSession.shared.dataTask(with: patchReq) { data, response, error in
      if let error = error {
        completion(.failure(error))
        return
      }
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      guard (200..<300).contains(status) else {
        completion(.failure(self.extractError(data: data, status: status)))
        return
      }
      guard let attachment = attachment else {
        sendMessage([], false)
        return
      }
      let attachmentId = UUID().uuidString.lowercased()
      let uploadBody: [String: Any] = [
        "taskId": taskId,
        "id": attachmentId,
        "name": attachment.name,
        "data": attachment.base64Data,
      ]
      guard
        let uploadReq = self.makeRequest(
          machine: machine,
          path: "/api/attachments/upload",
          method: "POST",
          bodyObject: uploadBody,
          timeout: 40
        )
      else {
        completion(.failure(self.apiError("Invalid computer address.")))
        return
      }
      URLSession.shared.dataTask(with: uploadReq) { upData, upResponse, upError in
        if let upError = upError {
          completion(.failure(upError))
          return
        }
        let upStatus = (upResponse as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(upStatus) else {
          completion(.failure(self.extractError(data: upData, status: upStatus)))
          return
        }
        sendMessage([attachmentId], false)
      }.resume()
    }.resume()
  }

  /// Transcribes 16 kHz mono Float32 PCM using Dovo Studio's existing `/api/dictation/transcribe` endpoint.
  func transcribeDictation(
    machine: KeyboardMachineItem,
    samples: [Float],
    language: String,
    modelId: String?,
    completion: @escaping (Result<String, Error>) -> Void
  ) {
    guard !samples.isEmpty else {
      completion(.success(""))
      return
    }
    var pcm = Data(capacity: samples.count * 2)
    for sample in samples {
      let clamped = max(-1.0, min(1.0, sample))
      let intSample = Int16(clamping: Int((clamped * 32767.0).rounded()))
      var le = intSample.littleEndian
      withUnsafeBytes(of: &le) { pcm.append(contentsOf: $0) }
    }
    var payload: [String: Any] = [
      "id": UUID().uuidString.lowercased(),
      "language": language.isEmpty ? "auto" : language,
      "format": "pcm",
      "data": pcm.base64EncodedString(),
    ]
    if let modelId = modelId, !modelId.isEmpty, machine.dictationModelSelectionSupported == true {
      payload["modelId"] = modelId
    }
    guard
      let req = makeRequest(
        machine: machine,
        path: "/api/dictation/transcribe",
        method: "POST",
        bodyObject: payload,
        timeout: 60
      )
    else {
      completion(.failure(apiError("Invalid computer address.")))
      return
    }
    URLSession.shared.dataTask(with: req) { data, response, error in
      if let error = error {
        completion(.failure(error))
        return
      }
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      guard (200..<300).contains(status),
        let data = data,
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        let text = json["text"] as? String
      else {
        completion(.failure(self.extractError(data: data, status: status)))
        return
      }
      completion(.success(text.trimmingCharacters(in: .whitespacesAndNewlines)))
    }.resume()
  }

  private func apiError(_ message: String) -> NSError {
    NSError(domain: "DovoKeyboard", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }

  private func extractError(data: Data?, status: Int) -> NSError {
    if let data = data,
      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let message = (json["error"] as? String) ?? (json["message"] as? String),
      !message.isEmpty
    {
      return apiError(message)
    }
    return apiError("Request failed (HTTP \(status)).")
  }
}
