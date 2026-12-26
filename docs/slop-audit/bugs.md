# Bugs

Every line number refers to commit `9ab1b0b40`. A second agent confirmed each bug.

## High severity

### Folder sync deletes and recreates bookmarks because the other device gives them new IDs

`apps/desktop/electron/browser-folder-sync-ipc.ts:315` (009-b1). Reproduced.

Computer A has bookmark X in profile Work and syncs. Computer B, with profile Personal selected,
clicks Sync now, then clicks it again. On the second sync B sends the bookmark under a new ID and
writes a tombstone for X. On its next sync A removes X from Work and adds the bookmark to whichever
profile is selected there, again under a new ID. Every later round does the same, so profiles are
lost, the order changes and the shared folder grows by one record and one tombstone per bookmark.

### Every current Chrome session file is refused as encrypted

`apps/desktop/electron/browser-profile-import-snss.ts:382` (011-b1). Reproduced.

Choose a Session\_\* or Tabs\_\* file from any Chrome released since mid 2021. The import fails with
"Encrypted Chrome session files cannot be imported", although the file is not encrypted. The whole
selection fails, so a History file chosen with it is not imported either.

### Direct paste on Windows always fails because the script assigns to $pid

`apps/desktop/electron/palette-apps.ts:975` (017-b1). Traced in source, not reproduced.

On Windows, open clipboard history or dictation while another app is active and paste. captureWindow
returns that window, so WIN32\_FOCUS\_AND\_PASTE\_SCRIPT runs with a valid hwnd and reaches
[uint32]$pid = 0. $PID is a constant automatic variable and names are not case-sensitive, so
PowerShell raises "Cannot overwrite variable PID because it is read-only or constant". With
ErrorActionPreference Stop the process exits with an error, pasteToActiveApplication returns
copied-only / automation-unavailable, and task-launcher.ts:526 shows the popup again. The text never
arrives.

### Allow from the Watch through the iPhone is always rejected by the runtime

`apps/mobile/plugins/watch/ios/DovoWatchBridge.swift:371` (023-b1). Reproduced.

An agent waits for an approval. The user taps "Allow once" on the Watch. The iPhone sends decision:
"once" to POST /api/approvals, the schema refuses the value, and nothing is approved. When the Watch
has no direct route, it queues the action, shows "Allow once queued for iPhone" and removes the
item; the iPhone gets the same error later and drops it, so the agent keeps waiting. Deny works.

### New automations on mobile show no step fields, so a blank one cannot be saved

`apps/mobile/src/jobs/automation-editor.tsx:566` (030-b1). Reproduced.

Open Automations on mobile and create a new automation. screens/jobs.tsx:264 renders
\<AutomationEditor onClose\> without flow. Tap the step "Agent task": the arrow turns, but no fields
appear, and Move and Remove are missing too. Save then always fails with "Add instructions to Agent
task."

### Monitoring and limits edits are lost when an existing automation is saved

`apps/mobile/src/jobs/automation-editor.tsx:674` (030-b2). Traced in source, not reproduced.

Edit an existing automation on mobile, set a cost limit or a monitor URL, press "Save monitoring and
limits", then "Save automation". The editor closes as if it saved. The computer keeps the old policy
and monitor.

### Claude workflow agents are refused every tool once the thread's turn ends

`packages/runtime/src/agents/providers/claude/claude.ts:667` (main-b1). Reproduced.

Start a Claude Workflow in a thread and let the turn end, or resume the thread from a background
notification. Every tool call of the workflow's agents fails with 'Permission denied in Dovo
Studio'.

## Medium severity

### The Brief access panel tells users to run dovo-brief-mcp, which no install provides

`apps/api/src/brief-mcp-cli.ts:14` (000-b1). Traced in source, not reproduced.

A user opens a Brief, section Access, creates a grant and copies the token. The panel says to
connect Cursor or Claude Desktop "via dovo-brief-mcp". The desktop app, the server archive, Homebrew
and npm contain no such command, so the grant cannot be used.

### macOS service with --host tailscale or netbird cannot find a VPN CLI in /usr/local/bin

`apps/api/src/index.ts:126` (000-b2). Reproduced.

On macOS, run dovo-server service install --host netbird (or tailscale) with the CLI in
/usr/local/bin, where both vendors put it. launchd starts the runtime with
PATH=/usr/bin:/bin:/usr/sbin:/sbin. discoverNetworks runs before the login shell PATH arrives, the
CLI is not found, resolveBindHost throws "No netbird address found" and the service exits and
restarts in a loop.

### server start and stop fail with "kill EPERM" when the saved PID now belongs to another user

`apps/api/src/server-manager.ts:46` (000-b3). Reproduced.

Run dovo-server start, then reboot. server-process.json stays, because only stopServer deletes it.
After the reboot a root process has that PID. dovo-server start calls processExists(pid),
process.kill(pid, 0) throws EPERM, and the command ends with "kill EPERM" until the user deletes the
file.

### A failed service install leaves service-launcher behind and blocks every retry

`apps/api/src/server-service.ts:417` (001-b1). Reproduced.

A packaged Linux server runs service install in a session without a systemd user bus. systemctl
--user daemon-reload (line 420) exits non-zero after the symlink was made (line 417) and before the
service record is written (line 421). The user fixes the session and runs service install again:
symlinkSync throws EEXIST. service remove cannot clean it up, because readService reports that no
service is registered.

### thread diff shows every file as added with no changes when the scan has no inline text

`apps/api/src/thread-cli.ts:162` (002-b1). Reproduced.

A turn edits three existing files, or one existing file larger than 64 KB. Then "dovo-server thread
diff \<id\>" prints "=== path (added, +0/-0) ===" and no diff for each such file, and --json reports
status added with 0 additions.

### thread start in a project subdirectory does not find the project on Windows

`apps/api/src/thread-cli.ts:126` (002-b3). Reproduced.

On Windows, run "dovo-server thread start fix the test" in C:\\work\\app\\src with a project at
C:\\work\\app. The thread starts in General instead of the project, or fails when no scratch project
exists.

### Feedback and suggestions always fail when the sharing service uses HTTP

`apps/artifact-server/src/sharing-viewer.tsx:280` (003-b1). Reproduced.

A reader opens a shared thread or Brief from an HTTP address on a LAN or VPN, for example
http://10.0.0.5:8082, and sends a suggestion. The browser has no crypto.randomUUID outside a secure
context, so the viewer makes an id such as my45q68h-5cbn0455. The server refuses it with 400 and the
reader sees "Could not reach Dovo Share. Try again." Each retry fails too.

### browsingData.remove with origins still wipes all history and downloads

`apps/desktop/electron/browser-extension-browser-apis.ts:780` (008-b1). Reproduced.

An extension with browsingData calls chrome.browsingData.remove(\{ origins: ["https://example.com"]
\}, \{ history: true \}) or adds downloads: true. runBrowsingDataRemoval uses validatedOrigins only
for clearStorageData; history.clear() then removes every visit of the profile and
downloads.erase(\{\}) removes every download record.

### browsingData.remove ignores since for cookies and site storage

`apps/desktop/electron/browser-extension-browser-apis.ts:765` (008-b2). Reproduced.

A "clear the last hour" extension calls chrome.browsingData.remove(\{ since: Date.now() - 3600000
\}, \{ cookies: true, localStorage: true \}). The code deletes all cookies and local storage of the
profile, so the user is signed out everywhere, and the call resolves as success.

### The first idle or lock event is dropped, and listeners alone never start polling

`apps/desktop/electron/browser-extension-browser-apis.ts:506` (008-b3). Reproduced.

An extension with the idle permission only calls chrome.idle.onStateChanged.addListener(...) to lock
its vault. The user locks the screen. syncIdleStates("locked") finds prev undefined, stores "locked"
and sends nothing. Idle transitions are never sent either, because ensureIdlePolling runs only from
queryState and setDetectionInterval.

### Folder sync drops remote edits to a pin and then overwrites them with the old version

`packages/extension-tasks/src/browser/browser-pane.tsx:5431` (009-b2). Reproduced. The file changed
after the audit, so check first that the bug still exists.

Computers A and B share pin P. On A the user edits the home page of P and syncs. B syncs: the merged
result has the new version, but B keeps showing the old one. When B syncs again it pushes its old
version with a newer clock, and the edit is gone from the folder.

### Words that contain "pin" or "code" turn ordinary numbers into one-time codes

`apps/desktop/electron/browser-otp.ts:14` (010-b3). Reproduced.

An open Gmail tab shows "Shipping 12345678 to you", "Shopping cart 1250 items" or "Postcode 1012
AB". The scan records 12345678, 1250 or 1012 as a code. "Copy OTP from page (sync to phone)" puts it
on the clipboard when it comes first.

### The reason that a policy file was refused never reaches anyone

`apps/desktop/electron/browser-policy.ts:991` (011-b5). Reproduced.

An administrator makes a typing error in browser-policy.json. Every page, download and Chrome launch
is blocked with "the managed browser policy file is invalid" and no detail. With reputation.failMode
"open", a feed that fails to load gives no sign at all.

### Translating a page cuts text nodes longer than 1200 characters

`apps/desktop/electron/browser-translate.ts:87` (012-b2). Reproduced.

A user translates an article that has a paragraph of 2000 characters without inline markup. The page
then shows the translation of the first 1200 characters and the rest of the paragraph is gone until
Show original.

### Passkey choice is dropped if the page finishes loading while the prompt is open

`apps/desktop/electron/browser.ts:699` (013-b1). Reproduced.

On macOS with both Touch ID and platform passkeys available, an HTTPS page calls
navigator.credentials.get() before its load event. The user picks "Touch ID on this Mac" after the
page finished loading. valid() is false, reply(undefined) runs and the site receives
NotAllowedError.

### Fill OTP never sees the current clipboard

`apps/desktop/electron/browser.ts:2199` (014-b1). Traced in source, not reproduced.

Clipboard history capture is off (the default). Copy "482910" from another app, right-click a text
input on a page in the Browser workspace. The menu has no "Fill OTP" item.

### Reading a local PDF for annotation fails on Windows

`apps/desktop/electron/browser.ts:4776` (014-b2). Traced in source, not reproduced.

On Windows, open C:\Users\me\report.pdf in the Browser workspace and choose to annotate it. The path
passed to readFile is "/C:/Users/me/report.pdf", which Windows resolves to an invalid path, so
pdf-read rejects.

### A failed runtime stop leaves the desktop in permanent "shutting down" state

`apps/desktop/electron/local-runtime.ts:871` (016-b1). Traced in source, not reproduced.

On Windows with WSL selected, the user switches to Native. stopWslChild does not see the exit within
15 seconds and rejects. pauseLocalRuntime has set quitting = true and never reaches quitting =
false, so each later runtime:connection call fails with "Dovo Studio is shutting down." while the
app and the WSL runtime still run. restartLocalRuntime (954-956) has the same sequence.

### A failed hourly update check discards a downloaded update

`apps/desktop/electron/updates.ts:155` (018-b1). Traced in source, not reproduced.

An update is downloaded and the person chose Later (state downloaded, progress 100). The next hourly
refresh() resolves a release, but the feed file download fails (latest.yml times out or returns 5xx,
or a managed feedUrl is unreachable off VPN). The state becomes \{status:'error'\} without version,
progress or message, so the restart action disappears and the next good check asks to download
again.

### Input popup drops "I replied in chat" and secret references

`apps/desktop/src/input-preview.tsx:150` (019-b1). Reproduced.

Turn on the input popup. Claude asks a question with unanswered support. Click "I replied in chat"
in the popup: the agent is told that the question was skipped. Second case: a secret question.
Choose "Use a secret reference", fill it in and send: the runtime receives an empty answer and
replies "Answer \<question\>", so the popup cannot send it.

### Android home widget reads the catalog from a folder nobody writes

`apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoTasksWidgetProvider.kt:47`
(021-b1). Traced in source, not reproduced.

An approval waits on a paired computer. The app writes catalog.json with attentionItems through
DovoKeyboardStore to noBackupFilesDir/dovo-keyboard. The widget opens
filesDir/dovo-keyboard/catalog.json, which does not exist, and always shows "Dovo · All clear" and
"Tap to start a new thread"; a tap opens dovo://new instead of dovo://agents.

### Quick Settings tile never shows waiting work

`apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoQuickStartTileService.kt:18`
(021-b2). Traced in source, not reproduced.

Same state as the widget bug: approvals wait, the user opens Quick Settings. File(filesDir,
"dovo-keyboard/catalog.json") does not exist, cachedWaitingCount returns 0, and the tile shows "Dovo
Thread" as inactive. A tap opens dovo://new.

### Deleting a synced clip while offline is forgotten and the clip comes back

`apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardClient.kt:328`
(021-b3). Traced in source, not reproduced.

Clipboard sharing is on. The phone has no route to the computer. The user deletes a synced clip in
the keyboard. The local entry goes, then the POST throws (connect or DNS failure) at line 320, so
the block at 329-334 that stores the id in pendingRemove never runs. The next sync that returns
entries (for example after a new clip is pushed) adds the deleted clip again.

### Auto share in the Android clipboard panel never finds a new clip

`apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt:2616`
(021-b4). Traced in source, not reproduced.

Auto share is on. The user copies text, opens the keyboard, and opens the clipboard panel.
onStartInputView (844) or the clipboard listener (513) already recorded the clip, so its id is in
beforeIds and newlyCaptured is empty. The clip reaches other devices only after the user opens Dovo
Studio or taps the arrow.

### A stalled GIF thumbnail blocks GIF insert, clip attach and saving of learned words

`apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt:3770`
(021-b5). Traced in source, not reproduced.

The user searches GIFs and the connection stalls. Up to 16 thumbnail loads wait in ioExecutor, which
has one thread, and URL.openStream has no timeout. A tap on a GIF shows "Loading GIF image…" until
every earlier thumbnail ends, and "Attach clip" stays on "Loading…". On a dead connection this has
no limit.

### Opening the Android keyboard marks a synced clip as local, so deleting it does not last

`apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoKeyboardStore.kt:297`
(021-b6). Traced in source, not reproduced.

The user shares a clip; it is now synced and still on the system clipboard. The next time the
keyboard opens, recordClipboard sets the clip back to source "local". The user deletes it in the
clipboard panel: wasSynced is false, so no removal goes to the vault. The clip stays on the other
devices and comes back on this phone with the next sync that returns entries.

### Android launcher shortcuts and Direct Share never receive threads

`apps/mobile/src/widgets/provider.tsx:46` (022-b2). Traced in source, not reproduced.

On Android with a running thread and one that needs input, publishShortcuts gets "[]" and 0. The
launcher shows "Check agents" instead of "1 need you" and the share sheet offers no thread.

### Android native browser cancels every confirm and prompt without showing it

`apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidWebKitBridge.kt:317`
(022-b3). Traced in source, not reproduced.

Open a page in a visible Android native tab and press a button that runs
`if (confirm("Delete?")) remove()`. No dialog appears, confirm returns false and the action never
runs. alert() messages also disappear.

### iOS keyboard forgets a deleted synced clip when the computer answers with an error

`apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift:815` (023-b2). Traced in source, not
reproduced.

Clipboard sharing is on. The user deletes a synced clip while the computer or its proxy answers 502
or 401. The clip leaves the local list, but its ID is not stored in pendingRemove. The next sync
that returns entries adds the clip again, on this phone and on the other devices it never left.

### A clip deleted in the iOS keyboard returns when the clipboard panel opens again

`apps/mobile/plugins/keyboard/ios/KeyboardSharedStore.swift:409` (023-b3). Traced in source, not
reproduced.

The user copies a text, opens the clipboard panel and deletes that clip. The text is still on the
system pasteboard. The user closes the panel and opens it again: the clip is back with a new ID.
With auto share on, that new ID is not in beforeIds, so the text that the user just deleted is also
sent to the paired devices.

### The "Run Scheduled Task" shortcut ignores its Automation ID

`apps/mobile/plugins/DovoAppShortcuts.swift:238` (023-b4). Traced in source, not reproduced.

The user adds "Run Scheduled Task" in Shortcuts and enters an automation ID. Dovo Studio opens the
list of all automations; the chosen one is not opened, selected or run.

### Auto-share skips clips that the keyboard captured when it appeared

`apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift:4448` (024-b1). Traced in source, not
reproduced.

Encrypted clipboard sync and auto-share are on. The user copies text in Safari, then opens the
keyboard in Notes and taps Clipboard. The clip is listed but not sent to the paired computer.

### Android Direct Share targets are missing from every build

`apps/mobile/plugins/with-share-extension.ts:115` (025-b2). Reproduced.

Share a link on Android. DovoShareInbox publishes thread shortcuts with category
com.dovo.studio.category.SHARE\_TARGET, but the packaged shortcuts.xml declares no share-target, so
Android does not offer the threads.

### The Watch complication is embedded in the iPhone app instead of the Watch app

`apps/mobile/plugins/with-watch-app.ts:251` (025-b3). Reproduced.

Build with DOVO\_WATCH\_ENABLED=1 and DOVO\_WATCH\_WIDGET\_ENABLED=1. DovoWatchWidget.appex goes
into the PlugIns folder of DovoStudio.app, and DovoWatch.app contains no extension, so watchOS has
no complication to show.

### Retrying a Watch thread start after a lost response reports a failure

`apps/mobile/plugins/watch/watchos/DovoWatchApp.swift:762` (025-b4). Traced in source, not
reproduced.

The Watch sends a start, the runtime creates the thread, and the response is lost. The app keeps the
draft. Retry sends the same task and message IDs with a new createdAt, and the runtime answers 409
"This thread already started with a different draft". The draft can never succeed. The same happens
when the relay reply is lost and the Watch falls through to direct HTTP.

### Watch code does not recognize Dovo Connect addresses

`apps/mobile/plugins/watch/ios/DovoWatchBridge.swift:192` (025-b5). Traced in source, not
reproduced.

A computer is paired over Dovo Connect, so its address is http://\<64 hex\>.p2p.invalid. A Watch
start sends plain HTTP to that host and shows a DNS error instead of the "pair over LAN or VPN"
text. The Watch app also tries it directly and never reaches the iPhone queue. LAN addresses in
alternateAddresses are ignored.

### Threads started from the Watch drop the arguments of a custom agent command

`apps/mobile/plugins/watch/ios/DovoWatchBridge.swift:242` (025-b6). Traced in source, not
reproduced.

An agent uses a custom ACP command with arguments. The same model started from the Watch or the
Watch Siri intent sends a harness without args, so the runtime launches the bare command.

### A queued Watch approval or answer that fails is dropped without notice

`apps/mobile/plugins/watch/ios/DovoWatchBridge.swift:761` (025-b7). Traced in source, not
reproduced.

The iPhone is out of reach, so the Watch queues a reply and hides the question. The iPhone delivers
it later while the computer is offline. The error is discarded with try?, and the Watch keeps the
item hidden until the app restarts.

### Agent editor hides every ACP install and registry error

`apps/mobile/src/agents/acp-registry.tsx:372` (026-b1). Traced in source, not reproduced.

Open an ACP agent in the mobile agent editor (showRegistry=\{false\}) and press "Check installation
/ update" while the runtime cannot reach the registry. The request fails, the button becomes active
again and no message appears. A failed installation list also shows nothing except "Saved
installation (not listed)".

### Opening a history entry or bookmark of a pinned tab creates another pinned tab

`apps/mobile/src/browser/browser-state.ts:220` (029-b1). Reproduced.

Pin a tab with home https://home.test/, browse to /a and then /b in it, open History and tap /a.
Expected: a normal tab with /a. Result: a second pinned tab with homeUrl https://home.test/ that
cannot be closed until it is unpinned. A page bookmarked while its tab was pinned does the same.

### A link preview from a shared computer tab shows and closes its opener instead

`apps/mobile/src/browser/browser-screen.tsx:2104` (029-b2). Traced in source, not reproduced. The
file changed after the audit, so check first that the bug still exists.

Open a dovo:// link to a paired computer tab (remoteTargetId "workspace:X") on the phone, then tap a
link that opens a new window. The preview tab shows page X again instead of the new page. Closing
the preview asks the computer to close X when it is idle.

### Step inputs come from the saved automation, not from the edited draft

`apps/mobile/src/jobs/automation-editor.tsx:570` (030-b3). Reproduced.

Edit an existing automation with Trigger, Task A. Press "Add task". In the new step, the choice "Use
result from Task A" is missing. After you move steps, the choices still show the old order; choosing
one gives the save error "Choose connected preceding tasks as inputs".

### One keyboard link pushes its screen twice while the app runs

`apps/mobile/src/keyboard/keyboard-bridge.ts:297` (030-b5). Traced in source, not reproduced.

The app runs in the background. In the system keyboard, open a created thread
(dovo://keyboard-thread?...). handleUrl runs once for the url event and once for onURLReceived, so
router.push adds the thread twice and Back shows it again. Expo Router also handles the same url
event itself.

### Deleting a synced clip while the computer is offline is undone by the next sync

`apps/mobile/src/screens/keyboard-settings.tsx:153` (030-b6). Reproduced.

Clipboard sharing is on and the selected computer is offline. Delete a synced clip. Later the
computer is online and its clipboard changes: the deleted clip returns.

### Android approvals in the background have no Allow or Deny buttons

`apps/notification-relay/src/delivery.ts:55` (031-b1). Reproduced.

An agent asks for approval while the Android app is in the background or closed. The relay sends an
FCM message with a notification block. Android draws it itself, so the user sees a plain
notification without actions. iOS shows Allow once, Allow for this thread and Deny.

### Android draws foreground approval and finished pushes without the visibility rules

`apps/mobile/modules/dovo-question-notifications/android/src/main/java/expo/modules/dovoquestions/DovoQuestionNotificationsModule.kt:126`
(031-b2). Reproduced.

The Android app is open on the thread that finishes, or on the approval card itself. The push still
posts a system notification. Its text is generic ("Dovo · Finished", "Thread finished."), because
the relay puts title and message in the data only for questions. A finished push from a computer
whose notifications were turned off is shown too.

### Desktop calls installed plugins missing while the plugin list loads or after it fails

`packages/extension-agents/src/resources/plugin-activations.tsx:67` (032-b1). Traced in source, not
reproduced. The file changed after the audit, so check first that the bug still exists.

An organization or project has a saved plugin choice, for example tracker@market on. Open its
settings on desktop while /api/agents/plugins is in flight, or let that request fail. `installed` is
undefined, so `!installed?.some(...)` is true for every saved choice. The panel lists each one as
'On here, but not installed on this computer. It has no effect until you install it.' with a Remove
choice button. After a failure the text stays.

### Every re-render of the PR screen reloads artifacts and resets the chosen version

`apps/mobile/src/scm/pulls/detail/use-pull-detail.ts:459` (036-b1). Traced in source, not
reproduced.

Open the Artifacts tab of a GitHub PR, select an artifact with two versions and press v1. Any
re-render of PullDetail, for example a snapshot update because a thread is running, switches the
view back to the latest version and sends the list and detail requests again.

### Quick approve always fails for a PR opened by URL and ignores the chosen account

`apps/mobile/src/scm/pulls/detail/pull-detail.tsx:909` (036-b2). Traced in source, not reproduced.
The file changed after the audit, so check first that the bug still exists.

Open a PR by its URL, so repositoryId is 'https://github.com/o/r/pull/7', and press quick approve on
the Checks tab. The alert says 'Approval failed: Repository not found.' For a saved project opened
with another connectionId, the approval is sent with the project's default account, not the one
shown.

### A PR for Gitea or Forgejo cannot be created on the phone when drafts are the default

`apps/mobile/src/scm/pulls/list/create-pull.tsx:275` (037-b1). Reproduced.

Turn on the draft pull request default in Settings, open Create pull request for a Gitea or Forgejo
project, fill in the form and submit. The form hides the Draft switch because the provider does not
support it, but still sends draft: true. The runtime answers that the server does not expose draft
creation, and the form offers no way to turn draft off.

### Sending a brief comment on mobile always fails with 404

`apps/mobile/src/screens/briefs.tsx:151` (039-b1). Traced in source, not reproduced. The file
changed after the audit, so check first that the bug still exists.

Open Briefs on the phone, type a comment and tap Send. The app posts to /api/briefs/comment/add. The
runtime has no such route, so it answers 404 "Brief endpoint not found." and the comment is never
saved.

### Switching briefs keeps the old brief on screen and a late reply can replace the new one

`apps/mobile/src/screens/briefs.tsx:91` (039-b2). Traced in source, not reproduced. The file changed
after the audit, so check first that the bug still exists.

Select brief A, then B on a slow link. The picker shows B while the title, decisions and buttons are
still from A, and busy is false, so "Accept locally" or Send acts on A. If the reply for A arrives
after the reply for B, the screen stays on A while the picker shows B.

### Tapping the Pinned header does not collapse pinned threads, and can leave them hidden

`apps/mobile/src/screens/tasks.tsx:592` (041-b1). Reproduced. The file changed after the audit, so
check first that the bug still exists.

Pin a thread and open Threads. Tap the Pinned header. sectionKey('pinned') is not in the list at
590, so it returns 'none:pinned'. The chevron and accessibilityState change to collapsed, but the
rows stay, because listItems tests collapsed.has('pinned') at 390. Reverse case: collapse Pinned in
the Workspace overview, which saves the key 'pinned' in the same preference. Threads then hides the
pinned rows, shows the header as expanded, and a tap only adds 'none:pinned', so the rows cannot
come back from this screen.

### More \> Bots and Quick Open \> Bots open the Threads list

`apps/mobile/src/shell/workbench.tsx:655` (042-b1). Traced in source, not reproduced.

On a phone with a Bots-capable computer and the Bots overview enabled, open More and tap Bots (or
search "Bots" in Quick Open). more-actions.ts:46 and quick-open.tsx:434 call navigate('bots'). The
app goes to /, not to /bots.

### A failed answer to an extra question clears the typed text without an error

`apps/mobile/src/tasks/competitive-mobile-ui.tsx:131` (042-b3). Traced in source, not reproduced.

Two questions are pending and the phone loses its connection. The user types a reply in the second
card and taps Send. The request fails, the field is empty, and no message appears.

### Extra question cards skip the first question and repeat the shown one

`apps/mobile/src/tasks/detail/task-questions.tsx:111` (042-b4). Traced in source, not reproduced.

Question A is non-blocking and first, question B is blocking and second. The main card shows B
because it prefers a blocking question. The extra cards use pendingIds.slice(1), which is B again,
and A is not shown.

### Removing a widget always shows a decode error although the removal worked

`packages/extension-tasks/src/chat/thread/thread-agent-widgets.tsx:78` (078-b1). Reproduced. The
file changed after the audit, so check first that the bug still exists.

A thread has two agent widgets. Select the trash button on one. The runtime removes it and the
widget disappears, but the section shows an error for the missing ok field. With one widget the
whole section disappears, which hides the error.

### Multiplying three numbers with spaces shows a cron schedule instead of the result

`packages/studio-shell/src/launcher-utilities.ts:2402` (186-b1). Reproduced.

Open the launcher and type `2 \* 3 \* 4`. The result row says "At minute :02 of every hour on day 3
of month on Thu". The answer 24 does not appear. `5 \* 10 \* 2` does the same.

### Dates outside the JavaScript range throw while the launcher renders

`packages/studio-shell/src/launcher-utilities.ts:2237` (186-b2). Reproduced.

Type `now + 99999999999 days` in the launcher, or open the text actions on a JWT whose exp is
9999999999999. The whole launcher is replaced by "This view could not load" until the user selects
Retry view.

### Recent chats say "this app session" but are stored across restarts

`packages/studio-shell/src/quick-ai.tsx:452` (186-b4). Reproduced. The file changed after the audit,
so check first that the bug still exists.

Ask Quick AI a question, quit the app and start it again. The chat is still in the list under
"Recent · this app session".

### Documented native mobile checks stop at their first step: the "More" tab is gone

`apps/mobile/maestro/pulls.yaml:6` (236-b1). Traced in source, not reproduced.

Run any command from docs/product-guide.md:560-563 or docs/design/source-navigation.md:110-139, for
example `node scripts/verify-mobile-pulls.mjs \<UUID\>`, against a current build. The flow waits 15
seconds for the tab "More" and fails, whatever the state of the feature under test.

### Documented desktop checks write into the real Dovo dev profile, not an isolated one

`scripts/verify-daily-workflow.cjs:19` (s-scripts-b1). Traced in source, not reproduced.

A developer builds the app and runs the verify-daily-workflow.cjs check from
docs/product-guide.md:877, which promises "isolated data". The script calls app.setPath("userData",
temporary folder) and then imports main.js. For an unpackaged app without --user-data-dir,
main.ts:141-155 sets userData back to "Dovo Studio (Dev)" in the application data folder, and
main.ts:140 uses ~/.dovo-dev as the data root. The script then saves scripts/fixtures/codex.cjs as
the Codex command and creates a "Daily project" repository, an agent and a task in the developer's
own dev data. It later fails at click("Tasks") and does not undo these writes.

### The "Pool remote MCP connections" switch does nothing

`packages/extension-runtime/src/runtime-preferences.tsx:304` (s-unused-files-b2). Traced in source,
not reproduced. The file changed after the audit, so check first that the bug still exists.

Open runtime settings and turn "Pool remote MCP connections" off, then on, with two threads on the
same remote MCP server. Connections do not change in either state, and POST /api/mcp/pool/stats
returns pools: [].

### Background compaction starts but never compacts

`packages/runtime/src/agents/execution/run-turn.ts:1477` (s-unused-files-b3). Traced in source, not
reproduced. The file changed after the audit, so check first that the bug still exists.

A Claude thread passes the usage threshold during a turn. The coordinator records "Compaction fork
did not return a session ID" and the next turn over the limit still replaces the session. On Codex
and OpenCode the state returns to idle and no compaction request is sent.

### Terminal account failover is never evaluated

`packages/runtime/src/services.ts:648` (s-unused-files-b4). Traced in source, not reproduced. The
file changed after the audit, so check first that the bug still exists.

A terminal agent reaches its account usage limit while a second account is available and the
failover setting is on (the default). The terminal stays on the exhausted account.

### Warm-cache compaction for scheduled threads never runs

`packages/runtime/src/services.ts:651` (s-unused-files-b5). Traced in source, not reproduced. The
file changed after the audit, so check first that the bug still exists.

enableWarmCacheCompaction is true (the default). A continuing Claude scheduled thread finishes and
its next run is hours away. No quiet /compact runs, so the next run pays for the full uncached
context.

### No harness can reach servers added to the MCP gateway

`packages/runtime/src/mcp-oauth/gateway.ts:324` (s-unused-files-b6). Traced in source, not
reproduced.

Set enableMcpGateway, import a Linear MCP server into the gateway and start a Claude thread. The
thread does not get the Linear tools.

### Thread groups can be created but no client shows them

`apps/mobile/src/workspace/thread-group-section.tsx:1` (s-unused-files-b7). Traced in source, not
reproduced.

An agent calls thread\_grouping with create\_group for three threads. The runtime stores the group
and sends it in the snapshot. Desktop, web and mobile show the same flat list as before.

### Opening a saved issue or pipeline deletes its offline copy

`packages/extension-scm/src/work/content.tsx:346` (main-b3). Reproduced. The file changed after the
audit, so check first that the bug still exists.

Open an issue or pipeline that is saved for offline use, on phone or desktop. The page also reads
the cache entry of the other mode with the wrong schema, and readEffect deletes any entry that does
not decode. The next time without a connection, the saved copy is gone.

## Low severity

### Packaged dovo-server prints pnpm commands that its users do not have

`apps/api/src/server-manager.ts:110` (000-b4). Reproduced.

With a Homebrew install, run dovo-server stop and then dovo-server status: it prints "Runtime is
stopped. Run pnpm server start with the same --data-dir." dovo-server pair --manual prints "run pnpm
pair devices and pnpm pair approve \<request-id\>".

### Dollar signs in systemd arguments are not escaped

`apps/api/src/server-service.ts:64` (001-b2). Reproduced.

service install with a data directory that contains $\{NAME\}. The unit file keeps $\{NAME\} in
ExecStart, systemd replaces it with an environment value or nothing, and the service starts with the
wrong launcher path or --data-dir.

### Abandoning OOM protection also raises the score of the systemd user manager

`apps/api/src/server-service.ts:326` (001-b3). Traced in source, not reproduced.

Protection was enabled, then the host starts without a readable unified cgroup for the service (for
example a switch to cgroup v1). releaseChildOomProtection calls abandon(), which writes the child
score to every protected PID. For a service started by systemd, process.ppid is the systemd --user
process, so its oom\_score\_adj goes from 100 to 200 and the manager of all user services becomes an
easier OOM target.

### thread diff counts one line too many for added and deleted files

`apps/api/src/thread-cli.ts:161` (002-b2). Reproduced.

An agent adds a file with the text "a\nb\n". thread diff --stat prints +3; the desktop app prints
+2.

### Thread commands report an unreadable connection file as a stopped runtime

`apps/api/src/thread-cli.ts:89` (002-b4). Reproduced.

The runtime runs, but runtime-connection.json is not readable for this user or is damaged. "thread
list" says "No running Dovo runtime found" and tells the user to start the server.

### Self-hosted Connect ignores the documented sharing and organization settings

`apps/connect-server/compose.yaml:10` (003-b2). Reproduced.

An operator sets DOVO\_SHARING\_ORIGIN and DOVO\_SHARING\_SERVICE\_KEY, or
DOVO\_ORGANIZATIONS\_FILE, in apps/connect-server/.env and runs the documented docker compose
command. Compose does not pass these variables to the container, so Connect uses the artifact
service for sharing and offers no organization sign-in. No error is shown.

### A malformed computer id returns 502 and not 400

`apps/connect-server/src/account-api.ts:132` (003-b5). Reproduced.

A signed-in client sends DELETE /v1/servers/%E0%A4%A. decodeURIComponent throws URIError, and
Connect answers 502 "Account service could not complete this request. Try again."

### Offline settings story selects an agent ID as the computer and never shows offline

`apps/design-system/src/desktop-settings.stories.tsx:211` (005-b1). Traced in source, not
reproduced. The file changed after the audit, so check first that the bug still exists.

Open Dovo/Settings/Desktop settings, Offline Computer Settings. initialRuntimeId is 'preview-codex',
which is an agent ID in composer-fixture.tsx:33. The only runtime source has the ID
'http://preview.local:51464', because runtimeProfile() uses url.origin. HostSettingsPage finds no
source and shows 'Selected computer unavailable' and 'Choose a saved computer to change these
settings.' The offline notice, the Retry connection button and its error, which the story text
promises, never render.

### Reset in the older-runtime permission story switches to a different policy

`apps/design-system/src/interaction.stories.tsx:323` (006-b1). Traced in source, not reproduced.

Open Dovo/Interactions, story PermissionProviderBoundaries. It shows a saved policy with permission
'ask'. Press "Reset local example". The example now shows permission 'workspace-write', which was
never the starting value, and there is no way back except a reload.

### chrome.action.disable() has no effect on the toolbar button

`apps/desktop/electron/browser-extension-browser-apis.ts:968` (008-b4). Traced in source, not
reproduced.

An extension calls chrome.action.disable(tabId) for pages it does not support. isEnabled then
returns false, but the button in Studio still opens the popup or fires onClicked.

### Recovering a damaged download store makes the kept files impossible to open

`apps/desktop/electron/browser-downloads.ts:94` (008-b5). Reproduced.

browser-downloads/work.json has one invalid record beside valid completed ones. salvageStore keeps
the valid items but returns no fileIdentities or resumeMetadata. After startup every kept download
throws "The original downloaded file could not be verified" on open and removeFile, and interrupted
ones lose resume.

### A retried download saved outside Downloads can no longer resume

`apps/desktop/electron/browser-downloads.ts:884` (008-b6). Reproduced.

The user retries an interrupted download. browser.ts:3264 calls downloads.download(\{ url, saveAs:
true \}) and the user picks ~/Documents/x.iso in the native dialog. The network drops halfway. The
record shows canResume false, although the first attempt, started by the website to the same folder,
would be resumable.

### tabGroups.move reverses the tabs of a group

`apps/desktop/electron/browser-extension-extended-apis.ts:690` (009-b5). Reproduced.

Tabs 1 and 2 are in one group. An extension calls chrome.tabGroups.move(id, \{ index: 0 \}). The tab
strip then shows 2, 1.

### cookies.onChanged sends causes that Chrome does not have

`apps/desktop/electron/browser-extension-extended-apis.ts:1366` (009-b6). Traced in source, not
reproduced.

A site sets a new cookie. A sync extension that waits for changeInfo.cause === "explicit" gets
"inserted" and ignores the change.

### Webmail hosts webmail.\*, mail.zoho.\* and roundcube.\* never match

`apps/desktop/electron/browser-otp.ts:19` (010-b4). Reproduced.

shouldAutoScanTabForOtp('https://webmail.example.com/', 'Inbox') and the same for
https://mail.zoho.com/ return false, so these inboxes are not scanned.

### Passwords for http://[::1] can never be saved

`apps/desktop/electron/browser-passwords.ts:43` (010-b5). Reproduced.

Sign in on a local site at http://[::1]:3000. The preload sends the credential, but no save prompt
appears, and an explicit save fails with "Saved passwords require HTTPS or localhost."

### Removed history entries in Chrome sessions are read from the wrong command

`apps/desktop/electron/browser-profile-import-snss.ts:26` (011-b2). Reproduced.

A tab has pages 0 to 3. Chrome removes entries 1 and 2 and then selects index 1, which is now the
old page 3. The import returns the old page 1.

### Pinned state and groups of recently closed Chrome tabs are never found

`apps/desktop/electron/browser-profile-import-snss.ts:34` (011-b3). Reproduced.

Import a Tabs\_\* file with a closed tab that was pinned or in a group. The tab arrives with no pin
and no group.

### Protocol handlers from http://[::1] are ignored

`apps/desktop/electron/browser-protocol-handlers.ts:61` (011-b6). Reproduced.

A local web app at http://[::1]:3000 calls navigator.registerProtocolHandler("mailto", "/c?to=%s").
No prompt appears. The same app at http://localhost:3000 works.

### Browser storage and folder sync refuse every call from the development server

`apps/desktop/electron/browser-storage-ipc.ts:37` (012-b4). Reproduced.

A developer runs Studio with VITE\_DEV\_SERVER\_URL. Each browser:storage call throws Untrusted
browser storage caller, which the renderer swallows, so tabs never reach SQLite. Folder sync fails
the same way.

### Tab eviction tests depend on the free memory of the computer that runs them

`apps/desktop/electron/browser.test.ts:966` (013-b2). Reproduced.

Run browser.test.ts on a Linux host with MemAvailable below 15 percent of total. "bounds inactive
views and expires them" expects 4 closes after 9 shows, but the limit per window falls from 4 to 2
and 6 views close.

### No app context for windows whose WM\_CLASS has non-ASCII characters

`apps/desktop/electron/launcher-context.ts:551` (015-b1). Reproduced.

On X11, turn on "Use context from the previous window", focus an app whose WM\_CLASS contains a
non-ASCII letter, and open the launcher. The launcher never shows the app as context, although the
window is still open.

### Find files never shows Keynote documents

`apps/desktop/electron/launcher-files.ts:401` (015-b2). Reproduced.

On macOS, search for "deck" with ~/Documents/deck.key, deck.pages and deck.numbers present. The
Pages and Numbers files appear. The Keynote file does not, and the launcher gives no reason.

### A renderer reload restores a minimized main window without any link to open

`apps/desktop/electron/main.ts:337` (016-b2). Traced in source, not reproduced.

The main window is minimized and its renderer crashes. The handler at 603 reloads it, the workbench
mounts and sends links:ready, and deliverExternalLinks restores and shows the window with an empty
link queue.

### Missing macOS accessibility permission is reported as a changed target

`apps/desktop/electron/palette-apps.ts:1154` (017-b4). Traced in source, not reproduced.

With a captured target, the first attempt returns still-self because Dovo is still frontmost. After
deactivateApp the second attempt returns accessibility-denied. The final reply looks only at
first.reason, so it says target-verification-failed and the launcher shows the text for a changed
window instead of the text about permission.

### A second pop-out request resolves without a window when the first load fails

`apps/desktop/electron/thread-window.ts:84` (018-b2). Traced in source, not reproduced.

Request a pop-out twice for one thread while its window loads, and the load rejects. The first call
throws and destroys the window. The second call awaits ready (which swallows the error), then
focus() returns because the window is destroyed, and the request reports success with no window
open.

### A failed answer to a question shows its error twice in the input popup

`apps/desktop/src/input-preview.tsx:215` (019-b2). Traced in source, not reproduced.

Open a question in the popup and press Send answers just after the computer lost its network, while
the popup still shows it as connected. The request fails. The form shows the error and the popup
shows the same error again below the footer.

### Permissions check hides the reason when Electron cannot start

`apps/desktop/scripts/check-browser-permissions-native.mjs:167` (019-b3). Reproduced.

Run test:browser-permissions:native on Linux without a display and without xvfb-run. The output is
an uncaught ENOENT for stage.txt and not "spawnSync xvfb-run ENOENT".

### Native navigation stories miss the Browser and Terminal tabs and six menu pages

`apps/mobile/.rnstorybook/stories/screens-shell.stories.tsx:4` (019-b4). Traced in source, not
reproduced.

Open "Dovo/Mobile/Native navigation" in the native catalog. The tab bar shows Threads, PRs and New
thread. The app also shows Browser and Terminal, which are on by default. Bots, Dashboards and
Workspace lead to a missing route.

### Late spell-check results are applied to the next word

`apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoInputMethodService.kt:1321`
(020-b2). Traced in source, not reproduced.

Type "teh", then one more letter before the spell checker answers. refreshSuggestions raises
spellRequestGeneration and spellRequestWord for the new word. The answer for "teh" then arrives, and
onGetSentenceSuggestions reads the new generation and the new word, so the guards in
mergeSystemSpellSuggestions pass. The strip shows corrections for the old word, and the autocorrect
candidate can come from them, until the next answer arrives.

### Pasting an image above 12 MB on iOS does nothing and shows no message

`apps/mobile/modules/dovo-composer-input/ios/DovoComposerInputModule.swift:128` (020-b3). Traced in
source, not reproduced.

Copy a 15 MB PNG and choose Paste in the message field. canPerformAction offers Paste because the
pasteboard has an image. paste() skips each type above 12 MB, finds no text and returns.

### Keyboard Quick AI ignores quickAiSupported of an older runtime

`apps/mobile/modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/KeyboardRuntimeClient.kt:25`
(021-b7). Traced in source, not reproduced.

The selected computer runs an older runtime without Quick AI. The app writes quickAiSupported: false
and an empty quickAiModels list. The keyboard still offers all Quick AI actions and sends GET
/api/desktop/quick-ai, and the user sees the raw 404 text instead of a message about an update.

### Android child tab keeps desktop mode that the app does not know about

`apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/AndroidBrowserEngine.kt:436`
(022-b4). Traced in source, not reproduced.

Turn on the desktop site in an Android tab and open a target=\_blank link. The child shows the
desktop page, but its menu says desktop mode is off. The first tap on the toggle turns it "on" and
nothing reloads; a second tap is needed to reach the mobile site.

### Android browser ignores a changed bottom inset until the next layout

`apps/mobile/modules/dovo-webkit-browser/android/src/main/java/expo/modules/dovowebkitbrowser/DovoWebKitBrowserModule.kt:355`
(022-b5). Traced in source, not reproduced.

A native tab is visible and the floating address bar changes height, for example when the keyboard
opens. The bottomInset prop changes but the web view keeps its old height, so the bar covers page
content or leaves a gap.

### iOS keyboard Quick AI ignores quickAiSupported of an older runtime

`apps/mobile/plugins/keyboard/ios/KeyboardRuntimeClient.swift:77` (023-b5). Traced in source, not
reproduced.

The selected computer runs a runtime without Quick AI. The app writes quickAiSupported: false and no
quickAiModels. The keyboard still offers every Quick AI action, sends GET /api/desktop/quick-ai and
shows the raw 404 text.

### First retry after the mic page crashes always fails after 4 seconds

`apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift:2411` (024-b2). Traced in source, not
reproduced.

The WebKit process ends while recording. The keyboard shows "Microphone interrupted. Try again." The
user taps the mic. It shows "Starting mic..." for 4 seconds, then "Couldn't start mic. Tap to
retry."

### Prompt panels keep the URL or email bottom row of the field behind them

`apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift:4472` (024-b3). Traced in source, not
reproduced.

Focus a URL field, so the bottom row shows / and a period, then open New Thread. The row should
become the normal one while typing the prompt, but it keeps the URL keys.

### On-device dictation uses US English when English (UK) is selected

`apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift:2291` (024-b4). Traced in source, not
reproduced.

Set the dictation language to English (UK) (en-GB) and dictate on the phone. Apple Speech runs with
en-US.

### The model chosen on the Watch is lost after a restart

`apps/mobile/plugins/watch/watchos/WatchStartThreadView.swift:357` (025-b8). Traced in source, not
reproduced.

Pick another model on the Watch and reopen the app after watchOS ends it. The app shows the
previously saved or default model.

### An answer with no available route ends without a message

`apps/mobile/plugins/watch/watchos/DovoWatchApp.swift:709` (025-b9). Traced in source, not
reproduced.

Tap a quick reply before the WatchConnectivity session is active, with no direct address. Nothing is
sent and no error appears.

### Mobile connection check ignores the agent environment and executable path

`apps/mobile/src/agents/acp-registry.tsx:778` (026-b2). Traced in source, not reproduced.

An ACP agent has env API\_KEY=... (or an env secret or executable path) and an installation that
needs it. Press "Check connection" in the mobile editor: the request has no env, so the check fails
or lists other models, although threads with this agent work.

### Switching the API key back on for Anthropic selects OPENAI\_API\_KEY

`apps/mobile/src/agents/title-settings.tsx:203` (026-b3). Traced in source, not reproduced.

In Titles & dictation choose Anthropic API, set API key to "No key", then back to "Host or vault
reference". The reference becomes OPENAI\_API\_KEY, so a save sends the OpenAI key of the host to
api.anthropic.com and title generation fails.

### Favorites of installed ACP agents show as false models of the custom ACP entry

`apps/mobile/src/agents/harness-model-picker.tsx:304` (026-b4). Traced in source, not reproduced.
The file changed after the audit, so check first that the bug still exists.

Mark model gemini-pro of installed ACP agent "gemini" as favorite. Open the picker in a new thread
whose harness is a custom ACP command. Favorites shows a second row named after "gemini:gemini-pro"
under ACP, and a tap sets that text as the model of the custom command.

### A single failed sign-in poll leaves an error on screen after sign-in succeeds

`apps/mobile/src/agents/acp-registry.tsx:447` (026-b5). Traced in source, not reproduced.

During ACP browser sign-in one status request times out while the runtime stays connected. The next
poll succeeds and the state becomes completed, but the timeout text stays below the sign-in until
the user presses Refresh.

### Android tells the user to update the app to see certificates, but no update has them

`apps/mobile/src/browser/browser-certificate-sheet.tsx:60` (028-b1). Traced in source, not
reproduced.

On an Android phone with multi-profile WebView, open an HTTPS page in a local Browser tab, then
Browser options and Site information. The sheet says "Update Dovo Studio to inspect website
certificates on this device." on the newest build.

### A native tab that is opening or failed to open reports a wrong desktop-site reason

`apps/mobile/src/browser/browser-page-tools.ts:87` (028-b2). Traced in source, not reproduced.

On Android, let a native tab fail to open (the screen shows the open error and Retry native tab),
then open Browser options. Under the disabled "Request desktop site" it says "Desktop site is not
available in the native iOS WebKit browser yet." On iOS the same text appears, although iOS supports
it.

### Opening a link to a settled or snoozed computer tab leaves it settled or snoozed

`apps/mobile/src/browser/browser-workspace.tsx:86` (029-b3). Reproduced.

A computer tab was settled two hours ago and "close settled tabs" is set to one hour. Follow a
dovo:// browser link to it, then switch to another tab. The next 30-second cleanup closes the tab
that was just used. While open it is also listed under Settled, not Active.

### A computer tab link does nothing and shows no message when 100 tabs are open

`apps/mobile/src/browser/browser-workspace.tsx:94` (029-b4). Traced in source, not reproduced.

With 100 browser tabs, tap a dovo:// link to another computer tab. The app goes to the browser and
shows the old active tab without an explanation.

### Reload in Browser options opens the typed address instead of reloading

`apps/mobile/src/browser/browser-screen.tsx:2559` (029-b5). Traced in source, not reproduced. The
file changed after the audit, so check first that the bug still exists.

On an open page, type "foo" in the address bar, leave the field without submitting, open Browser
options and tap Reload. The tab leaves the page and searches for "foo".

### Restore errors show a raw "Error: " prefix on mobile

`apps/mobile/src/jobs/restore-definition.tsx:77` (030-b7). Reproduced.

Press "Restore definition from this run" for an automation that was deleted. The screen shows
"Error: Automation no longer exists".

### RRULE presets show as raw rule text in automation lists

`apps/mobile/src/jobs/linear-flow.ts:89` (030-b8). Reproduced.

With a runtime that has automationRruleSupported, choose "Monthly · 1st Monday at 09:00" in the
mobile editor and save. The automation row and card show "FREQ=MONTHLY;BYDAY=1MO;BYHOUR=9;BYMINUTE=0
· Europe/Amsterdam".

### Saved prompts never appear as keyboard snippets

`apps/mobile/src/keyboard/keyboard-store.ts:513` (031-b3). Traced in source, not reproduced.

The user saves a prompt for a project or in Task defaults and opens the Dovo keyboard. The snippet
list has only snippets that were added by hand in keyboard settings.

### Mobile shows 'Not signed in' when the OAuth status read fails

`apps/mobile/src/resources/mcp-oauth.tsx:69` (032-b2). Traced in source, not reproduced.

An MCP server on the computer is signed in with OAuth. Open its editor on the phone and let the
status request fail once (timeout or a runtime error). The error is swallowed, status stays
undefined, and the screen says 'Not signed in on \<computer\>.' with a Connect action.

### A dry-run result from one hook is shown when another hook is opened

`apps/mobile/src/resources/hook-settings.tsx:236` (032-b3). Traced in source, not reproduced.

Edit hook A, select Dry run, read 'Passed (Bash): ...', close the sheet, then select Add hook or
Edit hook B. The new sheet shows the 'Passed' text of hook A although hook B never ran.

### Catalog sheet can stay busy and undismissable if the connection updates during a detail read

`apps/mobile/src/resources/catalog-picker.tsx:400` (032-b5). Traced in source, not reproduced.

Registry source Smithery, select a server, and before its detail request returns the saved profile
object changes (for example account recovery or route discovery saves a new address). `call` depends
on `profile`, so the effect at 86 runs again and increments generation. The detail read then finds
id !== generation.current and never calls setDetailsLoading(false). `busy` stays true: Search
results is disabled and the Sheet ignores close.

### Unreadable saved workspace edits are skipped without telling the user

`apps/mobile/src/runtime/connection/mutation-storage.ts:106` (032-b6). Traced in source, not
reproduced.

A recovery record on the phone is damaged. The recovered-edits panel in Devices lists the other
edits, or none, as if nothing was lost. Before 4d7c6db21 the read failed and the error reached the
caller. The count that could explain it, lastCorruptRecoveryCount, has no reader.

### Phone hides why Create on GitHub is missing when the Git status request fails

`apps/mobile/src/scm/connections/create-github.tsx:66` (035-b2). Traced in source, not reproduced.

The runtime answers /api/scm/repositories/git-status with an error, for example because the project
folder was moved or Git refuses it. The phone keeps available false, so the Create on GitHub button
never appears and no message explains it.

### The comments summary shows a false "not available" message for Azure DevOps PRs

`apps/mobile/src/scm/pulls/detail/pull-detail.tsx:316` (036-b3). Traced in source, not reproduced.
The file changed after the audit, so check first that the bug still exists.

Open an Azure DevOps PR with an inline comment and press Comments in the readiness panel. The Files
tab opens with 'This linked section is not available in the loaded PR', and it does not go to the
comment.

### A failed patch load shows its error on other files

`apps/mobile/src/scm/pulls/detail/pull-changes.tsx:381` (036-b4). Traced in source, not reproduced.

In a GitLab MR with two collapsed files, press 'Load this patch' on a.ts and let it fail. Select
b.ts, which was never loaded. The screen shows the a.ts error under b.ts. While a.ts loads, the
button of b.ts is also disabled with 'Loading patch…'.

### A stray \{' '\} puts raw text directly inside a View

`apps/mobile/src/scm/pulls/detail/code-review.tsx:763` (036-b5). Traced in source, not reproduced.

Open the agent review sheet and its reviewer settings. Each reviewer card renders a space string as
a child of a View. In development, React Native logs the error "Text strings must be rendered within
a \<Text\> component."

### Jira comments vanish from the open issue each time the issue changes

`apps/mobile/src/scm/work/use-issue-discussion.ts:86` (037-b2). Reproduced.

Read the comments of a Jira issue while somebody edits it. The 30 second overview poll brings a new
revision. The comment list empties and shows a loading label until the discussion request returns;
if that request fails, the comments stay gone until a later retry works.

### Recovered edits says "No recovered edits." while the first page still loads

`apps/mobile/src/screens/devices.tsx:802` (039-b5). Traced in source, not reproduced.

Open Computers, a computer, then Recovered edits on a slow connection when edits exist. The page
states that there are none until the reply arrives.

### Leaving the Device previews page drops an unsaved host draft without a prompt

`apps/mobile/src/screens/device-host-settings.tsx:401` (039-b6). Traced in source, not reproduced.

From the device picker open /settings/device-hosts, tap Add device host, fill in the fields and go
back. The draft is lost with no question. The same editor inside Computers asks "Discard device host
draft?".

### The usage CSV puts a NUL character in the key column

`apps/mobile/src/screens/usage-export-format.ts:22` (041-b2). Reproduced.

Settings, Usage & limits, Share CSV with any model usage. Every row key is provider + U+0000 + model
(usage-summary.ts:131), and escapeCsvCell writes it unchanged. The first column is then
'claude\<NUL\>claude-sonnet'. Readers that reject NUL stop: Python before 3.11 raises 'line contains
NUL', and Postgres COPY refuses the byte.

### Old /workspace/new and /workspace/browser links can end on Threads

`apps/mobile/src/shell/workbench.tsx:449` (042-b2). Traced in source, not reproduced.

With the app running and preferences loaded, open /workspace/browser. The route file redirects to
/browser, and in the same commit the workbench effect sees the workspace tab and calls
router.replace('/').

### Camera, Photos, Files and Cancel stay in English in the attachment menu

`apps/mobile/src/tasks/composer/attachment-picker.tsx:562` (042-b5). Traced in source, not
reproduced. The file changed after the audit, so check first that the bug still exists.

Set the interface language to German and tap the attach button on a question. The title and message
are translated, the buttons are not.

### Dashboard pipeline dots show wrong colors for several real statuses

`packages/extension-tasks/src/dashboards/view.tsx:207` (078-b2). Reproduced. The file changed after
the audit, so check first that the bug still exists.

A GitHub run that ended with timed\_out or action\_required gets a gray dot. An Azure run with
partiallySucceeded gets a green dot.

### Threads tile lists archived and bot threads when no active thread exists

`packages/extension-tasks/src/dashboards/view.tsx:1466` (078-b3). Traced in source, not reproduced.
The file changed after the audit, so check first that the bug still exists.

Every thread on the computer is archived, a replica, a delegation or a bot job. The tile lists up to
eight of them instead of 'No active threads yet.'

### Threads tile shows a count that never goes above eight

`packages/extension-tasks/src/dashboards/view.tsx:1749` (078-b4). Traced in source, not reproduced.
The file changed after the audit, so check first that the bug still exists.

A computer has 40 active threads. The tile header shows 8. The automations tile beside it shows its
full total.

### Selected archived or replica threads stay as wait targets that cannot be seen or removed

`packages/extension-tasks/src/chat/wait-for-threads-dialog.tsx:97` (078-b5). Traced in source, not
reproduced. The file changed after the audit, so check first that the bug still exists.

Select a replica thread and a normal thread in the sidebar and choose the wait action. The dialog
lists only the normal thread, but the prompt also waits for the replica. The user cannot clear it in
the dialog.

### Find in thread on mobile misses matches that the web app finds

`packages/protocol/src/conversation/wave4-helpers.ts:180` (078-b6). Reproduced.

A message contains 'Café is open'. The web app finds it for 'cafe' and for 'open cafe'. The mobile
find bar shows 0/0 for both.

### A Windows drive path as Git remote becomes a shared project identity

`packages/protocol/src/runtime/connection/project-machines.ts:8` (096-b1). Reproduced.

On two Windows computers the origin of a checkout is a local path: git remote get-url origin prints
C:/repos/App. gitRemoteIdentity returns "c/repos/App" instead of undefined. Two unrelated checkouts
then share one project group and one project: settings key, including the setup command.

### SSH remotes with capital letters in the host lose port 443 from their identity

`packages/protocol/src/runtime/connection/project-machines.ts:48` (096-b2). Reproduced.

Computer A uses ssh://git@Host.Example:443/team/repo, computer B uses
ssh://git@host.example:443/team/repo. A gets host.example/team/repo and B gets
host.example:443/team/repo, so the same project shows as two and does not share settings.

### Pinning favorite computers was announced but has no control

`packages/protocol/src/runtime/connection/runtime-fleet.ts:135` (096-b3). Traced in source, not
reproduced.

A user reads the change note "pin favorite computers" and opens the computer list on desktop or
mobile. No screen offers a pin, and no list uses sortRuntimeProfiles, so the order never changes.

### A failed or cancelled shared snapshot build causes an unhandled rejection

`packages/runtime/src/http/support/runtime-sync.ts:1030` (144-b1). Reproduced.

A client connects or selects a thread, which starts a base snapshot build. The runtime stops, or the
build throws (for example runtime-snapshot.ts:350, history could not be read), before the build
ends. dispose aborts the signal, Effect.runPromise rejects, and the promise returned by
pending.finally() at 1030 rejects with it. Nothing handles that promise: void does not, and the
then() at 1034 handles only its own branch. apps/api/src/index.ts:64 keeps the process alive and
logs Unhandled rejection in the Dovo runtime for an expected cancellation; a process that starts
@dovo/runtime without that handler, such as the check scripts, exits.

### World clock shows 30 minutes earlier without the minus sign

`packages/studio-shell/src/launcher-world-clock.tsx:118` (186-b5). Reproduced. The file changed
after the audit, so check first that the bug still exists.

Move the time slider one step to the left. The badge shows "0h 30m" while the clocks show 30 minutes
earlier.

### A query parameter named "constructor" gets a null value in the JSON result

`packages/studio-shell/src/launcher-utilities.ts:2741` (186-b6). Reproduced.

Paste https://x.test/?constructor=1 in the launcher. The query JSON shows "constructor": [null,
"1"].

### review-desktop-verification.png shows the approval view, not the Verification tab

`scripts/check-code-review-browser.mjs:127` (204-b1). Traced in source, not reproduced.

Run the check with DOVO\_REVIEW\_SCREENSHOTS set. The script leaves the Verification tab at line 107
(it clicks Findings for the approval steps), then takes review-desktop-approval.png and
review-desktop-verification.png one after the other. Both files show the Findings tab with the
approval bar, so the verification evidence is missing.

### Documented pair CLI check always fails: its requests have no protocol version

`scripts/verify-pair-cli.mjs:102` (236-b2). Traced in source, not reproduced.

Run `node scripts/verify-pair-cli.mjs` (docs/product-guide.md:566). The first POST /api/pair/request
sends only code and name. The runtime answers 426 and the assertion on line 103 (status 200) fails,
so approval, denial, replay and cleanup are never checked.

### Documented question check fails before it reaches a question

`scripts/verify-questions.cjs:40` (236-b3). Traced in source, not reproduced.

Run scripts/verify-questions.cjs as described in docs/product-guide.md:879. Line 40 calls
button("Tasks").click() on undefined and the script exits with a TypeError.

### Documented desktop pairing check waits for a removed restart checkbox

`scripts/verify-pairing-ux.cjs:53` (236-b4). Traced in source, not reproduced.

Run the command in docs/product-guide.md:556. The script waits for a checkbox labelled
"Auto-continue tasks after runtime restart" and times out before it pairs a device.

### Documented desktop preview check waits for a removed "Responsive" button

`scripts/verify-preview.cjs:37` (236-b5). Traced in source, not reproduced.

Run scripts/verify-preview.cjs (docs/design/browser-and-devices.md:251). After it opens the browser
pane it waits for a button "Responsive" and times out, so isolation, viewport and navigation are not
checked.

### Tab Rewind and region tiles never record anything

`packages/runtime/src/previews/browser-live-tools.ts:53` (s-unused-files-b9). Traced in source, not
reproduced.

POST /api/previews/browser/rewind with action enable for a tab, browse some pages, then send action
inspect. The answer always has frames: [].

### A completion notice that fails to deliver stays marked as delivered

`packages/runtime/src/services.ts:1583` (s-unused-files-b10). Traced in source, not reproduced. The
file changed after the audit, so check first that the bug still exists.

Thread A waits for thread B. B finishes and delivery to A fails five times, or the host restarts
during the retry window of 350 ms to 8 s. The watch row stays "notified" and A never wakes up. In
the first case the activity list gets one error entry.

### Expired Bot memory tombstones are never deleted

`packages/runtime/src/memory/readd-guard.ts:86` (s-unused-files-b12). Traced in source, not
reproduced.

Delete Bot memories regularly on a host that runs for months. Each deletion leaves a row. Expired
rows are ignored but stay in the table.

### The quota tool reports every reset date as January 1970

`packages/runtime/src/agent-tools/mcp-efficiency-tools.ts:1752` (main-b2). Reproduced.

An agent calls usage\_telemetry with action quota\_pools. All Codex limits return resetsAt
1970-01-21.
