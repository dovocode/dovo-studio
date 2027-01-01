package expo.modules.dovokeyboard

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.inputmethodservice.InputMethodService
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.SpannableString
import android.text.Spanned
import android.text.TextUtils
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.util.Base64
import android.util.LruCache
import android.util.Size
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedTextRequest
import android.view.inputmethod.InlineSuggestionsRequest
import android.view.inputmethod.InlineSuggestionsResponse
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputContentInfo
import android.view.inputmethod.InputMethodManager
import android.view.textservice.SentenceSuggestionsInfo
import android.view.textservice.SpellCheckerSession
import android.view.textservice.SuggestionsInfo
import android.view.textservice.TextInfo
import android.view.textservice.TextServicesManager
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.PopupWindow
import android.widget.ScrollView
import android.widget.TextView
import android.widget.inline.InlinePresentationSpec
import java.io.ByteArrayOutputStream
import java.io.File
import java.text.BreakIterator
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.min

private const val SUGGESTION_REFRESH_DELAY_MS = 55L
private const val QUICK_AI_PROMPT_HINT = "Type a Quick AI prompt below, then tap Run Quick AI"

internal fun keyHapticConstant(strength: String, isLongPress: Boolean): Int = when {
  isLongPress -> HapticFeedbackConstants.LONG_PRESS
  strength == "medium" -> HapticFeedbackConstants.KEYBOARD_TAP
  else -> HapticFeedbackConstants.CLOCK_TICK
}

class DovoInputMethodService : InputMethodService(), SpellCheckerSession.SpellCheckerSessionListener {
  private enum class Layer { LETTERS, NUMBERS, SYMBOLS }
  private enum class ShiftState { LOWER, ONCE, CAPS_LOCK }
  private enum class Overlay { NONE, EMOJI, CLIPBOARD, SNIPPETS, QUICK_AI, QUICK_THREAD }
  private enum class EmojiTab { EMOJI, GIF }
  private enum class ThreadPicker { NONE, MACHINE, PROJECT, MODEL }
  private enum class BottomVariant { STANDARD, URL, EMAIL }
  private enum class CapMode { NONE, WORDS, SENTENCES, ALL_CHARACTERS }
  private enum class StripIcon {
    TOOLS_GRID,
    CHEVRON_LEFT,
    EMOJI,
    CLIPBOARD,
    BOLT,
    SPARKLES,
    NEW_THREAD,
    GLOBE,
    MIC,
    SHIFT,
    SHIFT_FILLED,
    CAPS_LOCK,
    BACKSPACE,
    RETURN,
    SEARCH,
    SEND,
    CHECK,
    ARROW_UP,
    ARROW_RIGHT,
    TAB_NEXT,
    TAB_PREVIOUS,
    CLOSE,
    PIN,
    PIN_FILLED,
    TRASH,
    PAPERCLIP,
  }

  private class StripIconDrawable(
    private val icon: StripIcon,
    private val tintColor: Int,
    private val strokePx: Float,
  ) : Drawable() {
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      color = tintColor
      strokeWidth = strokePx
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
    }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.FILL
      color = tintColor
    }

    override fun draw(canvas: Canvas) {
      val b = bounds
      val size = min(b.width(), b.height()).toFloat()
      if (size <= 0f) return
      val left = b.left + (b.width() - size) / 2f
      val top = b.top + (b.height() - size) / 2f
      val s = size / 24f

      fun x(v: Float) = left + v * s
      fun y(v: Float) = top + v * s
      fun line(vararg points: Float, close: Boolean = false) = Path().apply {
        moveTo(x(points[0]), y(points[1]))
        for (i in 2 until points.size step 2) lineTo(x(points[i]), y(points[i + 1]))
        if (close) close()
      }
      fun stroke(vararg points: Float) = canvas.drawPath(line(*points), strokePaint)

      when (icon) {
        StripIcon.TOOLS_GRID -> {
          val r = 2.1f * s
          canvas.drawRoundRect(RectF(x(3.5f), y(3.5f), x(10.5f), y(10.5f)), r, r, strokePaint)
          canvas.drawRoundRect(RectF(x(13.5f), y(3.5f), x(20.5f), y(10.5f)), r, r, strokePaint)
          canvas.drawRoundRect(RectF(x(3.5f), y(13.5f), x(10.5f), y(20.5f)), r, r, strokePaint)
          canvas.drawRoundRect(RectF(x(13.5f), y(13.5f), x(20.5f), y(20.5f)), r, r, strokePaint)
        }
        StripIcon.CHEVRON_LEFT -> {
          val p = Path().apply {
            moveTo(x(14.5f), y(6f))
            lineTo(x(8.5f), y(12f))
            lineTo(x(14.5f), y(18f))
          }
          canvas.drawPath(p, strokePaint)
        }
        StripIcon.EMOJI -> {
          canvas.drawCircle(x(12f), y(12f), 8.5f * s, strokePaint)
          canvas.drawCircle(x(9.2f), y(10f), 1.15f * s, fillPaint)
          canvas.drawCircle(x(14.8f), y(10f), 1.15f * s, fillPaint)
          val smile = RectF(x(8.2f), y(10.8f), x(15.8f), y(16.4f))
          canvas.drawArc(smile, 20f, 140f, false, strokePaint)
        }
        StripIcon.CLIPBOARD -> {
          val r = 2f * s
          canvas.drawRoundRect(RectF(x(5.5f), y(5.5f), x(18.5f), y(20.5f)), r, r, strokePaint)
          canvas.drawRoundRect(RectF(x(9f), y(3.2f), x(15f), y(6.8f)), 1.4f * s, 1.4f * s, strokePaint)
          canvas.drawLine(x(8.5f), y(11.5f), x(15.5f), y(11.5f), strokePaint)
          canvas.drawLine(x(8.5f), y(15.2f), x(13.5f), y(15.2f), strokePaint)
        }
        StripIcon.BOLT -> {
          val p = Path().apply {
            moveTo(x(13.5f), y(3f))
            lineTo(x(6f), y(13.2f))
            lineTo(x(11.8f), y(13.2f))
            lineTo(x(10.5f), y(21f))
            lineTo(x(18f), y(10.8f))
            lineTo(x(12.2f), y(10.8f))
            close()
          }
          canvas.drawPath(p, fillPaint)
        }
        StripIcon.SPARKLES -> {
          val big = Path().apply {
            moveTo(x(11f), y(3.5f))
            quadTo(x(11.6f), y(10.4f), x(18.5f), y(11f))
            quadTo(x(11.6f), y(11.6f), x(11f), y(18.5f))
            quadTo(x(10.4f), y(11.6f), x(3.5f), y(11f))
            quadTo(x(10.4f), y(10.4f), x(11f), y(3.5f))
            close()
          }
          canvas.drawPath(big, fillPaint)
          val small = Path().apply {
            moveTo(x(18f), y(14.5f))
            quadTo(x(18.3f), y(17.2f), x(21f), y(17.5f))
            quadTo(x(18.3f), y(17.8f), x(18f), y(20.5f))
            quadTo(x(17.7f), y(17.8f), x(15f), y(17.5f))
            quadTo(x(17.7f), y(17.2f), x(18f), y(14.5f))
            close()
          }
          canvas.drawPath(small, fillPaint)
        }
        StripIcon.NEW_THREAD -> {
          val r = 3.2f * s
          canvas.drawRoundRect(RectF(x(3.8f), y(4.5f), x(20.2f), y(17.5f)), r, r, strokePaint)
          val tail = Path().apply {
            moveTo(x(7.5f), y(17.5f))
            lineTo(x(6f), y(20.8f))
            lineTo(x(11f), y(17.5f))
          }
          canvas.drawPath(tail, strokePaint)
          canvas.drawLine(x(12f), y(8.2f), x(12f), y(13.8f), strokePaint)
          canvas.drawLine(x(9.2f), y(11f), x(14.8f), y(11f), strokePaint)
        }
        StripIcon.GLOBE -> {
          canvas.drawCircle(x(12f), y(12f), 8.5f * s, strokePaint)
          canvas.drawOval(RectF(x(8.2f), y(3.5f), x(15.8f), y(20.5f)), strokePaint)
          canvas.drawLine(x(3.8f), y(12f), x(20.2f), y(12f), strokePaint)
        }
        StripIcon.MIC -> {
          canvas.drawRoundRect(RectF(x(9f), y(3.5f), x(15f), y(13.5f)), 3f * s, 3f * s, fillPaint)
          val arc = RectF(x(6.2f), y(7.5f), x(17.8f), y(16.8f))
          canvas.drawArc(arc, 0f, 180f, false, strokePaint)
          canvas.drawLine(x(12f), y(16.8f), x(12f), y(20.5f), strokePaint)
          canvas.drawLine(x(9f), y(20.5f), x(15f), y(20.5f), strokePaint)
        }
        StripIcon.SHIFT, StripIcon.SHIFT_FILLED -> {
          val arrow = line(12f, 4f, 20f, 12.5f, 16f, 12.5f, 16f, 19.5f, 8f, 19.5f, 8f, 12.5f, 4f, 12.5f, close = true)
          if (icon == StripIcon.SHIFT_FILLED) canvas.drawPath(arrow, fillPaint)
          canvas.drawPath(arrow, strokePaint)
        }
        StripIcon.CAPS_LOCK -> {
          val arrow = line(12f, 3f, 20f, 11f, 16f, 11f, 16f, 16f, 8f, 16f, 8f, 11f, 4f, 11f, close = true)
          canvas.drawPath(arrow, fillPaint)
          canvas.drawPath(arrow, strokePaint)
          stroke(8f, 20.5f, 16f, 20.5f)
        }
        StripIcon.BACKSPACE -> {
          canvas.drawPath(line(9f, 5.5f, 20.5f, 5.5f, 20.5f, 18.5f, 9f, 18.5f, 3f, 12f, close = true), strokePaint)
          stroke(12f, 9.5f, 17f, 14.5f)
          stroke(17f, 9.5f, 12f, 14.5f)
        }
        StripIcon.RETURN -> {
          stroke(19.5f, 5.5f, 19.5f, 13f, 5f, 13f)
          stroke(9.5f, 8.5f, 5f, 13f, 9.5f, 17.5f)
        }
        StripIcon.SEARCH -> {
          canvas.drawCircle(x(10.5f), y(10.5f), 6f * s, strokePaint)
          stroke(15f, 15f, 20f, 20f)
        }
        StripIcon.SEND -> canvas.drawPath(line(4f, 4.5f, 20.5f, 12f, 4f, 19.5f, 7f, 12f, close = true), fillPaint)
        StripIcon.CHECK -> stroke(5f, 12.5f, 10f, 17.5f, 19.5f, 7f)
        StripIcon.ARROW_UP -> {
          stroke(12f, 19.5f, 12f, 4.5f)
          stroke(6f, 10.5f, 12f, 4.5f, 18f, 10.5f)
        }
        StripIcon.ARROW_RIGHT -> {
          stroke(4.5f, 12f, 19.5f, 12f)
          stroke(13.5f, 6f, 19.5f, 12f, 13.5f, 18f)
        }
        StripIcon.TAB_NEXT -> {
          stroke(4f, 12f, 16f, 12f)
          stroke(11f, 7f, 16f, 12f, 11f, 17f)
          stroke(20f, 6f, 20f, 18f)
        }
        StripIcon.TAB_PREVIOUS -> {
          stroke(20f, 12f, 8f, 12f)
          stroke(13f, 7f, 8f, 12f, 13f, 17f)
          stroke(4f, 6f, 4f, 18f)
        }
        StripIcon.CLOSE -> {
          stroke(6f, 6f, 18f, 18f)
          stroke(18f, 6f, 6f, 18f)
        }
        StripIcon.PIN, StripIcon.PIN_FILLED -> {
          val head = line(9.5f, 4f, 9.5f, 10f, 6.5f, 14f, 17.5f, 14f, 14.5f, 10f, 14.5f, 4f, close = true)
          if (icon == StripIcon.PIN_FILLED) canvas.drawPath(head, fillPaint)
          canvas.drawPath(head, strokePaint)
          stroke(12f, 14f, 12f, 20.5f)
        }
        StripIcon.TRASH -> {
          stroke(4.5f, 6.5f, 19.5f, 6.5f)
          stroke(9f, 6.5f, 9f, 4f, 15f, 4f, 15f, 6.5f)
          stroke(6.5f, 6.5f, 7.5f, 20f, 16.5f, 20f, 17.5f, 6.5f)
          stroke(10.3f, 10f, 10.3f, 16.5f)
          stroke(13.7f, 10f, 13.7f, 16.5f)
        }
        StripIcon.PAPERCLIP -> {
          val wire = Path().apply {
            moveTo(x(16f), y(8f))
            lineTo(x(16f), y(15.5f))
            arcTo(RectF(x(7f), y(11f), x(16f), y(20f)), 0f, 180f)
            lineTo(x(7f), y(6.5f))
            arcTo(RectF(x(7f), y(3.5f), x(13f), y(9.5f)), 180f, 180f)
            lineTo(x(13f), y(15f))
            arcTo(RectF(x(10f), y(13.5f), x(13f), y(16.5f)), 0f, 180f)
            lineTo(x(10f), y(8f))
          }
          canvas.save()
          canvas.rotate(45f, x(12f), y(12f))
          canvas.drawPath(wire, strokePaint)
          canvas.restore()
        }
      }
    }

    override fun setAlpha(alpha: Int) {
      strokePaint.alpha = alpha
      fillPaint.alpha = alpha
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
      strokePaint.colorFilter = colorFilter
      fillPaint.colorFilter = colorFilter
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
  }

  private sealed class KeyAction {
    data class CharKey(val base: String) : KeyAction()
    object Shift : KeyAction()
    object Backspace : KeyAction()
    data class ModeSwitch(val label: String) : KeyAction()
    data class SubSwitch(val label: String) : KeyAction()
    object Space : KeyAction()
    object ReturnKey : KeyAction()
  }

  private data class KeyEntry(
    val view: View,
    val rowIndex: Int,
    val action: KeyAction,
    val isModifier: Boolean,
    val isNumberRow: Boolean = false,
  )

  private data class FieldTypingPolicy(
    val isSensitive: Boolean,
    val allowAutoCorrect: Boolean,
    val allowSuggestions: Boolean,
    val allowAutoCap: Boolean,
    val allowDoubleSpacePeriod: Boolean,
    val allowQuickAiContext: Boolean,
    val noEnterAction: Boolean,
    val imeAction: Int,
    val capMode: CapMode,
    val preferredInitialLayer: Layer,
    val bottomVariant: BottomVariant,
  ) {
    companion object {
      val STANDARD = FieldTypingPolicy(
        isSensitive = false,
        allowAutoCorrect = true,
        allowSuggestions = true,
        allowAutoCap = true,
        allowDoubleSpacePeriod = true,
        allowQuickAiContext = true,
        noEnterAction = false,
        imeAction = EditorInfo.IME_ACTION_NONE,
        capMode = CapMode.SENTENCES,
        preferredInitialLayer = Layer.LETTERS,
        bottomVariant = BottomVariant.STANDARD,
      )

      fun resolve(info: EditorInfo?): FieldTypingPolicy {
        if (info == null) return STANDARD
        val inputType = info.inputType
        val inputClass = inputType and InputType.TYPE_MASK_CLASS
        val variation = inputType and InputType.TYPE_MASK_VARIATION
        val flags = inputType and InputType.TYPE_MASK_FLAGS
        val imeOptions = info.imeOptions

        val isPassword =
          (inputClass == InputType.TYPE_CLASS_TEXT && (
            variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
              variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD ||
              variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
            )) ||
            (inputClass == InputType.TYPE_CLASS_NUMBER && variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD)
        val noPersonalized = (imeOptions and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING) != 0
        val noSuggestionsFlag = (flags and InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS) != 0
        val isUrl = inputClass == InputType.TYPE_CLASS_TEXT && variation == InputType.TYPE_TEXT_VARIATION_URI
        val isEmail = inputClass == InputType.TYPE_CLASS_TEXT && (
          variation == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS ||
            variation == InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS
          )
        val isNumeric =
          inputClass == InputType.TYPE_CLASS_NUMBER ||
            inputClass == InputType.TYPE_CLASS_PHONE ||
            inputClass == InputType.TYPE_CLASS_DATETIME
        val isMultiline = (flags and InputType.TYPE_TEXT_FLAG_MULTI_LINE) != 0
        val noEnterAction = (imeOptions and EditorInfo.IME_FLAG_NO_ENTER_ACTION) != 0 || isMultiline
        val imeAction = imeOptions and EditorInfo.IME_MASK_ACTION

        val isSensitive = isPassword
        // Keep opt-in tap suggestions active for non-sensitive prose fields even when a chat/command composer
        // sets TYPE_TEXT_FLAG_NO_SUGGESTIONS to avoid unwanted automatic rewrites (like Dovo's own composer).
        val allowSuggestions = !isSensitive && !noPersonalized && !isUrl && !isEmail && !isNumeric
        val allowAutoCorrect = allowSuggestions && !noSuggestionsFlag
        val allowDoubleSpacePeriod = !isSensitive && !isUrl && !isEmail && !isNumeric

        val capMode = when {
          isSensitive || isUrl || isEmail || isNumeric -> CapMode.NONE
          (flags and InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS) != 0 -> CapMode.ALL_CHARACTERS
          (flags and InputType.TYPE_TEXT_FLAG_CAP_WORDS) != 0 -> CapMode.WORDS
          (flags and InputType.TYPE_TEXT_FLAG_CAP_SENTENCES) != 0 -> CapMode.SENTENCES
          inputClass == InputType.TYPE_CLASS_TEXT && variation == InputType.TYPE_TEXT_VARIATION_SHORT_MESSAGE -> CapMode.SENTENCES
          inputClass == InputType.TYPE_CLASS_TEXT && !noSuggestionsFlag -> CapMode.SENTENCES
          else -> CapMode.NONE
        }

        val bottomVariant = when {
          isUrl -> BottomVariant.URL
          isEmail -> BottomVariant.EMAIL
          else -> BottomVariant.STANDARD
        }

        return FieldTypingPolicy(
          isSensitive = isSensitive,
          allowAutoCorrect = allowAutoCorrect,
          allowSuggestions = allowSuggestions,
          allowAutoCap = capMode != CapMode.NONE,
          allowDoubleSpacePeriod = allowDoubleSpacePeriod,
          allowQuickAiContext = !isSensitive && !noPersonalized,
          noEnterAction = noEnterAction,
          imeAction = imeAction,
          capMode = capMode,
          preferredInitialLayer = if (isNumeric) Layer.NUMBERS else Layer.LETTERS,
          bottomVariant = bottomVariant,
        )
      }
    }
  }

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

  private data class KeyGridContent(
    val layer: Layer,
    val keyHeight: String,
    val showNumberRow: Boolean,
    val bottomVariant: BottomVariant,
    val palette: Palette,
  )

  private data class ToolbarContent(val panels: List<Overlay>, val activeOverlay: Overlay, val palette: Palette)

  private data class ToolsToggleContent(val showBackToSuggestions: Boolean, val palette: Palette)

  private data class SuggestionSlotStyle(val isAutoFix: Boolean, val isKeepEscape: Boolean, val palette: Palette)

  private data class LanguageBadgeContent(val language: String, val palette: Palette)

  private data class ActivePointer(
    val pointerId: Int,
    val beganAtMs: Long,
    var anchorX: Float,
    var anchorY: Float,
    var lastX: Float,
    var entry: KeyEntry,
    var resolvedAction: KeyAction,
    var previousAction: KeyAction? = null,
    var switchedAtMs: Long? = null,
    var committed: Boolean = false,
    var trackpadArmed: Boolean = false,
    var didEmitScrub: Boolean = false,
    var scrubAccumulatorPx: Float = 0f,
    var longPressRunnable: Runnable? = null,
  )

  private val mainHandler = Handler(Looper.getMainLooper())
  private val ioExecutor = Executors.newSingleThreadExecutor()
  // Downloads never wait on ioExecutor, which saves learned words and reads attachments.
  private val gifExecutor = Executors.newSingleThreadExecutor()
  private val gifThumbExecutor = Executors.newFixedThreadPool(4)
  private val predictionEngine = DovoPredictionEngine()
  private var layer = Layer.LETTERS
  private var shiftState = ShiftState.LOWER
  private var activeOverlay = Overlay.NONE
  private var activeLanguage = "en"
  private var spellCheckerLanguage = ""
  private var settings = DovoKeyboardStore.KeyboardSettings()
  private var fieldPolicy = FieldTypingPolicy.STANDARD
  private var catalog = DovoKeyboardStore.RuntimeCatalog(null, emptyList())
  private var clipboardItems = listOf<DovoKeyboardStore.ClipboardItem>()
  private var clipboardSyncConfig: DovoKeyboardStore.ClipboardSyncConfig? = null
  private var clipboardSyncBusy = false
  private var clipboardSyncStatus: String? = null
  private var snippets = listOf<DovoKeyboardStore.SnippetItem>()
  private var pendingDictation: String? = null
  private var currentSuggestions = listOf<String>()
  private var currentKeepEscapeIndex: Int? = null
  private var currentAutoCorrectWord: String? = null
  private var currentAutoCorrectFix: String? = null
  private var lastAutoCorrection: Pair<String, String>? = null
  private var spellRequestGeneration = 0
  private var spellRequestWord = ""
  private var loadedStoreRevision: Int? = null
  private val suggestionRefresh = Runnable { refreshSuggestions() }

  // Android 11+ Inline Autofill / OTP views.
  private var inlineAutofillViews = listOf<View>()

  // Inline Quick-Start Thread state.
  private var selectedMachineId: String? = null
  private var selectedProjectId: String? = null
  private var selectedModelId: String? = null
  private var threadPromptText = ""
  private var threadAttachment: KeyboardAttachmentPayload? = null
  private var includeThreadAttachment = false
  private var loadingClipboardAttachment = false
  private var threadPicker = ThreadPicker.NONE
  private var threadBusy = false
  private var threadStatus: String? = null
    set(value) {
      field = value
      threadHandoff = null
    }
  private var threadHandoff: String? = null
  private var threadCreatedId: String? = null
  private var threadCreatedMachineId: String? = null
  private var pendingThreadAttempt: KeyboardThreadAttempt? = null

  // Inline Quick AI state.
  private var quickAiBusy = false
  private var quickAiResult: String? = null
  private var quickAiError: String? = null
    set(value) {
      field = value
      quickAiHandoff = null
    }
  private var quickAiHandoff: String? = null
  private var quickAiCustomMode = false
  private var quickAiCustomPrompt = ""

  // Inline Emoji & GIF overlay state.
  private var emojiTab = EmojiTab.EMOJI
  private var emojiCategoryIndex = 1
  private var emojiSearchQuery = ""
  private var emojiSearchActive = false
  private var recentEmojis = listOf<String>()
  private var emojiCatalog = listOf<DovoKeyboardStore.BundledEmojiCategory>()
  private var emojiSkinTones = mutableMapOf<String, String>()
  private var emojiSkinPopup: PopupWindow? = null
  private var gifResults = listOf<KeyboardGifItem>()
  private var gifBusy = false
  private var gifError: String? = null
  private var gifStatusBanner: String? = null
  private var gifLastLoadedQuery: String? = null
  private var gifSearchGeneration = 0
  private var gifSearchRunnable: Runnable? = null
  private val gifThumbCache = LruCache<String, Bitmap>(24)
  private val gifThumbViews = mutableMapOf<String, MutableList<ImageView>>()
  private var inlineEmojiSearchView: TextView? = null
  private var dismissedOtpCode: String? = null

  // Gesture state.
  private var lastShiftTapMs = 0L
  private var lastSpaceTapMs = 0L
  private var backspaceRepeatRunnable: Runnable? = null
  private var backspaceRepeatCount = 0
  private var accentPopup: PopupWindow? = null

  // Views.
  private var rootContainer: LinearLayout? = null
  private var toolsToggleButton: ImageView? = null
  private var suggestionsContainer: LinearLayout? = null
  private var toolbarContainer: LinearLayout? = null
  private var toolbarManuallyExpanded = false
  private var overlayContainer: LinearLayout? = null
  private var gridContainer: DovoTouchGridLayout? = null
  private var micButtonView: View? = null
  private var spaceLangView: TextView? = null
  private val letterButtons = mutableListOf<Pair<String, TextView>>()
  private val keyRows = mutableListOf<List<KeyEntry>>()
  private var renderedKeyGrid: KeyGridContent? = null
  private var renderedToolbar: ToolbarContent? = null
  private var renderedToolsToggle: ToolsToggleContent? = null
  private var suggestionSlots = listOf<TextView>()
  private var suggestionDividers = listOf<View>()
  private var shiftKeyView: ImageView? = null
  private var returnKeyView: ImageView? = null
  private var inlineThreadPromptView: TextView? = null
  private var inlineQuickAiPromptView: TextView? = null

  private var clipboardManager: ClipboardManager? = null
  private var spellCheckerSession: SpellCheckerSession? = null

  private val clipboardListener = ClipboardManager.OnPrimaryClipChangedListener {
    if (captureSystemClipboard() && activeOverlay == Overlay.CLIPBOARD) rebuildOverlay()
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
    // Honor Android 12+ Material You dynamic accent with a high-contrast Dovo blue fallback.
    val dynamicAccent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      runCatching {
        getColor(if (dark) android.R.color.system_accent1_200 else android.R.color.system_accent1_600)
      }.getOrNull()
    } else null
    return if (dark) {
      Palette(
        background = Color.parseColor("#121214"),
        keyBg = Color.parseColor("#333337"),
        keyPressedBg = Color.parseColor("#4F4F56"),
        modifierBg = Color.parseColor("#252529"),
        accentBg = dynamicAccent ?: Color.parseColor("#6FA8DF"),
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
        accentBg = dynamicAccent ?: Color.parseColor("#2975DC"),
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
    reloadSharedStateIfChanged()
    initSpellChecker()
  }

  override fun onDestroy() {
    runCatching { clipboardManager?.removePrimaryClipChangedListener(clipboardListener) }
    runCatching { spellCheckerSession?.close() }
    stopBackspaceRepeat()
    mainHandler.removeCallbacks(suggestionRefresh)
    accentPopup?.dismiss()
    ioExecutor.shutdownNow()
    gifExecutor.shutdownNow()
    gifThumbExecutor.shutdownNow()
    super.onDestroy()
  }

  // MARK: - Android 11+ Inline Autofill & OTP Suggestions

  override fun onCreateInlineSuggestionsRequest(uiExtras: Bundle): InlineSuggestionsRequest? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
    val minSize = Size(dp(64f), dp(30f))
    val maxSize = Size(dp(220f), dp(36f))
    val spec = InlinePresentationSpec.Builder(minSize, maxSize).build()
    return InlineSuggestionsRequest.Builder(listOf(spec))
      .setMaxSuggestionCount(4)
      .build()
  }

  override fun onInlineSuggestionsResponse(response: InlineSuggestionsResponse): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false
    val suggestions = response.inlineSuggestions
    if (suggestions.isEmpty()) {
      inlineAutofillViews = emptyList()
      refreshSuggestions()
      return true
    }
    val inflated = mutableListOf<View>()
    val total = suggestions.size
    var completed = 0
    for (suggestion in suggestions) {
      suggestion.inflate(
        this,
        Size(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34f)),
        mainExecutor,
      ) { view ->
        if (view != null) {
          inflated.add(view)
        }
        completed += 1
        if (completed == total) {
          inlineAutofillViews = inflated.toList()
          refreshSuggestions()
        }
      }
    }
    return true
  }

  private fun withAlpha(color: Int, alphaFraction: Float): Int {
    val a = (alphaFraction.coerceIn(0f, 1f) * 255f).toInt()
    return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color))
  }

  private fun pressableBg(
    normalColor: Int,
    pressedColor: Int,
    radiusDp: Float = 10f,
    strokeColor: Int = Color.TRANSPARENT,
  ): Drawable =
    StateListDrawable().apply {
      addState(intArrayOf(android.R.attr.state_pressed), roundedBg(pressedColor, radiusDp, strokeColor))
      addState(intArrayOf(), roundedBg(normalColor, radiusDp, strokeColor))
    }

  private fun lineIcon(icon: StripIcon, tint: Int): Drawable =
    StripIconDrawable(icon, tint, dp(1.7f).toFloat().coerceAtLeast(2f))

  private fun makePanelIconButton(icon: StripIcon, desc: String, tint: Int, onClick: () -> Unit): ImageView {
    val p = palette()
    return ImageView(this).apply {
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      setPadding(dp(10f), dp(7f), dp(10f), dp(7f))
      setImageDrawable(lineIcon(icon, tint))
      contentDescription = desc
      background = pressableBg(Color.TRANSPARENT, withAlpha(p.modifierBg, 0.85f), 7f)
      layoutParams = LinearLayout.LayoutParams(dp(36f), dp(30f))
      setOnClickListener {
        triggerHaptic(it)
        onClick()
      }
    }
  }

  private fun makeStripIconButton(
    icon: StripIcon,
    desc: String,
    active: Boolean,
    onClick: () -> Unit,
  ): ImageView {
    val p = palette()
    val tint = if (active) p.accentBg else p.textSecondary
    val normalFill = if (active) withAlpha(p.accentBg, 0.18f) else Color.TRANSPARENT
    val pressedFill = if (active) withAlpha(p.accentBg, 0.28f) else withAlpha(p.modifierBg, 0.85f)
    val stroke = if (active) withAlpha(p.accentBg, 0.42f) else Color.TRANSPARENT
    return ImageView(this).apply {
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      val pad = dp(7f)
      setPadding(pad, pad, pad, pad)
      setImageDrawable(lineIcon(icon, tint))
      contentDescription = desc
      background = pressableBg(normalFill, pressedFill, 10f, stroke)
      setOnClickListener {
        triggerHaptic(it)
        onClick()
      }
    }
  }

  override fun onCreateInputView(): View {
    reloadSharedStateIfChanged()
    val p = palette()
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(p.background)
      setPadding(dp(3f), dp(2f), dp(3f), dp(6f))
      layoutParams = ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      )
    }
    rootContainer = root

    // Top bar: collapsible tools toggle + spacious suggestions/status left, ghost Dovo tools right.
    val topBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(44f))
      setPadding(dp(6f), dp(4f), dp(6f), dp(4f))
    }
    toolsToggleButton = ImageView(this).apply {
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      val pad = dp(7f)
      setPadding(pad, pad, pad, pad)
      visibility = View.GONE
      layoutParams = LinearLayout.LayoutParams(dp(34f), dp(34f)).apply {
        marginEnd = dp(4f)
      }
      setOnClickListener {
        triggerHaptic(it)
        toolbarManuallyExpanded = !toolbarManuallyExpanded
        refreshSuggestions()
      }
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
    topBar.addView(toolsToggleButton)
    topBar.addView(suggestionsContainer)
    topBar.addView(toolbarContainer)
    root.addView(topBar)

    val topBarHairline = View(this).apply {
      setBackgroundColor(withAlpha(p.border, 0.75f))
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1f).coerceAtLeast(1)).apply {
        setMargins(dp(8f), 0, dp(8f), dp(2f))
      }
    }
    root.addView(topBarHairline)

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

    // Grid-level multi-touch keycap container with zero dead gaps & ordered rollover.
    val grid = DovoTouchGridLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      )
    }
    gridContainer = grid
    root.addView(grid)

    // Bottom utility strip (Globe left, Mic right) with crisp vector icons.
    val bottomStrip = FrameLayout(this).apply {
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(42f))
      setPadding(dp(12f), dp(4f), dp(12f), dp(2f))
    }
    val globeBtn = ImageView(this).apply {
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      val pad = dp(8f)
      setPadding(pad, pad, pad, pad)
      setImageDrawable(lineIcon(StripIcon.GLOBE, p.textSecondary))
      background = pressableBg(Color.TRANSPARENT, withAlpha(p.modifierBg, 0.75f), 10f)
      contentDescription = "Next keyboard"
      layoutParams = FrameLayout.LayoutParams(dp(40f), dp(36f), Gravity.START or Gravity.CENTER_VERTICAL)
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
    val micBtn = ImageView(this).apply {
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      val pad = dp(8f)
      setPadding(pad, pad, pad, pad)
      setImageDrawable(lineIcon(StripIcon.MIC, p.textSecondary))
      background = pressableBg(Color.TRANSPARENT, withAlpha(p.modifierBg, 0.75f), 10f)
      contentDescription = "Dovo Dictation"
      layoutParams = FrameLayout.LayoutParams(dp(40f), dp(36f), Gravity.END or Gravity.CENTER_VERTICAL)
      setOnClickListener {
        triggerHaptic(it)
        handleMicTap()
      }
    }
    micButtonView = micBtn
    bottomStrip.addView(globeBtn)
    bottomStrip.addView(micBtn)
    root.addView(bottomStrip)

    renderedToolbar = null
    renderedToolsToggle = null
    rebuildToolbar()
    rebuildKeyGrid()
    refreshSuggestions()
    return root
  }

  override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
    super.onStartInputView(info, restarting)
    inlineAutofillViews = emptyList()
    currentSuggestions = emptyList()
    spellRequestGeneration++
    val previousPolicy = fieldPolicy
    reloadSharedStateIfChanged()
    fieldPolicy = FieldTypingPolicy.resolve(info)
    if (spellCheckerLanguage != activeLanguage) {
      initSpellChecker()
    }
    val keepsLayer = restarting && fieldPolicy == previousPolicy
    if (!keepsLayer && !isTypingInlinePrompt()) {
      layer = fieldPolicy.preferredInitialLayer
    }
    captureSystemClipboard()
    val gridChanged = keyGridContent() != renderedKeyGrid
    if (!restarting || gridChanged) gridContainer?.cancelAllPointers()
    if (gridChanged) rebuildKeyGrid() else updateLanguageBadge()
    micButtonView?.visibility = if (settings.dictationEnabled) View.VISIBLE else View.GONE
    applyAutoCapIfNeeded()
    rebuildToolbar()
    updateReturnKeyLabel()
    refreshSuggestions()
    if (activeOverlay != Overlay.NONE) {
      rebuildOverlay()
    }
  }

  override fun onFinishInputView(finishingInput: Boolean) {
    persistPredictionsIfNeeded(force = true)
    mainHandler.removeCallbacks(suggestionRefresh)
    gridContainer?.cancelAllPointers()
    inlineAutofillViews = emptyList()
    lastAutoCorrection = null
    super.onFinishInputView(finishingInput)
  }

  private fun reloadSharedStateIfChanged() {
    val revision = DovoKeyboardStore.revision
    if (revision == loadedStoreRevision) return
    loadedStoreRevision = revision
    settings = DovoKeyboardStore.loadConfig(this)
    activeLanguage = if (settings.language == "nl") "nl" else "en"
    predictionEngine.replaceUserData(DovoKeyboardStore.loadUserPredictions(this))
    clipboardItems = DovoKeyboardStore.loadClipboard(this)
    snippets = DovoKeyboardStore.loadSnippets(this)
    catalog = DovoKeyboardStore.loadCatalog(this)
    // Peek without deleting so transcripts survive IME process death until confirmed insertion.
    pendingDictation = DovoKeyboardStore.peekPendingDictation(this)
    ensureValidThreadSelections()
  }

  private fun persistPredictionsIfNeeded(force: Boolean = false) {
    if (!predictionEngine.hasUnsavedChanges) return
    if (!force && !predictionEngine.shouldFlushNow()) return
    val snapshot = predictionEngine.exportUserData()
    predictionEngine.markSaved()
    ioExecutor.execute {
      runCatching { DovoKeyboardStore.saveUserPredictions(this, snapshot) }
    }
  }

  private fun recordCommittedWordIfAllowed(word: String, beforeWordContext: String) {
    if (fieldPolicy.isSensitive || !fieldPolicy.allowSuggestions || isTypingInlinePrompt() || word.isEmpty()) return
    predictionEngine.recordCommittedWord(word, beforeWordContext)
    persistPredictionsIfNeeded(force = false)
  }

  private fun initSpellChecker() {
    runCatching {
      spellCheckerSession?.close()
      val tsm = getSystemService(Context.TEXT_SERVICES_MANAGER_SERVICE) as? TextServicesManager
      val locale = if (activeLanguage == "nl") Locale("nl", "NL") else Locale.US
      spellCheckerLanguage = activeLanguage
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
      selectedProjectId = machine.projects.firstOrNull { it.kind == "scratch" }?.id ?: machine.projects.firstOrNull()?.id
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
    return m.projects.firstOrNull { it.id == selectedProjectId }
      ?: m.projects.firstOrNull { it.kind == "scratch" }
      ?: m.projects.firstOrNull()
  }

  private fun selectedModel(): DovoKeyboardStore.ModelItem? {
    val m = selectedMachine() ?: return null
    return m.models.firstOrNull { it.id == selectedModelId }
      ?: m.models.firstOrNull { it.id == m.defaultModelId }
      ?: m.models.firstOrNull()
  }

  private fun triggerHaptic(view: View?, isLongPress: Boolean = false) {
    if (!settings.hapticFeedback || settings.hapticStrength == "off") return
    view?.performHapticFeedback(keyHapticConstant(settings.hapticStrength, isLongPress))
  }

  // MARK: - Top Toolbar & Suggestions

  private fun rebuildToolbar(collapsePanels: Boolean = false, showBackToSuggestions: Boolean = false) {
    val container = toolbarContainer ?: return
    val p = palette()
    val items = listOf(
      Triple(StripIcon.EMOJI, Overlay.EMOJI, "Emoji & GIF"),
      Triple(StripIcon.CLIPBOARD, Overlay.CLIPBOARD, "Clipboard"),
      Triple(StripIcon.BOLT, Overlay.SNIPPETS, "Snippets"),
      Triple(StripIcon.SPARKLES, Overlay.QUICK_AI, "Quick AI"),
      Triple(StripIcon.NEW_THREAD, Overlay.QUICK_THREAD, "New Thread"),
    ).filter { (_, panel, _) ->
      settings.showToolbar &&
        (panel != Overlay.QUICK_AI || settings.quickAiEnabled) &&
        (panel != Overlay.QUICK_THREAD || settings.quickThreadEnabled)
    }
    val content = ToolbarContent(items.map { it.second }, activeOverlay, p)
    if (content != renderedToolbar) {
      renderedToolbar = content
      container.removeAllViews()
      for ((icon, panel, desc) in items) {
        val btn = makeStripIconButton(icon, desc, activeOverlay == panel) {
          toggleOverlay(panel)
        }.apply {
          layoutParams = LinearLayout.LayoutParams(dp(34f), dp(34f)).apply {
            marginStart = dp(2f)
          }
        }
        container.addView(btn)
      }
    }

    val hasPanels = items.isNotEmpty()
    container.visibility = if (hasPanels && !collapsePanels) View.VISIBLE else View.GONE

    toolsToggleButton?.let { toggle ->
      val showToggle = hasPanels && (collapsePanels || showBackToSuggestions)
      toggle.visibility = if (showToggle) View.VISIBLE else View.GONE
      val toggleContent = ToolsToggleContent(showBackToSuggestions, p)
      if (showToggle && toggleContent != renderedToolsToggle) {
        renderedToolsToggle = toggleContent
        val icon = if (showBackToSuggestions) StripIcon.CHEVRON_LEFT else StripIcon.TOOLS_GRID
        val tint = if (showBackToSuggestions) p.accentBg else p.textSecondary
        val normalFill = if (showBackToSuggestions) withAlpha(p.accentBg, 0.16f) else Color.TRANSPARENT
        val stroke = if (showBackToSuggestions) withAlpha(p.accentBg, 0.36f) else Color.TRANSPARENT
        toggle.setImageDrawable(lineIcon(icon, tint))
        toggle.background = pressableBg(normalFill, withAlpha(p.modifierBg, 0.85f), 10f, stroke)
        toggle.contentDescription = if (showBackToSuggestions) "Back to suggestions" else "Show Dovo tools"
      }
    }
  }

  private fun makeStripCapsule(label: String, accent: Boolean, onClick: () -> Unit): TextView {
    val p = palette()
    val fill = if (accent) withAlpha(p.accentBg, 0.16f) else withAlpha(p.modifierBg, 0.55f)
    val pressed = if (accent) withAlpha(p.accentBg, 0.28f) else withAlpha(p.modifierBg, 0.90f)
    val stroke = if (accent) withAlpha(p.accentBg, 0.42f) else withAlpha(p.border, 0.85f)
    return TextView(this).apply {
      text = label
      textSize = 12.5f
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
      gravity = Gravity.CENTER_VERTICAL
      typeface = Typeface.DEFAULT_BOLD
      setTextColor(if (accent) p.accentBg else p.textPrimary)
      background = pressableBg(fill, pressed, 14f, stroke)
      setPadding(dp(11f), dp(4f), dp(11f), dp(4f))
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        dp(28f),
      )
      setOnClickListener {
        triggerHaptic(it)
        onClick()
      }
    }
  }

  private fun showLanguageBadge() {
    val container = suggestionsContainer ?: return
    val content = LanguageBadgeContent(activeLanguage, palette())
    if (container.childCount == 1 && container.getChildAt(0).tag == content) return
    container.removeAllViews()
    container.addView(makeLanguageBadge(content))
  }

  private fun makeLanguageBadge(content: LanguageBadgeContent): TextView {
    val p = content.palette
    val langCode = if (activeLanguage == "nl") "NL" else "EN"
    val full = "Dovo · $langCode"
    val styled = SpannableString(full).apply {
      setSpan(ForegroundColorSpan(p.textSecondary), 0, 5, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      setSpan(ForegroundColorSpan(p.textMuted), 5, 7, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      setSpan(ForegroundColorSpan(p.textPrimary), 7, full.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      setSpan(StyleSpan(Typeface.BOLD), 7, full.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
    return TextView(this).apply {
      tag = content
      text = styled
      textSize = 12f
      maxLines = 1
      gravity = Gravity.CENTER_VERTICAL
      background = pressableBg(
        withAlpha(p.modifierBg, 0.55f),
        withAlpha(p.modifierBg, 0.92f),
        14f,
        withAlpha(p.border, 0.85f),
      )
      setPadding(dp(10f), dp(4f), dp(10f), dp(4f))
      contentDescription = if (activeLanguage == "nl") "Switch to English" else "Switch to Dutch"
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        dp(28f),
      )
      setOnClickListener {
        triggerHaptic(it)
        toggleLanguage()
      }
    }
  }

  private fun renderSuggestionRow(
    items: List<String>,
    autoFix: String?,
    keepEscapeIndex: Int?,
    onSelect: (index: Int, item: String, isKeepEscape: Boolean) -> Unit,
  ) {
    val container = suggestionsContainer ?: return
    val p = palette()
    val shown = items.take(3)
    val autoFixIndices = hashSetOf<Int>()
    shown.forEachIndexed { idx, suggestion ->
      val isKeep = keepEscapeIndex == idx
      if (!isKeep && autoFix != null && suggestion.equals(autoFix, ignoreCase = true)) {
        autoFixIndices.add(idx)
      }
    }

    if (suggestionSlots.firstOrNull()?.parent !== container) buildSuggestionRow(container)
    suggestionSlots.forEachIndexed { idx, slot ->
      val suggestion = shown.getOrNull(idx)
      slot.visibility = if (suggestion == null) View.GONE else View.VISIBLE
      if (suggestion == null) return@forEachIndexed
      val isKeep = keepEscapeIndex == idx
      if (slot.text.toString() != suggestion) slot.text = suggestion
      styleSuggestionSlot(slot, SuggestionSlotStyle(autoFixIndices.contains(idx), isKeep, p))
      slot.setOnClickListener {
        triggerHaptic(it)
        onSelect(idx, suggestion, isKeep)
      }
    }
    suggestionDividers.forEachIndexed { idx, divider ->
      val touchesAutoFix = autoFixIndices.contains(idx) || autoFixIndices.contains(idx + 1)
      divider.visibility = if (idx < shown.lastIndex) View.VISIBLE else View.GONE
      divider.setBackgroundColor(if (touchesAutoFix) Color.TRANSPARENT else withAlpha(p.border, 0.85f))
    }
  }

  private fun buildSuggestionRow(container: LinearLayout) {
    container.removeAllViews()
    suggestionSlots = List(3) {
      TextView(this).apply {
        textSize = 15f
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
        gravity = Gravity.CENTER
        layoutParams = LinearLayout.LayoutParams(0, dp(32f), 1f).apply {
          marginStart = dp(2f)
          marginEnd = dp(2f)
        }
      }
    }
    suggestionDividers = List(2) {
      View(this).apply {
        layoutParams = LinearLayout.LayoutParams(dp(1f).coerceAtLeast(1), dp(16f))
      }
    }
    suggestionSlots.forEachIndexed { idx, slot ->
      container.addView(slot)
      suggestionDividers.getOrNull(idx)?.let(container::addView)
    }
  }

  private fun styleSuggestionSlot(slot: TextView, style: SuggestionSlotStyle) {
    if (slot.tag == style) return
    slot.tag = style
    val p = style.palette
    slot.typeface = if (style.isAutoFix) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
    slot.setTextColor(
      when {
        style.isAutoFix -> p.accentBg
        style.isKeepEscape -> p.textSecondary
        else -> p.textPrimary
      },
    )
    slot.background = pressableBg(
      normalColor = if (style.isAutoFix) withAlpha(p.accentBg, 0.16f) else Color.TRANSPARENT,
      pressedColor = if (style.isAutoFix) withAlpha(p.accentBg, 0.28f) else withAlpha(p.modifierBg, 0.85f),
      radiusDp = 10f,
      strokeColor = if (style.isAutoFix) withAlpha(p.accentBg, 0.36f) else Color.TRANSPARENT,
    )
    slot.setPadding(dp(6f), dp(4f), dp(6f), dp(4f))
  }

  private fun scheduleSuggestionRefresh() {
    mainHandler.removeCallbacks(suggestionRefresh)
    mainHandler.postDelayed(suggestionRefresh, SUGGESTION_REFRESH_DELAY_MS)
  }

  private fun refreshSuggestions() {
    mainHandler.removeCallbacks(suggestionRefresh)
    val container = suggestionsContainer ?: return

    // Android 11+ Inline Autofill / OTP takes top priority in the suggestion strip.
    if (inlineAutofillViews.isNotEmpty() && !isTypingInlinePrompt()) {
      rebuildToolbar(collapsePanels = false, showBackToSuggestions = false)
      container.removeAllViews()
      val scroll = HorizontalScrollView(this).apply {
        isHorizontalScrollBarEnabled = false
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
      }
      val row = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
      }
      for (chip in inlineAutofillViews) {
        (chip.parent as? ViewGroup)?.removeView(chip)
        row.addView(chip)
      }
      scroll.addView(row)
      container.addView(scroll)
      return
    }

    val dictation = pendingDictation
    if (!dictation.isNullOrEmpty()) {
      rebuildToolbar(collapsePanels = false, showBackToSuggestions = false)
      container.removeAllViews()
      container.addView(
        makeStripCapsule("Insert dictation", accent = true) {
          if (insertTypedText(dictation)) {
            DovoKeyboardStore.clearPendingDictation(this)
            pendingDictation = null
          }
          refreshSuggestions()
        },
      )
      return
    }

    if (isTypingInlinePrompt()) {
      rebuildToolbar(collapsePanels = false, showBackToSuggestions = false)
      container.removeAllViews()
      return
    }

    val before = currentInputConnection?.getTextBeforeCursor(80, 0)?.toString() ?: ""
    val word = if (settings.showSuggestions && fieldPolicy.allowSuggestions) {
      DovoPredictionEngine.extractTrailingWord(before)
    } else ""
    if (word.isEmpty()) {
      currentKeepEscapeIndex = null
      currentAutoCorrectWord = null
      currentAutoCorrectFix = null
      // Surface one-tap OTP quick-paste from local or synced clipboard when not in a password field.
      val detectedOtp = if (settings.quickPasteBar && !fieldPolicy.isSensitive) findRecentOtpCode() else null
      if (detectedOtp != null && detectedOtp != dismissedOtpCode) {
        toolbarManuallyExpanded = false
        rebuildToolbar(collapsePanels = false, showBackToSuggestions = false)
        container.removeAllViews()
        container.addView(
          makeStripCapsule("OTP · $detectedOtp", accent = true) {
            dismissedOtpCode = detectedOtp
            insertTypedText(detectedOtp)
            refreshSuggestions()
          },
        )
        return
      }
      // Context-aware next-word EN/NL predictions (trigrams + user bigrams + static bigrams).
      val nextWords = if (settings.showSuggestions && fieldPolicy.allowSuggestions) {
        predictionEngine.predictNextWords(before, activeLanguage)
      } else emptyList()
      if (nextWords.isNotEmpty()) {
        if (activeOverlay == Overlay.NONE && !toolbarManuallyExpanded) {
          rebuildToolbar(collapsePanels = true, showBackToSuggestions = false)
          renderSuggestionRow(nextWords, autoFix = null, keepEscapeIndex = null) { _, prediction, _ ->
            acceptNextWordPrediction(prediction)
          }
          return
        }
        rebuildToolbar(
          collapsePanels = false,
          showBackToSuggestions = activeOverlay == Overlay.NONE && toolbarManuallyExpanded,
        )
        showLanguageBadge()
        return
      }
      toolbarManuallyExpanded = false
      rebuildToolbar(collapsePanels = false, showBackToSuggestions = false)
      showLanguageBadge()
      return
    }

    updateWordSuggestions(word, before)
    renderSuggestionChips(word)

    val gen = ++spellRequestGeneration
    spellRequestWord = word
    runCatching {
      spellCheckerSession?.getSentenceSuggestions(arrayOf(TextInfo(word, gen, 0)), 4)
    }
  }

  private fun updateWordSuggestions(word: String, before: String, systemSuggestions: List<String> = emptyList()) {
    val result = predictionEngine.buildWordSuggestions(
      word = word,
      before = before,
      preferredLanguage = activeLanguage,
      shortcutMatches = matchingShortcutSuggestions(word),
      systemSuggestions = systemSuggestions,
      allowSilentAutoCorrect = settings.autoCorrection && fieldPolicy.allowAutoCorrect,
    )
    currentSuggestions = result.suggestions
    currentKeepEscapeIndex = result.keepEscapeIndex
    currentAutoCorrectWord = word
    currentAutoCorrectFix = result.autoCorrectCandidate
  }

  private fun matchingShortcutSuggestions(word: String): List<String> {
    if (!settings.textReplacements || snippets.isEmpty()) return emptyList()
    val lower = word.lowercase(Locale.ROOT)
    val matches = mutableListOf<String>()
    for (snippet in snippets) {
      val sc = snippet.shortcut?.trim()?.lowercase(Locale.ROOT) ?: continue
      if (sc == lower) {
        matches.add(snippet.text)
        if (matches.size >= 2) break
      }
    }
    return matches
  }

  private fun mergeSystemSpellSuggestions(answers: List<SpellAnswer>) {
    mainHandler.post {
      val systemWords = spellSuggestionsFor(spellRequestGeneration, answers)
      if (systemWords.isEmpty() || !fieldPolicy.allowSuggestions || !settings.showSuggestions) return@post
      val targetWord = spellRequestWord
      val before = currentInputConnection?.getTextBeforeCursor(80, 0)?.toString() ?: ""
      if (DovoPredictionEngine.extractTrailingWord(before) != targetWord) return@post
      updateWordSuggestions(targetWord, before, systemWords)
      renderSuggestionChips(targetWord)
    }
  }

  override fun onGetSuggestions(results: Array<out SuggestionsInfo>?) {
    mergeSystemSpellSuggestions(results.orEmpty().map(::spellAnswer))
  }

  override fun onGetSentenceSuggestions(results: Array<out SentenceSuggestionsInfo>?) {
    mergeSystemSpellSuggestions(
      results.orEmpty().flatMap { sentence ->
        (0 until sentence.suggestionsCount).mapNotNull(sentence::getSuggestionsInfoAt)
      }.map(::spellAnswer),
    )
  }

  private fun spellAnswer(info: SuggestionsInfo) = SpellAnswer(
    generation = info.cookie,
    words = (0 until info.suggestionsCount.coerceAtMost(4)).mapNotNull(info::getSuggestionAt),
  )

  private fun renderSuggestionChips(expectedWord: String) {
    val container = suggestionsContainer ?: return
    if (!pendingDictation.isNullOrEmpty() || isTypingInlinePrompt() || inlineAutofillViews.isNotEmpty()) return
    val word = currentWordBeforeCursor()
    if (word.isEmpty() || word != expectedWord) return
    if (currentSuggestions.isEmpty()) {
      toolbarManuallyExpanded = false
      rebuildToolbar(collapsePanels = false, showBackToSuggestions = false)
      showLanguageBadge()
      return
    }
    if (activeOverlay != Overlay.NONE || toolbarManuallyExpanded) {
      rebuildToolbar(
        collapsePanels = false,
        showBackToSuggestions = activeOverlay == Overlay.NONE && toolbarManuallyExpanded,
      )
      showLanguageBadge()
      return
    }
    rebuildToolbar(collapsePanels = true, showBackToSuggestions = false)
    val autoFix = if (currentAutoCorrectWord == expectedWord) currentAutoCorrectFix else null
    renderSuggestionRow(currentSuggestions, autoFix = autoFix, keepEscapeIndex = currentKeepEscapeIndex) { _, suggestion, isKeep ->
      acceptSuggestion(suggestion, expectedWord, isKeep)
    }
  }

  private fun acceptSuggestion(suggestion: String, expectedWord: String, isKeepEscape: Boolean = false) {
    val before = currentInputConnection?.getTextBeforeCursor(80, 0)?.toString() ?: ""
    val liveWord = DovoPredictionEngine.extractTrailingWord(before)
    if (liveWord != expectedWord || liveWord.isEmpty()) {
      currentSuggestions = emptyList()
      currentKeepEscapeIndex = null
      currentAutoCorrectWord = null
      currentAutoCorrectFix = null
      refreshSuggestions()
      return
    }
    lastAutoCorrection = null
    if (isKeepEscape) {
      if (!fieldPolicy.isSensitive && fieldPolicy.allowSuggestions) {
        predictionEngine.recordRejectedAutoCorrection(liveWord)
        persistPredictionsIfNeeded(force = true)
      }
      currentInputConnection?.commitText(" ", 1)
    } else {
      val prefixBeforeWord = before.dropLast(liveWord.length)
      val matched = DovoPredictionEngine.matchCase(liveWord, suggestion)
      currentInputConnection?.deleteSurroundingText(liveWord.length, 0)
      currentInputConnection?.commitText("$matched ", 1)
      recordCommittedWordIfAllowed(matched, prefixBeforeWord)
    }
    currentSuggestions = emptyList()
    currentKeepEscapeIndex = null
    currentAutoCorrectWord = null
    currentAutoCorrectFix = null
    applyAutoCapIfNeeded()
    refreshSuggestions()
  }

  private fun acceptNextWordPrediction(prediction: String) {
    val before = currentInputConnection?.getTextBeforeCursor(80, 0)?.toString() ?: ""
    val needsLeading = before.isNotEmpty() && !before.last().isWhitespace()
    val payload = if (needsLeading) " $prediction " else "$prediction "
    lastAutoCorrection = null
    currentInputConnection?.commitText(payload, 1)
    recordCommittedWordIfAllowed(prediction, before)
    currentSuggestions = emptyList()
    currentKeepEscapeIndex = null
    currentAutoCorrectWord = null
    currentAutoCorrectFix = null
    applyAutoCapIfNeeded()
    refreshSuggestions()
  }

  private fun findRecentOtpCode(): String? {
    readClipboardPlainText()?.let { clip ->
      extractOtpCode(clip)?.let { return it }
    }
    for (item in clipboardItems.take(5)) {
      extractOtpCode(item.text)?.let { return it }
    }
    return null
  }

  private fun extractOtpCode(raw: String): String? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty() || trimmed.length > 320) return null
    val pureRegex = Regex("""^(?:[A-Za-z]{1,3}-|#)?(\d{2,8}(?:[\s\-]\d{2,4})*)$""")
    pureRegex.find(trimmed)?.groupValues?.getOrNull(1)?.let { m ->
      val digits = m.filter { it.isDigit() }
      if (digits.length in 4..8) return digits
    }
    val prefixedRegex = Regex("""(?i)\b(?:G|FB|WA|IG|TW|MS)-(\d{4,8})\b""")
    prefixedRegex.find(trimmed)?.groupValues?.getOrNull(1)?.let { return it }
    val kwBeforeRegex = Regex(
      """(?i)(?:verification\s+code|security\s+code|login\s+code|auth(?:entication)?\s+code|one[- ]time\s+(?:code|passcode|password)|verificatiecode|bevestigingscode|toegangscode|inlogcode|beveiligingscode|eenmalige\s+code|2fa|mfa|otp|passcode|pin|code)[^0-9\n]{0,24}(\d{2,4}(?:[\s\-]\d{2,4})+|\d{4,8})\b""",
    )
    kwBeforeRegex.find(trimmed)?.groupValues?.getOrNull(1)?.let { m ->
      val digits = m.filter { it.isDigit() }
      if (digits.length in 4..8) return digits
    }
    val kwAfterRegex = Regex(
      """(?i)\b(\d{2,4}(?:[\s\-]\d{2,4})+|\d{4,8})\b[^0-9\n]{0,28}(?:is\s+(?:your|je|uw)|verification|verificatie|bevestiging|toegangscode|inlogcode|beveiligingscode|security\s+code|passcode|otp|2fa|mfa|code)""",
    )
    kwAfterRegex.find(trimmed)?.groupValues?.getOrNull(1)?.let { m ->
      val digits = m.filter { it.isDigit() }
      if (digits.length in 4..8) return digits
    }
    return null
  }

  private fun currentWordBeforeCursor(): String {
    val before = currentInputConnection?.getTextBeforeCursor(40, 0)?.toString() ?: return ""
    return DovoPredictionEngine.extractTrailingWord(before)
  }

  private fun makeChip(label: String, highlighted: Boolean, icon: StripIcon? = null, onClick: () -> Unit): TextView {
    val p = palette()
    return TextView(this).apply {
      text = label
      textSize = 12f
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
      typeface = if (highlighted) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
      setTextColor(if (highlighted) Color.BLACK else p.textPrimary)
      if (icon != null) {
        val leading = lineIcon(icon, if (highlighted) Color.BLACK else p.textPrimary)
        leading.setBounds(0, 0, dp(14f), dp(14f))
        setCompoundDrawablesRelative(leading, null, null, null)
        compoundDrawablePadding = dp(4f)
      }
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

  // MARK: - Grid-Level Multi-Touch Dispatcher (Zero Dead Gaps + Ordered Rollover + Lift-Roll Rejection)

  private inner class DovoTouchGridLayout(context: Context) : LinearLayout(context) {
    private val pointers = LinkedHashMap<Int, ActivePointer>()
    private val pendingOrder = mutableListOf<Int>()
    private var backspacePointerId: Int? = null
    private var trackpadPointerId: Int? = null
    private var accentPointerId: Int? = null

    fun cancelAllPointers() {
      for (state in pointers.values) {
        state.longPressRunnable?.let { mainHandler.removeCallbacks(it) }
        setKeyPressedVisual(state.entry, false)
      }
      pointers.clear()
      pendingOrder.clear()
      backspacePointerId = null
      trackpadPointerId = null
      accentPointerId = null
      stopBackspaceRepeat()
      accentPopup?.dismiss()
    }

    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean = true

    override fun onTouchEvent(event: MotionEvent): Boolean {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
          val idx = event.actionIndex
          val pid = event.getPointerId(idx)
          handlePointerDown(pid, event.getX(idx), event.getY(idx), event.eventTime)
        }
        MotionEvent.ACTION_MOVE -> {
          for (i in 0 until event.pointerCount) {
            handlePointerMove(event.getPointerId(i), event.getX(i), event.getY(i), event.eventTime)
          }
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP -> {
          val idx = event.actionIndex
          val pid = event.getPointerId(idx)
          handlePointerUp(pid, event.eventTime, commit = true)
        }
        MotionEvent.ACTION_CANCEL -> {
          cancelAllPointers()
        }
      }
      return true
    }

    private fun entryRectInGrid(entry: KeyEntry): RectF {
      var x = entry.view.left.toFloat()
      var y = entry.view.top.toFloat()
      var parent = entry.view.parent
      while (parent is View && parent !== this) {
        x += parent.left
        y += parent.top
        parent = parent.parent
      }
      return RectF(x, y, x + entry.view.width, y + entry.view.height)
    }

    private fun nearestKey(x: Float, y: Float): KeyEntry? {
      if (keyRows.isEmpty()) return null
      // Continuous 50/50 vertical midpoint partitioning across rows.
      var rowIndex = keyRows.lastIndex
      for (i in 0 until keyRows.lastIndex) {
        val rowA = keyRows[i].firstOrNull() ?: continue
        val rowB = keyRows[i + 1].firstOrNull() ?: continue
        val boundaryY = (entryRectInGrid(rowA).bottom + entryRectInGrid(rowB).top) * 0.5f
        if (y < boundaryY) {
          rowIndex = i
          break
        }
      }
      val row = keyRows[rowIndex]
      if (row.isEmpty()) return null
      for (i in 0 until row.lastIndex) {
        val boundaryX = (entryRectInGrid(row[i]).right + entryRectInGrid(row[i + 1]).left) * 0.5f
        if (x < boundaryX) return row[i]
      }
      return row.last()
    }

    private fun resolveFinalAction(state: ActivePointer, nowMs: Long): KeyAction {
      val prev = state.previousAction
      val switchedAt = state.switchedAtMs
      if (prev != null && switchedAt != null && nowMs - switchedAt < 50L) {
        return prev
      }
      return state.resolvedAction
    }

    private fun flushPending(ids: List<Int>, nowMs: Long) {
      for (earlierPid in ids) {
        val earlier = pointers[earlierPid]
        if (earlier == null || earlier.committed) {
          pendingOrder.remove(earlierPid)
          continue
        }
        if (trackpadPointerId == earlierPid && earlier.didEmitScrub) break
        pendingOrder.remove(earlierPid)
        earlier.longPressRunnable?.let { mainHandler.removeCallbacks(it) }
        earlier.longPressRunnable = null
        if (trackpadPointerId == earlierPid) trackpadPointerId = null
        earlier.committed = true
        setKeyPressedVisual(earlier.entry, false)
        commitKeyAction(resolveFinalAction(earlier, nowMs))
      }
    }

    private fun handlePointerDown(pid: Int, x: Float, y: Float, nowMs: Long) {
      val entry = nearestKey(x, y) ?: return
      val action = entry.action

      // Immediate modifiers flush earlier pending characters first in strict touch-down order.
      if (action is KeyAction.Backspace || action is KeyAction.Shift || action is KeyAction.ModeSwitch || action is KeyAction.SubSwitch) {
        flushPending(pendingOrder.toList(), nowMs)
      }

      triggerHaptic(entry.view)
      setKeyPressedVisual(entry, true)

      val state = ActivePointer(
        pointerId = pid,
        beganAtMs = nowMs,
        anchorX = x,
        anchorY = y,
        lastX = x,
        entry = entry,
        resolvedAction = action,
      )
      pointers[pid] = state

      when (action) {
        is KeyAction.Backspace -> {
          state.committed = true
          backspacePointerId = pid
          commitKeyAction(action)
          startBackspaceRepeat()
        }
        is KeyAction.Shift, is KeyAction.ModeSwitch, is KeyAction.SubSwitch -> {
          state.committed = true
          commitKeyAction(action)
        }
        is KeyAction.CharKey -> {
          pendingOrder.add(pid)
          val variants = accentMap[action.base.lowercase(Locale.US)]
          if (!variants.isNullOrEmpty()) {
            val lp = Runnable {
              val st = pointers[pid] ?: return@Runnable
              if (st.committed || st.entry != entry) return@Runnable
              accentPointerId = pid
              st.committed = true
              pendingOrder.remove(pid)
              setKeyPressedVisual(st.entry, false)
              triggerHaptic(entry.view, isLongPress = true)
              showAccentPopup(entry.view, variants)
            }
            state.longPressRunnable = lp
            mainHandler.postDelayed(lp, 480L)
          }
        }
        is KeyAction.Space -> {
          pendingOrder.add(pid)
          if (settings.spacebarTrackpad && !isTypingInlinePrompt()) {
            val lp = Runnable {
              val st = pointers[pid] ?: return@Runnable
              if (st.committed) return@Runnable
              st.trackpadArmed = true
              trackpadPointerId = pid
              triggerHaptic(entry.view, isLongPress = true)
            }
            state.longPressRunnable = lp
            mainHandler.postDelayed(lp, 450L)
          }
        }
        is KeyAction.ReturnKey -> {
          pendingOrder.add(pid)
        }
      }
    }

    private fun handlePointerMove(pid: Int, x: Float, y: Float, nowMs: Long) {
      val state = pointers[pid] ?: return
      if (state.committed) return

      if (trackpadPointerId == pid && state.trackpadArmed) {
        state.scrubAccumulatorPx += x - state.lastX
        state.lastX = x
        val stepPx = dp(9f).toFloat().coerceAtLeast(1f)
        val steps = (state.scrubAccumulatorPx / stepPx).toInt()
        if (steps != 0) {
          state.didEmitScrub = true
          state.scrubAccumulatorPx -= steps * stepPx
          moveCursorBy(steps)
        }
        return
      }
      state.lastX = x

      if (state.resolvedAction !is KeyAction.CharKey) return
      val rect = entryRectInGrid(state.entry)
      val slideThreshold = min(dp(10f).toFloat(), rect.width() * 0.28f)
      if (hypot((x - state.anchorX).toDouble(), (y - state.anchorY).toDouble()) < slideThreshold) {
        return
      }
      val nextEntry = nearestKey(x, y) ?: return
      if (nextEntry.view === state.entry.view || nextEntry.action !is KeyAction.CharKey) return
      val inset = dp(3f).toFloat()
      val nextRect = entryRectInGrid(nextEntry)
      if (x >= nextRect.left + inset && x <= nextRect.right - inset && y >= nextRect.top + inset && y <= nextRect.bottom - inset) {
        state.longPressRunnable?.let { mainHandler.removeCallbacks(it) }
        state.longPressRunnable = null
        setKeyPressedVisual(state.entry, false)
        state.previousAction = state.resolvedAction
        state.switchedAtMs = nowMs
        state.entry = nextEntry
        state.resolvedAction = nextEntry.action
        state.anchorX = x
        state.anchorY = y
        setKeyPressedVisual(nextEntry, true)
      }
    }

    private fun handlePointerUp(pid: Int, nowMs: Long, commit: Boolean) {
      val state = pointers.remove(pid) ?: return
      val idx = pendingOrder.indexOf(pid)
      val earlierIds = if (idx >= 0) {
        val list = pendingOrder.subList(0, idx).toList()
        pendingOrder.removeAt(idx)
        list
      } else emptyList()

      state.longPressRunnable?.let { mainHandler.removeCallbacks(it) }
      state.longPressRunnable = null

      if (backspacePointerId == pid) {
        backspacePointerId = null
        stopBackspaceRepeat()
        applyAutoCapIfNeeded()
        refreshSuggestions()
      }
      if (trackpadPointerId == pid) trackpadPointerId = null
      if (accentPointerId == pid) accentPointerId = null

      setKeyPressedVisual(state.entry, false)
      if (!commit || state.committed) return
      if (state.resolvedAction is KeyAction.Space && state.didEmitScrub) return

      flushPending(earlierIds, nowMs)
      commitKeyAction(resolveFinalAction(state, nowMs))
    }
  }

  private fun setKeyPressedVisual(entry: KeyEntry, pressed: Boolean) {
    val p = palette()
    if (entry.action is KeyAction.ReturnKey && (activeOverlay == Overlay.QUICK_THREAD || (activeOverlay == Overlay.QUICK_AI && quickAiCustomMode))) {
      return
    }
    if (entry.action is KeyAction.Shift && shiftState != ShiftState.LOWER) {
      return
    }
    val fill = when {
      pressed -> p.keyPressedBg
      entry.isModifier -> p.modifierBg
      else -> p.keyBg
    }
    entry.view.background = roundedBg(fill, 8.5f)
  }

  private fun commitKeyAction(action: KeyAction) {
    when (action) {
      is KeyAction.CharKey -> {
        lastSpaceTapMs = 0L
        lastAutoCorrection = null
        insertTypedText(displayChar(action.base))
        if (shiftState == ShiftState.ONCE) {
          shiftState = ShiftState.LOWER
          updateShiftAppearance()
        }
      }
      is KeyAction.Space -> handleSpaceTap()
      is KeyAction.ReturnKey -> handleReturnTap()
      is KeyAction.Backspace -> deleteBackwardChar()
      is KeyAction.Shift -> handleShiftTap()
      is KeyAction.ModeSwitch -> {
        layer = when (action.label) {
          "ABC" -> Layer.LETTERS
          "123" -> Layer.NUMBERS
          else -> if (layer == Layer.LETTERS) Layer.NUMBERS else Layer.LETTERS
        }
        rebuildKeyGrid()
      }
      is KeyAction.SubSwitch -> {
        layer = if (layer == Layer.NUMBERS) Layer.SYMBOLS else Layer.NUMBERS
        rebuildKeyGrid()
      }
    }
  }

  // MARK: - Keycap Grid Layout (Supports keyHeight, Number Row, URL/Email bottom keys)

  private fun rowHeightDp(): Float = when (settings.keyHeight) {
    "compact" -> 46f
    "tall" -> 58f
    else -> 52f
  }

  private fun keyGridContent() =
    KeyGridContent(layer, settings.keyHeight, settings.showNumberRow, visibleBottomVariant(), palette())

  private fun visibleBottomVariant(): BottomVariant =
    if (layer == Layer.LETTERS && !isTypingInlinePrompt()) fieldPolicy.bottomVariant else BottomVariant.STANDARD

  private fun rebuildKeyGrid() {
    val grid = gridContainer ?: return
    renderedKeyGrid = keyGridContent()
    grid.removeAllViews()
    letterButtons.clear()
    keyRows.clear()
    shiftKeyView = null
    returnKeyView = null
    spaceLangView = null

    var rowIdx = 0
    when (layer) {
      Layer.LETTERS -> {
        if (settings.showNumberRow) {
          val (rowView, entries) = buildCharRow(
            listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "0"),
            insetDp = 0f,
            rowIndex = rowIdx++,
            isNumberRow = true,
          )
          grid.addView(rowView)
          keyRows.add(entries)
        }
        val (r0, e0) = buildCharRow(listOf("q", "w", "e", "r", "t", "y", "u", "i", "o", "p"), 0f, rowIdx++)
        val (r1, e1) = buildCharRow(listOf("a", "s", "d", "f", "g", "h", "j", "k", "l"), 16f, rowIdx++)
        val (r2, e2) = buildThirdLetterRow(rowIdx++)
        val (r3, e3) = buildBottomKeyRow("123", rowIdx)
        grid.addView(r0); keyRows.add(e0)
        grid.addView(r1); keyRows.add(e1)
        grid.addView(r2); keyRows.add(e2)
        grid.addView(r3); keyRows.add(e3)
      }
      Layer.NUMBERS -> {
        val (r0, e0) = buildCharRow(listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "0"), 0f, rowIdx++)
        val (r1, e1) = buildCharRow(listOf("-", "/", ":", ";", "(", ")", "€", "&", "@", "\""), 0f, rowIdx++)
        val (r2, e2) = buildThirdSymbolRow("#+=", rowIdx++)
        val (r3, e3) = buildBottomKeyRow("ABC", rowIdx)
        grid.addView(r0); keyRows.add(e0)
        grid.addView(r1); keyRows.add(e1)
        grid.addView(r2); keyRows.add(e2)
        grid.addView(r3); keyRows.add(e3)
      }
      Layer.SYMBOLS -> {
        val (r0, e0) = buildCharRow(listOf("[", "]", "{", "}", "#", "%", "^", "*", "+", "="), 0f, rowIdx++)
        val (r1, e1) = buildCharRow(listOf("_", "\\", "|", "~", "<", ">", "$", "£", "¥", "•"), 0f, rowIdx++)
        val (r2, e2) = buildThirdSymbolRow("123", rowIdx++)
        val (r3, e3) = buildBottomKeyRow("ABC", rowIdx)
        grid.addView(r0); keyRows.add(e0)
        grid.addView(r1); keyRows.add(e1)
        grid.addView(r2); keyRows.add(e2)
        grid.addView(r3); keyRows.add(e3)
      }
    }
    // The grid intercepts pointer events. Accessibility clicks commit just one key.
    for (row in keyRows) for (entry in row) {
      entry.view.isFocusable = true
      entry.view.setOnClickListener {
        triggerHaptic(it)
        commitKeyAction(entry.action)
        if (entry.action is KeyAction.Backspace) {
          applyAutoCapIfNeeded()
          refreshSuggestions()
        }
      }
    }
    updateShiftAppearance()
    updateLanguageBadge()
    updateReturnKeyLabel()
  }

  private fun createRowLayout(insetDp: Float = 0f, heightDp: Float = rowHeightDp()): LinearLayout =
    LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      val insetPx = dp(insetDp)
      setPadding(insetPx, dp(4f), insetPx, dp(4f))
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(heightDp))
    }

  private fun buildCharRow(
    keys: List<String>,
    insetDp: Float,
    rowIndex: Int,
    isNumberRow: Boolean = false,
  ): Pair<LinearLayout, List<KeyEntry>> {
    val row = createRowLayout(insetDp, if (isNumberRow) 38f else rowHeightDp())
    val entries = mutableListOf<KeyEntry>()
    for (ch in keys) {
      val btn = createCharKey(ch, weight = 1f, isNumberRow = isNumberRow)
      row.addView(btn)
      entries.add(KeyEntry(btn, rowIndex, KeyAction.CharKey(ch), isModifier = false, isNumberRow = isNumberRow))
    }
    return row to entries
  }

  private fun buildThirdLetterRow(rowIndex: Int): Pair<LinearLayout, List<KeyEntry>> {
    val row = createRowLayout()
    val entries = mutableListOf<KeyEntry>()
    val shift = createIconKey(StripIcon.SHIFT, "Shift", weight = 1.35f)
    shiftKeyView = shift
    row.addView(shift)
    entries.add(KeyEntry(shift, rowIndex, KeyAction.Shift, isModifier = true))
    for (ch in listOf("z", "x", "c", "v", "b", "n", "m")) {
      val btn = createCharKey(ch, weight = 1f)
      row.addView(btn)
      entries.add(KeyEntry(btn, rowIndex, KeyAction.CharKey(ch), isModifier = false))
    }
    val bs = createIconKey(StripIcon.BACKSPACE, "Backspace", weight = 1.35f)
    row.addView(bs)
    entries.add(KeyEntry(bs, rowIndex, KeyAction.Backspace, isModifier = true))
    return row to entries
  }

  private fun buildThirdSymbolRow(switchLabel: String, rowIndex: Int): Pair<LinearLayout, List<KeyEntry>> {
    val row = createRowLayout()
    val entries = mutableListOf<KeyEntry>()
    val sub = createModifierKey(switchLabel, weight = 1.45f)
    row.addView(sub)
    entries.add(KeyEntry(sub, rowIndex, KeyAction.SubSwitch(switchLabel), isModifier = true))
    for (ch in listOf(".", ",", "?", "!", "'")) {
      val btn = createCharKey(ch, weight = 1.1f)
      row.addView(btn)
      entries.add(KeyEntry(btn, rowIndex, KeyAction.CharKey(ch), isModifier = false))
    }
    val bs = createIconKey(StripIcon.BACKSPACE, "Backspace", weight = 1.45f)
    row.addView(bs)
    entries.add(KeyEntry(bs, rowIndex, KeyAction.Backspace, isModifier = true))
    return row to entries
  }

  private fun buildBottomKeyRow(modeLabel: String, rowIndex: Int): Pair<LinearLayout, List<KeyEntry>> {
    val p = palette()
    val row = createRowLayout()
    val entries = mutableListOf<KeyEntry>()
    val showFieldExtras = visibleBottomVariant() != BottomVariant.STANDARD

    val modeBtn = createModifierKey(modeLabel, weight = if (showFieldExtras) 1.7f else 1.95f)
    row.addView(modeBtn)
    entries.add(KeyEntry(modeBtn, rowIndex, KeyAction.ModeSwitch(modeLabel), isModifier = true))

    // Entire Spacebar inserts spaces; language switch lives in the idle top bar.
    val spaceContainer = FrameLayout(this).apply {
      background = roundedBg(p.keyBg, 8.5f)
      contentDescription = "Space"
      layoutParams = LinearLayout.LayoutParams(
        0,
        ViewGroup.LayoutParams.MATCH_PARENT,
        if (showFieldExtras) 3.7f else 5.4f,
      ).apply { setMargins(dp(3f), 0, dp(3f), 0) }
    }
    val langBadge = TextView(this).apply {
      textSize = 11f
      setPadding(dp(8f), dp(4f), dp(10f), dp(5f))
      layoutParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.END or Gravity.BOTTOM,
      )
    }
    spaceLangView = langBadge
    spaceContainer.addView(langBadge)
    row.addView(spaceContainer)
    entries.add(KeyEntry(spaceContainer, rowIndex, KeyAction.Space, isModifier = false))

    if (showFieldExtras) {
      val firstExtra = if (fieldPolicy.bottomVariant == BottomVariant.URL) "/" else "@"
      val extra1 = createCharKey(firstExtra, weight = 1.0f, isNumberRow = true)
      val extra2 = createCharKey(".", weight = 1.0f, isNumberRow = true)
      row.addView(extra1)
      row.addView(extra2)
      entries.add(KeyEntry(extra1, rowIndex, KeyAction.CharKey(firstExtra), isModifier = false, isNumberRow = true))
      entries.add(KeyEntry(extra2, rowIndex, KeyAction.CharKey("."), isModifier = false, isNumberRow = true))
    }

    val ret = createIconKey(StripIcon.RETURN, "New line", weight = if (showFieldExtras) 1.9f else 2.05f)
    returnKeyView = ret
    row.addView(ret)
    entries.add(KeyEntry(ret, rowIndex, KeyAction.ReturnKey, isModifier = true))
    return row to entries
  }

  private fun displayChar(base: String): String =
    if (layer == Layer.LETTERS && shiftState != ShiftState.LOWER) base.uppercase(Locale.getDefault()) else base

  private fun createCharKey(base: String, weight: Float, isNumberRow: Boolean = false): TextView {
    val p = palette()
    val btn = TextView(this).apply {
      text = if (isNumberRow) base else displayChar(base)
      textSize = if (isNumberRow) 16f else 21f
      gravity = Gravity.CENTER
      contentDescription = base
      setTextColor(p.textPrimary)
      background = roundedBg(p.keyBg, 8.5f)
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
        setMargins(dp(3f), 0, dp(3f), 0)
      }
    }
    if (!isNumberRow) {
      letterButtons.add(base to btn)
    }
    return btn
  }

  private fun createIconKey(icon: StripIcon, desc: String, weight: Float): ImageView {
    val p = palette()
    return ImageView(this).apply {
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      // Rows keep 4dp above and below the key, which leaves a 22dp icon at every key height.
      val pad = dp((rowHeightDp() - 8f - 22f) / 2f)
      setPadding(0, pad, 0, pad)
      setImageDrawable(lineIcon(icon, p.textPrimary))
      contentDescription = desc
      background = roundedBg(p.modifierBg, 8.5f)
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
        setMargins(dp(3f), 0, dp(3f), 0)
      }
    }
  }

  private fun createModifierKey(label: String, weight: Float): TextView {
    val p = palette()
    return TextView(this).apply {
      text = label
      textSize = 16f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      contentDescription = label
      setTextColor(p.textPrimary)
      background = roundedBg(p.modifierBg, 8.5f)
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
        setMargins(dp(3f), 0, dp(3f), 0)
      }
    }
  }

  private fun startBackspaceRepeat() {
    stopBackspaceRepeat()
    backspaceRepeatCount = 0
    val runnable = object : Runnable {
      override fun run() {
        backspaceRepeatCount++
        deleteBackwardChar(byWord = backspaceRepeatCount > 12 && backspaceRepeatCount % 2 == 0)
        mainHandler.postDelayed(this, 75L)
      }
    }
    backspaceRepeatRunnable = runnable
    mainHandler.postDelayed(runnable, 420L)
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
      val (icon, desc) = when (shiftState) {
        ShiftState.LOWER -> StripIcon.SHIFT to "Shift"
        ShiftState.ONCE -> StripIcon.SHIFT_FILLED to "Shift on"
        ShiftState.CAPS_LOCK -> StripIcon.CAPS_LOCK to "Caps lock on"
      }
      setImageDrawable(lineIcon(icon, p.textPrimary))
      contentDescription = desc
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
    val (icon, desc) = when {
      activeOverlay == Overlay.QUICK_THREAD -> StripIcon.ARROW_UP to "Start thread"
      activeOverlay == Overlay.QUICK_AI && quickAiCustomMode -> StripIcon.SPARKLES to "Run Quick AI"
      activeOverlay == Overlay.EMOJI && emojiSearchActive ->
        if (emojiTab == EmojiTab.GIF) StripIcon.SEARCH to "Search GIFs" else StripIcon.CHECK to "Done"
      fieldPolicy.noEnterAction -> StripIcon.RETURN to "New line"
      else -> when (fieldPolicy.imeAction) {
        EditorInfo.IME_ACTION_SEARCH -> StripIcon.SEARCH to "Search"
        EditorInfo.IME_ACTION_SEND -> StripIcon.SEND to "Send"
        EditorInfo.IME_ACTION_DONE -> StripIcon.CHECK to "Done"
        EditorInfo.IME_ACTION_GO -> StripIcon.ARROW_RIGHT to "Go"
        EditorInfo.IME_ACTION_NEXT -> StripIcon.TAB_NEXT to "Next field"
        EditorInfo.IME_ACTION_PREVIOUS -> StripIcon.TAB_PREVIOUS to "Previous field"
        else -> StripIcon.RETURN to "New line"
      }
    }
    val runsDovoAction = isTypingInlinePrompt()
    btn.setImageDrawable(lineIcon(icon, if (runsDovoAction) Color.BLACK else p.textPrimary))
    btn.contentDescription = desc
    btn.background = roundedBg(if (runsDovoAction) p.accentBg else p.modifierBg, 8.5f)
  }

  // MARK: - Key Handlers (Grapheme-Safe Delete, Field-Aware Space/Return/AutoCap)

  private fun isTypingInlinePrompt(): Boolean =
    activeOverlay == Overlay.QUICK_THREAD ||
      (activeOverlay == Overlay.QUICK_AI && quickAiCustomMode) ||
      (activeOverlay == Overlay.EMOJI && emojiSearchActive)

  private fun updateInlinePromptText() {
    val p = palette()
    if (activeOverlay == Overlay.QUICK_THREAD) {
      val tv = inlineThreadPromptView
      if (tv != null && threadStatus == null) {
        tv.text = if (threadPromptText.isEmpty()) "Type your thread prompt below…" else "$threadPromptText▎"
        tv.setTextColor(if (threadPromptText.isEmpty()) p.textMuted else p.textPrimary)
        return
      }
      rebuildOverlay()
    } else if (activeOverlay == Overlay.QUICK_AI && quickAiCustomMode) {
      val tv = inlineQuickAiPromptView
      if (tv != null) {
        tv.text = if (quickAiCustomPrompt.isEmpty()) QUICK_AI_PROMPT_HINT else "$quickAiCustomPrompt▎"
        tv.setTextColor(if (quickAiCustomPrompt.isEmpty()) p.textMuted else p.textPrimary)
        return
      }
      rebuildOverlay()
    }
  }

  private fun insertTypedText(text: String): Boolean {
    if (activeOverlay == Overlay.QUICK_THREAD) {
      threadPromptText += text
      threadStatus = null
      updateInlinePromptText()
      return true
    }
    if (activeOverlay == Overlay.QUICK_AI && quickAiCustomMode) {
      quickAiCustomPrompt += text
      updateInlinePromptText()
      return true
    }
    if (activeOverlay == Overlay.EMOJI && emojiSearchActive) {
      emojiSearchQuery += text
      handleEmojiSearchChanged()
      return true
    }
    toolbarManuallyExpanded = false
    val ic = currentInputConnection ?: return false
    val ok = ic.commitText(text, 1)
    if (ok) scheduleSuggestionRefresh()
    return ok
  }

  private fun lastGraphemeLength(text: String): Int {
    if (text.isEmpty()) return 0
    val it = BreakIterator.getCharacterInstance()
    it.setText(text)
    val end = it.last()
    val prev = it.previous()
    return if (prev == BreakIterator.DONE) 1 else (end - prev).coerceAtLeast(1)
  }

  private fun backwardWordLength(text: String): Int {
    if (text.isEmpty()) return 0
    var i = text.length
    while (i > 0 && text[i - 1].isWhitespace() && text[i - 1] != '\n') i--
    while (i > 0 && !text[i - 1].isWhitespace()) i--
    return (text.length - i).coerceAtLeast(1)
  }

  private fun deleteBackwardChar(byWord: Boolean = false) {
    lastSpaceTapMs = 0L
    if (activeOverlay == Overlay.QUICK_THREAD) {
      if (threadPromptText.isNotEmpty()) {
        val cut = if (byWord) backwardWordLength(threadPromptText) else lastGraphemeLength(threadPromptText)
        threadPromptText = threadPromptText.dropLast(cut.coerceAtMost(threadPromptText.length))
        threadStatus = null
        updateInlinePromptText()
      }
      return
    }
    if (activeOverlay == Overlay.QUICK_AI && quickAiCustomMode) {
      if (quickAiCustomPrompt.isNotEmpty()) {
        val cut = if (byWord) backwardWordLength(quickAiCustomPrompt) else lastGraphemeLength(quickAiCustomPrompt)
        quickAiCustomPrompt = quickAiCustomPrompt.dropLast(cut.coerceAtMost(quickAiCustomPrompt.length))
        updateInlinePromptText()
      }
      return
    }
    if (activeOverlay == Overlay.EMOJI && emojiSearchActive) {
      if (emojiSearchQuery.isNotEmpty()) {
        val cut = if (byWord) backwardWordLength(emojiSearchQuery) else lastGraphemeLength(emojiSearchQuery)
        emojiSearchQuery = emojiSearchQuery.dropLast(cut.coerceAtMost(emojiSearchQuery.length))
        handleEmojiSearchChanged()
      }
      return
    }
    toolbarManuallyExpanded = false
    val ic = currentInputConnection ?: return
    val selected = ic.getSelectedText(0)
    if (!byWord && selected.isNullOrEmpty()) {
      val undo = lastAutoCorrection
      if (undo != null) {
        lastAutoCorrection = null
        val before = ic.getTextBeforeCursor(undo.second.length + 2, 0)?.toString() ?: ""
        if (before.endsWith("${undo.second} ")) {
          if (!fieldPolicy.isSensitive && fieldPolicy.allowSuggestions) {
            predictionEngine.recordRejectedAutoCorrection(undo.first)
            persistPredictionsIfNeeded(force = true)
          }
          ic.deleteSurroundingText(undo.second.length + 1, 0)
          ic.commitText(undo.first, 1)
          applyAutoCapIfNeeded()
          refreshSuggestions()
          return
        }
      }
    }
    lastAutoCorrection = null
    if (!selected.isNullOrEmpty()) {
      ic.commitText("", 1)
    } else {
      val before = ic.getTextBeforeCursor(32, 0)?.toString() ?: ""
      val count = if (byWord) backwardWordLength(before).coerceAtMost(24) else lastGraphemeLength(before).coerceAtLeast(1)
      ic.deleteSurroundingText(count, 0)
    }
    if (backspaceRepeatRunnable == null) {
      applyAutoCapIfNeeded()
      scheduleSuggestionRefresh()
    }
  }

  private fun handleShiftTap() {
    val now = System.currentTimeMillis()
    lastAutoCorrection = null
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
    if (isTypingInlinePrompt()) {
      lastAutoCorrection = null
      lastSpaceTapMs = now
      insertTypedText(" ")
      return
    }
    toolbarManuallyExpanded = false
    val ic = currentInputConnection
    val before = ic?.getTextBeforeCursor(80, 0)?.toString() ?: ""
    val after = ic?.getTextAfterCursor(1, 0)?.toString() ?: ""
    if (
      settings.doubleSpacePeriod &&
      fieldPolicy.allowDoubleSpacePeriod &&
      now - lastSpaceTapMs < 320L &&
      before.length >= 2 &&
      before.endsWith(" ") &&
      before[before.length - 2].isLetterOrDigit()
    ) {
      ic?.deleteSurroundingText(1, 0)
      ic?.commitText(". ", 1)
      lastAutoCorrection = null
      lastSpaceTapMs = 0L
      applyAutoCapIfNeeded()
      refreshSuggestions()
      return
    }

    val word = DovoPredictionEngine.extractTrailingWord(before)
    val isMidWord = word.isNotEmpty() && after.firstOrNull()?.isLetter() == true
    val prefixBeforeWord = if (word.isNotEmpty()) before.dropLast(word.length) else before
    val selectedEmpty = ic?.getSelectedText(0).isNullOrEmpty()

    var appliedFix: Pair<String, String>? = null
    var committedWord: String? = if (!isMidWord && word.isNotEmpty()) word else null

    if (selectedEmpty && !isMidWord && word.isNotEmpty()) {
      val usesSuggestions = settings.showSuggestions && fieldPolicy.allowSuggestions
      if (usesSuggestions && currentAutoCorrectWord != word) updateWordSuggestions(word, before)
      val shortcutMatch = matchingShortcutSuggestions(word).firstOrNull()
      if (shortcutMatch != null) {
        ic?.deleteSurroundingText(word.length, 0)
        ic?.commitText("$shortcutMatch ", 1)
        committedWord = shortcutMatch
      } else if (
        settings.autoCorrection &&
        fieldPolicy.allowAutoCorrect &&
        currentAutoCorrectWord == word &&
        currentAutoCorrectFix != null &&
        currentAutoCorrectFix != word &&
        !predictionEngine.isRejectedAutoCorrection(word)
      ) {
        val fixed = currentAutoCorrectFix!!
        ic?.deleteSurroundingText(word.length, 0)
        ic?.commitText("$fixed ", 1)
        appliedFix = word to fixed
        committedWord = fixed
      } else {
        ic?.commitText(" ", 1)
      }
    } else {
      ic?.commitText(" ", 1)
    }

    if (selectedEmpty && !committedWord.isNullOrEmpty()) {
      recordCommittedWordIfAllowed(committedWord, prefixBeforeWord)
    }
    lastAutoCorrection = appliedFix
    lastSpaceTapMs = now
    currentSuggestions = emptyList()
    currentKeepEscapeIndex = null
    currentAutoCorrectWord = null
    currentAutoCorrectFix = null
    applyAutoCapIfNeeded()
    scheduleSuggestionRefresh()
    if (layer != Layer.LETTERS && fieldPolicy.preferredInitialLayer == Layer.LETTERS) {
      layer = Layer.LETTERS
      rebuildKeyGrid()
    }
  }

  private fun handleReturnTap() {
    lastAutoCorrection = null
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
    if (activeOverlay == Overlay.EMOJI && emojiSearchActive) {
      if (emojiTab == EmojiTab.GIF) {
        gifSearchRunnable?.let { mainHandler.removeCallbacks(it) }
        runGifSearch(emojiSearchQuery, force = true)
      } else {
        emojiSearchActive = false
        updateReturnKeyLabel()
        rebuildOverlay()
        refreshSuggestions()
      }
      return
    }
    if (!fieldPolicy.isSensitive && fieldPolicy.allowSuggestions) {
      val before = currentInputConnection?.getTextBeforeCursor(80, 0)?.toString() ?: ""
      val trailingWord = DovoPredictionEngine.extractTrailingWord(before)
      if (trailingWord.isNotEmpty()) {
        recordCommittedWordIfAllowed(trailingWord, before.dropLast(trailingWord.length))
      }
      persistPredictionsIfNeeded(force = false)
    }
    val action = fieldPolicy.imeAction
    if (
      !fieldPolicy.noEnterAction &&
      action in listOf(
        EditorInfo.IME_ACTION_GO,
        EditorInfo.IME_ACTION_SEARCH,
        EditorInfo.IME_ACTION_SEND,
        EditorInfo.IME_ACTION_DONE,
        EditorInfo.IME_ACTION_NEXT,
        EditorInfo.IME_ACTION_PREVIOUS,
      )
    ) {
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
    val extracted = ic.getExtractedText(ExtractedTextRequest(), 0) ?: return
    val base = extracted.startOffset.coerceAtLeast(0)
    val len = extracted.text?.length ?: 0
    val current = base + extracted.selectionStart
    val nextPos = (current + offset).coerceIn(base, base + len)
    ic.setSelection(nextPos, nextPos)
  }

  private fun applyAutoCapIfNeeded() {
    if (layer != Layer.LETTERS || isTypingInlinePrompt()) return
    if (!settings.autoCapitalization || !fieldPolicy.allowAutoCap) {
      if (shiftState == ShiftState.ONCE) {
        shiftState = ShiftState.LOWER
        updateShiftAppearance()
      }
      return
    }
    when (fieldPolicy.capMode) {
      CapMode.NONE -> {
        if (shiftState == ShiftState.ONCE) {
          shiftState = ShiftState.LOWER
          updateShiftAppearance()
        }
      }
      CapMode.ALL_CHARACTERS -> {
        if (shiftState != ShiftState.CAPS_LOCK) {
          shiftState = ShiftState.CAPS_LOCK
          updateShiftAppearance()
        }
      }
      CapMode.WORDS -> {
        if (shiftState == ShiftState.CAPS_LOCK) return
        val before = currentInputConnection?.getTextBeforeCursor(2, 0)?.toString() ?: ""
        val shouldCap = before.isEmpty() || before.last().isWhitespace()
        shiftState = if (shouldCap) ShiftState.ONCE else ShiftState.LOWER
        updateShiftAppearance()
      }
      CapMode.SENTENCES -> {
        if (shiftState == ShiftState.CAPS_LOCK) return
        val before = currentInputConnection?.getTextBeforeCursor(4, 0)?.toString() ?: ""
        val shouldCap = before.isEmpty() || before.endsWith("\n") || before.endsWith(". ") || before.endsWith("! ") || before.endsWith("? ")
        shiftState = if (shouldCap) ShiftState.ONCE else ShiftState.LOWER
        updateShiftAppearance()
      }
    }
  }

  private fun handleMicTap() {
    if (!settings.dictationEnabled) return
    val dictation = pendingDictation ?: DovoKeyboardStore.peekPendingDictation(this)
    if (!dictation.isNullOrEmpty()) {
      if (insertTypedText(dictation)) {
        DovoKeyboardStore.clearPendingDictation(this)
        pendingDictation = null
      }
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

  private fun isClipSensitive(description: ClipDescription?): Boolean {
    val extras = description?.extras ?: return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && extras.getBoolean(ClipDescription.EXTRA_IS_SENSITIVE, false)) {
      return true
    }
    return extras.getBoolean("android.content.extra.IS_SENSITIVE", false)
  }

  private fun readClipboardPlainText(): String? {
    val clip = clipboardManager?.primaryClip ?: return null
    if (isClipSensitive(clip.description)) return null
    if (clip.itemCount == 0) return null
    return clip.getItemAt(0)?.coerceToText(this)?.toString()?.trim()?.takeIf { it.isNotEmpty() }
  }

  /** Returns true when the copied text was recorded. A clip that the user deleted stays deleted. */
  private fun captureSystemClipboard(): Boolean {
    if (!settings.clipboardCaptureEnabled || fieldPolicy.isSensitive) return false
    val text = readClipboardPlainText() ?: return false
    val copiedAt = primaryClipTimestamp()
    if (copiedAt != null && copiedAt == DovoKeyboardStore.loadDeletedClipTimestamp(this)) return false
    clipboardItems = DovoKeyboardStore.recordClipboard(this, text)
    return true
  }

  private fun deleteClip(item: DovoKeyboardStore.ClipboardItem) {
    clipboardItems = DovoKeyboardStore.deleteClipboard(this, item.id)
    val copiedAt = primaryClipTimestamp() ?: return
    if (readClipboardPlainText()?.let(DovoKeyboardStore::clipText) == item.text) {
      DovoKeyboardStore.saveDeletedClipTimestamp(this, copiedAt)
    }
  }

  private fun primaryClipTimestamp(): Long? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      clipboardManager?.primaryClipDescription?.timestamp
    } else {
      null
    }

  private fun loadClipboardAttachmentAsync(onDone: (KeyboardAttachmentPayload?) -> Unit) {
    if (fieldPolicy.isSensitive) {
      onDone(null)
      return
    }
    val clip = clipboardManager?.primaryClip
    if (clip == null || isClipSensitive(clip.description) || clip.itemCount == 0) {
      onDone(null)
      return
    }
    val item = clip.getItemAt(0)
    val uri = item.uri
    val textFallback = item.coerceToText(this)?.toString()?.trim()?.takeIf { it.isNotEmpty() }
    ioExecutor.execute {
      val payload: KeyboardAttachmentPayload? = runCatching {
        if (uri != null) {
          val mime = contentResolver.getType(uri) ?: ""
          if (mime.startsWith("image/")) {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
            var sample = 1
            while (maxDim / sample > 1600) sample *= 2
            val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
            val bytes = contentResolver.openInputStream(uri)?.use { stream ->
              val bmp = BitmapFactory.decodeStream(stream, null, decodeOpts)
              if (bmp != null) {
                val out = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 78, out)
                bmp.recycle()
                out.toByteArray()
              } else null
            }
            if (bytes != null && bytes.size <= 4 * 1024 * 1024) {
              val kb = (bytes.size / 1024).coerceAtLeast(1)
              return@runCatching KeyboardAttachmentPayload(
                name = "clipboard-image.jpg",
                base64Data = Base64.encodeToString(bytes, Base64.NO_WRAP),
                summary = "Clipboard image ($kb KB)",
              )
            }
          }
        }
        if (textFallback != null) {
          val preview = textFallback.take(28).replace('\n', ' ')
          KeyboardAttachmentPayload(
            name = "clipboard-clip.txt",
            base64Data = Base64.encodeToString(textFallback.toByteArray(Charsets.UTF_8), Base64.NO_WRAP),
            summary = "Clip: $preview",
          )
        } else null
      }.getOrNull()
      mainHandler.post { onDone(payload) }
    }
  }

  private fun currentFieldText(): String {
    if (!fieldPolicy.allowQuickAiContext) return ""
    val ic = currentInputConnection ?: return ""
    val before = ic.getTextBeforeCursor(2000, 0)?.toString() ?: ""
    val after = ic.getTextAfterCursor(2000, 0)?.toString() ?: ""
    return (before + after).trim()
  }

  // MARK: - Inline Overlay Panels

  private fun toggleOverlay(panel: Overlay) {
    gridContainer?.cancelAllPointers()
    if (activeOverlay == panel) {
      activeOverlay = Overlay.NONE
      toolbarManuallyExpanded = false
      quickAiCustomMode = false
      emojiSearchActive = false
      threadPicker = ThreadPicker.NONE
    } else {
      activeOverlay = panel
      toolbarManuallyExpanded = false
      quickAiCustomMode = false
      emojiSearchActive = false
      threadPicker = ThreadPicker.NONE
      when (panel) {
        Overlay.EMOJI -> {
          ensureEmojiCatalogLoaded()
          recentEmojis = DovoKeyboardStore.loadRecentEmojis(this)
          emojiSkinTones = DovoKeyboardStore.loadEmojiSkinTones(this)
          if (emojiCategoryIndex == 0 && recentEmojis.isEmpty()) {
            emojiCategoryIndex = 1
          }
          gifStatusBanner = null
          if (emojiTab == EmojiTab.GIF && gifResults.isEmpty() && !gifBusy) {
            runGifSearch(emojiSearchQuery, force = false)
          }
        }
        Overlay.CLIPBOARD -> {
          captureSystemClipboard()
          clipboardItems = DovoKeyboardStore.loadClipboard(this)
          clipboardSyncConfig = DovoKeyboardStore.loadClipboardSyncConfig(this)
          clipboardSyncStatus = null
          val sync = clipboardSyncConfig
          if (sync != null && sync.enabled) {
            triggerClipboardSync(
              DovoKeyboardStore.clipsToShare(clipboardItems, sync.autoShare),
              emptyList(),
              null,
            )
          }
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
    dismissEmojiSkinPopup()
    val container = overlayContainer ?: return
    container.removeAllViews()
    inlineThreadPromptView = null
    inlineQuickAiPromptView = null
    inlineEmojiSearchView = null
    val fullHeightEmoji = activeOverlay == Overlay.EMOJI && !emojiSearchActive
    gridContainer?.visibility = if (fullHeightEmoji) View.GONE else View.VISIBLE
    if (activeOverlay == Overlay.NONE) {
      container.visibility = View.GONE
      return
    }
    container.visibility = View.VISIBLE
    when (activeOverlay) {
      Overlay.EMOJI -> renderEmojiOverlay(container)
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
    row.addView(makePanelIconButton(StripIcon.CLOSE, "Close $title", p.textSecondary) { toggleOverlay(activeOverlay) })
    return row
  }

  private fun makeScrollBox(maxHeightDp: Float): Pair<ScrollView, LinearLayout> {
    val scroll = ScrollView(this).apply {
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(maxHeightDp))
    }
    val inner = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      )
    }
    scroll.addView(inner)
    return scroll to inner
  }

  private fun triggerClipboardSync(
    pushEntries: List<DovoKeyboardStore.ClipboardItem>,
    removeIds: List<String>,
    successBanner: String?,
  ) {
    val sync = DovoKeyboardStore.loadClipboardSyncConfig(this) ?: return
    if (!sync.enabled) return
    clipboardSyncConfig = sync
    clipboardSyncBusy = true
    if (activeOverlay == Overlay.CLIPBOARD) rebuildOverlay()
    DovoKeyboardClient.syncClipboardWithVault(this, pushEntries, removeIds) { res ->
      clipboardSyncBusy = false
      clipboardSyncConfig = DovoKeyboardStore.loadClipboardSyncConfig(this)
      res.onSuccess { updated ->
        clipboardItems = updated
        clipboardSyncStatus = successBanner
        refreshSuggestions()
      }.onFailure { err ->
        clipboardSyncStatus = err.message ?: "Sync failed"
      }
      if (activeOverlay == Overlay.CLIPBOARD) rebuildOverlay()
    }
  }

  private fun renderClipboardOverlay(container: LinearLayout) {
    val p = palette()
    val sync = clipboardSyncConfig ?: DovoKeyboardStore.loadClipboardSyncConfig(this)
    val syncEnabled = sync?.enabled == true
    val headerTitle = if (syncEnabled && !sync?.runtimeName.isNullOrBlank()) {
      "Clipboard · ${sync?.runtimeName}"
    } else {
      "Clipboard history"
    }
    val trailing = if (syncEnabled) {
      makeChip(if (clipboardSyncBusy) "Syncing…" else "Sync", clipboardSyncBusy) {
        if (!clipboardSyncBusy) triggerClipboardSync(emptyList(), emptyList(), "Synced")
      }
    } else {
      makeChip("Share…", false) { openDeepLink("dovo://settings/keyboard") }
    }
    container.addView(makeOverlayHeader(headerTitle, trailing))
    clipboardSyncStatus?.takeIf { it.isNotEmpty() }?.let { msg ->
      container.addView(
        TextView(this).apply {
          text = msg
          textSize = 11f
          setTextColor(if (msg == "Synced" || msg.startsWith("Shared")) p.accentBg else p.textMuted)
          setPadding(dp(4f), dp(2f), dp(4f), dp(2f))
        },
      )
    }
    val (scroll, list) = makeScrollBox(148f)
    if (clipboardItems.isEmpty()) {
      list.addView(makeNotice("No clipboard items yet. Copy text in any app or on a paired computer."))
    } else {
      for (item in clipboardItems.take(30)) {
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
        row.addView(tv)
        if (syncEnabled && item.source != "synced") {
          val syncTarget = sync?.runtimeName ?: "devices"
          row.addView(
            makePanelIconButton(StripIcon.ARROW_UP, "Share clip to $syncTarget", p.accentBg) {
              triggerClipboardSync(listOf(item), emptyList(), "Shared to $syncTarget")
            },
          )
        }
        val pinBtn = makePanelIconButton(
          if (item.pinned) StripIcon.PIN_FILLED else StripIcon.PIN,
          if (item.pinned) "Unpin clip" else "Pin clip",
          if (item.pinned) p.accentBg else p.textSecondary,
        ) {
          clipboardItems = DovoKeyboardStore.togglePin(this@DovoInputMethodService, item.id)
          rebuildOverlay()
        }
        val delBtn = makePanelIconButton(StripIcon.TRASH, "Delete clip", p.textSecondary) {
          val wasSynced = item.source == "synced"
          deleteClip(item)
          if (wasSynced && syncEnabled) {
            triggerClipboardSync(emptyList(), listOf(item.id), null)
          } else {
            rebuildOverlay()
          }
        }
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
    if (machine == null || machine.address.isEmpty()) {
      container.addView(makeNotice("No paired computer available. Open Dovo Studio to connect."))
      return
    }
    if (quickAiCustomMode) {
      val prompt = TextView(this).apply {
        text = if (quickAiCustomPrompt.isEmpty()) QUICK_AI_PROMPT_HINT else "$quickAiCustomPrompt▎"
        textSize = 13f
        setTextColor(if (quickAiCustomPrompt.isEmpty()) p.textMuted else p.textPrimary)
        setPadding(dp(4f), dp(6f), dp(4f), dp(6f))
      }
      inlineQuickAiPromptView = prompt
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
    quickAiHandoff?.let { link ->
      container.addView(makeChip("Continue in Dovo Studio", true) { openDeepLink(link) })
    }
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
    if (!fieldPolicy.allowQuickAiContext) {
      quickAiError = "Field context is disabled for private or password fields. Tap Ask custom instead."
      rebuildOverlay()
      return
    }
    // Never silently send unrelated clipboard contents as AI context when the field is empty.
    val ctx = currentFieldText()
    if (ctx.isEmpty()) {
      quickAiError = "Type text in the field first, or tap Ask custom."
      rebuildOverlay()
      return
    }
    runQuickAiPrompt(instruction, ctx)
  }

  private fun runQuickAiPrompt(question: String, contextText: String?) {
    val machine = selectedMachine()
    if (machine == null || machine.address.isEmpty()) {
      quickAiError = "No paired computer is available."
      rebuildOverlay()
      return
    }
    val handoff = KeyboardHandoff.quickAi(question, contextText, machine.id)
    if (!machine.route.isDirect) {
      quickAiError = connectOnlyMessage(machine)
      quickAiHandoff = handoff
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
      result.onFailure {
        quickAiError = it.message ?: "Quick AI failed."
        quickAiHandoff = handoff
      }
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
    }.apply { contentDescription = "${machine.name}, ${if (machine.online) "online" else "offline"}" })
    val projectLabel = if (project?.kind == "scratch") "No Project" else (project?.name ?: "No Project")
    chipRow.addView(makeChip(projectLabel, threadPicker == ThreadPicker.PROJECT) {
      threadPicker = if (threadPicker == ThreadPicker.PROJECT) ThreadPicker.NONE else ThreadPicker.PROJECT
      rebuildOverlay()
    })
    chipRow.addView(makeChip(model?.label ?: "Default model", threadPicker == ThreadPicker.MODEL) {
      threadPicker = if (threadPicker == ThreadPicker.MODEL) ThreadPicker.NONE else ThreadPicker.MODEL
      rebuildOverlay()
    })
    val attachLabel = when {
      loadingClipboardAttachment -> "Loading clip…"
      includeThreadAttachment && threadAttachment != null -> threadAttachment!!.summary
      else -> "Attach clip"
    }
    chipRow.addView(makeChip(attachLabel, includeThreadAttachment && threadAttachment != null, StripIcon.PAPERCLIP) {
      if (loadingClipboardAttachment) return@makeChip
      if (includeThreadAttachment) {
        includeThreadAttachment = false
        rebuildOverlay()
      } else {
        loadingClipboardAttachment = true
        rebuildOverlay()
        loadClipboardAttachmentAsync { loaded ->
          loadingClipboardAttachment = false
          threadAttachment = loaded
          includeThreadAttachment = loaded != null
          if (loaded == null) {
            threadStatus = "No attachable image or text on clipboard."
          }
          rebuildOverlay()
        }
      }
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
                selectedProjectId = m.projects.firstOrNull { it.kind == "scratch" }?.id ?: m.projects.firstOrNull()?.id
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
            val display = if (proj.kind == "scratch") "No Project" else proj.name
            val label = if (proj.branch != null && proj.kind == "project") "$display · ${proj.branch}" else display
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
    inlineThreadPromptView = promptTextView
    val startBtn = makeChip(if (threadBusy) "Starting…" else "Start", true) {
      submitQuickThread()
    }
    startBtn.isEnabled = !threadBusy
    promptRow.addView(promptTextView)
    promptRow.addView(startBtn)
    container.addView(promptRow)
    threadHandoff?.let { link ->
      container.addView(makeChip("Continue in Dovo Studio", true) { openDeepLink(link) })
    }
  }

  /** The keyboard sends plain HTTP(S) and has no Dovo Connect tunnel. */
  private fun connectOnlyMessage(machine: DovoKeyboardStore.MachineItem) =
    "${machine.name} uses Dovo Connect. Continue in Dovo Studio, or allow local network access in its computer settings."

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
    if (machine.address.isEmpty()) {
      threadStatus = "${machine.name} has no reachable address."
      rebuildOverlay()
      return
    }
    if (!machine.route.isDirect) {
      threadStatus = connectOnlyMessage(machine)
      threadHandoff = KeyboardHandoff.thread(threadPromptText)
      rebuildOverlay()
      return
    }
    val submittedPrompt = threadPromptText
    val prompt = submittedPrompt.trim()
    val attachment = if (includeThreadAttachment) threadAttachment else null
    if (prompt.isEmpty() && attachment == null) {
      threadStatus = "Type a prompt or attach a clip first."
      rebuildOverlay()
      return
    }

    val attempt = KeyboardThreadAttempt.continuing(
      pendingThreadAttempt,
      KeyboardThreadAttempt.Input(
        machineId = machine.id,
        scratchRepositoryId = machine.scratchRepositoryId,
        threadStartSupported = machine.threadStartSupported,
        project = project,
        model = model,
        prompt = prompt,
        attachment = attachment,
      ),
      createdAt = DovoKeyboardStore.nowIso(),
    )
    pendingThreadAttempt = attempt

    threadBusy = true
    threadStatus = "Starting on ${machine.name}…"
    threadCreatedId = null
    rebuildOverlay()

    DovoKeyboardClient.startQuickThread(machine, attempt) { result ->
      threadBusy = false
      result.onSuccess { taskId ->
        pendingThreadAttempt = null
        threadCreatedId = taskId
        threadCreatedMachineId = machine.id
        // Only clear the draft if the user did not start typing a new prompt while the request was in flight.
        if (threadPromptText == submittedPrompt) {
          threadPromptText = ""
        }
        if (threadAttachment == attachment) {
          includeThreadAttachment = false
        }
        threadStatus = "Started thread on ${machine.name}."
      }
      result.onFailure { err ->
        threadStatus = err.message ?: "Failed to start thread."
        // Only a draft that no computer received may continue elsewhere.
        if (err is KeyboardRouteException) threadHandoff = KeyboardHandoff.thread(submittedPrompt)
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

  // MARK: - Emoji Keyboard & GIF Search Overlay (Android)

  private fun handleEmojiSearchChanged() {
    val p = palette()
    inlineEmojiSearchView?.let { tv ->
      val placeholder = if (emojiTab == EmojiTab.GIF) "Search GIFs…" else "Search emoji…"
      tv.text = if (emojiSearchQuery.isEmpty()) {
        if (emojiSearchActive) "▎" else placeholder
      } else {
        if (emojiSearchActive) "$emojiSearchQuery▎" else emojiSearchQuery
      }
      tv.setTextColor(if (emojiSearchQuery.isEmpty()) p.textMuted else p.textPrimary)
    }
    if (emojiTab == EmojiTab.EMOJI) {
      rebuildOverlay()
    } else {
      gifSearchRunnable?.let { mainHandler.removeCallbacks(it) }
      val q = emojiSearchQuery
      val r = Runnable { runGifSearch(q, force = false) }
      gifSearchRunnable = r
      mainHandler.postDelayed(r, 300L)
    }
  }

  private fun runGifSearch(query: String, force: Boolean) {
    val trimmed = query.trim()
    val apiKey = DovoKeyboardStore.resolvedGifApiKey(this, settings)
    if (apiKey.isEmpty()) {
      gifBusy = false
      gifResults = emptyList()
      gifError = null
      if (activeOverlay == Overlay.EMOJI && emojiTab == EmojiTab.GIF) rebuildOverlay()
      return
    }
    if (!force && gifLastLoadedQuery == trimmed && gifResults.isNotEmpty()) return
    val gen = ++gifSearchGeneration
    gifBusy = true
    gifError = null
    gifLastLoadedQuery = trimmed
    if (activeOverlay == Overlay.EMOJI && emojiTab == EmojiTab.GIF) rebuildOverlay()
    DovoKeyboardClient.searchGifs(settings.gifProvider, apiKey, trimmed, activeLanguage) { result ->
      if (gen != gifSearchGeneration) return@searchGifs
      gifBusy = false
      result.onSuccess { items ->
        gifResults = items
        gifError = if (items.isEmpty()) "No GIFs found for “$trimmed”." else null
      }
      result.onFailure { err ->
        gifResults = emptyList()
        gifError = err.message ?: "GIF search failed."
      }
      if (activeOverlay == Overlay.EMOJI && emojiTab == EmojiTab.GIF) rebuildOverlay()
    }
  }

  private fun ensureEmojiCatalogLoaded() {
    if (emojiCatalog.isNotEmpty()) return
    val loaded = DovoKeyboardStore.loadBundledEmojiCatalog(this)
    emojiCatalog = if (loaded.size > 1) {
      loaded
    } else {
      listOf(
        DovoKeyboardStore.BundledEmojiCategory("recent", "🕒", "Frequently Used", emptyList()),
        DovoKeyboardStore.BundledEmojiCategory(
          "smileys",
          "😀",
          "Smileys & People",
          listOf(
            DovoKeyboardStore.BundledEmojiItem("😀", "grin smile happy blij lach", null),
            DovoKeyboardStore.BundledEmojiItem("😂", "joy laugh lol haha lachen", null),
            DovoKeyboardStore.BundledEmojiItem("❤️", "heart love rood hart", null),
            DovoKeyboardStore.BundledEmojiItem("👍", "thumbs up ok duim", "👍\u0001"),
            DovoKeyboardStore.BundledEmojiItem("🚀", "rocket ship launch raket", null),
          ),
        ),
      )
    }
  }

  private fun displayEmoji(item: DovoKeyboardStore.BundledEmojiItem): String =
    emojiSkinTones[item.emoji]?.takeIf { it.isNotEmpty() } ?: item.emoji

  private fun dismissEmojiSkinPopup() {
    runCatching { emojiSkinPopup?.dismiss() }
    emojiSkinPopup = null
  }

  private fun showEmojiSkinPopup(anchor: View, item: DovoKeyboardStore.BundledEmojiItem) {
    val variants = item.variants()
    if (variants.size <= 1) return
    dismissEmojiSkinPopup()
    val p = palette()
    val row = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      background = roundedBg(p.surfaceElevated, 12f, p.accentBg)
      setPadding(dp(6f), dp(4f), dp(6f), dp(4f))
    }
    val selected = displayEmoji(item)
    for (variant in variants) {
      row.addView(
        TextView(this).apply {
          text = variant
          textSize = 24f
          gravity = Gravity.CENTER
          background = if (variant == selected) roundedBg(p.accentBg, 8f) else null
          layoutParams = LinearLayout.LayoutParams(dp(38f), dp(38f)).apply { marginEnd = dp(2f) }
          setOnClickListener {
            triggerHaptic(it)
            emojiSkinTones = DovoKeyboardStore.saveEmojiSkinTone(this@DovoInputMethodService, item.emoji, variant)
            dismissEmojiSkinPopup()
            currentInputConnection?.commitText(variant, 1)
            recentEmojis = DovoKeyboardStore.recordRecentEmoji(this@DovoInputMethodService, variant)
            rebuildOverlay()
          }
        },
      )
    }
    val popup = PopupWindow(
      row,
      ViewGroup.LayoutParams.WRAP_CONTENT,
      ViewGroup.LayoutParams.WRAP_CONTENT,
      false,
    ).apply {
      isOutsideTouchable = true
      elevation = dp(8f).toFloat()
    }
    emojiSkinPopup = popup
    runCatching {
      popup.showAsDropDown(anchor, -dp(40f), -dp(84f))
    }
  }

  private fun renderEmojiOverlay(container: LinearLayout) {
    ensureEmojiCatalogLoaded()
    val p = palette()
    val headerRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(34f))
    }

    fun makeTabBtn(title: String, tab: EmojiTab): TextView {
      val active = emojiTab == tab
      return TextView(this).apply {
        text = title
        textSize = 12f
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        setTextColor(if (active) Color.BLACK else p.textSecondary)
        background = roundedBg(if (active) p.accentBg else p.surfaceElevated, 8f, if (active) Color.TRANSPARENT else p.border)
        setPadding(dp(9f), dp(4f), dp(9f), dp(4f))
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(28f)).apply {
          marginEnd = dp(4f)
        }
        setOnClickListener {
          triggerHaptic(it)
          emojiTab = tab
          gifStatusBanner = null
          if (tab == EmojiTab.GIF) runGifSearch(emojiSearchQuery, force = false)
          updateReturnKeyLabel()
          rebuildOverlay()
        }
      }
    }

    headerRow.addView(makeTabBtn("Emoji", EmojiTab.EMOJI))
    headerRow.addView(makeTabBtn("GIF", EmojiTab.GIF))

    val placeholder = if (emojiTab == EmojiTab.GIF) "Search GIFs…" else "Search emoji…"
    val searchBox = TextView(this).apply {
      text = if (emojiSearchQuery.isEmpty()) {
        if (emojiSearchActive) "▎" else placeholder
      } else {
        if (emojiSearchActive) "$emojiSearchQuery▎" else emojiSearchQuery
      }
      textSize = 12f
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.START
      gravity = Gravity.CENTER_VERTICAL
      setTextColor(if (emojiSearchQuery.isEmpty()) p.textMuted else p.textPrimary)
      background = roundedBg(p.surfaceElevated, 8f, if (emojiSearchActive) p.accentBg else p.border)
      setPadding(dp(8f), dp(4f), dp(8f), dp(4f))
      layoutParams = LinearLayout.LayoutParams(0, dp(28f), 1f).apply { marginEnd = dp(4f) }
      setOnClickListener {
        triggerHaptic(it)
        emojiSearchActive = !emojiSearchActive
        updateReturnKeyLabel()
        rebuildOverlay()
        refreshSuggestions()
      }
    }
    inlineEmojiSearchView = searchBox
    headerRow.addView(searchBox)

    if (emojiSearchQuery.isNotEmpty()) {
      headerRow.addView(
        makePanelIconButton(StripIcon.BACKSPACE, "Clear search", p.textSecondary) {
          emojiSearchQuery = ""
          handleEmojiSearchChanged()
        },
      )
    }

    headerRow.addView(
      makePanelIconButton(StripIcon.CLOSE, "Close emoji and GIFs", p.textSecondary) { toggleOverlay(Overlay.EMOJI) },
    )
    container.addView(headerRow)

    val scrollHeightDp = if (emojiSearchActive) 92f else 208f
    val scroll = ScrollView(this).apply {
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(scrollHeightDp)).apply {
        topMargin = dp(4f)
      }
    }
    val body = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
    }
    scroll.addView(body)
    container.addView(scroll)

    if (emojiTab == EmojiTab.EMOJI) {
      renderEmojiTabBody(body)
      if (!emojiSearchActive) {
        val dock = LinearLayout(this).apply {
          orientation = LinearLayout.HORIZONTAL
          gravity = Gravity.CENTER_VERTICAL
          layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(34f)).apply {
            topMargin = dp(4f)
          }
        }
        dock.addView(
          TextView(this).apply {
            text = "ABC"
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setTextColor(p.textPrimary)
            background = roundedBg(p.modifierBg, 7f)
            layoutParams = LinearLayout.LayoutParams(dp(40f), dp(28f)).apply { marginEnd = dp(3f) }
            setOnClickListener {
              triggerHaptic(it)
              toggleOverlay(Overlay.EMOJI)
            }
          },
        )
        for ((idx, cat) in emojiCatalog.withIndex()) {
          val active = emojiSearchQuery.isEmpty() && emojiCategoryIndex == idx
          dock.addView(
            TextView(this).apply {
              text = cat.iconLabel
              contentDescription = cat.title
              textSize = 14f
              gravity = Gravity.CENTER
              background = roundedBg(if (active) p.accentBg else Color.TRANSPARENT, 7f)
              layoutParams = LinearLayout.LayoutParams(0, dp(28f), 1f).apply { marginEnd = dp(2f) }
              setOnClickListener {
                triggerHaptic(it)
                emojiSearchQuery = ""
                emojiCategoryIndex = idx
                rebuildOverlay()
              }
            },
          )
        }
        dock.addView(
          makePanelIconButton(StripIcon.BACKSPACE, "Backspace", p.textPrimary) {
            deleteBackwardChar(byWord = false)
          }.apply { background = roundedBg(p.modifierBg, 7f) },
        )
        container.addView(dock)
      }
    } else {
      renderGifTabBody(body)
    }
  }

  private fun renderEmojiTabBody(body: LinearLayout) {
    val p = palette()
    val query = emojiSearchQuery.trim().lowercase(Locale.ROOT)
    val sectionTitle: String
    val items: List<DovoKeyboardStore.BundledEmojiItem> = if (query.isNotEmpty()) {
      val terms = query.split(" ").filter { it.isNotEmpty() }
      val matches = mutableListOf<DovoKeyboardStore.BundledEmojiItem>()
      for (cat in emojiCatalog.drop(1)) {
        for (item in cat.items) {
          val hay = "${item.emoji} ${item.keywords}"
          if (terms.all { hay.contains(it) }) {
            matches.add(item)
            if (matches.size >= 160) break
          }
        }
        if (matches.size >= 160) break
      }
      sectionTitle = "Search results (${matches.size})"
      matches
    } else if (emojiCategoryIndex == 0) {
      sectionTitle = "Frequently Used"
      recentEmojis.map { DovoKeyboardStore.BundledEmojiItem(it, "", null) }
    } else {
      val cat = emojiCatalog.getOrNull(emojiCategoryIndex) ?: emojiCatalog[1]
      sectionTitle = cat.title
      cat.items
    }

    body.addView(
      TextView(this).apply {
        text = sectionTitle
        textSize = 10.5f
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(p.textMuted)
        setPadding(dp(4f), 0, dp(4f), dp(3f))
      },
    )

    if (items.isEmpty()) {
      val msg = if (query.isNotEmpty()) "No emoji matching “$query”." else "Recently used emojis will appear here."
      body.addView(makeNotice(msg))
      return
    }

    val cols = 8
    var i = 0
    while (i < items.size) {
      val row = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(38f))
      }
      for (c in 0 until cols) {
        val item = items.getOrNull(i + c)
        if (item != null) {
          val shown = displayEmoji(item)
          row.addView(
            TextView(this).apply {
              text = shown
              textSize = 23f
              gravity = Gravity.CENTER
              layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
              setOnClickListener {
                triggerHaptic(it)
                dismissEmojiSkinPopup()
                currentInputConnection?.commitText(shown, 1)
                recentEmojis = DovoKeyboardStore.recordRecentEmoji(this@DovoInputMethodService, shown)
              }
              if (item.toneTemplate != null) {
                setOnLongClickListener { view ->
                  triggerHaptic(view)
                  showEmojiSkinPopup(view, item)
                  true
                }
              }
            },
          )
        } else {
          row.addView(View(this).apply { layoutParams = LinearLayout.LayoutParams(0, 1, 1f) })
        }
      }
      body.addView(row)
      i += cols
    }
  }

  private fun renderGifTabBody(body: LinearLayout) {
    val p = palette()
    val apiKey = DovoKeyboardStore.resolvedGifApiKey(this, settings)
    if (apiKey.isEmpty()) {
      body.addView(makeNotice("Add a free KLIPY or GIPHY API key in Dovo Studio → Settings → Keyboard to search GIFs."))
      body.addView(
        makeChip("Open Keyboard Settings", highlighted = true) {
          val intent = Intent(Intent.ACTION_VIEW, Uri.parse("dovo://settings/keyboard")).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          runCatching { startActivity(intent) }
        },
      )
      return
    }

    gifStatusBanner?.takeIf { it.isNotEmpty() }?.let { msg ->
      body.addView(
        TextView(this).apply {
          text = msg
          textSize = 11f
          typeface = Typeface.DEFAULT_BOLD
          setTextColor(p.accentBg)
          gravity = Gravity.CENTER
          setPadding(dp(4f), dp(2f), dp(4f), dp(4f))
        },
      )
    }

    if (gifBusy && gifResults.isEmpty()) {
      body.addView(makeNotice("Searching ${settings.gifProvider.uppercase(Locale.ROOT)}…"))
      return
    }
    if (!gifError.isNullOrEmpty() && gifResults.isEmpty()) {
      body.addView(makeNotice(gifError!!))
      body.addView(makeChip("Retry", highlighted = true) { runGifSearch(emojiSearchQuery, force = true) })
      return
    }
    if (gifResults.isEmpty()) {
      body.addView(makeNotice("Tap the search box above to search GIFs."))
      return
    }

    var idx = 0
    while (idx < gifResults.size) {
      val row = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(78f)).apply {
          bottomMargin = dp(6f)
        }
      }
      for (col in 0 until 2) {
        val item = gifResults.getOrNull(idx + col)
        if (item != null) {
          val card = FrameLayout(this).apply {
            background = roundedBg(p.surfaceElevated, 10f, p.border)
            clipToOutline = true
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
              if (col == 0) marginEnd = dp(6f)
            }
            setOnClickListener {
              triggerHaptic(it)
              handleGifImageTapped(item)
            }
            setOnLongClickListener {
              triggerHaptic(it)
              currentInputConnection?.commitText(item.gifUrl, 1)
              gifStatusBanner = "Inserted GIF link"
              rebuildOverlay()
              true
            }
          }
          val img = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            layoutParams = FrameLayout.LayoutParams(
              ViewGroup.LayoutParams.MATCH_PARENT,
              ViewGroup.LayoutParams.MATCH_PARENT,
            )
          }
          card.addView(img)
          val cached = gifThumbCache.get(item.previewUrl)
          if (cached != null) {
            img.setImageBitmap(cached)
          } else {
            loadGifThumbnail(item.previewUrl, img)
          }
          row.addView(card)
        } else {
          row.addView(View(this).apply { layoutParams = LinearLayout.LayoutParams(0, 1, 1f) })
        }
      }
      body.addView(row)
      idx += 2
    }
    body.addView(
      TextView(this).apply {
        text = if (settings.gifProvider == "giphy") "Powered by GIPHY" else "Powered by KLIPY"
        textSize = 10f
        setTextColor(p.textMuted)
        gravity = Gravity.CENTER
        setPadding(0, dp(2f), 0, dp(4f))
      },
    )
  }

  /** The panel is rebuilt while thumbnails load, so one download serves every view of the same URL. */
  private fun loadGifThumbnail(url: String, view: ImageView) {
    val waiting = gifThumbViews[url]
    if (waiting != null) {
      waiting.add(view)
      return
    }
    gifThumbViews[url] = mutableListOf(view)
    gifThumbExecutor.execute {
      val bitmap = downloadImageBytes(url, timeoutMs = 6000)?.let(::decodeThumbnail)
      mainHandler.post {
        val views = gifThumbViews.remove(url).orEmpty()
        if (bitmap != null) {
          gifThumbCache.put(url, bitmap)
          views.forEach { it.setImageBitmap(bitmap) }
        }
      }
    }
  }

  private fun decodeThumbnail(bytes: ByteArray): Bitmap? = runCatching {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 240) sample *= 2
    val options = BitmapFactory.Options().apply { inSampleSize = sample }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
  }.getOrNull()

  private fun editorAcceptsGif(editorInfo: EditorInfo?): Boolean {
    if (editorInfo == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N_MR1) return false
    val mimes = editorInfo.contentMimeTypes ?: return false
    return mimes.any { mime ->
      val lower = mime.lowercase(Locale.ROOT)
      lower == "image/gif" || lower == "image/*" || lower == "*/*"
    }
  }

  private fun handleGifImageTapped(item: KeyboardGifItem) {
    val apiKey = DovoKeyboardStore.resolvedGifApiKey(this, settings)
    DovoKeyboardClient.reportKlipyShare(settings.gifProvider, apiKey, item.slug, emojiSearchQuery)
    gifStatusBanner = "Loading GIF image…"
    rebuildOverlay()
    gifExecutor.execute {
      val bytes = DovoKeyboardClient.downloadGifBytes(item.gifUrl, item.fallbackGifUrl)
      if (bytes == null || bytes.isEmpty()) {
        mainHandler.post {
          gifStatusBanner = "Could not load GIF image. Long-press to insert link."
          if (activeOverlay == Overlay.EMOJI && emojiTab == EmojiTab.GIF) rebuildOverlay()
        }
        return@execute
      }
      val dir = File(cacheDir, DovoKeyboardGifProvider.GIF_CACHE_DIR).apply { mkdirs() }
      // Keep cache bounded to the 20 most recent GIFs.
      dir.listFiles()?.sortedByDescending { it.lastModified() }?.drop(20)?.forEach { it.delete() }
      val safeBase = item.id.replace(Regex("[^A-Za-z0-9._-]"), "_").take(64).ifBlank { "gif" }
      val fileName = "dovo-$safeBase-${System.currentTimeMillis() % 100000}.gif"
      val file = File(dir, fileName)
      val written = runCatching { file.writeBytes(bytes); true }.getOrDefault(false)
      if (!written) {
        mainHandler.post {
          gifStatusBanner = "Could not cache GIF image."
          if (activeOverlay == Overlay.EMOJI && emojiTab == EmojiTab.GIF) rebuildOverlay()
        }
        return@execute
      }
      val contentUri = Uri.parse("content://${packageName}.dovo.keyboard.gifs/$fileName")
      mainHandler.post {
        val ic = currentInputConnection
        val editorInfo = currentInputEditorInfo
        var committed = false
        if (ic != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1 && editorAcceptsGif(editorInfo)) {
          val hostPkg = editorInfo?.packageName
          if (!hostPkg.isNullOrEmpty()) {
            runCatching { grantUriPermission(hostPkg, contentUri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
          }
          val description = ClipDescription(item.title.ifBlank { "GIF" }, arrayOf("image/gif"))
          val info = InputContentInfo(contentUri, description, runCatching { Uri.parse(item.gifUrl) }.getOrNull())
          committed = runCatching {
            ic.commitContent(info, InputConnection.INPUT_CONTENT_GRANT_READ_URI_PERMISSION, null)
          }.getOrDefault(false)
        }
        if (committed) {
          gifStatusBanner = "Inserted GIF image"
        } else {
          runCatching {
            clipboardManager?.setPrimaryClip(ClipData.newUri(contentResolver, "GIF", contentUri))
          }
          gifStatusBanner = "Copied GIF image. Paste it in an app that supports GIFs."
        }
        if (activeOverlay == Overlay.EMOJI && emojiTab == EmojiTab.GIF) rebuildOverlay()
      }
    }
  }

}
