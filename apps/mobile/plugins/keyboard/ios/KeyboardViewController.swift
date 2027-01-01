import UIKit
import UniformTypeIdentifiers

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
  case emoji
  case clipboard
  case snippets
  case quickAI
  case quickThread
}

private enum EmojiPanelTab: Equatable {
  case emoji
  case gif
}

private enum ThreadPickerMode: Equatable {
  case none
  case machine
  case project
  case model
}

private enum DictationPhase: Equatable {
  case idle
  case armed
  case preparing
  case recording
  case transcribing
  case error(String)
}

private enum BottomRowVariant: Equatable {
  case standard
  case url
  case email
}

private enum FieldCapMode: Equatable {
  case none
  case words
  case sentences
  case allCharacters
}

private struct FieldTypingPolicy: Equatable {
  let isSensitive: Bool
  let allowAutoCorrect: Bool
  let allowTextReplacements: Bool
  let allowDoubleSpacePeriod: Bool
  let allowSuggestions: Bool
  let allowDynamicHitTargets: Bool
  let allowQuickAiContext: Bool
  let capitalizationMode: FieldCapMode
  let preferredInitialLayer: KeyboardLayer
  let bottomVariant: BottomRowVariant

  static let standard = FieldTypingPolicy(
    isSensitive: false,
    allowAutoCorrect: true,
    allowTextReplacements: true,
    allowDoubleSpacePeriod: true,
    allowSuggestions: true,
    allowDynamicHitTargets: true,
    allowQuickAiContext: true,
    capitalizationMode: .sentences,
    preferredInitialLayer: .letters,
    bottomVariant: .standard
  )

  static func resolve(from proxy: UITextDocumentProxy) -> FieldTypingPolicy {
    let contentType = proxy.textContentType
    let isPasswordType = contentType == .password || contentType == .newPassword
    let isSensitive = (proxy.isSecureTextEntry ?? false) || isPasswordType
    let kbType = proxy.keyboardType ?? .default
    let isUrl = kbType == .URL || kbType == .webSearch
    let isEmail = kbType == .emailAddress
    let isNumeric =
      kbType == .numberPad || kbType == .decimalPad || kbType == .phonePad
      || kbType == .numbersAndPunctuation || kbType == .asciiCapableNumberPad
    let noCorrection = proxy.autocorrectionType == .no

    let allowProseAssist = !isSensitive && !isUrl && !isEmail && !isNumeric
    // Silent auto-replace on Space respects autocorrectionType == .no (e.g. Dovo chat composer),
    // while opt-in tap suggestions and dynamic gap hit-targeting stay active for all non-sensitive prose fields.
    let allowAutoCorrect = allowProseAssist && !noCorrection
    let allowSuggestions = allowProseAssist
    let allowDynamicHitTargets = allowProseAssist
    let allowDoubleSpacePeriod = allowProseAssist

    let capMode: FieldCapMode
    if isSensitive || isUrl || isEmail || isNumeric {
      capMode = .none
    } else {
      switch proxy.autocapitalizationType ?? .sentences {
      case .none:
        capMode = .none
      case .words:
        capMode = .words
      case .allCharacters:
        capMode = .allCharacters
      case .sentences:
        capMode = .sentences
      @unknown default:
        capMode = .sentences
      }
    }

    let bottomVariant: BottomRowVariant
    if isUrl {
      bottomVariant = .url
    } else if isEmail {
      bottomVariant = .email
    } else {
      bottomVariant = .standard
    }

    return FieldTypingPolicy(
      isSensitive: isSensitive,
      allowAutoCorrect: allowAutoCorrect,
      allowTextReplacements: allowProseAssist,
      allowDoubleSpacePeriod: allowDoubleSpacePeriod,
      allowSuggestions: allowSuggestions,
      allowDynamicHitTargets: allowDynamicHitTargets,
      allowQuickAiContext: !isSensitive,
      capitalizationMode: capMode,
      preferredInitialLayer: isNumeric ? .numbers : .letters,
      bottomVariant: bottomVariant
    )
  }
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

private final class StripActionButton: UIButton {
  var normalBg: UIColor = .clear {
    didSet { if !isHighlighted { backgroundColor = normalBg } }
  }
  var pressedBg: UIColor = .clear

  override var isHighlighted: Bool {
    didSet {
      backgroundColor = isHighlighted ? pressedBg : normalBg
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
        // Non-zero alpha (>= 0.01) ensures WindowServer/CAContext remote hit-testing
        // never drops taps that land in the gaps between keys on iOS 26.
        background: UIColor(white: 0.0, alpha: 0.015),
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
        background: UIColor(white: 1.0, alpha: 0.015),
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
    isAccessibilityElement = true
    accessibilityTraits = .keyboardKey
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

// MARK: - Zero-Dead-Zone Multi-Touch Key Grid with Two-Thumb Rollover

private final class KeyboardTouchGridView: UIView, UIInputViewAudioFeedback {
  var enableInputClicksWhenVisible: Bool { true }
  struct AccentPopupState {
    let container: UIView
    let labels: [UILabel]
    let variants: [String]
    let defaultIndex: Int
    let anchorX: CGFloat
    var selectedIndex: Int
  }

  private struct ActiveTouch {
    let id: ObjectIdentifier
    let touch: UITouch
    let beganAt: TimeInterval
    var anchorPoint: CGPoint
    var key: KeyCapView
    var resolvedKind: KeyKind
    var previousKind: KeyKind?
    var switchedAt: TimeInterval?
    var committed = false
    var isTrackpadArmed = false
    var didEmitScrub = false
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
  var onSpaceTouchDown: (() -> Void)?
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
  var bottomHitSlop: CGFloat = 4
  /// Dynamic next-letter probability weights (0...1) from EN/NL bigrams & live completions,
  /// used to expand likely letter hit targets into gaps and key edges (Apple QuickType style).
  var expectedNextCharWeights: [Character: Double] = [:]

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
  private var currentBottomVariant: BottomRowVariant = .standard
  private var currentPalette: KeyboardPalette = KeyboardPalette.resolve(dark: true)
  private var touchesByID: [ObjectIdentifier: ActiveTouch] = [:]
  private var pendingOrder: [ObjectIdentifier] = []
  private var accentOwnerID: ObjectIdentifier?
  private var trackpadOwnerID: ObjectIdentifier?
  private var backspaceOwnerID: ObjectIdentifier?
  private var calloutOwnerID: ObjectIdentifier?
  private var pressReleaseWorkItems: [ObjectIdentifier: DispatchWorkItem] = [:]
  var isTrackingTouch: Bool { !touchesByID.isEmpty }
  var isContinuousGestureActive: Bool {
    backspaceOwnerID != nil || trackpadOwnerID != nil || accentOwnerID != nil
  }
  private var accentPopup: AccentPopupState?
  private let calloutView = KeyCalloutView()

  private var backspaceRepeatCount = 0
  private var backspaceRepeatTimer: Timer?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isMultipleTouchEnabled = true
    isExclusiveTouch = false
    clipsToBounds = false
    // Non-zero alpha backdrop so iOS remote view hit-testing never drops touches in key gaps.
    backgroundColor = UIColor(white: 0.0, alpha: 0.015)

    spaceLangLabel.isUserInteractionEnabled = false
    spaceLangLabel.textAlignment = .right

    addSubview(calloutView)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func configure(
    layer: KeyboardLayer,
    showNumberRow: Bool = false,
    bottomVariant: BottomRowVariant = .standard,
    palette: KeyboardPalette
  ) {
    // Clean up old view visuals/timers without dropping in-flight touches whose
    // `resolvedKind` was already captured before the layer switched.
    for work in pressReleaseWorkItems.values { work.cancel() }
    pressReleaseWorkItems.removeAll()
    stopBackspaceRepeat()
    backspaceOwnerID = nil
    calloutOwnerID = nil
    calloutView.hide()
    dismissAccentPopup()
    currentLayer = layer
    self.showNumberRow = showNumberRow
    self.currentBottomVariant = bottomVariant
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

    if currentLayer == .letters && currentBottomVariant == .url {
      let slash = makeBottomCharKey("/", rowIndex: rowIndex, accessibilityLabel: "Slash")
      let dot = makeBottomCharKey(".", rowIndex: rowIndex, accessibilityLabel: "Period")
      return [mode, space, slash, dot, ret]
    }
    if currentLayer == .letters && currentBottomVariant == .email {
      let at = makeBottomCharKey("@", rowIndex: rowIndex, accessibilityLabel: "At")
      let dot = makeBottomCharKey(".", rowIndex: rowIndex, accessibilityLabel: "Period")
      return [mode, space, at, dot, ret]
    }
    return [mode, space, ret]
  }

  private func makeBottomCharKey(_ ch: String, rowIndex: Int, accessibilityLabel: String) -> KeyCapView {
    let key = KeyCapView(kind: .character(ch))
    key.rowIndex = rowIndex
    key.isNumberRowKey = true
    key.accessibilityLabel = accessibilityLabel
    key.titleLabel.text = ch
    key.titleLabel.font = .systemFont(ofSize: 18, weight: .regular)
    characterKeys.append(key)
    return key
  }

  func applyPalette(_ p: KeyboardPalette) {
    currentPalette = p
    backgroundColor = p.background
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
      ? UIFont.systemFont(ofSize: 25, weight: .regular)
      : UIFont.systemFont(ofSize: 22.5, weight: .regular)
    let numberRowFont = UIFont.systemFont(ofSize: 18, weight: .regular)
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
    // Cap effective width on wide iPads so keys remain ergonomic instead of stretching 100pt wide.
    let maxGridW: CGFloat = 680
    let effectiveW = min(bounds.width, maxGridW)
    let xOrigin = floor((bounds.width - effectiveW) * 0.5)
    let sideInset: CGFloat = 3
    let topGrace: CGFloat = 6
    let bottomGrace: CGFloat = 4
    let hGap: CGFloat = effectiveW < 380 ? 5 : 5.5
    let vGap: CGFloat = 10
    let contentW = effectiveW - sideInset * 2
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
      let sideSpace = lettersStartX - (xOrigin + sideInset)
      let modW = max(44, min(56, sideSpace - 8))
      row2[0].frame = CGRect(x: xOrigin + sideInset, y: y2, width: modW, height: rowH)
      for i in 0..<7 {
        let x = lettersStartX + CGFloat(i) * (unitW + hGap)
        row2[i + 1].frame = CGRect(x: x, y: y2, width: unitW, height: rowH)
      }
      row2[8].frame = CGRect(x: xOrigin + effectiveW - sideInset - modW, y: y2, width: modW, height: rowH)
    } else if row2.count == 7 {
      let modW = floor(contentW * 0.145)
      let modGap: CGFloat = 10
      let punctTotalW = contentW - modW * 2 - modGap * 2
      let punctW = (punctTotalW - 4 * hGap) / 5.0
      row2[0].frame = CGRect(x: xOrigin + sideInset, y: y2, width: modW, height: rowH)
      let startX = xOrigin + sideInset + modW + modGap
      for i in 0..<5 {
        row2[i + 1].frame = CGRect(x: startX + CGFloat(i) * (punctW + hGap), y: y2, width: punctW, height: rowH)
      }
      row2[6].frame = CGRect(x: xOrigin + effectiveW - sideInset - modW, y: y2, width: modW, height: rowH)
    }

    // Main Row 3: standard 3-key or URL/Email 5-key bottom row
    let row3 = rows[offset + 3]
    let y3 = rowFrames[offset + 3].minY
    if row3.count == 3 {
      let leftW = floor(contentW * 0.24)
      let rightW = floor(contentW * 0.24)
      let spaceW = contentW - leftW - rightW - 2 * hGap
      row3[0].frame = CGRect(x: xOrigin + sideInset, y: y3, width: leftW, height: rowH)
      row3[1].frame = CGRect(x: xOrigin + sideInset + leftW + hGap, y: y3, width: spaceW, height: rowH)
      row3[2].frame = CGRect(x: xOrigin + effectiveW - sideInset - rightW, y: y3, width: rightW, height: rowH)

      spaceLangLabel.frame = CGRect(x: spaceW - 52, y: rowH - 20, width: 44, height: 16)
    } else if row3.count == 5 {
      let leftW = floor(contentW * 0.20)
      let rightW = floor(contentW * 0.22)
      let extraW = max(34, floor(unitW * 1.05))
      let spaceW = max(84, contentW - leftW - rightW - extraW * 2 - 4 * hGap)
      var cursorX = xOrigin + sideInset
      row3[0].frame = CGRect(x: cursorX, y: y3, width: leftW, height: rowH)
      cursorX += leftW + hGap
      row3[1].frame = CGRect(x: cursorX, y: y3, width: spaceW, height: rowH)
      cursorX += spaceW + hGap
      row3[2].frame = CGRect(x: cursorX, y: y3, width: extraW, height: rowH)
      cursorX += extraW + hGap
      row3[3].frame = CGRect(x: cursorX, y: y3, width: extraW, height: rowH)
      cursorX += extraW + hGap
      row3[4].frame = CGRect(x: cursorX, y: y3, width: max(44, xOrigin + effectiveW - sideInset - cursorX), height: rowH)

      spaceLangLabel.frame = CGRect(x: max(4, spaceW - 48), y: rowH - 20, width: 42, height: 16)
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

  // MARK: - Smart Midpoint & Dynamic Target Hit Testing (Zero Dead Zones, 100% Core Cap Fidelity)

  private static func distanceToRect(_ point: CGPoint, _ rect: CGRect) -> CGFloat {
    let dx = max(rect.minX - point.x, 0, point.x - rect.maxX)
    let dy = max(rect.minY - point.y, 0, point.y - rect.maxY)
    return hypot(dx, dy)
  }

  private func geometricNearestKey(at point: CGPoint) -> KeyCapView? {
    if rowFrames.isEmpty { layoutIfNeeded() }
    guard !rows.isEmpty, rowFrames.count == rows.count else { return nil }

    var rowIndex = rows.count - 1
    for i in 0..<(rowFrames.count - 1) {
      let boundary = (rowFrames[i].maxY + rowFrames[i + 1].minY) * 0.5
      if point.y < boundary {
        rowIndex = i
        break
      }
    }

    let row = rows[rowIndex]
    guard !row.isEmpty else { return nil }
    for i in 0..<(row.count - 1) {
      let boundary = (row[i].frame.maxX + row[i + 1].frame.minX) * 0.5
      if point.x < boundary {
        return row[i]
      }
    }
    return row.last
  }

  private func nearestKey(at point: CGPoint) -> KeyCapView? {
    guard let baseline = geometricNearestKey(at: point) else { return nil }

    // Never steal taps from modifiers, Space, Return, or non-letter layers,
    // and never override a confident tap inside a keycap's core.
    guard currentLayer == .letters,
      !expectedNextCharWeights.isEmpty,
      case .character(let baseStr) = baseline.kind,
      !baseline.isNumberRowKey,
      !baseline.frame.insetBy(dx: 3.5, dy: 3.5).contains(point)
    else {
      return baseline
    }

    // Touch landed in a gap or on the outer 3.5pt rim between letters:
    // bias selection toward likely next letters (up to 4.5pt virtual target expansion).
    let maxBoost: CGFloat = 4.5
    let maxRadius = max(baseline.frame.width, baseline.frame.height) * 1.15
    var bestKey = baseline
    var bestScore = Self.distanceToRect(point, baseline.frame)
      - CGFloat(min(1.0, expectedNextCharWeights[baseStr.lowercased().first ?? " "] ?? 0)) * maxBoost

    for key in characterKeys {
      if key === baseline || key.isNumberRowKey { continue }
      guard case .character(let chStr) = key.kind, let ch = chStr.lowercased().first else { continue }
      let centerDist = hypot(point.x - key.frame.midX, point.y - key.frame.midY)
      guard centerDist <= maxRadius else { continue }
      let rectDist = Self.distanceToRect(point, key.frame)
      // Only consider keys whose visible edge is genuinely close to the touch (<= 11pt).
      guard rectDist <= 11.0 else { continue }
      let boost = CGFloat(min(1.0, expectedNextCharWeights[ch] ?? 0)) * maxBoost
      let score = rectDist - boost
      if score < bestScore - 0.05 {
        bestScore = score
        bestKey = key
      }
    }
    return bestKey
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if let recognizers = window?.gestureRecognizers {
      for recognizer in recognizers {
        recognizer.delaysTouchesBegan = false
        recognizer.delaysTouchesEnded = false
      }
    }
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard isUserInteractionEnabled, !isHidden, alpha >= 0.01 else { return nil }
    return self.point(inside: point, with: event) ? self : nil
  }

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    // Extend cleanly into the 6pt top stack spacing above Q..P, screen side margins,
    // and the bottom margin below Space so there are zero dead bands anywhere on the grid.
    let expanded = CGRect(
      x: bounds.minX - 8,
      y: bounds.minY - 6,
      width: bounds.width + 16,
      height: bounds.height + 6 + bottomHitSlop
    )
    return expanded.contains(point)
  }

  // MARK: - Independent Multi-Touch Tracking with Ordered Rollover & Lift-Roll Rejection

  private func pressVisual(for key: KeyCapView) {
    let keyId = ObjectIdentifier(key)
    pressReleaseWorkItems.removeValue(forKey: keyId)?.cancel()
    key.isPressed = true
  }

  private func releaseVisual(for key: KeyCapView, beganAt: TimeInterval, now: TimeInterval, immediate: Bool) {
    let keyId = ObjectIdentifier(key)
    pressReleaseWorkItems.removeValue(forKey: keyId)?.cancel()
    // Keep another active touch's highlight on the same key if still down.
    if touchesByID.values.contains(where: { !$0.committed && $0.key === key }) {
      return
    }
    let elapsed = now - beganAt
    if immediate || elapsed >= 0.065 {
      key.isPressed = false
      return
    }
    let remaining = max(0.015, 0.065 - elapsed)
    let work = DispatchWorkItem { [weak self, weak key] in
      guard let self, let key else { return }
      self.pressReleaseWorkItems.removeValue(forKey: keyId)
      if !self.touchesByID.values.contains(where: { !$0.committed && $0.key === key }) {
        key.isPressed = false
      }
    }
    pressReleaseWorkItems[keyId] = work
    DispatchQueue.main.asyncAfter(deadline: .now() + remaining, execute: work)
  }

  private func commitImmediateKind(_ kind: KeyKind) {
    switch kind {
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

  private func resolveFinalKind(for state: ActiveTouch, at timestamp: TimeInterval) -> KeyKind {
    if let prevKind = state.previousKind,
      let switchedAt = state.switchedAt,
      timestamp - switchedAt < 0.050
    {
      return prevKind
    }
    return state.resolvedKind
  }

  private func flushPendingTouches(_ ids: [ObjectIdentifier], now: TimeInterval) {
    for earlierId in ids {
      guard var earlier = touchesByID[earlierId], !earlier.committed else {
        pendingOrder.removeAll { $0 == earlierId }
        continue
      }
      // Never force-commit an active cursor scrub from another finger.
      if trackpadOwnerID == earlierId && earlier.didEmitScrub {
        break
      }
      pendingOrder.removeAll { $0 == earlierId }
      earlier.longPressWorkItem?.cancel()
      earlier.longPressWorkItem = nil
      if trackpadOwnerID == earlierId { trackpadOwnerID = nil }
      if calloutOwnerID == earlierId {
        calloutView.hide()
        calloutOwnerID = nil
      }
      earlier.committed = true
      touchesByID[earlierId] = earlier
      releaseVisual(for: earlier.key, beganAt: earlier.beganAt, now: now, immediate: false)
      // If an accent popup was active for this earlier touch, resolve and commit it in order.
      if accentOwnerID == earlierId {
        let chosen = accentPopup.map { $0.variants[$0.selectedIndex] }
        dismissAccentPopup()
        if let chosen {
          onCharacterCommit?(chosen)
          continue
        }
      }
      commitImmediateKind(resolveFinalKind(for: earlier, at: now))
    }
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches.sorted(by: { $0.timestamp < $1.timestamp }) {
      let id = ObjectIdentifier(touch)
      let loc = touch.location(in: self)
      // Resolve key against the currently visible layout BEFORE flushing earlier touches
      // so a rolling Space switching layers never remaps the incoming finger's intended key.
      guard var key = nearestKey(at: loc) else { continue }
      let resolvedKind = key.kind

      // Immediate modifiers (Shift, Backspace, 123/ABC) flush earlier pending characters
      // first so delete/shift/layer-change apply strictly in touch-down order.
      switch resolvedKind {
      case .backspace, .shift, .modeSwitch, .subSwitch:
        flushPendingTouches(Array(pendingOrder), now: touch.timestamp)
        if key.superview !== self, let replacement = allKeys.first(where: { $0.kind == resolvedKind }) {
          key = replacement
        }
      default:
        break
      }

      onTouchDownHaptic?()
      pressVisual(for: key)

      var state = ActiveTouch(
        id: id,
        touch: touch,
        beganAt: touch.timestamp,
        anchorPoint: loc,
        key: key,
        resolvedKind: resolvedKind
      )

      switch resolvedKind {
      case .backspace:
        state.committed = true
        backspaceOwnerID = id
        onBackspaceStep?()
        startBackspaceRepeat(owner: id)
      case .shift:
        state.committed = true
        onShiftDown?()
      case .modeSwitch(let title):
        state.committed = true
        onModeSwitch?(title)
      case .subSwitch(let title):
        state.committed = true
        onSubSwitch?(title)
      case .character(let ch):
        calloutOwnerID = id
        showCallout(for: key)
        state.longPressWorkItem = scheduleAccentWorkItem(for: id, touch: touch, key: key, baseChar: ch)
        pendingOrder.append(id)
      case .space:
        onSpaceTouchDown?()
        if canScrubSpace?() == true {
          let work = DispatchWorkItem { [weak self] in
            guard let self, var st = self.touchesByID[id], !st.committed,
              self.accentOwnerID == nil, self.canScrubSpace?() == true
            else { return }
            st.isTrackpadArmed = true
            self.touchesByID[id] = st
            self.trackpadOwnerID = id
            self.onTrackpadActivated?()
          }
          state.longPressWorkItem = work
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.45, execute: work)
        }
        pendingOrder.append(id)
      case .returnKey:
        pendingOrder.append(id)
      }
      touchesByID[id] = state
    }
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches {
      let id = ObjectIdentifier(touch)
      guard var state = touchesByID[id], !state.committed else { continue }
      let loc = touch.location(in: self)

      if accentOwnerID == id, accentPopup != nil {
        updateAccentSelection(at: loc)
        continue
      }

      if trackpadOwnerID == id, state.isTrackpadArmed {
        state.scrubAccumulator += loc.x - touch.previousLocation(in: self).x
        let steps = Int(state.scrubAccumulator / 9)
        if steps != 0 {
          state.didEmitScrub = true
          state.scrubAccumulator -= CGFloat(steps) * 9
          touchesByID[id] = state
          onSpaceScrub?(steps)
        } else {
          touchesByID[id] = state
        }
        continue
      }

      guard case .character = state.resolvedKind, state.key.superview === self else { continue }
      // Balanced slide-to-correct gate: ignores tiny jitter while letting intentional
      // 9-15pt correction nudges switch cleanly into a neighboring character key.
      let slideThreshold = min(10.0, state.key.frame.width * 0.28)
      if hypot(loc.x - state.anchorPoint.x, loc.y - state.anchorPoint.y) < slideThreshold {
        continue
      }
      guard let nextKey = nearestKey(at: loc), nextKey !== state.key else { continue }
      if case .character(let nextChar) = nextKey.kind,
        nextKey.frame.insetBy(dx: 3, dy: 3).contains(loc)
      {
        state.longPressWorkItem?.cancel()
        let oldKey = state.key
        state.previousKind = state.resolvedKind
        state.switchedAt = touch.timestamp
        state.key = nextKey
        state.resolvedKind = nextKey.kind
        state.anchorPoint = loc
        touchesByID[id] = state

        releaseVisual(for: oldKey, beganAt: state.beganAt, now: touch.timestamp, immediate: true)
        pressVisual(for: nextKey)
        calloutOwnerID = id
        showCallout(for: nextKey)
        state.longPressWorkItem = scheduleAccentWorkItem(for: id, touch: touch, key: nextKey, baseChar: nextChar)
        touchesByID[id] = state
      }
    }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches.sorted(by: { $0.timestamp < $1.timestamp }) {
      finishTouch(touch, commit: true)
    }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches.sorted(by: { $0.timestamp < $1.timestamp }) {
      let id = ObjectIdentifier(touch)
      var shouldRescueTap = false
      if let state = touchesByID[id],
        window != nil,
        !isHidden,
        !state.committed,
        !state.isTrackpadArmed,
        accentOwnerID != id
      {
        let loc = touch.location(in: self)
        let drift = hypot(loc.x - state.anchorPoint.x, loc.y - state.anchorPoint.y)
        let elapsed = touch.timestamp - state.beganAt
        if drift < 20, elapsed >= 0, elapsed < 0.35 {
          shouldRescueTap = true
        }
      }
      finishTouch(touch, commit: shouldRescueTap)
    }
  }

  func cancelAllTouches() {
    let activeTouches = touchesByID.values.map(\.touch)
    for touch in activeTouches {
      finishTouch(touch, commit: false)
    }
    touchesByID.removeAll()
    pendingOrder.removeAll()
    for work in pressReleaseWorkItems.values { work.cancel() }
    pressReleaseWorkItems.removeAll()
    for key in allKeys { key.isPressed = false }
    stopBackspaceRepeat()
    backspaceOwnerID = nil
    trackpadOwnerID = nil
    calloutOwnerID = nil
    calloutView.hide()
    dismissAccentPopup()
  }

  private func finishTouch(_ touch: UITouch, commit: Bool) {
    let id = ObjectIdentifier(touch)
    guard let state = touchesByID.removeValue(forKey: id) else { return }
    let earlierIDs: [ObjectIdentifier]
    if let idx = pendingOrder.firstIndex(of: id) {
      earlierIDs = Array(pendingOrder[..<idx])
      pendingOrder.remove(at: idx)
    } else {
      earlierIDs = []
    }
    state.longPressWorkItem?.cancel()

    if backspaceOwnerID == id {
      backspaceOwnerID = nil
      stopBackspaceRepeat()
      onBackspaceEnd?()
    }
    if trackpadOwnerID == id {
      trackpadOwnerID = nil
    }
    if calloutOwnerID == id {
      calloutView.hide()
      calloutOwnerID = nil
    }

    releaseVisual(for: state.key, beganAt: state.beganAt, now: touch.timestamp, immediate: !commit)

    if accentOwnerID == id {
      let chosen: String? = (commit && accentPopup != nil)
        ? accentPopup?.variants[accentPopup!.selectedIndex]
        : nil
      dismissAccentPopup()
      if let chosen {
        flushPendingTouches(earlierIDs, now: touch.timestamp)
        onCharacterCommit?(chosen)
      }
      return
    }

    guard commit, !state.committed else { return }
    // If trackpad was armed by a stationary hold but emitted ZERO cursor steps, still insert Space!
    if state.resolvedKind == .space && state.didEmitScrub {
      return
    }

    // Drain any earlier pending touches first so overlapping two-thumb typing never reorders letters.
    flushPendingTouches(earlierIDs, now: touch.timestamp)
    commitImmediateKind(resolveFinalKind(for: state, at: touch.timestamp))
  }

  private func showCallout(for key: KeyCapView) {
    guard isKeyPreviewEnabled?() ?? true else { return }
    guard case .character(let ch) = key.kind else { return }
    let text = displayTitleForChar?(ch) ?? ch
    calloutView.show(text: text, above: key.frame, in: bounds, palette: currentPalette)
    bringSubviewToFront(calloutView)
  }

  // MARK: - Accelerating Backspace Repeat

  private func startBackspaceRepeat(owner: ObjectIdentifier) {
    stopBackspaceRepeat()
    backspaceRepeatCount = 0
    let timer = Timer(fire: Date(timeIntervalSinceNow: 0.42), interval: 0.075, repeats: true) {
      [weak self] timer in
      MainActor.assumeIsolated {
        guard let self, self.backspaceRepeatTimer === timer, self.backspaceOwnerID == owner else {
          timer.invalidate()
          return
        }
        self.backspaceRepeatCount += 1
        if self.backspaceRepeatCount > 12 {
          // Pace word deletion at ~150ms (every other 75ms tick) so holding Backspace stays controllable.
          if self.backspaceRepeatCount % 2 == 0 {
            self.onBackspaceWordDelete?()
          }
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
    for id: ObjectIdentifier,
    touch: UITouch,
    key: KeyCapView,
    baseChar: String
  ) -> DispatchWorkItem? {
    guard let rawVariants = isAccentEnabled?(baseChar), !rawVariants.isEmpty else { return nil }
    let work = DispatchWorkItem { [weak self, weak touch] in
      guard let self, let touch,
        let st = self.touchesByID[id], !st.committed, st.key === key
      else { return }
      let upper = self.isUppercaseActive?() ?? false
      let baseDisplay = upper ? baseChar.uppercased() : baseChar.lowercased()
      let variants = [baseDisplay] + rawVariants.map { upper ? $0.uppercased() : $0 }
      self.calloutView.hide()
      self.calloutOwnerID = nil
      self.accentOwnerID = id
      self.onTouchDownHaptic?()
      self.showAccentPopup(for: key, variants: variants, anchorX: touch.location(in: self).x)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.48, execute: work)
    return work
  }

  private func showAccentPopup(for key: KeyCapView, variants: [String], anchorX: CGFloat) {
    dismissAccentPopup(clearOwner: false)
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
      defaultIndex: defaultIdx,
      anchorX: anchorX,
      selectedIndex: defaultIdx
    )
    styleAccentLabels()
  }

  private func updateAccentSelection(at point: CGPoint) {
    guard var popup = accentPopup else { return }
    let itemW: CGFloat = 34
    let deltaSteps = Int(((point.x - popup.anchorX) / itemW).rounded())
    let idx = max(0, min(popup.variants.count - 1, popup.defaultIndex + deltaSteps))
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

  func dismissAccentPopup(clearOwner: Bool = true) {
    accentPopup?.container.removeFromSuperview()
    accentPopup = nil
    if clearOwner {
      accentOwnerID = nil
    }
  }
}

// MARK: - Main Keyboard View Controller

final class KeyboardViewController: UIInputViewController {
  private let store = KeyboardSharedStore()
  private let predictionEngine = KeyboardPredictionEngine()
  private let predictionSaveQueue = DispatchQueue(
    label: "com.dovo.keyboard.predictions.io",
    qos: .utility
  )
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
  private var dictationRecording: KeyboardDictationRecording?
  private var dictationTask: Task<Void, Never>?
  private var dictationSeconds: Double = 0
  private var dictationTargetLabel: String = "Dovo"
  private var dictationTargetMachine: KeyboardMachineItem?
  private var dictationErrorResetWorkItem: DispatchWorkItem?

  private var config = KeyboardConfig.defaultValue
  private var catalog: KeyboardRuntimeCatalog?
  private var clipboardEntries: [KeyboardClipboardEntry] = []
  private var clipboardSyncConfig: KeyboardClipboardSyncConfig?
  private var clipboardSyncBusy: Bool = false
  private var clipboardSyncStatus: String?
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
  private var renderedBottomVariant: BottomRowVariant?
  private var renderedKeyHeight: String?
  private var renderedLandscape: Bool?
  private var renderedReturnType: UIReturnKeyType?
  private var renderedReturnDimmed: Bool?
  private var fieldPolicy: FieldTypingPolicy = .standard
  private var deferredTextChangeWorkItem: DispatchWorkItem?
  private var suggestionGeneration: Int = 0
  private var suggestionDebounceWorkItem: DispatchWorkItem?
  private enum AutoCorrectDecision: Equatable {
    case unchanged
    case replace(String)
  }

  private var currentSuggestions: [String] = []
  private var currentSuggestionWord: String = ""
  private var currentKeepEscapeIndex: Int?
  private var cachedSpelling: SpellingAnalysis?
  private var cachedAutoCorrect: (word: String, language: String, sentenceStart: Bool, decision: AutoCorrectDecision)?
  private var rejectedAutoCorrections: Set<String> = []
  private var currentAutoCorrectCandidate: String? {
    guard let cached = cachedAutoCorrect,
      cached.word == currentSuggestionWord,
      cached.language == activeLanguage,
      case .replace(let fixed) = cached.decision
    else { return nil }
    return fixed
  }
  private var lastAutoCorrection: (original: String, corrected: String)?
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
  private var threadStatusMessage: String? {
    didSet { if threadStatusMessage == nil { threadHandoff = nil } }
  }
  private var threadHandoff: String?
  private var threadCreatedId: String?
  private var threadCreatedMachineId: String?
  private var pendingThreadAttempt: KeyboardThreadAttempt?

  // Inline Quick AI state.
  private var quickAiBusy: Bool = false
  private var quickAiResult: String?
  private var quickAiError: String?
  private var quickAiHandoff: String?
  private var quickAiCustomMode = false {
    didSet {
      guard quickAiCustomMode != oldValue else { return }
      if dictationSessionId != nil { cancelDictation() }
      rebuildKeyLayer(force: false)
      updateReturnKeyAppearance(force: true)
      updateTopBarLeftContent()
      scheduleSuggestionsRefresh(immediate: false)
    }
  }
  private var quickAiCustomPrompt: String = ""

  // Inline Emoji & GIF overlay state.
  private var emojiPanelTab: EmojiPanelTab = .emoji
  private var emojiCategoryIndex: Int = 1
  private var emojiSearchQuery: String = ""
  private var emojiSearchActive: Bool = false {
    didSet {
      guard emojiSearchActive != oldValue else { return }
      if dictationSessionId != nil { cancelDictation() }
      rebuildKeyLayer(force: false)
      updateReturnKeyAppearance(force: true)
      updateTopBarLeftContent()
    }
  }
  private var recentEmojis: [String] = []
  private var emojiSkinTones: [String: String] = [:]
  private var emojiCatalog: [BundledEmojiCategory] = []
  private var emojiDisplayedItems: [BundledEmojiItem] = []
  private var emojiCollectionView: UICollectionView?
  private var emojiSectionLabel: UILabel?
  private var emojiSkinTonePopup: UIView?
  private var emojiBackspaceTimer: Timer?
  private var gifResults: [KeyboardSharedStore.KeyboardGifItem] = []
  private var gifBusy: Bool = false
  private var gifError: String?
  private var gifStatusBanner: String?
  private var gifLastLoadedQuery: String?
  private var gifSearchDebounceWorkItem: DispatchWorkItem?
  private var gifSearchGeneration: Int = 0
  private let gifThumbCache: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 24
    return cache
  }()
  private weak var emojiSearchLabel: UILabel?

  // Layout containers.
  private var rootHeightConstraint: NSLayoutConstraint?
  private var keyGridHeightConstraint: NSLayoutConstraint?
  private var bottomStripHeightConstraint: NSLayoutConstraint?
  private let rootStack = UIStackView()
  private let topBar = UIView()
  private let topBarRow = UIStackView()
  private let topBarHairline = UIView()
  private let toolsToggleButton = StripActionButton(type: .system)
  private let leftStatusArea = UIView()
  private let suggestionsStack = UIStackView()
  private var suggestionButtons: [StripActionButton] = []
  private var suggestionDividers: [UIView] = []
  private let languageButton = StripActionButton(type: .system)
  private let quickPasteButton = StripActionButton(type: .system)
  private let pendingDictationButton = StripActionButton(type: .system)
  private let dictationHudStack = UIStackView()
  private let dictationDotView = UIView()
  private let dictationStatusLabel = UILabel()
  private let dictationCancelButton = UIButton(type: .system)

  private let toolbarButtonsStack = UIStackView()
  private let toolbarMicDivider = UIView()
  private var toolbarPanelButtons: [(OverlayPanel, StripActionButton)] = []
  private var toolbarManuallyExpanded = false
  private let micButtonContainer = UIView()
  private let micBackdropView = UIView()
  private let micIconView = UIImageView()
  private let micSpinner = UIActivityIndicatorView(style: .medium)
  private let micWakeButton = UIButton(type: .custom)
  private var pendingMicWakeStart = false
  private var micPrewarmWorkItem: DispatchWorkItem?
  private var micWakeTimeoutWorkItem: DispatchWorkItem?
  private var micIdleTeardownWorkItem: DispatchWorkItem?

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
    setupHierarchy()
    wireKeyGridCallbacks()
    syncFieldPolicy(applyPreferredLayer: true)
    rebuildKeyLayer(force: true)
    DispatchQueue.global(qos: .utility).async { KeyboardDictationRecording.removeStaleFiles() }
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    reloadSharedState()
    if config.hapticFeedback && config.hapticStrength != "off" {
      if config.hapticStrength == "medium" { hapticMedium.prepare() }
      else { hapticLight.prepare() }
    }
    store.writeHeartbeat(hasFullAccess: hasFullAccess)
    syncFieldPolicy(applyPreferredLayer: true)
    if renderedShowNumberRow != config.showNumberRow || renderedBottomVariant != activeBottomVariant {
      rebuildKeyLayer(force: true)
    } else if renderedKeyHeight != config.keyHeight || renderedLandscape != isCompactLandscape {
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

  override func didReceiveMemoryWarning() {
    super.didReceiveMemoryWarning()
    persistPredictionsIfNeeded(force: true)
    currentSuggestions = []
    currentKeepEscapeIndex = nil
    cachedAutoCorrect = nil
    cachedSpelling = nil
    gifThumbCache.removeAllObjects()
    if dictationPhase == .idle {
      teardownMicrophone()
    }
  }

  override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge {
    [.left, .right, .bottom]
  }

  private func disableSystemEdgeGestureDelay() {
    guard let recognizers = view.window?.gestureRecognizers else { return }
    for recognizer in recognizers {
      recognizer.delaysTouchesBegan = false
      recognizer.delaysTouchesEnded = false
    }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    disableSystemEdgeGestureDelay()
    setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
    scheduleMicrophonePrewarm()
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    disableSystemEdgeGestureDelay()
    if renderedLandscape != isCompactLandscape {
      updateHeights()
    }
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    persistPredictionsIfNeeded(force: true)
    stopEmojiBackspaceRepeat()
    dismissEmojiSkinTonePopup()
    deferredTextChangeWorkItem?.cancel()
    deferredTextChangeWorkItem = nil
    keyGrid.cancelAllTouches()
    cancelSuggestionWork()
    if dictationPhase != .idle {
      cancelDictation()
    }
    teardownMicrophone()
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    guard isViewLoaded else { return }
    if traitCollection.verticalSizeClass != previousTraitCollection?.verticalSizeClass
      || renderedLandscape != isCompactLandscape
    {
      updateHeights()
    }
    guard traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) else { return }
    applyTheme()
    if activeOverlay != .none {
      rebuildOverlay()
    }
  }

  private func syncFieldPolicy(applyPreferredLayer: Bool) {
    let previous = fieldPolicy
    let next = FieldTypingPolicy.resolve(from: textDocumentProxy)
    fieldPolicy = next
    if applyPreferredLayer && next.preferredInitialLayer != layerMode && !isTypingInInlinePrompt {
      layerMode = next.preferredInitialLayer
    }
    if previous.bottomVariant != next.bottomVariant || (applyPreferredLayer && renderedLayerMode != layerMode) {
      rebuildKeyLayer(force: false)
    }
    if next.isSensitive || !next.allowDynamicHitTargets {
      keyGrid.expectedNextCharWeights = [:]
    }
    if next.isSensitive {
      clearSuggestions()
    }
  }

  private func applyDeferredTextChange() {
    deferredTextChangeWorkItem = nil
    if keyGrid.isTrackingTouch {
      scheduleDeferredTextChange()
      return
    }
    let previousPolicy = fieldPolicy
    syncFieldPolicy(applyPreferredLayer: previousPolicy.preferredInitialLayer != FieldTypingPolicy.resolve(from: textDocumentProxy).preferredInitialLayer)
    updateReturnKeyAppearance()
    let wasOtpField = isOtpField
    isOtpField = config.quickPasteBar && !fieldPolicy.isSensitive && textDocumentProxy.textContentType == .oneTimeCode
    if isOtpField && !wasOtpField {
      refreshPasteboardQuickSuggestion()
      updateTopBarLeftContent()
    }
    let recentOwnEdit = CACurrentMediaTime() - ownEditTimestamp < 0.14
    if !recentOwnEdit && suggestionDebounceWorkItem == nil {
      scheduleSuggestionsRefresh(immediate: false, updateCapitalization: true)
    }
  }

  private func scheduleDeferredTextChange() {
    deferredTextChangeWorkItem?.cancel()
    let work = DispatchWorkItem { [weak self] in
      self?.applyDeferredTextChange()
    }
    deferredTextChangeWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.09, execute: work)
  }

  override func textDidChange(_ textInput: UITextInput?) {
    super.textDidChange(textInput)
    if keyGrid.isTrackingTouch || CACurrentMediaTime() - ownEditTimestamp < 0.08 {
      // Defer instead of dropping so Return/focus transitions never leave traits or Return icon stale.
      scheduleDeferredTextChange()
      return
    }
    deferredTextChangeWorkItem?.cancel()
    deferredTextChangeWorkItem = nil
    applyDeferredTextChange()
  }

  private func reloadSharedState() {
    config = store.loadConfig()
    activeLanguage = config.language == "nl" ? "nl" : "en"
    predictionEngine.replaceUserData(store.loadUserPredictions())
    isOtpField = config.quickPasteBar && textDocumentProxy.textContentType == .oneTimeCode
    refreshPasteboardQuickSuggestion()
    snippets = store.loadSnippets()
    catalog = store.loadCatalog()
    pendingDictation = store.peekPendingDictation()
    ensureValidThreadSelections()
  }

  private func persistPredictionsIfNeeded(force: Bool = false) {
    guard predictionEngine.hasUnsavedChanges else { return }
    guard force || predictionEngine.shouldFlushNow() else { return }
    let snapshot = predictionEngine.exportUserData()
    predictionEngine.markSaved()
    predictionSaveQueue.async { [store, snapshot] in
      store.saveUserPredictions(snapshot)
    }
  }

  private func recordCommittedWordIfAllowed(_ word: String, beforeWordContext: String) {
    guard !fieldPolicy.isSensitive,
      fieldPolicy.allowSuggestions,
      !isTypingInInlinePrompt,
      !word.isEmpty
    else { return }
    predictionEngine.recordCommittedWord(word, beforeWordContext: beforeWordContext)
    persistPredictionsIfNeeded(force: false)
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
      if !KeyboardSharedStore.isPasteboardConcealed(),
        UIPasteboard.general.hasStrings,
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
    // scan the newest 5 synced clips (e.g. 2FA code forwarded from Mac Messages or copied elsewhere).
    if quickPasteOtpCode == nil, isOtpField {
      for entry in clipboardEntries.prefix(5) {
        if let otp = Self.extractOtpCode(from: entry.text) {
          quickPasteOtpCode = otp
          break
        }
      }
    }
  }

  private static func extractOtpCode(from text: String) -> String? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed.count <= 320 else { return nil }
    let nsRange = NSRange(trimmed.startIndex..., in: trimmed)

    // Case 1: Pure 4-8 digit code with optional provider prefix ("G-482910", "FB-482910", "#482910")
    // or grouped formatting ("482910", "123 456", "12-34-56", "1234 5678").
    let purePattern = #"^(?:[A-Za-z]{1,3}-|#)?(\d{2,8}(?:[\s\-]\d{2,4})*)$"#
    if let regex = try? NSRegularExpression(pattern: purePattern),
      let match = regex.firstMatch(in: trimmed, range: nsRange),
      let range = Range(match.range(at: 1), in: trimmed)
    {
      let digits = trimmed[range].filter(\.isNumber)
      if (4...8).contains(digits.count) {
        return digits
      }
    }

    // Case 2: Explicit provider-prefixed OTP anywhere in the message (e.g. "G-482910 is your Google code").
    let prefixedPattern = #"(?i)\b(?:G|FB|WA|IG|TW|MS)-(\d{4,8})\b"#
    if let regex = try? NSRegularExpression(pattern: prefixedPattern),
      let match = regex.firstMatch(in: trimmed, range: nsRange),
      let range = Range(match.range(at: 1), in: trimmed)
    {
      return String(trimmed[range])
    }

    // Case 3: EN + NL verification keywords BEFORE the code (supports spaced/hyphenated codes).
    let keywordBeforePattern =
      #"(?i)(?:verification\s+code|security\s+code|login\s+code|auth(?:entication)?\s+code|one[- ]time\s+(?:code|passcode|password)|verificatiecode|bevestigingscode|toegangscode|inlogcode|beveiligingscode|eenmalige\s+code|2fa|mfa|otp|passcode|pin|code)[^0-9\n]{0,24}(\d{2,4}(?:[\s\-]\d{2,4})+|\d{4,8})\b"#
    if let regex = try? NSRegularExpression(pattern: keywordBeforePattern),
      let match = regex.firstMatch(in: trimmed, range: nsRange),
      let range = Range(match.range(at: 1), in: trimmed)
    {
      let digits = trimmed[range].filter(\.isNumber)
      if (4...8).contains(digits.count) {
        return digits
      }
    }

    // Case 4: EN + NL verification keywords AFTER the code ("482 910 is your verification code" / "482910 is uw verificatiecode").
    let keywordAfterPattern =
      #"(?i)\b(\d{2,4}(?:[\s\-]\d{2,4})+|\d{4,8})\b[^0-9\n]{0,28}(?:is\s+(?:your|je|uw)|verification|verificatie|bevestiging|toegangscode|inlogcode|beveiligingscode|security\s+code|passcode|otp|2fa|mfa|code)"#
    if let regex = try? NSRegularExpression(pattern: keywordAfterPattern),
      let match = regex.firstMatch(in: trimmed, range: nsRange),
      let range = Range(match.range(at: 1), in: trimmed)
    {
      let digits = trimmed[range].filter(\.isNumber)
      if (4...8).contains(digits.count) {
        return digits
      }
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

  private func scheduleMicrophonePrewarm() {
    micPrewarmWorkItem?.cancel()
    micPrewarmWorkItem = nil
    guard config.dictationEnabled, hasFullAccess, microphone == nil, store.hasRecentDictation() else { return }
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.config.dictationEnabled, self.hasFullAccess, self.view.window != nil else { return }
      self.ensureMicrophoneIfEnabled()
    }
    micPrewarmWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
  }

  private func ensureMicrophoneIfEnabled() {
    guard config.dictationEnabled else { return }
    micPrewarmWorkItem?.cancel()
    micPrewarmWorkItem = nil
    micIdleTeardownWorkItem?.cancel()
    micIdleTeardownWorkItem = nil
    if microphone == nil {
      let mic = KeyboardMicrophone()
      mic.onEvent = { [weak self] event in
        self?.handleMicrophoneEvent(event)
      }
      microphone = mic
    }
    if let webView = microphone?.webView, webView.superview !== micButtonContainer, micButtonContainer.superview != nil {
      webView.isOpaque = false
      webView.backgroundColor = .clear
      webView.scrollView.backgroundColor = .clear
      micButtonContainer.insertSubview(webView, belowSubview: micWakeButton)
      NSLayoutConstraint.activate([
        webView.topAnchor.constraint(equalTo: micButtonContainer.topAnchor),
        webView.bottomAnchor.constraint(equalTo: micButtonContainer.bottomAnchor),
        webView.leadingAnchor.constraint(equalTo: micButtonContainer.leadingAnchor),
        webView.trailingAnchor.constraint(equalTo: micButtonContainer.trailingAnchor),
      ])
    }
    let directTapReady = (microphone?.isPageReady == true) && hasFullAccess && config.dictationEnabled
    micWakeButton.isHidden = directTapReady || pendingMicWakeStart
  }

  private func teardownMicrophone() {
    micPrewarmWorkItem?.cancel()
    micPrewarmWorkItem = nil
    micWakeTimeoutWorkItem?.cancel()
    micWakeTimeoutWorkItem = nil
    micIdleTeardownWorkItem?.cancel()
    micIdleTeardownWorkItem = nil
    pendingMicWakeStart = false
    microphone?.teardown()
    microphone = nil
    micWakeButton.isHidden = false
  }

  private func scheduleMicrophoneIdleTeardown() {
    micIdleTeardownWorkItem?.cancel()
    guard microphone != nil else { return }
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.dictationPhase == .idle else { return }
      self.teardownMicrophone()
    }
    micIdleTeardownWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 90.0, execute: work)
  }

  private func armWakeStartTimeout() {
    micWakeTimeoutWorkItem?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      guard self.dictationPhase == .preparing || self.pendingMicWakeStart else { return }
      self.pendingMicWakeStart = false
      if self.microphone?.isPageReady == true {
        self.dictationSessionId = nil
        self.showArmedDictationHint()
        self.scheduleMicrophoneIdleTeardown()
      } else {
        self.teardownMicrophone()
        self.showDictationError("Couldn't start mic. Tap to retry.")
      }
    }
    micWakeTimeoutWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 4.0, execute: work)
  }

  private func showArmedDictationHint() {
    dictationErrorResetWorkItem?.cancel()
    dictationPhase = .armed
    syncMicrophoneAvailability()
    updateTopBarLeftContent()
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.dictationPhase == .armed else { return }
      self.dictationPhase = .idle
      self.updateTopBarLeftContent()
    }
    dictationErrorResetWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 5.0, execute: work)
  }

  private func handleMicWakeButtonTapped() {
    guard config.dictationEnabled else { return }
    triggerHaptic()
    if let pending = pendingDictation {
      insertDictatedText(pending.text)
      store.clearPendingDictation()
      pendingDictation = nil
      updateTopBarLeftContent()
      return
    }
    guard hasFullAccess else {
      showDictationError("Enable Full Access in iOS Settings to dictate")
      return
    }
    dictationErrorResetWorkItem?.cancel()
    dictationPhase = .preparing
    updateTopBarLeftContent()
    armWakeStartTimeout()
    if microphone?.isPageReady == true {
      pendingMicWakeStart = false
      micWakeButton.isHidden = true
      microphone?.wakeAndStart()
    } else {
      pendingMicWakeStart = true
      ensureMicrophoneIfEnabled()
    }
  }

  private func syncMicrophoneAvailability() {
    let isBusy = dictationPhase == .preparing || dictationPhase == .recording || dictationPhase == .transcribing
    if isBusy {
      micWakeButton.isHidden = true
      return
    }
    let canUseDirectTap = (microphone?.isPageReady == true) && hasFullAccess && config.dictationEnabled
    microphone?.setReady(hasFullAccess && config.dictationEnabled, hasPendingDictation: pendingDictation != nil)
    micWakeButton.isHidden = canUseDirectTap
  }

  private func updateMicButtonAppearance() {
    let p = palette
    let hairline = 1.0 / max(UIScreen.main.scale, 1.0)
    micBackdropView.layer.borderWidth = 0
    micBackdropView.layer.borderColor = UIColor.clear.cgColor
    switch dictationPhase {
    case .idle, .error:
      micBackdropView.backgroundColor = .clear
      micIconView.image = UIImage(
        systemName: "mic.fill",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 15.5, weight: .medium)
      )
      micIconView.tintColor = hasFullAccess ? p.textSecondary : p.textMuted
      micIconView.isHidden = false
      micSpinner.stopAnimating()
    case .armed:
      micBackdropView.backgroundColor = p.selectionBg
      micBackdropView.layer.borderWidth = hairline
      micBackdropView.layer.borderColor = p.accentBg.withAlphaComponent(0.45).cgColor
      micIconView.image = UIImage(
        systemName: "mic.fill",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 15.5, weight: .semibold)
      )
      micIconView.tintColor = p.accentBg
      micIconView.isHidden = false
      micSpinner.stopAnimating()
    case .preparing, .transcribing:
      micBackdropView.backgroundColor = p.selectionBg
      micBackdropView.layer.borderWidth = hairline
      micBackdropView.layer.borderColor = p.accentBg.withAlphaComponent(0.4).cgColor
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
        && m.route.isDirect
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
    KeyboardSpeechLocale.identifier(
      dictationLanguage: resolvedDictationLanguage(), keyboardLanguage: activeLanguage)
  }

  private func handleMicrophoneEvent(_ event: KeyboardMicrophone.Event) {
    switch event {
    case .ready:
      if pendingMicWakeStart {
        pendingMicWakeStart = false
        if hasFullAccess && config.dictationEnabled {
          micWakeButton.isHidden = true
          armWakeStartTimeout()
          microphone?.wakeAndStart()
        } else {
          micWakeTimeoutWorkItem?.cancel()
          micWakeTimeoutWorkItem = nil
          dictationPhase = .idle
          updateTopBarLeftContent()
          teardownMicrophone()
        }
      } else {
        syncMicrophoneAvailability()
        scheduleMicrophoneIdleTeardown()
      }

    case .needTap:
      micWakeTimeoutWorkItem?.cancel()
      micWakeTimeoutWorkItem = nil
      dictationSessionId = nil
      showArmedDictationHint()
      scheduleMicrophoneIdleTeardown()

    case .terminated:
      teardownMicrophone()

    case .start(let session):
      micIdleTeardownWorkItem?.cancel()
      micIdleTeardownWorkItem = nil
      guard hasFullAccess, config.dictationEnabled else {
        microphone?.abort()
        microphone?.setReady(false)
        return
      }
      triggerHaptic()
      dictationErrorResetWorkItem?.cancel()
      if let pending = pendingDictation {
        micWakeTimeoutWorkItem?.cancel()
        micWakeTimeoutWorkItem = nil
        insertDictatedText(pending.text)
        store.clearPendingDictation()
        pendingDictation = nil
        syncMicrophoneAvailability()
        updateTopBarLeftContent()
        scheduleMicrophoneIdleTeardown()
        return
      }
      // Reload catalog so recent Speech settings / computer online states are fresh.
      catalog = store.loadCatalog()
      let targetMachine = resolveDictationMachine()
      dictationTargetMachine = targetMachine
      dictationTargetLabel = targetMachine?.name ?? "On-device"
      do {
        dictationRecording = try KeyboardDictationRecording()
      } catch {
        failDictationStorage()
        return
      }
      dictationSessionId = session
      dictationSeconds = 0
      dictationPhase = .preparing
      updateTopBarLeftContent()

    case .recording:
      micWakeTimeoutWorkItem?.cancel()
      micWakeTimeoutWorkItem = nil
      guard dictationPhase == .preparing else {
        microphone?.abort()
        return
      }
      dictationPhase = .recording
      store.recordDictation()
      updateTopBarLeftContent()

    case .audio(let samples, let peak):
      guard dictationPhase == .recording else { return }
      guard let recording = dictationRecording, !recording.isFull else { return }
      do {
        try recording.append(samples)
      } catch {
        failDictationStorage()
        return
      }
      dictationSeconds = Double(recording.sampleCount) / Double(KeyboardDictationRecording.sampleRate)
      updateDictationLiveIndicator(peak: peak)
      if recording.isFull { microphone?.finishCapture() }

    case .stopped:
      micWakeTimeoutWorkItem?.cancel()
      micWakeTimeoutWorkItem = nil
      guard dictationPhase == .recording, let sessionId = dictationSessionId,
        let recording = dictationRecording
      else {
        cancelDictation()
        return
      }
      dictationRecording = nil
      guard recording.sampleCount >= 2_400 else {
        recording.discard()
        dictationPhase = .idle
        dictationSessionId = nil
        syncMicrophoneAvailability()
        updateTopBarLeftContent()
        scheduleMicrophoneIdleTeardown()
        return
      }
      dictationPhase = .transcribing
      updateTopBarLeftContent()
      runDictationTranscription(recording, sessionId: sessionId)

    case .error(let detail):
      micWakeTimeoutWorkItem?.cancel()
      micWakeTimeoutWorkItem = nil
      showDictationError(detail)
      guard microphone?.isPageReady == true else {
        // The page never loads again after a crash or a failed load. The next tap needs a new one.
        teardownMicrophone()
        return
      }
      microphone?.abort()
      syncMicrophoneAvailability()
      scheduleMicrophoneIdleTeardown()
    }
  }

  private func failDictationStorage() {
    microphone?.abort()
    showDictationError("Could not save the recording. Free some storage, then try again.")
    syncMicrophoneAvailability()
    scheduleMicrophoneIdleTeardown()
  }

  /// Owns the recording from here on, and deletes it on success, failure and cancel.
  private func runDictationTranscription(_ recording: KeyboardDictationRecording, sessionId: UUID) {
    let client = dictationTargetMachine.map { store.client(for: $0) }
    let language = resolvedDictationLanguage()
    let modelId = catalog?.dictationModelId
    let appleLocale = resolvedAppleSpeechLocale()
    let localTranscriber = localTranscriber

    dictationTask = Task { [weak self] in
      let result: Result<String, Error>
      do {
        let text = try await withTaskCancellationHandler {
          try await Self.transcribe(
            recording, client: client, language: language, modelId: modelId,
            fallback: localTranscriber, appleLocale: appleLocale)
        } onCancel: {
          recording.discard()
        }
        result = .success(text)
      } catch {
        result = .failure(error)
      }
      recording.discard()
      self?.finishDictation(result, sessionId: sessionId)
    }
  }

  private nonisolated static func transcribe(
    _ recording: KeyboardDictationRecording,
    client: KeyboardRuntimeClient?,
    language: String,
    modelId: String?,
    fallback: KeyboardLocalSpeechTranscriber,
    appleLocale: String
  ) async throws -> String {
    try recording.finish()
    if let client {
      do {
        return try await client.transcribeDictation(
          recording, language: language, modelId: modelId)
      } catch {
        try Task.checkCancellation()
      }
    }
    return try await fallback.transcribe(recording: recording, localeIdentifier: appleLocale)
  }

  private func finishDictation(_ result: Result<String, Error>, sessionId: UUID) {
    guard dictationSessionId == sessionId else { return }
    dictationSessionId = nil
    dictationTask = nil
    switch result {
    case .success(let text):
      let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
      dictationPhase = .idle
      syncMicrophoneAvailability()
      if !trimmed.isEmpty {
        triggerHaptic()
        insertDictatedText(trimmed)
      }
      updateTopBarLeftContent()
    case .failure(let error):
      showDictationError(error.localizedDescription)
      syncMicrophoneAvailability()
    }
    scheduleMicrophoneIdleTeardown()
  }

  private func discardDictation() {
    dictationTask?.cancel()
    dictationTask = nil
    dictationRecording?.discard()
    dictationRecording = nil
  }

  private func cancelDictation() {
    dictationErrorResetWorkItem?.cancel()
    micWakeTimeoutWorkItem?.cancel()
    micWakeTimeoutWorkItem = nil
    pendingMicWakeStart = false
    dictationSessionId = nil
    discardDictation()
    dictationSeconds = 0
    dictationPhase = .idle
    microphone?.abort()
    syncMicrophoneAvailability()
    updateTopBarLeftContent()
    scheduleMicrophoneIdleTeardown()
  }

  private func showDictationError(_ message: String) {
    dictationErrorResetWorkItem?.cancel()
    dictationSessionId = nil
    discardDictation()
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
    if activeOverlay == .emoji && emojiSearchActive {
      if !emojiSearchQuery.isEmpty && !emojiSearchQuery.hasSuffix(" ") {
        emojiSearchQuery.append(" ")
      }
      emojiSearchQuery.append(trimmed)
      handleEmojiSearchChanged()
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
    view.backgroundColor = palette.background
    inputView?.backgroundColor = palette.background

    rootStack.axis = .vertical
    rootStack.alignment = .fill
    rootStack.distribution = .fill
    rootStack.spacing = 6
    rootStack.isLayoutMarginsRelativeArrangement = true
    rootStack.insetsLayoutMarginsFromSafeArea = false
    rootStack.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0)
    rootStack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(rootStack)

    let height = view.heightAnchor.constraint(equalToConstant: desiredHeight())
    height.priority = UILayoutPriority(999)
    rootHeightConstraint = height

    NSLayoutConstraint.activate([
      rootStack.topAnchor.constraint(equalTo: view.topAnchor),
      rootStack.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      rootStack.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      rootStack.bottomAnchor.constraint(equalTo: view.bottomAnchor),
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

  private var isCompactLandscape: Bool {
    // A keyboard extension's view is always wider than it is tall even in portrait (~402x280),
    // so never compare view.bounds.width > view.bounds.height to detect landscape.
    traitCollection.userInterfaceIdiom == .phone
      && (traitCollection.verticalSizeClass == .compact || view.bounds.width >= 520)
  }

  private func keyGridHeight() -> CGFloat {
    let base: CGFloat
    if isCompactLandscape {
      switch config.keyHeight {
      case "compact":
        base = 164
      case "tall":
        base = 186
      default:
        base = 174
      }
    } else {
      switch config.keyHeight {
      case "compact":
        base = 220
      case "tall":
        base = 252
      default:
        base = 236
      }
    }
    let numberRowExtra: CGFloat = (config.showNumberRow && layerMode == .letters) ? (isCompactLandscape ? 32 : 42) : 0
    return base + numberRowExtra
  }

  private func desiredHeight() -> CGFloat {
    let stripH: CGFloat = needsInputModeSwitchKey ? 38 : 0
    let stripGap: CGFloat = needsInputModeSwitchKey ? 6 : 0
    let overlayGap: CGFloat = activeOverlay == .none ? 0 : 6
    let grid: CGFloat = hidesKeyGridForOverlay ? 0 : keyGridHeight() + 6
    return 8 + 42 + grid + stripGap + stripH + overlayGap + overlayHeight()
  }

  private var isPickingThreadOption: Bool {
    activeOverlay == .quickThread && threadPickerMode != .none
  }

  private var isFullHeightEmojiOverlay: Bool {
    activeOverlay == .emoji && !emojiSearchActive
  }

  private var hidesKeyGridForOverlay: Bool {
    isPickingThreadOption || isFullHeightEmojiOverlay
  }

  private func overlayHeight() -> CGFloat {
    switch activeOverlay {
    case .none:
      return 0
    case .emoji:
      if emojiSearchActive {
        return isCompactLandscape ? 94 : 114
      }
      return keyGridHeight() + 34
    case .quickThread:
      return isPickingThreadOption ? 168 + 6 + keyGridHeight() : 168
    case .quickAI:
      return quickAiCustomMode ? 128 : 194
    case .clipboard, .snippets:
      return 184
    }
  }

  private func updateHeights() {
    let overlayH = overlayHeight()
    overlayContainer.isHidden = activeOverlay == .none
    overlayHeightConstraint?.constant = overlayH
    if hidesKeyGridForOverlay { keyGrid.cancelAllTouches() }
    keyGrid.isHidden = hidesKeyGridForOverlay
    keyGridHeightConstraint?.constant = keyGridHeight()
    renderedKeyHeight = config.keyHeight
    renderedLandscape = isCompactLandscape
    bottomStrip.isHidden = !needsInputModeSwitchKey
    bottomStripHeightConstraint?.constant = needsInputModeSwitchKey ? 38 : 0
    rootHeightConstraint?.constant = desiredHeight()
    view.setNeedsLayout()
  }

  private func setupTopBar() {
    let hairline = 1.0 / max(UIScreen.main.scale, 1.0)
    topBar.translatesAutoresizingMaskIntoConstraints = false
    topBar.heightAnchor.constraint(equalToConstant: 42).isActive = true

    topBarRow.axis = .horizontal
    topBarRow.alignment = .center
    topBarRow.spacing = 4
    topBarRow.translatesAutoresizingMaskIntoConstraints = false
    topBar.addSubview(topBarRow)

    topBarHairline.translatesAutoresizingMaskIntoConstraints = false
    topBarHairline.isUserInteractionEnabled = false
    topBar.addSubview(topBarHairline)

    NSLayoutConstraint.activate([
      topBarRow.leadingAnchor.constraint(equalTo: topBar.leadingAnchor, constant: 8),
      topBarRow.trailingAnchor.constraint(equalTo: topBar.trailingAnchor, constant: -8),
      topBarRow.topAnchor.constraint(equalTo: topBar.topAnchor, constant: 3),
      topBarRow.bottomAnchor.constraint(equalTo: topBar.bottomAnchor, constant: -4),

      topBarHairline.leadingAnchor.constraint(equalTo: topBar.leadingAnchor, constant: 10),
      topBarHairline.trailingAnchor.constraint(equalTo: topBar.trailingAnchor, constant: -10),
      topBarHairline.bottomAnchor.constraint(equalTo: topBar.bottomAnchor),
      topBarHairline.heightAnchor.constraint(equalToConstant: hairline),
    ])

    // Compact tools toggle shown on the left edge when predictions expand full-width.
    toolsToggleButton.translatesAutoresizingMaskIntoConstraints = false
    toolsToggleButton.layer.cornerRadius = 10
    toolsToggleButton.layer.cornerCurve = .continuous
    toolsToggleButton.isHidden = true
    let toolsToggleWidth = toolsToggleButton.widthAnchor.constraint(equalToConstant: 32)
    toolsToggleWidth.priority = UILayoutPriority(999)
    toolsToggleWidth.isActive = true
    toolsToggleButton.heightAnchor.constraint(equalToConstant: 32).isActive = true
    toolsToggleButton.setContentHuggingPriority(.required, for: .horizontal)
    toolsToggleButton.addAction(
      UIAction { [weak self] _ in
        guard let self = self else { return }
        self.triggerHaptic()
        self.toolbarManuallyExpanded.toggle()
        self.updateTopBarLeftContent()
      },
      for: .touchUpInside
    )
    topBarRow.addArrangedSubview(toolsToggleButton)

    leftStatusArea.translatesAutoresizingMaskIntoConstraints = false
    leftStatusArea.heightAnchor.constraint(equalToConstant: 34).isActive = true
    leftStatusArea.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    leftStatusArea.setContentHuggingPriority(.defaultLow, for: .horizontal)
    topBarRow.addArrangedSubview(leftStatusArea)

    toolbarButtonsStack.axis = .horizontal
    toolbarButtonsStack.spacing = 2
    toolbarButtonsStack.alignment = .center
    toolbarButtonsStack.translatesAutoresizingMaskIntoConstraints = false
    toolbarButtonsStack.heightAnchor.constraint(equalToConstant: 34).isActive = true
    toolbarButtonsStack.setContentHuggingPriority(.required, for: .horizontal)
    topBarRow.addArrangedSubview(toolbarButtonsStack)

    toolbarMicDivider.translatesAutoresizingMaskIntoConstraints = false
    toolbarMicDivider.isUserInteractionEnabled = false
    toolbarMicDivider.widthAnchor.constraint(equalToConstant: hairline).isActive = true
    toolbarMicDivider.heightAnchor.constraint(equalToConstant: 16).isActive = true
    toolbarMicDivider.setContentHuggingPriority(.required, for: .horizontal)
    toolbarMicDivider.setContentCompressionResistancePriority(.required, for: .horizontal)
    topBarRow.addArrangedSubview(toolbarMicDivider)

    // Reuse three clean borderless suggestion buttons with subtle vertical hairlines.
    suggestionsStack.axis = .horizontal
    suggestionsStack.spacing = 4
    suggestionsStack.distribution = .fillEqually
    suggestionsStack.translatesAutoresizingMaskIntoConstraints = false
    leftStatusArea.addSubview(suggestionsStack)
    NSLayoutConstraint.activate([
      suggestionsStack.topAnchor.constraint(equalTo: leftStatusArea.topAnchor, constant: 1),
      suggestionsStack.bottomAnchor.constraint(equalTo: leftStatusArea.bottomAnchor, constant: -1),
      suggestionsStack.leadingAnchor.constraint(equalTo: leftStatusArea.leadingAnchor),
      suggestionsStack.trailingAnchor.constraint(equalTo: leftStatusArea.trailingAnchor),
    ])

    suggestionButtons = (0..<3).map { index in
      let btn = StripActionButton(type: .system)
      btn.titleLabel?.font = .systemFont(ofSize: 15, weight: .regular)
      btn.titleLabel?.lineBreakMode = .byTruncatingTail
      btn.titleLabel?.adjustsFontSizeToFitWidth = true
      btn.titleLabel?.minimumScaleFactor = 0.80
      btn.titleLabel?.numberOfLines = 1
      btn.layer.cornerRadius = 10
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

    suggestionDividers = (0..<2).map { idx in
      let div = UIView()
      div.translatesAutoresizingMaskIntoConstraints = false
      div.isUserInteractionEnabled = false
      div.isHidden = true
      leftStatusArea.addSubview(div)
      let leftBtn = suggestionButtons[idx]
      NSLayoutConstraint.activate([
        div.centerXAnchor.constraint(equalTo: leftBtn.trailingAnchor, constant: 2),
        div.centerYAnchor.constraint(equalTo: suggestionsStack.centerYAnchor),
        div.widthAnchor.constraint(equalToConstant: hairline),
        div.heightAnchor.constraint(equalToConstant: 16),
      ])
      return div
    }

    languageButton.titleLabel?.font = .systemFont(ofSize: 12, weight: .semibold)
    languageButton.layer.cornerRadius = 14
    languageButton.layer.cornerCurve = .continuous
    languageButton.contentEdgeInsets = UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 10)
    languageButton.translatesAutoresizingMaskIntoConstraints = false
    languageButton.addAction(UIAction { [weak self] _ in self?.handleLanguageSwitchTap() }, for: .touchUpInside)
    leftStatusArea.addSubview(languageButton)
    NSLayoutConstraint.activate([
      languageButton.leadingAnchor.constraint(equalTo: leftStatusArea.leadingAnchor),
      languageButton.trailingAnchor.constraint(lessThanOrEqualTo: leftStatusArea.trailingAnchor),
      languageButton.centerYAnchor.constraint(equalTo: leftStatusArea.centerYAnchor),
      languageButton.heightAnchor.constraint(equalToConstant: 28),
    ])

    // One-tap iOS Clipboard / OTP paste suggestion capsule
    quickPasteButton.titleLabel?.font = .systemFont(ofSize: 12.5, weight: .semibold)
    quickPasteButton.titleLabel?.lineBreakMode = .byTruncatingTail
    quickPasteButton.layer.cornerRadius = 14
    quickPasteButton.layer.cornerCurve = .continuous
    quickPasteButton.contentEdgeInsets = UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 13)
    quickPasteButton.imageEdgeInsets = UIEdgeInsets(top: 0, left: -1, bottom: 0, right: 1)
    quickPasteButton.titleEdgeInsets = UIEdgeInsets(top: 0, left: 3, bottom: 0, right: -3)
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

    // Pending dictation one-tap insert capsule
    pendingDictationButton.setTitle("Insert dictation", for: .normal)
    pendingDictationButton.setImage(
      UIImage(systemName: "waveform", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11.5, weight: .semibold)),
      for: .normal
    )
    pendingDictationButton.titleLabel?.font = .systemFont(ofSize: 12.5, weight: .semibold)
    pendingDictationButton.layer.cornerRadius = 14
    pendingDictationButton.layer.cornerCurve = .continuous
    pendingDictationButton.contentEdgeInsets = UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 13)
    pendingDictationButton.imageEdgeInsets = UIEdgeInsets(top: 0, left: -1, bottom: 0, right: 1)
    pendingDictationButton.titleEdgeInsets = UIEdgeInsets(top: 0, left: 3, bottom: 0, right: -3)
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

    dictationStatusLabel.font = .systemFont(ofSize: 12.5, weight: .semibold)
    dictationStatusLabel.lineBreakMode = .byTruncatingTail
    dictationStatusLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    dictationCancelButton.setImage(
      UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .bold)),
      for: .normal
    )
    dictationCancelButton.accessibilityLabel = "Cancel dictation"
    dictationCancelButton.layer.cornerRadius = 12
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

    // Persistent borderless ghost toolbar buttons + persistent WKWebView mic button (never torn down!)
    let specs: [(String, OverlayPanel, String)] = [
      ("face.smiling", .emoji, "Emoji & GIF"),
      ("doc.on.clipboard", .clipboard, "Clipboard"),
      ("bolt.fill", .snippets, "Snippets"),
      ("sparkles", .quickAI, "Quick AI"),
      ("plus.bubble.fill", .quickThread, "New Thread"),
    ]
    toolbarPanelButtons = specs.map { (symbol, panel, label) in
      let btn = StripActionButton(type: .system)
      btn.setImage(
        UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 15.5, weight: .medium)),
        for: .normal
      )
      btn.accessibilityLabel = label
      btn.layer.cornerRadius = 10
      btn.layer.cornerCurve = .continuous
      btn.translatesAutoresizingMaskIntoConstraints = false
      let width = btn.widthAnchor.constraint(equalToConstant: 32)
      width.priority = UILayoutPriority(999)
      width.isActive = true
      btn.heightAnchor.constraint(equalToConstant: 32).isActive = true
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
    micButtonContainer.layer.cornerRadius = 10
    micButtonContainer.layer.cornerCurve = .continuous
    micButtonContainer.clipsToBounds = true
    let micWidth = micButtonContainer.widthAnchor.constraint(equalToConstant: 32)
    micWidth.priority = UILayoutPriority(999)
    micWidth.isActive = true
    micButtonContainer.heightAnchor.constraint(equalToConstant: 32).isActive = true
    micButtonContainer.setContentHuggingPriority(.required, for: .horizontal)

    // Crisp native UIKit backdrop, SF Symbol, and spinner rendered underneath the transparent
    // WKWebView hit-target so dictation icons are razor-sharp at native Retina scale while
    // preserving WebKit's genuine user-tap gesture for getUserMedia.
    micBackdropView.translatesAutoresizingMaskIntoConstraints = false
    micBackdropView.isUserInteractionEnabled = false
    micBackdropView.layer.cornerRadius = 10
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

    // Lightweight native button handles the first mic tap so WKWebView (and its WebKit helper
    // processes) is never spawned during normal typing across iOS apps.
    micWakeButton.translatesAutoresizingMaskIntoConstraints = false
    micWakeButton.accessibilityLabel = "Start dictation"
    micWakeButton.addAction(
      UIAction { [weak self] _ in
        self?.handleMicWakeButtonTapped()
      },
      for: .touchUpInside
    )
    micButtonContainer.addSubview(micWakeButton)

    NSLayoutConstraint.activate([
      micBackdropView.topAnchor.constraint(equalTo: micButtonContainer.topAnchor),
      micBackdropView.bottomAnchor.constraint(equalTo: micButtonContainer.bottomAnchor),
      micBackdropView.leadingAnchor.constraint(equalTo: micButtonContainer.leadingAnchor),
      micBackdropView.trailingAnchor.constraint(equalTo: micButtonContainer.trailingAnchor),

      micIconView.centerXAnchor.constraint(equalTo: micButtonContainer.centerXAnchor),
      micIconView.centerYAnchor.constraint(equalTo: micButtonContainer.centerYAnchor),

      micSpinner.centerXAnchor.constraint(equalTo: micButtonContainer.centerXAnchor),
      micSpinner.centerYAnchor.constraint(equalTo: micButtonContainer.centerYAnchor),

      micWakeButton.topAnchor.constraint(equalTo: micButtonContainer.topAnchor),
      micWakeButton.bottomAnchor.constraint(equalTo: micButtonContainer.bottomAnchor),
      micWakeButton.leadingAnchor.constraint(equalTo: micButtonContainer.leadingAnchor),
      micWakeButton.trailingAnchor.constraint(equalTo: micButtonContainer.trailingAnchor),
    ])

    if let webView = microphone?.webView {
      webView.isOpaque = false
      webView.backgroundColor = .clear
      webView.scrollView.backgroundColor = .clear
      micButtonContainer.insertSubview(webView, belowSubview: micWakeButton)
      NSLayoutConstraint.activate([
        webView.topAnchor.constraint(equalTo: micButtonContainer.topAnchor),
        webView.bottomAnchor.constraint(equalTo: micButtonContainer.bottomAnchor),
        webView.leadingAnchor.constraint(equalTo: micButtonContainer.leadingAnchor),
        webView.trailingAnchor.constraint(equalTo: micButtonContainer.trailingAnchor),
      ])
    }
    topBarRow.addArrangedSubview(micButtonContainer)
    updateToolbarButtonStyles()
    updateMicButtonAppearance()
  }

  private func updateToolbarButtonStyles(collapsePanels: Bool = false, showBackToSuggestions: Bool = false) {
    let p = palette
    let hairline = 1.0 / max(UIScreen.main.scale, 1.0)
    var anyPanelVisible = false
    for (panel, btn) in toolbarPanelButtons {
      let enabled =
        config.showToolbar
        && !(panel == .quickAI && !config.quickAiEnabled)
        && !(panel == .quickThread && !config.quickThreadEnabled)
      btn.isHidden = !enabled
      if enabled { anyPanelVisible = true }
      let isActive = activeOverlay == panel
      btn.normalBg = isActive ? p.selectionBg : .clear
      btn.pressedBg = isActive ? p.accentBg.withAlphaComponent(0.28) : p.modifierBg
      btn.tintColor = isActive ? p.accentBg : p.textSecondary
      btn.layer.borderWidth = isActive ? hairline : 0
      btn.layer.borderColor = (isActive ? p.accentBg.withAlphaComponent(0.4) : UIColor.clear).cgColor
    }

    let showPanels = anyPanelVisible && !collapsePanels
    toolbarButtonsStack.isHidden = !showPanels

    let showMic = config.dictationEnabled
    micButtonContainer.isHidden = !showMic
    toolbarMicDivider.isHidden = !(showPanels && showMic)
    toolbarMicDivider.backgroundColor = p.border.withAlphaComponent(isDarkAppearance ? 0.65 : 0.85)

    let showToolsToggle = anyPanelVisible && (collapsePanels || showBackToSuggestions) && dictationPhase == .idle
    toolsToggleButton.isHidden = !showToolsToggle
    if showToolsToggle {
      let symbol = showBackToSuggestions ? "chevron.left" : "square.grid.2x2"
      let weight: UIImage.SymbolWeight = showBackToSuggestions ? .semibold : .medium
      let pointSize: CGFloat = showBackToSuggestions ? 13.5 : 15
      toolsToggleButton.setImage(
        UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: pointSize, weight: weight)),
        for: .normal
      )
      toolsToggleButton.accessibilityLabel = showBackToSuggestions ? "Back to suggestions" : "Show Dovo tools"
      toolsToggleButton.normalBg = showBackToSuggestions ? p.selectionBg : .clear
      toolsToggleButton.pressedBg = p.modifierBg
      toolsToggleButton.tintColor = showBackToSuggestions ? p.accentBg : p.textSecondary
      toolsToggleButton.layer.borderWidth = showBackToSuggestions ? hairline : 0
      toolsToggleButton.layer.borderColor =
        (showBackToSuggestions ? p.accentBg.withAlphaComponent(0.35) : UIColor.clear).cgColor
    }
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
    keyGrid.bottomHitSlop = show ? 6 : 4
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
    keyGrid.onModeSwitch = { [weak self] title in
      guard let self = self else { return }
      if title == "ABC" {
        self.layerMode = .letters
      } else if title == "123" {
        self.layerMode = .numbers
      } else {
        self.layerMode = (self.layerMode == .letters) ? .numbers : .letters
      }
      self.rebuildKeyLayer(force: false)
    }
    keyGrid.onSubSwitch = { [weak self] _ in
      guard let self = self else { return }
      self.layerMode = (self.layerMode == .numbers) ? .symbols : .numbers
      self.rebuildKeyLayer(force: false)
    }
    keyGrid.onSpaceTouchDown = { [weak self] in
      self?.precomputeAutoCorrectForPendingSpace()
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

  /// A prompt panel takes the typed text, so the row for the field behind it does not apply.
  private var activeBottomVariant: BottomRowVariant {
    isTypingInInlinePrompt ? .standard : fieldPolicy.bottomVariant
  }

  private func rebuildKeyLayer(force: Bool) {
    let showNum = config.showNumberRow
    let bottomVariant = activeBottomVariant
    if !force && renderedLayerMode == layerMode && renderedShowNumberRow == showNum && renderedBottomVariant == bottomVariant { return }
    renderedLayerMode = layerMode
    renderedShowNumberRow = showNum
    renderedBottomVariant = bottomVariant
    renderedShiftMode = nil
    keyGrid.configure(layer: layerMode, showNumberRow: showNum, bottomVariant: bottomVariant, palette: palette)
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
    let proxyType = textDocumentProxy.returnKeyType ?? .default
    let returnDimmed =
      !isTypingInInlinePrompt
      && (textDocumentProxy.enablesReturnKeyAutomatically ?? false)
      && !textDocumentProxy.hasText
    if !force && proxyType == renderedReturnType && returnDimmed == renderedReturnDimmed { return }
    renderedReturnType = proxyType
    renderedReturnDimmed = returnDimmed

    let p = palette
    if activeOverlay == .quickThread {
      ret.iconView.image = UIImage(
        systemName: "arrow.up",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold)
      )
      ret.accessibilityLabel = "Start Thread"
      ret.normalBg = p.accentBg
      ret.iconView.tintColor = p.onAccent
      ret.alpha = 1.0
      return
    }
    if activeOverlay == .quickAI && quickAiCustomMode {
      ret.iconView.image = UIImage(
        systemName: "sparkles",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)
      )
      ret.accessibilityLabel = "Run Quick AI"
      ret.normalBg = p.accentBg
      ret.iconView.tintColor = p.onAccent
      ret.alpha = 1.0
      return
    }
    if activeOverlay == .emoji && emojiSearchActive {
      ret.iconView.image = UIImage(
        systemName: emojiPanelTab == .gif ? "magnifyingglass" : "checkmark",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)
      )
      ret.accessibilityLabel = emojiPanelTab == .gif ? "Search GIFs" : "Done"
      ret.normalBg = p.accentBg
      ret.iconView.tintColor = p.onAccent
      ret.alpha = 1.0
      return
    }
    let symbol: String
    let label: String
    let prominent: Bool
    switch proxyType {
    case .search, .google, .yahoo:
      symbol = "magnifyingglass"
      label = "Search"
      prominent = true
    case .send:
      symbol = "paperplane.fill"
      label = "Send"
      prominent = true
    case .done:
      symbol = "checkmark"
      label = "Done"
      prominent = true
    case .go:
      symbol = "arrow.right"
      label = "Go"
      prominent = true
    case .next:
      symbol = "arrow.right.to.line"
      label = "Next"
      prominent = false
    case .join:
      symbol = "person.badge.plus"
      label = "Join"
      prominent = true
    case .continue:
      symbol = "arrow.forward"
      label = "Continue"
      prominent = true
    case .route:
      symbol = "arrow.triangle.turn.up.right.diamond"
      label = "Route"
      prominent = true
    default:
      symbol = "return"
      label = "Return"
      prominent = false
    }
    ret.accessibilityLabel = label
    if prominent && !returnDimmed {
      ret.normalBg = p.accentBg
      ret.iconView.tintColor = p.onAccent
    } else {
      ret.normalBg = p.modifierBg
      ret.iconView.tintColor = returnDimmed ? p.textMuted : p.textPrimary
    }
    ret.alpha = returnDimmed ? 0.55 : 1.0
    ret.iconView.image = UIImage(
      systemName: symbol,
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: prominent ? .semibold : .regular)
    )
  }

  private func applyTheme() {
    let p = KeyboardPalette.resolve(dark: isDarkAppearance, theme: catalog?.theme)
    palette = p
    view.backgroundColor = p.background
    inputView?.backgroundColor = p.background
    overlayContainer.backgroundColor = p.surface
    overlayContainer.layer.borderWidth = 1
    overlayContainer.layer.borderColor = p.border.cgColor

    keyGrid.applyPalette(p)
    globeButton.tintColor = p.textPrimary
    let hairline = 1.0 / max(UIScreen.main.scale, 1.0)
    topBarHairline.backgroundColor = p.border.withAlphaComponent(isDarkAppearance ? 0.55 : 0.72)

    languageButton.normalBg = p.modifierBg.withAlphaComponent(isDarkAppearance ? 0.52 : 0.42)
    languageButton.pressedBg = p.modifierPressedBg
    languageButton.layer.borderWidth = hairline
    languageButton.layer.borderColor = p.border.withAlphaComponent(isDarkAppearance ? 0.65 : 0.80).cgColor

    pendingDictationButton.setTitleColor(p.accentBg, for: .normal)
    pendingDictationButton.tintColor = p.accentBg
    pendingDictationButton.normalBg = p.selectionBg
    pendingDictationButton.pressedBg = p.accentBg.withAlphaComponent(0.28)
    pendingDictationButton.layer.borderWidth = hairline
    pendingDictationButton.layer.borderColor = p.accentBg.withAlphaComponent(0.40).cgColor

    dictationCancelButton.backgroundColor = p.modifierBg.withAlphaComponent(0.75)
    dictationCancelButton.tintColor = p.textPrimary

    for div in suggestionDividers {
      div.backgroundColor = p.border.withAlphaComponent(isDarkAppearance ? 0.70 : 0.90)
    }

    updateLanguageBadge()
    updateShiftAppearance(force: true)
    updateReturnKeyAppearance(force: true)
    updateMicButtonAppearance()
    updateTopBarLeftContent()
  }

  // MARK: - Key Input Routing

  private var isTypingInInlinePrompt: Bool {
    activeOverlay == .quickThread
      || (activeOverlay == .quickAI && quickAiCustomMode)
      || (activeOverlay == .emoji && emojiSearchActive)
  }

  private func triggerHaptic() {
    UIDevice.current.playInputClick()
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
    if activeOverlay == .emoji && emojiSearchActive {
      emojiSearchQuery.append(text)
      handleEmojiSearchChanged()
      return
    }
    if dictationPhase == .armed {
      dictationErrorResetWorkItem?.cancel()
      dictationPhase = .idle
      updateTopBarLeftContent()
    }
    toolbarManuallyExpanded = false
    deferredTextChangeWorkItem?.cancel()
    deferredTextChangeWorkItem = nil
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
    if activeOverlay == .emoji && emojiSearchActive {
      lastAutoCorrection = nil
      if !emojiSearchQuery.isEmpty {
        emojiSearchQuery.removeLast(byWord ? Self.backwardWordLength(in: emojiSearchQuery) : 1)
        handleEmojiSearchChanged()
      }
      return
    }
    if dictationPhase == .armed {
      dictationErrorResetWorkItem?.cancel()
      dictationPhase = .idle
      updateTopBarLeftContent()
    }
    toolbarManuallyExpanded = false
    let proxy = textDocumentProxy
    // Instant 1-tap Backspace undo for an auto-correction that just happened on Space.
    if !byWord, let undo = lastAutoCorrection {
      lastAutoCorrection = nil
      if proxy.selectedText?.isEmpty != false,
        let before = proxy.documentContextBeforeInput,
        before.hasSuffix(undo.corrected + " ")
      {
        rejectedAutoCorrections.insert(undo.original.lowercased())
        if !fieldPolicy.isSensitive && fieldPolicy.allowSuggestions {
          predictionEngine.recordRejectedAutoCorrection(undo.original)
          persistPredictionsIfNeeded(force: true)
        }
        let sentenceStart = KeyboardPredictionEngine.isSentenceStartContext(String(before.dropLast(undo.corrected.count + 1)))
        cachedAutoCorrect = (word: undo.original, language: activeLanguage, sentenceStart: sentenceStart, decision: .unchanged)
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
    keyGrid.expectedNextCharWeights = [:]
    cancelSuggestionWork()
  }

  private static let commonNextCharBigrams: [Character: [Character]] = [
    "a": ["n", "r", "t", "l", "s", "i", "a", "k", "m"],
    "b": ["e", "o", "a", "r", "i", "l", "u", "y"],
    "c": ["h", "o", "e", "a", "k", "t", "i", "l", "r"],
    "d": ["e", "a", "i", "o", "r", "u", "s"],
    "e": ["n", "r", "s", "t", "e", "d", "l", "i", "a"],
    "f": ["o", "e", "i", "a", "r", "t", "u"],
    "g": ["e", "o", "a", "r", "h", "i", "u", "n"],
    "h": ["e", "a", "i", "o", "u", "t"],
    "i": ["n", "s", "t", "k", "j", "e", "d", "c", "l"],
    "j": ["e", "a", "u", "o", "i"],
    "k": ["e", "i", "a", "o", "n", "s", "l"],
    "l": ["e", "i", "a", "o", "l", "y", "d", "k"],
    "m": ["e", "a", "o", "i", "u", "p"],
    "n": ["e", "d", "t", "g", "i", "a", "o", "s", "k"],
    "o": ["n", "r", "o", "m", "p", "u", "t", "e", "v", "w"],
    "p": ["e", "r", "a", "o", "l", "i", "u"],
    "q": ["u"],
    "r": ["e", "a", "i", "o", "t", "s", "d", "k", "n"],
    "s": ["t", "e", "h", "a", "c", "o", "i", "p", "u"],
    "t": ["h", "e", "o", "i", "a", "r", "u", "s"],
    "u": ["r", "s", "n", "t", "i", "l", "p", "g"],
    "v": ["a", "e", "o", "i", "r"],
    "w": ["e", "a", "i", "o", "h", "r"],
    "x": ["t", "p", "c", "i", "e"],
    "y": ["o", "e", "s", "a", "i"],
    "z": ["e", "i", "o", "a", "u"],
  ]

  private func updateImmediateBigramWeights(after typed: String) {
    guard fieldPolicy.allowDynamicHitTargets,
      layerMode == .letters,
      !isTypingInInlinePrompt,
      let ch = typed.lowercased().last,
      let nexts = Self.commonNextCharBigrams[ch]
    else {
      keyGrid.expectedNextCharWeights = [:]
      return
    }
    var weights: [Character: Double] = [:]
    let count = Double(max(1, nexts.count))
    for (idx, nextChar) in nexts.enumerated() {
      weights[nextChar] = max(0.25, 0.72 - (Double(idx) / count) * 0.45)
    }
    keyGrid.expectedNextCharWeights = weights
  }

  private func handleCharacterCommit(_ output: String) {
    lastSpaceTapTime = 0
    lastAutoCorrection = nil
    insertTypedText(output)
    updateImmediateBigramWeights(after: output)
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
    let switchToLetters = layerMode != .letters
    if switchToLetters { layerMode = .letters }
    if isTypingInInlinePrompt {
      lastAutoCorrection = nil
      insertTypedText(" ")
    } else {
      if dictationPhase == .armed {
        dictationErrorResetWorkItem?.cancel()
        dictationPhase = .idle
        updateTopBarLeftContent()
      }
      toolbarManuallyExpanded = false
      let proxy = textDocumentProxy
      let checkShortcut = config.textReplacements && fieldPolicy.allowTextReplacements && !replacements.isEmpty
      let checkAutoCorrect = config.autoCorrection && fieldPolicy.allowAutoCorrect && proxy.autocorrectionType != .no
      let doubleTap = config.doubleSpacePeriod && fieldPolicy.allowDoubleSpacePeriod && now - lastSpaceTapTime < 0.30
      let canLearn = !fieldPolicy.isSensitive && fieldPolicy.allowSuggestions
      let needsContext = checkShortcut || checkAutoCorrect || doubleTap || config.autoCapitalization || canLearn
      let before = needsContext ? (proxy.documentContextBeforeInput ?? "") : ""
      let word = (checkShortcut || checkAutoCorrect || canLearn) ? KeyboardPredictionEngine.extractTrailingWord(from: before) : ""
      let isMidWord =
        !word.isEmpty
        && (proxy.documentContextAfterInput?.first?.isLetter == true)
      var insertion = " "
      var deleteCount = 0
      var appliedAutoCorrection: (original: String, corrected: String)?
      var appliedReplacement: String?
      let prefixBeforeWord = !word.isEmpty ? String(before.dropLast(word.count)) : before
      let sentenceStart = !word.isEmpty ? KeyboardPredictionEngine.isSentenceStartContext(prefixBeforeWord) : false
      if !isMidWord, checkShortcut, let replacement = replacements[word.lowercased()] {
        insertion = replacement + " "
        deleteCount = word.count
        appliedReplacement = replacement
      } else if !isMidWord, checkAutoCorrect, !word.isEmpty,
        !rejectedAutoCorrections.contains(word.lowercased()),
        !predictionEngine.isRejectedAutoCorrection(word),
        let cached = cachedAutoCorrect,
        cached.word == word,
        cached.language == activeLanguage,
        cached.sentenceStart == sentenceStart,
        case .replace(let fixed) = cached.decision,
        fixed != word
      {
        // Zero synchronous UITextChecker calls on Space: only apply precomputed corrections.
        insertion = fixed + " "
        deleteCount = word.count
        appliedAutoCorrection = (original: word, corrected: fixed)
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
        appliedReplacement = nil
      }
      ownEditTimestamp = CACurrentMediaTime()
      for _ in 0..<deleteCount { proxy.deleteBackward() }
      proxy.insertText(insertion)
      if !isMidWord, !word.isEmpty, proxy.selectedText?.isEmpty != false {
        let committedWord = appliedAutoCorrection?.corrected ?? appliedReplacement ?? word
        recordCommittedWordIfAllowed(committedWord, beforeWordContext: prefixBeforeWord)
      }
      lastAutoCorrection = appliedAutoCorrection
      lastSpaceTapTime = insertion == ". " ? 0 : now
      keyGrid.expectedNextCharWeights = [:]
      cancelSuggestionWork()
      let updatedBefore = String(before.dropLast(deleteCount)) + insertion
      if config.autoCapitalization {
        applyAutoCapitalizationIfNeeded(before: updatedBefore)
      }
      if config.showSuggestions && fieldPolicy.allowSuggestions && dictationPhase == .idle && pendingDictation == nil {
        let nextWords = predictionEngine.predictNextWords(for: updatedBefore, preferredLanguage: activeLanguage)
        currentSuggestionWord = ""
        currentKeepEscapeIndex = nil
        cachedAutoCorrect = nil
        if nextWords != currentSuggestions {
          currentSuggestions = nextWords
          updateTopBarLeftContent()
        }
      } else {
        clearSuggestions()
      }
    }
    if switchToLetters { rebuildKeyLayer(force: false) }
  }

  private func handleReturnTap() {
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
    if activeOverlay == .emoji && emojiSearchActive {
      if emojiPanelTab == .gif {
        gifSearchDebounceWorkItem?.cancel()
        runGifSearch(query: emojiSearchQuery, force: true)
      } else {
        emojiSearchActive = false
        rebuildOverlay()
      }
      return
    }
    if !fieldPolicy.isSensitive && fieldPolicy.allowSuggestions {
      let before = textDocumentProxy.documentContextBeforeInput ?? ""
      let trailingWord = KeyboardPredictionEngine.extractTrailingWord(from: before)
      if !trailingWord.isEmpty {
        recordCommittedWordIfAllowed(trailingWord, beforeWordContext: String(before.dropLast(trailingWord.count)))
      }
      persistPredictionsIfNeeded(force: false)
    }
    ownEditTimestamp = CACurrentMediaTime()
    textDocumentProxy.insertText("\n")
    keyGrid.expectedNextCharWeights = [:]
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
    guard config.autoCapitalization, layerMode == .letters, !isTypingInInlinePrompt else {
      return
    }
    switch fieldPolicy.capitalizationMode {
    case .none:
      if shiftMode == .once {
        shiftMode = .lower
        if renderedLayerMode == layerMode { updateShiftAppearance() }
      }
      return
    case .allCharacters:
      if shiftMode != .capsLock {
        shiftMode = .capsLock
        if renderedLayerMode == layerMode { updateShiftAppearance() }
      }
      return
    case .words:
      guard shiftMode != .capsLock else { return }
      let shouldCap = before.isEmpty || before.last?.isWhitespace == true || before.last?.isNewline == true
      let nextMode: ShiftMode = shouldCap ? .once : .lower
      if nextMode != shiftMode {
        shiftMode = nextMode
        if renderedLayerMode == layerMode { updateShiftAppearance() }
      }
      return
    case .sentences:
      guard shiftMode != .capsLock else { return }
      let shouldCap = KeyboardPredictionEngine.isSentenceStartContext(before)
      let nextMode: ShiftMode = shouldCap ? .once : .lower
      if nextMode != shiftMode {
        shiftMode = nextMode
        if renderedLayerMode == layerMode { updateShiftAppearance() }
      }
    }
  }

  private func precomputeAutoCorrectForPendingSpace() {
    guard config.autoCorrection,
      fieldPolicy.allowAutoCorrect,
      !isTypingInInlinePrompt,
      textDocumentProxy.autocorrectionType != .no
    else { return }
    let gen = suggestionGeneration
    // Run on the next runloop turn so Space's press highlight paints immediately at 0ms.
    DispatchQueue.main.async { [weak self] in
      guard let self,
        self.suggestionGeneration == gen,
        !self.keyGrid.isContinuousGestureActive,
        self.config.autoCorrection,
        !self.isTypingInInlinePrompt
      else { return }
      let before = self.textDocumentProxy.documentContextBeforeInput ?? ""
      let word = KeyboardPredictionEngine.extractTrailingWord(from: before)
      guard !word.isEmpty else { return }
      let sentenceStart = KeyboardPredictionEngine.isSentenceStartContext(String(before.dropLast(word.count)))
      if let cached = self.cachedAutoCorrect,
        cached.word == word,
        cached.language == self.activeLanguage,
        cached.sentenceStart == sentenceStart
      {
        return
      }
      let computed = self.bestAutoCorrection(for: word, before: before)
      self.cachedAutoCorrect = (
        word: word,
        language: self.activeLanguage,
        sentenceStart: sentenceStart,
        decision: computed.map(AutoCorrectDecision.replace) ?? .unchanged
      )
    }
  }

  private func cancelSuggestionWork() {
    suggestionDebounceWorkItem?.cancel()
    suggestionDebounceWorkItem = nil
    suggestionGeneration &+= 1
  }

  private func clearSuggestions() {
    currentSuggestionWord = ""
    currentKeepEscapeIndex = nil
    cachedAutoCorrect = nil
    keyGrid.expectedNextCharWeights = [:]
    guard !currentSuggestions.isEmpty else { return }
    currentSuggestions = []
    updateTopBarLeftContent()
  }

  private func scheduleSuggestionsRefresh(immediate: Bool, updateCapitalization: Bool = false) {
    cancelSuggestionWork()
    let gen = suggestionGeneration
    let showSuggestions =
      dictationPhase == .idle && pendingDictation == nil && config.showSuggestions && fieldPolicy.allowSuggestions && !isTypingInInlinePrompt
    let precomputeAutoCorrect =
      dictationPhase == .idle && pendingDictation == nil && config.autoCorrection && fieldPolicy.allowAutoCorrect && !isTypingInInlinePrompt
    let runTextPipeline = showSuggestions || precomputeAutoCorrect
    let capitalize = updateCapitalization && config.autoCapitalization && !isTypingInInlinePrompt
    if !showSuggestions {
      currentSuggestionWord = ""
      currentKeepEscapeIndex = nil
      if !currentSuggestions.isEmpty {
        currentSuggestions = []
        updateTopBarLeftContent()
      }
      if !precomputeAutoCorrect {
        cachedAutoCorrect = nil
      }
    }
    guard runTextPipeline || capitalize else { return }

    let work = DispatchWorkItem { [weak self] in
      guard let self, self.suggestionGeneration == gen, !self.keyGrid.isContinuousGestureActive else { return }
      let before = self.textDocumentProxy.documentContextBeforeInput ?? ""
      if capitalize { self.applyAutoCapitalizationIfNeeded(before: before) }
      guard runTextPipeline else { return }
      let word = KeyboardPredictionEngine.extractTrailingWord(from: before)
      guard !word.isEmpty else {
        if showSuggestions {
          let nextWords = self.predictionEngine.predictNextWords(for: before, preferredLanguage: self.activeLanguage)
          self.currentSuggestionWord = ""
          self.currentKeepEscapeIndex = nil
          self.cachedAutoCorrect = nil
          if nextWords != self.currentSuggestions {
            self.currentSuggestions = nextWords
            self.updateTopBarLeftContent()
          }
        } else {
          self.clearSuggestions()
        }
        return
      }
      let entries = self.config.textReplacements ? self.lexiconEntries : []
      self.lexiconQueue.async { [weak self] in
        let lower = word.lowercased()
        var candidates = SuggestionCandidates()
        if showSuggestions {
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
        }
        DispatchQueue.main.async { [weak self, candidates] in
          guard let self, self.suggestionGeneration == gen, !self.keyGrid.isContinuousGestureActive else { return }
          self.finishSuggestions(for: word, before: before, lexicon: candidates, showSuggestions: showSuggestions)
        }
      }
    }
    suggestionDebounceWorkItem = work
    if immediate {
      work.perform()
    } else {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.055, execute: work)
    }
  }

  private struct SuggestionCandidates {
    var values: [String] = []
    var isFull: Bool { values.count >= 3 }

    mutating func append(_ candidate: String) {
      guard !isFull else { return }
      let clean = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !clean.isEmpty, !values.contains(where: { $0.caseInsensitiveCompare(clean) == .orderedSame }) else {
        return
      }
      values.append(clean)
    }
  }

  /// Bilingual EN/NL spatial QWERTY auto-correction with contraction handling,
  /// context language detection, and frequency/personal-model ranking.
  /// Never alters words valid in either English or Dutch, user-learned words,
  /// lexicon entries, previously undone words, mid-sentence proper nouns, acronyms, or camelCase identifiers.
  private func bestAutoCorrection(for word: String, before: String, requireConfig: Bool = true) -> String? {
    guard (!requireConfig || config.autoCorrection), !word.isEmpty, word.count <= 24 else { return nil }
    guard word.allSatisfy({ $0.isLetter || $0 == "'" }) else { return nil }
    let lower = word.lowercased()
    if rejectedAutoCorrections.contains(lower) || predictionEngine.isRejectedAutoCorrection(lower) { return nil }

    let lexiconContains = lexiconEntries.contains(where: {
      $0.input.caseInsensitiveCompare(word) == .orderedSame
        || $0.output.caseInsensitiveCompare(word) == .orderedSame
    })
    if lexiconContains { return nil }

    // Unambiguous contractions (e.g. "dont" -> "don't", "im" -> "I'm") and standalone EN "i" -> "I".
    if let contractionFix = predictionEngine.contractionAutoCorrection(
      for: word,
      before: before,
      preferredLanguage: activeLanguage
    ) {
      return contractionFix
    }

    guard word.count >= 2 else { return nil }
    if predictionEngine.isKnownUserWord(word) { return nil }

    let prefixBeforeWord = String(before.dropLast(word.count))
    let detectedLang = KeyboardPredictionEngine.detectLanguage(before: prefixBeforeWord, preferredLanguage: activeLanguage)
    let spelling = spellingAnalysis(for: word, detectedLanguage: detectedLang)
    guard spelling.isMisspelledInBothLanguages else { return nil }

    return predictionEngine.selectBestAutoCorrection(
      for: word,
      before: before,
      preferredLanguage: detectedLang,
      systemGuesses: spelling.guesses(primaryLimit: 8, secondaryLimit: 5),
      lexiconContainsWord: false
    )
  }

  private func spellingAnalysis(for word: String, detectedLanguage: String) -> SpellingAnalysis {
    if let cachedSpelling, cachedSpelling.matches(word: word, detectedLanguage: detectedLanguage) {
      return cachedSpelling
    }
    let analysis = SpellingAnalysis(word: word, detectedLanguage: detectedLanguage, source: textChecker)
    cachedSpelling = analysis
    return analysis
  }

  private func finishSuggestions(
    for word: String,
    before: String,
    lexicon: SuggestionCandidates,
    showSuggestions: Bool
  ) {
    let prefixBeforeWord = String(before.dropLast(word.count))
    let sentenceStart = KeyboardPredictionEngine.isSentenceStartContext(prefixBeforeWord)
    let autoFix: String?
    let canSilentAutoReplace =
      fieldPolicy.allowAutoCorrect && config.autoCorrection && textDocumentProxy.autocorrectionType != .no
    if canSilentAutoReplace {
      if let cached = cachedAutoCorrect,
        cached.word == word,
        cached.language == activeLanguage,
        cached.sentenceStart == sentenceStart
      {
        if case .replace(let fixed) = cached.decision { autoFix = fixed } else { autoFix = nil }
      } else {
        let computed = bestAutoCorrection(for: word, before: before)
        cachedAutoCorrect = (
          word: word,
          language: activeLanguage,
          sentenceStart: sentenceStart,
          decision: computed.map(AutoCorrectDecision.replace) ?? .unchanged
        )
        autoFix = computed
      }
    } else {
      cachedAutoCorrect = nil
      autoFix = nil
    }

    guard showSuggestions else { return }
    let tapFix: String? =
      autoFix == nil ? bestAutoCorrection(for: word, before: before, requireConfig: false) : nil

    let detectedLang = KeyboardPredictionEngine.detectLanguage(before: prefixBeforeWord, preferredLanguage: activeLanguage)
    let range = NSRange(word.startIndex..., in: word)
    let spelling = spellingAnalysis(for: word, detectedLanguage: detectedLang)

    let primaryCompletions =
      textChecker.completions(forPartialWordRange: range, in: word, language: spelling.primary.language) ?? []
    let secondaryCompletions =
      textChecker.completions(forPartialWordRange: range, in: word, language: spelling.secondary.language) ?? []

    let result = predictionEngine.buildWordSuggestions(
      for: word,
      before: before,
      preferredLanguage: detectedLang,
      lexiconMatches: lexicon.values,
      systemCompletionsPrimary: primaryCompletions,
      systemCompletionsSecondary: secondaryCompletions,
      systemGuesses: word.count >= 2 ? spelling.guesses(primaryLimit: 6, secondaryLimit: 4) : [],
      autoFix: autoFix,
      tapFix: tapFix,
      allowKeepEscape: canSilentAutoReplace
    )

    if fieldPolicy.allowDynamicHitTargets && layerMode == .letters {
      var weights = keyGrid.expectedNextCharWeights
      for (ch, score) in result.nextCharWeights {
        weights[ch] = max(weights[ch] ?? 0, score)
      }
      keyGrid.expectedNextCharWeights = weights
    } else {
      keyGrid.expectedNextCharWeights = [:]
    }

    currentSuggestionWord = word
    currentKeepEscapeIndex = result.keepEscapeIndex
    currentSuggestions = result.suggestions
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

  private func styledLanguageBadgeTitle(language: String, palette p: KeyboardPalette) -> NSAttributedString {
    let attr = NSMutableAttributedString(
      string: "Dovo ",
      attributes: [
        .font: UIFont.systemFont(ofSize: 12, weight: .medium),
        .foregroundColor: p.textSecondary,
      ]
    )
    attr.append(
      NSAttributedString(
        string: "· ",
        attributes: [
          .font: UIFont.systemFont(ofSize: 12, weight: .regular),
          .foregroundColor: p.textMuted,
        ]
      )
    )
    attr.append(
      NSAttributedString(
        string: language == "nl" ? "NL" : "EN",
        attributes: [
          .font: UIFont.systemFont(ofSize: 12, weight: .semibold),
          .foregroundColor: p.textPrimary,
        ]
      )
    )
    return attr
  }

  private func updateTopBarLeftContent() {
    let p = palette
    let hairline = 1.0 / max(UIScreen.main.scale, 1.0)
    func hideSuggestionDividers() {
      for div in suggestionDividers { div.isHidden = true }
    }

    if dictationPhase != .idle {
      suggestionsStack.isHidden = true
      hideSuggestionDividers()
      languageButton.isHidden = true
      quickPasteButton.isHidden = true
      pendingDictationButton.isHidden = true
      dictationHudStack.isHidden = false
      updateToolbarButtonStyles(collapsePanels: true, showBackToSuggestions: false)
      switch dictationPhase {
      case .idle:
        break
      case .armed:
        dictationDotView.backgroundColor = p.accentBg
        dictationDotView.transform = .identity
        dictationStatusLabel.text = "Mic ready · tap to speak"
        dictationStatusLabel.textColor = p.textPrimary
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
      hideSuggestionDividers()
      languageButton.isHidden = true
      quickPasteButton.isHidden = true
      pendingDictationButton.isHidden = false
      updateToolbarButtonStyles(collapsePanels: false, showBackToSuggestions: false)
      return
    }
    pendingDictationButton.isHidden = true

    let hasFreshPaste = lastSeenPasteboardChangeCount != dismissedPasteboardChangeCount
    // Prioritize OTP chip over word/next-word suggestions when focused on a one-time-code field.
    if config.quickPasteBar, !fieldPolicy.isSensitive, !isTypingInInlinePrompt, isOtpField, let otp = quickPasteOtpCode {
      suggestionsStack.isHidden = true
      hideSuggestionDividers()
      languageButton.isHidden = true
      quickPasteButton.isHidden = false
      quickPasteButton.setImage(
        UIImage(systemName: "key.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold)),
        for: .normal
      )
      quickPasteButton.setTitle("OTP · \(otp)", for: .normal)
      quickPasteButton.setTitleColor(p.accentBg, for: .normal)
      quickPasteButton.tintColor = p.accentBg
      quickPasteButton.normalBg = p.selectionBg
      quickPasteButton.pressedBg = p.accentBg.withAlphaComponent(0.28)
      quickPasteButton.layer.borderWidth = hairline
      quickPasteButton.layer.borderColor = p.accentBg.withAlphaComponent(0.42).cgColor
      updateToolbarButtonStyles(collapsePanels: false, showBackToSuggestions: false)
      return
    }

    let canShowSuggestions = config.showSuggestions && !isTypingInInlinePrompt && !currentSuggestions.isEmpty
    if !canShowSuggestions {
      toolbarManuallyExpanded = false
    }

    if canShowSuggestions && activeOverlay == .none && !toolbarManuallyExpanded {
      languageButton.isHidden = true
      quickPasteButton.isHidden = true
      suggestionsStack.isHidden = false
      updateToolbarButtonStyles(collapsePanels: true, showBackToSuggestions: false)
      var autoFixIndices = Set<Int>()
      UIView.performWithoutAnimation {
        for (idx, btn) in suggestionButtons.enumerated() {
          if idx < currentSuggestions.count {
            let title = currentSuggestions[idx]
            let isKeepEscape = (currentKeepEscapeIndex == idx)
            let isAutoFix = (!isKeepEscape && currentAutoCorrectCandidate != nil && title.caseInsensitiveCompare(currentAutoCorrectCandidate!) == .orderedSame)
            if isAutoFix { autoFixIndices.insert(idx) }
            btn.setTitle(title, for: .normal)
            btn.titleLabel?.font = .systemFont(ofSize: 15, weight: isAutoFix ? .semibold : .regular)
            btn.normalBg = isAutoFix ? p.selectionBg : .clear
            btn.pressedBg = isAutoFix ? p.accentBg.withAlphaComponent(0.28) : p.modifierBg
            btn.setTitleColor(isAutoFix ? p.accentBg : (isKeepEscape ? p.textSecondary : p.textPrimary), for: .normal)
            btn.layer.borderWidth = isAutoFix ? hairline : 0
            btn.layer.borderColor = (isAutoFix ? p.accentBg.withAlphaComponent(0.35) : UIColor.clear).cgColor
            btn.isHidden = false
          } else {
            btn.isHidden = true
          }
        }
        for (idx, div) in suggestionDividers.enumerated() {
          let leftVisible = idx < currentSuggestions.count
          let rightVisible = (idx + 1) < currentSuggestions.count
          let adjacentToPill = autoFixIndices.contains(idx) || autoFixIndices.contains(idx + 1)
          div.isHidden = !(leftVisible && rightVisible && !adjacentToPill)
          div.backgroundColor = p.border.withAlphaComponent(isDarkAppearance ? 0.70 : 0.90)
        }
      }
      return
    }

    suggestionsStack.isHidden = true
    hideSuggestionDividers()
    let showBackToWords = canShowSuggestions && activeOverlay == .none && toolbarManuallyExpanded
    updateToolbarButtonStyles(collapsePanels: false, showBackToSuggestions: showBackToWords)

    // Surface one-tap OTP code or iOS clipboard quick-paste capsule when not mid-word (never in password fields).
    if !showBackToWords, config.quickPasteBar, !fieldPolicy.isSensitive, !isTypingInInlinePrompt, let otp = quickPasteOtpCode, (hasFreshPaste || isOtpField) {
      languageButton.isHidden = true
      quickPasteButton.isHidden = false
      quickPasteButton.setImage(
        UIImage(systemName: "key.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold)),
        for: .normal
      )
      quickPasteButton.setTitle("OTP · \(otp)", for: .normal)
      quickPasteButton.setTitleColor(p.accentBg, for: .normal)
      quickPasteButton.tintColor = p.accentBg
      quickPasteButton.normalBg = p.selectionBg
      quickPasteButton.pressedBg = p.accentBg.withAlphaComponent(0.28)
      quickPasteButton.layer.borderWidth = hairline
      quickPasteButton.layer.borderColor = p.accentBg.withAlphaComponent(0.42).cgColor
      return
    }
    if !showBackToWords, config.quickPasteBar, !fieldPolicy.isSensitive, !isTypingInInlinePrompt, hasFreshPaste, let clip = quickPasteText, !clip.isEmpty {
      languageButton.isHidden = true
      quickPasteButton.isHidden = false
      let preview = String(clip.replacingOccurrences(of: "\n", with: " ").prefix(20))
      let suffix = clip.count > 20 ? "…" : ""
      quickPasteButton.setImage(
        UIImage(systemName: "doc.on.clipboard", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .medium)),
        for: .normal
      )
      quickPasteButton.setTitle(preview + suffix, for: .normal)
      quickPasteButton.setTitleColor(p.textPrimary, for: .normal)
      quickPasteButton.tintColor = p.textSecondary
      quickPasteButton.normalBg = p.modifierBg.withAlphaComponent(isDarkAppearance ? 0.58 : 0.45)
      quickPasteButton.pressedBg = p.modifierPressedBg
      quickPasteButton.layer.borderWidth = hairline
      quickPasteButton.layer.borderColor = p.border.withAlphaComponent(isDarkAppearance ? 0.65 : 0.80).cgColor
      return
    }

    quickPasteButton.isHidden = true
    languageButton.isHidden = isTypingInInlinePrompt
    UIView.performWithoutAnimation {
      languageButton.setAttributedTitle(styledLanguageBadgeTitle(language: activeLanguage, palette: p), for: .normal)
      languageButton.layoutIfNeeded()
    }
    languageButton.accessibilityLabel = activeLanguage == "nl" ? "Switch to English" : "Switch to Dutch"
  }

  private func handleSuggestionTapped(at index: Int) {
    guard currentSuggestions.indices.contains(index) else { return }
    let suggestion = currentSuggestions[index]
    let word = currentSuggestionWord
    let isKeepEscape = (currentKeepEscapeIndex == index)
    let proxy = textDocumentProxy
    guard !isTypingInInlinePrompt, proxy.selectedText?.isEmpty != false else {
      clearSuggestions()
      return
    }
    let before = proxy.documentContextBeforeInput ?? ""
    if !word.isEmpty && KeyboardPredictionEngine.extractTrailingWord(from: before) != word {
      clearSuggestions()
      return
    }
    cancelSuggestionWork()
    lastAutoCorrection = nil
    ownEditTimestamp = CACurrentMediaTime()
    let updatedBefore: String
    if isKeepEscape && !word.isEmpty {
      rejectedAutoCorrections.insert(word.lowercased())
      if !fieldPolicy.isSensitive && fieldPolicy.allowSuggestions {
        predictionEngine.recordRejectedAutoCorrection(word)
        persistPredictionsIfNeeded(force: true)
      }
      let sentenceStart = KeyboardPredictionEngine.isSentenceStartContext(String(before.dropLast(word.count)))
      cachedAutoCorrect = (word: word, language: activeLanguage, sentenceStart: sentenceStart, decision: .unchanged)
      proxy.insertText(" ")
      updatedBefore = before + " "
    } else if word.isEmpty {
      let needsLeading = !before.isEmpty && before.last?.isWhitespace == false && before.last?.isNewline == false
      let payload = (needsLeading ? " " : "") + suggestion + " "
      proxy.insertText(payload)
      recordCommittedWordIfAllowed(suggestion, beforeWordContext: before)
      updatedBefore = before + payload
    } else {
      let prefixBeforeWord = String(before.dropLast(word.count))
      for _ in 0..<word.count { proxy.deleteBackward() }
      proxy.insertText(suggestion + " ")
      recordCommittedWordIfAllowed(suggestion, beforeWordContext: prefixBeforeWord)
      updatedBefore = prefixBeforeWord + suggestion + " "
    }
    triggerHaptic()
    if config.autoCapitalization {
      applyAutoCapitalizationIfNeeded(before: updatedBefore)
    }
    let nextWords = predictionEngine.predictNextWords(for: updatedBefore, preferredLanguage: activeLanguage)
    currentSuggestionWord = ""
    currentKeepEscapeIndex = nil
    cachedAutoCorrect = nil
    currentSuggestions = nextWords
    updateTopBarLeftContent()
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
      toolbarManuallyExpanded = false
      quickAiCustomMode = false
      emojiSearchActive = false
      threadPickerMode = .none
    } else {
      activeOverlay = panel
      toolbarManuallyExpanded = false
      quickAiCustomMode = false
      emojiSearchActive = false
      threadPickerMode = .none
      if panel == .emoji {
        ensureEmojiCatalogLoaded()
        recentEmojis = store.loadRecentEmojis()
        emojiSkinTones = store.loadEmojiSkinTones()
        if emojiCategoryIndex == 0 && recentEmojis.isEmpty {
          emojiCategoryIndex = 1
        }
        gifStatusBanner = nil
        if emojiPanelTab == .gif && gifResults.isEmpty && !gifBusy {
          runGifSearch(query: emojiSearchQuery, force: false)
        }
      } else if panel == .clipboard {
        clipboardEntries = store.captureSystemClipboardIfNeeded(
          hasFullAccess: hasFullAccess,
          enabled: config.clipboardCaptureEnabled
        )
        clipboardSyncConfig = store.loadClipboardSyncConfig()
        clipboardSyncStatus = nil
        if hasFullAccess, let sync = clipboardSyncConfig, sync.enabled {
          triggerClipboardSync(
            pushEntries: KeyboardClipboardRules.clipsToShare(
              clipboardEntries, autoShare: sync.autoShare),
            removeIds: []
          )
        }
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
    rebuildKeyLayer(force: false)
    updateReturnKeyAppearance(force: true)
    rebuildOverlay()
    updateTopBarLeftContent()
    scheduleSuggestionsRefresh(immediate: true)
  }

  private func currentFieldText() -> String {
    guard fieldPolicy.allowQuickAiContext else { return "" }
    let before = textDocumentProxy.documentContextBeforeInput ?? ""
    let after = textDocumentProxy.documentContextAfterInput ?? ""
    return (before + after).trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private func rebuildOverlay() {
    stopEmojiBackspaceRepeat()
    dismissEmojiSkinTonePopup()
    emojiCollectionView = nil
    emojiSectionLabel = nil
    overlayContainer.subviews.forEach { $0.removeFromSuperview() }
    updateHeights()
    guard activeOverlay != .none else { return }

    switch activeOverlay {
    case .none:
      break
    case .emoji:
      buildEmojiOverlay()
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

  private func triggerClipboardSync(
    pushEntries: [KeyboardClipboardEntry],
    removeIds: [String],
    successBanner: String? = nil
  ) {
    guard hasFullAccess, let sync = store.loadClipboardSyncConfig(), sync.enabled else { return }
    clipboardSyncConfig = sync
    clipboardSyncBusy = true
    if activeOverlay == .clipboard { rebuildOverlay() }
    store.syncClipboardWithVault(pushEntries: pushEntries, removeIds: removeIds) { [weak self] result in
      DispatchQueue.main.async {
        guard let self else { return }
        self.clipboardSyncBusy = false
        self.clipboardSyncConfig = self.store.loadClipboardSyncConfig()
        switch result {
        case .success(let updated):
          self.clipboardEntries = updated
          self.clipboardSyncStatus = successBanner
          self.refreshPasteboardQuickSuggestion()
          self.updateTopBarLeftContent()
        case .failure(let error):
          self.clipboardSyncStatus = error.localizedDescription
        }
        if self.activeOverlay == .clipboard {
          self.rebuildOverlay()
        }
      }
    }
  }

  private func buildClipboardOverlay() {
    let p = palette
    let sync = clipboardSyncConfig ?? store.loadClipboardSyncConfig()
    let syncEnabled = sync?.enabled == true
    let title = syncEnabled && !(sync?.runtimeName.isEmpty ?? true)
      ? "Clipboard · \(sync!.runtimeName)"
      : "Clipboard history"
    let trailing: UIView
    if !hasFullAccess {
      trailing = UIView()
    } else if syncEnabled {
      trailing = makePillButton(
        title: clipboardSyncBusy ? "Syncing…" : "Sync",
        highlighted: clipboardSyncBusy
      ) { [weak self] in
        guard let self, !self.clipboardSyncBusy else { return }
        self.triggerHaptic()
        self.triggerClipboardSync(pushEntries: [], removeIds: [], successBanner: "Synced")
      }
    } else {
      trailing = makePillButton(title: "Share…", highlighted: false) { [weak self] in
        self?.openHostURL("dovo://settings/keyboard")
      }
    }
    let header = makeOverlayHeader(title: title, trailing: hasFullAccess ? trailing : nil)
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

    if let status = clipboardSyncStatus, !status.isEmpty {
      let statusLbl = UILabel()
      statusLbl.text = status
      statusLbl.font = .systemFont(ofSize: 11, weight: .medium)
      statusLbl.textColor = status == "Synced" || status.hasPrefix("Shared") ? p.accentBg : p.textMuted
      statusLbl.numberOfLines = 1
      stack.addArrangedSubview(statusLbl)
    }

    if clipboardEntries.isEmpty {
      stack.addArrangedSubview(makeEmptyNotice("No clipboard items yet. Copy text in any app or on a paired computer."))
    } else {
      for entry in clipboardEntries.prefix(30) {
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
            let wasSynced = entry.source == "synced"
            self.clipboardEntries = self.store.deleteClipboardEntry(id: entry.id)
            if wasSynced && syncEnabled {
              self.triggerClipboardSync(pushEntries: [], removeIds: [entry.id])
            } else {
              self.rebuildOverlay()
            }
          },
          for: .touchUpInside
        )

        card.addSubview(textBtn)
        card.addSubview(pinBtn)
        card.addSubview(delBtn)

        var constraints: [NSLayoutConstraint] = [
          card.heightAnchor.constraint(greaterThanOrEqualToConstant: 36),
          textBtn.topAnchor.constraint(equalTo: card.topAnchor, constant: 4),
          textBtn.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -4),
          textBtn.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),

          pinBtn.centerYAnchor.constraint(equalTo: card.centerYAnchor),
          pinBtn.trailingAnchor.constraint(equalTo: delBtn.leadingAnchor, constant: -2),
          pinBtn.widthAnchor.constraint(equalToConstant: 26),
          pinBtn.heightAnchor.constraint(equalToConstant: 28),

          delBtn.centerYAnchor.constraint(equalTo: card.centerYAnchor),
          delBtn.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -6),
          delBtn.widthAnchor.constraint(equalToConstant: 26),
          delBtn.heightAnchor.constraint(equalToConstant: 28),
        ]

        if syncEnabled && entry.source != "synced" {
          let shareBtn = UIButton(type: .system)
          shareBtn.setImage(
            UIImage(
              systemName: "arrow.up.circle",
              withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .medium)
            ),
            for: .normal
          )
          shareBtn.accessibilityLabel = "Share clip to paired computers"
          shareBtn.tintColor = p.accentBg
          shareBtn.translatesAutoresizingMaskIntoConstraints = false
          shareBtn.addAction(
            UIAction { [weak self] _ in
              guard let self else { return }
              self.triggerHaptic()
              self.triggerClipboardSync(
                pushEntries: [entry],
                removeIds: [],
                successBanner: "Shared to \(sync?.runtimeName ?? "devices")"
              )
            },
            for: .touchUpInside
          )
          card.addSubview(shareBtn)
          constraints.append(contentsOf: [
            shareBtn.centerYAnchor.constraint(equalTo: card.centerYAnchor),
            shareBtn.trailingAnchor.constraint(equalTo: pinBtn.leadingAnchor, constant: -2),
            shareBtn.widthAnchor.constraint(equalToConstant: 26),
            shareBtn.heightAnchor.constraint(equalToConstant: 28),
            textBtn.trailingAnchor.constraint(equalTo: shareBtn.leadingAnchor, constant: -4),
          ])
        } else {
          constraints.append(textBtn.trailingAnchor.constraint(equalTo: pinBtn.leadingAnchor, constant: -4))
        }

        NSLayoutConstraint.activate(constraints)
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
      if let link = quickAiHandoff {
        stack.addArrangedSubview(
          makeEmptyNotice(err, buttonTitle: "Continue in Dovo Studio") { [weak self] in
            self?.openHostURL(link)
          })
      } else {
        stack.addArrangedSubview(makeEmptyNotice(err))
      }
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
      makePillButton(title: "Query repo", highlighted: false) { [weak self] in
        self?.runQuickAiRepoQuery()
      }
    )
    row3.addArrangedSubview(
      makePillButton(title: "Start fix", highlighted: false) { [weak self] in
        self?.startFixFromContext()
      }
    )

    let row4 = makeRowStack(spacing: 6)
    row4.distribution = .fillEqually
    row4.addArrangedSubview(
      makePillButton(title: "Ask custom…", highlighted: true) { [weak self] in
        self?.quickAiCustomMode = true
        self?.rebuildOverlay()
      }
    )
    stack.addArrangedSubview(row1)
    stack.addArrangedSubview(row2)
    stack.addArrangedSubview(row3)
    stack.addArrangedSubview(row4)
    embedScrollList(header: header, contentStack: stack)
  }

  private func runQuickAiRepoQuery() {
    let field = currentFieldText()
    let contextText = field.isEmpty ? (UIPasteboard.general.string ?? "") : field
    let trimmed = contextText.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      quickAiHandoff = nil
      quickAiError = "Type or copy an error or code snippet first to query your repo."
      rebuildOverlay()
      return
    }
    let projectName = selectedProject()?.name
    guard let machine = selectedMachine(), machine.online else {
      quickAiHandoff = nil
      quickAiError = "No paired computer is online."
      rebuildOverlay()
      return
    }
    quickAiHandoff = KeyboardHandoff.repoQuery(
      context: trimmed, projectName: projectName, machineId: machine.id)
    guard machine.route.isDirect else {
      quickAiError = connectOnlyMessage(for: machine)
      rebuildOverlay()
      return
    }
    quickAiBusy = true
    quickAiError = nil
    quickAiResult = nil
    rebuildOverlay()

    let client = store.client(for: machine)
    Task { [weak self] in
      let result: Result<String, Error>
      do {
        result = .success(
          try await client.queryRepo(
            question: "Find the relevant files and explain the root cause.",
            context: trimmed,
            projectName: projectName))
      } catch {
        result = .failure(error)
      }
      guard let self else { return }
      self.quickAiBusy = false
      switch result {
      case .success(let answer):
        self.quickAiHandoff = nil
        self.quickAiResult = answer
      case .failure(let error):
        self.quickAiError = error.localizedDescription
      }
      self.rebuildOverlay()
    }
  }

  private func startFixFromContext() {
    let field = currentFieldText()
    let contextText = field.isEmpty ? (UIPasteboard.general.string ?? "") : field
    let trimmed = contextText.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      quickAiHandoff = nil
      quickAiError = "Type or copy an error or issue first to start a fix."
      rebuildOverlay()
      return
    }
    threadPromptText = KeyboardRuntimeClient.fixPrompt(
      from: trimmed, projectName: selectedProject()?.name)
    threadStatusMessage = nil
    threadHandoff = nil
    activeOverlay = .quickThread
    rebuildOverlay()
  }

  private func runQuickAiTransform(_ instruction: String) {
    let field = currentFieldText()
    let contextText = field.isEmpty ? (UIPasteboard.general.string ?? "") : field
    guard !contextText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      quickAiHandoff = nil
      quickAiError = "Type or copy text first, or tap Ask custom."
      rebuildOverlay()
      return
    }
    runQuickAiPrompt(instruction, context: contextText)
  }

  private func runQuickAiPrompt(_ question: String, context: String? = nil) {
    guard let machine = selectedMachine(), machine.online else {
      quickAiHandoff = nil
      quickAiError = "No paired computer is online."
      rebuildOverlay()
      return
    }
    quickAiHandoff = KeyboardHandoff.quickAi(
      question: question, context: context, machineId: machine.id)
    guard machine.route.isDirect else {
      quickAiError = connectOnlyMessage(for: machine)
      rebuildOverlay()
      return
    }
    quickAiBusy = true
    quickAiError = nil
    quickAiResult = nil
    rebuildOverlay()

    let client = store.client(for: machine)
    Task { [weak self] in
      let result: Result<String, Error>
      do {
        result = .success(try await client.runQuickAI(question: question, context: context))
      } catch {
        result = .failure(error)
      }
      guard let self else { return }
      self.quickAiBusy = false
      switch result {
      case .success(let answer):
        self.quickAiHandoff = nil
        self.quickAiResult = answer
      case .failure(let error):
        self.quickAiError = error.localizedDescription
      }
      self.rebuildOverlay()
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
      if let link = threadHandoff {
        stack.addArrangedSubview(
          makePillButton(title: "Continue in Dovo Studio", highlighted: true) { [weak self] in
            self?.openHostURL(link)
          })
      }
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

  /// The extension sends plain HTTP(S) and has no Dovo Connect tunnel.
  private func connectOnlyMessage(for machine: KeyboardMachineItem) -> String {
    "\(machine.name) uses Dovo Connect. Continue in Dovo Studio, or allow local network access in its computer settings."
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
    threadHandoff = nil
    guard machine.route.isDirect else {
      threadStatusMessage = connectOnlyMessage(for: machine)
      threadHandoff = KeyboardHandoff.thread(prompt: threadPromptText)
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

    let attempt = KeyboardThreadAttempt.continuing(
      pendingThreadAttempt,
      machineId: machine.id,
      project: project,
      model: model,
      reasoning: selectedReasoning,
      prompt: prompt,
      attachment: attachment,
      createdAt: store.nowIso()
    )
    pendingThreadAttempt = attempt
    let client = store.client(for: machine)
    Task { [weak self] in
      let result: Result<String, Error>
      do {
        result = .success(try await client.startQuickThread(attempt))
      } catch {
        result = .failure(error)
      }
      guard let self else { return }
      self.threadBusy = false
      switch result {
      case .success(let taskId):
        self.pendingThreadAttempt = nil
        self.threadCreatedId = taskId
        self.threadCreatedMachineId = machine.id
        if self.threadPromptText == draft && self.threadAttachment == attachment {
          self.threadPromptText = ""
          self.threadAttachment = nil
        }
        self.threadStatusMessage = "Started on \(machine.name). Tap Open ↗ to view."
      case .failure(let error):
        self.threadStatusMessage = error.localizedDescription
        // Only a draft that no computer received may continue elsewhere.
        if error is KeyboardRuntimeRoute.Failure {
          self.threadHandoff = KeyboardHandoff.thread(prompt: draft)
        }
      }
      self.rebuildOverlay()
    }
  }

  // MARK: - Full-Fledged Emoji Keyboard & GIF Search Overlay

  private static let fallbackEmojiCategories: [BundledEmojiCategory] = [
    BundledEmojiCategory(id: "recent", icon: "clock", title: "Frequently Used", items: []),
    BundledEmojiCategory(
      id: "smileys",
      icon: "face.smiling",
      title: "Smileys & People",
      items: [
        BundledEmojiItem(emoji: "😀", keywords: "grin smile happy blij lach", toneTemplate: nil),
        BundledEmojiItem(emoji: "😂", keywords: "joy laugh lol haha lachen", toneTemplate: nil),
        BundledEmojiItem(emoji: "❤️", keywords: "heart love rood hart liefde", toneTemplate: nil),
        BundledEmojiItem(emoji: "👍", keywords: "thumbs up ok duim", toneTemplate: "👍\u{0001}"),
        BundledEmojiItem(emoji: "🙏", keywords: "please thanks dank bedankt", toneTemplate: "🙏\u{0001}"),
        BundledEmojiItem(emoji: "🔥", keywords: "fire hot vuur", toneTemplate: nil),
        BundledEmojiItem(emoji: "🚀", keywords: "rocket ship launch raket", toneTemplate: nil),
      ]
    ),
  ]

  private func ensureEmojiCatalogLoaded() {
    guard emojiCatalog.isEmpty else { return }
    let loaded = store.loadBundledEmojiCatalog()
    emojiCatalog = loaded.count > 1 ? loaded : Self.fallbackEmojiCategories
  }

  private func displayEmoji(for item: BundledEmojiItem) -> String {
    if let saved = emojiSkinTones[item.emoji], !saved.isEmpty {
      return saved
    }
    return item.emoji
  }

  private func computeDisplayedEmojis() -> (title: String, items: [BundledEmojiItem]) {
    ensureEmojiCatalogLoaded()
    let trimmed = emojiSearchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if !trimmed.isEmpty {
      let terms = trimmed.split(separator: " ").map(String.init)
      var matches: [BundledEmojiItem] = []
      matches.reserveCapacity(64)
      for cat in emojiCatalog.dropFirst() {
        for item in cat.items {
          let hay = "\(item.emoji) \(item.keywords)"
          if terms.allSatisfy({ hay.contains($0) }) {
            matches.append(item)
            if matches.count >= 240 { break }
          }
        }
        if matches.count >= 240 { break }
      }
      return ("Search results (\(matches.count))", matches)
    }
    if emojiCategoryIndex == 0 {
      let items = recentEmojis.map { ch in
        BundledEmojiItem(emoji: ch, keywords: "", toneTemplate: nil)
      }
      return ("Frequently Used", items)
    }
    let idx = emojiCatalog.indices.contains(emojiCategoryIndex) ? emojiCategoryIndex : 1
    let cat = emojiCatalog[idx]
    return (cat.title, cat.items)
  }

  private func reloadEmojiCollection(scrollToTop: Bool) {
    let result = computeDisplayedEmojis()
    emojiDisplayedItems = result.items
    emojiSectionLabel?.text = result.title
    if let cv = emojiCollectionView {
      cv.reloadData()
      if scrollToTop {
        cv.setContentOffset(.zero, animated: false)
      }
      if let empty = cv.backgroundView as? UILabel {
        if result.items.isEmpty {
          let q = emojiSearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
          empty.text = q.isEmpty
            ? "Your recently used emojis will appear here."
            : "No emoji matching “\(q)”."
          empty.isHidden = false
        } else {
          empty.isHidden = true
        }
      }
    }
  }

  private func handleEmojiSearchChanged() {
    if let lbl = emojiSearchLabel {
      let placeholder = emojiPanelTab == .gif ? "Search GIFs…" : "Search emoji…"
      if emojiSearchQuery.isEmpty {
        lbl.text = emojiSearchActive ? "▎" : placeholder
        lbl.textColor = emojiSearchActive ? palette.accentBg : palette.textMuted
      } else {
        lbl.text = emojiSearchActive ? "\(emojiSearchQuery)▎" : emojiSearchQuery
        lbl.textColor = palette.textPrimary
      }
    }
    if emojiPanelTab == .emoji {
      if emojiCollectionView != nil {
        reloadEmojiCollection(scrollToTop: true)
      } else {
        rebuildOverlay()
      }
    } else {
      gifSearchDebounceWorkItem?.cancel()
      let q = emojiSearchQuery
      let work = DispatchWorkItem { [weak self] in
        self?.runGifSearch(query: q, force: false)
      }
      gifSearchDebounceWorkItem = work
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.30, execute: work)
    }
  }

  private func runGifSearch(query: String, force: Bool) {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    let apiKey = store.resolvedGifApiKey(provider: config.gifProvider, userKey: config.gifApiKey)
    guard hasFullAccess, !apiKey.isEmpty else {
      gifBusy = false
      gifResults = []
      gifError = nil
      if activeOverlay == .emoji && emojiPanelTab == .gif {
        rebuildOverlay()
      }
      return
    }
    if !force && gifLastLoadedQuery == trimmed && !gifResults.isEmpty {
      return
    }
    gifSearchGeneration &+= 1
    let gen = gifSearchGeneration
    gifBusy = true
    gifError = nil
    gifLastLoadedQuery = trimmed
    if activeOverlay == .emoji && emojiPanelTab == .gif {
      rebuildOverlay()
    }
    store.searchGifs(provider: config.gifProvider, apiKey: apiKey, query: trimmed, locale: activeLanguage) { [weak self] result in
      DispatchQueue.main.async {
        guard let self, self.gifSearchGeneration == gen else { return }
        self.gifBusy = false
        switch result {
        case .success(let items):
          self.gifResults = items
          self.gifError = items.isEmpty ? "No GIFs found for “\(trimmed)”." : nil
        case .failure(let error):
          self.gifResults = []
          self.gifError = error.localizedDescription
        }
        if self.activeOverlay == .emoji && self.emojiPanelTab == .gif {
          self.rebuildOverlay()
        }
      }
    }
  }

  private func insertEmojiFromPicker(_ emoji: String) {
    dismissEmojiSkinTonePopup()
    triggerHaptic()
    ownEditTimestamp = CACurrentMediaTime()
    textDocumentProxy.insertText(emoji)
    recentEmojis = store.recordRecentEmoji(emoji)
  }

  private func dismissEmojiSkinTonePopup() {
    emojiSkinTonePopup?.removeFromSuperview()
    emojiSkinTonePopup = nil
  }

  private func stopEmojiBackspaceRepeat() {
    emojiBackspaceTimer?.invalidate()
    emojiBackspaceTimer = nil
  }

  private func startEmojiBackspaceRepeat() {
    stopEmojiBackspaceRepeat()
    triggerHaptic()
    deleteBackwardChar()
    emojiBackspaceTimer = Timer.scheduledTimer(withTimeInterval: 0.34, repeats: false) { [weak self] _ in
      guard let self else { return }
      self.emojiBackspaceTimer = Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { [weak self] _ in
        self?.deleteBackwardChar()
      }
    }
  }

  @objc private func handleEmojiGridLongPress(_ gesture: UILongPressGestureRecognizer) {
    guard gesture.state == .began, let cv = emojiCollectionView else { return }
    let point = gesture.location(in: cv)
    guard let indexPath = cv.indexPathForItem(at: point),
      emojiDisplayedItems.indices.contains(indexPath.item)
    else { return }
    let item = emojiDisplayedItems[indexPath.item]
    let variants = item.variants()
    guard variants.count > 1 else { return }

    dismissEmojiSkinTonePopup()
    triggerHaptic()

    let p = palette
    let popup = UIView()
    popup.backgroundColor = p.surfaceElevated
    popup.layer.cornerRadius = 12
    popup.layer.cornerCurve = .continuous
    popup.layer.borderWidth = 1
    popup.layer.borderColor = p.accentBg.withAlphaComponent(0.55).cgColor
    popup.layer.shadowColor = UIColor.black.cgColor
    popup.layer.shadowOpacity = 0.28
    popup.layer.shadowRadius = 10
    popup.layer.shadowOffset = CGSize(width: 0, height: 3)
    popup.translatesAutoresizingMaskIntoConstraints = false

    let row = makeRowStack(spacing: 2)
    row.distribution = .fillEqually
    let selectedVariant = displayEmoji(for: item)
    for variant in variants {
      let btn = UIButton(type: .system)
      btn.setTitle(variant, for: .normal)
      btn.titleLabel?.font = .systemFont(ofSize: 27)
      btn.backgroundColor = variant == selectedVariant ? p.selectionBg : .clear
      btn.layer.cornerRadius = 8
      btn.layer.cornerCurve = .continuous
      btn.translatesAutoresizingMaskIntoConstraints = false
      btn.widthAnchor.constraint(equalToConstant: 40).isActive = true
      btn.heightAnchor.constraint(equalToConstant: 40).isActive = true
      btn.addAction(
        UIAction { [weak self] _ in
          guard let self else { return }
          self.emojiSkinTones = self.store.saveEmojiSkinTone(base: item.emoji, variant: variant)
          self.insertEmojiFromPicker(variant)
          self.emojiCollectionView?.reloadItems(at: [indexPath])
        },
        for: .touchUpInside
      )
      row.addArrangedSubview(btn)
    }
    popup.addSubview(row)
    NSLayoutConstraint.activate([
      row.topAnchor.constraint(equalTo: popup.topAnchor, constant: 4),
      row.bottomAnchor.constraint(equalTo: popup.bottomAnchor, constant: -4),
      row.leadingAnchor.constraint(equalTo: popup.leadingAnchor, constant: 6),
      row.trailingAnchor.constraint(equalTo: popup.trailingAnchor, constant: -6),
    ])

    overlayContainer.addSubview(popup)
    let cellFrame = cv.cellForItem(at: indexPath)?.convert(cv.cellForItem(at: indexPath)?.bounds ?? .zero, to: overlayContainer) ?? .zero
    let popupWidth: CGFloat = CGFloat(variants.count) * 42 + 12
    let minX: CGFloat = 6
    let maxX = max(minX, overlayContainer.bounds.width - popupWidth - 6)
    let idealX = min(maxX, max(minX, cellFrame.midX - popupWidth / 2))
    let idealY = max(4, cellFrame.minY - 52)
    NSLayoutConstraint.activate([
      popup.leadingAnchor.constraint(equalTo: overlayContainer.leadingAnchor, constant: idealX),
      popup.topAnchor.constraint(equalTo: overlayContainer.topAnchor, constant: idealY),
    ])
    emojiSkinTonePopup = popup
  }

  private func handleGifCopyTapped(_ item: KeyboardSharedStore.KeyboardGifItem) {
    triggerHaptic()
    guard hasFullAccess else {
      gifStatusBanner = "Allow Full Access in iOS Settings to insert GIF images."
      rebuildOverlay()
      return
    }
    store.reportKlipyShare(
      provider: config.gifProvider,
      userKey: config.gifApiKey,
      slug: item.slug,
      query: emojiSearchQuery
    )
    gifStatusBanner = "Loading GIF image…"
    rebuildOverlay()
    store.fetchGifData(urlString: item.gifUrl, fallbackUrlString: item.fallbackGifUrl) { [weak self] data in
      DispatchQueue.main.async {
        guard let self else { return }
        if let data, !data.isEmpty {
          UIPasteboard.general.setItems([[UTType.gif.identifier: data]], options: [:])
          self.lastSeenPasteboardChangeCount = UIPasteboard.general.changeCount
          self.dismissedPasteboardChangeCount = self.lastSeenPasteboardChangeCount
          self.store.stagePendingGifForHostApp(data: data, title: item.title)
          self.gifStatusBanner = "Copied GIF image. Tap Paste to insert."
        } else {
          self.gifStatusBanner = "Could not load GIF image. Long-press to insert link."
        }
        if self.activeOverlay == .emoji && self.emojiPanelTab == .gif {
          self.rebuildOverlay()
        }
      }
    }
  }

  @objc private func handleGifCardLongPress(_ gesture: UILongPressGestureRecognizer) {
    guard gesture.state == .began, let gifGesture = gesture as? GifCardLongPressRecognizer else { return }
    handleGifInsertUrlTapped(gifGesture.item)
  }

  private func handleGifInsertUrlTapped(_ item: KeyboardSharedStore.KeyboardGifItem) {
    triggerHaptic()
    store.reportKlipyShare(
      provider: config.gifProvider,
      userKey: config.gifApiKey,
      slug: item.slug,
      query: emojiSearchQuery
    )
    ownEditTimestamp = CACurrentMediaTime()
    textDocumentProxy.insertText(item.gifUrl)
    gifStatusBanner = "Inserted GIF link"
    rebuildOverlay()
  }

  private func buildEmojiOverlay() {
    ensureEmojiCatalogLoaded()
    let p = palette
    let header = UIView()
    header.translatesAutoresizingMaskIntoConstraints = false
    header.heightAnchor.constraint(equalToConstant: 36).isActive = true

    let headerRow = makeRowStack(spacing: 6)
    headerRow.alignment = .center
    header.addSubview(headerRow)
    NSLayoutConstraint.activate([
      headerRow.topAnchor.constraint(equalTo: header.topAnchor, constant: 2),
      headerRow.bottomAnchor.constraint(equalTo: header.bottomAnchor, constant: -2),
      headerRow.leadingAnchor.constraint(equalTo: header.leadingAnchor, constant: 8),
      headerRow.trailingAnchor.constraint(equalTo: header.trailingAnchor, constant: -8),
    ])

    let makeTabBtn: (String, EmojiPanelTab) -> UIButton = { [weak self] title, tab in
      let active = self?.emojiPanelTab == tab
      let btn = UIButton(type: .system)
      btn.setTitle(title, for: .normal)
      btn.titleLabel?.font = .systemFont(ofSize: 12, weight: .semibold)
      btn.setTitleColor(active ? p.onAccent : p.textSecondary, for: .normal)
      btn.backgroundColor = active ? p.accentBg : p.surfaceElevated
      btn.layer.cornerRadius = 8
      btn.layer.cornerCurve = .continuous
      btn.layer.borderWidth = active ? 0 : 1
      btn.layer.borderColor = p.border.cgColor
      btn.contentEdgeInsets = UIEdgeInsets(top: 4, left: 9, bottom: 4, right: 9)
      btn.setContentHuggingPriority(.required, for: .horizontal)
      btn.setContentCompressionResistancePriority(.required, for: .horizontal)
      btn.addAction(
        UIAction { [weak self] _ in
          guard let self else { return }
          self.triggerHaptic()
          self.emojiPanelTab = tab
          self.gifStatusBanner = nil
          if tab == .gif {
            self.runGifSearch(query: self.emojiSearchQuery, force: false)
          }
          self.updateReturnKeyAppearance(force: true)
          self.rebuildOverlay()
        },
        for: .touchUpInside
      )
      return btn
    }
    headerRow.addArrangedSubview(makeTabBtn("Emoji", .emoji))
    headerRow.addArrangedSubview(makeTabBtn("GIF", .gif))

    // Tappable search box: activates QWERTY underneath for fast EN/NL emoji or GIF search.
    let searchBox = UIControl()
    searchBox.backgroundColor = p.surfaceElevated
    searchBox.layer.cornerRadius = 8
    searchBox.layer.cornerCurve = .continuous
    searchBox.layer.borderWidth = emojiSearchActive ? 1.5 : 1
    searchBox.layer.borderColor = (emojiSearchActive ? p.accentBg : p.border).cgColor
    searchBox.translatesAutoresizingMaskIntoConstraints = false
    searchBox.heightAnchor.constraint(equalToConstant: 28).isActive = true
    searchBox.setContentHuggingPriority(.defaultLow, for: .horizontal)
    searchBox.addAction(
      UIAction { [weak self] _ in
        guard let self else { return }
        self.triggerHaptic()
        self.emojiSearchActive.toggle()
        self.rebuildOverlay()
      },
      for: .touchUpInside
    )

    let searchIcon = UIImageView(
      image: UIImage(
        systemName: "magnifyingglass",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold)
      )
    )
    searchIcon.tintColor = emojiSearchActive ? p.accentBg : p.textMuted
    searchIcon.translatesAutoresizingMaskIntoConstraints = false
    searchIcon.isUserInteractionEnabled = false

    let searchLbl = UILabel()
    searchLbl.font = .systemFont(ofSize: 12, weight: .regular)
    searchLbl.lineBreakMode = .byTruncatingHead
    searchLbl.translatesAutoresizingMaskIntoConstraints = false
    searchLbl.isUserInteractionEnabled = false
    let placeholder = emojiPanelTab == .gif ? "Search GIFs…" : "Search emoji…"
    if emojiSearchQuery.isEmpty {
      searchLbl.text = emojiSearchActive ? "▎" : placeholder
      searchLbl.textColor = emojiSearchActive ? p.accentBg : p.textMuted
    } else {
      searchLbl.text = emojiSearchActive ? "\(emojiSearchQuery)▎" : emojiSearchQuery
      searchLbl.textColor = p.textPrimary
    }
    emojiSearchLabel = searchLbl

    searchBox.addSubview(searchIcon)
    searchBox.addSubview(searchLbl)

    NSLayoutConstraint.activate([
      searchIcon.leadingAnchor.constraint(equalTo: searchBox.leadingAnchor, constant: 7),
      searchIcon.centerYAnchor.constraint(equalTo: searchBox.centerYAnchor),
      searchIcon.widthAnchor.constraint(equalToConstant: 13),
      searchLbl.leadingAnchor.constraint(equalTo: searchIcon.trailingAnchor, constant: 4),
      searchLbl.centerYAnchor.constraint(equalTo: searchBox.centerYAnchor),
    ])

    if !emojiSearchQuery.isEmpty {
      let clearBtn = UIButton(type: .system)
      clearBtn.setImage(
        UIImage(systemName: "xmark.circle.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .medium)),
        for: .normal
      )
      clearBtn.tintColor = p.textMuted
      clearBtn.translatesAutoresizingMaskIntoConstraints = false
      clearBtn.addAction(
        UIAction { [weak self] _ in
          guard let self else { return }
          self.triggerHaptic()
          self.emojiSearchQuery = ""
          self.handleEmojiSearchChanged()
        },
        for: .touchUpInside
      )
      searchBox.addSubview(clearBtn)
      NSLayoutConstraint.activate([
        clearBtn.trailingAnchor.constraint(equalTo: searchBox.trailingAnchor, constant: -4),
        clearBtn.centerYAnchor.constraint(equalTo: searchBox.centerYAnchor),
        clearBtn.widthAnchor.constraint(equalToConstant: 20),
        clearBtn.heightAnchor.constraint(equalToConstant: 20),
        searchLbl.trailingAnchor.constraint(equalTo: clearBtn.leadingAnchor, constant: -2),
      ])
    } else {
      searchLbl.trailingAnchor.constraint(equalTo: searchBox.trailingAnchor, constant: -6).isActive = true
    }

    headerRow.addArrangedSubview(searchBox)

    let closeBtn = UIButton(type: .system)
    closeBtn.setImage(
      UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .semibold)),
      for: .normal
    )
    closeBtn.tintColor = p.textMuted
    closeBtn.accessibilityLabel = "Close"
    closeBtn.translatesAutoresizingMaskIntoConstraints = false
    closeBtn.widthAnchor.constraint(equalToConstant: 26).isActive = true
    closeBtn.heightAnchor.constraint(equalToConstant: 26).isActive = true
    closeBtn.addAction(
      UIAction { [weak self] _ in
        self?.toggleOverlay(.emoji)
      },
      for: .touchUpInside
    )
    headerRow.addArrangedSubview(closeBtn)

    if emojiPanelTab == .gif {
      let contentStack = UIStackView()
      buildGifTabContent(into: contentStack)
      embedScrollList(header: header, contentStack: contentStack)
      return
    }

    // Full-fledged virtualized Emoji picker inside overlayContainer.
    let sectionLbl = UILabel()
    sectionLbl.font = .systemFont(ofSize: 10.5, weight: .semibold)
    sectionLbl.textColor = p.textMuted
    sectionLbl.translatesAutoresizingMaskIntoConstraints = false
    emojiSectionLabel = sectionLbl

    let layout = UICollectionViewFlowLayout()
    layout.minimumInteritemSpacing = 2
    layout.minimumLineSpacing = 2
    layout.sectionInset = UIEdgeInsets(top: 2, left: 6, bottom: 4, right: 6)
    layout.scrollDirection = emojiSearchActive ? .horizontal : .vertical

    let cv = UICollectionView(frame: .zero, collectionViewLayout: layout)
    cv.backgroundColor = .clear
    cv.showsVerticalScrollIndicator = !emojiSearchActive
    cv.showsHorizontalScrollIndicator = false
    cv.alwaysBounceVertical = !emojiSearchActive
    cv.alwaysBounceHorizontal = emojiSearchActive
    cv.translatesAutoresizingMaskIntoConstraints = false
    cv.register(EmojiGridCell.self, forCellWithReuseIdentifier: EmojiGridCell.reuseId)
    cv.dataSource = self
    cv.delegate = self

    let emptyLabel = UILabel()
    emptyLabel.font = .systemFont(ofSize: 12, weight: .medium)
    emptyLabel.textColor = p.textMuted
    emptyLabel.textAlignment = .center
    emptyLabel.numberOfLines = 2
    emptyLabel.isHidden = true
    cv.backgroundView = emptyLabel

    let longPress = UILongPressGestureRecognizer(target: self, action: #selector(handleEmojiGridLongPress(_:)))
    longPress.minimumPressDuration = 0.28
    cv.addGestureRecognizer(longPress)
    emojiCollectionView = cv

    overlayContainer.addSubview(header)
    overlayContainer.addSubview(sectionLbl)
    overlayContainer.addSubview(cv)

    var constraints: [NSLayoutConstraint] = [
      header.topAnchor.constraint(equalTo: overlayContainer.topAnchor),
      header.leadingAnchor.constraint(equalTo: overlayContainer.leadingAnchor),
      header.trailingAnchor.constraint(equalTo: overlayContainer.trailingAnchor),

      sectionLbl.topAnchor.constraint(equalTo: header.bottomAnchor, constant: 1),
      sectionLbl.leadingAnchor.constraint(equalTo: overlayContainer.leadingAnchor, constant: 10),
      sectionLbl.trailingAnchor.constraint(equalTo: overlayContainer.trailingAnchor, constant: -10),
      sectionLbl.heightAnchor.constraint(equalToConstant: 14),

      cv.topAnchor.constraint(equalTo: sectionLbl.bottomAnchor, constant: 2),
      cv.leadingAnchor.constraint(equalTo: overlayContainer.leadingAnchor),
      cv.trailingAnchor.constraint(equalTo: overlayContainer.trailingAnchor),
    ]

    if !emojiSearchActive {
      // Native bottom dock: ABC | 9 Categories | Backspace (hold-to-repeat)
      let dock = UIView()
      dock.backgroundColor = p.surface
      dock.translatesAutoresizingMaskIntoConstraints = false
      overlayContainer.addSubview(dock)

      let dockRow = makeRowStack(spacing: 3)
      dockRow.alignment = .center
      dock.addSubview(dockRow)
      NSLayoutConstraint.activate([
        dockRow.topAnchor.constraint(equalTo: dock.topAnchor, constant: 3),
        dockRow.bottomAnchor.constraint(equalTo: dock.bottomAnchor, constant: -3),
        dockRow.leadingAnchor.constraint(equalTo: dock.leadingAnchor, constant: 6),
        dockRow.trailingAnchor.constraint(equalTo: dock.trailingAnchor, constant: -6),
      ])

      let abcBtn = UIButton(type: .system)
      abcBtn.setTitle("ABC", for: .normal)
      abcBtn.titleLabel?.font = .systemFont(ofSize: 12, weight: .semibold)
      abcBtn.setTitleColor(p.textPrimary, for: .normal)
      abcBtn.backgroundColor = p.modifierBg
      abcBtn.layer.cornerRadius = 7
      abcBtn.layer.cornerCurve = .continuous
      abcBtn.translatesAutoresizingMaskIntoConstraints = false
      abcBtn.widthAnchor.constraint(equalToConstant: 40).isActive = true
      abcBtn.heightAnchor.constraint(equalToConstant: 28).isActive = true
      abcBtn.addAction(
        UIAction { [weak self] _ in
          self?.toggleOverlay(.emoji)
        },
        for: .touchUpInside
      )
      dockRow.addArrangedSubview(abcBtn)

      let catStack = makeRowStack(spacing: 2)
      catStack.distribution = .fillEqually
      for (idx, cat) in emojiCatalog.enumerated() {
        let active = emojiSearchQuery.isEmpty && emojiCategoryIndex == idx
        let btn = UIButton(type: .system)
        btn.setImage(
          UIImage(systemName: cat.icon, withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .medium)),
          for: .normal
        )
        btn.accessibilityLabel = cat.title
        btn.tintColor = active ? p.accentBg : p.textMuted
        btn.backgroundColor = active ? p.selectionBg : .clear
        btn.layer.cornerRadius = 7
        btn.layer.cornerCurve = .continuous
        btn.heightAnchor.constraint(equalToConstant: 28).isActive = true
        btn.addAction(
          UIAction { [weak self] _ in
            guard let self else { return }
            self.triggerHaptic()
            self.dismissEmojiSkinTonePopup()
            self.emojiSearchQuery = ""
            self.emojiCategoryIndex = idx
            self.rebuildOverlay()
          },
          for: .touchUpInside
        )
        catStack.addArrangedSubview(btn)
      }
      dockRow.addArrangedSubview(catStack)

      let backBtn = UIButton(type: .system)
      backBtn.setImage(
        UIImage(systemName: "delete.left", withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .medium)),
        for: .normal
      )
      backBtn.accessibilityLabel = "Backspace"
      backBtn.tintColor = p.textPrimary
      backBtn.backgroundColor = p.modifierBg
      backBtn.layer.cornerRadius = 7
      backBtn.layer.cornerCurve = .continuous
      backBtn.translatesAutoresizingMaskIntoConstraints = false
      backBtn.widthAnchor.constraint(equalToConstant: 36).isActive = true
      backBtn.heightAnchor.constraint(equalToConstant: 28).isActive = true
      backBtn.addAction(
        UIAction { [weak self] _ in
          self?.startEmojiBackspaceRepeat()
        },
        for: .touchDown
      )
      backBtn.addAction(
        UIAction { [weak self] _ in
          self?.stopEmojiBackspaceRepeat()
        },
        for: [.touchUpInside, .touchUpOutside, .touchCancel]
      )
      dockRow.addArrangedSubview(backBtn)

      constraints.append(contentsOf: [
        dock.leadingAnchor.constraint(equalTo: overlayContainer.leadingAnchor),
        dock.trailingAnchor.constraint(equalTo: overlayContainer.trailingAnchor),
        dock.bottomAnchor.constraint(equalTo: overlayContainer.bottomAnchor),
        dock.heightAnchor.constraint(equalToConstant: 34),
        cv.bottomAnchor.constraint(equalTo: dock.topAnchor, constant: -2),
      ])
    } else {
      constraints.append(cv.bottomAnchor.constraint(equalTo: overlayContainer.bottomAnchor, constant: -2))
    }

    NSLayoutConstraint.activate(constraints)
    reloadEmojiCollection(scrollToTop: true)
  }

  private func buildGifTabContent(into stack: UIStackView) {
    let p = palette
    let apiKey = store.resolvedGifApiKey(provider: config.gifProvider, userKey: config.gifApiKey)

    if !hasFullAccess {
      stack.addArrangedSubview(
        makeEmptyNotice(
          "Enable Allow Full Access in iOS Settings → Keyboards → Dovo to search GIFs.",
          buttonTitle: "Open Keyboard Settings"
        ) { [weak self] in
          self?.openHostURL("dovo://settings/keyboard")
        }
      )
      return
    }

    if apiKey.isEmpty {
      stack.addArrangedSubview(
        makeEmptyNotice(
          "Add a free KLIPY or GIPHY API key in Dovo Studio → Settings → Keyboard to search and copy GIFs.",
          buttonTitle: "Open Keyboard Settings"
        ) { [weak self] in
          self?.openHostURL("dovo://settings/keyboard")
        }
      )
      return
    }

    if let banner = gifStatusBanner, !banner.isEmpty {
      let lbl = UILabel()
      lbl.text = banner
      lbl.font = .systemFont(ofSize: 11, weight: .semibold)
      lbl.textColor = p.accentBg
      lbl.textAlignment = .center
      lbl.numberOfLines = 1
      stack.addArrangedSubview(lbl)
    }

    if gifBusy && gifResults.isEmpty {
      let box = UIStackView()
      box.axis = .horizontal
      box.spacing = 8
      box.alignment = .center
      let spinner = UIActivityIndicatorView(style: .medium)
      spinner.color = p.accentBg
      spinner.startAnimating()
      let lbl = UILabel()
      lbl.text = "Searching \(config.gifProvider.uppercased())…"
      lbl.font = .systemFont(ofSize: 12, weight: .medium)
      lbl.textColor = p.textSecondary
      box.addArrangedSubview(spinner)
      box.addArrangedSubview(lbl)
      let wrapper = UIStackView(arrangedSubviews: [box])
      wrapper.axis = .vertical
      wrapper.alignment = .center
      wrapper.layoutMargins = UIEdgeInsets(top: 18, left: 8, bottom: 18, right: 8)
      wrapper.isLayoutMarginsRelativeArrangement = true
      stack.addArrangedSubview(wrapper)
      return
    }

    if let err = gifError, gifResults.isEmpty {
      stack.addArrangedSubview(
        makeEmptyNotice(err, buttonTitle: "Retry") { [weak self] in
          guard let self else { return }
          self.runGifSearch(query: self.emojiSearchQuery, force: true)
        }
      )
      return
    }

    if gifResults.isEmpty {
      stack.addArrangedSubview(makeEmptyNotice("Tap the search box above to search GIFs."))
      return
    }

    let columns = 2
    var idx = 0
    while idx < gifResults.count {
      let row = makeRowStack(spacing: 6)
      row.distribution = .fillEqually
      for col in 0..<columns {
        if idx + col < gifResults.count {
          let item = gifResults[idx + col]
          row.addArrangedSubview(makeGifCard(item))
        } else {
          let spacer = UIView()
          spacer.isUserInteractionEnabled = false
          row.addArrangedSubview(spacer)
        }
      }
      stack.addArrangedSubview(row)
      idx += columns
    }

    let attrLabel = UILabel()
    attrLabel.text = config.gifProvider == "giphy" ? "Powered by GIPHY" : "Powered by KLIPY"
    attrLabel.font = .systemFont(ofSize: 10, weight: .medium)
    attrLabel.textColor = p.textMuted
    attrLabel.textAlignment = .center
    stack.addArrangedSubview(attrLabel)
  }

  private func makeGifCard(_ item: KeyboardSharedStore.KeyboardGifItem) -> UIView {
    let p = palette
    let card = UIView()
    card.backgroundColor = p.surfaceElevated
    card.layer.cornerRadius = 10
    card.layer.cornerCurve = .continuous
    card.layer.borderWidth = 1
    card.layer.borderColor = p.border.cgColor
    card.clipsToBounds = true
    card.translatesAutoresizingMaskIntoConstraints = false
    card.heightAnchor.constraint(equalToConstant: 78).isActive = true

    let imageView = UIImageView()
    imageView.contentMode = .scaleAspectFill
    imageView.clipsToBounds = true
    imageView.translatesAutoresizingMaskIntoConstraints = false
    card.addSubview(imageView)

    let tapOverlay = UIButton(type: .custom)
    tapOverlay.translatesAutoresizingMaskIntoConstraints = false
    tapOverlay.accessibilityLabel = item.title.isEmpty ? "Insert GIF" : "Insert GIF \(item.title)"
    tapOverlay.addAction(
      UIAction { [weak self] _ in
        self?.handleGifCopyTapped(item)
      },
      for: .touchUpInside
    )
    let longPress = GifCardLongPressRecognizer(
      item: item,
      target: self,
      action: #selector(handleGifCardLongPress(_:))
    )
    longPress.minimumPressDuration = 0.45
    tapOverlay.addGestureRecognizer(longPress)
    card.addSubview(tapOverlay)

    NSLayoutConstraint.activate([
      imageView.topAnchor.constraint(equalTo: card.topAnchor),
      imageView.bottomAnchor.constraint(equalTo: card.bottomAnchor),
      imageView.leadingAnchor.constraint(equalTo: card.leadingAnchor),
      imageView.trailingAnchor.constraint(equalTo: card.trailingAnchor),
      tapOverlay.topAnchor.constraint(equalTo: card.topAnchor),
      tapOverlay.bottomAnchor.constraint(equalTo: card.bottomAnchor),
      tapOverlay.leadingAnchor.constraint(equalTo: card.leadingAnchor),
      tapOverlay.trailingAnchor.constraint(equalTo: card.trailingAnchor),
    ])

    let cacheKey = item.previewUrl as NSString
    if let cached = gifThumbCache.object(forKey: cacheKey) {
      imageView.image = cached
    } else {
      store.fetchGifThumbnail(urlString: item.previewUrl) { [weak self, weak imageView] image in
        DispatchQueue.main.async {
          guard let image else { return }
          self?.gifThumbCache.setObject(image, forKey: cacheKey)
          imageView?.image = image
        }
      }
    }
    return card
  }
}


private final class GifCardLongPressRecognizer: UILongPressGestureRecognizer {
  let item: KeyboardSharedStore.KeyboardGifItem

  init(item: KeyboardSharedStore.KeyboardGifItem, target: Any?, action: Selector?) {
    self.item = item
    super.init(target: target, action: action)
  }
}

private final class EmojiGridCell: UICollectionViewCell {
  static let reuseId = "DovoEmojiGridCell"

  private let label = UILabel()
  private let toneDot = UIView()

  override init(frame: CGRect) {
    super.init(frame: frame)
    contentView.layer.cornerRadius = 8
    contentView.layer.cornerCurve = .continuous

    label.textAlignment = .center
    label.font = .systemFont(ofSize: 29)
    label.translatesAutoresizingMaskIntoConstraints = false

    toneDot.layer.cornerRadius = 2
    toneDot.isHidden = true
    toneDot.translatesAutoresizingMaskIntoConstraints = false

    contentView.addSubview(label)
    contentView.addSubview(toneDot)
    NSLayoutConstraint.activate([
      label.topAnchor.constraint(equalTo: contentView.topAnchor),
      label.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
      label.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
      label.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
      toneDot.widthAnchor.constraint(equalToConstant: 4),
      toneDot.heightAnchor.constraint(equalToConstant: 4),
      toneDot.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -3),
      toneDot.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -3),
    ])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func configure(emoji: String, hasSkinTones: Bool, dotColor: UIColor, highlightColor: UIColor) {
    label.text = emoji
    toneDot.isHidden = !hasSkinTones
    toneDot.backgroundColor = dotColor
    self.highlightBg = highlightColor
  }

  private var highlightBg: UIColor = .clear

  override var isHighlighted: Bool {
    didSet {
      contentView.backgroundColor = isHighlighted ? highlightBg : .clear
    }
  }
}

extension KeyboardViewController: UICollectionViewDataSource, UICollectionViewDelegateFlowLayout {
  func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
    emojiDisplayedItems.count
  }

  func collectionView(
    _ collectionView: UICollectionView,
    cellForItemAt indexPath: IndexPath
  ) -> UICollectionViewCell {
    let cell =
      collectionView.dequeueReusableCell(withReuseIdentifier: EmojiGridCell.reuseId, for: indexPath)
      as! EmojiGridCell
    let item = emojiDisplayedItems[indexPath.item]
    let p = palette
    cell.configure(
      emoji: displayEmoji(for: item),
      hasSkinTones: item.toneTemplate != nil,
      dotColor: p.textMuted.withAlphaComponent(0.5),
      highlightColor: p.selectionBg
    )
    return cell
  }

  func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
    guard emojiDisplayedItems.indices.contains(indexPath.item) else { return }
    let item = emojiDisplayedItems[indexPath.item]
    insertEmojiFromPicker(displayEmoji(for: item))
  }

  func collectionView(
    _ collectionView: UICollectionView,
    layout collectionViewLayout: UICollectionViewLayout,
    sizeForItemAt indexPath: IndexPath
  ) -> CGSize {
    if emojiSearchActive {
      let side = max(36, min(44, collectionView.bounds.height - 6))
      return CGSize(width: side, height: side)
    }
    let cols: CGFloat = isCompactLandscape ? 11 : 8
    let available = max(240, collectionView.bounds.width - 12 - (cols - 1) * 2)
    let side = floor(available / cols)
    return CGSize(width: side, height: max(36, min(44, side)))
  }

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    dismissEmojiSkinTonePopup()
  }
}

extension UITextChecker: SpellingSource {
  func misspelledRange(in word: String, language: String) -> NSRange? {
    let range = rangeOfMisspelledWord(
      in: word, range: NSRange(word.startIndex..., in: word), startingAt: 0, wrap: false, language: language
    )
    return range.location == NSNotFound ? nil : range
  }

  func guesses(for range: NSRange, in word: String, language: String) -> [String] {
    guesses(forWordRange: range, in: word, language: language) ?? []
  }
}
