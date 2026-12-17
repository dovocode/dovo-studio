import Accelerate
import AppKit
import ApplicationServices
import AVFoundation
import CoreAudio
import CoreGraphics
import Darwin
import Foundation
import QuartzCore
import ScreenCaptureKit
import Vision

// MARK: - Constants & Shared Helpers

let kBridgeProtocolVersion = 2
let kAppVersion = "0.4.0"
let kBundleIdentifier = "dev.dovo.skydive-live"
let kSkydiveSyntheticMagic: Int64 = 0x534B594449564532 // "SKYDIVE2"
let kMaxControlLineBytes = 4 * 1024 * 1024
let kAudioPacketBytes = 664
let kAudioFrameSamples = 320
let kSystemDefaultMicUid = "__system_default__"

func defaultSessionFilePath() -> String {
    let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
    return appSupport
        .appendingPathComponent("DovoLiveDesktop", isDirectory: true)
        .appendingPathComponent("run", isDirectory: true)
        .appendingPathComponent("session.json")
        .path
}

func foldText(_ s: String) -> String {
    s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        .trimmingCharacters(in: .whitespacesAndNewlines)
}

func monotonicMs() -> Double {
    Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
}

func uuidBytes(_ uuidStr: String) -> [UInt8] {
    let u = UUID(uuidString: uuidStr) ?? UUID()
    return withUnsafeBytes(of: u.uuid) { Array($0) }
}

func buildRevisionString() -> String {
    (Bundle.main.infoDictionary?["DovoBuildRevision"] as? String)
        ?? (Bundle.main.infoDictionary?["CFBundleVersion"] as? String)
        ?? "dev"
}

// MARK: - Session Rendezvous Config

struct SessionRendezvous: Equatable {
    let protocolVersion: Int
    let sessionId: String
    let token: String
    let controlSocket: String
    let audioSocket: String
    let supervisorPid: Int32

    static func load(from path: String) -> SessionRendezvous? {
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let proto = obj["protocolVersion"] as? Int, proto == kBridgeProtocolVersion,
              let sid = obj["sessionId"] as? String, !sid.isEmpty,
              let tok = obj["token"] as? String, !tok.isEmpty,
              let ctl = obj["controlSocket"] as? String, !ctl.isEmpty,
              let aud = obj["audioSocket"] as? String, !aud.isEmpty else {
            return nil
        }
        let pid = (obj["supervisorPid"] as? NSNumber)?.int32Value ?? 0
        return SessionRendezvous(
            protocolVersion: proto,
            sessionId: sid,
            token: tok,
            controlSocket: ctl,
            audioSocket: aud,
            supervisorPid: pid
        )
    }
}

// MARK: - Multi-Display Geometry Helpers

struct DisplayInfo {
    let id: UInt32
    let index: Int
    let name: String
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let scale: Double
    let isMain: Bool

    func toDict() -> [String: Any] {
        [
            "id": id,
            "index": index,
            "name": name,
            "x": x,
            "y": y,
            "width": width,
            "height": height,
            "scale": scale,
            "isMain": isMain,
        ]
    }
}

func screenDisplayID(_ screen: NSScreen) -> UInt32 {
    (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? CGMainDisplayID()
}

func mainDisplayHeight() -> CGFloat {
    CGDisplayBounds(CGMainDisplayID()).height
}

func allDisplayInfos() -> [DisplayInfo] {
    let mainId = CGMainDisplayID()
    return NSScreen.screens.enumerated().map { (idx, scr) in
        let did = screenDisplayID(scr)
        let cg = CGDisplayBounds(did)
        return DisplayInfo(
            id: did,
            index: idx,
            name: scr.localizedName,
            x: Double(cg.origin.x),
            y: Double(cg.origin.y),
            width: Double(cg.width),
            height: Double(cg.height),
            scale: Double(scr.backingScaleFactor),
            isMain: did == mainId
        )
    }
}

func screenForDisplayID(_ displayId: UInt32?) -> NSScreen? {
    guard let target = displayId else { return cursorScreen() }
    return NSScreen.screens.first(where: { screenDisplayID($0) == target })
}

func cursorScreen() -> NSScreen {
    let mouse = NSEvent.mouseLocation
    if let hit = NSScreen.screens.first(where: { NSMouseInRect(mouse, $0.frame, false) }) {
        return hit
    }
    return NSScreen.main ?? NSScreen.screens.first!
}

func cursorCGPoint() -> CGPoint {
    let mouse = NSEvent.mouseLocation
    return CGPoint(x: mouse.x, y: mainDisplayHeight() - mouse.y)
}

func displayIDContainingCGPoint(_ pt: CGPoint) -> UInt32? {
    for scr in NSScreen.screens {
        let did = screenDisplayID(scr)
        if CGDisplayBounds(did).contains(pt) {
            return did
        }
    }
    return nil
}

func normToCGPoint(_ nx: Double, _ ny: Double, displayId: UInt32) -> CGPoint? {
    guard NSScreen.screens.contains(where: { screenDisplayID($0) == displayId }) else { return nil }
    let bounds = CGDisplayBounds(displayId)
    guard bounds.width > 0, bounds.height > 0 else { return nil }
    // Clamp strictly inside [0, 999.9] so coordinate 1000 never spills onto an adjacent display
    let cx = max(0.0, min(999.9, nx)) / 1000.0
    let cy = max(0.0, min(999.9, ny)) / 1000.0
    return CGPoint(
        x: bounds.origin.x + cx * bounds.size.width,
        y: bounds.origin.y + cy * bounds.size.height
    )
}

func normToLocalViewRect(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double, viewSize: CGSize) -> CGRect {
    let px1 = (x1 / 1000.0) * viewSize.width
    let px2 = (x2 / 1000.0) * viewSize.width
    let pyTop = viewSize.height - (y1 / 1000.0) * viewSize.height
    let pyBot = viewSize.height - (y2 / 1000.0) * viewSize.height
    return CGRect(
        x: min(px1, px2),
        y: min(pyTop, pyBot),
        width: max(20, abs(px2 - px1)),
        height: max(20, abs(pyTop - pyBot))
    )
}

// MARK: - Reconnecting JSON-RPC 2.0 Control + Binary 664-Byte Audio Transport

final class BridgeClient {
    private let sessionFilePath: String
    private let txQueue = DispatchQueue(label: "dev.dovo.skydive.bridge.tx")
    private let audioTxQueue = DispatchQueue(label: "dev.dovo.skydive.bridge.audiotx")
    private let stateLock = NSLock()

    private var controlFd: Int32 = -1
    private var audioFd: Int32 = -1
    private var activeRendezvous: SessionRendezvous? = nil
    private var currentSessionId: String = ""
    private var currentConnectionId: String = ""
    private var running = false
    private var reconnectDelayMs: Int = 250
    private var pendingHelloId: String? = nil

    var onConnected: ((String, String) -> Void)?
    var onDisconnected: ((String) -> Void)?
    var onRequest: ((String, String, [String: Any]) -> Void)?
    var onNotification: ((String, [String: Any]) -> Void)?

    var isConnected: Bool {
        stateLock.lock()
        defer { stateLock.unlock() }
        return controlFd >= 0 && !currentConnectionId.isEmpty
    }

    var sessionCredentials: (sessionId: String, connectionId: String) {
        stateLock.lock()
        defer { stateLock.unlock() }
        return (currentSessionId, currentConnectionId)
    }

    init(sessionFilePath: String) {
        self.sessionFilePath = sessionFilePath
    }

    func start() {
        signal(SIGPIPE, SIG_IGN)
        stateLock.lock()
        guard !running else {
            stateLock.unlock()
            return
        }
        running = true
        stateLock.unlock()

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            self?.connectionSupervisorLoop()
        }
        DispatchQueue.global(qos: .utility).async { [weak self] in
            self?.sessionWatcherLoop()
        }
    }

    func stop() {
        stateLock.lock()
        running = false
        stateLock.unlock()
        closeSockets()
    }

    private func connectUnixSocket(path: String) -> Int32 {
        let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return -1 }
        var nosig: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &nosig, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        let maxLen = MemoryLayout.size(ofValue: addr.sun_path) - 1
        guard bytes.count <= maxLen else {
            Darwin.close(fd)
            return -1
        }
        withUnsafeMutableBytes(of: &addr.sun_path) { buf in
            for (i, b) in bytes.enumerated() {
                buf[i] = b
            }
            buf[bytes.count] = 0
        }
        let len = socklen_t(MemoryLayout<sockaddr_un>.size)
        let rc = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                Darwin.connect(fd, sa, len)
            }
        }
        if rc != 0 {
            Darwin.close(fd)
            return -1
        }
        return fd
    }

    private func writeAll(fd: Int32, data: Data) -> Bool {
        guard fd >= 0 else { return false }
        return data.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return false }
            var sent = 0
            while sent < data.count {
                let n = Darwin.write(fd, base.advanced(by: sent), data.count - sent)
                if n < 0 {
                    if errno == EINTR { continue }
                    return false
                }
                if n == 0 { return false }
                sent += n
            }
            return true
        }
    }

    private func closeSockets() {
        stateLock.lock()
        let cfd = controlFd
        let afd = audioFd
        controlFd = -1
        audioFd = -1
        currentConnectionId = ""
        pendingHelloId = nil
        stateLock.unlock()

        if cfd >= 0 {
            Darwin.shutdown(cfd, SHUT_RDWR)
            Darwin.close(cfd)
        }
        if afd >= 0 {
            Darwin.shutdown(afd, SHUT_RDWR)
            Darwin.close(afd)
        }
    }

    private func sessionWatcherLoop() {
        while true {
            stateLock.lock()
            let alive = running
            let current = activeRendezvous
            let connected = (controlFd >= 0)
            stateLock.unlock()
            if !alive { return }

            if connected, let fresh = SessionRendezvous.load(from: sessionFilePath),
               let cur = current, fresh.sessionId != cur.sessionId {
                // Supervisor restarted with a new sessionId — force clean reconnect
                closeSockets()
            }
            Thread.sleep(forTimeInterval: 1.0)
        }
    }

    private func connectionSupervisorLoop() {
        while true {
            stateLock.lock()
            let alive = running
            stateLock.unlock()
            if !alive { return }

            guard let rdv = SessionRendezvous.load(from: sessionFilePath) else {
                Thread.sleep(forTimeInterval: Double(reconnectDelayMs) / 1000.0)
                reconnectDelayMs = min(2000, reconnectDelayMs * 2)
                continue
            }

            let cfd = connectUnixSocket(path: rdv.controlSocket)
            if cfd < 0 {
                Thread.sleep(forTimeInterval: Double(reconnectDelayMs) / 1000.0)
                reconnectDelayMs = min(2000, reconnectDelayMs * 2)
                continue
            }

            let helloId = UUID().uuidString
            stateLock.lock()
            controlFd = cfd
            activeRendezvous = rdv
            currentSessionId = rdv.sessionId
            currentConnectionId = ""
            pendingHelloId = helloId
            stateLock.unlock()

            let helloReq: [String: Any] = [
                "jsonrpc": "2.0",
                "id": helloId,
                "method": "session.hello",
                "params": [
                    "protocolVersion": kBridgeProtocolVersion,
                    "token": rdv.token,
                    "appVersion": kAppVersion,
                    "buildRevision": buildRevisionString(),
                    "pid": ProcessInfo.processInfo.processIdentifier,
                    "bundleId": Bundle.main.bundleIdentifier ?? kBundleIdentifier,
                    "capabilities": ["nativeAudioV1", "permissionStateV1", "axTargetsV1", "verifiedActionsV1"],
                ],
            ]
            sendRawControl(helloReq)

            // Blocking read loop on control socket until EOF/error
            var buf = Data()
            var tmp = [UInt8](repeating: 0, count: 16384)
            var disconnectReason = "eof"
            while true {
                let n = Darwin.read(cfd, &tmp, tmp.count)
                if n < 0 {
                    if errno == EINTR { continue }
                    disconnectReason = "read_error_\(errno)"
                    break
                }
                if n == 0 {
                    disconnectReason = "eof"
                    break
                }
                buf.append(contentsOf: tmp[0..<n])
                if buf.count > kMaxControlLineBytes {
                    disconnectReason = "frame_too_large"
                    break
                }
                while let nl = buf.firstIndex(of: 0x0A) {
                    let lineData = buf.subdata(in: 0..<nl)
                    buf.removeSubrange(0...nl)
                    handleIncomingControlLine(lineData, rdv: rdv)
                }
            }

            let wasHandshaked = isConnected
            closeSockets()
            if wasHandshaked {
                onDisconnected?(disconnectReason)
            }
            Thread.sleep(forTimeInterval: Double(reconnectDelayMs) / 1000.0)
            reconnectDelayMs = min(2000, max(250, reconnectDelayMs * 2))
        }
    }

    private func openAudioChannel(path: String, sessionId: String, connectionId: String, token: String) {
        audioTxQueue.async { [weak self] in
            guard let self else { return }
            let fd = self.connectUnixSocket(path: path)
            guard fd >= 0 else { return }
            let auth: [String: Any] = [
                "sessionId": sessionId,
                "connectionId": connectionId,
                "token": token,
            ]
            guard let jsonData = try? JSONSerialization.data(withJSONObject: auth, options: []),
                  var line = String(data: jsonData, encoding: .utf8) else {
                Darwin.close(fd)
                return
            }
            line.append("\n")
            guard let bytes = line.data(using: .utf8), self.writeAll(fd: fd, data: bytes) else {
                Darwin.close(fd)
                return
            }
            // Wait up to 2s for {"ok":true}\n ack
            var tv = timeval(tv_sec: 2, tv_usec: 0)
            setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
            var ackBuf = Data()
            var ch: UInt8 = 0
            while ackBuf.count < 1024 {
                let n = Darwin.read(fd, &ch, 1)
                if n <= 0 { break }
                if ch == 0x0A { break }
                ackBuf.append(ch)
            }
            guard let ackObj = try? JSONSerialization.jsonObject(with: ackBuf) as? [String: Any],
                  (ackObj["ok"] as? Bool) == true else {
                Darwin.close(fd)
                return
            }
            // Clear recv timeout now that auth succeeded
            var zeroTv = timeval(tv_sec: 0, tv_usec: 0)
            setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &zeroTv, socklen_t(MemoryLayout<timeval>.size))
            self.stateLock.lock()
            if self.currentConnectionId == connectionId {
                self.audioFd = fd
            } else {
                Darwin.close(fd)
            }
            self.stateLock.unlock()
        }
    }

    private func handleIncomingControlLine(_ data: Data, rdv: SessionRendezvous) {
        guard !data.isEmpty,
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return
        }

        // 1. Handshake response to session.hello
        if let id = obj["id"] as? String {
            stateLock.lock()
            let helloId = pendingHelloId
            stateLock.unlock()
            if id == helloId {
                if let res = obj["result"] as? [String: Any],
                   let sid = res["sessionId"] as? String,
                   let cid = res["connectionId"] as? String {
                    let audPath = (res["audioSocket"] as? String) ?? rdv.audioSocket
                    stateLock.lock()
                    currentSessionId = sid
                    currentConnectionId = cid
                    pendingHelloId = nil
                    reconnectDelayMs = 250
                    stateLock.unlock()
                    openAudioChannel(path: audPath, sessionId: sid, connectionId: cid, token: rdv.token)
                    onConnected?(sid, cid)
                } else {
                    closeSockets()
                }
                return
            }
        }

        // 2. Incoming request or notification from Python supervisor
        guard let method = obj["method"] as? String else { return }
        let params = (obj["params"] as? [String: Any]) ?? [:]
        if let reqId = obj["id"] as? String {
            onRequest?(reqId, method, params)
        } else {
            onNotification?(method, params)
        }
    }

    private func sendRawControl(_ dict: [String: Any]) {
        txQueue.async { [weak self] in
            guard let self else { return }
            self.stateLock.lock()
            let fd = self.controlFd
            self.stateLock.unlock()
            guard fd >= 0 else { return }
            guard let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
                  var line = String(data: data, encoding: .utf8) else { return }
            line.append("\n")
            guard let bytes = line.data(using: .utf8) else { return }
            if !self.writeAll(fd: fd, data: bytes) {
                self.closeSockets()
            }
        }
    }

    func sendNotification(_ method: String, params: [String: Any] = [:]) {
        let creds = sessionCredentials
        guard !creds.connectionId.isEmpty else { return }
        var p = params
        p["sessionId"] = creds.sessionId
        p["connectionId"] = creds.connectionId
        sendRawControl([
            "jsonrpc": "2.0",
            "method": method,
            "params": p,
        ])
    }

    func sendResult(id: String, result: [String: Any]) {
        sendRawControl([
            "jsonrpc": "2.0",
            "id": id,
            "result": result,
        ])
    }

    func sendError(id: String, code: Int, message: String, data: [String: Any]? = nil) {
        var err: [String: Any] = ["code": code, "message": message]
        if let d = data { err["data"] = d }
        sendRawControl([
            "jsonrpc": "2.0",
            "id": id,
            "error": err,
        ])
    }

    func sendAudioFrame(turnUuidBytes: [UInt8], sequence: UInt32, samples: [Int16], flags: UInt16 = 0) {
        guard turnUuidBytes.count == 16 else { return }
        let count = min(kAudioFrameSamples, samples.count)
        guard count > 0 else { return }

        var packet = Data(count: kAudioPacketBytes)
        packet.withUnsafeMutableBytes { raw in
            guard let base = raw.baseAddress else { return }
            base.copyMemory(from: turnUuidBytes, byteCount: 16)
            var seqLE = sequence.littleEndian
            memcpy(base.advanced(by: 16), &seqLE, 4)
            var cntLE = UInt16(count).littleEndian
            memcpy(base.advanced(by: 20), &cntLE, 2)
            var flgLE = flags.littleEndian
            memcpy(base.advanced(by: 22), &flgLE, 2)
            for i in 0..<count {
                var sLE = samples[i].littleEndian
                memcpy(base.advanced(by: 24 + i * 2), &sLE, 2)
            }
        }

        audioTxQueue.async { [weak self] in
            guard let self else { return }
            self.stateLock.lock()
            let fd = self.audioFd
            self.stateLock.unlock()
            guard fd >= 0 else { return }
            if !self.writeAll(fd: fd, data: packet) {
                self.stateLock.lock()
                if self.audioFd == fd {
                    Darwin.close(fd)
                    self.audioFd = -1
                }
                self.stateLock.unlock()
            }
        }
    }
}

// MARK: - Authoritative macOS Permission Manager

final class PermissionManager {
    private let lock = NSLock()
    private var revision: Int = 1
    private var screenHealth: String = "untested" // untested | working | restartRequired | failed
    private var screenError: String = ""
    private var micHealth: String = "stopped"
    private var eventTapState: String = "inactive"
    private var lastSnapshotKey: String = ""

    var onChanged: (([String: Any], Int) -> Void)?

    func setMicHealth(_ health: String) {
        lock.lock()
        let changed = (micHealth != health)
        micHealth = health
        lock.unlock()
        if changed { notifyIfChanged() }
    }

    func setEventTapState(_ state: String) {
        lock.lock()
        let changed = (eventTapState != state)
        eventTapState = state
        lock.unlock()
        if changed { notifyIfChanged() }
    }

    func setScreenHealth(_ health: String, error: String = "") {
        lock.lock()
        let changed = (screenHealth != health || screenError != error)
        screenHealth = health
        screenError = error
        lock.unlock()
        if changed { notifyIfChanged() }
    }

    func microphoneAuthState() -> String {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: return "granted"
        case .notDetermined: return "notRequested"
        case .denied: return "denied"
        case .restricted: return "restricted"
        @unknown default: return "unknown"
        }
    }

    func snapshot() -> (revision: Int, permissions: [String: Any]) {
        let axTrusted = AXIsProcessTrusted()
        let srGranted = CGPreflightScreenCaptureAccess()
        let micState = microphoneAuthState()
        let listenGranted = CGPreflightListenEventAccess()
        let postGranted = CGPreflightPostEventAccess()

        lock.lock()
        let rev = revision
        let sh = screenHealth
        let se = screenError
        let mh = micHealth
        let et = eventTapState
        lock.unlock()

        let perms: [String: Any] = [
            "accessibility": [
                "state": axTrusted ? "granted" : "denied",
                "scope": axTrusted ? "all" : "none",
            ],
            "screenRecording": [
                "state": srGranted ? "granted" : "denied",
                "health": sh,
                "error": se,
            ],
            "microphone": [
                "state": micState,
                "health": mh,
            ],
            "eventListening": ["state": listenGranted ? "granted" : "denied"],
            "eventPosting": ["state": postGranted ? "granted" : "denied"],
            "eventTap": ["state": et],
            "bundlePath": Bundle.main.bundlePath,
            "bundleId": Bundle.main.bundleIdentifier ?? kBundleIdentifier,
        ]
        return (rev, perms)
    }

    func snapshotKey(_ perms: [String: Any]) -> String {
        let ax = (perms["accessibility"] as? [String: Any])?["state"] as? String ?? ""
        let sr = (perms["screenRecording"] as? [String: Any])?["state"] as? String ?? ""
        let sh = (perms["screenRecording"] as? [String: Any])?["health"] as? String ?? ""
        let mc = (perms["microphone"] as? [String: Any])?["state"] as? String ?? ""
        let mh = (perms["microphone"] as? [String: Any])?["health"] as? String ?? ""
        let et = (perms["eventTap"] as? [String: Any])?["state"] as? String ?? ""
        return "\(ax)|\(sr)|\(sh)|\(mc)|\(mh)|\(et)"
    }

    @discardableResult
    func notifyIfChanged(force: Bool = false) -> Bool {
        let (_, perms) = snapshot()
        let key = snapshotKey(perms)
        lock.lock()
        if !force && key == lastSnapshotKey {
            lock.unlock()
            return false
        }
        lastSnapshotKey = key
        revision += 1
        let rev = revision
        lock.unlock()
        onChanged?(perms, rev)
        return true
    }

    /// Requests ONLY ONE permission at a time and NEVER stomps over macOS dialogs with System Settings.
    func requestPermission(kind: String, completion: @escaping (Bool) -> Void) {
        switch kind {
        case "accessibility":
            if AXIsProcessTrusted() {
                notifyIfChanged()
                completion(false)
                return
            }
            let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            _ = AXIsProcessTrustedWithOptions(opts)
            notifyIfChanged()
            completion(true)

        case "screenRecording":
            if CGPreflightScreenCaptureAccess() {
                notifyIfChanged()
                completion(false)
                return
            }
            _ = CGRequestScreenCaptureAccess()
            notifyIfChanged()
            completion(true)

        case "microphone":
            let st = AVCaptureDevice.authorizationStatus(for: .audio)
            if st == .notDetermined {
                AVCaptureDevice.requestAccess(for: .audio) { [weak self] _ in
                    self?.notifyIfChanged()
                    completion(true)
                }
            } else {
                notifyIfChanged()
                completion(false)
            }

        default:
            completion(false)
        }
    }

    func openSettings(kind: String) {
        let anchor: String
        switch kind {
        case "accessibility": anchor = "Privacy_Accessibility"
        case "screenRecording": anchor = "Privacy_ScreenCapture"
        case "microphone": anchor = "Privacy_Microphone"
        default: anchor = "Privacy_Accessibility"
        }
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)") {
            NSWorkspace.shared.open(url)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
            if let settingsApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.systempreferences").first {
                settingsApp.activate(options: [.activateAllWindows])
            }
        }
    }

    func revealAppInFinder() {
        NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.bundleURL])
    }
}

// MARK: - Native CoreAudio Device Enumeration + AVAudioEngine + Accelerate vDSP 60fps FFT

struct AudioInputDevice {
    let deviceId: AudioDeviceID
    let uid: String
    let name: String
    let isDefault: Bool
    var active: Bool

    func toDict() -> [String: Any] {
        [
            "uid": uid,
            "name": name,
            "isDefault": isDefault,
            "active": active,
        ]
    }
}

final class NativeAudioEngine {
    private let lock = NSLock()
    private let procQueue = DispatchQueue(label: "dev.dovo.skydive.audio.proc", qos: .userInteractive)
    private let engine = AVAudioEngine()
    private var converter: AVAudioConverter? = nil
    private var targetFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!

    // Preallocated vDSP FFT buffers (1024-sample Hann window)
    private let fftSize = 1024
    private let fftLog2n: vDSP_Length = 10
    private var fftSetup: FFTSetup?
    private var hannWindow: [Float]
    private var fftRing: [Float]
    private var fftRingIdx: Int = 0
    private var smoothedBars: [Float] = Array(repeating: 0.08, count: 16)
    private var lastMeterEmitMs: Double = 0

    // Capture & turn state
    var mode: String = "ptt" // "ptt" | "handsfree"
    var selectedUid: String = kSystemDefaultMicUid
    var preRollMs: Int = 360
    private var engineRunning = false
    private var currentHealth: String = "stopped"
    private var droppedFrames: Int = 0
    private var silentConsecutiveFrames: Int = 0

    // 16kHz int16 pre-roll ring (18 frames * 320 samples = 360ms)
    private var preRollFrames: [[Int16]] = []
    private var pending16kSamples: [Int16] = []

    // Active turn state
    private var activeTurnId: String? = nil
    private var activeTurnUuidBytes: [UInt8] = []
    private var activeTurnSource: String = "ptt"
    private var activeTurnDisplayId: UInt32 = CGMainDisplayID()
    private var activeTurnSeq: UInt32 = 0
    private var activeTurnSampleCount: Int = 0
    private var activeTurnFreshSamples: Int = 0
    private var activeTurnSpeechFrames: Int = 0
    private var activeTurnSilentFrames: Int = 0
    private var noiseFloor: Float = 0.005

    var onMeterUpdate: ((Float, [Float]) -> Void)?
    var onHealthChanged: ((String, String, Int, Float, String?) -> Void)?
    var onDevicesChanged: (([AudioInputDevice], String) -> Void)?
    var onVoiceBegin: ((String, String, UInt32, String, Int) -> Void)?
    var onVoiceFrame: (([UInt8], UInt32, [Int16], UInt16) -> Void)?
    var onVoiceEnd: ((String, UInt32, Int, String) -> Void)?
    var onVoiceCancel: ((String, String) -> Void)?

    init() {
        fftSetup = vDSP_create_fftsetup(fftLog2n, FFTRadix(kFFTRadix2))
        hannWindow = [Float](repeating: 0, count: fftSize)
        vDSP_hann_window(&hannWindow, vDSP_Length(fftSize), Int32(vDSP_HANN_NORM))
        fftRing = [Float](repeating: 0, count: fftSize)

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleConfigChange),
            name: .AVAudioEngineConfigurationChange,
            object: engine
        )
    }

    deinit {
        stopCapture()
        if let setup = fftSetup {
            vDSP_destroy_fftsetup(setup)
        }
    }

    func enumerateInputDevices() -> [AudioInputDevice] {
        var propAddr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var dataSize: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &propAddr, 0, nil, &dataSize) == noErr else {
            return []
        }
        let count = Int(dataSize) / MemoryLayout<AudioDeviceID>.size
        var deviceIds = [AudioDeviceID](repeating: 0, count: count)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &propAddr, 0, nil, &dataSize, &deviceIds) == noErr else {
            return []
        }

        // System default input device
        var defId: AudioDeviceID = 0
        var defSize = UInt32(MemoryLayout<AudioDeviceID>.size)
        var defAddr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultInputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        _ = AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &defAddr, 0, nil, &defSize, &defId)

        var out: [AudioInputDevice] = []
        for did in deviceIds {
            // Check input stream count
            var streamAddr = AudioObjectPropertyAddress(
                mSelector: kAudioDevicePropertyStreamConfiguration,
                mScope: kAudioDevicePropertyScopeInput,
                mElement: kAudioObjectPropertyElementMain
            )
            var streamSize: UInt32 = 0
            guard AudioObjectGetPropertyDataSize(did, &streamAddr, 0, nil, &streamSize) == noErr,
                  streamSize > 0 else { continue }
            let rawBuf = UnsafeMutableRawPointer.allocate(byteCount: Int(streamSize), alignment: MemoryLayout<AudioBufferList>.alignment)
            defer { rawBuf.deallocate() }
            guard AudioObjectGetPropertyData(did, &streamAddr, 0, nil, &streamSize, rawBuf) == noErr else { continue }
            let abl = UnsafeMutableAudioBufferListPointer(rawBuf.assumingMemoryBound(to: AudioBufferList.self))
            let inputChannels = abl.reduce(0) { $0 + Int($1.mNumberChannels) }
            guard inputChannels > 0 else { continue }

            var uidUnmanaged: Unmanaged<CFString>? = nil
            var uidSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
            var uidAddr = AudioObjectPropertyAddress(
                mSelector: kAudioDevicePropertyDeviceUID,
                mScope: kAudioObjectPropertyScopeGlobal,
                mElement: kAudioObjectPropertyElementMain
            )
            guard AudioObjectGetPropertyData(did, &uidAddr, 0, nil, &uidSize, &uidUnmanaged) == noErr,
                  let uid = uidUnmanaged?.takeRetainedValue() as String? else { continue }

            var nameUnmanaged: Unmanaged<CFString>? = nil
            var nameSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
            var nameAddr = AudioObjectPropertyAddress(
                mSelector: kAudioObjectPropertyName,
                mScope: kAudioObjectPropertyScopeGlobal,
                mElement: kAudioObjectPropertyElementMain
            )
            var name = uid
            if AudioObjectGetPropertyData(did, &nameAddr, 0, nil, &nameSize, &nameUnmanaged) == noErr,
               let n = nameUnmanaged?.takeRetainedValue() as String?, !n.isEmpty {
                name = n
            }
            let isDef = (did == defId)
            let isAct = (selectedUid == kSystemDefaultMicUid) ? isDef : (selectedUid == uid)
            out.append(AudioInputDevice(deviceId: did, uid: uid, name: name, isDefault: isDef, active: isAct))
        }
        return out
    }

    func effectiveDeviceUid(from devices: [AudioInputDevice]) -> String {
        if selectedUid != kSystemDefaultMicUid, let hit = devices.first(where: { $0.uid == selectedUid }) {
            return hit.uid
        }
        if let def = devices.first(where: { $0.isDefault }) {
            return def.uid
        }
        return devices.first?.uid ?? ""
    }

    @discardableResult
    func configure(mode: String?, deviceUid: String?, preRollMs: Int?, active: Bool?) -> [String: Any] {
        var shouldRestart = false
        lock.lock()
        if let m = mode, (m == "ptt" || m == "handsfree") {
            self.mode = m
        }
        if let du = deviceUid, !du.isEmpty, du != self.selectedUid {
            self.selectedUid = du
            shouldRestart = true
        }
        if let pr = preRollMs {
            self.preRollMs = max(0, min(800, pr))
        }
        let curMode = self.mode
        let curUid = self.selectedUid
        lock.unlock()

        if let act = active {
            if act {
                _ = startCaptureIfAuthorized()
            } else {
                stopCapture()
            }
        } else if shouldRestart && engineRunning {
            stopCapture()
            _ = startCaptureIfAuthorized()
        } else if curMode == "handsfree" && !engineRunning {
            _ = startCaptureIfAuthorized()
        }

        let devs = enumerateInputDevices()
        onDevicesChanged?(devs, curUid)
        return [
            "ok": true,
            "state": currentHealth,
            "selectedUid": curUid,
            "devices": devs.map { $0.toDict() },
        ]
    }

    @discardableResult
    func startCaptureIfAuthorized() -> Bool {
        guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized else {
            updateHealth("stopped", rms: 0, error: "microphone_permission_required")
            return false
        }
        lock.lock()
        if engineRunning {
            lock.unlock()
            return true
        }
        let targetUid = selectedUid
        lock.unlock()

        updateHealth("starting", rms: 0, error: nil)
        let inputNode = engine.inputNode
        inputNode.removeTap(onBus: 0)

        // Bind specific CoreAudio input device if user picked a non-default device
        let devices = enumerateInputDevices()
        if targetUid != kSystemDefaultMicUid,
           let chosen = devices.first(where: { $0.uid == targetUid }),
           let au = inputNode.audioUnit {
            var devId = chosen.deviceId
            _ = AudioUnitSetProperty(
                au,
                kAudioOutputUnitProperty_CurrentDevice,
                kAudioUnitScope_Global,
                0,
                &devId,
                UInt32(MemoryLayout<AudioDeviceID>.size)
            )
        }

        let hwFormat = inputNode.outputFormat(forBus: 0)
        guard hwFormat.sampleRate > 0, hwFormat.channelCount > 0 else {
            updateHealth("failed", rms: 0, error: "invalid_hardware_audio_format")
            return false
        }

        let tapFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: hwFormat.sampleRate, channels: 1, interleaved: false)!
        converter = AVAudioConverter(from: tapFormat, to: targetFormat)
        let tapFrames = AVAudioFrameCount(max(256, Int(hwFormat.sampleRate * 0.02))) // ~20ms hops

        inputNode.installTap(onBus: 0, bufferSize: tapFrames, format: tapFormat) { [weak self] buffer, _ in
            guard let self else { return }
            guard let ch = buffer.floatChannelData?[0] else { return }
            let n = Int(buffer.frameLength)
            guard n > 0 else { return }
            let samples = Array(UnsafeBufferPointer(start: ch, count: n))
            let sr = buffer.format.sampleRate
            self.procQueue.async {
                self.processAudioBlock(samples: samples, sampleRate: sr)
            }
        }

        do {
            engine.prepare()
            try engine.start()
            lock.lock()
            engineRunning = true
            silentConsecutiveFrames = 0
            pending16kSamples.removeAll(keepingCapacity: true)
            preRollFrames.removeAll(keepingCapacity: true)
            lock.unlock()
            updateHealth("active", rms: 0, error: nil)
            return true
        } catch {
            inputNode.removeTap(onBus: 0)
            updateHealth("failed", rms: 0, error: error.localizedDescription)
            return false
        }
    }

    func stopCapture() {
        cancelActiveTurn(reason: "deviceLost")
        lock.lock()
        let wasRunning = engineRunning
        engineRunning = false
        preRollFrames.removeAll()
        pending16kSamples.removeAll()
        lock.unlock()
        if wasRunning {
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
        }
        updateHealth("stopped", rms: 0, error: nil)
    }

    @objc private func handleConfigChange() {
        procQueue.async { [weak self] in
            guard let self else { return }
            let wasRunning = self.engineRunning
            self.cancelActiveTurn(reason: "deviceLost")
            self.stopCapture()
            let devs = self.enumerateInputDevices()
            self.onDevicesChanged?(devs, self.selectedUid)
            if wasRunning {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                    _ = self.startCaptureIfAuthorized()
                }
            }
        }
    }

    func beginTurn(source: String, displayId: UInt32) -> String? {
        if !engineRunning {
            guard startCaptureIfAuthorized() else { return nil }
        }
        let tid = UUID().uuidString
        let uBytes = uuidBytes(tid)
        var preRollSnapshot: [[Int16]] = []
        var devUid = ""

        lock.lock()
        if activeTurnId != nil {
            lock.unlock()
            cancelActiveTurn(reason: "userStop")
            lock.lock()
        }
        activeTurnId = tid
        activeTurnUuidBytes = uBytes
        activeTurnSource = source
        activeTurnDisplayId = displayId
        activeTurnSeq = 0
        activeTurnSampleCount = 0
        activeTurnFreshSamples = 0
        activeTurnSpeechFrames = 0
        activeTurnSilentFrames = 0
        if preRollMs > 0 {
            preRollSnapshot = preRollFrames
        }
        devUid = effectiveDeviceUid(from: enumerateInputDevices())
        lock.unlock()

        let preRollSamples = preRollSnapshot.reduce(0) { $0 + $1.count }
        onVoiceBegin?(tid, source, displayId, devUid, preRollSamples)

        // Emit pre-roll frames tagged with flag=1
        for frame in preRollSnapshot {
            lock.lock()
            guard activeTurnId == tid else {
                lock.unlock()
                return tid
            }
            let seq = activeTurnSeq
            activeTurnSeq += 1
            activeTurnSampleCount += frame.count
            lock.unlock()
            onVoiceFrame?(uBytes, seq, frame, 1)
        }
        return tid
    }

    func endTurn(reason: String) {
        lock.lock()
        guard let tid = activeTurnId else {
            lock.unlock()
            return
        }
        let seq = activeTurnSeq
        let total = activeTurnSampleCount
        let fresh = activeTurnFreshSamples
        activeTurnId = nil
        activeTurnUuidBytes = []
        lock.unlock()

        // Guard: never submit pre-roll-only capture with zero fresh samples!
        if fresh < 1600 || seq == 0 {
            onVoiceCancel?(tid, "shortTap")
            return
        }
        onVoiceEnd?(tid, seq - 1, total, reason)
    }

    func cancelActiveTurn(reason: String) {
        lock.lock()
        guard let tid = activeTurnId else {
            lock.unlock()
            return
        }
        activeTurnId = nil
        activeTurnUuidBytes = []
        activeTurnSeq = 0
        activeTurnSampleCount = 0
        activeTurnFreshSamples = 0
        lock.unlock()
        onVoiceCancel?(tid, reason)
    }

    func handleVoiceFinishRequest(turnId: String, throughSequence: UInt32) -> [String: Any] {
        lock.lock()
        guard activeTurnId == turnId else {
            lock.unlock()
            return ["accepted": false, "lastSequence": 0, "sampleCount": 0, "reason": "turn_not_active"]
        }
        // Reject stale endpoint request if user resumed speaking recently
        if activeTurnSilentFrames < 4 {
            lock.unlock()
            return ["accepted": false, "lastSequence": Int(activeTurnSeq), "sampleCount": activeTurnSampleCount, "reason": "speech_resumed"]
        }
        let lastSeq = activeTurnSeq > 0 ? activeTurnSeq - 1 : 0
        let total = activeTurnSampleCount
        activeTurnId = nil
        activeTurnUuidBytes = []
        lock.unlock()
        onVoiceEnd?(turnId, lastSeq, total, "endpoint")
        return ["accepted": true, "lastSequence": Int(lastSeq), "sampleCount": total]
    }

    var hasActiveTurn: Bool {
        lock.lock()
        defer { lock.unlock() }
        return activeTurnId != nil
    }

    private func updateHealth(_ state: String, rms: Float, error: String?) {
        lock.lock()
        let changed = (currentHealth != state)
        currentHealth = state
        let df = droppedFrames
        let uid = selectedUid
        lock.unlock()
        if changed || error != nil {
            onHealthChanged?(state, uid, df, rms, error)
        }
    }

    private func convertTo16kInt16(samples: [Float], sampleRate: Double) -> [Int16] {
        guard !samples.isEmpty else { return [] }
        if let conv = converter,
           let srcFmt = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false),
           let srcBuf = AVAudioPCMBuffer(pcmFormat: srcFmt, frameCapacity: AVAudioFrameCount(samples.count)) {
            srcBuf.frameLength = AVAudioFrameCount(samples.count)
            if let ch = srcBuf.floatChannelData?[0] {
                samples.withUnsafeBufferPointer { ptr in
                    ch.update(from: ptr.baseAddress!, count: samples.count)
                }
            }
            let ratio = 16000.0 / max(1.0, sampleRate)
            let outCap = AVAudioFrameCount(max(64, Int(ceil(Double(samples.count) * ratio)) + 32))
            if let dstBuf = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: outCap) {
                var provided = false
                var err: NSError? = nil
                let status = conv.convert(to: dstBuf, error: &err) { _, outStatus in
                    if provided {
                        outStatus.pointee = .noDataNow
                        return nil
                    }
                    provided = true
                    outStatus.pointee = .haveData
                    return srcBuf
                }
                if (status == .haveData || status == .inputRanDry),
                   let i16 = dstBuf.int16ChannelData?[0], dstBuf.frameLength > 0 {
                    return Array(UnsafeBufferPointer(start: i16, count: Int(dstBuf.frameLength)))
                }
            }
        }
        // Fallback linear conversion if converter unavailable
        let ratio = 16000.0 / max(1.0, sampleRate)
        let outCount = max(1, Int(Double(samples.count) * ratio))
        var out = [Int16](repeating: 0, count: outCount)
        for i in 0..<outCount {
            let pos = min(Double(samples.count - 1), Double(i) / ratio)
            let idx = Int(pos)
            let clamped = max(-1.0, min(1.0, samples[idx]))
            out[i] = Int16(clamped * 32767.0)
        }
        return out
    }

    private func computeVdspSpectrum(samples: [Float], sampleRate: Double) -> (Float, [Float]) {
        // Push into 1024-sample analysis ring
        for s in samples {
            fftRing[fftRingIdx] = s
            fftRingIdx = (fftRingIdx + 1) % fftSize
        }
        var rms: Float = 0
        vDSP_rmsqv(samples, 1, &rms, vDSP_Length(samples.count))

        guard let setup = fftSetup else { return (rms, smoothedBars) }

        // Linearize ring + apply Hann window
        var windowed = [Float](repeating: 0, count: fftSize)
        let firstPart = fftSize - fftRingIdx
        for i in 0..<firstPart {
            windowed[i] = fftRing[fftRingIdx + i] * hannWindow[i]
        }
        for i in 0..<fftRingIdx {
            windowed[firstPart + i] = fftRing[i] * hannWindow[firstPart + i]
        }

        let half = fftSize / 2
        var realp = [Float](repeating: 0, count: half)
        var imagp = [Float](repeating: 0, count: half)
        var mags = [Float](repeating: 0, count: half)

        realp.withUnsafeMutableBufferPointer { rBuf in
            imagp.withUnsafeMutableBufferPointer { iBuf in
                var split = DSPSplitComplex(realp: rBuf.baseAddress!, imagp: iBuf.baseAddress!)
                windowed.withUnsafeBufferPointer { wBuf in
                    wBuf.baseAddress!.withMemoryRebound(to: DSPComplex.self, capacity: half) { cPtr in
                        vDSP_ctoz(cPtr, 2, &split, 1, vDSP_Length(half))
                    }
                }
                vDSP_fft_zrip(setup, &split, 1, fftLog2n, FFTDirection(FFT_FORWARD))
                vDSP_zvabs(&split, 1, &mags, 1, vDSP_Length(half))
            }
        }

        var scale = Float(1.0 / Float(fftSize))
        vDSP_vsmul(mags, 1, &scale, &mags, 1, vDSP_Length(half))

        let binHz = Float(sampleRate) / Float(fftSize)
        let minHz: Float = 85.0
        let maxHz: Float = min(6800.0, Float(sampleRate) * 0.45)
        let ratio = powf(maxHz / minHz, 1.0 / 16.0)
        let ref = max(noiseFloor * 2.4, 0.012)

        for i in 0..<16 {
            let fLo = minHz * powf(ratio, Float(i))
            let fHi = minHz * powf(ratio, Float(i + 1))
            let bLo = max(1, min(half - 1, Int(fLo / binHz)))
            let bHi = max(bLo + 1, min(half, Int(ceilf(fHi / binHz))))
            var sumSq: Float = 0
            for b in bLo..<bHi {
                sumSq += mags[b] * mags[b]
            }
            let bandRms = sqrtf(sumSq / Float(max(1, bHi - bLo)))
            let tilt = 1.0 + (Float(i) / 15.0) * 1.4
            let raw = min(1.0, max(0.08, powf((bandRms * tilt * 6.5) / ref, 0.65)))
            let alpha: Float = (raw > smoothedBars[i]) ? 0.62 : 0.28
            smoothedBars[i] = smoothedBars[i] * (1.0 - alpha) + raw * alpha
        }
        let level = min(1.0, max(0.08, powf(rms / max(ref * 1.5, 0.015), 0.7)))
        return (level, smoothedBars)
    }

    private func processAudioBlock(samples: [Float], sampleRate: Double) {
        let (level, bars) = computeVdspSpectrum(samples: samples, sampleRate: sampleRate)
        var rms: Float = 0
        vDSP_rmsqv(samples, 1, &rms, vDSP_Length(samples.count))

        if rms < 1e-6 {
            silentConsecutiveFrames += 1
            if silentConsecutiveFrames == 150 { // ~3s of digital zero
                updateHealth("silent", rms: rms, error: nil)
            }
        } else {
            if currentHealth == "silent" {
                updateHealth("active", rms: rms, error: nil)
            }
            silentConsecutiveFrames = 0
        }

        let nowMs = monotonicMs()
        if nowMs - lastMeterEmitMs >= 15.0 { // ~60 Hz native meter updates
            lastMeterEmitMs = nowMs
            onMeterUpdate?(level, bars)
        }

        let pcm16 = convertTo16kInt16(samples: samples, sampleRate: sampleRate)
        pending16kSamples.append(contentsOf: pcm16)

        while pending16kSamples.count >= kAudioFrameSamples {
            let frame = Array(pending16kSamples.prefix(kAudioFrameSamples))
            pending16kSamples.removeFirst(kAudioFrameSamples)
            handleFixed16kFrame(frame, rms: rms)
        }
    }

    private func handleFixed16kFrame(_ frame: [Int16], rms: Float) {
        lock.lock()
        let maxPreFrames = max(0, preRollMs / 20)
        if maxPreFrames > 0 {
            preRollFrames.append(frame)
            if preRollFrames.count > maxPreFrames {
                preRollFrames.removeFirst(preRollFrames.count - maxPreFrames)
            }
        }

        // Case 1: Active turn (PTT, click, or hands-free already triggered)
        if let tid = activeTurnId {
            let uBytes = activeTurnUuidBytes
            let seq = activeTurnSeq
            activeTurnSeq += 1
            activeTurnSampleCount += frame.count
            activeTurnFreshSamples += frame.count
            let thresh = max(Float(0.011), min(Float(0.036), noiseFloor * 3.0 + 0.006))
            if rms > thresh {
                activeTurnSpeechFrames += 1
                activeTurnSilentFrames = 0
            } else {
                activeTurnSilentFrames += 1
            }
            let src = activeTurnSource
            let totalSamples = activeTurnSampleCount
            // Hard duration cap: 14s (224,000 samples) for PTT/click, 11.2s (179,200 samples) for hands-free — checked ALWAYS (not only during silence!)
            let capSamples = (src == "handsfree") ? 179_200 : 224_000
            let hitCap = totalSamples >= capSamples
            let hfFallbackEnd = (src == "handsfree" && activeTurnSpeechFrames >= 8 && activeTurnSilentFrames >= 55) // 1.1s pure silence fallback
            if hitCap || hfFallbackEnd {
                activeTurnId = nil
                activeTurnUuidBytes = []
            }
            lock.unlock()

            let flags: UInt16 = (hitCap || hfFallbackEnd) ? 2 : 0
            onVoiceFrame?(uBytes, seq, frame, flags)
            if hitCap {
                onVoiceEnd?(tid, seq, totalSamples, "durationLimit")
            } else if hfFallbackEnd {
                onVoiceEnd?(tid, seq, totalSamples, "endpoint")
            }
            return
        }

        // Case 2: Idle in hands-free mode — adaptive noise floor + VAD start trigger
        let curMode = mode
        if curMode == "handsfree" {
            let thresh = max(Float(0.012), min(Float(0.038), noiseFloor * 3.2 + 0.007))
            if rms > thresh {
                lock.unlock()
                let did = screenDisplayID(cursorScreen())
                _ = beginTurn(source: "handsfree", displayId: did)
                return
            } else {
                noiseFloor = 0.96 * noiseFloor + 0.04 * min(rms, 0.025)
            }
        }
        lock.unlock()
    }
}

// MARK: - Off-Main-Thread Accessibility Worker & Target Registry

struct StoredAxTarget {
    let targetId: String
    let snapshotId: String
    let element: AXUIElement
    let pid: pid_t
    let bundleId: String
    let windowId: UInt32?
    let displayId: UInt32
    let role: String
    let label: String
    let enabled: Bool
    let actions: [String]
    let bounds: CGRect
}

final class TargetRegistry {
    private let lock = NSLock()
    private var currentSnapshotId: String = ""
    private var targets: [String: StoredAxTarget] = [:]

    func replace(snapshotId: String, items: [StoredAxTarget]) {
        lock.lock()
        currentSnapshotId = snapshotId
        targets.removeAll(keepingCapacity: true)
        for item in items {
            targets[item.targetId] = item
        }
        lock.unlock()
    }

    func lookup(targetId: String, snapshotId: String?) -> StoredAxTarget? {
        lock.lock()
        defer { lock.unlock() }
        if let sid = snapshotId, !sid.isEmpty, sid != currentSnapshotId {
            return nil
        }
        return targets[targetId]
    }

    func invalidate() {
        lock.lock()
        currentSnapshotId = ""
        targets.removeAll()
        lock.unlock()
    }
}

private let kEnhancedAxBundleIds: Set<String> = [
    "com.google.Chrome",
    "com.google.Chrome.canary",
    "com.brave.Browser",
    "company.thebrowser.Browser",
    "com.microsoft.edgemac",
    "com.microsoft.VSCode",
    "com.todesktop.230313mzl4w4u92", // Cursor
    "com.tinyspeck.slackmacgap",
    "com.hnc.Discord",
    "net.whatsapp.WhatsApp",
    "notion.id",
    "com.linear",
    "com.figma.Desktop",
    "dev.dovo.studio",
]

final class AxWorker {
    let queue = DispatchQueue(label: "dev.dovo.skydive.ax", qos: .userInteractive)
    let registry = TargetRegistry()
    private var enhancedEnabledPids: Set<pid_t> = []

    struct FrontSnapshot {
        let frontPid: pid_t
        let frontName: String
        let frontBundleId: String
        let cursorCG: CGPoint
        let cursorDisplayId: UInt32
        let displays: [DisplayInfo]
        let runningApps: [[String: Any]]
    }

    private func captureMainActorSnapshot() -> FrontSnapshot {
        let myPid = ProcessInfo.processInfo.processIdentifier
        let front = NSWorkspace.shared.frontmostApplication
        let resolvedFront = (front != nil && front!.processIdentifier != myPid) ? front : nil
        let running = NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy == .regular && $0.processIdentifier != myPid }
            .map { app -> [String: Any] in
                [
                    "name": app.localizedName ?? "",
                    "bundleId": app.bundleIdentifier ?? "",
                    "pid": app.processIdentifier,
                ]
            }
        return FrontSnapshot(
            frontPid: resolvedFront?.processIdentifier ?? 0,
            frontName: resolvedFront?.localizedName ?? "",
            frontBundleId: resolvedFront?.bundleIdentifier ?? "",
            cursorCG: cursorCGPoint(),
            cursorDisplayId: screenDisplayID(cursorScreen()),
            displays: allDisplayInfos(),
            runningApps: running
        )
    }

    private func axString(_ elem: AXUIElement, _ attr: String) -> String {
        var value: AnyObject?
        guard AXUIElementCopyAttributeValue(elem, attr as CFString, &value) == .success,
              let s = value as? String else { return "" }
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func axRect(_ elem: AXUIElement) -> CGRect? {
        var posRef: AnyObject?
        var sizeRef: AnyObject?
        guard AXUIElementCopyAttributeValue(elem, kAXPositionAttribute as CFString, &posRef) == .success,
              AXUIElementCopyAttributeValue(elem, kAXSizeAttribute as CFString, &sizeRef) == .success,
              let pv = posRef, let sv = sizeRef,
              CFGetTypeID(pv) == AXValueGetTypeID(),
              CFGetTypeID(sv) == AXValueGetTypeID() else { return nil }
        var pt = CGPoint.zero
        var sz = CGSize.zero
        guard AXValueGetValue(pv as! AXValue, .cgPoint, &pt),
              AXValueGetValue(sv as! AXValue, .cgSize, &sz),
              sz.width > 2, sz.height > 2 else { return nil }
        return CGRect(origin: pt, size: sz)
    }

    private func axActions(_ elem: AXUIElement) -> [String] {
        var namesRef: CFArray?
        guard AXUIElementCopyActionNames(elem, &namesRef) == .success,
              let arr = namesRef as? [String] else { return [] }
        return arr
    }

    private func axBatchAttributes(_ elem: AXUIElement) -> (role: String, title: String, desc: String, help: String, value: String, enabled: Bool, rect: CGRect?) {
        let attrs: [CFString] = [
            kAXRoleAttribute as CFString,
            kAXTitleAttribute as CFString,
            kAXDescriptionAttribute as CFString,
            kAXHelpAttribute as CFString,
            kAXEnabledAttribute as CFString,
            kAXPositionAttribute as CFString,
            kAXSizeAttribute as CFString,
        ]
        var valuesRef: CFArray?
        let err = AXUIElementCopyMultipleAttributeValues(elem, attrs as CFArray, [], &valuesRef)
        guard err == .success, let values = valuesRef as? [AnyObject], values.count == attrs.count else {
            return ("", "", "", "", "", true, nil)
        }
        func strAt(_ i: Int) -> String {
            (values[i] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        }
        let role = strAt(0)
        let title = strAt(1)
        let desc = strAt(2)
        let help = strAt(3)
        let enabled = (values[4] as? Bool) ?? true

        var rect: CGRect? = nil
        let pv = values[5]
        let sv = values[6]
        if CFGetTypeID(pv) == AXValueGetTypeID() && CFGetTypeID(sv) == AXValueGetTypeID() {
            var pt = CGPoint.zero
            var sz = CGSize.zero
            if AXValueGetValue(pv as! AXValue, .cgPoint, &pt),
               AXValueGetValue(sv as! AXValue, .cgSize, &sz),
               sz.width > 2, sz.height > 2 {
                rect = CGRect(origin: pt, size: sz)
            }
        }
        // Never read AXValue on secure text fields!
        var val = ""
        if role == "AXStaticText" || role == "AXTextField" || role == "AXSearchField" {
            let subrole = axString(elem, kAXSubroleAttribute)
            if subrole != "AXSecureTextField" {
                val = axString(elem, kAXValueAttribute)
            }
        }
        return (role, title, desc, help, val, enabled, rect)
    }

    private func windowUnderPoint(_ pt: CGPoint) -> (pid: pid_t, appName: String, windowTitle: String, windowId: UInt32, bounds: CGRect)? {
        let myPid = ProcessInfo.processInfo.processIdentifier
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return nil
        }
        for info in list {
            guard let layer = info[kCGWindowLayer as String] as? Int, layer == 0,
                  let pidNum = info[kCGWindowOwnerPID as String] as? NSNumber else { continue }
            let pid = pid_t(pidNum.int32Value)
            if pid == myPid { continue }
            guard let bDict = info[kCGWindowBounds as String] as? NSDictionary,
                  let rect = CGRect(dictionaryRepresentation: bDict),
                  rect.width >= 40, rect.height >= 40,
                  rect.contains(pt) else { continue }
            let owner = (info[kCGWindowOwnerName as String] as? String) ?? ""
            let title = (info[kCGWindowName as String] as? String) ?? ""
            let wid = (info[kCGWindowNumber as String] as? NSNumber)?.uint32Value ?? 0
            return (pid, owner, title, wid, rect)
        }
        return nil
    }

    private func windowIdForPidMatchingBounds(_ pid: pid_t, rect: CGRect?) -> UInt32? {
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return nil
        }
        var fallbackId: UInt32? = nil
        for info in list {
            guard let layer = info[kCGWindowLayer as String] as? Int, layer == 0,
                  let pidNum = info[kCGWindowOwnerPID as String] as? NSNumber,
                  pid_t(pidNum.int32Value) == pid,
                  let widNum = info[kCGWindowNumber as String] as? NSNumber else { continue }
            let wid = widNum.uint32Value
            if fallbackId == nil { fallbackId = wid }
            if let targetRect = rect,
               let bDict = info[kCGWindowBounds as String] as? NSDictionary,
               let wr = CGRect(dictionaryRepresentation: bDict) {
                if abs(wr.origin.x - targetRect.origin.x) < 20 && abs(wr.origin.y - targetRect.origin.y) < 20 {
                    return wid
                }
            }
        }
        return fallbackId
    }

    func getContext(detail: String, requestedDisplayId: UInt32?, budgetMs: Int, completion: @escaping ([String: Any]) -> Void) {
        // Grab lightweight AppKit metadata quickly on main thread, then run ALL AX IPC on AxWorker.queue!
        let runOnWorker: (FrontSnapshot) -> Void = { [weak self] snap in
            guard let self else { return }
            self.queue.async {
                let res = self.collectContextSync(snap: snap, detail: detail, requestedDisplayId: requestedDisplayId, budgetMs: budgetMs)
                completion(res)
            }
        }
        if Thread.isMainThread {
            runOnWorker(captureMainActorSnapshot())
        } else {
            DispatchQueue.main.async {
                runOnWorker(self.captureMainActorSnapshot())
            }
        }
    }

    private func collectContextSync(snap: FrontSnapshot, detail: String, requestedDisplayId: UInt32?, budgetMs: Int) -> [String: Any] {
        let t0 = monotonicMs()
        let deadlineMs = t0 + Double(max(40, min(800, budgetMs)))
        let snapshotId = UUID().uuidString
        let trusted = AXIsProcessTrusted()
        let hovered = windowUnderPoint(snap.cursorCG)

        var windowTitle = ""
        var windowId: UInt32? = nil
        var windowBoundsDict: [String: Double]? = nil
        var focusedWinDisplayId: UInt32? = nil
        var focusedWinElem: AXUIElement? = nil
        var menuTitles: [String] = []

        if trusted && snap.frontPid > 0 {
            let appElem = AXUIElementCreateApplication(snap.frontPid)
            AXUIElementSetMessagingTimeout(appElem, 0.12)
            if kEnhancedAxBundleIds.contains(snap.frontBundleId) && !enhancedEnabledPids.contains(snap.frontPid) {
                if AXUIElementSetAttributeValue(appElem, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue) == .success {
                    enhancedEnabledPids.insert(snap.frontPid)
                }
            }
            var winRef: AnyObject?
            if AXUIElementCopyAttributeValue(appElem, kAXFocusedWindowAttribute as CFString, &winRef) == .success,
               let wf = winRef {
                let win = wf as! AXUIElement
                AXUIElementSetMessagingTimeout(win, 0.12)
                focusedWinElem = win
                windowTitle = axString(win, kAXTitleAttribute)
                if let wr = axRect(win) {
                    windowBoundsDict = ["x": Double(wr.origin.x), "y": Double(wr.origin.y), "width": Double(wr.width), "height": Double(wr.height)]
                    focusedWinDisplayId = displayIDContainingCGPoint(CGPoint(x: wr.midX, y: wr.midY))
                    windowId = windowIdForPidMatchingBounds(snap.frontPid, rect: wr)
                }
            }
            var mbRef: AnyObject?
            if AXUIElementCopyAttributeValue(appElem, kAXMenuBarAttribute as CFString, &mbRef) == .success,
               let mb = mbRef {
                var childrenRef: AnyObject?
                if AXUIElementCopyAttributeValue(mb as! AXUIElement, kAXChildrenAttribute as CFString, &childrenRef) == .success,
                   let children = childrenRef as? [AXUIElement] {
                    for child in children {
                        let t = axString(child, kAXTitleAttribute)
                        if !t.isEmpty && t != "Apple" {
                            menuTitles.append(t)
                        }
                    }
                }
            }
        }

        let targetDisplayId = requestedDisplayId ?? focusedWinDisplayId ?? snap.cursorDisplayId
        let activeDisplay = snap.displays.first(where: { $0.id == targetDisplayId }) ?? snap.displays.first
        let targetBounds = CGDisplayBounds(targetDisplayId)

        var storedTargets: [StoredAxTarget] = []
        var targetDicts: [[String: Any]] = []

        if detail == "targets" && trusted && targetBounds.width > 0 && targetBounds.height > 0 {
            if let fw = focusedWinElem {
                collectTargetsFromRoot(
                    root: fw,
                    snapshotId: snapshotId,
                    pid: snap.frontPid,
                    appName: snap.frontName,
                    bundleId: snap.frontBundleId,
                    windowId: windowId,
                    displayId: targetDisplayId,
                    displayBounds: targetBounds,
                    maxNodes: 200,
                    maxVisited: 1400,
                    maxDepth: 16,
                    deadlineMs: deadlineMs,
                    storedOut: &storedTargets,
                    dictOut: &targetDicts
                )
            }
            // If cursor hovers a different window on the SAME target display and time budget remains, include its window!
            if monotonicMs() < deadlineMs - 20,
               let hov = hovered, hov.pid != snap.frontPid, snap.cursorDisplayId == targetDisplayId {
                let hovApp = AXUIElementCreateApplication(hov.pid)
                AXUIElementSetMessagingTimeout(hovApp, 0.10)
                var winsRef: AnyObject?
                if AXUIElementCopyAttributeValue(hovApp, kAXWindowsAttribute as CFString, &winsRef) == .success,
                   let wins = winsRef as? [AXUIElement] {
                    // Pick the window whose bounds actually match the hovered window under cursor!
                    let exactWin = wins.first { w in
                        guard let wr = axRect(w) else { return false }
                        return abs(wr.origin.x - hov.bounds.origin.x) < 25 && abs(wr.origin.y - hov.bounds.origin.y) < 25
                    } ?? wins.first
                    if let hw = exactWin {
                        let hovBundle = NSRunningApplication(processIdentifier: hov.pid)?.bundleIdentifier ?? ""
                        collectTargetsFromRoot(
                            root: hw,
                            snapshotId: snapshotId,
                            pid: hov.pid,
                            appName: hov.appName,
                            bundleId: hovBundle,
                            windowId: hov.windowId,
                            displayId: targetDisplayId,
                            displayBounds: targetBounds,
                            maxNodes: 70,
                            maxVisited: 500,
                            maxDepth: 12,
                            deadlineMs: deadlineMs,
                            storedOut: &storedTargets,
                            dictOut: &targetDicts
                        )
                    }
                }
            }
            registry.replace(snapshotId: snapshotId, items: storedTargets)
        }

        var cursorDict: [String: Any] = [
            "x": Double(snap.cursorCG.x),
            "y": Double(snap.cursorCG.y),
            "displayId": snap.cursorDisplayId,
        ]
        if snap.cursorDisplayId == targetDisplayId && targetBounds.width > 0 && targetBounds.height > 0 {
            let nx = max(0.0, min(1000.0, ((snap.cursorCG.x - targetBounds.origin.x) / targetBounds.width) * 1000.0))
            let ny = max(0.0, min(1000.0, ((snap.cursorCG.y - targetBounds.origin.y) / targetBounds.height) * 1000.0))
            cursorDict["normX"] = round(nx * 10) / 10
            cursorDict["normY"] = round(ny * 10) / 10
        }

        var res: [String: Any] = [
            "snapshotId": snapshotId,
            "timestampMs": round(monotonicMs() * 10) / 10,
            "elapsedMs": round((monotonicMs() - t0) * 10) / 10,
            "accessibility": trusted,
            "screenRecording": CGPreflightScreenCaptureAccess(),
            "display": activeDisplay?.toDict() ?? [:],
            "allDisplays": snap.displays.map { $0.toDict() },
            "cursor": cursorDict,
            "frontmostApp": [
                "name": snap.frontName,
                "bundleId": snap.frontBundleId,
                "pid": snap.frontPid,
            ],
            "windowTitle": windowTitle,
            "menuTitles": menuTitles,
            "targets": targetDicts,
            "runningApps": snap.runningApps,
        ]
        if let wid = windowId { res["windowId"] = wid }
        if let wb = windowBoundsDict { res["windowBounds"] = wb }
        if let fdid = focusedWinDisplayId { res["focusedWindowDisplayId"] = fdid }
        if let hov = hovered {
            res["cursorApp"] = [
                "name": hov.appName,
                "pid": hov.pid,
                "windowId": hov.windowId,
                "windowTitle": hov.windowTitle,
            ]
        }
        return res
    }

    private func collectTargetsFromRoot(
        root: AXUIElement,
        snapshotId: String,
        pid: pid_t,
        appName: String,
        bundleId: String,
        windowId: UInt32?,
        displayId: UInt32,
        displayBounds: CGRect,
        maxNodes: Int,
        maxVisited: Int,
        maxDepth: Int,
        deadlineMs: Double,
        storedOut: inout [StoredAxTarget],
        dictOut: inout [[String: Any]]
    ) {
        let interactiveRoles: Set<String> = [
            "AXButton", "AXLink", "AXMenuItem", "AXRadioButton", "AXCheckBox",
            "AXTab", "AXPopUpButton", "AXTextField", "AXSearchField", "AXTextArea",
            "AXStaticText", "AXCell", "AXRow", "AXOutlineRow", "AXImage",
            "AXDisclosureTriangle", "AXMenuButton", "AXComboBox", "AXSegmentedControl",
        ]

        var queue: [(AXUIElement, Int)] = [(root, 0)]
        var idx = 0
        var visited = 0
        var collected = 0

        while idx < queue.count && collected < maxNodes && visited < maxVisited {
            if (visited & 0x0F) == 0 && monotonicMs() >= deadlineMs {
                break
            }
            let (node, depth) = queue[idx]
            idx += 1
            visited += 1
            AXUIElementSetMessagingTimeout(node, 0.08)

            let info = axBatchAttributes(node)
            let bestLabel = [info.title, info.desc, info.value, info.help].first { !$0.isEmpty } ?? ""

            if !bestLabel.isEmpty && interactiveRoles.contains(info.role), let r = info.rect, r.intersects(displayBounds) {
                let x1 = max(0, min(1000, ((r.minX - displayBounds.origin.x) / displayBounds.width) * 1000.0))
                let y1 = max(0, min(1000, ((r.minY - displayBounds.origin.y) / displayBounds.height) * 1000.0))
                let x2 = max(0, min(1000, ((r.maxX - displayBounds.origin.x) / displayBounds.width) * 1000.0))
                let y2 = max(0, min(1000, ((r.maxY - displayBounds.origin.y) / displayBounds.height) * 1000.0))
                if (x2 - x1) >= 2 && (y2 - y1) >= 2 {
                    let tid = UUID().uuidString
                    let acts = axActions(node)
                    let trimmed = String(bestLabel.prefix(120))
                    storedOut.append(StoredAxTarget(
                        targetId: tid,
                        snapshotId: snapshotId,
                        element: node,
                        pid: pid,
                        bundleId: bundleId,
                        windowId: windowId,
                        displayId: displayId,
                        role: info.role,
                        label: trimmed,
                        enabled: info.enabled,
                        actions: acts,
                        bounds: r
                    ))
                    var item: [String: Any] = [
                        "targetId": tid,
                        "role": info.role,
                        "title": info.title,
                        "label": trimmed,
                        "enabled": info.enabled,
                        "actions": acts,
                        "app": appName,
                        "pid": pid,
                        "bundleId": bundleId,
                        "displayId": displayId,
                        "box": [
                            "x1": round(x1 * 10) / 10,
                            "y1": round(y1 * 10) / 10,
                            "x2": round(x2 * 10) / 10,
                            "y2": round(y2 * 10) / 10,
                        ],
                    ]
                    if let wid = windowId { item["windowId"] = wid }
                    dictOut.append(item)
                    collected += 1
                }
            }

            if depth >= 3, let r = info.rect, !r.intersects(displayBounds) {
                continue
            }
            if depth < maxDepth {
                var childrenRef: AnyObject?
                if AXUIElementCopyAttributeValue(node, kAXChildrenAttribute as CFString, &childrenRef) == .success,
                   let children = childrenRef as? [AXUIElement] {
                    // Cap huge container fan-out to keep traversal bounded
                    let limit = min(children.count, 120)
                    for cIdx in 0..<limit {
                        queue.append((children[cIdx], depth + 1))
                    }
                }
            }
        }
    }
}

// MARK: - Strict Display-Scoped ScreenCaptureKit + Apple Vision ANE OCR + In-Memory Export

final class CaptureCache {
    private let lock = NSLock()
    private var entries: [(id: String, image: CGImage, displayId: UInt32)] = []

    func store(_ img: CGImage, displayId: UInt32) -> String {
        let id = UUID().uuidString
        lock.lock()
        entries.append((id: id, image: img, displayId: displayId))
        if entries.count > 4 {
            entries.removeFirst(entries.count - 4)
        }
        lock.unlock()
        return id
    }

    func fetch(_ id: String) -> (image: CGImage, displayId: UInt32)? {
        lock.lock()
        defer { lock.unlock() }
        if let hit = entries.first(where: { $0.id == id }) {
            return (hit.image, hit.displayId)
        }
        return nil
    }

    func clear() {
        lock.lock()
        entries.removeAll()
        lock.unlock()
    }
}

final class CaptureEngine {
    let cache = CaptureCache()

    func runVisionOcr(cgImage: CGImage, displayId: UInt32) -> [[String: Any]] {
        let req = VNRecognizeTextRequest()
        req.recognitionLevel = .accurate
        req.usesLanguageCorrection = false
        req.minimumTextHeight = 0.008
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        do {
            try handler.perform([req])
        } catch {
            return []
        }
        guard let obs = req.results else { return [] }
        var out: [[String: Any]] = []
        for item in obs {
            guard let top = item.topCandidates(1).first else { continue }
            if top.confidence < 0.35 { continue }
            let text = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { continue }
            let b = item.boundingBox
            let x1 = round(b.minX * 10000.0) / 10.0
            let x2 = round(b.maxX * 10000.0) / 10.0
            let y1 = round((1.0 - b.maxY) * 10000.0) / 10.0
            let y2 = round((1.0 - b.minY) * 10000.0) / 10.0
            out.append([
                "role": "VisionOCR",
                "title": text,
                "label": text,
                "confidence": round(Double(top.confidence) * 1000) / 1000,
                "app": "Screen",
                "displayId": displayId,
                "box": ["x1": x1, "y1": y1, "x2": x2, "y2": y2],
            ])
        }
        return out
    }

    func encodeJpegBase64(_ cgImg: CGImage, maxSide: Int = 1024) -> String? {
        let w = cgImg.width
        let h = cgImg.height
        var finalImg = cgImg
        if max(w, h) > maxSide {
            let scale = Double(maxSide) / Double(max(w, h))
            let nw = max(1, Int(Double(w) * scale))
            let nh = max(1, Int(Double(h) * scale))
            if let cs = cgImg.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB),
               let ctx = CGContext(
                   data: nil, width: nw, height: nh, bitsPerComponent: 8, bytesPerRow: 0,
                   space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
               ) {
                ctx.interpolationQuality = .high
                ctx.draw(cgImg, in: CGRect(x: 0, y: 0, width: nw, height: nh))
                if let scaled = ctx.makeImage() {
                    finalImg = scaled
                }
            }
        }
        let rep = NSBitmapImageRep(cgImage: finalImg)
        guard let data = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.84]) else {
            return nil
        }
        return data.base64EncodedString()
    }

    enum CaptureResult {
        case success(CGImage, UInt32)
        case failure(error: String, domain: String, code: Int)
    }

    /// Strict requested-display capture with non-blocking timeout; never silently substitutes another display!
    func captureScreenCaptureKit(displayId: UInt32, timeoutSeconds: Double = 2.5) async -> CaptureResult {
        await withCheckedContinuation { cont in
            let lock = NSLock()
            var finished = false
            func finish(_ result: CaptureResult) {
                lock.lock()
                if finished {
                    lock.unlock()
                    return
                }
                finished = true
                lock.unlock()
                cont.resume(returning: result)
            }

            DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + timeoutSeconds) {
                finish(.failure(error: "screencapturekit_timeout", domain: "DovoCapture", code: -1001))
            }

            Task.detached(priority: .userInitiated) {
                do {
                    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                    if content.displays.isEmpty {
                        finish(.failure(error: "sck_no_shareable_displays", domain: "DovoCapture", code: -32004))
                        return
                    }
                    guard let scDisplay = content.displays.first(where: { $0.displayID == displayId }) else {
                        finish(.failure(error: "requested_display_unavailable", domain: "DovoCapture", code: -32006))
                        return
                    }
                    let myPid = ProcessInfo.processInfo.processIdentifier
                    let myApps = content.applications.filter { $0.processID == myPid }
                    let filter = SCContentFilter(display: scDisplay, excludingApplications: myApps, exceptingWindows: [])

                    let cfg = SCStreamConfiguration()
                    let targetW = min(scDisplay.width, 1920)
                    let targetH = Int(Double(scDisplay.height) * Double(targetW) / Double(max(1, scDisplay.width)))
                    cfg.width = targetW
                    cfg.height = targetH
                    cfg.showsCursor = false

                    let img = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: cfg)
                    finish(.success(img, scDisplay.displayID))
                } catch let err as NSError {
                    finish(.failure(error: err.localizedDescription, domain: err.domain, code: err.code))
                }
            }
        }
    }

    func captureAndOcr(displayId: UInt32, includeOcr: Bool, perms: PermissionManager) async -> [String: Any] {
        let t0 = monotonicMs()
        let cap = await captureScreenCaptureKit(displayId: displayId, timeoutSeconds: 2.5)
        switch cap {
        case .failure(let msg, let domain, let code):
            let srGranted = CGPreflightScreenCaptureAccess()
            if srGranted && (code == -3801 || code == -32004 || msg.lowercased().contains("declined") || msg.lowercased().contains("timeout")) {
                perms.setScreenHealth("restartRequired", error: "\(domain)(\(code)): \(msg)")
            } else {
                perms.setScreenHealth("failed", error: "\(domain)(\(code)): \(msg)")
            }
            return [
                "ok": false,
                "displayId": displayId,
                "error": msg,
                "errorDomain": domain,
                "errorCode": code,
            ]

        case .success(let img, let actualDid):
            perms.setScreenHealth("working", error: "")
            let capMs = round((monotonicMs() - t0) * 10) / 10
            let captureId = cache.store(img, displayId: actualDid)
            var elems: [[String: Any]] = []
            var ocrMs = 0.0
            if includeOcr {
                let t1 = monotonicMs()
                elems = runVisionOcr(cgImage: img, displayId: actualDid)
                ocrMs = round((monotonicMs() - t1) * 10) / 10
            }
            return [
                "ok": true,
                "backend": "sck",
                "captureId": captureId,
                "displayId": actualDid,
                "width": img.width,
                "height": img.height,
                "captureMs": capMs,
                "ocrMs": ocrMs,
                "elements": elems,
            ]
        }
    }
}

// MARK: - Verified Serial Action Executor & Undo Store

enum UndoEntry {
    case windowFrame(pid: pid_t, frame: CGRect)
    case switchApp(pid: pid_t, bundleId: String)
}

final class ActionExecutor {
    let queue = DispatchQueue(label: "dev.dovo.skydive.act", qos: .userInteractive)
    private let registry: TargetRegistry
    private let lock = NSLock()
    private var completedByActionId: [String: [String: Any]] = [:]
    private var undoStore: [String: UndoEntry] = [:]
    private var cancelledTurns: Set<String> = []

    private let keyCodeMap: [String: CGKeyCode] = [
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
        "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19,
        "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "plus": 24, "9": 25, "7": 26, "-": 27, "minus": 27, "8": 28,
        "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "return": 36, "enter": 36,
        "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46,
        ".": 47, "tab": 48, "space": 49, "`": 50, "delete": 51, "backspace": 51, "escape": 53, "esc": 53,
        "left": 123, "right": 124, "down": 125, "up": 126, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
    ]

    init(registry: TargetRegistry) {
        self.registry = registry
    }

    func cancelTurn(_ turnId: String) {
        lock.lock()
        cancelledTurns.insert(turnId)
        if cancelledTurns.count > 64 {
            cancelledTurns.removeFirst()
        }
        lock.unlock()
    }

    func clearSessionState() {
        lock.lock()
        completedByActionId.removeAll()
        undoStore.removeAll()
        cancelledTurns.removeAll()
        lock.unlock()
    }

    private func isCancelled(_ turnId: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return !turnId.isEmpty && cancelledTurns.contains(turnId)
    }

    private func recordUndo(_ entry: UndoEntry) -> String {
        let token = UUID().uuidString
        lock.lock()
        undoStore[token] = entry
        if undoStore.count > 24 {
            if let firstKey = undoStore.keys.first {
                undoStore.removeValue(forKey: firstKey)
            }
        }
        lock.unlock()
        return token
    }

    func execute(params: [String: Any], completion: @escaping ([String: Any]) -> Void) {
        let actionId = (params["actionId"] as? String) ?? UUID().uuidString
        let turnId = (params["turnId"] as? String) ?? ""

        lock.lock()
        if let cached = completedByActionId[actionId] {
            lock.unlock()
            completion(cached)
            return
        }
        lock.unlock()

        queue.async { [weak self] in
            guard let self else { return }
            let t0 = monotonicMs()
            if self.isCancelled(turnId) {
                completion([
                    "actionId": actionId,
                    "outcome": "failed",
                    "backend": "none",
                    "elapsedMs": 0.0,
                    "error": "cancelled",
                ])
                return
            }
            let result = self.executeSync(actionId: actionId, turnId: turnId, params: params, t0: t0)
            self.lock.lock()
            self.completedByActionId[actionId] = result
            if self.completedByActionId.count > 128 {
                self.completedByActionId.removeAll()
            }
            self.lock.unlock()
            completion(result)
        }
    }

    private func tagSynthetic(_ ev: CGEvent?) {
        ev?.setIntegerValueField(.eventSourceUserData, value: kSkydiveSyntheticMagic)
    }

    private func postHotkey(key: String, modifiers: [String]) -> Bool {
        let lowerKey = key.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard let code = keyCodeMap[lowerKey] else { return false }
        var flags = CGEventFlags()
        for rawMod in modifiers {
            switch rawMod.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            case "cmd", "command", "meta", "super": flags.insert(.maskCommand)
            case "ctrl", "control": flags.insert(.maskControl)
            case "opt", "option", "alt": flags.insert(.maskAlternate)
            case "shift": flags.insert(.maskShift)
            default: return false // strict: reject unknown modifiers!
            }
        }
        guard let src = CGEventSource(stateID: .hidSystemState),
              let down = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true),
              let up = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false) else {
            return false
        }
        down.flags = flags
        up.flags = flags
        tagSynthetic(down)
        tagSynthetic(up)
        down.post(tap: .cghidEventTap)
        usleep(14_000)
        up.post(tap: .cghidEventTap)
        return true
    }

    private func postMouseClick(at pt: CGPoint, button: String, count: Int) -> Bool {
        guard let src = CGEventSource(stateID: .hidSystemState) else { return false }
        let right = (button == "right")
        let move = CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)
        tagSynthetic(move)
        move?.post(tap: .cghidEventTap)
        usleep(16_000)

        let downType: CGEventType = right ? .rightMouseDown : .leftMouseDown
        let upType: CGEventType = right ? .rightMouseUp : .leftMouseUp
        let cgBtn: CGMouseButton = right ? .right : .left
        for c in 1...max(1, min(2, count)) {
            guard let down = CGEvent(mouseEventSource: src, mouseType: downType, mouseCursorPosition: pt, mouseButton: cgBtn),
                  let up = CGEvent(mouseEventSource: src, mouseType: upType, mouseCursorPosition: pt, mouseButton: cgBtn) else {
                return false
            }
            down.setIntegerValueField(.mouseEventClickState, value: Int64(c))
            up.setIntegerValueField(.mouseEventClickState, value: Int64(c))
            tagSynthetic(down)
            tagSynthetic(up)
            down.post(tap: .cghidEventTap)
            usleep(14_000)
            up.post(tap: .cghidEventTap)
            usleep(16_000)
        }
        return true
    }

    private func postTypeText(_ text: String, submit: Bool, expectedPid: pid_t?) -> (outcome: String, error: String?) {
        let myPid = ProcessInfo.processInfo.processIdentifier
        let front = NSWorkspace.shared.frontmostApplication
        if let exp = expectedPid, exp > 0, front?.processIdentifier != exp {
            return ("stale", "focused_app_changed")
        }
        // Reject typing into secure password fields!
        if let fPid = front?.processIdentifier, fPid != myPid {
            let appElem = AXUIElementCreateApplication(fPid)
            AXUIElementSetMessagingTimeout(appElem, 0.1)
            var focRef: AnyObject?
            if AXUIElementCopyAttributeValue(appElem, kAXFocusedUIElementAttribute as CFString, &focRef) == .success,
               let foc = focRef {
                var subRef: AnyObject?
                if AXUIElementCopyAttributeValue(foc as! AXUIElement, kAXSubroleAttribute as CFString, &subRef) == .success,
                   (subRef as? String) == "AXSecureTextField" {
                    return ("blocked", "secure_text_field_blocked")
                }
            }
        }
        guard let src = CGEventSource(stateID: .hidSystemState) else {
            return ("failed", "event_source_unavailable")
        }
        // Send complete Character grapheme clusters (never splits UTF-16 surrogate pairs!)
        var chunk: [UniChar] = []
        func flushChunk() {
            guard !chunk.isEmpty else { return }
            var buf = chunk
            if let down = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: true),
               let up = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: false) {
                down.keyboardSetUnicodeString(stringLength: buf.count, unicodeString: &buf)
                up.keyboardSetUnicodeString(stringLength: buf.count, unicodeString: &buf)
                tagSynthetic(down)
                tagSynthetic(up)
                down.post(tap: .cghidEventTap)
                up.post(tap: .cghidEventTap)
                usleep(10_000)
            }
            chunk.removeAll(keepingCapacity: true)
        }
        for ch in text {
            let u16 = Array(String(ch).utf16)
            if chunk.count + u16.count > 16 {
                flushChunk()
            }
            chunk.append(contentsOf: u16)
        }
        flushChunk()

        if submit {
            if let exp = expectedPid, exp > 0, NSWorkspace.shared.frontmostApplication?.processIdentifier != exp {
                return ("stale", "focused_app_changed_before_submit")
            }
            usleep(22_000)
            _ = postHotkey(key: "return", modifiers: [])
        }
        return ("dispatched", nil)
    }

    private func axRectOf(_ elem: AXUIElement) -> CGRect? {
        var posRef: AnyObject?
        var sizeRef: AnyObject?
        guard AXUIElementCopyAttributeValue(elem, kAXPositionAttribute as CFString, &posRef) == .success,
              AXUIElementCopyAttributeValue(elem, kAXSizeAttribute as CFString, &sizeRef) == .success,
              let pv = posRef, let sv = sizeRef,
              CFGetTypeID(pv) == AXValueGetTypeID(), CFGetTypeID(sv) == AXValueGetTypeID() else { return nil }
        var pt = CGPoint.zero
        var sz = CGSize.zero
        guard AXValueGetValue(pv as! AXValue, .cgPoint, &pt),
              AXValueGetValue(sv as! AXValue, .cgSize, &sz) else { return nil }
        return CGRect(origin: pt, size: sz)
    }

    private func setWindowFrame(_ win: AXUIElement, rect: CGRect) -> Bool {
        var pt = rect.origin
        var sz = rect.size
        guard let pVal = AXValueCreate(.cgPoint, &pt),
              let sVal = AXValueCreate(.cgSize, &sz) else { return false }
        let e1 = AXUIElementSetAttributeValue(win, kAXPositionAttribute as CFString, pVal)
        let e2 = AXUIElementSetAttributeValue(win, kAXSizeAttribute as CFString, sVal)
        let e3 = AXUIElementSetAttributeValue(win, kAXPositionAttribute as CFString, pVal)
        return (e1 == .success || e3 == .success) && e2 == .success
    }

    private func executeSync(actionId: String, turnId: String, params: [String: Any], t0: Double) -> [String: Any] {
        guard let act = params["action"] as? [String: Any],
              let kind = act["kind"] as? String else {
            return ["actionId": actionId, "outcome": "failed", "backend": "none", "elapsedMs": 0.0, "error": "missing_action"]
        }
        let target = params["target"] as? [String: Any]
        let snapshotId = params["snapshotId"] as? String

        func finish(_ outcome: String, backend: String, evidence: [String: Any]? = nil, undoToken: String? = nil, error: String? = nil) -> [String: Any] {
            var out: [String: Any] = [
                "actionId": actionId,
                "outcome": outcome,
                "backend": backend,
                "elapsedMs": round((monotonicMs() - t0) * 10) / 10,
            ]
            if let ev = evidence { out["evidence"] = ev }
            if let ut = undoToken { out["undoToken"] = ut }
            if let er = error { out["error"] = er }
            return out
        }

        if kind != "switchApp" && kind != "undo" && !AXIsProcessTrusted() {
            return finish("blocked", backend: "none", error: "accessibility_permission_required")
        }

        switch kind {
        case "press":
            guard let targetId = target?["targetId"] as? String, !targetId.isEmpty else {
                return finish("failed", backend: "axPress", error: "missing_targetId")
            }
            guard let stored = registry.lookup(targetId: targetId, snapshotId: snapshotId) else {
                return finish("stale", backend: "axPress", error: "stale_target_snapshot")
            }
            if !stored.enabled {
                return finish("blocked", backend: "axPress", error: "target_disabled")
            }
            AXUIElementSetMessagingTimeout(stored.element, 0.25)
            let err = AXUIElementPerformAction(stored.element, kAXPressAction as CFString)
            if err == .success {
                return finish("verified", backend: "axPress", evidence: ["kind": "axPressSucceeded", "label": stored.label])
            }
            return finish("failed", backend: "axPress", error: "ax_press_error_\(err.rawValue)")

        case "click":
            guard let nx = (act["x"] as? NSNumber)?.doubleValue,
                  let ny = (act["y"] as? NSNumber)?.doubleValue,
                  let didNum = (act["displayId"] as? NSNumber) ?? (target?["displayId"] as? NSNumber) else {
                return finish("failed", backend: "cgEvent", error: "missing_click_coordinates_or_displayId")
            }
            let did = didNum.uint32Value
            guard let pt = normToCGPoint(nx, ny, displayId: did) else {
                return finish("failed", backend: "cgEvent", error: "display_unavailable")
            }
            let button = (act["button"] as? String) ?? "left"
            let count = (act["count"] as? NSNumber)?.intValue ?? 1
            let ok = postMouseClick(at: pt, button: button, count: count)
            return finish(ok ? "dispatched" : "failed", backend: "cgEvent", evidence: ["cgX": Double(pt.x), "cgY": Double(pt.y), "displayId": did])

        case "hotkey":
            guard let key = act["key"] as? String else {
                return finish("failed", backend: "cgEvent", error: "missing_key")
            }
            let mods = (act["modifiers"] as? [String]) ?? []
            let ok = postHotkey(key: key, modifiers: mods)
            return finish(ok ? "dispatched" : "failed", backend: "cgEvent", error: ok ? nil : "invalid_hotkey")

        case "typeText":
            guard let text = act["text"] as? String else {
                return finish("failed", backend: "cgEvent", error: "missing_text")
            }
            let submit = (act["submit"] as? Bool) ?? false
            let expPid = (target?["pid"] as? NSNumber)?.int32Value
            let (outcome, err) = postTypeText(text, submit: submit, expectedPid: expPid)
            return finish(outcome, backend: "cgEvent", error: err)

        case "scroll":
            let dir = ((act["direction"] as? String) ?? "down").lowercased()
            let amt = ((act["amount"] as? String) ?? "medium").lowercased()
            if amt == "top" {
                let ok = postHotkey(key: "up", modifiers: ["cmd"])
                return finish(ok ? "dispatched" : "failed", backend: "cgEvent")
            }
            if amt == "bottom" {
                let ok = postHotkey(key: "down", modifiers: ["cmd"])
                return finish(ok ? "dispatched" : "failed", backend: "cgEvent")
            }
            let delta: Int32 = (amt == "small") ? 4 : ((amt == "page") ? 18 : 10)
            var dy: Int32 = 0
            var dx: Int32 = 0
            switch dir {
            case "down": dy = -delta
            case "up": dy = delta
            case "left": dx = delta
            case "right": dx = -delta
            default: return finish("failed", backend: "cgEvent", error: "invalid_scroll_direction")
            }
            for _ in 0..<3 {
                if let ev = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0) {
                    tagSynthetic(ev)
                    ev.post(tap: .cghidEventTap)
                }
                usleep(14_000)
            }
            return finish("dispatched", backend: "cgEvent")

        case "switchApp":
            let bundleId = (act["bundleId"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let appName = (act["app"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard !bundleId.isEmpty || !appName.isEmpty else {
                return finish("failed", backend: "workspace", error: "missing_app")
            }
            let myPid = ProcessInfo.processInfo.processIdentifier
            let prevApp = NSWorkspace.shared.frontmostApplication
            let prevPid = (prevApp != nil && prevApp!.processIdentifier != myPid) ? prevApp!.processIdentifier : 0
            let prevBundle = prevApp?.bundleIdentifier ?? ""

            var targetRunning: NSRunningApplication? = nil
            if !bundleId.isEmpty {
                targetRunning = NSWorkspace.shared.runningApplications.first { $0.bundleIdentifier == bundleId }
            }
            if targetRunning == nil && !appName.isEmpty {
                let folded = foldText(appName)
                targetRunning = NSWorkspace.shared.runningApplications.first {
                    foldText($0.localizedName ?? "") == folded
                }
            }
            var launched = false
            if let r = targetRunning {
                launched = r.activate(options: [.activateAllWindows])
            } else {
                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
                proc.arguments = !bundleId.isEmpty ? ["-b", bundleId] : ["-a", appName]
                do {
                    try proc.run()
                    proc.waitUntilExit()
                    launched = (proc.terminationStatus == 0)
                } catch {
                    launched = false
                }
            }
            guard launched else {
                return finish("failed", backend: "workspace", error: "app_launch_failed")
            }
            // Verify frontmost activation within 450ms
            let foldedTarget = foldText(appName)
            var verified = false
            for _ in 0..<15 {
                if let nowFront = NSWorkspace.shared.frontmostApplication {
                    if (!bundleId.isEmpty && nowFront.bundleIdentifier == bundleId)
                        || (!foldedTarget.isEmpty && foldText(nowFront.localizedName ?? "") == foldedTarget)
                        || (targetRunning != nil && nowFront.processIdentifier == targetRunning!.processIdentifier) {
                        verified = true
                        break
                    }
                }
                usleep(30_000)
            }
            var undoTok: String? = nil
            if prevPid > 0 {
                undoTok = recordUndo(.switchApp(pid: prevPid, bundleId: prevBundle))
            }
            return finish(
                verified ? "verified" : "dispatched",
                backend: "workspace",
                evidence: ["kind": verified ? "frontmostAppVerified" : "launchDispatched"],
                undoToken: undoTok
            )

        case "windowManage":
            guard let op = act["operation"] as? String else {
                return finish("failed", backend: "axWindow", error: "missing_operation")
            }
            switch op {
            case "next_tab": return finish(postHotkey(key: "tab", modifiers: ["ctrl"]) ? "dispatched" : "failed", backend: "cgEvent")
            case "prev_tab": return finish(postHotkey(key: "tab", modifiers: ["ctrl", "shift"]) ? "dispatched" : "failed", backend: "cgEvent")
            case "close_tab": return finish(postHotkey(key: "w", modifiers: ["cmd"]) ? "dispatched" : "failed", backend: "cgEvent")
            case "close_window": return finish(postHotkey(key: "w", modifiers: ["cmd", "shift"]) ? "dispatched" : "failed", backend: "cgEvent")
            case "minimize": return finish(postHotkey(key: "m", modifiers: ["cmd"]) ? "dispatched" : "failed", backend: "cgEvent")
            case "fullscreen": return finish(postHotkey(key: "f", modifiers: ["ctrl", "cmd"]) ? "dispatched" : "failed", backend: "cgEvent")
            default: break
            }

            let myPid = ProcessInfo.processInfo.processIdentifier
            guard let front = NSWorkspace.shared.frontmostApplication, front.processIdentifier != myPid else {
                return finish("failed", backend: "axWindow", error: "no_frontmost_app")
            }
            let appElem = AXUIElementCreateApplication(front.processIdentifier)
            AXUIElementSetMessagingTimeout(appElem, 0.2)
            var winRef: AnyObject?
            guard AXUIElementCopyAttributeValue(appElem, kAXFocusedWindowAttribute as CFString, &winRef) == .success,
                  let wf = winRef else {
                return finish("failed", backend: "axWindow", error: "no_focused_window")
            }
            let win = wf as! AXUIElement
            guard let oldRect = axRectOf(win) else {
                return finish("failed", backend: "axWindow", error: "cannot_read_window_frame")
            }
            let curDid = displayIDContainingCGPoint(CGPoint(x: oldRect.midX, y: oldRect.midY)) ?? screenDisplayID(cursorScreen())
            let mainH = mainDisplayHeight()

            var destRect = oldRect
            if op == "move_display_next" || op == "move_display_prev" || op == "move_display_left" || op == "move_display_right" {
                let sorted = NSScreen.screens.sorted { a, b in
                    let ba = CGDisplayBounds(screenDisplayID(a))
                    let bb = CGDisplayBounds(screenDisplayID(b))
                    if abs(ba.origin.x - bb.origin.x) > 40 { return ba.origin.x < bb.origin.x }
                    return ba.origin.y < bb.origin.y
                }
                guard sorted.count > 1,
                      let curIdx = sorted.firstIndex(where: { screenDisplayID($0) == curDid }) else {
                    return finish("failed", backend: "axWindow", error: "single_display_only")
                }
                let step = (op == "move_display_prev" || op == "move_display_left") ? -1 : 1
                let destScr = sorted[(curIdx + step + sorted.count) % sorted.count]
                let vis = destScr.visibleFrame
                let cgVisX = vis.origin.x
                let cgVisY = mainH - (vis.origin.y + vis.height)
                let w = min(vis.width, max(420, oldRect.width))
                let h = min(vis.height, max(320, oldRect.height))
                destRect = CGRect(x: round(cgVisX + (vis.width - w) / 2.0), y: round(cgVisY + (vis.height - h) / 2.0), width: round(w), height: round(h))
            } else {
                guard let scr = screenForDisplayID(curDid) else {
                    return finish("failed", backend: "axWindow", error: "display_unavailable")
                }
                let vis = scr.visibleFrame
                let cgVisX = vis.origin.x
                let cgVisY = mainH - (vis.origin.y + vis.height)
                switch op {
                case "tile_left":   destRect = CGRect(x: cgVisX, y: cgVisY, width: floor(vis.width / 2), height: vis.height)
                case "tile_right":  destRect = CGRect(x: cgVisX + floor(vis.width / 2), y: cgVisY, width: ceil(vis.width / 2), height: vis.height)
                case "tile_top":    destRect = CGRect(x: cgVisX, y: cgVisY, width: vis.width, height: floor(vis.height / 2))
                case "tile_bottom": destRect = CGRect(x: cgVisX, y: cgVisY + floor(vis.height / 2), width: vis.width, height: ceil(vis.height / 2))
                case "maximize":    destRect = CGRect(x: cgVisX, y: cgVisY, width: vis.width, height: vis.height)
                case "center":
                    let cw = round(vis.width * 0.74)
                    let ch = round(vis.height * 0.80)
                    destRect = CGRect(x: round(cgVisX + (vis.width - cw) / 2), y: round(cgVisY + (vis.height - ch) / 2), width: cw, height: ch)
                default:
                    return finish("failed", backend: "axWindow", error: "unknown_window_operation")
                }
            }

            let setOk = setWindowFrame(win, rect: destRect)
            usleep(30_000)
            let newRect = axRectOf(win)
            let moved = (newRect != nil) && (abs(newRect!.origin.x - destRect.origin.x) < 40 && abs(newRect!.origin.y - destRect.origin.y) < 40)
            let undoTok = recordUndo(.windowFrame(pid: front.processIdentifier, frame: oldRect))
            return finish(
                moved ? "verified" : (setOk ? "dispatched" : "failed"),
                backend: "axWindow",
                evidence: ["kind": "windowFrameReadback", "moved": moved],
                undoToken: undoTok,
                error: setOk ? nil : "ax_set_frame_failed"
            )

        case "invokeMenu":
            guard let segments = act["segments"] as? [String], !segments.isEmpty else {
                return finish("failed", backend: "axMenu", error: "missing_segments")
            }
            let myPid = ProcessInfo.processInfo.processIdentifier
            guard let front = NSWorkspace.shared.frontmostApplication, front.processIdentifier != myPid else {
                return finish("failed", backend: "axMenu", error: "no_frontmost_app")
            }
            let appElem = AXUIElementCreateApplication(front.processIdentifier)
            var mbRef: AnyObject?
            guard AXUIElementCopyAttributeValue(appElem, kAXMenuBarAttribute as CFString, &mbRef) == .success,
                  let mb = mbRef else {
                return finish("failed", backend: "axMenu", error: "no_menubar")
            }
            var cur = mb as! AXUIElement
            for (idx, rawSeg) in segments.enumerated() {
                let seg = foldText(rawSeg)
                var chRef: AnyObject?
                guard AXUIElementCopyAttributeValue(cur, kAXChildrenAttribute as CFString, &chRef) == .success,
                      let children = chRef as? [AXUIElement] else {
                    return finish("failed", backend: "axMenu", error: "menu_segment_not_found")
                }
                let hit = children.first { child in
                    var tRef: AnyObject?
                    guard AXUIElementCopyAttributeValue(child, kAXTitleAttribute as CFString, &tRef) == .success,
                          let t = tRef as? String else { return false }
                    return foldText(t) == seg
                }
                guard let matched = hit else {
                    return finish("failed", backend: "axMenu", error: "menu_item_not_found:\(rawSeg)")
                }
                if idx == segments.count - 1 {
                    var enRef: AnyObject?
                    if AXUIElementCopyAttributeValue(matched, kAXEnabledAttribute as CFString, &enRef) == .success,
                       let en = enRef as? Bool, !en {
                        return finish("blocked", backend: "axMenu", error: "menu_item_disabled")
                    }
                    let ok = AXUIElementPerformAction(matched, kAXPressAction as CFString) == .success
                    return finish(ok ? "verified" : "failed", backend: "axMenu")
                }
                var subRef: AnyObject?
                if AXUIElementCopyAttributeValue(matched, kAXChildrenAttribute as CFString, &subRef) == .success,
                   let subs = subRef as? [AXUIElement], let firstMenu = subs.first {
                    cur = firstMenu
                } else {
                    cur = matched
                }
            }
            return finish("failed", backend: "axMenu", error: "menu_walk_failed")

        case "clipboard":
            switch (act["operation"] as? String) ?? "" {
            case "copy":  return finish(postHotkey(key: "c", modifiers: ["cmd"]) ? "dispatched" : "failed", backend: "cgEvent")
            case "paste": return finish(postHotkey(key: "v", modifiers: ["cmd"]) ? "dispatched" : "failed", backend: "cgEvent")
            case "cut":   return finish(postHotkey(key: "x", modifiers: ["cmd"]) ? "dispatched" : "failed", backend: "cgEvent")
            default:      return finish("failed", backend: "cgEvent", error: "unsupported_clipboard_operation")
            }

        case "undo":
            guard let tok = act["undoToken"] as? String else {
                return finish("failed", backend: "undo", error: "missing_undoToken")
            }
            lock.lock()
            let entry = undoStore.removeValue(forKey: tok)
            lock.unlock()
            guard let u = entry else {
                return finish("stale", backend: "undo", error: "undo_token_expired")
            }
            switch u {
            case .switchApp(let pid, let bid):
                if let app = NSRunningApplication(processIdentifier: pid) ?? NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == bid }) {
                    let ok = app.activate(options: [.activateAllWindows])
                    return finish(ok ? "verified" : "failed", backend: "undo")
                }
                return finish("stale", backend: "undo", error: "previous_app_terminated")
            case .windowFrame(let pid, let frame):
                let appElem = AXUIElementCreateApplication(pid)
                var winRef: AnyObject?
                guard AXUIElementCopyAttributeValue(appElem, kAXFocusedWindowAttribute as CFString, &winRef) == .success,
                      let wf = winRef else {
                    return finish("stale", backend: "undo", error: "window_unavailable")
                }
                let ok = setWindowFrame(wf as! AXUIElement, rect: frame)
                return finish(ok ? "verified" : "failed", backend: "undo")
            }

        default:
            return finish("failed", backend: "none", error: "unsupported_action_kind:\(kind)")
        }
    }
}

// MARK: - Per-Display Click-Through Spatial Annotation & X-Ray Overlay

struct OverlayAnnotationItem {
    let style: String // "circle" | "box" | "arrow" | "ripple" | "danger"
    let x1: Double
    let y1: Double
    let x2: Double
    let y2: Double
    let displayId: UInt32
    let label: String
    let durationMs: Int
    let createdAt: Date
}

struct XRayTagItem {
    let id: Int
    let label: String
    let x1: Double
    let y1: Double
    let x2: Double
    let y2: Double
}

final class AnnotationCanvasView: NSView {
    var activeAnnotations: [OverlayAnnotationItem] = []
    var xrayTags: [XRayTagItem] = []
    var pulsePhase: CGFloat = 0

    override var isOpaque: Bool { false }

    /// Prunes expired annotations and guarantees one final redraw when the last annotation expires!
    func tickAndCheckNeedsRedraw() -> Bool {
        let now = Date()
        let before = activeAnnotations.count
        activeAnnotations.removeAll { now.timeIntervalSince($0.createdAt) > Double($0.durationMs) / 1000.0 }
        if !activeAnnotations.isEmpty {
            pulsePhase += 0.12
            needsDisplay = true
            return true
        }
        if before > 0 {
            needsDisplay = true // Clear final expired frame cleanly!
        }
        return false
    }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.clear.setFill()
        dirtyRect.fill()

        if !xrayTags.isEmpty {
            let cyan = NSColor(calibratedRed: 0.14, green: 0.88, blue: 1.0, alpha: 0.94)
            for tag in xrayTags {
                let rect = normToLocalViewRect(tag.x1, tag.y1, tag.x2, tag.y2, viewSize: bounds.size)
                let boxPath = NSBezierPath(roundedRect: rect.insetBy(dx: -2, dy: -2), xRadius: 6, yRadius: 6)
                cyan.withAlphaComponent(0.38).setStroke()
                boxPath.lineWidth = 1.4
                boxPath.stroke()
                cyan.withAlphaComponent(0.06).setFill()
                boxPath.fill()

                let numStr = NSAttributedString(
                    string: "\(tag.id)",
                    attributes: [
                        .font: NSFont.monospacedSystemFont(ofSize: 11.5, weight: .bold),
                        .foregroundColor: NSColor.white,
                    ]
                )
                let sz = numStr.size()
                let bw = max(20.0, sz.width + 10.0)
                let bh = max(18.0, sz.height + 4.0)
                let bx = max(4.0, min(bounds.width - bw - 4.0, rect.minX - 6.0))
                let by = max(4.0, min(bounds.height - bh - 4.0, rect.maxY - bh + 6.0))
                let badgeRect = CGRect(x: bx, y: by, width: bw, height: bh)
                let pill = NSBezierPath(roundedRect: badgeRect, xRadius: 6, yRadius: 6)
                NSColor(calibratedRed: 0.04, green: 0.09, blue: 0.14, alpha: 0.94).setFill()
                pill.fill()
                cyan.setStroke()
                pill.lineWidth = 1.4
                pill.stroke()
                numStr.draw(at: CGPoint(x: badgeRect.minX + (bw - sz.width) / 2.0, y: badgeRect.minY + (bh - sz.height) / 2.0))
            }
        }

        guard !activeAnnotations.isEmpty else { return }
        let now = Date()
        for ann in activeAnnotations {
            let age = now.timeIntervalSince(ann.createdAt)
            let ttl = max(0.2, Double(ann.durationMs) / 1000.0)
            let alpha = CGFloat(min(min(1.0, age / 0.10), min(1.0, max(0.0, (ttl - age) / 0.25))))
            if alpha <= 0.01 { continue }
            let rect = normToLocalViewRect(ann.x1, ann.y1, ann.x2, ann.y2, viewSize: bounds.size)
            let accent: NSColor = (ann.style == "danger")
                ? NSColor(calibratedRed: 1.0, green: 0.28, blue: 0.36, alpha: alpha)
                : (ann.style == "ripple")
                    ? NSColor(calibratedRed: 0.18, green: 0.94, blue: 0.60, alpha: alpha)
                    : NSColor(calibratedRed: 0.15, green: 0.85, blue: 1.0, alpha: alpha)

            NSGraphicsContext.saveGraphicsState()
            let shadow = NSShadow()
            shadow.shadowBlurRadius = 16
            shadow.shadowColor = accent.withAlphaComponent(0.7 * alpha)
            shadow.set()

            if ann.style == "ripple" {
                let p = CGFloat(min(1.0, age / ttl))
                let r1 = 12.0 + p * 34.0
                let oval1 = NSBezierPath(ovalIn: CGRect(x: rect.midX - r1, y: rect.midY - r1, width: r1 * 2, height: r1 * 2))
                oval1.lineWidth = 3.0
                accent.withAlphaComponent(alpha * (1.0 - p * 0.45)).setStroke()
                oval1.stroke()
                let core = NSBezierPath(ovalIn: CGRect(x: rect.midX - 5, y: rect.midY - 5, width: 10, height: 10))
                accent.setFill()
                core.fill()
            } else if ann.style == "circle" {
                let pad: CGFloat = 10 + sin(pulsePhase) * 2.0
                let oval = NSBezierPath(ovalIn: rect.insetBy(dx: -pad, dy: -pad))
                oval.lineWidth = 3.6
                accent.setStroke()
                oval.stroke()
                accent.withAlphaComponent(0.11 * alpha).setFill()
                oval.fill()
            } else if ann.style == "arrow" {
                let target = CGPoint(x: rect.midX, y: rect.midY)
                let dx: CGFloat = (target.x < 150) ? 95 : -95
                let dy: CGFloat = (target.y > bounds.height - 140) ? -82 : 82
                let start = CGPoint(x: max(24, min(bounds.width - 24, target.x + dx)), y: max(24, min(bounds.height - 24, target.y + dy)))
                let path = NSBezierPath()
                path.move(to: start)
                path.curve(to: target, controlPoint1: CGPoint(x: start.x, y: target.y + dy * 0.25), controlPoint2: CGPoint(x: (start.x + target.x) * 0.5, y: target.y + dy * 0.1))
                path.lineWidth = 4.4
                path.lineCapStyle = .round
                accent.setStroke()
                path.stroke()
                let angle = atan2(target.y - (target.y + dy * 0.1), target.x - (start.x + target.x) * 0.5)
                let head = NSBezierPath()
                head.move(to: target)
                head.line(to: CGPoint(x: target.x - 18 * cos(angle - 0.5), y: target.y - 18 * sin(angle - 0.5)))
                head.move(to: target)
                head.line(to: CGPoint(x: target.x - 18 * cos(angle + 0.5), y: target.y - 18 * sin(angle + 0.5)))
                head.lineWidth = 4.4
                head.lineCapStyle = .round
                head.stroke()
            } else {
                let pad: CGFloat = 6 + sin(pulsePhase) * 2.0
                let ex = rect.insetBy(dx: -pad, dy: -pad)
                let rounded = NSBezierPath(roundedRect: ex, xRadius: 10, yRadius: 10)
                accent.withAlphaComponent(0.12 * alpha).setFill()
                rounded.fill()
                accent.withAlphaComponent(0.45 * alpha).setStroke()
                rounded.lineWidth = 1.6
                rounded.stroke()
                let cLen: CGFloat = min(18.0, min(ex.width, ex.height) * 0.35)
                let corners = NSBezierPath()
                corners.lineWidth = 3.6
                corners.lineCapStyle = .round
                corners.move(to: CGPoint(x: ex.minX, y: ex.minY + cLen)); corners.line(to: CGPoint(x: ex.minX, y: ex.minY)); corners.line(to: CGPoint(x: ex.minX + cLen, y: ex.minY))
                corners.move(to: CGPoint(x: ex.maxX - cLen, y: ex.minY)); corners.line(to: CGPoint(x: ex.maxX, y: ex.minY)); corners.line(to: CGPoint(x: ex.maxX, y: ex.minY + cLen))
                corners.move(to: CGPoint(x: ex.minX, y: ex.maxY - cLen)); corners.line(to: CGPoint(x: ex.minX, y: ex.maxY)); corners.line(to: CGPoint(x: ex.minX + cLen, y: ex.maxY))
                corners.move(to: CGPoint(x: ex.maxX - cLen, y: ex.maxY)); corners.line(to: CGPoint(x: ex.maxX, y: ex.maxY)); corners.line(to: CGPoint(x: ex.maxX, y: ex.maxY - cLen))
                accent.setStroke()
                corners.stroke()
            }
            NSGraphicsContext.restoreGraphicsState()

            if !ann.label.isEmpty {
                let str = NSAttributedString(string: ann.label, attributes: [
                    .font: NSFont.systemFont(ofSize: 12.5, weight: .semibold),
                    .foregroundColor: NSColor.white.withAlphaComponent(alpha),
                ])
                let sz = str.size()
                let preferAbove = rect.maxY + 14 + sz.height + 10 < bounds.height - 16
                let pillY = preferAbove ? (rect.maxY + 14) : max(16, rect.minY - sz.height - 22)
                let pillRect = CGRect(
                    x: max(16, min(bounds.width - sz.width - 36, rect.midX - sz.width / 2 - 12)),
                    y: pillY, width: sz.width + 24, height: sz.height + 10
                )
                let pill = NSBezierPath(roundedRect: pillRect, xRadius: 11, yRadius: 11)
                NSColor(calibratedWhite: 0.06, alpha: 0.92 * alpha).setFill()
                pill.fill()
                accent.withAlphaComponent(0.85 * alpha).setStroke()
                pill.lineWidth = 1.4
                pill.stroke()
                str.draw(at: CGPoint(x: pillRect.minX + 12, y: pillRect.minY + 5))
            }
        }
    }
}

// MARK: - Dedicated Activatable Permission Onboarding Window (Non-Competing Step-by-Step Setup)

final class PermissionOnboardingWindowController: NSWindowController {
    private let perms: PermissionManager
    private let onVerifyKind: (String, @escaping (Bool, String) -> Void) -> Void
    private let onRestartApp: () -> Void
    private let onContinueTyping: () -> Void

    private var axBadge = NSTextField(labelWithString: "")
    private var axDetail = NSTextField(labelWithString: "")
    private var axActionBtn = NSButton(title: "Request Access", target: nil, action: nil)
    private var axSettingsBtn = NSButton(title: "Open Settings", target: nil, action: nil)

    private var micBadge = NSTextField(labelWithString: "")
    private var micDetail = NSTextField(labelWithString: "")
    private var micActionBtn = NSButton(title: "Request Access", target: nil, action: nil)
    private var micSettingsBtn = NSButton(title: "Open Settings", target: nil, action: nil)

    private var srBadge = NSTextField(labelWithString: "")
    private var srDetail = NSTextField(labelWithString: "")
    private var srActionBtn = NSButton(title: "Request Access", target: nil, action: nil)
    private var srVerifyBtn = NSButton(title: "Verify Capture", target: nil, action: nil)
    private var srSettingsBtn = NSButton(title: "Open Settings", target: nil, action: nil)

    init(
        perms: PermissionManager,
        onVerifyKind: @escaping (String, @escaping (Bool, String) -> Void) -> Void,
        onRestartApp: @escaping () -> Void,
        onContinueTyping: @escaping () -> Void
    ) {
        self.perms = perms
        self.onVerifyKind = onVerifyKind
        self.onRestartApp = onRestartApp
        self.onContinueTyping = onContinueTyping

        let win = NSWindow(
            contentRect: CGRect(x: 0, y: 0, width: 580, height: 390),
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )
        win.title = "Dovo Live Desktop · Permissions Setup"
        win.isReleasedWhenClosed = false
        win.center()
        super.init(window: win)
        buildUI()
        refresh()
    }

    required init?(coder: NSCoder) { fatalError("unsupported") }

    private func styleBadge(_ label: NSTextField, text: String, color: NSColor) {
        label.stringValue = text
        label.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .bold)
        label.textColor = color
        label.alignment = .right
    }

    private func buildUI() {
        guard let content = window?.contentView else { return }
        let effect = NSVisualEffectView(frame: content.bounds)
        effect.autoresizingMask = [.width, .height]
        effect.material = .sidebar
        effect.blendingMode = .behindWindow
        effect.state = .active
        content.addSubview(effect)

        let heading = NSTextField(labelWithString: "Set up Dovo Live Desktop")
        heading.font = NSFont.systemFont(ofSize: 19, weight: .bold)
        heading.frame = CGRect(x: 24, y: 344, width: 400, height: 26)
        effect.addSubview(heading)

        let intro = NSTextField(labelWithString: "Grant one permission at a time. Each button opens only its macOS prompt or exact Settings pane.")
        intro.font = NSFont.systemFont(ofSize: 12.5, weight: .regular)
        intro.textColor = .secondaryLabelColor
        intro.frame = CGRect(x: 24, y: 320, width: 532, height: 18)
        effect.addSubview(intro)

        func addCard(y: CGFloat, title: String, subtitle: String, badge: NSTextField, detail: NSTextField, buttons: [NSButton]) {
            let card = NSView(frame: CGRect(x: 22, y: y, width: 536, height: 78))
            card.wantsLayer = true
            card.layer?.cornerRadius = 12
            card.layer?.backgroundColor = NSColor.controlBackgroundColor.withAlphaComponent(0.55).cgColor
            card.layer?.borderWidth = 1
            card.layer?.borderColor = NSColor.separatorColor.cgColor

            let t = NSTextField(labelWithString: title)
            t.font = NSFont.systemFont(ofSize: 14, weight: .semibold)
            t.frame = CGRect(x: 14, y: 50, width: 320, height: 20)
            card.addSubview(t)

            badge.frame = CGRect(x: 340, y: 50, width: 182, height: 18)
            card.addSubview(badge)

            detail.stringValue = subtitle
            detail.font = NSFont.systemFont(ofSize: 11.5)
            detail.textColor = .secondaryLabelColor
            detail.lineBreakMode = .byTruncatingTail
            detail.frame = CGRect(x: 14, y: 31, width: 508, height: 16)
            card.addSubview(detail)

            var bx: CGFloat = 14
            for btn in buttons {
                btn.bezelStyle = .rounded
                btn.sizeToFit()
                let bw = max(112, btn.frame.width + 12)
                btn.frame = CGRect(x: bx, y: 4, width: bw, height: 24)
                card.addSubview(btn)
                bx += bw + 8
            }
            effect.addSubview(card)
        }

        axActionBtn.target = self; axActionBtn.action = #selector(reqAx)
        axSettingsBtn.target = self; axSettingsBtn.action = #selector(openAx)
        addCard(
            y: 230,
            title: "1. Accessibility (Control & Global Hotkeys)",
            subtitle: "Enables clicking UI elements, window tiling, and Right ⌥ / ⌥Space / ⌥X hotkeys.",
            badge: axBadge, detail: axDetail, buttons: [axActionBtn, axSettingsBtn]
        )

        micActionBtn.target = self; micActionBtn.action = #selector(reqMic)
        micSettingsBtn.target = self; micSettingsBtn.action = #selector(openMic)
        addCard(
            y: 144,
            title: "2. Microphone (100% On-Device Voice)",
            subtitle: "Captured natively by Dovo Live Desktop for Push-to-Talk & Hands-Free commands.",
            badge: micBadge, detail: micDetail, buttons: [micActionBtn, micSettingsBtn]
        )

        srActionBtn.target = self; srActionBtn.action = #selector(reqSr)
        srVerifyBtn.target = self; srVerifyBtn.action = #selector(verifySr)
        srSettingsBtn.target = self; srSettingsBtn.action = #selector(openSr)
        addCard(
            y: 58,
            title: "3. Screen Recording (Vision OCR & Visual Grounding)",
            subtitle: "Reads screen text locally when Accessibility labels are missing. macOS may ask to Quit & Reopen.",
            badge: srBadge, detail: srDetail, buttons: [srActionBtn, srVerifyBtn, srSettingsBtn]
        )

        let pathLbl = NSTextField(labelWithString: Bundle.main.bundlePath)
        pathLbl.font = NSFont.monospacedSystemFont(ofSize: 10.5, weight: .regular)
        pathLbl.textColor = .tertiaryLabelColor
        pathLbl.lineBreakMode = .byTruncatingMiddle
        pathLbl.frame = CGRect(x: 24, y: 20, width: 250, height: 16)
        effect.addSubview(pathLbl)

        let revealBtn = NSButton(title: "Show in Finder", target: self, action: #selector(revealApp))
        revealBtn.bezelStyle = .rounded
        revealBtn.frame = CGRect(x: 284, y: 14, width: 120, height: 26)
        effect.addSubview(revealBtn)

        let contBtn = NSButton(title: "Continue", target: self, action: #selector(continueClicked))
        contBtn.bezelStyle = .rounded
        contBtn.keyEquivalent = "\r"
        contBtn.frame = CGRect(x: 414, y: 14, width: 144, height: 26)
        effect.addSubview(contBtn)
    }

    func show() {
        refresh()
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    func refresh() {
        let (_, p) = perms.snapshot()
        let axState = (p["accessibility"] as? [String: Any])?["state"] as? String ?? "denied"
        let micState = (p["microphone"] as? [String: Any])?["state"] as? String ?? "unknown"
        let srState = (p["screenRecording"] as? [String: Any])?["state"] as? String ?? "denied"
        let srHealth = (p["screenRecording"] as? [String: Any])?["health"] as? String ?? "untested"

        if axState == "granted" {
            styleBadge(axBadge, text: "GRANTED", color: .systemGreen)
            axActionBtn.isEnabled = false
        } else {
            styleBadge(axBadge, text: "NEEDS ACCESS", color: .systemOrange)
            axActionBtn.isEnabled = true
        }

        switch micState {
        case "granted":
            styleBadge(micBadge, text: "GRANTED", color: .systemGreen)
            micActionBtn.isEnabled = false
        case "notRequested":
            styleBadge(micBadge, text: "NOT REQUESTED", color: .systemCyan)
            micActionBtn.isEnabled = true
        case "denied", "restricted":
            styleBadge(micBadge, text: micState.uppercased(), color: .systemRed)
            micActionBtn.isEnabled = false
        default:
            styleBadge(micBadge, text: "UNKNOWN", color: .systemOrange)
            micActionBtn.isEnabled = true
        }

        if srState == "granted" && srHealth == "working" {
            styleBadge(srBadge, text: "VERIFIED", color: .systemGreen)
            srActionBtn.title = "Request Access"
            srActionBtn.isEnabled = false
        } else if srHealth == "restartRequired" {
            styleBadge(srBadge, text: "RESTART NEEDED", color: .systemOrange)
            srActionBtn.title = "Restart App"
            srActionBtn.isEnabled = true
        } else if srState == "granted" {
            styleBadge(srBadge, text: "GRANTED · UNVERIFIED", color: .systemCyan)
            srActionBtn.title = "Request Access"
            srActionBtn.isEnabled = false
        } else {
            styleBadge(srBadge, text: "NEEDS ACCESS", color: .systemOrange)
            srActionBtn.title = "Request Access"
            srActionBtn.isEnabled = true
        }
    }

    @objc private func reqAx() { perms.requestPermission(kind: "accessibility") { _ in DispatchQueue.main.async { self.refresh() } } }
    @objc private func openAx() { perms.openSettings(kind: "accessibility") }
    @objc private func reqMic() { perms.requestPermission(kind: "microphone") { _ in DispatchQueue.main.async { self.refresh() } } }
    @objc private func openMic() { perms.openSettings(kind: "microphone") }
    @objc private func reqSr() {
        let (_, p) = perms.snapshot()
        let srHealth = (p["screenRecording"] as? [String: Any])?["health"] as? String ?? "untested"
        if srHealth == "restartRequired" {
            onRestartApp()
            return
        }
        perms.requestPermission(kind: "screenRecording") { _ in DispatchQueue.main.async { self.refresh() } }
    }
    @objc private func verifySr() {
        srVerifyBtn.isEnabled = false
        srDetail.stringValue = "Verifying live ScreenCaptureKit frame…"
        onVerifyKind("screenRecording") { [weak self] ok, detail in
            DispatchQueue.main.async {
                self?.srVerifyBtn.isEnabled = true
                self?.srDetail.stringValue = ok ? "Live screen capture verified cleanly." : detail
                self?.refresh()
            }
        }
    }
    @objc private func openSr() { perms.openSettings(kind: "screenRecording") }
    @objc private func revealApp() { perms.revealAppInFinder() }
    @objc private func continueClicked() {
        window?.orderOut(nil)
        onContinueTyping()
    }
}

// MARK: - Compact Frosted/Liquid-Glass HUD Pill (Unified Presentation + Activity State Machine, 60fps vDSP)

enum HudPresentation: Equatable {
    case compact
    case commandInput
    case confirmation(confirmId: String, turnId: String, risk: String, summary: String)
}

final class WaveformView: NSView {
    var activity: String = "ready"
    var bars: [CGFloat] = Array(repeating: 0.08, count: 16)
    var pulsePhase: CGFloat = 0

    override var isOpaque: Bool { false }

    func accentColor() -> NSColor {
        switch activity {
        case "listening":    return NSColor(calibratedRed: 0.14, green: 0.86, blue: 1.00, alpha: 1.0)
        case "transcribing",
             "routing",
             "booting":      return NSColor(calibratedRed: 0.68, green: 0.48, blue: 1.00, alpha: 1.0)
        case "executing",
             "done":         return NSColor(calibratedRed: 0.18, green: 0.92, blue: 0.58, alpha: 1.0)
        case "confirm":      return NSColor(calibratedRed: 1.00, green: 0.28, blue: 0.36, alpha: 1.0)
        case "escalate",
             "failed",
             "disconnected": return NSColor(calibratedRed: 1.00, green: 0.72, blue: 0.20, alpha: 1.0)
        default:             return NSColor(calibratedRed: 0.54, green: 0.62, blue: 0.74, alpha: 0.92)
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        let accent = accentColor()
        let count = bars.count
        let barW: CGFloat = 2.8
        let gap: CGFloat = 2.2
        let totalW = CGFloat(count) * barW + CGFloat(count - 1) * gap
        let startX = (bounds.width - totalW) / 2.0
        let midY = bounds.midY
        let maxH = bounds.height - 6.0

        for i in 0..<count {
            let amp: CGFloat
            if activity == "listening" {
                amp = max(0.14, min(1.0, bars[i]))
            } else if activity == "transcribing" || activity == "routing" || activity == "booting" {
                amp = 0.22 + 0.35 * abs(sin(pulsePhase * 1.4 + CGFloat(i) * 0.42))
            } else if activity == "executing" {
                amp = 0.30 + 0.24 * abs(sin(pulsePhase * 2.0 + CGFloat(i) * 0.3))
            } else if activity == "confirm" {
                amp = 0.34 + 0.22 * abs(sin(pulsePhase * 2.2 + CGFloat(i) * 0.5))
            } else {
                amp = 0.14
            }
            let h = max(3.5, amp * maxH)
            let rect = CGRect(x: startX + CGFloat(i) * (barW + gap), y: midY - h / 2.0, width: barW, height: h)
            let p = NSBezierPath(roundedRect: rect, xRadius: 1.4, yRadius: 1.4)
            accent.withAlphaComponent((activity == "ready" || activity == "done") ? 0.55 : 0.96).setFill()
            p.fill()
        }
    }
}

final class SkydivePanel: NSPanel {
    var allowsKeyFocus: Bool = false
    override var canBecomeKey: Bool { allowsKeyFocus }
    override var canBecomeMain: Bool { false }
}

final class DraggableGlassHost: NSView {
    var onDragDelta: ((CGFloat, CGFloat) -> Void)?
    var onDoubleClick: (() -> Void)?
    private var lastMouseLoc: NSPoint? = nil

    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 {
            onDoubleClick?()
            return
        }
        lastMouseLoc = NSEvent.mouseLocation
    }

    override func mouseDragged(with event: NSEvent) {
        guard let prev = lastMouseLoc else { return }
        let now = NSEvent.mouseLocation
        lastMouseLoc = now
        onDragDelta?(now.x - prev.x, now.y - prev.y)
    }

    override func mouseUp(with event: NSEvent) {
        lastMouseLoc = nil
    }
}

final class GlassHudController: NSObject, NSTextFieldDelegate {
    let panel: SkydivePanel
    private let hostView: DraggableGlassHost
    private let backdropView: NSView
    private let waveform = WaveformView()
    private let micBtn = NSButton(title: "", target: nil, action: nil)
    private let titleLabel = NSTextField(labelWithString: "Dovo Live Desktop")
    private let subLabel = NSTextField(labelWithString: "Hold Right ⌥ or click mic · ⌥Space type · ⌥X targets")
    private let undoBtn = NSButton(title: "Undo", target: nil, action: nil)
    private let setupBtn = NSButton(title: "Setup", target: nil, action: nil)
    private let xrayBtn = NSButton(title: "#", target: nil, action: nil)
    private let typeBtn = NSButton(title: "⌘", target: nil, action: nil)

    private let confirmRow = NSView()
    private let confirmBtn = NSButton(title: "Confirm", target: nil, action: nil)
    private let cancelBtn = NSButton(title: "Cancel (Esc)", target: nil, action: nil)
    private let commandInput = NSTextField()

    private(set) var presentation: HudPresentation = .compact
    private(set) var activity: String = "booting"
    private(set) var currentDisplayId: UInt32 = CGMainDisplayID()
    private var activeUndoToken: String? = nil
    private var needsPermissionSetup: Bool = false
    private var isRecordingClick: Bool = false
    private var previousFrontApp: NSRunningApplication? = nil
    private var savedDraft: String = ""
    private var commandHistory: [String] = []
    private var historyCursor: Int = 0
    private var historyDraftBeforeNav: String = ""
    private var customRelativePosByDisplay: [String: CGPoint] = [:]

    var onMicClicked: (() -> Void)?
    var onXRayClicked: ((UInt32) -> Void)?
    var onSetupClicked: (() -> Void)?
    var onUndoClicked: ((String) -> Void)?
    var onSubmitText: ((String, UInt32, pid_t?) -> Void)?
    var onConfirmDecision: ((String, String, Bool, String) -> Void)?

    override init() {
        let initialRect = CGRect(x: 400, y: 40, width: 420, height: 58)
        panel = SkydivePanel(
            contentRect: initialRect,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = true
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        panel.hidesOnDeactivate = false

        hostView = DraggableGlassHost(frame: CGRect(origin: .zero, size: initialRect.size))
        hostView.wantsLayer = true
        hostView.layer?.cornerRadius = 20
        hostView.layer?.masksToBounds = true
        hostView.layer?.borderWidth = 1.3
        hostView.layer?.borderColor = NSColor(calibratedRed: 0.45, green: 0.55, blue: 0.70, alpha: 0.60).cgColor

        // Native Liquid Glass on macOS 26+ with NSVisualEffectView fallback on macOS 14-15
        if #available(macOS 26.0, *) {
            let glass = NSGlassEffectView(frame: hostView.bounds)
            glass.autoresizingMask = [.width, .height]
            glass.cornerRadius = 20
            backdropView = glass
        } else {
            let vfx = NSVisualEffectView(frame: hostView.bounds)
            vfx.autoresizingMask = [.width, .height]
            vfx.material = .hudWindow
            vfx.blendingMode = .behindWindow
            vfx.state = .active
            backdropView = vfx
        }
        hostView.addSubview(backdropView)
        panel.contentView = hostView

        super.init()

        loadSavedPositions()

        hostView.onDragDelta = { [weak self] dx, dy in
            guard let self else { return }
            var f = self.panel.frame
            f.origin.x += dx
            f.origin.y += dy
            self.panel.setFrameOrigin(f.origin)
            let scr = NSScreen.screens.first(where: { $0.frame.contains(CGPoint(x: f.midX, y: f.midY)) }) ?? cursorScreen()
            let did = screenDisplayID(scr)
            self.currentDisplayId = did
            let vis = scr.visibleFrame
            let rx = max(0, min(1, (f.origin.x - vis.minX) / max(1, vis.width - f.width)))
            let ry = max(0, min(1, (f.origin.y - vis.minY) / max(1, vis.height - f.height)))
            self.customRelativePosByDisplay["\(did)"] = CGPoint(x: rx, y: ry)
            self.savePositions()
        }
        hostView.onDoubleClick = { [weak self] in
            guard let self else { return }
            self.customRelativePosByDisplay.removeValue(forKey: "\(self.currentDisplayId)")
            self.savePositions()
            if let scr = screenForDisplayID(self.currentDisplayId) {
                self.applyFrame(on: scr, animated: true)
            }
        }

        if let sym = NSImage(systemSymbolName: "mic.fill", accessibilityDescription: "Speak") {
            micBtn.image = sym
        } else {
            micBtn.title = "●"
        }
        micBtn.bezelStyle = .inline
        micBtn.toolTip = "Click to speak / Stop (or hold Right ⌥)"
        micBtn.target = self
        micBtn.action = #selector(onMicTap)

        titleLabel.font = NSFont.systemFont(ofSize: 13.5, weight: .semibold)
        titleLabel.textColor = .white
        titleLabel.lineBreakMode = .byTruncatingTail

        subLabel.font = NSFont.monospacedSystemFont(ofSize: 10.5, weight: .medium)
        subLabel.textColor = NSColor(calibratedWhite: 0.80, alpha: 0.90)
        subLabel.lineBreakMode = .byTruncatingTail

        undoBtn.bezelStyle = .inline
        undoBtn.font = NSFont.systemFont(ofSize: 11, weight: .semibold)
        undoBtn.contentTintColor = NSColor(calibratedRed: 0.25, green: 0.92, blue: 0.65, alpha: 1.0)
        undoBtn.isHidden = true
        undoBtn.target = self
        undoBtn.action = #selector(onUndoTap)

        setupBtn.bezelStyle = .inline
        setupBtn.font = NSFont.systemFont(ofSize: 11, weight: .bold)
        setupBtn.contentTintColor = NSColor(calibratedRed: 1.0, green: 0.74, blue: 0.24, alpha: 1.0)
        setupBtn.isHidden = true
        setupBtn.target = self
        setupBtn.action = #selector(onSetupTap)

        xrayBtn.bezelStyle = .inline
        xrayBtn.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .bold)
        xrayBtn.toolTip = "X-Ray Target Numbers (⌥X)"
        xrayBtn.target = self
        xrayBtn.action = #selector(onXRayTap)

        typeBtn.bezelStyle = .inline
        typeBtn.font = NSFont.systemFont(ofSize: 12, weight: .semibold)
        typeBtn.toolTip = "Type Command (⌥Space)"
        typeBtn.target = self
        typeBtn.action = #selector(onTypeTap)

        confirmBtn.bezelStyle = .rounded
        confirmBtn.contentTintColor = NSColor(calibratedRed: 1.0, green: 0.35, blue: 0.40, alpha: 1.0)
        confirmBtn.target = self
        confirmBtn.action = #selector(onApproveTap)

        cancelBtn.bezelStyle = .rounded
        cancelBtn.target = self
        cancelBtn.action = #selector(onCancelTap)

        confirmRow.addSubview(confirmBtn)
        confirmRow.addSubview(cancelBtn)
        confirmRow.isHidden = true

        commandInput.placeholderString = "Type a command in any European language… (↑/↓ history, Enter run, Esc close)"
        commandInput.font = NSFont.systemFont(ofSize: 13.0, weight: .regular)
        commandInput.textColor = .white
        commandInput.backgroundColor = NSColor(calibratedWhite: 0.08, alpha: 0.78)
        commandInput.isBezeled = true
        commandInput.bezelStyle = .roundedBezel
        commandInput.focusRingType = .none
        commandInput.delegate = self
        commandInput.isHidden = true

        for v: NSView in [micBtn, waveform, titleLabel, subLabel, undoBtn, setupBtn, xrayBtn, typeBtn, confirmRow, commandInput] {
            hostView.addSubview(v)
        }

        currentDisplayId = screenDisplayID(cursorScreen())
        applyFrame(on: cursorScreen(), animated: false)
        panel.orderFrontRegardless()
    }

    private func loadSavedPositions() {
        if let raw = UserDefaults.standard.dictionary(forKey: "dovo.hud.relpos") as? [String: [Double]] {
            for (k, arr) in raw where arr.count == 2 {
                customRelativePosByDisplay[k] = CGPoint(x: arr[0], y: arr[1])
            }
        }
    }

    private func savePositions() {
        var out: [String: [Double]] = [:]
        for (k, pt) in customRelativePosByDisplay {
            out[k] = [Double(pt.x), Double(pt.y)]
        }
        UserDefaults.standard.set(out, forKey: "dovo.hud.relpos")
    }

    func recenterOnCursorScreen() {
        let scr = cursorScreen()
        currentDisplayId = screenDisplayID(scr)
        customRelativePosByDisplay.removeValue(forKey: "\(currentDisplayId)")
        savePositions()
        applyFrame(on: scr, animated: true)
    }

    func setNeedsSetup(_ needed: Bool) {
        needsPermissionSetup = needed
        setupBtn.isHidden = !needed
        layoutSubviews()
    }

    func setXRayActive(_ active: Bool) {
        xrayBtn.contentTintColor = active ? NSColor(calibratedRed: 0.14, green: 0.92, blue: 1.0, alpha: 1.0) : nil
    }

    func setVisible(_ visible: Bool) {
        if visible {
            panel.orderFrontRegardless()
        } else {
            panel.orderOut(nil)
        }
    }

    func updateLiveWaveform(bars: [Float]) {
        guard bars.count == 16 else { return }
        waveform.bars = bars.map { CGFloat($0) }
        if activity == "listening" {
            waveform.needsDisplay = true
        }
    }

    func tickAnimationIfActive() -> Bool {
        let animStates: Set<String> = ["booting", "transcribing", "routing", "executing", "confirm"]
        guard animStates.contains(activity) else { return false }
        waveform.pulsePhase += 0.10
        waveform.needsDisplay = true
        return true
    }

    /// Updates HUD activity & text WITHOUT ever dismissing commandInput or confirmation or jumping displays!
    func updateStatus(activity: String, title: String?, subtitle: String?, undoToken: String? = nil) {
        self.activity = activity
        if case .confirmation = presentation {
            waveform.activity = "confirm"
        } else {
            waveform.activity = activity
        }

        let listening = (activity == "listening")
        isRecordingClick = listening
        micBtn.contentTintColor = listening ? NSColor(calibratedRed: 1.0, green: 0.28, blue: 0.36, alpha: 1.0) : nil

        if let t = title { titleLabel.stringValue = t }
        if let s = subtitle { subLabel.stringValue = s }
        activeUndoToken = undoToken
        undoBtn.isHidden = (undoToken == nil || undoToken!.isEmpty)

        let border = waveform.accentColor()
        let emphasis = (activity == "listening" || activity == "confirm" || activity == "failed")
        hostView.layer?.borderColor = border.withAlphaComponent(emphasis ? 0.92 : 0.62).cgColor
        hostView.layer?.borderWidth = emphasis ? 2.0 : 1.3

        if let scr = screenForDisplayID(currentDisplayId) {
            applyFrame(on: scr, animated: true)
        }
        waveform.needsDisplay = true
    }

    func showConfirmation(confirmId: String, turnId: String, risk: String, summary: String, subtitle: String) {
        if case .commandInput = presentation {
            savedDraft = commandInput.stringValue
            restorePreviousAppFocus()
        }
        presentation = .confirmation(confirmId: confirmId, turnId: turnId, risk: risk, summary: summary)
        panel.allowsKeyFocus = false
        commandInput.isHidden = true
        confirmRow.isHidden = false
        titleLabel.stringValue = "Confirm [\(risk.uppercased())]: \(summary)"
        subLabel.stringValue = subtitle
        waveform.activity = "confirm"
        hostView.layer?.borderColor = NSColor(calibratedRed: 1.0, green: 0.28, blue: 0.36, alpha: 0.96).cgColor
        hostView.layer?.borderWidth = 2.2
        if let scr = screenForDisplayID(currentDisplayId) {
            applyFrame(on: scr, animated: true)
        }
    }

    func clearConfirmation() {
        guard case .confirmation = presentation else { return }
        presentation = .compact
        confirmRow.isHidden = true
        waveform.activity = activity
        if let scr = screenForDisplayID(currentDisplayId) {
            applyFrame(on: scr, animated: true)
        }
    }

    func showCommandInput() {
        let myPid = ProcessInfo.processInfo.processIdentifier
        if let front = NSWorkspace.shared.frontmostApplication, front.processIdentifier != myPid {
            previousFrontApp = front
        }
        presentation = .commandInput
        confirmRow.isHidden = true
        commandInput.isHidden = false
        commandInput.stringValue = savedDraft
        historyCursor = commandHistory.count
        historyDraftBeforeNav = savedDraft
        if let scr = screenForDisplayID(currentDisplayId) {
            applyFrame(on: scr, animated: true)
        }
        panel.allowsKeyFocus = true
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        panel.makeFirstResponder(commandInput)
    }

    func hideCommandInput(clearDraft: Bool, restoreFocus: Bool) {
        if clearDraft {
            savedDraft = ""
            commandInput.stringValue = ""
        } else {
            savedDraft = commandInput.stringValue
        }
        presentation = .compact
        commandInput.isHidden = true
        panel.allowsKeyFocus = false
        if let scr = screenForDisplayID(currentDisplayId) {
            applyFrame(on: scr, animated: true)
        }
        if restoreFocus {
            restorePreviousAppFocus()
        }
    }

    private func restorePreviousAppFocus() {
        if let prev = previousFrontApp, !prev.isTerminated {
            prev.activate(options: [])
        }
        previousFrontApp = nil
    }

    func handleEscapeKey() -> Bool {
        switch presentation {
        case .commandInput:
            hideCommandInput(clearDraft: false, restoreFocus: true)
            return true
        case .confirmation(let cid, let tid, _, _):
            clearConfirmation()
            onConfirmDecision?(tid, cid, false, "keyboard")
            return true
        case .compact:
            return false
        }
    }

    private func desiredSize(for screen: NSScreen) -> CGSize {
        let maxW = screen.visibleFrame.width - 40
        switch presentation {
        case .commandInput, .confirmation:
            return CGSize(width: min(maxW, 560), height: 104)
        case .compact:
            let compactIdle = (activity == "ready" && activeUndoToken == nil && !needsPermissionSetup)
            return CGSize(width: min(maxW, compactIdle ? 400 : 520), height: 58)
        }
    }

    func applyFrame(on screen: NSScreen, animated: Bool) {
        let did = screenDisplayID(screen)
        currentDisplayId = did
        let vis = screen.visibleFrame
        let sz = desiredSize(for: screen)
        let x: CGFloat
        let y: CGFloat
        if let rel = customRelativePosByDisplay["\(did)"] {
            x = vis.minX + rel.x * max(0, vis.width - sz.width)
            y = vis.minY + rel.y * max(0, vis.height - sz.height)
        } else {
            x = vis.origin.x + (vis.width - sz.width) / 2.0
            y = vis.origin.y + 20.0
        }
        let target = CGRect(x: round(x), y: round(y), width: round(sz.width), height: round(sz.height))
        if abs(panel.frame.width - target.width) < 1 && abs(panel.frame.height - target.height) < 1
            && abs(panel.frame.origin.x - target.origin.x) < 1 && abs(panel.frame.origin.y - target.origin.y) < 1 {
            layoutSubviews()
            return
        }
        if animated && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.14
                ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
                panel.animator().setFrame(target, display: true)
            }
        } else {
            panel.setFrame(target, display: true)
        }
        hostView.frame = CGRect(origin: .zero, size: target.size)
        layoutSubviews()
    }

    private func layoutSubviews() {
        let w = hostView.bounds.width
        let h = hostView.bounds.height
        let topY = h - 58

        micBtn.frame = CGRect(x: 12, y: topY + 17, width: 26, height: 24)
        waveform.frame = CGRect(x: 42, y: topY + 14, width: 82, height: 30)

        var rightEdge = w - 12
        typeBtn.frame = CGRect(x: rightEdge - 26, y: topY + 17, width: 26, height: 24)
        rightEdge -= 30
        xrayBtn.frame = CGRect(x: rightEdge - 26, y: topY + 17, width: 26, height: 24)
        rightEdge -= 30

        if !setupBtn.isHidden {
            setupBtn.frame = CGRect(x: rightEdge - 50, y: topY + 17, width: 50, height: 24)
            rightEdge -= 54
        }
        if !undoBtn.isHidden {
            undoBtn.frame = CGRect(x: rightEdge - 48, y: topY + 17, width: 48, height: 24)
            rightEdge -= 52
        }

        let textX: CGFloat = 132
        let textW = max(100, rightEdge - textX - 6)
        titleLabel.frame = CGRect(x: textX, y: topY + 30, width: textW, height: 19)
        subLabel.frame = CGRect(x: textX, y: topY + 11, width: textW, height: 15)

        confirmRow.frame = CGRect(x: 14, y: 10, width: w - 28, height: 32)
        cancelBtn.frame = CGRect(x: confirmRow.bounds.width - 114, y: 2, width: 112, height: 28)
        confirmBtn.frame = CGRect(x: confirmRow.bounds.width - 224, y: 2, width: 104, height: 28)

        commandInput.frame = CGRect(x: 16, y: 12, width: w - 32, height: 28)
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertNewline(_:)) {
            let txt = commandInput.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if !txt.isEmpty && commandHistory.last != txt {
                commandHistory.append(txt)
                if commandHistory.count > 40 { commandHistory.removeFirst() }
            }
            let did = currentDisplayId
            let targetPid = previousFrontApp?.processIdentifier
            hideCommandInput(clearDraft: true, restoreFocus: true)
            if !txt.isEmpty {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.045) { [weak self] in
                    self?.onSubmitText?(txt, did, targetPid)
                }
            }
            return true
        }
        if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            hideCommandInput(clearDraft: false, restoreFocus: true)
            return true
        }
        if commandSelector == #selector(NSResponder.moveUp(_:)) {
            if !commandHistory.isEmpty {
                if historyCursor == commandHistory.count {
                    historyDraftBeforeNav = commandInput.stringValue
                }
                historyCursor = max(0, historyCursor - 1)
                commandInput.stringValue = commandHistory[historyCursor]
            }
            return true
        }
        if commandSelector == #selector(NSResponder.moveDown(_:)) {
            if !commandHistory.isEmpty {
                historyCursor = min(commandHistory.count, historyCursor + 1)
                commandInput.stringValue = (historyCursor < commandHistory.count) ? commandHistory[historyCursor] : historyDraftBeforeNav
            }
            return true
        }
        return false
    }

    @objc private func onMicTap() { onMicClicked?() }
    @objc private func onXRayTap() { onXRayClicked?(currentDisplayId) }
    @objc private func onSetupTap() { onSetupClicked?() }
    @objc private func onUndoTap() {
        if let tok = activeUndoToken {
            activeUndoToken = nil
            undoBtn.isHidden = true
            layoutSubviews()
            onUndoClicked?(tok)
        }
    }
    @objc private func onTypeTap() {
        if case .commandInput = presentation {
            hideCommandInput(clearDraft: false, restoreFocus: true)
        } else {
            showCommandInput()
        }
    }
    @objc private func onApproveTap() {
        if case .confirmation(let cid, let tid, _, _) = presentation {
            clearConfirmation()
            onConfirmDecision?(tid, cid, true, "button")
        }
    }
    @objc private func onCancelTap() {
        if case .confirmation(let cid, let tid, _, _) = presentation {
            clearConfirmation()
            onConfirmDecision?(tid, cid, false, "button")
        }
    }
}

// MARK: - Dedicated-Thread CGEventTap Hotkey Engine (Physical Right Option State Machine)

private let kDeviceRightAltMask: UInt64 = 0x00000040 // NX_DEVICERALTKEYMASK

private func skydiveDedicatedTapCallback(
    proxy: CGEventTapProxy,
    type: CGEventType,
    event: CGEvent,
    refcon: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
    guard let refcon else { return Unmanaged.passUnretained(event) }
    let engine = Unmanaged<HotkeyEngine>.fromOpaque(refcon).takeUnretainedValue()
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
        engine.handleTapDisabled()
        return Unmanaged.passUnretained(event)
    }
    // Never re-process our own synthetic CGEvents!
    if event.getIntegerValueField(.eventSourceUserData) == kSkydiveSyntheticMagic {
        return Unmanaged.passUnretained(event)
    }
    let swallow = engine.processEvent(type: type, event: event)
    return swallow ? nil : Unmanaged.passUnretained(event)
}

final class HotkeyEngine {
    private let lock = NSLock()
    private var tapThread: Thread? = nil
    private var tapRunLoop: CFRunLoop? = nil
    private var eventTap: CFMachPort? = nil
    private var runLoopSource: CFRunLoopSource? = nil

    // Right Option physical state machine (180ms arming prevents chord/double-tap misfires!)
    private var rightOptPhysicalDown = false
    private var rightOptArmedAtMs: Double = 0
    private var rightOptListeningActive = false
    private var rightOptChordCancelled = false
    private var lastShortTapReleaseMs: Double = 0
    private var armWorkItem: DispatchWorkItem? = nil

    var onPttActivated: ((UInt32) -> Void)?
    var onPttReleased: (() -> Void)?
    var onPttCancelled: ((String) -> Void)?
    var onDoubleTapRightOption: (() -> Void)?
    var onToggleCommandBar: (() -> Void)?
    var onToggleXRay: ((UInt32) -> Void)?
    var onEscapePressed: (() -> Bool)?
    var onTapStateChanged: ((String) -> Void)?

    var isTapActive: Bool {
        lock.lock()
        defer { lock.unlock() }
        return eventTap != nil
    }

    func startIfTrusted() -> Bool {
        guard AXIsProcessTrusted() else {
            onTapStateChanged?("inactive")
            return false
        }
        lock.lock()
        if eventTap != nil {
            lock.unlock()
            return true
        }
        lock.unlock()

        let readySem = DispatchSemaphore(value: 0)
        var created = false

        let thread = Thread { [weak self] in
            guard let self else {
                readySem.signal()
                return
            }
            let mask: CGEventMask = (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.flagsChanged.rawValue)
            let refcon = Unmanaged.passUnretained(self).toOpaque()
            guard let tap = CGEvent.tapCreate(
                tap: .cgSessionEventTap,
                place: .headInsertEventTap,
                options: .defaultTap,
                eventsOfInterest: mask,
                callback: skydiveDedicatedTapCallback,
                userInfo: refcon
            ) else {
                self.onTapStateChanged?("failed")
                readySem.signal()
                return
            }
            let src = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
            let rl = CFRunLoopGetCurrent()
            CFRunLoopAddSource(rl, src, .commonModes)
            CGEvent.tapEnable(tap: tap, enable: true)

            self.lock.lock()
            self.eventTap = tap
            self.runLoopSource = src
            self.tapRunLoop = rl
            self.lock.unlock()

            created = true
            self.onTapStateChanged?("active")
            readySem.signal()
            CFRunLoopRun()
        }
        thread.name = "dev.dovo.skydive.eventtap"
        thread.qualityOfService = .userInteractive
        tapThread = thread
        thread.start()
        _ = readySem.wait(timeout: .now() + 1.0)
        return created
    }

    func stop() {
        resetPhysicalState(reason: "disconnected")
        lock.lock()
        let tap = eventTap
        let rl = tapRunLoop
        eventTap = nil
        runLoopSource = nil
        tapRunLoop = nil
        lock.unlock()
        if let t = tap {
            CGEvent.tapEnable(tap: t, enable: false)
            CFMachPortInvalidate(t)
        }
        if let r = rl {
            CFRunLoopStop(r)
        }
        onTapStateChanged?("inactive")
    }

    func handleTapDisabled() {
        resetPhysicalState(reason: "deviceLost")
        lock.lock()
        let tap = eventTap
        lock.unlock()
        if let t = tap {
            CGEvent.tapEnable(tap: t, enable: true)
        }
    }

    func resetPhysicalState(reason: String) {
        lock.lock()
        let wasListening = rightOptListeningActive
        rightOptPhysicalDown = false
        rightOptListeningActive = false
        rightOptChordCancelled = false
        armWorkItem?.cancel()
        armWorkItem = nil
        lock.unlock()
        if wasListening {
            DispatchQueue.main.async { [weak self] in
                self?.onPttCancelled?(reason)
            }
        }
    }

    func processEvent(type: CGEventType, event: CGEvent) -> Bool {
        let keyCode = Int(event.getIntegerValueField(.keyboardEventKeycode))
        let rawFlags = event.flags.rawValue
        let flags = event.flags
        let isRepeat = (event.getIntegerValueField(.keyboardEventAutorepeat) != 0)
        let rightAltBit = (rawFlags & kDeviceRightAltMask) != 0
        let otherMods = flags.contains(.maskCommand) || flags.contains(.maskControl) || flags.contains(.maskShift)

        if type == .flagsChanged {
            if keyCode == 61 || rightOptPhysicalDown {
                handleRightOptionTransition(isPhysicallyDown: rightAltBit && !otherMods)
            }
            return false
        }

        if type == .keyDown {
            // Any key pressed while Right Option is armed cancels PTT cleanly (preserves chords like ⌥Space / ⌥X!)
            lock.lock()
            let wasArmedNotListening = (rightOptPhysicalDown && !rightOptListeningActive)
            if wasArmedNotListening {
                rightOptChordCancelled = true
                armWorkItem?.cancel()
                armWorkItem = nil
            }
            lock.unlock()

            let onlyOpt = flags.contains(.maskAlternate) && !otherMods
            if keyCode == 49 && onlyOpt {
                if !isRepeat {
                    DispatchQueue.main.async { [weak self] in self?.onToggleCommandBar?() }
                }
                return true
            }
            if keyCode == 7 && onlyOpt {
                if !isRepeat {
                    DispatchQueue.main.async { [weak self] in
                        self?.onToggleXRay?(screenDisplayID(cursorScreen()))
                    }
                }
                return true
            }
            if keyCode == 53 && !isRepeat {
                var handled = false
                if Thread.isMainThread {
                    handled = onEscapePressed?() ?? false
                } else {
                    DispatchQueue.main.sync {
                        handled = self.onEscapePressed?() ?? false
                    }
                }
                return handled
            }
        }
        return false
    }

    private func handleRightOptionTransition(isPhysicallyDown: Bool) {
        let now = monotonicMs()
        lock.lock()
        if isPhysicallyDown && !rightOptPhysicalDown {
            rightOptPhysicalDown = true
            rightOptArmedAtMs = now
            rightOptListeningActive = false
            rightOptChordCancelled = false
            armWorkItem?.cancel()
            let item = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.lock.lock()
                guard self.rightOptPhysicalDown && !self.rightOptChordCancelled && !self.rightOptListeningActive else {
                    self.lock.unlock()
                    return
                }
                self.rightOptListeningActive = true
                self.lock.unlock()
                DispatchQueue.main.async {
                    self.onPttActivated?(screenDisplayID(cursorScreen()))
                }
            }
            armWorkItem = item
            lock.unlock()
            DispatchQueue.global(qos: .userInteractive).asyncAfter(deadline: .now() + 0.18, execute: item)
            return
        }

        if !isPhysicallyDown && rightOptPhysicalDown {
            let heldMs = now - rightOptArmedAtMs
            let wasListening = rightOptListeningActive
            let wasChord = rightOptChordCancelled
            let prevTapMs = lastShortTapReleaseMs
            rightOptPhysicalDown = false
            rightOptListeningActive = false
            rightOptChordCancelled = false
            armWorkItem?.cancel()
            armWorkItem = nil

            if !wasListening && !wasChord && heldMs < 240 {
                if (now - prevTapMs) < 420 {
                    lastShortTapReleaseMs = 0
                    lock.unlock()
                    DispatchQueue.main.async { [weak self] in self?.onDoubleTapRightOption?() }
                    return
                } else {
                    lastShortTapReleaseMs = now
                }
            }
            lock.unlock()
            if wasListening {
                DispatchQueue.main.async { [weak self] in self?.onPttReleased?() }
            }
            return
        }
        lock.unlock()
    }
}

// MARK: - Main Application Delegate

final class SkydiveAppDelegate: NSObject, NSApplicationDelegate {
    let sessionFilePath: String
    let showOnboardingOnLaunch: Bool

    var bridge: BridgeClient!
    let perms = PermissionManager()
    let audio = NativeAudioEngine()
    let axWorker = AxWorker()
    let captureEngine = CaptureEngine()
    var actionExecutor: ActionExecutor!
    let hotkeys = HotkeyEngine()

    var overlayWindows: [UInt32: NSWindow] = [:]
    var overlayViews: [UInt32: AnnotationCanvasView] = [:]
    var hudController: GlassHudController!
    var onboardingController: PermissionOnboardingWindowController!
    var statusItem: NSStatusItem!
    var statusMenu = NSMenu()
    var animTimer: Timer?
    var permPollTimer: Timer?

    private var hudVisible = true
    private var xrayActive = false
    private var voiceMode = "ptt"
    private var modelSummary = "Starting local stack…"
    private var recentActions: [(title: String, command: String)] = []
    private var devicesCache: [AudioInputDevice] = []
    private var launchTimeMs = monotonicMs()

    init(sessionFilePath: String, showOnboardingOnLaunch: Bool) {
        self.sessionFilePath = sessionFilePath
        self.showOnboardingOnLaunch = showOnboardingOnLaunch
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        actionExecutor = ActionExecutor(registry: axWorker.registry)
        bridge = BridgeClient(sessionFilePath: sessionFilePath)
        setupOverlays()
        hudController = GlassHudController()
        onboardingController = PermissionOnboardingWindowController(
            perms: perms,
            onVerifyKind: { [weak self] kind, done in
                self?.verifyPermission(kind: kind) { ok, detail in done(ok, detail) }
            },
            onRestartApp: { [weak self] in self?.relaunchSelf() },
            onContinueTyping: { [weak self] in self?.hudController.showCommandInput() }
        )

        wireCallbacks()
        setupStatusBar()
        _ = hotkeys.startIfTrusted()
        devicesCache = audio.enumerateInputDevices()
        refreshPermissionDrivenUI()
        rebuildMenu()

        NotificationCenter.default.addObserver(
            self, selector: #selector(onScreensChanged),
            name: NSApplication.didChangeScreenParametersNotification, object: nil
        )
        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(onSystemSleep),
            name: NSWorkspace.willSleepNotification, object: nil
        )

        // Adaptive 60 Hz animation timer — skips work completely when idle (0% idle redraw!)
        animTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
            guard let self else { return }
            _ = self.hudController.tickAnimationIfActive()
            for (_, v) in self.overlayViews {
                _ = v.tickAndCheckNeedsRedraw()
            }
        }

        // 1.5s live permission watcher (hot-upgrades CGEventTap as soon as Accessibility turns ON!)
        permPollTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in
            guard let self else { return }
            if AXIsProcessTrusted() && !self.hotkeys.isTapActive {
                _ = self.hotkeys.startIfTrusted()
            }
            if self.perms.notifyIfChanged() {
                DispatchQueue.main.async {
                    self.refreshPermissionDrivenUI()
                    self.onboardingController.refresh()
                    self.rebuildMenu()
                }
            }
        }

        if showOnboardingOnLaunch {
            onboardingController.show()
        }

        bridge.start()
    }

    private func wireCallbacks() {
        perms.onChanged = { [weak self] permDict, rev in
            self?.bridge.sendNotification("permissions.changed", params: ["revision": rev, "permissions": permDict])
        }

        audio.onMeterUpdate = { [weak self] _, bars in
            DispatchQueue.main.async {
                self?.hudController.updateLiveWaveform(bars: bars)
            }
        }
        audio.onHealthChanged = { [weak self] state, uid, dropped, rms, err in
            guard let self else { return }
            self.perms.setMicHealth(state)
            var p: [String: Any] = ["state": state, "deviceUid": uid, "droppedFrames": dropped, "rms": Double(rms)]
            if let e = err { p["error"] = e }
            self.bridge.sendNotification("audio.healthChanged", params: p)
        }
        audio.onDevicesChanged = { [weak self] devs, selUid in
            guard let self else { return }
            self.devicesCache = devs
            DispatchQueue.main.async { self.rebuildMenu() }
            self.bridge.sendNotification("audio.devicesChanged", params: [
                "revision": Int(monotonicMs()),
                "devices": devs.map { $0.toDict() },
                "selectedUid": selUid,
            ])
        }
        audio.onVoiceBegin = { [weak self] tid, src, did, devUid, preRoll in
            guard let self else { return }
            self.bridge.sendNotification("voice.begin", params: [
                "turnId": tid, "source": src, "displayId": did, "deviceUid": devUid, "preRollSamples": preRoll,
            ])
            DispatchQueue.main.async {
                self.playSound("Tink")
                let hint = (src == "ptt") ? "Release Right ⌥ to run · Esc cancels" : ((src == "click") ? "Click mic again to send · Esc cancels" : "Hands-Free listening…")
                self.hudController.updateStatus(activity: "listening", title: "Listening…", subtitle: hint)
                self.statusItem.button?.title = "● Rec"
            }
        }
        audio.onVoiceFrame = { [weak self] uBytes, seq, samples, flags in
            self?.bridge.sendAudioFrame(turnUuidBytes: uBytes, sequence: seq, samples: samples, flags: flags)
        }
        audio.onVoiceEnd = { [weak self] tid, lastSeq, sampleCount, reason in
            guard let self else { return }
            self.bridge.sendNotification("voice.end", params: [
                "turnId": tid, "lastSequence": Int(lastSeq), "sampleCount": sampleCount, "reason": reason,
            ])
            DispatchQueue.main.async {
                self.hudController.updateStatus(activity: "transcribing", title: "Transcribing…", subtitle: "Parakeet-Redux 25-EU")
                self.statusItem.button?.title = "◐ Live"
            }
        }
        audio.onVoiceCancel = { [weak self] tid, reason in
            guard let self else { return }
            self.bridge.sendNotification("voice.cancel", params: ["turnId": tid, "reason": reason])
            DispatchQueue.main.async {
                self.hudController.updateStatus(activity: "ready", title: "Dovo Live Desktop", subtitle: self.idleSubtitle())
                self.statusItem.button?.title = self.xrayActive ? "⊞ Live" : "◉ Live"
            }
        }

        hotkeys.onTapStateChanged = { [weak self] st in self?.perms.setEventTapState(st) }
        hotkeys.onPttActivated = { [weak self] did in
            guard let self else { return }
            if AVCaptureDevice.authorizationStatus(for: .audio) != .authorized {
                self.onboardingController.show()
                return
            }
            _ = self.audio.beginTurn(source: "ptt", displayId: did)
        }
        hotkeys.onPttReleased = { [weak self] in
            self?.audio.endTurn(reason: "released")
        }
        hotkeys.onPttCancelled = { [weak self] reason in
            self?.audio.cancelActiveTurn(reason: reason)
        }
        hotkeys.onDoubleTapRightOption = { [weak self] in
            guard let self else { return }
            let next = (self.voiceMode == "ptt") ? "handsfree" : "ptt"
            self.voiceMode = next
            _ = self.audio.configure(mode: next, deviceUid: nil, preRollMs: nil, active: next == "handsfree")
            self.bridge.sendNotification("mode.change", params: ["mode": next])
            self.playSound("Pop")
            self.hudController.updateStatus(activity: "ready", title: next == "handsfree" ? "Hands-Free Mode" : "Push-to-Talk Mode", subtitle: self.idleSubtitle())
            self.rebuildMenu()
        }
        hotkeys.onToggleCommandBar = { [weak self] in
            guard let self else { return }
            if case .commandInput = self.hudController.presentation {
                self.hudController.hideCommandInput(clearDraft: false, restoreFocus: true)
            } else {
                self.hudController.showCommandInput()
            }
        }
        hotkeys.onToggleXRay = { [weak self] did in
            self?.bridge.sendNotification("xray.toggle", params: ["displayId": did])
        }
        hotkeys.onEscapePressed = { [weak self] in
            guard let self else { return false }
            if self.audio.hasActiveTurn {
                self.audio.cancelActiveTurn(reason: "escape")
                self.bridge.sendNotification("command.cancel", params: ["reason": "escape"])
                return true
            }
            if self.hudController.handleEscapeKey() {
                return true
            }
            if self.xrayActive {
                self.clearOverlays(scope: "xray")
                return true
            }
            return false
        }

        hudController.onMicClicked = { [weak self] in
            guard let self else { return }
            if self.audio.hasActiveTurn {
                self.audio.endTurn(reason: "clicked")
            } else {
                if AVCaptureDevice.authorizationStatus(for: .audio) != .authorized {
                    self.onboardingController.show()
                    return
                }
                _ = self.audio.beginTurn(source: "click", displayId: self.hudController.currentDisplayId)
            }
        }
        hudController.onXRayClicked = { [weak self] did in
            self?.bridge.sendNotification("xray.toggle", params: ["displayId": did])
        }
        hudController.onSetupClicked = { [weak self] in
            self?.onboardingController.show()
        }
        hudController.onUndoClicked = { [weak self] tok in
            self?.bridge.sendNotification("undo.request", params: ["undoToken": tok])
        }
        hudController.onSubmitText = { [weak self] text, did, targetPid in
            guard let self else { return }
            var p: [String: Any] = ["turnId": UUID().uuidString, "text": text, "displayId": did]
            if let pid = targetPid { p["targetPid"] = pid }
            self.bridge.sendNotification("command.submit", params: p)
        }
        hudController.onConfirmDecision = { [weak self] tid, cid, approved, src in
            self?.bridge.sendNotification("confirmation.decide", params: [
                "turnId": tid, "confirmationId": cid, "approved": approved, "source": src,
            ])
        }

        bridge.onConnected = { [weak self] _, _ in
            guard let self else { return }
            let (rev, permDict) = self.perms.snapshot()
            let devs = self.audio.enumerateInputDevices()
            self.devicesCache = devs
            self.bridge.sendNotification("native.ready", params: [
                "revision": rev,
                "permissions": permDict,
                "displays": allDisplayInfos().map { $0.toDict() },
                "audio": [
                    "state": self.perms.microphoneAuthState() == "granted" ? "active" : "stopped",
                    "devices": devs.map { $0.toDict() },
                    "selectedUid": self.audio.selectedUid,
                    "mode": self.voiceMode,
                    "preRollMs": self.audio.preRollMs,
                ],
                "hotkeys": ["ptt": "rightOption", "commandBar": "opt+space", "xray": "opt+x"],
            ])
            DispatchQueue.main.async {
                self.hudController.updateStatus(activity: "ready", title: "Dovo Live Desktop", subtitle: self.idleSubtitle())
                self.rebuildMenu()
            }
        }

        bridge.onDisconnected = { [weak self] _ in
            guard let self else { return }
            // Stop recording & invalidate stale targets/captures immediately; preserve drafts & prefs!
            self.audio.cancelActiveTurn(reason: "disconnected")
            self.axWorker.registry.invalidate()
            self.captureEngine.cache.clear()
            DispatchQueue.main.async {
                self.hudController.clearConfirmation()
                self.clearOverlays(scope: "xray")
                self.hudController.updateStatus(activity: "disconnected", title: "Reconnecting to supervisor…", subtitle: "Waiting for Dovo Live Desktop engine")
                self.statusItem.button?.title = "◌ Live"
            }
        }

        bridge.onRequest = { [weak self] id, method, params in
            self?.handleRpcRequest(id: id, method: method, params: params)
        }
        bridge.onNotification = { [weak self] method, params in
            self?.handleRpcNotification(method: method, params: params)
        }
    }

    private func handleRpcRequest(id: String, method: String, params: [String: Any]) {
        switch method {
        case "session.ping":
            let seq = (params["sequence"] as? NSNumber)?.intValue ?? 0
            bridge.sendResult(id: id, result: ["sequence": seq, "uptimeMs": round(monotonicMs() - launchTimeMs)])

        case "session.sync":
            DispatchQueue.main.async {
                if let ms = params["modelState"] as? [String: Any], let sum = ms["summary"] as? String {
                    self.modelSummary = sum
                }
                if let prefs = params["preferences"] as? [String: Any], let vm = prefs["voiceMode"] as? String {
                    self.voiceMode = vm
                    _ = self.audio.configure(mode: vm, deviceUid: nil, preRollMs: nil, active: vm == "handsfree")
                }
                if let rec = params["recentActions"] as? [[String: Any]] {
                    self.recentActions = rec.compactMap { item in
                        guard let t = item["title"] as? String, let c = item["command"] as? String else { return nil }
                        return (t, c)
                    }
                }
                self.rebuildMenu()
                self.bridge.sendResult(id: id, result: ["ok": true])
            }

        case "permissions.get":
            let (rev, p) = perms.snapshot()
            bridge.sendResult(id: id, result: ["revision": rev, "permissions": p])

        case "permissions.request":
            let kind = (params["kind"] as? String) ?? "accessibility"
            DispatchQueue.main.async {
                self.perms.requestPermission(kind: kind) { prompted in
                    let (rev, p) = self.perms.snapshot()
                    self.bridge.sendResult(id: id, result: ["revision": rev, "permissions": p, "prompted": prompted])
                    DispatchQueue.main.async { self.onboardingController.refresh(); self.rebuildMenu() }
                }
            }

        case "permissions.openSettings":
            let kind = (params["kind"] as? String) ?? "accessibility"
            DispatchQueue.main.async {
                self.perms.openSettings(kind: kind)
                self.bridge.sendResult(id: id, result: ["ok": true])
            }

        case "permissions.verify":
            let kind = (params["kind"] as? String) ?? "screenRecording"
            verifyPermission(kind: kind) { ok, detail in
                let (rev, p) = self.perms.snapshot()
                let health = ok ? "working" : "failed"
                self.bridge.sendResult(id: id, result: ["revision": rev, "permissions": p, "verified": ok, "health": health, "detail": detail])
            }

        case "audio.configure":
            let mode = params["mode"] as? String
            let devUid = params["deviceUid"] as? String
            let preRoll = (params["preRollMs"] as? NSNumber)?.intValue
            let active = params["active"] as? Bool
            let res = audio.configure(mode: mode, deviceUid: devUid, preRollMs: preRoll, active: active)
            if let m = mode { voiceMode = m }
            DispatchQueue.main.async { self.rebuildMenu() }
            bridge.sendResult(id: id, result: res)

        case "voice.finish":
            let tid = (params["turnId"] as? String) ?? ""
            let seq = (params["throughSequence"] as? NSNumber)?.uint32Value ?? 0
            let res = audio.handleVoiceFinishRequest(turnId: tid, throughSequence: seq)
            bridge.sendResult(id: id, result: res)

        case "hud.confirm":
            let tid = (params["turnId"] as? String) ?? ""
            let cid = (params["confirmationId"] as? String) ?? UUID().uuidString
            let risk = (params["risk"] as? String) ?? "destructive"
            let summary = (params["summary"] as? String) ?? ""
            let sub = (params["subtitle"] as? String) ?? "Click Confirm or press Esc to cancel"
            DispatchQueue.main.async {
                self.playSound("Funk")
                self.hudController.showConfirmation(confirmId: cid, turnId: tid, risk: risk, summary: summary, subtitle: sub)
                self.statusItem.button?.title = "⚠ Confirm"
                self.bridge.sendResult(id: id, result: ["presented": true])
            }

        case "context.get":
            let detail = (params["detail"] as? String) ?? "targets"
            let did = (params["displayId"] as? NSNumber)?.uint32Value
            let budget = (params["budgetMs"] as? NSNumber)?.intValue ?? 150
            axWorker.getContext(detail: detail, requestedDisplayId: did, budgetMs: budget) { [weak self] res in
                self?.bridge.sendResult(id: id, result: res)
            }

        case "capture.ocr":
            let did = (params["displayId"] as? NSNumber)?.uint32Value ?? screenDisplayID(cursorScreen())
            let includeOcr = (params["includeOcr"] as? Bool) ?? true
            Task.detached(priority: .userInitiated) { [weak self] in
                guard let self else { return }
                let res = await self.captureEngine.captureAndOcr(displayId: did, includeOcr: includeOcr, perms: self.perms)
                self.bridge.sendResult(id: id, result: res)
            }

        case "capture.export":
            let cid = (params["captureId"] as? String) ?? ""
            let maxSide = (params["maxSide"] as? NSNumber)?.intValue ?? 1024
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                guard let self, let entry = self.captureEngine.cache.fetch(cid),
                      let b64 = self.captureEngine.encodeJpegBase64(entry.image, maxSide: maxSide) else {
                    self?.bridge.sendError(id: id, code: -32005, message: "capture_not_found")
                    return
                }
                self.bridge.sendResult(id: id, result: [
                    "ok": true,
                    "displayId": entry.displayId,
                    "mime": "image/jpeg",
                    "dataBase64": b64,
                ])
            }

        case "action.execute":
            actionExecutor.execute(params: params) { [weak self] res in
                self?.bridge.sendResult(id: id, result: res)
            }

        case "action.cancel":
            let tid = (params["turnId"] as? String) ?? ""
            if !tid.isEmpty { actionExecutor.cancelTurn(tid) }
            bridge.sendResult(id: id, result: ["cancelled": true])

        case "session.shutdown":
            bridge.sendResult(id: id, result: ["ok": true])
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) {
                self.audio.stopCapture()
                self.hotkeys.stop()
                self.bridge.stop()
                NSApp.terminate(nil)
            }

        default:
            bridge.sendError(id: id, code: -32601, message: "unknown_method:\(method)")
        }
    }

    private func handleRpcNotification(method: String, params: [String: Any]) {
        switch method {
        case "permissions.showOnboarding":
            DispatchQueue.main.async { self.onboardingController.show() }

        case "hud.status":
            let act = (params["activity"] as? String) ?? "ready"
            let title = params["title"] as? String
            let sub = params["subtitle"] as? String
            let undoTok = params["undoToken"] as? String
            DispatchQueue.main.async {
                self.hudController.updateStatus(activity: act, title: title, subtitle: sub, undoToken: undoTok)
                switch act {
                case "listening":    self.statusItem.button?.title = "● Rec"
                case "transcribing",
                     "routing":      self.statusItem.button?.title = "◐ Live"
                case "executing":    self.statusItem.button?.title = "✦ Live"
                default:             self.statusItem.button?.title = self.xrayActive ? "⊞ Live" : "◉ Live"
                }
            }

        case "hud.partial":
            let text = (params["text"] as? String) ?? ""
            guard !text.isEmpty else { return }
            DispatchQueue.main.async {
                if self.hudController.activity == "listening" {
                    self.hudController.updateStatus(activity: "listening", title: "“\(text)…”", subtitle: "Live transcript · Release to run")
                }
            }

        case "hud.annotate":
            guard let ann = params["annotation"] as? [String: Any] else { return }
            let did = (ann["displayId"] as? NSNumber)?.uint32Value ?? self.hudController.currentDisplayId
            let item = OverlayAnnotationItem(
                style: (ann["style"] as? String) ?? "box",
                x1: (ann["x1"] as? NSNumber)?.doubleValue ?? 0,
                y1: (ann["y1"] as? NSNumber)?.doubleValue ?? 0,
                x2: (ann["x2"] as? NSNumber)?.doubleValue ?? 0,
                y2: (ann["y2"] as? NSNumber)?.doubleValue ?? 0,
                displayId: did,
                label: (ann["label"] as? String) ?? "",
                durationMs: (ann["durationMs"] as? NSNumber)?.intValue ?? 3200,
                createdAt: Date()
            )
            DispatchQueue.main.async {
                if let view = self.overlayViews[did] {
                    if view.activeAnnotations.count >= 6 { view.activeAnnotations.removeFirst() }
                    view.activeAnnotations.append(item)
                    view.needsDisplay = true
                }
            }

        case "hud.clear":
            let scope = (params["scope"] as? String) ?? "all"
            DispatchQueue.main.async { self.clearOverlays(scope: scope) }

        case "hud.sound":
            if let name = params["name"] as? String {
                DispatchQueue.main.async { self.playSound(name) }
            }

        case "xray.set":
            let did = (params["displayId"] as? NSNumber)?.uint32Value ?? hudController.currentDisplayId
            let rawTags = (params["tags"] as? [[String: Any]]) ?? []
            let tags: [XRayTagItem] = rawTags.compactMap { t in
                guard let num = (t["id"] as? NSNumber)?.intValue,
                      let x1 = (t["x1"] as? NSNumber)?.doubleValue,
                      let y1 = (t["y1"] as? NSNumber)?.doubleValue,
                      let x2 = (t["x2"] as? NSNumber)?.doubleValue,
                      let y2 = (t["y2"] as? NSNumber)?.doubleValue else { return nil }
                return XRayTagItem(id: num, label: (t["label"] as? String) ?? "", x1: x1, y1: y1, x2: x2, y2: y2)
            }
            DispatchQueue.main.async {
                for (d, v) in self.overlayViews {
                    v.xrayTags = (d == did) ? tags : []
                    v.needsDisplay = true
                }
                self.xrayActive = !tags.isEmpty
                self.hudController.setXRayActive(self.xrayActive)
                self.statusItem.button?.title = self.xrayActive ? "⊞ Live" : "◉ Live"
                self.rebuildMenu()
            }

        case "xray.clear":
            DispatchQueue.main.async { self.clearOverlays(scope: "xray") }

        default:
            break
        }
    }

    private func verifyPermission(kind: String, completion: @escaping (Bool, String) -> Void) {
        switch kind {
        case "accessibility":
            let ok = AXIsProcessTrusted()
            if ok && !hotkeys.isTapActive { _ = hotkeys.startIfTrusted() }
            completion(ok, ok ? "Accessibility active" : "Enable Dovo Live Desktop in Accessibility")
        case "microphone":
            let ok = audio.startCaptureIfAuthorized()
            completion(ok, ok ? "Live microphone stream verified" : "Microphone permission denied or unavailable")
        case "screenRecording":
            let did = screenDisplayID(cursorScreen())
            Task.detached(priority: .userInitiated) { [weak self] in
                guard let self else { return }
                let res = await self.captureEngine.captureAndOcr(displayId: did, includeOcr: false, perms: self.perms)
                let ok = (res["ok"] as? Bool) == true
                let detail = ok ? "ScreenCaptureKit frame verified" : ((res["error"] as? String) ?? "Capture failed — try Restart App")
                completion(ok, detail)
            }
        default:
            completion(false, "unknown_permission_kind")
        }
    }

    private func relaunchSelf() {
        let bundlePath = Bundle.main.bundlePath
        let sf = sessionFilePath
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/sh")
        proc.arguments = ["-c", "sleep 0.4; /usr/bin/open -g \"\(bundlePath)\" --args --session-file \"\(sf)\""]
        try? proc.run()
        audio.stopCapture()
        hotkeys.stop()
        bridge.stop()
        NSApp.terminate(nil)
    }

    private func clearOverlays(scope: String) {
        if scope == "all" || scope == "confirm" {
            hudController.clearConfirmation()
        }
        for (_, v) in overlayViews {
            if scope == "all" || scope == "annotations" {
                v.activeAnnotations.removeAll()
            }
            if scope == "all" || scope == "xray" {
                v.xrayTags.removeAll()
            }
            v.needsDisplay = true
        }
        if scope == "all" || scope == "xray" {
            xrayActive = false
            hudController.setXRayActive(false)
            statusItem.button?.title = "◉ Live"
            rebuildMenu()
        }
    }

    private func playSound(_ name: String) {
        if let snd = NSSound(named: NSSound.Name(name)) {
            snd.volume = 0.42
            snd.play()
        }
    }

    private func idleSubtitle() -> String {
        if voiceMode == "handsfree" {
            return "Hands-Free · Click mic or speak · ⌥Space type"
        }
        return "Hold Right ⌥ or click mic · ⌥Space type · ⌥X targets"
    }

    private func refreshPermissionDrivenUI() {
        let missing = !AXIsProcessTrusted() || AVCaptureDevice.authorizationStatus(for: .audio) != .authorized || !CGPreflightScreenCaptureAccess()
        hudController.setNeedsSetup(missing)
    }

    @objc private func onScreensChanged() {
        setupOverlays()
        if let scr = screenForDisplayID(hudController.currentDisplayId) ?? NSScreen.main {
            hudController.applyFrame(on: scr, animated: false)
        }
        bridge.sendNotification("displays.changed", params: [
            "revision": Int(monotonicMs()),
            "displays": allDisplayInfos().map { $0.toDict() },
        ])
        rebuildMenu()
    }

    @objc private func onSystemSleep() {
        hotkeys.resetPhysicalState(reason: "deviceLost")
        audio.cancelActiveTurn(reason: "deviceLost")
    }

    private func setupOverlays() {
        let activeIds = Set(NSScreen.screens.map { screenDisplayID($0) })
        for (did, win) in overlayWindows where !activeIds.contains(did) {
            win.orderOut(nil)
            overlayWindows.removeValue(forKey: did)
            overlayViews.removeValue(forKey: did)
        }
        for scr in NSScreen.screens {
            let did = screenDisplayID(scr)
            if let existing = overlayWindows[did], let view = overlayViews[did] {
                existing.setFrame(scr.frame, display: true)
                view.frame = CGRect(origin: .zero, size: scr.frame.size)
                view.needsDisplay = true
                continue
            }
            let win = NSWindow(contentRect: scr.frame, styleMask: [.borderless], backing: .buffered, defer: false)
            win.backgroundColor = .clear
            win.isOpaque = false
            win.hasShadow = false
            win.ignoresMouseEvents = true
            win.level = .screenSaver
            win.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
            let view = AnnotationCanvasView(frame: CGRect(origin: .zero, size: scr.frame.size))
            win.contentView = view
            win.orderFrontRegardless()
            overlayWindows[did] = win
            overlayViews[did] = view
        }
    }

    private func setupStatusBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "◉ Live"
        statusItem.menu = statusMenu
    }

    private func rebuildMenu() {
        statusMenu.removeAllItems()
        let (_, p) = perms.snapshot()
        let axOn = ((p["accessibility"] as? [String: Any])?["state"] as? String) == "granted"
        let srOn = ((p["screenRecording"] as? [String: Any])?["state"] as? String) == "granted"
        let micOn = ((p["microphone"] as? [String: Any])?["state"] as? String) == "granted"

        let hdr = NSMenuItem(title: "Dovo Live Desktop v\(kAppVersion) · \(NSScreen.screens.count) Display(s)", action: nil, keyEquivalent: "")
        hdr.isEnabled = false
        statusMenu.addItem(hdr)
        let diag = NSMenuItem(title: bridge.isConnected ? "Engine: \(modelSummary)" : "Engine: Reconnecting…", action: nil, keyEquivalent: "")
        diag.isEnabled = false
        statusMenu.addItem(diag)
        statusMenu.addItem(NSMenuItem.separator())

        let pttItem = NSMenuItem(title: "Push-to-Talk (Hold Right ⌥)", action: #selector(menuPtt), keyEquivalent: "")
        pttItem.target = self; pttItem.state = (voiceMode == "ptt") ? .on : .off
        statusMenu.addItem(pttItem)

        let hfItem = NSMenuItem(title: "Hands-Free (Smart-Turn v3.2)", action: #selector(menuHandsFree), keyEquivalent: "")
        hfItem.target = self; hfItem.state = (voiceMode == "handsfree") ? .on : .off
        statusMenu.addItem(hfItem)

        let typeItem = NSMenuItem(title: "Type Command… (⌥Space)", action: #selector(menuTypeCmd), keyEquivalent: "")
        typeItem.target = self
        statusMenu.addItem(typeItem)

        let xrayItem = NSMenuItem(title: "X-Ray Target Numbers (⌥X)", action: #selector(menuXRay), keyEquivalent: "")
        xrayItem.target = self; xrayItem.state = xrayActive ? .on : .off
        statusMenu.addItem(xrayItem)

        statusMenu.addItem(NSMenuItem.separator())
        let visItem = NSMenuItem(title: hudVisible ? "Hide Floating HUD" : "Show Floating HUD", action: #selector(menuToggleHud), keyEquivalent: "")
        visItem.target = self
        statusMenu.addItem(visItem)

        let recenterItem = NSMenuItem(title: "Recenter HUD on Cursor Display", action: #selector(menuRecenter), keyEquivalent: "")
        recenterItem.target = self
        statusMenu.addItem(recenterItem)

        if !recentActions.isEmpty {
            let recMenu = NSMenu()
            for (idx, item) in recentActions.prefix(8).enumerated() {
                let it = NSMenuItem(title: item.title, action: #selector(menuReplayRecent(_:)), keyEquivalent: "")
                it.target = self; it.tag = idx
                recMenu.addItem(it)
            }
            let recRoot = NSMenuItem(title: "Recent Commands", action: nil, keyEquivalent: "")
            recRoot.submenu = recMenu
            statusMenu.addItem(recRoot)
        }

        // Native Microphone Picker Submenu
        let micSub = NSMenu()
        let sysDef = NSMenuItem(title: "Follow System Default", action: #selector(menuSelectMic(_:)), keyEquivalent: "")
        sysDef.target = self; sysDef.representedObject = kSystemDefaultMicUid
        sysDef.state = (audio.selectedUid == kSystemDefaultMicUid) ? .on : .off
        micSub.addItem(sysDef)
        micSub.addItem(NSMenuItem.separator())
        for d in devicesCache {
            let it = NSMenuItem(title: d.isDefault ? "\(d.name) (Default)" : d.name, action: #selector(menuSelectMic(_:)), keyEquivalent: "")
            it.target = self; it.representedObject = d.uid
            it.state = (audio.selectedUid == d.uid) ? .on : .off
            micSub.addItem(it)
        }
        let micRoot = NSMenuItem(title: "Microphone", action: nil, keyEquivalent: "")
        micRoot.submenu = micSub
        statusMenu.addItem(micRoot)

        statusMenu.addItem(NSMenuItem.separator())
        let setupTitle = (axOn && srOn && micOn) ? "Permissions & Setup (All Granted)" : "Permissions & Setup… (Action Needed)"
        let setupItem = NSMenuItem(title: setupTitle, action: #selector(menuShowSetup), keyEquivalent: "")
        setupItem.target = self
        statusMenu.addItem(setupItem)

        let quitItem = NSMenuItem(title: "Quit Dovo Live Desktop", action: #selector(menuQuit), keyEquivalent: "q")
        quitItem.target = self
        statusMenu.addItem(quitItem)
    }

    @objc private func menuPtt() {
        voiceMode = "ptt"
        _ = audio.configure(mode: "ptt", deviceUid: nil, preRollMs: nil, active: false)
        bridge.sendNotification("mode.change", params: ["mode": "ptt"])
        rebuildMenu()
    }
    @objc private func menuHandsFree() {
        voiceMode = "handsfree"
        _ = audio.configure(mode: "handsfree", deviceUid: nil, preRollMs: nil, active: true)
        bridge.sendNotification("mode.change", params: ["mode": "handsfree"])
        rebuildMenu()
    }
    @objc private func menuTypeCmd() { hudController.showCommandInput() }
    @objc private func menuXRay() { bridge.sendNotification("xray.toggle", params: ["displayId": screenDisplayID(cursorScreen())]) }
    @objc private func menuToggleHud() {
        hudVisible.toggle()
        hudController.setVisible(hudVisible)
        rebuildMenu()
    }
    @objc private func menuRecenter() { hudController.recenterOnCursorScreen() }
    @objc private func menuShowSetup() { onboardingController.show() }
    @objc private func menuSelectMic(_ sender: NSMenuItem) {
        guard let uid = sender.representedObject as? String else { return }
        _ = audio.configure(mode: nil, deviceUid: uid, preRollMs: nil, active: nil)
        bridge.sendNotification("audio.selectDevice", params: ["deviceUid": uid])
        rebuildMenu()
    }
    @objc private func menuReplayRecent(_ sender: NSMenuItem) {
        let idx = sender.tag
        guard idx >= 0 && idx < recentActions.count else { return }
        bridge.sendNotification("command.submit", params: [
            "turnId": UUID().uuidString,
            "text": recentActions[idx].command,
            "displayId": screenDisplayID(cursorScreen()),
        ])
    }
    @objc private func menuQuit() {
        bridge.sendNotification("session.quit", params: ["reason": "user_menu"])
        audio.stopCapture()
        hotkeys.stop()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) {
            self.bridge.stop()
            NSApp.terminate(nil)
        }
    }
}

// MARK: - CLI Entrypoint

func argValue(_ flag: String, in args: [String]) -> String? {
    guard let idx = args.firstIndex(of: flag), idx + 1 < args.count else { return nil }
    return args[idx + 1]
}

let args = CommandLine.arguments
if args.contains("--check-perms") {
    let pm = PermissionManager()
    let (rev, p) = pm.snapshot()
    var out = p
    out["revision"] = rev
    out["screens"] = NSScreen.screens.count
    if let d = try? JSONSerialization.data(withJSONObject: out), let s = String(data: d, encoding: .utf8) {
        print(s)
    }
    exit(0)
}

let sessionFile = argValue("--session-file", in: args) ?? defaultSessionFilePath()
let openOnboarding = args.contains("--request-perms")

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = SkydiveAppDelegate(sessionFilePath: sessionFile, showOnboardingOnLaunch: openOnboarding)
app.delegate = delegate
app.run()
