import AppKit
import ApplicationServices
import IOKit
import IOKit.hid
import IOKit.pwr_mgt
import LocalAuthentication

// Runs in the login session of the user who locked the Mac. `session` covers every display, blocks
// local input and locks the Mac again. Dovo Studio sends JSON lines on stdin and reads events on
// stdout. When stdin closes, the session ends and the Mac locks.

func consoleIsLocked() -> Bool? {
  let root = IORegistryGetRootEntry(kIOMainPortDefault)
  guard root != 0 else { return nil }
  defer { IOObjectRelease(root) }
  return IORegistryEntryCreateCFProperty(
    root, "IOConsoleLocked" as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue() as? Bool
}

@discardableResult func run(_ path: String, _ arguments: [String]) -> String {
  let process = Process()
  let pipe = Pipe()
  process.executableURL = URL(fileURLWithPath: path)
  process.arguments = arguments
  process.standardOutput = pipe
  process.standardError = pipe
  guard (try? process.run()) != nil else { return "" }
  let output = pipe.fileHandleForReading.readDataToEndOfFile()
  process.waitUntilExit()
  return String(decoding: output, as: UTF8.self)
}

func printLine(_ value: [String: Any?]) {
  let object = value.mapValues { $0 ?? NSNull() }
  guard let data = try? JSONSerialization.data(withJSONObject: object) else { return }
  FileHandle.standardOutput.write(data + Data("\n".utf8))
}

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data(message.utf8))
  exit(1)
}

/// Connects to the system-wide broker service. Only root can register that name.
final class BrokerClient {
  let connection = NSXPCConnection(machServiceName: LockedUse.service, options: .privileged)
  init() {
    connection.remoteObjectInterface = NSXPCInterface(with: LockedUseBroker.self)
    connection.resume()
  }

  func proxy(_ failed: @escaping (Error) -> Void) -> LockedUseBroker? {
    connection.remoteObjectProxyWithErrorHandler(failed) as? LockedUseBroker
  }

  /// Returns nil when the broker does not answer in time.
  func wait<Value>(
    _ seconds: Double = 5, _ call: (LockedUseBroker, @escaping (Value) -> Void) -> Void
  ) -> Value? {
    let done = DispatchSemaphore(value: 0)
    let lock = NSLock()
    var result: Value?
    guard let broker = proxy({ _ in done.signal() }) else { return nil }
    call(broker) { value in
      lock.withLock { result = value }
      done.signal()
    }
    _ = done.wait(timeout: .now() + seconds)
    return lock.withLock { result }
  }
}

/// Opaque windows above everything on every display. Agent clicks pass through to the apps below.
final class PrivacyScreen {
  private var windows: [NSWindow] = []
  private var observer: NSObjectProtocol?

  func show(displaysChanged: @escaping () -> Void) {
    cover()
    observer = NotificationCenter.default.addObserver(
      forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main
    ) { [weak self] _ in
      self?.cover()
      displaysChanged()
    }
  }

  private func cover() {
    let previous = windows
    windows = NSScreen.screens.map { screen in
      let window = NSWindow(
        contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
      window.level = NSWindow.Level(rawValue: Int(CGShieldingWindowLevel()))
      window.collectionBehavior = [
        .canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle,
      ]
      window.backgroundColor = .black
      window.isOpaque = true
      window.hasShadow = false
      window.canHide = false
      window.ignoresMouseEvents = true
      window.isReleasedWhenClosed = false
      // Keeps the cover out of the screenshots that the agent takes.
      window.sharingType = .none
      let label = NSTextField(
        labelWithString: "Dovo Studio is using this Mac. Press any key to lock it.")
      label.textColor = .white
      label.font = .systemFont(ofSize: 20, weight: .medium)
      label.translatesAutoresizingMaskIntoConstraints = false
      if let content = window.contentView {
        content.addSubview(label)
        NSLayoutConstraint.activate([
          label.centerXAnchor.constraint(equalTo: content.centerXAnchor),
          label.centerYAnchor.constraint(equalTo: content.centerYAnchor),
        ])
      }
      window.setFrame(screen.frame, display: true)
      window.orderFrontRegardless()
      return window
    }
    // Cover first, then remove the old windows, so a display change never shows the desktop.
    previous.forEach { $0.orderOut(nil) }
  }

  /// Compares the real displays with the covers, because a display can appear between events.
  var isLive: Bool {
    var count: UInt32 = 0
    guard CGGetActiveDisplayList(0, nil, &count) == .success else { return false }
    // Sleeping displays can leave the list. With none left there is nothing to see.
    if count == 0 { return true }
    var displays = [CGDirectDisplayID](repeating: 0, count: Int(count))
    guard CGGetActiveDisplayList(count, &displays, &count) == .success else { return false }
    let covered = Set(
      windows.filter(\.isVisible).compactMap {
        $0.screen?.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID
      })
    return displays.prefix(Int(count)).allSatisfy(covered.contains)
  }
}

/// Blocks hardware events and reports the first one. Events from Cua Driver carry its process ID.
final class LocalInputMonitor {
  private let touched: (String) -> Void
  private var tap: CFMachPort?
  private var manager: IOHIDManager?
  init(touched: @escaping (String) -> Void) { self.touched = touched }

  func start() -> Bool {
    let context = Unmanaged.passUnretained(self).toOpaque()
    let types: [CGEventType] = [
      .keyDown, .keyUp, .flagsChanged, .leftMouseDown, .leftMouseUp, .rightMouseDown,
      .rightMouseUp, .otherMouseDown, .otherMouseUp, .mouseMoved, .leftMouseDragged,
      .rightMouseDragged, .otherMouseDragged, .scrollWheel, .tabletPointer, .tabletProximity,
    ]
    // Type 14 is NX_SYSDEFINED: media, brightness and power keys.
    let mask = types.reduce(CGEventMask(1 << 14)) { $0 | CGEventMask(1 << $1.rawValue) }
    guard
      let tap = CGEvent.tapCreate(
        tap: .cghidEventTap, place: .headInsertEventTap, options: .defaultTap,
        eventsOfInterest: mask,
        callback: { _, type, event, context in
          guard let context else { return nil }
          let monitor = Unmanaged<LocalInputMonitor>.fromOpaque(context).takeUnretainedValue()
          if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            // Keep blocking local input while the Mac locks.
            if let tap = monitor.tap { CGEvent.tapEnable(tap: tap, enable: true) }
            monitor.touched("macOS stopped the input guard.")
            return nil
          }
          if event.getIntegerValueField(.eventSourceUnixProcessID) != 0 {
            return Unmanaged.passUnretained(event)
          }
          monitor.touched("Someone used this Mac.")
          return nil
        }, userInfo: context),
      let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
    else { return false }
    CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
    CGEvent.tapEnable(tap: tap, enable: true)
    self.tap = tap

    // The HID manager also sees devices while the login window owns the event stream.
    let manager = IOHIDManagerCreate(kCFAllocatorDefault, IOOptionBits(kIOHIDOptionsTypeNone))
    let usages: [(page: Int, usage: Int)] = [
      (kHIDPage_GenericDesktop, kHIDUsage_GD_Keyboard),
      (kHIDPage_GenericDesktop, kHIDUsage_GD_Keypad),
      (kHIDPage_GenericDesktop, kHIDUsage_GD_Mouse),
      (kHIDPage_GenericDesktop, kHIDUsage_GD_Pointer),
      (kHIDPage_Digitizer, kHIDUsage_Dig_TouchPad),
    ]
    IOHIDManagerSetDeviceMatchingMultiple(
      manager,
      usages.map {
        [kIOHIDDeviceUsagePageKey: $0.page, kIOHIDDeviceUsageKey: $0.usage]
      } as CFArray)
    IOHIDManagerRegisterInputValueCallback(
      manager,
      { context, _, _, value in
        // Devices report released keys and zero movement when they connect.
        guard let context, IOHIDValueGetIntegerValue(value) != 0 else { return }
        Unmanaged<LocalInputMonitor>.fromOpaque(context).takeUnretainedValue()
          .touched("Someone used this Mac.")
      }, context)
    IOHIDManagerScheduleWithRunLoop(
      manager, CFRunLoopGetMain(), CFRunLoopMode.commonModes.rawValue)
    self.manager = manager
    return IOHIDManagerOpen(manager, IOOptionBits(kIOHIDOptionsTypeNone)) == kIOReturnSuccess
  }

  var isLive: Bool { manager != nil && tap.map { CGEvent.tapIsEnabled(tap: $0) } == true }
}

final class Session {
  private enum Phase { case idle, prepared, activating, active, locking }
  private let broker = BrokerClient()
  private let screen = PrivacyScreen()
  private lazy var input = LocalInputMonitor { [weak self] in self?.end($0) }
  private var phase = Phase.idle
  private var grantId = ""
  private var expiresAt = Date.distantPast
  private var heartbeat: Timer?
  private var lockTimer: Timer?
  private var consumed = false
  private var activity = IOPMAssertionID(0)

  private struct Command: Decodable { let action: String, reason: String? }

  func receive(_ line: Data) {
    guard let command = try? JSONDecoder().decode(Command.self, from: line) else {
      return end("Dovo Studio sent an unknown request.")
    }
    switch (command.action, phase) {
    case ("prepare", .idle): prepare(line)
    case ("activate", .prepared): activate()
    default: end(command.reason ?? "Locked use ended.")
    }
  }

  private func say(_ state: String, _ message: String? = nil) {
    var event: [String: Any?] = ["state": state]
    if let message { event["message"] = message }
    if state == "prepared" || state == "active" {
      let formatter = ISO8601DateFormatter()
      formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
      event["expiresAt"] = formatter.string(from: expiresAt)
    }
    printLine(event)
  }
  /// Before the broker opens a grant the Mac is still locked, so the guard may simply exit.
  private func reject(_ message: String) -> Never {
    say("failed", message)
    exit(1)
  }

  private func prepare(_ line: Data) {
    guard let request = try? JSONDecoder().decode(GrantRequest.self, from: line) else {
      reject("Dovo Studio sent an unknown request.")
    }
    let reply: (Date?, String?)? = broker.wait { broker, done in
      broker.prepare(line) { done(($0, $1)) }
    }
    guard let expiry = reply?.0 else {
      reject(reply?.1 ?? "The locked-use broker did not answer.")
    }
    grantId = request.grantId
    expiresAt = expiry
    phase = .prepared
    broker.connection.invalidationHandler = { [weak self] in
      DispatchQueue.main.async { self?.end("The locked-use broker stopped.") }
    }
    // Report new covers at once, because the lock screen asks as soon as a display wakes.
    screen.show { [weak self] in
      guard let self, self.heartbeat != nil else { return }
      self.beat()
    }
    guard input.start() else {
      return end("Allow Input Monitoring and Accessibility for Dovo Studio.")
    }
    // Give the window server one turn to place the covers before the first report.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
      guard let self, self.phase == .prepared else { return }
      guard self.isPrivate else { return self.end("The privacy screen could not cover this Mac.") }
      self.beat()
      self.heartbeat = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) {
        [weak self] _ in self?.beat()
      }
      self.say("prepared")
    }
  }

  private var isPrivate: Bool { screen.isLive && input.isLive }

  private func beat() {
    let live = isPrivate
    broker.proxy { _ in }?.heartbeat(grantId, privacyLive: live && phase != .locking) { [weak self] consumed in
      DispatchQueue.main.async { if consumed { self?.consumed = true } }
    }
    if phase == .locking { return }
    // While the Mac is locked, a missing cover only makes the broker deny the unlock.
    if !live && consoleIsLocked() != true { return end("The privacy screen stopped.") }
    if Date() >= expiresAt { return end("The approval expired.") }
    // The approval covers one unlock. After a lock the agent needs a new signature.
    if phase == .active, consoleIsLocked() != false { end("This Mac locked.") }
  }

  /// Wakes the display and submits the lock screen so macOS evaluates `system.login.screensaver`
  /// while the broker grant is armed. With `use-login-window-ui`, waking the display alone only
  /// shows `LWDefaultScreenLockUI` and never invokes `authd` until an unlock attempt is submitted.
  private func activate() {
    phase = .activating
    let error: String?? = broker.wait { broker, done in broker.arm(self.grantId, reply: done) }
    guard case .some(.none) = error else {
      return end((error ?? nil) ?? "The locked-use broker did not answer.")
    }
    wakeDisplay()
    waitForUnlock(until: Date() + 25)
    scheduleLoginWindowSubmit(after: 1.5, attempt: 1)
  }

  private func wakeDisplay() {
    if activity != 0 {
      IOPMAssertionRelease(activity)
      activity = 0
    }
    IOPMAssertionDeclareUserActivity(
      "Dovo Studio locked use" as CFString, kIOPMUserActiveLocal, &activity)
  }

  /// Sends a synthetic key sequence to `LWDefaultScreenLockUI` so `loginwindow` evaluates
  /// `system.login.screensaver`. Only runs while the broker grant is armed and unconsumed, so
  /// `DovoLockedUse:consume,privileged` approves before `use-login-window-ui` checks credentials.
  /// Events posted with `CGEvent.post` carry this process ID, so `LocalInputMonitor` passes them
  /// through without treating them as local hardware input.
  private func scheduleLoginWindowSubmit(after delay: TimeInterval, attempt: Int) {
    DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
      guard let self, self.canSubmitUnlock else { return }
      if attempt > 1 { self.wakeDisplay() }
      // First key reveals the password field when Touch ID hides it; second ensures non-empty text
      // before Return submits to `loginwindow`.
      self.postSyntheticKey(0x00)  // 'a'
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
        guard let self, self.canSubmitUnlock else { return }
        self.postSyntheticKey(0x00)  // 'a'
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
          guard let self, self.canSubmitUnlock else { return }
          self.postSyntheticKey(0x24)  // Return
          if attempt < 2 {
            self.scheduleLoginWindowSubmit(after: 3.0, attempt: attempt + 1)
          }
        }
      }
    }
  }

  private var canSubmitUnlock: Bool {
    phase == .activating && consoleIsLocked() == true && !consumed
  }

  private func postSyntheticKey(_ keyCode: CGKeyCode) {
    guard let source = CGEventSource(stateID: .hidSystemState),
      let down = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: true),
      let up = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: false)
    else { return }
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
  }

  private func waitForUnlock(until deadline: Date) {
    guard phase == .activating else { return }
    if consoleIsLocked() == false {
      guard isPrivate else { return end("The privacy screen stopped.") }
      // `consumed` arrives with the next heartbeat. Without it somebody else unlocked the Mac.
      if consumed {
        phase = .active
        return say("active")
      }
    }
    guard Date() < deadline else { return end("macOS did not accept the approval.") }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
      self?.waitForUnlock(until: deadline)
    }
  }

  /// Keeps the covers up and local input blocked until macOS confirms the lock.
  func end(_ reason: String) {
    guard phase != .locking else { return }
    if phase == .idle { reject(reason) }
    phase = .locking
    say("relocking", reason)
    beat()
    // Tell the root broker to begin closing immediately so its watchdog also enforces
    // `SACLockScreenImmediate` in the console user's Aqua session if this guard cannot.
    broker.proxy { _ in }?.finish(self.grantId) { _ in }
    lockScreen()
    var checks = 0
    let giveUpOnBroker = Date() + 10
    lockTimer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
      guard let self else { return }
      checks += 1
      if consoleIsLocked() == true {
        // The broker refuses while macOS may still finish an approved unlock. The covers stay up.
        // Without an answer, its watchdog closes the grant after launchd restarts it.
        let reply: String?? = self.broker.wait(1) { $0.finish(self.grantId, reply: $1) }
        let closed = reply.map { $0 == nil } ?? (Date() >= giveUpOnBroker)
        guard closed else { return }
        self.say("ended", reason)
        exit(0)
      }
      // Do not fall back to `pmset displaysleepnow` when `SACLockScreenImmediate` is available:
      // display sleep starts a `kLWLockFromDisplayDim` grace period that makes `loginwindow`
      // ignore subsequent `SACLockScreenImmediate` requests until the Lock Screen delay expires.
      if checks % 8 == 0 {
        self.lockScreen()
      }
    }
  }

  /// `SACLockScreenImmediate` is private, so display sleep covers a macOS version without it.
  private func lockScreen() {
    typealias Lock = @convention(c) () -> Int32
    let path = "/System/Library/PrivateFrameworks/login.framework/Versions/Current/login"
    if let library = dlopen(path, RTLD_LAZY),
      let symbol = dlsym(library, "SACLockScreenImmediate")
    {
      _ = unsafeBitCast(symbol, to: Lock.self)()
    } else {
      run("/usr/bin/pmset", ["displaysleepnow"])
    }
  }
}

private let loginFrameworkPath =
  "/System/Library/PrivateFrameworks/login.framework/Versions/Current/login"

func hasImmediateLockSymbol() -> Bool {
  guard let library = dlopen(loginFrameworkPath, RTLD_LAZY) else { return false }
  return dlsym(library, "SACLockScreenImmediate") != nil
}

func readInput() -> Data { FileHandle.standardInput.readDataToEndOfFile() }

func status() {
  let facts: (String, String?)? = BrokerClient().wait(2) { broker, done in
    broker.facts { done(($0, $1)) }
  }
  let plugin = FileManager.default.fileExists(
    atPath: "/Library/Security/SecurityAgentPlugins/DovoLockedUse.bundle")
  printLine([
    "pluginInstalled": plugin,
    "brokerRunning": facts != nil,
    "inputMonitoringGranted": IOHIDCheckAccess(kIOHIDRequestTypeListenEvent)
      == kIOHIDAccessTypeGranted,
    "accessibilityGranted": AXIsProcessTrusted(),
    "screenLockImmediate": hasImmediateLockSymbol()
      || run("/usr/sbin/sysadminctl", ["-screenLock", "status"]).contains("immediate"),
    "version": facts?.0,
    "error": plugin ? facts?.1 : nil,
  ])
}

/// Other processes of this user can start the guard, so a person must prove presence here.
func enroll() {
  let data = readInput()
  guard let enrollment = try? JSONDecoder().decode(Enrollment.self, from: data),
    (try? enrollment.rawKey()) != nil
  else { fail("The enrollment request is not valid.") }
  let name = String(enrollment.deviceName.filter { !$0.isNewline }.prefix(80))
  let context = LAContext()
  let done = DispatchSemaphore(value: 0)
  var approved = false
  context.evaluatePolicy(
    .deviceOwnerAuthentication,
    localizedReason: "allow \"\(name)\" to approve unlocks of this Mac for Dovo Studio agents"
  ) { success, _ in
    approved = success
    done.signal()
  }
  done.wait()
  guard approved else { fail("Enrollment was canceled at the Mac.") }
  finish(BrokerClient().wait { $0.enroll(data, reply: $1) })
}

func unenroll() {
  struct Request: Decodable { let deviceId: String }
  guard let request = try? JSONDecoder().decode(Request.self, from: readInput()) else {
    fail("The request is not valid.")
  }
  finish(BrokerClient().wait { $0.unenroll(request.deviceId, reply: $1) })
}

func finish(_ reply: String??) {
  guard let reply else { fail("The locked-use broker did not answer.") }
  if let error = reply { fail(error) }
}

@main enum GuardMain {
  static func main() {
    switch CommandLine.arguments.dropFirst().first {
    case "status": status()
    case "enroll": enroll()
    case "unenroll": unenroll()
    case "session": session()
    default: fail("Usage: dovo-locked-use-guard status | enroll | unenroll | session")
    }
  }

  private static func session() {
    let session = Session()
    Thread.detachNewThread {
      while let line = readLine() {
        DispatchQueue.main.async { session.receive(Data(line.utf8)) }
      }
      DispatchQueue.main.async { session.end("Dovo Studio closed.") }
    }
    // An ordinary termination request must still lock the Mac first.
    signal(SIGTERM, SIG_IGN)
    let terminate = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    terminate.setEventHandler { session.end("The privacy guard was asked to stop.") }
    terminate.resume()
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    withExtendedLifetime(terminate) { app.run() }
  }
}
