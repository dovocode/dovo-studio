# General settings

General contains device preferences for navigation, date and time, shortcuts and background
activity. Task list & projects contains project grouping/order, task sorting, the starting folder
and task confirmations. Changes save automatically on this device. General links to task
organization, Conversation, Agents and Task defaults.

## Application shortcuts

On desktop and web, open **Keyboard shortcuts** in Settings or through the command palette. Select a
shortcut field, then press a key with Ctrl, Command or Alt. Use **Unassign** to remove the binding,
**Reset** to restore one default, or **Reset all application shortcuts** to restore all defaults.
Changes stay on this device. The app rejects duplicate bindings and common reserved browser or
operating system bindings. Editors, terminals and open dialogs keep their keys.

The desktop thread launcher remains in General. Composer send and formatting keys remain in
Conversation and the composer. Mobile keeps its existing native keyboard controls.

On desktop and web, Settings opens in a floating panel over the current view. Close it to return to
the same thread, workspace item, or overview.

The desktop settings navigation groups **This app**, **Agents & tools**, **Tasks & projects**,
**Computers** and **History**. Categories expand and collapse to keep the sidebar compact; the
active page’s category opens automatically after navigation. Search reveals matching pages in every
category without changing which categories were open. The selected page has a readable storage
label: this device, per computer, or computer & project. Other pages keep storage details in their
tooltips to reduce visual clutter. Usage & limits spans paired computers. Browser and Pull requests
& pipelines combine device and computer preferences. Inherited pages follow the shared
project/computer target; the navigation explains the active page's storage and only shows this
target for inherited pages. Search matches categories, page names and control keywords. The narrow
section chooser retains the same categories. The scope summary is informational; scope controls stay
at the top of inherited settings pages. CLI commands, Studio Tools and Memory are under Agents &
tools; Running tasks is under Tasks & projects; Activity & message history is under History.
Existing route IDs are retained. Conversation contains composer, follow-up, response and desktop
speech preferences; Notifications contains alerts; Review & diffs contains review behavior; Updates
& about contains application and provider update preferences and notices. Titles & dictation has its
own computer-specific page.

## System command palette

In the desktop app, open **Settings → General → Configure palette**. Select **Command palette**,
press your shortcut, then choose **Save settings**. Try Command or Ctrl with Alt and K. Switch to
another app and press the shortcut. Studio must be running. Use the up and down keys to select a
result and Enter to open it. Backspace clears a shortcut in settings. The existing global new thread
shortcut stays separate.

- Search installed apps. **Manage applications** lets you assign a shortcut, hide an app and show it
  again. Hiding an app also disables its shortcut. Studio looks for Mac application bundles, Windows
  Start menu shortcuts and visible Linux desktop entries. Linux uses `gio` to launch.
- In **Palette settings**, add an HTTP or HTTPS link or a saved prompt. Choose **Done** and **Save
  settings**. A prompt opens the thread composer for review. It appends to existing draft text.
  Select the computer, project and agent before sending.
- Assign **Clipboard history** its own shortcut. Turn on **Remember copied text** to start capture.
  Choose 24 hours, 7 days or 30 days. Turn capture off to pause. Choose a history item to copy it
  again. Use the X beside an entry to forget it or **Clear history** to remove retained items.
  Clearing an unlocked shared history also requests removal of the shared items on the runtime.

### Share copied text

1. Pair both desktops with the same updated Dovo computer. Older runtimes keep local history
   available. The list only offers computers that advertise encrypted clipboard support.
2. Open **Clipboard history → Share new copies across computers** on both desktops. Choose the same
   computer and enter the same separate, high-entropy passphrase of at least 16 characters. Compare
   the vault IDs. A different passphrase opens a separate history.
3. Enable capture on the sending desktop. Copy a test phrase. Allow about 15 seconds for the other
   desktop to receive it. Your previous local history stays local. Incoming text only reaches the
   operating system clipboard when you select it.
4. Use **Manage encrypted sync → Stop sync** to disconnect this desktop and discard its pending
   transfers. Other computers retain their copies. After restarting Studio, unlock again to resume
   sharing. Wait for pending deletions to finish before stopping sync.

### Privacy and limits

Capture and sharing start off. History keeps up to 100 text entries per store. It skips blank text,
non-text items and text longer than 8,000 characters. Very rapid copies can be missed. Local
settings and history use the operating system key store. Without secure storage Studio keeps them in
memory for the session.

Clipboard exclusions match parts of app names or process names, ignoring case. With exclusions set,
Studio skips unidentified sources. Windows uses the clipboard owner. macOS uses the foreground app
and any source recorded on the pasteboard. Linux X11 uses the foreground window class from `xprop`.
Wayland may prevent source detection or reserve a shortcut. Foreground attribution can be wrong if
focus changes quickly. Pause capture before copying sensitive data. Hiding an app from search does
not exclude its clipboard.

Studio derives a key locally with scrypt and encrypts each shared entry with AES-256-GCM. The paired
runtime sees a vault identifier, item IDs, sizes, expiry times and transfer timing. It does not
receive the passphrase, copied text or app name in plaintext. The sender sets the shared expiry at
capture. A shorter local period limits what you see on this computer. Deletion leaves an ID until
expiry to prevent late retries from restoring the text. Existing database backups can retain
encrypted records. HTTP over LAN and VPN remains supported. Use a trusted network to protect the
pairing token.

## Mobile settings

Mobile uses a compact grouped index with the same five categories. Each category opens a dedicated
page with smaller groups such as Look & feel, Chat & voice, Task workflow and Files & outputs. Back
navigation returns from a setting to its category, then to the index. The Settings tab root has no
redundant back button. Memory lives with agent tools. Global search jumps directly to any setting;
category search stays within that category. Clearing search restores the index or category. Storage
details appear on the destination page instead of repeating computer names in the index.
Conversation, Speech & driving, Notifications, and Battery & background have direct entries and save
on the phone. Task & PR preferences controls the phone's task list, confirmations and merge
defaults; Task defaults uses the shared computer/project scope.

Task behavior, Pull requests & pipelines, Artifacts, Memory, Worktrees, Runtime tools, and Activity
retention open focused pages with a computer selector. Changes save on the named computer and are
shared with its other paired devices. Manage computers still provides the existing connection and
runtime controls. Settings search includes the controls on the focused pages.

The mobile model picker has a full-width provider chooser. Opening or filtering providers does not
change the selected model; choosing a model commits the change. The chooser and model list share the
surrounding sheet’s scroll area, and saved favorites stay with their computer.

## Task defaults

The runtime selects initial agent and title models automatically before publishing its connection.
If Codex is installed and available through the configured command, new tasks use the latest visible
Sol model at medium reasoning, and titles/dictation use the latest Luna model at low reasoning. The
installed Codex catalogue determines the versions; if discovery fails, the bundled defaults are
GPT-6.1-Sol and GPT-6-Luna. Otherwise, Claude uses its latest `opus` alias at medium effort for
tasks and latest `sonnet` alias at low effort for titles/dictation. Provider installation and
authentication still use the host’s existing setup. Explicit task defaults and saved title choices
are preserved, including choices made while discovery is pending. You can change the defaults on
these settings pages without completing a first-run wizard.

Task defaults contains new-task launch and workspace defaults, saved prompts and lifecycle policy.
Its **Applying settings for** bar shows **Global → Computer → Project → Project on computer** and
stays visible while the page scrolls. Each control shows where its value comes from, offers Reset
when an override is present, and counts later levels that override it with a way to open or reset
them. Shared layers synchronize to paired computers; a shared project uses its canonical Git remote
identity. An unset value inherits the earlier layers. Selecting **Off** explicitly overrides an
inherited **On**. Local folders use the checkout-specific computer scope. Switching scope or leaving
an edited settings page asks before discarding unsaved changes.

## Lifecycle

- Quota resume and snooze are opt-in. A failed turn must report a quota error with a confirmed reset
  time or exhausted usage windows with future reset times. Dovo waits for the latest reported reset.
  Use **Auto-resume after rate limit** in the conversation to schedule one failed turn independently
  of project defaults. The thread displays its continuation and offers Cancel on desktop and mobile.
  Manual wake, settle, archive and a new run cancel it.
- At the reset, Dovo checks the failed turn and the schedule again. For schedules created by a
  project policy, it also checks that the policy is still enabled. New queued input, delegated tasks
  and automation-owned tasks cannot be resumed by this scheduler. Admission is attempted once;
  failure is recorded in Activity and requires manual continuation.
- Inactive settling runs during upkeep (every 15 minutes). The default threshold is 3 days,
  configurable from 1 to 365. It protects task families with pins, running work, waiting input,
  terminals, drafts, queued messages and scheduled work. Settled tasks keep their worktrees and
  history. Settling is separate from the existing per-computer automatic archival policy.
- PR merge and close settling can be overridden independently. Existing computer settings remain the
  fallback when no scoped override exists. Automatic PR archival still takes precedence over
  settling. Restart continuation uses scoped policy with the existing computer restart preference as
  its fallback.

Lifecycle policies apply to existing tasks. Checkout defaults apply to new tasks. Submodules can
remain uninitialized, initialize directly, or initialize recursively before worktree setup. Older
runtimes must update before scoped lifecycle controls become editable.

## App preferences

On Windows and Linux, the desktop app's native window controls and title strip follow the selected
palette and light or dark mode, including **System** changes. The last palette is remembered so the
window opens in the right colours before the app has rendered.

The app preference pages expose project grouping/order, Working, in-app alerts, completed-paragraph
streaming, slash-menu skills, rendered Markdown composer preview, composer collapse while reading
older messages, whitespace-only file filtering, proactive review panels, starting folder,
provider-version checks and desktop quit-shortcut controls. `$` still finds skills when slash-menu
skills are disabled. The composer stores and sends plain Markdown.

The thread list's Working timer measures from the parent turn start and continues while its
subagents are active. A request for human input takes priority in the row.

Reduced background activity slows overview refreshes to two minutes. Balanced keeps the existing
30-second visible-window cadence; input preview retains its faster refresh. On iOS, Face ID, Control
Center, the app switcher and permission prompts make the app inactive. The live connection, outbox
retries and refresh schedule continue through that state. They stop when the app goes to the
background. With automatic refresh, a return from the background refreshes other computers once.
Drafts and the offline cache still save at each interruption. Provider diagnostics inspect the
selected computer; SDK updates remain part of Dovo updates. The native quit menu remains available
when the shortcut is disabled. Hold mode waits 600 ms or accepts two presses within 500 ms.

Agents & tools includes the per-computer Titles & dictation editor. Version and release-track
controls use the existing desktop update bridge. Mobile-specific driving, speech, widgets and
battery preferences retain their native settings. Mobile task defaults can edit scoped lifecycle
policy, and quota continuations can be cancelled on either client.

## Desktop speech

Conversation → Speech provides an explicit download for the 751 MB Nemotron model, progress,
cancellation and retry. Downloading enables the composer microphone; the enable toggle can hide it
without removing the model. The language picker supports automatic detection and 32 locales,
including Dutch and English. Recording shows a live preview and runs locally on the desktop CPU.
These settings are local app preferences; they do not change native mobile speech recognition or
runtime models.
