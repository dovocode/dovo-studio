package expo.modules.dovowebkitbrowser

import android.app.Activity
import java.lang.ref.WeakReference
import java.util.UUID

interface BrowserHostContainer {
  val hostActivity: Activity?
  fun refreshHostedTab()
}

data class AndroidProfileRuntime(
  val record: ProfileRecord,
  var activeTabId: String? = null,
  var websiteScripts: List<String> = emptyList(),
)

/**
 * One native Android browser tab bound to a single AndroidX WebKit profile.
 * Profile binding happens during ManagedWebView creation before any URL navigation.
 */
class AndroidBrowserTab(
  val id: String,
  val profileId: String,
  val openerTabId: String?,
  val webViewProfileName: String,
  desktopSite: Boolean,
  backend: AndroidMultiProfileBackend,
  private val engine: AndroidBrowserEngine,
) {
  val instanceId: String = UUID.randomUUID().toString().lowercase()
  var loadState: String = "idle"
    private set
  var lastError: String? = null
    private set
  var closed: Boolean = false
    private set

  val webView: ManagedWebView

  init {
    val callbacks = object : WebViewCallbacks {
      override fun onNavigationPolicy(url: String, isMainFrame: Boolean): NavigationPolicy {
        if (closed) return NavigationPolicy.BLOCK_SILENT
        return BrowserInput.isAllowedNavigationScheme(url, isMainFrame)
      }

      override fun onPageStarted(url: String?) {
        if (closed) return
        loadState = "loading"
        lastError = null
        engine.tabDidUpdate(this@AndroidBrowserTab)
      }

      override fun onPageFinished(url: String?) {
        if (closed) return
        loadState = "loaded"
        injectProfileCustomizations()
        engine.tabDidUpdate(this@AndroidBrowserTab)
      }

      override fun onPageError(description: String) {
        if (closed) return
        loadState = "failed"
        lastError = description
        engine.tabDidUpdate(this@AndroidBrowserTab)
      }

      override fun onProgressChanged(progress: Double) {
        if (closed) return
        engine.tabDidUpdate(this@AndroidBrowserTab)
      }

      override fun onTitleChanged(title: String) {
        if (closed) return
        engine.tabDidUpdate(this@AndroidBrowserTab)
      }

      override fun onCreateChildWebView(reason: String): ManagedWebView? {
        if (closed) return null
        return engine.openChildTab(this@AndroidBrowserTab, reason)?.webView
      }

      override fun onCloseRequested() {
        if (closed) return
        engine.closeTabFromPage(id, instanceId, "page")
      }

      override fun onExternalUrlBlocked(url: String) {
        if (closed) return
        engine.emit("onExternalUrlBlocked", mapOf("tabId" to id, "url" to url))
      }
    }

    // Profile is bound inside createWebView before any navigation can happen.
    webView = backend.createWebView(webViewProfileName, desktopSite, callbacks)
    if (!webView.profileBound || webView.profileName != webViewProfileName) {
      webView.destroy()
      throw BrowserError.profile("Android WebView profile was not bound before navigation.")
    }
  }

  private fun injectProfileCustomizations() {
    val scripts = engine.customizationScriptsFor(profileId)
    if (scripts.isEmpty() || closed) return
    val currentUrl = webView.url ?: return
    if (!currentUrl.startsWith("http://", ignoreCase = true) &&
      !currentUrl.startsWith("https://", ignoreCase = true)
    ) {
      return
    }
    scripts.forEach { source ->
      webView.evaluateJavaScript(source) {}
    }
  }

  fun toStateMap(): Map<String, Any?> {
    val currentUrl = webView.url
    return mapOf(
      "tabId" to id,
      "instanceId" to instanceId,
      "certificateDocumentId" to null,
      "profileId" to profileId,
      "openerTabId" to openerTabId,
      "url" to currentUrl,
      "title" to webView.title,
      "loadState" to loadState,
      "progress" to webView.progress,
      "canGoBack" to webView.canGoBack,
      "canGoForward" to webView.canGoForward,
      "secure" to (currentUrl?.startsWith("https://", ignoreCase = true) == true),
      "error" to lastError,
    )
  }

  fun load(url: String) {
    if (closed) return
    if (!webView.profileBound || webView.profileName != webViewProfileName) {
      throw BrowserError.profile("Cannot navigate before Android WebView profile is bound.")
    }
    lastError = null
    loadState = "loading"
    webView.loadUrl(url)
  }

  fun reload() {
    if (closed) return
    lastError = null
    webView.reload()
  }

  fun stopLoading() {
    if (closed) return
    webView.stopLoading()
  }

  fun goBack() {
    if (closed) return
    webView.goBack()
  }

  fun goForward() {
    if (closed) return
    webView.goForward()
  }

  fun setDesktopSite(enabled: Boolean, reloadPage: Boolean = true) {
    if (closed) return
    webView.setDesktopSite(enabled, reloadPage)
  }

  fun findInPage(query: String, callback: (active: Int, total: Int) -> Unit) {
    if (closed) {
      callback(0, 0)
      return
    }
    webView.findInPage(query, callback)
  }

  fun stepFindInPage(forward: Boolean, callback: (active: Int, total: Int) -> Unit) {
    if (closed) {
      callback(0, 0)
      return
    }
    webView.stepFindInPage(forward, callback)
  }

  fun clearFindInPage() {
    if (closed) return
    webView.clearFindInPage()
  }

  fun captureThumbnail(maxWidth: Int = 480, quality: Int = 75): String? {
    if (closed) return null
    return webView.captureThumbnail(maxWidth, quality)
  }

  fun getSelection(callback: (Result<Pair<String, Boolean>>) -> Unit) {
    if (closed) {
      callback(Result.failure(BrowserError.notFound("Browser tab is closed.")))
      return
    }
    val limit = BrowserLimits.selectionLimit + 1
    val script = """
      (() => {
        const active = document.activeElement;
        let text = '';
        if (active instanceof HTMLInputElement && !['text', 'search', 'url', 'tel', 'email'].includes(active.type)) return '';
        if (active && (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) &&
            typeof active.selectionStart === 'number' && active.type !== 'password') {
          text = active.value.slice(active.selectionStart, active.selectionEnd ?? active.selectionStart);
        } else {
          const selection = window.getSelection();
          text = selection ? selection.toString() : '';
        }
        return text.length > $limit ? text.slice(0, $limit) : text;
      })()
    """.trimIndent()
    webView.evaluateJavaScript(script) { value ->
      callback(Result.success(clampSelection(value ?: "")))
    }
  }

  fun hasActiveMedia(callback: (Boolean) -> Unit) {
    if (closed) {
      callback(false)
      return
    }
    val script = """
      (() => {
        const hasPlaying = (root) => {
          const media = root.querySelectorAll('audio,video');
          for (let i = 0; i < media.length; i++) {
            const el = media[i];
            if (el instanceof HTMLMediaElement && !el.paused && !el.ended) return true;
          }
          return false;
        };
        if (hasPlaying(document)) return 'true';
        const roots = [document];
        let scanned = 0;
        const limit = 500;
        while (roots.length && scanned < limit) {
          const root = roots.pop();
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
          let node = walker.nextNode();
          while (node && scanned < limit) {
            scanned++;
            if (node.shadowRoot) {
              if (hasPlaying(node.shadowRoot)) return 'true';
              roots.push(node.shadowRoot);
            }
            node = walker.nextNode();
          }
        }
        return 'false';
      })()
    """.trimIndent()
    webView.evaluateJavaScript(script) { value ->
      callback(value == "true")
    }
  }

  fun close() {
    if (closed) return
    closed = true
    webView.destroy()
  }
}

/**
 * Manages persistent AndroidX WebKit multi-profile runtimes and tabs.
 * Defaults off; when MULTI_PROFILE is unsupported, status reports browsingAvailable=false
 * and mutating operations reject with ERR_UNSUPPORTED so JS falls back cleanly.
 */
class AndroidBrowserEngine(
  private val backend: AndroidMultiProfileBackend,
  private val catalogue: BrowserProfileCatalogue,
) {
  var emitter: ((String, Map<String, Any?>) -> Unit)? = null

  var enabled: Boolean = false
    private set

  private val profiles = LinkedHashMap<String, AndroidProfileRuntime>()
  private val tabs = ArrayList<AndroidBrowserTab>()
  private val hostContainers = ArrayList<WeakReference<BrowserHostContainer>>()
  private var activeTabId: String? = null
  private var appBackgrounded: Boolean = false

  fun emit(name: String, body: Map<String, Any?>) {
    if (!enabled) return
    emitter?.invoke(name, body)
  }

  private fun requireSupported() {
    if (!backend.isMultiProfileSupported()) {
      throw BrowserError.unsupported
    }
  }

  private fun requireEnabled() {
    requireSupported()
    if (!enabled) throw BrowserError.disabled
  }

  fun setEnabled(value: Boolean): Map<String, Any?> {
    if (value) {
      requireSupported()
      enabled = true
      return status()
    }
    if (enabled) {
      enabled = false
      val snapshot = tabs.toList()
      snapshot.forEach { removeTab(it, reason = null) }
      tabs.clear()
      profiles.clear()
      refreshHostViews()
    }
    return status()
  }

  fun status(): Map<String, Any?> {
    val supported = backend.isMultiProfileSupported()
    val savedProfiles = if (supported) {
      catalogue.load().values.sortedBy { it.profileId }.map { it.toSummaryMap() }
    } else {
      emptyList()
    }
    return mapOf(
      "enabled" to (enabled && supported),
      "browsingAvailable" to supported,
      "engine" to "android-webview",
      "privateProfilesAvailable" to false,
      "browsingUnavailableReason" to if (supported) null else BrowserLimits.multiProfileUnavailableReason,
      "websiteTabCaptureAvailable" to false,
      "websiteTabCaptureUnavailableReason" to BrowserLimits.tabCaptureUnavailableReason,
      "systemVersion" to backend.systemVersion(),
      "maxTabs" to if (supported) BrowserLimits.maxTabs else 0,
      "profiles" to savedProfiles,
      "tabs" to if (supported) tabs.map { it.toStateMap() } else emptyList(),
    )
  }

  fun customizationScriptsFor(profileId: String): List<String> =
    profiles[profileId]?.websiteScripts ?: emptyList()

  fun setWebsiteCustomizationScripts(profileId: String, scripts: List<String>) {
    if (
      scripts.size > BrowserLimits.maxCustomizationScripts ||
      scripts.any { it.length > BrowserLimits.maxCustomizationScriptChars }
    ) {
      throw BrowserError.invalid("Website customizations are too large.")
    }
    val runtime = ensureProfile(profileId)
    runtime.websiteScripts = scripts.toList()
  }

  fun ensureProfile(rawId: String): AndroidProfileRuntime {
    requireEnabled()
    val profileId = BrowserInput.id(rawId, "profileId")
    if (BrowserInput.isPrivateProfileId(profileId)) {
      throw BrowserError.privateUnsupported
    }
    profiles[profileId]?.let { return it }

    val records = catalogue.load()
    val record = records[profileId] ?: run {
      if (records.size >= BrowserLimits.maxProfiles) {
        throw BrowserError.invalid("Up to ${BrowserLimits.maxProfiles} browser profiles are supported.")
      }
      val created = ProfileRecord.create(profileId)
      records[profileId] = created
      catalogue.save(records)
      created
    }
    backend.ensureWebViewProfile(record.webViewProfileName)
    val runtime = AndroidProfileRuntime(record = record)
    profiles[profileId] = runtime
    return runtime
  }

  fun removeProfile(rawId: String) {
    requireEnabled()
    val profileId = BrowserInput.id(rawId, "profileId")
    if (BrowserInput.isPrivateProfileId(profileId)) {
      throw BrowserError.privateUnsupported
    }
    val records = catalogue.load()
    val record = profiles[profileId]?.record ?: records[profileId]
      ?: throw BrowserError.notFound("No saved browser profile $profileId.")

    // Close and destroy all live tabs using this profile BEFORE deleting the AndroidX ProfileStore entry.
    tabs.filter { it.profileId == profileId }.forEach { tab ->
      removeTab(tab, reason = "profileRemoved")
    }
    profiles.remove(profileId)
    records.remove(profileId)
    catalogue.save(records)
    backend.deleteWebViewProfile(record.webViewProfileName)
  }

  fun tab(rawId: String): AndroidBrowserTab {
    requireEnabled()
    val tabId = BrowserInput.id(rawId, "tabId")
    return tabs.firstOrNull { it.id == tabId }
      ?: throw BrowserError.notFound("No open browser tab $tabId.")
  }

  fun openTab(
    rawTabId: String,
    rawProfileId: String,
    rawUrl: String?,
    desktopSite: Boolean = false,
  ): AndroidBrowserTab {
    requireEnabled()
    val tabId = BrowserInput.id(rawTabId, "tabId")
    val validatedUrl = rawUrl?.let { BrowserInput.pageUrl(it) }
    val profile = ensureProfile(rawProfileId)

    tabs.firstOrNull { it.id == tabId }?.let { existing ->
      if (existing.profileId != profile.record.profileId) {
        throw BrowserError.tabExists(
          "Browser tab $tabId is open in profile ${existing.profileId}. Close it first.",
        )
      }
      return existing
    }

    if (tabs.size >= BrowserLimits.maxTabs) {
      throw BrowserError.limit("Up to ${BrowserLimits.maxTabs} browser tabs can be open.")
    }

    val tab = AndroidBrowserTab(
      id = tabId,
      profileId = profile.record.profileId,
      openerTabId = null,
      webViewProfileName = profile.record.webViewProfileName,
      desktopSite = desktopSite,
      backend = backend,
      engine = this,
    )
    register(tab, reason = "api")
    if (validatedUrl != null) {
      tab.load(validatedUrl)
    }
    return tab
  }

  fun openChildTab(opener: AndroidBrowserTab, reason: String): AndroidBrowserTab? {
    if (!enabled || !tabs.contains(opener) || tabs.size >= BrowserLimits.maxTabs) return null
    val profile = profiles[opener.profileId] ?: return null
    val child = try {
      AndroidBrowserTab(
        id = generatedTabId(),
        profileId = profile.record.profileId,
        openerTabId = opener.id,
        webViewProfileName = profile.record.webViewProfileName,
        // The app shows desktop mode as off for a tab that it did not open itself.
        desktopSite = false,
        backend = backend,
        engine = this,
      )
    } catch (_: Throwable) {
      return null
    }
    return register(child, reason = reason)
  }

  private fun register(tab: AndroidBrowserTab, reason: String): AndroidBrowserTab {
    tabs.add(tab)
    val profile = profiles[tab.profileId]
    if (profile != null && profile.activeTabId == null) {
      profile.activeTabId = tab.id
    }
    refreshHostViews()
    emit("onTabCreated", tab.toStateMap() + ("reason" to reason))
    return tab
  }

  fun activateTab(rawTabId: String) {
    val current = tab(rawTabId)
    activeTabId = current.id
    profiles[current.profileId]?.activeTabId = current.id
    for (candidate in tabs) {
      if (candidate !== current && !candidate.closed) {
        candidate.webView.onPause()
      }
    }
    if (!appBackgrounded) {
      current.webView.onResume()
    }
    refreshHostViews()
  }

  fun pauseAllTabs() {
    appBackgrounded = true
    for (candidate in tabs) {
      if (!candidate.closed) {
        candidate.webView.onPause()
      }
    }
  }

  fun resumeActiveTab() {
    appBackgrounded = false
    val active = activeTabId?.let { id -> tabs.firstOrNull { it.id == id && !it.closed } }
      ?: tabs.lastOrNull { !it.closed }
    for (candidate in tabs) {
      if (candidate.closed) continue
      if (candidate === active) candidate.webView.onResume()
      else candidate.webView.onPause()
    }
  }

  fun closeTab(rawTabId: String) {
    requireEnabled()
    val tabId = BrowserInput.id(rawTabId, "tabId")
    val existing = tabs.firstOrNull { it.id == tabId } ?: return
    removeTab(existing, reason = "api")
  }

  fun closeTabFromPage(tabId: String, instanceId: String, reason: String) {
    val existing = tabs.firstOrNull { it.id == tabId && it.instanceId == instanceId } ?: return
    removeTab(existing, reason = reason)
  }

  private fun removeTab(tab: AndroidBrowserTab, reason: String?) {
    if (!tabs.remove(tab)) return
    val profile = profiles[tab.profileId]
    if (profile?.activeTabId == tab.id) {
      profile.activeTabId = tabs.lastOrNull { it.profileId == tab.profileId }?.id
    }
    tab.close()
    refreshHostViews()
    if (reason != null) {
      emit(
        "onTabClosed",
        mapOf(
          "tabId" to tab.id,
          "instanceId" to tab.instanceId,
          "profileId" to tab.profileId,
          "reason" to reason,
        ),
      )
    }
  }

  fun openTabIds(): List<String> =
    if (!enabled) emptyList() else tabs.filter { !it.closed }.map { it.id }

  fun activeMediaTabIds(callback: (List<String>) -> Unit) {
    if (!enabled) {
      callback(emptyList())
      return
    }
    val snapshot = tabs.filter { !it.closed }
    if (snapshot.isEmpty()) {
      callback(emptyList())
      return
    }
    val active = LinkedHashSet<String>()
    var remaining = snapshot.size
    var finished = false
    for (tab in snapshot) {
      tab.hasActiveMedia { playing ->
        if (finished) return@hasActiveMedia
        if (playing) active.add(tab.id)
        remaining -= 1
        if (remaining == 0) {
          finished = true
          callback(snapshot.map { it.id }.filter { active.contains(it) })
        }
      }
    }
  }

  fun tabDidUpdate(tab: AndroidBrowserTab) {
    if (!tabs.contains(tab) || tab.closed) return
    emit("onTabUpdated", tab.toStateMap())
  }

  fun hostedTab(tabId: String?): AndroidBrowserTab? {
    if (!enabled || tabId.isNullOrEmpty()) return null
    return tabs.firstOrNull { it.id == tabId && !it.closed }
  }

  fun attachHost(container: BrowserHostContainer) {
    pruneHostContainers()
    if (hostContainers.none { it.get() === container }) {
      hostContainers.add(WeakReference(container))
    }
    container.refreshHostedTab()
  }

  fun detachHost(container: BrowserHostContainer) {
    hostContainers.removeAll { it.get() == null || it.get() === container }
  }

  fun refreshHostViews() {
    pruneHostContainers()
    hostContainers.forEach { it.get()?.refreshHostedTab() }
  }

  private fun pruneHostContainers() {
    hostContainers.removeAll { it.get() == null }
  }

  companion object {
    fun generatedTabId(): String =
      "tab-" + UUID.randomUUID().toString().replace("-", "").lowercase()
  }
}
