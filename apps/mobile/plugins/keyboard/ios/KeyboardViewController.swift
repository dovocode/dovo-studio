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

private struct KeyboardPalette {
  let background: UIColor
  let keyBg: UIColor
  let keyPressedBg: UIColor
  let modifierBg: UIColor
  let modifierPressedBg: UIColor
  let accentBg: UIColor
  let dangerBg: UIColor
  let textPrimary: UIColor
  let textSecondary: UIColor
  let textMuted: UIColor
  let surface: UIColor
  let surfaceElevated: UIColor
  let border: UIColor
  let keyShadow: UIColor
  let calloutBg: UIColor

  static func resolve(dark: Bool) -> KeyboardPalette {
    if dark {
      return KeyboardPalette(
        background: .clear,
        keyBg: UIColor(white: 1.0, alpha: 0.24),
        keyPressedBg: UIColor(white: 1.0, alpha: 0.42),
        modifierBg: UIColor(white: 1.0, alpha: 0.11),
        modifierPressedBg: UIColor(white: 1.0, alpha: 0.26),
        accentBg: UIColor(red: 0.435, green: 0.659, blue: 0.875, alpha: 1.0),
        dangerBg: UIColor(red: 0.937, green: 0.267, blue: 0.267, alpha: 1.0),
        textPrimary: UIColor(red: 0.98, green: 0.98, blue: 0.99, alpha: 1.0),
        textSecondary: UIColor(red: 0.80, green: 0.80, blue: 0.84, alpha: 1.0),
        textMuted: UIColor(red: 0.56, green: 0.56, blue: 0.60, alpha: 1.0),
        surface: UIColor(red: 0.105, green: 0.105, blue: 0.120, alpha: 0.94),
        surfaceElevated: UIColor(white: 1.0, alpha: 0.08),
        border: UIColor(white: 1.0, alpha: 0.12),
        keyShadow: UIColor(white: 0.0, alpha: 0.32),
        calloutBg: UIColor(red: 0.24, green: 0.24, blue: 0.26, alpha: 0.98)
      )
    } else {
      return KeyboardPalette(
        background: .clear,
        keyBg: UIColor(white: 1.0, alpha: 0.96),
        keyPressedBg: UIColor(red: 0.85, green: 0.87, blue: 0.91, alpha: 1.0),
        modifierBg: UIColor(red: 0.678, green: 0.698, blue: 0.745, alpha: 0.72),
        modifierPressedBg: UIColor(red: 0.58, green: 0.60, blue: 0.65, alpha: 0.88),
        accentBg: UIColor(red: 0.16, green: 0.46, blue: 0.86, alpha: 1.0),
        dangerBg: UIColor(red: 0.86, green: 0.18, blue: 0.18, alpha: 1.0),
        textPrimary: UIColor(red: 0.08, green: 0.08, blue: 0.10, alpha: 1.0),
        textSecondary: UIColor(red: 0.28, green: 0.28, blue: 0.32, alpha: 1.0),
        textMuted: UIColor(red: 0.46, green: 0.46, blue: 0.50, alpha: 1.0),
        surface: UIColor(red: 0.95, green: 0.96, blue: 0.98, alpha: 0.95),
        surfaceElevated: UIColor.white,
        border: UIColor(white: 0.0, alpha: 0.10),
        keyShadow: UIColor(white: 0.0, alpha: 0.16),
        calloutBg: UIColor.white
      )
    }
  }
}

// MARK: - Lightweight Precomputed-Shadow Keycap View

private final class KeyCapView: UIView {
  let kind: KeyKind
  let titleLabel = UILabel()
  let iconView = UIImageView()
  var rowIndex: Int = 0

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

// MARK: - Reusable Floating Key Pop-up Callout (Zero Allocations During Typing)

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
    let height: CGFloat = 54
    let rawX = keyFrame.midX - width * 0.5
    let clampedX = max(2, min(containerBounds.width - width - 2, rawX))
    let y = keyFrame.minY - height - 4
    frame = CGRect(x: clampedX, y: y, width: width, height: height)
    isHidden = false
  }

  func hide() {
    isHidden = true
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
    var key: KeyCapView
    var committedOnDown: Bool
    var startPoint: CGPoint
    var isScrubbingSpace: Bool
    var scrubAccumulator: CGFloat
    var longPressWorkItem: DispatchWorkItem?
    var showingAccents: Bool
  }

  var onCharacterCommit: ((String) -> Void)?
  var onShiftDown: (() -> Void)?
  var onBackspaceStep: (() -> Void)?
  var onBackspaceWordDelete: (() -> Void)?
  var onModeSwitch: ((String) -> Void)?
  var onSubSwitch: ((String) -> Void)?
  var onSpaceCommit: (() -> Void)?
  var onLanguageBadgeTap: (() -> Void)?
  var onSpaceScrub: ((Int) -> Void)?
  var onReturnCommit: (() -> Void)?
  var onTouchDownHaptic: (() -> Void)?
  var isAccentEnabled: ((String) -> [String]?)?
  var displayTitleForChar: ((String) -> String)?
  var isUppercaseActive: (() -> Bool)?
  var canScrubSpace: (() -> Bool)?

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
  private var currentPalette: KeyboardPalette = KeyboardPalette.resolve(dark: true)
  private var activeTouches: [UITouch: ActiveTouch] = [:]
  private weak var calloutOwner: UITouch?
  private weak var accentOwner: UITouch?
  private var accentPopup: AccentPopupState?
  private let calloutView = KeyCalloutView()

  private var backspaceDelayWorkItem: DispatchWorkItem?
  private var backspaceRepeatTimer: Timer?
  private var backspaceRepeatCount: Int = 0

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

  func configure(layer: KeyboardLayer, palette: KeyboardPalette) {
    cancelAllTouches()
    currentLayer = layer
    currentPalette = palette

    for key in allKeys {
      key.removeFromSuperview()
    }
    spaceLangLabel.removeFromSuperview()
    rows.removeAll()
    allKeys.removeAll()
    characterKeys.removeAll()
    shiftKey = nil
    backspaceKey = nil
    spaceKey = nil
    returnKey = nil

    switch layer {
    case .letters:
      rows = [
        makeCharRow(["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"], rowIndex: 0),
        makeCharRow(["a", "s", "d", "f", "g", "h", "j", "k", "l"], rowIndex: 1),
        makeThirdLetterRow(rowIndex: 2),
        makeBottomRow(modeTitle: "123", rowIndex: 3),
      ]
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
      ? UIFont.systemFont(ofSize: 24, weight: .light)
      : UIFont.systemFont(ofSize: 22, weight: .regular)
    let yOffset: CGFloat = (layer == .letters && !uppercase) ? -1.5 : 0
    for key in characterKeys {
      guard case .character(let base) = key.kind else { continue }
      key.titleLabel.text = layer == .letters ? (uppercase ? base.uppercased() : base.lowercased()) : base
      key.titleLabel.font = font
      key.titleVerticalOffset = yOffset
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard rows.count == 4, bounds.width > 0, bounds.height > 0 else { return }

    let sideInset: CGFloat = 3
    let hGap: CGFloat = 6
    let vGap: CGFloat = 11
    let rowCount = 4
    let rowH = floor((bounds.height - CGFloat(rowCount - 1) * vGap) / CGFloat(rowCount))
    let contentW = bounds.width - sideInset * 2
    let unitW = (contentW - 9 * hGap) / 10.0

    rowFrames = (0..<rowCount).map { idx in
      CGRect(x: 0, y: CGFloat(idx) * (rowH + vGap), width: bounds.width, height: rowH)
    }

    // Row 0: 10 equal keys
    layoutCenteredKeys(rows[0], y: rowFrames[0].minY, height: rowH, keyWidth: unitW, hGap: hGap)

    // Row 1: 9 keys staggered by half pitch (letters) or 10 keys (numbers/symbols)
    layoutCenteredKeys(rows[1], y: rowFrames[1].minY, height: rowH, keyWidth: unitW, hGap: hGap)

    // Row 2: Shift + 7 letters + Backspace (authentic native iOS gap!) or sub + 5 punct + Backspace
    let row2 = rows[2]
    let y2 = rowFrames[2].minY
    if currentLayer == .letters, row2.count == 9 {
      let lettersW = 7 * unitW + 6 * hGap
      let lettersStartX = (bounds.width - lettersW) * 0.5
      let sideSpace = lettersStartX - sideInset
      let modW = max(38, min(max(42, unitW * 1.32), sideSpace - 10))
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

    // Row 3: 123/ABC + Space + Return
    let row3 = rows[3]
    let y3 = rowFrames[3].minY
    if row3.count == 3 {
      let leftW = floor(contentW * 0.225)
      let rightW = floor(contentW * 0.225)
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

  // MARK: - Zero-Dead-Zone Nearest-Key Hit Testing

  private func nearestKey(at point: CGPoint) -> KeyCapView? {
    guard !rows.isEmpty, rowFrames.count == rows.count else { return nil }
    var bestRow = 0
    var bestRowDist = CGFloat.greatestFiniteMagnitude
    for (idx, rf) in rowFrames.enumerated() {
      let dist: CGFloat
      if point.y < rf.minY {
        dist = rf.minY - point.y
      } else if point.y > rf.maxY {
        dist = point.y - rf.maxY
      } else {
        dist = 0
      }
      if dist < bestRowDist {
        bestRowDist = dist
        bestRow = idx
      }
    }
    let row = rows[bestRow]
    var bestKey: KeyCapView?
    var bestXDist = CGFloat.greatestFiniteMagnitude
    for key in row {
      let f = key.frame
      if point.x >= f.minX && point.x <= f.maxX {
        return key
      }
      let dx = point.x < f.minX ? (f.minX - point.x) : (point.x - f.maxX)
      if dx < bestXDist {
        bestXDist = dx
        bestKey = key
      }
    }
    return bestKey
  }

  private func isPointOnLanguageBadge(_ point: CGPoint, space: KeyCapView) -> Bool {
    let badgeInGrid = space.convert(spaceLangLabel.frame.insetBy(dx: -8, dy: -6), to: self)
    return badgeInGrid.contains(point)
  }

  // MARK: - Multi-Touch Handling with Two-Thumb Rollover

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches {
      let loc = touch.location(in: self)
      guard let hitKey = nearestKey(at: loc) else { continue }

      // Two-thumb rollover: commit any earlier pending character/space touch immediately
      // so rapid alternating thumb typing never drops or reorders letters.
      if case .character = hitKey.kind {
        commitPendingRolloverTouches(excluding: touch)
      } else if hitKey.kind == .space || hitKey.kind == .returnKey || hitKey.kind == .backspace {
        commitPendingRolloverTouches(excluding: touch)
      }

      onTouchDownHaptic?()

      switch hitKey.kind {
      case .backspace:
        hitKey.isPressed = true
        activeTouches[touch] = ActiveTouch(
          key: hitKey,
          committedOnDown: true,
          startPoint: loc,
          isScrubbingSpace: false,
          scrubAccumulator: 0,
          longPressWorkItem: nil,
          showingAccents: false
        )
        onBackspaceStep?()
        startBackspaceRepeat()

      case .shift:
        hitKey.isPressed = true
        activeTouches[touch] = ActiveTouch(
          key: hitKey,
          committedOnDown: true,
          startPoint: loc,
          isScrubbingSpace: false,
          scrubAccumulator: 0,
          longPressWorkItem: nil,
          showingAccents: false
        )
        onShiftDown?()

      case .modeSwitch(let title):
        hitKey.isPressed = true
        activeTouches[touch] = ActiveTouch(
          key: hitKey,
          committedOnDown: true,
          startPoint: loc,
          isScrubbingSpace: false,
          scrubAccumulator: 0,
          longPressWorkItem: nil,
          showingAccents: false
        )
        onModeSwitch?(title)

      case .subSwitch(let title):
        hitKey.isPressed = true
        activeTouches[touch] = ActiveTouch(
          key: hitKey,
          committedOnDown: true,
          startPoint: loc,
          isScrubbingSpace: false,
          scrubAccumulator: 0,
          longPressWorkItem: nil,
          showingAccents: false
        )
        onSubSwitch?(title)

      case .character(let ch):
        hitKey.isPressed = true
        showCallout(for: hitKey, owner: touch)
        let work = scheduleAccentWorkItem(for: touch, key: hitKey, baseChar: ch)
        activeTouches[touch] = ActiveTouch(
          key: hitKey,
          committedOnDown: false,
          startPoint: loc,
          isScrubbingSpace: false,
          scrubAccumulator: 0,
          longPressWorkItem: work,
          showingAccents: false
        )

      case .space:
        hitKey.isPressed = true
        activeTouches[touch] = ActiveTouch(
          key: hitKey,
          committedOnDown: false,
          startPoint: loc,
          isScrubbingSpace: false,
          scrubAccumulator: 0,
          longPressWorkItem: nil,
          showingAccents: false
        )

      case .returnKey:
        hitKey.isPressed = true
        activeTouches[touch] = ActiveTouch(
          key: hitKey,
          committedOnDown: false,
          startPoint: loc,
          isScrubbingSpace: false,
          scrubAccumulator: 0,
          longPressWorkItem: nil,
          showingAccents: false
        )
      }
    }
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches {
      guard var state = activeTouches[touch] else { continue }
      let loc = touch.location(in: self)

      if state.showingAccents, accentOwner === touch {
        updateAccentSelection(at: loc)
        continue
      }

      if state.key.kind == .space {
        let prev = touch.previousLocation(in: self)
        let totalDx = loc.x - state.startPoint.x
        if !state.isScrubbingSpace && abs(totalDx) > 12 && (canScrubSpace?() ?? true) {
          state.isScrubbingSpace = true
          state.scrubAccumulator = 0
        }
        if state.isScrubbingSpace {
          state.scrubAccumulator += (loc.x - prev.x)
          let step: CGFloat = 9
          while abs(state.scrubAccumulator) >= step {
            let dir = state.scrubAccumulator > 0 ? 1 : -1
            onSpaceScrub?(dir)
            state.scrubAccumulator -= CGFloat(dir) * step
          }
          activeTouches[touch] = state
        }
        continue
      }

      if state.committedOnDown {
        continue
      }

      guard let nextKey = nearestKey(at: loc), nextKey !== state.key else { continue }
      // Only slide between character keys so slight thumb drift never drops a tap.
      if case .character(let nextChar) = nextKey.kind, case .character = state.key.kind {
        state.longPressWorkItem?.cancel()
        state.key.isPressed = false
        nextKey.isPressed = true
        state.key = nextKey
        showCallout(for: nextKey, owner: touch)
        state.longPressWorkItem = scheduleAccentWorkItem(for: touch, key: nextKey, baseChar: nextChar)
        activeTouches[touch] = state
      }
    }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches {
      guard let state = activeTouches.removeValue(forKey: touch) else { continue }
      state.longPressWorkItem?.cancel()
      state.key.isPressed = false

      if state.key.kind == .backspace {
        stopBackspaceRepeat()
      }
      if calloutOwner === touch {
        calloutView.hide()
        calloutOwner = nil
      }

      if state.showingAccents, accentOwner === touch {
        if let popup = accentPopup, popup.variants.indices.contains(popup.selectedIndex) {
          let chosen = popup.variants[popup.selectedIndex]
          dismissAccentPopup()
          onCharacterCommit?(chosen)
        } else {
          dismissAccentPopup()
        }
        continue
      }

      if state.isScrubbingSpace || state.committedOnDown {
        continue
      }

      switch state.key.kind {
      case .character(let ch):
        let output = displayTitleForChar?(ch) ?? ch
        onCharacterCommit?(output)
      case .space:
        let endLoc = touch.location(in: self)
        if let space = spaceKey,
          isPointOnLanguageBadge(state.startPoint, space: space),
          isPointOnLanguageBadge(endLoc, space: space)
        {
          onLanguageBadgeTap?()
        } else {
          onSpaceCommit?()
        }
      case .returnKey:
        onReturnCommit?()
      default:
        break
      }
    }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
    for touch in touches {
      guard let state = activeTouches.removeValue(forKey: touch) else { continue }
      state.longPressWorkItem?.cancel()
      state.key.isPressed = false
      if state.key.kind == .backspace {
        stopBackspaceRepeat()
      }
      if calloutOwner === touch {
        calloutView.hide()
        calloutOwner = nil
      }
      if accentOwner === touch {
        dismissAccentPopup()
      }
    }
  }

  func cancelAllTouches() {
    for (_, state) in activeTouches {
      state.longPressWorkItem?.cancel()
      state.key.isPressed = false
    }
    activeTouches.removeAll()
    stopBackspaceRepeat()
    calloutView.hide()
    calloutOwner = nil
    dismissAccentPopup()
  }

  private func commitPendingRolloverTouches(excluding newTouch: UITouch) {
    let candidates = activeTouches.filter { (t, st) in
      t !== newTouch && !st.committedOnDown && !st.isScrubbingSpace && !st.showingAccents
    }
    for (touch, var state) in candidates {
      switch state.key.kind {
      case .character(let ch):
        state.longPressWorkItem?.cancel()
        state.longPressWorkItem = nil
        state.committedOnDown = true
        state.key.isPressed = false
        activeTouches[touch] = state
        if calloutOwner === touch {
          calloutView.hide()
          calloutOwner = nil
        }
        let output = displayTitleForChar?(ch) ?? ch
        onCharacterCommit?(output)
      case .space:
        state.committedOnDown = true
        state.key.isPressed = false
        activeTouches[touch] = state
        onSpaceCommit?()
      default:
        break
      }
    }
  }

  private func showCallout(for key: KeyCapView, owner: UITouch) {
    guard case .character(let ch) = key.kind else { return }
    let text = displayTitleForChar?(ch) ?? ch
    calloutOwner = owner
    calloutView.show(text: text, above: key.frame, in: bounds, palette: currentPalette)
    bringSubviewToFront(calloutView)
  }

  // MARK: - Accelerating Backspace Repeat

  private func startBackspaceRepeat() {
    stopBackspaceRepeat()
    backspaceRepeatCount = 0
    let work = DispatchWorkItem { [weak self] in
      guard let self = self else { return }
      self.backspaceRepeatTimer = Timer.scheduledTimer(withTimeInterval: 0.065, repeats: true) {
        [weak self] _ in
        guard let self = self else { return }
        self.backspaceRepeatCount += 1
        if self.backspaceRepeatCount > 14 {
          self.onBackspaceWordDelete?()
        } else {
          self.onBackspaceStep?()
        }
      }
      if let timer = self.backspaceRepeatTimer {
        RunLoop.main.add(timer, forMode: .common)
      }
    }
    backspaceDelayWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.26, execute: work)
  }

  private func stopBackspaceRepeat() {
    backspaceDelayWorkItem?.cancel()
    backspaceDelayWorkItem = nil
    backspaceRepeatTimer?.invalidate()
    backspaceRepeatTimer = nil
    backspaceRepeatCount = 0
  }

  // MARK: - Slide-to-Pick Long-Press Accents

  private func scheduleAccentWorkItem(
    for touch: UITouch,
    key: KeyCapView,
    baseChar: String
  ) -> DispatchWorkItem? {
    guard let rawVariants = isAccentEnabled?(baseChar), !rawVariants.isEmpty else { return nil }
    let work = DispatchWorkItem { [weak self] in
      guard let self = self, var state = self.activeTouches[touch], state.key === key else { return }
      let upper = self.isUppercaseActive?() ?? false
      let baseDisplay = upper ? baseChar.uppercased() : baseChar.lowercased()
      let variants = [baseDisplay] + rawVariants.map { upper ? $0.uppercased() : $0 }
      state.showingAccents = true
      self.activeTouches[touch] = state
      self.accentOwner = touch
      self.calloutView.hide()
      self.calloutOwner = nil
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
    let y = key.frame.minY - popupH - 6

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
        lbl.textColor = .black
      } else {
        lbl.backgroundColor = .clear
        lbl.textColor = p.textPrimary
      }
    }
  }

  func dismissAccentPopup() {
    accentPopup?.container.removeFromSuperview()
    accentPopup = nil
    accentOwner = nil
  }
}

// MARK: - Main Keyboard View Controller

final class KeyboardViewController: UIInputViewController {
  private let store = KeyboardSharedStore()
  private let localTranscriber = KeyboardLocalSpeechTranscriber()
  private let textCheckerQueue = DispatchQueue(
    label: "com.dovo.keyboard.suggestions",
    qos: .userInitiated
  )
  private let textChecker = UITextChecker()
  private let haptic = UIImpactFeedbackGenerator(style: .light)

  private var microphone: KeyboardMicrophone?
  private var dictationPhase: DictationPhase = .idle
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
  private var renderedReturnSignature: String = ""
  private var suggestionGeneration: Int = 0
  private var suggestionDebounceWorkItem: DispatchWorkItem?
  private var currentSuggestions: [String] = []
  private var currentSuggestionWord: String = ""
  private var lexiconEntries: [(input: String, output: String)] = []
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
  private var threadPromptText: String = ""
  private var threadAttachment: KeyboardAttachmentPayload?
  private var includeThreadAttachment: Bool = false
  private var threadPickerMode: ThreadPickerMode = .none
  private var threadBusy: Bool = false
  private var threadStatusMessage: String?
  private var threadCreatedId: String?
  private var threadCreatedMachineId: String?

  // Inline Quick AI state.
  private var quickAiBusy: Bool = false
  private var quickAiResult: String?
  private var quickAiError: String?
  private var quickAiCustomMode: Bool = false
  private var quickAiCustomPrompt: String = ""

  // Layout containers.
  private var rootHeightConstraint: NSLayoutConstraint?
  private var bottomStripHeightConstraint: NSLayoutConstraint?
  private let rootStack = UIStackView()
  private let topBar = UIView()
  private let leftStatusArea = UIView()
  private let suggestionsStack = UIStackView()
  private var suggestionButtons: [UIButton] = []
  private let idleStatusLabel = UILabel()
  private let quickPasteButton = UIButton(type: .system)
  private let pendingDictationButton = UIButton(type: .system)
  private let dictationHudStack = UIStackView()
  private let dictationDotView = UIView()
  private let dictationStatusLabel = UILabel()
  private let dictationCancelButton = UIButton(type: .system)

  private let toolbarButtonsStack = UIStackView()
  private var toolbarPanelButtons: [(OverlayPanel, UIButton)] = []
  private let micButtonContainer = UIView()

  private let overlayContainer = UIView()
  private var overlayHeightConstraint: NSLayoutConstraint?
  private let keyGrid = KeyboardTouchGridView()
  private let bottomStrip = UIView()
  private let globeButton = UIButton(type: .system)
  private weak var threadPromptLabel: UILabel?
  private weak var threadStartButton: UIButton?
  private weak var quickAiPromptLabel: UILabel?

  private var isDarkAppearance: Bool {
    textDocumentProxy.keyboardAppearance == .dark
      || traitCollection.userInterfaceStyle == .dark
  }

  private var palette: KeyboardPalette {
    KeyboardPalette.resolve(dark: isDarkAppearance)
  }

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
    reloadSharedState()
    loadSupplementaryLexicon()
    setupMicrophone()
    setupHierarchy()
    wireKeyGridCallbacks()
    rebuildKeyLayer(force: true)
    applyTheme()
    scheduleSuggestionsRefresh(immediate: true)
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    haptic.prepare()
    reloadSharedState()
    store.writeHeartbeat(hasFullAccess: hasFullAccess)
    updateGlobeVisibility()
    updateReturnKeyAppearance(force: true)
    applyTheme()
    syncMicrophoneAvailability()
    scheduleSuggestionsRefresh(immediate: true)
    if activeOverlay != .none {
      rebuildOverlay()
    }
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    keyGrid.cancelAllTouches()
    if dictationPhase != .idle {
      cancelDictation()
    }
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    applyTheme()
    if activeOverlay != .none {
      rebuildOverlay()
    }
  }

  override func textDidChange(_ textInput: UITextInput?) {
    super.textDidChange(textInput)
    updateReturnKeyAppearance(force: false)
    if textDocumentProxy.textContentType == .oneTimeCode {
      refreshPasteboardQuickSuggestion()
    }
    // If this callback came immediately from our own insertText/deleteBackward, we already
    // updated auto-cap & scheduled debounced suggestions — skip the duplicate synchronous pass.
    let now = CACurrentMediaTime()
    if now - ownEditTimestamp < 0.08 {
      return
    }
    applyAutoCapitalizationIfNeeded()
    scheduleSuggestionsRefresh(immediate: false)
  }

  private func reloadSharedState() {
    config = store.loadConfig()
    activeLanguage = config.language == "nl" ? "nl" : "en"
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
      DispatchQueue.main.async {
        self?.lexiconEntries = mapped
      }
    }
  }

  private func refreshPasteboardQuickSuggestion() {
    if !hasFullAccess {
      clipboardEntries = store.loadClipboardHistory()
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
      textDocumentProxy.textContentType == .oneTimeCode,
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
    if selectedMachineId == nil || !machines.contains(where: { $0.id == selectedMachineId }) {
      selectedMachineId = config.defaultMachineId ?? catalog?.selectedMachineId ?? machines.first?.id
    }
    guard let machine = selectedMachine() else { return }
    if selectedProjectId == nil || !machine.projects.contains(where: { $0.id == selectedProjectId }) {
      selectedProjectId =
        config.defaultProjectId
        ?? machine.projects.first(where: { $0.kind == "scratch" })?.id
        ?? machine.projects.first?.id
    }
    if selectedModelId == nil || !machine.models.contains(where: { $0.id == selectedModelId }) {
      selectedModelId = config.defaultModelId ?? machine.defaultModelId ?? machine.models.first?.id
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
    microphone?.setTheme(dark: isDarkAppearance)
    let isBusy = dictationPhase == .preparing || dictationPhase == .recording || dictationPhase == .transcribing
    if !isBusy {
      microphone?.setReady(hasFullAccess)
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
    if let targetId = catalog.dictationMachineId,
      let target = catalog.machines.first(where: { $0.id == targetId }),
      isDirectDictationCapable(target)
    {
      return target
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

    case .start:
      triggerHaptic()
      dictationErrorResetWorkItem?.cancel()
      if let pending = store.peekPendingDictation() {
        insertDictatedText(pending.text)
        store.clearPendingDictation()
        pendingDictation = nil
        microphone?.setReady(hasFullAccess)
        updateTopBarLeftContent()
        return
      }
      guard hasFullAccess else {
        showDictationError("Enable Allow Full Access in iOS Settings → Keyboards → Dovo Keyboard.")
        microphone?.setReady(false)
        return
      }
      // Reload catalog so recent Speech settings / computer online states are fresh.
      catalog = store.loadCatalog()
      let targetMachine = resolveDictationMachine()
      dictationTargetMachine = targetMachine
      dictationTargetLabel = targetMachine?.name ?? "On-device"
      let session = UUID()
      dictationSessionId = session
      dictationSamples.removeAll(keepingCapacity: true)
      dictationSeconds = 0
      dictationPhase = .preparing
      updateTopBarLeftContent()
      microphone?.startCapture(session: session)

    case .recording:
      guard dictationPhase == .preparing else {
        microphone?.abort()
        return
      }
      dictationPhase = .recording
      updateTopBarLeftContent()

    case .audio(let samples, let peak):
      guard dictationPhase == .recording else { return }
      // Cap at 2 minutes (16 kHz * 120s) to stay well within extension memory limits.
      if dictationSamples.count + samples.count <= 16_000 * 120 {
        dictationSamples.append(contentsOf: samples)
      }
      dictationSeconds = Double(dictationSamples.count) / 16_000.0
      updateDictationLiveIndicator(peak: peak)

    case .stopped:
      guard dictationPhase == .recording else {
        if dictationPhase != .transcribing {
          microphone?.setReady(hasFullAccess)
        }
        return
      }
      let capturedSamples = dictationSamples
      let sessionId = dictationSessionId
      dictationSamples.removeAll()
      guard capturedSamples.count >= 2_400 else {
        dictationPhase = .idle
        dictationSessionId = nil
        microphone?.setReady(hasFullAccess)
        updateTopBarLeftContent()
        return
      }
      dictationPhase = .transcribing
      updateTopBarLeftContent()
      runDictationTranscription(samples: capturedSamples, sessionId: sessionId)

    case .error(let detail):
      showDictationError(detail)
      microphone?.abort()
      microphone?.setReady(hasFullAccess)
    }
  }

  private func runDictationTranscription(samples: [Float], sessionId: UUID?) {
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
          self.microphone?.setReady(self.hasFullAccess)
          if !trimmed.isEmpty {
            self.triggerHaptic()
            self.insertDictatedText(trimmed)
          }
          self.updateTopBarLeftContent()
        case .failure(let error):
          self.showDictationError(error.localizedDescription)
          self.microphone?.setReady(self.hasFullAccess)
        }
      }
    }

    let runLocalFallback: () -> Void = { [weak self] in
      guard let self = self else { return }
      Task {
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
          // Seamless fallback to on-device Apple Speech if the paired computer is unreachable
          // or does not have its dictation model downloaded yet.
          runLocalFallback()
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
    microphone?.setReady(hasFullAccess)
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
    applyAutoCapitalizationIfNeeded()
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

    let bottomConstraint = rootStack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -4)
    bottomConstraint.priority = .defaultHigh
    rootHeightConstraint = rootStack.heightAnchor.constraint(equalToConstant: desiredHeight())
    rootHeightConstraint?.priority = .defaultHigh

    NSLayoutConstraint.activate([
      rootStack.topAnchor.constraint(equalTo: view.topAnchor, constant: 4),
      rootStack.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      rootStack.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      bottomConstraint,
      rootHeightConstraint!,
    ])

    setupTopBar()
    rootStack.addArrangedSubview(topBar)

    overlayContainer.translatesAutoresizingMaskIntoConstraints = false
    overlayContainer.isHidden = true
    overlayContainer.layer.cornerRadius = 14
    overlayContainer.layer.cornerCurve = .continuous
    overlayContainer.clipsToBounds = true
    overlayHeightConstraint = overlayContainer.heightAnchor.constraint(equalToConstant: 0)
    overlayHeightConstraint?.isActive = true
    rootStack.addArrangedSubview(overlayContainer)

    keyGrid.translatesAutoresizingMaskIntoConstraints = false
    let gridHeight = keyGrid.heightAnchor.constraint(equalToConstant: 208)
    gridHeight.priority = .defaultHigh
    gridHeight.isActive = true
    rootStack.addArrangedSubview(keyGrid)

    setupBottomStrip()
    rootStack.addArrangedSubview(bottomStrip)
  }

  private func desiredHeight() -> CGFloat {
    let stripH: CGFloat = needsInputModeSwitchKey ? 38 : 0
    let stripGap: CGFloat = needsInputModeSwitchKey ? 6 : 0
    let overlayGap: CGFloat = activeOverlay == .none ? 0 : 6
    let base: CGFloat = 38 + 6 + 208 + stripGap + stripH
    return base + overlayGap + overlayHeight()
  }

  private func overlayHeight() -> CGFloat {
    switch activeOverlay {
    case .none:
      return 0
    case .quickThread:
      return threadPickerMode == .none ? 148 : 228
    case .quickAI:
      return quickAiCustomMode ? 124 : 190
    case .clipboard, .snippets:
      return 172
    }
  }

  private func updateHeights() {
    let overlayH = overlayHeight()
    overlayContainer.isHidden = activeOverlay == .none
    overlayHeightConstraint?.constant = overlayH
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

    // Pre-allocated reusable suggestions stack (3 fixed slots — zero allocations per keystroke!).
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

    // Idle language label ("Dovo · EN" / "Dovo · NL")
    idleStatusLabel.font = .systemFont(ofSize: 12, weight: .medium)
    idleStatusLabel.translatesAutoresizingMaskIntoConstraints = false
    leftStatusArea.addSubview(idleStatusLabel)
    NSLayoutConstraint.activate([
      idleStatusLabel.leadingAnchor.constraint(equalTo: leftStatusArea.leadingAnchor, constant: 4),
      idleStatusLabel.centerYAnchor.constraint(equalTo: leftStatusArea.centerYAnchor),
      idleStatusLabel.trailingAnchor.constraint(lessThanOrEqualTo: leftStatusArea.trailingAnchor),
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
        self.updateTopBarLeftContent()
      },
      for: .touchUpInside
    )
    leftStatusArea.addSubview(pendingDictationButton)
    NSLayoutConstraint.activate([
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
      btn.widthAnchor.constraint(equalToConstant: 34).isActive = true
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
    micButtonContainer.widthAnchor.constraint(equalToConstant: 34).isActive = true
    micButtonContainer.heightAnchor.constraint(equalToConstant: 30).isActive = true
    if let webView = microphone?.webView {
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
  }

  private func updateToolbarButtonStyles() {
    let p = palette
    for (panel, btn) in toolbarPanelButtons {
      let hidden =
        (panel == .quickAI && !config.quickAiEnabled)
        || (panel == .quickThread && !config.quickThreadEnabled)
      btn.isHidden = hidden
      let isActive = activeOverlay == panel
      btn.backgroundColor = isActive ? p.accentBg.withAlphaComponent(0.26) : p.modifierBg
      btn.tintColor = isActive ? p.accentBg : p.textPrimary
    }
  }

  private func setupBottomStrip() {
    bottomStrip.translatesAutoresizingMaskIntoConstraints = false
    bottomStripHeightConstraint = bottomStrip.heightAnchor.constraint(
      equalToConstant: needsInputModeSwitchKey ? 38 : 0
    )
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
      return !self.isTypingInInlinePrompt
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
    keyGrid.onBackspaceWordDelete = { [weak self] in
      self?.deleteBackwardWord()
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
    keyGrid.onLanguageBadgeTap = { [weak self] in
      self?.handleLanguageSwitchTap()
    }
    keyGrid.onSpaceScrub = { [weak self] dir in
      self?.textDocumentProxy.adjustTextPosition(byCharacterOffset: dir)
    }
    keyGrid.onReturnCommit = { [weak self] in
      self?.handleReturnTap()
    }
  }

  private func rebuildKeyLayer(force: Bool) {
    if !force && renderedLayerMode == layerMode { return }
    renderedLayerMode = layerMode
    renderedShiftMode = nil
    renderedReturnSignature = ""
    keyGrid.configure(layer: layerMode, palette: palette)
    updateLanguageBadge()
    updateShiftAppearance(force: true)
    updateReturnKeyAppearance(force: true)
  }

  private func updateShiftAppearance(force: Bool = false) {
    if !force && renderedShiftMode == shiftMode && renderedLayerMode == layerMode {
      return
    }
    renderedShiftMode = shiftMode
    let upper = shiftMode != .lower
    keyGrid.updateCharacterTitles(uppercase: upper, layer: layerMode)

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
    let proxyType = textDocumentProxy.returnKeyType?.rawValue ?? -1
    let sig = "\(activeOverlay)-\(quickAiCustomMode)-\(proxyType)-\(isDarkAppearance)"
    if !force && sig == renderedReturnSignature { return }
    renderedReturnSignature = sig

    let p = palette
    if activeOverlay == .quickThread {
      ret.iconView.image = UIImage(
        systemName: "arrow.up",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold)
      )
      ret.normalBg = p.accentBg
      ret.iconView.tintColor = .black
      return
    }
    if activeOverlay == .quickAI && quickAiCustomMode {
      ret.iconView.image = UIImage(
        systemName: "sparkles",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)
      )
      ret.normalBg = p.accentBg
      ret.iconView.tintColor = .black
      return
    }
    ret.normalBg = p.modifierBg
    ret.iconView.tintColor = p.textPrimary
    let symbol: String
    switch textDocumentProxy.returnKeyType {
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
    let p = palette
    view.backgroundColor = p.background
    inputView?.backgroundColor = .clear
    overlayContainer.backgroundColor = p.surface
    overlayContainer.layer.borderWidth = 1
    overlayContainer.layer.borderColor = p.border.cgColor

    keyGrid.applyPalette(p)
    globeButton.tintColor = p.textPrimary
    idleStatusLabel.textColor = p.textMuted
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
    updateTopBarLeftContent()
    microphone?.setTheme(dark: isDarkAppearance)
  }

  // MARK: - Ultra-Fast Key Input Routing

  private var isTypingInInlinePrompt: Bool {
    activeOverlay == .quickThread || (activeOverlay == .quickAI && quickAiCustomMode)
  }

  private func triggerHaptic() {
    guard config.hapticFeedback else { return }
    haptic.impactOccurred(intensity: 0.5)
    haptic.prepare()
  }

  private func insertTypedText(_ text: String) {
    if activeOverlay == .quickThread {
      let hadStatus = threadStatusMessage != nil
      threadPromptText.append(text)
      threadStatusMessage = nil
      if hadStatus || threadPromptLabel == nil {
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

  private func deleteBackwardChar() {
    if activeOverlay == .quickThread {
      if !threadPromptText.isEmpty {
        let hadStatus = threadStatusMessage != nil
        threadPromptText.removeLast()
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
      if !quickAiCustomPrompt.isEmpty {
        quickAiCustomPrompt.removeLast()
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
    ownEditTimestamp = CACurrentMediaTime()
    textDocumentProxy.deleteBackward()
    scheduleSuggestionsRefresh(immediate: false)
  }

  private func deleteBackwardWord() {
    if isTypingInInlinePrompt {
      deleteBackwardChar()
      return
    }
    ownEditTimestamp = CACurrentMediaTime()
    guard let before = textDocumentProxy.documentContextBeforeInput, !before.isEmpty else {
      textDocumentProxy.deleteBackward()
      return
    }
    var count = 0
    for ch in before.reversed() {
      count += 1
      if count > 1 && ch.isWhitespace { break }
      if count >= 24 { break }
    }
    for _ in 0..<max(1, count) {
      textDocumentProxy.deleteBackward()
    }
    scheduleSuggestionsRefresh(immediate: false)
  }

  private func handleCharacterCommit(_ output: String) {
    insertTypedText(output)
    if shiftMode == .once {
      shiftMode = .lower
      updateShiftAppearance()
    }
  }

  private func handleShiftTap() {
    let now = CACurrentMediaTime()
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
    // Expand exact iOS Text Replacement shortcuts (from UILexicon) on space.
    if !isTypingInInlinePrompt,
      let before = textDocumentProxy.documentContextBeforeInput
    {
      let word = Self.extractTrailingWord(from: before)
      if !word.isEmpty,
        let replacement = lexiconEntries.first(where: {
          $0.input.caseInsensitiveCompare(word) == .orderedSame
            && $0.input.caseInsensitiveCompare($0.output) != .orderedSame
        })
      {
        ownEditTimestamp = now
        for _ in 0..<word.count {
          textDocumentProxy.deleteBackward()
        }
        textDocumentProxy.insertText(replacement.output + " ")
        lastSpaceTapTime = now
        applyAutoCapitalizationIfNeeded()
        scheduleSuggestionsRefresh(immediate: false)
        return
      }
    }
    if !isTypingInInlinePrompt,
      now - lastSpaceTapTime < 0.30,
      let before = textDocumentProxy.documentContextBeforeInput,
      before.hasSuffix(" "),
      before.count >= 2
    {
      let prevChar = before[before.index(before.endIndex, offsetBy: -2)]
      if prevChar.isLetter || prevChar.isNumber {
        ownEditTimestamp = now
        textDocumentProxy.deleteBackward()
        textDocumentProxy.insertText(". ")
        lastSpaceTapTime = 0
        if shiftMode == .lower && layerMode == .letters {
          shiftMode = .once
          updateShiftAppearance()
        }
        scheduleSuggestionsRefresh(immediate: false)
        return
      }
    }
    lastSpaceTapTime = now
    insertTypedText(" ")
    if layerMode != .letters {
      layerMode = .letters
      rebuildKeyLayer(force: false)
    } else if !isTypingInInlinePrompt {
      applyAutoCapitalizationIfNeeded()
    }
  }

  private func handleReturnTap() {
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
    if shiftMode == .lower && layerMode == .letters {
      shiftMode = .once
      updateShiftAppearance()
    }
    scheduleSuggestionsRefresh(immediate: false)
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

  private func applyAutoCapitalizationIfNeeded() {
    guard shiftMode != .capsLock, layerMode == .letters, !isTypingInInlinePrompt else { return }
    let before = textDocumentProxy.documentContextBeforeInput ?? ""
    let trimmed = before.trimmingCharacters(in: .whitespaces)
    let shouldCap =
      trimmed.isEmpty
      || before.hasSuffix("\n")
      || before.hasSuffix(". ")
      || before.hasSuffix("! ")
      || before.hasSuffix("? ")
    let nextMode: ShiftMode = shouldCap ? .once : .lower
    if nextMode != shiftMode {
      shiftMode = nextMode
      updateShiftAppearance()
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

  private func scheduleSuggestionsRefresh(immediate: Bool) {
    suggestionDebounceWorkItem?.cancel()
    suggestionGeneration &+= 1
    let gen = suggestionGeneration

    if dictationPhase != .idle || pendingDictation != nil || !config.showSuggestions || isTypingInInlinePrompt {
      currentSuggestions = []
      currentSuggestionWord = ""
      updateTopBarLeftContent()
      return
    }

    let work = DispatchWorkItem { [weak self] in
      guard let self = self, self.suggestionGeneration == gen else { return }
      let before = self.textDocumentProxy.documentContextBeforeInput ?? ""
      let word = Self.extractTrailingWord(from: before)
      guard !word.isEmpty else {
        self.currentSuggestions = []
        self.currentSuggestionWord = ""
        self.updateTopBarLeftContent()
        return
      }
      let checkerLang = self.activeLanguage == "nl" ? "nl_NL" : "en_US"
      let lexiconSnapshot = self.lexiconEntries
      self.textCheckerQueue.async { [weak self] in
        guard let self = self else { return }
        let range = NSRange(location: 0, length: (word as NSString).length)
        var candidates: [String] = []
        let lowerWord = word.lowercased()
        let appendUnique: (String) -> Void = { item in
          let clean = item.trimmingCharacters(in: .whitespacesAndNewlines)
          guard !clean.isEmpty else { return }
          if !candidates.contains(where: { $0.caseInsensitiveCompare(clean) == .orderedSame }) {
            candidates.append(clean)
          }
        }
        // 1. iOS Text Replacements & Contacts (UILexicon) exact matches first, then prefixes.
        for entry in lexiconSnapshot where entry.input.caseInsensitiveCompare(word) == .orderedSame {
          appendUnique(entry.output)
          if candidates.count >= 3 { break }
        }
        if candidates.count < 3 && lowerWord.count >= 2 {
          for entry in lexiconSnapshot {
            if entry.input.lowercased().hasPrefix(lowerWord)
              || entry.output.lowercased().hasPrefix(lowerWord)
            {
              appendUnique(entry.output)
              if candidates.count >= 3 { break }
            }
          }
        }
        // 2. Native EN/NL completions from UITextChecker.
        if candidates.count < 3,
          let completions = self.textChecker.completions(
            forPartialWordRange: range,
            in: word,
            language: checkerLang
          )
        {
          for comp in completions {
            appendUnique(comp)
            if candidates.count >= 3 { break }
          }
        }
        // 3. Spell-check guesses for misspelled words.
        if candidates.count < 3 {
          let misspelled = self.textChecker.rangeOfMisspelledWord(
            in: word,
            range: range,
            startingAt: 0,
            wrap: false,
            language: checkerLang
          )
          if misspelled.location != NSNotFound,
            let guesses = self.textChecker.guesses(
              forWordRange: misspelled,
              in: word,
              language: checkerLang
            )
          {
            for guess in guesses {
              appendUnique(guess)
              if candidates.count >= 3 { break }
            }
          }
        }
        let finalCandidates = Array(candidates.prefix(3))
        DispatchQueue.main.async { [weak self] in
          guard let self = self, self.suggestionGeneration == gen else { return }
          self.currentSuggestionWord = word
          self.currentSuggestions = finalCandidates
          self.updateTopBarLeftContent()
        }
      }
    }
    suggestionDebounceWorkItem = work
    if immediate {
      work.perform()
    } else {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.045, execute: work)
    }
  }

  private func handleQuickPasteTapped() {
    triggerHaptic()
    let isOtpField = textDocumentProxy.textContentType == .oneTimeCode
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
      idleStatusLabel.isHidden = true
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
      idleStatusLabel.isHidden = true
      quickPasteButton.isHidden = true
      pendingDictationButton.isHidden = false
      return
    }
    pendingDictationButton.isHidden = true

    if config.showSuggestions && !isTypingInInlinePrompt && !currentSuggestions.isEmpty {
      idleStatusLabel.isHidden = true
      quickPasteButton.isHidden = true
      suggestionsStack.isHidden = false
      UIView.performWithoutAnimation {
        for (idx, btn) in suggestionButtons.enumerated() {
          if idx < currentSuggestions.count {
            btn.setTitle(currentSuggestions[idx], for: .normal)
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
    let isOtpField = textDocumentProxy.textContentType == .oneTimeCode
    if !isTypingInInlinePrompt, let otp = quickPasteOtpCode, (hasFreshPaste || isOtpField) {
      idleStatusLabel.isHidden = true
      quickPasteButton.isHidden = false
      quickPasteButton.setTitle("Code · \(otp)", for: .normal)
      quickPasteButton.setTitleColor(p.accentBg, for: .normal)
      quickPasteButton.backgroundColor = p.accentBg.withAlphaComponent(0.18)
      return
    }
    if !isTypingInInlinePrompt, hasFreshPaste, let clip = quickPasteText, !clip.isEmpty {
      idleStatusLabel.isHidden = true
      quickPasteButton.isHidden = false
      let preview = String(clip.replacingOccurrences(of: "\n", with: " ").prefix(22))
      let suffix = clip.count > 22 ? "…" : ""
      quickPasteButton.setTitle("Paste · \(preview)\(suffix)", for: .normal)
      quickPasteButton.setTitleColor(p.textPrimary, for: .normal)
      quickPasteButton.backgroundColor = p.modifierBg
      return
    }

    quickPasteButton.isHidden = true
    idleStatusLabel.isHidden = isTypingInInlinePrompt
    idleStatusLabel.text = activeLanguage == "nl" ? "Dovo · NL" : "Dovo · EN"
  }

  private func handleSuggestionTapped(at index: Int) {
    guard currentSuggestions.indices.contains(index) else { return }
    let suggestion = currentSuggestions[index]
    let word = currentSuggestionWord
    triggerHaptic()
    ownEditTimestamp = CACurrentMediaTime()
    for _ in 0..<word.count {
      textDocumentProxy.deleteBackward()
    }
    textDocumentProxy.insertText(suggestion + " ")
    currentSuggestions = []
    currentSuggestionWord = ""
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
    triggerHaptic()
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
        threadAttachment = store.readClipboardAttachment(hasFullAccess: hasFullAccess)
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
    updateHeights()
    updateReturnKeyAppearance(force: true)
    rebuildOverlay()
    scheduleSuggestionsRefresh(immediate: true)
  }

  private func currentFieldText() -> String {
    let before = textDocumentProxy.documentContextBeforeInput ?? ""
    let after = textDocumentProxy.documentContextAfterInput ?? ""
    return (before + after).trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private func rebuildOverlay() {
    overlayContainer.subviews.forEach { $0.removeFromSuperview() }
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
    updateHeights()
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

  private func makeOverlayHeader(title: String, trailing: UIView? = nil) -> UIView {
    let p = palette
    let header = UIView()
    header.translatesAutoresizingMaskIntoConstraints = false
    header.heightAnchor.constraint(equalToConstant: 32).isActive = true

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
    closeBtn.tintColor = p.textSecondary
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
      label.leadingAnchor.constraint(equalTo: header.leadingAnchor, constant: 10),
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
      ])
    }
    return header
  }

  private func embedScrollList(header: UIView, contentStack: UIStackView) {
    let scroll = UIScrollView()
    scroll.translatesAutoresizingMaskIntoConstraints = false
    scroll.showsVerticalScrollIndicator = true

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
    btn.setTitleColor(highlighted ? .black : p.textPrimary, for: .normal)
    btn.backgroundColor = highlighted ? p.accentBg : p.surfaceElevated
    btn.layer.cornerRadius = 8
    btn.layer.cornerCurve = .continuous
    btn.layer.borderWidth = highlighted ? 0 : 1
    btn.layer.borderColor = p.border.cgColor
    btn.contentEdgeInsets = UIEdgeInsets(top: 6, left: 10, bottom: 6, right: 10)
    btn.addAction(UIAction { _ in action() }, for: .touchUpInside)
    return btn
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
        let displayText = subtitle != nil ? "[\(subtitle!)] \(preview)" : preview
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
    let headerTitle = machine != nil ? "Quick AI · \(machine!.name)" : "Quick AI"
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
      actions.addArrangedSubview(
        makePillButton(title: "Back", highlighted: false) { [weak self] in
          self?.quickAiCustomMode = false
          self?.updateReturnKeyAppearance(force: true)
          self?.rebuildOverlay()
        }
      )
      actions.addArrangedSubview(
        makePillButton(title: "Run Quick AI", highlighted: true) { [weak self] in
          guard let self = self else { return }
          let q = self.quickAiCustomPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
          guard !q.isEmpty else { return }
          self.quickAiCustomMode = false
          self.updateReturnKeyAppearance(force: true)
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
        self?.quickAiCustomPrompt = ""
        self?.updateReturnKeyAppearance(force: true)
        self?.rebuildOverlay()
      }
    )
    stack.addArrangedSubview(row1)
    stack.addArrangedSubview(row2)
    stack.addArrangedSubview(row3)
    embedScrollList(header: header, contentStack: stack)
  }

  private func runQuickAiTransform(_ instruction: String) {
    let contextText = currentFieldText().isEmpty ? (UIPasteboard.general.string ?? "") : currentFieldText()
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

  // MARK: - Quick-Start Thread Overlay (No Project default, All Projects across Machines, Model, Attachment)

  private func refreshQuickThreadPromptUI() {
    let p = palette
    if let label = threadPromptLabel {
      if threadPromptText.isEmpty {
        label.text = "Type a prompt below or tap Paste…"
        label.textColor = p.textMuted
      } else {
        label.text = threadPromptText + "▎"
        label.textColor = p.textPrimary
      }
    }
    if let btn = threadStartButton {
      let hasText = !threadPromptText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      let hasAttachment = includeThreadAttachment && threadAttachment != nil
      let online = selectedMachine()?.online == true
      let ready = !threadBusy && online && (hasText || hasAttachment)
      btn.isEnabled = ready
      btn.backgroundColor = ready ? p.accentBg : p.modifierBg
      btn.tintColor = ready ? .black : p.textMuted
    }
  }

  private func buildQuickThreadOverlay() {
    let p = palette
    threadPromptLabel = nil
    threadStartButton = nil

    let trailingStack = makeRowStack(spacing: 6)
    if let createdId = threadCreatedId, let createdMachine = threadCreatedMachineId {
      trailingStack.addArrangedSubview(
        makePillButton(title: "Open ↗", highlighted: true) { [weak self] in
          self?.openHostURL("dovo://keyboard-thread?taskId=\(createdId)&runtimeId=\(createdMachine)")
        }
      )
    } else {
      if hasFullAccess {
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
      }
      if !threadPromptText.isEmpty {
        trailingStack.addArrangedSubview(
          makePillButton(title: "Clear", highlighted: false) { [weak self] in
            self?.triggerHaptic()
            self?.threadPromptText = ""
            self?.threadStatusMessage = nil
            self?.rebuildOverlay()
          }
        )
      }
    }
    let header = makeOverlayHeader(title: "New thread", trailing: trailingStack)
    let stack = UIStackView()

    if !hasFullAccess {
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

    let project = selectedProject()
    let model = selectedModel()

    let promptCard = UIView()
    promptCard.backgroundColor = p.surfaceElevated
    promptCard.layer.cornerRadius = 11
    promptCard.layer.cornerCurve = .continuous
    promptCard.layer.borderWidth = 1
    promptCard.layer.borderColor = p.border.cgColor
    promptCard.translatesAutoresizingMaskIntoConstraints = false

    let promptLabel = UILabel()
    promptLabel.font = .systemFont(ofSize: 14, weight: .regular)
    promptLabel.numberOfLines = 3
    promptLabel.lineBreakMode = .byTruncatingHead
    promptLabel.translatesAutoresizingMaskIntoConstraints = false
    promptCard.addSubview(promptLabel)
    NSLayoutConstraint.activate([
      promptLabel.topAnchor.constraint(equalTo: promptCard.topAnchor, constant: 8),
      promptLabel.bottomAnchor.constraint(equalTo: promptCard.bottomAnchor, constant: -8),
      promptLabel.leadingAnchor.constraint(equalTo: promptCard.leadingAnchor, constant: 10),
      promptLabel.trailingAnchor.constraint(equalTo: promptCard.trailingAnchor, constant: -10),
      promptCard.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
    ])
    threadPromptLabel = promptLabel
    stack.addArrangedSubview(promptCard)

    if let status = threadStatusMessage {
      let statusLabel = UILabel()
      statusLabel.font = .systemFont(ofSize: 12, weight: .medium)
      statusLabel.numberOfLines = 2
      statusLabel.text = status
      statusLabel.textColor = threadCreatedId != nil ? p.accentBg : p.textSecondary
      stack.addArrangedSubview(statusLabel)
    }

    let footerRow = makeRowStack(spacing: 6)
    footerRow.alignment = .center

    let chipScroll = UIScrollView()
    chipScroll.showsHorizontalScrollIndicator = false
    chipScroll.translatesAutoresizingMaskIntoConstraints = false
    chipScroll.heightAnchor.constraint(equalToConstant: 32).isActive = true

    let chipStack = makeRowStack(spacing: 6)
    chipScroll.addSubview(chipStack)
    NSLayoutConstraint.activate([
      chipStack.topAnchor.constraint(equalTo: chipScroll.contentLayoutGuide.topAnchor),
      chipStack.bottomAnchor.constraint(equalTo: chipScroll.contentLayoutGuide.bottomAnchor),
      chipStack.leadingAnchor.constraint(equalTo: chipScroll.contentLayoutGuide.leadingAnchor),
      chipStack.trailingAnchor.constraint(equalTo: chipScroll.contentLayoutGuide.trailingAnchor),
      chipStack.heightAnchor.constraint(equalTo: chipScroll.frameLayoutGuide.heightAnchor),
    ])

    let projectLabel: String
    if let proj = project {
      projectLabel = proj.kind == "scratch" ? "No Project" : proj.name
    } else {
      projectLabel = "No Project"
    }
    chipStack.addArrangedSubview(
      makePillButton(title: projectLabel, highlighted: threadPickerMode == .project) { [weak self] in
        self?.threadPickerMode = (self?.threadPickerMode == .project) ? .none : .project
        self?.rebuildOverlay()
      }
    )

    let dot = machine.online ? "● " : "○ "
    chipStack.addArrangedSubview(
      makePillButton(title: "\(dot)\(machine.name)", highlighted: threadPickerMode == .machine) { [weak self] in
        self?.threadPickerMode = (self?.threadPickerMode == .machine) ? .none : .machine
        self?.rebuildOverlay()
      }
    )

    chipStack.addArrangedSubview(
      makePillButton(
        title: model?.label ?? "Default model",
        highlighted: threadPickerMode == .model
      ) { [weak self] in
        self?.threadPickerMode = (self?.threadPickerMode == .model) ? .none : .model
        self?.rebuildOverlay()
      }
    )

    let attachTitle: String
    if includeThreadAttachment, let att = threadAttachment {
      attachTitle = "📎 \(att.summary)"
    } else if threadAttachment != nil {
      attachTitle = "📎 Attach clip"
    } else {
      attachTitle = "📎 Clip"
    }
    chipStack.addArrangedSubview(
      makePillButton(title: attachTitle, highlighted: includeThreadAttachment && threadAttachment != nil) { [weak self] in
        guard let self = self else { return }
        self.triggerHaptic()
        if self.threadAttachment == nil {
          self.threadAttachment = self.store.readClipboardAttachment(hasFullAccess: self.hasFullAccess)
          self.includeThreadAttachment = self.threadAttachment != nil
        } else {
          self.includeThreadAttachment.toggle()
        }
        self.rebuildOverlay()
      }
    )

    let startBtn = UIButton(type: .system)
    startBtn.translatesAutoresizingMaskIntoConstraints = false
    startBtn.widthAnchor.constraint(equalToConstant: 32).isActive = true
    startBtn.heightAnchor.constraint(equalToConstant: 32).isActive = true
    startBtn.layer.cornerRadius = 16
    startBtn.accessibilityLabel = threadBusy ? "Starting thread" : "Start thread"
    startBtn.setImage(
      UIImage(
        systemName: threadBusy ? "hourglass" : "arrow.up",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .bold)
      ),
      for: .normal
    )
    startBtn.addAction(UIAction { [weak self] _ in self?.submitQuickThread() }, for: .touchUpInside)
    threadStartButton = startBtn

    footerRow.addArrangedSubview(chipScroll)
    footerRow.addArrangedSubview(startBtn)
    stack.addArrangedSubview(footerRow)

    refreshQuickThreadPromptUI()

    if threadPickerMode == .project {
      let modesRow = makeRowStack(spacing: 6)
      if let scratch = machine.projects.first(where: { $0.kind == "scratch" }) {
        modesRow.addArrangedSubview(
          makePillButton(title: "No Project", highlighted: project?.id == scratch.id) { [weak self] in
            self?.selectedProjectId = scratch.id
            self?.threadPickerMode = .none
            self?.rebuildOverlay()
          }
        )
      }
      if let autoProj = machine.projects.first(where: { $0.kind == "auto" }) {
        modesRow.addArrangedSubview(
          makePillButton(title: "Auto Scope", highlighted: project?.id == autoProj.id) { [weak self] in
            self?.selectedProjectId = autoProj.id
            self?.threadPickerMode = .none
            self?.rebuildOverlay()
          }
        )
      }
      if !modesRow.arrangedSubviews.isEmpty {
        stack.addArrangedSubview(modesRow)
      }

      for m in machines {
        let realProjects = m.projects.filter { $0.kind == "project" }
        for proj in realProjects {
          let mDot = m.online ? "● " : "○ "
          let branchPart = proj.branch.map { " · \($0)" } ?? ""
          let title = "\(proj.name)  \(mDot)\(m.name)\(branchPart)"
          let isSelected = m.id == machine.id && proj.id == project?.id
          let item = makePillButton(title: title, highlighted: isSelected) { [weak self] in
            guard let self = self else { return }
            let machineChanged = self.selectedMachineId != m.id
            self.selectedMachineId = m.id
            self.selectedProjectId = proj.id
            if machineChanged {
              self.selectedModelId = m.defaultModelId ?? m.models.first?.id
            }
            self.threadPickerMode = .none
            self.rebuildOverlay()
          }
          item.contentHorizontalAlignment = .left
          stack.addArrangedSubview(item)
        }
      }
    } else if threadPickerMode == .machine {
      for m in machines {
        let prefix = m.online ? "● " : "○ "
        let item = makePillButton(title: "\(prefix)\(m.name)", highlighted: m.id == machine.id) { [weak self] in
          guard let self = self else { return }
          self.selectedMachineId = m.id
          self.selectedProjectId =
            m.projects.first(where: { $0.kind == "scratch" })?.id ?? m.projects.first?.id
          self.selectedModelId = m.defaultModelId ?? m.models.first?.id
          self.threadPickerMode = .none
          self.rebuildOverlay()
        }
        item.contentHorizontalAlignment = .left
        stack.addArrangedSubview(item)
      }
    } else if threadPickerMode == .model {
      for mdl in machine.models {
        let item = makePillButton(title: mdl.label, highlighted: mdl.id == model?.id) { [weak self] in
          guard let self = self else { return }
          self.selectedModelId = mdl.id
          self.threadPickerMode = .none
          self.rebuildOverlay()
        }
        item.contentHorizontalAlignment = .left
        stack.addArrangedSubview(item)
      }
    }

    embedScrollList(header: header, contentStack: stack)
  }

  private func submitQuickThread() {
    guard !threadBusy else { return }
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
    let attachment = includeThreadAttachment ? threadAttachment : nil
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
          self.threadPromptText = ""
          self.includeThreadAttachment = false
          self.threadStatusMessage = "Started on \(machine.name). Tap Open ↗ to view."
        case .failure(let error):
          self.threadStatusMessage = error.localizedDescription
        }
        self.rebuildOverlay()
      }
    }
  }
}
