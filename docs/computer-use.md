# Computer use with Cua Driver

Open **Computer use** in desktop/web settings and select the runtime host. On mobile, open the
computer’s page and choose **Computer use**. Packaged Dovo Desktop and Server builds bundle Cua
Driver automatically when **Cua Driver executable** is left empty. Set **Cua Driver executable** to
a full path only if you want to override the bundled driver with a custom installation; when no
bundled binary is present, Dovo falls back to detecting `cua-driver` on the runtime’s PATH and its
standard installation folder (`~/.local/bin` on macOS/Linux,
`%LOCALAPPDATA%\Programs\Cua\cua-driver\bin` on Windows). Paths containing spaces do not need shell
quoting.

Use **Detect / check Cua Driver** to inspect the executable version, bundled daemon status, and
permissions. On macOS, packaged Dovo Desktop runs Cua Driver through an embedded host owned by Dovo
Studio and reads Accessibility and Screen Recording permission status without requesting grants. An
executable responding does not prove that desktop control works. When using an external executable,
the setup page shows the official installer commands for the runtime’s OS, prerequisites, and a link
to Cua’s [installation and permission guide](https://cua.ai/docs/cua-driver/quickstart). Dovo does
not install on the phone or browser device used to manage a remote runtime.

Use **Start CuaDriver** to start Dovo’s bundled daemon (or launch an external `CuaDriver.app` on
macOS / kick Windows autostart). On Linux without the embedded host, run `cua-driver serve` in the
desktop session and leave its terminal open. **Request macOS permissions** prompts for Accessibility
and Screen & System Audio Recording for Dovo Studio (or runs `permissions grant` for an external
driver). OS grants cannot be approved inside Dovo. **Stop daemon** affects all active computer-use
sessions.

**Run diagnostics** runs Cua’s doctor; **Test desktop access** lists apps without changing them.
Review the output: an empty list is not evidence of working desktop access. Checks do not capture
screenshots or send desktop input. Setup actions are serialized on the runtime and never
automatically retried. Refresh after an error or timeout before deciding whether to retry.

## Dedicated Bot computers

Open [Bot settings](bots.md) on a paired client and turn on **Dedicated computer**. Send the Bot a
message with write access. On first use the runtime builds an Ubuntu XFCE image with Google Chrome
and Cua Driver. The runtime needs Docker with Linux containers, internet access for the build and
support for Chrome’s sandbox. The first download can take several minutes. Older runtimes hide this
option. If startup fails, check Docker and retry the message. Dovo never switches the Bot to the
host display after a failed start.

Each Bot has a separate desktop and home folder. Its own turns, explicit calls to the Bot and its
jobs use that desktop, one turn at a time. An ordinary mention or a child thread does not inherit
it. Plan mode, read-only turns and turns in a container sandbox cannot use it. This setting changes
desktop access only. Shell, project and other browser tools keep their usual permissions and run
outside the desktop.

### Choose apps

Open **Dedicated computer** in Bot settings and expand **App presets**. The desktop includes Chrome,
Mousepad, Thunar and XFCE Terminal. In the terminal you can use Git, Git LFS, ripgrep (`rg`), `fd`,
`fzf`, `curl`, `jq`, `file`, `tmux`, ShellCheck, Python 3, SQLite, ZIP and Poppler.

Choose **Always** to include a preset on the next writable turn. Choose **On demand** to let the Bot
install it for the current desktop session with the `install_app` tool. Choose **Off** to remove
that preset on the next writable turn. The choices apply to one Bot and start off. Presets include
LibreOffice Writer, Calc and Impress, Geany, GIMP, Inkscape, FFmpeg and ImageMagick, and Python
libraries for images, PDFs and spreadsheets.

**Save work before changing apps.** A change to installed packages restarts the desktop and closes
open windows. Files in the Bot's home folder survive. Docker builds and caches the image before
closing a running desktop. Installations wait until you disconnect the viewer.

**App Center** is an optional preset. It lets both you and the Bot choose additional Ubuntu desktop
packages, including apps whose individual presets are off. Leave it off to limit the installer to
the presets you choose. This catalog uses Ubuntu AppStream. Snap apps and apps that require system
services may be unavailable.

1. Set **App Center** to **Always** and send the Bot a writable message.
2. Take control, open **App Center** from the XFCE applications menu, or run `dovo-app-center` in
   XFCE Terminal. Search for an app and check **Install**. Clear the check to remove it. The Bot's
   home folder keeps up to 20 selections. Other presets can still supply the same app.
3. Save your work, disconnect and send another writable message. The Bot can also apply changes
   during its turn with `install_app` and the app ID `center`. If installation fails, reopen App
   Center, clear the affected selection and retry.

### Take control for sign-in or verification

1. While the desktop is running, choose **Open Bot computer** and **Connect to Bot computer**.
   Connecting blocks new Bot desktop actions and waits for an action in progress to finish. You
   start in view-only mode. Only one [desktop viewer](remote-desktop.md) can connect to a runtime at
   a time. You can leave sharing of the physical display off.
2. Choose **Enable control**. Complete the login or human verification yourself in Chrome. Keep
   passwords out of chat. Only use an account you want the Bot to access. The Bot can see the page
   and use the signed-in session once you disconnect.
3. Choose **Stop sharing**. Tell the Bot to continue if it was waiting for your reply.

The desktop stops after 10 minutes without a turn or a viewer. Chrome’s profile and files in
`/home/bot` stay in a per-Bot Docker volume. Turning off **Dedicated computer** keeps those files
and returns future turns to the runtime’s computer-use settings, which can allow shared desktop
access. Sign out in Chrome before handing the desktop back if you want to end a browser session. The
runtime reuses the locally built image. To update Chrome manually, rebuild the image with
`docker build --no-cache -t <current-image-tag> packages/runtime/bot-desktop` from the matching
source checkout for the default desktop. For a customized desktop, include the matching
`--build-arg APP_CENTER=1` when enabled and `--build-arg 'BOT_PACKAGES=...'` with its exact package
list. Use the image tag shown for the running Bot in Docker. The next container uses it.

## Host computer use

### Agent skills

Dovo bundles the official `cua-driver` skill pack (`SKILL.md`, `WORKFLOW.md`, `RUNTIME.md`,
`BROWSER.md`, `RECORDING.md`, `VISUAL.md`, `EMBEDDING.md`, and the `MACOS.md` / `WINDOWS.md` /
`LINUX.md` platform guides) directly with the runtime. When using the bundled driver, opted-in
writable turns load that bundled skill pack offline without downloading from GitHub or modifying
external agent skill directories. Maintainers can update the bundled binaries, SDK version, and
bundled skill pack together with `pnpm update:cua` (or `pnpm update:cua -- --version X.Y.Z`).

**Install agent skills** and **Update agent skills** remain available to install or refresh the
skill pack for external `cua-driver` binaries and to symlink detected agents outside Dovo on the
runtime host. When an explicit external executable path is configured, new opted-in writable turns
automatically install that binary’s versioned pack if missing and load its `SKILL.md` content and
source path into the turn instructions (including isolated harness configurations). Supporting files
resolve relative to that source. Concurrent turns share one installation. If loading or installation
fails, instructions report the error and direct the agent to Cua’s bundled `get_guide({topic})` tool
and `skill://cua-driver/*` MCP resources. Skills do not grant OS permissions. No global MCP
registration is necessary for Dovo.

While Cua is supplied, Dovo instructs all harnesses to use it as the single desktop control path.
For Dovo-launched Codex sessions it also disables the native `computer_use` feature and the bundled
`computer-use@openai-bundled` plugin through process and thread configuration, including resumed
threads. This does not change global Codex settings or other plugins. Turning Cua off restores the
harness’s normal configuration on its next turn. Browser CDP and Device Hub remain available for
browser and mobile surfaces. Other harnesses receive the instruction-level preference.

### Optional Computer History

The setup page reads the driver’s current history state; Dovo does not store a second history
preference or automatically enable it. Supported builds expose Cua’s encrypted, metadata-only
Computer History preview. **Enable Computer History** can restart the daemon to admit the preview,
affecting active sessions. **Pause** and **Resume** control recording. **Disable** stops it but
retains existing records. **View recent history** retrieves up to 20 events from the runtime host.
**Delete recorded history** requires confirmation and deletes recorded chunks and their encryption
key. Unsupported driver versions retain their diagnostic output.

See [Cua Computer History](https://cua.ai/docs/cua-driver/reference/cli/history) for preview
availability and storage details.

Enable **agent computer use on this computer**, then save. The switch defaults to off. New writable
turns receive the machine-owned `dovo_cua` stdio MCP server across Dovo’s providers. Read-only turns
do not receive it; tool-free title and dictation utilities remain separate. Existing turns keep
their current access until they end. The path and switch belong to the selected runtime, not a
project or saved agent. Do not use `dovo_cua` as a custom MCP server name while the integration is
enabled.

Cua uses the installed driver’s permission configuration and each harness’s native approvals.
Desktop actions are outside a coding agent’s filesystem sandbox. The desktop and application state
are shared with the user and other agents; this integration does not provide isolated desktops or
coordinate simultaneous GUI workflows. Use Dovo’s task-scoped browser CDP and simulator tools for
those surfaces.

The driver must run in the desktop session being controlled. macOS requires grants for CuaDriver;
Windows requires an interactive desktop; Linux support depends on the display server and compositor.
A WSL runtime detects Linux tools and does not automatically connect to the Windows desktop.
Headless runtimes need a separately configured graphical session. Screenshot handling and GUI
reliability still depend on the selected harness and model.

This integration uses the local executable and daemon; it does not require a Cua Cloud account or
change Dovo’s HTTP LAN/VPN support, pairing codes or device tokens.
