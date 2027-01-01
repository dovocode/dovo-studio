package expo.modules.dovocomposerinput

import android.content.Context
import android.content.ClipData
import android.content.ClipboardManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.webkit.MimeTypeMap
import android.graphics.Canvas
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.util.Base64
import android.text.Editable
import android.text.Spanned
import android.text.TextUtils
import android.text.TextWatcher
import android.text.style.ReplacementSpan
import android.text.style.URLSpan
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.GestureDetector
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.InputContentInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.Toast
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.views.ExpoView
import expo.modules.kotlin.viewevent.EventDispatcher
import java.io.File
import java.lang.ref.WeakReference
import java.util.UUID
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

private const val maxPastedImageBytes = 20L * 1024 * 1024
private const val copiedImagesMarker = "com.dovo.studio.copied-images"

class ComposerReferenceRecord : Record {
  @Field var start: Int = 0
  @Field var end: Int = 0
  @Field var kind: String = ""
  @Field var label: String = ""
  @Field var icon: String = ""
  @Field var iconTemplate: Boolean = true
}
class ComposerContentRecord : Record {
  @Field var text: String = ""
  @Field var revision: String = ""
  @Field var eventCount: Int = 0
  @Field var references: List<ComposerReferenceRecord> = emptyList()
  @Field var links: List<ComposerLinkRecord> = emptyList()
}
class ComposerLinkRecord : Record {
  @Field var start: Int = 0
  @Field var end: Int = 0
  @Field var url: String = ""
}
class DovoComposerInputModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DovoComposerInput")
    Constants("supportsReferenceMessages" to true, "supportsDraftSnapshot" to true)
    AsyncFunction("copyWithImages") { text: String, marker: String ->
      val context = appContext.reactContext ?: error("Clipboard is unavailable")
      val clipboard = context.getSystemService(ClipboardManager::class.java) ?: error("Clipboard is unavailable")
      val clip = ClipData.newPlainText("Dovo message", text)
      clip.description.extras = PersistableBundle().apply { putString(copiedImagesMarker, marker) }
      clipboard.setPrimaryClip(clip)
    }
    AsyncFunction("blur") {
      DovoComposerInputView.active?.get()?.let { view -> view.post { view.blur() } }
    }
    View(DovoComposerInputView::class) {
      AsyncFunction("readText") { view: DovoComposerInputView -> view.readText() }
      Events("onTextChange", "onSourceSelection", "onFocus", "onBlur", "onSize", "onLink", "onPasteCopiedImages", "onRichContentImage")
      Prop("content") { view: DovoComposerInputView, content: ComposerContentRecord -> view.receive(content) }
      Prop("editable") { view: DovoComposerInputView, value: Boolean -> view.setEditable(value) }
      Prop("displayOnly") { view: DovoComposerInputView, value: Boolean -> view.setDisplayOnly(value) }
      Prop("messageFontSize") { view: DovoComposerInputView, value: Float -> view.messageFontSize = value; view.refreshMessageStyle() }
      Prop("messageLineHeight") { view: DovoComposerInputView, value: Float -> view.messageLineHeight = value; view.refreshMessageStyle() }
      Prop("linkColor") { view: DovoComposerInputView, value: Color -> view.input.setLinkTextColor(value.toArgb()) }
      Prop("placeholder") { view: DovoComposerInputView, value: String -> view.input.hint = value }
      Prop("focusKey") { view: DovoComposerInputView, value: String -> view.focus(value) }
      Prop("textColor") { view: DovoComposerInputView, value: Color -> view.input.setTextColor(value.toArgb()); view.decorate() }
      Prop("mutedColor") { view: DovoComposerInputView, value: Color -> view.input.setHintTextColor(value.toArgb()) }
      Prop("chipColor") { view: DovoComposerInputView, value: Color -> view.chipColor = value.toArgb(); view.decorate() }
    }
  }
}

class ReferenceSpan(private val title: String, private val background: Int, private val foreground: Int,
  private val maximumWidth: () -> Float, private val density: Float,
  icon: String = "", private val iconTemplate: Boolean = true, private val kind: String = "") : ReplacementSpan() {
  private val glyph = if (icon.isEmpty()) null else {
    val bytes = Base64.decode(icon, Base64.DEFAULT)
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
  }
  private val iconWidth = if (glyph == null) 0f else 20 * density
  private val isPill =
    kind == "bot" || kind == "thread" || kind == "browser" || kind == "runtime" || kind == "studio"
  private fun height(paint: Paint) = paint.descent() - paint.ascent() + 4 * density
  // A round end grows with the text size, so the label starts past its curve.
  private fun inset(paint: Paint) = if (isPill) height(paint) * 0.36f else 7 * density
  private fun width(paint: Paint) = min(max(30f * density, maximumWidth()), paint.measureText(title) + 2 * inset(paint) + iconWidth)
  override fun getSize(paint: Paint, text: CharSequence, start: Int, end: Int, fm: Paint.FontMetricsInt?): Int = ceil(width(paint)).toInt()
  override fun draw(canvas: Canvas, text: CharSequence, start: Int, end: Int, x: Float,
    top: Int, y: Int, bottom: Int, paint: Paint) {
    val color = paint.color
    val width = width(paint)
    paint.color = background
    val inset = inset(paint)
    val radius = if (isPill) height(paint) / 2 else 5 * density
    canvas.drawRoundRect(RectF(x, y + paint.ascent() - 2 * density, x + width, y + paint.descent() + 2 * density), radius, radius, paint)
    paint.color = foreground
    glyph?.let { image ->
      val iconPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
      if (iconTemplate) iconPaint.colorFilter = PorterDuffColorFilter(foreground, PorterDuff.Mode.SRC_IN)
      val iconTop = y + (paint.ascent() + paint.descent() - 16 * density) / 2
      val iconRect = RectF(x + inset, iconTop, x + inset + 16 * density, iconTop + 16 * density)
      if ((kind == "bot" || kind == "thread") && !iconTemplate) {
        canvas.save()
        canvas.clipPath(Path().apply { addOval(iconRect, Path.Direction.CW) })
        canvas.drawBitmap(image, null, iconRect, iconPaint)
        canvas.restore()
      } else {
        canvas.drawBitmap(image, null, iconRect, iconPaint)
      }
    }
    val label = TextUtils.ellipsize(title, android.text.TextPaint(paint), max(1f, width - 2 * inset - iconWidth), TextUtils.TruncateAt.END).toString()
    canvas.drawText(label, x + inset + iconWidth, y.toFloat(), paint)
    paint.color = color
  }
}

class ComposerEditText(context: Context) : EditText(context) {
  var selectionChanged: (() -> Unit)? = null
  var copiedImagesPasted: ((String) -> Unit)? = null
  var richContentImageReceived: ((uri: String, name: String, mimeType: String) -> Unit)? = null
  override fun onTextContextMenuItem(id: Int): Boolean {
    val marker = if (keyListener != null && (id == android.R.id.paste || id == android.R.id.pasteAsPlainText)) {
      context.getSystemService(ClipboardManager::class.java)?.primaryClipDescription
        ?.extras?.getString(copiedImagesMarker)
    } else null
    val handled = super.onTextContextMenuItem(id)
    if (handled && marker != null) copiedImagesPasted?.invoke(marker)
    return handled
  }
  private var editingKeyListener: android.text.method.KeyListener? = null
  fun displayMessage(value: Boolean) {
    if (value && keyListener != null) editingKeyListener = keyListener
    keyListener = if (value) null else editingKeyListener
    setTextIsSelectable(value)
    showSoftInputOnFocus = !value
    isCursorVisible = !value
    isVerticalScrollBarEnabled = !value
    val density = resources.displayMetrics.density
    setPadding(if (value) 0 else (12 * density).toInt(), if (value) 0 else (11 * density).toInt(),
      if (value) 0 else (12 * density).toInt(), if (value) 0 else (11 * density).toInt())
    contentDescription = if (value) null else "Message"
  }
  private var snapping = false
  private var previousStart = 0
  override fun onSelectionChanged(start: Int, end: Int) {
    super.onSelectionChanged(start, end)
    if (snapping || start < 0 || end < 0) return
    val value = text ?: return
    var from = start
    var to = end
    value.getSpans(0, value.length, ReferenceSpan::class.java).forEach { span ->
      val left = value.getSpanStart(span); val right = value.getSpanEnd(span)
      if (start == end && start > left && start < right) {
        from = if (start >= previousStart) right else left; to = from
      } else {
        if (from > left && from < right) from = left
        if (to > left && to < right) to = right
      }
    }
    if (from != start || to != end) {
      snapping = true
      setSelection(from, to)
      snapping = false
    }
    previousStart = from
    selectionChanged?.invoke()
  }
  private fun deleteReference(backward: Boolean): Boolean {
    val value = text ?: return false
    if (selectionStart != selectionEnd) return false
    val cursor = selectionStart
    val span = value.getSpans(0, value.length, ReferenceSpan::class.java).firstOrNull {
      if (backward) value.getSpanEnd(it) == cursor else value.getSpanStart(it) == cursor
    } ?: return false
    value.delete(value.getSpanStart(span), value.getSpanEnd(span))
    return true
  }
  override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
    if (keyListener != null && (keyCode == KeyEvent.KEYCODE_DEL || keyCode == KeyEvent.KEYCODE_FORWARD_DEL) &&
      deleteReference(keyCode == KeyEvent.KEYCODE_DEL)) return true
    return super.onKeyDown(keyCode, event)
  }
  override fun onCreateInputConnection(info: EditorInfo): InputConnection? {
    if (keyListener == null) return null
    val connection = super.onCreateInputConnection(info) ?: return null
    info.imeOptions = info.imeOptions or EditorInfo.IME_FLAG_NO_FULLSCREEN
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1) {
      info.contentMimeTypes = arrayOf("image/png", "image/jpeg", "image/webp", "image/gif")
    }
    return object : InputConnectionWrapper(connection, true) {
      override fun deleteSurroundingText(before: Int, after: Int): Boolean {
        if (before == 1 && after == 0 && deleteReference(true)) return true
        if (before == 0 && after == 1 && deleteReference(false)) return true
        return super.deleteSurroundingText(before, after)
      }
      override fun deleteSurroundingTextInCodePoints(before: Int, after: Int): Boolean {
        if (before == 1 && after == 0 && deleteReference(true)) return true
        if (before == 0 && after == 1 && deleteReference(false)) return true
        return super.deleteSurroundingTextInCodePoints(before, after)
      }
      override fun finishComposingText(): Boolean {
        val result = super.finishComposingText()
        post { selectionChanged?.invoke() }
        return result
      }
      override fun commitContent(inputContentInfo: InputContentInfo, flags: Int, opts: Bundle?): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N_MR1) {
          return super.commitContent(inputContentInfo, flags, opts)
        }
        val handler = richContentImageReceived ?: return super.commitContent(inputContentInfo, flags, opts)
        val hasPermissionFlag = (flags and InputConnection.INPUT_CONTENT_GRANT_READ_URI_PERMISSION) != 0
        if (hasPermissionFlag) {
          runCatching { inputContentInfo.requestPermission() }.onFailure { return false }
        }
        var tooLarge = false
        val copied = runCatching {
          val uri = inputContentInfo.contentUri
          val mime = context.contentResolver.getType(uri)
            ?: (0 until inputContentInfo.description.mimeTypeCount)
              .map { inputContentInfo.description.getMimeType(it) }
              .firstOrNull { it.startsWith("image/") }
            ?: "image/png"
          val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)?.takeIf { it.isNotBlank() } ?: "png"
          val name = "pasted-image-${UUID.randomUUID().toString().take(8)}.$ext"
          val dest = File(context.cacheDir, "composer-rich-$name")
          context.contentResolver.openInputStream(uri)?.use { inputStream ->
            dest.outputStream().use { out ->
              val buffer = ByteArray(8192)
              var total = 0L
              while (true) {
                val read = inputStream.read(buffer)
                if (read < 0) break
                total += read
                if (total > maxPastedImageBytes) {
                  tooLarge = true
                  dest.delete()
                  return@runCatching null
                }
                out.write(buffer, 0, read)
              }
            }
          } ?: return@runCatching null
          Triple(Uri.fromFile(dest).toString(), name, mime)
        }.getOrNull()
        if (hasPermissionFlag) {
          runCatching { inputContentInfo.releasePermission() }
        }
        if (copied == null) {
          val message = if (tooLarge) "The image is larger than 20 MB. Copy a smaller image and try again."
            else "Could not paste the image. Copy it again and retry."
          post { Toast.makeText(context, message, Toast.LENGTH_LONG).show() }
          // True stops the keyboard from adding its own message that this field takes no images.
          return true
        }
        post { handler(copied.first, copied.second, copied.third) }
        return true
      }
    }
  }
}

class DovoComposerInputView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  companion object { var active: WeakReference<DovoComposerInputView>? = null }
  val input = ComposerEditText(context)
  var chipColor = Color.LTGRAY
  private val onTextChange by EventDispatcher()
  private val onSourceSelection by EventDispatcher()
  private val onFocus by EventDispatcher()
  private val onBlur by EventDispatcher()
  private val onSize by EventDispatcher()
  private val onLink by EventDispatcher()
  private val onPasteCopiedImages by EventDispatcher()
  private val onRichContentImage by EventDispatcher()
  private var displayOnly = false
  var messageFontSize = 17f
  var messageLineHeight = 25f
  private var touchedLink: URLSpan? = null
  private val linkGestures = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
    override fun onDown(event: MotionEvent) = true
    override fun onSingleTapUp(event: MotionEvent): Boolean {
      touchedLink?.let { onLink(mapOf("url" to it.url)) }
      return true
    }
    override fun onLongPress(event: MotionEvent) {
      touchedLink?.let { onLink(mapOf("url" to it.url)) }
    }
  })
  private var eventCount = 0
  private var revision: String? = null
  private var pending: ComposerContentRecord? = null
  private var changing = false
  private var focusKey = ""
  private var lastHeight = 0
  private val density = resources.displayMetrics.density
  init {
    input.copiedImagesPasted = { marker -> onPasteCopiedImages(mapOf("marker" to marker)) }
    input.richContentImageReceived = { uri, name, mimeType ->
      onRichContentImage(mapOf("uri" to uri, "name" to name, "mimeType" to mimeType))
    }
    input.background = null
    input.textSize = 17f
    input.gravity = Gravity.TOP or Gravity.START
    input.setPadding((12 * density).toInt(), (11 * density).toInt(), (12 * density).toInt(), (11 * density).toInt())
    input.inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE or android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
    input.setSingleLine(false)
    input.isVerticalScrollBarEnabled = true
    input.contentDescription = "Message"
    input.setOnFocusChangeListener { _, focused ->
      if (focused) { active = WeakReference(this); onFocus(emptyMap<String, Any>()) }
      else { if (active?.get() === this) active = null; onBlur(emptyMap<String, Any>()) }
    }
    input.selectionChanged = {
      if (!changing) {
        onSourceSelection(mapOf("start" to max(0, input.selectionStart), "end" to max(0, input.selectionEnd)))
        decorate()
      }
    }
    input.setOnTouchListener { _, event ->
      if (!displayOnly) return@setOnTouchListener false
      if (event.actionMasked == MotionEvent.ACTION_DOWN) {
        val layout = input.layout
        val x = event.x - input.totalPaddingLeft + input.scrollX
        val y = event.y - input.totalPaddingTop + input.scrollY
        touchedLink = if (layout != null && y >= 0 && y < layout.height) {
          val line = layout.getLineForVertical(y.toInt())
          if (x >= layout.getLineLeft(line) && x <= layout.getLineRight(line)) {
            val offset = layout.getOffsetForHorizontal(line, x)
            input.text?.getSpans(offset, offset, URLSpan::class.java)?.firstOrNull()
          } else null
        } else null
      }
      if (touchedLink == null) return@setOnTouchListener false
      linkGestures.onTouchEvent(event)
      if (event.actionMasked == MotionEvent.ACTION_UP) {
        touchedLink = null
      }
      if (event.actionMasked == MotionEvent.ACTION_CANCEL) touchedLink = null
      true
    }
    input.addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
      override fun afterTextChanged(value: Editable?) {
        if (!changing) {
          eventCount++
          onTextChange(mapOf("text" to value.toString(), "eventCount" to eventCount))
          post { measureContent() }
        }
      }
    })
    addView(input, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    input.layout(0, 0, right - left, bottom - top)
    measureContent()
  }
  fun setDisplayOnly(value: Boolean) {
    displayOnly = value
    input.isEnabled = true
    input.displayMessage(value)
    refreshMessageStyle()
    decorate()
  }
  fun refreshMessageStyle() {
    if (!displayOnly) return
    input.setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP, messageFontSize)
    input.setLineSpacing(max(0f, messageLineHeight * density - input.paint.fontSpacing), 1f)
    input.requestLayout()
    post { measureContent() }
  }
  fun setEditable(value: Boolean) { input.isEnabled = value || displayOnly }
  fun focus(key: String) {
    if (key.isEmpty() || key == focusKey) return
    focusKey = key
    post {
      input.requestFocus()
      (context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(input, InputMethodManager.SHOW_IMPLICIT)
    }
  }
  fun blur() {
    (context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(input.windowToken, 0)
    input.clearFocus()
  }
  fun receive(content: ComposerContentRecord) {
    if (content.eventCount < eventCount) return
    pending = content
    if (BaseInputConnection.getComposingSpanStart(input.text) >= 0) return
    if (revision != content.revision) {
      revision = content.revision
      if (input.text.toString() != content.text) {
        changing = true
        input.setText(content.text)
        input.setSelection(content.text.length)
        changing = false
      }
    }
    decorate()
  }
  fun readText(): Map<String, Any> {
    input.clearComposingText()
    return mapOf("text" to input.text.toString(), "eventCount" to eventCount, "revision" to (revision ?: ""))
  }
  fun decorate() {
    val content = pending ?: return
    val value = input.text ?: return
    if (changing || value.toString() != content.text || BaseInputConnection.getComposingSpanStart(value) >= 0) return
    changing = true
    value.getSpans(0, value.length, ReferenceSpan::class.java).forEach { value.removeSpan(it) }
    value.getSpans(0, value.length, URLSpan::class.java).forEach { value.removeSpan(it) }
    if (displayOnly) content.links.forEach { link ->
      if (link.start >= 0 && link.end > link.start && link.end <= value.length)
        value.setSpan(URLSpan(link.url), link.start, link.end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
    var end = 0
    content.references.forEach { reference ->
      if (reference.start >= end && reference.end > reference.start && reference.end <= value.length) {
        value.setSpan(ReferenceSpan(reference.label, chipColor, input.currentTextColor,
          { max(30f * density, input.width - input.paddingLeft - input.paddingRight.toFloat()) }, density,
          reference.icon, reference.iconTemplate, reference.kind), reference.start, reference.end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        end = reference.end
      }
    }
    changing = false
    input.requestLayout()
    post { measureContent() }
  }
  private fun measureContent() {
    val layout = input.layout ?: return
    val next = layout.height + input.paddingTop + input.paddingBottom
    if (lastHeight != next) { lastHeight = next; onSize(mapOf("height" to next / density)) }
  }
}
