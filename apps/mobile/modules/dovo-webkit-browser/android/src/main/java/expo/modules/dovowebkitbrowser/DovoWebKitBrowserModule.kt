package expo.modules.dovowebkitbrowser

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.WebView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.views.ExpoView
import java.io.File

class OpenTabOptionsRecord : Record {
  @Field var tabId: String = ""
  @Field var profileId: String = ""
  @Field var url: String? = null
  @Field var desktopSite: Boolean = false
}

class DovoWebKitBrowserCodedException(
  code: String,
  message: String,
) : CodedException(code, message, null)

object SharedAndroidBrowserEngine {
  @Volatile
  private var instance: AndroidBrowserEngine? = null

  fun get(context: Context): AndroidBrowserEngine {
    instance?.let { return it }
    synchronized(this) {
      instance?.let { return it }
      val appContext = context.applicationContext
      val created = AndroidBrowserEngine(
        backend = RealAndroidMultiProfileBackend(appContext),
        catalogue = BrowserProfileCatalogue(File(appContext.filesDir, "DovoWebKitBrowser")),
      )
      instance = created
      return created
    }
  }
}

class DovoWebKitBrowserModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())

  private fun engine(): AndroidBrowserEngine {
    val context = appContext.reactContext ?: appContext.currentActivity
      ?: throw DovoWebKitBrowserCodedException("ERR_UNAVAILABLE", "Android context is unavailable.")
    return SharedAndroidBrowserEngine.get(context)
  }

  private fun runOnMain(promise: Promise, work: () -> Any?) {
    val block = Runnable {
      try {
        promise.resolve(work())
      } catch (error: BrowserError) {
        promise.reject(DovoWebKitBrowserCodedException(error.code, error.message))
      } catch (error: CodedException) {
        promise.reject(error)
      } catch (cause: Throwable) {
        promise.reject(
          DovoWebKitBrowserCodedException(
            "ERR_INTERNAL",
            cause.message ?: cause.javaClass.simpleName,
          ),
        )
      }
    }
    if (Looper.myLooper() == Looper.getMainLooper()) {
      block.run()
    } else {
      mainHandler.post(block)
    }
  }

  private fun runAsyncOnMain(promise: Promise, work: (resolve: (Any?) -> Unit, reject: (Throwable) -> Unit) -> Unit) {
    val block = Runnable {
      var settled = false
      val resolve: (Any?) -> Unit = { value ->
        if (!settled) {
          settled = true
          promise.resolve(value)
        }
      }
      val reject: (Throwable) -> Unit = { cause ->
        if (!settled) {
          settled = true
          when (cause) {
            is BrowserError -> promise.reject(DovoWebKitBrowserCodedException(cause.code, cause.message))
            is CodedException -> promise.reject(cause)
            else -> promise.reject(
              DovoWebKitBrowserCodedException(
                "ERR_INTERNAL",
                cause.message ?: cause.javaClass.simpleName,
              ),
            )
          }
        }
      }
      try {
        work(resolve, reject)
      } catch (cause: Throwable) {
        reject(cause)
      }
    }
    if (Looper.myLooper() == Looper.getMainLooper()) {
      block.run()
    } else {
      mainHandler.post(block)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("DovoWebKitBrowser")

    Events(
      "onTabCreated",
      "onTabUpdated",
      "onTabClosed",
      "onExternalUrlBlocked",
    )

    OnCreate {
      mainHandler.post {
        val context = appContext.reactContext ?: appContext.currentActivity ?: return@post
        SharedAndroidBrowserEngine.get(context).emitter = { name, body ->
          sendEvent(name, body)
        }
      }
    }

    OnDestroy {
      mainHandler.post {
        val context = appContext.reactContext ?: appContext.currentActivity ?: return@post
        val shared = SharedAndroidBrowserEngine.get(context)
        shared.emitter = null
        runCatching { shared.setEnabled(false) }
      }
    }

    OnActivityEntersBackground {
      mainHandler.post {
        val context = appContext.reactContext ?: appContext.currentActivity ?: return@post
        SharedAndroidBrowserEngine.get(context).pauseAllTabs()
      }
    }

    OnActivityEntersForeground {
      mainHandler.post {
        val context = appContext.reactContext ?: appContext.currentActivity ?: return@post
        SharedAndroidBrowserEngine.get(context).resumeActiveTab()
      }
    }

    AsyncFunction("setEnabled") { enabled: Boolean, promise: Promise ->
      runOnMain(promise) { engine().setEnabled(enabled) }
    }

    AsyncFunction("getStatus") { promise: Promise ->
      runOnMain(promise) { engine().status() }
    }

    AsyncFunction("getActiveMediaTabIds") { promise: Promise ->
      runAsyncOnMain(promise) { resolve, _ ->
        val currentEngine = engine()
        var settled = false
        val timeout = Runnable {
          if (!settled) {
            settled = true
            resolve(currentEngine.openTabIds())
          }
        }
        mainHandler.postDelayed(timeout, 2000L)
        currentEngine.activeMediaTabIds { ids ->
          if (!settled) {
            settled = true
            mainHandler.removeCallbacks(timeout)
            resolve(ids)
          }
        }
      }
    }

    AsyncFunction("ensureProfile") { profileId: String, promise: Promise ->
      runOnMain(promise) { engine().ensureProfile(profileId).record.toSummaryMap() }
    }

    AsyncFunction("setWebsiteCustomizationScripts") { profileId: String, scripts: List<String>, promise: Promise ->
      runOnMain(promise) {
        engine().setWebsiteCustomizationScripts(profileId, scripts)
        null
      }
    }

    AsyncFunction("removeProfile") { profileId: String, promise: Promise ->
      runOnMain(promise) {
        engine().removeProfile(profileId)
        null
      }
    }

    AsyncFunction("openTab") { options: OpenTabOptionsRecord, promise: Promise ->
      runOnMain(promise) {
        engine().openTab(
          rawTabId = options.tabId,
          rawProfileId = options.profileId,
          rawUrl = options.url,
          desktopSite = options.desktopSite,
        ).toStateMap()
      }
    }

    AsyncFunction("closeTab") { tabId: String, promise: Promise ->
      runOnMain(promise) {
        engine().closeTab(tabId)
        null
      }
    }

    AsyncFunction("activateTab") { tabId: String, promise: Promise ->
      runOnMain(promise) {
        engine().activateTab(tabId)
        null
      }
    }

    AsyncFunction("navigate") { tabId: String, url: String, promise: Promise ->
      runOnMain(promise) {
        val validated = BrowserInput.pageUrl(url)
        engine().tab(tabId).load(validated)
        null
      }
    }

    AsyncFunction("goBack") { tabId: String, promise: Promise ->
      runOnMain(promise) {
        engine().tab(tabId).goBack()
        null
      }
    }

    AsyncFunction("goForward") { tabId: String, promise: Promise ->
      runOnMain(promise) {
        engine().tab(tabId).goForward()
        null
      }
    }

    AsyncFunction("reload") { tabId: String, promise: Promise ->
      runOnMain(promise) {
        engine().tab(tabId).reload()
        null
      }
    }

    AsyncFunction("setDesktopSite") { tabId: String, enabled: Boolean, promise: Promise ->
      runOnMain(promise) {
        engine().tab(tabId).setDesktopSite(enabled, reloadPage = true)
        null
      }
    }

    AsyncFunction("findInPage") { tabId: String, query: String, promise: Promise ->
      runAsyncOnMain(promise) { resolve, _ ->
        engine().tab(tabId).findInPage(query) { active, total ->
          resolve(mapOf("active" to active, "total" to total))
        }
      }
    }

    AsyncFunction("stepFindInPage") { tabId: String, direction: String, promise: Promise ->
      runAsyncOnMain(promise) { resolve, _ ->
        val forward = direction != "previous"
        engine().tab(tabId).stepFindInPage(forward) { active, total ->
          resolve(mapOf("active" to active, "total" to total))
        }
      }
    }

    AsyncFunction("clearFindInPage") { tabId: String, promise: Promise ->
      runOnMain(promise) {
        engine().tab(tabId).clearFindInPage()
        null
      }
    }

    AsyncFunction("stopLoading") { tabId: String, promise: Promise ->
      runOnMain(promise) {
        engine().tab(tabId).stopLoading()
        null
      }
    }

    AsyncFunction("getTab") { tabId: String, promise: Promise ->
      runOnMain(promise) { engine().tab(tabId).toStateMap() }
    }

    AsyncFunction("captureThumbnail") { tabId: String, maxWidth: Int?, quality: Int?, promise: Promise ->
      runOnMain(promise) {
        engine().tab(tabId).captureThumbnail(maxWidth ?: 480, quality ?: 75)
      }
    }

    AsyncFunction("getSelection") { tabId: String, promise: Promise ->
      runAsyncOnMain(promise) { resolve, reject ->
        val tab = engine().tab(tabId)
        val timeout = Runnable {
          reject(BrowserError.timeout("Reading the selection timed out."))
        }
        mainHandler.postDelayed(timeout, BrowserLimits.selectionTimeoutMs)
        tab.getSelection { result ->
          mainHandler.removeCallbacks(timeout)
          result.fold(
            onSuccess = { (text, truncated) ->
              resolve(mapOf("text" to text, "truncated" to truncated))
            },
            onFailure = { reject(it) },
          )
        }
      }
    }

    View(DovoWebKitBrowserView::class) {
      Prop("tabId") { view: DovoWebKitBrowserView, tabId: String? ->
        view.setTabId(tabId)
      }
      Prop("bottomInset") { view: DovoWebKitBrowserView, value: Double? ->
        view.setBottomInset(value ?: 0.0)
      }
      Prop("darkChrome") { view: DovoWebKitBrowserView, value: Boolean? ->
        view.setDarkChrome(value ?: true)
      }
    }
  }
}

class DovoWebKitBrowserView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext), BrowserHostContainer {
  private val engine = SharedAndroidBrowserEngine.get(context)
  private var currentTabId: String? = null
  private var bottomInsetPx: Int = 0
  private var darkChrome: Boolean = true
  private var attachedWebView: WebView? = null

  override val hostActivity: Activity?
    get() = appContext.currentActivity

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    engine.attachHost(this)
  }

  override fun onDetachedFromWindow() {
    engine.detachHost(this)
    detachHostedWebView()
    super.onDetachedFromWindow()
  }

  fun setTabId(tabId: String?) {
    if (currentTabId == tabId) return
    currentTabId = tabId
    refreshHostedTab()
  }

  fun setBottomInset(insetDp: Double) {
    val density = resources.displayMetrics.density
    val next = (insetDp.coerceAtLeast(0.0) * density).toInt()
    if (bottomInsetPx != next) {
      bottomInsetPx = next
      layoutHostedWebView()
    }
  }

  fun setDarkChrome(value: Boolean) {
    darkChrome = value
  }

  private fun detachHostedWebView() {
    val current = attachedWebView ?: return
    if (current.parent === this) {
      removeView(current)
    }
    attachedWebView = null
  }

  override fun refreshHostedTab() {
    val target = engine.hostedTab(currentTabId)?.webView?.nativeView
    if (attachedWebView === target) {
      if (target != null && target.parent !== this) {
        (target.parent as? ViewGroup)?.removeView(target)
        addView(target, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
      }
      return
    }
    detachHostedWebView()
    if (target != null) {
      (target.parent as? ViewGroup)?.removeView(target)
      addView(target, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
      attachedWebView = target
      layoutHostedWebView()
    }
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    layoutHostedWebView()
  }

  /** React Native sets the size of this view and ignores its layout requests. */
  private fun layoutHostedWebView() {
    val webView = attachedWebView ?: return
    val contentHeight = (height - bottomInsetPx).coerceAtLeast(0)
    webView.measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(contentHeight, MeasureSpec.EXACTLY),
    )
    webView.layout(0, 0, width, contentHeight)
  }
}
