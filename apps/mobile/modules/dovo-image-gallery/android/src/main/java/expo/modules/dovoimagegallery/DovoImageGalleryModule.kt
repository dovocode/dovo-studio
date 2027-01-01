package expo.modules.dovoimagegallery

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.TypedValue
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.io.InputStream
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

private const val MAX_IMAGE_EDGE = 8192
private const val MAX_IMAGE_PIXELS = 16_000_000L
private val galleryWorker = Executors.newSingleThreadExecutor()
private val mainThread = Handler(Looper.getMainLooper())

/** Keeps a decoded image under 64 MB and inside the largest texture that phones draw. */
internal fun gallerySampleSize(width: Int, height: Int): Int {
  var sample = 1
  while (
    max(width, height) / sample > MAX_IMAGE_EDGE ||
    width.toLong() * height / (sample.toLong() * sample) > MAX_IMAGE_PIXELS
  ) sample *= 2
  return sample
}

class GalleryImageRecord : Record {
  @Field var id: String = ""
  @Field var name: String = ""
  @Field var uri: String? = null
  @Field var error: String? = null
}

class DovoImageGalleryModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DovoImageGallery")

    View(DovoImageGalleryExpoView::class) {
      Events("onClose", "onSelect", "onEdit", "onRetry", "onShare")

      Prop("images") { view: DovoImageGalleryExpoView, images: List<GalleryImageRecord> ->
        view.setImages(images)
      }

      Prop("selectedID") { view: DovoImageGalleryExpoView, id: String ->
        view.select(id)
      }

      Prop("editable") { view: DovoImageGalleryExpoView, enabled: Boolean ->
        view.setEditable(enabled)
      }

      Prop("labels") { view: DovoImageGalleryExpoView, labels: Map<String, String> ->
        view.setLabels(labels)
      }
    }
  }
}

class DovoImageGalleryExpoView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext) {
  private val onClose by EventDispatcher()
  private val onSelect by EventDispatcher()
  private val onEdit by EventDispatcher()
  private val onRetry by EventDispatcher()
  private val onShare by EventDispatcher()

  private var images: List<GalleryImageRecord> = emptyList()
  private var selectedId: String = ""
  private var editable: Boolean = false
  private var labels: Map<String, String> = emptyMap()
  private var decodedBitmap: Bitmap? = null
  private var loadedUri: String? = null
  private var decoding = false

  private val titleView: TextView
  private val counterView: TextView
  private val editButton: ImageButton
  private val shareButton: ImageButton
  private val saveButton: ImageButton
  private val closeButton: ImageButton
  private val retryButton: Button
  private val errorText: TextView
  private val errorContainer: LinearLayout
  private val spinner: ProgressBar
  private val imageView: ZoomableGalleryImageView
  private val stage: FrameLayout

  init {
    setBackgroundColor(Color.BLACK)

    val root = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    }

    val header = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      val padH = dp(16)
      val padV = dp(10)
      setPadding(padH, padV, padH, padV)
      setBackgroundColor(Color.argb(180, 16, 16, 18))
    }

    val titleColumn = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f)
    }

    titleView = TextView(context).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      maxLines = 1
    }
    counterView = TextView(context).apply {
      setTextColor(Color.LTGRAY)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      visibility = View.GONE
    }
    titleColumn.addView(titleView)
    titleColumn.addView(counterView)

    editButton = toolbarButton(R.drawable.dovo_gallery_edit) { onEdit(mapOf("id" to it.id)) }
    shareButton = toolbarButton(R.drawable.dovo_gallery_share) { onShare(mapOf("id" to it.id)) }
    saveButton = toolbarButton(R.drawable.dovo_gallery_save) { saveToPictures(it) }
    closeButton = toolbarButton(R.drawable.dovo_gallery_close) {}
    closeButton.setOnClickListener { onClose(emptyMap()) }

    header.addView(titleColumn)
    header.addView(editButton)
    header.addView(shareButton)
    header.addView(saveButton)
    header.addView(closeButton)

    imageView = ZoomableGalleryImageView(context).apply {
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT,
      )
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    stage = object : FrameLayout(context) {
      private val swipes = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e: MotionEvent) = true

        override fun onFling(e1: MotionEvent?, e2: MotionEvent, velocityX: Float, velocityY: Float): Boolean {
          if (imageView.isShown && imageView.zoomed) return false
          if (abs(velocityX) <= 400f || abs(velocityX) <= abs(velocityY)) return false
          return stepSelection(if (velocityX < 0) 1 else -1)
        }
      })

      override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        swipes.onTouchEvent(event)
        super.dispatchTouchEvent(event)
        return true
      }

      override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        val index = currentIndex()
        info.isScrollable = images.size > 1
        if (index > 0) info.addAction(AccessibilityNodeInfo.AccessibilityAction(
          AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD, labels["previous"] ?: "Previous"))
        if (index in 0 until images.lastIndex) info.addAction(AccessibilityNodeInfo.AccessibilityAction(
          AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, labels["next"] ?: "Next"))
      }

      override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean = when (action) {
        AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> stepSelection(-1)
        AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> stepSelection(1)
        else -> super.performAccessibilityAction(action, arguments)
      }
    }.apply {
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
      isFocusable = true
      layoutParams = LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f)
    }

    spinner = ProgressBar(context).apply {
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.WRAP_CONTENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
        Gravity.CENTER,
      )
      visibility = View.GONE
    }

    errorContainer = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      visibility = View.GONE
      setPadding(dp(24), dp(24), dp(24), dp(24))
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
        Gravity.CENTER,
      )
    }
    errorText = TextView(context).apply {
      setTextColor(Color.LTGRAY)
      gravity = Gravity.CENTER
    }
    retryButton = Button(context).apply {
      text = "Retry"
      setOnClickListener {
        val current = currentImage() ?: return@setOnClickListener
        onRetry(mapOf("id" to current.id))
      }
    }
    errorContainer.addView(errorText)
    errorContainer.addView(retryButton)

    stage.addView(imageView)
    stage.addView(spinner)
    stage.addView(errorContainer)

    root.addView(header)
    root.addView(stage)
    addView(root)
    setLabels(emptyMap())
  }

  fun setImages(next: List<GalleryImageRecord>) {
    images = next
    renderCurrent()
  }

  fun select(id: String) {
    if (selectedId == id) return
    selectedId = id
    imageView.resetTransform()
    renderCurrent()
  }

  fun setEditable(enabled: Boolean) {
    editable = enabled
    renderCurrent()
  }

  fun setLabels(next: Map<String, String>) {
    labels = next
    closeButton.contentDescription = labels["close"] ?: "Close preview"
    editButton.contentDescription = labels["edit"] ?: "Edit"
    shareButton.contentDescription = labels["share"] ?: "Share file"
    saveButton.contentDescription = labels["save"] ?: "Save"
    spinner.contentDescription = labels["loading"] ?: "Loading image"
    retryButton.text = labels["retry"] ?: "Retry"
    renderCurrent()
  }

  private fun toolbarButton(icon: Int, onPress: (GalleryImageRecord) -> Unit): ImageButton {
    val ripple = TypedValue()
    context.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, ripple, true)
    return ImageButton(context).apply {
      setImageResource(icon)
      setBackgroundResource(ripple.resourceId)
      layoutParams = LinearLayout.LayoutParams(dp(48), dp(48))
      setOnClickListener { currentImage()?.let(onPress) }
    }
  }

  private fun currentIndex(): Int {
    if (images.isEmpty()) return -1
    val idx = images.indexOfFirst { it.id == selectedId }
    return if (idx >= 0) idx else 0
  }

  private fun currentImage(): GalleryImageRecord? {
    val idx = currentIndex()
    return if (idx in images.indices) images[idx] else null
  }

  private fun stepSelection(delta: Int): Boolean {
    val idx = currentIndex()
    if (idx < 0) return false
    val nextIdx = (idx + delta).coerceIn(0, images.lastIndex)
    if (nextIdx == idx) return false
    val target = images[nextIdx]
    selectedId = target.id
    imageView.resetTransform()
    renderCurrent()
    onSelect(mapOf("id" to target.id))
    return true
  }

  private fun renderCurrent() {
    val idx = currentIndex()
    val item = if (idx in images.indices) images[idx] else null
    titleView.text = item?.name ?: "Image"
    stage.contentDescription = item?.name
    if (images.size > 1 && idx >= 0) {
      counterView.text = "${idx + 1} / ${images.size}"
      counterView.visibility = View.VISIBLE
    } else {
      counterView.visibility = View.GONE
    }
    editButton.visibility = if (editable && item != null) View.VISIBLE else View.GONE
    val uri = item?.uri?.takeIf { it.isNotEmpty() && item.error.isNullOrEmpty() }
    shareButton.visibility = if (uri != null) View.VISIBLE else View.GONE
    // Older Android needs a storage permission to write to Pictures. Share still offers Files there.
    saveButton.visibility =
      if (uri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) View.VISIBLE else View.GONE

    if (uri != null && loadedUri != uri) load(uri)
    val issue = when {
      item == null -> null
      !item.error.isNullOrEmpty() -> item.error
      uri != null && !decoding && decodedBitmap == null ->
        labels["decodeFailed"] ?: "Could not show this image. Retry, or share it to open it in another app."
      else -> null
    }
    errorText.text = issue
    errorContainer.visibility = if (issue != null) View.VISIBLE else View.GONE
    spinner.visibility = if (item != null && issue == null && (uri == null || decoding)) View.VISIBLE else View.GONE
    imageView.visibility = if (issue == null && uri != null && !decoding) View.VISIBLE else View.GONE
  }

  private fun load(uri: String) {
    loadedUri = uri
    decoding = true
    showBitmap(null)
    galleryWorker.execute {
      // Includes OutOfMemoryError, which must show the error text instead of closing the app.
      val bitmap = runCatching { decode(uri) }.getOrNull()
      mainThread.post {
        if (loadedUri != uri) {
          bitmap?.recycle()
          return@post
        }
        decoding = false
        showBitmap(bitmap)
        renderCurrent()
      }
    }
  }

  private fun showBitmap(bitmap: Bitmap?) {
    imageView.setImageBitmap(bitmap)
    imageView.resetTransform()
    decodedBitmap?.recycle()
    decodedBitmap = bitmap
  }

  private fun decode(uri: String): Bitmap? {
    val bounds = readBounds(uri)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    val options = BitmapFactory.Options().apply {
      inSampleSize = gallerySampleSize(bounds.outWidth, bounds.outHeight)
    }
    return openImage(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
  }

  private fun readBounds(uri: String) = BitmapFactory.Options().apply {
    inJustDecodeBounds = true
    openImage(uri)?.use { BitmapFactory.decodeStream(it, null, this) }
  }

  private fun openImage(rawUri: String): InputStream? {
    val parsed = Uri.parse(rawUri)
    return when (parsed.scheme) {
      "file", null -> File(parsed.path ?: rawUri).inputStream()
      "content" -> context.contentResolver.openInputStream(parsed)
      else -> null
    }
  }

  private fun saveToPictures(item: GalleryImageRecord) {
    val uri = item.uri ?: return
    saveButton.isEnabled = false
    galleryWorker.execute {
      val saved = runCatching { copyToPictures(uri, item.name) }.isSuccess
      mainThread.post {
        saveButton.isEnabled = true
        val message = if (saved) labels["saved"] ?: "Saved to Pictures/Dovo"
          else labels["saveFailed"] ?: "Could not save this image. Free some space and try again."
        Toast.makeText(context, message, Toast.LENGTH_LONG).show()
      }
    }
  }

  private fun copyToPictures(uri: String, name: String) {
    check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
    val resolver = context.contentResolver
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, name)
      put(MediaStore.MediaColumns.MIME_TYPE, readBounds(uri).outMimeType ?: "image/*")
      put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Dovo")
      put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val target = checkNotNull(resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values))
    try {
      checkNotNull(openImage(uri)).use { input ->
        checkNotNull(resolver.openOutputStream(target)).use { input.copyTo(it) }
      }
      resolver.update(target, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
    } catch (cause: Exception) {
      resolver.delete(target, null, null)
      throw cause
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    renderCurrent()
  }

  override fun onDetachedFromWindow() {
    showBitmap(null)
    loadedUri = null
    super.onDetachedFromWindow()
  }

  private fun dp(value: Int): Int =
    (value * resources.displayMetrics.density).toInt()
}

private class ZoomableGalleryImageView(context: Context) : ImageView(context) {
  val zoomed: Boolean get() = scaleFactor > 1.05f

  private val drawMatrix = Matrix()
  private var scaleFactor = 1f
  private var translateX = 0f
  private var translateY = 0f
  private var lastTouchX = 0f
  private var lastTouchY = 0f
  private var dragging = false

  private val scaleDetector = ScaleGestureDetector(
    context,
    object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
      override fun onScale(detector: ScaleGestureDetector): Boolean {
        val next = (scaleFactor * detector.scaleFactor).coerceIn(1f, 4f)
        scaleFactor = next
        if (scaleFactor <= 1.01f) {
          scaleFactor = 1f
          translateX = 0f
          translateY = 0f
        }
        applyTransform()
        return true
      }
    },
  )

  private val gestureDetector = GestureDetector(
    context,
    object : GestureDetector.SimpleOnGestureListener() {
      override fun onDoubleTap(e: MotionEvent): Boolean {
        if (scaleFactor > 1.05f) {
          resetTransform()
        } else {
          scaleFactor = 2.5f
          translateX = 0f
          translateY = 0f
          applyTransform()
        }
        return true
      }
    },
  )

  init {
    scaleType = ScaleType.FIT_CENTER
  }

  fun resetTransform() {
    scaleFactor = 1f
    translateX = 0f
    translateY = 0f
    scaleType = ScaleType.FIT_CENTER
    imageMatrix = Matrix()
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (scaleFactor > 1.01f) applyTransform()
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    scaleDetector.onTouchEvent(event)
    gestureDetector.onTouchEvent(event)
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        lastTouchX = event.x
        lastTouchY = event.y
        dragging = true
      }
      MotionEvent.ACTION_MOVE -> {
        if (dragging && !scaleDetector.isInProgress && scaleFactor > 1.01f) {
          translateX += event.x - lastTouchX
          translateY += event.y - lastTouchY
          lastTouchX = event.x
          lastTouchY = event.y
          applyTransform()
        }
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        dragging = false
      }
    }
    return true
  }

  private fun applyTransform() {
    val bmp = drawable ?: return
    if (width <= 0 || height <= 0 || bmp.intrinsicWidth <= 0 || bmp.intrinsicHeight <= 0) return
    if (scaleFactor <= 1.01f) {
      scaleType = ScaleType.FIT_CENTER
      return
    }
    scaleType = ScaleType.MATRIX
    val baseScale = min(width.toFloat() / bmp.intrinsicWidth, height.toFloat() / bmp.intrinsicHeight)
    val totalScale = baseScale * scaleFactor
    val contentW = bmp.intrinsicWidth * totalScale
    val contentH = bmp.intrinsicHeight * totalScale
    val maxX = max(0f, (contentW - width) / 2f)
    val maxY = max(0f, (contentH - height) / 2f)
    translateX = translateX.coerceIn(-maxX, maxX)
    translateY = translateY.coerceIn(-maxY, maxY)
    drawMatrix.reset()
    drawMatrix.postScale(totalScale, totalScale)
    drawMatrix.postTranslate(
      (width - contentW) / 2f + translateX,
      (height - contentH) / 2f + translateY,
    )
    imageMatrix = drawMatrix
  }
}
