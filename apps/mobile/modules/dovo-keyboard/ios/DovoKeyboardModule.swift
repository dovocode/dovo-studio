import CoreSpotlight
import CryptoKit
import ExpoModulesCore
import Foundation
import LocalAuthentication
import Security
import UIKit
import UniformTypeIdentifiers
import WatchConnectivity

/// Shared Keychain helper moving device tokens out of App Group `catalog.json` (#37).
private enum DovoSharedTokenKeychain {
  static let service = "com.dovo.studio.keyboard.runtimeTokens"

  /// Returns `true` only when the token was persisted in the shared access group so extensions can read it.
  @discardableResult
  static func save(token: String, for machineId: String, accessGroup: String?) -> Bool {
    guard !machineId.isEmpty, !token.isEmpty, let data = token.data(using: .utf8) else { return false }
    guard let group = accessGroup, !group.isEmpty else { return false }
    let baseQuery: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: machineId,
      kSecAttrAccessGroup as String: group,
    ]
    SecItemDelete(baseQuery as CFDictionary)
    var add = baseQuery
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
  }
}

public class DovoKeyboardModule: Module {
  private static let appGroupId = "group.com.dovo.studio"
  private static let keyboardBundleId = "com.dovo.studio.keyboard"
  private static let spotlightDomain = "com.dovo.studio.threads"
  private static let allowedFiles: Set<String> = [
    "clipboard-history.json",
    "clipboard-sync.json",
    "snippets.json",
    "config.json",
    "catalog.json",
    "pending-dictation.json",
    "pending-live-action.json",
    "recent-emojis.json",
    "emoji-skin-tones.json",
    "user-predictions.json",
  ]

  private static func decodeBase64Flexible(_ value: String) -> Data? {
    var s = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    let rem = s.count % 4
    if rem > 0 { s += String(repeating: "=", count: 4 - rem) }
    return Data(base64Encoded: s)
  }

  private static func encodeBase64Url(_ data: Data) -> String {
    data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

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

    Function("getWatchStatus") { () -> [String: Bool]? in
      guard WCSession.isSupported() else { return nil }
      let session = WCSession.default
      let activated = session.activationState == .activated
      return [
        "activated": activated,
        "paired": activated && session.isPaired,
        "appInstalled": activated && session.isWatchAppInstalled,
        "reachable": activated && session.isReachable,
      ]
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
      var outgoing = content
      if name == "catalog.json",
        let rawData = content.data(using: .utf8),
        var obj = try? JSONSerialization.jsonObject(with: rawData) as? [String: Any],
        var machines = obj["machines"] as? [[String: Any]]
      {
        let groupId =
          (Bundle.main.object(forInfoDictionaryKey: "DovoKeyboardAppGroupId") as? String)
          ?? (Bundle.main.object(forInfoDictionaryKey: "ExpoShareIntoAppGroupId") as? String)
          ?? Self.appGroupId
        var anyStripped = false
        for idx in machines.indices {
          if let id = machines[idx]["id"] as? String,
            let token = machines[idx]["token"] as? String,
            !token.isEmpty
          {
            if DovoSharedTokenKeychain.save(token: token, for: id, accessGroup: groupId) {
              machines[idx]["token"] = ""
              anyStripped = true
            }
          }
        }
        if anyStripped {
          obj["machines"] = machines
          if let sanitized = try? JSONSerialization.data(withJSONObject: obj),
            let sanitizedString = String(data: sanitized, encoding: .utf8)
          {
            outgoing = sanitizedString
          }
        }
        // Index recent threads in Spotlight whenever catalog refreshes (#49). The catalog leaves out
        // an empty list, and the domain is replaced so that deleted threads do not stay in search.
        let recent = obj["recentThreads"] as? [[String: Any]] ?? []
        let items: [CSSearchableItem] = recent.prefix(50).compactMap { entry in
          guard let id = entry["id"] as? String, !id.isEmpty,
            let title = entry["title"] as? String, !title.isEmpty
          else { return nil }
          let project = (entry["projectName"] as? String) ?? ""
          let machine = (entry["machineName"] as? String) ?? ""
          let runtimeId = (entry["runtimeId"] as? String) ?? ""
          let subtitle = [project, machine].filter { !$0.isEmpty }.joined(separator: " · ")
          let attrs = CSSearchableItemAttributeSet(contentType: UTType.text)
          attrs.title = title
          attrs.contentDescription = subtitle
          attrs.keywords = ["Dovo", "Thread", title, project, machine].filter { !$0.isEmpty }
          let uid = runtimeId.isEmpty ? "dovo-thread:\(id)" : "dovo-thread:\(runtimeId):\(id)"
          return CSSearchableItem(
            uniqueIdentifier: uid,
            domainIdentifier: Self.spotlightDomain,
            attributeSet: attrs
          )
        }
        let spotlight = CSSearchableIndex.default()
        spotlight.deleteSearchableItems(withDomainIdentifiers: [Self.spotlightDomain]) { error in
          guard error == nil, !items.isEmpty else { return }
          spotlight.indexSearchableItems(items, completionHandler: nil)
        }
      }
      guard let data = outgoing.data(using: .utf8) else {
        throw self.failure("Could not encode keyboard file as UTF-8.")
      }
      try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      if name == "catalog.json" {
        NotificationCenter.default.post(name: Notification.Name("DovoCatalogDidUpdate"), object: nil)
      }
      return true
    }

    AsyncFunction("isBiometricAvailable") { () -> Bool in
      let context = LAContext()
      var error: NSError?
      return context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
    }

    AsyncFunction("authenticateBiometric") { (reason: String) -> [String: Any] in
      let context = LAContext()
      var error: NSError?
      guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
        return ["success": false, "error": error?.localizedDescription ?? "Biometrics unavailable."]
      }
      return await withCheckedContinuation { continuation in
        context.evaluatePolicy(
          .deviceOwnerAuthentication,
          localizedReason: reason.isEmpty ? "Unlock Dovo Studio" : reason
        ) { ok, evalError in
          if ok {
            continuation.resume(returning: ["success": true])
          } else {
            continuation.resume(returning: [
              "success": false,
              "error": evalError?.localizedDescription ?? "Authentication cancelled.",
            ])
          }
        }
      }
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

    AsyncFunction("sealClipboardClip") {
      (keyBase64: String, vault: String, id: String, expires: Double, payloadJson: String) -> String in
      guard let keyData = Self.decodeBase64Flexible(keyBase64), keyData.count == 32 else {
        throw self.failure("Invalid clipboard vault key.")
      }
      guard let plainData = payloadJson.data(using: .utf8) else {
        throw self.failure("Invalid clipboard payload.")
      }
      let aad = Data("[\"\(vault)\",\"\(id)\",\(Int64(expires))]".utf8)
      let key = SymmetricKey(data: keyData)
      let nonce = AES.GCM.Nonce()
      let sealed = try AES.GCM.seal(plainData, using: key, nonce: nonce, authenticating: aad)
      var combined = Data()
      combined.append(contentsOf: sealed.nonce)
      combined.append(sealed.ciphertext)
      combined.append(sealed.tag)
      return Self.encodeBase64Url(combined)
    }

    AsyncFunction("openClipboardClip") {
      (keyBase64: String, vault: String, id: String, expires: Double, ciphertext: String) -> String in
      guard let keyData = Self.decodeBase64Flexible(keyBase64), keyData.count == 32 else {
        throw self.failure("Invalid clipboard vault key.")
      }
      guard let combined = Self.decodeBase64Flexible(ciphertext), combined.count >= 28 else {
        throw self.failure("Malformed clipboard envelope.")
      }
      let aad = Data("[\"\(vault)\",\"\(id)\",\(Int64(expires))]".utf8)
      let key = SymmetricKey(data: keyData)
      let box = try AES.GCM.SealedBox(combined: combined)
      let opened = try AES.GCM.open(box, using: key, authenticating: aad)
      return String(decoding: opened, as: UTF8.self)
    }
  }
}
