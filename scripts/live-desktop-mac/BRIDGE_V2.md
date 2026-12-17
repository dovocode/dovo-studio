# Dovo Live Desktop — Bridge v2 Wire Contract

Authoritative contract between `SkydiveOverlay.swift` (native macOS app: `~/Applications/SkydiveLive.app`) and `skydive_mac.py` (Python local inference supervisor).

## 1. Persistent Paths & Lifecycle

- **Persistent support dir:** `~/Library/Application Support/DovoLiveDesktop/`
  - `venv/` — Python 3.12 venv
  - `models/parakeet-redux/` — Parakeet-Redux 25-EU ONNX
  - `models/smart-turn/` — Smart-Turn v3.2 ONNX
  - `models/skydive/` — `Qwen3.5-0.8B-Skydive-Q5_K_M.gguf` + `mmproj-Qwen3.5-0.8B-Skydive-Q8_0.gguf`
  - `run/` (`0700`) → `session.json` (`0600`)
- **Ephemeral Unix sockets dir:** `/tmp/dovo-live-<uid>/` (`0700`, socket files `0600`) — keeps `sun_path` well under Darwin's 104-byte limit.
- **`session.json` schema:**
  ```json
  {
    "protocolVersion": 2,
    "sessionId": "<uuid>",
    "token": "<hex32>",
    "controlSocket": "/tmp/dovo-live-501/ctl-<short>.sock",
    "audioSocket": "/tmp/dovo-live-501/aud-<short>.sock",
    "supervisorPid": 12345,
    "startedAt": 1766000000
  }
  ```
- **Reconnection & Quit-and-Reopen:**
  - Python keeps both Unix domain listeners open for the entire supervisor lifetime and accepts reconnects cleanly.
  - Swift reads `--session-file <path>` if provided, otherwise defaults to `~/Library/Application Support/DovoLiveDesktop/run/session.json`.
  - When macOS restarts `SkydiveLive.app` ("Quit & Reopen" after Screen Recording grant) or when launched from Finder, Swift automatically reads `session.json` and reconnects with bounded backoff (250ms → 500ms → 1s → 2s).
  - Swift also watches `session.json` every 1.0s; if `sessionId` changes (e.g., supervisor restarted), Swift reconnects to the new session.
  - Unexpected socket EOF enters reconnect mode (stops recording/mutations immediately, preserves draft & preferences). Explicit `session.shutdown` or menu Quit terminates both cleanly.

## 2. Control Channel (JSON-RPC 2.0)

- Transport: Unix `SOCK_STREAM` (`controlSocket`), UTF-8 JSON, one object per `\n`, max line 4 MiB (to accommodate base64 JPEG export).
- Standard JSON-RPC 2.0:
  - Request: `{"jsonrpc":"2.0","id":"<uuid>","method":"<name>","params":{...}}`
  - Success: `{"jsonrpc":"2.0","id":"<uuid>","result":{...}}`
  - Error: `{"jsonrpc":"2.0","id":"<uuid>","error":{"code":<int>,"message":"<str>","data":{...}}}`
  - Notification: `{"jsonrpc":"2.0","method":"<name>","params":{...}}`
- Standard error codes:
  - `-32600` invalid request, `-32601` unknown method, `-32602` invalid params
  - `-32001` unsupported protocol version, `-32002` session/token mismatch
  - `-32003` permission required, `-32004` restart required, `-32005` stale context/target
  - `-32006` display unavailable, `-32007` ambiguous target, `-32008` deadline exceeded
  - `-32009` cancelled, `-32010` audio incomplete, `-32011` action outcome indeterminate

### Handshake (Swift → Python Request)

`method: "session.hello"`
```json
{
  "protocolVersion": 2,
  "token": "<hex32>",
  "appVersion": "0.4.0",
  "buildRevision": "<git-sha-or-build>",
  "pid": 1234,
  "bundleId": "dev.dovo.skydive-live",
  "capabilities": ["nativeAudioV1", "permissionStateV1", "axTargetsV1", "verifiedActionsV1"]
}
```
Response `result`:
```json
{
  "protocolVersion": 2,
  "sessionId": "<uuid>",
  "connectionId": "<uuid>",
  "heartbeatMs": 2000,
  "audioSocket": "/tmp/dovo-live-501/aud-<short>.sock",
  "audioFormat": { "encoding": "pcm_s16le", "sampleRate": 16000, "channels": 1, "frameSamples": 320 }
}
```
All subsequent `params` objects include `"sessionId"` and `"connectionId"`.

## 3. Binary Audio Channel (`audioSocket`)

- After `session.hello` succeeds, Swift connects to `audioSocket` and sends one LF-terminated JSON auth header:
  ```json
  {"sessionId":"<uuid>","connectionId":"<uuid>","token":"<hex32>"}
  ```
- Python verifies `sessionId`, `connectionId`, `token` and replies with one LF-terminated JSON line:
  ```json
  {"ok":true}
  ```
- Thereafter, Swift streams fixed **664-byte** little-endian binary frames:
  - `[0..15]` (16 bytes): raw UUID bytes of `turnId`
  - `[16..19]` (`uint32` LE): `sequence` (0-indexed per turn)
  - `[20..21]` (`uint16` LE): `sampleCount` (`1..320`)
  - `[22..23]` (`uint16` LE): `flags` (`0` = normal, `1` = preRoll, `2` = final)
  - `[24..663]` (640 bytes): 320 × `int16` LE mono 16 kHz PCM samples (zero-padded after `sampleCount`)
- 60 fps waveform FFT runs 100% locally in Swift (`Accelerate`/`vDSP`); zero waveform traffic crosses the bridge.

## 4. Permission Snapshot Schema (Swift is Authoritative)

```json
{
  "accessibility": { "state": "granted|denied|unknown", "scope": "all|selected|none|unknown" },
  "screenRecording": { "state": "granted|denied|unknown", "health": "untested|working|restartRequired|failed", "error": "" },
  "microphone": { "state": "granted|notRequested|denied|restricted|unknown", "health": "stopped|starting|active|silent|interrupted|failed" },
  "eventListening": { "state": "granted|denied|unknown" },
  "eventPosting": { "state": "granted|denied|unknown" },
  "eventTap": { "state": "active|inactive|failed" },
  "bundlePath": "/Users/.../Applications/SkydiveLive.app",
  "bundleId": "dev.dovo.skydive-live"
}
```

## 5. Swift → Python Notifications

| Method | Key params (besides `sessionId`, `connectionId`) |
|---|---|
| `native.ready` | `revision`, `permissions`, `displays`, `audio: {state, devices, selectedUid, mode, preRollMs}`, `hotkeys` |
| `permissions.changed` | `revision`, `permissions` |
| `displays.changed` | `revision`, `displays` |
| `audio.devicesChanged` | `revision`, `devices: [{uid, name, isDefault, active}]`, `selectedUid` |
| `audio.healthChanged` | `state`, `deviceUid`, `droppedFrames`, `rms`, `error?` |
| `voice.begin` | `turnId`, `source` (`ptt\|click\|handsfree`), `displayId`, `deviceUid`, `preRollSamples` |
| `voice.end` | `turnId`, `lastSequence`, `sampleCount`, `reason` (`released\|clicked\|endpoint\|durationLimit`) |
| `voice.cancel` | `turnId`, `reason` (`escape\|chord\|shortTap\|deviceLost\|disconnected\|userStop`) |
| `command.submit` | `turnId`, `text`, `displayId`, `targetPid?` |
| `command.cancel` | `turnId?`, `reason` |
| `xray.toggle` | `displayId` |
| `confirmation.decide` | `turnId`, `confirmationId`, `approved` (strict bool), `source` (`button\|keyboard\|voice`) |
| `undo.request` | `undoToken` |
| `mode.change` | `mode` (`ptt\|handsfree`) |
| `audio.selectDevice` | `deviceUid` (`"__system_default__"` or CoreAudio UID) |
| `session.quit` | `reason` |

## 6. Python → Swift Requests & Notifications

| Method | Kind | Params → Result |
|---|---|---|
| `session.sync` | Req | `{modelState, preferences, recentActions, capabilitiesReady}` → `{ok: true}` |
| `session.ping` | Req | `{sequence}` → `{sequence, uptimeMs}` |
| `permissions.get` | Req | `{}` → `{revision, permissions}` |
| `permissions.request` | Req | `{kind: "accessibility"\|"screenRecording"\|"microphone"}` → `{revision, permissions, prompted}` |
| `permissions.openSettings` | Req | `{kind: "accessibility"\|"screenRecording"\|"microphone"}` → `{ok: true}` |
| `permissions.verify` | Req | `{kind: "accessibility"\|"screenRecording"\|"microphone"}` → `{revision, permissions, verified, health, detail}` |
| `permissions.showOnboarding` | Notif | `{}` |
| `audio.configure` | Req | `{mode?, deviceUid?, preRollMs?, active?}` → `{ok, state, selectedUid, devices}` |
| `voice.finish` | Req | `{turnId, throughSequence}` → `{accepted, lastSequence, sampleCount, reason?}` |
| `hud.status` | Notif | `{turnId?, revision?, activity, title, subtitle, badge?, undoToken?, displayId?}` |
| `hud.partial` | Notif | `{turnId, sequence, text}` |
| `hud.annotate` | Notif | `{turnId?, annotation: {style, x1, y1, x2, y2, displayId, label?, durationMs?}}` |
| `hud.confirm` | Req | `{turnId, confirmationId, planDigest, risk, summary, subtitle?, expiresInMs}` → `{presented: true}` |
| `hud.clear` | Notif | `{scope: "all"\|"annotations"\|"xray"\|"confirm"}` |
| `hud.sound` | Notif | `{name}` |
| `xray.set` | Notif | `{snapshotId, displayId, tags: [{id, targetId?, label, x1, y1, x2, y2, displayId}]}` |
| `xray.clear` | Notif | `{}` |
| `context.get` | Req | `{detail: "brief"\|"targets", displayId?, budgetMs?}` → `{snapshotId, timestampMs, display, allDisplays, cursor, cursorApp, frontmostApp, windowTitle, windowId, windowBounds, focusedWindowDisplayId, menuTitles, targets}` |
| `capture.ocr` | Req | `{displayId, snapshotId?, maxSide?, includeOcr?}` → `{ok, captureId, backend, displayId, width, height, captureMs, ocrMs, elements, error?, errorDomain?, errorCode?}` |
| `capture.export` | Req | `{captureId, maxSide?}` → `{ok, displayId, mime, dataBase64}` |
| `action.execute` | Req | `{turnId, actionId, snapshotId?, deadlineMs?, target?, action}` → `{actionId, outcome, backend, elapsedMs, evidence?, undoToken?, error?}` |
| `action.cancel` | Req | `{turnId}` → `{cancelled: true}` |
| `session.shutdown` | Req | `{reason}` → `{ok: true}` |

### Action Variants (`action.execute.params.action`)

- `{"kind": "press"}` — native `AXPress` on `target.targetId` (verifies element/snapshot)
- `{"kind": "click", "x": 0..1000, "y": 0..1000, "displayId": uint32, "button": "left"|"right", "count": 1|2}`
- `{"kind": "hotkey", "key": "s", "modifiers": ["cmd"]}`
- `{"kind": "typeText", "text": "...", "submit": false}`
- `{"kind": "scroll", "direction": "up"|"down"|"left"|"right", "amount": "small"|"medium"|"page"|"top"|"bottom"}`
- `{"kind": "switchApp", "app": "Safari", "bundleId": "com.apple.Safari"}`
- `{"kind": "windowManage", "operation": "minimize"|"maximize"|"center"|"fullscreen"|"tile_left"|"tile_right"|"tile_top"|"tile_bottom"|"move_display_next"|"move_display_prev"|"move_display_left"|"move_display_right"|"close_window"|"next_tab"|"prev_tab"|"close_tab", "destinationDisplayId": uint32?}`
- `{"kind": "invokeMenu", "segments": ["File", "Save As..."]}`
- `{"kind": "clipboard", "operation": "copy"|"paste"|"cut"}`
- `{"kind": "undo", "undoToken": "<uuid>"}`
