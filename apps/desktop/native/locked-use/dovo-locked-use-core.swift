import Foundation

// Decisions shared by the broker and the guard. This file uses Foundation only, so the packaging
// tests compile and run it on Linux. Keep it in step with packages/runtime/src/computer-use/
// locked-use-provider.ts and packages/protocol/src/runtime/locked-use.ts.

enum LockedUse {
  static let version = "1"
  static let service = "com.dovo.studio.locked-use.broker"
  static let guardIdentifier = "com.dovo.studio.locked-use.guard"
  static let rule = "com.dovo.studio.locked-use"
  static let mechanism = "DovoLockedUse:consume,privileged"
  static let screenUnlockRight = "system.login.screensaver"
  static let loginWindowRule = "use-login-window-ui"
  static let challengeLifetime: TimeInterval = 120
  static let grantLifetime: TimeInterval = 300
  static let clockSkew: TimeInterval = 5
  /// Time macOS gets to finish an unlock after the broker allowed it.
  static let unlockSettling: TimeInterval = 5
}

struct LockedUseError: LocalizedError {
  let errorDescription: String?
  init(_ message: String) { errorDescription = message }
}

struct Challenge: Codable {
  let challengeId, nonce, runtimeId, taskId, turnId, scope, expiresAt: String

  var canonicalPayload: String {
    ["dovo-locked-use-v1", runtimeId, challengeId, nonce, taskId, turnId, scope, expiresAt]
      .joined(separator: "\n")
  }
  /// Newlines separate the signed fields, so a field with one could imitate another challenge.
  var hasPlainFields: Bool {
    [runtimeId, challengeId, nonce, taskId, turnId, expiresAt].allSatisfy { field in
      (1...256).contains(field.utf8.count) && field.utf8.allSatisfy { (0x21...0x7e).contains($0) }
    }
  }
  var expiry: Date? {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.date(from: expiresAt)
  }
}

struct Enrollment: Codable {
  let runtimeId, deviceId, deviceName, publicKey: String

  /// The raw 32-byte key inside the SPKI form that the runtime sends.
  func rawKey() throws -> Data {
    let prefix = Data([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00])
    guard let spki = Data(base64Encoded: publicKey), spki.count == 44, spki.starts(with: prefix)
    else { throw LockedUseError("The enrolled key is not an Ed25519 key.") }
    return Data(spki.dropFirst(prefix.count))
  }
}

struct GrantRequest: Codable {
  let grantId, deviceId, signature: String
  let challenge: Challenge
}

/// Root-owned state. Spent nonces survive a broker restart, so a restart cannot allow a replay.
struct BrokerState: Codable {
  var enrollments: [Enrollment] = []
  var spentNonces: [String: Date] = [:]
  /// Set while the Mac may be unlocked for an agent. A restarted broker locks the Mac when set.
  var openGrantId: String?

  typealias Verify = (_ key: Data, _ signature: Data, _ message: Data) -> Bool

  /// Checks one signed request and returns the state with its nonce spent.
  func spending(_ request: GrantRequest, now: Date, verify: Verify) throws -> BrokerState {
    let challenge = request.challenge
    guard openGrantId == nil else { throw LockedUseError("Another grant is open on this Mac.") }
    guard let device = enrollments.first(where: { $0.deviceId == request.deviceId }),
      device.runtimeId == challenge.runtimeId
    else { throw LockedUseError("This device is not enrolled on this Mac.") }
    guard challenge.hasPlainFields, ["observe", "input"].contains(challenge.scope),
      challenge.nonce.utf8.count >= 43
    else { throw LockedUseError("The unlock request is not valid.") }
    guard let expiry = challenge.expiry, expiry > now,
      expiry <= now.addingTimeInterval(LockedUse.challengeLifetime + LockedUse.clockSkew)
    else { throw LockedUseError("The unlock request expired.") }
    guard spentNonces[challenge.nonce] == nil else {
      throw LockedUseError("The unlock request was already used.")
    }
    guard let signature = Data(base64Encoded: request.signature), signature.count == 64,
      verify(try device.rawKey(), signature, Data(challenge.canonicalPayload.utf8))
    else { throw LockedUseError("The signature does not match this device.") }
    var next = self
    next.spentNonces = spentNonces.filter { $0.value > now }
    next.spentNonces[challenge.nonce] = expiry
    next.openGrantId = request.grantId
    return next
  }
}

/// What must be true at the moment the lock screen asks. Every missing fact is a denial.
struct GrantReadiness {
  var armedUntil: Date?
  var lastHeartbeat: Date?
  var privacyLive = false
  var consumedAt: Date?
  /// Set once the grant must end. It never becomes usable again.
  var closing = false
  var expiresAt: Date
  var userID: UInt32

  func allowsUnlock(now: Date, consoleUserID: UInt32?) -> Bool {
    guard consumedAt == nil, !closing, privacyLive, now < expiresAt, let armedUntil, now < armedUntil,
      let lastHeartbeat, now.timeIntervalSince(lastHeartbeat) < 2
    else { return false }
    return consoleUserID == userID
  }
  /// The guard reports twice a second. Silence means the privacy screen may be gone.
  func mustLock(now: Date) -> Bool {
    closing || now >= expiresAt || now.timeIntervalSince(lastHeartbeat ?? .distantPast) >= 3
  }
  /// Right after an approval the Mac still reads as locked while macOS opens it. Trusting that
  /// reading would close the grant and leave the opened Mac without a guard.
  func lockIsFinal(now: Date) -> Bool {
    guard let consumedAt else { return true }
    return now.timeIntervalSince(consumedAt) >= LockedUse.unlockSettling
  }
}

/// Edits of `system.login.screensaver`. They refuse any rule Dovo does not fully understand.
enum UnlockRule {
  private static let stockKeys: Set<String> = [
    "class", "comment", "created", "identifier", "k-of-n", "modified", "rule", "shared", "tries",
    "version",
  ]

  static func names(_ rule: [String: Any]) throws -> [String] {
    let list = (rule["rule"] as? String).map { [$0] } ?? rule["rule"] as? [String] ?? []
    guard rule["class"] as? String == "rule", !list.isEmpty else {
      throw LockedUseError("The macOS screen unlock rule is not a rule list.")
    }
    return list
  }

  static func adding(_ entry: String, to rule: [String: Any]) throws -> [String: Any] {
    let list = try names(rule)
    let others = list.filter { $0 != entry }
    guard Set(rule.keys).isSubset(of: stockKeys),
      others.last == LockedUse.loginWindowRule
    else {
      throw LockedUseError(
        "Another product or a management profile changed the macOS screen unlock rule.")
    }
    let required = rule["k-of-n"] as? Int
    guard rule["k-of-n"] == nil || required == 1, list.count == 1 || required == 1 else {
      throw LockedUseError("The macOS screen unlock rule needs several approvals.")
    }
    var nextRule: [String] = []
    if list.contains(entry) && list.last == LockedUse.loginWindowRule {
      for item in list where !nextRule.contains(item) { nextRule.append(item) }
    } else {
      nextRule = [entry] + others
    }
    var next = rule
    next["rule"] = nextRule
    next["k-of-n"] = 1
    next["tries"] = 1
    return next
  }

  static func removing(_ entry: String, from rule: [String: Any]) throws -> [String: Any] {
    let list = try names(rule)
    guard list.contains(entry) else { return rule }
    let others = list.filter { $0 != entry }
    guard !others.isEmpty else {
      throw LockedUseError("Removing Dovo would leave macOS without a way to unlock the screen.")
    }
    var next = rule
    next["rule"] = others
    if others.count == 1 {
      next["k-of-n"] = nil
      next["tries"] = nil
    }
    return next
  }
}

#if canImport(Darwin)
  /// Called by the authorization plug-in. `DovoLockedUsePlugin.m` declares the same selector.
  @objc(DovoLockedUseConsumer) protocol LockedUseConsumer {
    @objc(consumeGrantWithReply:) func consumeGrant(reply: @escaping (Bool) -> Void)
  }

  /// Called by the signed guard. Replies carry an error message, or nil on success.
  @objc(DovoLockedUseBroker) protocol LockedUseBroker {
    func facts(reply: @escaping (_ version: String, _ ruleError: String?) -> Void)
    func enroll(_ enrollment: Data, reply: @escaping (String?) -> Void)
    func unenroll(_ deviceId: String, reply: @escaping (String?) -> Void)
    func prepare(_ request: Data, reply: @escaping (_ expiresAt: Date?, _ error: String?) -> Void)
    func heartbeat(_ grantId: String, privacyLive: Bool, reply: @escaping (_ consumed: Bool) -> Void)
    func arm(_ grantId: String, reply: @escaping (String?) -> Void)
    func finish(_ grantId: String, reply: @escaping (String?) -> Void)
  }
#endif
