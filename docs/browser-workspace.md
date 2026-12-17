# Browser workspace

Enable **Browser workspace** in **Settings → General → Experimental** (off by default), then open
**Browser** in the activity bar to browse independently of a thread. The vertical recent-tab list
puts the most recently visited tab first. Add a tab on this computer or a paired runtime, enter an
address or search terms, and choose a browser profile in **Browser options** for a separate session.
Tabs retain their computer and profile when you switch the active runtime. New blank tabs focus the
starter address input in Browser and Unified. This also applies when a profile or private tab opens
from the new-tab menu.

On desktop and web, use the sidebar to switch Browser tabs. Use the plus button next to Bookmarks to
open a tab. Use the chevron for profile and private tab options. Back and Forward sit next to the
address field in the workspace header. A pinned tab also shows its Home button before Back. Pages
fill the preview pane. In the desktop app, choose **Browser options → Open DevTools** on a local
page to open the inspector below it. Close it with the inspector's close button. The **Workspace
tools** button at the right of the navigation bar also opens the tab's side thread or DevTools for a
local page.

The **Snoozed** and **Settled** tab sections use the thread section headers, counts and disclosure
controls. Empty sections stay hidden. Collapsed sections stay below open sections in the sidebar. On
mobile, the tab category picker hides **Snoozed** when no tabs are snoozed.

The iOS Browser has no top header. Device-local tabs on mobile use one solid navigation row. The
address shows the host until you edit it, then shows the full URL. Back and Forward hide during
editing to give the field more space. On narrow phones, **Forward** is in **Browser options** when
the next page is available. Go and Tabs keep their positions when focus changes. Use **Browser
options → Page actions** for sharing and page commands, or choose **Bookmarks** or **History** in
Browser options.

Run `node scripts/check-mobile-browser-navigation-browser.mjs` and
`node scripts/check-mobile-shared-browser-browser.mjs` after installing Playwright Chromium. These
checks cover layout and browser state through native adapters. A separate iOS simulator check
verified the previous navigation control, keyboard avoidance and URL submission. The current solid
navigation row has browser adapter coverage.

Choose **Browser options → Tab & page actions → Snooze tab → Choose date and time…** to set a custom
wake time on desktop/web. The tab context menu and the unified sidebar's Snooze menu have the same
option. On mobile, choose **Browser options → Choose date and time…**. The picker uses the device's
local time zone. Past times are rejected. Cancel keeps the page and tab state. A snoozed tab returns
to the active list when its wake time arrives.

Pinned tabs show a compact profile badge. Choose its emoji in **Settings → Browser → Local browser
profiles** or **Remote browser profiles**; profiles without an emoji show initials. Pinning saves
the current URL as the tab's home. Use the home button to return there. At narrow desktop widths,
find it in **Browser options**. Right-click the pin to edit its home URL. The pinned grid adapts to
the sidebar width.

**Thread for this tab** links only to threads on the tab's computer. New threads default to **No
Project**. You can select a project before you create the thread. On desktop, choose **Use
{computer}** if that computer is not active before editing or creating its thread. The tab keeps its
computer and profile. Restored links to another computer require choosing a matching thread. Closing
the panel keeps the thread linked. When you return to the tab, choose **Thread for this tab** to
show it again. Device-local mobile tabs have no computer-owned thread panel; use a paired-computer
tab for agent customization. Copying a page or selection to another computer's draft remains
available.

Shared Browser sessions are separate from the thread's right-side preview. Profile names can be
reused across both surfaces, but their login cookies are isolated; signing in on one does not sign
you in on the other.

Use **Browser options** to find the computer and profile for a workspace tab. Thread previews
identify their separate session. In a remote browser, **Local address on [computer]** appears next
to navigation for a loopback address. That address refers to the named computer.

In **Customize workspace rows**, show **Browser profile** to display the profile’s saved icon
alongside its name. **Icon only** shows the same icon by itself. Each remote tab uses the profile
from its own computer.

When Browser workspace is off, **Open in Dovo** uses a standalone preview window. In that window,
links with `target="_blank"` and `window.open` open child previews directly. They do not ask you to
choose where to open the link again. Child previews keep the preview session, form submissions and
normal opener behavior. This also works for nested links and pages opened blank before navigation.
Child previews close with their opener. They remain sandboxed and accept HTTP and HTTPS pages.

Verify this flow with `pnpm exec playwright install chromium`, then
`pnpm test:detached-browser-links:native`. The check uses real Electron windows with temporary
profiles. It covers new-window links, nested and delayed navigation, cookies, an opener callback,
POST forms, unsafe URL rejection and window cleanup. It has passed on Linux; macOS and Windows still
need native verification.

With **Studio Tools → Browsers** enabled on a tab's computer, agents can list and operate live
workspace tabs through `studio_browsers` (remote tabs and desktop-local tabs alike; private tabs are
always excluded). A bot badge marks tabs agents can reach, and lights up on desktop tabs while an
agent is connected to one. Right-click a tab and choose **Copy Studio ID (for agents)** to copy its
unified reference (`studio:<computer>:browser:<id>`); paste it into any thread to point an agent at
that exact tab. Threads have the matching **Copy → Studio ID (for agents)**. Desktop tabs are
reachable only while open in the desktop Browser workspace, over the same page-scoped CDP host used
for thread previews; CSS and `text=` selectors are supported there, and no console logs are
captured.

The address bar searches Google for words, uses HTTPS for bare public domains and HTTP for local
addresses such as `localhost:3000`. Explicit HTTP addresses stay HTTP. Local tabs reach services on
the desktop computer; paired-runtime tabs resolve localhost against that runtime's host. HTTP over
LAN and VPN remains supported. Pairing codes and device tokens remain required; no account or
external login is required.

Use the star or Ctrl/Cmd+D to bookmark a page. **Bookmarks and history** searches bookmarks, recent
visits and recently closed tabs by page, computer or profile. Opening a saved page retains its
source computer and profile. The library also removes bookmarks, clears history and reopens the last
closed tab.

In **History**, choose the last hour, day, 7 days, 4 weeks or all time before selecting **Clear
history**. Visits without a timestamp stay until you clear all time. Desktop also clears the
matching visit records that extensions can read in every local Browser profile, including inactive
profiles. Bookmarks, recently closed tabs and browser data on paired computers stay available.

In the Browser workspace, Ctrl/Cmd+L focuses the address bar, Ctrl/Cmd+T opens a tab with the
current tab's computer and profile, Ctrl/Cmd+W closes it, Ctrl/Cmd+Shift+T reopens the last closed
tab and Ctrl/Cmd+R reloads. **Open link in new tab**, **Open image in new tab** and **Search
selection in new tab** open regular tabs even when other links open as previews. Ctrl/Cmd-click
opens a regular tab in the background. Links use their configured profile or the source profile.

Desktop pages become visible when their DOM is ready, while images and other resources can continue
loading. Tooltips appear above the page and return keyboard focus after dismissal, unless you click
or type in Studio in the meantime. Menus and dialogs take focus normally.

Desktop Browser formats JSON responses after they load. You can close the tab while formatting is in
progress.

Select page text and open **Browser options → Copy selection** to copy the literal selection, or
**Add selection to thread…** to append a quotation, page title and URL to an existing thread draft.
**Add page to thread…** appends the title and URL without requiring a selection. The destination can
be on another connected computer. Existing draft text is retained, conflicts are reported, and the
thread opens for you to review and send the draft. Empty selections produce feedback.

On desktop, use the tab-list **+** menu → **New browser window** for another window with its own
tabs, or **Detach browser** to move the current workspace, including pinned and sleeping tabs, to a
separate window. Native pages keep their document, navigation history, sign-in and live media.
Closing an extra Browser workspace window returns its remaining tabs to the main window, preserving
pinning, profiles, order and selection. If the main window has reached its 100-tab limit, the extra
window stays open and reports the problem. These actions require the desktop window bridge. Browser
opened from a pop-out thread uses a separate session identity and does not overwrite the main
window's tabs.

Detach a pinned tab with **Detach to new window** in its context menu. Its icon stays in the
original slot. Click the icon to focus the detached window. You can still reorder the pinned icons.
Closing the detached window returns the live page to that slot. Reloading a window keeps the link to
the detached page. Moving a tab to an existing window still removes it from the source list. The
Browser section icon shows a dot for unread page badges or pending sharing requests. This includes
badges from detached pinned pages. The dot clears when the website clears its badge or the sharing
request is resolved.

Tabs, active tab, recent order, computer, profile and recently closed tabs are isolated per window.
Main-window tabs persist in localStorage. Extra windows use sessionStorage for reloads. On window
close, app quit or update installation, their remaining tabs return to the main window and wait for
its save acknowledgment before shutdown. They reopen in the main window on the next launch, rather
than recreating detached windows. Private tabs remain session-only. Bookmarks and visit history use
a shared localStorage library across windows. Inactive restored remote tabs are not launched until
selected. Remote sessions depend on the owning computer being available and paired. Each remote
runtime currently allows eight concurrent browser sessions; saved inactive tabs do not reserve those
sessions.

Failed remote navigation retains the session and attempted address so **Reload page** can retry it.
When the connection drops, the viewer retries on its own and shows **Reconnect** if it needs help.
While Studio runs, it remembers the last host session for each open Browser tab, including when the
viewer closes during a tab switch or network outage. It shows a notice if reconnecting opens a fresh
session, with the previous close reason when the host recorded it. Runtime diagnostics keep the last
32 non-private session endings across restarts, using only the tab key, time, and reason. Unsaved
changes inside the previous page may be missing. Mobile previews wait for the paired computer to
reconnect before requesting a new ticket. A stalled frame stream can reconnect automatically. After
a policy close, switching back to the preview keeps it disconnected until you select **Reconnect**.
When the host confirms the session ended, choose **Open URL in a new session** to open the saved
address, or **Open a new session** for a blank tab. These notices leave the streamed page at the
same size. Reconnecting viewers receive any outstanding JavaScript dialog; disconnecting clears the
viewer's old dialog. Agent inspection does not expire a session while a human viewer is attached.
Private desktop preview profiles use memory-only storage, and self-closing pages release their
native tab entries.

## Search and organize tabs

Type `@tabs`, `@bookmarks` or `@history` followed by a space and a search term in the address bar.
Use the arrow keys to select a result. Private tabs leave out bookmarks and history. In **Browser
options → Organize tabs**, select tabs, enter a group name and pick a color. Collapse the group in
the Browser sidebar or select **Ungroup** to undo it. **Select duplicates** lets you inspect
repeated pages before deciding what to keep. Unified workspace rows have a separate layout.

On desktop, **Browser options → Browser task manager** lists running local tabs in this window. Two
tabs with the same PID share a renderer, so count its memory once. Select a row to return to that
page. You can settle eligible inactive tabs. The check protects pinned tabs, active media and
detected unsaved inputs. Private tabs stay out of this list.

### Compare two live pages

In the desktop Browser workspace, open two regular web tabs in the same profile. Select the first,
choose **Browser options → Split view** and select the second. Both pages accept clicks. The toolbar
controls the right tab. **Swap sides** changes which tab the toolbar controls. **Exit split** keeps
both tabs open. Switching to another tab also ends the split.

### Search a page on a paired computer

Use **Find on page** or Ctrl/Cmd+F on desktop and web. On a phone, choose **Page actions → Find in
page**. Type a word and use the arrows to wrap through matches. The computer that owns the live tab
receives the search terms. Closing Find clears the highlight. Older computers without
`browserFindSupported` keep their existing navigation controls.

Remote search matches literal text within individual text nodes in the main document. It omits form
controls, editable regions and hidden content. It stops after 500 matches, 20,000 text nodes or two
million characters. A plus sign means results may be incomplete. Local Electron tabs also support
regular expressions and searching frames.

### Organize tabs on a phone

In **Tabs → Organize tabs**, select regular tabs and choose a name and color. Collapse or expand a
group from the tabs list. **Ungroup** keeps the tabs and offers **Undo ungroup**. Pinned and private
tabs stay separate. **Bookmarks** lets you filter and move links by folder or save open tabs. In
**History**, choose the time range before clearing visits. The phone retains up to 100 bookmarks and
200 visits.

## Transfer bookmarks and tabs

Open **Bookmarks → Manage bookmarks** on desktop or web. Check the destination profile first.

- **Import HTML** previews a Netscape bookmark file of up to 5 MB and 2,000 links. **Export HTML**
  creates a plaintext file containing full web addresses, titles and folder paths. Keep it private.
- **Save open tabs** previews links from this computer and profile. Save them to a folder, search by
  folder name or use **Move** to change a bookmark's folder. Clear the folder field to return to the
  root.
- **Open as tabs** adds the reviewed web links in the background. The active page stays selected.
  Existing tabs with the same address, computer and profile stay in place. If the set would exceed
  100 tabs, the window stays unchanged. **Save bookmarks** skips existing bookmarks.

The local library holds up to 2,000 bookmarks and 2,000 recent visits across profiles, subject to
client storage space. Export bookmarks before downgrading an app with a library above the older 100
bookmark or 200 visit limits. Older clients can reject the larger library.

### Move links between paired computers

1. On the first desktop or web client, open **Manage bookmarks** in a regular profile. Check the
   computer named under **Encrypted transfer**. Enter a separate passphrase of at least 12
   characters. Choose **Check transfer**, then send bookmarks or tabs.
2. On the other client, connect to the same runtime. Choose the receiving profile, check the
   transfer with the same passphrase and select **Review for import**. Check the domains, especially
   for localhost and LAN links. They resolve on the receiving computer.
3. Choose **Open as tabs** or **Save bookmarks**. **Lock** clears the decrypted preview. **Remove
   transfer** deletes the runtime copy. Previously imported tabs and bookmarks stay put.

On mobile, open a regular device tab and choose **Bookmarks → Encrypted transfer**. Check the
computer name and enter the same separate passphrase. Search the received links and choose one to
open in the phone's current profile. If the slot is empty, **Send current page** shares the current
link. To use the slot again, remove the old copy or choose another passphrase. Leaving the browser
or putting the app in the background closes the transfer.

Each passphrase identifies one encrypted copy per runtime. A copy expires after seven days. The
runtime accepts 32 copies, each up to about 2 MB. Refresh before replacing a changed copy. The
clients derive a key locally with scrypt and encrypt with secretbox. The runtime sees a vault
identifier, size, version and expiry. Use a strong random passphrase and keep it outside Dovo. Full
HTTP and HTTPS links can include sensitive query parameters. Private tabs, temporary previews,
embedded URL credentials, cookies, passwords, browsing history and live form state are excluded.
This is a manual transfer. Older runtimes without `browserTransferSupported` keep HTML import and
export.

### Move a browser library into a regular profile

Open **Bookmarks → Manage bookmarks** in the destination profile. Choose **Import Chrome / Dovo**
for exported HTML, Chrome bookmarks, history JSON or CSV, tabs JSON, or a Dovo backup. Review the
domains and counts before importing. A Dovo backup contains readable URLs and titles. Keep it
somewhere private. It can restore grouped and pinned tabs. Login data, cookies, extension storage,
form entries and navigation stacks stay out of the backup.

On desktop, close Chrome first so recent visits reach disk. **Choose Chrome History or Session
files** opens a native picker. Select the profile’s `History` or unencrypted `Session_*` and
`Tabs_*` files. Only the files you select are read. Check the preview and choose **Import
selected**. Encrypted session files, unflushed database journals and password databases are
unsupported. Keep review and tab count limits in mind before closing your original profile.

If Chrome can still open the tabs, use **Save Chrome tab export helper** on desktop. Choose a
destination. In Chrome, open `chrome://extensions`, enable **Developer mode** and choose **Load
unpacked**. Select the new **Dovo Chrome Tab Export** folder. Open its toolbar action, uncheck tabs
you want to keep private, and choose **Export JSON**. Import the file in Dovo with **Import Chrome /
Dovo** and review the preview before selecting **Import selected**. The
[helper](../tools/chrome-tab-export/README.md) reads open tabs and named groups through Chrome, even
when the session file is encrypted. It skips incognito tabs and strips queries and fragments by
default. Page titles and URL paths can still contain private information. Remove the helper in
Chrome, restore your previous Developer mode setting and delete the export when done.

After building the desktop app and installing Playwright Chromium, run
`node scripts/check-shared-browser-browser.mjs --chrome-export`. The test exports selected tabs from
a temporary Chrome for Testing profile and imports the download into Dovo. It checks the pinned URL,
group name and color.

### Keep bookmarks and named groups in sync on desktop, web and mobile

1. On each client, choose the intended regular profile and connect to the same paired computer. Open
   **Bookmarks → Encrypted bookmark sync**. Confirm the computer name before continuing.
2. Enter the same strong, separate passphrase on both clients and select **Start bookmark sync**.
   Each passphrase identifies one shared library on that computer. Use a different passphrase for
   every set of profiles you want to keep separate.
3. Add a bookmark or change its folder. Choose **Sync now** on the first client and then on the
   second, or wait for the next checks. An open Browser pane checks every 15 seconds.
4. If both copies changed, choose **Keep local** or **Use synced** for each conflicting URL.
   **Deleted bookmarks** lets you restore a link locally. Sync again to share the restoration.

The first check merges bookmarks. Later checks propagate edits and deletions. Temporary disconnects
leave local changes on the client. A changed computer or profile, closing the Browser pane or
leaving Browser on a phone locks the session. To resume on this device when the profile becomes
active again, select **Resume automatically in this browser** or **Remember key on this device**
before starting. The phone uses secure device storage. Desktop and web use a non-exportable wrapping
key in the Studio origin’s IndexedDB where Web Crypto is available. Use this only on a trusted
device. Code running in that origin can use the key. Dovo saves a derived key, never the passphrase.
**Stop sync** forgets this device’s key. **Remove synced copy** deletes the encrypted copy on the
computer and leaves both local libraries intact. Other running clients stop when they see the copy
disappear. A fresh session can start a new copy.

Sync uses a separate encryption key from manual transfer. The same seven-day storage limit applies,
with renewal during active sync. The encrypted copy includes up to 2,000 deleted links for recovery.
The client checks version and expiry before downloading changed data. Older runtimes without
`browserBookmarkSyncSupported` keep local bookmarks and any supported manual transfer options.
Phones sync the selected local profile while Browser is active. A phone holds up to 100 bookmarks.
Free space before retrying an oversized merge.

For groups, choose **Encrypted tab group sync** separately. Give both clients the same passphrase.
Groups use a distinct encryption key. Each eligible URL carries a group name and color. A new URL
can add a background tab, and navigation in that group shares the full new URL. Ungrouping keeps the
page open. Pins, temporary previews and private profiles are excluded. The same URL cannot represent
different groups in one copy. Keep sensitive URLs out of shared groups. **Stop group sync** and
**Remove synced groups** control the local key and paired copy.

### Share pinned tabs across devices and profiles

1. Open a regular tab in each profile you want to use. Pin a page, then browse somewhere else in
   that tab. Open **Bookmarks → Share pinned tabs**. On a phone you can also use **Tabs**.
2. To share in one window, choose **Share between profiles here**. To share across devices, select
   the same paired computer on each device, enter the same separate passphrase of 12 to 512
   characters and choose **Sync pinned tabs**. Use a strong random passphrase. A different
   passphrase creates an independent set. Older runtimes without `browserPinnedTabsSyncSupported`
   still support sharing between profiles in the current window.
3. The starting profile joins first. Choose **Add** beside another profile to merge its pins. The
   receiving profile gets the saved home address. An existing matching tab can become pinned.
   Otherwise a new tab appears without taking focus. Opening it uses that profile’s own sign-in.
4. Choose **Update pins now** or wait for the next 15-second check. Unpin on either device and check
   that the other page stays open. Pin it again to share it again. **Leave** disconnects one profile
   and keeps its local pins. **Stop sharing pins** disconnects this client. **Remove shared pins**
   deletes the encrypted copy. Other clients stop when they see it disappear.

Only HTTP and HTTPS home addresses are shared. Check query strings and fragments for sensitive
information first. A localhost address refers to the receiving browser’s computer. Page titles,
cookies, thread links, groups, private tabs, temporary previews and addresses with embedded
credentials stay out of the shared set. The 100-tab limit still applies. If a merge would exceed it,
close some tabs or leave a profile and try again.

The paired computer stores an encrypted copy for seven days, renewed during active sync. It uses a
separate key from bookmarks and manual transfers. The copy includes hashes of up to 200 recent
unpins so rejoining with an older tab list does not immediately restore them. While sharing is
active, local changes survive temporary disconnections. Switching the active computer, closing the
Browser pane, leaving Browser on mobile or backgrounding the phone locks sharing. Rejoin to resume.
Local pins remain saved.

## Read and investigate a local page

To trace an issue, first choose **Browser options → Track page errors** in a regular desktop tab.
Repeat the failing action. Studio groups errors by elapsed second and keeps the latest 20 seconds
that had errors in memory. Loading a new document or choosing **Stop and clear error timeline**
discards the timeline. No agent starts automatically.

Open **Browser options → Tab & page actions**.

- **Reader mode** extracts up to 100,000 characters from article blocks. It skips common form,
  navigation, editable and hidden elements. Review the text because a site can display sensitive
  information anywhere. Change text size, read aloud when available or save a plain text copy.
  **Translate** and **Summarize** prepare a thread draft with up to 16,000 characters.
- **Investigate page** prepares a draft with the site origin, viewport, Chromium version, console
  counts, failed requests, HTTP error counts and any recorded timeline. It leaves out raw request
  and console messages. Check the screenshot for personal data. **Remove screenshot** excludes the
  image. Choosing a thread may upload the attachment to that thread's computer. Sending the draft is
  separate.
- To compare a fix, choose **Save for comparison**, close the dialog and repeat the same steps on
  the changed page. Open **Investigate page** again and select **Compare pixels**. Pink pixels
  changed. Match the scroll position and viewport first. Both images must have the same size and at
  most four million pixels. **Add comparison count to draft** adds the count and previous site
  origin. The saved image stays in memory. Use **Forget saved screenshot** to discard it.

### Replay a check and watch for changes

Choose **Tab & page actions → Replay and monitor** on a regular desktop page. Enter up to 12 paths
or use recent paths from the tab. Queries, fragments, form values and sign-ins are excluded. Check
paths for sensitive data before saving. One check per site and profile can be saved locally, loaded
or deleted. **Replay now** visits these paths in a separate session and optionally checks visible
text on the final page. The session blocks other origins, non-read requests, downloads and popups. A
server may still change state on a GET request.

The first successful run creates an in-memory screenshot. Choose **Every 5 min** or **Every 30 min**
to compare later captures while the tab remains active. **Stop monitoring** ends the schedule.
Switching tabs, sites or profiles or closing the pane also ends it. The desktop app must stay open.
**Review investigation draft** lets you inspect the paths, result and available image before
choosing a thread. For a capture from another device, use **Investigate page → Compare with a PNG
from another device**. Match the pixel dimensions and stay below four million pixels and 12 MB.

## Sign in and open a separate Chrome profile

When Electron offers a choice of security key accounts for the active top-level website, Studio asks
which account to use in a native dialog. Check the site and account, then select **Use this
account**, **Next account** or **Cancel**. Navigation cancels a stale choice. This path requires an
authenticator supported by the host. On packaged macOS builds, Dovo checks the signed application
identifier and WebAuthn keychain group for Touch ID. Apple Passwords also requires a provisioning
profile and a matching `webcredentials:` associated domain. The website must authorize the signed
application in its Apple app site association file. Platform passkeys can be shared across profiles
by the OS. Release builders can provide `DOVO_MAC_APP_ENTITLEMENTS` and
`DOVO_MAC_PROVISIONING_PROFILE` when signing. Verify on a provisioned Mac before rollout. Run
`node apps/desktop/scripts/check-browser-page-tools-native.mjs` to register a passkey with a
temporary virtual authenticator in Electron. The test verifies the challenge, origin, user
verification and ES256 signature. It does not use Apple Passwords or Touch ID.

Choose **Browser options → Fill contact details** in a regular desktop tab. Check the origin, enter
only the values you want to share and select **Fill visible fields**. Dovo fills one empty visible
input per matching contact or address autocomplete hint in the main document. It skips password and
payment hints. The site can read filled values immediately. **Clear card** forgets the temporary
card. It cannot retract data already shared with the site. Switching tabs or origins also discards
the card. Filling requires HTTPS or a local development page on localhost, 127.0.0.1 or [::1]. This
restriction applies only to form filling.

For a regular desktop HTTPS page, choose **Fill payment details once**. Verify the origin, enter
only the fields you need and select **Fill visible fields once**. The site can read the values
immediately. Dovo clears the dialog after filling, leaves the form unsubmitted and does not save a
card or collect its security code. Only visible, empty inputs with matching autocomplete hints in
the top document qualify. Hosted payment frames are excluded.

For sites that need Google Chrome, select **Open in separate Chrome profile** on an active regular
desktop tab. Studio passes the full page address to installed Chrome. It uses a dedicated persistent
Chrome data directory for each Studio profile. Sign in or install extensions there separately. The
two browsers keep independent cookies and data. Studio does not control this window. Clear its site
data inside Chrome. Private tabs, file URLs and URLs with embedded credentials are excluded. **Open
as Chrome app window** opens the same dedicated profile in a standalone window. Closing the window
ends the session view. This action does not install a web app.

To save a site in Dovo, choose **Web apps → Check this site**. Review the same-origin manifest name
and start URL, then choose **Install in Dovo**. **Launch** opens the site in a standalone window in
the profile’s dedicated Chrome directory. **Remove** forgets the entry and keeps the separate Chrome
data. OS shortcuts, offline support and background delivery depend on the site and external browser.

For a system installation choose **Check this site → Install on computer**. Review the page and
start URL in the native prompt. Chrome opens the page in a dedicated app profile and adds the site
to your computer’s launcher. This profile has separate site data from **Install in Dovo** and your
personal Chrome profile. Chrome may show its first-run dialog. Close running apps for this profile
before installing or uninstalling. To remove an app, choose **Web apps → Uninstall from computer**
and confirm. A separately saved Dovo entry stays. The Linux fixture runs with
`xvfb-run -a node scripts/check-browser-system-app-native.mjs` and an installed Google Chrome. It
uses a temporary home and skips Chrome’s welcome screen.

## Check downloads and update the browser

Administrators can configure [desktop rules and offline reputation lists](browser-policy.md). These
can block navigation, downloads or handoff to installed Chrome. Default settings leave LAN and VPN
HTTP addresses usable. No reputation service receives your browsing URLs.

For a regular download with a verified partial file and a valid server validator, check **Downloads
→ Resume** after restarting. Nothing resumes automatically. If the file changed, the server no
longer supports resuming or the download was canceled, use **Retry** to start again. Private
downloads cannot resume after restart.

Choose **Downloads → Scan file** for a completed download. **Require a local scan before opening
downloads in Dovo** applies to all profiles on this desktop. Turn it off to return to manual
scanning. ClamAV or Microsoft Defender must already be installed. If a required scan fails, times
out or has no available scanner, Dovo blocks direct opening. Threat detections and executable file
warnings also block direct opening. **Show in folder** locates the file without opening it. A scan
can miss threats. The scanner follows the operating system's policies.

**Browser options → Studio and browser engine updates** opens application updates. Desktop Chromium
ships with Studio. Installed Google Chrome has its own update process.

## Picture-in-Picture and background pages

Websites can use Chromium's native video Picture-in-Picture controls, including videos in embedded
frames. Studio does not add its own PiP toolbar, whole-page floating window or persistent Teams
banner. Focusing the original tab leaves native video PiP under the website's control. The native
video context menu also offers Picture-in-Picture for main-page videos when Chromium reports
support. That action invokes the video PiP API: Chromium owns the floating window and its playback
controls. On YouTube, right-click the video twice to reach this menu, then select
Picture-in-Picture. Electron's
[video PiP implementation](https://github.com/electron/electron/blob/v45.0.0/shell/browser/api/electron_api_web_contents.cc#L5385)
delegates to Chrome's `PictureInPictureWindowManager`.

Native video PiP does not normally request a site permission prompt. Chromium requires a user
activation and enforces the page/iframe Permissions Policy; Studio does not bypass either. A missing
prompt is not evidence that PiP permission was denied. Website fullscreen requests are allowed for
owned browser tabs, expand the page to the native window bounds, and restore Studio's browser layout
when fullscreen ends or the tab is hidden.

Electron's native Document Picture-in-Picture window immediately closes
([electron#39633](https://github.com/electron/electron/issues/39633)), so Studio keeps that native
feature disabled and supplies a compatibility API in shared-browser website tabs. Websites can move
their live call interface into a real same-origin, always-on-top window. Automatic entry requires
the site's **Automatic call PiP** permission and a Media Session handler. See
[Shared-browser APIs](browser-apis.md) for behavior, permissions and compatibility limits.

Call pages and PiP windows keep background rendering enabled. Opening another page preserves active
call previews as regular tabs. Mobile also keeps a link preview as a regular tab when it detects
active media and you switch to its opener. A paired computer keeps its Browser page while it detects
active media, even if the viewer is detached. Moving a call to another Studio window reparents its
existing native view, preserving media tracks and sharing controls. On Linux, document PiP requests
a floating window on every workspace and reasserts its floating state after show/restore. X11
window-manager flags are checked by the native fixture. On Wayland desktops with an available X
display, Studio uses XWayland by default so the window manager can apply always-on-top controls.
Restart Studio after updating. Explicit `--ozone-platform`, `--ozone-platform-hint` and
`ELECTRON_OZONE_PLATFORM_HINT` settings take precedence. Pure Wayland systems without XWayland keep
their native backend; their compositor controls stacking. The backend selection has unit coverage.
The current local verification host uses X11; a real Wayland desktop still needs a check.

Live pages can send desktop notifications after the website's per-profile permission approval.
Studio suppresses new alerts while the source page is selected in the visible, focused window. The
address bar can hold keyboard focus without enabling alerts. Background tabs and unfocused, hidden
or minimized windows can notify. Suppression does not change website permission. Notification clicks
select the original tab in its owning Studio window and profile. This supports page-created
notifications while Studio runs; it does not add service-worker Web Push or notifications after
Studio exits. See [Shared-browser APIs](browser-apis.md#website-notifications) for verification.

Right-click a local HTTP/HTTPS tab and enable **Keep awake** to keep its page running in the
background and exclude it from inactive-page eviction and automatic settle/close rules. The setting
persists with the tab. Studio loads these pages in the background at app startup, even when it opens
in Threads. Opening Browser reuses those pages and their saved profiles. Private, remote, snoozed
and settled tabs do not load through this startup path. Closing the tab still closes the page. PiP
and active call media are protected independently of this setting. Keep awake does not keep the
computer powered on after Studio exits or the operating system sleeps.

Teams, Outlook (Microsoft 365 and personal), Gmail, Slack, Discord, WhatsApp Web and Google Chat
stay awake by default in the desktop browser. This includes Teams and Outlook's `cloud.microsoft`
hosts, Slack's `app.slack.com` and workspace subdomains, and Discord's stable, PTB and Canary web
clients. External sign-in pages and other sites keep normal background throttling. Turning **Keep
awake** off is a persisted per-tab override. Other ordinary inactive pages retain the existing cache
limit of four pages per window and expire after five minutes. Settling or snoozing a local tab
releases its page promptly, while active media and PiP defer release until activity ends. Private
tabs are throttled but retain their in-memory page and sign-in data until explicitly closed.

When you edit a standard form field or editable text in a desktop workspace tab, Studio keeps that
page alive during automatic tab cleanup. This includes edits inside frames. Studio records only that
an edit occurred. A new top-level document clears this protection. You can still close, snooze or
settle the tab yourself. Closing Studio also ends the live page.

If a desktop page stops unexpectedly, its tab keeps its address and profile. Use **Reload** to open
the page again. If a paired computer loses or expires a Browser session, use **Open URL in a new
session** to reopen that same address on the tab's computer and profile. Websites can still close
their own sign-in popups.

Links opened as temporary previews retain the original opener beneath them. **Expand preview** and
**Contract preview** change the same live preview's size. Clicking the visible opener dismisses the
preview chain and returns to that retained page; **Close preview** returns to the immediate opener.
If your first click after switching back to the window lands on the opener, the preview stays open.
Click the opener again to return. Clicks inside the preview and its **Close preview** control work
on the first press. **Open in new tab** (**Keep as tab** on mobile) retains the live page as a
normal tab. Closing the opener or unloading its inactive page leaves the promoted tab open. On
desktop and web, the normal address bar keeps the opener's address while a preview is open. The
floating preview has its own address bar. Select the normal toolbar to return to the opener before
using its controls. Each toolbar controls its own page. Closing a preview also restores the opener's
address draft.

On desktop, the opener stays in its original native browser view beneath the link preview. Opening
the preview does not capture a screenshot or start a frame-image stream. The opener keeps its
animation and draft. Clicking its background returns to the opener after the click finishes. The
preview keeps normal browser input. In a link preview dialog, the page starts directly below the
navigation controls. Remote sessions retain their image fallback.

## Link routing

In **Settings → Browser → Local browser profiles**, set **Open links in this profile** to a
comma-separated list such as `teams.microsoft.com, example.com/work, *.work.example.com`. Exact
domains match that host; `*.example.com` matches its subdomains. An optional case-sensitive path
matches that page and its subpaths: `/work` matches `/work/call`, but not `/workshop`. Queries and
fragments do not affect matching. The longest matching path takes priority, followed by an exact
host and then the most specific wildcard. Each rule can belong to only one profile. Rules select a
profile on this desktop, never a different computer. Private tabs ignore routing rules.

Matching Studio links open directly in the configured profile. Ordinary page links that need a
different profile open a new preview in that session, retaining the source page. Routing only
intercepts page-initiated main-frame GET requests; form POSTs preserve their body and credentials.
Existing tabs, redirects, form POSTs and feature-bearing sign-in popups keep their own session.
Bookmarks and history retain their saved profile when opened explicitly.

Installed desktop builds advertise web-link support to macOS, Windows and Linux. Choose Dovo Studio
through **Settings → Browser → Set as default browser**, or send an explicit
`dovo-studio://open?url=<percent-encoded HTTP or HTTPS URL>` link from another app. Dovo does not
change your default browser automatically. Cold-start and second-instance links wait for the main
Studio window to become ready. Matching routing rules open automatically in the configured profile.
Unmatched links ask for a local profile or a profile on a connected remote computer. Each link gets
its own tab, and incoming links queue while the chooser is open. A failed open retains the link for
retry; Cancel skips that link. Choosing a destination enables Browser and opens its workspace.
Remote destinations retain their selected computer and profile.

## Website certificates

On a local desktop tab, select the site icon beside the address and choose **View certificate**. The
panel shows the TLS version, cipher and certificate chain reported by Chromium for the loaded page.
Expand a certificate to see its subject, issuer, validity dates, serial number and SHA-256
fingerprint. The panel also lists alternative names when available. If Electron supplies only the
main page's TLS details, the panel shows those details and tells you the chain is unavailable. HTTP
pages show that they have no TLS certificate.

In a narrow desktop window, the site icon is in **Browser options**. You can also run **View website
information** from the command palette while Browser is open.

On a paired tab, select the site icon beside the address to inspect the page on its host computer.
If the host needs an update, the viewer tells you when you open site information. On an iPhone with
the updated native browser, choose **Browser options → Site information**. WebKit supplies the chain
and the fields available on that OS version. The Android and older mobile browser bridges show when
certificate details are unavailable. In the web app's device-local embedded preview, open the
website in its own tab to inspect it with the web browser.

Agents with Browser access can run `studio_browsers` with `action: "certificate"` and the tab ID or
reference returned by `list`. Supported tabs report `certificateSupported: true`. If the field is
missing, update the desktop app or runtime that owns the tab. Private tabs are excluded. A read-only
agent can inspect the certificate.

The viewer reads the loaded connection. Opening it sends no new request to the website and makes no
change to certificate trust. Run `pnpm test:browser-certificates:native` with Electron and OpenSSL
installed. On headless Linux, use `xvfb-run -a pnpm test:browser-certificates:native`. Run
`pnpm test:paired-certificate:browser` to check the paired host and viewer.

## Desktop extensions

In a local desktop Browser tab, open **Extensions → Manage extensions** and load an unpacked
Manifest V3 folder, or paste a Chrome Web Store detail URL/extension ID. Review its permissions and
website access before loading. Extensions belong to that Browser profile, can be enabled/disabled or
removed, and can expose native action popups. They are not loaded into thread previews or
paired-runtime browsers. Turning Browser workspace off unloads extensions, stops their workers and
closes the affected native pages.

This uses Electron with `electron-chrome-extensions` 4.10.0; supported APIs are a subset of Chrome.
`nativeMessaging` connects to installed Chrome native helpers after explicit per-profile approval.
Host registrations must allow the extension’s origin; helpers use bounded Chrome stdio framing.
Turning Browser off or unloading the extension closes its toolbar popup and helper connections.
Store packages are downloaded over official Google HTTPS endpoints; the CRX3 developer signature and
requested extension ID are verified before bounded ZIP extraction and permission review.

Studio checks enabled Store extensions for updates about every six hours in local profiles opened
during the current desktop session. Checks run while Browser workspace or Unified workspace is on.
Each request sends the extension ID, installed or pending version, and Chromium version to Google.
When an update changes the requested access, the installed version stays active. Open **Extensions →
Manage extensions → Review update** to see the change and decide whether to install it. Studio also
asks for review if reloading would change permissions granted or revoked during the current session.

An automatic check waits while the extension has an open popup, extension page, native helper
connection or sign-in flow. Studio checks again on a later 15-minute sweep. **Check for update**
also works while the extension is in use. Applying an update then can close its popup or connection.

In **Manage extensions**, clear **Automatic updates** to pause checks for one extension in this
profile. Select it again to resume, or choose **Check for update** to check now. The manager shows
the last check and any error. A failed check keeps the installed copy. Folder installs and older
installs with no saved source use manual updates. Install a verified Store link once to enable
automatic checks for that copy. Reinstalling the link preserves the pin and enabled setting.

To restore settings from another browser, open a regular tab in the destination profile. Choose
**Extensions → Manage extensions → Extension settings**. This opens the enabled extension’s own
settings page in that profile when it declares one. Use the extension’s sync or import command if
available. Studio does not copy private extension storage.

Reinstall older copies that had `nativeMessaging` removed to review and grant that permission. On
macOS, 1Password also requires the signed Dovo Studio app in **1Password Settings → Browser → Add
Browser** ([1Password instructions](https://support.1password.com/additional-browsers/)). Dovo never
impersonates Chrome or bypasses that approval. Native transport is tested, but a real 1Password
desktop pairing has not been verified; general Chrome extension parity is not claimed. Unsupported
APIs/permissions and load errors are reported by the extension manager. Extension-created tabs
retain their native identity and profile. The browser selects a new tab unless the extension
requests a background tab. The extension can also select an existing tab in the same profile. Native
close events remove tabs from the list, including pages closed before they reach the tab list. A
window can hold up to 100 tabs. If the browser releases an inactive extension page to save memory,
select its tab to reload the page in the same profile while the extension is loaded. Extension URL
pages are available only in the current app session.

Run `pnpm exec playwright install chromium` and `node scripts/check-browser-extensions-browser.mjs`
after building the desktop app to check the extension manager. Run
`node apps/desktop/scripts/check-browser-extensions-native.mjs --store` to install signed Dark
Reader in a temporary Electron profile, check for an update, and verify its settings after restart.
The Store check requires network access.

Host permission checks recognize narrower origins covered by existing wildcard web grants, including
Proton Pass sign-in hosts under `https://*/*`. Optional narrower web grants still require review;
file access and undeclared scopes remain denied.
`node apps/desktop/scripts/check-browser-extensions-native.mjs --proton` optionally downloads the
signed Proton Pass store package into an isolated profile and checks its signed-out screen and
same-profile sign-in tab before/after restart. It requires network access and does not verify an
authenticated vault, autofill, passkeys or desktop-app pairing.

When signed out of 1Password, click its toolbar button to open the setup tab. A click immediately
after installation can show the extension's **Loading…** popup while its background worker starts.
Close that popup and click the toolbar button again to open setup.

`node apps/desktop/scripts/check-browser-extensions-native.mjs --1password` checks the signed
1Password package in a clean profile with the Chromium sandbox enabled. It opens the signed-out
setup tab from the toolbar once the extension initializes. It checks foreground selection and
reopening the same tab after switching away. It also checks that selecting the setup tab reloads it
after the browser releases its inactive page. The test runs after installation and after a restart.
It does not cover a signed-in vault or desktop-app pairing.

## Website and call tab capture

Website screen sharing (for example, a call's `getDisplayMedia` request) is separate from audio in
Dovo's remote browser stream. On desktop, the consent picker offers local HTTP/HTTPS tabs, available
remote tabs and threads, desktop windows, and screens. Linux X11 supports both screen and window
sharing; Wayland uses the desktop's PipeWire/portal chooser and requires working desktop portal
services. Optional local-tab audio starts unchecked; camera and microphone access require separate
approval. A visible global indicator shows active sharing, and Stop waits for native confirmation
before reporting that capture has ended.

The production Linux fixture, `node apps/desktop/scripts/check-browser-media-native.mjs`, passed
three runs (baseline, hardened and final), recorded in
`/tmp/dovo-media-native-{baseline,hardened,final}.log`. The final run captured real 1200×732 video
frames (876,936 colored pixels) and sampled tab audio (peak 0.1367). Explicitly declining audio
produced a video-only stream even when the page requested audio. Stop ended real tracks and the
native capturer count without reloading or losing an unsent draft. The fixture also covers
cancellation, separate camera/microphone approvals, source closure and feature opt-out. Hardened
handling uses document-scoped grants, keepAlive and source-exclusive track attribution; the final
desktop capture hardening suite passed 91 tests. The native script is registered in the root checks
and CI. An additional real background-capture run, `/tmp/dovo-media-native-background.log`, passed
with the source created first and requester visible: video and audio continued after seven idle tabs
triggered the greater-than-four-tab eviction threshold. Both capture participants survived, and the
requester's page marker stayed unchanged on return. That run also verifies explicit audio opt-out.
This is Linux fixture proof: live Meet/Discord accounts and macOS/Windows OS permission prompts have
not been tested.

iOS does not support arbitrary-tab video/audio capture through `getDisplayMedia`; Dovo does not
provide a fake polyfill. Website calls can request camera and microphone access with separate
approval; this does not enable arbitrary-tab sharing. Mobile **Browser options** explains these
engine limits without interrupting navigation. Android uses the platform WebView. Website tab/audio
capture is not advertised or polyfilled and remains unverified on an Android device.

## Comparison reference

Comparison pinned to
[T3 `03d1a909153d593805a80b4c691eda31ac3f3c46`](https://github.com/pingdotgg/t3code/tree/03d1a909153d593805a80b4c691eda31ac3f3c46/apps/desktop/src/preview):
`Manager.ts`, `BrowserSession.ts`, `BrowserImport/*` and `PasskeyBridge.ts`. No Chrome extension
support was found in that implementation. Patterns being adopted cover popup handling, menu
shortcuts and POST navigation. The runtime's local Chromium cookie importer skips OS-encrypted
values and stores eligible plaintext records separately. A stored record alone does not establish a
live signed-in session. See the security key and extension limits above.

## Limits and verification

Studio uses the embedded Electron engine on desktop. Opening a separate installed Chrome window can
help with site compatibility, but does not change the embedded engine. Use this table to choose
which flows to try and which still need work.

| Area                    | Available in Studio                                                                                                                                                                                                                                                                                                                   | Remaining work                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Privacy and downloads   | File checks, local scanning, operator reputation lists and verified restart resume                                                                                                                                                                                                                                                    | Live scanner validation, automatic feed distribution and independent engine updates                           |
| Library and recovery    | HTML, Chrome history and session import, open Chrome tab export, Dovo backup, window and closed-tab restoration                                                                                                                                                                                                                       | Direct encrypted file import, extension data, navigation stacks and form state                                |
| Sign-in                 | WebAuthn chooser, signed macOS configuration, HTTP Basic/Digest/NTLM/Proxy auth, mTLS client-certificate chooser, OS-encrypted saved logins, contact and one-time payment filling                                                                                                                                                     | Provisioned hardware tests, saved cards and cross-origin payment frames                                       |
| Navigation              | Scoped suggestions, keyboard navigation, tab groups, desktop split view, duplicate selection, hover link preview, Save Page As, `view-source:`, TLS certificate warning/session bypass, actionable load errors, spellcheck suggestions, per-profile proxy, web protocol handlers (`mailto:`, `web+*`), and `beforeunload` tab prompts | Groups in Unified workspace and richer address suggestions                                                    |
| Device transfer         | Encrypted bookmark, group and pin sharing across profiles and devices                                                                                                                                                                                                                                                                 | Background phone sync and full session migration                                                              |
| Extensions              | Additional Manifest V3 APIs, keyword commands, Chrome profile and standalone app windows                                                                                                                                                                                                                                              | Full side panel and omnibox UI, cross-window moves and signed-in testing                                      |
| Mobile                  | Separate profiles on supported Android and iOS, groups, history, sharing and Find                                                                                                                                                                                                                                                     | Physical Android and iPhone, full Expo bridge validation and temporary Android profiles                       |
| Performance and reading | Renderer metrics, inactive tabs, Reader, PDF printing, reversible page translation, PDF annotation and Chrome app installation                                                                                                                                                                                                        | System app tests on Windows and macOS and background push                                                     |
| Agent tools             | Reviewed drafts, error timeline, PNG comparison, path replay and active-tab monitoring                                                                                                                                                                                                                                                | Full interaction replay, isolated branch comparison, unattended monitoring and issue publishing with approval |

Each window holds up to 100 tabs. Selection capture is bounded to 32,000 characters. Remote
interaction needs a live connection. Copy uses the client clipboard permission. Background links
keep the source profile and leave the active tab selected.

### Run the focused checks

Build the protocol, desktop and runtime first. Run the following from the repository root. On Linux,
use a display or Xvfb with the Chromium sandbox configured. The Chrome handoff test requires an
installed Google Chrome and creates a disposable profile.

```sh
pnpm --filter @dovo/protocol build
pnpm --filter @dovo/desktop build
pnpm --filter @dovo/runtime build
pnpm exec vp test packages/studio-core/src/browser-pins.test.ts apps/desktop/electron/browser*.test.ts packages/extension-tasks/src/browser apps/mobile/src/browser packages/protocol/src/runtime/previews packages/runtime/src/http/browser-transfer.test.ts packages/runtime/src/http/browser-find.test.ts packages/runtime/src/http/browser.test.ts --maxWorkers=4
node --test packages/extension-tasks/src/browser/browser-address-input.browser.mjs scripts/browser/browser-address-selection.test.mjs
node scripts/check-mobile-shared-browser-browser.mjs
node apps/desktop/scripts/check-browser-page-tools-native.mjs
node scripts/check-browser-chrome-native.mjs
```

The HTTP test exercises paired clients against a temporary runtime. The mobile browser fixture uses
native adapters. A native phone check should measure unlock time and memory on the device, verify
that backgrounding locks the transfer and confirm that the receiving device opens only the chosen
URL.

Run `pnpm exec playwright install chromium`, then `node scripts/check-shared-browser-browser.mjs`.
The check bundles the real BrowserPane and production DOM selection extractor with two mocked
runtime owners and a mock remote viewer. It covers literal document/textarea selections, password
exclusion, the selection bound, exact clipboard text, source-preserving thread drafts, remote
conflicts, tab ownership/profiles, recent ordering, persistence, lazy restoration, search, library
filtering/reopening, shortcuts, page drafts and native opened-link status handling. It also checks
that **New browser window** calls the desktop bridge once and native session keys include the window
and tab. It also covers communication-app defaults, a persisted opt-out, explicit sleep and complete
workspace detach/return adoption. `node apps/desktop/scripts/check-browser-page-tools-native.mjs`
verifies that real Electron window close returns the same live page, including an unsent draft,
alongside pinned, sleeping and remote tab metadata; explicit sleep destroys the idle page. Direct
BrowserPane checks bypass the experimental gate. A separate case in this same script renders the
real BrowserView: default-off mounts no pane or host calls, enabling mounts the pane, and disabling
unmounts it and hides its native session. Native window creation has separate tests. Additional
cases flood background opened links to the 100-tab cap and verify pop-out thread
native/session-storage isolation from main-window tabs. Native `createdTabs`/`closedTabs` cases
verify adoption without opening a duplicate view, retained profiles and session-only extension URLs.
Thread cases cover stale cross-computer links, owner activation, profile retention and real composer
draft persistence through panel close/reopen. `node scripts/check-remote-browser-sessions.mjs` uses
real managed Chromium for unavailable-server recovery, crash cleanup and dialog reattachment. If
every renderer exits before the test can signal it, the check reports that no crash was injected.
`node scripts/check-browser-viewer-ui-browser.mjs` checks dialog dismissal/reconnect and
Control/Meta workspace shortcut forwarding from the viewer. Screenshots are written to
`work/shared-browser/desktop.png`, `work/shared-browser/narrow.png` and
`work/shared-browser/narrow-library.png`. Narrow checks use a 380-pixel viewport and reject
horizontal document overflow. Styles are reapplied after fixture reloads.

The check does not launch Electron's native browser view, authenticate against a real paired
runtime, or verify arbitrary websites. Those require a desktop and paired-host smoke test. Shortcuts
are tested with Control in the web shell; native-view focus and macOS Command handling still need
desktop testing. Opened-link coverage injects the native status queue rather than clicking a real
`target=_blank` link in Electron.

The separate production Electron fixture,
`node apps/desktop/scripts/check-browser-extensions-native.mjs`, passed both process runs. It
verifies a small MV3 fixture’s content script, popup messaging, tabs/windows/storage/action APIs,
permission review and requests, approved native messaging, profile/preview isolation, feature-off
worker shutdown, restart persistence and removal. Its folder picker and confirmation dialogs are
scripted. `node scripts/check-browser-extensions-browser.mjs` also passed the extension-manager UI
checks. These results prove the fixture flows, not arbitrary third-party extensions or password
managers.

The same production fixture also passed both fresh-process runs on the Mac Studio using Electron
45.0.0 (darwin-arm64). It exercised a registered native helper through the actual extension API,
including UTF-8 framing and approval. Results and logs are retained under
`/tmp/dovo-desktop-native-review` on that Mac. The installed Studio app and its profiles were
untouched. Actual 1Password pairing remains unverified: older installations need reinstalling to
review native messaging access, and 1Password must trust the signed Studio app through **Settings →
Browser → Add Browser**.

## Mobile

The experimental mobile Browser works without pairing for device browsing. It keeps bounded tabs
(100), bookmarks (100), history (200) and recently closed tabs (20) on this phone. Use **Tabs** to
choose the device or a paired computer for a new tab; remote tabs retain their computer and named
profile. **Browser options** holds profile management so those controls do not crowd the page. Use
the header Back action to return to threads; page Back and Forward control website history.

Use **Share page** to review the address in the system share sheet. In supported device tabs, **Find
in page** moves between matches. See [paired page search](#search-a-page-on-a-paired-computer) for
remote tabs. Use **Request desktop site** and **Use mobile site** to switch the current tab. Save
form input first. On Android this recreates the WebView and can reset its back stack. Remote views
and older iOS bridges omit unsupported controls.

**Browser extensions are desktop-only.** Mobile does not install or run browser extensions. Android
uses the platform WebView with OS-managed browser-engine updates. The custom upstream Chromium APK
effort has been stopped; its unpublished proof sources and build cache are preserved locally,
outside the shipped app. No Chromium companion or additional browser activity ships with Studio.

The optional iOS native module supports separate profiles on **iOS 17+**. On Android, **Browser
options → Tab profile** uses AndroidX WebKit when the installed WebView offers `MULTI_PROFILE`.
Enter a new local profile ID to open the page with separate cookies and site storage. Change back to
**device** to return to the original session. Unpin the profile’s tabs before removing a profile.
Review the deletion warning. This removes its local tabs, bookmarks, history and site data. Copies
on paired computers remain. Android has no temporary local private profiles. On unsupported engines
the fallback has one device login session. Saved named-profile tabs remain blocked on that fallback
rather than silently sharing its cookies. Localhost means this phone for device tabs and the paired
host for remote tabs; explicit HTTP stays HTTP. Use **Bookmarks and history** to find or reopen
pages. Copy preserves selected text; adding a page or selection appends to the chosen thread's
**phone draft**, preserves existing text and never sends. Review in the composer. If saving fails,
the quotation may already be visible there: inspect the composer before adding it again.

The optional native iOS engine follows the experimental app setting. Switching between Browser and a
thread detaches its view while retaining live tabs. Fallback and remote WebViews remain mounted
while Browser loses focus; remote transport reconnects on return. Pinned native tabs reopen if the
page closes itself, and background page errors do not replace the active tab's feedback. Feature-off
or app-shell teardown disables the engine. A bounded registry reconciles tabs created or closed
while the Browser route was hidden; native instance identities prevent stale close events from
removing a newer tab. Native status reports the live-tab limit, currently 100 across profiles.

Run `pnpm exec playwright install chromium`, then
`node scripts/check-mobile-shared-browser-browser.mjs`. This bundles the real `BrowserScreen`, route
gate, remote browser/toolbar, state model and draft append/storage implementation with React Native
DOM adapters and mock WebViews, remote viewer, clipboard and runtimes. It checks the default-off
gate without native calls, local HTTP/search, remote ownership/profiles, MRU, persistence,
library/reopen, exact selection copy, targeted draft preservation, persistence errors and absence of
workspace PATCH/send calls. Its separate native-contract fixture checks profiles in Browser options,
live-tab reuse, route changes, stale events and engine disable. These mocks do not prove either
native engine or a paired-host connection. Adapter screenshots verify UI flow and narrow overflow,
not native layout fidelity.

A review copy of the full DovoStudio Debug simulator app was installed with a separate bundle ID,
`com.dovo.studio.browserreview`, and loaded the checkout's actual Studio JavaScript through Metro.
The iOS 27 simulator check navigated an HTTP fixture through native WebKit, copied its exact
selected text to the simulator clipboard, and switched to a named profile with independent
localStorage (the original profile reported two visits, the new profile one). This verifies the
actual JS/native browsing path, rather than only a standalone native harness. The unsigned review
copy showed a keychain-entitlement warning, so pairing and authenticated flows were not verified.
The normal app and its pairings were preserved. After removing native extensions, the revised module
passed Mac Swift typechecking, a browser-only simulator harness (53 checks plus 7 in a fresh
process), and a full Debug simulator app build. The rebuilt isolated Studio app also passed HTTP
navigation and exact selection-to-clipboard through the actual JS/native bridge. Returning from
threads reused the live page. Earlier profile-isolation proof preceded this rebuild; the revised
standalone harness independently verifies profile isolation and persistence.

The Android API 36 emulator ran a release build. The empty address field displayed one placeholder.
Tapping the counter opened **Browser tabs**. A named group survived the app update and **Ungroup**
followed by **Undo ungroup** restored the group with its tab still open. To repeat the check, open
**Browser options → Organize tabs**, name the selected tab group, choose **Group selected** and tap
the counter. On Android the floating New thread shortcut stays off this screen to leave the counter
accessible.

The iOS 27 simulator passed 91 checks in the native WebKit harness for profiles, tabs, storage,
restart and content process recovery. Seven additional checks on the iPhone simulator covered
desktop and mobile mode, opening and dismissing Find, and rejecting Find on a hidden tab. The
standalone harness excludes the Expo wrapper. The installed iPhone and physical Android flows need
verification. Website camera and microphone access and arbitrary-tab capture are separate
capabilities. See the media limits above. The native iOS module's
[README](../apps/mobile/modules/dovo-webkit-browser/README.md) documents its API and verification
commands.

## Browser usability

Desktop and web keep Back, Reload, the address and Browser options in one row at narrow widths.
Press Enter to submit the address. Browser options holds Forward, bookmarks, downloads, site
permissions, extensions and the tab profile when they are available. The recent-tab list still shows
tabs and their owner.

When a desktop Browser tab or thread preview cannot load a page, select **Retry** to try the same
address. Open **Technical details** to see the browser error. You can dismiss the notice and use
**Reload** later. Redirects and superseded loads do not show an error.

Selecting a tab preserves its position; navigating moves it to the top of the recent list. Desktop
tabs, bookmarks and history show favicons when available, with a globe fallback. Remote localhost
icons are never fetched from the local computer. When a popup navigates while a paired runtime opens
its preview, the preview shows the latest address, title and favicon. Certificate information
belongs to the current document.

Desktop and paired-runtime pages use declared regular icons, Apple touch icons and precomposed Apple
touch icons. Larger declared sizes take priority; SVG and `sizes="any"` icons take first priority.
Apple touch icons without a declared size take priority over ordinary icons with no size. The loader
checks actual decoded sizes and upgrades a small icon when another candidate has more detail. It
keeps a usable icon if later candidates fail. The owner decodes the image to PNG at up to 128 × 128
pixels. Smaller raster images keep their size. ICO files use their largest image. Icon requests use
the page's browser profile. The 1 MiB download limit and the 100,000-character viewer limit still
apply.

To check icon loading and the desktop preview layout, run:

```sh
pnpm exec playwright install chromium
pnpm --filter @dovo/runtime... -r build
pnpm test:browser-favicons:browser
pnpm test:browser-tabs:browser
node scripts/check-unified-workspace-browser.mjs
node scripts/check-mobile-shared-browser-browser.mjs
```

The native icon check runs with `node apps/desktop/scripts/check-browser-extensions-native.mjs`. It
needs Electron's Chromium sandbox and a display or Xvfb. The managed Chromium check verifies remote
icon discovery. It does not verify Electron's preload or physical mobile devices. Mobile browser
checks use adapters for the native date and time controls. Type checks validate the Expo UI
contracts. Test the SwiftUI picker on iOS and the calendar and clock on Android before claiming
physical-device verification.

Detached Browser windows contain Browser controls only. Page and selection actions create or append
an unsent draft, preserving existing draft text. In the main window, workspace synchronization does
not block opening the draft; detached windows synchronize before opening a separate thread window.
Native desktop context menus provide copying, link navigation, editing and adding content to a
draft. Password selections are excluded from copying to threads.

Website requests use a standard Chromium user agent. Real Electron verification reached Teams'
Microsoft sign-in page; authenticated Teams calls and enterprise-account policies remain unverified.

### Client editors

“Open in” detects applications on the desktop client. The authenticated runtime only resolves the
checkout/file path; it does not launch an editor. Matching local runtime identities open local
paths. Other runtimes use their configured SSH address with Zed or VS Code, VS Code Insiders,
VSCodium, Cursor, Windsurf, Antigravity, or Devin Desktop. The chosen editor must have its SSH
support installed and the client must have SSH access. Missing SSH settings, unsupported remote
targets and missing client applications produce explicit errors. Browser-only clients explain that
the desktop app is required; they never silently launch an application on the server.

### Pinned windows without sidebars

Right-click a pinned tab and choose **Detach without sidebars**. The window shows the address bar,
page controls and page. It hides the new-tab button and dropdown. The existing **Detach to new
window** option keeps the tab sidebar. Both options keep the same page and browser profile. Closing
a detached pinned window returns its page to the source window.

In a window without sidebars, new-page links (`target="_blank"` and `window.open`) open a floating
link preview. This also applies when the normal browser link preference is **Open in new tab**.
Choose **Open in another window** in the preview to select **Main window**, **New window**, or
another open browser window. A new window has no sidebars. Cancel returns to the preview and keeps
its page state. A failed move keeps the picker open for retry. A successful move returns to the page
that opened the preview and shows a notice. Local pages retain their native page and opener session;
paired-runtime pages retain their runtime and profile.

Verify with:

```sh
pnpm exec playwright install chromium
pnpm --filter @dovo/protocol build
pnpm --filter @dovo/desktop build
node scripts/check-shared-browser-browser.mjs
node scripts/check-browser-link-preview-native.mjs
pnpm exec vp test apps/desktop/electron/browser-window.test.ts apps/desktop/electron/browser.test.ts
```

The shared browser renderer check covers local and remote preview adoption, nested links, window
choices, cancellation, retries and remounts. Its native and remote boundaries use fixtures; it does
not verify physical macOS or Windows windows.

The native link-preview check uses real Electron views. It checks `_blank` opener identity,
animation, drafts, menus, resize, hide, close and promotion. On Linux with X11, it also checks mouse
presses, typing and background return with `xdotool`. Install `xdotool` before running this check
locally; CI installs it with the window manager. It does not verify physical iPhone navigation or
native macOS and Windows input.

Browser sharing requests and source results send native change events to the requesting Studio
window. The picker refreshes at once, while the one-second status poll remains as a recovery path.
Tabs can appear before desktop source discovery completes. Source selection and approval remain
manual. Verify with `node scripts/check-browser-media-browser.mjs` and
`pnpm exec vp test apps/desktop/electron/browser-media.test.ts --maxWorkers=4`. The browser fixture
measures event-to-dialog time; it does not measure OS source discovery.

Browser tooltip detection includes text-only tooltips that ignore pointer events. On Linux Wayland
desktops, tooltips render in the Studio document. If a tooltip overlaps a native page, Studio raises
its UI above the live page and keeps page focus. Verify overlap detection with
`node scripts/check-shared-browser-browser.mjs`.

## Copy a browser snapshot

In the desktop or web Browser, open **Browser options** and choose **Copy snapshot**. Paste in a
thread composer to attach the PNG and its source text file. The source file contains the page title
and URL. The receiving draft owns the two files. On an HTTP LAN connection, Studio copies the
snapshot as text and restores both files when you paste in a composer.

## Forward a remote port to your desktop

Open a localhost link from a paired computer's thread in Dovo, or enter the URL in that computer's
remote browser tab. Check the computer name next to **Local address on**.

1. Choose **Forward :5173 locally** for a server on port 5173.
2. Choose **Copy 127.0.0.1** and paste the full URL into a browser on your desktop. Dovo assigns a
   free local port and keeps the original path, query and fragment.
3. Choose **Stop forwarding** when you finish. If you have closed the tab or navigated away, open
   **Browser options → Local port forwards** and stop the listener there.

The listener stays on this desktop's IPv4 loopback interface until stopped or Studio quits. Other
local applications can use it. Each connection needs a new ticket from the paired computer. Use this
with a direct HTTP or HTTPS connection over LAN or VPN. The control is hidden on unsupported
runtimes and peer-only connections.

**Listening locally · remote untested** means the desktop has opened the port. Open the copied URL
to try the remote service. **Remote replied** means the last connection received data, which can
include an HTTP error page. If the tunnel request failed, check pairing and connectivity. If the
service gave no response, check the host and port on the remote computer. Reopen the same local URL
to retry. Stopping the forward leaves the remote service running.

For a remote server that listens only on IPv6, use an explicit address such as `http://[::1]:5173/`.
Updated runtimes also try both loopback families for `localhost`. Older tunnel runtimes use IPv4 for
that name. Dovo forwards TCP traffic unchanged, so absolute links to other ports need separate
forwards and HTTPS certificates must cover the local address.

## Open a localhost preview on a phone

On iOS or Android, tap an HTTP localhost link in a thread to preview it on the phone. The link uses
the thread's paired computer. You can also open an HTTP localhost page in a remote browser tab and
choose **Open preview on this phone** in **Browser options**. The phone renders the page in Dovo and
forwards traffic to the current localhost port through the paired computer connection. Close the
preview to stop forwarding. Dovo also stops forwarding when the app goes to the background.

Relative page resources and connections to the preview origin share the same port. Apps that use
absolute localhost URLs for other ports still require the remote browser. The option appears when
the computer supports it and the remote tab is connected.
