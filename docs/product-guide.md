# Dovo Studio product guide

A personal agent workspace built around SCM, reusable agents, tasks and automation jobs. Desktop
(Electron) and web (TanStack Start) share a compact, dark-first workbench. A local Node runtime owns
execution and SQLite persistence. The Expo app connects to that runtime with a compact native
interface.

## Contents

- [Run from source](#run)
- [Working flows](#working-flows)
- [Desktop walkthrough](#desktop-walkthrough)
- [Private network access](#private-network-access)
- [Provider setup](#provider-setup-and-execution-limits)
- [Mobile walkthrough](#mobile-walkthrough)
- [Desktop packaging](#desktop-packaging)
- [Extension boundaries](#extension-boundaries)
- [Verification](#verification)
- [Daily coding workflow](#daily-coding-workflow)
- [Attachments and branches](#attachments-and-branches)
- [Project and agent resources](#project-and-custom-agent-resources)
- [Browser and device previews](#browser-and-simulator-previews)
- [Updates and Live Activities](#updating-and-live-activities)
- [Archive and subagents](#thread-archive-and-subagents)
- [Connection recovery](#phone-connection-setup-and-recovery)
- [Project Git actions](#project-git-actions)

## Run

Requires Node 26+ and the repository's pinned pnpm version.

Install dependencies once with `pnpm install`, then choose a workflow:

- **Desktop:** `pnpm dev:desktop`. This starts the desktop and its runtime; do not also start
  `dev:api` for the same workspace.
- **Web:** run `pnpm dev:api` in one terminal and `pnpm dev:web` in another. Open the web address
  and choose **Connect computer** in Threads. Run
  `pnpm pair --connection ~/.dovo-dev/runtime-connection.json` in a third terminal and enter the
  address and code it prints. This uses the development runtime's loopback address on the same
  computer. If you set a custom data directory, use its `runtime-connection.json`. Save a thread's
  browser address to open it again on a paired device. [Web thread links](web-thread-links.md)
- **iPhone development:** keep the desktop or background runtime running on your Mac, then run
  `pnpm dev:mobile`. Open the development build on your phone and connect it from Computers. Both
  devices need the same Wi-Fi or VPN. Expo Go is not sufficient for the app’s native modules.

A successful connection shows your computer as **Online**. Open **Settings → Agents → Set up
defaults** on desktop or iPhone: choose your everyday provider/model, then a separate model for
titles and dictation cleanup. Both choices save together on that runtime and are shared with its
paired devices. New tasks inherit the everyday model; existing tasks and explicitly selected agents
keep their settings. **Edit defaults** reopens setup, and **Titles & dictation** can update the
utility model independently. A blank model means the selected provider’s own default. Setup does not
install or sign in to a provider automatically; use the installed provider on your computer or the
ACP registry picker. Add a project before sending your first task. The standalone API and desktop
may use different data directories; use the existing desktop directory when attaching a background
server to its workspace.

Web defaults to port 4173; desktop uses 5173. If another project uses 4173:

```sh
pnpm --filter @dovo/web exec vp dev --port 4185 --host 127.0.0.1
```

For a runtime that stays available after desktop closes, follow the
[server setup and operations guide](server-setup.md). It covers existing-workspace migration,
background lifecycle commands, LAN/Tailscale/NetBird pairing, isolated updates, adapter checks,
backups, and troubleshooting. New server quick start after installing dependencies:

```sh
pnpm --filter @dovo/api... -r build
pnpm server setup
pnpm server start
pnpm server pair
```

Use `--data-dir` with your existing desktop directory to retain its tasks and pairings; see the
guide before creating a separate workspace.

## Working flows

- Desktop attaches to an existing authenticated runtime in its data directory, or starts its
  runtime. On macOS the managed background runtime stays available after the window closes. The
  background server continues when desktop closes; web/mobile pair with a running host.
- Codex, OpenCode, Claude, Hermes, Copilot, Grok Build, Muse Code, Cursor and ACP adapters load
  through the extension host. Task sessions resume, stream responses, request approvals and support
  cancellation.
- Task conversations provide commit and pull request creation from Changes, generated commit and
  pull request text, approval shortcuts (Y/N and question options 1–9), bookmarks, and a tool-based
  summary after each turn. Y and Enter work only when the request offers **Allow once**. Number keys
  choose options in the question that has focus, and that question shows the key hints. With focus
  elsewhere in the form, they choose options in the first question. A finished turn with file
  changes refreshes its browser preview.
- Project approval rules remember exact approved commands and can also always allow web browsing and
  search. Desktop project actions manage both rules; the mobile thread menu manages web permission.
  Project instructions can be edited with a diff and a disk-change check.
- Tasks can schedule follow-ups and start after another task completes. The host runtime processes
  these even when clients are closed. Task token and agent-time budgets warn without stopping work;
  Usage shows Codex and Claude plan windows when those providers report them.
- Desktop and mobile support bulk archive, snooze, pin and delete. If a desktop bulk action stops
  mid-selection, Dovo reports confirmed and unattempted changes and keeps the remaining selection.
  Check an unconfirmed thread before trying its action again. Car mode can read completed replies
  aloud, and the iPhone widget shows the last known running and waiting tasks. Speech and widgets
  require a new native iPhone build.
- Reusable agent configurations own provider, model, instructions and permissions. Changing the
  configuration starts a fresh session. Agents expose live model discovery and provider-supported
  reasoning choices (OpenCode variants and ACP thought-level configuration). Custom model IDs remain
  available when discovery is offline. One agent task may run in a repository at a time.
- Real PTY terminals use xterm.js, resize with the pane, and keep running when hidden or detached.
  Reopening replays buffered output. Closing a terminal ends the shell.
- Git changes include untracked/deleted files. Pierre edits are saved as drafts; **Apply saved draft
  to disk** compares the disk baseline before writing. SCM supports staging, commits and reading
  GitHub pull requests through the host's `gh` login.
- The automation canvas executes validated DAGs, schedules cron triggers with time zones, accepts
  authenticated/idempotent webhooks, and persists human review gates across restarts. Webhook JSON
  (up to 256 KB) becomes task context. Runs retain per-step progress, timing and task links; retry
  resumes unfinished work in the same run. Finished runs are removed after 30 days. Enable triggers
  explicitly; manual runs work without enabling schedules.
- Pairing uses expiring codes, optional automatic host approval, hashed device credentials and
  revocation. Terminal sockets use short-lived single-use tickets, never permanent tokens in URLs.
- Connected clients share the host workspace. Per-field compare-and-set patches reject conflicts;
  stale polls cannot replace newer edits. A synchronization conflict retains local edits and offers
  an explicit reload, with a local backup.

### Desktop walkthrough

1. Run `pnpm dev:desktop`. The footer should show **Connected to personal runtime**.
2. In Tasks, open **Projects → Add project**. Choose **Dovo Project** and enter a name to create a
   shared workspace without choosing a folder or setting up Git. Dovo generates a unique folder
   under `~/.dovo/projects` on the selected computer (`DOVO_DATA_ROOT/projects` when configured).
   Select it when starting chats to share its files; use the Projects filter or project grouping to
   see its chats together. Projects and their files persist across runtime restarts. Alternatively,
   open a **Local path** or clone from **GitHub**. Enter `owner/repo` or an HTTPS GitHub repository
   URL and an existing clone parent folder; the runtime creates a new subfolder named after the
   repository. Desktop also offers **Browse this computer…** using a native folder picker.
   Web/mobile paths refer to the connected runtime host, not the browser or phone. Browse only works
   with the desktop's local runtime; enter remote paths manually. Local repositories are verified
   and their branch detected. Offline local paths remain unverified drafts. Cloning requires a
   connected runtime and its configured Git executable; private repositories use the host's existing
   Git credentials (for example, configure them with `gh auth setup-git`). Existing destination
   folders are never overwritten. Failed clones report their recovery path and may leave downloaded
   files there. **Browse runtime folders…** opens the built-in folder picker on desktop, web and
   mobile, with Home/Up navigation, path entry, filtering, hidden folders and pagination. It lists
   directories only, using the paired runtime's filesystem permissions. **Choose from GitHub…**
   lists personal and organization repositories accessible to the host's configured `gh` account on
   github.com. The filter applies to loaded repositories; use **Load more** to continue through the
   account. Missing CLI/authentication and permissions errors are shown without changing the form.
   Selecting a folder or repository only fills the form; **Clone and add repository** starts the
   download. Private clones can also use the host's `gh` credentials without changing global Git
   settings.
3. In Agents, use **Set up defaults** to select your task and title models. Configure the provider
   executable/endpoint when needed; reusable custom agents remain optional.
4. Create a task with that repository and agent. Sending starts execution or queues a follow-up
   behind the active turn. Pause, reorder or remove queued messages above the composer. Stop pauses
   remaining messages; Resume queue continues them. During a run, Stop replaces Send and Queue adds
   a follow-up. Steer sends guidance into the active turn when the provider supports native
   steering, including Codex and Claude. Other providers interrupt, record a checkpoint and resume
   the session with the instruction first, preserving a paused queue. Approvals appear in the
   conversation.
5. Choose Chat, Changes or Terminal in the task header. Use Split with chat to keep the conversation
   visible alongside a diff or shell. In Changes, choose a file to review, save edits and explicitly
   apply them to disk. Stage and commit through **Projects → Project settings**.
6. In Automations, connect trigger → task → review, configure the task, and run the automation. The
   run waits at review until approved. Scheduled/webhook execution requires **Enable triggers**.
7. In Settings → Devices & runtime, generate a pairing code. Enter the host address and code in
   another web client, then approve the named device on the host. Revoke it from the device list
   when needed.

In **Settings → General → Speech**, enable dictation with the optional Nemotron model or with Apple
Speech on supported Macs. Click the composer’s microphone and allow microphone access to see a live
preview. Stop and review the inserted text before sending. [Desktop dictation](desktop-dictation.md)

### Private network access

Bind the desktop runtime to the host's NetBird IP:

```sh
# Listen on all IPv4 interfaces (LAN and installed VPN adapters):
DOVO_HOST=0.0.0.0 pnpm dev:desktop
# Or bind only one address/network:
DOVO_HOST=192.168.1.10 pnpm dev:desktop
DOVO_HOST=netbird pnpm dev:desktop
DOVO_HOST=tailscale pnpm dev:desktop
DOVO_HOST=local pnpm dev:desktop
```

The runtime chooses a free port and shows its address in Devices & runtime. Connect the browser
using that complete address. Both devices need network reachability through your NetBird setup. The
runtime defaults to loopback when `DOVO_HOST` is absent; there is no cloud relay.

From this checkout, pair a phone or browser using the CLI:

```sh
pnpm pair --network netbird
# Alternatively: --network local, --network tailscale, or an explicit hostname:
pnpm pair --public-address http://your-host.internal.dovo.network:8787
pnpm pair devices
pnpm pair approve <request-id>
# Or reject a request:
pnpm pair deny <request-id>
```

Use the actual runtime port. The code expires after two minutes and automatically approves one
device. Every code is single use. Use `pnpm pair --manual` for a single-use code that requires
approving its request. Generate a separate code for each device. `devices` shows pending requests
and paired devices, not live network presence. Every command reads the runtime's snapshot overview,
without conversation history. An older runtime that sends a full snapshot still works. `--json`
supports scripting; `--connection /path/to/runtime-connection.json` selects a specific runtime.
`--public-address` only changes the displayed address; the runtime must already listen on a
reachable interface. An explicit `--public-address` takes precedence over `--network` discovery,
including an HTTPS reverse proxy. Discovery deduplicates interface aliases and reports malformed
optional VPN status without blocking pairing over the other available addresses.

`pnpm pair` lists detected reachable-interface addresses; `--network` selects LAN, Tailscale or
NetBird. These are advertised interface addresses, not a guarantee that a remote device's firewall
or VPN rules allow access. VPN discovery uses the installed `tailscale`/`netbird` CLI and checks its
IP against local interfaces. An explicit IP works without either CLI. `DOVO_HOST=local` requires a
single unambiguous local interface; otherwise choose an IP or `0.0.0.0`. `0.0.0.0` is a bind
address, never the address entered on a phone.

The API and desktop runtime publish owner-only `runtime-connection.json` alongside their database
for local CLI discovery and remove it on shutdown. Restart an older runtime once to enable this. The
CLI prints short-lived pairing codes, not permanent owner credentials.

The standalone API uses port 8787 and `~/.dovo/runtime.sqlite` by default. `DOVO_DATABASE_PATH`,
`DOVO_HOST`, `PORT` and `DOVO_OWNER_TOKEN` override these. Without an explicit token, the API
creates `owner-token` alongside its database with owner-only file permissions. Desktop reuses this
owner identity across launches, supplies it through IPC, and keeps its database in `~/.dovo/desktop`
by default. Saved connections stay alongside that database; Electron browser data uses the native
application-data directory. Desktop and runtime preferences are in `~/.dovo/settings.json`.
Development desktop uses `~/.dovo-dev` with a separate Electron profile and workspace. Provider
authentication stays on the host. Packaged desktop builds include Node 26 and the complete runtime
dependency closure. Development builds can use `DOVO_NODE_PATH` when Node is absent from PATH.

The `runtimeSaves` section in that file has a save counter and the IDs of the last 200 computer
preference saves from paired devices. The runtime writes it in the same locked file write as the
preferences, and it makes its checks on the file it reads under that lock. If a device retries a
save whose reply was lost, the runtime finds the save there and returns the current preferences. It
does not write the old values over a newer save. If the runtime cannot find the save and another
save has happened since, it rejects the retry with 409. Review the current preferences and save
again. After an update, a save that an older runtime left unfinished gets the same check. The
runtime accepts its retry only if the retry would change nothing.

For browser access, serve the web frontend over your private network too. An HTTPS frontend needs an
HTTPS/WSS runtime endpoint, supplied by your local reverse proxy; browsers block mixed content.

### Provider setup and execution limits

| Integration | Host requirement                                                                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex       | `codex` on PATH, or executable path in Agent settings; authenticated Codex login                                                                           |
| OpenCode    | Installed OpenCode CLI; a blank URL starts an authenticated local server automatically. Explicit URLs use an existing server; models use `provider/model`  |
| Claude      | User-installed Claude CLI on the runtime host; bundled Agent SDK; Claude login or `ANTHROPIC_API_KEY`                                                      |
| Hermes      | Installed `hermes` CLI; native gateway; configure credentials with `hermes model`                                                                          |
| Copilot     | Installed and authenticated Copilot CLI; Dovo bundles the official SDK                                                                                     |
| Grok Build  | Installed Grok Build CLI; `grok login` or `XAI_API_KEY`; official ACP interface                                                                            |
| Cursor      | Bundled official Cursor SDK; select a model and set `CURSOR_API_KEY` or use the SDK’s saved browser login on the runtime; Cursor desktop login is separate |
| Muse Code   | Installed and authenticated Muse CLI; Dovo bundles the official MSP SDK                                                                                    |
| ACP         | Install one or more agents from the official ACP Registry, or configure an executable and arguments                                                        |

See [native provider setup](agent-providers.md) for host versions, MCP scope and native approval
boundaries. Cursor runs locally in an isolated SDK worker, persists and resumes sessions, streams
messages and tool activity, and receives thread MCP servers. It supports read-only tools (without
MCP or subagents), native Auto-review, and full access. Auto-review executes automatically if the
backend’s classifier is unavailable; it is not a supervised approval boundary. Supervised and
auto-accept-edits modes are unavailable for Cursor.

Hermes, Grok and Muse cannot enforce read-only or tool-free sessions; choose another provider for
restricted tasks, titles and dictation.

OpenCode server authentication uses `OPENCODE_SERVER_PASSWORD` and optional
`OPENCODE_SERVER_USERNAME` on the runtime host. ACP read-only execution requires an advertised
read-only/plan mode; unsupported capabilities fail explicitly. ACP client filesystem access is
restricted to the task workspace. Writes and terminal commands require approval; read-only turns
never advertise write or terminal services. These controls govern Dovo's client services, not a
sandbox around third-party agent executables.

ACP agents can be installed and managed from an ACP agent's settings on desktop or iPhone.
Installation happens on the connected runtime host. Each saved profile chooses its installation,
model, advertised mode, and configuration independently; custom executable configurations remain
supported. Registry updates are explicit, and removing an installation requires first removing its
references from saved profiles and threads.

The integration targets [stable ACP v1](https://agentclientprotocol.com/protocol/v1/overview) and
the [official registry](https://github.com/agentclientprotocol/registry). It negotiates
capabilities, supports agent and interactive terminal authentication, logout when advertised,
new/load/resume sessions, session listing/deletion, cancellation, modes, select/boolean
configuration, model and reasoning discovery, form elicitation, permissions, filesystem callbacks,
and terminal lifecycle. Session replay is suppressed when resuming an existing Dovo conversation.
The adapter uses the SDK’s typed client/method API. Incoming ACP messages are limited to 32 MiB; a
closed or oversized input stream terminates pending work and releases the owned launcher. Each
completed prompt records a response boundary for conversation grouping. Experimental protocol
extensions, including session forking and ACP v2, are not enabled. Optional client capabilities
without a corresponding Dovo workflow are not advertised.

Registry packages run as local software on the runtime host. Installation uses the registry's pinned
version and distribution metadata; binary checksums are verified when supplied. Package-based agents
need their package manager on the host (npm for npx distributions, uv for uvx distributions).
Bzip2-compressed binary archives also need `bzip2` on the host. Agent authentication is separate
from runtime pairing: HTTP remains supported for LAN/VPN, pairing codes and device tokens remain
required, and no Dovo account or login provider is added.

Jobs require a running runtime. Missed schedule ticks are coalesced while running; downtime is not
replayed after restart. Interrupted running jobs become failed and can be retried from unfinished
steps; completed tasks are not repeated. Waiting review gates remain resumable. Terminal processes
do not survive a runtime restart. Git review currently limits text files to 2 MB and change lists to
200 files; binary/submodule review is not implemented.

New workspaces start without example conversations; previously saved tasks marked as examples are
removed on load. Real tasks are preserved. Unconnected clients keep drafts in `dovo.workspace.v1`
localStorage. Corrupt saved data is preserved and reported. Connected credentials are persisted in
client storage; paired devices are trusted to operate this personal workspace.

### Settings

Desktop and web settings use a grouped sidebar with search (matching words inside each page, such as
"shell", "resume" or "worktree"). Per-computer pages have a computer picker.

Hide or reorder the entries in the navigation sidebar in **Settings → Appearance**. Turn on
**Navigation labels** there to show the name beside each icon. ⌘/Ctrl+1 to 5 open the first five
entries in the order you see them.

The desktop and web command palette (⌘/Ctrl+K) lists a section only while the sidebar shows it, and
**Open Browser** focuses a detached browser window first, as the sidebar does. Settings pages appear
as **Open … settings**, for example **Open Browser settings**. **New thread**, **Go to thread…** and
**Search conversations…** work from every view while Threads is in the sidebar. Outside Threads they
open Threads first. If one computer cannot search, select **Retry** beside that computer. Results
from other computers stay visible. With a thread selected, use the palette to pin, snooze, settle,
or archive it. The same commands show the reverse action when it is available.

- **This app** (stored on this device only):
  - **General** — project organization, default task sort, navigation, 12- or 24-hour time,
    confirmations and background activity.
  - **Appearance** — dark, light or system theme, text size and reduced animations.
  - **Conversation** — sending with Enter or ⌘/Ctrl+Enter, queued or immediate follow-ups, Markdown
    preview, response streaming, composer behavior and tool activity.
  - **Notifications** — in-app and background alerts for tasks and automations, with or without
    sound.
  - **Keyboard shortcuts**.
  - **Browser** — preview viewport, browser profiles and separate saved logins. Remote browser
    profiles stay on their computer. Enable **Keep signed in across restarts** and save a profile to
    retain its session cookies. This is off by default; disabling it discards the saved
    session-cookie copy. Explicit logout, cookie clearing and server-side session expiry still
    apply. Desktop session cookies require OS credential storage and are saved encrypted. If the
    keychain is locked at launch, the next tab or navigation retries the restore after you unlock
    it. Remote profiles retain them on a clean browser-context close in owner-readable files; an
    abrupt runtime stop can lose them. Private profiles never retain cookies across restarts.
  - **Updates & about** — version, release channel, update preferences and open-source notices.
- **Agents**:
  - **Agents** — built-in Codex, Claude Code and other provider profiles, plus custom
    configurations. Models, access and instructions come first; connection and account details
    expand when needed.
  - **Titles & dictation** — choose a utility model for each computer.
  - **Usage & limits** — provider quotas and task usage across computers.
  - **MCP, skills & hooks** — inherited project tools and custom-agent resources.
- **Tasks & projects**:
  - **Task defaults** ([four scopes](scoped-settings.md): Global → Computer → Project → Project on
    computer) — agent and model, permissions, checkout or worktree, **Start from origin**,
    submodules, setup command, saved prompts and lifecycle policy. The target header identifies the
    scope and where it is saved; on mobile its compact summary stays visible while scrolling. Each
    setting shows its value at the edited level and its named source. **View inheritance** explains
    the winning value on each computer; later overrides keep their own values. **Use inherited
    value** previews the reset destination. Existing conversations keep their copied launch
    defaults.
  - **Source control** — forge accounts on each computer.
  - **Pull requests** (this device) — whether new pull requests start as drafts and the preferred
    merge method.
  - **Review & diffs** (this device) — unified/split layout, line wrapping, highlights, line
    numbers, whitespace filtering and review panels; diffs follow the theme.
  - **Worktrees** (per computer) — branch prefix, background cleanup and removing archived or
    deleted task checkouts. Worktrees with uncommitted changes or active tasks are protected, and
    branches are kept. Restoring a removed worktree checks its branch out again and reruns setup.
- **Computers**:
  - **Devices & runtime** — computers, pairing and trusted devices, with links to computer settings.
  - **CLI commands & shell** — executable paths and shell configuration for each computer.
  - **Computer use** — driver, installation and platform permissions for each computer.
  - **Running tasks** — restart continuation, keeping the Mac awake and per-computer automatic
    archival. Scoped continuation and settling are in Task defaults.
  - **Activity & message history** — recorded activity and retention on each computer.
- **History** — archived tasks across computers, with Restore.

On iPhone, **Settings → This app → General** sets the tab to open on launch, the default task sort,
12- or 24-hour time, whether tool activity starts expanded, the preferred merge method, whether new
pull requests start as drafts, whether the screen stays on while an open task is running, and
whether archiving or stopping a task asks for confirmation. A notification tap or link that opens
the app keeps its own screen instead of the launch tab. **Car mode** (in General → Driving, or the
car button on Tasks) enlarges text, keeps only the Tasks and Settings tabs, shows tasks as title and
state without search, filters or row menus, hides tool activity, timestamps and the change and
terminal buttons in conversations, and keeps the screen on while a task runs. Replies start with
speech: one large **Tap to talk** button records and finishes dictation, the transcript shows in
large text with **Send** and **Clear**, and **Type instead** opens the regular composer. These
preferences stay on the phone. Each computer’s page under Settings → Devices groups its settings the
same way as desktop: Running tasks, Worktrees, Activity and Task defaults.

In the regular mobile composer, tap the microphone to dictate. Tap **Finish dictation** to return to
the draft. Review the transcript before sending it.

When Tasks is the launch destination, the app opens a new thread composer. Use **Browse tasks** to
open the saved thread list, or **+ New thread** to start fresh. Choose a computer and folder in the
composer; an untouched composer does not create a saved task.

### Mobile walkthrough

The native app uses Expo UI buttons and pickers, SecureStore device credentials, and the shared
extension lifecycle. It requires a native development/release build: Expo Go does not include the
native Shiki engine or the terminal WebView dependencies.

Mobile diffs and standalone code fences render with React Native text and native Oniguruma through
`react-native-shiki-engine` and Shiki. They use the complete selected code theme, including imported
TextMate rules and token font styles. Task diffs use saved before/after contents to preserve
multiline syntax state outside visible hunks; patch-only PR diffs reset state between hunks. Large
inputs stay readable as plain text, and a highlighting initialization failure shows a plain-text
fallback message. Nested Markdown fences keep the native Markdown renderer's highlighting.

```sh
pnpm dev:mobile
# In another terminal, build and install the native app:
pnpm --filter @dovo/mobile ios
# Or, with Android SDK/JDK and an emulator/device available:
pnpm --filter @dovo/mobile android
```

1. Start a reachable runtime using `pnpm server start` or desktop. Generate a code with
   `pnpm server pair` for that data directory, or in **Devices & runtime**.
2. On mobile, enter the complete LAN/VPN runtime address, a device name and the eight-digit code.
   CLI codes are single use and expire after two minutes; only manual codes need host approval.
   Credentials are stored in Keychain/Keystore; provider credentials stay on the host.
3. Open **Tasks** and choose **New task** for an empty draft chat. Select the project,
   harness/model, access mode and local checkout/worktree before sending the first message. Its
   title is generated using Settings → Agents → Titles & dictation. Stop replaces Send during a
   turn; Queue and Steer appear in the composer toolbar when it has input. Drafts survive restarts.
   Thread and PR details hide the app-wide navigation. The thread title returns to chat; header
   icons open changes, terminal and settings. Project and checkout choices live in a sheet before
   the first message. Messages follow new output only while you are near the bottom.
4. Switch to **Changes** for a file list and native iOS diff. **Edit file → Apply to disk** compares
   the original disk contents before writing. Android uses a unified text diff because the upstream
   native Android diff view is currently a placeholder.
5. Open **Terminal** to start or reconnect to a host shell. Return to Chat to hide the terminal. The
   process keeps running, and the task keeps the selected session. **Reconnect terminal** keeps the
   current output visible while the same shell reconnects. If the process exited, its output stays
   available to read and copy. Use **New terminal** to start another shell. **Close shell**
   terminates it. **Keyboard** opens the phone keyboard. The touch toolbar provides Esc, Tab,
   Ctrl+C, arrow keys and keyboard dismissal. The viewport resizes with the keyboard. xterm assets
   are bundled locally.
6. **Tasks → Projects** registers repositories and opens Git tools. **Settings** contains custom
   agents, title generation, devices/runtime, and per-project or custom-agent MCP servers and
   skills. Browse and import from skills.sh and the MCP Registry directly on the phone.
   **Automations** creates and edits simple ordered automations, shows step progress, retries failed
   runs and handles review gates. Branching graphs keep their desktop/web canvas editor. See
   [Automations](automations.md).
7. **Settings → Devices & runtime** manages saved computers. **Disconnect** deselects the active
   runtime. **Forget computer** removes its saved connection and attempts to revoke access on the
   host. If Studio cannot confirm revocation, use **Trusted devices** on the host.

Desktop, web, and mobile use one authenticated change stream for the selected runtime's workspace
and visible thread activity. Updates are batched briefly and assistant text is sent as appends
rather than repeated history. On current runtimes, reconnecting shows the latest thread state after
catch-up in a single update. Server restarts or gaps load a fresh snapshot. Mobile closes the stream
in the background and resumes on return without stopping the agent. Before a turn begins, the
conversation can show the agent opening or resuming its session, connecting tools, or sending the
message. This follows the provider's startup progress and clears when the agent accepts the message.
Foreground streaming stays active; visible working durations keep seconds. Backgrounding pauses
fleet refreshes, terminal sockets/retries, local activity polling and UI clocks. Widgets update only
when their visible contents change. Snapshot and conversation caches batch writes and flush when
leaving the foreground; the recent 500-message cache is preserved. Other computers’ task snapshots
still refresh every 30 seconds while foregrounded, but their aggregate PR counts refresh every five
minutes (or on manual refresh); open PR screens keep their normal updates. Live Activity progress
updates at most once every 30 seconds and uses low-priority Apple delivery. Status changes, input
requests and completion bypass batching. Unchanged Live Activities refresh every three minutes with
a five-minute stale date. Low-priority relay delivery requires an updated notification relay;
progress batching also works with older relays.

Older servers and connections that block WebSockets fall back to HTTP polling. The current stream
format omits unchanged metadata and ordering lists, and uses small string patches for growing
tool/reasoning payloads. Older clients retain their compatible stream format. Workspace
acknowledgements include the runtime instance and revision so a delayed stream frame cannot undo a
newer draft save; a server restart establishes a new instance. Mobile reconciles saved send
identities before hydrating draft text, preserving genuinely newer or unsent input. Other computers
retain their less frequent fleet refreshes. The runtime must stay running and both devices must be
reachable within the private network. The native app allows HTTP for user-selected private runtimes,
including LAN, Tailscale and NetBird hostnames. Use a VPN or HTTPS for encrypted remote transport.
An HTTPS browser frontend requires HTTPS/WSS for its runtime.

Native folders and terminal HTML are generated. The checked-in Expo scene plugin reproduces iOS
scene lifecycle support for Xcode 27. Explicit app keychain entitlements also keep simulator
credentials isolated and available in ad-hoc native builds. The pnpm diff patch fixes main-actor
rendering and pins the upstream Swift MarkdownView revision; do not edit generated Pods or
node_modules directly.

### Desktop packaging

```sh
# On an Apple Silicon Mac, using Node 26:
pnpm package:desktop
node scripts/packaging/verify-packaged.mjs
```

Produces `release/Dovo-Studio-0.0.1-arm64.dmg`, the matching ZIP, and
`release/mac-arm64/Dovo Studio.app`. The app bundles its own Node runtime and production modules,
including PTY binaries. Packaging stages a temporary workspace, preserves the development install,
and checks runtime startup and a real shell before creating artifacts. The verification script
launches the actual packaged app with system Node removed from PATH and checks its owner connection
and all four providers.

These local artifacts are unsigned. Developer ID signing/notarization and second-device NetBird
verification remain release checks. Provider executables and their logins still belong on the host;
configure absolute executable paths if Finder's PATH does not include them. For a packaged private
network launch, quit the app first, then run:

```sh
DOVO_HOST=100.x.x.x '/Applications/Dovo Studio.app/Contents/MacOS/Dovo Studio'
```

The runtime address, including its selected port, appears in **Devices & runtime**. Closing the app
stops only a runtime it launched itself. An attached background server remains available; see the
[server guide](server-setup.md) for lifecycle and boot-service limitations.

## Extension boundaries

```text
packages/
  client-runtime/     Manifest, lifecycle, commands, events, isolated extension state
  protocol/           Shared validated workspace and transport schemas
  runtime/            SQLite, auth, providers, Git, PTY and durable jobs
  studio-core/        Frontend contribution contracts, state and conflict-aware synchronization
  studio-ui/          Shared shadcn primitives, AI Elements and dark theme
  studio-shell/       Contribution catalog, activity bar, command palette, walkthrough
  extension-tasks/    Conversations, task drafts, terminal pane and Pierre review
  extension-scm/      Repository registration and changes navigation
  extension-agents/   Reusable provider configurations
  extension-jobs/     Canvas, node inspector and graph validation
  extension-runtime/ Pairing, runtime connection and device trust
```

The initial loading boundary follows VS Code's manifest/contribution model: local feature packages
contribute views and commands before activation. Opening a view activates its extension and lazily
imports its frontend. Desktop and web supply the same bundled extension list; the shell discovers
views from contributions. Mobile supplies native view contributions through the same extension host.
The Extension Marketplace installs validated manifests from a curated catalog on the paired runtime.
See [Studio extensions](studio-extensions.md) for browsing, source setup, and publishing.

To add a feature, create an extension package exporting `defineStudioExtension(manifest, views)`.
Keep its manifest entry light and its view behind `load: () => import('./view')`. Register the
extension in each app's composition root and add its source directory to the shared Tailwind CSS
sources. Views use `useStudioHost()` for navigation and commands; command registration returns a
cleanup function. Runtime extensions attach disposables to their activation context. Extension state
is isolated, concurrent activation is shared, and disposal waits for pending activation.

Built-in frontends are trusted code running in the renderer. This boundary is modularity, not a
security sandbox or compatibility with existing VS Code extensions. An untrusted extension host and
a narrower capability API must precede third-party executable extensions. Shared React and UI
primitives avoid separate framework runtimes per view. Components own one interaction or visual
responsibility; domain transformations and graph validation stay outside rendering code.

## Verification

```sh
pnpm verify # build prerequisites, lint, typecheck and tests
pnpm check
pnpm fallow
# After pnpm build, verify pairing in an isolated desktop profile:
env -u ELECTRON_RUN_AS_NODE pnpm --filter @dovo/desktop exec electron ../../scripts/verify-pairing-ux.cjs
# Verify the actual desktop runtime and terminal UI:
env -u ELECTRON_RUN_AS_NODE pnpm --filter @dovo/desktop exec electron ../../scripts/verify-desktop.cjs
# With Maestro installed and the native app on an iOS simulator:
node scripts/verify-mobile.mjs <simulator-uuid>
node scripts/verify-mobile-resources.mjs <simulator-uuid>
node scripts/verify-mobile-pulls.mjs <simulator-uuid>
node scripts/verify-mobile-devices.mjs <simulator-uuid>
# On an isolated simulator, verify native queue dragging against a disposable LAN runtime:
node scripts/verify-mobile-queue.mjs <simulator-uuid>
node scripts/verify-pair-cli.mjs
# Optional: exercise pairing via a reachable private DNS hostname.
DOVO_TEST_RUNTIME_HOST=<private-hostname> node scripts/verify-mobile-pulls.mjs <simulator-uuid>
```

Vite+ owns builds, formatting, linting and Vitest. Tests cover extension lifecycle, schema
validation, workspace synchronization races, pairing/revocation, real Git and PTY behavior, socket
replay, task resume/cancellation and durable automation reviews. Live smoke checks on this host
completed Codex, OpenCode and ACP tasks. Claude reached its CLI but needs a host login before a live
task can pass. The Electron smoke check verifies actual runtime startup and the owner workspace
connection. The mobile Maestro flow uses an isolated runtime and temporary Git repository; it pairs
a named test device and exercises native navigation without running paid agent tasks. Android export
and native configuration are checked, and the app runs on an Android emulator the same way as in the
iOS Simulator: `pnpm --filter @dovo/mobile android` builds, installs and opens it against Metro.
Pair it with the host's loopback address `http://10.0.2.2:<port>`. On Android, header buttons that
iOS keeps in its toolbar menu open from a ⋮ sheet, and icons use Material Symbols.

The multi-device flow verifies host-specific drafts and task routing, plus retained search, filters,
sort and list position after returning from a remote task. For a focused PR list regression, run
`node scripts/verify-mobile-pulls.mjs <simulator-uuid> --navigation-only`; it opens the last of 22
PRs and checks that returning twice preserves the list position.

Adapted third-party component licenses are included in `packages/studio-ui/licenses`.

The pnpm peer checker reports Vite ranges against the existing Vite+ alias version `0.3.0`; builds
and Vite+ checks validate the actual toolchain. No peer checks are disabled.

Tasks and automation task nodes can use the registered project checkout or a dedicated worktree. The
runtime creates worktrees from the selected checkout’s committed HEAD on first use, under
`~/.dovo/worktrees/<org or user>/<repository>-<branch>` (for example
`dovocode/dovo-studio-fix-login-1a2b3c4d`), on a `dovo/<task title>-<suffix>` branch; repositories
without a remote use `local`. Tasks created earlier keep their original checkout. Existing
uncommitted changes stay in the project checkout. Worktrees and branches are retained for later
turns; Dovo never automatically removes or resets them. Choose the same task worktree in **Projects
→ Project settings** for staging, commits, and GitHub pull requests. Agents, terminals, diffs, and
`gh` use that checkout as their working directory. Existing tasks default to the project checkout.

Configure host CLI defaults in **Settings → Coding → CLI commands & shell**: terminal
executable/arguments, Git, GitHub CLI, Codex, Claude, and ACP. Executable fields accept a name on
PATH or a literal path (including spaces); they are not shell command strings. Agent executable
overrides take precedence; OpenCode keeps its Serve URL. Empty shell selects an available zsh/bash
from SHELL, otherwise zsh on macOS or bash. New terminals default to `-l` login startup and still
start in the selected project checkout. Settings persist in the runtime database and affect new
processes; existing terminals keep running.

The **Pull requests** view (PRs on mobile) aggregates registered repositories, with
repository/state/draft filters, search over loaded titles/repositories/branches/authors/labels, and
per-repository pagination. Attention-first sorting and a Needs attention filter surface open PRs
with failed checks or requested changes; recently updated sorting is also available. Details show
descriptions, requested reviewers, assignees, changed-file patches, checks, conversation comments,
reviews, and inline comments with diff context. GitHub uses the configured `gh` CLI; connected
providers use their APIs and paginate comment/review/file endpoints. Section errors and incomplete
responses are shown explicitly. Browsing is read-only; PR actions submit explicit writes. **Settings
→ Source control** connects GitHub, Bitbucket Cloud, Forgejo, Gitea and Azure DevOps Services. Link
an existing project or clone through a connected provider. Desktop and mobile support PR
creation/editing, comments, reviews, reviewer requests/removal, supported thread resolution, merge
and close/reopen actions. Provider/version capabilities control which actions appear. See
[Source control connections](source-control.md) for setup and limits.

In **Edit pull request**, use **Description checklist** to toggle tasks in the draft. Save to update
the pull request. Each checkbox edits its own Markdown marker, including when two tasks have the
same label.

Reference-style links in pull request descriptions keep their destinations across images and code
blocks, including when the last code fence is still open.

In **PR filters**, choose **Add label** to show pull requests that have every selected label. Each
selection shows its count among loaded pull requests before text search. Saved views remember the
selected labels. Remove a label individually or choose **Clear labels**.

In **Work → Linear issues**, expand an issue to change its status or post a comment. The actions use
the selected computer's Linear connection. Older runtimes keep the issue preview and **Open in
Linear** action.

GitHub.com issue details load the issue and each comment page with one GraphQL query.

To use different GitHub users for different projects, add a named connection in **Settings → Source
control**, then link it in the project's source-control settings. **GitHub CLI account** selects a
user already signed in with `gh auth login`; it retrieves that user's token without changing the
globally active account. **GitHub CLI wrapper · environment selector** accepts your wrapper's
non-secret selectors, one `NAME=value` per line (for example `GH_ACCOUNT=work`). Set the wrapper
executable in **Runtime commands → GitHub CLI**. Selectors are sent only to that connection's
commands and new agent turns, and are visible to paired clients. For secrets, choose **Token from
runtime environment** and supply the variable name instead. A missing credential fails explicitly.

Project bindings apply to GitHub PRs, issues, workflows, repository browsing/cloning, HTTPS pushes
and new agent turns, including worktrees. They select authentication, not Git commit author/email;
SSH remotes continue to use the SSH configuration on the host. Changing an account applies to future
turns; stop and restart an active turn to use the new selection.

GitHub PR links for registered projects open native PR details on desktop and mobile, including
links to the files, commits and checks tabs. Other links keep the existing browser flow, and **Open
on GitHub** explicitly opens externally. On desktop, Cmd/Ctrl-click selects PRs and Shift-click
selects a range; right-click and choose **Add to thread**. On mobile, long-press a PR to select it
or add it to a thread. The searchable picker offers unarchived threads across projects and paired
computers; offline destinations are disabled. Links are persistent, deduplicated and limited to 20
per thread. Linking does not change the checkout, draft or launch settings, and a foreign-project
link does not become the thread’s primary merge/check status.

In **Settings → Agents**, select the project and environment target for both the default agent and
reusable named configurations. They inherit through **Global → Environment → Project → Environment +
project**. Shared project configurations follow the canonical Git remote identity. **Override**
copies an inherited configuration into the selected scope; **Reset** reveals the earlier level.
**Duplicate** creates an independent configuration. Threads keep copied launch settings when a
configuration changes or is removed. Installed ACP agents require an environment-specific scope. See
[scoped settings](scoped-settings.md) and [cross-harness child agents](cross-harness-subagents.md).

Agent configurations support executable paths, launch arguments (one argument per line), and literal
environment variables (`NAME=value`, one per line). These values are readable configuration; keep
credentials in the host environment. Claude flags use `--name` or `--name=value`. OpenCode's
external server is configured on its host; Dovo stores its server URL. Codex and Claude also accept
separate **CODEX_HOME** and **CLAUDE_CONFIG_DIR** directories. Hermes and Copilot support
**HERMES_HOME** and **COPILOT_HOME** respectively; `~` resolves on the runtime host. Changing launch
settings replaces a warm provider transport on the next turn.

Model favorites and visibility have their own **Global / This server** selector. Existing local
choices remain server overrides. Use **Use global model preferences on this server** to clear those
overrides. Versioned global model updates prevent older clients from replacing newer settings.
Global presets and preferences require an updated server; unsupported servers report a sync error.

Tasks, PRs, Issues, Pipelines, Automations and Settings combine all saved computers by default. Rows
show their host; opening one selects that computer automatically. Project filters do not switch the
runtime. Agents and resources use a shared project/environment target with four inheritance levels;
accounts and installations remain environment-specific. Editing settings does not switch the open
workspace. Device commands and activity open from each computer’s settings. Choose the destination
inside creation or connection setup. See
[unified collections](design/source-navigation.md#unified-collections).

Desktop and web PR details have Overview, Changes and Checks tabs, with a persistent title, branch
context and review/check summaries. Overview includes the description, activity and comment editor.
Mobile keeps Overview, Files, Activity and Checks sections. Switching sections preserves viewed
files and in-progress diff feedback for the current head commit. Mobile keeps state tabs above the
list and secondary filters in a sheet; its native More menu opens secondary actions, including task
creation in a sheet. Returning to the list restores its scroll position. Web and desktop use
`@pierre/diffs` for syntax-highlighted unified or split patches, a collapsible file tree, viewed
markers, and feedback grouped by file. Mobile uses its native diff renderer. GitHub patch omissions
are explicit; remote patches are read-only.

**Start task from PR** lets you select an agent and review/address-feedback objective, then create a
draft or create and run. The task includes the description, comments, source URL and pinned head and
base commits. Its dedicated worktree fetches the provider's PR head through configured Git using the
GitHub credential helper or the connection's API token, including fork PRs. A changed PR head is
rejected before checkout; refresh and create from the updated PR. Existing worktrees and local edits
are preserved. Starting a task does not post comments or push changes to the provider. Task checkout
diffs retain the existing edit mode.

The desktop PR list remains visible as a sidebar during review, with repository labels, selected-row
highlighting, PR state, check rollup and review decision. GitHub statuses use a GraphQL request per
loaded repository page through configured `gh`; other providers use their status APIs. Missing
permissions show an unavailable indicator without hiding PRs. Refresh PRs reloads statuses. Narrow
screens retain list/detail navigation.

Select a line or same-side range in a Pierre diff and click the gutter **+** to add feedback. PR
comments offer the PR's provider (posts an inline review comment at the pinned commit) or **Agent
task** (opens task creation with the selected location and feedback). Failed posts retain the draft;
stale PR heads require refreshing. Comments require an explicit post action. Agent-diff feedback is
saved atomically in task chat with its original code excerpt, ready for the next Run/Continue turn.
Comments matching the current excerpt appear inline; changed excerpts are labeled as earlier
snapshots. Pierre **Edit** still edits the file draft; line commenting uses its gutter and
annotation APIs. These controls are available in web and desktop; mobile offers **Comment on line**
for PR files and shows saved task feedback in chat.

Drag line numbers or Shift-click the last line to open a multiline comment. **Suggest code change**
prefills the selected new-side code; edit it or clear it to propose a deletion. The explanation and
replacement travel together as a GitHub suggestion block or agent feedback. Suggestions do not apply
files automatically. Ranges must stay on one side; PR suggestions require all selected lines to be
present in the patch, so omitted context is never invented.

PR pages and detail threads are cached in the runtime SQLite database (up to 500 entries). Cached
results return immediately; entries older than one minute refresh in the background. The runtime
checks the first open-PR page of every registered repository every minute, even without an open
client. Visible clients check the cache every ten seconds. Failed refreshes retain cached data with
an error and wait a minute before retrying; Refresh PRs/details requests a fresh read immediately.

**Settings → Updates & diagnostics → Activity & message history** provides searchable, paginated
history. Task messages survive task removal; streamed responses update their existing record. Task
status/activity, agent turns and approval decisions, automation progress, Git/gh command outcomes,
authenticated integration requests/results and terminal connections/input metadata are recorded.
Common credential fields and bearer tokens are redacted; raw terminal keystrokes are not retained.
Agent tool events are recorded at the detail exposed by each provider. The log stays in the host
SQLite database.

On iOS, make a Shortcut with **Ask for Input → URL Encode → Text → Open URLs**. Use
`dovo://task?text=<encoded input>` as the text URL. Optional encoded parameters are `title`,
`repositoryId`, and `agentId`. This opens a draft chat with the supplied text. Choose its model and
checkout, then send the first message to start the task and generate its title. It uses the phone's
existing pairing over the private network; no credential belongs in the URL. Cold-start and
foreground links use the same inbox. Unsubmitted requests persist on the phone, including while
offline/unpaired, and are logged on the runtime when connected. This URL flow opens the app; it is
not a headless Siri App Intent.

### Daily coding workflow

The conversation follows [AI Elements](https://elements.ai-sdk.dev/): Message, Conversation, Prompt
Input, Queue and Tool designs, adapted as small components in `@dovo/studio-ui` with the upstream
MIT license retained. The prompt footer opens task model settings, user messages align right,
message actions give copy feedback, and tool cards disclose provider events with status badges. Expo
keeps native controls with the same compact conversation hierarchy and a Done action inside the
composer. Mobile tabs show Threads, PRs, and the enabled Browser and Terminal workspaces. Open
Issues and Settings from the header menu. Automations is under **Settings → Task workflow**. Detail
views and the keyboard hide the tabs. **New thread** opens a thread from any tab. On a fresh device,
**Threads → Connect a computer** opens pairing. Thread shortcut URLs continue through the persisted
shortcut inbox.

- The task sidebar shows pinned tasks first and supports priority, recent activity, newest, project
  and title sorting. It can show collapsible status or project sections, or an ungrouped list.
  Search includes message text; filters include working, review, failed, snoozed and settled tasks.
  On mobile, message search applies the project and archive filters on each computer before it
  limits results to 50 messages, so newer matches in other projects cannot hide the selected
  project's matches. With a project filter, mobile searches only the computers that have that
  project. A history change on one computer searches that computer again and keeps the other
  computers' results. To retry a computer that failed, clear and re-enter the query or return to the
  Tasks screen. Results from other computers stay available. Runtimes advertise filter support with
  `taskSearchScopeSupported`. An older runtime returns its 50 newest matches from every project, and
  mobile filters them on the phone. When that page is full, the list shows **Update … to search
  every message in this filter**. Mobile offers the same grouping choices in its task filters.
  Settle retains the conversation, queue and checkout; reopen it from the Settled filter. Car Mode
  keeps the project name beside each task's status.
- Task settings lets you rename a task, select a reusable agent and override its model/reasoning.
  Model discovery uses the configured provider executable. Overrides never mutate the reusable
  agent; changes start a fresh provider session. Stop the active turn before changing settings.
- Follow-ups use an atomic, idempotent runtime endpoint. They run one at a time in queue order
  across all four integrations. Queue management operates on message IDs, so a streaming reply
  cannot overwrite a submission. The queue allows 50 pending messages. Drafts stay editable until
  submission; unsuccessful requests retain their text for retry.
- Stop and provider failures pause pending work. Restart preserves pending messages and pauses them
  for explicit resume. Removing a queued item retains its submission in the activity log. Queuing is
  between turns; it does not inject text into an already running provider turn.
- Each turn records its provider, model, reasoning, start/end times and result beside its response.
  Reasoning summaries appear inline. Tool activity shows recent operations and expandable provider
  details. The full log remains in Devices & runtime. A diff-refresh failure reports a review error
  while preserving successful agent work and its response.
- The conversation suggests **Compact** when reported context use reaches 80%. The composer can
  compact an idle session on desktop or mobile; completed manual and automatic compactions appear in
  the conversation. Codex uses its app-server command, Claude uses `/compact`, and OpenCode uses
  session summarization. ACP uses `/compact` only when the connected agent advertises that command.
  Cursor handles context summaries automatically and has no manual compaction API. Hermes, Copilot
  and Muse use their native compression or history-compaction commands; Grok follows its advertised
  ACP commands. A provider error leaves the previous context meter and session intact.
- Mobile provides queue/steer controls, tool history, pin/settle/snooze actions, task-specific model
  settings and read-only per-turn checkpoint diffs. Long-press a task for metadata and actions. The
  command palette supports arrow keys and Enter; the terminal remains fully collapsible.
- Agent questions appear as compact answer cards in the conversation, with a **Needs input** marker
  in the task list. Choose options, select multiple answers where supported, or write your own
  response. No answer is preselected. The card temporarily replaces the composer; existing drafts
  are retained. **Send answers** continues the provider request; **Decline** explicitly declines it.
  **Stop**, provider cancellation and runtime shutdown dismiss pending questions. Archiving or
  deleting a thread cancels the pending questions and approvals of the thread and its child threads.
  Restore does not reopen them, so the agent must ask again in a new turn.
- Codex supports `item/tool/requestUserInput` and standard MCP form elicitation; Claude supports
  `AskUserQuestion` and MCP forms; OpenCode supports both question API versions; ACP advertises form
  elicitation. Availability depends on the connected provider. Codex opts into its experimental
  question API, following the installed protocol and
  [app-server documentation](https://developers.openai.com/codex/app-server). Flat JSON Schema forms
  support text, numbers, booleans and enumerated lists, with validation before accepting answers.
  URL/browser elicitation and extended `openai/form` schemas are not supported.
- Questions can be answered from any paired device. An already resolved request rejects later
  replies, so another device cannot overwrite an answer. An agent that reuses a question key with
  different wording, or in another thread, gets an error after the first answer. The old answer does
  not count for the new question. The saved answer keeps this check after a restart. An answer saved
  by an older runtime has no prompt identity, so reusing its key fails, even with the same wording.
  The activity log retains the question, result and non-secret answers. Fields marked secret are
  masked in question history and omitted from HTTP request-body logs; a provider's own output may
  still echo submitted values. Pending questions belong to the live turn and are cancelled on
  restart, rather than replayed into a new provider session.

### Attachments and branches

Use the paperclip in the desktop/web composer to attach up to five files, 5 MB each. Dropping files
or pasting an image works too. iOS and Android use the native file picker. Uploads require a runtime
connection; attachment drafts live on the host and appear on paired devices. File-only messages are
supported. Queued messages retain their files; the runtime deduplicates repeated upload/message IDs.
You can attach an image before sending the first message. Mobile saves the new thread on the
selected computer after you accept a valid attachment. Cancelling the editor or pasting an empty
clipboard leaves the draft local. If another device sends an existing draft while the file picker is
open, the attachment goes to connection status for review. If an upload fails, retry or remove the
file before sending. On desktop and web, the composer saves pending text before opening the image
editor.

Desktop/web and mobile optimize large PNG, JPEG, WebP and HEIC/HEIF images locally before upload.
Images up to 50 MB can be resized to a maximum 2048-pixel edge and compressed below 3.75 MB to leave
room for base64 encoding. Smaller images remain unchanged, transparency is preserved, and animated
GIF, PNG and WebP files are kept intact (and must fit the 5 MB attachment limit). Mobile converts
HEIC/HEIF to JPEG; browser support for decoding HEIC/HEIF varies. The original source file is kept.

Desktop/web composer attachments use compact chips with 20-pixel thumbnails; full filenames appear
on hover. Click a file chip to preview an image or text, download it on desktop/web, or share it on
mobile. PNG, JPEG, GIF and WebP images use native provider image inputs; ACP does this only when its
agent advertises image support. Other files are supplied through local file paths, with UTF-8
excerpts included in the prompt (up to 32,000 characters per file). Binary documents require the
agent's own file-reading tools. Model vision support still depends on the selected provider/model.

File contents are stored in the host SQLite database. Provider-readable copies are placed in the
private `attachments` directory beside it, outside project checkouts. Workspace snapshots and upload
activity contain metadata, not base64 bodies. Removing a draft chip keeps its original upload
record; submitted attachments remain available with chat history. Back up the runtime database to
retain files.

Open **Branches** in task settings or **Projects → Project settings**. The selected working
directory chooses between the project checkout and a task worktree. Filter local and existing remote
refs, switch to an existing branch, or create a branch from the current checkout. Remote choices
create a local tracking branch; fetch new refs using the project's configured Git CLI in its
terminal.

Switching requires a clean checkout, no running agent there, and no unapplied saved diff drafts. The
runtime rejects stale branch selections and never forces checkout or stashes changes implicitly.
Affected tasks retain their conversation and attachments, pause any existing queue, clear stale
diffs, and start a fresh provider session. Other task worktrees remain untouched. A branch change
made in an external terminal also starts fresh provider context on the next task turn. Turn labels
retain the branch where a response was produced.

After building, `scripts/verify-daily-workflow.cjs` exercises real runtime/UI communication with a
local app-server fixture: send, queue, deduplicate, pause/resume, inspect tools, change task models,
and pin/archive/restore. `scripts/verify-questions.cjs` checks required answers, option/text input,
provider replies, decline, stale replies and cancellation in Electron. `scripts/verify-mobile.mjs`
also verifies native queue cancellation, agent questions and task settings. These checks use
isolated data and deterministic fixtures, without paid agent execution.
`scripts/verify-attachments-branches.cjs` also covers desktop upload/paste/drop, previews, provider
delivery and branch changes. The mobile walkthrough uses a fixture file in the test app’s Documents
folder to exercise its native picker and SCM branch controls.

The desktop/web folder picker uses a path header, directory list and keyboard footer. Arrow keys
highlight folders, editing the path refreshes directories automatically after a short pause, Enter
opens one, Backspace goes to the parent, and ⌘/Ctrl+Enter chooses the current folder. Escape returns
to the repository form. `scripts/verify-folder-picker.cjs` checks this flow against an isolated
runtime and temporary folders.

Desktop/web selectors open next to their field, with arrow-key navigation, Enter to select, Escape
to close, selected markers, and disabled choices. Lists with more than eight choices also have a
search field. Folder browsing supports live filtering and retry; GitHub browsing retains pagination
and searches the repositories already loaded.

See [Queue, steer and agent questions](chat-interactions.md) for live guidance, follow-up ordering,
Astra forms and interruption/retry behavior.

Each new agent turn captures a Git tree before provider execution and another after completion,
failure, or cancellation. An alternate index preserves the real staging area and checkout; existing
local edits become the baseline. Trees are retained under `refs/dovo/checkpoints/<turn>/before` and
`after`. The turn stores its own read-only diff, accessible from **Review turn** below the response.
The main review pane still shows cumulative checkout changes against HEAD. Tool events are grouped
with their corresponding responses, and turn errors remain visible in history.

Snapshots include tracked and non-ignored untracked files. Ignored files are excluded; submodules
retain their commit reference, not their internal working-tree edits. Text previews allow 200 files,
2 MB per side and 8 MB total per turn; binary/symlink/submodule and overflow paths are listed
without text previews. Snapshot trees retain file contents independently of preview limits. Runtime
interruption preserves the starting snapshot and marks the unfinished checkpoint explicitly.
External file changes during a turn also appear in its diff. Desktop and web can revert a file from
its turn checkpoint. File restoration does not rewind the provider conversation. See
[Source control](source-control.md) for linked checkouts and recovery snapshots.

Desktop/web thread rows show the task title, repository, checkout branch, agent/provider icon,
runtime host and agent icons, and working/input status or relative finish time in three compact
lines. Queue details remain in the status tooltip. Both approval requests and agent questions appear
in a **Needs input** group that stays above the other sidebar sections, including pinned threads.
These rows show the question, or the command that needs approval, in place of the repository and
branch. The **Working** section sits below **Open** and starts unfolded. Ordinary child questions go
to the coordinating parent agent first. It can answer from known instructions and repository context
with `subagent_answer`, or omit answers to escalate the same form when human input is needed or
wanted. Secret questions and permission approvals always require a human. Local child requests
appear in ancestor conversations with the child's name; requests on another computer appear as
labeled cards linking to their owning thread for review. Notifications open the main local
conversation. Children inherit the parent's permissions, including Full access, unless explicitly
restricted or attached to a read-only checkout. Finished parents with active child threads or live
native subagents move to **Waiting** until their family finishes; input requests take priority.
Search includes branch, agent and host names. New turns record the runtime hostname for history;
older data can lack that field.

The Working indicator in the thread overview and conversation shows seconds during the first minute.
After that, it shows whole minutes on desktop, web and mobile.

In desktop and web Studio, selecting a thread or a conversation search result on another paired
computer opens it on that computer. On the web, Back and Forward retain the owning computer even
when two computers have a thread with the same ID.

On iOS and Android, opening a Studio thread link from another app takes you to the thread on its
paired computer. Cached threads can open while that computer is offline. If the computer has been
removed from your pairings, Studio shows a message and gives you a way back to Threads.

Agent configuration and task overrides offer **Supervised**, **Auto-accept edits**, **Auto**, **Full
access**, and **Read only**. Existing saved `ask` and `workspace-write` values retain their behavior
under the first two labels. Tasks can inherit their agent's mode. Mode changes start fresh provider
context on the next turn and never change a reusable agent through a task override.

For supported web approval requests, **Always allow web in this project** remembers browsing and
search permission across that project's threads and runtime restarts. This leaves shell commands,
file changes, read-only restrictions, and requests requiring policy review under their existing
rules. Change the setting in desktop **Project actions → Manage approval rules** or the mobile
thread menu's **Project approval rules**. The **Ask before web requests** action revokes it.

Approval cards offer only the scopes the provider offers for that request. When a Muse request has
no single-use choice, the card does not show **Allow once**. An older client can still show it, but
the runtime rejects that choice and keeps the request pending. If a provider withdraws a request,
its card closes and a later decision cannot save a rule. The runtime keeps the outcome of the last
256 finished approvals. Sending the same decision again after a lost response succeeds. A different
decision fails with the original outcome, for example "This approval was already answered: Allow
once."

The computer-wide **Always allow web requests on this computer** switch covers all projects and
threads, including threads without a project. It is off by default and saved in the computer's
runtime preferences, shared with paired devices. Desktop exposes it under **Running tasks →
Supervised mode**; mobile exposes it under **Computer preferences → Supervised mode**. Enabling it
also releases web requests already waiting for approval. Turning it off restores each project's own
web rule. Commands, file changes, read-only restrictions and policy review retain their rules.

- Codex Auto sends `approvalsReviewer: auto_review` with workspace sandboxing and on-request
  approvals. The runtime checks that the harness enabled review before starting the turn. Full
  access requests `danger-full-access` with `never` approvals and checks the returned policy.
- Claude uses native `default`, `acceptEdits`, `auto`, and `bypassPermissions` modes. Auto delegates
  approval decisions to its classifier; it does not blindly accept approval callbacks. The harness
  can still require input for special actions, and account/model/administrator policy can restrict
  mode availability. When Claude settings for the computer or checkout disable Auto, the access
  picker explains the restriction. Saved Auto selections use Supervised access there.
- OpenCode supports Supervised, Auto-accept edits, Read only, and Full access through its permission
  rules. This integration does not expose harness Auto review. ACP currently supports Supervised and
  advertised Read only modes; unsupported selections are disabled and rejected before running.

Auto-accept edits allows workspace changes while retaining approvals for actions outside the
provider's automatic edit scope. For ACP permission requests, each reported edit path must resolve
inside the thread workspace or an editable linked checkout. ACP asks for approval when a path is
outside those folders or missing. Cursor offers its native Auto-review instead of interactive
approvals, and clearly labels the SDK’s automatic-execution fallback. For other providers, Auto is
harness review, not an unattended/bypass alias. Full access opts into the provider's broadest mode;
host and organization policies still apply. See the
[Codex app-server documentation](https://learn.chatgpt.com/docs/app-server) and
[Claude SDK permissions](https://code.claude.com/docs/en/agent-sdk/permissions).

On desktop and web, **Settings** (the gear at the bottom of the navigation) contains **Agents** and
**Devices & runtime**. Agent configuration, pairing, device management, runtime commands, and
activity history remain available in these sections.

Task triage: pinned tasks come first, then requests needing input, failures, running tasks, and
recent activity. Settle moves a task to the collapsed Settled section (stored compatibly as
`archived`); Reopen or sending a message returns it. Drafting leaves it settled. Reopening shows the
latest message and follows new messages while history preloads; scrolling up pauses following. With
inactivity settling enabled, a completed child can move to Settled once its parent holds the current
result. The parent can stay active or pinned, and its saved result remains available. Archived
threads still require Restore before sending. Snooze hides a task in Snoozed until its deadline,
with presets of 1 hour, 4 hours, 24 hours, 2 days, 3 days and 7 days. Manual Unsnooze is available
at any time. Snoozing does not stop a running agent. Hover or focus a row for project, branch, host,
model, queue, and terminal-session details.

To resume a stopped child, open the child thread, write a follow-up, and choose **Resume child with
message**. Studio runs that message and keeps earlier child prompts paused. An idle parent picks up
the new result automatically if its queue is active. A paused parent keeps the result in its inbox.

When you load earlier messages, history stays in conversation order. If an older page and a retained
conversation window contain the same message, Dovo shows it once and keeps the newer copy.

New task opens an empty chat. The first message defines the task and generates its title. Settings →
Agents → Task title generation selects the harness, model and reasoning used for titles. This runs
separately from the task harness, in a temporary directory with read-only permissions and approval
requests denied. Generation failures preserve the composer draft for retry; first send requires a
runtime connection.

Tasks can select Codex, Claude, OpenCode or ACP directly without creating a saved agent. The
composer model/access controls open the task harness picker, including model, reasoning and access.
Connection and instructions allows per-task executable/server, ACP arguments and instructions. Saved
agents remain optional presets. Choose the project and local checkout or worktree in the composer
before the first send; checkout mode is fixed after sending. Task-specific harness configuration is
persisted and changes reset the provider session for the next turn. Model and reasoning choices come
from the selected harness catalog.

Codex settings also expose **Speed** and **Daybreak** using the connected harness's capabilities.
See [Codex speed and Daybreak](codex-modes.md) for availability, permission behavior and the App
Server settings used for each turn.

Automation editing keeps canvas measurements, drag previews and selections local; final node
positions and graph edits synchronize to the runtime. Invalid connections are blocked before they
are added. Run and enable actions validate the graph and wait for pending saves. A running or
waiting automation cannot be started again, and switching flows clears its local controls and
webhook credential display. Scheduled automations are checked independently so one invalid schedule
cannot block other flows; switching trigger modes resets the next scheduled time. Accepted manual
starts are deduplicated by request ID, and run snapshots preserve their original steps as the
automation is edited. Failed or cancelled runs can resume unfinished steps with their existing task
chats and checkouts. See [Automations](automations.md) for recovery behavior and mobile editing.

`verify-automator.cjs` exercises native node dragging, edge selection/deletion, validation, task
execution and human review against an isolated fixture runtime.

The thread's **i** button toggles project information. Its open state is an app-wide local
preference: switching threads or computers shows the new thread's project without closing the panel,
and leaving/reopening the app retains the choice. Click **i** again to close it. Desktop keeps the
panel open when clicking elsewhere or pressing Escape; nested menus and dialogs still close
normally. Mobile docks a scrollable project panel below the header so the conversation and **i**
button remain accessible. The panel shows the current project's checkout, computer, Git status,
linked PRs, scripts, changes and watchers.

### Project and custom-agent resources

Settings → MCP, skills & hooks manages resources at [four scopes](scoped-settings.md): Global →
Computer → Project → Project on computer. Shared projects match by Git remote identity. Custom-agent
entries with the same name apply last, including disabled entries. Changes start a fresh harness
session on the next turn.

MCP servers support local stdio commands and Streamable HTTP, with connection testing. Environment
and header bindings reference environment variables on the runtime host; bearer authentication uses
an environment-variable reference too. Codex, Claude, OpenCode and compatible ACP harnesses receive
the enabled configuration. ACP HTTP servers require the harness to advertise HTTP MCP support.

Skills can be written in Settings or imported from a runtime-local SKILL.md containing YAML name and
description fields. Imported instructions are stored as a copy and supplied to the harness to apply
when relevant. Supporting files remain at the original source path. This does not modify native
harness configuration or install skills globally.

Use **Browse skills.sh** to search public GitHub skills and import their instructions and supporting
files. Imports pin a Git commit and store an isolated copy in the runtime's skills cache, without
running installation scripts. When a repository publishes multiple agent-specific copies, imports
prefer a unique portable bundle in its root `.agents/skills` directory. Source links and revisions
remain visible in the editor. Bundles are limited to 200 regular files / 8 MB; other sources can be
imported from a local SKILL.md.

**Browse MCP Registry** searches the official Model Context Protocol registry's latest active
entries, with pagination. Choose a Streamable HTTP or supported stdio package variant (npm via npx,
PyPI via uvx, OCI via Docker), then review its arguments, static values and environment bindings.
Required placeholders must be replaced before saving or testing. Unsupported variants remain visible
with an explanation. Saving a catalog entry does not start the server. Duplicate names are rejected
rather than replacing an existing project or agent resource.

Mobile pairing checks approval immediately, cancels its waiting request when backgrounded, and
starts a fresh check when the app returns to the foreground. Manual addresses accept a bare host and
port using HTTP, or an explicit HTTPS address. Pairing rejects loopback and wildcard addresses
before requesting approval; use a LAN or VPN address reachable from the connecting device. Approved
credentials are stored before loading the workspace, so a connection failure can be recovered with
Reconnect without generating another code. The same pairing request secret can recover its issued
credential until the request expires (two minutes); it cannot create another device or recover a
revoked credential. Desktop preserves its runtime port and bind address across restarts; `DOVO_PORT`
and `DOVO_HOST` explicitly override the saved listener.

Desktop opens Tasks or restores the last-opened thread. Tasks from saved runtimes appear together in
the task sidebar; opening a task selects its owning runtime. Computers are managed in Settings →
Devices & runtime. Matching task or repository IDs on different computers remain independent.
Offline devices retain cached tasks, labelled offline. Adding a runtime never imports another
device's workspace. Desktop stores credentials with Electron's encrypted storage; mobile uses the
iOS Keychain / Android Keystore through SecureStore. Browser connections remain in the current
browser's local storage.

Open **Connection map** in **Devices & runtime** on desktop and web or **Computers** on mobile. It
shows the selected routes to paired computers and links reported by their saved thread watches. On
desktop and web, **Connection list** returns to the saved computer list.

When a paired computer has a saved watch for a thread on another computer, open the thread from its
parent to read a preview. The parent computer must still have access to the owner. Pair the owning
computer directly to reply, answer requests, open attachments, or read a full message that was
shortened in the preview.

On mobile, normal Send and Add to queue save the message on the phone before delivery. Offline
messages and new threads survive an app restart and send automatically when the app is active and
their computer becomes reachable. New thread uses the selected computer's cached workspace even
while disconnected; a never-loaded computer needs an initial connection first. Choosing a cached
project or computer for a new local draft needs no network request. Start in background opens the
next draft after the message is safely saved locally; execution starts when the computer receives
it. Automatic project selection also needs an updated runtime. Uploading files, editing queued
messages, steering a running agent and Send now require a connection. Failed local storage leaves
the draft available for retry.

The open computer updates live. Other-computer refresh defaults to every two minutes on Wi-Fi and
pauses on cellular; choose a different frequency in **Settings → This app → General → Battery &
background**. Opening the app restores the selected computer first and delays background checks.
Actions use live updates without downloading another snapshot after every change. With a cached
workspace, startup and foreground resume let the live stream finish its first connection attempt
before starting HTTP snapshot fallback. Failed or unsupported streams wake fallback immediately;
without a cached workspace, the initial HTTP read starts immediately.

The mobile native build permits HTTP to user-selected runtime addresses, including LAN IPs,
Tailscale DNS names, and NetBird custom domains. Its ATS configuration uses `NSAllowsArbitraryLoads`
without the narrower keys that override it on current iOS (see
[Apple's ATS documentation](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowsarbitraryloads)).
HTTPS still uses normal certificate validation; pairing tokens remain required for either transport.
Use HTTPS or a trusted private network for remote connections. `0.0.0.0` and `::` are listener
addresses, not connection targets.

The mobile interface uses compact system buttons, large list titles, separator-based task and PR
rows, searchable selection sheets, and grouped secondary settings. Glass is reserved for navigation,
actions, and the composer. Tasks support pull-to-refresh; searching tasks and PRs uses deferred
input so typing is not blocked by filtering. PR reads bypass mutation-triggered workspace refreshes,
and the overview pauses polling while a PR is open. Visited screen modules render from cache without
an intermediate loading screen. Automation triggers use a native switch, with older runs collapsed
and direct navigation to their tasks.

Mobile chat messages, PR descriptions, and PR discussion use native GitHub-flavored Markdown
rendering, including selectable text, links, code blocks, lists, quotes, and tables. The renderer’s
optional math and syntax-highlighting assets are disabled to keep the native build small. Thread
headers and task details label the latest turn’s recorded execution host; drafts show the connected
runtime as their destination. Historical turns without a recorded host show an unknown device,
rather than attributing them to the currently connected runtime. Task rows reserve space for the
device beside the branch.

Local file links in task chat (absolute paths, relative checkout paths, `file://` URLs, and
`sandbox:/` file links) open a preview served by the connected runtime on desktop/web and mobile.
Source line suffixes are removed from the file lookup. Images render inline; mobile image previews
also offer the original file. The preview page renders images, text and sandboxed HTML, and PDFs and
offers **Download original**; unsupported formats retain the download action. Files outside the
checkout must be explicitly linked by the assistant in that thread. Preview URLs expire after 15
minutes, contain no device token, and stop working when the device is revoked. Opening a chat file
never creates a checkout or runs its setup. HTTP runtime connections remain supported.

In a thread’s **Files** workspace, use **Preview folder** on a folder row to browse from that
folder. Open a file to preview it beside the tree on desktop, web, and wide mobile layouts. On a
narrow screen, use **Browse files** to return to the same folder. Use the up action to go to the
parent folder.

Use **Next page** and **Previous page** to read through text files up to 100 MB, including files
with long lines. Refresh to start over if another process changes the file. Editing is available
after loading a complete text file up to 1 MB. For RTF documents, the formatted preview shows
paragraphs, pages, bold, italics and underlining, up to 8 MB of source and about a million
characters of decoded text. Use **Show RTF source** to inspect the original markup. Older runtimes
open the available source preview.

The mobile Markdown dependency has a pnpm patch for live iOS accessibility geometry: wrapped
paragraphs and links recompute their screen coordinates after scrolling, keyboard changes and native
tab transitions, preserving VoiceOver navigation without flattening Markdown into a single label.
The patch also keeps inline code proportional to its containing paragraph, heading, list or table
and respects Dynamic Type. Inline code uses the native monospace font with a neutral background;
fenced code keeps its separate syntax-highlighted block styling. Run
`node scripts/verify-mobile-markdown.mjs <simulator UUID> --inline-only` for native inline-code
rendering and wrapping checks at standard and enlarged text sizes.

Mobile task conversations use `@assistant-ui/react-native` with the core external-store runtime.
Dovo owns messages, turn status, checkpoints, pending questions, approvals and queue execution;
assistant-ui renders message parts and the native scrolling viewport. The Expo UI composer submits
through the adapter and keeps its existing persisted draft, idempotent send, queue/steer and Stop
controls. Tool records attach to their originating turn, and changed-file checkpoint summaries open
that turn's snapshot diff. The desktop/web dialog includes a file sidebar, per-file change counts,
split/unified layouts and line wrapping. Narrow windows use a file picker. Legacy tool records
remain available below the transcript. Tool polling uses read-only requests without reloading the
workspace. The `assistant-cloud` package is needed to resolve optional upstream exports in Metro; no
cloud client or cloud persistence is configured. The conversation follows its measured native
content height through streaming Markdown and keyboard changes. Scrolling up keeps your reading
position; Latest message or a local send resumes following.

Opening a mobile thread uses its cached history and fetches at most one extra older page after the
latest reply lays out. Scrolling upward, jumping to a bookmark or restoring an older reading
position loads more as needed. The phone retains up to 500 recent loaded messages for offline
reopening; it does not download 500 messages merely to fill that cache.

Run `node scripts/verify-mobile.mjs <simulator UUID> --conversation-only` to verify streaming,
expandable tool output and checkpoint navigation against the isolated local harness fixture.

Mobile tabs preserve visited lists, filters and scroll position. Tasks, Issues, PRs/Pipelines and
Automations use native stacks: Back and the iOS swipe gesture return to the retained list. Routes
include their computer identity, so a matching ID on another host cannot open the wrong item. Issue
and pipeline details can reopen from the device cache offline; changes require fresh data. On
desktop and web, the list marks the open issue or run. Use **View first failed job** in a run to go
to its details. On mobile, failed jobs appear before the workflow graph. Automations keeps run
controls and history on a dedicated detail screen, with pending run retries retained across Back and
reopening. See the [source navigation notes](design/source-navigation.md). Hidden source screens
pause their refreshes; background PR polling leaves the pull-to-refresh indicator idle. Changing
computers resets host-specific detail screens while retaining the aggregate task list's search,
filters, sorting and scroll position, as well as connection settings. Short choices use anchored
native iOS menus, with searchable sheets for longer lists. Inside an existing sheet, longer choices
expand into an inline searchable list to keep a single native presentation. Task filters and compact
device summaries scroll with the thread list, and Settings groups computers, agents and project
tools into separate pages. Pairing requires only an address and code; names and connection help are
optional details.

iOS icon actions use circular SwiftUI buttons with native press feedback. Thread controls stay in
one glass capsule in the top-right toolbar; the subtitle keeps the project and execution device
together. The composer uses a slim glass field with attachment, microphone and round Send/Stop
controls. Touch and hold a thread row to open its actions, including pin, snooze and settle. In
Threads, choose **Select** in that menu, then tap other rows to add them to the selection. Modal
forms use system sheets with a native navigation toolbar, drag indicator and dismissal handling.
Navigation uses compact headers and inset content, with secondary actions in plain buttons or menus.
iOS tab scenes use the tab controller's measured safe area so the last list row stays above the tab
bar. This follows
[Expo's native safe-area handling](https://docs.expo.dev/router/advanced/native-tabs/#safe-area-handling)
for screens with a header before their scroll view. The small `@expo/ui` pnpm patch exposes
SwiftUI's `navigationBarTitleDisplayMode` so sheet titles stay inline while retaining the system
toolbar and Close button. Remove the patch when Expo UI provides that modifier. Text actions reserve
their own width, wrap at narrow widths and grow with Dynamic Type; their touch targets remain at
least 44 points. Conversation send/retry and attachment state survives switching between Chat,
Changes and Terminal; hidden chat views stop polling tool activity. Pending send identities also
survive Back/reopening within the running app, scoped to the computer and thread. Confirmed delivery
clears a false transport error; a delayed response never clears newer draft text. The
`--composer-only` verification flow checks draft retention, retries after a lost reply, attachment
cancellation, queueing and Stop. Run
`node scripts/verify-mobile.mjs <simulator UUID> --settings-only` to check a delayed, failed model
settings save: dismissal and edits stay disabled while saving, then the selected values and draft
remain available for retry. Run
`maestro --device <simulator UUID> test apps/mobile/maestro/sheets.yaml` for native swipe dismissal,
reopening and the system Close control.

Tap the composer's microphone to dictate in the device's preferred language, then tap it again to
finish. Recognized words appear in the locally saved draft. iOS chooses its available recognition
service; Android prefers a confirmed installed language model. Speech recognition may need a network
connection. Microphone/speech permission is requested on first use; denied access can be changed in
system Settings. Switching away from Chat or backgrounding the app ends capture and keeps recognized
text. Dictation never sends automatically and does not save an audio recording.

After dictation, the runtime performs light cleanup using the harness, model and reasoning level in
**Settings → Agents → Titles & dictation**. It adds punctuation and removes hesitation sounds while
preserving wording, language and developer identifiers. **Undo cleanup** restores the original;
**Keep original** skips a pending cleanup. Editing or sending the draft prevents a late cleanup
result from replacing it. If the computer/model is unavailable, the original stays editable and
cleanup can be retried. Both runtime and native app must be updated for this feature; Expo Go and
older native builds do not include the speech recognition module.

`node scripts/verify-mobile.mjs <simulator UUID> --dictation-only` checks denied microphone access,
draft retention across panes, editing after failure and the absence of automatic submissions. It
temporarily denies microphone permission in that simulator and resets it after the flow. Real
microphone accuracy and language-model availability still require a device test.

Unchanged snapshot responses preserve conversation identity instead of rebuilding it every second.
Last-seen labels update at most every 30 seconds during idle polling; real workspace changes,
questions, approvals and connection failures still publish immediately. Exact contact timestamps
remain available to offline status and persistent caches. Run the `--navigation-only` mobile flow
for native menus, long thread labels, touch targets, swipe-back, incoming task routes, cold draft
creation and tab-state retention.

### Browser and simulator previews

Open **Browser → Host browser** to control a browser running on the task’s computer from desktop,
web or mobile. Its canvas stream reaches host-only `localhost` servers without exposing their ports.
Use Direct preview for a local browser or **Simulators** for devices on that task’s runtime. iOS
uses Xcode Simulator; Android uses Emulator and ADB. A connected phone can be ready even when live
preview is unavailable. **Start** is for simulators and emulators. See the
[browser and device guide](design/browser-and-devices.md) for setup, remote addresses, current
boundaries and planned improvements.

Agents on Codex, Claude, OpenCode and ACP receive task-scoped `dovo_task` tools. They can discover
devices, boot simulators, open URLs, capture screenshots, tap and type in live simulators, and run
or read commands in the task’s shared terminal. Quick noninteractive commands still use each agent’s
normal command tool; the Dovo terminal is for interactive, persistent or user-visible work.

## Workspace row layouts

Open **Settings → Appearance → Customize workspace rows** on desktop, web, or mobile. Choose
**Threads**, **Website tabs**, or **Terminals** to edit that list. You can also open the editor from
the Threads or Terminals list controls, or from the Browser tab list. On mobile, look in the list
header menu for Threads and Terminals, and inside **Browser tabs** for websites.

**My rows** previews up to three items from your workspace and includes different computers when
available. Missing metadata stays blank, and private and temporary website tabs stay out of the
preview. Switch to **Examples** to try fields your rows do not currently have. The preview updates
as you move fields between **Top**, **Middle**, **Bottom**, and **Hidden**. On mobile, touch and
hold a field, then drag it to a line or between fields. Drag near the edge of the sheet to scroll.
On desktop and web, click and drag. You can also select a field and use **Field position**, **Move
field earlier**, and **Move field later**. You can add spacers, show compatible fields as icons,
wrap titles to two lines, and choose a uniform row height. Title and status always stay visible. For
Threads, **Status format** switches between **Icon + time** and **Icon + label + time**. The time
shows a running turn's duration or the age of the latest status update.

Threads can show their branch, computer, model, linked work, running terminals, and subthreads. Move
**Running subagents** out of **Hidden** to see active workers separately. Website tabs can show the
site or full URL, browser profile, computer, and linked thread or project. Terminal rows can show
their directory, checkout, computer, activity, and related terminal alerts. Details appear when the
item supplies them. The layouts apply to lists and sidebars. Compact pinned-page tiles and Car mode
keep their own presentations. Each device saves its layouts locally. **Reset to default** restores
just the selected row type.

## Updating and Live Activities

See [releases, local iPhone updates and Live Activities](releases-and-updates.md).

## Inspiration

The developer experience is inspired by T3 Code, Codex, and Claude.

See [turn ownership and recovery](orchestration.md) for the T3 orchestrator v2 takeaways: durable
submission receipts, separate provider completion and change capture, and retired-provider callback
protection. Removed queued messages cannot return through a lost-response retry.

### Decide what to do in the inbox

**Needs you** opens the inbox with the requests that wait for you. Every approval has its own row.
Check the computer, requesting thread, command and path for each request. **Allow once** grants only
that request. If the provider requires a longer permission, open the thread to inspect the available
scopes. **Deny** applies to a single request. A reply goes to the question shown in that row.

| Action                                             | What changes                                                                                                                            |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Mark read                                          | Clears the unread marker. The header count covers only the filtered list.                                                               |
| Dismiss                                            | Hides this revision on this client. Use **Dismissed** on desktop or **Restore dismissed items** on mobile to bring it back.             |
| Snooze                                             | Hides a thread until the displayed time. You can unsnooze it earlier.                                                                   |
| Settle thread                                      | Moves the conversation to Settled. You can reopen it from there.                                                                        |
| Start implementing plan or Ask agent to fix checks | Sends instructions to the thread agent on the named computer. This can incur usage charges.                                             |
| Stop all subagents                                 | Stops the children and their descendants and clears pending subagent messages after confirmation.                                       |
| Keep this and archive others                       | Stops and archives the other runs. Merging is a separate step. Deleting losing worktrees is optional and can discard uncommitted edits. |

A failed run shows the reason from its last turn. When no computer is connected, the inbox says so
instead of reporting that you are all caught up.

**Checks passed** describes the recorded checks. A failed run can still need attention with passing
checks. [Inspect checks and external actions](automations.md#review-a-threads-checks-and-actions)
before retrying a write. Marking an action reviewed changes only its review marker.

Run `pnpm test:inbox:browser` to check decisions against a disposable local runtime and test the
mobile inbox with a browser adapter.

### Thread archive and subagents

A successful turn shows **Done** until you read the result. After you read it, the thread shows its
finish time. Older threads without a finish time show the last prompt or creation time.

Settle keeps a finished thread in the sidebar’s Settled group. **Archive thread** hides it from
normal lists; select **Archived** in the thread filter to restore it. **Delete thread** asks for
confirmation and removes its conversation, stored attachments, and thread activity. Project files
and worktrees remain on disk. Stop active turns, close terminals, and finish or cancel linked
automation runs before deleting a thread.

The task workspace **Agents** panel shows subagents reported by Codex and Claude, including their
last reported activity, elapsed time, and available model, reasoning, and usage details. Expand a
row for its prompt and latest update. This data is saved on the task’s host and appears on desktop,
web, and mobile. Earlier runs without captured subagent data are not reconstructed. Unsupported
harnesses and unreported metrics remain empty; offline or ended runs do not show stale agents as
currently working.

On wide Android layouts, **Side chats**, **Agents**, **Browser**, and **Devices** can open beside
the conversation. Open a child thread from **Side chats** or **Agents** to read and reply in the
inspector while the parent conversation stays visible. Android Back returns from the child to the
inspector. In landscape, the keyboard leaves the composer in the conversation. Use **Close
inspector** to return to the conversation. Previews can still expand to fill the thread area.
Compact layouts open these tools in their usual views.

### Connection and credential editing

In desktop **Devices & runtime**, choose **Connect your phone** for a QR code and manual
address/code instructions. Scan with the iPhone Camera, review the address in Dovo, then pair and
approve on the Mac. For an address change, use **Update connection address** and a fresh code from
the same computer. Existing saved routes retain their computer ID. You can paste all eight digits
together or separated by spaces or hyphens. **Forget computer** asks for confirmation before
removing the saved pairing and attempting to revoke this device’s access.

**Test resolution** asks the connected computer to resolve the current external secret reference. It
returns a masked hint and length on success. Editing the reference clears the previous result.

MCP credentials use named, masked fields. **Replace** changes a value, **Keep saved value** cancels
a replacement, and **Remove** clears that credential when you save. Stored references are handled
automatically. Validation errors identify fields without printing submitted values.

`pnpm test` builds API/runtime prerequisites before running the tests, including lifecycle tests
that execute compiled JavaScript. `pnpm verify` runs the complete typecheck, test, lint and build
sequence. Direct `pnpm exec vp test <file>` is useful for source-only tests; run the API build first
when directly invoking lifecycle tests.

### Continuing tasks after a restart

In a computer’s settings, **Auto-continue tasks after runtime restart** is off by default. Enable it
separately for each runtime to resume interrupted agent turns and previously unpaused message
queues, one task at a time. A running turn resumes before its queued follow-ups. Explicit Stop,
queue pauses, settled tasks and automation-owned tasks are not resumed automatically. Automation
runs retain their separate Retry flow. This setting does not change Mac login startup, HTTP/VPN
connectivity, or device pairing recovery.

Leave the option off to review work first, then choose **Resume task** in an interrupted task.
Automatic continuation failures keep an actionable error and remain paused for manual recovery.
Agent work may have changed files or external systems before the interruption; continuation does not
roll back those effects or promise exactly-once tool execution.

### Phone connection setup and recovery

In desktop **Settings → Devices & runtime → Manage**, the listener status shows whether the runtime
accepts connections beyond this Mac. **Enable LAN / VPN access** restarts the desktop-managed
runtime on all IPv4 interfaces, keeps the same port, and generates a fresh pairing code. Finish or
stop running tasks first. **Limit access to this Mac** reverses this. If `DOVO_HOST` or an external
supervisor manages the listener, change that configuration and restart that service instead;
reopening the desktop does not restart an already-running background runtime. Pairing and device
tokens remain required; HTTP is supported, and HTTPS is optional.

On iPhone, scanning a code lets you choose **Add a new computer** or **Update** a saved computer.
Choose Update only for the same computer at a new address. The pairing sheet stays open until the
request completes or you cancel it. Cancelling an offline request can be retried when the connection
returns. On desktop, address replacement preserves unsent edits under the new connection; use
**Retry sync** to apply them, or review the conflict if the host changed the same fields.

### Project Git actions

Independent code reviews are experimental and off by default. Enable **Independent code reviews
(experimental)** in the computer's **Settings → Pull requests & pipelines** on desktop, or **Enable
experimental code reviews** in its runtime settings on mobile. The setting applies to every client
connected to that computer. It enables independent agent reviews, findings, verification and
optional review approval. Disabling it hides those controls and preserves saved reviews. Review is
never required to commit or push; ordinary diffs and file browsing remain available.

The review card uses the final structured report from the reviewer's original turn. Progress text
stays in the reviewer thread. If an earlier runtime failed to read a complete report after progress
text, opening the review again can restore its findings. A recovered review still shows when its
checkout changes.

Project checkout controls and the desktop thread’s **Commit & push** button offer staging,
committing, pushing, and opening the working folder on the runtime computer. **Open** detects
installed applications each time you open the menu and shows only available choices: Finder on
macOS, File Explorer on Windows, a file manager on Linux, VS Code, VS Code Insiders, VSCodium,
Cursor, Antigravity IDE, Devin Desktop, Windsurf, Zed, and installed JetBrains IDEs. JetBrains IDEs
share a submenu. Applications must be installed on the computer running the repository, including
when you connect remotely; detection does not use your client computer’s applications.

Detection checks application bundles, Windows registry and install locations, PATH, JetBrains
Toolbox, Linux desktop entries, Snap launchers, and installed Flatpak packages. Removed launchers
are excluded. Updated Windsurf installations are identified as Devin Desktop when their installed
metadata has the new name. Devin’s separate agent CLI does not count as the desktop app. On WSL,
Windows VS Code variants open the Linux checkout through WSL integration; other Windows apps receive
its Windows folder path. Opening a task uses that task’s checkout.

Commit actions use staged files; **Push branch** retries a failed push without creating another
commit. Push respects the branch’s upstream, or sets one using origin (or its sole remote), and
never force-pushes.

When adding a local folder, **Create on GitHub** appears if it has no Git remote. Choose a
repository name (optionally owner/name) and private or public visibility; private is the default.
The runtime uses its configured GitHub CLI account, initializes Git when necessary, and adds origin
without staging or uploading files. Existing remotes are never replaced. After creation, add the
project, review and stage its files, then commit and push.

### Mermaid diagrams in threads

Fenced `mermaid` blocks render as diagrams on desktop and mobile. Desktop diagrams offer copy,
download, fullscreen and pan/zoom controls. Mobile renders completed fences offline; unfinished
streaming fences stay as source. Invalid diagrams keep their readable source instead of breaking the
message. Diagram rendering loads only when needed and uses Mermaid's strict security mode.

### Project file previews

Open a source link with `:line` or `#Lline` to start its read-only text preview at that line. Use
**Copy path** beside a file in the desktop file tree to copy the path on the thread's computer. With
an older runtime the action copies the path relative to the selected checkout. When you choose
**Load full diff**, the compact before and after excerpts remain available while the full diff loads
or if the request fails.

Markdown files offer **Show formatted preview**. Supported notebooks show code cells and text and
Markdown outputs without running any cells. Use **Show source** to see the underlying file. GB18030
and GBK files can be read and paged as text. The file editor saves UTF-8 files.

Opening a notebook attachment also shows the Markdown output and code cells. EPUB and DOCX
attachments show a plain-text preview. Use Download or Share to open the original document.

The mobile ZIP viewer shows the archived modification time and preserves filenames recorded in the
legacy ZIP encoding.

### Rich thread rendering

An image link alone on a top-level line renders inline, including ordinary `[Screenshot](path)`
links and bare HTTP image URLs. Desktop and web show video controls inline. On mobile, tap the video
card to load the player. Leaving the thread closes an open video preview. When you return, tap the
card again to watch it. File links alone on a line become compact cards with file-type icons. Links
in sentences, lists, quotes, tables and code keep their normal presentation. Runtime-local paths
resolve on the thread’s computer.

File cards preview first. Desktop cards offer Download and Open in actions; mobile cards open an
in-app preview sheet with browser/download fallbacks and applications on the runtime computer.
Images retain the existing native mobile image viewer. Videos have playback controls. PDFs use
self-hosted PDF.js with page navigation and zoom, loading one page at a time without an external
viewer service. File access uses the existing paired connection and scoped, expiring URLs; HTTP
LAN/VPN connections remain supported. HTML/SVG file previews remain sandboxed. EPUB attachments keep
their headers, footers and paragraphs separate in the text preview.

Valid Codex file citations render as file links with source line ranges. Valid artifact-template
directives render as template cards. Use template appends a prompt to the current composer draft
without sending it; standalone Markdown surfaces offer Copy template prompt instead. Invalid or
unfinished directives and examples inside code remain literal text. On iOS and Android, select text
in a finished assistant reply and choose **Add quote to draft**. The citation keeps the selected
text and a reference to the reply.

### Desktop windows and runtime connections

The main window and popped-out threads share a connection manager in Electron’s main process. Each
paired runtime has one live sync stream and one fallback snapshot poller. Thread and activity
subscriptions are combined across windows; closing or reloading one window releases only its own
subscriptions. A popout stays on its thread’s runtime when the main window switches computers. The
connection closes when its last window subscription ends. HTTP LAN and VPN connections remain
supported, with the same pairing codes and device tokens.

### Retry a failed agent turn

Failed turns, including provider rate limits (429) and exhausted connection retries, offer **Retry**
in desktop and mobile conversations. This explicitly continues the existing context and keeps
current files and unsent drafts. Queued messages remain paused; retry does not undo changes or
automatically resubmit other prompts. Offline and already-running tasks cannot be retried. **Try
again** in a turn’s menu repeats the latest request using the current checkout files. Choose the
same model or another model from the same provider. To revisit the saved files separately, fork the
turn.

If the provider reports a reset time, select **Auto-resume after rate limit** to retry that failed
turn once. The connected computer keeps the schedule even if you close Studio. Select **Cancel quota
continuation** to remove it, or **Retry** to try immediately. A newer run or queued input prevents
the scheduled retry. Older runtimes continue to offer **Retry**.

## Project organization and managed runtimes

Open **Projects → New organization** or **Settings → MCP, skills & hooks → New organization**. Enter
a name, choose an ungrouped project or folder on the connected computer, and select **Create and
link organization**. Open the organization scope in **MCP, skills & hooks** to add skills, MCP
servers, and AGENTS.md instructions. To move or unlink a project later, edit **Project
organization** in its settings. Matching Git clones inherit the link on paired computers. Link
ordinary folders on each computer.

Project settings now include **Pin project** and **Archive project**. Pinned projects sort first.
Archived projects stay available in settings for restoration and retain their threads and files, but
disappear from normal new-thread project choices. Organization follows confirmed repository identity
across paired computers; a computer can be offline when you change it.

Administrators can optionally deploy a runtime JSON policy for provider, permission, sharing,
Connect, webhook, client and update controls. Unconfigured runtimes behave as before. See
[Managed runtime policy](managed-policy.md) for validation commands, deployment paths and supported
controls. Runtime diagnostics and mobile Settings show the active organization and restrictions.
HTTP over LAN/VPN and device-token pairing remain supported.

For opt-in runtime/server/desktop startup timings and measured cache experiments, see
[Startup profiling](startup-profiling.md). Nightly release notes include a short list of user-facing
highlights followed by the complete changelog.

The desktop/web composer supports rich editing and a **Markdown source** toggle (`Mod+Shift+M`).
Formatting controls operate on the Markdown draft sent to the agent. Unedited blocks retain their
original source; unsupported constructs stay editable in source mode. The preferred mode is saved in
conversation settings. In a rich list, use **Tab** to nest an item under the previous item and
**Shift+Tab** to lift a nested item. Numbered lists update as you move items. Draft recovery checks
that the submitted draft is still current before a late send acknowledgement can clear it.

## Import terminal Pi sessions

In project checkout settings, choose **Import Pi session**, preview a session from that project's
checkout or worktrees, then import it as a thread. Repeating the import opens the existing thread.
Import requires a stable transcript and refuses a known active terminal Pi process. If activity
cannot be determined, the preview explains that the copied snapshot may omit recent terminal work.

Dovo copies the transcript into its own private storage before continuing; the terminal's original
file is left untouched. Continuation requires Pi 1.4 or newer from `@earendil-works/pi-coding-agent`
(the renamed current distribution). Older `@mariozechner/pi-coding-agent` releases do not provide
the completion event required by this adapter. Preserve the adjacent
`<database filename>.pi-sessions` directory when moving or backing up the runtime database; the
SQLite-only backup does not include these native session files. Dovo's saved transcript history
remains in SQLite, but native continuation requires its private Pi session file and project
checkout. Deleting an imported Pi thread, or its project, removes Dovo's private copy and keeps the
terminal's original file. If the file removal fails, repeat the deletion or restart the runtime. If
the runtime stops after the deletion but before it removes the copy, the next start removes it. A
copy stays when a backup restore removes its thread without a recorded deletion.

Imported Pi threads start in **Text only** mode. Built-in read, shell, edit and write tools require
explicit **Full access**, approvals set to **Never**, and no stricter sandbox or read-only linked
checkout. Extensions, external MCP servers, skills and prompt templates remain disabled. This
adapter does not support attachments or custom launch arguments. Configure model credentials using
Pi's own setup; importing or previewing a session does not call a model.
