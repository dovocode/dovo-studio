package expo.modules.dovowebkitbrowser

import android.webkit.WebView
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class AndroidBrowserEngineTest {
  @get:Rule
  val tempFolder = TemporaryFolder()

  private class RecordingWebView(
    override val profileName: String,
    initialDesktopSite: Boolean,
    val callbacks: WebViewCallbacks,
    val events: MutableList<String>,
    override val profileBound: Boolean = true,
  ) : ManagedWebView {
    override val nativeView: WebView? = null
    override var url: String? = null
    override var title: String = ""
    override var progress: Double = 0.0
    override var canGoBack: Boolean = false
    override var canGoForward: Boolean = false
    override var isLoading: Boolean = false
    override var desktopSite: Boolean = initialDesktopSite
    var destroyed: Boolean = false
    var selectionValue: String = ""
    var mediaPlaying: Boolean = false
    var findMatches: Pair<Int, Int> = 1 to 2

    init {
      events.add("bindProfile:$profileName")
    }

    override fun loadUrl(url: String) {
      check(profileBound) { "loadUrl called without bound profile" }
      events.add("loadUrl:$profileName:$url")
      this.url = url
      callbacks.onPageStarted(url)
      callbacks.onPageFinished(url)
    }

    override fun reload() {
      events.add("reload:$profileName")
    }

    override fun stopLoading() {
      events.add("stop:$profileName")
    }

    override fun goBack() {
      events.add("back:$profileName")
    }

    override fun goForward() {
      events.add("forward:$profileName")
    }

    override fun setDesktopSite(enabled: Boolean, reloadPage: Boolean) {
      desktopSite = enabled
      events.add("desktop:$profileName:$enabled:$reloadPage")
    }

    override fun evaluateJavaScript(script: String, callback: (String?) -> Unit) {
      events.add("eval:$profileName")
      if (script.contains("HTMLMediaElement")) {
        callback(if (mediaPlaying) "true" else "false")
      } else {
        callback(selectionValue)
      }
    }

    override fun findInPage(query: String, callback: (active: Int, total: Int) -> Unit) {
      events.add("find:$profileName:$query")
      if (query.isEmpty()) callback(0, 0) else callback(findMatches.first, findMatches.second)
    }

    override fun stepFindInPage(forward: Boolean, callback: (active: Int, total: Int) -> Unit) {
      events.add("step:$profileName:$forward")
      callback(if (forward) 2 else 1, findMatches.second)
    }

    override fun clearFindInPage() {
      events.add("clearFind:$profileName")
    }

    override fun captureThumbnail(maxWidth: Int, quality: Int): String? {
      events.add("thumb:$profileName:$maxWidth:$quality")
      return "data:image/jpeg;base64,fake"
    }

    override fun onResume() {}
    override fun onPause() {}

    override fun destroy() {
      destroyed = true
      events.add("destroy:$profileName")
    }
  }

  private class FakeBackend(
    var multiProfileSupported: Boolean = true,
    var failBindForProfile: String? = null,
  ) : AndroidMultiProfileBackend {
    val events = mutableListOf<String>()
    val persistedProfiles = linkedSetOf<String>()
    val createdViews = mutableListOf<RecordingWebView>()

    override fun isMultiProfileSupported(): Boolean = multiProfileSupported

    override fun systemVersion(): String = "Android 15 (API 35)"

    override fun ensureWebViewProfile(webViewProfileName: String) {
      if (!multiProfileSupported) throw BrowserError.unsupported
      persistedProfiles.add(webViewProfileName)
      events.add("ensureStore:$webViewProfileName")
    }

    override fun deleteWebViewProfile(webViewProfileName: String) {
      events.add("deleteStore:$webViewProfileName")
      if (webViewProfileName != BrowserLimits.defaultWebViewProfileName) {
        persistedProfiles.remove(webViewProfileName)
      }
    }

    override fun createWebView(
      webViewProfileName: String,
      desktopSite: Boolean,
      callbacks: WebViewCallbacks,
    ): ManagedWebView {
      if (!multiProfileSupported) throw BrowserError.unsupported
      val bound = failBindForProfile != webViewProfileName
      val view = RecordingWebView(
        profileName = webViewProfileName,
        initialDesktopSite = desktopSite,
        callbacks = callbacks,
        events = events,
        profileBound = bound,
      )
      createdViews.add(view)
      return view
    }
  }

  private fun newEngine(
    backend: FakeBackend,
    dir: File = tempFolder.newFolder("profiles"),
  ): AndroidBrowserEngine = AndroidBrowserEngine(backend, BrowserProfileCatalogue(dir))

  @Test
  fun unsupportedMultiProfileReportsFallbackAndRejectsEnabling() {
    val backend = FakeBackend(multiProfileSupported = false)
    val engine = newEngine(backend)

    val status = engine.status()
    assertEquals(false, status["enabled"])
    assertEquals(false, status["browsingAvailable"])
    assertEquals("android-webview", status["engine"])
    assertEquals(false, status["privateProfilesAvailable"])
    assertNotNull(status["browsingUnavailableReason"])
    assertEquals(0, status["maxTabs"])

    try {
      engine.setEnabled(true)
      fail("Expected ERR_UNSUPPORTED when MULTI_PROFILE is unavailable")
    } catch (error: BrowserError) {
      assertEquals("ERR_UNSUPPORTED", error.code)
    }

    // Disabling stays idempotent and safe when unsupported.
    val disabledStatus = engine.setEnabled(false)
    assertEquals(false, disabledStatus["enabled"])
    assertEquals(false, disabledStatus["browsingAvailable"])
  }

  @Test
  fun bindsAndroidProfileStrictlyBeforeAnyNavigationAndPersistsAcrossRestarts() {
    val dir = tempFolder.newFolder("persistent-profiles")
    val backend1 = FakeBackend(multiProfileSupported = true)
    val engine1 = newEngine(backend1, dir)
    engine1.setEnabled(true)

    val workProfile = engine1.ensureProfile("work")
    val personalProfile = engine1.ensureProfile("personal")
    val defaultNamedCustom = engine1.ensureProfile("Default")
    val deviceProfile = engine1.ensureProfile("device")

    // device maps to AndroidX Default; custom profiles (even one named "Default") get isolated stores.
    assertEquals(BrowserLimits.defaultWebViewProfileName, deviceProfile.record.webViewProfileName)
    assertTrue(workProfile.record.webViewProfileName.startsWith("dovo-"))
    assertTrue(personalProfile.record.webViewProfileName.startsWith("dovo-"))
    assertTrue(defaultNamedCustom.record.webViewProfileName.startsWith("dovo-"))
    assertNotEquals(workProfile.record.webViewProfileName, personalProfile.record.webViewProfileName)
    assertNotEquals(defaultNamedCustom.record.webViewProfileName, BrowserLimits.defaultWebViewProfileName)

    val tab = engine1.openTab("tab-1", "work", "http://192.168.1.10:3000/app", desktopSite = true)
    val workStoreName = workProfile.record.webViewProfileName

    // Verify exact ordering: ensureStore -> bindProfile -> loadUrl (and HTTP preserved without upgrade).
    val bindIndex = backend1.events.indexOf("bindProfile:$workStoreName")
    val loadIndex = backend1.events.indexOf("loadUrl:$workStoreName:http://192.168.1.10:3000/app")
    assertTrue("Expected bindProfile event", bindIndex >= 0)
    assertTrue("Expected loadUrl event", loadIndex >= 0)
    assertTrue("Profile MUST be bound strictly before navigation", bindIndex < loadIndex)
    assertEquals("http://192.168.1.10:3000/app", tab.webView.url)
    assertEquals(true, tab.webView.desktopSite)

    // Simulate process restart with a fresh engine sharing the same catalogue directory.
    val backend2 = FakeBackend(multiProfileSupported = true)
    val engine2 = newEngine(backend2, dir)
    engine2.setEnabled(true)
    val restoredWork = engine2.ensureProfile("work")
    assertEquals(workProfile.record.dataStoreIdentifier, restoredWork.record.dataStoreIdentifier)
    assertEquals(workProfile.record.webViewProfileName, restoredWork.record.webViewProfileName)
  }

  @Test
  fun failedProfileBindingDestroysWebViewAndNeverNavigates() {
    val backend = FakeBackend(multiProfileSupported = true)
    val engine = newEngine(backend)
    engine.setEnabled(true)
    val record = engine.ensureProfile("work").record
    backend.failBindForProfile = record.webViewProfileName

    try {
      engine.openTab("tab-fail", "work", "https://example.com/")
      fail("Expected ERR_PROFILE when profile binding fails")
    } catch (error: BrowserError) {
      assertEquals("ERR_PROFILE", error.code)
    }

    assertTrue(backend.createdViews.single().destroyed)
    assertFalse(backend.events.any { it.startsWith("loadUrl:") })
  }

  @Test
  fun switchingProfilesRequiresClosingOldWebViewAndRebindingNewProfileBeforeNavigation() {
    val backend = FakeBackend(multiProfileSupported = true)
    val engine = newEngine(backend)
    engine.setEnabled(true)

    val first = engine.openTab("tab-1", "device", "https://example.com/a")
    // Reopening same tabId in a different profile without closing rejects with ERR_TAB_EXISTS.
    try {
      engine.openTab("tab-1", "work", "https://example.com/a")
      fail("Expected ERR_TAB_EXISTS on profile mismatch")
    } catch (error: BrowserError) {
      assertEquals("ERR_TAB_EXISTS", error.code)
    }

    // Closing destroys the old WebView; reopening binds the new profile before navigation.
    engine.closeTab("tab-1")
    assertTrue((first.webView as RecordingWebView).destroyed)
    val second = engine.openTab("tab-1", "work", "https://example.com/a")
    assertNotEquals(first.instanceId, second.instanceId)
    val workStore = engine.ensureProfile("work").record.webViewProfileName
    val destroyOldIdx = backend.events.indexOf("destroy:${BrowserLimits.defaultWebViewProfileName}")
    val bindNewIdx = backend.events.indexOf("bindProfile:$workStore")
    val loadNewIdx = backend.events.indexOf("loadUrl:$workStore:https://example.com/a")
    assertTrue(destroyOldIdx in 0 until bindNewIdx)
    assertTrue(bindNewIdx < loadNewIdx)
  }

  @Test
  fun removeProfileDestroysTabsBeforeDeletingProfileStore() {
    val backend = FakeBackend(multiProfileSupported = true)
    val engine = newEngine(backend)
    val closedEvents = mutableListOf<Map<String, Any?>>()
    engine.emitter = { name, body ->
      if (name == "onTabClosed") closedEvents.add(body)
    }
    engine.setEnabled(true)

    val workStore = engine.ensureProfile("work").record.webViewProfileName
    engine.openTab("t1", "work", "https://example.com/1")
    engine.openTab("t2", "work", "https://example.com/2")
    engine.openTab("t3", "device", "https://example.com/3")

    engine.removeProfile("work")

    val destroyIndices = backend.events.withIndex()
      .filter { it.value == "destroy:$workStore" }
      .map { it.index }
    val deleteIndex = backend.events.indexOf("deleteStore:$workStore")
    assertEquals(2, destroyIndices.size)
    assertTrue("All profile WebViews must be destroyed before ProfileStore.deleteProfile", destroyIndices.all { it < deleteIndex })
    assertEquals(2, closedEvents.size)
    assertTrue(closedEvents.all { it["reason"] == "profileRemoved" })
    // Device tab stays open untouched.
    assertEquals("t3", engine.tab("t3").id)
  }

  @Test
  fun rejectsPrivateProfilesOnAndroidAndPreservesUrlAndSelectionSafety() {
    val backend = FakeBackend(multiProfileSupported = true)
    val engine = newEngine(backend)
    engine.setEnabled(true)

    try {
      engine.ensureProfile("private-11111111-1111-4111-8111-111111111111")
      fail("Expected private profile rejection on Android")
    } catch (error: BrowserError) {
      assertEquals("ERR_UNSUPPORTED", error.code)
    }

    // HTTP LAN/VPN URLs stay HTTP; credentialed URLs and non-web schemes are rejected.
    assertEquals("http://100.64.0.10:8080/studio", BrowserInput.pageUrl("http://100.64.0.10:8080/studio"))
    assertEquals("about:blank", BrowserInput.pageUrl("about:blank"))
    for (bad in listOf("javascript:alert(1)", "file:///etc/hosts", "https://user:pass@example.com/", "data:text/html,x")) {
      try {
        BrowserInput.pageUrl(bad)
        fail("Expected rejection for $bad")
      } catch (error: BrowserError) {
        assertEquals("ERR_INVALID_ARGUMENT", error.code)
      }
    }

    // Surrogate pair clamping never splits a UTF-16 pair.
    val emoji = "\uD83D\uDE80" // 2 UTF-16 units
    val (clamped, truncated) = clampSelection("abc$emoji", limit = 4)
    assertEquals("abc", clamped)
    assertTrue(truncated)
  }

  @Test
  fun childWindowInheritsOpenerProfileAndFindDesktopWork() {
    val backend = FakeBackend(multiProfileSupported = true)
    val engine = newEngine(backend)
    engine.setEnabled(true)

    val opener = engine.openTab("main", "work", "http://127.0.0.1:4000")
    val childWebView = (opener.webView as RecordingWebView).callbacks.onCreateChildWebView("targetBlank")
    assertNotNull(childWebView)
    assertEquals(opener.webViewProfileName, childWebView!!.profileName)
    assertTrue(childWebView.profileBound)

    var found: Pair<Int, Int>? = null
    opener.findInPage("hello") { active, total -> found = active to total }
    assertEquals(1 to 2, found)

    opener.setDesktopSite(true)
    assertTrue(opener.webView.desktopSite)
  }

  @Test
  fun childWindowOfADesktopTabStartsWithTheMobileSiteThatItsMenuShows() {
    val backend = FakeBackend(multiProfileSupported = true)
    val engine = newEngine(backend)
    engine.setEnabled(true)

    val opener = engine.openTab("main", "work", "http://127.0.0.1:4000", desktopSite = true)
    val child = (opener.webView as RecordingWebView).callbacks.onCreateChildWebView("targetBlank")!!
    assertTrue(opener.webView.desktopSite)
    assertFalse(child.desktopSite)

    // The first tap on the toggle must change the page.
    engine.tab(engine.openTabIds().last()).setDesktopSite(true)
    assertTrue(child.desktopSite)
  }

  @Test
  fun rejectsCorruptCatalogueAndEnforcesProfileAndTabCapsAndDisableTeardown() {
    val corruptDir = tempFolder.newFolder("corrupt-profiles")
    File(corruptDir, "profiles.json").writeText("{not-an-array", Charsets.UTF_8)
    val corruptCatalogue = BrowserProfileCatalogue(corruptDir)
    try {
      corruptCatalogue.load()
      fail("Expected corrupt catalogue rejection")
    } catch (error: BrowserError) {
      assertEquals("ERR_INVALID_ARGUMENT", error.code)
    }

    val backend = FakeBackend(multiProfileSupported = true)
    val engine = newEngine(backend)
    engine.setEnabled(true)

    // Idempotent openTab for same tabId + profileId returns the existing instance without reloading.
    val tab = engine.openTab("same-tab", "device", "http://localhost:3000")
    val reused = engine.openTab("same-tab", "device", "http://ignored.example")
    assertEquals(tab.instanceId, reused.instanceId)
    assertEquals("http://localhost:3000", reused.webView.url)

    // Profile cap (16).
    for (i in 1 until BrowserLimits.maxProfiles) {
      engine.ensureProfile("p-$i")
    }
    try {
      engine.ensureProfile("p-overflow")
      fail("Expected profile cap error")
    } catch (error: BrowserError) {
      assertEquals("ERR_INVALID_ARGUMENT", error.code)
    }

    // Disabling closes and destroys all live WebViews silently.
    val closedEvents = mutableListOf<Map<String, Any?>>()
    engine.emitter = { name, body -> if (name == "onTabClosed") closedEvents.add(body) }
    engine.setEnabled(false)
    assertTrue((tab.webView as RecordingWebView).destroyed)
    assertEquals(0, closedEvents.size)
  }

  @Test
  fun reportsOnlyTabsWithPlayingMedia() {
    val backend = FakeBackend(multiProfileSupported = true)
    val engine = newEngine(backend)
    engine.setEnabled(true)

    val idleTab = engine.openTab("idle-tab", "device", "https://example.com")
    val playingTab = engine.openTab("media-tab", "device", "https://video.example")
    (idleTab.webView as RecordingWebView).mediaPlaying = false
    (playingTab.webView as RecordingWebView).mediaPlaying = true

    var reported: List<String>? = null
    engine.activeMediaTabIds { ids -> reported = ids }
    assertEquals(listOf("media-tab"), reported)

    (playingTab.webView as RecordingWebView).mediaPlaying = false
    engine.activeMediaTabIds { ids -> reported = ids }
    assertEquals(emptyList<String>(), reported)

    engine.setEnabled(false)
    engine.activeMediaTabIds { ids -> reported = ids }
    assertEquals(emptyList<String>(), reported)
  }
}
