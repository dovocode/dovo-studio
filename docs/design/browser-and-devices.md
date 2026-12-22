# Task browser and device previews

Tasks have a Browser surface on desktop, web and mobile, alongside Chat, Changes and Terminal.
**Host browser** runs Chromium on the task's computer and streams it into a canvas on the viewing
device. The same task shares its browser session across clients. Device operations run locally or on
a configured SSH device host, independently from the computer running the thread.

## Host browser

1. Start the project's development server using the task terminal.
2. Open **Browser → Host browser**, enter `localhost:3000` (or another HTTP/HTTPS address), and
   press **Go**. Loopback stays on the host: the phone only needs access to the Dovo runtime.
3. Tap/click the page, swipe or wheel to scroll, and use **Keyboard** to type into a focused field.
   Hardware typing, paste, shortcuts, Back/Forward, Reload and website dialogs are supported.
   Double/triple clicks, modifier clicks, page cursors and hovered link destinations are forwarded;
   tapping an editable field on mobile opens the software keyboard.
4. Choose Fit view, Phone, Tablet or Desktop; use Rotate for fixed viewport sizes.
5. Use **Reload page** when navigation fails. Use **Reconnect** when the stream drops. When the host
   has ended the session, use **Open URL in a new session**. Closing a session clears its in-memory
   cookies and history. A session with no viewers expires after five minutes. Runtime shutdown
   closes all browser processes.

Built-in and host browsers share one navigation row. Mobile puts Forward, viewport and screenshots
in Browser options. The Go button replaces Reload while the address has an edit. Host browsers also
offer Keyboard and Connection details. Device previews retain their hardware controls. Ctrl/Cmd+L
focuses the visible address bar, including while the remote canvas has focus.

Mobile previews protect bottom controls and the expanded-view restore button from the home
indicator. The route handles landscape side insets; the preview adds the bottom inset once, removing
it while the software keyboard is visible so the existing keyboard avoidance owns that space.

On iOS, preview screens use an explicit Back button and disable app swipe-back, so edge swipes stay
inside the browser or simulator. Live devices also have a Back to simulators button. Browser touch
gestures are forwarded as native Chromium touch events (including page swipe handlers and scrolling
inertia); older hosts retain wheel scrolling until updated. Temporary Chromium document replacement
keeps the last navigation controls until fresh history is available. Real navigation failures still
appear as errors.

Returning to the mobile app reconnects with a fresh ticket while retaining the canvas, viewport and
unfinished address input. Only a terminated WebKit process rebuilds the viewer. Input is disabled
immediately when backgrounded, and pending connections cannot reopen a closed preview. Gestures
track one pointer at a time: an extra finger does not interrupt or redirect an active drag. The
final release position is forwarded before lifting the remote finger, including when no final move
event arrives. Losing pointer capture releases the remote finger and unlocks the next gesture.

Dovo Studio installs Playwright Chromium automatically during source dependency installation.
Packaged desktop and server runtimes check the required Chromium revision on every startup,
including after upgrades, and download it if missing. The rest of Studio remains available during
installation; browser requests wait for it to finish. Failed downloads are logged and can be retried
by reconnecting the browser. Packaged installations use their bundled Node and do not require pnpm.

On Linux, missing browser system libraries still require installation by the administrator. From a
source checkout, use `pnpm exec playwright install --with-deps chromium`. `DOVO_BROWSER_EXECUTABLE`
selects a compatible custom executable and bypasses automatic downloads. No desktop display is
required.

Agents receive the `dovo_task.browser` tool by default across supported harnesses, independently of
Device Hub. It can navigate, return accessibility snapshots and screenshots, click and fill
Playwright selectors, press keys, scroll, go back/forward, reload, execute JavaScript in the page,
and close its session. The `evaluate` action accepts a `script` expression (use an IIFE for
statements), awaits promises, and returns the result alongside the snapshot and screenshot. Scripts
run in the page context with a 10 second execution limit; return JSON-serializable values. It
supports local HTTP development servers as well as HTTPS pages. Each task has a separate, temporary
browser context: agents do not inherit saved user-profile cookies, and closing the session or
cleaning up the task releases it. Read-only agents can inspect or close their session but cannot
navigate, execute scripts, or send input. Page content is untrusted context.

The implementation uses
[Playwright screencast frames](https://playwright.dev/docs/api/class-screencast#screencast-start)
and an authenticated WebSocket. One-use, 30-second tickets keep bearer credentials out of the
viewer. Revoked devices lose their stream, input is validated and bounded, slow connections retain
only the latest frame, and up to eight task browser sessions can be open on a runtime. Browser
contexts are isolated from personal browser profiles; they do not receive Dovo tokens or filesystem
permissions. An HTTPS web app still requires an HTTPS/WSS runtime endpoint. No development-server
ports need to be exposed to the phone.

Binary frame flow adapts to network round-trip time and decoder speed, with at most eight frames and
256 KiB in flight (larger detail images travel alone). Acknowledgement spacing also bounds the
window to the link’s delivery rate. Rising delay reduces the window to avoid queuing stale images on
bandwidth-limited links; recovery is gradual. Older viewers retain the two-frame window. Browser
movement sends immediately, coalescing only bursts within 4 ms. Native device gestures retain frame
pacing. Lighter JPEGs carry motion, and sharp 2× stills restore detail after interaction settles.
Resize detail capture runs separately from input and leaves live frames running. Each viewer learns
its own JPEG budget from delivery spacing: limited links receive smaller motion frames and more
detail when idle, while fast links retain original images. Slow decoders use backpressure rather
than being mistaken for a bandwidth limit. Budgets recover gradually when a network route improves.

The stream indicator shows painted frames per second, transport round-trip time, and image scale.
Its disclosure also shows decode/draw time and image dimensions. Still pages show Idle; older
runtimes can stream without RTT diagnostics. Measurements exclude host capture and physical screen
presentation. Telemetry is opt-in and sent at most once per second, preserving older viewers.

`pnpm test:browser-stream-latency:browser` compares frame flow with simulated network delay,
bandwidth limits and slow decoders. It measures transport and canvas rendering using a timed JPEG
source and detailed retina page captures for bandwidth-limited scenarios.
`node scripts/verify-remote-browser.mjs` (also with `--slow-decoder`) exercises real Chromium
capture and interaction. These local checks do not establish latency over a physical network.
Input-to-image latency includes network round trips, capture, decoding and display refresh; a 1–5 ms
end-to-end guarantee across networks is not achievable through app optimization alone.

The viewer displays the remote page in a canvas. Use Direct preview to read the page with a local
screen reader. You can type or paste text into the remote page. Use a website's file picker to
upload files from your device. For a download, choose **Save** in the viewer. On mobile, Save opens
the share sheet. The runtime accepts downloads up to 50 MiB each and retains them for fifteen
minutes while the tab stays open. The remote browser stream carries page images without audio.

In a thread preview, an HTTP or HTTPS popup opens in the current tab. Sign-in flows that need to
communicate with the original window can use a Browser workspace tab, which keeps the popup in a
separate tab on the same computer and profile.

## Direct previews and simulators

Desktop retains up to four inactive local browser views per window for quick tab and thread
switches. Inactive views expire after five minutes; reopening an evicted tab reloads its saved URL.
Views with a connected agent retain their page until that agent disconnects. Window closure and
renderer reloads or crashes release every local view.

### Physical iPhones and Android phones

The **Devices** list includes real iPhones/iPads reported by Xcode and Android phones reported by
ADB, separately from simulators. Physical iOS live preview connects to the phone directly through
the host Mac. Physical Android live preview uses ADB screenshots and input, including USB and
wireless ADB devices. Its frame rate is limited by screenshot capture. One task at a time controls a
physical phone.

Physical iOS video publishes each decoded JPEG as soon as its declared `Content-Length` is
available. It does not wait for the next multipart boundary, so the final screen update after an
action remains visible even when the video stream then goes idle.

Connect and unlock the iPhone, trust the Mac, and enable Developer Mode. The native helper is cached
under `~/.dovo/helpers`. For Android, enable USB debugging and authorize the host when the phone
prompts. Disconnected and unauthorized devices remain visible with their connection state, but
cannot start a live preview until they are ready.

Existing Android emulator and iOS simulator live controls remain available.

### Agent device controls

Device Hub exposes the same task-scoped tools across agent harnesses and local/remote hosts:

- `device` handles readiness, screenshots, capability discovery, installed apps, launch/relaunch,
  stop, uninstall and deep links. Stop/uninstall require `bundleId`. Uninstall also removes app
  data. `deep-link` accepts an absolute app URL without changing HTTP-only browser navigation;
  physical iOS also requires the destination app's `bundleId`.
- `simulator_tap`, `simulator_swipe`, `simulator_text`, `simulator_key`, `simulator_button` and
  `simulator_gesture` work with physical devices as well as simulators. Coordinates and pinch radii
  are screenshot pixels. Gestures include double tap, long press, drag and pinch.
- Keyboard input accepts keys such as Enter/Backspace and shortcuts such as `Control+a` on Android
  or `Meta+a` on iOS. Device buttons cover Home, Back, app switcher, lock and volume.
- Complete gestures execute in the owning host's input queue. Held touches are released on
  cancellation or failure, and long gestures recheck authorization as they progress.

Use `device readiness` on the selected host before sending a signed iPhone artifact. It
distinguishes reachability, an unlock requirement, and a missing deployment configuration. A paired
iPhone can be ready for installation even before the preview tunnel is connected.

With Maestro installed on the owning host, a running simulator or emulator can use `ui_snapshot`,
`ui_tap`, and `ui_wait`. The snapshot returns bounded native labels and identifiers. Tap and wait
use an exact `label` and `bundleId`. Set `byId` when supplying an accessibility identifier instead
of a label. Capabilities report these actions when the host can run the runner.

Use `device` with `action: capabilities` to inspect limits before choosing a control. True
multi-touch pinch works on Android emulators and iOS simulators with a recent idb_companion.
Physical devices lack multi-touch injection through the current transports; a managed
XCTest/WebDriverAgent or UiAutomator2 runner would be needed to extend them. iOS app switching also
requires a runner that supports system gestures. iOS Back performs the standard left-edge gesture,
so apps must support that gesture. iOS simulators expose volume buttons but no mute button. Physical
Android text entry supports basic Latin text. No runner is installed automatically.

Read-only agents can inspect screenshots, app lists and capabilities, but cannot send input or
manage apps. Both runtimes must support the new commands when controlling a remote device host.

On mobile, **Expand preview** hides the task header, mode picker and browser toolbars while
retaining a visible **Show controls** button. The canvas stays mounted, so expanding does not
reconnect or reset the page. Safe-area insets protect the controls around the notch and home
indicator.

Device ownership stays scoped to a host and task. Native processes are supervised, setup guidance is
available beside each device, and hidden streams stop automatically.

**Direct preview** (Responsive on desktop) retains the local Electron/WebView/iframe renderer. Here
`localhost`, `127.0.0.1`, `::1` and `0.0.0.0` map to the host's network address. The development
server must listen on a reachable interface such as `0.0.0.0`, and the viewing device must reach it
through Wi-Fi, Tailscale or NetBird. Web sites can block framing, and HTTPS pages can block HTTP
embeds. Host browser avoids these embedding and development-port limitations.

Direct preview's last URL is retained per host/task for the application session. Electron previews
have no Node integration or Dovo preload and deny native permission requests. Responsive presets
change viewport dimensions, not the browser engine or hardware.

Enable **Device Hub** in **Settings → Computers → Device previews** first. It is off by default on
each runtime. Choose **Devices** to list devices on the host. Start or stop one, open a URL, or
capture a screenshot. **Live preview** opens a booted device in the same interactive canvas as Host
browser, including touch drags, text entry and a Home button. Android also provides Back. Frames
come from native simulator streams, rather than repeated screenshot commands. Closing the preview
leaves the device running. Streaming pauses immediately when its last viewer disconnects; the native
connection is retained for 30 seconds to allow a quick reconnect. Up to four live devices can be
attached per runtime.

Live iOS previews require the native idb companion on the host:

```sh
brew tap facebook/fb
brew install facebook/fb/idb-companion
```

Set `DOVO_IDB_COMPANION` if the executable is outside PATH. Dovo starts its own companion with a
private Unix socket and stops only that helper when the preview closes. Android uses the emulator's
local authenticated gRPC connection and works like the iOS simulator: any running emulator can be
previewed, whether Dovo, Android Studio or the command line started it. Dovo uses the emulator's
token when it has one; otherwise it places a temporary signed key in the emulator's `grpc.jwks`
directory, as Android Studio does, and removes it when the preview closes. Tokens and keys stay on
the runtime and are never sent to the viewer.

Like `simctl boot`, **Start** runs the emulator headless (no window or audio, using the Mac's GPU),
and a device counts as booted only once Android has finished starting. The emulator scales frames
before sending them (at most 1600 px on the long side) and scrolling is a short swipe, as on iOS.

These previews support a single touch pointer, keyboard input and explicit paste. They do not stream
audio or implement multitouch gestures. Simulator screen pixels do not expose native accessibility
semantics to the viewing device. Connected physical iPhones and Android phones have
platform-specific controls; their setup requirements are shown by the runtime.

## Device requirements

- iOS: the runtime must run on macOS with Xcode selected and a Simulator runtime installed.
- Android: install Platform Tools and Emulator, create an AVD, and configure `ANDROID_HOME` or
  `ANDROID_SDK_ROOT` if the SDK is outside the default location. Tools on PATH are also supported.
- App installation accepts built `.apk` files and `.app` bundles from the thread’s checkout. iPhone
  apps require signing and provisioning; simulator apps must target iPhoneSimulator. Erase and reset
  commands are not exposed.
- Only device IDs returned by current discovery are accepted. Authenticated requests must identify a
  local task, or an authenticated foreign-task scope for an SSH device host. Actions serialize per
  device, and starting emulators cannot be started repeatedly while their launch process is still
  active.
- Android emulator URLs using host loopback are translated to `10.0.2.2`.
- Missing tooling is shown as setup guidance. Unavailable devices are excluded.

## Planned improvements

Suggested sequence after this slice:

1. Send preview screenshots and annotated feedback into the existing attachment/draft flow.
2. Project dev-server configurations with start/stop, readiness and logs, scoped to task checkouts.
3. Explicit agent browser tools, with visible actions and site permissions.
4. Persistent browser sessions with clear storage controls and task ownership.

## Original direct-preview verification

Relevant tests cover URL validation, IPv6 and remote-host mapping, viewport bounds, simulator
parsing and authenticated runtime/task scope. `scripts/verify-preview.cjs` exercises the desktop
browser against a local fixture. `scripts/verify-mobile-preview.mjs <simulator-uuid>` pairs a test
runtime, opens an embedded page and checks host device discovery. Use an isolated simulator.

Verification logs and screenshots for this pass are in `work/design/device-preview`.

Results for this pass:

- Full workspace suite: 702 tests passed. The 13 focused preview tests also pass after final
  changes.
- Formatting, lint and type checks pass; desktop and iOS Release simulator builds pass.
- Native mobile walkthrough passes: pairing, embedded page, host simulator list and screenshots.
- Real isolated iOS simulator: discover, boot, open URL, screenshot and shutdown verified. The QA
  simulator was deleted afterward; existing simulators were left alone.
- Desktop interactive smoke verification remains blocked by Electron native startup crashes/timeouts
  in this environment. IPC isolation, URL rejection, viewport bounds and view lifecycle have unit
  coverage, but this does not substitute for a successful desktop walkthrough.
- Real Android emulator (API 36, arm64): headless start, boot-completed detection, live frames at
  about 29 fps while the screen moves, touch drags, swipe scrolling, Home, and signed-key
  authentication for an emulator Dovo did not start were verified; the temporary key was removed
  after the preview closed.

Those historical checks predate Host browser and live simulator streaming; see the current checks
below.

## Host browser verification

- Protocol and HTTP tests cover URL/input bounds, authentication, task scope, one-use ticket
  isolation/expiry, device revocation and input authorization after queueing.
- `node scripts/verify-remote-browser.mjs` runs a real host-only HTTP fixture and the sandboxed
  canvas viewer. It checks rendered frames, pointer input, hardware and mobile text entry,
  Back/Forward, scrolling, viewport resizing, reconnect, session close and credential rejection.
- Build the runtime dependencies first: `pnpm --filter @dovo/runtime... -r build`.
- Screenshots and results are written to `work/design/remote-browser`.

## Streaming performance and simulator verification

The viewer receives binary JPEG frames with at most two frames awaiting a paint acknowledgement.
Both ends replace obsolete pending frames instead of building a backlog. Image decoding happens
asynchronously and frames are painted immediately after decoding; the canvas backing store is
reused. After input settles for 150 ms, a quality-90 JPEG from the 2× compositor surface sharpens
text without continuously sending large images. Capture runs outside the input queue; obsolete
stills are rejected when input or viewport geometry changes. Live frames retain the lighter
quality-85 stream. CSS viewport coordinates stay separate from image pixel dimensions. Older viewers
retain the JSON frame fallback. Scroll, pointer movement and resize input are coalesced while
preserving action order. Wheel events go directly to the compositor with their target coordinates,
avoiding a redundant mouse move. Browser state sampling does not block its input queue. Interactive
navigation releases the queue at document commit rather than waiting for scripts; agent browser
commands retain their document-ready behavior.

`node scripts/benchmark-remote-browser.mjs` measures the host input queue against a local fixture.
The 60-event scrolling burst previously left 984–1167 ms of queued work; after these changes it left
16–19 ms. These are loopback host measurements, not phone network latency or a frame-rate guarantee.
Results are in `work/design/remote-browser/performance`.

- `node scripts/verify-remote-browser.mjs --slow-decoder` exercises the viewer with an artificial 80
  ms image decode delay, along with typing, scrolling, reconnect and viewport changes.
- `node scripts/verify-simulator-stream.mjs ios:UUID android:AVD_NAME` verifies real native frames,
  dragging, Home and closing previews. Supply only explicitly booted QA devices.
- `node scripts/verify-mobile-preview.mjs UUID --remote --live-simulator=android:AVD_NAME` checks
  the native mobile wrapper against a separate Android emulator, avoiding recursive screen capture.
- Unit tests cover fragmented native frames, packet bounds, paint acknowledgements, scoped one-use
  tickets and releasing input when a paired device is revoked.

Native protocol attribution is recorded in
[simulator protocol licenses](../licenses/simulator-protocols.md).

### Validation on 22 September 2026

- Workspace checks pass without warnings; 730 tests pass. The nine focused transport, native-frame
  and authorization tests also pass after the final input changes.
- Desktop and signed iOS Release builds pass. The phone build was installed in place; automatic
  launch was blocked by the phone lock screen.
- Real iOS and Android simulators receive streamed frames, drags, Home and typed text. Android's
  software-input path works without an emulated hardware keyboard and preserves quoted punctuation.
- Native mobile walkthrough passes pairing, host browser frames, keyboard input, reconnect, live
  Android preview and Home. The Computers screen now adjusts for the keyboard and supports
  interactive dismissal, keeping its pairing action reachable.
- The saved runtime was updated on port 51464; authenticated device discovery reports both platforms
  without setup diagnostics.

## Physical iPhone control

Physical iPhones and iPads use a persistent, direct CoreDevice connection, following the simulator
transport boundary. Dovo does not capture or click a Device Hub window, move the Mac pointer, or
require Accessibility/Screen Recording permission for this path.

On the host Mac, connect and unlock the phone, trust the Mac, and enable Developer Mode. Xcode 27
supplies device discovery, app management, screenshots, and settings through `devicectl`. The live
adapter uses the pinned MIT-licensed `idevice` protocol library over the existing usbmux pairing and
a userspace CoreDevice tunnel; no root tunnel daemon or Appium is required.

The host needs Rust/Cargo for the first helper build and FFmpeg for HEVC decoding. The runtime ships
the helper source and Cargo lockfile, caches its binary by source hash under
`~/.dovo/helpers/ios-device`, and uses the same authenticated, task-scoped preview tickets as
simulators. `DOVO_IOS_DEVICE_HELPER` and `DOVO_FFMPEG` can select prebuilt host executables. The
versioned runtime updater includes these native sources and their license notice.

The preview supports taps, held touches, continuous drags, scrolling, Home, hardware volume, mute,
lock, and keyboard input. Modifier keys are sent before character keys and released in reverse
order. Unicode text uses the **phone's** pasteboard and native paste shortcut; it does not read or
replace the Mac clipboard. Native commands are acknowledged, time out explicitly, and release held
touches and keyboard state when the session ends. Video comes directly from the phone as HEVC and is
decoded into the existing bounded JPEG canvas transport.

Device controls on desktop and mobile list developer-installed apps, launch/relaunch apps, open web
URLs, select orientation, and change light/dark appearance. iOS may reject individual settings for a
particular hardware/OS combination; those errors are shown rather than reported as success. Physical
Android live control is not implemented and is not offered as available.

Protocol dependency and copied negotiation helper attribution:
`packages/runtime/native/ios-device/LICENSE-idevice`. Upstream revision:
`d32c8189c51c2789496b0768039419c3705498c3` of `jkcoxson/idevice`.

## SSH device hosts

Device Hub is optional and off by default on every runtime. Enable it on both the coding computer
and each destination under **Settings → Computers → Device previews**. Turning it off closes
previews, SSH helpers and development-server forwards; it leaves simulators and phones running and
retains the saved host configuration.

1. Install and run the updated Dovo runtime on the destination, then pair it through **Devices &
   runtime**. SSH authentication does not replace Dovo pairing.
2. Select the coding computer on the Device previews settings page and add a device host. Choose the
   paired destination, then enter the SSH host/alias, user and port. An optional identity path
   selects a key on the **coding computer**. Otherwise Dovo uses its SSH agent/configuration.
   Private keys are never uploaded from the app or phone.
3. Establish the destination’s verified `known_hosts` entry on the coding computer using normal SSH.
   Dovo requires key authentication and a trusted host key; it never prompts for passwords or
   silently accepts a new host key.
4. The destination runtime address is reached from the SSH host. Use its local runtime address when
   appropriate. **Test connection** checks SSH, the existing runtime, pairing and native devices. It
   does not install software or boot a device. Device availability and live-preview tooling are
   advisory; a paired, reachable host can be saved before a phone is connected. If you change the
   SSH host, user, port or destination runtime address, select a paired destination again before
   saving.
5. Open the thread’s Devices panel and choose the device host. Devices are labelled by computer. The
   thread and its working tree stay on the coding computer; control and streaming run on the
   destination. Enable the host’s agent device tools separately if needed.

**Run app** installs an existing build from this thread’s checkout. Build using your project’s
normal command first. Dovo transfers remote artifacts over SSH and installs them using native
platform tools. An optional app identifier launches the installed app; installed apps can also be
launched directly. It does not generate signing identities or provisioning profiles. Cross-platform
iOS builds still require a suitable Mac and your project’s build workflow.

Development-server forwarding exposes a port on the destination’s **loopback interface** by default
over SSH for a bounded duration. iOS simulators use `localhost`; Android emulators use `10.0.2.2`.
Physical phones can explicitly enable **Allow phones on the destination network** to bind the
destination forward on its LAN/VPN interfaces. This requires `GatewayPorts clientspecified` in the
destination SSH server and suitable firewall rules. Dovo verifies a network interface can reach the
forwarded port before reporting success. Use a hostname/IP reachable from the phone; SSH aliases may
not resolve there. Alternatively, use a directly reachable development-server URL or platform USB
forwarding. Loopback forwarding alone is not reachable through the destination’s LAN IP.

When enabled for an agent, Device Hub adds discovery and deployment instructions to each turn. The
agent checks local devices and authorized remote hosts before treating missing local adb, idb or
Xcode as a blocker. Discovery diagnostics distinguish missing live-preview tools from missing
installation or launch support, so usable devices remain available.

Physical iOS signing and device commands run in the owning Mac user's login shell. Apple CoreDevice
service assertion errors trigger a retry through that same user's logged-in GUI Terminal session; a
different desktop user is rejected. This preserves existing signing and provisioning and does not
change accounts or require sudo. Keep real phones unlocked, trusted and connected for deployment.
Installation alone does not verify startup: launch and inspect the app.

### Deploy Dovo Studio to a physical iPhone

The `device_deploy` agent tool is available to writable runs with Device Hub enabled. It builds Dovo
Studio on the owning Mac, updates `com.dovo.studio` in place, and launches the installed app. On a
Mac runtime, configure it in **Settings → Computers → Device previews → Signed iPhone deployment**
(auto-detects local `dovocode/dovo-studio` checkouts and Xcode/Keychain Apple developer teams,
applies immediately without restart, persists to `DOVO_RUNTIME_ENV_FILE` when set, and can be
disabled reversibly). Manual setup also remains supported via `DOVO_IOS_DEPLOY_REPOSITORY` and
`DOVO_APPLE_TEAM_ID` in the runtime's environment or `runtime-environment.json`. Keep Xcode,
CocoaPods, Node, pnpm, and the Apple Development identity available to the signed-in Mac account.

Builds run first in the Mac user's login shell (with a dedicated process group and without leaking
`ELECTRON_RUN_AS_NODE`), falling back to the logged-in GUI Terminal session only on keychain or
CoreDevice session errors. On failure, `device_deploy` logs and returns a bounded `build.log`
failure excerpt before cleaning the temporary worktree.

1. Call `devices` and choose a physical iPhone with `iosDeploySupported`. Remote device hosts need
   agent access enabled. An older host can still install an existing signed artifact.
2. Call `device_deploy` with `action: "start"`, the exact device `id`, a stable `requestId`, the
   full `revision` from Dovo Studio's upstream `main`, and the intended integer `buildNumber`.
3. Call `device_deploy` with `action: "status"`, the same `requestId`, and optionally
   `waitMs: 30000`. Treat install and launch as separate confirmations. When the iPhone has been
   unlocked since boot (`installReady: true`) but its screen is passcode-locked, installation still
   completes and launch waits in `waiting_for_unlock` (`installed: true, launched: false`).

The build runs the project's fixed iPhone build command in an isolated checkout in the signed-in
desktop session. Use the same request ID after a lost response. Use a new request ID after a failed
attempt. If deployment is `waiting_for_unlock` or `waiting_for_device`, unlock or connect the phone
and call `resume` with the same request ID. Keep the original run active while resuming. The Mac
keeps its most recent build during the runtime session for an exact commit and build-number retry.
Cancellation and loss of run access stop ongoing work. If an install was interrupted, inspect the
installed version before retrying.

Mobile browser navigation uses one bottom toolbar for host and direct pages. The address shows a
single-line hostname while idle and keeps the full URL in its editable field. Mode switching,
viewport options and page expansion live in the icon menu; expanded pages retain a floating control
to restore navigation. Both modes can open the current page directly in the device's default
browser. Host browser sessions run in managed Chromium on the selected computer. Sites may challenge
or restrict that environment; opening locally uses the device's own network and browser session,
without copying host cookies. No CAPTCHA handling or browser-identity spoofing is performed.

The host re-arms its live screencast after viewport changes. Chromium can otherwise stop producing
frames after device metrics change, leaving only delayed still captures after input.

### Reviewing this checkout on an iOS simulator

Launching an installed Release app loads its embedded JavaScript bundle, even when Metro is running.
For current-code review, install a **Debug** simulator build first
(`pnpm --filter @dovo/mobile ios --configuration Debug` on a Mac). A remote coding checkout can run
`pnpm dev:mobile` and forward Metro's port (8081 by default) to the Mac through Device Hub. The
Debug app then requests `.expo/.virtual-metro-entry.bundle` from the forwarded Metro server. Native
dependency changes require rebuilding the app on the Mac; JavaScript comes from the coding checkout.
Keep both Metro and the bounded forwarding session running during review.

Keep simulator code signing enabled (Xcode's ad hoc simulator signing is sufficient). Building with
`CODE_SIGNING_ALLOWED=NO` omits the entitlements SecureStore needs and can prevent saved runtime
connections from loading.

Check `http://localhost:8081/status` on the Mac before relaunching, then confirm Metro logs an iOS
bundle request from the simulator. A successful app launch or a manual bundle fetch alone does not
verify that the simulator loaded the checkout. On Linux, Expo's `--localhost` can bind IPv6 `::1`;
use `localhost` or `[::1]` for local checks rather than assuming `127.0.0.1`.

Both computers need SSH tooling. Artifact transfer requires OpenSSH 8.7 or newer on the coding
computer because Dovo forces SFTP rather than legacy shell-based SCP. The destination needs an SSH
server, and its SSH user must be the OS user running Dovo so it can write private staging files.
Native requirements still apply on the owning host (Xcode for iOS, idb_companion for simulator live
previews, Android SDK tools for Android). Physical iPhones do not require idb. SSH tunnels protect
the connection without requiring HTTPS. HTTP remains supported for LAN/VPN runtime addresses;
pairing tokens remain required and stay in the coding runtime’s private local database. Revoking the
paired client used to configure a host also revokes that host’s borrowed destination token; pair and
save it again. Artifact transfers have a 120-second deadline and report a timeout separately from
SFTP errors.
