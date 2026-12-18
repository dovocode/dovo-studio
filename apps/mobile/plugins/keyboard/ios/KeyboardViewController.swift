import UIKit

private enum KeyboardLayer {
  case letters
  case numbers
  case symbols
}

private enum ShiftMode {
  case lower
  case once
  case capsLock
}

private enum OverlayPanel {
  case none
  case clipboard
  case snippets
  case quickAI
  case quickThread
}

private enum ThreadPickerMode {
  case none
  case machine
  case project
  case model
}

private struct KeyboardPalette {
  let background: UIColor
  let keyBg: UIColor
  let keyPressedBg: UIColor
  let modifierBg: UIColor
  let modifierPressedBg: UIColor
  let accentBg: UIColor
  let textPrimary: UIColor
  let textSecondary: UIColor
  let textMuted: UIColor
  let surface: UIColor
  let surfaceElevated: UIColor
  let border: UIColor
  let keyShadow: UIColor

  static func resolve(dark: Bool) -> KeyboardPalette {
    if dark {
      return KeyboardPalette(
        background: .clear,
        keyBg: UIColor(white: 1.0, alpha: 0.22),
        keyPressedBg: UIColor(white: 1.0, alpha: 0.36),
        modifierBg: UIColor(white: 1.0, alpha: 0.11),
        modifierPressedBg: UIColor(white: 1.0, alpha: 0.24),
        accentBg: UIColor(red: 0.435, green: 0.659, blue: 0.875, alpha: 1.0), // Dovo sky accent
        textPrimary: UIColor(red: 0.98, green: 0.98, blue: 0.99, alpha: 1.0),
        textSecondary: UIColor(red: 0.80, green: 0.80, blue: 0.84, alpha: 1.0),
        textMuted: UIColor(red: 0.56, green: 0.56, blue: 0.60, alpha: 1.0),
        surface: UIColor(red: 0.105, green: 0.105, blue: 0.120, alpha: 0.92),
        surfaceElevated: UIColor(white: 1.0, alpha: 0.08),
        border: UIColor(white: 1.0, alpha: 0.12),
        keyShadow: UIColor(white: 0.0, alpha: 0.35)
      )
    } else {
      return KeyboardPalette(
        background: .clear,
        keyBg: UIColor(white: 1.0, alpha: 0.96),
        keyPressedBg: UIColor(red: 0.86, green: 0.87, blue: 0.90, alpha: 1.0),
        modifierBg: UIColor(red: 0.678, green: 0.698, blue: 0.745, alpha: 0.72),
        modifierPressedBg: UIColor(red: 0.58, green: 0.60, blue: 0.65, alpha: 0.85),
        accentBg: UIColor(red: 0.16, green: 0.46, blue: 0.86, alpha: 1.0),
        textPrimary: UIColor(red: 0.08, green: 0.08, blue: 0.10, alpha: 1.0),
        textSecondary: UIColor(red: 0.28, green: 0.28, blue: 0.32, alpha: 1.0),
        textMuted: UIColor(red: 0.46, green: 0.46, blue: 0.50, alpha: 1.0),
        surface: UIColor(red: 0.95, green: 0.96, blue: 0.98, alpha: 0.94),
        surfaceElevated: UIColor.white,
        border: UIColor(white: 0.0, alpha: 0.10),
        keyShadow: UIColor(white: 0.0, alpha: 0.16)
      )
    }
  }
}

private final class KeyCapButton: UIButton {
  var keyId: String = ""
  var normalBg: UIColor = .clear {
    didSet { backgroundColor = isHighlighted ? pressedBg : normalBg }
  }
  var pressedBg: UIColor = .clear

  override var isHighlighted: Bool {
    didSet {
      backgroundColor = isHighlighted ? pressedBg : normalBg
    }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    layer.cornerRadius = 8.5
    layer.cornerCurve = .continuous
    layer.shadowOffset = CGSize(width: 0, height: 1)
    layer.shadowRadius = 0.5
    layer.shadowOpacity = 1.0
    clipsToBounds = false
    translatesAutoresizingMaskIntoConstraints = false
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }
}

final class KeyboardViewController: UIInputViewController {
  private let store = KeyboardSharedStore()
  private let textChecker = UITextChecker()
  private let haptic = UIImpactFeedbackGenerator(style: .light)

  private var config = KeyboardConfig.defaultValue
  private var catalog: KeyboardRuntimeCatalog?
  private var clipboardEntries: [KeyboardClipboardEntry] = []
  private var snippets: [KeyboardSnippet] = []
  private var pendingDictation: KeyboardPendingDictation?

  private var layerMode: KeyboardLayer = .letters
  private var shiftMode: ShiftMode = .lower
  private var activeOverlay: OverlayPanel = .none
  private var activeLanguage: String = "en"

  // Trackers for spacebar cursor scrub, double-space period, double-tap caps lock, repeat delete.
  private var lastShiftTapTime: TimeInterval = 0
  private var lastSpaceTapTime: TimeInterval = 0
  private var deleteRepeatTimer: Timer?
  private var spaceScrubAccumulator: CGFloat = 0
  private var isScrubbingSpace = false

  // Inline Quick-Start Thread state (typed directly via QWERTY below when drawer is open).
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
  private let suggestionsStack = UIStackView()
  private let toolbarButtonsStack = UIStackView()
  private let overlayContainer = UIView()
  private var overlayHeightConstraint: NSLayoutConstraint?
  private let keyGridStack = UIStackView()
  private let bottomStrip = UIView()
  private let globeButton = UIButton(type: .system)
  private let micButton = UIButton(type: .system)
  private var accentPopupView: UIView?
  private weak var threadPromptLabel: UILabel?
  private weak var threadStartButton: UIButton?
  private weak var quickAiPromptLabel: UILabel?

  // Key button references for dynamic label/shift updates.
  private var letterButtons: [KeyCapButton] = []
  private var shiftButton: KeyCapButton?
  private var returnButton: KeyCapButton?
  private var spacebarButton: KeyCapButton?
  private let spaceLangLabel = UILabel()

  private var palette: KeyboardPalette {
    let isDark =
      textDocumentProxy.keyboardAppearance == .dark
      || traitCollection.userInterfaceStyle == .dark
    return KeyboardPalette.resolve(dark: isDark)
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
    setupHierarchy()
    rebuildKeyRows()
    applyTheme()
    refreshSuggestions()
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    reloadSharedState()
    store.writeHeartbeat(hasFullAccess: hasFullAccess)
    updateGlobeVisibility()
    updateReturnKeyAppearance()
    applyTheme()
    refreshSuggestions()
    if activeOverlay != .none {
      rebuildOverlay()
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
    updateReturnKeyAppearance()
    applyAutoCapitalizationIfNeeded()
    refreshSuggestions()
  }

  private func reloadSharedState() {
    config = store.loadConfig()
    activeLanguage = config.language == "nl" ? "nl" : "en"
    clipboardEntries = store.captureSystemClipboardIfNeeded(
      hasFullAccess: hasFullAccess,
      enabled: config.clipboardCaptureEnabled
    )
    snippets = store.loadSnippets()
    catalog = store.loadCatalog()
    pendingDictation = store.peekPendingDictation()
    ensureValidThreadSelections()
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

  // MARK: - View Hierarchy

  private func setupHierarchy() {
    // Keep view.translatesAutoresizingMaskIntoConstraints = true so UIKit stretches
    // UIInputViewController.view to the full screen width across every iPhone/iPad size.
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
      rootStack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 4),
      rootStack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -4),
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

    keyGridStack.axis = .vertical
    keyGridStack.alignment = .fill
    keyGridStack.spacing = 11
    keyGridStack.distribution = .fillEqually
    keyGridStack.translatesAutoresizingMaskIntoConstraints = false
    let gridHeight = keyGridStack.heightAnchor.constraint(equalToConstant: 212)
    gridHeight.priority = .defaultHigh
    gridHeight.isActive = true
    rootStack.addArrangedSubview(keyGridStack)

    setupBottomStrip()
    rootStack.addArrangedSubview(bottomStrip)
  }

  private func desiredHeight() -> CGFloat {
    let stripH: CGFloat = needsInputModeSwitchKey ? 38 : 0
    let stripGap: CGFloat = needsInputModeSwitchKey ? 6 : 0
    let overlayGap: CGFloat = activeOverlay == .none ? 0 : 6
    let base: CGFloat = 38 + 6 + 212 + stripGap + stripH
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

    suggestionsStack.axis = .horizontal
    suggestionsStack.spacing = 4
    suggestionsStack.distribution = .fillEqually
    suggestionsStack.translatesAutoresizingMaskIntoConstraints = false

    toolbarButtonsStack.axis = .horizontal
    toolbarButtonsStack.spacing = 4
    toolbarButtonsStack.alignment = .center
    toolbarButtonsStack.translatesAutoresizingMaskIntoConstraints = false

    topBar.addSubview(suggestionsStack)
    topBar.addSubview(toolbarButtonsStack)

    NSLayoutConstraint.activate([
      suggestionsStack.leadingAnchor.constraint(equalTo: topBar.leadingAnchor, constant: 4),
      suggestionsStack.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
      suggestionsStack.heightAnchor.constraint(equalToConstant: 32),

      toolbarButtonsStack.leadingAnchor.constraint(
        greaterThanOrEqualTo: suggestionsStack.trailingAnchor,
        constant: 6
      ),
      toolbarButtonsStack.trailingAnchor.constraint(equalTo: topBar.trailingAnchor, constant: -4),
      toolbarButtonsStack.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
      toolbarButtonsStack.heightAnchor.constraint(equalToConstant: 32),
    ])
    suggestionsStack.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    toolbarButtonsStack.setContentHuggingPriority(.required, for: .horizontal)

    rebuildToolbarButtons()
  }

  private func rebuildToolbarButtons() {
    toolbarButtonsStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
    let buttons: [(String, OverlayPanel, String)] = [
      ("doc.on.clipboard", .clipboard, "Clipboard"),
      ("bolt.fill", .snippets, "Snippets"),
      ("sparkles", .quickAI, "Quick AI"),
      ("plus.bubble.fill", .quickThread, "New Thread"),
    ]
    for (symbol, panel, label) in buttons {
      if panel == .quickAI && !config.quickAiEnabled { continue }
      if panel == .quickThread && !config.quickThreadEnabled { continue }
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
      let isActive = activeOverlay == panel
      btn.backgroundColor = isActive ? palette.accentBg.withAlphaComponent(0.26) : palette.modifierBg
      btn.tintColor = isActive ? palette.accentBg : palette.textPrimary
      btn.addAction(
        UIAction { [weak self] _ in
          self?.toggleOverlay(panel)
        },
        for: .touchUpInside
      )
      toolbarButtonsStack.addArrangedSubview(btn)
    }
    // Compact Dovo Dictation trigger in toolbar (avoids duplicating iOS's bottom-right mic icon).
    let dictateBtn = UIButton(type: .system)
    dictateBtn.setImage(
      UIImage(systemName: "mic.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .medium)),
      for: .normal
    )
    dictateBtn.accessibilityLabel = "Dovo Dictation"
    dictateBtn.layer.cornerRadius = 9
    dictateBtn.layer.cornerCurve = .continuous
    dictateBtn.translatesAutoresizingMaskIntoConstraints = false
    dictateBtn.widthAnchor.constraint(equalToConstant: 34).isActive = true
    dictateBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true
    dictateBtn.backgroundColor = palette.modifierBg
    dictateBtn.tintColor = palette.textPrimary
    dictateBtn.addAction(
      UIAction { [weak self] _ in
        self?.handleMicTapped()
      },
      for: .touchUpInside
    )
    toolbarButtonsStack.addArrangedSubview(dictateBtn)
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

  // MARK: - Key Grid (Exact Screenshot Layout)

  private func rebuildKeyRows() {
    dismissAccentPopup()
    keyGridStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
    letterButtons.removeAll()
    shiftButton = nil
    returnButton = nil
    spacebarButton = nil

    switch layerMode {
    case .letters:
      addCharacterRow(["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"], inset: 0)
      addCharacterRow(["a", "s", "d", "f", "g", "h", "j", "k", "l"], inset: 18)
      addThirdLetterRow()
      addBottomKeyRow(modeSwitchTitle: "123")
    case .numbers:
      addCharacterRow(["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"], inset: 0)
      addCharacterRow(["-", "/", ":", ";", "(", ")", "€", "&", "@", "\""], inset: 0)
      addThirdSymbolRow(subSwitchTitle: "#+=")
      addBottomKeyRow(modeSwitchTitle: "ABC")
    case .symbols:
      addCharacterRow(["[", "]", "{", "}", "#", "%", "^", "*", "+", "="], inset: 0)
      addCharacterRow(["_", "\\", "|", "~", "<", ">", "$", "£", "¥", "•"], inset: 0)
      addThirdSymbolRow(subSwitchTitle: "123")
      addBottomKeyRow(modeSwitchTitle: "ABC")
    }
    applyTheme()
    updateShiftAppearance()
    updateReturnKeyAppearance()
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

  private func addCharacterRow(_ keys: [String], inset: CGFloat) {
    let container = UIView()
    container.translatesAutoresizingMaskIntoConstraints = false
    let row = makeRowStack(spacing: 6)
    row.distribution = .fillEqually
    container.addSubview(row)
    NSLayoutConstraint.activate([
      row.topAnchor.constraint(equalTo: container.topAnchor),
      row.bottomAnchor.constraint(equalTo: container.bottomAnchor),
      row.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: inset),
      row.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -inset),
    ])
    for ch in keys {
      let btn = createCharacterButton(ch)
      row.addArrangedSubview(btn)
    }
    keyGridStack.addArrangedSubview(container)
  }

  private func addThirdLetterRow() {
    let row = makeRowStack(spacing: 6)

    let shift = createModifierButton(symbol: "shift", title: nil, accessibility: "Shift")
    shift.addAction(UIAction { [weak self] _ in self?.handleShiftTap() }, for: .touchUpInside)
    shiftButton = shift

    let lettersStack = makeRowStack(spacing: 6)
    lettersStack.distribution = .fillEqually
    for ch in ["z", "x", "c", "v", "b", "n", "m"] {
      lettersStack.addArrangedSubview(createCharacterButton(ch))
    }

    let backspace = createBackspaceButton()

    row.addArrangedSubview(shift)
    row.addArrangedSubview(lettersStack)
    row.addArrangedSubview(backspace)

    shift.widthAnchor.constraint(equalTo: row.widthAnchor, multiplier: 0.132).isActive = true
    backspace.widthAnchor.constraint(equalTo: row.widthAnchor, multiplier: 0.132).isActive = true
    keyGridStack.addArrangedSubview(row)
  }

  private func addThirdSymbolRow(subSwitchTitle: String) {
    let row = makeRowStack(spacing: 6)

    let subBtn = createModifierButton(symbol: nil, title: subSwitchTitle, accessibility: subSwitchTitle)
    subBtn.addAction(
      UIAction { [weak self] _ in
        guard let self = self else { return }
        self.triggerHaptic()
        self.layerMode = (self.layerMode == .numbers) ? .symbols : .numbers
        self.rebuildKeyRows()
      },
      for: .touchUpInside
    )

    let punctStack = makeRowStack(spacing: 6)
    punctStack.distribution = .fillEqually
    for ch in [".", ",", "?", "!", "'"] {
      punctStack.addArrangedSubview(createCharacterButton(ch))
    }

    let backspace = createBackspaceButton()

    row.addArrangedSubview(subBtn)
    row.addArrangedSubview(punctStack)
    row.addArrangedSubview(backspace)

    subBtn.widthAnchor.constraint(equalTo: row.widthAnchor, multiplier: 0.145).isActive = true
    backspace.widthAnchor.constraint(equalTo: row.widthAnchor, multiplier: 0.145).isActive = true
    keyGridStack.addArrangedSubview(row)
  }

  private func addBottomKeyRow(modeSwitchTitle: String) {
    let row = makeRowStack(spacing: 6)

    let modeBtn = createModifierButton(symbol: nil, title: modeSwitchTitle, accessibility: modeSwitchTitle)
    modeBtn.titleLabel?.font = .systemFont(ofSize: 16, weight: .medium)
    modeBtn.addAction(
      UIAction { [weak self] _ in
        guard let self = self else { return }
        self.triggerHaptic()
        self.layerMode = (self.layerMode == .letters) ? .numbers : .letters
        self.rebuildKeyRows()
      },
      for: .touchUpInside
    )

    let space = KeyCapButton(type: .custom)
    space.keyId = "space"
    space.accessibilityLabel = "Space"
    space.addAction(UIAction { [weak self] _ in self?.handleSpaceTap() }, for: .touchUpInside)

    // Right-aligned "EN NL" bilingual badge matching Dominic's screenshot.
    spaceLangLabel.translatesAutoresizingMaskIntoConstraints = false
    spaceLangLabel.isUserInteractionEnabled = true
    space.addSubview(spaceLangLabel)
    NSLayoutConstraint.activate([
      spaceLangLabel.trailingAnchor.constraint(equalTo: space.trailingAnchor, constant: -10),
      spaceLangLabel.bottomAnchor.constraint(equalTo: space.bottomAnchor, constant: -5),
    ])
    let langTap = UITapGestureRecognizer(target: self, action: #selector(handleLanguageSwitchTap))
    spaceLangLabel.addGestureRecognizer(langTap)

    // Hold + drag on spacebar scrubs cursor smoothly.
    let pan = UIPanGestureRecognizer(target: self, action: #selector(handleSpacebarPan(_:)))
    pan.cancelsTouchesInView = true
    space.addGestureRecognizer(pan)
    spacebarButton = space

    let ret = createModifierButton(symbol: "return", title: nil, accessibility: "Return")
    ret.addAction(UIAction { [weak self] _ in self?.handleReturnTap() }, for: .touchUpInside)
    returnButton = ret

    row.addArrangedSubview(modeBtn)
    row.addArrangedSubview(space)
    row.addArrangedSubview(ret)

    modeBtn.widthAnchor.constraint(equalTo: row.widthAnchor, multiplier: 0.215).isActive = true
    ret.widthAnchor.constraint(equalTo: row.widthAnchor, multiplier: 0.225).isActive = true

    keyGridStack.addArrangedSubview(row)
    updateLanguageBadge()
  }

  private func createCharacterButton(_ baseChar: String) -> KeyCapButton {
    let btn = KeyCapButton(type: .custom)
    btn.keyId = baseChar
    btn.setTitle(displayTitle(for: baseChar), for: .normal)
    btn.titleLabel?.font = .systemFont(ofSize: 24, weight: .regular)
    btn.addAction(
      UIAction { [weak self] _ in
        self?.handleCharacterTap(baseChar)
      },
      for: .touchUpInside
    )
    if Self.accentMap[baseChar.lowercased()] != nil {
      let longPress = UILongPressGestureRecognizer(
        target: self,
        action: #selector(handleKeyLongPress(_:))
      )
      longPress.minimumPressDuration = 0.32
      btn.addGestureRecognizer(longPress)
    }
    letterButtons.append(btn)
    return btn
  }

  private func createModifierButton(symbol: String?, title: String?, accessibility: String) -> KeyCapButton {
    let btn = KeyCapButton(type: .custom)
    btn.accessibilityLabel = accessibility
    if let symbol = symbol {
      btn.setImage(
        UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .medium)),
        for: .normal
      )
    }
    if let title = title {
      btn.setTitle(title, for: .normal)
      btn.titleLabel?.font = .systemFont(ofSize: 15, weight: .medium)
    }
    return btn
  }

  private func createBackspaceButton() -> KeyCapButton {
    let btn = createModifierButton(symbol: "delete.left", title: nil, accessibility: "Delete")
    btn.addAction(
      UIAction { [weak self] _ in
        self?.handleBackspaceStep()
      },
      for: .touchDown
    )
    let hold = UILongPressGestureRecognizer(target: self, action: #selector(handleBackspaceHold(_:)))
    hold.minimumPressDuration = 0.28
    btn.addGestureRecognizer(hold)
    return btn
  }

  private func displayTitle(for baseChar: String) -> String {
    guard layerMode == .letters else { return baseChar }
    return shiftMode == .lower ? baseChar.lowercased() : baseChar.uppercased()
  }

  private func updateShiftAppearance() {
    for btn in letterButtons {
      btn.setTitle(displayTitle(for: btn.keyId), for: .normal)
    }
    guard let shift = shiftButton else { return }
    let symbol: String
    switch shiftMode {
    case .lower:
      symbol = "shift"
    case .once:
      symbol = "shift.fill"
    case .capsLock:
      symbol = "capslock.fill"
    }
    shift.setImage(
      UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .medium)),
      for: .normal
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
    spaceLangLabel.attributedText = attr
  }

  private func updateReturnKeyAppearance() {
    guard let ret = returnButton else { return }
    if activeOverlay == .quickThread {
      ret.setImage(
        UIImage(systemName: "arrow.up", withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)),
        for: .normal
      )
      ret.setTitle(nil, for: .normal)
      ret.normalBg = palette.accentBg
      ret.tintColor = .black
      return
    }
    if activeOverlay == .quickAI && quickAiCustomMode {
      ret.setImage(
        UIImage(systemName: "sparkles", withConfiguration: UIImage.SymbolConfiguration(pointSize: 16, weight: .semibold)),
        for: .normal
      )
      ret.setTitle(nil, for: .normal)
      ret.normalBg = palette.accentBg
      ret.tintColor = .black
      return
    }
    ret.normalBg = palette.modifierBg
    ret.tintColor = palette.textPrimary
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
    ret.setImage(
      UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .medium)),
      for: .normal
    )
    ret.setTitle(nil, for: .normal)
  }

  private func applyTheme() {
    let p = palette
    view.backgroundColor = p.background
    inputView?.backgroundColor = .clear
    overlayContainer.backgroundColor = p.surface
    overlayContainer.layer.borderWidth = 1
    overlayContainer.layer.borderColor = p.border.cgColor

    for btn in letterButtons {
      btn.normalBg = p.keyBg
      btn.pressedBg = p.keyPressedBg
      btn.setTitleColor(p.textPrimary, for: .normal)
      btn.layer.shadowColor = p.keyShadow.cgColor
    }
    for row in keyGridStack.arrangedSubviews {
      applyThemeToSubviews(row, palette: p)
    }
    if let space = spacebarButton {
      space.normalBg = p.keyBg
      space.pressedBg = p.keyPressedBg
      space.layer.shadowColor = p.keyShadow.cgColor
    }
    globeButton.tintColor = p.textPrimary
    micButton.tintColor = p.textPrimary
    updateLanguageBadge()
    updateShiftAppearance()
    updateReturnKeyAppearance()
    rebuildToolbarButtons()
  }

  private func applyThemeToSubviews(_ root: UIView, palette p: KeyboardPalette) {
    for sub in root.subviews {
      if let btn = sub as? KeyCapButton {
        if btn !== spacebarButton && !letterButtons.contains(btn) {
          btn.normalBg = p.modifierBg
          btn.pressedBg = p.modifierPressedBg
          btn.setTitleColor(p.textPrimary, for: .normal)
          btn.tintColor = p.textPrimary
          btn.layer.shadowColor = p.keyShadow.cgColor
        }
      } else {
        applyThemeToSubviews(sub, palette: p)
      }
    }
  }

  // MARK: - Key Input Routing (Host App vs Inline Quick Thread / Quick AI Prompt)

  private var isTypingInInlinePrompt: Bool {
    activeOverlay == .quickThread || (activeOverlay == .quickAI && quickAiCustomMode)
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
      rebuildOverlay()
      return
    }
    textDocumentProxy.insertText(text)
    refreshSuggestions()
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
        rebuildOverlay()
      }
      return
    }
    textDocumentProxy.deleteBackward()
    applyAutoCapitalizationIfNeeded()
    refreshSuggestions()
  }

  private func triggerHaptic() {
    if config.hapticFeedback {
      haptic.impactOccurred()
    }
  }

  private func handleCharacterTap(_ baseChar: String) {
    dismissAccentPopup()
    triggerHaptic()
    let output = displayTitle(for: baseChar)
    insertTypedText(output)
    if shiftMode == .once {
      shiftMode = .lower
      updateShiftAppearance()
    }
  }

  private func handleShiftTap() {
    triggerHaptic()
    let now = Date().timeIntervalSince1970
    switch shiftMode {
    case .lower:
      shiftMode = .once
    case .once:
      shiftMode = (now - lastShiftTapTime < 0.38) ? .capsLock : .lower
    case .capsLock:
      shiftMode = .lower
    }
    lastShiftTapTime = now
    updateShiftAppearance()
  }

  private func handleSpaceTap() {
    dismissAccentPopup()
    triggerHaptic()
    let now = Date().timeIntervalSince1970
    if !isTypingInInlinePrompt,
      now - lastSpaceTapTime < 0.32,
      let before = textDocumentProxy.documentContextBeforeInput,
      before.hasSuffix(" "),
      before.count >= 2
    {
      let prevChar = before[before.index(before.endIndex, offsetBy: -2)]
      if prevChar.isLetter || prevChar.isNumber {
        textDocumentProxy.deleteBackward()
        textDocumentProxy.insertText(". ")
        lastSpaceTapTime = 0
        applyAutoCapitalizationIfNeeded()
        refreshSuggestions()
        return
      }
    }
    lastSpaceTapTime = now
    insertTypedText(" ")
    if layerMode != .letters {
      layerMode = .letters
      rebuildKeyRows()
    }
  }

  private func handleReturnTap() {
    triggerHaptic()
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
    textDocumentProxy.insertText("\n")
    applyAutoCapitalizationIfNeeded()
    refreshSuggestions()
  }

  private func handleBackspaceStep() {
    triggerHaptic()
    deleteBackwardChar()
  }

  @objc private func handleBackspaceHold(_ gesture: UILongPressGestureRecognizer) {
    switch gesture.state {
    case .began:
      deleteRepeatTimer?.invalidate()
      deleteRepeatTimer = Timer.scheduledTimer(withTimeInterval: 0.085, repeats: true) { [weak self] _ in
        self?.deleteBackwardChar()
      }
    case .ended, .cancelled, .failed:
      deleteRepeatTimer?.invalidate()
      deleteRepeatTimer = nil
    default:
      break
    }
  }

  @objc private func handleLanguageSwitchTap() {
    triggerHaptic()
    activeLanguage = (activeLanguage == "en") ? "nl" : "en"
    config.language = activeLanguage
    config.secondaryLanguage = (activeLanguage == "en") ? "nl" : "en"
    store.saveConfig(config)
    updateLanguageBadge()
    refreshSuggestions()
  }

  @objc private func handleSpacebarPan(_ gesture: UIPanGestureRecognizer) {
    guard !isTypingInInlinePrompt else { return }
    let translation = gesture.translation(in: view)
    switch gesture.state {
    case .began:
      isScrubbingSpace = true
      spaceScrubAccumulator = 0
    case .changed:
      spaceScrubAccumulator += translation.x
      gesture.setTranslation(.zero, in: view)
      let step: CGFloat = 10
      while abs(spaceScrubAccumulator) >= step {
        let dir = spaceScrubAccumulator > 0 ? 1 : -1
        textDocumentProxy.adjustTextPosition(byCharacterOffset: dir)
        spaceScrubAccumulator -= CGFloat(dir) * step
      }
    case .ended, .cancelled, .failed:
      isScrubbingSpace = false
      spaceScrubAccumulator = 0
    default:
      break
    }
  }

  // MARK: - Long-Press Accents Popup

  @objc private func handleKeyLongPress(_ gesture: UILongPressGestureRecognizer) {
    guard gesture.state == .began, let btn = gesture.view as? KeyCapButton else { return }
    guard let variants = Self.accentMap[btn.keyId.lowercased()], !variants.isEmpty else { return }
    triggerHaptic()
    showAccentPopup(for: btn, variants: variants)
  }

  private func showAccentPopup(for anchor: KeyCapButton, variants: [String]) {
    dismissAccentPopup()
    let p = palette
    let popup = UIView()
    popup.backgroundColor = p.surfaceElevated
    popup.layer.cornerRadius = 10
    popup.layer.cornerCurve = .continuous
    popup.layer.borderWidth = 1
    popup.layer.borderColor = p.border.cgColor
    popup.layer.shadowColor = UIColor.black.cgColor
    popup.layer.shadowOpacity = 0.35
    popup.layer.shadowRadius = 8
    popup.layer.shadowOffset = CGSize(width: 0, height: 4)
    popup.translatesAutoresizingMaskIntoConstraints = false

    let stack = UIStackView()
    stack.axis = .horizontal
    stack.spacing = 4
    stack.translatesAutoresizingMaskIntoConstraints = false
    popup.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: popup.topAnchor, constant: 4),
      stack.bottomAnchor.constraint(equalTo: popup.bottomAnchor, constant: -4),
      stack.leadingAnchor.constraint(equalTo: popup.leadingAnchor, constant: 6),
      stack.trailingAnchor.constraint(equalTo: popup.trailingAnchor, constant: -6),
    ])

    let upper = shiftMode != .lower
    for ch in variants {
      let display = upper ? ch.uppercased() : ch
      let item = UIButton(type: .system)
      item.setTitle(display, for: .normal)
      item.setTitleColor(p.textPrimary, for: .normal)
      item.titleLabel?.font = .systemFont(ofSize: 20, weight: .medium)
      item.widthAnchor.constraint(equalToConstant: 32).isActive = true
      item.heightAnchor.constraint(equalToConstant: 36).isActive = true
      item.addAction(
        UIAction { [weak self] _ in
          guard let self = self else { return }
          self.triggerHaptic()
          self.insertTypedText(display)
          if self.shiftMode == .once {
            self.shiftMode = .lower
            self.updateShiftAppearance()
          }
          self.dismissAccentPopup()
        },
        for: .touchUpInside
      )
      stack.addArrangedSubview(item)
    }

    view.addSubview(popup)
    let anchorFrame = anchor.convert(anchor.bounds, to: view)
    let centerConstraint = popup.centerXAnchor.constraint(equalTo: view.leadingAnchor, constant: anchorFrame.midX)
    centerConstraint.priority = .defaultHigh
    NSLayoutConstraint.activate([
      centerConstraint,
      popup.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 8),
      popup.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -8),
      popup.bottomAnchor.constraint(equalTo: view.topAnchor, constant: max(46, anchorFrame.minY - 4)),
    ])
    accentPopupView = popup
  }

  private func dismissAccentPopup() {
    accentPopupView?.removeFromSuperview()
    accentPopupView = nil
  }

  // MARK: - Auto-Capitalization & EN/NL Suggestions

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
    shiftMode = shouldCap ? .once : .lower
    updateShiftAppearance()
  }

  private func currentWordBeforeCursor() -> String {
    guard let before = textDocumentProxy.documentContextBeforeInput else { return "" }
    let scalars = before.unicodeScalars
    var chars: [UnicodeScalar] = []
    for scalar in scalars.reversed() {
      if CharacterSet.letters.contains(scalar) || scalar == "'" || scalar == "-" {
        chars.append(scalar)
      } else {
        break
      }
    }
    return String(String.UnicodeScalarView(chars.reversed()))
  }

  private func refreshSuggestions() {
    suggestionsStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
    let p = palette

    // Pending dictation takes top priority in the suggestion bar for one-tap insertion.
    if let pending = pendingDictation {
      let btn = makeSuggestionPill("Insert dictation", accent: true) { [weak self] in
        guard let self = self else { return }
        self.triggerHaptic()
        self.insertTypedText(pending.text)
        self.store.clearPendingDictation()
        self.pendingDictation = nil
        self.refreshSuggestions()
      }
      suggestionsStack.addArrangedSubview(btn)
      return
    }

    guard config.showSuggestions, !isTypingInInlinePrompt else { return }
    let word = currentWordBeforeCursor()
    guard !word.isEmpty else {
      let label = UILabel()
      label.text = activeLanguage == "nl" ? "Dovo · NL" : "Dovo · EN"
      label.font = .systemFont(ofSize: 12, weight: .medium)
      label.textColor = p.textMuted
      suggestionsStack.addArrangedSubview(label)
      return
    }

    let checkerLang = activeLanguage == "nl" ? "nl_NL" : "en_US"
    let range = NSRange(location: 0, length: (word as NSString).length)
    var candidates: [String] = []
    if let completions = textChecker.completions(forPartialWordRange: range, in: word, language: checkerLang) {
      candidates.append(contentsOf: completions.prefix(3))
    }
    if candidates.count < 3 {
      let misspelled = textChecker.rangeOfMisspelledWord(
        in: word,
        range: range,
        startingAt: 0,
        wrap: false,
        language: checkerLang
      )
      if misspelled.location != NSNotFound,
        let guesses = textChecker.guesses(forWordRange: misspelled, in: word, language: checkerLang)
      {
        for guess in guesses where !candidates.contains(guess) {
          candidates.append(guess)
          if candidates.count >= 3 { break }
        }
      }
    }
    for suggestion in candidates.prefix(3) {
      let btn = makeSuggestionPill(suggestion, accent: false) { [weak self] in
        self?.acceptSuggestion(suggestion, replacing: word)
      }
      suggestionsStack.addArrangedSubview(btn)
    }
  }

  private func acceptSuggestion(_ suggestion: String, replacing currentWord: String) {
    triggerHaptic()
    for _ in 0..<currentWord.count {
      textDocumentProxy.deleteBackward()
    }
    textDocumentProxy.insertText(suggestion + " ")
    refreshSuggestions()
  }

  private func makeSuggestionPill(_ title: String, accent: Bool, action: @escaping () -> Void) -> UIButton {
    let p = palette
    let btn = UIButton(type: .system)
    btn.setTitle(title, for: .normal)
    btn.titleLabel?.font = .systemFont(ofSize: 13, weight: accent ? .semibold : .medium)
    btn.titleLabel?.lineBreakMode = .byTruncatingTail
    btn.setTitleColor(accent ? p.accentBg : p.textPrimary, for: .normal)
    btn.backgroundColor = accent ? p.accentBg.withAlphaComponent(0.18) : p.modifierBg
    btn.layer.cornerRadius = 8
    btn.layer.cornerCurve = .continuous
    btn.contentEdgeInsets = UIEdgeInsets(top: 4, left: 8, bottom: 4, right: 8)
    btn.addAction(UIAction { _ in action() }, for: .touchUpInside)
    return btn
  }

  // MARK: - Bottom Mic / Host App Deep Link

  private func handleMicTapped() {
    triggerHaptic()
    if let pending = store.peekPendingDictation() {
      insertTypedText(pending.text)
      store.clearPendingDictation()
      pendingDictation = nil
      refreshSuggestions()
      return
    }
    openHostURL("dovo://keyboard-dictate")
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
    rebuildToolbarButtons()
    updateHeights()
    updateReturnKeyAppearance()
    rebuildOverlay()
    refreshSuggestions()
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
            self.textDocumentProxy.insertText(entry.text)
            self.refreshSuggestions()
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
            self.textDocumentProxy.insertText(snippet.text)
            self.refreshSuggestions()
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
      promptLabel.text = quickAiCustomPrompt.isEmpty ? "Type a Quick AI prompt below, then tap ✨…" : quickAiCustomPrompt
      promptLabel.font = .systemFont(ofSize: 13)
      promptLabel.textColor = quickAiCustomPrompt.isEmpty ? p.textMuted : p.textPrimary
      promptLabel.numberOfLines = 2
      stack.addArrangedSubview(promptLabel)

      let actions = makeRowStack(spacing: 6)
      actions.addArrangedSubview(
        makePillButton(title: "Back", highlighted: false) { [weak self] in
          self?.quickAiCustomMode = false
          self?.updateReturnKeyAppearance()
          self?.rebuildOverlay()
        }
      )
      actions.addArrangedSubview(
        makePillButton(title: "Run Quick AI", highlighted: true) { [weak self] in
          guard let self = self else { return }
          let q = self.quickAiCustomPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
          guard !q.isEmpty else { return }
          self.quickAiCustomMode = false
          self.updateReturnKeyAppearance()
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
        self?.updateReturnKeyAppearance()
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

  // MARK: - Quick-Start Thread Overlay (Machine, All Projects, Model, Attachment)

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

    // Composer card: multi-line prompt input preview (never overwritten by status banners).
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

    // Optional inline status / error / success banner.
    if let status = threadStatusMessage {
      let statusLabel = UILabel()
      statusLabel.font = .systemFont(ofSize: 12, weight: .medium)
      statusLabel.numberOfLines = 2
      statusLabel.text = status
      statusLabel.textColor = threadCreatedId != nil ? p.accentBg : p.textSecondary
      stack.addArrangedSubview(statusLabel)
    }

    // Composer footer: scrollable Machine · Project · Model · Attachment chips + Send button.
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

    // Picker list when choosing Project (all machines!), Machine, or Model.
    if threadPickerMode == .project {
      // Quick mode row: No Project + Auto Scope (if available on current machine).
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

      // All real projects across all machines; selecting another machine's project switches automatically.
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
