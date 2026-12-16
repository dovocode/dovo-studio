import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import QuartzCore
import Vision

// MARK: - Protocol Models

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
}

struct OverlayAnnotation: Codable {
    let style: String // "circle" | "box" | "arrow" | "ripple" | "danger"
    let x1: Double
    let y1: Double
    let x2: Double
    let y2: Double
    let label: String?
    let durationMs: Int?
}

struct HudCommand: Codable {
    let type: String // "status" | "annotate" | "clear" | "confirm" | "quit"
    let state: String? // "idle" | "listening" | "thinking" | "acting" | "confirm" | "escalate"
    let text: String?
    let subtext: String?
    let annotation: OverlayAnnotation?
}

struct ActionRequest: Codable {
    let action: String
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

// MARK: - Screen Coordinate Helpers

func activeScreen() -> NSScreen? {
    let mouse = NSEvent.mouseLocation
    if let hit = NSScreen.screens.first(where: { NSMouseInRect(mouse, $0.frame, false) }) {
        return hit
    }
    return NSScreen.main ?? NSScreen.screens.first
}

func primaryScreenFrame() -> CGRect {
    if let scr = activeScreen() {
        return scr.frame
    }
    return CGDisplayBounds(CGMainDisplayID())
}

func normToCGPoint(_ nx: Double, _ ny: Double) -> CGPoint {
    let bounds = CGDisplayBounds(CGMainDisplayID())
    let x = bounds.origin.x + (nx / 1000.0) * bounds.size.width
    let y = bounds.origin.y + (ny / 1000.0) * bounds.size.height
    return CGPoint(x: x, y: y)
}

func normToAppKitRect(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double) -> CGRect {
    let frame = primaryScreenFrame()
    let px1 = (x1 / 1000.0) * frame.width
    let px2 = (x2 / 1000.0) * frame.width
    // AppKit origin is bottom-left; normalized 0..1000 origin is top-left
    let pyTop = frame.height - (y1 / 1000.0) * frame.height
    let pyBot = frame.height - (y2 / 1000.0) * frame.height
    let minX = min(px1, px2)
    let minY = min(pyTop, pyBot)
    return CGRect(x: minX, y: minY, width: max(24, abs(px2 - px1)), height: max(24, abs(pyTop - pyBot)))
}

// MARK: - Accessibility Tree Dump (<5 ms)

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

func dumpFrontmostAxElements(maxNodes: Int = 260) -> [AxElementDTO] {
    guard AXIsProcessTrusted() else { return [] }
    guard let app = NSWorkspace.shared.frontmostApplication else { return [] }
    let appName = app.localizedName ?? "App"
    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    let bounds = CGDisplayBounds(CGMainDisplayID())
    guard bounds.width > 0, bounds.height > 0 else { return [] }

    var rootElements: [AXUIElement] = []
    var focusedWin: AnyObject?
    if AXUIElementCopyAttributeValue(appElem, kAXFocusedWindowAttribute as CFString, &focusedWin) == .success,
       let fw = focusedWin {
        rootElements.append(fw as! AXUIElement)
    } else {
        rootElements.append(appElem)
    }
    // Also include menu bar for quick menu lookups
    var menuBar: AnyObject?
    if AXUIElementCopyAttributeValue(appElem, kAXMenuBarAttribute as CFString, &menuBar) == .success,
       let mb = menuBar {
        rootElements.append(mb as! AXUIElement)
    }

    let interactiveRoles: Set<String> = [
        "AXButton", "AXLink", "AXMenuItem", "AXMenuBarItem", "AXRadioButton",
        "AXCheckBox", "AXTab", "AXPopUpButton", "AXTextField", "AXSearchField",
        "AXTextArea", "AXStaticText", "AXToolbar", "AXCell", "AXRow", "AXOutlineRow",
        "AXImage", "AXGroup", "AXDisclosureTriangle", "AXMenuButton", "AXComboBox"
    ]

    var queue: [(AXUIElement, Int)] = rootElements.map { ($0, 0) }
    var results: [AxElementDTO] = []
    var visited = 0
    var idx = 0

    while idx < queue.count && results.count < maxNodes && visited < 1600 {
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

        if !bestLabel.isEmpty && interactiveRoles.contains(role), let r = axRect(node) {
            let x1 = max(0, min(1000, ((r.minX - bounds.origin.x) / bounds.width) * 1000.0))
            let y1 = max(0, min(1000, ((r.minY - bounds.origin.y) / bounds.height) * 1000.0))
            let x2 = max(0, min(1000, ((r.maxX - bounds.origin.x) / bounds.width) * 1000.0))
            let y2 = max(0, min(1000, ((r.maxY - bounds.origin.y) / bounds.height) * 1000.0))
            if (x2 - x1) >= 2 && (y2 - y1) >= 2 {
                results.append(AxElementDTO(
                    role: role,
                    title: title,
                    label: bestLabel,
                    box: NormalizedRect(x1: round(x1 * 10) / 10, y1: round(y1 * 10) / 10, x2: round(x2 * 10) / 10, y2: round(y2 * 10) / 10),
                    app: appName
                ))
            }
        }

        if depth < 12 {
            for child in axChildren(node) {
                queue.append((child, depth + 1))
            }
        }
    }
    return results
}

// MARK: - Native macOS Vision OCR (<120 ms on Apple Silicon ANE/Metal, 0 MB download)

func runVisionOcr(imagePath: String) -> [AxElementDTO] {
    guard let img = NSImage(contentsOfFile: imagePath),
          let cgImg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        return []
    }
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .fast
    req.usesLanguageCorrection = false
    req.recognitionLanguages = ["en-US", "nl-NL", "de-DE", "fr-FR", "es-ES", "it-IT", "pl-PL", "pt-PT"]

    let handler = VNImageRequestHandler(cgImage: cgImg, options: [:])
    do {
        try handler.perform([req])
    } catch {
        return []
    }
    guard let obs = req.results else { return [] }
    var out: [AxElementDTO] = []
    for item in obs {
        guard let top = item.topCandidates(1).first else { continue }
        let text = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { continue }
        // Vision boundingBox origin is bottom-left [0..1]; convert to top-left [0..1000]
        let b = item.boundingBox
        let x1 = round(b.minX * 10000.0) / 10.0
        let x2 = round(b.maxX * 10000.0) / 10.0
        let y1 = round((1.0 - b.maxY) * 10000.0) / 10.0
        let y2 = round((1.0 - b.minY) * 10000.0) / 10.0
        out.append(AxElementDTO(
            role: "VisionOCR",
            title: text,
            label: text,
            box: NormalizedRect(x1: x1, y1: y1, x2: x2, y2: y2),
            app: "Screen"
        ))
    }
    return out
}

// MARK: - Native macOS Action Executor (CGEvent + NSWorkspace + AX)

let keyCodeMap: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19,
    "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28,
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
    // Post in small chunks so macOS apps never drop characters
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

func switchApplication(_ name: String) -> Bool {
    let target = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let aliases: [String: [String]] = [
        "vs code": ["visual studio code", "code"],
        "vscode": ["visual studio code", "code"],
        "chrome": ["google chrome"],
        "terminal": ["terminal", "ghostty", "iterm2", "warp"],
        "iterm": ["iterm2", "iterm"],
    ]
    let candidates = [target] + (aliases[target] ?? [])

    for running in NSWorkspace.shared.runningApplications {
        let loc = (running.localizedName ?? "").lowercased()
        if candidates.contains(where: { loc == $0 || loc.contains($0) }) {
            return running.activate(options: [.activateAllWindows])
        }
    }
    // Launch if not running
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

func manageFrontWindow(_ action: String) -> Bool {
    switch action {
    case "next_tab": return postHotkey("ctrl+tab")
    case "prev_tab": return postHotkey("ctrl+shift+tab")
    case "close_tab": return postHotkey("cmd+w")
    case "close_window": return postHotkey("cmd+shift+w")
    case "minimize": return postHotkey("cmd+m")
    default: break
    }
    guard AXIsProcessTrusted(), let app = NSWorkspace.shared.frontmostApplication else { return false }
    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    var winRef: AnyObject?
    guard AXUIElementCopyAttributeValue(appElem, kAXFocusedWindowAttribute as CFString, &winRef) == .success,
          let wf = winRef else { return false }
    let win = wf as! AXUIElement
    let screen = primaryScreenFrame()
    let menuH: CGFloat = 28
    let usableW = screen.width
    let usableH = screen.height - menuH

    var targetPt = CGPoint(x: 0, y: menuH)
    var targetSz = CGSize(width: usableW, height: usableH)
    switch action {
    case "tile_left":
        targetPt = CGPoint(x: 0, y: menuH)
        targetSz = CGSize(width: usableW / 2, height: usableH)
    case "tile_right":
        targetPt = CGPoint(x: usableW / 2, y: menuH)
        targetSz = CGSize(width: usableW / 2, height: usableH)
    case "maximize":
        targetPt = CGPoint(x: 0, y: menuH)
        targetSz = CGSize(width: usableW, height: usableH)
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
            "hint": "Enable your terminal app in System Settings -> Privacy & Security -> Accessibility"
        ]
    }
    switch req.action {
    case "click":
        guard let nx = req.x, let ny = req.y else { return ["ok": false, "error": "missing x/y"] }
        postMouseClick(at: normToCGPoint(nx, ny), clicks: 1, right: false)
        return ["ok": true]
    case "double_click":
        guard let nx = req.x, let ny = req.y else { return ["ok": false, "error": "missing x/y"] }
        postMouseClick(at: normToCGPoint(nx, ny), clicks: 2, right: false)
        return ["ok": true]
    case "right_click":
        guard let nx = req.x, let ny = req.y else { return ["ok": false, "error": "missing x/y"] }
        postMouseClick(at: normToCGPoint(nx, ny), clicks: 1, right: true)
        return ["ok": true]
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
        let ok = manageFrontWindow(req.windowAction ?? "")
        return ["ok": ok]
    case "clipboard_action":
        switch req.clipboardAction ?? "" {
        case "copy": return ["ok": postHotkey("cmd+c")]
        case "paste": return ["ok": postHotkey("cmd+v")]
        default: return ["ok": false, "error": "unsupported clipboard action"]
        }
    default:
        return ["ok": false, "error": "unknown action \(req.action)"]
    }
}

// MARK: - Skydive Floating Glass HUD View

final class SkydiveHudView: NSView {
    var isPrimaryScreen: Bool = true
    var hudState: String = "idle"
    var mainText: String = "Dovo Live Desktop · Ready"
    var subText: String = "Speak in any European language or type a command"
    var activeAnnotations: [(OverlayAnnotation, Date)] = []
    var pulsePhase: CGFloat = 0

    override var isOpaque: Bool { false }

    func stateColor(_ st: String) -> NSColor {
        switch st {
        case "listening": return NSColor(calibratedRed: 0.12, green: 0.85, blue: 0.98, alpha: 1.0)
        case "thinking":  return NSColor(calibratedRed: 0.65, green: 0.45, blue: 1.00, alpha: 1.0)
        case "acting":    return NSColor(calibratedRed: 0.16, green: 0.90, blue: 0.56, alpha: 1.0)
        case "confirm":   return NSColor(calibratedRed: 1.00, green: 0.27, blue: 0.34, alpha: 1.0)
        case "escalate":  return NSColor(calibratedRed: 1.00, green: 0.72, blue: 0.18, alpha: 1.0)
        default:          return NSColor(calibratedRed: 0.55, green: 0.62, blue: 0.72, alpha: 1.0)
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.clear.setFill()
        dirtyRect.fill()

        let now = Date()
        activeAnnotations.removeAll { item in
            let ttl = Double(item.0.durationMs ?? 3500) / 1000.0
            return now.timeIntervalSince(item.1) > ttl
        }

        // 1. Draw Spatial Overlays (circles, boxes, arrows, click ripples, danger shields) on primary screen only
        if isPrimaryScreen {
        for (ann, created) in activeAnnotations {
            let age = now.timeIntervalSince(created)
            let ttl = max(0.2, Double(ann.durationMs ?? 3500) / 1000.0)
            let fadeIn = min(1.0, age / 0.14)
            let fadeOut = min(1.0, max(0.0, (ttl - age) / 0.35))
            let alpha = CGFloat(min(fadeIn, fadeOut))
            let rect = normToAppKitRect(ann.x1, ann.y1, ann.x2, ann.y2)

            let accent: NSColor = (ann.style == "danger")
                ? NSColor(calibratedRed: 1.0, green: 0.25, blue: 0.32, alpha: alpha)
                : (ann.style == "ripple")
                    ? NSColor(calibratedRed: 0.16, green: 0.92, blue: 0.58, alpha: alpha)
                    : NSColor(calibratedRed: 0.15, green: 0.85, blue: 1.0, alpha: alpha)

            NSGraphicsContext.saveGraphicsState()
            let shadow = NSShadow()
            shadow.shadowBlurRadius = 18
            shadow.shadowColor = accent.withAlphaComponent(0.75 * alpha)
            shadow.set()

            if ann.style == "ripple" {
                let grow = CGFloat(age / ttl) * 28.0
                let cx = rect.midX
                let cy = rect.midY
                let r = 16.0 + grow
                let oval = NSBezierPath(ovalIn: CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2))
                oval.lineWidth = 3.5
                accent.setStroke()
                oval.stroke()
            } else if ann.style == "circle" {
                let pad: CGFloat = 10 + sin(pulsePhase) * 2.5
                let expanded = rect.insetBy(dx: -pad, dy: -pad)
                let oval = NSBezierPath(ovalIn: expanded)
                oval.lineWidth = 4.0
                accent.setStroke()
                oval.stroke()
                accent.withAlphaComponent(0.10 * alpha).setFill()
                oval.fill()
            } else if ann.style == "arrow" {
                // Draw bold pointer arrow aiming at element center from top-left offset
                let target = CGPoint(x: rect.midX, y: rect.midY)
                let start = CGPoint(x: max(40, target.x - 90), y: min(bounds.height - 40, target.y + 80))
                let path = NSBezierPath()
                path.move(to: start)
                path.line(to: target)
                path.lineWidth = 5.0
                path.lineCapStyle = .round
                accent.setStroke()
                path.stroke()
                // Arrowhead dot
                let dot = NSBezierPath(ovalIn: CGRect(x: target.x - 7, y: target.y - 7, width: 14, height: 14))
                accent.setFill()
                dot.fill()
            } else {
                // "box" or "danger"
                let pad: CGFloat = 6 + sin(pulsePhase) * 2.0
                let expanded = rect.insetBy(dx: -pad, dy: -pad)
                let rounded = NSBezierPath(roundedRect: expanded, xRadius: 10, yRadius: 10)
                rounded.lineWidth = 3.5
                accent.setStroke()
                rounded.stroke()
                accent.withAlphaComponent(0.14 * alpha).setFill()
                rounded.fill()
            }
            NSGraphicsContext.restoreGraphicsState()

            if let lbl = ann.label, !lbl.isEmpty {
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
                    .foregroundColor: NSColor.white.withAlphaComponent(alpha)
                ]
                let str = NSAttributedString(string: lbl, attributes: attrs)
                let sz = str.size()
                let pillRect = CGRect(
                    x: max(16, min(bounds.width - sz.width - 36, rect.midX - sz.width / 2 - 12)),
                    y: min(bounds.height - 42, rect.maxY + 14),
                    width: sz.width + 24,
                    height: sz.height + 10
                )
                let pill = NSBezierPath(roundedRect: pillRect, xRadius: 12, yRadius: 12)
                NSColor(calibratedWhite: 0.08, alpha: 0.88 * alpha).setFill()
                pill.fill()
                accent.withAlphaComponent(0.9 * alpha).setStroke()
                pill.lineWidth = 1.5
                pill.stroke()
                str.draw(at: CGPoint(x: pillRect.minX + 12, y: pillRect.minY + 5))
            }
        }
        }

        // 2. Draw Floating Bottom-Center Glass Island Pill
        let accent = stateColor(hudState)
        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 15, weight: .semibold),
            .foregroundColor: NSColor.white
        ]
        let subAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedSystemFont(ofSize: 11.5, weight: .medium),
            .foregroundColor: NSColor(calibratedWhite: 0.80, alpha: 0.92)
        ]
        let titleStr = NSAttributedString(string: mainText, attributes: titleAttrs)
        let subStr = NSAttributedString(string: subText, attributes: subAttrs)
        let contentW = max(titleStr.size().width, subStr.size().width)
        let pillW = min(bounds.width - 80, max(360, contentW + 84))
        let pillH: CGFloat = 62
        let pillRect = CGRect(x: (bounds.width - pillW) / 2, y: 34, width: pillW, height: pillH)

        NSGraphicsContext.saveGraphicsState()
        let pillShadow = NSShadow()
        pillShadow.shadowBlurRadius = 26
        pillShadow.shadowOffset = NSSize(width: 0, height: -6)
        pillShadow.shadowColor = NSColor.black.withAlphaComponent(0.55)
        pillShadow.set()

        let bg = NSBezierPath(roundedRect: pillRect, xRadius: 22, yRadius: 22)
        let bgFill = (hudState == "confirm")
            ? NSColor(calibratedRed: 0.22, green: 0.04, blue: 0.07, alpha: 0.92)
            : NSColor(calibratedRed: 0.07, green: 0.09, blue: 0.13, alpha: 0.88)
        bgFill.setFill()
        bg.fill()
        NSGraphicsContext.restoreGraphicsState()

        accent.withAlphaComponent(0.75).setStroke()
        bg.lineWidth = (hudState == "confirm") ? 2.2 : 1.4
        bg.stroke()

        // Pulsing Orb
        let orbR: CGFloat = 8.5 + (hudState == "listening" || hudState == "thinking" ? sin(pulsePhase * 2) * 2.5 : 0)
        let orbCenter = CGPoint(x: pillRect.minX + 30, y: pillRect.midY)
        let halo = NSBezierPath(ovalIn: CGRect(x: orbCenter.x - orbR - 5, y: orbCenter.y - orbR - 5, width: (orbR + 5) * 2, height: (orbR + 5) * 2))
        accent.withAlphaComponent(0.24).setFill()
        halo.fill()
        let orb = NSBezierPath(ovalIn: CGRect(x: orbCenter.x - orbR, y: orbCenter.y - orbR, width: orbR * 2, height: orbR * 2))
        accent.setFill()
        orb.fill()

        titleStr.draw(at: CGPoint(x: pillRect.minX + 54, y: pillRect.midY + 2))
        subStr.draw(at: CGPoint(x: pillRect.minX + 54, y: pillRect.midY - 17))
    }
}

final class OverlayAppDelegate: NSObject, NSApplicationDelegate {
    var windows: [NSWindow] = []
    var hudViews: [SkydiveHudView] = []
    var timer: Timer?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let screens = NSScreen.screens.isEmpty ? [NSScreen.main].compactMap { $0 } : NSScreen.screens
        for (idx, scr) in screens.enumerated() {
            let frame = scr.frame
            let win = NSWindow(
                contentRect: frame,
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

            let view = SkydiveHudView(frame: CGRect(origin: .zero, size: frame.size))
            view.isPrimaryScreen = (idx == 0)
            win.contentView = view
            win.orderFrontRegardless()
            windows.append(win)
            hudViews.append(view)
        }

        timer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
            guard let self else { return }
            for v in self.hudViews {
                v.pulsePhase += 0.12
                v.needsDisplay = true
            }
        }

        // Read JSON-line commands from stdin on background queue
        DispatchQueue.global(qos: .userInteractive).async { [weak self] in
            let decoder = JSONDecoder()
            while let line = readLine() {
                guard let data = line.data(using: .utf8),
                      let cmd = try? decoder.decode(HudCommand.self, from: data) else { continue }
                DispatchQueue.main.async {
                    guard let self else { return }
                    if cmd.type == "quit" {
                        NSApp.terminate(nil)
                        return
                    }
                    for v in self.hudViews {
                        switch cmd.type {
                        case "clear":
                            v.activeAnnotations.removeAll()
                        case "status", "confirm":
                            if let st = cmd.state { v.hudState = st }
                            if let t = cmd.text { v.mainText = t }
                            if let sub = cmd.subtext { v.subText = sub }
                            if let ann = cmd.annotation {
                                v.activeAnnotations.append((ann, Date()))
                            }
                        case "annotate":
                            if let ann = cmd.annotation {
                                v.activeAnnotations.append((ann, Date()))
                            }
                            if let st = cmd.state { v.hudState = st }
                            if let t = cmd.text { v.mainText = t }
                            if let sub = cmd.subtext { v.subText = sub }
                        default:
                            break
                        }
                        v.needsDisplay = true
                    }
                }
            }
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }
}

// MARK: - CLI Entrypoint

let args = CommandLine.arguments
if args.contains("--request-perms") {
    let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    let ax = AXIsProcessTrustedWithOptions(opts)
    let screen = CGRequestScreenCaptureAccess()
    let out: [String: Any] = ["accessibility": ax, "screenRecording": screen, "screens": NSScreen.screens.count]
    if let d = try? JSONSerialization.data(withJSONObject: out), let s = String(data: d, encoding: .utf8) {
        print(s)
    }
    exit(0)
} else if args.contains("--check-perms") {
    let ax = AXIsProcessTrusted()
    let screen = CGPreflightScreenCaptureAccess()
    let out: [String: Any] = ["accessibility": ax, "screenRecording": screen, "screens": NSScreen.screens.count]
    if let d = try? JSONSerialization.data(withJSONObject: out), let s = String(data: d, encoding: .utf8) {
        print(s)
    }
    exit(0)
} else if let idx = args.firstIndex(of: "--vision-ocr"), idx + 1 < args.count {
    let elements = runVisionOcr(imagePath: args[idx + 1])
    let enc = JSONEncoder()
    if let d = try? enc.encode(elements), let s = String(data: d, encoding: .utf8) {
        print(s)
    } else {
        print("[]")
    }
    exit(0)
} else if args.contains("--ax-dump") {
    let elements = dumpFrontmostAxElements()
    let enc = JSONEncoder()
    if let d = try? enc.encode(elements), let s = String(data: d, encoding: .utf8) {
        print(s)
    } else {
        print("[]")
    }
    exit(0)
} else if let idx = args.firstIndex(of: "--act"), idx + 1 < args.count {
    let raw = args[idx + 1]
    if let data = raw.data(using: .utf8), let req = try? JSONDecoder().decode(ActionRequest.self, from: data) {
        let res = executeAction(req)
        if let d = try? JSONSerialization.data(withJSONObject: res), let s = String(data: d, encoding: .utf8) {
            print(s)
        }
        exit(0)
    } else {
        print("{\"ok\":false,\"error\":\"invalid action json\"}")
        exit(1)
    }
} else {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let delegate = OverlayAppDelegate()
    app.delegate = delegate
    app.run()
}
