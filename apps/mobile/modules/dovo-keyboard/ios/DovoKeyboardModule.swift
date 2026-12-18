import ExpoModulesCore
import Foundation
import UIKit

public class DovoKeyboardModule: Module {
  private static let appGroupId = "group.com.dovo.studio"
  private static let keyboardBundleId = "com.dovo.studio.keyboard"
  private static let allowedFiles: Set<String> = [
    "clipboard-history.json",
    "snippets.json",
    "config.json",
    "catalog.json",
    "pending-dictation.json",
    "recent-emojis.json",
  ]

  private func failure(_ message: String) -> NSError {
    NSError(domain: "DovoKeyboard", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }

  private func storageDirectory() throws -> URL {
    let groupId =
      (Bundle.main.object(forInfoDictionaryKey: "DovoKeyboardAppGroupId") as? String)
      ?? (Bundle.main.object(forInfoDictionaryKey: "ExpoShareIntoAppGroupId") as? String)
      ?? Self.appGroupId
    guard
      let container = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: groupId
      )
    else {
      throw failure("Shared keyboard App Group container is unavailable.")
    }
    var directory = container.appendingPathComponent("dovo-keyboard", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    var resourceValues = URLResourceValues()
    resourceValues.isExcludedFromBackup = true
    try? directory.setResourceValues(resourceValues)
    return directory
  }

  private func validatedFileURL(_ name: String) throws -> URL {
    guard Self.allowedFiles.contains(name) else {
      throw failure("Unsupported keyboard storage file.")
    }
    return try storageDirectory().appendingPathComponent(name)
  }

  private func isKeyboardEnabled() -> Bool {
    if let keyboards = UserDefaults.standard.object(forKey: "AppleKeyboards") as? [String],
      keyboards.contains(where: { $0 == Self.keyboardBundleId || $0.hasPrefix("\(Self.keyboardBundleId).") })
    {
      return true
    }
    return UITextInputMode.activeInputModes.contains { mode in
      let identifier = mode.value(forKey: "identifier") as? String ?? ""
      return identifier.contains(Self.keyboardBundleId)
    }
  }

  private func hasExtensionHeartbeat() -> Bool {
    guard let directory = try? storageDirectory() else { return false }
    let heartbeat = directory.appendingPathComponent("extension-status.json")
    guard let data = try? Data(contentsOf: heartbeat),
      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else {
      return false
    }
    return (json["hasFullAccess"] as? Bool) ?? false
  }

  private func notifyWatchBridge(_ selectorName: String) {
    DispatchQueue.main.async {
      guard let bridgeClass = NSClassFromString("DovoWatchSessionBridge") as? NSObject.Type else {
        return
      }
      let selector = NSSelectorFromString(selectorName)
      if bridgeClass.responds(to: selector) {
        _ = bridgeClass.perform(selector)
      }
    }
  }

  public func definition() -> ModuleDefinition {
    Name("DovoKeyboard")

    OnCreate {
      self.notifyWatchBridge("startBridge")
    }

    AsyncFunction("readFile") { (name: String) -> String? in
      let url = try self.validatedFileURL(name)
      guard FileManager.default.fileExists(atPath: url.path) else {
        return nil
      }
      let data = try Data(contentsOf: url)
      return String(decoding: data, as: UTF8.self)
    }

    AsyncFunction("writeFile") { (name: String, content: String) -> Bool in
      let url = try self.validatedFileURL(name)
      guard let data = content.data(using: .utf8) else {
        throw self.failure("Could not encode keyboard file as UTF-8.")
      }
      try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      if name == "catalog.json" {
        NotificationCenter.default.post(name: Notification.Name("DovoCatalogDidUpdate"), object: nil)
        self.notifyWatchBridge("syncCatalogNow")
      }
      return true
    }

    AsyncFunction("getStatus") { () -> [String: Any] in
      let enabled = await MainActor.run { self.isKeyboardEnabled() }
      let fullAccessLikely = self.hasExtensionHeartbeat()
      return [
        "enabled": enabled,
        "fullAccessLikely": fullAccessLikely,
      ]
    }

    AsyncFunction("openKeyboardSettings") { () -> Bool in
      await MainActor.run {
        guard let url = URL(string: UIApplication.openSettingsURLString) else {
          return false
        }
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
        return true
      }
    }
  }
}
