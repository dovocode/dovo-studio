# Remote desktop (experimental)

To operate a [dedicated Bot computer](computer-use.md#dedicated-bot-computers), open **Bot
settings** and choose **Open Bot computer**. You can leave remote access to the host display off.

Remote desktop is off by default and belongs to each computer. In desktop/web **Settings → Remote
desktop**, choose the host and enable the experimental feature. Mobile can change the host's flag in
its computer preferences; the viewer is available on desktop, web and the native iPhone app. On
iPhone, open the computer’s Tools settings and choose **Connect to desktop**.

The host needs a current [Cua Driver](computer-use.md), running in its graphical desktop session
with the platform's capture and input permissions. Packaged Dovo Desktop and Server builds bundle
Cua Driver automatically (or use an explicit executable override when configured); remote desktop
does not grant OS permissions, require a cloud account, or enable agent computer use. That separate
agent setting can stay off. WSL does not automatically control Windows; choose a runtime in the
desktop session you intend to share.

Choose **Connect to desktop** to view the primary display. Sessions start view-only. **Enable
control** explicitly allows input to the real shared desktop. Click the image to focus keyboard
control. Mouse movement, clicks, right-click, double-click, a straight-line drag, wheel scrolling,
text and common modifier shortcuts are supported. Tab leaves the image so keyboard focus cannot get
trapped; use the Tab button to send a remote Tab. The text field also supports composing text before
sending it. Browser/OS-reserved shortcuts may remain local.

On macOS, a locked host is shown as **Desktop locked** instead of a black or frozen screenshot.
Choose **Unlock in Studio** to open the Mac's native Screen Sharing session inside the viewer.
Authenticate with a macOS account allowed to use Screen Sharing, then use the lock screen if macOS
asks. Studio suggests the host account’s short name; it remains editable. Authentication failures
show the server’s reason and offer **Retry connection** with a fresh, empty password field. A
stalled connection or authentication attempt ends after 15 seconds; credentials are never replayed.
The host must have **System Settings → General → Sharing → Screen Sharing** enabled (or Remote
Management configured to permit screen sharing). Studio does not change those settings or bypass
macOS authentication. This works with a running, locked macOS session; it cannot unlock FileVault
before macOS starts.

The embedded client uses noVNC's Apple Remote Desktop authentication. Passwords stay in the
short-lived viewer client; they are not saved in settings, sent through JSON request bodies, or
recorded in runtime activity. Authentication requires Web Crypto: use Studio's desktop app or a
secure browser page (HTTPS or localhost), or the iPhone app’s embedded viewer. The runtime address
can still use HTTP over LAN/VPN.

Studio keeps checking while the viewer is visible and resumes the same session in view-only mode
after unlock and a fresh desktop image is available. The embedded Screen Sharing connection stays
open while capture is becoming ready, including after a transient capture failure, and closes only
when that replacement image is ready. Locking the host discards its previous frame and queued input;
enable control again to send new input.

The first version sends periodic screenshots (at most one request every 750 ms while idle), capped
at a 1600-pixel long edge and compressed to JPEG. Capture and native actions are serialized. Typing
is queued in order and adjacent text is combined; obsolete pointer moves are coalesced. This is
intended for setup and troubleshooting, not smooth video, gaming or continuous freehand dragging.
Additional displays, audio, clipboard synchronization and file transfer are not included.

The workbench shows a sharing indicator with the host and viewer, plus **Stop sharing**. Any paired
human client can stop sharing; only the owning client can capture or send input for that session.
Turning the feature off also stops sharing. One viewer is admitted per runtime. This does not
isolate the desktop from its local user, other software, or independently running Cua agents. The
indicator requires a connected, running Dovo workbench; closing the host's UI does not by itself
stop a separate running server. Turn the feature off to prevent further sessions.

On iPhone, closing the viewer or moving Studio to the background sends Stop and closes the embedded
screen. Returning to the app requires a new connection.

Leaving the viewer sends Stop. Disconnected or hidden viewers expire on the host after 30 seconds
without a request. Stop revokes new operations immediately and waits for an operation already in
flight and driver cleanup before confirming. Input already delivered cannot be undone. If Stop
cannot be confirmed, the viewer says so; reconnect and stop, disable the flag on the host, or wait
for host expiry. After a session expires, stop the old session and connect again.

Frames are kept only in session memory, and input is excluded from request activity records. Dovo
never automatically retries an input after an error or lost response: inspect a refreshed image
before acting again. Driver-native approvals and platform restrictions still apply.

Pairing codes and device tokens remain required. Agent run credentials cannot access this API. The
feature preserves HTTP over LAN/VPN (including Tailscale and NetBird) and optional HTTPS. Embedded
unlock uses a one-use, 30-second socket ticket bound to the owning paired device and desktop
session. Its opaque relay can reach only the host's loopback Screen Sharing service, port 5900.
Stopping sharing, disabling the feature, idle expiry or device revocation closes the relay. Agent
credentials and agent-marked requests cannot obtain or use unlock tickets.

## Desktop readiness for agents

Use `studio_diagnostics` with `action: "desktop_readiness"` on the selected runtime. A supporting
runtime advertises `capabilities.desktopReadiness` in `studio_discover`. The result distinguishes
`ready`, `locked`, `no_graphical_session`, and `unknown`. A `ready` result describes the OS session.
Use Cua Driver to obtain a fresh capture before sending graphical input. Shell operations and
isolated browser work can continue independently.

When a person needs to unlock the desktop, send the human handoff through the thread and use
`wait_for_desktop_ready` with a bounded `timeoutMs` to observe the unlock. macOS still authenticates
the person through the existing viewer. On Linux, Dovo checks the runtime account's graphical
session with logind. When the Linux desktop reports a lock, unlock it through its normal desktop
sign-in. For virtual displays without a logind desktop, readiness is `unknown` and the configured
capture driver can still be tried.

## Verification

`pnpm test:remote-desktop:browser` checks the production viewer with schema-validated demo
responses: flag gating, view-only mode, mouse scaling, drag/wheel, queued typing, modifiers, focus
escape, input failure without replay, unconfirmed Stop, and responsive layouts. These are component
checks with a simulated runtime, not native desktop proof. The same production viewer document used
by the iPhone app is checked for touch input, locked authentication, view-only recovery and keeping
credentials out of the native bridge. Native bridge lifecycle checks cover background/close cleanup,
late-start cancellation, session ownership and HTTP/WS socket tickets. The embedded client's
authentication is also checked over a real local WebSocket, including encrypted ARD credentials,
authentication rejection, fresh retry without password replay, cancellation and automatic handoff
after unlock. The native ARD fixture uses the physical Mac’s 4096-bit DH challenge.

Runtime tests cover ownership, duplicate input rejection, stale captures, coordinate bounds,
credential/flag revocation, cancellation during connection, idle expiry, slow or failed first
capture after unlock, and HTTP access without persisting typed text. A separate local test exercised
Cua Driver 0.36.0 in a private Linux Xvfb desktop: real screenshot capture, text entry and Ctrl+A
were verified against a test field; native mouse movement/click/drag/scroll and session shutdown
completed successfully. On a locked physical Mac Studio with Cua Driver 0.36.0, native lock
detection and suppression of unusable frames were verified. The production embedded client and relay
reached its native ARD authentication prompt and closed cleanly without supplying credentials. An
iOS 27 simulator WKWebView loaded the embedded production viewer from its localhost document origin,
confirmed Web Crypto availability and reached the physical Mac Studio’s native ARD credential form
over WS. No macOS credentials were supplied. Successful physical authentication/unlock, the complete
installed iPhone app flow, Windows and Wayland behavior remain unverified.
