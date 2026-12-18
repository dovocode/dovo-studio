import UIKit

private enum KeyboardLayer: Equatable {
  case letters
  case numbers
  case symbols
}

private enum ShiftMode: Equatable {
  case lower
  case once
  case capsLock
}

private enum OverlayPanel: Equatable {
  case none
  case clipboard
  case snippets
  case quickAI
  case quickThread
}

private enum ThreadPickerMode: Equatable {
  case none
  case machine
  case project
  case model
}

private enum DictationPhase: Equatable {
  case idle
  case preparing
  case recording
  case transcribing
  case error(String)
}

private enum KeyKind: Equatable {
  case character(String)
  case shift
  case backspace
  case modeSwitch(String)
  case subSwitch(String)
  case space
  case returnKey
}

private extension UIColor {
  convenience init?(dovoHex: String) {
    var s = dovoHex.trimmingCharacters(in: .whitespacesAndNewlines)
    if s.hasPrefix("#") { s.removeFirst() }
    guard s.count == 6 || s.count == 8, let value = UInt64(s, radix: 16) else { return nil }
    if s.count == 6 {
      let r = CGFloat((value >> 16) & 0xff) / 255.0
      let g = CGFloat((value >> 8) & 0xff) / 255.0
      let b = CGFloat(value & 0xff) / 255.0
      self.init(red: r, green: g, blue: b, alpha: 1.0)
    } else {
      let r = CGFloat((value >> 24) & 0xff) / 255.0
      let g = CGFloat((value >> 16) & 0xff) / 255.0
      let b = CGFloat((value >> 8) & 0xff) / 255.0
      let a = CGFloat(value & 0xff) / 255.0
      self.init(red: r, green: g, blue: b, alpha: a)
    }
  }
}

private struct KeyboardPalette {
  let background: UIColor
  let appBackground: UIColor
  let keyBg: UIColor
  let keyPressedBg: UIColor
  let modifierBg: UIColor
  let modifierPressedBg: UIColor
  let accentBg: UIColor
  let selectionBg: UIColor
  let onAccent: UIColor
  let successBg: UIColor
  let dangerBg: UIColor
  let textPrimary: UIColor
  let textSecondary: UIColor
  let textMuted: UIColor
  let surface: UIColor
  let surfaceElevated: UIColor
  let border: UIColor
  let keyShadow: UIColor
  let calloutBg: UIColor

  static func resolve(dark: Bool, theme: KeyboardThemePalette? = nil) -> KeyboardPalette {
    let modeColors = dark ? theme?.dark : theme?.light
    if dark {
      let appBg = modeColors.flatMap { UIColor(dovoHex: $0.background) }
        ?? UIColor(red: 0.051, green: 0.063, blue: 0.082, alpha: 1.0)
      let surface = modeColors.flatMap { UIColor(dovoHex: $0.surface) }
        ?? UIColor(red: 0.078, green: 0.094, blue: 0.125, alpha: 1.0)
      let elevated = modeColors.flatMap { UIColor(dovoHex: $0.elevated) }
        ?? UIColor(red: 0.110, green: 0.129, blue: 0.169, alpha: 1.0)
      let border = modeColors.flatMap { UIColor(dovoHex: $0.border) }
        ?? UIColor(red: 0.165, green: 0.192, blue: 0.243, alpha: 1.0)
      let textPrimary = modeColors.flatMap { UIColor(dovoHex: $0.text) }
        ?? UIColor(red: 0.961, green: 0.969, blue: 0.984, alpha: 1.0)
      let textMuted = modeColors.flatMap { UIColor(dovoHex: $0.muted) }
        ?? UIColor(red: 0.561, green: 0.596, blue: 0.663, alpha: 1.0)
      let accent = modeColors.flatMap { UIColor(dovoHex: $0.accent) }
        ?? UIColor(red: 0.435, green: 0.659, blue: 0.875, alpha: 1.0)
      let selection = modeColors.flatMap { UIColor(dovoHex: $0.selection) }
        ?? accent.withAlphaComponent(0.20)
      let onAccent = modeColors.flatMap { UIColor(dovoHex: $0.onAccent) }
        ?? UIColor(red: 0.035, green: 0.063, blue: 0.098, alpha: 1.0)
      return KeyboardPalette(
        background: .clear,
        appBackground: appBg,
        keyBg: UIColor(white: 1.0, alpha: 0.24),
        keyPressedBg: UIColor(white: 1.0, alpha: 0.42),
        modifierBg: UIColor(white: 1.0, alpha: 0.11),
        modifierPressedBg: UIColor(white: 1.0, alpha: 0.26),
        accentBg: accent,
        selectionBg: selection,
        onAccent: onAccent,
        successBg: UIColor(red: 0.290, green: 0.816, blue: 0.502, alpha: 1.0),
        dangerBg: UIColor(red: 0.937, green: 0.267, blue: 0.267, alpha: 1.0),
        textPrimary: textPrimary,
        textSecondary: textPrimary.withAlphaComponent(0.78),
        textMuted: textMuted,
        surface: surface.withAlphaComponent(0.97),
        surfaceElevated: elevated,
        border: border,
        keyShadow: UIColor(white: 0.0, alpha: 0.32),
        calloutBg: UIColor(red: 0.24, green: 0.24, blue: 0.26, alpha: 0.98)
      )
    } else {
      let appBg = modeColors.flatMap { UIColor(dovoHex: $0.background) }
        ?? UIColor(red: 0.965, green: 0.973, blue: 0.984, alpha: 1.0)
      let surface = modeColors.flatMap { UIColor(dovoHex: $0.surface) }
        ?? UIColor.white
      let elevated = modeColors.flatMap { UIColor(dovoHex: $0.elevated) }
        ?? UIColor(red: 0.945, green: 0.957, blue: 0.976, alpha: 1.0)
      let border = modeColors.flatMap { UIColor(dovoHex: $0.border) }
        ?? UIColor(red: 0.847, green: 0.875, blue: 0.914, alpha: 1.0)
      let textPrimary = modeColors.flatMap { UIColor(dovoHex: $0.text) }
        ?? UIColor(red: 0.075, green: 0.090, blue: 0.118, alpha: 1.0)
      let textMuted = modeColors.flatMap { UIColor(dovoHex: $0.muted) }
        ?? UIColor(red: 0.420, green: 0.455, blue: 0.518, alpha: 1.0)
      let accent = modeColors.flatMap { UIColor(dovoHex: $0.accent) }
        ?? UIColor(red: 0.16, green: 0.46, blue: 0.86, alpha: 1.0)
      let selection = modeColors.flatMap { UIColor(dovoHex: $0.selection) }
        ?? accent.withAlphaComponent(0.14)
      let onAccent = modeColors.flatMap { UIColor(dovoHex: $0.onAccent) }
        ?? UIColor.white
      return KeyboardPalette(
        background: .clear,
        appBackground: appBg,
        keyBg: UIColor(white: 1.0, alpha: 0.96),
        keyPressedBg: UIColor(red: 0.85, green: 0.87, blue: 0.91, alpha: 1.0),
        modifierBg: UIColor(red: 0.678, green: 0.698, blue: 0.745, alpha: 0.72),
        modifierPressedBg: UIColor(red: 0.58, green: 0.60, blue: 0.65, alpha: 0.88),
        accentBg: accent,
        selectionBg: selection,
        onAccent: onAccent,
        successBg: UIColor(red: 0.086, green: 0.639, blue: 0.290, alpha: 1.0),
        dangerBg: UIColor(red: 0.86, green: 0.18, blue: 0.18, alpha: 1.0),
        textPrimary: textPrimary,
        textSecondary: textPrimary.withAlphaComponent(0.74),
        textMuted: textMuted,
        surface: surface.withAlphaComponent(0.98),
        surfaceElevated: elevated,
        border: border,
        keyShadow: UIColor(white: 0.0, alpha: 0.16),
        calloutBg: UIColor.white
      )
    }
  }
}

private func harnessBrandColor(for iconProvider: String?, fallback: UIColor) -> UIColor {
  switch (iconProvider ?? "").lowercased() {
  case "claude":
    return UIColor(red: 0.851, green: 0.467, blue: 0.341, alpha: 1.0) // #D97757
  case "vibe":
    return UIColor(red: 0.976, green: 0.451, blue: 0.086, alpha: 1.0) // #F97316
  case "antigravity":
    return UIColor(red: 0.435, green: 0.659, blue: 0.910, alpha: 1.0) // Ice blue
  case "codex":
    return UIColor(red: 0.063, green: 0.639, blue: 0.498, alpha: 1.0) // Emerald
  case "opencode":
    return UIColor(red: 0.655, green: 0.545, blue: 0.980, alpha: 1.0) // Violet
  case "cursor":
    return UIColor(red: 0.220, green: 0.741, blue: 0.973, alpha: 1.0) // Sky
  case "copilot":
    return UIColor(red: 0.376, green: 0.647, blue: 0.980, alpha: 1.0) // Blue
  case "pi":
    return UIColor(red: 0.961, green: 0.620, blue: 0.043, alpha: 1.0) // Amber
  default:
    return fallback
  }
}

private func harnessSymbolName(for iconProvider: String?) -> String {
  switch (iconProvider ?? "").lowercased() {
  case "claude":
    return "sun.max.fill"
  case "antigravity":
    return "triangle.fill"
  case "codex":
    return "cpu.fill"
  case "opencode":
    return "chevron.left.forwardslash.chevron.right"
  case "cursor":
    return "cursorarrow"
  case "copilot":
    return "airplane"
  case "vibe":
    return "waveform"
  default:
    return "sparkles"
  }
}

// MARK: - Lightweight Precomputed-Shadow Keycap View

private final class KeyCapView: UIView {
  let kind: KeyKind
  let titleLabel = UILabel()
  let iconView = UIImageView()
  var rowIndex: Int = 0
  var isNumberRowKey: Bool = false

  var normalBg: UIColor = .clear {
    didSet { if !isPressed { backgroundColor = normalBg } }
  }
  var pressedBg: UIColor = .clear {
    didSet { if isPressed { backgroundColor = pressedBg } }
  }
  var isPressed: Bool = false {
    didSet {
      guard oldValue != isPressed else { return }
      backgroundColor = isPressed ? pressedBg : normalBg
    }
  }
  var titleVerticalOffset: CGFloat = 0 {
    didSet {
      if oldValue != titleVerticalOffset {
        setNeedsLayout()
      }
    }
  }

  private var lastShadowBounds: CGRect = .zero

  init(kind: KeyKind) {
    self.kind = kind
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    layer.cornerRadius = 8.5
    layer.cornerCurve = .continuous
    layer.shadowOffset = CGSize(width: 0, height: 1)
    layer.shadowRadius = 0.4
    layer.shadowOpacity = 1.0
    clipsToBounds = false

    titleLabel.textAlignment = .center
    titleLabel.adjustsFontSizeToFitWidth = false
    titleLabel.isUserInteractionEnabled = false
    addSubview(titleLabel)

    iconView.contentMode = .center
    iconView.isUserInteractionEnabled = false
    addSubview(iconView)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if bounds != lastShadowBounds {
      lastShadowBounds = bounds
      layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: layer.cornerRadius).cgPath
    }
    titleLabel.frame = bounds.offsetBy(dx: 0, dy: titleVerticalOffset)
    iconView.frame = bounds
  }
}

// MARK: - Reusable Key Preview

private final class KeyCalloutView: UIView {
  private let label = UILabel()
  private var lastBounds: CGRect = .zero

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    isHidden = true
    layer.cornerRadius = 11
    layer.cornerCurve = .continuous
    layer.shadowColor = UIColor.black.cgColor
    layer.shadowOpacity = 0.28
    layer.shadowRadius = 6
    layer.shadowOffset = CGSize(width: 0, height: 3)

    label.textAlignment = .center
    label.font = .systemFont(ofSize: 32, weight: .regular)
    addSubview(label)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if bounds != lastBounds {
      lastBounds = bounds
      layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: layer.cornerRadius).cgPath
    }
    label.frame = bounds
  }

  func show(text: String, above keyFrame: CGRect, in containerBounds: CGRect, palette: KeyboardPalette) {
    label.text = text
    label.textColor = palette.textPrimary
    backgroundColor = palette.calloutBg
    let width = max(keyFrame.width + 16, 48)
    let height = min(54, keyFrame.minY + 42)
    let rawX = keyFrame.midX - width * 0.5
    let clampedX = max(2, min(containerBounds.width - width - 2, rawX))
    let y = max(-42, keyFrame.minY - height - 4)
    frame = CGRect(x: clampedX, y: y, width: width, height: height)
    isHidden = false
  }

  func hide() {
    isHidden = true
  }
}

// MARK: - Bilingual EN/NL Spatial Gravity & QWERTY Distance Scoring

private enum TypingGeometry {
  // Normalized QWERTY key positions (column, row) for fast spatial proximity scoring.
  static let positions: [Character: (x: Double, y: Double)] = [
    "q": (0.0, 0), "w": (1.0, 0), "e": (2.0, 0), "r": (3.0, 0), "t": (4.0, 0),
    "y": (5.0, 0), "u": (6.0, 0), "i": (7.0, 0), "o": (8.0, 0), "p": (9.0, 0),
    "a": (0.5, 1), "s": (1.5, 1), "d": (2.5, 1), "f": (3.5, 1), "g": (4.5, 1),
    "h": (5.5, 1), "j": (6.5, 1), "k": (7.5, 1), "l": (8.5, 1),
    "z": (1.5, 2), "x": (2.5, 2), "c": (3.5, 2), "v": (4.5, 2), "b": (5.5, 2),
    "n": (6.5, 2), "m": (7.5, 2),
  ]

  // High-frequency English + Dutch bigrams used ONLY to break ambiguous edge-border ties.
  private static let highFreqBigrams: Set<String> = [
    // Core English + shared EN/NL bigrams
    "th", "he", "in", "er", "an", "re", "on", "at", "en", "nd", "ti", "es", "or", "te", "of",
    "ed", "is", "it", "al", "ar", "st", "to", "nt", "ng", "se", "ha", "as", "ou", "io", "le",
    "ve", "co", "me", "de", "hi", "ri", "ro", "ic", "ne", "ea", "ra", "ce", "li", "ch", "ll",
    "be", "ma", "si", "om", "ur", "ca", "el", "ta", "la", "ns", "di", "fo", "ho", "pe", "ec",
    "pr", "no", "ct", "us", "ac", "ot", "il", "tr", "ly", "nc", "et", "ut", "ss", "so", "rs",
    "un", "lo", "wa", "ge", "ie", "wh", "ee", "wi", "em", "ad", "ol", "rt", "po", "we", "na",
    "ul", "ni", "ts", "mo", "ow", "pa", "im", "mi", "ai", "sh", "ir", "su", "id", "os", "iv",
    "ia", "am", "fi", "ci", "vi", "pl", "ig", "tu", "ev", "ld", "ry", "mp", "fe", "bl", "ab",
    "gh", "ty", "op", "wo", "sa", "ay", "ex", "ke", "fr", "oo", "av", "ag", "if", "ap", "gr",
    "qu", "ck", "kn", "ph", "sp", "sw", "br", "cr", "dr", "fl", "gl", "sl", "st", "wr",
    // High-frequency Dutch bigrams
    "ij", "aa", "oe", "ui", "eu", "ei", "je", "ik", "va", "da", "ze", "op", "me", "ni", "et",
    "oo", "ee", "uu", "dt", "ng", "nk", "sc", "ch", "kt", "rd", "rg", "rk", "rm", "rn", "rp",
    "rt", "st", "vr", "wr", "zw", "kn", "vl", "sl", "sn", "sm", "tw", "dw", "kw", "ge", "be",
    "ve", "te", "de", "he", "we", "ze", "ne", "me", "ke", "le", "re", "se", "pe", "je",
  ]

  static func bigramBonus(prev: Character?, next: String) -> CGFloat {
    guard let prev, let nextChar = next.lowercased().first else { return 0 }
    let key = "\(prev.lowercased())\(nextChar)"
    return highFreqBigrams.contains(key) ? 3.5 : 0
  }

  static func keyDistance(_ a: Character, _ b: Character) -> Double {
    if a == b { return 0 }
    guard let pa = positions[a], let pb = positions[b] else { return 1.5 }
    let dx = pa.x - pb.x
    let dy = pa.y - pb.y
    return hypot(dx, dy)
  }

  /// Weighted QWERTY Damerau-Levenshtein distance between typed word and candidate.
  static func spatialEditCost(typed: String, candidate: String) -> Double {
    let a = Array(typed.lowercased())
    let b = Array(candidate.lowercased())
    let n = a.count
    let m = b.count
    guard abs(n - m) <= 2 else { return 99.0 }
    var dp = Array(repeating: Array(repeating: 0.0, count: m + 1), count: n + 1)
    for i in 0...n { dp[i][0] = Double(i) * 0.85 }
    for j in 0...m { dp[0][j] = Double(j) * 0.85 }
    for i in 1...n {
      for j in 1...m {
        let subCost: Double
        if a[i - 1] == b[j - 1] {
          subCost = 0
        } else {
          let dist = keyDistance(a[i - 1], b[j - 1])
          if dist <= 1.25 {
            subCost = 0.38
          } else if dist <= 1.85 {
            subCost = 0.72
          } else {
            subCost = 1.45
          }
        }
        var best = min(
          dp[i - 1][j] + 0.80,       // extra letter typed
          min(
            dp[i][j - 1] + 0.80,     // missed letter
            dp[i - 1][j - 1] + subCost
          )
        )
        if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
          best = min(best, dp[i - 2][j - 2] + 0.45) // adjacent transposition
        }
        dp[i][j] = best
      }
    }
    return dp[n][m]
  }
}

// MARK: - Zero-Dead-Zone Multi-Touch Key Grid with Two-Thumb Rollover

private final class KeyboardTouchGridView: UIView {
  struct AccentPopupState {
    let container: UIView
    let labels: [UILabel]
    let variants: [String]
    var selectedIndex: Int
  }

  private struct ActiveTouch {
    let touch: UITouch
    let startPoint: CGPoint
    var key: KeyCapView
    var hasSlidToDifferentKey = false
    var isScrubbingSpace = false
    var scrubAccumulator: CGFloat = 0
    var longPressWorkItem: DispatchWorkItem?
  }

  var onCharacterCommit: ((String) -> Void)?
  var onShiftDown: (() -> Void)?
  var onBackspaceStep: (() -> Void)?
  var onBackspaceEnd: (() -> Void)?
  var onBackspaceWordDelete: (() -> Void)?
  var onModeSwitch: ((String) -> Void)?
  var onSubSwitch: ((String) -> Void)?
  var onSpaceCommit: (() -> Void)?
  var onTrackpadActivated: (() -> Void)?
  var onSpaceScrub: ((Int) -> Void)?
  var onReturnCommit: (() -> Void)?
  var onTouchDownHaptic: (() -> Void)?
  var isAccentEnabled: ((String) -> [String]?)?
  var displayTitleForChar: ((String) -> String)?
  var isUppercaseActive: (() -> Bool)?
  var canScrubSpace: (() -> Bool)?
  var isKeyPreviewEnabled: (() -> Bool)?
  var previousTypedCharacter: (() -> Character?)?

  private var rows: [[KeyCapView]] = []
  private var allKeys: [KeyCapView] = []
  private var rowFrames: [CGRect] = []
  private(set) var characterKeys: [KeyCapView] = []
  private(set) var shiftKey: KeyCapView?
  private(set) var backspaceKey: KeyCapView?
  private(set) var spaceKey: KeyCapView?
  private(set) var returnKey: KeyCapView?
  let spaceLangLabel = UILabel()

  private var currentLayer: KeyboardLayer = .letters
  private var showNumberRow: Bool = false
  private var currentPalette: KeyboardPalette = KeyboardPalette.resolve(dark: true)
  private var activeTouch: ActiveTouch?
  var isTrackingTouch: Bool { activeTouch != nil }
  private var accentPopup: AccentPopupState?
  private let calloutView = KeyCalloutView()

  private var backspaceRepeatCount = 0
  private var backspaceRepeatTimer: Timer?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isMultipleTouchEnabled = true
    isExclusiveTouch = false
    clipsToBounds = false
    backgroundColor = .clear

    spaceLangLabel.isUserInteractionEnabled = false
    spaceLangLabel.textAlignment = .right

    addSubview(calloutView)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func configure(layer: KeyboardLayer, showNumberRow: Bool = false, palette: KeyboardPalette) {
    cancelAllTouches()
    currentLayer = layer
    self.showNumberRow = showNumberRow
    currentPalette = palette

    for key in allKeys {
      key.removeFromSuperview()
    }
    spaceLangLabel.removeFromSuperview()
    rowFrames.removeAll()
    rows.removeAll()
    allKeys.removeAll()
    characterKeys.removeAll()
    shiftKey = nil
    backspaceKey = nil
    spaceKey = nil
    returnKey = nil

    switch layer {
    case .letters:
      if showNumberRow {
        let numRow = makeCharRow(["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"], rowIndex: 0)
        for key in numRow { key.isNumberRowKey = true }
        rows = [
          numRow,
          makeCharRow(["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"], rowIndex: 1),
          makeCharRow(["a", "s", "d", "f", "g", "h", "j", "k", "l"], rowIndex: 2),
          makeThirdLetterRow(rowIndex: 3),
          makeBottomRow(modeTitle: "123", rowIndex: 4),
        ]
      } else {
        rows = [
          makeCharRow(["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"], rowIndex: 0),
          makeCharRow(["a", "s", "d", "f", "g", "h", "j", "k", "l"], rowIndex: 1),
          makeThirdLetterRow(rowIndex: 2),
          makeBottomRow(modeTitle: "123", rowIndex: 3),
        ]
      }
    case .numbers:
      rows = [
        makeCharRow(["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"], rowIndex: 0),
        makeCharRow(["-", "/", ":", ";", "(", ")", "€", "&", "@", "\""], rowIndex: 1),
        makeThirdSymbolRow(subTitle: "#+=", rowIndex: 2),
        makeBottomRow(modeTitle: "ABC", rowIndex: 3),
      ]
    case .symbols:
      rows = [
        makeCharRow(["[", "]", "{", "}", "#", "%", "^", "*", "+", "="], rowIndex: 0),
        makeCharRow(["_", "\\", "|", "~", "<", ">", "$", "£", "¥", "•"], rowIndex: 1),
        makeThirdSymbolRow(subTitle: "123", rowIndex: 2),
        makeBottomRow(modeTitle: "ABC", rowIndex: 3),
      ]
    }

    for row in rows {
      for key in row {
        allKeys.append(key)
        insertSubview(key, belowSubview: calloutView)
      }
    }
    if let space = spaceKey {
      space.addSubview(spaceLangLabel)
    }
    applyPalette(palette)
    setNeedsLayout()
  }

  private func makeCharRow(_ chars: [String], rowIndex: Int) -> [KeyCapView] {
    chars.map { ch in
      let view = KeyCapView(kind: .character(ch))
      view.rowIndex = rowIndex
      view.accessibilityLabel = ch
      characterKeys.append(view)
      return view
    }
  }

  private func makeThirdLetterRow(rowIndex: Int) -> [KeyCapView] {
    let shift = KeyCapView(kind: .shift)
    shift.rowIndex = rowIndex
    shift.accessibilityLabel = "Shift"
    shiftKey = shift

    let letters = makeCharRow(["z", "x", "c", "v", "b", "n", "m"], rowIndex: rowIndex)

    let backspace = KeyCapView(kind: .backspace)
    backspace.rowIndex = rowIndex
    backspace.accessibilityLabel = "Delete"
    backspace.iconView.image = UIImage(
      systemName: "delete.left",
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .regular)
    )
    backspaceKey = backspace

    return [shift] + letters + [backspace]
  }

  private func makeThirdSymbolRow(subTitle: String, rowIndex: Int) -> [KeyCapView] {
    let sub = KeyCapView(kind: .subSwitch(subTitle))
    sub.rowIndex = rowIndex
    sub.accessibilityLabel = subTitle
    sub.titleLabel.text = subTitle
    sub.titleLabel.font = .systemFont(ofSize: 15, weight: .medium)

    let punct = makeCharRow([".", ",", "?", "!", "'"], rowIndex: rowIndex)

    let backspace = KeyCapView(kind: .backspace)
    backspace.rowIndex = rowIndex
    backspace.accessibilityLabel = "Delete"
    backspace.iconView.image = UIImage(
      systemName: "delete.left",
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .regular)
    )
    backspaceKey = backspace

    return [sub] + punct + [backspace]
  }

  private func makeBottomRow(modeTitle: String, rowIndex: Int) -> [KeyCapView] {
    let mode = KeyCapView(kind: .modeSwitch(modeTitle))
    mode.rowIndex = rowIndex
    mode.accessibilityLabel = modeTitle
    mode.titleLabel.text = modeTitle
    mode.titleLabel.font = .systemFont(ofSize: 16, weight: .regular)

    let space = KeyCapView(kind: .space)
    space.rowIndex = rowIndex
    space.accessibilityLabel = "Space"
    spaceKey = space

    let ret = KeyCapView(kind: .returnKey)
    ret.rowIndex = rowIndex
    ret.accessibilityLabel = "Return"
    returnKey = ret

    return [mode, space, ret]
  }

  func applyPalette(_ p: KeyboardPalette) {
    currentPalette = p
    for key in allKeys {
      switch key.kind {
      case .character, .space:
        key.normalBg = p.keyBg
        key.pressedBg = p.keyPressedBg
        key.titleLabel.textColor = p.textPrimary
        key.iconView.tintColor = p.textPrimary
        key.layer.shadowColor = p.keyShadow.cgColor
      case .shift, .backspace, .modeSwitch, .subSwitch:
        key.normalBg = p.modifierBg
        key.pressedBg = p.modifierPressedBg
        key.titleLabel.textColor = p.textPrimary
        key.iconView.tintColor = p.textPrimary
        key.layer.shadowColor = p.keyShadow.cgColor
      case .returnKey:
        key.pressedBg = p.modifierPressedBg
        key.layer.shadowColor = p.keyShadow.cgColor
      }
    }
  }

  func updateCharacterTitles(uppercase: Bool, layer: KeyboardLayer) {
    let font =
      (layer == .letters && !uppercase)
      ? UIFont.systemFont(ofSize: 24, weight: .regular)
      : UIFont.systemFont(ofSize: 22, weight: .regular)
    let numberRowFont = UIFont.systemFont(ofSize: 17, weight: .regular)
    let yOffset: CGFloat = (layer == .letters && !uppercase) ? -1.5 : 0
    for key in characterKeys {
      guard case .character(let base) = key.kind else { continue }
      if key.isNumberRowKey {
        key.titleLabel.text = base
        key.titleLabel.font = numberRowFont
        key.titleVerticalOffset = 0
      } else {
        key.titleLabel.text = layer == .letters ? (uppercase ? base.uppercased() : base.lowercased()) : base
        key.titleLabel.font = font
        key.titleVerticalOffset = yOffset
      }
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard (rows.count == 4 || rows.count == 5), bounds.width > 0, bounds.height > 0 else { return }

    let hasNumberRow = rows.count == 5
    let offset = hasNumberRow ? 1 : 0
    let sideInset: CGFloat = 4
    let topGrace: CGFloat = 6
    let bottomGrace: CGFloat = 4
    let hGap: CGFloat = 6
    let vGap: CGFloat = 12
    let contentW = bounds.width - sideInset * 2
    let usableH = max(120, bounds.height - topGrace - bottomGrace)
    let unitW = (contentW - 9 * hGap) / 10.0

    let rowH: CGFloat
    if hasNumberRow {
      let numRowH: CGFloat = 34
      let numRowGap: CGFloat = 8
      let remainingH = max(120, usableH - numRowH - numRowGap)
      rowH = floor((remainingH - 3 * vGap) / 4.0)
      var frames: [CGRect] = [CGRect(x: 0, y: topGrace, width: bounds.width, height: numRowH)]
      for idx in 0..<4 {
        let y = topGrace + numRowH + numRowGap + CGFloat(idx) * (rowH + vGap)
        frames.append(CGRect(x: 0, y: y, width: bounds.width, height: rowH))
      }
      rowFrames = frames
      layoutCenteredKeys(rows[0], y: rowFrames[0].minY, height: numRowH, keyWidth: unitW, hGap: hGap)
    } else {
      rowH = floor((usableH - 3 * vGap) / 4.0)
      rowFrames = (0..<4).map { idx in
        CGRect(x: 0, y: topGrace + CGFloat(idx) * (rowH + vGap), width: bounds.width, height: rowH)
      }
    }

    // Main Row 0: 10 equal keys
    layoutCenteredKeys(rows[offset], y: rowFrames[offset].minY, height: rowH, keyWidth: unitW, hGap: hGap)

    // Main Row 1: 9 keys staggered by half pitch (letters) or 10 keys (numbers/symbols)
    layoutCenteredKeys(rows[offset + 1], y: rowFrames[offset + 1].minY, height: rowH, keyWidth: unitW, hGap: hGap)

    // Main Row 2: Apple-calibrated Shift (44pt) + clean visual gap + 7 letters + clean visual gap + Backspace (44pt)
    let row2 = rows[offset + 2]
    let y2 = rowFrames[offset + 2].minY
    if currentLayer == .letters, row2.count == 9 {
      let lettersW = 7 * unitW + 6 * hGap
      let lettersStartX = (bounds.width - lettersW) * 0.5
      let sideSpace = lettersStartX - sideInset
      let modW = max(40, min(46, sideSpace - 10))
      row2[0].frame = CGRect(x: sideInset, y: y2, width: modW, height: rowH)
      for i in 0..<7 {
        let x = lettersStartX + CGFloat(i) * (unitW + hGap)
        row2[i + 1].frame = CGRect(x: x, y: y2, width: unitW, height: rowH)
      }
      row2[8].frame = CGRect(x: bounds.width - sideInset - modW, y: y2, width: modW, height: rowH)
    } else if row2.count == 7 {
      let modW = floor(contentW * 0.145)
      let modGap: CGFloat = 10
      let punctTotalW = contentW - modW * 2 - modGap * 2
      let punctW = (punctTotalW - 4 * hGap) / 5.0
      row2[0].frame = CGRect(x: sideInset, y: y2, width: modW, height: rowH)
      let startX = sideInset + modW + modGap
      for i in 0..<5 {
        row2[i + 1].frame = CGRect(x: startX + CGFloat(i) * (punctW + hGap), y: y2, width: punctW, height: rowH)
      }
      row2[6].frame = CGRect(x: bounds.width - sideInset - modW, y: y2, width: modW, height: rowH)
    }

    // Main Row 3: Apple-calibrated 123/ABC (24%) + Space (52%) + Return (24%)
    let row3 = rows[offset + 3]
    let y3 = rowFrames[offset + 3].minY
    if row3.count == 3 {
      let leftW = floor(contentW * 0.24)
      let rightW = floor(contentW * 0.24)
      let spaceW = contentW - leftW - rightW - 2 * hGap
      row3[0].frame = CGRect(x: sideInset, y: y3, width: leftW, height: rowH)
      row3[1].frame = CGRect(x: sideInset + leftW + hGap, y: y3, width: spaceW, height: rowH)
      row3[2].frame = CGRect(x: bounds.width - sideInset - rightW, y: y3, width: rightW, height: rowH)

      spaceLangLabel.frame = CGRect(x: spaceW - 52, y: rowH - 20, width: 44, height: 16)
    }
  }

  private func layoutCenteredKeys(
    _ keys: [KeyCapView],
    y: CGFloat,
    height: CGFloat,
    keyWidth: CGFloat,
    hGap: CGFloat
  ) {
    guard !keys.isEmpty else { return }
    let totalW = CGFloat(keys.count) * keyWidth + CGFloat(keys.count - 1) * hGap
    let startX = (bounds.width - totalW) * 0.5
    for (idx, key) in keys.enumerated() {
      key.frame = CGRect(
        x: startX + CGFloat(idx) * (keyWidth + hGap),
        y: y,
        width: keyWidth,
        height: height
      )
    }
  }

  // MARK: - Zero-Dead-Zone Nearest-Key Hit Testing with Grace Space, Parallax & Bigram Gravity

  private func nearestKey(at point: CGPoint, applyGravity: Bool = true) -> KeyCapView? {
    // A rolling Space can switch from symbols to letters before UIKit's next layout pass.
    if rowFrames.isEmpty { layoutIfNeeded() }
    guard !rows.isEmpty, rowFrames.count == rows.count else { return nil }

    let bottomRowFrame = rowFrames[rowFrames.count - 1]
    // Apply subtle -2.5pt thumb-parallax compensation ONLY above the bottom row so taps near
    // Spacebar's top edge are never pushed upward into v/b/n. Give Spacebar +2pt top grace too.
    let bestRow: Int
    if point.y >= bottomRowFrame.minY - 2.0 {
      bestRow = rows.count - 1
    } else {
      let adjustedY = point.y - 2.5
      var chosen = 0
      var bestRowDist = CGFloat.greatestFiniteMagnitude
      for idx in 0..<(rowFrames.count - 1) {
        let rf = rowFrames[idx]
        let dist: CGFloat
        if adjustedY < rf.minY {
          dist = rf.minY - adjustedY
        } else if adjustedY > rf.maxY {
          dist = adjustedY - rf.maxY
        } else {
          dist = 0
        }
        if dist < bestRowDist {
          bestRowDist = dist
          chosen = idx
        }
      }
      bestRow = chosen
    }
    let row = rows[bestRow]

    // Bottom row (123/ABC, Space, Return): use true edge boundaries (NEVER midX on unequal widths!)
    // and give Space generous +5pt grace on both sides so Space taps never misfire into 123 or Return.
    if bestRow == rows.count - 1, row.count == 3 {
      let spaceFrame = row[1].frame
      if point.x >= spaceFrame.minX - 5.0 && point.x <= spaceFrame.maxX + 5.0 {
        return row[1]
      }
      return point.x < spaceFrame.minX ? row[0] : row[2]
    }

    // Shift/Backspace row: split visual gutters cleanly at midpoint with +2pt grace protecting
    // `z` and `m` so aiming for `m` never accidentally triggers Backspace.
    if bestRow == rows.count - 2, row.count >= 3 {
      let leftBoundary = (row[0].frame.maxX + row[1].frame.minX) * 0.5 - 1.5
      let rightBoundary = (row[row.count - 2].frame.maxX + row[row.count - 1].frame.minX) * 0.5 + 2.0
      if point.x < leftBoundary { return row.first }
      if point.x >= rightBoundary { return row.last }
      // Inside the letter/punctuation span on row 2, only compare the inner character keys.
      let innerKeys = Array(row[1..<(row.count - 1)])
      return nearestCharacterKey(in: innerKeys, atX: point.x, applyGravity: applyGravity)
    }

    return nearestCharacterKey(in: row, atX: point.x, applyGravity: applyGravity)
  }

  private func nearestCharacterKey(
    in keys: [KeyCapView],
    atX x: CGFloat,
    applyGravity: Bool
  ) -> KeyCapView? {
    var bestKey: KeyCapView?
    var bestCenterDist = CGFloat.greatestFiniteMagnitude
    var secondKey: KeyCapView?
    var secondCenterDist = CGFloat.greatestFiniteMagnitude

    for key in keys {
      let d = abs(x - key.frame.midX)
      if d < bestCenterDist {
        secondKey = bestKey
        secondCenterDist = bestCenterDist
        bestKey = key
        bestCenterDist = d
      } else if d < secondCenterDist {
        secondKey = key
        secondCenterDist = d
      }
    }

    // Apply lightweight EN/NL bigram gravity ONLY in the ambiguous edge zone between two
    // horizontally adjacent letter keys — never overrides a clear tap inside a key's core.
    if applyGravity,
      currentLayer == .letters,
      let primary = bestKey,
      let neighbor = secondKey,
      case .character(let ch1) = primary.kind,
      case .character(let ch2) = neighbor.kind,
      !primary.isNumberRowKey,
      !neighbor.isNumberRowKey,
      bestCenterDist > primary.frame.width * 0.36
    {
      let prevChar = previousTypedCharacter?()
      let score1 = bestCenterDist - TypingGeometry.bigramBonus(prev: prevChar, next: ch1)
      let score2 = secondCenterDist - TypingGeometry.bigramBonus(prev: prevChar, next: ch2)
      if score2 < score1 {
        return neighbor
      }
    }
    return bestKey
  }

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    // Capture touches right up to the left/right screen bezels and bottom edge without
    // encroaching on the top bar above the key grid.
    let expanded = CGRect(
      x: bounds.minX - 10,
      y: bounds.minY,
      width: bounds.width + 20,
      height: bounds.height + 10
    )
    return expanded.contains(point)
  }

  // MARK: - Multi-Touch Handling with Two-Thumb Rollover & Tap-Landing Hysteresis

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches.sorted(by: { $0.timestamp < $1.timestamp }) {
      // Retire the older touch entirely. Its later movement or lift must have no effect.
      if let previous = activeTouch?.touch {
        finishTouch(previous, commit: true)
      }
      let loc = touch.location(in: self)
      guard let key = nearestKey(at: loc, applyGravity: true) else { continue }
      onTouchDownHaptic?()
      key.isPressed = true
      var state = ActiveTouch(touch: touch, startPoint: loc, key: key)
      switch key.kind {
      case .backspace:
        onBackspaceStep?()
        startBackspaceRepeat()
      case .shift:
        onShiftDown?()
      case .modeSwitch(let title):
        onModeSwitch?(title)
      case .subSwitch(let title):
        onSubSwitch?(title)
      case .character(let ch):
        showCallout(for: key)
        state.longPressWorkItem = scheduleAccentWorkItem(for: touch, key: key, baseChar: ch)
      case .space:
        if canScrubSpace?() == true {
          let work = DispatchWorkItem { [weak self, weak touch] in
            guard let self, let touch, self.activeTouch?.touch === touch,
              self.canScrubSpace?() == true else { return }
            self.activeTouch?.isScrubbingSpace = true
            self.onTrackpadActivated?()
          }
          state.longPressWorkItem = work
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.30, execute: work)
        }
      case .returnKey:
        break
      }
      activeTouch = state
    }
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches {
      guard var state = activeTouch, state.touch === touch else { continue }
      let loc = touch.location(in: self)

      if accentPopup != nil {
        updateAccentSelection(at: loc)
        continue
      }

      if state.isScrubbingSpace {
        state.scrubAccumulator += loc.x - touch.previousLocation(in: self).x
        let steps = Int(state.scrubAccumulator / 9)
        state.scrubAccumulator -= CGFloat(steps) * 9
        activeTouch = state
        if steps != 0 { onSpaceScrub?(steps) }
        continue
      }

      guard case .character = state.key.kind else { continue }
      // Prevent slight thumb rolls while lifting from switching to a neighboring key:
      // require a deliberate >= 18pt slide before allowing slide-to-another-key selection.
      if !state.hasSlidToDifferentKey {
        let dragDist = hypot(loc.x - state.startPoint.x, loc.y - state.startPoint.y)
        if dragDist < 18 { continue }
      }
      guard let nextKey = nearestKey(at: loc, applyGravity: false), nextKey !== state.key else { continue }
      if case .character(let nextChar) = nextKey.kind,
        nextKey.frame.insetBy(dx: 3, dy: 3).contains(loc)
      {
        state.longPressWorkItem?.cancel()
        state.key.isPressed = false
        nextKey.isPressed = true
        state.key = nextKey
        state.hasSlidToDifferentKey = true
        showCallout(for: nextKey)
        state.longPressWorkItem = scheduleAccentWorkItem(for: touch, key: nextKey, baseChar: nextChar)
        activeTouch = state
      }
    }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches { finishTouch(touch, commit: true) }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches { finishTouch(touch, commit: false) }
  }

  func cancelAllTouches() {
    if let touch = activeTouch?.touch { finishTouch(touch, commit: false) }
  }

  private func finishTouch(_ touch: UITouch, commit: Bool) {
    guard let state = activeTouch, state.touch === touch else { return }
    activeTouch = nil
    state.longPressWorkItem?.cancel()
    state.key.isPressed = false
    if state.key.kind == .backspace {
      stopBackspaceRepeat()
      onBackspaceEnd?()
    }
    calloutView.hide()
    if let popup = accentPopup {
      dismissAccentPopup()
      if commit { onCharacterCommit?(popup.variants[popup.selectedIndex]) }
      return
    }
    guard commit, !state.isScrubbingSpace else { return }
    switch state.key.kind {
    case .character(let ch):
      onCharacterCommit?(displayTitleForChar?(ch) ?? ch)
    case .space:
      onSpaceCommit?()
    case .returnKey:
      onReturnCommit?()
    default:
      break
    }
  }

  private func showCallout(for key: KeyCapView) {
    guard isKeyPreviewEnabled?() ?? true else { return }
    guard case .character(let ch) = key.kind else { return }
    let text = displayTitleForChar?(ch) ?? ch
    calloutView.show(text: text, above: key.frame, in: bounds, palette: currentPalette)
  }

  // MARK: - Accelerating Backspace Repeat

  private func startBackspaceRepeat() {
    backspaceRepeatCount = 0
    let timer = Timer(fire: Date(timeIntervalSinceNow: 0.30), interval: 0.060, repeats: true) {
      [weak self] timer in
      MainActor.assumeIsolated {
        guard let self, self.backspaceRepeatTimer === timer else {
          timer.invalidate()
          return
        }
        self.backspaceRepeatCount += 1
        if self.backspaceRepeatCount > 14 {
          self.onBackspaceWordDelete?()
        } else {
          self.onBackspaceStep?()
        }
      }
    }
    backspaceRepeatTimer = timer
    RunLoop.main.add(timer, forMode: .common)
  }

  private func stopBackspaceRepeat() {
    backspaceRepeatTimer?.invalidate()
    backspaceRepeatTimer = nil
  }

  // MARK: - Slide-to-Pick Long-Press Accents

  private func scheduleAccentWorkItem(
    for touch: UITouch,
    key: KeyCapView,
    baseChar: String
  ) -> DispatchWorkItem? {
    guard let rawVariants = isAccentEnabled?(baseChar), !rawVariants.isEmpty else { return nil }
    let work = DispatchWorkItem { [weak self, weak touch] in
      guard let self, let touch, self.activeTouch?.touch === touch, self.activeTouch?.key === key else { return }
      let upper = self.isUppercaseActive?() ?? false
      let baseDisplay = upper ? baseChar.uppercased() : baseChar.lowercased()
      let variants = [baseDisplay] + rawVariants.map { upper ? $0.uppercased() : $0 }
      self.calloutView.hide()
      self.onTouchDownHaptic?()
      self.showAccentPopup(for: key, variants: variants)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.34, execute: work)
    return work
  }

  private func showAccentPopup(for key: KeyCapView, variants: [String]) {
    dismissAccentPopup()
    let p = currentPalette
    let itemW: CGFloat = 34
    let itemH: CGFloat = 42
    let padX: CGFloat = 6
    let padY: CGFloat = 4
    let popupW = CGFloat(variants.count) * itemW + padX * 2
    let popupH = itemH + padY * 2

    let rawX = key.frame.midX - popupW * 0.5
    let clampedX = max(4, min(bounds.width - popupW - 4, rawX))
    let y = max(-42, key.frame.minY - popupH - 6)

    let container = UIView(frame: CGRect(x: clampedX, y: y, width: popupW, height: popupH))
    container.backgroundColor = p.calloutBg
    container.layer.cornerRadius = 11
    container.layer.cornerCurve = .continuous
    container.layer.borderWidth = 1
    container.layer.borderColor = p.border.cgColor
    container.layer.shadowColor = UIColor.black.cgColor
    container.layer.shadowOpacity = 0.35
    container.layer.shadowRadius = 8
    container.layer.shadowOffset = CGSize(width: 0, height: 4)
    container.isUserInteractionEnabled = false

    var labels: [UILabel] = []
    for (idx, ch) in variants.enumerated() {
      let lbl = UILabel(
        frame: CGRect(x: padX + CGFloat(idx) * itemW, y: padY, width: itemW, height: itemH)
      )
      lbl.text = ch
      lbl.textAlignment = .center
      lbl.font = .systemFont(ofSize: 21, weight: .regular)
      lbl.layer.cornerRadius = 7
      lbl.layer.cornerCurve = .continuous
      lbl.clipsToBounds = true
      container.addSubview(lbl)
      labels.append(lbl)
    }

    addSubview(container)
    let defaultIdx = variants.count > 1 ? 1 : 0
    accentPopup = AccentPopupState(
      container: container,
      labels: labels,
      variants: variants,
      selectedIndex: defaultIdx
    )
    styleAccentLabels()
  }

  private func updateAccentSelection(at point: CGPoint) {
    guard var popup = accentPopup else { return }
    let localX = point.x - popup.container.frame.minX - 6
    let itemW: CGFloat = 34
    let idx = max(0, min(popup.variants.count - 1, Int(floor(localX / itemW))))
    if idx != popup.selectedIndex {
      popup.selectedIndex = idx
      accentPopup = popup
      styleAccentLabels()
    }
  }

  private func styleAccentLabels() {
    guard let popup = accentPopup else { return }
    let p = currentPalette
    for (idx, lbl) in popup.labels.enumerated() {
      if idx == popup.selectedIndex {
        lbl.backgroundColor = p.accentBg
        lbl.textColor = p.onAccent
      } else {
        lbl.backgroundColor = .clear
        lbl.textColor = p.textPrimary
      }
    }
  }

  func dismissAccentPopup() {
    accentPopup?.container.removeFromSuperview()
    accentPopup = nil
  }
}

// MARK: - Main Keyboard View Controller

final class KeyboardViewController: UIInputViewController {
  private let store = KeyboardSharedStore()
  private let localTranscriber = KeyboardLocalSpeechTranscriber()
  private let lexiconQueue = DispatchQueue(
    label: "com.dovo.keyboard.suggestions",
    qos: .userInitiated
  )
  private let textChecker = UITextChecker()
  private let hapticLight = UIImpactFeedbackGenerator(style: .light)
  private let hapticMedium = UIImpactFeedbackGenerator(style: .medium)

  private var microphone: KeyboardMicrophone?
  private var dictationPhase: DictationPhase = .idle {
    didSet { if dictationPhase != oldValue { updateMicButtonAppearance() } }
  }
  private var dictationSessionId: UUID?
  private var dictationSamples: [Float] = []
  private var dictationSeconds: Double = 0
  private var dictationTargetLabel: String = "Dovo"
  private var dictationTargetMachine: KeyboardMachineItem?
  private var dictationErrorResetWorkItem: DispatchWorkItem?

  private var config = KeyboardConfig.defaultValue
  private var catalog: KeyboardRuntimeCatalog?
  private var clipboardEntries: [KeyboardClipboardEntry] = []
  private var snippets: [KeyboardSnippet] = []
  private var pendingDictation: KeyboardPendingDictation?

  private var layerMode: KeyboardLayer = .letters
  private var shiftMode: ShiftMode = .lower
  private var activeOverlay: OverlayPanel = .none
  private var activeLanguage: String = "en"

  // Dirty-tracking caches so fast typing never triggers redundant UIKit work.
  private var renderedShiftMode: ShiftMode?
  private var renderedLayerMode: KeyboardLayer?
  private var renderedShowNumberRow: Bool?
  private var renderedKeyHeight: String?
  private var renderedReturnType: UIReturnKeyType?
  private var suggestionGeneration: Int = 0
  private var suggestionDebounceWorkItem: DispatchWorkItem?
  private var currentSuggestions: [String] = []
  private var currentSuggestionWord: String = ""
  private var currentAutoCorrectCandidate: String?
  private var lastAutoCorrection: (original: String, corrected: String)?
  private var lastTypedChar: Character?
  private var lexiconEntries: [(input: String, output: String)] = []
  private var replacements: [String: String] = [:]
  private var isOtpField = false
  private var lastSeenPasteboardChangeCount: Int = -1
  private var dismissedPasteboardChangeCount: Int = -1
  private var quickPasteText: String?
  private var quickPasteOtpCode: String?
  private var lastShiftTapTime: TimeInterval = 0
  private var lastSpaceTapTime: TimeInterval = 0
  private var ownEditTimestamp: TimeInterval = 0

  // Inline Quick-Start Thread state.
  private var selectedMachineId: String?
  private var selectedProjectId: String?
  private var selectedModelId: String?
  private var selectedReasoning: String = ""
  private var modelPickerHarnessFilter: String = "all"
  private var threadPromptText: String = ""
  private var threadAttachment: KeyboardAttachmentPayload?
  private var threadPickerMode: ThreadPickerMode = .none
  private var threadBusy: Bool = false
  private var threadStatusMessage: String?
  private var threadCreatedId: String?
  private var threadCreatedMachineId: String?

  // Inline Quick AI state.
  private var quickAiBusy: Bool = false
  private var quickAiResult: String?
  private var quickAiError: String?
  private var quickAiCustomMode = false {
    didSet {
      guard quickAiCustomMode != oldValue else { return }
      if dictationSessionId != nil { cancelDictation() }
      updateReturnKeyAppearance(force: true)
      updateTopBarLeftContent()
      scheduleSuggestionsRefresh(immediate: false)
    }
  }
  private var quickAiCustomPrompt: String = ""

  // Layout containers.
  private var rootHeightConstraint: NSLayoutConstraint?
  private var keyGridHeightConstraint: NSLayoutConstraint?
  private var bottomStripHeightConstraint: NSLayoutConstraint?
  private let rootStack = UIStackView()
  private let topBar = UIView()
  private let leftStatusArea = UIView()
  private let suggestionsStack = UIStackView()
  private var suggestionButtons: [UIButton] = []
  private let languageButton = UIButton(type: .system)
  private let quickPasteButton = UIButton(type: .system)
  private let pendingDictationButton = UIButton(type: .system)
  private let dictationHudStack = UIStackView()
  private let dictationDotView = UIView()
  private let dictationStatusLabel = UILabel()
  private let dictationCancelButton = UIButton(type: .system)

  private let toolbarButtonsStack = UIStackView()
  private var toolbarPanelButtons: [(OverlayPanel, UIButton)] = []
  private let micButtonContainer = UIView()
  private let micBackdropView = UIView()
  private let micIconView = UIImageView()
  private let micSpinner = UIActivityIndicatorView(style: .medium)

  private let overlayContainer = UIView()
  private var overlayHeightConstraint: NSLayoutConstraint?
  private let keyGrid = KeyboardTouchGridView()
  private let bottomStrip = UIView()
  private let globeButton = UIButton(type: .system)
  private weak var threadPromptLabel: UILabel?
  private weak var threadStartButton: UIButton?
  private weak var threadClearButton: UIButton?
  private weak var quickAiPromptLabel: UILabel?

  private var isDarkAppearance: Bool {
    textDocumentProxy.keyboardAppearance == .dark
      || traitCollection.userInterfaceStyle == .dark
  }

  private var palette = KeyboardPalette.resolve(dark: false)

  private static let accentMap: [String: [String]] = [
    "a": ["á", "ä", "à", "â", "å", "ã"],
    "e": ["é", "ë", "è", "ê", "ē"],
    "i": ["í", "ï", "ì", "î", "ī"],
    "o": ["ó", "ö", "ò", "ô", "ø", "õ"],
    "u": ["ú", "ü", "ù", "û", "ū"],
    "c": ["ç", "ć", "č"],
    "n": ["ñ", "ń"],
    "s": ["ß", "ś", "š"],
    "y": ["ÿ", "ý"],
    ".": ["…", "/", ":", "@"],
    "-": ["–", "—", "_"],
  ]

  override func viewDidLoad() {
    super.viewDidLoad()
    config = store.loadConfig()
    loadSupplementaryLexicon()
    setupMicrophone()
    setupHierarchy()
    wireKeyGridCallbacks()
    rebuildKeyLayer(force: true)
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    reloadSharedState()
    if config.hapticFeedback && config.hapticStrength != "off" {
      if config.hapticStrength == "medium" { hapticMedium.prepare() }
      else { hapticLight.prepare() }
    }
    store.writeHeartbeat(hasFullAccess: hasFullAccess)
    if renderedShowNumberRow != config.showNumberRow {
      rebuildKeyLayer(force: true)
    } else if renderedKeyHeight != config.keyHeight {
      updateHeights()
    }
    updateGlobeVisibility()
    applyTheme()
    syncMicrophoneAvailability()
    scheduleSuggestionsRefresh(immediate: true, updateCapitalization: true)
    if activeOverlay != .none {
      rebuildOverlay()
    }
  }

  override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge {
    [.left, .right, .bottom]
  }

  private func disableSystemEdgeGestureDelay() {
    guard let recognizers = view.window?.gestureRecognizers else { return }
    for recognizer in recognizers {
      recognizer.delaysTouchesBegan = false
    }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    disableSystemEdgeGestureDelay()
    setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    disableSystemEdgeGestureDelay()
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    keyGrid.cancelAllTouches()
    cancelSuggestionWork()
    if dictationPhase != .idle {
      cancelDictation()
    }
    microphone?.setReady(false)
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    guard isViewLoaded, traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) else { return }
    applyTheme()
    if activeOverlay != .none {
      rebuildOverlay()
    }
  }

  override func textDidChange(_ textInput: UITextInput?) {
    super.textDidChange(textInput)
    guard !keyGrid.isTrackingTouch, CACurrentMediaTime() - ownEditTimestamp >= 0.08 else { return }
    updateReturnKeyAppearance()
    let wasOtpField = isOtpField
    isOtpField = config.quickPasteBar && textDocumentProxy.textContentType == .oneTimeCode
    if isOtpField && !wasOtpField {
      refreshPasteboardQuickSuggestion()
      updateTopBarLeftContent()
    }
    scheduleSuggestionsRefresh(immediate: false, updateCapitalization: true)
  }

  private func reloadSharedState() {
    config = store.loadConfig()
    activeLanguage = config.language == "nl" ? "nl" : "en"
    isOtpField = config.quickPasteBar && textDocumentProxy.textContentType == .oneTimeCode
    refreshPasteboardQuickSuggestion()
    snippets = store.loadSnippets()
    catalog = store.loadCatalog()
    pendingDictation = store.peekPendingDictation()
    ensureValidThreadSelections()
  }

  private func loadSupplementaryLexicon() {
    requestSupplementaryLexicon { [weak self] lexicon in
      let mapped = lexicon.entries.compactMap { entry -> (input: String, output: String)? in
        let input = entry.userInput.trimmingCharacters(in: .whitespacesAndNewlines)
        let output = entry.documentText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !output.isEmpty else { return nil }
        return (input: input.isEmpty ? output : input, output: output)
      }
      var shortcuts: [String: String] = [:]
      for entry in mapped where entry.input.caseInsensitiveCompare(entry.output) != .orderedSame {
        let key = entry.input.lowercased()
        if shortcuts[key] == nil { shortcuts[key] = entry.output }
      }
      DispatchQueue.main.async { [shortcuts] in
        self?.replacements = shortcuts
        self?.lexiconEntries = mapped
      }
    }
  }

  private func refreshPasteboardQuickSuggestion() {
    guard hasFullAccess, config.quickPasteBar || config.clipboardCaptureEnabled else {
      lastSeenPasteboardChangeCount = -1
      quickPasteText = nil
      quickPasteOtpCode = nil
      return
    }
    let currentChangeCount = UIPasteboard.general.changeCount
    if currentChangeCount != lastSeenPasteboardChangeCount {
      lastSeenPasteboardChangeCount = currentChangeCount
      if UIPasteboard.general.hasStrings,
        let raw = UIPasteboard.general.string?.trimmingCharacters(in: .whitespacesAndNewlines),
        !raw.isEmpty
      {
        quickPasteText = String(raw.prefix(4000))
        quickPasteOtpCode = Self.extractOtpCode(from: raw)
      } else {
        quickPasteText = nil
        quickPasteOtpCode = nil
      }
      clipboardEntries = store.captureSystemClipboardIfNeeded(
        hasFullAccess: hasFullAccess,
        enabled: config.clipboardCaptureEnabled
      )
    } else {
      clipboardEntries = store.loadClipboardHistory()
    }
    // If no OTP on local iOS pasteboard and the focused field asks for oneTimeCode,
    // check the newest synced computer clip (e.g. 2FA code copied on Mac) too.
    if quickPasteOtpCode == nil,
      isOtpField,
      let recentClip = clipboardEntries.first,
      let otp = Self.extractOtpCode(from: recentClip.text)
    {
      quickPasteOtpCode = otp
    }
  }

  private static func extractOtpCode(from text: String) -> String? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed.count <= 280 else { return nil }
    // Case 1: Pure 4-8 digit code (optionally formatted like "123-456" or "123 456").
    let compact = trimmed.replacingOccurrences(of: "-", with: "").replacingOccurrences(of: " ", with: "")
    if (4...8).contains(compact.count), compact.allSatisfy(\.isNumber) {
      return compact
    }
    // Case 2: Verification SMS / email text containing a 4-8 digit OTP near keywords.
    let pattern =
      #"(?i)(?:code|otp|pin|passcode|verification|verificatie|bevestigingscode|login|auth)[^0-9]{0,20}(\d{4,8})\b"#
    if let regex = try? NSRegularExpression(pattern: pattern),
      let match = regex.firstMatch(in: trimmed, range: NSRange(trimmed.startIndex..., in: trimmed)),
      let range = Range(match.range(at: 1), in: trimmed)
    {
      return String(trimmed[range])
    }
    return nil
  }

  private func ensureValidThreadSelections() {
    guard let machines = catalog?.machines, !machines.isEmpty else {
      selectedMachineId = nil
      selectedProjectId = nil
      selectedModelId = nil
      return
    }
    if !machines.contains(where: { $0.id == selectedMachineId }) {
      selectedMachineId = machines.first(where: { $0.id == config.defaultMachineId })?.id
        ?? machines.first(where: { $0.id == catalog?.selectedMachineId })?.id
        ?? machines.first?.id
      selectedProjectId = nil
      selectedModelId = nil
    }
    guard let machine = selectedMachine() else { return }
    if selectedProjectId == nil || !machine.projects.contains(where: { $0.id == selectedProjectId }) {
      selectedProjectId =
        machine.projects.first(where: { $0.id == config.defaultProjectId })?.id
        ?? machine.projects.first(where: { $0.kind == "scratch" })?.id
        ?? machine.projects.first?.id
    }
    if selectedModelId == nil || !machine.models.contains(where: { $0.id == selectedModelId }) {
      selectedModelId = machine.models.first(where: { $0.id == config.defaultModelId })?.id
        ?? machine.defaultModelId
      selectedModelId = selectedModel()?.id
      selectedReasoning = selectedModel()?.reasoning ?? ""
    }
    if let model = selectedModel() {
      selectedReasoning = model.validReasoning(selectedReasoning)
    }
  }

  private func selectedMachine() -> KeyboardMachineItem? {
    guard let machines = catalog?.machines else { return nil }
    if let id = selectedMachineId, let match = machines.first(where: { $0.id == id }) {
      return match
    }
    return machines.first(where: { $0.online }) ?? machines.first
  }

  private func selectedProject() -> KeyboardProjectItem? {
    guard let machine = selectedMachine() else { return nil }
    if let id = selectedProjectId, let match = machine.projects.first(where: { $0.id == id }) {
      return match
    }
    return machine.projects.first
  }

  private func selectedModel() -> KeyboardModelItem? {
    guard let machine = selectedMachine() else { return nil }
    if let id = selectedModelId, let match = machine.models.first(where: { $0.id == id }) {
      return match
    }
    if let defId = machine.defaultModelId, let match = machine.models.first(where: { $0.id == defId }) {
      return match
    }
    return machine.models.first
  }

  // MARK: - Typeless-Style In-Keyboard WebKit Microphone + Dovo Studio Dictation

  private func setupMicrophone() {
    let mic = KeyboardMicrophone()
    mic.onEvent = { [weak self] event in
      self?.handleMicrophoneEvent(event)
    }
    microphone = mic
  }

  private func syncMicrophoneAvailability() {
    let isBusy = dictationPhase == .preparing || dictationPhase == .recording || dictationPhase == .transcribing
    if !isBusy {
      microphone?.setReady(hasFullAccess && config.dictationEnabled, hasPendingDictation: pendingDictation != nil)
    }
  }

  private func updateMicButtonAppearance() {
    let p = palette
    micBackdropView.layer.borderWidth = 0
    switch dictationPhase {
    case .idle, .error:
      micBackdropView.backgroundColor = p.modifierBg
      micIconView.image = UIImage(
        systemName: "mic.fill",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .medium)
      )
      micIconView.tintColor = hasFullAccess ? p.textPrimary : p.textMuted
      micIconView.isHidden = false
      micSpinner.stopAnimating()
    case .preparing, .transcribing:
      micBackdropView.backgroundColor = p.selectionBg
      micBackdropView.layer.borderWidth = 1
      micBackdropView.layer.borderColor = p.accentBg.cgColor
      micIconView.isHidden = true
      micSpinner.color = p.accentBg
      micSpinner.startAnimating()
    case .recording:
      micBackdropView.backgroundColor = p.dangerBg
      micIconView.image = UIImage(
        systemName: "stop.fill",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .bold)
      )
      micIconView.tintColor = .white
      micIconView.isHidden = false
      micSpinner.stopAnimating()
    }
  }

  /// Resolves Dovo Studio's existing dictation target:
  /// - Uses Dovo Studio's configured `dictationMachineId` (when `dictationMode == "runtime"`)
  ///   if it's online, supports runtime dictation, and has a direct HTTP(S) address.
  /// - Returns `nil` when `"This phone"` is selected or no direct HTTP(S) dictation machine is online
  ///   (which seamlessly runs on-device Apple Speech inside the keyboard extension).
  private func resolveDictationMachine() -> KeyboardMachineItem? {
    guard let catalog = catalog else { return nil }
    if catalog.dictationMode == "phone" {
      return nil
    }
    let isDirectDictationCapable: (KeyboardMachineItem) -> Bool = { m in
      m.online
        && (m.runtimeDictationSupported ?? false)
        && !m.address.isEmpty
        && !m.address.hasPrefix("dovo-peer://")
    }
    if let targetId = catalog.dictationMachineId {
      return catalog.machines.first { $0.id == targetId && isDirectDictationCapable($0) }
    }
    if let selected = selectedMachine(), isDirectDictationCapable(selected) {
      return selected
    }
    return catalog.machines.first(where: isDirectDictationCapable)
  }

  private func resolvedDictationLanguage() -> String {
    if let pref = catalog?.dictationLanguage?.trimmingCharacters(in: .whitespacesAndNewlines),
      !pref.isEmpty
    {
      return pref
    }
    return activeLanguage
  }

  private func resolvedAppleSpeechLocale() -> String {
    let lang = resolvedDictationLanguage().lowercased()
    if lang.hasPrefix("nl") { return "nl-NL" }
    if lang.hasPrefix("en") { return "en-US" }
    if lang == "auto" { return activeLanguage == "nl" ? "nl-NL" : "en-US" }
    return lang.contains("-") ? lang : (activeLanguage == "nl" ? "nl-NL" : "en-US")
  }

  private func handleMicrophoneEvent(_ event: KeyboardMicrophone.Event) {
    switch event {
    case .ready:
      syncMicrophoneAvailability()

    case .start(let session):
      guard hasFullAccess, config.dictationEnabled else {
        microphone?.abort()
        microphone?.setReady(false)
        return
      }
      triggerHaptic()
      dictationErrorResetWorkItem?.cancel()
      if let pending = pendingDictation {
        insertDictatedText(pending.text)
        store.clearPendingDictation()
        pendingDictation = nil
        syncMicrophoneAvailability()
        updateTopBarLeftContent()
        return
      }
      // Reload catalog so recent Speech settings / computer online states are fresh.
      catalog = store.loadCatalog()
      let targetMachine = resolveDictationMachine()
      dictationTargetMachine = targetMachine
      dictationTargetLabel = targetMachine?.name ?? "On-device"
      dictationSessionId = session
      dictationSamples.removeAll(keepingCapacity: true)
      dictationSeconds = 0
      dictationPhase = .preparing
      updateTopBarLeftContent()

    case .recording:
      guard dictationPhase == .preparing else {
        microphone?.abort()
        return
      }
      dictationPhase = .recording
      updateTopBarLeftContent()

    case .audio(let samples, let peak):
      guard dictationPhase == .recording else { return }
      let limit = 16_000 * 120
      guard dictationSamples.count < limit else { return }
      dictationSamples.append(contentsOf: samples.prefix(limit - dictationSamples.count))
      dictationSeconds = Double(dictationSamples.count) / 16_000.0
      updateDictationLiveIndicator(peak: peak)
      if dictationSamples.count == limit { microphone?.finishCapture() }

    case .stopped:
      guard dictationPhase == .recording, let sessionId = dictationSessionId else {
        cancelDictation()
        return
      }
      let capturedSamples = dictationSamples
      dictationSamples.removeAll()
      guard capturedSamples.count >= 2_400 else {
        dictationPhase = .idle
        dictationSessionId = nil
        syncMicrophoneAvailability()
        updateTopBarLeftContent()
        return
      }
      dictationPhase = .transcribing
      updateTopBarLeftContent()
      runDictationTranscription(samples: capturedSamples, sessionId: sessionId)

    case .error(let detail):
      showDictationError(detail)
      microphone?.abort()
      syncMicrophoneAvailability()
    }
  }

  private func runDictationTranscription(samples: [Float], sessionId: UUID) {
    let targetMachine = dictationTargetMachine
    let lang = resolvedDictationLanguage()
    let modelId = catalog?.dictationModelId
    let appleLocale = resolvedAppleSpeechLocale()

    let finishWithResult: (Result<String, Error>) -> Void = { [weak self] result in
      DispatchQueue.main.async {
        guard let self = self, self.dictationSessionId == sessionId else { return }
        self.dictationSessionId = nil
        switch result {
        case .success(let text):
          let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
          self.dictationPhase = .idle
          self.syncMicrophoneAvailability()
          if !trimmed.isEmpty {
            self.triggerHaptic()
            self.insertDictatedText(trimmed)
          }
          self.updateTopBarLeftContent()
        case .failure(let error):
          self.showDictationError(error.localizedDescription)
          self.syncMicrophoneAvailability()
        }
      }
    }

    let runLocalFallback: () -> Void = { [weak self] in
      Task { @MainActor in
        guard let self, self.dictationSessionId == sessionId else { return }
        do {
          let text = try await self.localTranscriber.transcribe(
            samples: samples,
            localeIdentifier: appleLocale
          )
          finishWithResult(.success(text))
        } catch {
          finishWithResult(.failure(error))
        }
      }
    }

    if let machine = targetMachine {
      DispatchQueue.global(qos: .userInitiated).async { [store] in
        store.transcribeDictation(
          machine: machine,
          samples: samples,
          language: lang,
          modelId: modelId
        ) { result in
          switch result {
          case .success(let text):
            finishWithResult(.success(text))
          case .failure:
            runLocalFallback()
          }
        }
      }
    } else {
      runLocalFallback()
    }
  }

  private func cancelDictation() {
    dictationErrorResetWorkItem?.cancel()
    dictationSessionId = nil
    dictationSamples.removeAll()
    dictationSeconds = 0
    dictationPhase = .idle
    microphone?.abort()
    syncMicrophoneAvailability()
    updateTopBarLeftContent()
  }

  private func showDictationError(_ message: String) {
    dictationErrorResetWorkItem?.cancel()
    dictationSessionId = nil
    dictationSamples.removeAll()
    dictationPhase = .error(message)
    updateTopBarLeftContent()
    let work = DispatchWorkItem { [weak self] in
      guard let self = self else { return }
      if case .error = self.dictationPhase {
        self.dictationPhase = .idle
        self.updateTopBarLeftContent()
      }
    }
    dictationErrorResetWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 4.0, execute: work)
  }

  private func updateDictationLiveIndicator(peak: Float) {
    let secs = Int(dictationSeconds)
    let mm = secs / 60
    let ss = secs % 60
    let timeStr = String(format: "%d:%02d", mm, ss)
    dictationStatusLabel.text = "\(dictationTargetLabel) · \(timeStr)"
    let scale = CGFloat(1.0 + min(0.65, peak * 3.0))
    dictationDotView.transform = CGAffineTransform(scaleX: scale, y: scale)
  }

  private func insertDictatedText(_ text: String) {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    if activeOverlay == .quickThread {
      if !threadPromptText.isEmpty && !threadPromptText.hasSuffix(" ") && !threadPromptText.hasSuffix("\n") {
        threadPromptText.append(" ")
      }
      threadPromptText.append(trimmed)
      threadStatusMessage = nil
      if threadPromptLabel == nil {
        rebuildOverlay()
      } else {
        refreshQuickThreadPromptUI()
      }
      return
    }
    if activeOverlay == .quickAI && quickAiCustomMode {
      if !quickAiCustomPrompt.isEmpty && !quickAiCustomPrompt.hasSuffix(" ") {
        quickAiCustomPrompt.append(" ")
      }
      quickAiCustomPrompt.append(trimmed)
      rebuildOverlay()
      return
    }
    ownEditTimestamp = CACurrentMediaTime()
    let before = textDocumentProxy.documentContextBeforeInput ?? ""
    let needsLeadingSpace: Bool
    if let last = before.last {
      needsLeadingSpace = !last.isWhitespace && last != "\n" && last != "(" && last != "[" && last != "\""
    } else {
      needsLeadingSpace = false
    }
    textDocumentProxy.insertText(needsLeadingSpace ? " \(trimmed)" : trimmed)
    applyAutoCapitalizationIfNeeded(before: trimmed)
    scheduleSuggestionsRefresh(immediate: false)
  }

  // MARK: - View Hierarchy

  private func setupHierarchy() {
    inputView?.allowsSelfSizing = true
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.backgroundColor = .clear

    rootStack.axis = .vertical
    rootStack.alignment = .fill
    rootStack.distribution = .fill
    rootStack.spacing = 6
    rootStack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(rootStack)

    let height = view.heightAnchor.constraint(equalToConstant: desiredHeight())
    height.priority = UILayoutPriority(999)
    rootHeightConstraint = height

    NSLayoutConstraint.activate([
      rootStack.topAnchor.constraint(equalTo: view.topAnchor, constant: 4),
      rootStack.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      rootStack.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      rootStack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -4),
      height,
    ])

    setupTopBar()
    rootStack.addArrangedSubview(topBar)

    overlayContainer.translatesAutoresizingMaskIntoConstraints = false
    overlayContainer.isHidden = true
    overlayContainer.layer.cornerRadius = 14
    overlayContainer.layer.cornerCurve = .continuous
    overlayContainer.clipsToBounds = true
    overlayHeightConstraint = overlayContainer.heightAnchor.constraint(equalToConstant: 0)
    overlayHeightConstraint?.priority = UILayoutPriority(749)
    overlayHeightConstraint?.isActive = true
    rootStack.addArrangedSubview(overlayContainer)

    keyGrid.translatesAutoresizingMaskIntoConstraints = false
    let gridHeight = keyGrid.heightAnchor.constraint(equalToConstant: keyGridHeight())
    gridHeight.priority = .defaultHigh
    gridHeight.isActive = true
    keyGridHeightConstraint = gridHeight
    rootStack.addArrangedSubview(keyGrid)

    setupBottomStrip()
    rootStack.addArrangedSubview(bottomStrip)
  }

  private func keyGridHeight() -> CGFloat {
    let base: CGFloat
    switch config.keyHeight {
    case "compact":
      base = 216
    case "tall":
      base = 244
    default:
      base = 228
    }
    let numberRowExtra: CGFloat = (config.showNumberRow && layerMode == .letters) ? 42 : 0
    return base + numberRowExtra
  }

  private func desiredHeight() -> CGFloat {
    let stripH: CGFloat = needsInputModeSwitchKey ? 38 : 0
    let stripGap: CGFloat = needsInputModeSwitchKey ? 6 : 0
    let overlayGap: CGFloat = activeOverlay == .none ? 0 : 6
    let grid: CGFloat = isPickingThreadOption ? 0 : keyGridHeight() + 6
    return 8 + 38 + grid + stripGap + stripH + overlayGap + overlayHeight()
  }

  private var isPickingThreadOption: Bool {
    activeOverlay == .quickThread && threadPickerMode != .none
  }

  private func overlayHeight() -> CGFloat {
    switch activeOverlay {
    case .none:
      return 0
    case .quickThread:
      return isPickingThreadOption ? 168 + 6 + keyGridHeight() : 168
    case .quickAI:
      return quickAiCustomMode ? 128 : 194
    case .clipboard, .snippets:
      return 178
    }
  }

  private func updateHeights() {
    let overlayH = overlayHeight()
    overlayContainer.isHidden = activeOverlay == .none
    overlayHeightConstraint?.constant = overlayH
    if isPickingThreadOption { keyGrid.cancelAllTouches() }
    keyGrid.isHidden = isPickingThreadOption
    keyGridHeightConstraint?.constant = keyGridHeight()
    renderedKeyHeight = config.keyHeight
    bottomStrip.isHidden = !needsInputModeSwitchKey
    bottomStripHeightConstraint?.constant = needsInputModeSwitchKey ? 38 : 0
    rootHeightConstraint?.constant = desiredHeight()
    view.setNeedsLayout()
  }

  private func setupTopBar() {
    topBar.translatesAutoresizingMaskIntoConstraints = false
    topBar.heightAnchor.constraint(equalToConstant: 38).isActive = true

    leftStatusArea.translatesAutoresizingMaskIntoConstraints = false
    toolbarButtonsStack.axis = .horizontal
    toolbarButtonsStack.spacing = 4
    toolbarButtonsStack.alignment = .center
    toolbarButtonsStack.translatesAutoresizingMaskIntoConstraints = false

    topBar.addSubview(leftStatusArea)
    topBar.addSubview(toolbarButtonsStack)

    NSLayoutConstraint.activate([
      leftStatusArea.leadingAnchor.constraint(equalTo: topBar.leadingAnchor, constant: 6),
      leftStatusArea.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
      leftStatusArea.heightAnchor.constraint(equalToConstant: 32),

      toolbarButtonsStack.leadingAnchor.constraint(equalTo: leftStatusArea.trailingAnchor, constant: 6),
      toolbarButtonsStack.trailingAnchor.constraint(equalTo: topBar.trailingAnchor, constant: -6),
      toolbarButtonsStack.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
      toolbarButtonsStack.heightAnchor.constraint(equalToConstant: 32),
    ])
    leftStatusArea.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    toolbarButtonsStack.setContentHuggingPriority(.required, for: .horizontal)

    // Reuse three suggestion buttons.
    suggestionsStack.axis = .horizontal
    suggestionsStack.spacing = 4
    suggestionsStack.distribution = .fillEqually
    suggestionsStack.translatesAutoresizingMaskIntoConstraints = false
    leftStatusArea.addSubview(suggestionsStack)
    NSLayoutConstraint.activate([
      suggestionsStack.topAnchor.constraint(equalTo: leftStatusArea.topAnchor),
      suggestionsStack.bottomAnchor.constraint(equalTo: leftStatusArea.bottomAnchor),
      suggestionsStack.leadingAnchor.constraint(equalTo: leftStatusArea.leadingAnchor),
      suggestionsStack.trailingAnchor.constraint(equalTo: leftStatusArea.trailingAnchor),
    ])

    suggestionButtons = (0..<3).map { index in
      let btn = UIButton(type: .system)
      btn.titleLabel?.font = .systemFont(ofSize: 13, weight: .medium)
      btn.titleLabel?.lineBreakMode = .byTruncatingTail
      btn.layer.cornerRadius = 8
      btn.layer.cornerCurve = .continuous
      btn.contentEdgeInsets = UIEdgeInsets(top: 4, left: 6, bottom: 4, right: 6)
      btn.isHidden = true
      btn.addAction(
        UIAction { [weak self] _ in
          self?.handleSuggestionTapped(at: index)
        },
        for: .touchUpInside
      )
      suggestionsStack.addArrangedSubview(btn)
      return btn
    }

    languageButton.titleLabel?.font = .systemFont(ofSize: 12, weight: .semibold)
    languageButton.layer.cornerRadius = 9
    languageButton.layer.cornerCurve = .continuous
    languageButton.translatesAutoresizingMaskIntoConstraints = false
    languageButton.addAction(UIAction { [weak self] _ in self?.handleLanguageSwitchTap() }, for: .touchUpInside)
    leftStatusArea.addSubview(languageButton)
    NSLayoutConstraint.activate([
      languageButton.leadingAnchor.constraint(equalTo: leftStatusArea.leadingAnchor),
      languageButton.centerYAnchor.constraint(equalTo: leftStatusArea.centerYAnchor),
      languageButton.widthAnchor.constraint(equalToConstant: 80),
      languageButton.heightAnchor.constraint(equalToConstant: 30),
    ])

    // One-tap iOS Clipboard / OTP paste suggestion pill
    quickPasteButton.titleLabel?.font = .systemFont(ofSize: 12, weight: .semibold)
    quickPasteButton.titleLabel?.lineBreakMode = .byTruncatingTail
    quickPasteButton.layer.cornerRadius = 8
    quickPasteButton.layer.cornerCurve = .continuous
    quickPasteButton.contentEdgeInsets = UIEdgeInsets(top: 4, left: 8, bottom: 4, right: 8)
    quickPasteButton.translatesAutoresizingMaskIntoConstraints = false
    quickPasteButton.isHidden = true
    quickPasteButton.addAction(
      UIAction { [weak self] _ in
        self?.handleQuickPasteTapped()
      },
      for: .touchUpInside
    )
    leftStatusArea.addSubview(quickPasteButton)
    NSLayoutConstraint.activate([
      quickPasteButton.leadingAnchor.constraint(equalTo: leftStatusArea.leadingAnchor),
      quickPasteButton.trailingAnchor.constraint(lessThanOrEqualTo: leftStatusArea.trailingAnchor),
      quickPasteButton.centerYAnchor.constraint(equalTo: leftStatusArea.centerYAnchor),
      quickPasteButton.heightAnchor.constraint(equalToConstant: 28),
    ])

    // Pending dictation one-tap insert pill
    pendingDictationButton.setTitle("Insert dictation", for: .normal)
    pendingDictationButton.titleLabel?.font = .systemFont(ofSize: 13, weight: .semibold)
    pendingDictationButton.layer.cornerRadius = 8
    pendingDictationButton.layer.cornerCurve = .continuous
    pendingDictationButton.contentEdgeInsets = UIEdgeInsets(top: 4, left: 10, bottom: 4, right: 10)
    pendingDictationButton.translatesAutoresizingMaskIntoConstraints = false
    pendingDictationButton.isHidden = true
    pendingDictationButton.addAction(
      UIAction { [weak self] _ in
        guard let self = self, let pending = self.pendingDictation else { return }
        self.triggerHaptic()
        self.insertDictatedText(pending.text)
        self.store.clearPendingDictation()
        self.pendingDictation = nil
        self.syncMicrophoneAvailability()
        self.updateTopBarLeftContent()
      },
      for: .touchUpInside
    )
    leftStatusArea.addSubview(pendingDictationButton)
    NSLayoutConstraint.activate([
      pendingDictationButton.trailingAnchor.constraint(lessThanOrEqualTo: leftStatusArea.trailingAnchor),
      pendingDictationButton.leadingAnchor.constraint(equalTo: leftStatusArea.leadingAnchor),
      pendingDictationButton.centerYAnchor.constraint(equalTo: leftStatusArea.centerYAnchor),
      pendingDictationButton.heightAnchor.constraint(equalToConstant: 28),
    ])

    // Inline live dictation HUD (replaces suggestions while dictating)
    dictationHudStack.axis = .horizontal
    dictationHudStack.alignment = .center
    dictationHudStack.spacing = 6
    dictationHudStack.translatesAutoresizingMaskIntoConstraints = false
    dictationHudStack.isHidden = true

    dictationDotView.translatesAutoresizingMaskIntoConstraints = false
    dictationDotView.layer.cornerRadius = 4
    dictationDotView.widthAnchor.constraint(equalToConstant: 8).isActive = true
    dictationDotView.heightAnchor.constraint(equalToConstant: 8).isActive = true

    dictationStatusLabel.font = .systemFont(ofSize: 12, weight: .semibold)
    dictationStatusLabel.lineBreakMode = .byTruncatingTail
    dictationStatusLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    dictationCancelButton.setImage(
      UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .bold)),
      for: .normal
    )
    dictationCancelButton.accessibilityLabel = "Cancel dictation"
    dictationCancelButton.layer.cornerRadius = 7
    dictationCancelButton.layer.cornerCurve = .continuous
    dictationCancelButton.translatesAutoresizingMaskIntoConstraints = false
    dictationCancelButton.widthAnchor.constraint(equalToConstant: 24).isActive = true
    dictationCancelButton.heightAnchor.constraint(equalToConstant: 24).isActive = true
    dictationCancelButton.addAction(
      UIAction { [weak self] _ in
        self?.triggerHaptic()
        self?.cancelDictation()
      },
      for: .touchUpInside
    )

    dictationHudStack.addArrangedSubview(dictationDotView)
    dictationHudStack.addArrangedSubview(dictationStatusLabel)
    dictationHudStack.addArrangedSubview(dictationCancelButton)
    leftStatusArea.addSubview(dictationHudStack)
    NSLayoutConstraint.activate([
      dictationHudStack.leadingAnchor.constraint(equalTo: leftStatusArea.leadingAnchor, constant: 2),
      dictationHudStack.trailingAnchor.constraint(lessThanOrEqualTo: leftStatusArea.trailingAnchor),
      dictationHudStack.centerYAnchor.constraint(equalTo: leftStatusArea.centerYAnchor),
    ])

    // Persistent toolbar buttons + persistent WKWebView mic button (never torn down!)
    let specs: [(String, OverlayPanel, String)] = [
      ("doc.on.clipboard", .clipboard, "Clipboard"),
      ("bolt.fill", .snippets, "Snippets"),
      ("sparkles", .quickAI, "Quick AI"),
      ("plus.bubble.fill", .quickThread, "New Thread"),
    ]
    toolbarPanelButtons = specs.map { (symbol, panel, label) in
      let btn = UIButton(type: .system)
      btn.setImage(
        UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .medium)),
        for: .normal
      )
      btn.accessibilityLabel = label
      btn.layer.cornerRadius = 9
      btn.layer.cornerCurve = .continuous
      btn.translatesAutoresizingMaskIntoConstraints = false
      let width = btn.widthAnchor.constraint(equalToConstant: 34)
      width.priority = UILayoutPriority(999)
      width.isActive = true
      btn.heightAnchor.constraint(equalToConstant: 30).isActive = true
      btn.addAction(
        UIAction { [weak self] _ in
          self?.toggleOverlay(panel)
        },
        for: .touchUpInside
      )
      toolbarButtonsStack.addArrangedSubview(btn)
      return (panel, btn)
    }

    micButtonContainer.translatesAutoresizingMaskIntoConstraints = false
    micButtonContainer.layer.cornerRadius = 9
    micButtonContainer.layer.cornerCurve = .continuous
    micButtonContainer.clipsToBounds = true
    let micWidth = micButtonContainer.widthAnchor.constraint(equalToConstant: 34)
    micWidth.priority = UILayoutPriority(999)
    micWidth.isActive = true
    micButtonContainer.heightAnchor.constraint(equalToConstant: 30).isActive = true

    // Crisp native UIKit backdrop, SF Symbol, and spinner rendered underneath the transparent
    // WKWebView hit-target so dictation icons are razor-sharp at native Retina scale while
    // preserving WebKit's genuine user-tap gesture for getUserMedia.
    micBackdropView.translatesAutoresizingMaskIntoConstraints = false
    micBackdropView.isUserInteractionEnabled = false
    micBackdropView.layer.cornerRadius = 9
    micBackdropView.layer.cornerCurve = .continuous
    micButtonContainer.addSubview(micBackdropView)

    micIconView.translatesAutoresizingMaskIntoConstraints = false
    micIconView.isUserInteractionEnabled = false
    micIconView.contentMode = .center
    micButtonContainer.addSubview(micIconView)

    micSpinner.translatesAutoresizingMaskIntoConstraints = false
    micSpinner.isUserInteractionEnabled = false
    micSpinner.hidesWhenStopped = true
    micSpinner.transform = CGAffineTransform(scaleX: 0.72, y: 0.72)
    micButtonContainer.addSubview(micSpinner)

    NSLayoutConstraint.activate([
      micBackdropView.topAnchor.constraint(equalTo: micButtonContainer.topAnchor),
      micBackdropView.bottomAnchor.constraint(equalTo: micButtonContainer.bottomAnchor),
      micBackdropView.leadingAnchor.constraint(equalTo: micButtonContainer.leadingAnchor),
      micBackdropView.trailingAnchor.constraint(equalTo: micButtonContainer.trailingAnchor),

      micIconView.centerXAnchor.constraint(equalTo: micButtonContainer.centerXAnchor),
      micIconView.centerYAnchor.constraint(equalTo: micButtonContainer.centerYAnchor),

      micSpinner.centerXAnchor.constraint(equalTo: micButtonContainer.centerXAnchor),
      micSpinner.centerYAnchor.constraint(equalTo: micButtonContainer.centerYAnchor),
    ])

    if let webView = microphone?.webView {
      webView.isOpaque = false
      webView.backgroundColor = .clear
      webView.scrollView.backgroundColor = .clear
      micButtonContainer.addSubview(webView)
      NSLayoutConstraint.activate([
        webView.topAnchor.constraint(equalTo: micButtonContainer.topAnchor),
        webView.bottomAnchor.constraint(equalTo: micButtonContainer.bottomAnchor),
        webView.leadingAnchor.constraint(equalTo: micButtonContainer.leadingAnchor),
        webView.trailingAnchor.constraint(equalTo: micButtonContainer.trailingAnchor),
      ])
    }
    toolbarButtonsStack.addArrangedSubview(micButtonContainer)
    updateToolbarButtonStyles()
    updateMicButtonAppearance()
  }

  private func updateToolbarButtonStyles() {
    let p = palette
    var anyVisible = false
    for (panel, btn) in toolbarPanelButtons {
      let hidden =
        !config.showToolbar
        || (panel == .quickAI && !config.quickAiEnabled)
        || (panel == .quickThread && !config.quickThreadEnabled)
      btn.isHidden = hidden
      if !hidden { anyVisible = true }
      let isActive = activeOverlay == panel
      btn.backgroundColor = isActive ? p.selectionBg : p.modifierBg
      btn.tintColor = isActive ? p.accentBg : p.textPrimary
      btn.layer.borderWidth = isActive ? 1 : 0
      btn.layer.borderColor = isActive ? p.accentBg.cgColor : UIColor.clear.cgColor
    }
    let showMic = config.dictationEnabled
    micButtonContainer.isHidden = !showMic
    if showMic { anyVisible = true }
    toolbarButtonsStack.isHidden = !anyVisible
  }

  private func setupBottomStrip() {
    bottomStrip.translatesAutoresizingMaskIntoConstraints = false
    bottomStripHeightConstraint = bottomStrip.heightAnchor.constraint(
      equalToConstant: needsInputModeSwitchKey ? 38 : 0
    )
    bottomStripHeightConstraint?.priority = UILayoutPriority(998)
    bottomStripHeightConstraint?.isActive = true

    globeButton.translatesAutoresizingMaskIntoConstraints = false
    globeButton.setImage(
      UIImage(systemName: "globe", withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .regular)),
      for: .normal
    )
    globeButton.accessibilityLabel = "Next Keyboard"
    globeButton.addTarget(self, action: #selector(handleInputModeList(from:with:)), for: .allTouchEvents)

    bottomStrip.addSubview(globeButton)

    NSLayoutConstraint.activate([
      globeButton.leadingAnchor.constraint(equalTo: bottomStrip.leadingAnchor, constant: 10),
      globeButton.centerYAnchor.constraint(equalTo: bottomStrip.centerYAnchor),
      globeButton.widthAnchor.constraint(equalToConstant: 40),
      globeButton.heightAnchor.constraint(equalToConstant: 36),
    ])
    updateGlobeVisibility()
  }

  private func updateGlobeVisibility() {
    let show = needsInputModeSwitchKey
    globeButton.isHidden = !show
    bottomStrip.isHidden = !show
    bottomStripHeightConstraint?.constant = show ? 38 : 0
    rootHeightConstraint?.constant = desiredHeight()
  }

  // MARK: - Key Grid Callbacks & Layer Management

  private func wireKeyGridCallbacks() {
    keyGrid.onTouchDownHaptic = { [weak self] in
      self?.triggerHaptic()
    }
    keyGrid.displayTitleForChar = { [weak self] baseChar in
      guard let self = self else { return baseChar }
      guard self.layerMode == .letters else { return baseChar }
      return self.shiftMode == .lower ? baseChar.lowercased() : baseChar.uppercased()
    }
    keyGrid.isUppercaseActive = { [weak self] in
      guard let self = self else { return false }
      return self.layerMode == .letters && self.shiftMode != .lower
    }
    keyGrid.isAccentEnabled = { baseChar in
      Self.accentMap[baseChar.lowercased()]
    }
    keyGrid.canScrubSpace = { [weak self] in
      guard let self = self else { return false }
      return self.config.spacebarTrackpad && !self.isTypingInInlinePrompt
    }
    keyGrid.isKeyPreviewEnabled = { [weak self] in
      self?.config.keyPreviewPopup ?? true
    }
    keyGrid.previousTypedCharacter = { [weak self] in
      self?.lastTypedChar
    }
    keyGrid.onCharacterCommit = { [weak self] output in
      self?.handleCharacterCommit(output)
    }
    keyGrid.onShiftDown = { [weak self] in
      self?.handleShiftTap()
    }
    keyGrid.onBackspaceStep = { [weak self] in
      self?.deleteBackwardChar()
    }
    keyGrid.onBackspaceEnd = { [weak self] in
      guard let self, !self.isTypingInInlinePrompt else { return }
      self.scheduleSuggestionsRefresh(immediate: false, updateCapitalization: true)
    }
    keyGrid.onBackspaceWordDelete = { [weak self] in
      self?.deleteBackwardChar(byWord: true)
    }
    keyGrid.onModeSwitch = { [weak self] _ in
      guard let self = self else { return }
      self.layerMode = (self.layerMode == .letters) ? .numbers : .letters
      self.rebuildKeyLayer(force: false)
    }
    keyGrid.onSubSwitch = { [weak self] _ in
      guard let self = self else { return }
      self.layerMode = (self.layerMode == .numbers) ? .symbols : .numbers
      self.rebuildKeyLayer(force: false)
    }
    keyGrid.onSpaceCommit = { [weak self] in
      self?.handleSpaceTap()
    }
    keyGrid.onTrackpadActivated = { [weak self] in
      guard let self, self.config.hapticFeedback, self.config.hapticStrength != "off" else { return }
      self.hapticLight.impactOccurred(intensity: 0.35)
    }
    keyGrid.onSpaceScrub = { [weak self] dir in
      guard let self else { return }
      self.ownEditTimestamp = CACurrentMediaTime()
      self.textDocumentProxy.adjustTextPosition(byCharacterOffset: dir)
      self.scheduleSuggestionsRefresh(immediate: false, updateCapitalization: true)
    }
    keyGrid.onReturnCommit = { [weak self] in
      self?.handleReturnTap()
    }
  }

  private func rebuildKeyLayer(force: Bool) {
    let showNum = config.showNumberRow
    if !force && renderedLayerMode == layerMode && renderedShowNumberRow == showNum { return }
    renderedLayerMode = layerMode
    renderedShowNumberRow = showNum
    renderedShiftMode = nil
    keyGrid.configure(layer: layerMode, showNumberRow: showNum, palette: palette)
    updateHeights()
    updateLanguageBadge()
    updateShiftAppearance(force: true)
    updateReturnKeyAppearance(force: true)
  }

  private func updateShiftAppearance(force: Bool = false) {
    if !force && renderedShiftMode == shiftMode && renderedLayerMode == layerMode {
      return
    }
    let upper = shiftMode != .lower
    let wasUpper = renderedShiftMode != .lower
    if force || wasUpper != upper {
      keyGrid.updateCharacterTitles(uppercase: upper, layer: layerMode)
    }
    renderedShiftMode = shiftMode

    guard let shift = keyGrid.shiftKey else { return }
    let symbol: String
    switch shiftMode {
    case .lower:
      symbol = "shift"
    case .once:
      symbol = "shift.fill"
    case .capsLock:
      symbol = "capslock.fill"
    }
    shift.iconView.image = UIImage(
      systemName: symbol,
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .regular)
    )
    shift.normalBg = shiftMode == .lower ? palette.modifierBg : palette.keyPressedBg
  }

  private func updateLanguageBadge() {
    let p = palette
    let enColor = activeLanguage == "en" ? p.textPrimary : p.textMuted
    let nlColor = activeLanguage == "nl" ? p.textPrimary : p.textMuted
    let attr = NSMutableAttributedString(
      string: "EN ",
      attributes: [
        .font: UIFont.systemFont(ofSize: 11, weight: activeLanguage == "en" ? .semibold : .regular),
        .foregroundColor: enColor,
      ]
    )
    attr.append(
      NSAttributedString(
        string: "NL",
        attributes: [
          .font: UIFont.systemFont(ofSize: 11, weight: activeLanguage == "nl" ? .semibold : .regular),
          .foregroundColor: nlColor,
        ]
      )
    )
    keyGrid.spaceLangLabel.attributedText = attr
  }

  private func updateReturnKeyAppearance(force: Bool = false) {
    guard let ret = keyGrid.returnKey else { return }
    let proxyType = textDocumentProxy.returnKeyType
    if !force && proxyType == renderedReturnType { return }
    renderedReturnType = proxyType

    let p = palette
    if activeOverlay == .quickThread {
      ret.iconView.image = UIImage(
        systemName: "arrow.up",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold)
      )
      ret.normalBg = p.accentBg
      ret.iconView.tintColor = p.onAccent
      return
    }
    if activeOverlay == .quickAI && quickAiCustomMode {
      ret.iconView.image = UIImage(
        systemName: "sparkles",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)
      )
      ret.normalBg = p.accentBg
      ret.iconView.tintColor = p.onAccent
      return
    }
    ret.normalBg = p.modifierBg
    ret.iconView.tintColor = p.textPrimary
    let symbol: String
    switch proxyType {
    case .search, .google, .yahoo:
      symbol = "magnifyingglass"
    case .send:
      symbol = "paperplane.fill"
    case .done:
      symbol = "checkmark"
    default:
      symbol = "return"
    }
    ret.iconView.image = UIImage(
      systemName: symbol,
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .regular)
    )
  }

  private func applyTheme() {
    let p = KeyboardPalette.resolve(dark: isDarkAppearance, theme: catalog?.theme)
    palette = p
    view.backgroundColor = p.background
    inputView?.backgroundColor = .clear
    overlayContainer.backgroundColor = p.surface
    overlayContainer.layer.borderWidth = 1
    overlayContainer.layer.borderColor = p.border.cgColor

    keyGrid.applyPalette(p)
    globeButton.tintColor = p.textPrimary
    languageButton.setTitleColor(p.textPrimary, for: .normal)
    languageButton.backgroundColor = p.modifierBg
    pendingDictationButton.setTitleColor(p.accentBg, for: .normal)
    pendingDictationButton.backgroundColor = p.accentBg.withAlphaComponent(0.18)
    dictationCancelButton.backgroundColor = p.modifierBg
    dictationCancelButton.tintColor = p.textPrimary

    for btn in suggestionButtons {
      btn.setTitleColor(p.textPrimary, for: .normal)
      btn.backgroundColor = p.modifierBg
    }

    updateLanguageBadge()
    updateShiftAppearance(force: true)
    updateReturnKeyAppearance(force: true)
    updateToolbarButtonStyles()
    updateMicButtonAppearance()
    updateTopBarLeftContent()
  }

  // MARK: - Key Input Routing

  private var isTypingInInlinePrompt: Bool {
    activeOverlay == .quickThread || (activeOverlay == .quickAI && quickAiCustomMode)
  }

  private func triggerHaptic() {
    guard config.hapticFeedback, config.hapticStrength != "off" else { return }
    if config.hapticStrength == "medium" {
      hapticMedium.impactOccurred(intensity: 0.85)
      hapticMedium.prepare()
    } else {
      hapticLight.impactOccurred(intensity: 0.45)
      hapticLight.prepare()
    }
  }

  private func insertTypedText(_ text: String) {
    if activeOverlay == .quickThread {
      let hadStatus = threadStatusMessage != nil
      let wasPicking = threadPickerMode != .none
      threadPickerMode = .none
      threadPromptText.append(text)
      threadStatusMessage = nil
      if wasPicking || hadStatus || threadPromptLabel == nil {
        rebuildOverlay()
      } else {
        refreshQuickThreadPromptUI()
      }
      return
    }
    if activeOverlay == .quickAI && quickAiCustomMode {
      quickAiCustomPrompt.append(text)
      if let lbl = quickAiPromptLabel {
        lbl.text = quickAiCustomPrompt + "▎"
        lbl.textColor = palette.textPrimary
      } else {
        rebuildOverlay()
      }
      return
    }
    ownEditTimestamp = CACurrentMediaTime()
    textDocumentProxy.insertText(text)
    scheduleSuggestionsRefresh(immediate: false)
  }

  private static func backwardWordLength(in text: String) -> Int {
    var count = 0
    var foundWord = false
    for ch in text.reversed() {
      if ch.isWhitespace {
        if foundWord || ch.isNewline { break }
      } else {
        foundWord = true
      }
      count += 1
    }
    return max(1, count)
  }

  private func deleteBackwardChar(byWord: Bool = false) {
    lastSpaceTapTime = 0
    lastTypedChar = nil
    if activeOverlay == .quickThread {
      lastAutoCorrection = nil
      if !threadPromptText.isEmpty {
        let hadStatus = threadStatusMessage != nil
        threadPromptText.removeLast(byWord ? Self.backwardWordLength(in: threadPromptText) : 1)
        threadStatusMessage = nil
        if hadStatus || threadPromptLabel == nil {
          rebuildOverlay()
        } else {
          refreshQuickThreadPromptUI()
        }
      }
      return
    }
    if activeOverlay == .quickAI && quickAiCustomMode {
      lastAutoCorrection = nil
      if !quickAiCustomPrompt.isEmpty {
        quickAiCustomPrompt.removeLast(byWord ? Self.backwardWordLength(in: quickAiCustomPrompt) : 1)
        if let lbl = quickAiPromptLabel {
          lbl.text =
            quickAiCustomPrompt.isEmpty
            ? "Type a Quick AI prompt below, then tap ✨…"
            : quickAiCustomPrompt + "▎"
          lbl.textColor = quickAiCustomPrompt.isEmpty ? palette.textMuted : palette.textPrimary
        } else {
          rebuildOverlay()
        }
      }
      return
    }
    let proxy = textDocumentProxy
    // Instant 1-tap Backspace undo for an auto-correction that just happened on Space.
    if !byWord, let undo = lastAutoCorrection {
      lastAutoCorrection = nil
      if proxy.selectedText?.isEmpty != false,
        let before = proxy.documentContextBeforeInput,
        before.hasSuffix(undo.corrected + " ")
      {
        ownEditTimestamp = CACurrentMediaTime()
        for _ in 0..<(undo.corrected.count + 1) { proxy.deleteBackward() }
        proxy.insertText(undo.original)
        cancelSuggestionWork()
        return
      }
    }
    lastAutoCorrection = nil
    var count = 1
    if byWord, proxy.selectedText?.isEmpty != false, let before = proxy.documentContextBeforeInput {
      // Bound the synchronous delete calls for long URLs and unbroken text.
      count = min(24, Self.backwardWordLength(in: before))
    }
    ownEditTimestamp = CACurrentMediaTime()
    for _ in 0..<count { proxy.deleteBackward() }
    cancelSuggestionWork()
  }

  private func handleCharacterCommit(_ output: String) {
    lastSpaceTapTime = 0
    lastAutoCorrection = nil
    lastTypedChar = output.last
    insertTypedText(output)
    if shiftMode == .once {
      shiftMode = .lower
      updateShiftAppearance()
    }
  }

  private func handleShiftTap() {
    let now = CACurrentMediaTime()
    lastAutoCorrection = nil
    cancelSuggestionWork()
    switch shiftMode {
    case .lower:
      shiftMode = .once
    case .once:
      shiftMode = (now - lastShiftTapTime < 0.36) ? .capsLock : .lower
    case .capsLock:
      shiftMode = .lower
    }
    lastShiftTapTime = now
    updateShiftAppearance()
  }

  private func handleSpaceTap() {
    let now = CACurrentMediaTime()
    lastTypedChar = nil
    let switchToLetters = layerMode != .letters
    if switchToLetters { layerMode = .letters }
    if isTypingInInlinePrompt {
      lastAutoCorrection = nil
      insertTypedText(" ")
    } else {
      let proxy = textDocumentProxy
      let checkShortcut = config.textReplacements && !replacements.isEmpty
      let checkAutoCorrect = config.autoCorrection && proxy.autocorrectionType != .no
      let doubleTap = config.doubleSpacePeriod && now - lastSpaceTapTime < 0.30
      let needsContext = checkShortcut || checkAutoCorrect || doubleTap || config.autoCapitalization
      let before = needsContext ? (proxy.documentContextBeforeInput ?? "") : ""
      let word = (checkShortcut || checkAutoCorrect) ? Self.extractTrailingWord(from: before) : ""
      var insertion = " "
      var deleteCount = 0
      var appliedAutoCorrection: (original: String, corrected: String)?
      if checkShortcut, let replacement = replacements[word.lowercased()] {
        insertion = replacement + " "
        deleteCount = word.count
      } else if checkAutoCorrect, !word.isEmpty {
        let candidate: String?
        if word == currentSuggestionWord, let precomputed = currentAutoCorrectCandidate {
          candidate = precomputed
        } else {
          candidate = bestAutoCorrection(for: word)
        }
        if let fixed = candidate, fixed != word {
          insertion = fixed + " "
          deleteCount = word.count
          appliedAutoCorrection = (original: word, corrected: fixed)
        }
      }
      if deleteCount == 0, doubleTap, before.hasSuffix(" "), let previous = before.dropLast().last,
        previous.isLetter || previous.isNumber
      {
        insertion = ". "
        deleteCount = 1
      }
      if deleteCount > 0, proxy.selectedText?.isEmpty == false {
        insertion = " "
        deleteCount = 0
        appliedAutoCorrection = nil
      }
      ownEditTimestamp = CACurrentMediaTime()
      for _ in 0..<deleteCount { proxy.deleteBackward() }
      proxy.insertText(insertion)
      lastAutoCorrection = appliedAutoCorrection
      lastSpaceTapTime = insertion == ". " ? 0 : now
      cancelSuggestionWork()
      clearSuggestions()
      if config.autoCapitalization {
        applyAutoCapitalizationIfNeeded(before: String(before.dropLast(deleteCount)) + insertion)
      }
    }
    if switchToLetters { rebuildKeyLayer(force: false) }
  }

  private func handleReturnTap() {
    lastTypedChar = nil
    lastAutoCorrection = nil
    if activeOverlay == .quickThread {
      submitQuickThread()
      return
    }
    if activeOverlay == .quickAI && quickAiCustomMode {
      let prompt = quickAiCustomPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
      if !prompt.isEmpty {
        quickAiCustomMode = false
        runQuickAiPrompt(prompt)
      }
      return
    }
    ownEditTimestamp = CACurrentMediaTime()
    textDocumentProxy.insertText("\n")
    if config.autoCapitalization && shiftMode == .lower && layerMode == .letters {
      shiftMode = .once
      updateShiftAppearance()
    }
    cancelSuggestionWork()
    clearSuggestions()
  }

  private func handleLanguageSwitchTap() {
    triggerHaptic()
    activeLanguage = (activeLanguage == "en") ? "nl" : "en"
    config.language = activeLanguage
    config.secondaryLanguage = (activeLanguage == "en") ? "nl" : "en"
    store.saveConfig(config)
    updateLanguageBadge()
    updateTopBarLeftContent()
    scheduleSuggestionsRefresh(immediate: true)
  }

  // MARK: - Auto-Capitalization & Asynchronous Debounced EN/NL Suggestions

  private func applyAutoCapitalizationIfNeeded(before: String) {
    guard config.autoCapitalization, shiftMode != .capsLock, layerMode == .letters, !isTypingInInlinePrompt else {
      return
    }
    let shouldCap =
      before.allSatisfy { $0.isWhitespace && !$0.isNewline }
      || before.hasSuffix("\n")
      || before.hasSuffix(". ")
      || before.hasSuffix("! ")
      || before.hasSuffix("? ")
    let nextMode: ShiftMode = shouldCap ? .once : .lower
    if nextMode != shiftMode {
      shiftMode = nextMode
      if renderedLayerMode == layerMode { updateShiftAppearance() }
    }
  }

  private static func extractTrailingWord(from before: String) -> String {
    var chars: [UnicodeScalar] = []
    for scalar in before.unicodeScalars.reversed() {
      if CharacterSet.letters.contains(scalar) || scalar == "'" || scalar == "-" {
        chars.append(scalar)
      } else {
        break
      }
    }
    return String(String.UnicodeScalarView(chars.reversed()))
  }

  private func cancelSuggestionWork() {
    suggestionDebounceWorkItem?.cancel()
    suggestionDebounceWorkItem = nil
    suggestionGeneration &+= 1
  }

  private func clearSuggestions() {
    currentSuggestionWord = ""
    currentAutoCorrectCandidate = nil
    guard !currentSuggestions.isEmpty else { return }
    currentSuggestions = []
    updateTopBarLeftContent()
  }

  private func scheduleSuggestionsRefresh(immediate: Bool, updateCapitalization: Bool = false) {
    cancelSuggestionWork()
    let gen = suggestionGeneration
    let suggest = dictationPhase == .idle && pendingDictation == nil && config.showSuggestions && !isTypingInInlinePrompt
    let capitalize = updateCapitalization && config.autoCapitalization && !isTypingInInlinePrompt
    if !suggest { clearSuggestions() }
    guard suggest || capitalize else { return }

    let work = DispatchWorkItem { [weak self] in
      guard let self, self.suggestionGeneration == gen, !self.keyGrid.isTrackingTouch else { return }
      let before = self.textDocumentProxy.documentContextBeforeInput ?? ""
      if capitalize { self.applyAutoCapitalizationIfNeeded(before: before) }
      guard suggest else { return }
      let word = Self.extractTrailingWord(from: before)
      guard !word.isEmpty else {
        self.clearSuggestions()
        return
      }
      let entries = self.config.textReplacements ? self.lexiconEntries : []
      self.lexiconQueue.async { [weak self] in
        let lower = word.lowercased()
        var candidates = SuggestionCandidates()
        for entry in entries where entry.input.caseInsensitiveCompare(word) == .orderedSame {
          candidates.append(entry.output)
          if candidates.isFull { break }
        }
        if !candidates.isFull && lower.count >= 2 {
          for entry in entries {
            if entry.input.lowercased().hasPrefix(lower) || entry.output.lowercased().hasPrefix(lower) {
              candidates.append(entry.output)
              if candidates.isFull { break }
            }
          }
        }
        DispatchQueue.main.async { [weak self, candidates] in
          guard let self, self.suggestionGeneration == gen, !self.keyGrid.isTrackingTouch else { return }
          self.finishSuggestions(for: word, lexicon: candidates)
        }
      }
    }
    suggestionDebounceWorkItem = work
    if immediate {
      work.perform()
    } else {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.095, execute: work)
    }
  }

  private struct SuggestionCandidates {
    var values: [String] = []
    var isFull: Bool { values.count == 3 }

    mutating func append(_ candidate: String) {
      let clean = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !clean.isEmpty, !values.contains(where: { $0.caseInsensitiveCompare(clean) == .orderedSame }) else {
        return
      }
      values.append(clean)
    }
  }

  /// Bilingual EN/NL spatial QWERTY auto-correction.
  /// Never alters words valid in either English or Dutch, all-caps acronyms, or camelCase identifiers.
  private func bestAutoCorrection(for word: String) -> String? {
    guard config.autoCorrection, word.count >= 2, word.count <= 24 else { return nil }
    guard word.allSatisfy({ $0.isLetter || $0 == "'" }) else { return nil }
    // Skip all-caps acronyms (API, PR, SSH) and camelCase identifiers (viewDidLoad).
    let tail = word.dropFirst()
    if tail.contains(where: { $0.isUppercase }) { return nil }

    let primaryLang = activeLanguage == "nl" ? "nl_NL" : "en_US"
    let secondaryLang = activeLanguage == "nl" ? "en_US" : "nl_NL"
    let range = NSRange(word.startIndex..., in: word)

    // If valid in primary OR secondary language, do not autocorrect.
    let missPrimary = textChecker.rangeOfMisspelledWord(
      in: word, range: range, startingAt: 0, wrap: false, language: primaryLang
    )
    if missPrimary.location == NSNotFound { return nil }
    let missSecondary = textChecker.rangeOfMisspelledWord(
      in: word, range: range, startingAt: 0, wrap: false, language: secondaryLang
    )
    if missSecondary.location == NSNotFound { return nil }

    var guessPool: [String] = []
    if let primaryGuesses = textChecker.guesses(forWordRange: missPrimary, in: word, language: primaryLang) {
      guessPool.append(contentsOf: primaryGuesses.prefix(8))
    }
    if let secondaryGuesses = textChecker.guesses(forWordRange: missSecondary, in: word, language: secondaryLang) {
      for g in secondaryGuesses.prefix(5) where !guessPool.contains(g) {
        guessPool.append(g)
      }
    }
    guard !guessPool.isEmpty else { return nil }

    var bestGuess: String?
    var bestScore = Double.greatestFiniteMagnitude
    for (idx, candidate) in guessPool.enumerated() {
      guard !candidate.contains(" "), !candidate.contains("-") else { continue }
      let spatial = TypingGeometry.spatialEditCost(typed: word, candidate: candidate)
      // Slight rank bias favors Apple's language-model ordering when spatial distance ties.
      let score = spatial + Double(idx) * 0.04
      if score < bestScore {
        bestScore = score
        bestGuess = candidate
      }
    }

    let maxAllowed = word.count <= 4 ? 1.15 : 1.55
    guard let chosen = bestGuess, bestScore <= maxAllowed else { return nil }
    if word.first?.isUppercase == true, let first = chosen.first, first.isLowercase {
      return first.uppercased() + chosen.dropFirst()
    }
    return chosen
  }

  private func finishSuggestions(for word: String, lexicon: SuggestionCandidates) {
    var candidates = lexicon
    let autoFix = (config.autoCorrection && textDocumentProxy.autocorrectionType != .no)
      ? bestAutoCorrection(for: word)
      : nil
    currentAutoCorrectCandidate = autoFix
    if let autoFix {
      candidates.append(autoFix)
    }

    let range = NSRange(word.startIndex..., in: word)
    let language = activeLanguage == "nl" ? "nl_NL" : "en_US"
    if !candidates.isFull,
      let completions = textChecker.completions(forPartialWordRange: range, in: word, language: language)
    {
      for completion in completions {
        candidates.append(completion)
        if candidates.isFull { break }
      }
    }
    if !candidates.isFull {
      let misspelled = textChecker.rangeOfMisspelledWord(
        in: word, range: range, startingAt: 0, wrap: false, language: language
      )
      if misspelled.location != NSNotFound,
        let guesses = textChecker.guesses(forWordRange: misspelled, in: word, language: language)
      {
        for guess in guesses {
          candidates.append(guess)
          if candidates.isFull { break }
        }
      }
    }
    currentSuggestionWord = word
    currentSuggestions = candidates.values
    updateTopBarLeftContent()
  }

  private func handleQuickPasteTapped() {
    triggerHaptic()
    let textToInsert: String?
    if let otp = quickPasteOtpCode, (isOtpField || quickPasteText == nil || (quickPasteText?.count ?? 0) <= 280) {
      textToInsert = otp
    } else {
      textToInsert = quickPasteText
    }
    guard let payload = textToInsert, !payload.isEmpty else { return }
    dismissedPasteboardChangeCount = lastSeenPasteboardChangeCount
    quickPasteOtpCode = nil
    quickPasteText = nil
    insertTypedText(payload)
    updateTopBarLeftContent()
  }

  private func updateTopBarLeftContent() {
    let p = palette
    if dictationPhase != .idle {
      suggestionsStack.isHidden = true
      languageButton.isHidden = true
      quickPasteButton.isHidden = true
      pendingDictationButton.isHidden = true
      dictationHudStack.isHidden = false
      switch dictationPhase {
      case .idle:
        break
      case .preparing:
        dictationDotView.backgroundColor = p.accentBg
        dictationDotView.transform = .identity
        dictationStatusLabel.text = "Starting mic…"
        dictationStatusLabel.textColor = p.textPrimary
      case .recording:
        dictationDotView.backgroundColor = p.dangerBg
        let secs = Int(dictationSeconds)
        dictationStatusLabel.text = String(format: "%@ · %d:%02d", dictationTargetLabel, secs / 60, secs % 60)
        dictationStatusLabel.textColor = p.textPrimary
      case .transcribing:
        dictationDotView.backgroundColor = p.accentBg
        dictationDotView.transform = .identity
        dictationStatusLabel.text = "Transcribing (\(dictationTargetLabel))…"
        dictationStatusLabel.textColor = p.accentBg
      case .error(let msg):
        dictationDotView.backgroundColor = p.dangerBg
        dictationDotView.transform = .identity
        dictationStatusLabel.text = msg
        dictationStatusLabel.textColor = p.dangerBg
      }
      return
    }

    dictationHudStack.isHidden = true

    if pendingDictation != nil {
      suggestionsStack.isHidden = true
      languageButton.isHidden = true
      quickPasteButton.isHidden = true
      pendingDictationButton.isHidden = false
      return
    }
    pendingDictationButton.isHidden = true

    if config.showSuggestions && !isTypingInInlinePrompt && !currentSuggestions.isEmpty {
      languageButton.isHidden = true
      quickPasteButton.isHidden = true
      suggestionsStack.isHidden = false
      UIView.performWithoutAnimation {
        for (idx, btn) in suggestionButtons.enumerated() {
          if idx < currentSuggestions.count {
            let title = currentSuggestions[idx]
            let isAutoFix = (idx == 0 && title == currentAutoCorrectCandidate)
            btn.setTitle(title, for: .normal)
            btn.backgroundColor = isAutoFix ? p.selectionBg : p.modifierBg
            btn.setTitleColor(isAutoFix ? p.accentBg : p.textPrimary, for: .normal)
            btn.layer.borderWidth = isAutoFix ? 1 : 0
            btn.layer.borderColor = (isAutoFix ? p.accentBg : UIColor.clear).cgColor
            btn.isHidden = false
          } else {
            btn.isHidden = true
          }
        }
      }
      return
    }

    suggestionsStack.isHidden = true

    // Surface one-tap OTP code or iOS clipboard quick-paste pill when not mid-word.
    let hasFreshPaste = lastSeenPasteboardChangeCount != dismissedPasteboardChangeCount
    if config.quickPasteBar, !isTypingInInlinePrompt, let otp = quickPasteOtpCode, (hasFreshPaste || isOtpField) {
      languageButton.isHidden = true
      quickPasteButton.isHidden = false
      quickPasteButton.setTitle("Code · \(otp)", for: .normal)
      quickPasteButton.setTitleColor(p.accentBg, for: .normal)
      quickPasteButton.backgroundColor = p.selectionBg
      return
    }
    if config.quickPasteBar, !isTypingInInlinePrompt, hasFreshPaste, let clip = quickPasteText, !clip.isEmpty {
      languageButton.isHidden = true
      quickPasteButton.isHidden = false
      let preview = String(clip.replacingOccurrences(of: "\n", with: " ").prefix(22))
      let suffix = clip.count > 22 ? "…" : ""
      quickPasteButton.setTitle("Paste · \(preview)\(suffix)", for: .normal)
      quickPasteButton.setTitleColor(p.textPrimary, for: .normal)
      quickPasteButton.backgroundColor = p.modifierBg
      return
    }

    quickPasteButton.isHidden = true
    languageButton.isHidden = isTypingInInlinePrompt
    languageButton.setTitle(activeLanguage == "nl" ? "Dovo · NL" : "Dovo · EN", for: .normal)
    languageButton.accessibilityLabel = activeLanguage == "nl" ? "Switch to English" : "Switch to Dutch"
  }

  private func handleSuggestionTapped(at index: Int) {
    guard currentSuggestions.indices.contains(index) else { return }
    let suggestion = currentSuggestions[index]
    let word = currentSuggestionWord
    let proxy = textDocumentProxy
    guard !isTypingInInlinePrompt, proxy.selectedText?.isEmpty != false,
      let before = proxy.documentContextBeforeInput, Self.extractTrailingWord(from: before) == word
    else {
      clearSuggestions()
      return
    }
    cancelSuggestionWork()
    ownEditTimestamp = CACurrentMediaTime()
    for _ in 0..<word.count { proxy.deleteBackward() }
    proxy.insertText(suggestion + " ")
    triggerHaptic()
    clearSuggestions()
  }

  private func openHostURL(_ urlString: String) {
    guard let url = URL(string: urlString) else { return }
    var responder: UIResponder? = self
    while let current = responder {
      if let application = current as? UIApplication {
        application.open(url, options: [:], completionHandler: nil)
        return
      }
      responder = current.next
    }
    extensionContext?.open(url, completionHandler: nil)
  }

  // MARK: - Inline Overlays (Clipboard, Snippets, Quick AI, Quick-Start Thread)

  private func toggleOverlay(_ panel: OverlayPanel) {
    keyGrid.cancelAllTouches()
    triggerHaptic()
    if dictationSessionId != nil && (activeOverlay == .quickThread || panel == .quickThread) { cancelDictation() }
    if activeOverlay == panel {
      activeOverlay = .none
      quickAiCustomMode = false
      threadPickerMode = .none
    } else {
      activeOverlay = panel
      quickAiCustomMode = false
      threadPickerMode = .none
      if panel == .clipboard {
        clipboardEntries = store.captureSystemClipboardIfNeeded(
          hasFullAccess: hasFullAccess,
          enabled: config.clipboardCaptureEnabled
        )
      } else if panel == .snippets {
        snippets = store.loadSnippets()
      } else if panel == .quickThread {
        catalog = store.loadCatalog()
        ensureValidThreadSelections()
        threadStatusMessage = nil
        threadCreatedId = nil
        if threadPromptText.isEmpty {
          let ctx = currentFieldText()
          if !ctx.isEmpty {
            threadPromptText = ctx
          }
        }
      } else if panel == .quickAI {
        catalog = store.loadCatalog()
        ensureValidThreadSelections()
        quickAiError = nil
      }
    }
    updateToolbarButtonStyles()
    updateReturnKeyAppearance(force: true)
    rebuildOverlay()
    updateTopBarLeftContent()
    scheduleSuggestionsRefresh(immediate: true)
  }

  private func currentFieldText() -> String {
    let before = textDocumentProxy.documentContextBeforeInput ?? ""
    let after = textDocumentProxy.documentContextAfterInput ?? ""
    return (before + after).trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private func rebuildOverlay() {
    overlayContainer.subviews.forEach { $0.removeFromSuperview() }
    updateHeights()
    guard activeOverlay != .none else { return }

    switch activeOverlay {
    case .none:
      break
    case .clipboard:
      buildClipboardOverlay()
    case .snippets:
      buildSnippetsOverlay()
    case .quickAI:
      buildQuickAiOverlay()
    case .quickThread:
      buildQuickThreadOverlay()
    }
  }

  private func makeRowStack(spacing: CGFloat = 6) -> UIStackView {
    let row = UIStackView()
    row.axis = .horizontal
    row.spacing = spacing
    row.alignment = .fill
    row.distribution = .fill
    row.translatesAutoresizingMaskIntoConstraints = false
    return row
  }

  private func makeOverlayHeader(
    title: String,
    backAction: (() -> Void)? = nil,
    trailing: UIView? = nil
  ) -> UIView {
    let p = palette
    let header = UIView()
    header.translatesAutoresizingMaskIntoConstraints = false
    header.heightAnchor.constraint(equalToConstant: 34).isActive = true

    let titleLeadingAnchor: NSLayoutXAxisAnchor
    let titleLeadingConstant: CGFloat
    if let backAction = backAction {
      let backBtn = UIButton(type: .system)
      backBtn.setImage(
        UIImage(
          systemName: "chevron.left",
          withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold)
        ),
        for: .normal
      )
      backBtn.tintColor = p.accentBg
      backBtn.accessibilityLabel = "Back"
      backBtn.translatesAutoresizingMaskIntoConstraints = false
      backBtn.addAction(
        UIAction { [weak self] _ in
          self?.triggerHaptic()
          backAction()
        },
        for: .touchUpInside
      )
      header.addSubview(backBtn)
      NSLayoutConstraint.activate([
        backBtn.leadingAnchor.constraint(equalTo: header.leadingAnchor, constant: 6),
        backBtn.centerYAnchor.constraint(equalTo: header.centerYAnchor),
        backBtn.widthAnchor.constraint(equalToConstant: 28),
        backBtn.heightAnchor.constraint(equalToConstant: 28),
      ])
      titleLeadingAnchor = backBtn.trailingAnchor
      titleLeadingConstant = 2
    } else {
      titleLeadingAnchor = header.leadingAnchor
      titleLeadingConstant = 12
    }

    let label = UILabel()
    label.text = title
    label.font = .systemFont(ofSize: 13, weight: .semibold)
    label.textColor = p.textPrimary
    label.translatesAutoresizingMaskIntoConstraints = false

    let closeBtn = UIButton(type: .system)
    closeBtn.setImage(
      UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .semibold)),
      for: .normal
    )
    closeBtn.accessibilityLabel = "Close"
    closeBtn.tintColor = p.textMuted
    closeBtn.translatesAutoresizingMaskIntoConstraints = false
    closeBtn.addAction(
      UIAction { [weak self] _ in
        self?.toggleOverlay(self?.activeOverlay ?? .none)
      },
      for: .touchUpInside
    )

    header.addSubview(label)
    header.addSubview(closeBtn)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: titleLeadingAnchor, constant: titleLeadingConstant),
      label.centerYAnchor.constraint(equalTo: header.centerYAnchor),
      closeBtn.trailingAnchor.constraint(equalTo: header.trailingAnchor, constant: -8),
      closeBtn.centerYAnchor.constraint(equalTo: header.centerYAnchor),
      closeBtn.widthAnchor.constraint(equalToConstant: 28),
      closeBtn.heightAnchor.constraint(equalToConstant: 28),
    ])

    if let trailing = trailing {
      trailing.translatesAutoresizingMaskIntoConstraints = false
      header.addSubview(trailing)
      NSLayoutConstraint.activate([
        trailing.trailingAnchor.constraint(equalTo: closeBtn.leadingAnchor, constant: -6),
        trailing.centerYAnchor.constraint(equalTo: header.centerYAnchor),
        label.trailingAnchor.constraint(lessThanOrEqualTo: trailing.leadingAnchor, constant: -6),
      ])
    } else {
      label.trailingAnchor.constraint(lessThanOrEqualTo: closeBtn.leadingAnchor, constant: -6).isActive = true
    }
    return header
  }

  private func embedScrollList(header: UIView, contentStack: UIStackView) {
    let scroll = UIScrollView()
    scroll.translatesAutoresizingMaskIntoConstraints = false
    scroll.showsVerticalScrollIndicator = true
    scroll.isDirectionalLockEnabled = true
    scroll.contentInsetAdjustmentBehavior = .never

    contentStack.axis = .vertical
    contentStack.spacing = 6
    contentStack.translatesAutoresizingMaskIntoConstraints = false
    scroll.addSubview(contentStack)

    overlayContainer.addSubview(header)
    overlayContainer.addSubview(scroll)

    NSLayoutConstraint.activate([
      header.topAnchor.constraint(equalTo: overlayContainer.topAnchor, constant: 2),
      header.leadingAnchor.constraint(equalTo: overlayContainer.leadingAnchor),
      header.trailingAnchor.constraint(equalTo: overlayContainer.trailingAnchor),

      scroll.topAnchor.constraint(equalTo: header.bottomAnchor, constant: 2),
      scroll.leadingAnchor.constraint(equalTo: overlayContainer.leadingAnchor, constant: 8),
      scroll.trailingAnchor.constraint(equalTo: overlayContainer.trailingAnchor, constant: -8),
      scroll.bottomAnchor.constraint(equalTo: overlayContainer.bottomAnchor, constant: -6),

      contentStack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
      contentStack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
      contentStack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
      contentStack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
      contentStack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
    ])
  }

  private func makeEmptyNotice(_ text: String, buttonTitle: String? = nil, action: (() -> Void)? = nil) -> UIView {
    let p = palette
    let box = UIStackView()
    box.axis = .vertical
    box.spacing = 6
    box.alignment = .center
    box.layoutMargins = UIEdgeInsets(top: 12, left: 10, bottom: 12, right: 10)
    box.isLayoutMarginsRelativeArrangement = true

    let lbl = UILabel()
    lbl.text = text
    lbl.font = .systemFont(ofSize: 12)
    lbl.textColor = p.textSecondary
    lbl.numberOfLines = 0
    lbl.textAlignment = .center
    box.addArrangedSubview(lbl)

    if let title = buttonTitle, let action = action {
      let btn = makePillButton(title: title, highlighted: true, action: action)
      box.addArrangedSubview(btn)
    }
    return box
  }

  private func makePillButton(title: String, highlighted: Bool, action: @escaping () -> Void) -> UIButton {
    let p = palette
    let btn = UIButton(type: .system)
    btn.setTitle(title, for: .normal)
    btn.titleLabel?.font = .systemFont(ofSize: 12, weight: .semibold)
    btn.titleLabel?.lineBreakMode = .byTruncatingTail
    btn.setTitleColor(highlighted ? p.onAccent : p.textPrimary, for: .normal)
    btn.backgroundColor = highlighted ? p.accentBg : p.surfaceElevated
    btn.layer.cornerRadius = 9
    btn.layer.cornerCurve = .continuous
    btn.layer.borderWidth = highlighted ? 0 : 1
    btn.layer.borderColor = p.border.cgColor
    btn.contentEdgeInsets = UIEdgeInsets(top: 5, left: 10, bottom: 5, right: 10)
    btn.addAction(UIAction { _ in action() }, for: .touchUpInside)
    return btn
  }

  // MARK: - Dovo Studio Native Extension UI Primitives

  private func makeDovoSectionHeader(_ title: String, symbol: String? = nil, tint: UIColor? = nil) -> UIView {
    let p = palette
    let row = makeRowStack(spacing: 5)
    row.alignment = .center
    row.layoutMargins = UIEdgeInsets(top: 4, left: 4, bottom: 0, right: 4)
    row.isLayoutMarginsRelativeArrangement = true

    if let symbol = symbol {
      let iv = UIImageView(
        image: UIImage(
          systemName: symbol,
          withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold)
        )
      )
      iv.tintColor = tint ?? p.textMuted
      iv.contentMode = .scaleAspectFit
      iv.translatesAutoresizingMaskIntoConstraints = false
      iv.widthAnchor.constraint(equalToConstant: 13).isActive = true
      iv.heightAnchor.constraint(equalToConstant: 13).isActive = true
      row.addArrangedSubview(iv)
    }

    let lbl = UILabel()
    lbl.text = title
    lbl.font = .systemFont(ofSize: 11, weight: .semibold)
    lbl.textColor = p.textMuted
    row.addArrangedSubview(lbl)
    return row
  }

  private func makeDovoGroupedCard(_ rows: [UIView]) -> UIView {
    let p = palette
    let card = UIView()
    card.backgroundColor = p.surfaceElevated
    card.layer.cornerRadius = 14
    card.layer.cornerCurve = .continuous
    card.layer.borderWidth = 1.0 / UIScreen.main.scale
    card.layer.borderColor = p.border.cgColor
    card.clipsToBounds = true
    card.translatesAutoresizingMaskIntoConstraints = false

    let stack = UIStackView()
    stack.axis = .vertical
    stack.spacing = 0
    stack.alignment = .fill
    stack.translatesAutoresizingMaskIntoConstraints = false
    card.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: card.topAnchor),
      stack.bottomAnchor.constraint(equalTo: card.bottomAnchor),
      stack.leadingAnchor.constraint(equalTo: card.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: card.trailingAnchor),
    ])

    let hairline = 1.0 / UIScreen.main.scale
    for (idx, rowView) in rows.enumerated() {
      if idx > 0 {
        let sepWrapper = UIView()
        sepWrapper.translatesAutoresizingMaskIntoConstraints = false
        sepWrapper.heightAnchor.constraint(equalToConstant: hairline).isActive = true
        let sep = UIView()
        sep.backgroundColor = p.border
        sep.translatesAutoresizingMaskIntoConstraints = false
        sepWrapper.addSubview(sep)
        NSLayoutConstraint.activate([
          sep.topAnchor.constraint(equalTo: sepWrapper.topAnchor),
          sep.bottomAnchor.constraint(equalTo: sepWrapper.bottomAnchor),
          sep.leadingAnchor.constraint(equalTo: sepWrapper.leadingAnchor, constant: 12),
          sep.trailingAnchor.constraint(equalTo: sepWrapper.trailingAnchor),
        ])
        stack.addArrangedSubview(sepWrapper)
      }
      stack.addArrangedSubview(rowView)
    }
    return card
  }

  private func makeHarnessBadge(iconProvider: String?, size: CGFloat = 22) -> UIView {
    let p = palette
    let tint = harnessBrandColor(for: iconProvider, fallback: p.accentBg)
    let box = UIView()
    box.translatesAutoresizingMaskIntoConstraints = false
    box.widthAnchor.constraint(equalToConstant: size).isActive = true
    box.heightAnchor.constraint(equalToConstant: size).isActive = true
    box.backgroundColor = tint.withAlphaComponent(0.16)
    box.layer.cornerRadius = size * 0.32
    box.layer.cornerCurve = .continuous

    let iv = UIImageView(
      image: UIImage(
        systemName: harnessSymbolName(for: iconProvider),
        withConfiguration: UIImage.SymbolConfiguration(pointSize: size * 0.5, weight: .semibold)
      )
    )
    iv.tintColor = tint
    iv.contentMode = .scaleAspectFit
    iv.translatesAutoresizingMaskIntoConstraints = false
    box.addSubview(iv)
    NSLayoutConstraint.activate([
      iv.centerXAnchor.constraint(equalTo: box.centerXAnchor),
      iv.centerYAnchor.constraint(equalTo: box.centerYAnchor),
    ])
    return box
  }

  private func makeProjectAvatar(_ name: String, size: CGFloat = 24) -> UIView {
    let avatarColors: [UIColor] = [
      UIColor(red: 0.557, green: 0.349, blue: 0.969, alpha: 1.0),
      UIColor(red: 0.231, green: 0.510, blue: 0.965, alpha: 1.0),
      UIColor(red: 0.063, green: 0.639, blue: 0.498, alpha: 1.0),
      UIColor(red: 0.918, green: 0.435, blue: 0.251, alpha: 1.0),
      UIColor(red: 0.851, green: 0.275, blue: 0.545, alpha: 1.0),
      UIColor(red: 0.082, green: 0.659, blue: 0.788, alpha: 1.0),
    ]
    var hash = 0
    for scalar in name.unicodeScalars {
      hash = (hash &* 31) &+ Int(scalar.value)
    }
    let bg = avatarColors[abs(hash % avatarColors.count)]
    let words = name.split { !$0.isLetter && !$0.isNumber }
    let initials: String
    if words.count >= 2 {
      initials = "\(words[0].prefix(1))\(words[1].prefix(1))".uppercased()
    } else {
      initials = String(name.prefix(2)).uppercased()
    }

    let box = UIView()
    box.translatesAutoresizingMaskIntoConstraints = false
    box.widthAnchor.constraint(equalToConstant: size).isActive = true
    box.heightAnchor.constraint(equalToConstant: size).isActive = true
    box.backgroundColor = bg
    box.layer.cornerRadius = size * 0.28
    box.layer.cornerCurve = .continuous

    let lbl = UILabel()
    lbl.text = initials.isEmpty ? "P" : initials
    lbl.font = .systemFont(ofSize: size * 0.42, weight: .bold)
    lbl.textColor = .white
    lbl.textAlignment = .center
    lbl.translatesAutoresizingMaskIntoConstraints = false
    box.addSubview(lbl)
    NSLayoutConstraint.activate([
      lbl.centerXAnchor.constraint(equalTo: box.centerXAnchor),
      lbl.centerYAnchor.constraint(equalTo: box.centerYAnchor),
    ])
    return box
  }

  private func makeDovoFilterChip(
    title: String,
    symbol: String? = nil,
    symbolTint: UIColor? = nil,
    selected: Bool,
    showChevron: Bool = false,
    action: @escaping () -> Void
  ) -> UIButton {
    let p = palette
    let btn = UIButton(type: .system)
    btn.isSelected = selected
    btn.translatesAutoresizingMaskIntoConstraints = false
    btn.heightAnchor.constraint(equalToConstant: 30).isActive = true
    btn.backgroundColor = selected ? p.selectionBg : p.surfaceElevated
    btn.layer.cornerRadius = 15
    btn.layer.cornerCurve = .continuous
    btn.layer.borderWidth = selected ? 1 : (1.0 / UIScreen.main.scale)
    btn.layer.borderColor = (selected ? p.accentBg : p.border).cgColor
    btn.contentEdgeInsets = UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 10)

    let attr = NSMutableAttributedString(string: "")
    if let symbol = symbol,
      let img = UIImage(
        systemName: symbol,
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold)
      )
    {
      let tinted = img.withTintColor(
        selected ? p.accentBg : (symbolTint ?? p.textMuted),
        renderingMode: .alwaysOriginal
      )
      let att = NSTextAttachment()
      att.image = tinted
      att.bounds = CGRect(x: 0, y: -1.5, width: 12, height: 12)
      attr.append(NSAttributedString(attachment: att))
      attr.append(NSAttributedString(string: " "))
    }
    attr.append(
      NSAttributedString(
        string: title,
        attributes: [
          .font: UIFont.systemFont(ofSize: 12, weight: selected ? .semibold : .medium),
          .foregroundColor: selected ? p.accentBg : p.textPrimary,
        ]
      )
    )
    if showChevron,
      let chev = UIImage(
        systemName: "chevron.down",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 9, weight: .semibold)
      )
    {
      let tintedChev = chev.withTintColor(selected ? p.accentBg : p.textMuted, renderingMode: .alwaysOriginal)
      let att = NSTextAttachment()
      att.image = tintedChev
      att.bounds = CGRect(x: 0, y: -0.5, width: 9, height: 9)
      attr.append(NSAttributedString(string: " "))
      attr.append(NSAttributedString(attachment: att))
    }
    btn.setAttributedTitle(attr, for: .normal)
    btn.titleLabel?.lineBreakMode = .byTruncatingTail
    btn.addAction(
      UIAction { [weak self] _ in
        self?.triggerHaptic()
        action()
      },
      for: .touchUpInside
    )
    return btn
  }

  private func makeDovoSelectRow(
    leading: UIView?,
    title: String,
    subtitle: String? = nil,
    isFavorite: Bool = false,
    isSelected: Bool = false,
    action: @escaping () -> Void
  ) -> UIView {
    let p = palette
    let btn = UIButton(type: .custom)
    btn.accessibilityLabel = [title, subtitle].compactMap { $0 }.joined(separator: ", ")
    if isSelected { btn.accessibilityTraits.insert(.selected) }
    btn.translatesAutoresizingMaskIntoConstraints = false
    btn.backgroundColor = isSelected ? p.selectionBg.withAlphaComponent(0.55) : .clear
    btn.addAction(
      UIAction { [weak self] _ in
        self?.triggerHaptic()
        action()
      },
      for: .touchUpInside
    )

    let content = UIStackView()
    content.axis = .horizontal
    content.alignment = .center
    content.spacing = 9
    content.isUserInteractionEnabled = false
    content.translatesAutoresizingMaskIntoConstraints = false
    btn.addSubview(content)

    if let leading = leading {
      leading.isUserInteractionEnabled = false
      content.addArrangedSubview(leading)
    }

    let textStack = UIStackView()
    textStack.axis = .vertical
    textStack.spacing = 1
    textStack.alignment = .fill
    textStack.isUserInteractionEnabled = false

    let titleLbl = UILabel()
    titleLbl.text = title
    titleLbl.font = .systemFont(ofSize: 13.5, weight: isSelected ? .semibold : .medium)
    titleLbl.textColor = isSelected ? p.accentBg : p.textPrimary
    titleLbl.lineBreakMode = .byTruncatingTail
    textStack.addArrangedSubview(titleLbl)

    if let subtitle = subtitle, !subtitle.isEmpty {
      let subLbl = UILabel()
      subLbl.text = subtitle
      subLbl.font = .systemFont(ofSize: 11, weight: .regular)
      subLbl.textColor = p.textMuted
      subLbl.lineBreakMode = .byTruncatingTail
      textStack.addArrangedSubview(subLbl)
    }
    textStack.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    content.addArrangedSubview(textStack)

    if isFavorite {
      let star = UIImageView(
        image: UIImage(
          systemName: "star.fill",
          withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold)
        )
      )
      star.tintColor = p.accentBg
      star.contentMode = .scaleAspectFit
      star.translatesAutoresizingMaskIntoConstraints = false
      star.widthAnchor.constraint(equalToConstant: 14).isActive = true
      star.heightAnchor.constraint(equalToConstant: 14).isActive = true
      content.addArrangedSubview(star)
    }

    if isSelected {
      let check = UIImageView(
        image: UIImage(
          systemName: "checkmark",
          withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .bold)
        )
      )
      check.tintColor = p.accentBg
      check.contentMode = .scaleAspectFit
      check.translatesAutoresizingMaskIntoConstraints = false
      check.widthAnchor.constraint(equalToConstant: 16).isActive = true
      check.heightAnchor.constraint(equalToConstant: 16).isActive = true
      content.addArrangedSubview(check)
    }

    NSLayoutConstraint.activate([
      btn.heightAnchor.constraint(greaterThanOrEqualToConstant: subtitle == nil ? 38 : 44),
      content.topAnchor.constraint(equalTo: btn.topAnchor, constant: 6),
      content.bottomAnchor.constraint(equalTo: btn.bottomAnchor, constant: -6),
      content.leadingAnchor.constraint(equalTo: btn.leadingAnchor, constant: 11),
      content.trailingAnchor.constraint(equalTo: btn.trailingAnchor, constant: -11),
    ])
    return btn
  }

  private func makeHorizontalChipScroll(_ chips: [UIButton]) -> UIScrollView {
    let scroll = UIScrollView()
    scroll.showsHorizontalScrollIndicator = false
    scroll.isDirectionalLockEnabled = true
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.translatesAutoresizingMaskIntoConstraints = false
    scroll.heightAnchor.constraint(equalToConstant: 32).isActive = true

    let row = makeRowStack(spacing: 6)
    row.alignment = .center
    for chip in chips {
      row.addArrangedSubview(chip)
    }
    scroll.addSubview(row)
    NSLayoutConstraint.activate([
      row.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
      row.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
      row.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
      row.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
      row.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor),
    ])
    if let selected = chips.first(where: { $0.isSelected }) {
      DispatchQueue.main.async { [weak scroll, weak selected] in
        guard let scroll, let selected else { return }
        scroll.layoutIfNeeded()
        scroll.scrollRectToVisible(selected.convert(selected.bounds, to: scroll), animated: false)
      }
    }
    return scroll
  }

  private func reasoningDisplayLabel(for id: String, options: [KeyboardReasoningOption]?) -> String {
    if id.isEmpty { return "" }
    if let match = options?.first(where: { $0.id == id }) {
      return match.name
    }
    switch id.lowercased() {
    case "xhigh":
      return "Extra high"
    default:
      return id.prefix(1).uppercased() + id.dropFirst()
    }
  }

  // MARK: - Clipboard Overlay

  private func buildClipboardOverlay() {
    let p = palette
    let header = makeOverlayHeader(title: "Clipboard history")
    let stack = UIStackView()

    if !hasFullAccess {
      stack.addArrangedSubview(
        makeEmptyNotice(
          "Enable Allow Full Access in iOS Settings → Dovo Studio → Keyboards for clipboard history and synced clips.",
          buttonTitle: "Open Settings"
        ) { [weak self] in
          self?.openHostURL(UIApplication.openSettingsURLString)
        }
      )
      embedScrollList(header: header, contentStack: stack)
      return
    }

    if clipboardEntries.isEmpty {
      stack.addArrangedSubview(makeEmptyNotice("No clipboard items yet. Copy text in any app or on a paired computer."))
    } else {
      for entry in clipboardEntries.prefix(25) {
        let card = UIView()
        card.backgroundColor = p.surfaceElevated
        card.layer.cornerRadius = 9
        card.layer.cornerCurve = .continuous
        card.layer.borderWidth = 1
        card.layer.borderColor = p.border.cgColor
        card.translatesAutoresizingMaskIntoConstraints = false

        let textBtn = UIButton(type: .system)
        let preview = entry.text.replacingOccurrences(of: "\n", with: " ")
        let subtitle = entry.source == "synced" ? (entry.sourceLabel ?? "Synced") : nil
        let displayText = subtitle.map { "[\($0)] \(preview)" } ?? preview
        textBtn.setTitle(displayText, for: .normal)
        textBtn.setTitleColor(p.textPrimary, for: .normal)
        textBtn.titleLabel?.font = .systemFont(ofSize: 13)
        textBtn.titleLabel?.lineBreakMode = .byTruncatingTail
        textBtn.contentHorizontalAlignment = .left
        textBtn.translatesAutoresizingMaskIntoConstraints = false
        textBtn.addAction(
          UIAction { [weak self] _ in
            guard let self = self else { return }
            self.triggerHaptic()
            self.ownEditTimestamp = CACurrentMediaTime()
            self.textDocumentProxy.insertText(entry.text)
            self.scheduleSuggestionsRefresh(immediate: false)
          },
          for: .touchUpInside
        )

        let pinBtn = UIButton(type: .system)
        pinBtn.setImage(
          UIImage(
            systemName: entry.pinned ? "pin.fill" : "pin",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .medium)
          ),
          for: .normal
        )
        pinBtn.tintColor = entry.pinned ? p.accentBg : p.textMuted
        pinBtn.translatesAutoresizingMaskIntoConstraints = false
        pinBtn.addAction(
          UIAction { [weak self] _ in
            guard let self = self else { return }
            self.triggerHaptic()
            self.clipboardEntries = self.store.toggleClipboardPin(id: entry.id)
            self.rebuildOverlay()
          },
          for: .touchUpInside
        )

        let delBtn = UIButton(type: .system)
        delBtn.setImage(
          UIImage(systemName: "trash", withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .medium)),
          for: .normal
        )
        delBtn.tintColor = p.textMuted
        delBtn.translatesAutoresizingMaskIntoConstraints = false
        delBtn.addAction(
          UIAction { [weak self] _ in
            guard let self = self else { return }
            self.triggerHaptic()
            self.clipboardEntries = self.store.deleteClipboardEntry(id: entry.id)
            self.rebuildOverlay()
          },
          for: .touchUpInside
        )

        card.addSubview(textBtn)
        card.addSubview(pinBtn)
        card.addSubview(delBtn)
        NSLayoutConstraint.activate([
          card.heightAnchor.constraint(greaterThanOrEqualToConstant: 36),
          textBtn.topAnchor.constraint(equalTo: card.topAnchor, constant: 4),
          textBtn.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -4),
          textBtn.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
          textBtn.trailingAnchor.constraint(equalTo: pinBtn.leadingAnchor, constant: -4),

          pinBtn.centerYAnchor.constraint(equalTo: card.centerYAnchor),
          pinBtn.trailingAnchor.constraint(equalTo: delBtn.leadingAnchor, constant: -2),
          pinBtn.widthAnchor.constraint(equalToConstant: 28),
          pinBtn.heightAnchor.constraint(equalToConstant: 28),

          delBtn.centerYAnchor.constraint(equalTo: card.centerYAnchor),
          delBtn.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -6),
          delBtn.widthAnchor.constraint(equalToConstant: 28),
          delBtn.heightAnchor.constraint(equalToConstant: 28),
        ])
        stack.addArrangedSubview(card)
      }
    }
    embedScrollList(header: header, contentStack: stack)
  }

  // MARK: - Snippets Overlay

  private func buildSnippetsOverlay() {
    let p = palette
    let manageBtn = makePillButton(title: "Manage", highlighted: false) { [weak self] in
      self?.openHostURL("dovo://settings/keyboard")
    }
    let header = makeOverlayHeader(title: "Pinned snippets", trailing: manageBtn)
    let stack = UIStackView()

    if snippets.isEmpty {
      stack.addArrangedSubview(
        makeEmptyNotice(
          "Add pinned snippets and templates in Dovo Studio → Settings → Keyboard.",
          buttonTitle: "Open Keyboard Settings"
        ) { [weak self] in
          self?.openHostURL("dovo://settings/keyboard")
        }
      )
    } else {
      for snippet in snippets {
        let btn = UIButton(type: .system)
        btn.backgroundColor = p.surfaceElevated
        btn.layer.cornerRadius = 9
        btn.layer.cornerCurve = .continuous
        btn.layer.borderWidth = 1
        btn.layer.borderColor = p.border.cgColor
        btn.contentHorizontalAlignment = .left
        btn.contentEdgeInsets = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
        let titleAttr = NSMutableAttributedString(
          string: snippet.title,
          attributes: [.font: UIFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: p.textPrimary]
        )
        if let sc = snippet.shortcut {
          titleAttr.append(
            NSAttributedString(
              string: "  \(sc)",
              attributes: [.font: UIFont.monospacedSystemFont(ofSize: 11, weight: .regular), .foregroundColor: p.accentBg]
            )
          )
        }
        titleAttr.append(
          NSAttributedString(
            string: "\n\(snippet.text.replacingOccurrences(of: "\n", with: " "))",
            attributes: [.font: UIFont.systemFont(ofSize: 12), .foregroundColor: p.textSecondary]
          )
        )
        btn.titleLabel?.numberOfLines = 2
        btn.titleLabel?.lineBreakMode = .byTruncatingTail
        btn.setAttributedTitle(titleAttr, for: .normal)
        btn.addAction(
          UIAction { [weak self] _ in
            guard let self = self else { return }
            self.triggerHaptic()
            self.ownEditTimestamp = CACurrentMediaTime()
            self.textDocumentProxy.insertText(snippet.text)
            self.scheduleSuggestionsRefresh(immediate: false)
          },
          for: .touchUpInside
        )
        stack.addArrangedSubview(btn)
      }
    }
    embedScrollList(header: header, contentStack: stack)
  }

  // MARK: - Quick AI Overlay

  private func buildQuickAiOverlay() {
    let p = palette
    quickAiPromptLabel = nil
    let machine = selectedMachine()
    let headerTitle = machine.map { "Quick AI · \($0.name)" } ?? "Quick AI"
    let header = makeOverlayHeader(title: headerTitle)
    let stack = UIStackView()

    if !hasFullAccess {
      stack.addArrangedSubview(
        makeEmptyNotice(
          "Allow Full Access is required so Dovo Keyboard can reach your paired computer for Quick AI.",
          buttonTitle: "Open Settings"
        ) { [weak self] in
          self?.openHostURL(UIApplication.openSettingsURLString)
        }
      )
      embedScrollList(header: header, contentStack: stack)
      return
    }

    guard let machine = machine, machine.online else {
      stack.addArrangedSubview(
        makeEmptyNotice(
          "No paired computer is online right now. Open Dovo Studio to reconnect.",
          buttonTitle: "Open Quick AI"
        ) { [weak self] in
          self?.openHostURL("dovo://quick-ai")
        }
      )
      embedScrollList(header: header, contentStack: stack)
      return
    }

    if quickAiCustomMode {
      let promptLabel = UILabel()
      promptLabel.text = quickAiCustomPrompt.isEmpty ? "Type a Quick AI prompt below, then tap ✨…" : quickAiCustomPrompt + "▎"
      promptLabel.font = .systemFont(ofSize: 13)
      promptLabel.textColor = quickAiCustomPrompt.isEmpty ? p.textMuted : p.textPrimary
      promptLabel.numberOfLines = 2
      quickAiPromptLabel = promptLabel
      stack.addArrangedSubview(promptLabel)

      let actions = makeRowStack(spacing: 6)
      actions.distribution = .fillEqually
      actions.addArrangedSubview(
        makePillButton(title: "Back", highlighted: false) { [weak self] in
          self?.quickAiCustomMode = false
          self?.rebuildOverlay()
        }
      )
      actions.addArrangedSubview(
        makePillButton(title: "Run Quick AI", highlighted: true) { [weak self] in
          guard let self = self else { return }
          let q = self.quickAiCustomPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
          guard !q.isEmpty else { return }
          self.quickAiCustomMode = false
          self.runQuickAiPrompt(q)
        }
      )
      stack.addArrangedSubview(actions)
      embedScrollList(header: header, contentStack: stack)
      return
    }

    if quickAiBusy {
      stack.addArrangedSubview(makeEmptyNotice("Thinking on \(machine.name)…"))
      embedScrollList(header: header, contentStack: stack)
      return
    }

    if let err = quickAiError {
      stack.addArrangedSubview(makeEmptyNotice(err))
    }

    if let result = quickAiResult {
      let preview = UILabel()
      preview.text = result
      preview.font = .systemFont(ofSize: 12)
      preview.textColor = p.textPrimary
      preview.numberOfLines = 4
      stack.addArrangedSubview(preview)

      let row = makeRowStack(spacing: 6)
      row.distribution = .fillEqually
      row.addArrangedSubview(
        makePillButton(title: "Insert", highlighted: true) { [weak self] in
          self?.triggerHaptic()
          self?.ownEditTimestamp = CACurrentMediaTime()
          self?.textDocumentProxy.insertText(result)
          self?.quickAiResult = nil
          self?.toggleOverlay(.quickAI)
        }
      )
      row.addArrangedSubview(
        makePillButton(title: "Copy", highlighted: false) { [weak self] in
          self?.triggerHaptic()
          UIPasteboard.general.string = result
        }
      )
      row.addArrangedSubview(
        makePillButton(title: "Clear", highlighted: false) { [weak self] in
          self?.quickAiResult = nil
          self?.rebuildOverlay()
        }
      )
      stack.addArrangedSubview(row)
      embedScrollList(header: header, contentStack: stack)
      return
    }

    let row1 = makeRowStack(spacing: 6)
    row1.distribution = .fillEqually
    row1.addArrangedSubview(
      makePillButton(title: "Rewrite", highlighted: false) { [weak self] in
        self?.runQuickAiTransform("Rewrite this clearly and concisely. Return only the rewritten text.")
      }
    )
    row1.addArrangedSubview(
      makePillButton(title: "Fix grammar", highlighted: false) { [weak self] in
        self?.runQuickAiTransform("Fix grammar and spelling without changing meaning. Return only the corrected text.")
      }
    )

    let row2 = makeRowStack(spacing: 6)
    row2.distribution = .fillEqually
    let translateLabel = activeLanguage == "nl" ? "Translate → EN" : "Translate → NL"
    let translateTarget = activeLanguage == "nl" ? "English" : "Dutch"
    row2.addArrangedSubview(
      makePillButton(title: translateLabel, highlighted: false) { [weak self] in
        self?.runQuickAiTransform("Translate this to \(translateTarget). Return only the translation.")
      }
    )
    row2.addArrangedSubview(
      makePillButton(title: "Shorten", highlighted: false) { [weak self] in
        self?.runQuickAiTransform("Make this shorter and tighter. Return only the shortened text.")
      }
    )

    let row3 = makeRowStack(spacing: 6)
    row3.distribution = .fillEqually
    row3.addArrangedSubview(
      makePillButton(title: "Ask custom…", highlighted: true) { [weak self] in
        self?.quickAiCustomMode = true
        self?.rebuildOverlay()
      }
    )
    stack.addArrangedSubview(row1)
    stack.addArrangedSubview(row2)
    stack.addArrangedSubview(row3)
    embedScrollList(header: header, contentStack: stack)
  }

  private func runQuickAiTransform(_ instruction: String) {
    let field = currentFieldText()
    let contextText = field.isEmpty ? (UIPasteboard.general.string ?? "") : field
    guard !contextText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      quickAiError = "Type or copy text first, or tap Ask custom."
      rebuildOverlay()
      return
    }
    runQuickAiPrompt(instruction, context: contextText)
  }

  private func runQuickAiPrompt(_ question: String, context: String? = nil) {
    guard let machine = selectedMachine(), machine.online else {
      quickAiError = "No paired computer is online."
      rebuildOverlay()
      return
    }
    quickAiBusy = true
    quickAiError = nil
    quickAiResult = nil
    rebuildOverlay()

    store.runQuickAI(machine: machine, question: question, context: context) { [weak self] result in
      DispatchQueue.main.async {
        guard let self = self else { return }
        self.quickAiBusy = false
        switch result {
        case .success(let answer):
          self.quickAiResult = answer
        case .failure(let error):
          self.quickAiError = error.localizedDescription
        }
        self.rebuildOverlay()
      }
    }
  }

  // MARK: - Quick-Start Thread Overlay (Dovo Studio Look & Feel)

  private func refreshQuickThreadPromptUI() {
    let p = palette
    if threadClearButton?.isHidden != threadPromptText.isEmpty {
      threadClearButton?.isHidden = threadPromptText.isEmpty
    }
    if let label = threadPromptLabel {
      if threadPromptText.isEmpty {
        label.attributedText = nil
        label.font = .systemFont(ofSize: 14, weight: .regular)
        label.text = "What would you like to work on?"
        label.textColor = p.textMuted
      } else {
        let attr = NSMutableAttributedString(
          string: String(threadPromptText.suffix(160)),
          attributes: [.font: UIFont.systemFont(ofSize: 14, weight: .regular), .foregroundColor: p.textPrimary]
        )
        attr.append(
          NSAttributedString(
            string: "▎",
            attributes: [.font: UIFont.systemFont(ofSize: 14, weight: .semibold), .foregroundColor: p.accentBg]
          )
        )
        label.attributedText = attr
      }
    }
    if let btn = threadStartButton {
      let hasText = threadPromptText.contains { !$0.isWhitespace }
      let hasAttachment = threadAttachment != nil
      let online = selectedMachine()?.online == true
      let ready = !threadBusy && online && (hasText || hasAttachment)
      btn.isEnabled = ready
      btn.backgroundColor = ready ? p.accentBg : p.modifierBg
      btn.tintColor = ready ? p.onAccent : p.textMuted
    }
  }

  private func buildQuickThreadOverlay() {
    let p = palette
    threadPromptLabel = nil
    threadStartButton = nil

    if !hasFullAccess {
      let header = makeOverlayHeader(title: "New thread")
      let stack = UIStackView()
      stack.addArrangedSubview(
        makeEmptyNotice(
          "Enable Allow Full Access in iOS Settings → Dovo Studio → Keyboards to start threads directly from the keyboard.",
          buttonTitle: "Open Settings"
        ) { [weak self] in
          self?.openHostURL(UIApplication.openSettingsURLString)
        }
      )
      embedScrollList(header: header, contentStack: stack)
      return
    }

    guard let machines = catalog?.machines, !machines.isEmpty, let machine = selectedMachine() else {
      let header = makeOverlayHeader(title: "New thread")
      let stack = UIStackView()
      stack.addArrangedSubview(
        makeEmptyNotice(
          "Open Dovo Studio once to sync your computers, projects, and models to the keyboard.",
          buttonTitle: "Open Dovo Studio"
        ) { [weak self] in
          self?.openHostURL("dovo://launch")
        }
      )
      embedScrollList(header: header, contentStack: stack)
      return
    }

    // Dedicated sub-sheet pickers occupy the full overlay height so browsing feels like the app.
    switch threadPickerMode {
    case .model:
      buildQuickThreadModelPicker(machine: machine)
      return
    case .project:
      buildQuickThreadProjectPicker(machines: machines, activeMachine: machine)
      return
    case .machine:
      buildQuickThreadMachinePicker(machines: machines, activeMachine: machine)
      return
    case .none:
      break
    }

    let project = selectedProject()
    let model = selectedModel()

    let trailingStack = makeRowStack(spacing: 6)
    if let createdId = threadCreatedId, let createdMachine = threadCreatedMachineId {
      trailingStack.addArrangedSubview(
        makePillButton(title: "Open ↗", highlighted: true) { [weak self] in
          self?.openHostURL("dovo://keyboard-thread?taskId=\(createdId)&runtimeId=\(createdMachine)")
        }
      )
    } else {
      trailingStack.addArrangedSubview(
        makePillButton(title: "Paste", highlighted: false) { [weak self] in
          guard let self = self else { return }
          self.triggerHaptic()
          if let clip = UIPasteboard.general.string?.trimmingCharacters(in: .whitespacesAndNewlines),
            !clip.isEmpty
          {
            if !self.threadPromptText.isEmpty && !self.threadPromptText.hasSuffix(" ") {
              self.threadPromptText.append(" ")
            }
            self.threadPromptText.append(clip)
            self.threadStatusMessage = nil
            self.rebuildOverlay()
          }
        }
      )
      let clear = makePillButton(title: "Clear", highlighted: false) { [weak self] in
        self?.triggerHaptic()
        self?.threadPromptText = ""
        self?.threadStatusMessage = nil
        self?.rebuildOverlay()
      }
      threadClearButton = clear
      trailingStack.addArrangedSubview(clear)
    }
    let header = makeOverlayHeader(title: "New thread", trailing: trailingStack)
    let stack = UIStackView()

    // 1. Scope selector bar (Project + Computer, matching Dovo Studio's New Thread screen).
    let projectTitle: String
    let projectSymbol: String
    let isScopedProject: Bool
    if let proj = project {
      if proj.kind == "auto" {
        projectTitle = "Auto Scope"
        projectSymbol = "square.3.layers.3d"
        isScopedProject = true
      } else if proj.kind == "project" {
        projectTitle = proj.name
        projectSymbol = "folder.fill"
        isScopedProject = true
      } else {
        projectTitle = "Without a project"
        projectSymbol = "circle.dashed"
        isScopedProject = false
      }
    } else {
      projectTitle = "Without a project"
      projectSymbol = "circle.dashed"
      isScopedProject = false
    }

    let projectChip = makeDovoFilterChip(
      title: projectTitle,
      symbol: projectSymbol,
      symbolTint: isScopedProject ? p.accentBg : p.textMuted,
      selected: isScopedProject,
      showChevron: true
    ) { [weak self] in
      self?.threadPickerMode = .project
      self?.rebuildOverlay()
    }

    let machineChip = makeDovoFilterChip(
      title: machine.name,
      symbol: "circle.fill",
      symbolTint: machine.online ? p.successBg : p.textMuted,
      selected: false,
      showChevron: true
    ) { [weak self] in
      self?.threadPickerMode = .machine
      self?.rebuildOverlay()
    }

    stack.addArrangedSubview(makeHorizontalChipScroll([projectChip, machineChip]))

    // 2. Dovo Studio Composer Card (prompt input + integrated bottom row: attach, model pill, round send).
    let composerCard = UIView()
    composerCard.backgroundColor = p.surfaceElevated
    composerCard.layer.cornerRadius = 15
    composerCard.layer.cornerCurve = .continuous
    composerCard.layer.borderWidth = 1.0 / UIScreen.main.scale
    composerCard.layer.borderColor = p.border.cgColor
    composerCard.translatesAutoresizingMaskIntoConstraints = false

    let promptLabel = UILabel()
    promptLabel.font = .systemFont(ofSize: 14, weight: .regular)
    promptLabel.numberOfLines = 2
    promptLabel.lineBreakMode = .byTruncatingHead
    promptLabel.translatesAutoresizingMaskIntoConstraints = false
    threadPromptLabel = promptLabel

    let composerFooter = makeRowStack(spacing: 6)
    composerFooter.alignment = .center

    let attachBtn = UIButton(type: .system)
    attachBtn.translatesAutoresizingMaskIntoConstraints = false
    attachBtn.heightAnchor.constraint(equalToConstant: 28).isActive = true
    let hasAttach = threadAttachment != nil
    attachBtn.layer.cornerRadius = 14
    attachBtn.layer.cornerCurve = .continuous
    attachBtn.backgroundColor = hasAttach ? p.selectionBg : .clear
    attachBtn.layer.borderWidth = hasAttach ? 1 : 0
    attachBtn.layer.borderColor = (hasAttach ? p.accentBg : UIColor.clear).cgColor
    if let att = threadAttachment {
      attachBtn.titleLabel?.lineBreakMode = .byTruncatingTail
      attachBtn.setTitle(" \(att.summary)", for: .normal)
      attachBtn.setImage(
        UIImage(systemName: "paperclip", withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .semibold)),
        for: .normal
      )
      attachBtn.tintColor = p.accentBg
      attachBtn.setTitleColor(p.accentBg, for: .normal)
      attachBtn.titleLabel?.font = .systemFont(ofSize: 11, weight: .semibold)
      attachBtn.contentEdgeInsets = UIEdgeInsets(top: 0, left: 8, bottom: 0, right: 8)
    } else {
      attachBtn.widthAnchor.constraint(equalToConstant: 28).isActive = true
      attachBtn.setImage(
        UIImage(
          systemName: "paperclip",
          withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .medium)
        ),
        for: .normal
      )
      attachBtn.tintColor = p.textPrimary
    }
    attachBtn.accessibilityLabel = hasAttach ? "Remove attachment" : "Attach clipboard"
    attachBtn.addAction(
      UIAction { [weak self] _ in
        guard let self = self else { return }
        self.triggerHaptic()
        if self.threadAttachment == nil {
          self.threadAttachment = self.store.readClipboardAttachment(hasFullAccess: self.hasFullAccess)
          self.threadStatusMessage = self.threadAttachment == nil ? "Copy text or an image first." : nil
        } else {
          self.threadAttachment = nil
        }
        self.rebuildOverlay()
      },
      for: .touchUpInside
    )

    let modelTitle: String
    if let mdl = model {
      let reasoningName = reasoningDisplayLabel(for: selectedReasoning, options: mdl.reasoningOptions)
      modelTitle = reasoningName.isEmpty ? mdl.label : "\(mdl.label) · \(reasoningName)"
    } else {
      modelTitle = "Choose a model"
    }
    let modelBtn = makeDovoFilterChip(
      title: modelTitle,
      symbol: harnessSymbolName(for: model?.iconProvider ?? model?.provider),
      symbolTint: harnessBrandColor(for: model?.iconProvider ?? model?.provider, fallback: p.accentBg),
      selected: false,
      showChevron: true
    ) { [weak self] in
      self?.modelPickerHarnessFilter = "all"
      self?.threadPickerMode = .model
      self?.rebuildOverlay()
    }
    modelBtn.backgroundColor = p.surface
    modelBtn.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    let spacer = UIView()
    spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)

    let startBtn = UIButton(type: .system)
    startBtn.translatesAutoresizingMaskIntoConstraints = false
    startBtn.widthAnchor.constraint(equalToConstant: 30).isActive = true
    startBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true
    startBtn.layer.cornerRadius = 15
    startBtn.accessibilityLabel = threadBusy ? "Starting thread" : "Start thread"
    startBtn.setImage(
      UIImage(
        systemName: threadBusy ? "hourglass" : "arrow.up",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .bold)
      ),
      for: .normal
    )
    startBtn.addAction(UIAction { [weak self] _ in self?.submitQuickThread() }, for: .touchUpInside)
    threadStartButton = startBtn

    composerFooter.addArrangedSubview(attachBtn)
    if hasAttach {
      attachBtn.widthAnchor.constraint(lessThanOrEqualTo: composerFooter.widthAnchor, multiplier: 0.4).isActive = true
    }
    composerFooter.addArrangedSubview(modelBtn)
    composerFooter.addArrangedSubview(spacer)
    composerFooter.addArrangedSubview(startBtn)

    composerCard.addSubview(promptLabel)
    composerCard.addSubview(composerFooter)
    NSLayoutConstraint.activate([
      promptLabel.topAnchor.constraint(equalTo: composerCard.topAnchor, constant: 10),
      promptLabel.leadingAnchor.constraint(equalTo: composerCard.leadingAnchor, constant: 12),
      promptLabel.trailingAnchor.constraint(equalTo: composerCard.trailingAnchor, constant: -12),
      promptLabel.heightAnchor.constraint(equalToConstant: 34),

      composerFooter.topAnchor.constraint(equalTo: promptLabel.bottomAnchor, constant: 8),
      composerFooter.leadingAnchor.constraint(equalTo: composerCard.leadingAnchor, constant: 8),
      composerFooter.trailingAnchor.constraint(equalTo: composerCard.trailingAnchor, constant: -8),
      composerFooter.bottomAnchor.constraint(equalTo: composerCard.bottomAnchor, constant: -8),
    ])
    stack.addArrangedSubview(composerCard)

    if let status = threadStatusMessage {
      let statusLabel = UILabel()
      statusLabel.font = .systemFont(ofSize: 11.5, weight: .medium)
      statusLabel.numberOfLines = 2
      statusLabel.text = status
      statusLabel.textColor = threadCreatedId != nil ? p.accentBg : p.textSecondary
      stack.addArrangedSubview(statusLabel)
    }

    refreshQuickThreadPromptUI()
    embedScrollList(header: header, contentStack: stack)
  }

  private func buildQuickThreadModelPicker(machine: KeyboardMachineItem) {
    let p = palette
    let activeModel = selectedModel()
    let doneBtn = makePillButton(title: "Done", highlighted: true) { [weak self] in
      self?.threadPickerMode = .none
      self?.rebuildOverlay()
    }
    let header = makeOverlayHeader(
      title: "Choose a model",
      backAction: { [weak self] in
        self?.threadPickerMode = .none
        self?.rebuildOverlay()
      },
      trailing: doneBtn
    )

    let stack = UIStackView()
    let allModels = machine.models
    let favoriteModels = allModels.filter { $0.favorite == true }

    // Distinct harnesses in display order.
    var harnessOrder: [(name: String, iconProvider: String)] = []
    for mdl in allModels {
      let hName = mdl.harnessName ?? mdl.provider.capitalized
      if !harnessOrder.contains(where: { $0.name == hName }) {
        harnessOrder.append((name: hName, iconProvider: mdl.iconProvider ?? mdl.provider))
      }
    }

    // 1. Harness filter pills (All, Favorites, then each harness).
    var filterChips: [UIButton] = []
    filterChips.append(
      makeDovoFilterChip(
        title: "All",
        selected: modelPickerHarnessFilter == "all"
      ) { [weak self] in
        self?.modelPickerHarnessFilter = "all"
        self?.rebuildOverlay()
      }
    )
    if !favoriteModels.isEmpty {
      filterChips.append(
        makeDovoFilterChip(
          title: "Favorites",
          symbol: "star.fill",
          symbolTint: p.accentBg,
          selected: modelPickerHarnessFilter == "favorites"
        ) { [weak self] in
          self?.modelPickerHarnessFilter = "favorites"
          self?.rebuildOverlay()
        }
      )
    }
    for harness in harnessOrder {
      filterChips.append(
        makeDovoFilterChip(
          title: harness.name,
          symbol: harnessSymbolName(for: harness.iconProvider),
          symbolTint: harnessBrandColor(for: harness.iconProvider, fallback: p.accentBg),
          selected: modelPickerHarnessFilter == harness.name
        ) { [weak self] in
          self?.modelPickerHarnessFilter = (self?.modelPickerHarnessFilter == harness.name) ? "all" : harness.name
          self?.rebuildOverlay()
        }
      )
    }
    stack.addArrangedSubview(makeHorizontalChipScroll(filterChips))

    // 2. Quick reasoning pills when the active model exposes reasoning options (updates live in-place).
    if let opts = activeModel?.reasoningOptions, !opts.isEmpty {
      var effortChips: [UIButton] = []
      effortChips.append(
        makeDovoFilterChip(
          title: "Default",
          selected: selectedReasoning.isEmpty
        ) { [weak self] in
          self?.selectedReasoning = ""
          self?.rebuildOverlay()
        }
      )
      for opt in opts {
        let isUltra = opt.id == "ultra"
        effortChips.append(
          makeDovoFilterChip(
            title: opt.name,
            symbol: isUltra ? "bolt.fill" : nil,
            symbolTint: p.accentBg,
            selected: selectedReasoning == opt.id
          ) { [weak self] in
            self?.selectedReasoning = opt.id
            self?.rebuildOverlay()
          }
        )
      }
      stack.addArrangedSubview(makeDovoSectionHeader("Reasoning level"))
      stack.addArrangedSubview(makeHorizontalChipScroll(effortChips))
    }

    let selectModel: (KeyboardModelItem) -> Void = { [weak self] mdl in
      guard let self = self else { return }
      if self.selectedModelId != mdl.id {
        self.selectedModelId = mdl.id
        self.selectedReasoning = mdl.validReasoning(self.selectedReasoning.isEmpty ? mdl.reasoning : self.selectedReasoning)
      }
      self.threadPickerMode = .none
      self.rebuildOverlay()
    }

    // 3. Favorites section (shown under All and Favorites filters).
    if (modelPickerHarnessFilter == "all" || modelPickerHarnessFilter == "favorites") && !favoriteModels.isEmpty {
      stack.addArrangedSubview(makeDovoSectionHeader("Favorites", symbol: "star.fill", tint: p.accentBg))
      let favRows = favoriteModels.map { mdl in
        makeDovoSelectRow(
          leading: makeHarnessBadge(iconProvider: mdl.iconProvider ?? mdl.provider, size: 22),
          title: mdl.label,
          subtitle: mdl.harnessName ?? mdl.provider.capitalized,
          isFavorite: true,
          isSelected: mdl.id == activeModel?.id
        ) {
          selectModel(mdl)
        }
      }
      stack.addArrangedSubview(makeDovoGroupedCard(favRows))
    }

    // 4. Per-harness grouped model cards.
    if modelPickerHarnessFilter != "favorites" {
      let harnessesToShow =
        modelPickerHarnessFilter == "all"
        ? harnessOrder
        : harnessOrder.filter { $0.name == modelPickerHarnessFilter }
      for harness in harnessesToShow {
        let modelsInHarness = allModels.filter {
          ($0.harnessName ?? $0.provider.capitalized) == harness.name
        }
        guard !modelsInHarness.isEmpty else { continue }
        stack.addArrangedSubview(
          makeDovoSectionHeader(
            harness.name,
            symbol: harnessSymbolName(for: harness.iconProvider),
            tint: harnessBrandColor(for: harness.iconProvider, fallback: p.textMuted)
          )
        )
        let rows = modelsInHarness.map { mdl -> UIView in
          let sub: String? =
            (!mdl.model.isEmpty && mdl.model.lowercased() != mdl.label.lowercased()) ? mdl.model : nil
          return makeDovoSelectRow(
            leading: nil,
            title: mdl.label,
            subtitle: sub,
            isFavorite: mdl.favorite == true,
            isSelected: mdl.id == activeModel?.id
          ) {
            selectModel(mdl)
          }
        }
        stack.addArrangedSubview(makeDovoGroupedCard(rows))
      }
    }

    if allModels.isEmpty {
      stack.addArrangedSubview(makeEmptyNotice("No models synced yet. Open Dovo Studio to refresh."))
    }

    embedScrollList(header: header, contentStack: stack)
  }

  private func buildQuickThreadProjectPicker(
    machines: [KeyboardMachineItem],
    activeMachine: KeyboardMachineItem
  ) {
    let p = palette
    let activeProject = selectedProject()
    let doneBtn = makePillButton(title: "Done", highlighted: true) { [weak self] in
      self?.threadPickerMode = .none
      self?.rebuildOverlay()
    }
    let header = makeOverlayHeader(
      title: "Choose a project",
      backAction: { [weak self] in
        self?.threadPickerMode = .none
        self?.rebuildOverlay()
      },
      trailing: doneBtn
    )

    let stack = UIStackView()

    // Mode pills matching Dovo Studio's mobile Start Thread screen: Without a project + Auto Scope.
    var modeChips: [UIButton] = []
    if let scratch = activeMachine.projects.first(where: { $0.kind == "scratch" }) {
      modeChips.append(
        makeDovoFilterChip(
          title: "Without a project",
          symbol: "circle.dashed",
          symbolTint: p.textMuted,
          selected: activeProject?.id == scratch.id
        ) { [weak self] in
          self?.selectedProjectId = scratch.id
          self?.threadPickerMode = .none
          self?.rebuildOverlay()
        }
      )
    }
    if let autoProj = activeMachine.projects.first(where: { $0.kind == "auto" }) {
      modeChips.append(
        makeDovoFilterChip(
          title: "Auto Scope",
          symbol: "square.3.layers.3d",
          symbolTint: p.accentBg,
          selected: activeProject?.id == autoProj.id
        ) { [weak self] in
          self?.selectedProjectId = autoProj.id
          self?.threadPickerMode = .none
          self?.rebuildOverlay()
        }
      )
    }
    if !modeChips.isEmpty {
      stack.addArrangedSubview(makeHorizontalChipScroll(modeChips))
    }

    // All projects across all paired computers (popularity & recency sorted).
    var projectRows: [UIView] = []
    for m in machines {
      let realProjects = m.projects.filter { $0.kind == "project" }
      for proj in realProjects {
        let dot = m.online ? "●" : "○"
        let branchText = proj.branch.map { "\($0) · " } ?? ""
        let subtitle = "\(branchText)\(dot) \(m.name)"
        let isSelected = m.id == activeMachine.id && proj.id == activeProject?.id
        projectRows.append(
          makeDovoSelectRow(
            leading: makeProjectAvatar(proj.name, size: 24),
            title: proj.name,
            subtitle: subtitle,
            isFavorite: proj.pinned,
            isSelected: isSelected
          ) { [weak self] in
            guard let self = self else { return }
            let machineChanged = self.selectedMachineId != m.id
            self.selectedMachineId = m.id
            self.selectedProjectId = proj.id
            if machineChanged {
              self.selectedModelId = m.defaultModelId ?? m.models.first?.id
              self.selectedReasoning = self.selectedModel().map { $0.validReasoning($0.reasoning) } ?? ""
            }
            self.threadPickerMode = .none
            self.rebuildOverlay()
          }
        )
      }
    }

    if !projectRows.isEmpty {
      stack.addArrangedSubview(makeDovoSectionHeader("All projects"))
      stack.addArrangedSubview(makeDovoGroupedCard(projectRows))
    }

    embedScrollList(header: header, contentStack: stack)
  }

  private func buildQuickThreadMachinePicker(
    machines: [KeyboardMachineItem],
    activeMachine: KeyboardMachineItem
  ) {
    let p = palette
    let doneBtn = makePillButton(title: "Done", highlighted: true) { [weak self] in
      self?.threadPickerMode = .none
      self?.rebuildOverlay()
    }
    let header = makeOverlayHeader(
      title: "Choose a computer",
      backAction: { [weak self] in
        self?.threadPickerMode = .none
        self?.rebuildOverlay()
      },
      trailing: doneBtn
    )

    let stack = UIStackView()
    stack.addArrangedSubview(makeDovoSectionHeader("Paired computers"))

    let rows = machines.map { m -> UIView in
      let dotBox = UIView()
      dotBox.translatesAutoresizingMaskIntoConstraints = false
      dotBox.widthAnchor.constraint(equalToConstant: 20).isActive = true
      dotBox.heightAnchor.constraint(equalToConstant: 20).isActive = true
      let dot = UIView()
      dot.translatesAutoresizingMaskIntoConstraints = false
      dot.layer.cornerRadius = 4.5
      dot.backgroundColor = m.online ? p.successBg : p.textMuted
      dotBox.addSubview(dot)
      NSLayoutConstraint.activate([
        dot.centerXAnchor.constraint(equalTo: dotBox.centerXAnchor),
        dot.centerYAnchor.constraint(equalTo: dotBox.centerYAnchor),
        dot.widthAnchor.constraint(equalToConstant: 9),
        dot.heightAnchor.constraint(equalToConstant: 9),
      ])

      let projectCount = m.projects.filter { $0.kind == "project" }.count
      let statusPrefix = m.online ? "Online" : "Offline"
      let subtitle = "\(statusPrefix) · \(projectCount) projects · \(m.models.count) models"

      return makeDovoSelectRow(
        leading: dotBox,
        title: m.name,
        subtitle: subtitle,
        isFavorite: false,
        isSelected: m.id == activeMachine.id
      ) { [weak self] in
        guard let self = self else { return }
        if self.selectedMachineId == m.id {
          self.threadPickerMode = .none
          self.rebuildOverlay()
          return
        }
        self.selectedMachineId = m.id
        self.selectedProjectId =
          m.projects.first(where: { $0.kind == "scratch" })?.id ?? m.projects.first?.id
        self.selectedModelId = m.defaultModelId ?? m.models.first?.id
        self.selectedReasoning = self.selectedModel().map { $0.validReasoning($0.reasoning) } ?? ""
        self.threadPickerMode = .none
        self.rebuildOverlay()
      }
    }
    stack.addArrangedSubview(makeDovoGroupedCard(rows))
    embedScrollList(header: header, contentStack: stack)
  }

  private func submitQuickThread() {
    guard hasFullAccess, !threadBusy, !isPickingThreadOption else { return }
    guard let machine = selectedMachine(),
      let project = selectedProject(),
      let model = selectedModel()
    else {
      threadStatusMessage = "Select a computer, project, and model first."
      rebuildOverlay()
      return
    }
    guard machine.online else {
      threadStatusMessage = "\(machine.name) is offline."
      rebuildOverlay()
      return
    }
    if machine.address.hasPrefix("dovo-peer://") {
      threadStatusMessage = "\(machine.name) uses Dovo Connect — pair over LAN/VPN or open Dovo Studio."
      rebuildOverlay()
      return
    }
    let prompt = threadPromptText.trimmingCharacters(in: .whitespacesAndNewlines)
    let draft = threadPromptText
    let attachment = threadAttachment
    guard !prompt.isEmpty || attachment != nil else {
      threadStatusMessage = "Type a prompt or attach a clip first."
      rebuildOverlay()
      return
    }

    threadBusy = true
    threadStatusMessage = "Starting on \(machine.name)…"
    threadCreatedId = nil
    rebuildOverlay()

    store.startQuickThread(
      machine: machine,
      project: project,
      model: model,
      reasoningOverride: selectedReasoning,
      promptText: prompt,
      attachment: attachment
    ) { [weak self] result in
      DispatchQueue.main.async {
        guard let self = self else { return }
        self.threadBusy = false
        switch result {
        case .success(let taskId):
          self.threadCreatedId = taskId
          self.threadCreatedMachineId = machine.id
          if self.threadPromptText == draft && self.threadAttachment == attachment {
            self.threadPromptText = ""
            self.threadAttachment = nil
          }
          self.threadStatusMessage = "Started on \(machine.name). Tap Open ↗ to view."
        case .failure(let error):
          self.threadStatusMessage = error.localizedDescription
        }
        self.rebuildOverlay()
      }
    }
  }
}
