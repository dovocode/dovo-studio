# Per-session virtual desktops

Dovo Studio can assign a dedicated virtual desktop lifecycle to each agent thread on Linux and
macOS. Desktops allocate lazily on first demand, reuse the same session identity and browser profile
on reconnect, expire automatically when idle, and recover cleanly after crashes or runtime restarts.

## Isolation model and status

Every connected runtime reports `sessionDesktopsSupported` and `sessionDesktopCapabilities` in
`/api/snapshot`. Older runtimes that omit `sessionDesktopsSupported` fall back cleanly and keep the
Desktop view hidden or show an upgrade notice.

| Status        | Platform / Backend                                | Input isolation                 | Notes                                                                                                                                                                                                    |
| ------------- | ------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isolated`    | Linux (`linux-xvfb`)                              | Separate X11 display per thread | Private `Xvfb`, `xauth` cookie (mode `0600`), isolated D-Bus session, window manager (`openbox`, `xfwm4` with `--compositor=off`, `fluxbox`, or `twm`), and dedicated browser profile.                   |
| `shared`      | macOS (`macos-spaces` or `macos-virtual-display`) | Shared host HID input queue     | Uses supported macOS APIs only. Reuses session-owned windows on dedicated Spaces where supported, serializes input, verifies target ownership, and pauses on user activity, focus loss, or Space change. |
| `unavailable` | Unsupported OS or missing tools / permissions     | None                            | Displays missing Linux packages or missing macOS Accessibility / Screen Recording permissions and points to the Browser tab fallback.                                                                    |

## Lifecycle

1. **Lazy allocation**: Opening a thread or checking `/api/session-desktops/action` with
   `action: "status"` does not spawn a display. Allocation starts only when an agent uses
   `desktop_cua` / CUA MCP, or when a user clicks **Start session desktop** or **Watch** in the
   thread Desktop view.
2. **Reconnect reuse**: Each thread maps deterministically to a `sessionId` and `browserProfileId`.
   Reconnecting to an active thread reuses the running display, browser profile directory, and (on
   macOS) still-open session-owned windows.
3. **Idle expiry and cleanup**: Idle desktops expire after 15 minutes by default (extendable in 15
   minute increments from the Desktop pane). Settling or deleting a thread stops any active viewer,
   closes thread browser sessions, stops the Xvfb process group, and removes temporary session
   files.
4. **Crash recovery**: Linux Xvfb and D-Bus processes run in tethered process groups so they
   terminate if the runtime exits unexpectedly. On startup,
   `SessionDesktopManager.recoverOnStartup()` verifies and cleans up orphaned processes from
   persisted metadata, purges expired sessions, and restores unexpired sessions as recoverable
   (`recoveredFromCrash: true`) while preserving their browser profile.

## Linux architecture (`linux-xvfb`)

- Spawns `Xvfb -displayfd 3 -nolisten tcp -noreset -auth <Xauthority>` with a random
  MIT-MAGIC-COOKIE-1 written to `xauth` over stdin (never in process command-line arguments).
- Launches `dbus-run-session` and an available lightweight window manager (`openbox`, `xfwm4` with
  `--compositor=off --sm-client-disable`, `fluxbox`, or `twm`) inside the private display.
- Strips host physical display variables (`WAYLAND_DISPLAY`, `WAYLAND_SOCKET`, `XDG_SESSION_ID`,
  `AT_SPI_BUS_ADDRESS`, `DBUS_SESSION_BUS_ADDRESS`, `DISPLAY`, `XAUTHORITY`) before launching thread
  processes so GUI apps, terminals, Playwright browsers, and `cua-driver` stay inside the session
  display.
- Routes thread terminals (`Terminals.hostEnvironment`), Playwright browser instances
  (`RemoteBrowsers` headed mode with dedicated user data dir), and `desktop_cua` /
  `ComputerUseBroker` turns into the thread's private display.

## macOS architecture (`macos-spaces` / `macos-virtual-display`)

macOS does not expose a supported public API for independent background HID input queues per Space.
Dovo Studio never uses private SkyLight or CGSSpace APIs and never silently switches the user's
active Space.

- **Capability detection**: Uses supported macOS utilities (`sw_vers`,
  `defaults read com.apple.spaces`, `system_profiler SPDisplaysDataType -json`, and Cua permission
  checks) to detect virtual displays, native Spaces, Accessibility, and Screen Recording
  permissions.
- **Window reuse**: Tracks session-owned windows and reuses still-open windows across reconnects
  without stealing focus.
- **Shared-input coordinator**:
  - Serializes mutating desktop input across all active sessions on the host so concurrent threads
    cannot interleave keyboard or pointer events.
  - Polls `ioreg -c IOHIDSystem` (`HIDIdleTime`) and pauses immediately with `user-activity` if
    local user mouse or keyboard activity is detected.
  - Checks frontmost process and window ownership through read-only System Events queries and pauses
    immediately with `focus-loss`, `space-changed`, or `target-mismatch` rather than typing into
    another window or switching Spaces.
  - Requires explicit human **Resume** and a fresh desktop observation before agent input can
    continue.

## Thread Desktop view, takeover, and approvals

- Open **Desktop** in the thread right pane (Previews group) to inspect isolation status, display
  metadata, idle expiry, and live output.
- Streaming uses `RemoteDesktop` with `action: "start-session"` and opens in **view-only** mode by
  default.
- Click **Take over** (or toggle viewer control) to pause agent desktop input and take direct
  control. Click **Hand back to agent** to reverse takeover; the agent must observe the desktop
  again before sending input.
- Paired human clients only: agent callers (`x-dovo-agent-access: 1` or run tokens) receive `403` on
  takeover, handback, resume, and `/api/remote-desktop` routes.
- Existing thread approvals (`/api/approvals`) and revocable `desktop_cua` session grants
  (`/api/approvals/session-grants/grant` and `/api/approvals/session-grants/revoke`) appear directly
  in the Desktop pane. Sensitive actions (payments, credentials, deletions, external sends) still
  require one-time approval.
