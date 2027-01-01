package expo.modules.dovoimagegallery

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.net.Uri
import android.util.TypedValue
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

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
      Events("onClose", "onSelect", "onEdit", "onRetry")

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

  private var images: List<GalleryImageRecord> = emptyList()
  private var selectedId: String = ""
  private var editable: Boolean = false
  private var labels: Map<String, String> = emptyMap()
  private var decodedBitmap: Bitmap? = null
  private var loadedUri: String? = null

  private val titleView: TextView
  private val counterView: TextView
  private val editButton: Button
  private val closeButton: Button
  private val retryButton: Button
  private val errorText: TextView
  private val errorContainer: LinearLayout
  private val spinner: ProgressBar
  private val imageView: ZoomableGalleryImageView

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

    editButton = Button(context).apply {
      text = "Edit"
      visibility = View.GONE
      setOnClickListener {
        val current = currentImage() ?: return@setOnClickListener
        onEdit(mapOf("id" to current.id))
      }
    }
    closeButton = Button(context).apply {
      text = "Close"
      setOnClickListener { onClose(emptyMap()) }
    }

    header.addView(titleColumn)
    header.addView(editButton)
    header.addView(closeButton)

    val stage = FrameLayout(context).apply {
      layoutParams = LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f)
    }

    imageView = ZoomableGalleryImageView(context).apply {
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT,
      )
      onSwipeStep = { delta -> stepSelection(delta) }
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
    closeButton.text = labels["close"] ?: "Close"
    editButton.text = labels["edit"] ?: "Edit"
    retryButton.text = labels["retry"] ?: "Retry"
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

  private fun stepSelection(delta: Int) {
    val idx = currentIndex()
    if (idx < 0) return
    val nextIdx = (idx + delta).coerceIn(0, images.lastIndex)
    if (nextIdx == idx) return
    val target = images[nextIdx]
    selectedId = target.id
    imageView.resetTransform()
    renderCurrent()
    onSelect(mapOf("id" to target.id))
  }

  private fun renderCurrent() {
    val idx = currentIndex()
    val item = if (idx in images.indices) images[idx] else null
    titleView.text = item?.name ?: "Image"
    if (images.size > 1 && idx >= 0) {
      counterView.text = "${idx + 1} / ${images.size}"
      counterView.visibility = View.VISIBLE
    } else {
      counterView.visibility = View.GONE
    }
    editButton.visibility = if (editable && item != null) View.VISIBLE else View.GONE

    if (item == null) {
      imageView.visibility = View.GONE
      spinner.visibility = View.GONE
      errorContainer.visibility = View.GONE
      return
    }
    if (!item.error.isNullOrEmpty()) {
      imageView.visibility = View.GONE
      spinner.visibility = View.GONE
      errorText.text = item.error
      errorContainer.visibility = View.VISIBLE
      return
    }
    val uri = item.uri
    if (uri.isNullOrEmpty()) {
      imageView.visibility = View.GONE
      errorContainer.visibility = View.GONE
      spinner.visibility = View.VISIBLE
      return
    }
    errorContainer.visibility = View.GONE
    spinner.visibility = View.GONE
    imageView.visibility = View.VISIBLE
    if (loadedUri != uri) {
      loadedUri = uri
      val bitmap = decodeUri(uri)
      decodedBitmap?.recycle()
      decodedBitmap = bitmap
      imageView.setImageBitmap(bitmap)
      imageView.resetTransform()
    }
  }

  private fun decodeUri(rawUri: String): Bitmap? {
    return runCatching {
      val parsed = Uri.parse(rawUri)
      when (parsed.scheme) {
        "file", null -> {
          val path = parsed.path ?: rawUri
          if (File(path).exists()) BitmapFactory.decodeFile(path) else null
        }
        "content" -> context.contentResolver.openInputStream(parsed)?.use { BitmapFactory.decodeStream(it) }
        else -> null
      }
    }.getOrNull()
  }

  override fun onDetachedFromWindow() {
    decodedBitmap?.recycle()
    decodedBitmap = null
    loadedUri = null
    super.onDetachedFromWindow()
  }

  private fun dp(value: Int): Int =
    (value * resources.displayMetrics.density).toInt()
}

private class ZoomableGalleryImageView(context: Context) : ImageView(context) {
  var onSwipeStep: ((Int) -> Unit)? = null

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

      override fun onFling(
        e1: MotionEvent?,
        e2: MotionEvent,
        velocityX: Float,
        velocityY: Float,
      ): Boolean {
        if (scaleFactor > 1.05f) return false
        if (abs(velocityX) > 400f && abs(velocityX) > abs(velocityY)) {
          onSwipeStep?.invoke(if (velocityX < 0) 1 else -1)
          return true
        }
        return false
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
