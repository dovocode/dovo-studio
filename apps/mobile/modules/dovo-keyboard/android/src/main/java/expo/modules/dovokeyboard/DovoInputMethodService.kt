package expo.modules.dovokeyboard

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.inputmethodservice.InputMethodService
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.text.SpannableString
import android.text.Spanned
import android.text.TextUtils
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.util.Base64
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.view.textservice.SentenceSuggestionsInfo
import android.view.textservice.SpellCheckerSession
import android.view.textservice.SuggestionsInfo
import android.view.textservice.TextInfo
import android.view.textservice.TextServicesManager
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.PopupWindow
import android.widget.ScrollView
import android.widget.TextView
import java.io.ByteArrayOutputStream
import java.util.Locale
import kotlin.math.abs

class DovoInputMethodService : InputMethodService(), SpellCheckerSession.SpellCheckerSessionListener {
  private enum class Layer { LETTERS, NUMBERS, SYMBOLS }
  private enum class ShiftState { LOWER, ONCE, CAPS_LOCK }
  private enum class Overlay { NONE, CLIPBOARD, SNIPPETS, QUICK_AI, QUICK_THREAD }
  private enum class ThreadPicker { NONE, MACHINE, PROJECT, MODEL }

  private data class Palette(
    val background: Int,
    val keyBg: Int,
    val keyPressedBg: Int,
    val modifierBg: Int,
    val accentBg: Int,
    val textPrimary: Int,
    val textSecondary: Int,
    val textMuted: Int,
    val surface: Int,
    val surfaceElevated: Int,
    val border: Int,
  )

  private val mainHandler = Handler(Looper.getMainLooper())
  private var layer = Layer.LETTERS
  private var shiftState = ShiftState.LOWER
  private var activeOverlay = Overlay.NONE
  private var activeLanguage = "en"
  private var settings = DovoKeyboardStore.KeyboardSettings()
  private var catalog = DovoKeyboardStore.RuntimeCatalog(null, emptyList())
  private var clipboardItems = listOf<DovoKeyboardStore.ClipboardItem>()
  private var snippets = listOf<DovoKeyboardStore.SnippetItem>()
  private var pendingDictation: String? = null
  private var currentSuggestions = listOf<String>()

  // Inline Quick-Start Thread state.
  private var selectedMachineId: String? = null
  private var selectedProjectId: String? = null
  private var selectedModelId: String? = null
  private var threadPromptText = ""
  private var threadAttachment: KeyboardAttachmentPayload? = null
  private var includeThreadAttachment = false
  private var threadPicker = ThreadPicker.NONE
  private var threadBusy = false
  private var threadStatus: String? = null
  private var threadCreatedId: String? = null
  private var threadCreatedMachineId: String? = null

  // Inline Quick AI state.
  private var quickAiBusy = false
  private var quickAiResult: String? = null
  private var quickAiError: String? = null
  private var quickAiCustomMode = false
  private var quickAiCustomPrompt = ""

  // Gesture state.
  private var lastShiftTapMs = 0L
  private var lastSpaceTapMs = 0L
  private var backspaceRepeatRunnable: Runnable? = null
  private var accentPopup: PopupWindow? = null

  // Views.
  private var rootContainer: LinearLayout? = null
  private var suggestionsContainer: LinearLayout? = null
  private var toolbarContainer: LinearLayout? = null
  private var overlayContainer: LinearLayout? = null
  private var gridContainer: LinearLayout? = null
  private var spaceLangView: TextView? = null
  private val letterButtons = mutableListOf<Pair<String, TextView>>()
  private var shiftKeyView: TextView? = null
  private var returnKeyView: TextView? = null

  private var clipboardManager: ClipboardManager? = null
  private var spellCheckerSession: SpellCheckerSession? = null

  private val clipboardListener = ClipboardManager.OnPrimaryClipChangedListener {
    if (!settings.clipboardCaptureEnabled) return@OnPrimaryClipChangedListener
    val text = readClipboardPlainText()
    if (!text.isNullOrBlank()) {
      clipboardItems = DovoKeyboardStore.recordClipboard(this, text, "local", null)
      if (activeOverlay == Overlay.CLIPBOARD) {
        rebuildOverlay()
      }
    }
  }

  private val accentMap = mapOf(
    "a" to listOf("á", "ä", "à", "â", "å", "ã"),
    "e" to listOf("é", "ë", "è", "ê", "ē"),
    "i" to listOf("í", "ï", "ì", "î", "ī"),
    "o" to listOf("ó", "ö", "ò", "ô", "ø", "õ"),
    "u" to listOf("ú", "ü", "ù", "û", "ū"),
    "c" to listOf("ç", "ć", "č"),
    "n" to listOf("ñ", "ń"),
    "s" to listOf("ß", "ś", "š"),
    "y" to listOf("ÿ", "ý"),
    "." to listOf("…", "/", ":", "@"),
    "-" to listOf("–", "—", "_"),
  )

  private fun palette(): Palette {
    val dark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) != Configuration.UI_MODE_NIGHT_NO
    return if (dark) {
      Palette(
        background = Color.parseColor("#121214"),
        keyBg = Color.parseColor("#333337"),
        keyPressedBg = Color.parseColor("#4F4F56"),
        modifierBg = Color.parseColor("#252529"),
        accentBg = Color.parseColor("#6FA8DF"),
        textPrimary = Color.parseColor("#F5F5F7"),
        textSecondary = Color.parseColor("#C7C7D1"),
        textMuted = Color.parseColor("#80808A"),
        surface = Color.parseColor("#1B1B1E"),
        surfaceElevated = Color.parseColor("#2A2A2E"),
        border = Color.parseColor("#1FFFFFFF"),
      )
    } else {
      Palette(
        background = Color.parseColor("#D1D4DB"),
        keyBg = Color.parseColor("#FFFFFF"),
        keyPressedBg = Color.parseColor("#E0E2E8"),
        modifierBg = Color.parseColor("#ADB2BE"),
        accentBg = Color.parseColor("#2975DC"),
        textPrimary = Color.parseColor("#141418"),
        textSecondary = Color.parseColor("#484852"),
        textMuted = Color.parseColor("#757580"),
        surface = Color.parseColor("#F0F2F7"),
        surfaceElevated = Color.parseColor("#FFFFFF"),
        border = Color.parseColor("#1F000000"),
      )
    }
  }

  private fun dp(value: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, resources.displayMetrics).toInt()

  private fun roundedBg(fillColor: Int, radiusDp: Float = 8.5f, strokeColor: Int = Color.TRANSPARENT): GradientDrawable =
    GradientDrawable().apply {
      setColor(fillColor)
      cornerRadius = dp(radiusDp).toFloat()
      if (strokeColor != Color.TRANSPARENT) {
        setStroke(dp(1f).coerceAtLeast(1), strokeColor)
      }
    }

  override fun onCreate() {
    super.onCreate()
    clipboardManager = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    runCatching { clipboardManager?.addPrimaryClipChangedListener(clipboardListener) }
    reloadSharedState()
    initSpellChecker()
  }

  override fun onDestroy() {
    runCatching { clipboardManager?.removePrimaryClipChangedListener(clipboardListener) }
    runCatching { spellCheckerSession?.close() }
    stopBackspaceRepeat()
    accentPopup?.dismiss()
    super.onDestroy()
  }

  override fun onCreateInputView(): View {
    reloadSharedState()
    val p = palette()
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(p.background)
      setPadding(dp(3f), dp(4f), dp(3f), dp(6f))
      layoutParams = ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      )
    }
    rootContainer = root

    // Top bar: suggestions left, Dovo tool buttons right.
    val topBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(40f))
      setPadding(dp(4f), dp(2f), dp(4f), dp(2f))
    }
    suggestionsContainer = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
    }
    toolbarContainer = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
      )
    }
    topBar.addView(suggestionsContainer)
    topBar.addView(toolbarContainer)
    root.addView(topBar)

    // Inline overlay drawer (Clipboard, Snippets, Quick AI, Quick-Start Thread).
    overlayContainer = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      visibility = View.GONE
      background = roundedBg(p.surface, 12f, p.border)
      setPadding(dp(8f), dp(6f), dp(8f), dp(6f))
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      ).apply {
        setMargins(dp(2f), dp(2f), dp(2f), dp(6f))
      }
    }
    root.addView(overlayContainer)

    // 4-row floating keycap grid.
    gridContainer = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      )
    }
    root.addView(gridContainer)

    // Bottom utility strip (Globe left, Mic right — matches screenshot).
    val bottomStrip = FrameLayout(this).apply {
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(44f))
      setPadding(dp(12f), dp(4f), dp(12f), dp(2f))
    }
    val globeBtn = TextView(this).apply {
      text = "🌐"
      textSize = 20f
      gravity = Gravity.CENTER
      setTextColor(p.textPrimary)
      contentDescription = "Next keyboard"
      layoutParams = FrameLayout.LayoutParams(dp(42f), dp(36f), Gravity.START or Gravity.CENTER_VERTICAL)
      setOnClickListener {
        triggerHaptic(it)
        val switched = runCatching { switchToNextInputMethod(false) }.getOrDefault(false)
        if (!switched) {
          val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
          imm?.showInputMethodPicker()
        }
      }
      setOnLongClickListener {
        triggerHaptic(it)
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.showInputMethodPicker()
        true
      }
    }
    val micBtn = TextView(this).apply {
      text = "🎤"
      textSize = 20f
      gravity = Gravity.CENTER
      setTextColor(p.textPrimary)
      contentDescription = "Dovo Dictation"
      layoutParams = FrameLayout.LayoutParams(dp(42f), dp(36f), Gravity.END or Gravity.CENTER_VERTICAL)
      setOnClickListener {
        triggerHaptic(it)
        handleMicTap()
      }
    }
    bottomStrip.addView(globeBtn)
    bottomStrip.addView(micBtn)
    root.addView(bottomStrip)

    rebuildToolbar()
    rebuildKeyGrid()
    refreshSuggestions()
    return root
  }

  override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
    super.onStartInputView(info, restarting)
    reloadSharedState()
    if (settings.clipboardCaptureEnabled) {
      readClipboardPlainText()?.let {
        clipboardItems = DovoKeyboardStore.recordClipboard(this, it, "local", null)
      }
    }
    applyAutoCapIfNeeded()
    rebuildToolbar()
    updateReturnKeyLabel()
    refreshSuggestions()
    if (activeOverlay != Overlay.NONE) {
      rebuildOverlay()
    }
  }

  private fun reloadSharedState() {
    settings = DovoKeyboardStore.loadConfig(this)
    activeLanguage = if (settings.language == "nl") "nl" else "en"
    clipboardItems = DovoKeyboardStore.loadClipboard(this)
    snippets = DovoKeyboardStore.loadSnippets(this)
    catalog = DovoKeyboardStore.loadCatalog(this)
    pendingDictation = DovoKeyboardStore.consumePendingDictation(this) ?: pendingDictation
    ensureValidThreadSelections()
  }

  private fun initSpellChecker() {
    runCatching {
      spellCheckerSession?.close()
      val tsm = getSystemService(Context.TEXT_SERVICES_MANAGER_SERVICE) as? TextServicesManager
      val locale = if (activeLanguage == "nl") Locale("nl", "NL") else Locale.US
      spellCheckerSession = tsm?.newSpellCheckerSession(null, locale, this, false)
    }
  }

  private fun ensureValidThreadSelections() {
    val machines = catalog.machines
    if (machines.isEmpty()) {
      selectedMachineId = null
      selectedProjectId = null
      selectedModelId = null
      return
    }
    if (selectedMachineId == null || machines.none { it.id == selectedMachineId }) {
      selectedMachineId = catalog.selectedMachineId ?: machines.firstOrNull { it.online }?.id ?: machines.first().id
    }
    val machine = selectedMachine() ?: return
    if (selectedProjectId == null || machine.projects.none { it.id == selectedProjectId }) {
      selectedProjectId = machine.projects.firstOrNull()?.id
    }
    if (selectedModelId == null || machine.models.none { it.id == selectedModelId }) {
      selectedModelId = machine.defaultModelId ?: machine.models.firstOrNull()?.id
    }
  }

  private fun selectedMachine(): DovoKeyboardStore.MachineItem? =
    catalog.machines.firstOrNull { it.id == selectedMachineId }
      ?: catalog.machines.firstOrNull { it.online }
      ?: catalog.machines.firstOrNull()

  private fun selectedProject(): DovoKeyboardStore.ProjectItem? {
    val m = selectedMachine() ?: return null
    return m.projects.firstOrNull { it.id == selectedProjectId } ?: m.projects.firstOrNull()
  }

  private fun selectedModel(): DovoKeyboardStore.ModelItem? {
    val m = selectedMachine() ?: return null
    return m.models.firstOrNull { it.id == selectedModelId }
      ?: m.models.firstOrNull { it.id == m.defaultModelId }
      ?: m.models.firstOrNull()
  }

  private fun triggerHaptic(view: View?) {
    if (settings.hapticFeedback) {
      view?.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
    }
  }

  // MARK: - Top Toolbar & Suggestions

  private fun rebuildToolbar() {
    val container = toolbarContainer ?: return
    container.removeAllViews()
    val p = palette()
    val items = listOf(
      Triple("📋", Overlay.CLIPBOARD, "Clipboard"),
      Triple("⚡", Overlay.SNIPPETS, "Snippets"),
      Triple("✨", Overlay.QUICK_AI, "Quick AI"),
      Triple("＋", Overlay.QUICK_THREAD, "New Thread"),
    )
    for ((icon, panel, desc) in items) {
      if (panel == Overlay.QUICK_AI && !settings.quickAiEnabled) continue
      if (panel == Overlay.QUICK_THREAD && !settings.quickThreadEnabled) continue
      val active = activeOverlay == panel
      val btn = TextView(this).apply {
        text = icon
        textSize = 15f
        gravity = Gravity.CENTER
        contentDescription = desc
        setTextColor(if (active) Color.BLACK else p.textPrimary)
        background = roundedBg(if (active) p.accentBg else p.modifierBg, 8f)
        layoutParams = LinearLayout.LayoutParams(dp(34f), dp(30f)).apply {
          marginStart = dp(4f)
        }
        setOnClickListener {
          triggerHaptic(it)
          toggleOverlay(panel)
        }
      }
      container.addView(btn)
    }
  }

  private fun refreshSuggestions() {
    val container = suggestionsContainer ?: return
    container.removeAllViews()
    val p = palette()

    val dictation = pendingDictation
    if (!dictation.isNullOrEmpty()) {
      container.addView(
        makeChip("Insert dictation", highlighted = true) {
          insertTypedText(dictation)
          pendingDictation = null
          refreshSuggestions()
        },
      )
      return
    }

    if (!settings.showSuggestions || isTypingInlinePrompt()) return

    val word = currentWordBeforeCursor()
    if (word.isEmpty()) {
      val label = TextView(this).apply {
        text = if (activeLanguage == "nl") "Dovo · NL" else "Dovo · EN"
        textSize = 12f
        setTextColor(p.textMuted)
        setPadding(dp(6f), 0, dp(6f), 0)
      }
      container.addView(label)
      return
    }

    if (currentSuggestions.isNotEmpty()) {
      for (suggestion in currentSuggestions.take(3)) {
        container.addView(
          makeChip(suggestion, highlighted = false) {
            acceptSuggestion(suggestion, word)
          },
        )
      }
    }
    runCatching {
      spellCheckerSession?.getSentenceSuggestions(arrayOf(TextInfo(word)), 3)
    }
  }

  override fun onGetSuggestions(results: Array<out SuggestionsInfo>?) {
    val words = mutableListOf<String>()
    results?.forEach { info ->
      for (i in 0 until info.suggestionsCount.coerceAtMost(3)) {
        val s = info.getSuggestionAt(i)
        if (!s.isNullOrBlank() && !words.contains(s)) words.add(s)
      }
    }
    mainHandler.post {
      currentSuggestions = words
      renderSuggestionChips()
    }
  }

  override fun onGetSentenceSuggestions(results: Array<out SentenceSuggestionsInfo>?) {
    val words = mutableListOf<String>()
    results?.forEach { sentence ->
      for (i in 0 until sentence.suggestionsCount) {
        val info = sentence.getSuggestionsInfoAt(i) ?: continue
        for (j in 0 until info.suggestionsCount.coerceAtMost(3)) {
          val s = info.getSuggestionAt(j)
          if (!s.isNullOrBlank() && !words.contains(s)) words.add(s)
        }
      }
    }
    mainHandler.post {
      currentSuggestions = words
      renderSuggestionChips()
    }
  }

  private fun renderSuggestionChips() {
    val container = suggestionsContainer ?: return
    if (!pendingDictation.isNullOrEmpty() || isTypingInlinePrompt()) return
    val word = currentWordBeforeCursor()
    if (word.isEmpty()) return
    container.removeAllViews()
    for (suggestion in currentSuggestions.take(3)) {
      container.addView(
        makeChip(suggestion, highlighted = false) {
          acceptSuggestion(suggestion, word)
        },
      )
    }
  }

  private fun acceptSuggestion(suggestion: String, word: String) {
    currentInputConnection?.deleteSurroundingText(word.length, 0)
    currentInputConnection?.commitText("$suggestion ", 1)
    currentSuggestions = emptyList()
    refreshSuggestions()
  }

  private fun currentWordBeforeCursor(): String {
    val before = currentInputConnection?.getTextBeforeCursor(40, 0)?.toString() ?: return ""
    val sb = StringBuilder()
    for (i in before.length - 1 downTo 0) {
      val c = before[i]
      if (c.isLetter() || c == '\'' || c == '-') sb.append(c) else break
    }
    return sb.reverse().toString()
  }

  private fun makeChip(label: String, highlighted: Boolean, onClick: () -> Unit): TextView {
    val p = palette()
    return TextView(this).apply {
      text = label
      textSize = 12f
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
      typeface = if (highlighted) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
      setTextColor(if (highlighted) Color.BLACK else p.textPrimary)
      background = roundedBg(
        if (highlighted) p.accentBg else p.surfaceElevated,
        8f,
        if (highlighted) Color.TRANSPARENT else p.border,
      )
      setPadding(dp(10f), dp(5f), dp(10f), dp(5f))
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      ).apply { marginEnd = dp(5f) }
      setOnClickListener {
        triggerHaptic(it)
        onClick()
      }
    }
  }

  // MARK: - 4-Row Keycap Grid (Exact Screenshot Layout)

  private fun rebuildKeyGrid() {
    val grid = gridContainer ?: return
    grid.removeAllViews()
    letterButtons.clear()
    shiftKeyView = null
    returnKeyView = null
    spaceLangView = null

    when (layer) {
      Layer.LETTERS -> {
        grid.addView(buildCharRow(listOf("q", "w", "e", "r", "t", "y", "u", "i", "o", "p"), insetDp = 0f))
        grid.addView(buildCharRow(listOf("a", "s", "d", "f", "g", "h", "j", "k", "l"), insetDp = 16f))
        grid.addView(buildThirdLetterRow())
        grid.addView(buildBottomKeyRow("123"))
      }
      Layer.NUMBERS -> {
        grid.addView(buildCharRow(listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "0"), insetDp = 0f))
        grid.addView(buildCharRow(listOf("-", "/", ":", ";", "(", ")", "€", "&", "@", "\""), insetDp = 0f))
        grid.addView(buildThirdSymbolRow("#+="))
        grid.addView(buildBottomKeyRow("ABC"))
      }
      Layer.SYMBOLS -> {
        grid.addView(buildCharRow(listOf("[", "]", "{", "}", "#", "%", "^", "*", "+", "="), insetDp = 0f))
        grid.addView(buildCharRow(listOf("_", "\\", "|", "~", "<", ">", "$", "£", "¥", "•"), insetDp = 0f))
        grid.addView(buildThirdSymbolRow("123"))
        grid.addView(buildBottomKeyRow("ABC"))
      }
    }
    updateShiftAppearance()
    updateLanguageBadge()
    updateReturnKeyLabel()
  }

  private fun createRowLayout(insetDp: Float = 0f): LinearLayout =
    LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      val insetPx = dp(insetDp)
      setPadding(insetPx, dp(4f), insetPx, dp(4f))
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52f))
    }

  private fun buildCharRow(keys: List<String>, insetDp: Float): LinearLayout {
    val row = createRowLayout(insetDp)
    for (ch in keys) {
      row.addView(createCharKey(ch, weight = 1f))
    }
    return row
  }

  private fun buildThirdLetterRow(): LinearLayout {
    val row = createRowLayout()
    val shift = createModifierKey("⇧", weight = 1.35f) {
      handleShiftTap()
    }
    shiftKeyView = shift
    row.addView(shift)
    for (ch in listOf("z", "x", "c", "v", "b", "n", "m")) {
      row.addView(createCharKey(ch, weight = 1f))
    }
    row.addView(createBackspaceKey(weight = 1.35f))
    return row
  }

  private fun buildThirdSymbolRow(switchLabel: String): LinearLayout {
    val row = createRowLayout()
    row.addView(
      createModifierKey(switchLabel, weight = 1.45f) {
        layer = if (layer == Layer.NUMBERS) Layer.SYMBOLS else Layer.NUMBERS
        rebuildKeyGrid()
      },
    )
    for (ch in listOf(".", ",", "?", "!", "'")) {
      row.addView(createCharKey(ch, weight = 1.1f))
    }
    row.addView(createBackspaceKey(weight = 1.45f))
    return row
  }

  private fun buildBottomKeyRow(modeLabel: String): LinearLayout {
    val p = palette()
    val row = createRowLayout()
    row.addView(
      createModifierKey(modeLabel, weight = 1.95f) {
        layer = if (layer == Layer.LETTERS) Layer.NUMBERS else Layer.LETTERS
        rebuildKeyGrid()
      },
    )

    // Wide Spacebar with right-aligned "EN NL" badge & horizontal cursor trackpad scrubbing.
    val spaceContainer = FrameLayout(this).apply {
      background = roundedBg(p.keyBg, 8.5f)
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 5.4f).apply {
        setMargins(dp(3f), 0, dp(3f), 0)
      }
    }
    val langBadge = TextView(this).apply {
      textSize = 11f
      setPadding(dp(8f), dp(4f), dp(10f), dp(5f))
      layoutParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.END or Gravity.BOTTOM,
      )
      setOnClickListener {
        triggerHaptic(it)
        toggleLanguage()
      }
    }
    spaceLangView = langBadge
    spaceContainer.addView(langBadge)

    var downX = 0f
    var scrubDelta = 0f
    var scrubbed = false
    spaceContainer.setOnTouchListener { v, event ->
      when (event.action) {
        MotionEvent.ACTION_DOWN -> {
          v.background = roundedBg(p.keyPressedBg, 8.5f)
          downX = event.x
          scrubDelta = 0f
          scrubbed = false
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = event.x - downX
          downX = event.x
          scrubDelta += dx
          val stepPx = dp(10f).toFloat()
          if (!isTypingInlinePrompt() && abs(scrubDelta) >= stepPx) {
            scrubbed = true
            while (abs(scrubDelta) >= stepPx) {
              val dir = if (scrubDelta > 0) 1 else -1
              moveCursorBy(dir)
              scrubDelta -= dir * stepPx
            }
          }
          true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          v.background = roundedBg(p.keyBg, 8.5f)
          if (!scrubbed && event.action == MotionEvent.ACTION_UP) {
            // Tapping right corner switches EN <-> NL; otherwise inserts space.
            if (event.x >= v.width - dp(54f)) {
              triggerHaptic(v)
              toggleLanguage()
            } else {
              triggerHaptic(v)
              handleSpaceTap()
            }
          }
          true
        }
        else -> false
      }
    }
    row.addView(spaceContainer)

    val ret = createModifierKey("↵", weight = 2.05f) {
      handleReturnTap()
    }
    returnKeyView = ret
    row.addView(ret)
    return row
  }

  private fun displayChar(base: String): String =
    if (layer == Layer.LETTERS && shiftState != ShiftState.LOWER) base.uppercase(Locale.getDefault()) else base

  private fun createCharKey(base: String, weight: Float): TextView {
    val p = palette()
    val btn = TextView(this).apply {
      text = displayChar(base)
      textSize = 21f
      gravity = Gravity.CENTER
      setTextColor(p.textPrimary)
      background = roundedBg(p.keyBg, 8.5f)
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
        setMargins(dp(3f), 0, dp(3f), 0)
      }
      setOnClickListener {
        triggerHaptic(it)
        insertTypedText(displayChar(base))
        if (shiftState == ShiftState.ONCE) {
          shiftState = ShiftState.LOWER
          updateShiftAppearance()
        }
      }
      if (accentMap.containsKey(base.lowercase(Locale.US))) {
        setOnLongClickListener { view ->
          triggerHaptic(view)
          showAccentPopup(view, accentMap[base.lowercase(Locale.US)] ?: emptyList())
          true
        }
      }
    }
    letterButtons.add(base to btn)
    return btn
  }

  private fun createModifierKey(label: String, weight: Float, onClick: () -> Unit): TextView {
    val p = palette()
    return TextView(this).apply {
      text = label
      textSize = 16f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(p.textPrimary)
      background = roundedBg(p.modifierBg, 8.5f)
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
        setMargins(dp(3f), 0, dp(3f), 0)
      }
      setOnClickListener {
        triggerHaptic(it)
        onClick()
      }
    }
  }

  private fun createBackspaceKey(weight: Float): TextView {
    val p = palette()
    return TextView(this).apply {
      text = "⌫"
      textSize = 18f
      gravity = Gravity.CENTER
      setTextColor(p.textPrimary)
      background = roundedBg(p.modifierBg, 8.5f)
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
        setMargins(dp(3f), 0, dp(3f), 0)
      }
      setOnTouchListener { v, event ->
        when (event.action) {
          MotionEvent.ACTION_DOWN -> {
            v.background = roundedBg(p.keyPressedBg, 8.5f)
            triggerHaptic(v)
            deleteBackwardChar()
            startBackspaceRepeat()
            true
          }
          MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
            v.background = roundedBg(p.modifierBg, 8.5f)
            stopBackspaceRepeat()
            true
          }
          else -> false
        }
      }
    }
  }

  private fun startBackspaceRepeat() {
    stopBackspaceRepeat()
    val runnable = object : Runnable {
      override fun run() {
        deleteBackwardChar()
        mainHandler.postDelayed(this, 85L)
      }
    }
    backspaceRepeatRunnable = runnable
    mainHandler.postDelayed(runnable, 320L)
  }

  private fun stopBackspaceRepeat() {
    backspaceRepeatRunnable?.let { mainHandler.removeCallbacks(it) }
    backspaceRepeatRunnable = null
  }

  private fun showAccentPopup(anchor: View, variants: List<String>) {
    accentPopup?.dismiss()
    if (variants.isEmpty()) return
    val p = palette()
    val row = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      background = roundedBg(p.surfaceElevated, 10f, p.border)
      setPadding(dp(6f), dp(4f), dp(6f), dp(4f))
    }
    val upper = shiftState != ShiftState.LOWER
    for (variant in variants) {
      val ch = if (upper) variant.uppercase(Locale.getDefault()) else variant
      val tv = TextView(this).apply {
        text = ch
        textSize = 20f
        gravity = Gravity.CENTER
        setTextColor(p.textPrimary)
        setPadding(dp(10f), dp(6f), dp(10f), dp(6f))
        setOnClickListener {
          triggerHaptic(it)
          insertTypedText(ch)
          if (shiftState == ShiftState.ONCE) {
            shiftState = ShiftState.LOWER
            updateShiftAppearance()
          }
          accentPopup?.dismiss()
        }
      }
      row.addView(tv)
    }
    val popup = PopupWindow(
      row,
      ViewGroup.LayoutParams.WRAP_CONTENT,
      ViewGroup.LayoutParams.WRAP_CONTENT,
      true,
    )
    popup.isOutsideTouchable = true
    popup.showAsDropDown(anchor, -dp(24f), -anchor.height - dp(48f))
    accentPopup = popup
  }

  private fun updateShiftAppearance() {
    val p = palette()
    for ((base, btn) in letterButtons) {
      btn.text = displayChar(base)
    }
    shiftKeyView?.apply {
      text = when (shiftState) {
        ShiftState.LOWER -> "⇧"
        ShiftState.ONCE -> "⬆"
        ShiftState.CAPS_LOCK -> "⇪"
      }
      background = roundedBg(if (shiftState == ShiftState.LOWER) p.modifierBg else p.keyPressedBg, 8.5f)
    }
  }

  private fun updateLanguageBadge() {
    val p = palette()
    val view = spaceLangView ?: return
    val spannable = SpannableString("EN NL")
    val enColor = if (activeLanguage == "en") p.textPrimary else p.textMuted
    val nlColor = if (activeLanguage == "nl") p.textPrimary else p.textMuted
    spannable.setSpan(ForegroundColorSpan(enColor), 0, 2, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    spannable.setSpan(ForegroundColorSpan(nlColor), 3, 5, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    spannable.setSpan(
      StyleSpan(if (activeLanguage == "en") Typeface.BOLD else Typeface.NORMAL),
      0,
      2,
      Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
    )
    spannable.setSpan(
      StyleSpan(if (activeLanguage == "nl") Typeface.BOLD else Typeface.NORMAL),
      3,
      5,
      Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
    )
    view.text = spannable
  }

  private fun updateReturnKeyLabel() {
    val p = palette()
    val btn = returnKeyView ?: return
    if (activeOverlay == Overlay.QUICK_THREAD) {
      btn.text = "↑"
      btn.background = roundedBg(p.accentBg, 8.5f)
      btn.setTextColor(Color.BLACK)
      return
    }
    if (activeOverlay == Overlay.QUICK_AI && quickAiCustomMode) {
      btn.text = "✨"
      btn.background = roundedBg(p.accentBg, 8.5f)
      btn.setTextColor(Color.BLACK)
      return
    }
    btn.background = roundedBg(p.modifierBg, 8.5f)
    btn.setTextColor(p.textPrimary)
    val action = currentInputEditorInfo?.imeOptions?.and(EditorInfo.IME_MASK_ACTION) ?: EditorInfo.IME_ACTION_NONE
    btn.text = when (action) {
      EditorInfo.IME_ACTION_SEARCH -> "🔍"
      EditorInfo.IME_ACTION_SEND -> "➤"
      EditorInfo.IME_ACTION_DONE -> "✓"
      else -> "↵"
    }
  }

  // MARK: - Key Handlers

  private fun isTypingInlinePrompt(): Boolean =
    activeOverlay == Overlay.QUICK_THREAD || (activeOverlay == Overlay.QUICK_AI && quickAiCustomMode)

  private fun insertTypedText(text: String) {
    if (activeOverlay == Overlay.QUICK_THREAD) {
      threadPromptText += text
      rebuildOverlay()
      return
    }
    if (activeOverlay == Overlay.QUICK_AI && quickAiCustomMode) {
      quickAiCustomPrompt += text
      rebuildOverlay()
      return
    }
    currentInputConnection?.commitText(text, 1)
    refreshSuggestions()
  }

  private fun deleteBackwardChar() {
    if (activeOverlay == Overlay.QUICK_THREAD) {
      if (threadPromptText.isNotEmpty()) {
        threadPromptText = threadPromptText.dropLast(1)
        rebuildOverlay()
      }
      return
    }
    if (activeOverlay == Overlay.QUICK_AI && quickAiCustomMode) {
      if (quickAiCustomPrompt.isNotEmpty()) {
        quickAiCustomPrompt = quickAiCustomPrompt.dropLast(1)
        rebuildOverlay()
      }
      return
    }
    currentInputConnection?.deleteSurroundingText(1, 0)
    applyAutoCapIfNeeded()
    refreshSuggestions()
  }

  private fun handleShiftTap() {
    val now = System.currentTimeMillis()
    shiftState = when (shiftState) {
      ShiftState.LOWER -> ShiftState.ONCE
      ShiftState.ONCE -> if (now - lastShiftTapMs < 380L) ShiftState.CAPS_LOCK else ShiftState.LOWER
      ShiftState.CAPS_LOCK -> ShiftState.LOWER
    }
    lastShiftTapMs = now
    updateShiftAppearance()
  }

  private fun handleSpaceTap() {
    val now = System.currentTimeMillis()
    if (!isTypingInlinePrompt() && now - lastSpaceTapMs < 320L) {
      val before = currentInputConnection?.getTextBeforeCursor(2, 0)?.toString() ?: ""
      if (before.length == 2 && before[1] == ' ' && before[0].isLetterOrDigit()) {
        currentInputConnection?.deleteSurroundingText(1, 0)
        currentInputConnection?.commitText(". ", 1)
        lastSpaceTapMs = 0L
        applyAutoCapIfNeeded()
        refreshSuggestions()
        return
      }
    }
    lastSpaceTapMs = now
    insertTypedText(" ")
    if (layer != Layer.LETTERS) {
      layer = Layer.LETTERS
      rebuildKeyGrid()
    }
  }

  private fun handleReturnTap() {
    if (activeOverlay == Overlay.QUICK_THREAD) {
      submitQuickThread()
      return
    }
    if (activeOverlay == Overlay.QUICK_AI && quickAiCustomMode) {
      val q = quickAiCustomPrompt.trim()
      if (q.isNotEmpty()) {
        quickAiCustomMode = false
        updateReturnKeyLabel()
        runQuickAiPrompt(q, null)
      }
      return
    }
    val action = currentInputEditorInfo?.imeOptions?.and(EditorInfo.IME_MASK_ACTION) ?: EditorInfo.IME_ACTION_NONE
    if (action in listOf(EditorInfo.IME_ACTION_GO, EditorInfo.IME_ACTION_SEARCH, EditorInfo.IME_ACTION_SEND, EditorInfo.IME_ACTION_DONE)) {
      currentInputConnection?.performEditorAction(action)
    } else {
      currentInputConnection?.commitText("\n", 1)
      applyAutoCapIfNeeded()
    }
    refreshSuggestions()
  }

  private fun toggleLanguage() {
    activeLanguage = if (activeLanguage == "en") "nl" else "en"
    DovoKeyboardStore.saveLanguage(this, activeLanguage)
    initSpellChecker()
    updateLanguageBadge()
    refreshSuggestions()
  }

  private fun moveCursorBy(offset: Int) {
    val ic = currentInputConnection ?: return
    val extracted = ic.getExtractedText(android.view.inputmethod.ExtractedTextRequest(), 0) ?: return
    val nextPos = (extracted.selectionStart + offset).coerceIn(0, extracted.text?.length ?: 0)
    ic.setSelection(nextPos, nextPos)
  }

  private fun applyAutoCapIfNeeded() {
    if (shiftState == ShiftState.CAPS_LOCK || layer != Layer.LETTERS || isTypingInlinePrompt()) return
    val before = currentInputConnection?.getTextBeforeCursor(4, 0)?.toString() ?: ""
    val shouldCap = before.isEmpty() || before.endsWith("\n") || before.endsWith(". ") || before.endsWith("! ") || before.endsWith("? ")
    shiftState = if (shouldCap) ShiftState.ONCE else ShiftState.LOWER
    updateShiftAppearance()
  }

  private fun handleMicTap() {
    val dictation = pendingDictation ?: DovoKeyboardStore.consumePendingDictation(this)
    if (!dictation.isNullOrEmpty()) {
      insertTypedText(dictation)
      pendingDictation = null
      refreshSuggestions()
      return
    }
    openDeepLink("dovo://keyboard-dictate")
  }

  private fun openDeepLink(uriString: String) {
    runCatching {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uriString)).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      startActivity(intent)
    }
  }

  private fun readClipboardPlainText(): String? {
    val clip = clipboardManager?.primaryClip ?: return null
    if (clip.itemCount == 0) return null
    return clip.getItemAt(0)?.coerceToText(this)?.toString()?.trim()?.takeIf { it.isNotEmpty() }
  }

  private fun readClipboardAttachment(): KeyboardAttachmentPayload? {
    val clip = clipboardManager?.primaryClip ?: return null
    if (clip.itemCount == 0) return null
    val item = clip.getItemAt(0)
    val uri = item.uri
    if (uri != null) {
      val mime = contentResolver.getType(uri) ?: ""
      if (mime.startsWith("image/")) {
        val bytes = runCatching {
          contentResolver.openInputStream(uri)?.use { stream ->
            val bmp = BitmapFactory.decodeStream(stream)
            if (bmp != null) {
              val out = ByteArrayOutputStream()
              bmp.compress(Bitmap.CompressFormat.JPEG, 82, out)
              out.toByteArray()
            } else null
          }
        }.getOrNull()
        if (bytes != null && bytes.size <= 4 * 1024 * 1024) {
          val kb = (bytes.size / 1024).coerceAtLeast(1)
          return KeyboardAttachmentPayload(
            name = "clipboard-image.jpg",
            base64Data = Base64.encodeToString(bytes, Base64.NO_WRAP),
            summary = "Clipboard image ($kb KB)",
          )
        }
      }
    }
    val text = item.coerceToText(this)?.toString()?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    val preview = text.take(28).replace('\n', ' ')
    return KeyboardAttachmentPayload(
      name = "clipboard-clip.txt",
      base64Data = Base64.encodeToString(text.toByteArray(Charsets.UTF_8), Base64.NO_WRAP),
      summary = "Clip: $preview",
    )
  }

  private fun currentFieldText(): String {
    val ic = currentInputConnection ?: return ""
    val before = ic.getTextBeforeCursor(2000, 0)?.toString() ?: ""
    val after = ic.getTextAfterCursor(2000, 0)?.toString() ?: ""
    return (before + after).trim()
  }

  // MARK: - Inline Overlay Panels

  private fun toggleOverlay(panel: Overlay) {
    if (activeOverlay == panel) {
      activeOverlay = Overlay.NONE
      quickAiCustomMode = false
      threadPicker = ThreadPicker.NONE
    } else {
      activeOverlay = panel
      quickAiCustomMode = false
      threadPicker = ThreadPicker.NONE
      when (panel) {
        Overlay.CLIPBOARD -> {
          readClipboardPlainText()?.let {
            if (settings.clipboardCaptureEnabled) {
              clipboardItems = DovoKeyboardStore.recordClipboard(this, it, "local", null)
            }
          }
          clipboardItems = DovoKeyboardStore.loadClipboard(this)
        }
        Overlay.SNIPPETS -> snippets = DovoKeyboardStore.loadSnippets(this)
        Overlay.QUICK_AI -> {
          catalog = DovoKeyboardStore.loadCatalog(this)
          ensureValidThreadSelections()
          quickAiError = null
        }
        Overlay.QUICK_THREAD -> {
          catalog = DovoKeyboardStore.loadCatalog(this)
          ensureValidThreadSelections()
          threadStatus = null
          threadCreatedId = null
          threadAttachment = readClipboardAttachment()
          if (threadPromptText.isEmpty()) {
            val field = currentFieldText()
            if (field.isNotEmpty()) threadPromptText = field
          }
        }
        Overlay.NONE -> {}
      }
    }
    rebuildToolbar()
    updateReturnKeyLabel()
    rebuildOverlay()
    refreshSuggestions()
  }

  private fun rebuildOverlay() {
    val container = overlayContainer ?: return
    container.removeAllViews()
    if (activeOverlay == Overlay.NONE) {
      container.visibility = View.GONE
      return
    }
    container.visibility = View.VISIBLE
    when (activeOverlay) {
      Overlay.CLIPBOARD -> renderClipboardOverlay(container)
      Overlay.SNIPPETS -> renderSnippetsOverlay(container)
      Overlay.QUICK_AI -> renderQuickAiOverlay(container)
      Overlay.QUICK_THREAD -> renderQuickThreadOverlay(container)
      Overlay.NONE -> {}
    }
  }

  private fun makeOverlayHeader(title: String, trailing: View? = null): LinearLayout {
    val p = palette()
    val row = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(30f))
    }
    val label = TextView(this).apply {
      text = title
      textSize = 13f
      typeface = Typeface.DEFAULT_BOLD
      setTextColor(p.textPrimary)
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
    }
    row.addView(label)
    if (trailing != null) row.addView(trailing)
    val close = TextView(this).apply {
      text = "✕"
      textSize = 13f
      gravity = Gravity.CENTER
      setTextColor(p.textSecondary)
      setPadding(dp(8f), dp(2f), dp(4f), dp(2f))
      setOnClickListener {
        triggerHaptic(it)
        toggleOverlay(activeOverlay)
      }
    }
    row.addView(close)
    return row
  }

  private fun makeScrollBox(maxHeightDp: Float): Pair<ScrollView, LinearLayout> {
    val scroll = ScrollView(this).apply {
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(maxHeightDp))
    }
    val inner = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      )
    }
    scroll.addView(inner)
    return scroll to inner
  }

  private fun renderClipboardOverlay(container: LinearLayout) {
    val p = palette()
    container.addView(makeOverlayHeader("Clipboard history"))
    val (scroll, list) = makeScrollBox(140f)
    if (clipboardItems.isEmpty()) {
      list.addView(makeNotice("No clipboard items yet. Copy text in any app or on a paired computer."))
    } else {
      for (item in clipboardItems.take(25)) {
        val row = LinearLayout(this).apply {
          orientation = LinearLayout.HORIZONTAL
          gravity = Gravity.CENTER_VERTICAL
          background = roundedBg(p.surfaceElevated, 8f, p.border)
          setPadding(dp(8f), dp(6f), dp(4f), dp(6f))
          layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
          ).apply { topMargin = dp(4f) }
        }
        val prefix = if (item.source == "synced") "[${item.sourceLabel ?: "Synced"}] " else ""
        val tv = TextView(this).apply {
          text = prefix + item.text.replace('\n', ' ')
          textSize = 13f
          maxLines = 1
          ellipsize = TextUtils.TruncateAt.END
          setTextColor(p.textPrimary)
          layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
          setOnClickListener {
            triggerHaptic(it)
            currentInputConnection?.commitText(item.text, 1)
          }
        }
        val pinBtn = TextView(this).apply {
          text = if (item.pinned) "📌" else "📍"
          textSize = 13f
          setPadding(dp(6f), dp(2f), dp(6f), dp(2f))
          setOnClickListener {
            triggerHaptic(it)
            clipboardItems = DovoKeyboardStore.togglePin(this@DovoInputMethodService, item.id)
            rebuildOverlay()
          }
        }
        val delBtn = TextView(this).apply {
          text = "🗑"
          textSize = 13f
          setPadding(dp(6f), dp(2f), dp(6f), dp(2f))
          setOnClickListener {
            triggerHaptic(it)
            clipboardItems = DovoKeyboardStore.deleteClipboard(this@DovoInputMethodService, item.id)
            rebuildOverlay()
          }
        }
        row.addView(tv)
        row.addView(pinBtn)
        row.addView(delBtn)
        list.addView(row)
      }
    }
    container.addView(scroll)
  }

  private fun renderSnippetsOverlay(container: LinearLayout) {
    val p = palette()
    val manage = makeChip("Manage", false) { openDeepLink("dovo://settings/keyboard") }
    container.addView(makeOverlayHeader("Pinned snippets", manage))
    val (scroll, list) = makeScrollBox(140f)
    if (snippets.isEmpty()) {
      list.addView(makeNotice("Add snippets in Dovo Studio → Settings → Keyboard."))
    } else {
      for (snippet in snippets) {
        val card = LinearLayout(this).apply {
          orientation = LinearLayout.VERTICAL
          background = roundedBg(p.surfaceElevated, 8f, p.border)
          setPadding(dp(10f), dp(6f), dp(10f), dp(6f))
          layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
          ).apply { topMargin = dp(4f) }
          setOnClickListener {
            triggerHaptic(it)
            currentInputConnection?.commitText(snippet.text, 1)
          }
        }
        val title = TextView(this).apply {
          text = if (snippet.shortcut != null) "${snippet.title}  ${snippet.shortcut}" else snippet.title
          textSize = 13f
          typeface = Typeface.DEFAULT_BOLD
          setTextColor(p.textPrimary)
        }
        val preview = TextView(this).apply {
          text = snippet.text.replace('\n', ' ')
          textSize = 12f
          maxLines = 1
          ellipsize = TextUtils.TruncateAt.END
          setTextColor(p.textSecondary)
        }
        card.addView(title)
        card.addView(preview)
        list.addView(card)
      }
    }
    container.addView(scroll)
  }

  private fun renderQuickAiOverlay(container: LinearLayout) {
    val p = palette()
    val machine = selectedMachine()
    container.addView(makeOverlayHeader(if (machine != null) "Quick AI · ${machine.name}" else "Quick AI"))
    if (machine == null || !machine.online) {
      container.addView(makeNotice("No paired computer is online right now. Open Dovo Studio to reconnect."))
      return
    }
    if (quickAiCustomMode) {
      val prompt = TextView(this).apply {
        text = if (quickAiCustomPrompt.isEmpty()) "Type a Quick AI prompt below, then tap ✨…" else "$quickAiCustomPrompt▎"
        textSize = 13f
        setTextColor(if (quickAiCustomPrompt.isEmpty()) p.textMuted else p.textPrimary)
        setPadding(dp(4f), dp(6f), dp(4f), dp(6f))
      }
      container.addView(prompt)
      val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
      row.addView(makeChip("Back", false) {
        quickAiCustomMode = false
        updateReturnKeyLabel()
        rebuildOverlay()
      })
      row.addView(makeChip("Run Quick AI", true) {
        val q = quickAiCustomPrompt.trim()
        if (q.isNotEmpty()) {
          quickAiCustomMode = false
          updateReturnKeyLabel()
          runQuickAiPrompt(q, null)
        }
      })
      container.addView(row)
      return
    }
    if (quickAiBusy) {
      container.addView(makeNotice("Thinking on ${machine.name}…"))
      return
    }
    quickAiError?.let { container.addView(makeNotice(it)) }
    val result = quickAiResult
    if (!result.isNullOrEmpty()) {
      val preview = TextView(this).apply {
        text = result
        textSize = 12f
        maxLines = 4
        setTextColor(p.textPrimary)
        setPadding(dp(4f), dp(4f), dp(4f), dp(6f))
      }
      container.addView(preview)
      val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
      row.addView(makeChip("Insert", true) {
        currentInputConnection?.commitText(result, 1)
        quickAiResult = null
        toggleOverlay(Overlay.QUICK_AI)
      })
      row.addView(makeChip("Copy", false) {
        clipboardManager?.setPrimaryClip(ClipData.newPlainText("Dovo Quick AI", result))
      })
      row.addView(makeChip("Clear", false) {
        quickAiResult = null
        rebuildOverlay()
      })
      container.addView(row)
      return
    }

    val row1 = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      setPadding(0, dp(4f), 0, dp(4f))
    }
    row1.addView(makeChip("Rewrite", false) {
      runQuickAiTransform("Rewrite this clearly and concisely. Return only the rewritten text.")
    })
    row1.addView(makeChip("Fix grammar", false) {
      runQuickAiTransform("Fix grammar and spelling without changing meaning. Return only the corrected text.")
    })
    val translateLabel = if (activeLanguage == "nl") "Translate → EN" else "Translate → NL"
    val translateTarget = if (activeLanguage == "nl") "English" else "Dutch"
    row1.addView(makeChip(translateLabel, false) {
      runQuickAiTransform("Translate this to $translateTarget. Return only the translation.")
    })

    val row2 = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      setPadding(0, dp(2f), 0, dp(4f))
    }
    row2.addView(makeChip("Shorten", false) {
      runQuickAiTransform("Make this shorter and tighter. Return only the shortened text.")
    })
    row2.addView(makeChip("Ask custom…", true) {
      quickAiCustomMode = true
      quickAiCustomPrompt = ""
      updateReturnKeyLabel()
      rebuildOverlay()
    })
    container.addView(row1)
    container.addView(row2)
  }

  private fun runQuickAiTransform(instruction: String) {
    val ctx = currentFieldText().ifEmpty { readClipboardPlainText() ?: "" }
    if (ctx.isEmpty()) {
      quickAiError = "Type or copy text first, or tap Ask custom."
      rebuildOverlay()
      return
    }
    runQuickAiPrompt(instruction, ctx)
  }

  private fun runQuickAiPrompt(question: String, contextText: String?) {
    val machine = selectedMachine()
    if (machine == null || !machine.online) {
      quickAiError = "No paired computer is online."
      rebuildOverlay()
      return
    }
    quickAiBusy = true
    quickAiError = null
    quickAiResult = null
    rebuildOverlay()
    DovoKeyboardClient.runQuickAi(machine, question, contextText) { result ->
      quickAiBusy = false
      result.onSuccess { quickAiResult = it }
      result.onFailure { quickAiError = it.message ?: "Quick AI failed." }
      rebuildOverlay()
    }
  }

  private fun renderQuickThreadOverlay(container: LinearLayout) {
    val p = palette()
    val openBtn = if (threadCreatedId != null && threadCreatedMachineId != null) {
      makeChip("Open in Dovo", true) {
        openDeepLink("dovo://keyboard-thread?taskId=$threadCreatedId&runtimeId=$threadCreatedMachineId")
      }
    } else null
    container.addView(makeOverlayHeader("Start Dovo thread", openBtn))

    val machine = selectedMachine()
    if (catalog.machines.isEmpty() || machine == null) {
      container.addView(makeNotice("Open Dovo Studio once to sync your computers, projects, and models."))
      return
    }
    val project = selectedProject()
    val model = selectedModel()

    // Horizontal chip bar: Machine · Project · Model · Attachment
    val chipScroll = HorizontalScrollView(this).apply {
      isHorizontalScrollBarEnabled = false
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      ).apply { topMargin = dp(4f); bottomMargin = dp(4f) }
    }
    val chipRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
    val dot = if (machine.online) "● " else "○ "
    chipRow.addView(makeChip("$dot${machine.name}", threadPicker == ThreadPicker.MACHINE) {
      threadPicker = if (threadPicker == ThreadPicker.MACHINE) ThreadPicker.NONE else ThreadPicker.MACHINE
      rebuildOverlay()
    })
    chipRow.addView(makeChip(project?.name ?: "No Project", threadPicker == ThreadPicker.PROJECT) {
      threadPicker = if (threadPicker == ThreadPicker.PROJECT) ThreadPicker.NONE else ThreadPicker.PROJECT
      rebuildOverlay()
    })
    chipRow.addView(makeChip(model?.label ?: "Default model", threadPicker == ThreadPicker.MODEL) {
      threadPicker = if (threadPicker == ThreadPicker.MODEL) ThreadPicker.NONE else ThreadPicker.MODEL
      rebuildOverlay()
    })
    val attachLabel = when {
      includeThreadAttachment && threadAttachment != null -> "📎 ${threadAttachment!!.summary}"
      threadAttachment != null -> "📎 Attach clip"
      else -> "📎 Refresh clip"
    }
    chipRow.addView(makeChip(attachLabel, includeThreadAttachment && threadAttachment != null) {
      if (threadAttachment == null) {
        threadAttachment = readClipboardAttachment()
        includeThreadAttachment = threadAttachment != null
      } else {
        includeThreadAttachment = !includeThreadAttachment
      }
      rebuildOverlay()
    })
    chipScroll.addView(chipRow)
    container.addView(chipScroll)

    // Picker list when choosing Machine / Project / Model.
    if (threadPicker != ThreadPicker.NONE) {
      val (scroll, list) = makeScrollBox(112f)
      when (threadPicker) {
        ThreadPicker.MACHINE -> {
          for (m in catalog.machines) {
            val prefix = if (m.online) "● " else "○ "
            list.addView(
              makeChip("$prefix${m.name}", m.id == machine.id) {
                selectedMachineId = m.id
                selectedProjectId = m.projects.firstOrNull()?.id
                selectedModelId = m.defaultModelId ?: m.models.firstOrNull()?.id
                threadPicker = ThreadPicker.NONE
                rebuildOverlay()
              }.apply {
                layoutParams = LinearLayout.LayoutParams(
                  ViewGroup.LayoutParams.MATCH_PARENT,
                  ViewGroup.LayoutParams.WRAP_CONTENT,
                ).apply { topMargin = dp(4f) }
              },
            )
          }
        }
        ThreadPicker.PROJECT -> {
          for (proj in machine.projects) {
            val label = if (proj.branch != null) "${proj.name} · ${proj.branch}" else proj.name
            list.addView(
              makeChip(label, proj.id == project?.id) {
                selectedProjectId = proj.id
                threadPicker = ThreadPicker.NONE
                rebuildOverlay()
              }.apply {
                layoutParams = LinearLayout.LayoutParams(
                  ViewGroup.LayoutParams.MATCH_PARENT,
                  ViewGroup.LayoutParams.WRAP_CONTENT,
                ).apply { topMargin = dp(4f) }
              },
            )
          }
        }
        ThreadPicker.MODEL -> {
          for (mdl in machine.models) {
            list.addView(
              makeChip(mdl.label, mdl.id == model?.id) {
                selectedModelId = mdl.id
                threadPicker = ThreadPicker.NONE
                rebuildOverlay()
              }.apply {
                layoutParams = LinearLayout.LayoutParams(
                  ViewGroup.LayoutParams.MATCH_PARENT,
                  ViewGroup.LayoutParams.WRAP_CONTENT,
                ).apply { topMargin = dp(4f) }
              },
            )
          }
        }
        ThreadPicker.NONE -> {}
      }
      container.addView(scroll)
    }

    // Prompt preview + Start button (typed directly via QWERTY below).
    val promptRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(2f), dp(4f), dp(2f), dp(2f))
    }
    val promptTextView = TextView(this).apply {
      textSize = 13f
      maxLines = 2
      ellipsize = TextUtils.TruncateAt.START
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
        marginEnd = dp(6f)
      }
      val status = threadStatus
      if (status != null) {
        text = status
        setTextColor(if (threadCreatedId != null) p.accentBg else p.textSecondary)
      } else if (threadPromptText.isEmpty()) {
        text = "Type your thread prompt below…"
        setTextColor(p.textMuted)
      } else {
        text = "$threadPromptText▎"
        setTextColor(p.textPrimary)
      }
    }
    val startBtn = makeChip(if (threadBusy) "Starting…" else "Start", true) {
      submitQuickThread()
    }
    startBtn.isEnabled = !threadBusy
    promptRow.addView(promptTextView)
    promptRow.addView(startBtn)
    container.addView(promptRow)
  }

  private fun submitQuickThread() {
    if (threadBusy) return
    val machine = selectedMachine()
    val project = selectedProject()
    val model = selectedModel()
    if (machine == null || project == null || model == null) {
      threadStatus = "Select a computer, project, and model first."
      rebuildOverlay()
      return
    }
    if (!machine.online) {
      threadStatus = "${machine.name} is offline."
      rebuildOverlay()
      return
    }
    val prompt = threadPromptText.trim()
    val attachment = if (includeThreadAttachment) threadAttachment else null
    if (prompt.isEmpty() && attachment == null) {
      threadStatus = "Type a prompt or attach a clip first."
      rebuildOverlay()
      return
    }

    threadBusy = true
    threadStatus = "Starting on ${machine.name}…"
    threadCreatedId = null
    rebuildOverlay()

    DovoKeyboardClient.startQuickThread(machine, project, model, prompt, attachment) { result ->
      threadBusy = false
      result.onSuccess { taskId ->
        threadCreatedId = taskId
        threadCreatedMachineId = machine.id
        threadPromptText = ""
        includeThreadAttachment = false
        threadStatus = "Started thread on ${machine.name}."
      }
      result.onFailure { err ->
        threadStatus = err.message ?: "Failed to start thread."
      }
      rebuildOverlay()
    }
  }

  private fun makeNotice(message: String): TextView {
    val p = palette()
    return TextView(this).apply {
      text = message
      textSize = 12f
      setTextColor(p.textSecondary)
      setPadding(dp(8f), dp(10f), dp(8f), dp(10f))
    }
  }
}
