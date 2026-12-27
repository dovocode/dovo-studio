import CryptoKit
import Foundation
import IOKit
import Security
import SystemConfiguration

// Root LaunchDaemon. It alone decides whether the lock screen may open, and it locks the Mac again
// when the guard disappears. `install-rule` and `remove-rule` serve the install scripts.

func consoleIsLocked() -> Bool? {
  let root = IORegistryGetRootEntry(kIOMainPortDefault)
  guard root != 0 else { return nil }
  defer { IOObjectRelease(root) }
  return IORegistryEntryCreateCFProperty(
    root, "IOConsoleLocked" as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue() as? Bool
}

func consoleUserID() -> uid_t? {
  var uid: uid_t = 0
  guard let name = SCDynamicStoreCopyConsoleUser(nil, &uid, nil) as String?,
    name != "loginwindow", uid != 0
  else { return nil }
  return uid
}

func sleepDisplay() {
  DispatchQueue.global(qos: .userInitiated).async {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/pmset")
    process.arguments = ["displaysleepnow"]
    guard (try? process.run()) != nil else { return }
    process.waitUntilExit()
  }
}

private let loginFrameworkPath =
  "/System/Library/PrivateFrameworks/login.framework/Versions/Current/login"

func hasImmediateLockSymbol() -> Bool {
  guard let library = dlopen(loginFrameworkPath, RTLD_LAZY) else { return false }
  return dlsym(library, "SACLockScreenImmediate") != nil
}

/// Drops privileges to the console user inside their Aqua session and locks immediately,
/// regardless of the user's Lock Screen delay setting.
func lockSessionAsConsoleUser(_ uid: uid_t) -> Bool {
  guard uid != 0, consoleUserID() == uid, let entry = getpwuid(uid),
    let library = dlopen(loginFrameworkPath, RTLD_LAZY),
    let symbol = dlsym(library, "SACLockScreenImmediate")
  else { return false }
  let gid = entry.pointee.pw_gid
  if let name = entry.pointee.pw_name {
    _ = initgroups(name, Int32(gid))
  }
  guard setgid(gid) == 0, setuid(uid) == 0 else { return false }
  typealias Lock = @convention(c) () -> Void
  unsafeBitCast(symbol, to: Lock.self)()
  return true
}

func lockConsole(uid: uid_t?) {
  guard let uid, hasImmediateLockSymbol() else {
    sleepDisplay()
    return
  }
  let executable = CommandLine.arguments[0]
  DispatchQueue.global(qos: .userInitiated).async {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/launchctl")
    process.arguments = ["asuser", String(uid), executable, "lock-session", String(uid)]
    let ran = (try? process.run()) != nil
    if ran { process.waitUntilExit() }
    if !ran || process.terminationStatus != 0 {
      sleepDisplay()
    }
  }
}

/// The team that signed this broker. An unsigned or ad hoc build has none and accepts nobody.
func ownTeamIdentifier() -> String? {
  var code: SecCode?
  var staticCode: SecStaticCode?
  var information: CFDictionary?
  guard SecCodeCopySelf([], &code) == errSecSuccess, let code,
    SecCodeCopyStaticCode(code, [], &staticCode) == errSecSuccess, let staticCode,
    SecCodeCopySigningInformation(
      staticCode, SecCSFlags(rawValue: kSecCSSigningInformation), &information) == errSecSuccess
  else { return nil }
  let team = (information as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String
  return team?.range(of: "^[A-Z0-9]{10}$", options: .regularExpression) == nil ? nil : team
}

enum AuthorizationDatabase {
  static func read(_ right: String) throws -> [String: Any] {
    var definition: CFDictionary?
    let status = AuthorizationRightGet(right, &definition)
    guard status == errAuthorizationSuccess, let value = definition as? [String: Any] else {
      throw LockedUseError("macOS could not read the rule \(right) (\(status)).")
    }
    return value
  }

  private static func change(_ work: (AuthorizationRef) -> OSStatus, _ name: String) throws {
    var reference: AuthorizationRef?
    let created = AuthorizationCreate(nil, nil, [], &reference)
    guard created == errAuthorizationSuccess, let reference else {
      throw LockedUseError("macOS refused authorization access (\(created)).")
    }
    defer { AuthorizationFree(reference, []) }
    let status = work(reference)
    guard status == errAuthorizationSuccess else {
      throw LockedUseError("macOS could not change the rule \(name) (\(status)).")
    }
  }
  private static func write(_ name: String, _ rule: [String: Any]) throws {
    try change({ AuthorizationRightSet($0, name, rule as CFDictionary, nil, nil, nil) }, name)
  }

  /// Dovo's own rule must exist before the screen unlock rule names it.
  static func install() throws {
    let previous = try read(LockedUse.screenUnlockRight)
    let merged = try UnlockRule.adding(LockedUse.rule, to: previous)
    try write(
      LockedUse.rule,
      [
        "class": "evaluate-mechanisms",
        "comment": "Dovo Studio unlock approved by a paired device.",
        "mechanisms": [LockedUse.mechanism],
        "shared": false,
        "tries": 1,
      ])
    do {
      try write(LockedUse.screenUnlockRight, merged)
      try check()
    } catch {
      try? write(LockedUse.screenUnlockRight, previous)
      throw error
    }
  }

  static func remove() throws {
    let current = try read(LockedUse.screenUnlockRight)
    if try UnlockRule.names(current).contains(LockedUse.rule) {
      try write(
        LockedUse.screenUnlockRight, try UnlockRule.removing(LockedUse.rule, from: current))
      guard !(try UnlockRule.names(read(LockedUse.screenUnlockRight)).contains(LockedUse.rule))
      else { throw LockedUseError("macOS still names Dovo in the screen unlock rule.") }
    }
    if (try? read(LockedUse.rule)) != nil {
      try change({ AuthorizationRightRemove($0, LockedUse.rule) }, LockedUse.rule)
    }
  }

  static func check() throws {
    let rule = try read(LockedUse.screenUnlockRight)
    let names = try UnlockRule.names(rule)
    guard names.contains(LockedUse.rule), names.last == LockedUse.loginWindowRule,
      rule["k-of-n"] as? Int == 1,
      try read(LockedUse.rule)["mechanisms"] as? [String] == [LockedUse.mechanism]
    else { throw LockedUseError("macOS reset the screen unlock rule. Install locked use again.") }
  }
}

final class StateStore {
  private let directory = URL(
    fileURLWithPath: "/Library/Application Support/Dovo Studio/locked-use", isDirectory: true)
  private var file: URL { directory.appendingPathComponent("state.json") }

  /// A damaged file is an error. Treating it as empty would forget the spent nonces.
  func load() throws -> BrokerState {
    guard FileManager.default.fileExists(atPath: file.path) else { return BrokerState() }
    return try JSONDecoder().decode(BrokerState.self, from: Data(contentsOf: file))
  }
  func save(_ state: BrokerState) throws {
    try FileManager.default.createDirectory(
      at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o755])
    try JSONEncoder().encode(state).write(to: file, options: .atomic)
    try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
  }
}

/// Owns the enrolled keys and the single open grant. All access runs on `queue`.
final class Broker {
  private struct Grant {
    let id: String
    var readiness: GrantReadiness
    weak var connection: NSXPCConnection?
  }
  private let queue = DispatchQueue(label: LockedUse.service)
  private let store = StateStore()
  private var state: BrokerState
  private var grant: Grant?
  private var timer: DispatchSourceTimer?
  private var lockAttempts = 0
  /// A broker that restarts cannot know whether macOS is still finishing an unlock.
  private let startedAt = Date()

  init() throws {
    state = try store.load()
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now(), repeating: 1)
    timer.setEventHandler { [weak self] in self?.watch() }
    timer.resume()
    self.timer = timer
  }

  private func save(_ next: BrokerState) throws {
    try store.save(next)
    state = next
  }
  private func closeGrant() throws {
    var next = state
    next.openGrantId = nil
    try save(next)
    grant = nil
    lockAttempts = 0
  }

  /// Runs every second. Without a live guard it sleeps the display until macOS reports a lock.
  /// Installation requires an immediate password, so display sleep locks the Mac. After a reboot
  /// nobody is signed in, so a grant left open has nothing to lock. The attempt limit keeps the
  /// Mac usable when its owner turned the lock off while a grant was open.
  private func watch() {
    guard state.openGrantId != nil else { return }
    if let grant, !grant.readiness.mustLock(now: Date()) { return }
    grant?.readiness.closing = true
    let locked = consoleIsLocked() == true
    if locked && !lockIsFinal { return }
    if locked || consoleUserID() == nil || lockAttempts >= 120 {
      if lockAttempts >= 120 { NSLog("Dovo could not lock this Mac. Check the lock settings.") }
      try? closeGrant()
    } else {
      lockAttempts += 1
      lockConsole(uid: consoleUserID())
    }
  }

  private var lockIsFinal: Bool {
    let now = Date()
    return grant?.readiness.lockIsFinal(now: now)
      ?? (now.timeIntervalSince(startedAt) >= LockedUse.unlockSettling)
  }

  func consume() -> Bool {
    queue.sync {
      guard let open = grant, open.connection != nil,
        open.readiness.allowsUnlock(now: Date(), consoleUserID: consoleUserID())
      else { return false }
      grant?.readiness.consumedAt = Date()
      return true
    }
  }

  func enroll(_ data: Data, userID: uid_t) -> String? {
    attempt {
      guard state.openGrantId == nil, consoleIsLocked() == false, consoleUserID() == userID else {
        throw LockedUseError("Unlock this Mac yourself before you enroll a device.")
      }
      let enrollment = try JSONDecoder().decode(Enrollment.self, from: data)
      _ = try Curve25519.Signing.PublicKey(rawRepresentation: enrollment.rawKey())
      var next = state
      next.enrollments.removeAll { $0.deviceId == enrollment.deviceId }
      next.enrollments.append(enrollment)
      try save(next)
    }
  }

  func unenroll(_ deviceId: String) -> String? {
    attempt {
      var next = state
      next.enrollments.removeAll { $0.deviceId == deviceId }
      try save(next)
    }
  }

  func prepare(_ data: Data, connection: NSXPCConnection) throws -> Date {
    try queue.sync {
      let now = Date()
      guard consoleIsLocked() == true, consoleUserID() == connection.effectiveUserIdentifier else {
        throw LockedUseError("This Mac is not locked by the user who runs Dovo Studio.")
      }
      let request = try JSONDecoder().decode(GrantRequest.self, from: data)
      // Save the spent nonce before anything can use the grant.
      try save(
        state.spending(request, now: now) { key, signature, message in
          (try? Curve25519.Signing.PublicKey(rawRepresentation: key))?
            .isValidSignature(signature, for: message) ?? false
        })
      let expiresAt = now.addingTimeInterval(LockedUse.grantLifetime)
      grant = Grant(
        id: request.grantId,
        readiness: GrantReadiness(
          lastHeartbeat: now, expiresAt: expiresAt, userID: connection.effectiveUserIdentifier),
        connection: connection)
      return expiresAt
    }
  }

  func heartbeat(_ id: String, privacyLive: Bool, connection: NSXPCConnection) -> Bool {
    queue.sync {
      guard owns(id, connection) else { return false }
      grant?.readiness.lastHeartbeat = Date()
      grant?.readiness.privacyLive = privacyLive
      return grant?.readiness.consumedAt != nil
    }
  }

  func arm(_ id: String, connection: NSXPCConnection) -> String? {
    attempt {
      guard owns(id, connection), grant?.readiness.privacyLive == true,
        grant?.readiness.consumedAt == nil, grant?.readiness.closing == false
      else { throw LockedUseError("The privacy screen is not ready.") }
      grant?.readiness.armedUntil = Date().addingTimeInterval(30)
    }
  }

  func finish(_ id: String, connection: NSXPCConnection) -> String? {
    attempt {
      guard state.openGrantId == id else { return }  // The watchdog already closed it.
      guard owns(id, connection) else { throw LockedUseError("This grant is not yours.") }
      grant?.readiness.closing = true
      guard consoleIsLocked() == true, lockIsFinal else {
        throw LockedUseError("This Mac is not locked yet.")
      }
      try closeGrant()
    }
  }

  /// A guard that disconnects loses its grant at once instead of after a missed heartbeat.
  func disconnected(_ connection: NSXPCConnection) {
    queue.async {
      guard self.grant?.connection === connection || self.grant?.connection == nil else { return }
      self.grant?.readiness.privacyLive = false
      self.grant?.readiness.lastHeartbeat = nil
      self.watch()
    }
  }

  private func owns(_ id: String, _ connection: NSXPCConnection) -> Bool {
    grant?.id == id && grant?.connection === connection
  }
  private func attempt(_ work: () throws -> Void) -> String? {
    queue.sync {
      do {
        try work()
        return nil
      } catch { return error.localizedDescription }
    }
  }
}

final class ConsumerEndpoint: NSObject, LockedUseConsumer {
  let broker: Broker
  init(_ broker: Broker) { self.broker = broker }
  func consumeGrant(reply: @escaping (Bool) -> Void) { reply(broker.consume()) }
}

final class GuardEndpoint: NSObject, LockedUseBroker {
  private let broker: Broker
  private unowned let connection: NSXPCConnection
  init(_ broker: Broker, _ connection: NSXPCConnection) {
    self.broker = broker
    self.connection = connection
  }
  func facts(reply: @escaping (String, String?) -> Void) {
    do {
      try AuthorizationDatabase.check()
      reply(LockedUse.version, nil)
    } catch { reply(LockedUse.version, error.localizedDescription) }
  }
  func enroll(_ enrollment: Data, reply: @escaping (String?) -> Void) {
    reply(broker.enroll(enrollment, userID: connection.effectiveUserIdentifier))
  }
  func unenroll(_ deviceId: String, reply: @escaping (String?) -> Void) {
    reply(broker.unenroll(deviceId))
  }
  func prepare(_ request: Data, reply: @escaping (Date?, String?) -> Void) {
    do { reply(try broker.prepare(request, connection: connection), nil) } catch {
      reply(nil, error.localizedDescription)
    }
  }
  func heartbeat(_ grantId: String, privacyLive: Bool, reply: @escaping (Bool) -> Void) {
    reply(broker.heartbeat(grantId, privacyLive: privacyLive, connection: connection))
  }
  func arm(_ grantId: String, reply: @escaping (String?) -> Void) {
    reply(broker.arm(grantId, connection: connection))
  }
  func finish(_ grantId: String, reply: @escaping (String?) -> Void) {
    reply(broker.finish(grantId, connection: connection))
  }
}

final class ListenerDelegate: NSObject, NSXPCListenerDelegate {
  private let broker: Broker
  private let team: String
  init(broker: Broker, team: String) {
    self.broker = broker
    self.team = team
  }

  /// macOS checks each requirement against the audit token of every message on the connection.
  func listener(_ listener: NSXPCListener, shouldAcceptNewConnection connection: NSXPCConnection)
    -> Bool
  {
    if connection.effectiveUserIdentifier == 0 {
      // Privileged plug-ins run as root inside Apple's authorization host.
      connection.setCodeSigningRequirement(
        """
        anchor apple and (identifier "com.apple.authorizationhost" \
        or identifier "com.apple.authorizationhosthelper.arm64" \
        or identifier "com.apple.authorizationhosthelper.x86_64")
        """)
      connection.exportedInterface = NSXPCInterface(with: LockedUseConsumer.self)
      connection.exportedObject = ConsumerEndpoint(broker)
    } else {
      connection.setCodeSigningRequirement(
        """
        anchor apple generic and identifier "\(LockedUse.guardIdentifier)" \
        and certificate leaf[subject.OU] = "\(team)"
        """)
      connection.exportedInterface = NSXPCInterface(with: LockedUseBroker.self)
      connection.exportedObject = GuardEndpoint(broker, connection)
      connection.invalidationHandler = { [broker, weak connection] in
        if let connection { broker.disconnected(connection) }
      }
    }
    connection.resume()
    return true
  }
}

@main enum BrokerMain {
  static func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
  }

  static func main() {
    let command = CommandLine.arguments.dropFirst().first
    if command == "can-lock-immediately" {
      exit(hasImmediateLockSymbol() ? 0 : 1)
    }
    guard geteuid() == 0 else { fail("Run the locked-use broker as root.") }
    do {
      switch command {
      case "install-rule": try AuthorizationDatabase.install()
      case "remove-rule": try AuthorizationDatabase.remove()
      case "lock-session":
        guard let raw = CommandLine.arguments.dropFirst(2).first, let uid = uid_t(raw),
          lockSessionAsConsoleUser(uid)
        else { exit(1) }
      case nil: try serve()
      default:
        fail(
          "Usage: dovo-locked-use-broker [install-rule | remove-rule | can-lock-immediately | lock-session <uid>]"
        )
      }
    } catch { fail(error.localizedDescription) }
  }

  private static func serve() throws {
    guard let team = ownTeamIdentifier() else {
      fail("This broker has no Developer ID signature, so it accepts no clients.")
    }
    let delegate = ListenerDelegate(broker: try Broker(), team: team)
    let listener = NSXPCListener(machServiceName: LockedUse.service)
    listener.delegate = delegate
    listener.resume()
    withExtendedLifetime((listener, delegate)) { dispatchMain() }
  }
}
