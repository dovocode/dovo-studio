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

Desktop, web and mobile use the same Settings groups in the same order: **App**, **Conversation &
input**, **Threads**, **Agents & tools**, **Git & reviews**, **Computers** and **Updates &
diagnostics**. The shared catalog in `packages/protocol/src/settings-catalog.ts` owns the group
names, the pages in each group and their order. A page that exists on one platform only is left out
on the other. Until a computer is paired, mobile shows Computers first. The selected page has a
readable storage label: this device, per computer, or computer & project. Other pages keep storage
details in their tooltips to reduce visual clutter. Usage & limits spans paired computers. Browser
and Pull requests & pipelines combine device and computer preferences. Inherited pages follow the
shared project/computer target; the navigation explains the active page's storage and only shows
this target for inherited pages. Search matches categories, page names and control keywords. The
narrow section chooser retains the same categories. The scope summary is informational; scope
controls stay at the top of inherited settings pages. Studio Tools and Memory are under Agents &
tools. Running threads and Archived threads are under Threads. Activity & message history is under
Updates & diagnostics. Existing route IDs are retained. Conversation contains composer, follow-up
and response preferences; Speech & dictation contains voice preferences; Notifications contains
alerts; Review & diffs contains review behavior; Updates & about contains application and provider
update preferences and notices. Titles & dictation has its own computer-specific page.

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

### Ask Quick AI from another app

1. Set a **Quick AI** shortcut in **Configure palette**. Or type a question in the system palette
   and press **Tab** to review it. You can also find **Quick AI** in Studio’s command menu.
2. Check the computer and model. The first choice comes from **Settings → Titles & dictation** when
   available. Quick AI also lists configured agents with a model that supports disabling tools. On
   an older runtime, choose **Continue in thread** to keep your text as a draft.
3. Press **Enter** to ask. **Shift+Enter** adds a line. **Stop** cancels the request and keeps the
   question. Ask a follow-up, or choose another model and press **Command/Ctrl+R** to regenerate.
   Use the arrows to compare up to five replies to the latest question. The visible reply goes into
   the next question or draft.
4. **Copy answer** puts the result on your clipboard. **Use as input** attaches it to a new chat.
   **Continue in thread** appends the conversation and attached text to the launcher draft. Check
   its destination and edit the text before sending. An existing draft keeps its computer.
5. Press **Command/Ctrl+N** for a new chat. Reopen one of the last five answered chats or choose
   **Clear chats** there. These chats live in desktop memory for this session. Closing the palette
   cancels work in progress. A first question without an answer is temporary.

Quick AI sends your question, any attached text and up to six recent exchanges (48,000 characters)
to the selected computer and model. Each question, attachment and answer can contain up to 16,000
characters. Start a new chat after 20 questions. The model runs without project files or tools. Your
provider’s retention rules apply. Clearing chats leaves copied text and thread drafts intact.

**Send search text immediately with Tab** is off by default. Turn it on in **Palette settings** to
send the typed question to the active computer’s first available model. Turn it off to review each
question first. Opening a saved command or attaching a copy always lets you review it.

### Save a model and a follow-up

In **Palette settings**, choose **Add AI command**. Give it a name, instructions and an optional
shortcut. Choose a paired computer and model to reuse both. Leave the computer set to **Active
computer** to decide at launch. If a saved model is missing, choose a replacement before asking.

For example, ask for a code review and enter `Write a regression test for this finding` as the
follow-up. Enter `regression` in **Answer contains**. Choose **Done** and **Save settings**. When
the first reply contains that text, **Review follow-up** opens a new chat with the answer attached.
Check the text before sending it. Matching ignores case. Clear the condition to offer the follow-up
every time. Clear the instructions to remove the step.

To offer a separate local model without changing title generation, set `DOVO_QUICK_AI_LOCAL_MODEL`
to an installed chat model on the runtime computer and restart it. The optional
`DOVO_QUICK_AI_LOCAL_PORT` defaults to `11434`. The server must accept OpenAI-compatible requests at
`http://127.0.0.1:<port>/v1/chat/completions` without an API key. Choose **Local server** on desktop
or mobile. Local means the paired computer. Check how that server handles prompts before sending
private material. Dovo does not install a model. Remove the setting and restart to remove the
choice. A managed provider allowlist disables direct generators.

### Bring context into Quick AI

- Turn on **Use context from the previous window** in **Palette settings** and save. Open the
  launcher from a terminal or editor. Quick AI can suggest **Diagnose error** or **Design tests**.
  When available, choose **Use** beside the app name to attach the app, title, URL or file path.
  Review and edit the text before sending it. The launcher can also suggest a diagnosis from a
  pasted stack trace with window access off. Turn off the setting and save to stop reading context.
- Select text in another app and use **Quick AI with selection**. Set its key in **Palette
  settings**. Check the editable attachment before asking. On compatible text fields, **Replace
  selection** checks the original selection again. If access fails, use **Copy answer**. macOS may
  require Accessibility permission. Windows requires a compatible UI Automation text field. On X11,
  Studio reads the primary selection, which can belong to a different window. Direct paste uses the
  clipboard and is limited to supported editors.
- Choose **Screenshot** or **Clipboard image**. Drag over the part you want, or leave the full image
  selected. **Extract text** sends those pixels to the named paired computer for local OCR. The
  computer can be remote. Check the result for missing or incorrect words before asking. Only the
  reviewed text goes to the AI model. Cancel to discard the preview.
- With desktop dictation enabled, use the microphone to dictate a question. Finish recording and
  check the text before sending. Desktop replies show progress when the runtime and provider support
  it. Completed answers render Markdown without loading remote images.

### Keep a screenshot or a file on this desktop

- Select **Save this region and extracted text** before **Extract text** to retain the selected
  image and OCR result. The image must contain readable text.
- Open **Saved clips** to search the extracted text or import a small UTF-8 text, Markdown, CSV,
  JSON or log file of up to 16,000 characters. Select a result to inspect it. **Review in Quick AI**
  attaches the text. **Remove** forgets one clip. **Clear history** also removes all saved clips. Up
  to 20 clips fit within an additional storage limit. Clipboard retention applies. Clips use the
  desktop key store when available and otherwise last for the session. They stay out of shared
  clipboard sync.
- **Find files on this desktop** searches by name in your home directory after you submit a query.
  Search is bounded and may miss files. Inspect the path before you preview, reveal or open a
  result. Hidden files and sensitive paths are filtered. Opening is limited to supported documents
  and media. Review previews for secrets before using them in a prompt.

### Find work and direct an agent

Search a thread, project, branch, changed file, linked pull request, terminal or computer. The
launcher also finds registered Studio commands and non-private Dovo browser tabs, bookmarks and
history. Search uses the workspace information already available to Studio. Select **Search message
history** to send that query to connected computers.

Open **Agent center** and choose a thread. Check the computer name before acting. **Ask about this
thread** prepares an editable summary with the title, project, branch, status and up to 40 changed
file names. You can also open the thread or prepare an investigation. Running turns and queues show
controls when available. Review the details, then confirm an approval, denial, redirection, stop or
queue change. Use **Refresh** to check the result.

The empty search shows suggestions based on pending decisions and thread status. Dismiss an item
with the X. Use **Restore dismissed suggestions** or turn off **Suggest threads that need
attention** in **Palette settings**.

For personal suggestions, enable **Learn my frequent commands on this desktop** and save. After two
uses, an app or command can appear with a reason such as **Often used at this hour**. Studio ranks
up to three suggestions from the last 128 choices over 30 days. It stores command IDs and times
locally. With window context enabled, it also stores a hash of the previous app name. Disable
learning and save to forget those choices.

| With text in the desktop palette | Result                                 |
| -------------------------------- | -------------------------------------- |
| Tab                              | Ask Quick AI, with review by default   |
| Command/Ctrl+Enter               | Choose a text action                   |
| Command/Ctrl+Shift+Enter         | Prepare a thread in a new Git worktree |

Delegation starts with a draft. Check the destination, agent and permissions. Choose a Git project
and send to start the task. Uncheck **Delegate in a new Git worktree** to return to the ordinary
thread flow.

On mobile, open **More actions → Search** to filter work across computers or **More actions → Quick
AI** to ask a question. Choose a paired computer and model. **Continue in thread** saves a draft
before opening the composer. The app keeps recent chats in memory. Desktop clipboard history stays
on desktops. **Attach clipboard** on mobile reads the current phone clipboard.

### Find related work and compare two fixes

1. Choose **Find related work** in the desktop launcher. Pick a computer and model. Ask a question
   such as “Where did we fix duplicate payments?” Review the checked issue, pull request and
   pipeline labels. Uncheck sensitive items or choose **Clear selection** and select a few.
2. Select **Search with AI**. The chosen model receives the question and checked labels, including
   the visible summaries, from one computer. Studio includes up to 60 linked records from the
   workspace. It does not fetch private discussions or logs from providers. Open a match to see the
   thread, or choose **Compare fixes** to prepare a shared objective.
3. You can also start from **Compare fixes** in Quick AI or **Compare two agents** in the launcher.
   Review the objective, computer, Git project, two saved agents and permissions. If available,
   select **Run offline Node tests automatically**. Confirm and select **Start both agents**. Each
   gets its own Git worktree. Both can incur charges. You can close the launcher.
4. Open **Compare two agents**, select the same computer and project and choose **Reopen**. On a
   phone, search for `compare fixes` and open either thread. Choose **Compare Node tests** to see
   the starting revision and both results. A review recommendation appears only when the starting
   suite failed, one version passed and the others failed the same suite. You choose what to keep.
   Studio does not merge either version automatically.

From **Project evidence**, choose the computer and a thread in a Git project. Search locally across
available code, messages, memory, diffs, recent activity and Bot items. The computer ranks matches
without sending your search to a model. Check the excerpts you want and choose **Review in Quick
AI** or **Compare fixes**. This search uses local text ranking. Use **Find related work** for
model-based matching of linked issue and pipeline labels.

**Last 24 hours on this computer** summarizes work and decisions. **Review impact and team** lists
saved checkpoints, related changes and available test checks. When team support is available, review
the objective and confirm an action for the builder and challenger. Review findings before accepting
a change. The impact report depends on recorded evidence and project files.

For a Python project, enable `DOVO_OFFLINE_PYTHON_CHECKS=1` on a Linux runtime with Docker and the
local image `python:3.15-alpine3.24`. Select **Run Python tests on this checkpoint** here or in the
thread's checkpoint review on desktop, web or mobile. The runner uses standard library `unittest`
discovery from the archive root with no network or dependency installation. Check the revision and
counts. Skips and expected failures mark the run incomplete. This is a manual check. Automatic
comparisons and team repairs still use Node.

Automatic testing requires a Linux runtime with local Docker, the local image
`node:26.13.1-trixie-slim` and `DOVO_OFFLINE_NODE_TRIAGE=1`. Use a project with dependency-free Node
tests and JavaScript or TypeScript source changes. Changes to tests or other inputs disqualify that
version. The runtime waits up to 15 minutes for the initial turns. With push enabled, a finished
comparison groups the completion alerts into one **Comparison ready** notification. Approvals and
failures still arrive separately. After a restart the runtime resumes pending checks for the same
initial turns within the original time limit. It does not resubmit prompts. If a turn changed or the
wait expired, choose **Run offline tests** to check again.

To try the working versions, [enable checkpoint apps](checkpoint-apps.md) on a trusted test project.
Opening the pair can execute both saved apps in separate offline containers. Click each preview, use
**Audit** where available to check layout at two widths, then choose **Stop** on each. Use
**Reopen** to start a fresh preview. On mobile, use **Review checkpoints** in the thread. Without
preview support, you can still review the agents' changes in their threads.

### Reopen a working layout or launch from your phone

- Pop out one or more Studio threads. Open **Thread layouts**, name the layout and save. Close a
  window and choose **Restore**. Studio reuses open windows, reopens missing ones and adjusts the
  positions for your current displays. Other windows stay open. Remove a saved layout with
  **Remove**. You can save 20 layouts with up to 12 thread windows each.
- On Android, long-press the Dovo icon and select **Quick AI**, **Search** or **Start a task**. On
  iPhone, use the Dovo app shortcuts, Siri or the launcher widget. These need a new native build.
  Links such as `dovo://quick-ai?question=Review%20this` or `dovo://search?query=checkout` open
  editable inputs. Keep secrets out of URLs. You decide when to send a question.

### Run a local utility or manage a window

Search **Volume up**, **Volume down**, **Mute or unmute audio** or **Open display settings**.
Availability depends on the desktop and installed audio controls.

Type `125 EUR to USD` and choose **Convert** to fetch an ECB reference rate from Frankfurter. The
request sends the currency codes. The amount stays on this desktop. Check the displayed date. Rates
are cached in memory for 15 minutes. If the request fails, an **Offline cache** label marks a reused
rate fetched within the last seven days.

Try `2 + 3 * 4`, `sha256 abc`, a Unix timestamp or a JSON object. Select a result to copy it. JWT
decoding shows the contents without checking the signature. In clipboard history, select multiple
entries and choose **Transform** to work on them together. **Save as snippet** keeps a separate copy
after confirmation. Remove saved snippets in settings.

Search **Snap window left**, **Snap window right**, **Maximize window**, **Restore window layout**
or **Move window to next display**. These target the window that was active when the launcher
opened. Linux window controls require X11 and utilities including `xprop`, `xwininfo`, `xrandr` and
`xdotool` or `wmctrl`. Wayland window controls are unavailable.

### Reuse text and commands

- Type text in the palette, press **Command/Ctrl+K** and filter the actions. Try **Improve writing**
  or **Extract tasks**. Check the editable text and instruction, then press **Ask**. Escape returns
  to your text. Use **Pin** on a result in the main search to bring it to the top of equally ranked
  matches. **Unpin** reverses this.
- Select **Attach clipboard** to read the current copy, even with history off. In **Clipboard
  history** select an item and press **Command/Ctrl+Enter** to attach that item instead. Only text
  you choose goes into the question. Encrypted clipboard sync is separate from sending text to a
  model.
- In **Palette settings**, choose **Add AI command** to save an instruction and optionally give it a
  shortcut. **Add snippet** saves text to copy on demand. Keep secrets out of snippets. Choose
  **Done** and **Save settings**. Edit a command by name or remove it with the X and save.
- Use **Add link** with a URL such as `https://github.com/search?q={query}`. The launcher asks for
  the search term and opens the encoded link when you confirm. Use `{query}` once, as the whole
  value of a query parameter. A regular link still opens immediately.

- Try an AI command such as `Review {branch} for {project}. Explain {input}`. Type text, open
  actions and select the command. Fill the fields and review the preview. Prompts, snippets and AI
  commands also support `{thread}`, `{url}`, `{file}`, `{screenshot}`, `{clipboard}` and
  `{selection}`. These are text fields. Use the read buttons for clipboard and selection, or type
  the values yourself.

### Share copied text

1. Pair both desktops with the same updated Dovo computer. Older runtimes keep local history
   available. The list only offers computers that advertise encrypted clipboard support.
2. If you want to decide what leaves each desktop, enable **Share only selected copies** in
   **Palette settings** on each sender and save before unlocking sync. Open **Clipboard history**
   and choose **Share selected copies across computers** or **Share new copies across computers**.
   Choose the same computer and enter the same separate, high-entropy passphrase of at least 16
   characters. Compare the vault IDs. A different passphrase opens a separate history.
3. Enable capture on the sending desktop. Copy a test phrase. In selective mode, check the local
   item and choose **Share selected → Confirm encrypted share**. Allow about 15 seconds for the
   other desktop to receive it. Earlier local copies stay local unless you explicitly share them.
   Sharing preserves the local original and never extends its expiry. Incoming text only reaches the
   operating system clipboard when you select it. Changing modes leaves earlier shares and pending
   transfers in place.
4. Use **Manage encrypted sync → Stop sync** to disconnect this desktop and discard its pending
   transfers. Other computers retain their copies. After restarting Studio, unlock again to resume
   sharing. Wait for pending deletions to finish before stopping sync.

### Privacy and limits

Capture and sharing start off. History keeps up to 100 text entries per store. It skips blank text,
non-text items and text longer than 8,000 characters. Very rapid copies can be missed. Local
settings and history use the operating system key store. Without secure storage Studio keeps them in
memory for the session. The default **Skip likely tokens, keys and passwords in new copies** filter
recognizes some common formats. It can miss secrets and does not remove existing entries.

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

Task behavior, Pull requests & pipelines, Artifacts, Memory, Worktrees, Studio Tools, and Activity &
message history open focused pages with a computer selector. Changes save on the named computer and
are shared with its other paired devices. Manage computers still provides the existing connection
and runtime controls. Settings search includes the controls on the focused pages.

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

With **Open review panels automatically** enabled, hiding the right pane or closing its last tab
keeps it closed when you return to the thread in the same window. Use **Thread tools** to show it
again.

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
