package expo.modules.dovowebkitbrowser

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.util.Base64
import android.view.View
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import androidx.webkit.Profile
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayOutputStream
import java.net.URI
import org.json.JSONArray

interface ManagedWebView {
  val profileName: String
  val profileBound: Boolean
  val nativeView: WebView?
  val url: String?
  val title: String
  val progress: Double
  val canGoBack: Boolean
  val canGoForward: Boolean
  val isLoading: Boolean
  val desktopSite: Boolean

  fun loadUrl(url: String)
  fun reload()
  fun stopLoading()
  fun goBack()
  fun goForward()
  fun setDesktopSite(enabled: Boolean, reloadPage: Boolean)
  fun evaluateJavaScript(script: String, callback: (String?) -> Unit)
  fun findInPage(query: String, callback: (active: Int, total: Int) -> Unit)
  fun stepFindInPage(forward: Boolean, callback: (active: Int, total: Int) -> Unit)
  fun clearFindInPage()
  fun captureThumbnail(maxWidth: Int, quality: Int): String?
  fun onResume()
  fun onPause()
  fun destroy()
}

interface WebViewCallbacks {
  fun onNavigationPolicy(url: String, isMainFrame: Boolean): NavigationPolicy
  fun onPageStarted(url: String?)
  fun onPageFinished(url: String?)
  fun onPageError(description: String)
  fun onProgressChanged(progress: Double)
  fun onTitleChanged(title: String)
  fun onCreateChildWebView(reason: String): ManagedWebView?
  fun onCloseRequested()
  fun onExternalUrlBlocked(url: String)
}

interface AndroidMultiProfileBackend {
  fun isMultiProfileSupported(): Boolean
  fun systemVersion(): String
  fun ensureWebViewProfile(webViewProfileName: String)
  fun deleteWebViewProfile(webViewProfileName: String)
  fun createWebView(
    webViewProfileName: String,
    desktopSite: Boolean,
    callbacks: WebViewCallbacks,
  ): ManagedWebView
}

/**
 * Production AndroidX WebKit multi-profile backend.
 * Checks WebViewFeature.MULTI_PROFILE at runtime, manages persistent ProfileStore profiles,
 * and strictly binds WebViewCompat.setProfile(...) on every WebView before any navigation.
 */
class RealAndroidMultiProfileBackend(
  private val context: Context,
) : AndroidMultiProfileBackend {

  override fun isMultiProfileSupported(): Boolean {
    return runCatching {
      WebViewCompat.getCurrentWebViewPackage(context) != null &&
        WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
    }.getOrDefault(false)
  }

  override fun systemVersion(): String {
    val release = Build.VERSION.RELEASE ?: "unknown"
    return "Android $release (API ${Build.VERSION.SDK_INT})"
  }

  override fun ensureWebViewProfile(webViewProfileName: String) {
    if (!isMultiProfileSupported()) throw BrowserError.unsupported
    try {
      val store = ProfileStore.getInstance()
      if (webViewProfileName == Profile.DEFAULT_PROFILE_NAME) {
        store.getProfile(Profile.DEFAULT_PROFILE_NAME)
          ?: store.getOrCreateProfile(Profile.DEFAULT_PROFILE_NAME)
      } else {
        store.getOrCreateProfile(webViewProfileName)
      }
    } catch (cause: Throwable) {
      throw BrowserError.profile(
        "Could not prepare Android WebView profile: ${cause.message ?: cause.javaClass.simpleName}",
      )
    }
  }

  override fun deleteWebViewProfile(webViewProfileName: String) {
    if (!isMultiProfileSupported()) return
    val store = runCatching { ProfileStore.getInstance() }.getOrNull() ?: return
    val profile = runCatching { store.getProfile(webViewProfileName) }.getOrNull()
    if (profile != null) {
      runCatching {
        profile.cookieManager.removeAllCookies(null)
        profile.cookieManager.flush()
      }
      runCatching {
        profile.webStorage.deleteAllData()
      }
    }
    if (webViewProfileName != Profile.DEFAULT_PROFILE_NAME) {
      runCatching { store.deleteProfile(webViewProfileName) }
    }
  }

  @SuppressLint("SetJavaScriptEnabled")
  override fun createWebView(
    webViewProfileName: String,
    desktopSite: Boolean,
    callbacks: WebViewCallbacks,
  ): ManagedWebView {
    if (!isMultiProfileSupported()) throw BrowserError.unsupported
    val webView = WebView(context)
    val boundProfile: Profile = try {
      // Invariant: bind the AndroidX WebKit profile immediately after construction,
      // before accessing profile-bound state or starting any navigation.
      WebViewCompat.setProfile(webView, webViewProfileName)
      val resolved = WebViewCompat.getProfile(webView)
      if (resolved.name != webViewProfileName) {
        throw BrowserError.profile(
          "Expected Android WebView profile '$webViewProfileName', got '${resolved.name}'.",
        )
      }
      resolved
    } catch (cause: Throwable) {
      runCatching { webView.destroy() }
      if (cause is BrowserError) throw cause
      throw BrowserError.profile(
        "Could not bind Android WebView profile: ${cause.message ?: cause.javaClass.simpleName}",
      )
    }

    // Configure cookies on THIS profile's CookieManager rather than the global Default singleton.
    runCatching {
      boundProfile.cookieManager.setAcceptCookie(true)
      boundProfile.cookieManager.setAcceptThirdPartyCookies(webView, true)
    }

    val defaultUserAgent = webView.settings.userAgentString
    webView.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      // Keep HTTP supported for LAN and VPN runtimes alongside HTTPS.
      mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
      allowFileAccess = false
      allowContentAccess = false
      setSupportMultipleWindows(true)
      javaScriptCanOpenWindowsAutomatically = false
      mediaPlaybackRequiresUserGesture = false
    }

    return RealManagedWebView(
      webView = webView,
      profileName = webViewProfileName,
      defaultUserAgent = defaultUserAgent,
      initialDesktopSite = desktopSite,
      callbacks = callbacks,
    )
  }
}

private class RealManagedWebView(
  private val webView: WebView,
  override val profileName: String,
  private val defaultUserAgent: String?,
  initialDesktopSite: Boolean,
  private val callbacks: WebViewCallbacks,
) : ManagedWebView {

  private val mainHandler = Handler(Looper.getMainLooper())
  private var destroyed = false
  private var loading = false
  private var currentProgress = 0.0
  private var currentUrl: String? = null
  private var currentTitle: String = ""
  private var currentDesktopSite: Boolean = false
  private var pendingFindCallback: ((Int, Int) -> Unit)? = null
  private var pendingFindTimeout: Runnable? = null
  private var pageDialog: AlertDialog? = null

  override val profileBound: Boolean = true
  override val nativeView: WebView
    get() = webView
  override val url: String?
    get() = webView.url ?: currentUrl
  override val title: String
    get() = webView.title ?: currentTitle
  override val progress: Double
    get() = currentProgress
  override val canGoBack: Boolean
    get() = !destroyed && webView.canGoBack()
  override val canGoForward: Boolean
    get() = !destroyed && webView.canGoForward()
  override val isLoading: Boolean
    get() = loading
  override val desktopSite: Boolean
    get() = currentDesktopSite

  init {
    applyDesktopSettings(initialDesktopSite)
    webView.setFindListener { activeMatchOrdinal, numberOfMatches, isDoneCounting ->
      if (!isDoneCounting || destroyed) return@setFindListener
      val callback = pendingFindCallback ?: return@setFindListener
      clearPendingFindTimeout()
      pendingFindCallback = null
      val active = if (numberOfMatches > 0) activeMatchOrdinal + 1 else 0
      callback(active, numberOfMatches)
    }

    webView.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        if (destroyed || request == null) return true
        val target = request.url?.toString() ?: return true
        return when (callbacks.onNavigationPolicy(target, request.isForMainFrame)) {
          NavigationPolicy.ALLOW -> false
          NavigationPolicy.BLOCK_SILENT -> true
          NavigationPolicy.BLOCK_EXTERNAL -> {
            callbacks.onExternalUrlBlocked(target.take(BrowserLimits.maxUrlLength))
            true
          }
        }
      }

      override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
        if (destroyed) return
        loading = true
        currentUrl = url
        callbacks.onPageStarted(url)
      }

      override fun onPageFinished(view: WebView?, url: String?) {
        if (destroyed) return
        loading = false
        currentProgress = 1.0
        currentUrl = url ?: view?.url
        currentTitle = view?.title ?: currentTitle
        callbacks.onPageFinished(currentUrl)
      }

      override fun onReceivedError(
        view: WebView?,
        request: WebResourceRequest?,
        error: WebResourceError?,
      ) {
        if (destroyed || request?.isForMainFrame != true) return
        loading = false
        val message = error?.description?.toString()?.takeIf { it.isNotBlank() }
          ?: "Page could not be loaded."
        callbacks.onPageError(message)
      }
    }

    webView.webChromeClient = object : WebChromeClient() {
      override fun onProgressChanged(view: WebView?, newProgress: Int) {
        if (destroyed) return
        currentProgress = (newProgress.coerceIn(0, 100)) / 100.0
        callbacks.onProgressChanged(currentProgress)
      }

      override fun onReceivedTitle(view: WebView?, title: String?) {
        if (destroyed) return
        currentTitle = title ?: ""
        callbacks.onTitleChanged(currentTitle)
      }

      override fun onCreateWindow(
        view: WebView?,
        isDialog: Boolean,
        isUserGesture: Boolean,
        resultMsg: Message?,
      ): Boolean {
        if (destroyed || resultMsg == null) return false
        val reason = if (isDialog) "windowOpen" else "targetBlank"
        val child = callbacks.onCreateChildWebView(reason) ?: return false
        val childNative = child.nativeView ?: return false
        val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
        transport.webView = childNative
        resultMsg.sendToTarget()
        return true
      }

      override fun onCloseWindow(window: WebView?) {
        if (destroyed) return
        callbacks.onCloseRequested()
      }

      override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
        if (result != null) showPageDialog(url, message, result, cancellable = false)
        return true
      }

      override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
        if (result != null) showPageDialog(url, message, result, cancellable = true)
        return true
      }

      override fun onJsPrompt(
        view: WebView?,
        url: String?,
        message: String?,
        defaultValue: String?,
        result: JsPromptResult?,
      ): Boolean {
        if (result != null) showPageDialog(url, message, result, cancellable = true, defaultValue.orEmpty())
        return true
      }
    }

    webView.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(view: View) = Unit
      override fun onViewDetachedFromWindow(view: View) {
        pageDialog?.dismiss()
      }
    })
  }

  /**
   * The page waits until its dialog has an answer. Every way to close the dialog dismisses it, so the
   * dismiss listener is the one place that answers. [input] is the initial text of a prompt.
   */
  private fun showPageDialog(
    url: String?,
    message: String?,
    result: JsResult,
    cancellable: Boolean,
    input: String? = null,
  ) {
    val activity = (webView.parent as? BrowserHostContainer)?.hostActivity
    // A hidden tab cannot raise a dialog over whatever the user is looking at.
    if (destroyed || pageDialog != null || !webView.isShown || activity == null || activity.isFinishing) {
      result.cancel()
      return
    }
    val field = input?.let { text ->
      EditText(activity).apply {
        setSingleLine()
        setText(text)
      }
    }
    var accepted = false
    val builder = AlertDialog.Builder(activity)
      .setTitle(runCatching { URI(url.orEmpty()).host }.getOrNull().orEmpty().take(200))
      .setMessage(message.orEmpty().take(2000))
      .setPositiveButton(android.R.string.ok) { _, _ -> accepted = true }
      .setOnDismissListener {
        pageDialog = null
        when {
          !accepted -> result.cancel()
          field != null && result is JsPromptResult -> result.confirm(field.text.toString())
          else -> result.confirm()
        }
      }
    if (cancellable) builder.setNegativeButton(android.R.string.cancel, null)
    if (field != null) builder.setView(field)
    pageDialog = builder.show()
  }

  private fun applyDesktopSettings(enabled: Boolean) {
    currentDesktopSite = enabled
    webView.settings.apply {
      userAgentString = if (enabled) BrowserLimits.desktopUserAgent else defaultUserAgent
      useWideViewPort = enabled
      loadWithOverviewMode = enabled
    }
  }

  private fun clearPendingFindTimeout() {
    pendingFindTimeout?.let { mainHandler.removeCallbacks(it) }
    pendingFindTimeout = null
  }

  private fun scheduleFindCallback(callback: (Int, Int) -> Unit) {
    clearPendingFindTimeout()
    pendingFindCallback = callback
    val timeout = Runnable {
      if (pendingFindCallback === callback) {
        pendingFindCallback = null
        pendingFindTimeout = null
        callback(0, 0)
      }
    }
    pendingFindTimeout = timeout
    mainHandler.postDelayed(timeout, BrowserLimits.selectionTimeoutMs)
  }

  override fun loadUrl(url: String) {
    if (destroyed) return
    check(profileBound) { "Cannot navigate before Android WebView profile is bound." }
    currentUrl = url
    webView.loadUrl(url)
  }

  override fun reload() {
    if (destroyed) return
    check(profileBound) { "Cannot reload before Android WebView profile is bound." }
    webView.reload()
  }

  override fun stopLoading() {
    if (destroyed) return
    webView.stopLoading()
    loading = false
  }

  override fun goBack() {
    if (!destroyed && webView.canGoBack()) {
      webView.goBack()
    }
  }

  override fun goForward() {
    if (!destroyed && webView.canGoForward()) {
      webView.goForward()
    }
  }

  override fun setDesktopSite(enabled: Boolean, reloadPage: Boolean) {
    if (destroyed || currentDesktopSite == enabled) return
    applyDesktopSettings(enabled)
    if (reloadPage) reload()
  }

  override fun evaluateJavaScript(script: String, callback: (String?) -> Unit) {
    if (destroyed) {
      callback(null)
      return
    }
    webView.evaluateJavascript(script) { raw ->
      if (raw == null || raw == "null") {
        callback(null)
      } else {
        val decoded = runCatching { JSONArray("[$raw]").optString(0, "") }.getOrNull()
        callback(decoded)
      }
    }
  }

  override fun findInPage(query: String, callback: (active: Int, total: Int) -> Unit) {
    if (destroyed) {
      callback(0, 0)
      return
    }
    val trimmed = query.trim()
    if (trimmed.isEmpty()) {
      clearFindInPage()
      callback(0, 0)
      return
    }
    scheduleFindCallback(callback)
    webView.findAllAsync(trimmed)
  }

  override fun stepFindInPage(forward: Boolean, callback: (active: Int, total: Int) -> Unit) {
    if (destroyed) {
      callback(0, 0)
      return
    }
    scheduleFindCallback(callback)
    webView.findNext(forward)
  }

  override fun clearFindInPage() {
    clearPendingFindTimeout()
    pendingFindCallback = null
    if (!destroyed) {
      webView.clearMatches()
    }
  }

  override fun captureThumbnail(maxWidth: Int, quality: Int): String? {
    if (destroyed) return null
    val viewWidth = webView.width
    val viewHeight = webView.height
    if (viewWidth <= 0 || viewHeight <= 0) return null
    val targetWidth = maxWidth.coerceIn(64, 1024).coerceAtMost(viewWidth)
    val scale = targetWidth.toFloat() / viewWidth.toFloat()
    val targetHeight = (viewHeight * scale).toInt().coerceAtLeast(1)
    val clampedQuality = quality.coerceIn(30, 95)
    var bitmap: Bitmap? = null
    return try {
      bitmap = Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      canvas.scale(scale, scale)
      canvas.translate(-webView.scrollX.toFloat(), -webView.scrollY.toFloat())
      webView.draw(canvas)
      val output = ByteArrayOutputStream()
      bitmap.compress(Bitmap.CompressFormat.JPEG, clampedQuality, output)
      val encoded = Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
      "data:image/jpeg;base64,$encoded"
    } catch (_: Throwable) {
      null
    } finally {
      bitmap?.recycle()
    }
  }

  override fun onResume() {
    if (!destroyed) webView.onResume()
  }

  override fun onPause() {
    if (!destroyed) webView.onPause()
  }

  override fun destroy() {
    if (destroyed) return
    destroyed = true
    pageDialog?.dismiss()
    clearPendingFindTimeout()
    pendingFindCallback = null
    webView.stopLoading()
    webView.webViewClient = WebViewClient()
    webView.webChromeClient = null
    (webView.parent as? android.view.ViewGroup)?.removeView(webView)
    webView.destroy()
  }
}
