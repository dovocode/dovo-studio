import AppKit
import ApplicationServices
import AVFoundation
import CoreGraphics
import Darwin
import Foundation
import QuartzCore
import ScreenCaptureKit
import Vision

// MARK: - Protocol DTOs

struct DisplayInfoDTO: Codable {
    let id: UInt32
    let index: Int
    let name: String
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let scale: Double
    let isMain: Bool
}

struct NormalizedRect: Codable {
    let x1: Double
    let y1: Double
    let x2: Double
    let y2: Double
}

struct AxElementDTO: Codable {
    let role: String
    let title: String
    let label: String
    let box: NormalizedRect
    let app: String
    let displayId: UInt32
}

struct OverlayAnnotation: Codable {
    let style: String // "circle" | "box" | "arrow" | "ripple" | "danger"
    let x1: Double
    let y1: Double
    let x2: Double
    let y2: Double
    let displayId: UInt32?
    let label: String?
    let durationMs: Int?
}

struct XRayTagDTO: Codable {
    let id: Int
    let label: String
    let x1: Double
    let y1: Double
    let x2: Double
    let y2: Double
    let displayId: UInt32?
}

struct RecentActionDTO: Codable {
    let title: String
    let command: String
}

struct RpcCommand: Codable {
    let type: String // "status" | "audio" | "annotate" | "clear" | "set_xray" | "clear_xray" | "confirm" | "get_context" | "capture_ocr" | "export_capture" | "act" | "sound" | "set_meta" | "check_perms" | "request_perms" | "quit"
    let reqId: String?
    let state: String?
    let text: String?
    let subtext: String?
    let badge: String?
    let displayId: UInt32?
    let level: Double?
    let bars: [Double]?
    let annotation: OverlayAnnotation?
    let xrayTags: [XRayTagDTO]?
    let confirmId: String?
    let risk: String?
    let summary: String?
    let captureId: String?
    let savePath: String?
    let maxSide: Int?
    let includeOcr: Bool?
    let action: ActionRequest?
    let soundName: String?
    let voiceMode: String?
    let micName: String?
    let mics: [MicOption]?
    let xrayActive: Bool?
    let recentActions: [RecentActionDTO]?
}

struct MicOption: Codable {
    let id: Int
    let name: String
    let active: Bool
}

struct ActionRequest: Codable {
    let action: String
    let displayId: UInt32?
    let x: Double?
    let y: Double?
    let keys: String?
    let text: String?
    let submit: Bool?
    let direction: String?
    let amount: String?
    let app: String?
    let windowAction: String?
    let clipboardAction: String?
    let menuPath: String?
}

// MARK: - Thread-Safe JSON-Lines Transport (Unix Domain Socket or Stdio)

final class BridgeTransport {
    private let queue = DispatchQueue(label: "dev.dovo.skydive.tx")
    private var sockFd: Int32 = -1

    var isSocketMode: Bool { sockFd >= 0 }

    func connectUnixSocket(path: String) -> Bool {
        let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        let maxLen = MemoryLayout.size(ofValue: addr.sun_path) - 1
        guard bytes.count <= maxLen else {
            Darwin.close(fd)
            return false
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
            return false
        }
        sockFd = fd
        return true
    }

    func emit(_ dict: [String: Any]) {
        queue.async {
            guard let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
                  var line = String(data: data, encoding: .utf8) else { return }
            line.append("\n")
            guard let bytes = line.data(using: .utf8) else { return }
            self.writeBytesLocked(bytes)
        }
    }

    func emitEncodable<T: Encodable>(_ value: T) {
        queue.async {
            let enc = JSONEncoder()
            guard let data = try? enc.encode(value),
                  var line = String(data: data, encoding: .utf8) else { return }
            line.append("\n")
            guard let bytes = line.data(using: .utf8) else { return }
            self.writeBytesLocked(bytes)
        }
    }

    private func writeBytesLocked(_ data: Data) {
        if sockFd >= 0 {
            data.withUnsafeBytes { raw in
                guard let base = raw.baseAddress else { return }
                var sent = 0
                while sent < data.count {
                    let n = Darwin.write(sockFd, base.advanced(by: sent), data.count - sent)
                    if n <= 0 { break }
                    sent += n
                }
            }
        } else {
            FileHandle.standardOutput.write(data)
        }
    }

    func startReadLoop(onLine: @escaping (String) -> Void, onClose: @escaping () -> Void) {
        DispatchQueue.global(qos: .userInteractive).async {
            if self.sockFd >= 0 {
                var buf = Data()
                var tmp = [UInt8](repeating: 0, count: 8192)
                while true {
                    let n = Darwin.read(self.sockFd, &tmp, tmp.count)
                    if n <= 0 { break }
                    buf.append(contentsOf: tmp[0..<n])
                    while let nl = buf.firstIndex(of: 0x0A) {
                        let lineData = buf.subdata(in: 0..<nl)
                        buf.removeSubrange(0...nl)
                        if let line = String(data: lineData, encoding: .utf8) {
                            onLine(line)
                        }
                    }
                }
            } else {
                while let line = readLine() {
                    onLine(line)
                }
            }
            onClose()
        }
    }

    func close() {
        queue.sync {
            if sockFd >= 0 {
                Darwin.close(sockFd)
                sockFd = -1
            }
        }
    }
}

let emitter = BridgeTransport()

// MARK: - macOS Permissions (Accessibility, Screen Recording, Microphone)

func microphoneStatusString() -> String {
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return "authorized"
    case .notDetermined: return "not_determined"
    case .denied: return "denied"
    case .restricted: return "restricted"
    @unknown default: return "unknown"
    }
}

func microphoneGranted() -> Bool {
    AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
}

func openPrivacySettingsPane(_ anchor: String) {
    if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)") {
        NSWorkspace.shared.open(url)
    }
    // Bring System Settings to foreground so it never hides behind other windows
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
        if let settingsApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.systempreferences").first {
            settingsApp.activate(options: [.activateAllWindows])
        }
    }
}

func revealAppBundleInFinder() {
    let url = Bundle.main.bundleURL
    NSWorkspace.shared.activateFileViewerSelecting([url])
}

func currentPermissionSnapshot(eventTap: Bool = false) -> [String: Any] {
    [
        "accessibility": AXIsProcessTrusted(),
        "screenRecording": CGPreflightScreenCaptureAccess(),
        "microphone": microphoneGranted(),
        "microphoneStatus": microphoneStatusString(),
        "screens": NSScreen.screens.count,
        "eventTap": eventTap,
        "bundlePath": Bundle.main.bundlePath,
        "bundleId": Bundle.main.bundleIdentifier ?? "dev.dovo.skydive-live",
    ]
}

// MARK: - Multi-Display Coordinate System (Exact 4-Display Support)

func screenDisplayID(_ screen: NSScreen) -> UInt32 {
    (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? CGMainDisplayID()
}

func mainDisplayHeight() -> CGFloat {
    CGDisplayBounds(CGMainDisplayID()).height
}

func allDisplayInfos() -> [DisplayInfoDTO] {
    let mainId = CGMainDisplayID()
    return NSScreen.screens.enumerated().map { (idx, scr) in
        let did = screenDisplayID(scr)
        let cg = CGDisplayBounds(did)
        return DisplayInfoDTO(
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

func screenForDisplayID(_ displayId: UInt32?) -> NSScreen {
    if let target = displayId,
       let found = NSScreen.screens.first(where: { screenDisplayID($0) == target }) {
        return found
    }
    return cursorScreen()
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

func displayIDContainingCGPoint(_ pt: CGPoint) -> UInt32 {
    for scr in NSScreen.screens {
        let did = screenDisplayID(scr)
        if CGDisplayBounds(did).contains(pt) {
            return did
        }
    }
    return screenDisplayID(cursorScreen())
}

func normToCGPoint(_ nx: Double, _ ny: Double, displayId: UInt32?) -> CGPoint {
    let did = displayId ?? screenDisplayID(cursorScreen())
    let bounds = CGDisplayBounds(did)
    let x = bounds.origin.x + (max(0, min(1000, nx)) / 1000.0) * bounds.size.width
    let y = bounds.origin.y + (max(0, min(1000, ny)) / 1000.0) * bounds.size.height
    return CGPoint(x: x, y: y)
}

func normToLocalViewRect(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double, viewSize: CGSize) -> CGRect {
    let px1 = (x1 / 1000.0) * viewSize.width
    let px2 = (x2 / 1000.0) * viewSize.width
    let pyTop = viewSize.height - (y1 / 1000.0) * viewSize.height
    let pyBot = viewSize.height - (y2 / 1000.0) * viewSize.height
    let minX = min(px1, px2)
    let minY = min(pyTop, pyBot)
    return CGRect(
        x: minX,
        y: minY,
        width: max(22, abs(px2 - px1)),
        height: max(22, abs(pyTop - pyBot))
    )
}

func foldText(_ s: String) -> String {
    s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        .trimmingCharacters(in: .whitespacesAndNewlines)
}

// MARK: - Accessibility Tree & Live Desktop Context (< 5 ms)

func axString(_ elem: AXUIElement, _ attr: String) -> String {
    var value: AnyObject?
    let err = AXUIElementCopyAttributeValue(elem, attr as CFString, &value)
    guard err == .success, let str = value as? String else { return "" }
    return str.trimmingCharacters(in: .whitespacesAndNewlines)
}

func axRect(_ elem: AXUIElement) -> CGRect? {
    var posRef: AnyObject?
    var sizeRef: AnyObject?
    guard AXUIElementCopyAttributeValue(elem, kAXPositionAttribute as CFString, &posRef) == .success,
          AXUIElementCopyAttributeValue(elem, kAXSizeAttribute as CFString, &sizeRef) == .success,
          let posVal = posRef, let sizeVal = sizeRef,
          CFGetTypeID(posVal) == AXValueGetTypeID(),
          CFGetTypeID(sizeVal) == AXValueGetTypeID()
    else { return nil }
    var pt = CGPoint.zero
    var sz = CGSize.zero
    guard AXValueGetValue(posVal as! AXValue, .cgPoint, &pt),
          AXValueGetValue(sizeVal as! AXValue, .cgSize, &sz),
          sz.width > 2, sz.height > 2
    else { return nil }
    return CGRect(origin: pt, size: sz)
}

func axChildren(_ elem: AXUIElement) -> [AXUIElement] {
    var value: AnyObject?
    if AXUIElementCopyAttributeValue(elem, kAXChildrenAttribute as CFString, &value) == .success,
       let arr = value as? [AXUIElement] {
        return arr
    }
    return []
}

func frontmostNonSelfApp() -> NSRunningApplication? {
    let myPid = ProcessInfo.processInfo.processIdentifier
    if let front = NSWorkspace.shared.frontmostApplication, front.processIdentifier != myPid {
        return front
    }
    return NSWorkspace.shared.runningApplications.first {
        $0.isActive && $0.processIdentifier != myPid
    } ?? NSWorkspace.shared.runningApplications.first {
        $0.activationPolicy == .regular && $0.processIdentifier != myPid
    }
}

let chromiumBundleHints = [
    "chrome", "chromium", "electron", "vscode", "code", "cursor", "arc",
    "brave", "slack", "discord", "whatsapp", "dovo", "notion", "linear", "figma"
]

func maybeEnableEnhancedAX(_ appElem: AXUIElement, bundleId: String) {
    let lower = bundleId.lowercased()
    if chromiumBundleHints.contains(where: { lower.contains($0) }) {
        _ = AXUIElementSetAttributeValue(appElem, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
    }
}

func windowUnderCGPoint(_ pt: CGPoint) -> (pid: pid_t, appName: String, windowTitle: String, bounds: CGRect)? {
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
        return (pid, owner, title, rect)
    }
    return nil
}

func collectAxElements(
    roots: [AXUIElement],
    appName: String,
    targetDisplayId: UInt32,
    targetBounds: CGRect,
    maxNodes: Int,
    maxVisited: Int,
    maxDepth: Int
) -> [[String: Any]] {
    let interactiveRoles: Set<String> = [
        "AXButton", "AXLink", "AXMenuItem", "AXMenuBarItem", "AXRadioButton",
        "AXCheckBox", "AXTab", "AXPopUpButton", "AXTextField", "AXSearchField",
        "AXTextArea", "AXStaticText", "AXCell", "AXRow", "AXOutlineRow",
        "AXImage", "AXDisclosureTriangle", "AXMenuButton", "AXComboBox", "AXSegmentedControl"
    ]

    var out: [[String: Any]] = []
    var queue: [(AXUIElement, Int)] = roots.map { ($0, 0) }
    var visited = 0
    var idx = 0

    while idx < queue.count && out.count < maxNodes && visited < maxVisited {
        let (node, depth) = queue[idx]
        idx += 1
        visited += 1

        let role = axString(node, kAXRoleAttribute)
        let title = axString(node, kAXTitleAttribute)
        let desc = axString(node, kAXDescriptionAttribute)
        let help = axString(node, kAXHelpAttribute)
        let val = (role == "AXStaticText" || role == "AXTextField" || role == "AXSearchField")
            ? axString(node, kAXValueAttribute)
            : ""
        let bestLabel = [title, desc, val, help].first { !$0.isEmpty } ?? ""
        let rect = axRect(node)

        if !bestLabel.isEmpty && interactiveRoles.contains(role), let r = rect {
            if r.intersects(targetBounds) {
                let x1 = max(0, min(1000, ((r.minX - targetBounds.origin.x) / targetBounds.width) * 1000.0))
                let y1 = max(0, min(1000, ((r.minY - targetBounds.origin.y) / targetBounds.height) * 1000.0))
                let x2 = max(0, min(1000, ((r.maxX - targetBounds.origin.x) / targetBounds.width) * 1000.0))
                let y2 = max(0, min(1000, ((r.maxY - targetBounds.origin.y) / targetBounds.height) * 1000.0))
                if (x2 - x1) >= 2 && (y2 - y1) >= 2 {
                    out.append([
                        "role": role,
                        "title": title,
                        "label": String(bestLabel.prefix(120)),
                        "app": appName,
                        "displayId": targetDisplayId,
                        "box": [
                            "x1": round(x1 * 10) / 10,
                            "y1": round(y1 * 10) / 10,
                            "x2": round(x2 * 10) / 10,
                            "y2": round(y2 * 10) / 10,
                        ],
                    ])
                }
            }
        }

        // Skip walking deeply into zero-size or totally off-display containers after depth 3
        if depth >= 3, let r = rect, !r.intersects(targetBounds) {
            continue
        }

        if depth < maxDepth {
            for child in axChildren(node) {
                queue.append((child, depth + 1))
            }
        }
    }
    return out
}

func buildDesktopContext(requestedDisplayId: UInt32?) -> [String: Any] {
    let displays = allDisplayInfos()
    let curPt = cursorCGPoint()
    let curDisplayId = screenDisplayID(cursorScreen())
    let trusted = AXIsProcessTrusted()

    let frontApp = frontmostNonSelfApp()
    let appName = frontApp?.localizedName ?? "Desktop"
    let bundleId = frontApp?.bundleIdentifier ?? ""
    let appPid = frontApp?.processIdentifier ?? 0
    let hovered = windowUnderCGPoint(curPt)

    var windowTitle = ""
    var windowBoundsDict: [String: Double]? = nil
    var focusedWinDisplayId: UInt32? = nil
    var focusedWinElem: AXUIElement? = nil
    var menuBarElem: AXUIElement? = nil
    var menuTitles: [String] = []

    if trusted, let app = frontApp {
        let appElem = AXUIElementCreateApplication(app.processIdentifier)
        maybeEnableEnhancedAX(appElem, bundleId: bundleId)
        var winRef: AnyObject?
        if AXUIElementCopyAttributeValue(appElem, kAXFocusedWindowAttribute as CFString, &winRef) == .success,
           let wf = winRef {
            let win = wf as! AXUIElement
            focusedWinElem = win
            windowTitle = axString(win, kAXTitleAttribute)
            if let wr = axRect(win) {
                windowBoundsDict = [
                    "x": Double(wr.origin.x),
                    "y": Double(wr.origin.y),
                    "width": Double(wr.width),
                    "height": Double(wr.height),
                ]
                let center = CGPoint(x: wr.midX, y: wr.midY)
                focusedWinDisplayId = displayIDContainingCGPoint(center)
            }
        }
        var mbRef: AnyObject?
        if AXUIElementCopyAttributeValue(appElem, kAXMenuBarAttribute as CFString, &mbRef) == .success,
           let mb = mbRef {
            let mbEl = mb as! AXUIElement
            menuBarElem = mbEl
            for child in axChildren(mbEl) {
                let t = axString(child, kAXTitleAttribute)
                if !t.isEmpty && t != "Apple" {
                    menuTitles.append(t)
                }
            }
        }
    }

    // Target display priority: explicit request -> focused window's display -> cursor's display
    let targetDisplayId = requestedDisplayId ?? focusedWinDisplayId ?? curDisplayId
    let targetBounds = CGDisplayBounds(targetDisplayId)
    let activeDisplayDTO = displays.first(where: { $0.id == targetDisplayId }) ?? displays.first

    var axElements: [[String: Any]] = []
    if trusted, let app = frontApp, targetBounds.width > 0, targetBounds.height > 0 {
        let appElem = AXUIElementCreateApplication(app.processIdentifier)
        var roots: [AXUIElement] = []
        if let fw = focusedWinElem {
            roots.append(fw)
        } else {
            roots.append(appElem)
        }
        if let mb = menuBarElem {
            roots.append(mb)
        }
        axElements = collectAxElements(
            roots: roots,
            appName: appName,
            targetDisplayId: targetDisplayId,
            targetBounds: targetBounds,
            maxNodes: 260,
            maxVisited: 2200,
            maxDepth: 18
        )
    }

    // Multi-display awareness: if cursor hovers a different visible app on the target display, also collect its AX controls
    if trusted, let hov = hovered, hov.pid != appPid, curDisplayId == targetDisplayId,
       targetBounds.width > 0, targetBounds.height > 0 {
        let hovAppElem = AXUIElementCreateApplication(hov.pid)
        var hovWinRef: AnyObject?
        var hovRoots: [AXUIElement] = []
        if AXUIElementCopyAttributeValue(hovAppElem, kAXFocusedWindowAttribute as CFString, &hovWinRef) == .success,
           let hwf = hovWinRef {
            hovRoots.append(hwf as! AXUIElement)
        } else if AXUIElementCopyAttributeValue(hovAppElem, kAXWindowsAttribute as CFString, &hovWinRef) == .success,
                  let wins = hovWinRef as? [AXUIElement], let first = wins.first {
            hovRoots.append(first)
        }
        if !hovRoots.isEmpty {
            let hovElems = collectAxElements(
                roots: hovRoots,
                appName: hov.appName,
                targetDisplayId: targetDisplayId,
                targetBounds: targetBounds,
                maxNodes: 100,
                maxVisited: 900,
                maxDepth: 14
            )
            axElements.append(contentsOf: hovElems)
        }
    }

    var cursorNorm: [String: Double]? = nil
    if curDisplayId == targetDisplayId && targetBounds.width > 0 && targetBounds.height > 0 {
        let nx = max(0, min(1000, ((curPt.x - targetBounds.origin.x) / targetBounds.width) * 1000.0))
        let ny = max(0, min(1000, ((curPt.y - targetBounds.origin.y) / targetBounds.height) * 1000.0))
        cursorNorm = ["x": round(nx * 10) / 10, "y": round(ny * 10) / 10]
    }

    let runningApps: [String] = NSWorkspace.shared.runningApplications
        .filter { $0.activationPolicy == .regular }
        .compactMap { $0.localizedName }

    let enc = JSONEncoder()
    let displayDicts: [[String: Any]] = displays.compactMap { d in
        guard let data = try? enc.encode(d),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return obj
    }
    var activeDisplayDict: [String: Any] = [:]
    if let ad = activeDisplayDTO,
       let data = try? enc.encode(ad),
       let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
        activeDisplayDict = obj
    }

    var cursorDict: [String: Any] = ["x": Double(curPt.x), "y": Double(curPt.y), "displayId": curDisplayId]
    if let cn = cursorNorm {
        cursorDict["normX"] = cn["x"]
        cursorDict["normY"] = cn["y"]
    }
    var cursorAppDict: [String: Any]? = nil
    if let hov = hovered {
        cursorAppDict = ["name": hov.appName, "pid": hov.pid, "windowTitle": hov.windowTitle]
    }

    return [
        "accessibility": trusted,
        "screenRecording": CGPreflightScreenCaptureAccess(),
        "display": activeDisplayDict,
        "allDisplays": displayDicts,
        "cursor": cursorDict,
        "cursorApp": cursorAppDict as Any,
        "focusedWindowDisplayId": focusedWinDisplayId as Any,
        "frontmostApp": ["name": appName, "bundleId": bundleId, "pid": appPid],
        "windowTitle": windowTitle,
        "windowBounds": windowBoundsDict as Any,
        "menuTitles": menuTitles,
        "axElements": axElements,
        "runningApps": runningApps,
    ]
}

// MARK: - ScreenCaptureKit In-Memory Capture + Apple Vision ANE OCR (All 4 Displays)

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
            "app": "Screen",
            "displayId": displayId,
            "box": ["x1": x1, "y1": y1, "x2": x2, "y2": y2],
        ])
    }
    return out
}

func saveCGImageJpeg(_ cgImg: CGImage, to path: String, maxSide: Int = 1024) -> Bool {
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
    guard let data = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.86]) else {
        return false
    }
    do {
        try data.write(to: URL(fileURLWithPath: path))
        return true
    } catch {
        return false
    }
}

final class CaptureCache {
    private let lock = NSLock()
    private var entries: [(id: String, image: CGImage, displayId: UInt32)] = []

    func store(_ img: CGImage, displayId: UInt32) -> String {
        let id = String(UUID().uuidString.prefix(12))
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
}

let captureCache = CaptureCache()

func fallbackScreencaptureCGImage(displayId: UInt32) -> (CGImage, UInt32)? {
    let screens = NSScreen.screens
    let idx = (screens.firstIndex(where: { screenDisplayID($0) == displayId }) ?? 0) + 1
    let tmp = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("skydive-cap-\(UUID().uuidString.prefix(8)).jpg")
    defer { try? FileManager.default.removeItem(at: tmp) }

    func runCap(_ args: [String]) -> Bool {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        proc.arguments = args
        proc.standardOutput = Pipe()
        proc.standardError = Pipe()
        do {
            try proc.run()
            proc.waitUntilExit()
            return proc.terminationStatus == 0 && FileManager.default.fileExists(atPath: tmp.path)
        } catch {
            return false
        }
    }

    var actualDid = displayId
    var ok = runCap(["-x", "-D", "\(idx)", "-t", "jpg", tmp.path])
    if !ok && idx != 1 {
        ok = runCap(["-x", "-D", "1", "-t", "jpg", tmp.path])
        if let first = screens.first {
            actualDid = screenDisplayID(first)
        }
    }
    guard ok,
          let data = try? Data(contentsOf: tmp),
          let nsImg = NSImage(data: data),
          let cg = nsImg.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        return nil
    }
    return (cg, actualDid)
}

func captureViaScreenCaptureKit(displayId: UInt32, timeoutSeconds: Double = 2.5) async -> (CGImage, UInt32)? {
    do {
        return try await withThrowingTaskGroup(of: (CGImage, UInt32)?.self) { group in
            group.addTask {
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                guard let scDisplay = content.displays.first(where: { $0.displayID == displayId }) ?? content.displays.first else {
                    return nil
                }
                let actualId = scDisplay.displayID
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
                return (img, actualId)
            }
            group.addTask {
                try await Task.sleep(nanoseconds: UInt64(timeoutSeconds * 1_000_000_000))
                return nil
            }
            let first = try await group.next() ?? nil
            group.cancelAll()
            return first
        }
    } catch {
        return nil
    }
}

func captureDisplayAndOcr(
    displayId: UInt32,
    savePath: String?,
    maxSide: Int,
    includeOcr: Bool
) async -> [String: Any] {
    let t0 = CFAbsoluteTimeGetCurrent()
    var cgImg: CGImage? = nil
    var actualId: UInt32 = displayId
    var captureBackend = "sck"

    if let sck = await captureViaScreenCaptureKit(displayId: displayId, timeoutSeconds: 2.5) {
        cgImg = sck.0
        actualId = sck.1
    }

    // Seamless fallback to macOS screencapture if ScreenCaptureKit timed out, threw, or returned 0 displays
    if cgImg == nil {
        if let fb = fallbackScreencaptureCGImage(displayId: displayId) {
            cgImg = fb.0
            actualId = fb.1
            captureBackend = "screencapture_fallback"
        }
    }

    guard let finalImg = cgImg else {
        return ["ok": false, "error": "display_capture_failed"]
    }

    let capMs = round((CFAbsoluteTimeGetCurrent() - t0) * 10000) / 10
    let captureId = captureCache.store(finalImg, displayId: actualId)

    var saved = false
    if let path = savePath, !path.isEmpty {
        saved = saveCGImageJpeg(finalImg, to: path, maxSide: maxSide)
    }

    var ocrElems: [[String: Any]] = []
    var ocrMs = 0.0
    if includeOcr {
        let t1 = CFAbsoluteTimeGetCurrent()
        ocrElems = runVisionOcr(cgImage: finalImg, displayId: actualId)
        ocrMs = round((CFAbsoluteTimeGetCurrent() - t1) * 10000) / 10
    }

    return [
        "ok": true,
        "backend": captureBackend,
        "captureId": captureId,
        "displayId": actualId,
        "width": finalImg.width,
        "height": finalImg.height,
        "captureMs": capMs,
        "ocrMs": ocrMs,
        "savedPath": saved ? (savePath ?? "") : "",
        "elements": ocrElems,
    ]
}

// MARK: - Native Action Executor (Display-Aware CGEvent + AX Menu + Window Tiling)

let keyCodeMap: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19,
    "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "plus": 24, "9": 25, "7": 26, "-": 27, "minus": 27, "8": 28,
    "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "return": 36, "enter": 36,
    "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46,
    ".": 47, "tab": 48, "space": 49, "`": 50, "delete": 51, "backspace": 51, "escape": 53, "esc": 53,
    "left": 123, "right": 124, "down": 125, "up": 126, "home": 115, "end": 119, "pageup": 116, "pagedown": 121
]

func postMouseClick(at pt: CGPoint, clicks: Int = 1, right: Bool = false) {
    let src = CGEventSource(stateID: .hidSystemState)
    let move = CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)
    move?.post(tap: .cghidEventTap)
    usleep(18_000)

    let downType: CGEventType = right ? .rightMouseDown : .leftMouseDown
    let upType: CGEventType = right ? .rightMouseUp : .leftMouseUp
    let button: CGMouseButton = right ? .right : .left

    for c in 1...clicks {
        let down = CGEvent(mouseEventSource: src, mouseType: downType, mouseCursorPosition: pt, mouseButton: button)
        down?.setIntegerValueField(.mouseEventClickState, value: Int64(c))
        down?.post(tap: .cghidEventTap)
        usleep(14_000)
        let up = CGEvent(mouseEventSource: src, mouseType: upType, mouseCursorPosition: pt, mouseButton: button)
        up?.setIntegerValueField(.mouseEventClickState, value: Int64(c))
        up?.post(tap: .cghidEventTap)
        usleep(16_000)
    }
}

func postHotkey(_ combo: String) -> Bool {
    let parts = combo.split(separator: "+").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
    guard let keyToken = parts.last, let code = keyCodeMap[keyToken] else { return false }
    var flags = CGEventFlags()
    for mod in parts.dropLast() {
        switch mod {
        case "cmd", "command", "meta", "super": flags.insert(.maskCommand)
        case "ctrl", "control": flags.insert(.maskControl)
        case "alt", "option", "opt": flags.insert(.maskAlternate)
        case "shift": flags.insert(.maskShift)
        default: break
        }
    }
    let src = CGEventSource(stateID: .hidSystemState)
    let down = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true)
    down?.flags = flags
    let up = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false)
    up?.flags = flags
    down?.post(tap: .cghidEventTap)
    usleep(15_000)
    up?.post(tap: .cghidEventTap)
    return true
}

func postTypeText(_ text: String, submit: Bool) {
    let src = CGEventSource(stateID: .hidSystemState)
    let utf16 = Array(text.utf16)
    let chunkSize = 16
    var offset = 0
    while offset < utf16.count {
        let end = min(offset + chunkSize, utf16.count)
        var slice = Array(utf16[offset..<end])
        let down = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: true)
        down?.keyboardSetUnicodeString(stringLength: slice.count, unicodeString: &slice)
        down?.post(tap: .cghidEventTap)
        let up = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: false)
        up?.keyboardSetUnicodeString(stringLength: slice.count, unicodeString: &slice)
        up?.post(tap: .cghidEventTap)
        usleep(12_000)
        offset = end
    }
    if submit {
        usleep(20_000)
        _ = postHotkey("enter")
    }
}

func postScroll(direction: String, amount: String) {
    let d = direction.lowercased()
    let a = amount.lowercased()
    if a == "top" {
        _ = postHotkey("cmd+up")
        return
    }
    if a == "bottom" {
        _ = postHotkey("cmd+down")
        return
    }
    let delta: Int32
    switch a {
    case "small": delta = 4
    case "page": delta = 18
    default: delta = 10
    }
    var dy: Int32 = 0
    var dx: Int32 = 0
    switch d {
    case "down": dy = -delta
    case "up": dy = delta
    case "left": dx = delta
    case "right": dx = -delta
    default: dy = -delta
    }
    for _ in 0..<3 {
        if let ev = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0) {
            ev.post(tap: .cghidEventTap)
        }
        usleep(15_000)
    }
}

func invokeMenuPath(_ rawPath: String) -> Bool {
    guard AXIsProcessTrusted(), let app = frontmostNonSelfApp() else { return false }
    let segments = rawPath
        .replacingOccurrences(of: "->", with: ">")
        .replacingOccurrences(of: "→", with: ">")
        .split(separator: ">")
        .map { foldText(String($0)) }
        .filter { !$0.isEmpty }
    guard !segments.isEmpty else { return false }

    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    var mbRef: AnyObject?
    guard AXUIElementCopyAttributeValue(appElem, kAXMenuBarAttribute as CFString, &mbRef) == .success,
          let mb = mbRef else { return false }

    var currentContainer = mb as! AXUIElement
    for (idx, seg) in segments.enumerated() {
        let children = axChildren(currentContainer)
        var matched: AXUIElement? = nil
        // Prefer exact match, then substring match
        for child in children {
            let t = foldText(axString(child, kAXTitleAttribute))
            if t == seg {
                matched = child
                break
            }
        }
        if matched == nil {
            for child in children {
                let t = foldText(axString(child, kAXTitleAttribute))
                if !t.isEmpty && (t.contains(seg) || seg.contains(t)) {
                    matched = child
                    break
                }
            }
        }
        guard let hit = matched else { return false }
        if idx == segments.count - 1 {
            return AXUIElementPerformAction(hit, kAXPressAction as CFString) == .success
        }
        // Descend into AXMenu child of AXMenuBarItem / AXMenuItem
        let subChildren = axChildren(hit)
        if let menu = subChildren.first(where: { axString($0, kAXRoleAttribute) == "AXMenu" }) {
            currentContainer = menu
        } else {
            currentContainer = hit
        }
    }
    return false
}

func switchApplication(_ name: String) -> Bool {
    let target = foldText(name)
    let aliases: [String: [String]] = [
        "vs code": ["visual studio code", "code"],
        "vscode": ["visual studio code", "code"],
        "chrome": ["google chrome"],
        "terminal": ["ghostty", "terminal", "iterm2", "warp"],
        "iterm": ["iterm2", "iterm"],
        "dovo": ["dovo studio", "dovo"],
    ]
    let candidates = [target] + (aliases[target] ?? [])

    for running in NSWorkspace.shared.runningApplications {
        let loc = foldText(running.localizedName ?? "")
        if candidates.contains(where: { loc == $0 || loc.contains($0) }) {
            return running.activate(options: [.activateAllWindows])
        }
    }
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    proc.arguments = ["-a", name]
    do {
        try proc.run()
        proc.waitUntilExit()
        return proc.terminationStatus == 0
    } catch {
        return false
    }
}

func manageFrontWindow(_ action: String, displayId: UInt32?) -> Bool {
    switch action {
    case "next_tab": return postHotkey("ctrl+tab")
    case "prev_tab": return postHotkey("ctrl+shift+tab")
    case "close_tab": return postHotkey("cmd+w")
    case "close_window": return postHotkey("cmd+shift+w")
    case "minimize": return postHotkey("cmd+m")
    case "fullscreen": return postHotkey("ctrl+cmd+f")
    default: break
    }
    guard AXIsProcessTrusted(), let app = frontmostNonSelfApp() else { return false }
    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    var winRef: AnyObject?
    guard AXUIElementCopyAttributeValue(appElem, kAXFocusedWindowAttribute as CFString, &winRef) == .success,
          let wf = winRef else { return false }
    let win = wf as! AXUIElement

    let currentRect = axRect(win)
    var winDisplayId = displayId
    if winDisplayId == nil, let wr = currentRect {
        winDisplayId = displayIDContainingCGPoint(CGPoint(x: wr.midX, y: wr.midY))
    }
    let curDid = winDisplayId ?? screenDisplayID(cursorScreen())
    let mainH = mainDisplayHeight()

    // Multi-display moves: sort screens left-to-right (then top-to-bottom)
    if action == "move_display_next" || action == "move_display_prev" || action == "move_display_left" || action == "move_display_right" {
        let sortedScreens = NSScreen.screens.sorted { a, b in
            let ba = CGDisplayBounds(screenDisplayID(a))
            let bb = CGDisplayBounds(screenDisplayID(b))
            if abs(ba.origin.x - bb.origin.x) > 40 { return ba.origin.x < bb.origin.x }
            return ba.origin.y < bb.origin.y
        }
        guard sortedScreens.count > 1,
              let curIdx = sortedScreens.firstIndex(where: { screenDisplayID($0) == curDid }) else {
            return false
        }
        let step = (action == "move_display_prev" || action == "move_display_left") ? -1 : 1
        let nextIdx = (curIdx + step + sortedScreens.count) % sortedScreens.count
        let destScr = sortedScreens[nextIdx]
        let vis = destScr.visibleFrame
        let cgVisX = vis.origin.x
        let cgVisY = mainH - (vis.origin.y + vis.height)
        let curW = currentRect?.width ?? (vis.width * 0.78)
        let curH = currentRect?.height ?? (vis.height * 0.82)
        let w = min(vis.width, max(420, curW))
        let h = min(vis.height, max(320, curH))
        var targetPt = CGPoint(x: round(cgVisX + (vis.width - w) / 2.0), y: round(cgVisY + (vis.height - h) / 2.0))
        var targetSz = CGSize(width: round(w), height: round(h))
        if let pVal = AXValueCreate(.cgPoint, &targetPt) {
            AXUIElementSetAttributeValue(win, kAXPositionAttribute as CFString, pVal)
        }
        if let sVal = AXValueCreate(.cgSize, &targetSz) {
            AXUIElementSetAttributeValue(win, kAXSizeAttribute as CFString, sVal)
        }
        if let pVal2 = AXValueCreate(.cgPoint, &targetPt) {
            AXUIElementSetAttributeValue(win, kAXPositionAttribute as CFString, pVal2)
        }
        return true
    }

    let scr = screenForDisplayID(curDid)
    let vis = scr.visibleFrame
    let cgVisX = vis.origin.x
    let cgVisY = mainH - (vis.origin.y + vis.height)
    let cgVisW = vis.width
    let cgVisH = vis.height

    var targetPt = CGPoint(x: cgVisX, y: cgVisY)
    var targetSz = CGSize(width: cgVisW, height: cgVisH)
    switch action {
    case "tile_left":
        targetPt = CGPoint(x: cgVisX, y: cgVisY)
        targetSz = CGSize(width: floor(cgVisW / 2.0), height: cgVisH)
    case "tile_right":
        targetPt = CGPoint(x: cgVisX + floor(cgVisW / 2.0), y: cgVisY)
        targetSz = CGSize(width: ceil(cgVisW / 2.0), height: cgVisH)
    case "tile_top":
        targetPt = CGPoint(x: cgVisX, y: cgVisY)
        targetSz = CGSize(width: cgVisW, height: floor(cgVisH / 2.0))
    case "tile_bottom":
        targetPt = CGPoint(x: cgVisX, y: cgVisY + floor(cgVisH / 2.0))
        targetSz = CGSize(width: cgVisW, height: ceil(cgVisH / 2.0))
    case "center":
        let cw = round(cgVisW * 0.74)
        let ch = round(cgVisH * 0.80)
        targetPt = CGPoint(x: round(cgVisX + (cgVisW - cw) / 2.0), y: round(cgVisY + (cgVisH - ch) / 2.0))
        targetSz = CGSize(width: cw, height: ch)
    case "maximize":
        targetPt = CGPoint(x: cgVisX, y: cgVisY)
        targetSz = CGSize(width: cgVisW, height: cgVisH)
    default:
        return false
    }
    if let pVal = AXValueCreate(.cgPoint, &targetPt) {
        AXUIElementSetAttributeValue(win, kAXPositionAttribute as CFString, pVal)
    }
    if let sVal = AXValueCreate(.cgSize, &targetSz) {
        AXUIElementSetAttributeValue(win, kAXSizeAttribute as CFString, sVal)
    }
    return true
}

func executeAction(_ req: ActionRequest) -> [String: Any] {
    let trusted = AXIsProcessTrusted()
    if !trusted && req.action != "switch_app" {
        return [
            "ok": false,
            "error": "accessibility_permission_required",
            "hint": "Enable SkydiveLive (or your terminal) in System Settings -> Privacy & Security -> Accessibility"
        ]
    }
    switch req.action {
    case "click":
        guard let nx = req.x, let ny = req.y else { return ["ok": false, "error": "missing x/y"] }
        let pt = normToCGPoint(nx, ny, displayId: req.displayId)
        postMouseClick(at: pt, clicks: 1, right: false)
        return ["ok": true, "cgX": Double(pt.x), "cgY": Double(pt.y)]
    case "double_click":
        guard let nx = req.x, let ny = req.y else { return ["ok": false, "error": "missing x/y"] }
        let pt = normToCGPoint(nx, ny, displayId: req.displayId)
        postMouseClick(at: pt, clicks: 2, right: false)
        return ["ok": true, "cgX": Double(pt.x), "cgY": Double(pt.y)]
    case "right_click":
        guard let nx = req.x, let ny = req.y else { return ["ok": false, "error": "missing x/y"] }
        let pt = normToCGPoint(nx, ny, displayId: req.displayId)
        postMouseClick(at: pt, clicks: 1, right: true)
        return ["ok": true, "cgX": Double(pt.x), "cgY": Double(pt.y)]
    case "invoke_menu":
        let ok = invokeMenuPath(req.menuPath ?? "")
        return ["ok": ok]
    case "hotkey":
        let ok = postHotkey(req.keys ?? "")
        return ["ok": ok]
    case "type_text":
        postTypeText(req.text ?? "", submit: req.submit ?? false)
        return ["ok": true]
    case "scroll":
        postScroll(direction: req.direction ?? "down", amount: req.amount ?? "medium")
        return ["ok": true]
    case "switch_app":
        let ok = switchApplication(req.app ?? "")
        return ["ok": ok]
    case "window_manage":
        let ok = manageFrontWindow(req.windowAction ?? "", displayId: req.displayId)
        return ["ok": ok]
    case "clipboard_action":
        switch req.clipboardAction ?? "" {
        case "copy": return ["ok": postHotkey("cmd+c")]
        case "paste": return ["ok": postHotkey("cmd+v")]
        case "cut": return ["ok": postHotkey("cmd+x")]
        default: return ["ok": false, "error": "unsupported clipboard action"]
        }
    default:
        return ["ok": false, "error": "unknown action \(req.action)"]
    }
}

// MARK: - Per-Display Click-Through Spatial Annotation Overlay

final class AnnotationCanvasView: NSView {
    var activeAnnotations: [(OverlayAnnotation, Date)] = []
    var xrayTags: [XRayTagDTO] = []
    var pulsePhase: CGFloat = 0

    override var isOpaque: Bool { false }

    func hasActiveAnnotations() -> Bool {
        let now = Date()
        activeAnnotations.removeAll { item in
            let ttl = Double(item.0.durationMs ?? 3500) / 1000.0
            return now.timeIntervalSince(item.1) > ttl
        }
        return !activeAnnotations.isEmpty
    }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.clear.setFill()
        dirtyRect.fill()

        // 1. Render X-Ray Target Map numbered badges when active
        if !xrayTags.isEmpty {
            let cyan = NSColor(calibratedRed: 0.12, green: 0.88, blue: 1.0, alpha: 0.92)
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
                NSColor(calibratedRed: 0.04, green: 0.09, blue: 0.14, alpha: 0.92).setFill()
                pill.fill()
                cyan.setStroke()
                pill.lineWidth = 1.4
                pill.stroke()
                numStr.draw(at: CGPoint(x: badgeRect.minX + (bw - sz.width) / 2.0, y: badgeRect.minY + (bh - sz.height) / 2.0))
            }
        }

        let now = Date()
        activeAnnotations.removeAll { item in
            let ttl = Double(item.0.durationMs ?? 3500) / 1000.0
            return now.timeIntervalSince(item.1) > ttl
        }
        if activeAnnotations.isEmpty { return }

        for (ann, created) in activeAnnotations {
            let age = now.timeIntervalSince(created)
            let ttl = max(0.2, Double(ann.durationMs ?? 3500) / 1000.0)
            let fadeIn = min(1.0, age / 0.10)
            let fadeOut = min(1.0, max(0.0, (ttl - age) / 0.28))
            let alpha = CGFloat(min(fadeIn, fadeOut))
            let rect = normToLocalViewRect(ann.x1, ann.y1, ann.x2, ann.y2, viewSize: bounds.size)

            let accent: NSColor = (ann.style == "danger")
                ? NSColor(calibratedRed: 1.0, green: 0.25, blue: 0.34, alpha: alpha)
                : (ann.style == "ripple")
                    ? NSColor(calibratedRed: 0.18, green: 0.94, blue: 0.60, alpha: alpha)
                    : NSColor(calibratedRed: 0.15, green: 0.85, blue: 1.0, alpha: alpha)

            NSGraphicsContext.saveGraphicsState()
            let shadow = NSShadow()
            shadow.shadowBlurRadius = 18
            shadow.shadowColor = accent.withAlphaComponent(0.75 * alpha)
            shadow.set()

            if ann.style == "ripple" {
                let progress = CGFloat(min(1.0, age / ttl))
                let cx = rect.midX
                let cy = rect.midY
                let r1 = 12.0 + progress * 34.0
                let oval1 = NSBezierPath(ovalIn: CGRect(x: cx - r1, y: cy - r1, width: r1 * 2, height: r1 * 2))
                oval1.lineWidth = 3.2
                accent.withAlphaComponent(alpha * (1.0 - progress * 0.45)).setStroke()
                oval1.stroke()

                let r2 = 6.0 + progress * 20.0
                let oval2 = NSBezierPath(ovalIn: CGRect(x: cx - r2, y: cy - r2, width: r2 * 2, height: r2 * 2))
                oval2.lineWidth = 2.0
                accent.withAlphaComponent(alpha * 0.8).setStroke()
                oval2.stroke()

                let core = NSBezierPath(ovalIn: CGRect(x: cx - 5, y: cy - 5, width: 10, height: 10))
                accent.setFill()
                core.fill()
            } else if ann.style == "circle" {
                let pad: CGFloat = 10 + sin(pulsePhase) * 2.5
                let expanded = rect.insetBy(dx: -pad, dy: -pad)
                let outer = NSBezierPath(ovalIn: expanded.insetBy(dx: -4, dy: -4))
                outer.lineWidth = 1.5
                accent.withAlphaComponent(0.45 * alpha).setStroke()
                outer.stroke()

                let oval = NSBezierPath(ovalIn: expanded)
                oval.lineWidth = 3.8
                accent.setStroke()
                oval.stroke()
                accent.withAlphaComponent(0.11 * alpha).setFill()
                oval.fill()
            } else if ann.style == "arrow" {
                // Smart quadrant placement so arrow never clips off screen edges
                let target = CGPoint(x: rect.midX, y: rect.midY)
                let dx: CGFloat = (target.x < 150) ? 95 : -95
                let dy: CGFloat = (target.y > bounds.height - 140) ? -82 : 82
                let start = CGPoint(
                    x: max(24, min(bounds.width - 24, target.x + dx)),
                    y: max(24, min(bounds.height - 24, target.y + dy))
                )
                let ctrl = CGPoint(x: start.x, y: target.y + dy * 0.25)
                let path = NSBezierPath()
                path.move(to: start)
                path.curve(to: target, controlPoint1: ctrl, controlPoint2: CGPoint(x: (start.x + target.x) * 0.5, y: target.y + dy * 0.1))
                path.lineWidth = 4.6
                path.lineCapStyle = .round
                accent.setStroke()
                path.stroke()

                // Arrowhead aligned to approach vector
                let angle = atan2(target.y - (target.y + dy * 0.1), target.x - (start.x + target.x) * 0.5)
                let headLen: CGFloat = 18.0
                let head = NSBezierPath()
                head.move(to: target)
                head.line(to: CGPoint(x: target.x - headLen * cos(angle - 0.5), y: target.y - headLen * sin(angle - 0.5)))
                head.move(to: target)
                head.line(to: CGPoint(x: target.x - headLen * cos(angle + 0.5), y: target.y - headLen * sin(angle + 0.5)))
                head.lineWidth = 4.6
                head.lineCapStyle = .round
                accent.setStroke()
                head.stroke()

                let dot = NSBezierPath(ovalIn: CGRect(x: target.x - 6, y: target.y - 6, width: 12, height: 12))
                accent.setFill()
                dot.fill()
            } else {
                // Skydive corner-bracket reticle + soft glow box
                let pad: CGFloat = 6 + sin(pulsePhase) * 2.0
                let ex = rect.insetBy(dx: -pad, dy: -pad)
                let rounded = NSBezierPath(roundedRect: ex, xRadius: 10, yRadius: 10)
                accent.withAlphaComponent(0.13 * alpha).setFill()
                rounded.fill()
                accent.withAlphaComponent(0.45 * alpha).setStroke()
                rounded.lineWidth = 1.6
                rounded.stroke()

                let cLen: CGFloat = min(18.0, min(ex.width, ex.height) * 0.35)
                let corners = NSBezierPath()
                corners.lineWidth = 3.8
                corners.lineCapStyle = .round
                // Bottom-left
                corners.move(to: CGPoint(x: ex.minX, y: ex.minY + cLen))
                corners.line(to: CGPoint(x: ex.minX, y: ex.minY))
                corners.line(to: CGPoint(x: ex.minX + cLen, y: ex.minY))
                // Bottom-right
                corners.move(to: CGPoint(x: ex.maxX - cLen, y: ex.minY))
                corners.line(to: CGPoint(x: ex.maxX, y: ex.minY))
                corners.line(to: CGPoint(x: ex.maxX, y: ex.minY + cLen))
                // Top-left
                corners.move(to: CGPoint(x: ex.minX, y: ex.maxY - cLen))
                corners.line(to: CGPoint(x: ex.minX, y: ex.maxY))
                corners.line(to: CGPoint(x: ex.minX + cLen, y: ex.maxY))
                // Top-right
                corners.move(to: CGPoint(x: ex.maxX - cLen, y: ex.maxY))
                corners.line(to: CGPoint(x: ex.maxX, y: ex.maxY))
                corners.line(to: CGPoint(x: ex.maxX, y: ex.maxY - cLen))
                accent.setStroke()
                corners.stroke()
            }
            NSGraphicsContext.restoreGraphicsState()

            if let lbl = ann.label, !lbl.isEmpty {
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
                    .foregroundColor: NSColor.white.withAlphaComponent(alpha)
                ]
                let str = NSAttributedString(string: lbl, attributes: attrs)
                let sz = str.size()
                let preferAbove = rect.maxY + 14 + sz.height + 10 < bounds.height - 16
                let pillY = preferAbove ? (rect.maxY + 14) : max(16, rect.minY - sz.height - 22)
                let pillRect = CGRect(
                    x: max(16, min(bounds.width - sz.width - 36, rect.midX - sz.width / 2 - 12)),
                    y: pillY,
                    width: sz.width + 24,
                    height: sz.height + 10
                )
                let pill = NSBezierPath(roundedRect: pillRect, xRadius: 12, yRadius: 12)
                NSColor(calibratedWhite: 0.06, alpha: 0.92 * alpha).setFill()
                pill.fill()
                accent.withAlphaComponent(0.9 * alpha).setStroke()
                pill.lineWidth = 1.5
                pill.stroke()
                str.draw(at: CGPoint(x: pillRect.minX + 12, y: pillRect.minY + 5))
            }
        }
    }
}

// MARK: - Interactive Floating Frosted-Glass HUD Pill (Live Waveform + Confirm + Inline Input)

final class WaveformView: NSView {
    var hudState: String = "idle"
    var bars: [CGFloat] = Array(repeating: 0.08, count: 16)
    var pulsePhase: CGFloat = 0

    override var isOpaque: Bool { false }

    func accentColor() -> NSColor {
        switch hudState {
        case "listening": return NSColor(calibratedRed: 0.14, green: 0.86, blue: 1.00, alpha: 1.0)
        case "thinking":  return NSColor(calibratedRed: 0.68, green: 0.48, blue: 1.00, alpha: 1.0)
        case "acting":    return NSColor(calibratedRed: 0.18, green: 0.92, blue: 0.58, alpha: 1.0)
        case "confirm":   return NSColor(calibratedRed: 1.00, green: 0.28, blue: 0.36, alpha: 1.0)
        case "escalate":  return NSColor(calibratedRed: 1.00, green: 0.72, blue: 0.20, alpha: 1.0)
        default:          return NSColor(calibratedRed: 0.52, green: 0.60, blue: 0.72, alpha: 0.95)
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        let accent = accentColor()
        let count = bars.count
        let barW: CGFloat = 3.0
        let gap: CGFloat = 2.5
        let totalW = CGFloat(count) * barW + CGFloat(count - 1) * gap
        let startX = (bounds.width - totalW) / 2.0
        let midY = bounds.midY
        let maxH = bounds.height - 6.0

        for i in 0..<count {
            let amp: CGFloat
            if hudState == "listening" {
                amp = max(0.14, min(1.0, bars[i]))
            } else if hudState == "thinking" {
                amp = 0.22 + 0.35 * abs(sin(pulsePhase * 1.4 + CGFloat(i) * 0.45))
            } else if hudState == "acting" {
                amp = 0.28 + 0.25 * abs(sin(pulsePhase * 2.0 + CGFloat(i) * 0.3))
            } else if hudState == "confirm" {
                amp = 0.35 + 0.25 * abs(sin(pulsePhase * 2.4 + CGFloat(i) * 0.5))
            } else {
                amp = 0.12 + 0.05 * abs(sin(pulsePhase * 0.5 + CGFloat(i) * 0.4))
            }
            let h = max(4.0, amp * maxH)
            let rect = CGRect(x: startX + CGFloat(i) * (barW + gap), y: midY - h / 2.0, width: barW, height: h)
            let p = NSBezierPath(roundedRect: rect, xRadius: 1.5, yRadius: 1.5)
            accent.withAlphaComponent(hudState == "idle" ? 0.55 : 0.95).setFill()
            p.fill()
        }
    }
}

final class SkydivePanel: NSPanel {
    var allowsKeyFocus: Bool = false
    override var canBecomeKey: Bool { allowsKeyFocus }
    override var canBecomeMain: Bool { false }
}

final class DraggableEffectView: NSVisualEffectView {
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
        let dx = now.x - prev.x
        let dy = now.y - prev.y
        lastMouseLoc = now
        onDragDelta?(dx, dy)
    }

    override func mouseUp(with event: NSEvent) {
        lastMouseLoc = nil
    }
}

final class GlassHudController: NSObject, NSTextFieldDelegate {
    let panel: SkydivePanel
    private let effectView: DraggableEffectView
    private let waveform = WaveformView()
    private let titleLabel = NSTextField(labelWithString: "Dovo Live Desktop · Ready")
    private let subLabel = NSTextField(labelWithString: "Hold Right ⌥ to speak · ⌥Space to type · ⌥X targets")
    private let badgeLabel = NSTextField(labelWithString: "")
    private let xrayButton = NSButton(title: "#", target: nil, action: nil)
    private let modeButton = NSButton(title: "PTT", target: nil, action: nil)
    private let typeButton = NSButton(title: "⌘", target: nil, action: nil)
    private let confirmRow = NSView()
    private let confirmBtn = NSButton(title: "Confirm (Y)", target: nil, action: nil)
    private let cancelBtn = NSButton(title: "Cancel (Esc)", target: nil, action: nil)
    private let permRow = NSView()
    private let grantPermsBtn = NSButton(title: "Grant Permissions", target: nil, action: nil)
    private let openSettingsBtn = NSButton(title: "Open Settings", target: nil, action: nil)
    private let revealAppBtn = NSButton(title: "Reveal App", target: nil, action: nil)
    private let dismissPermBtn = NSButton(title: "Dismiss", target: nil, action: nil)
    private let commandInput = NSTextField()

    var currentState: String = "idle"
    var activeConfirmId: String? = nil
    var permBannerVisible: Bool = false
    var inputVisible: Bool = false
    var currentDisplayId: UInt32 = CGMainDisplayID()
    var onRequestPerms: (() -> Void)? = nil
    var onOpenMissingSettings: (() -> Void)? = nil
    private var userCustomOriginByDisplay: [UInt32: CGPoint] = [:]
    private var previousFrontApp: NSRunningApplication? = nil
    private var commandHistory: [String] = []
    private var historyCursor: Int = -1

    override init() {
        let initialRect = CGRect(x: 400, y: 40, width: 610, height: 68)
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

        effectView = DraggableEffectView(frame: CGRect(origin: .zero, size: initialRect.size))
        effectView.material = .hudWindow
        effectView.blendingMode = .behindWindow
        effectView.state = .active
        effectView.wantsLayer = true
        effectView.layer?.cornerRadius = 22
        effectView.layer?.masksToBounds = true
        effectView.layer?.borderWidth = 1.4
        effectView.layer?.borderColor = NSColor(calibratedRed: 0.45, green: 0.55, blue: 0.70, alpha: 0.65).cgColor
        panel.contentView = effectView

        super.init()

        effectView.onDragDelta = { [weak self] dx, dy in
            guard let self else { return }
            var f = self.panel.frame
            f.origin.x += dx
            f.origin.y += dy
            self.panel.setFrameOrigin(f.origin)
            let scr = NSScreen.screens.first(where: { $0.frame.contains(CGPoint(x: f.midX, y: f.midY)) }) ?? cursorScreen()
            let did = screenDisplayID(scr)
            self.currentDisplayId = did
            self.userCustomOriginByDisplay[did] = f.origin
        }
        effectView.onDoubleClick = { [weak self] in
            guard let self else { return }
            self.userCustomOriginByDisplay.removeValue(forKey: self.currentDisplayId)
            self.repositionToScreen(screenForDisplayID(self.currentDisplayId), animated: true)
        }

        titleLabel.font = NSFont.systemFont(ofSize: 14.5, weight: .semibold)
        titleLabel.textColor = .white
        titleLabel.lineBreakMode = .byTruncatingTail

        subLabel.font = NSFont.monospacedSystemFont(ofSize: 11.0, weight: .medium)
        subLabel.textColor = NSColor(calibratedWhite: 0.82, alpha: 0.92)
        subLabel.lineBreakMode = .byTruncatingTail

        badgeLabel.font = NSFont.monospacedSystemFont(ofSize: 10.0, weight: .bold)
        badgeLabel.textColor = NSColor(calibratedRed: 0.30, green: 0.96, blue: 0.72, alpha: 0.96)
        badgeLabel.alignment = .right
        badgeLabel.lineBreakMode = .byTruncatingTail

        xrayButton.bezelStyle = .inline
        xrayButton.font = NSFont.monospacedSystemFont(ofSize: 11.0, weight: .bold)
        xrayButton.toolTip = "Toggle X-Ray Target Numbers (⌥X)"
        xrayButton.target = self
        xrayButton.action = #selector(onToggleXRay)

        modeButton.bezelStyle = .inline
        modeButton.font = NSFont.monospacedSystemFont(ofSize: 10.5, weight: .bold)
        modeButton.target = self
        modeButton.action = #selector(onToggleMode)

        typeButton.bezelStyle = .inline
        typeButton.font = NSFont.systemFont(ofSize: 12, weight: .semibold)
        typeButton.toolTip = "Type command (⌥Space)"
        typeButton.target = self
        typeButton.action = #selector(onToggleInput)

        confirmBtn.bezelStyle = .rounded
        confirmBtn.contentTintColor = NSColor(calibratedRed: 1.0, green: 0.35, blue: 0.40, alpha: 1.0)
        confirmBtn.target = self
        confirmBtn.action = #selector(onConfirmApprove)

        cancelBtn.bezelStyle = .rounded
        cancelBtn.target = self
        cancelBtn.action = #selector(onConfirmCancel)

        confirmRow.addSubview(confirmBtn)
        confirmRow.addSubview(cancelBtn)
        confirmRow.isHidden = true

        grantPermsBtn.bezelStyle = .rounded
        grantPermsBtn.contentTintColor = NSColor(calibratedRed: 0.14, green: 0.86, blue: 1.00, alpha: 1.0)
        grantPermsBtn.target = self
        grantPermsBtn.action = #selector(onGrantPermsClicked)

        openSettingsBtn.bezelStyle = .rounded
        openSettingsBtn.target = self
        openSettingsBtn.action = #selector(onOpenSettingsClicked)

        revealAppBtn.bezelStyle = .rounded
        revealAppBtn.target = self
        revealAppBtn.action = #selector(onRevealAppClicked)

        dismissPermBtn.bezelStyle = .rounded
        dismissPermBtn.target = self
        dismissPermBtn.action = #selector(onDismissPermClicked)

        permRow.addSubview(grantPermsBtn)
        permRow.addSubview(openSettingsBtn)
        permRow.addSubview(revealAppBtn)
        permRow.addSubview(dismissPermBtn)
        permRow.isHidden = true

        commandInput.placeholderString = "Type a desktop command in any European language… (↑/↓ history, Enter run, Esc close)"
        commandInput.font = NSFont.systemFont(ofSize: 13.5, weight: .regular)
        commandInput.textColor = .white
        commandInput.backgroundColor = NSColor(calibratedWhite: 0.08, alpha: 0.78)
        commandInput.isBezeled = true
        commandInput.bezelStyle = .roundedBezel
        commandInput.focusRingType = .none
        commandInput.delegate = self
        commandInput.isHidden = true

        effectView.addSubview(waveform)
        effectView.addSubview(titleLabel)
        effectView.addSubview(subLabel)
        effectView.addSubview(badgeLabel)
        effectView.addSubview(xrayButton)
        effectView.addSubview(modeButton)
        effectView.addSubview(typeButton)
        effectView.addSubview(confirmRow)
        effectView.addSubview(permRow)
        effectView.addSubview(commandInput)

        layoutSubviews()
        repositionToScreen(cursorScreen(), animated: false)
        panel.orderFrontRegardless()
    }

    func repositionToScreen(_ screen: NSScreen, animated: Bool = true) {
        let did = screenDisplayID(screen)
        currentDisplayId = did
        let vis = screen.visibleFrame
        let expanded = (activeConfirmId != nil || inputVisible || permBannerVisible)
        let h: CGFloat = expanded ? 114 : 68
        let w: CGFloat = min(vis.width - 40, expanded ? 640 : 610)
        let x: CGFloat
        let y: CGFloat
        if let custom = userCustomOriginByDisplay[did] {
            x = max(vis.minX + 8, min(vis.maxX - w - 8, custom.x))
            y = max(vis.minY + 8, min(vis.maxY - h - 8, custom.y))
        } else {
            x = vis.origin.x + (vis.width - w) / 2.0
            y = vis.origin.y + 18.0
        }
        let target = CGRect(x: round(x), y: round(y), width: round(w), height: h)
        if animated {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.14
                ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
                panel.animator().setFrame(target, display: true)
            }
        } else {
            panel.setFrame(target, display: true)
        }
        effectView.frame = CGRect(origin: .zero, size: target.size)
        layoutSubviews()
    }

    private func layoutSubviews() {
        let w = effectView.bounds.width
        let h = effectView.bounds.height
        let topRowY = h - 68

        waveform.frame = CGRect(x: 16, y: topRowY + 18, width: 92, height: 32)
        typeButton.frame = CGRect(x: w - 42, y: topRowY + 22, width: 28, height: 24)
        modeButton.frame = CGRect(x: w - 98, y: topRowY + 22, width: 52, height: 24)
        xrayButton.frame = CGRect(x: w - 130, y: topRowY + 22, width: 28, height: 24)
        badgeLabel.frame = CGRect(x: w - 132, y: topRowY + 46, width: 118, height: 15)

        let textW = max(140, w - 136 - 122)
        titleLabel.frame = CGRect(x: 118, y: topRowY + 35, width: textW, height: 21)
        subLabel.frame = CGRect(x: 118, y: topRowY + 14, width: textW, height: 17)

        confirmRow.frame = CGRect(x: 16, y: 12, width: w - 32, height: 34)
        confirmBtn.frame = CGRect(x: confirmRow.bounds.width - 230, y: 3, width: 110, height: 28)
        cancelBtn.frame = CGRect(x: confirmRow.bounds.width - 112, y: 3, width: 110, height: 28)

        permRow.frame = CGRect(x: 16, y: 12, width: w - 32, height: 34)
        let pw = permRow.bounds.width
        dismissPermBtn.frame = CGRect(x: pw - 86, y: 3, width: 84, height: 28)
        revealAppBtn.frame = CGRect(x: pw - 196, y: 3, width: 104, height: 28)
        openSettingsBtn.frame = CGRect(x: pw - 322, y: 3, width: 120, height: 28)
        grantPermsBtn.frame = CGRect(x: pw - 472, y: 3, width: 144, height: 28)

        commandInput.frame = CGRect(x: 18, y: 14, width: w - 36, height: 30)
    }

    func update(state: String?, text: String?, subtext: String?, badge: String? = nil, displayId: UInt32?, confirmId: String? = nil) {
        if let st = state {
            currentState = st
            waveform.hudState = (st == "perms") ? "escalate" : st
            let border = waveform.accentColor()
            effectView.layer?.borderColor = border.withAlphaComponent((st == "confirm" || st == "perms") ? 0.95 : 0.72).cgColor
            effectView.layer?.borderWidth = (st == "confirm" || st == "perms") ? 2.2 : 1.4
        }
        if let t = text { titleLabel.stringValue = t }
        if let s = subtext { subLabel.stringValue = s }
        if let b = badge { badgeLabel.stringValue = b }

        if let cid = confirmId {
            activeConfirmId = cid
            inputVisible = false
            permBannerVisible = false
            commandInput.isHidden = true
            permRow.isHidden = true
            confirmRow.isHidden = false
            panel.allowsKeyFocus = false
        } else if state == "perms" {
            activeConfirmId = nil
            inputVisible = false
            permBannerVisible = true
            commandInput.isHidden = true
            confirmRow.isHidden = true
            permRow.isHidden = false
            panel.allowsKeyFocus = false
        } else if state != "confirm" {
            activeConfirmId = nil
            confirmRow.isHidden = true
            if state == "acting" || state == "listening" || state == "thinking" {
                permBannerVisible = false
                permRow.isHidden = true
            }
        }

        if !inputVisible {
            let targetScreen = displayId != nil ? screenForDisplayID(displayId) : cursorScreen()
            repositionToScreen(targetScreen, animated: false)
        }
        waveform.needsDisplay = true
    }

    func hidePermBanner() {
        guard permBannerVisible else { return }
        permBannerVisible = false
        permRow.isHidden = true
        repositionToScreen(screenForDisplayID(currentDisplayId), animated: true)
    }

    func updateXRayButton(_ active: Bool) {
        xrayButton.contentTintColor = active
            ? NSColor(calibratedRed: 0.12, green: 0.92, blue: 1.0, alpha: 1.0)
            : nil
    }

    func updateAudio(level: Double, bars: [Double]?) {
        if let b = bars, b.count == 16 {
            waveform.bars = b.map { CGFloat(max(0.08, min(1.0, $0))) }
        } else {
            let clamped = CGFloat(max(0.08, min(1.0, level)))
            waveform.bars.removeFirst()
            waveform.bars.append(clamped)
        }
        waveform.needsDisplay = true
    }

    func updateVoiceMode(_ mode: String) {
        modeButton.title = (mode == "handsfree") ? "LIVE" : "PTT"
    }

    func tickAnimation() {
        guard currentState != "idle" else { return }
        waveform.pulsePhase += 0.16
        waveform.needsDisplay = true
    }

    func showInlineInput() {
        previousFrontApp = frontmostNonSelfApp()
        activeConfirmId = nil
        confirmRow.isHidden = true
        inputVisible = true
        historyCursor = commandHistory.count
        commandInput.isHidden = false
        commandInput.stringValue = ""
        repositionToScreen(cursorScreen(), animated: true)
        panel.allowsKeyFocus = true
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        panel.makeFirstResponder(commandInput)
    }

    func hideInlineInput(restoreFocus: Bool = true) {
        inputVisible = false
        commandInput.isHidden = true
        panel.allowsKeyFocus = false
        repositionToScreen(screenForDisplayID(currentDisplayId), animated: true)
        if restoreFocus, let prev = previousFrontApp, !prev.isTerminated {
            prev.activate(options: [])
        }
        previousFrontApp = nil
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertNewline(_:)) {
            let txt = commandInput.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if !txt.isEmpty && commandHistory.last != txt {
                commandHistory.append(txt)
                if commandHistory.count > 40 {
                    commandHistory.removeFirst()
                }
            }
            let targetDid = currentDisplayId
            hideInlineInput(restoreFocus: true)
            if !txt.isEmpty {
                // Brief 45ms settle so macOS finishes restoring focus to the target app before actions fire
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.045) {
                    emitter.emit(["event": "text_command", "text": txt, "displayId": targetDid])
                }
            }
            return true
        }
        if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            hideInlineInput(restoreFocus: true)
            return true
        }
        if commandSelector == #selector(NSResponder.moveUp(_:)) {
            if !commandHistory.isEmpty {
                historyCursor = max(0, historyCursor - 1)
                commandInput.stringValue = commandHistory[historyCursor]
            }
            return true
        }
        if commandSelector == #selector(NSResponder.moveDown(_:)) {
            if !commandHistory.isEmpty {
                historyCursor = min(commandHistory.count, historyCursor + 1)
                commandInput.stringValue = (historyCursor < commandHistory.count) ? commandHistory[historyCursor] : ""
            }
            return true
        }
        return false
    }

    func handleConfirmShortcut(approved: Bool) {
        guard let cid = activeConfirmId else { return }
        activeConfirmId = nil
        confirmRow.isHidden = true
        repositionToScreen(screenForDisplayID(currentDisplayId), animated: true)
        emitter.emit(["event": "confirm_decision", "confirmId": cid, "approved": approved])
    }

    @objc private func onToggleMode() {
        emitter.emit(["event": "toggle_voice_mode"])
    }

    @objc private func onToggleXRay() {
        emitter.emit(["event": "toggle_xray", "displayId": currentDisplayId])
    }

    @objc private func onToggleInput() {
        if inputVisible {
            hideInlineInput(restoreFocus: true)
        } else {
            showInlineInput()
        }
    }

    @objc private func onConfirmApprove() {
        handleConfirmShortcut(approved: true)
    }

    @objc private func onConfirmCancel() {
        handleConfirmShortcut(approved: false)
    }

    @objc private func onGrantPermsClicked() {
        onRequestPerms?()
    }

    @objc private func onOpenSettingsClicked() {
        onOpenMissingSettings?()
    }

    @objc private func onRevealAppClicked() {
        revealAppBundleInFinder()
    }

    @objc private func onDismissPermClicked() {
        hidePermBanner()
    }
}

// MARK: - Main App Delegate (Menu Bar + 4-Display Overlays + CGEvent Tap Hotkeys + Bidirectional RPC)

private func skydiveEventTapCallback(
    proxy: CGEventTapProxy,
    type: CGEventType,
    event: CGEvent,
    refcon: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
    guard let refcon else { return Unmanaged.passUnretained(event) }
    let delegate = Unmanaged<SkydiveAppDelegate>.fromOpaque(refcon).takeUnretainedValue()
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
        if let tap = delegate.eventTap {
            CGEvent.tapEnable(tap: tap, enable: true)
        }
        return Unmanaged.passUnretained(event)
    }
    let swallow = delegate.handleTapEvent(type: type, event: event)
    return swallow ? nil : Unmanaged.passUnretained(event)
}

final class SkydiveAppDelegate: NSObject, NSApplicationDelegate {
    var overlayWindows: [UInt32: NSWindow] = [:]
    var overlayViews: [UInt32: AnnotationCanvasView] = [:]
    var hudController: GlassHudController!
    var animTimer: Timer?
    var statusItem: NSStatusItem!
    var statusMenu = NSMenu()
    var voiceMode: String = "ptt"
    var micName: String = "default"
    var micOptions: [MicOption] = []
    var xrayActive: Bool = false
    var recentActions: [RecentActionDTO] = []

    // Right Option (keyCode 61) Push-to-Talk state machine
    private var rightOptDown = false
    private var rightOptDownAt: TimeInterval = 0
    private var lastRightOptTapAt: TimeInterval = 0
    private var globalFlagsMonitor: Any?
    private var localFlagsMonitor: Any?
    private var globalKeyMonitor: Any?
    private var localKeyMonitor: Any?
    var eventTap: CFMachPort?
    private var eventTapSource: CFRunLoopSource?
    var parentPid: pid_t = 0
    private var permPollTimer: Timer?
    private var lastAxTrusted: Bool = AXIsProcessTrusted()
    private var lastSrTrusted: Bool = CGPreflightScreenCaptureAccess()
    private var lastMicTrusted: Bool = microphoneGranted()

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupOverlays()
        hudController = GlassHudController()
        hudController.onRequestPerms = { [weak self] in
            self?.requestAllMissingPermissions(openSettings: true)
        }
        hudController.onOpenMissingSettings = { [weak self] in
            self?.openFirstMissingPrivacyPane()
        }
        setupStatusBar()
        setupGlobalHotkeys()

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(onScreenParametersChanged),
            name: NSApplication.didChangeScreenParametersNotification,
            object: nil
        )

        // Only animate at 30 Hz when HUD is active or annotations exist (0% idle redraw!)
        animTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
            guard let self else { return }
            self.hudController.tickAnimation()
            for (_, v) in self.overlayViews {
                if v.hasActiveAnnotations() {
                    v.pulsePhase += 0.14
                    v.needsDisplay = true
                }
            }
        }

        // Live permission & parent-process watcher (1.5s): hot-upgrades CGEventTap as soon as Accessibility turns ON!
        permPollTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in
            guard let self else { return }
            if self.parentPid > 0 && Darwin.kill(self.parentPid, 0) != 0 {
                NSApp.terminate(nil)
                return
            }
            let ax = AXIsProcessTrusted()
            let sr = CGPreflightScreenCaptureAccess()
            let mic = microphoneGranted()
            if ax != self.lastAxTrusted || sr != self.lastSrTrusted || mic != self.lastMicTrusted {
                let axBecameOn = (!self.lastAxTrusted && ax)
                self.lastAxTrusted = ax
                self.lastSrTrusted = sr
                self.lastMicTrusted = mic
                if axBecameOn && self.eventTap == nil {
                    _ = self.upgradeToEventTapIfPossible()
                }
                if ax && sr {
                    self.hudController.hidePermBanner()
                }
                self.rebuildMenu()
                var ev = currentPermissionSnapshot(eventTap: self.eventTap != nil)
                ev["event"] = "perms_changed"
                emitter.emit(ev)
            }
        }

        // Notify Python that native app is ready with exact display & permission state
        var readyPayload = currentPermissionSnapshot(eventTap: eventTap != nil)
        readyPayload["event"] = "ready"
        emitter.emit(readyPayload)

        // Warm up Apple Vision ANE OCR model in the background so first real OCR call is ~100ms
        DispatchQueue.global(qos: .utility).async {
            if let cs = CGColorSpace(name: CGColorSpace.sRGB),
               let ctx = CGContext(data: nil, width: 64, height: 32, bitsPerComponent: 8, bytesPerRow: 0, space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
               let img = ctx.makeImage() {
                _ = runVisionOcr(cgImage: img, displayId: CGMainDisplayID())
            }
        }

        startRpcLoop()
    }

    @objc private func onScreenParametersChanged() {
        setupOverlays()
        hudController.repositionToScreen(cursorScreen(), animated: false)
        rebuildMenu()
    }

    private func setupOverlays() {
        let activeIds = Set(NSScreen.screens.map { screenDisplayID($0) })
        // Remove stale windows for disconnected displays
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
            let win = NSWindow(
                contentRect: scr.frame,
                styleMask: [.borderless],
                backing: .buffered,
                defer: false
            )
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
        rebuildMenu()
        statusItem.menu = statusMenu
    }

    private func rebuildMenu() {
        statusMenu.removeAllItems()
        let axOn = AXIsProcessTrusted()
        let srOn = CGPreflightScreenCaptureAccess()

        let header = NSMenuItem(title: "Dovo Live Desktop · \(NSScreen.screens.count) Displays", action: nil, keyEquivalent: "")
        header.isEnabled = false
        statusMenu.addItem(header)
        statusMenu.addItem(NSMenuItem.separator())

        let pttItem = NSMenuItem(
            title: "Push-to-Talk (Hold Right ⌥)",
            action: #selector(selectPttMode),
            keyEquivalent: ""
        )
        pttItem.target = self
        pttItem.state = (voiceMode == "ptt") ? .on : .off
        statusMenu.addItem(pttItem)

        let hfItem = NSMenuItem(
            title: "Hands-Free (Smart-Turn v3.2)",
            action: #selector(selectHandsFreeMode),
            keyEquivalent: ""
        )
        hfItem.target = self
        hfItem.state = (voiceMode == "handsfree") ? .on : .off
        statusMenu.addItem(hfItem)

        let xrayItem = NSMenuItem(
            title: "X-Ray Target Numbers (⌥X)",
            action: #selector(toggleXRayFromMenu),
            keyEquivalent: ""
        )
        xrayItem.target = self
        xrayItem.state = xrayActive ? .on : .off
        statusMenu.addItem(xrayItem)

        let typeItem = NSMenuItem(title: "Type Command… (⌥Space)", action: #selector(openCommandInput), keyEquivalent: "")
        typeItem.target = self
        statusMenu.addItem(typeItem)

        if !recentActions.isEmpty {
            statusMenu.addItem(NSMenuItem.separator())
            let recItem = NSMenuItem(title: "Recent Commands", action: nil, keyEquivalent: "")
            let recSub = NSMenu()
            for (idx, act) in recentActions.prefix(8).enumerated() {
                let it = NSMenuItem(title: act.title, action: #selector(onReplayRecent(_:)), keyEquivalent: "")
                it.target = self
                it.tag = idx
                recSub.addItem(it)
            }
            recItem.submenu = recSub
            statusMenu.addItem(recItem)
        }

        if !micOptions.isEmpty {
            statusMenu.addItem(NSMenuItem.separator())
            let micHeader = NSMenuItem(title: "Microphone", action: nil, keyEquivalent: "")
            micHeader.isEnabled = false
            statusMenu.addItem(micHeader)
            for m in micOptions {
                let item = NSMenuItem(title: "  \(m.name)", action: #selector(onSelectMic(_:)), keyEquivalent: "")
                item.target = self
                item.tag = m.id
                item.state = m.active ? .on : .off
                statusMenu.addItem(item)
            }
        }

        statusMenu.addItem(NSMenuItem.separator())
        let micOn = microphoneGranted()
        if !axOn || !srOn || !micOn {
            let reqAllItem = NSMenuItem(title: "Grant Missing Permissions…", action: #selector(onRequestAllPermsMenu), keyEquivalent: "")
            reqAllItem.target = self
            statusMenu.addItem(reqAllItem)
        }
        let permTitle = "Accessibility: \(axOn ? "✅ ON" : "⚠️ OFF (Click to open Settings)")"
        let permItem = NSMenuItem(title: permTitle, action: #selector(openAccessibilitySettings), keyEquivalent: "")
        permItem.target = self
        statusMenu.addItem(permItem)

        let srTitle = "Screen Recording: \(srOn ? "✅ ON" : "⚠️ OFF (Click to open Settings)")"
        let srItem = NSMenuItem(title: srTitle, action: #selector(openScreenRecordingSettings), keyEquivalent: "")
        srItem.target = self
        statusMenu.addItem(srItem)

        let micTitle = "Microphone: \(micOn ? "✅ ON" : "⚠️ \(microphoneStatusString().uppercased()) (Click)")"
        let micItem = NSMenuItem(title: micTitle, action: #selector(openMicrophoneSettings), keyEquivalent: "")
        micItem.target = self
        statusMenu.addItem(micItem)

        let revealItem = NSMenuItem(title: "Reveal SkydiveLive.app in Finder", action: #selector(onRevealAppMenu), keyEquivalent: "")
        revealItem.target = self
        statusMenu.addItem(revealItem)

        statusMenu.addItem(NSMenuItem.separator())
        let quitItem = NSMenuItem(title: "Quit Dovo Live Desktop", action: #selector(onQuitClicked), keyEquivalent: "q")
        quitItem.target = self
        statusMenu.addItem(quitItem)
    }

    private func handleRightOptionFlag(isDown: Bool) {
        let now = CFAbsoluteTimeGetCurrent()
        if isDown && !rightOptDown {
            rightOptDown = true
            rightOptDownAt = now
            emitter.emit(["event": "ptt_down", "displayId": screenDisplayID(cursorScreen())])
        } else if !isDown && rightOptDown {
            rightOptDown = false
            let heldMs = Int((now - rightOptDownAt) * 1000.0)
            if heldMs < 240 && (now - lastRightOptTapAt) < 0.42 {
                lastRightOptTapAt = 0
                emitter.emit(["event": "ptt_cancel"])
                emitter.emit(["event": "toggle_voice_mode"])
            } else {
                if heldMs < 240 {
                    lastRightOptTapAt = now
                }
                emitter.emit(["event": "ptt_up", "heldMs": heldMs, "displayId": screenDisplayID(cursorScreen())])
            }
        }
    }

    func handleTapEvent(type: CGEventType, event: CGEvent) -> Bool {
        let keyCode = Int(event.getIntegerValueField(.keyboardEventKeycode))
        let flags = event.flags
        let onlyOpt = flags.contains(.maskAlternate)
            && !flags.contains(.maskCommand)
            && !flags.contains(.maskControl)
            && !flags.contains(.maskShift)
        let noMods = !flags.contains(.maskAlternate)
            && !flags.contains(.maskCommand)
            && !flags.contains(.maskControl)
            && !flags.contains(.maskShift)

        if type == .flagsChanged && keyCode == 61 {
            handleRightOptionFlag(isDown: onlyOpt)
            return false
        }
        if type == .keyDown {
            // Option + Space -> swallow and toggle inline command bar
            if keyCode == 49 && onlyOpt {
                DispatchQueue.main.async {
                    if self.hudController.inputVisible {
                        self.hudController.hideInlineInput(restoreFocus: true)
                    } else {
                        self.hudController.showInlineInput()
                    }
                }
                return true
            }
            // Option + X -> swallow and toggle X-Ray Target Numbers
            if keyCode == 7 && onlyOpt {
                emitter.emit(["event": "toggle_xray", "displayId": screenDisplayID(cursorScreen())])
                return true
            }
            // During safety confirm: Y approves, Esc cancels (swallow both so active app never receives 'y'!)
            if hudController.activeConfirmId != nil {
                if keyCode == 53 {
                    DispatchQueue.main.async { self.hudController.handleConfirmShortcut(approved: false) }
                    return true
                }
                if keyCode == 16 && noMods {
                    DispatchQueue.main.async { self.hudController.handleConfirmShortcut(approved: true) }
                    return true
                }
            }
        }
        return false
    }

    private func teardownFallbackMonitors() {
        if let m = globalFlagsMonitor { NSEvent.removeMonitor(m); globalFlagsMonitor = nil }
        if let m = localFlagsMonitor { NSEvent.removeMonitor(m); localFlagsMonitor = nil }
        if let m = globalKeyMonitor { NSEvent.removeMonitor(m); globalKeyMonitor = nil }
        if let m = localKeyMonitor { NSEvent.removeMonitor(m); localKeyMonitor = nil }
    }

    private func upgradeToEventTapIfPossible() -> Bool {
        guard AXIsProcessTrusted() else { return false }
        let mask: CGEventMask = (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.flagsChanged.rawValue)
        let refcon = Unmanaged.passUnretained(self).toOpaque()
        guard let tap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: mask,
            callback: skydiveEventTapCallback,
            userInfo: refcon
        ) else {
            return false
        }
        teardownFallbackMonitors()
        eventTap = tap
        eventTapSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        if let src = eventTapSource {
            CFRunLoopAddSource(CFRunLoopGetMain(), src, .commonModes)
            CGEvent.tapEnable(tap: tap, enable: true)
            return true
        }
        return false
    }

    private func setupGlobalHotkeys() {
        // Prefer active CGEventTap when Accessibility is enabled (swallows ⌥Space, ⌥X, Y/Esc cleanly!)
        if upgradeToEventTapIfPossible() {
            return
        }

        // Fallback when Accessibility is OFF: NSEvent passive global + local monitors
        let handleFlags: (NSEvent) -> Void = { [weak self] ev in
            guard let self, ev.keyCode == 61 else { return }
            let mods = ev.modifierFlags.intersection([.option, .command, .control, .shift])
            self.handleRightOptionFlag(isDown: mods == .option)
        }

        let handleKey: (NSEvent) -> Void = { [weak self] ev in
            guard let self else { return }
            let mods = ev.modifierFlags.intersection([.option, .command, .control, .shift])
            if ev.keyCode == 49 && mods == .option {
                DispatchQueue.main.async { self.hudController.showInlineInput() }
                return
            }
            if ev.keyCode == 7 && mods == .option {
                emitter.emit(["event": "toggle_xray", "displayId": screenDisplayID(cursorScreen())])
                return
            }
            if self.hudController.activeConfirmId != nil {
                if ev.keyCode == 53 {
                    DispatchQueue.main.async { self.hudController.handleConfirmShortcut(approved: false) }
                } else if ev.keyCode == 16 && mods.isEmpty {
                    DispatchQueue.main.async { self.hudController.handleConfirmShortcut(approved: true) }
                }
            }
        }

        globalFlagsMonitor = NSEvent.addGlobalMonitorForEvents(matching: .flagsChanged, handler: handleFlags)
        localFlagsMonitor = NSEvent.addLocalMonitorForEvents(matching: .flagsChanged) { ev in
            handleFlags(ev)
            return ev
        }
        globalKeyMonitor = NSEvent.addGlobalMonitorForEvents(matching: .keyDown, handler: handleKey)
        localKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { ev in
            handleKey(ev)
            return ev
        }
    }

    private func startRpcLoop() {
        let decoder = JSONDecoder()
        emitter.startReadLoop(
            onLine: { [weak self] line in
                guard let data = line.data(using: .utf8),
                      let cmd = try? decoder.decode(RpcCommand.self, from: data) else { return }
                self?.handleRpc(cmd)
            },
            onClose: {
                DispatchQueue.main.async { NSApp.terminate(nil) }
            }
        )
    }

    func openFirstMissingPrivacyPane() {
        if !AXIsProcessTrusted() {
            openPrivacySettingsPane("Privacy_Accessibility")
        } else if !CGPreflightScreenCaptureAccess() {
            openPrivacySettingsPane("Privacy_ScreenCapture")
        } else if !microphoneGranted() {
            openPrivacySettingsPane("Privacy_Microphone")
        } else {
            openPrivacySettingsPane("Privacy_Accessibility")
        }
    }

    func requestAllMissingPermissions(openSettings: Bool) {
        let axBefore = AXIsProcessTrusted()
        let srBefore = CGPreflightScreenCaptureAccess()
        let micStatus = AVCaptureDevice.authorizationStatus(for: .audio)

        if !axBefore {
            let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            _ = AXIsProcessTrustedWithOptions(opts)
        }
        if !srBefore {
            _ = CGRequestScreenCaptureAccess()
        }
        if micStatus == .notDetermined {
            AVCaptureDevice.requestAccess(for: .audio) { [weak self] _ in
                DispatchQueue.main.async {
                    self?.rebuildMenu()
                }
            }
        }
        if openSettings && (!axBefore || !srBefore || micStatus == .denied || micStatus == .restricted) {
            // Brief 0.35s delay lets native macOS TCC dialogs appear first without being covered immediately
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
                self?.openFirstMissingPrivacyPane()
            }
        }
        rebuildMenu()
    }

    private func handleRpc(_ cmd: RpcCommand) {
        switch cmd.type {
        case "quit":
            DispatchQueue.main.async { NSApp.terminate(nil) }

        case "status":
            DispatchQueue.main.async {
                self.hudController.update(state: cmd.state, text: cmd.text, subtext: cmd.subtext, badge: cmd.badge, displayId: cmd.displayId)
                if let st = cmd.state {
                    switch st {
                    case "listening": self.statusItem.button?.title = "● Rec"
                    case "thinking":  self.statusItem.button?.title = "◐ Live"
                    case "acting":    self.statusItem.button?.title = "✦ Live"
                    case "confirm":   self.statusItem.button?.title = "⚠ Confirm"
                    default:          self.statusItem.button?.title = self.xrayActive ? "⊞ Live" : "◉ Live"
                    }
                }
            }

        case "confirm":
            DispatchQueue.main.async {
                let risk = (cmd.risk ?? "destructive").uppercased()
                let sum = cmd.summary ?? cmd.text ?? ""
                self.hudController.update(
                    state: "confirm",
                    text: "CONFIRM [\(risk)]: \(sum)",
                    subtext: cmd.subtext ?? "Say 'Yes'/'Cancel', click Confirm, or press Y / Esc",
                    badge: cmd.badge ?? "SHIELD",
                    displayId: cmd.displayId,
                    confirmId: cmd.confirmId ?? UUID().uuidString
                )
                self.statusItem.button?.title = "⚠ Confirm"
            }

        case "audio":
            DispatchQueue.main.async {
                self.hudController.updateAudio(level: cmd.level ?? 0.0, bars: cmd.bars)
            }

        case "annotate":
            DispatchQueue.main.async {
                if let ann = cmd.annotation {
                    let targetDid = ann.displayId ?? cmd.displayId ?? screenDisplayID(cursorScreen())
                    if let view = self.overlayViews[targetDid] ?? self.overlayViews.values.first {
                        // Cap concurrent annotations to keep overlay crisp
                        if view.activeAnnotations.count >= 6 {
                            view.activeAnnotations.removeFirst()
                        }
                        view.activeAnnotations.append((ann, Date()))
                        view.needsDisplay = true
                    }
                }
                if cmd.state != nil || cmd.text != nil || cmd.subtext != nil || cmd.badge != nil {
                    self.hudController.update(
                        state: cmd.state,
                        text: cmd.text,
                        subtext: cmd.subtext,
                        badge: cmd.badge,
                        displayId: cmd.annotation?.displayId ?? cmd.displayId
                    )
                }
            }

        case "set_xray":
            DispatchQueue.main.async {
                let tags = cmd.xrayTags ?? []
                let targetDid = cmd.displayId ?? screenDisplayID(cursorScreen())
                for (did, v) in self.overlayViews {
                    v.xrayTags = (did == targetDid) ? tags : []
                    v.needsDisplay = true
                }
                self.xrayActive = !tags.isEmpty
                self.hudController.updateXRayButton(self.xrayActive)
                self.statusItem.button?.title = self.xrayActive ? "⊞ Live" : "◉ Live"
                self.rebuildMenu()
            }

        case "clear_xray":
            DispatchQueue.main.async {
                for (_, v) in self.overlayViews {
                    v.xrayTags.removeAll()
                    v.needsDisplay = true
                }
                self.xrayActive = false
                self.hudController.updateXRayButton(false)
                self.statusItem.button?.title = "◉ Live"
                self.rebuildMenu()
            }

        case "clear":
            DispatchQueue.main.async {
                for (_, v) in self.overlayViews {
                    v.activeAnnotations.removeAll()
                    v.xrayTags.removeAll()
                    v.needsDisplay = true
                }
                self.xrayActive = false
                self.hudController.updateXRayButton(false)
                self.rebuildMenu()
            }

        case "set_meta":
            DispatchQueue.main.async {
                if let vm = cmd.voiceMode {
                    self.voiceMode = vm
                    self.hudController.updateVoiceMode(vm)
                }
                if let mn = cmd.micName { self.micName = mn }
                if let ms = cmd.mics { self.micOptions = ms }
                if let xa = cmd.xrayActive {
                    self.xrayActive = xa
                    self.hudController.updateXRayButton(xa)
                }
                if let ra = cmd.recentActions { self.recentActions = ra }
                self.rebuildMenu()
            }

        case "sound":
            DispatchQueue.main.async {
                if let name = cmd.soundName, let snd = NSSound(named: NSSound.Name(name)) {
                    snd.volume = 0.45
                    snd.play()
                }
            }

        case "check_perms":
            var out = currentPermissionSnapshot(eventTap: eventTap != nil)
            out["reqId"] = cmd.reqId ?? ""
            emitter.emit(out)

        case "request_perms":
            DispatchQueue.main.async {
                self.requestAllMissingPermissions(openSettings: true)
                var out = currentPermissionSnapshot(eventTap: self.eventTap != nil)
                out["reqId"] = cmd.reqId ?? ""
                emitter.emit(out)
            }

        case "get_context":
            DispatchQueue.main.async {
                var res = buildDesktopContext(requestedDisplayId: cmd.displayId)
                res["reqId"] = cmd.reqId ?? ""
                emitter.emit(res)
            }

        case "capture_ocr":
            let reqId = cmd.reqId ?? ""
            let targetDid = cmd.displayId ?? screenDisplayID(cursorScreen())
            let savePath = cmd.savePath
            let maxSide = cmd.maxSide ?? 1024
            let includeOcr = cmd.includeOcr ?? true
            Task {
                var res = await captureDisplayAndOcr(
                    displayId: targetDid,
                    savePath: savePath,
                    maxSide: maxSide,
                    includeOcr: includeOcr
                )
                res["reqId"] = reqId
                emitter.emit(res)
            }

        case "export_capture":
            let reqId = cmd.reqId ?? ""
            let cid = cmd.captureId ?? ""
            let savePath = cmd.savePath ?? ""
            let maxSide = cmd.maxSide ?? 1024
            DispatchQueue.global(qos: .userInitiated).async {
                guard !cid.isEmpty, !savePath.isEmpty, let entry = captureCache.fetch(cid) else {
                    emitter.emit(["reqId": reqId, "ok": false, "error": "capture_not_found"])
                    return
                }
                let ok = saveCGImageJpeg(entry.image, to: savePath, maxSide: maxSide)
                emitter.emit(["reqId": reqId, "ok": ok, "savedPath": ok ? savePath : "", "displayId": entry.displayId])
            }

        case "act":
            let reqId = cmd.reqId ?? ""
            DispatchQueue.global(qos: .userInteractive).async {
                var res: [String: Any]
                if let actionReq = cmd.action {
                    res = executeAction(actionReq)
                } else {
                    res = ["ok": false, "error": "missing action payload"]
                }
                res["reqId"] = reqId
                emitter.emit(res)
            }

        default:
            break
        }
    }

    @objc private func selectPttMode() {
        emitter.emit(["event": "set_voice_mode", "mode": "ptt"])
    }

    @objc private func selectHandsFreeMode() {
        emitter.emit(["event": "set_voice_mode", "mode": "handsfree"])
    }

    @objc private func toggleXRayFromMenu() {
        emitter.emit(["event": "toggle_xray", "displayId": screenDisplayID(cursorScreen())])
    }

    @objc private func onReplayRecent(_ sender: NSMenuItem) {
        let idx = sender.tag
        guard idx >= 0 && idx < recentActions.count else { return }
        emitter.emit(["event": "text_command", "text": recentActions[idx].command, "displayId": screenDisplayID(cursorScreen())])
    }

    @objc private func openCommandInput() {
        hudController.showInlineInput()
    }

    @objc private func onSelectMic(_ sender: NSMenuItem) {
        emitter.emit(["event": "select_mic", "micId": sender.tag])
    }

    @objc private func onRequestAllPermsMenu() {
        requestAllMissingPermissions(openSettings: true)
    }

    @objc private func onRevealAppMenu() {
        revealAppBundleInFinder()
    }

    @objc private func openAccessibilitySettings() {
        if !AXIsProcessTrusted() {
            let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            _ = AXIsProcessTrustedWithOptions(opts)
        }
        openPrivacySettingsPane("Privacy_Accessibility")
    }

    @objc private func openScreenRecordingSettings() {
        if !CGPreflightScreenCaptureAccess() {
            _ = CGRequestScreenCaptureAccess()
        }
        openPrivacySettingsPane("Privacy_ScreenCapture")
    }

    @objc private func openMicrophoneSettings() {
        if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
            AVCaptureDevice.requestAccess(for: .audio) { [weak self] _ in
                DispatchQueue.main.async { self?.rebuildMenu() }
            }
        }
        openPrivacySettingsPane("Privacy_Microphone")
    }

    @objc private func onQuitClicked() {
        emitter.emit(["event": "quit_requested"])
        emitter.close()
        NSApp.terminate(nil)
    }
}

// MARK: - CLI Entrypoint

func argValue(_ flag: String, in args: [String]) -> String? {
    guard let idx = args.firstIndex(of: flag), idx + 1 < args.count else { return nil }
    return args[idx + 1]
}

let args = CommandLine.arguments
if args.contains("--request-perms") {
    // Run on a live AppKit run loop briefly so macOS TCC prompts & System Settings actually open cleanly!
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    DispatchQueue.main.async {
        if !AXIsProcessTrusted() {
            let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            _ = AXIsProcessTrustedWithOptions(opts)
        }
        if !CGPreflightScreenCaptureAccess() {
            _ = CGRequestScreenCaptureAccess()
        }
        if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
            AVCaptureDevice.requestAccess(for: .audio) { _ in }
        }
        if !AXIsProcessTrusted() {
            openPrivacySettingsPane("Privacy_Accessibility")
        } else if !CGPreflightScreenCaptureAccess() {
            openPrivacySettingsPane("Privacy_ScreenCapture")
        } else if !microphoneGranted() {
            openPrivacySettingsPane("Privacy_Microphone")
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
            let out = currentPermissionSnapshot(eventTap: false)
            if let d = try? JSONSerialization.data(withJSONObject: out), let s = String(data: d, encoding: .utf8) {
                print(s)
            }
            NSApp.terminate(nil)
        }
    }
    app.run()
} else if args.contains("--check-perms") {
    let out = currentPermissionSnapshot(eventTap: false)
    if let d = try? JSONSerialization.data(withJSONObject: out), let s = String(data: d, encoding: .utf8) {
        print(s)
    }
    exit(0)
} else {
    if let sockPath = argValue("--socket", in: args) {
        if !emitter.connectUnixSocket(path: sockPath) {
            fputs("SkydiveLive: failed to connect Unix socket at \(sockPath)\n", stderr)
            exit(2)
        }
    }
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let delegate = SkydiveAppDelegate()
    if let ppidStr = argValue("--parent-pid", in: args), let ppid = Int32(ppidStr) {
        delegate.parentPid = ppid
    }
    app.delegate = delegate
    app.run()
}
