# DovoWebKitBrowser (iOS & Android)

Native multi-profile browser tabs:

- **iOS (17+)**: `WKWebView` with one persistent named `WKWebsiteDataStore` per profile
  (`WKWebsiteDataStore.nonPersistent()` for private tabs).
- **Android**: `android.webkit.WebView` with AndroidX WebKit `MULTI_PROFILE`
  (`WebViewFeature.MULTI_PROFILE`, `ProfileStore`, and `WebViewCompat.setProfile` called strictly
  before any navigation). When the device's Android System WebView does not support `MULTI_PROFILE`,
  `getStatus()` reports `browsingAvailable: false` and the JS screen falls back to the
  single-session `react-native-webview` for `device` tabs while refusing to open named-profile tabs
  in the shared session.

Browser extensions are not supported. `index.ts` is the typed contract.

The module defaults off. `setEnabled(false)` closes every tab, cancels native dialogs and releases
profile runtimes. Browser operations reject with `ERR_DISABLED` until enabled. Status remains
readable and reports saved profiles without opening their stores. On iOS the pod targets iOS 16.4
like ExpoModulesCore; browsing calls reject with `ERR_UNSUPPORTED` below iOS 17. On Android,
browsing calls reject with `ERR_UNSUPPORTED` when
`WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)` is false.

## Search and desktop mode

- On iOS foreground tabs, `showFindNavigator(tabId)` opens the system Find interface (hidden tabs
  reject).
- On Android, `findInPage(tabId, query)`, `stepFindInPage(tabId, direction)` and
  `clearFindInPage(tabId)` drive `WebView.findAllAsync` / `findNext` / `clearMatches` for the shared
  JS Find bar.
- Pass `desktopSite: true` to `openTab` to request desktop content on first load. Use
  `setDesktopSite(tabId, enabled)` for a live tab. Changing the mode reloads the page. Save form
  input before switching. All optional methods are feature-detected on the JS bridge so older native
  builds keep working cleanly.

## Profiles and tabs

- **iOS**: Each `profileId` maps to a stable UUID in
  `Application Support/DovoWebKitBrowser/profiles.json`. That UUID names its persistent website data
  store (cookies, localStorage, IndexedDB and cache).
- **Android**: Each `profileId` maps to a stable UUID and AndroidX WebKit profile name in
  `<filesDir>/DovoWebKitBrowser/profiles.json`. `'device'` maps to `Profile.DEFAULT_PROFILE_NAME`
  (`"Default"`), while every custom profile (including one named `"Default"`) maps to
  `"dovo-<uuid>"` in `ProfileStore`. Every new `WebView` calls `WebViewCompat.setProfile(...)` and
  verifies `WebViewCompat.getProfile(...)` before configuring its per-profile `CookieManager` or
  calling `loadUrl(...)`.
- **Private tabs**: Supported on iOS via `WKWebsiteDataStore.nonPersistent()`. AndroidX WebKit
  `MULTI_PROFILE` provides persistent profiles only, so Android reports
  `privateProfilesAvailable: false` and rejects `private-*` profile IDs with `ERR_UNSUPPORTED`.
- `target=_blank` and `window.open` use the opener's profile configuration (on Android, the child
  `WebView` binds the opener's profile before `WebViewTransport` handoff); OAuth popups keep
  `window.opener` and can close themselves through `window.close`.

Opening the same tab ID in the same profile returns the existing tab without navigation or another
creation event. Reuse in another profile rejects until closed. Reopening creates a new `instanceId`;
callers must match it when processing events. Native callbacks from closed instances are ignored.
Closing an unknown tab is a no-op. Up to 100 live tabs and 16 saved profiles are supported. When iOS
reclaims a tab's content process, it automatically reloads at most once. Detached, hidden or
backgrounded tabs defer that recovery until visible in the foreground. A second loss leaves a failed
page with a reload instruction, rather than repeatedly consuming memory. Explicit reload, address
navigation, back/forward or a new page link resets the budget; successful automatic reloads and
foreground transitions do not. Closed tab instances cannot recover.

Profile catalogues reject corruption, invalid IDs and duplicate identities; only missing files mean
empty state. Removal closes and destroys the profile's tabs first and then deletes its named store
(or clears its cookies/WebStorage for Android's `Default` profile or when WebKit still holds an iOS
store).

## Website certificates

In a device-local tab, open **Browser options → Site information**. The iOS module reads the loaded
main frame's `WKWebView.serverTrust` on demand. It shows the origin, certificate subjects, available
issuers, serial numbers and SHA-256 fingerprints. iOS 18 and later also report validity dates. The
sheet closes when navigation changes the page. HTTP pages have no TLS certificate. Older app builds,
Android WebView and the React Native WebView fallback show an availability message.

## Safety and limits

- Page web views have no script message handlers or app bridge. The module supplies no
  authentication credentials; the WebView handles authentication challenges normally.
- JS navigation accepts HTTP, HTTPS and `about:blank`, rejecting URLs containing credentials. HTTP
  stays supported for LAN and VPN connections and is never upgraded.
- Other external schemes and top-level `data:` navigation are blocked. `onExternalUrlBlocked` lets
  the app offer external opening where appropriate.
- Alert, confirm and text prompt dialogs on iOS are native, suppressed for detached background tabs
  and cancelled on opt-out.
- Selection reads the main frame, preserving exact text and focused text-field ranges while
  excluding password and other unsuitable inputs. Results are capped at 32000 UTF-16 units without
  splitting surrogate pairs, with a 3-second timeout.
- `websiteTabCaptureAvailable` is always `false`, with an explanatory reason: neither iOS WebKit nor
  Android WebView provides a public API for sharing arbitrary website tabs and their audio.
  Camera/microphone access still follows WebView and app/OS permission settings. There is no
  `getDisplayMedia` polyfill.

## Verification

- **Android JVM unit tests**: From `apps/mobile/android`, run
  `./gradlew :dovo-webkit-browser:testDebugUnitTest` to compile the Android module and verify
  multi-profile feature detection, profile-before-navigation ordering, catalogue persistence,
  profile removal ordering, URL safety, and child window profile inheritance.
- **iOS simulator harness**: On a Mac with Xcode, run
  `tests/run-simulator-harness.sh <booted-simulator-udid> [port]`. Use `PHASES="1 2 7"` to select
  phases. Phases 3–5 are plain-WKWebView latency diagnostics. On an iPhone simulator run
  `PHASES="4 9" tests/run-simulator-harness.sh <booted-simulator-udid>` to check desktop mode,
  returning to mobile mode, and opening and dismissing Find on the visible tab.
