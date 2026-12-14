# Shared-browser APIs

## Page visibility

Shared-browser tabs and thread previews report tab selection through `document.visibilityState`,
`document.hidden` and `visibilitychange`. Switching tabs or leaving Browser for another Studio
section marks the old page hidden. Window hiding/minimizing also marks its pages hidden; restoring
it makes only the selected page visible. Losing keyboard focus alone does not hide a visible tab.
Menus, tooltips and live preview underlays preserve the selected page's visibility. Media playback,
PiP and Keep awake can keep rendering/timers alive without falsely reporting a background tab as
visible.

A dedicated sandboxed preload supplies this behavior before website scripts in HTTP and HTTPS pages,
same-origin and cross-origin frames, including documents loaded while their tab is hidden. This is
independent of Document PiP support and permissions. Untracked native popups keep their native
lifecycle. Website scripts never receive Node.js or IPC access. Electron's native view visibility
does not reliably update the Page Visibility API, so Studio bridges the getters and emits synthetic,
deduplicated events. This does not change browser-internal lifecycle state or create trusted
Chromium events. Window events update immediately; a 250ms native-state check covers macOS
visibility/occlusion changes that emit no window event.

`pnpm test:browser-apis:native` checks visibility with real Electron, isolated temporary profiles,
plain HTTP, cross-origin frames, initial hidden loads, hidden reloads/frame creation, overlays and
window hiding/restoring while background throttling is disabled. It also runs the PiP checks below.

## Navigation history

Hold Back or Forward to show pages in that direction. Right-click the button or press `Alt+Down`
while it has focus to open the same menu. Select a page to jump to it. A normal click still moves
one page. The menu uses the current tab's native or remote history and shows up to 50 pages in each
direction. Studio rejects a selection if the history entry changed before the jump.

Run `pnpm test:history-ocr:browser` to check the menus and real Chromium history on the Studio
runtime.

## Website notifications

The website permissions popup always shows Notifications, even before the site requests access. Use
its setting to choose Ask every time, Allow or Block for that origin and browser profile.

Live shared-browser pages use the native `Notification` constructor and notification events. Website
approval is saved by origin and browser profile. Studio separates `requestPermission()` from
Electron's toast display check so an in-view alert can stay quiet without reporting permission as
denied. Both the Promise and legacy callback forms of `requestPermission()` remain available.

A page is in view when it is selected in its visible, unminimized, focused owning window. Focus in
the address bar still counts. New alerts from that page are suppressed. Other tabs and background
windows can notify. Clicking an alert keeps the website's click handler and selects the source tab
in the correct Studio window and profile. **Keep awake** retains a page and its timers in the
background; closing or settling the tab still ends its page activity. OS notification settings and
Do Not Disturb can also prevent delivery.

This covers page-created notifications while Studio runs. Electron 45 does not supply persistent
service-worker notifications. This change does not add Web Push subscriptions or app-closed push.

For a manual check, open <https://www.bennish.net/web-notifications.html> in a Studio Browser tab.
Select **Authorize** and approve the site. Enable **Keep awake** in the tab menu. Select **Show in
5s** and switch to another tab: an alert should appear. Click it to return to the source tab. Select
**Show** while that tab is in view: no new alert should appear. Repeat the delayed check with Studio
minimized. Website permission should remain granted throughout.

For a Linux integration check, use a graphical session with `dbus-run-session`, `dbus-send` and
`/usr/bin/python3` with `dbus` and `gi` (PyGObject):

```sh
pnpm exec playwright install chromium
node scripts/check-browser-notifications-native.mjs
pnpm exec vp test apps/desktop/electron/browser.test.ts apps/desktop/electron/browser-media.test.ts
pnpm --filter @dovo/desktop typecheck
```

The native fixture uses the production media preload and permission handlers in real Electron. An
isolated D-Bus notification service records background delivery and confirms in-view suppression. It
also checks unchanged permission, native instances, trusted clicks and the website's click handler.
Only the fixture disables the local Chromium sandbox. Unit tests cover owning-window focus,
minimization, visibility, tab selection and source-tab routing. These checks do not prove macOS,
Windows or a real Wayland compositor's notification delivery.

## Picture-in-picture

Studio supplies Document Picture-in-Picture in shared-browser website tabs. Electron's broken native
Document PiP feature remains disabled; a session preload supplies `requestWindow()`, `window`,
`enter`/`onenter`, and the Document PiP event and interface constructors. The returned object is a
real same-origin window, so websites can move their existing DOM, video elements and live streams
into it. The native window is resizable and always on top. Closing it delivers the website's normal
`pagehide` cleanup. Navigation, tab closure and browser shutdown close the window. An open PiP
protects its owning tab from suspension and background throttling. The adopted PiP page also has
background throttling disabled directly; Electron's pending popup does not reliably inherit that
setting from window creation options.

The compact PiP header sits above website content in a separate native view and displays the source
hostname, including subdomains. Its Back to tab and Close buttons never cover the site's controls;
requested sizes describe the website viewport, with the header added above it. Back to tab (also
available in the context menu) focuses the owner and closes the popup. Websites can suppress this
item with `disallowReturnToOpener`. Window sizes are clamped to useful desktop bounds.
`preferInitialWindowPlacement` is accepted as an advisory option; Studio currently uses the initial
placement on every request. Secure contexts, main-frame ownership and user activation are required.
Short-lived, single-use native tickets prevent ordinary website popups from acquiring always-on-top
privileges. PiP windows cannot navigate or create nested PiP windows.

For automatic call PiP, open the tab's **Website permissions and site data** controls and set
**Automatic call PiP** to **Allow**. Studio invokes a website's registered Media Session
`enterpictureinpicture` action when switching browser tabs, leaving Browser for another Studio
section, or hiding/minimizing the Studio window. The website supplies the floating call interface;
async action handlers retain automatic-PiP eligibility while they prepare it. Tabs receive Studio's
visibility changes even while media throttling is disabled or another preview watches their frames.
Menus, tooltips and URL/viewport reconfiguration do not count as leaving a page. Repeated hidden
reports do not reopen a dismissed PiP until the page is visited and left again. Automatic entry is
blocked by default and does not capture or reconstruct a call interface for websites without this
action handler.

Clipboard read/write, speaker selection, screen wake locks and persistent storage use Chromium's
native APIs. Their permissions are configurable by website and browser profile. Clipboard writes and
screen wake locks default to Allow, while reads, speaker selection and persistent storage ask.
Prompts offer Allow once, Always allow and Block. Navigating away invalidates an unanswered prompt;
repeated requests share one prompt per tab. Private-profile settings remain in memory. Chromium
still enforces the API's own secure-context, activation, focus and device constraints. Thread-side
agent previews retain their separate denied-permission policy.

The compatibility layer cannot create trusted browser events or reproduce every browser-internal
guarantee. Its `enter` and Studio visibility events are synthetic. Authenticated Teams calls still
need a manual check against the released desktop build.

Verification: `pnpm test:browser-apis:native` runs real Electron with isolated temporary data and a
local media fixture. It checks actual DOM/stream transfer, activation, events, always-on-top,
close/restore, navigation, automatic-entry consent and native common API grants. The native
page-tools fixture also checks incoming WebRTC video pixels across repeated PiP opens and while the
main window is hidden, plus throttling on the actual adopted PiP page. It opens temporary desktop
windows and requires an installed Electron binary and a desktop session. Browser UI coverage is in
`scripts/check-shared-browser-browser.mjs`.

## Address-bar search

In the desktop and web address bars, use the arrow keys to select a suggestion and Enter to open it.
While an input method is composing text, these keys and Escape stay available to that input method.

Each browser profile has a **Default search engine** in Settings → Browser. Choose Google (the
default), DuckDuckGo, Kagi, or a custom HTTP/HTTPS URL containing `%s`. Search terms are URL-encoded
before replacing each `%s`, including in path-based search URLs. Templates without a placeholder,
credential-bearing URLs and non-web schemes are rejected. Kagi uses the profile's existing website
login.

Desktop local/remote tabs and mobile local/remote tabs use the selected profile's engine. On mobile,
Browser options also lets you save the search engine for that tab's profile. Private tabs use the
default profile's engine. Explicit addresses keep their existing navigation behavior, including HTTP
LAN/VPN addresses; only search terms go to the search provider.

## Tab order

**Order tabs by activity** in Browser settings or Browser options is on by default. Navigating a
normal tab updates its activity; selecting it or changing its title keeps the current order. Turn it
off to keep a manual order and drag rows within their Active, Snoozed or Settled group. Pinned tabs
always keep manual order and can be dragged independently of this preference. Alt+arrow keys reorder
a focused draggable tab. Manual order is saved across restarts and retained while activity sorting
is enabled.

## Website permissions and devices

Shared-browser website tabs also support location (precise and approximate), File System Access,
local fonts, MIDI/SysEx, pointer lock, keyboard lock, display/window management and Idle Detection.
The website controls save Allow/Block by origin and profile. Allow once lasts for the current
document; navigation, tab closure, permission reset and browser shutdown revoke it. Native file
pickers still choose which files a site can access. File permission prompts include the path and
access mode when Electron supplies them. Local font enumeration has an explicit Studio prompt
because Electron otherwise checks synchronously and silently returns an empty list.

Idle Detection reports Ask as `prompt`, instead of Electron's boolean permission check incorrectly
reporting it as `denied`. This lets Teams offer its presence setting before requesting access.
PermissionStatus objects retain their native interface and receive change events when approval or
site controls change. Studio's bridged Idle Detection permission events are synthetic; native
IdleDetector still enforces permission and secure-context/Permissions Policy restrictions.

USB, HID, serial and Bluetooth use native chooser windows, with scan/hotplug updates and explicit
cancellation. Allow permits opening the chooser; it never grants every device. Only the selected
device is authorized. USB/HID/serial devices with stable serial numbers may be remembered for the
origin in that profile. Revocation/forget and website permission changes clear those approvals.
Bluetooth pairing supports confirmation, displayed PIN confirmation and PIN entry. macOS also
requires its own Location/Bluetooth consent; Studio packaging declares the usage descriptions.

Background Sync, Periodic Background Sync and Background Fetch are unavailable: Electron has no
BackgroundSyncController or BackgroundFetchDelegate. Its exposed Background Fetch object can accept
a registration without starting any network request. Studio removes these nonfunctional registration
properties in page and service-worker contexts so feature detection is accurate. There is no
JavaScript replacement for service-worker scheduling or a custom Electron fork.

`pnpm test:browser-permissions:native` checks real Electron font enumeration, MIDI access, display
access, pointer/keyboard locks, location permission with DevTools-supplied coordinates, profile
isolation, and device-chooser rendering/selection. `pnpm test:browser-idle:native` checks
IdleDetector startup and document grants. Hardware communication, real location acquisition, OS
consent prompts, and physical Bluetooth pairing require device checks; automated permission tests do
not prove them.

## Extension browser APIs

Desktop extensions can request `history`, `downloads`, `downloads.open` and `identity`. Calls and
events use the current permission grants and the extension's browser profile. Removing a permission
revokes subsequent calls and event delivery. Private profiles do not run extensions.

Extensions can create and rename tab groups, move regular tabs in the same window and request
discard of inactive tabs. Active forms, calls and other protected pages stay open. Dovo maps
unsupported group colors to blue. An extension side panel opens in an extension tab. Type
`!keyword text` into a regular desktop address bar and confirm the extension name before sending the
query. Suggestions are not streamed as you type.

History records HTTP/HTTPS visits and titles from native shared-browser tabs, with per-profile
persistent storage. It supports search, visits, adding/removing URLs, time-range/all deletion and
visit events. Extension/OAuth pages and thread previews are excluded. This store is separate from
the renderer's recent-page library. **History → Clear history** clears both stores on this desktop.

Downloads use Electron's real DownloadItems and per-profile persistent records. Supported methods:
`download`, `search`, `pause`, `resume`, `cancel`, `erase`, `removeFile`, `show`, `open`,
`getFileIcon`, and `showDefaultFolder`, plus created/changed/erased events. `search` compares
`startedAfter`, `startedBefore`, `endedAfter` and `endedBefore` as instants, so any ISO 8601 time
zone offset works, and rejects an unparsable date. Downloads support headers, relative filenames,
conflict handling and native Save As. Filenames cannot escape Downloads, including via existing
symlinks. Opening a file requires `downloads.open` and a native confirmation. IDs are not reused
after erasing records. A regular interrupted download can resume after a restart if the partial file
still matches the saved identity, size and location and the server supplied a validator. Reopening
the app does not restart a transfer. See [desktop policy](browser-policy.md). POST/body requests,
filename-determination callbacks, danger-review APIs and Chrome shelf UI controls are not
implemented or advertised as methods. Unsupported download options reject rather than silently
changing the request. Electron does not provide Chrome's Safe Browsing download scanner. Studio
labels unscanned downloads `unverified` and marks selected executable types as `file`. For flagged
files use **Show in folder** to inspect them. Direct open is blocked. Opening or removing a file
requires matching the saved file metadata. If the original cannot be verified, you can still erase
the history entry. An optional local scan uses ClamAV or Microsoft Defender. A verified clean result
applies only to the same file identity. A scan that detects a threat sets `danger` to `content`.
Both Studio and extension open requests wait for a pending scan and respect the desktop's
required-scan setting. Extensions cannot change this setting. Closing the last tab of a private
profile cancels its running downloads, as Chrome does when the last incognito window closes. Nothing
could pause or cancel them after that.

The desktop keeps history, download records and site zoom in one JSON file per profile under the app
data folder, in `browser-history`, `browser-downloads` and `browser-zoom`. If a file is damaged,
Studio copies it unchanged to `<profile>.json.damaged-<time>` in the same folder. It then keeps the
visits, records or site zoom levels that are still valid and saves them in place of the damaged
file. If no part is valid, the store starts empty. A file that cannot be read, for example because
of its permissions, stays untouched, and the feature reports an error. **Clear history** also
deletes damaged history copies. Website and device permissions do not recover this way. A damaged
permissions file denies every request until you repair or remove it.

History writes each visit and title change as one line in `<profile>.json.journal` next to the
profile's JSON file, so a navigation does not rewrite the whole history. After 1,000 journal lines,
and when the profile loads, Studio folds the journal into the JSON file and deletes it. A line cut
off by a crash is skipped, and the next visit starts on a new line, even while compaction keeps
failing. Removing a page or a time range, and **Clear history**, rewrite the JSON file and delete
the journal at once, so removed visits do not stay on disk. Private profiles write neither file.
Older desktop versions read only the JSON file, so after a downgrade they do not show visits that
were still in the journal.

Identity supports generic redirect OAuth through `launchWebAuthFlow` and synchronous
`getRedirectURL`. Auth windows use the requesting profile's session, with isolated sandboxed
content; only that extension's HTTPS `chromiumapp.org` redirect completes its flow. Interactive and
hidden flows support cancellation, timeout and extension unload. HTTPS and loopback HTTP
authorization endpoints are accepted. Google account integration, `getAuthToken` and browser
account/profile identity are excluded. This OAuth endpoint policy does not change LAN/VPN runtime
HTTP support.

Tab capture supports `tabs.captureVisibleTab` (both `chrome.tabs.captureVisibleTab` and
`browser.tabs.captureVisibleTab` with Promise and callback semantics, PNG and JPEG formats) so
extensions such as the 1Password QR (OTP) scanner can read on-page QR codes. Capture is restricted
to `http:` and `https:` web pages and requires either `activeTab` or a granted host origin covering
the active tab.

Additional bridged extension APIs in `apps/desktop/electron/browser-extension-browser-apis.ts`:

- `idle`: `queryState`, `setDetectionInterval` (minimum 15s), and `onStateChanged` backed by
  Electron's `powerMonitor` idle state and screen lock/unlock events.
- `topSites`: `get` backed by the profile's local browser history ordered by visit count and
  recency.
- `browsingData`: `settings`, `remove`, `removeCache`, `removeCookies`, `removeHistory`, and
  `removeLocalStorage` scoped to the profile's Electron session and local history (with optional
  `http:`/`https:` origin filtering).
- `sessions`: `MAX_SESSION_RESULTS` (25), `getRecentlyClosed`, `restore`, and `onChanged` tracking
  closed web tabs in profile memory.
- `tabs`: `getZoom`, `setZoom` (`0` to reset or `0.25–5.0`), `getZoomSettings`, `setZoomSettings`,
  `duplicate` (web tabs only), and `detectLanguage`.
- `alarms`: `create`, `get`, `getAll`, `clear`, `clearAll`, and `onAlarm` scoped per extension and
  cleaned up on unload/dispose.
- `contextMenus`: `update` mutating live menu items in place.
- `action` / `browserAction`: `enable`, `disable`, `isEnabled`, `setBadgeTextColor`, and
  `getBadgeTextColor` tracking per-extension global and per-tab state.
- `bookmarks`: `get`, `getChildren`, `getRecent`, `getTree`, `getSubTree`, `search`, `create`,
  `update`, `move`, `remove`, `removeTree`, and change events persisted per non-private profile
  (restricted to `http:`/`https:` URLs).
- `fontSettings`: `getFontList`, `getFont`/`setFont`/`clearFont`, and default/minimum font-size
  getters and setters.
- `search`: `query` opening search results in the current or a new tab.
- `system`: `system.memory.getInfo`, `system.cpu.getInfo`, `system.display.getInfo`, and
  `system.storage.getInfo` backed by Node `os`/`fs` and Electron `screen`.
- `management`: `getSelf` (no extra permission required) plus `getAll`, `get`, and
  `getPermissionWarningsById` scoped to the profile's loaded extensions.
- `power`: `requestKeepAwake` and `releaseKeepAwake` backed by Electron's `powerSaveBlocker` and
  automatically released on unload/dispose.
- `readingList`: `addEntry`, `removeEntry`, `updateEntry`, `query`, and change events for
  `http:`/`https:` URLs in profile memory.
- `runtime`: `getPlatformInfo` fallback returning `{ os, arch, nacl_arch }`.
- `storage.session`: in-memory MV3 session storage (`get`, `set`, `remove`, `clear`,
  `getBytesInUse`, `setAccessLevel`, `onChanged`, 10 MB quota) cleared on unload/dispose.

`pnpm test:browser-extensions:native` verifies the production extension adapter in real MV3 page and
service-worker contexts, including a local OAuth redirect, history, a real file download, events,
permission removal, callback `runtime.lastError` and Promise rejection. It does not prove live
third-party OAuth providers or every Chrome API.
