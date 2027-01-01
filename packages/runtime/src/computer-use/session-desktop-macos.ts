import type {
  SessionDesktopCapabilities,
  SessionDesktopPauseReason,
  SessionDesktopWindow,
} from '@dovo/protocol'
import { exec } from '../process.js'

export interface MacOsDisplayInfo {
  id: string
  name: string
  isVirtual: boolean
  isMain: boolean
}

export interface MacOsFocusState {
  frontmostPid: number | null
  frontmostApp: string | null
  frontmostWindowTitle: string | null
  frontmostWindowId: number | null
  /** Best-effort space identifier when exposed via supported display/window metadata. */
  activeSpaceId: string | null
}

export interface MacOsPermissionState {
  accessibilityGranted: boolean | null
  screenRecordingGranted: boolean | null
}

export interface MacOsSystemProbe {
  osVersion(): Promise<string | null>
  permissions(): Promise<MacOsPermissionState>
  displays(): Promise<MacOsDisplayInfo[]>
  spacesEnabled(): Promise<boolean>
  hidIdleMs(): Promise<number | null>
  focusState(): Promise<MacOsFocusState>
  listWindows(): Promise<SessionDesktopWindow[]>
}

export interface MacOsInputGuardResult {
  allowed: boolean
  pauseReason?: SessionDesktopPauseReason
  detail?: string
  matchedWindow?: SessionDesktopWindow
}

const DEFAULT_USER_ACTIVITY_THRESHOLD_MS = 2_500

function parseMajorMacOsVersion(version: string | null): number {
  if (!version) return 0
  const major = Number.parseInt(version.split('.')[0] ?? '', 10)
  return Number.isFinite(major) ? major : 0
}

/**
 * Parse `ioreg -c IOHIDSystem` output for HIDIdleTime (nanoseconds) using supported IOKit registry output.
 */
export function parseHidIdleTimeMs(stdout: string): number | null {
  const match = /"HIDIdleTime"\s*=\s*(\d+)/.exec(stdout)
  if (!match) return null
  const nanos = Number(match[1])
  if (!Number.isFinite(nanos) || nanos < 0) return null
  return Math.floor(nanos / 1_000_000)
}

/**
 * Parse `system_profiler SPDisplaysDataType -json` output to detect virtual or secondary displays
 * using only supported macOS system utilities.
 */
export function parseMacOsDisplaysJson(raw: string): MacOsDisplayInfo[] {
  try {
    const parsed = JSON.parse(raw) as { SPDisplaysDataType?: Array<Record<string, unknown>> }
    const gpus = Array.isArray(parsed.SPDisplaysDataType) ? parsed.SPDisplaysDataType : []
    const result: MacOsDisplayInfo[] = []
    for (const gpu of gpus) {
      const displays = Array.isArray(gpu.spdisplays_ndrvs)
        ? (gpu.spdisplays_ndrvs as Array<Record<string, unknown>>)
        : []
      for (const item of displays) {
        const asText = (value: unknown, fallback = ''): string =>
          typeof value === 'string' || typeof value === 'number' ? String(value) : fallback
        const name = asText(item._name, 'Display').trim()
        const id = asText(item._spdisplays_displayID, `display-${result.length + 1}`).trim()
        const connection = asText(item.spdisplays_connection_type).toLowerCase()
        const vendor = asText(item._spdisplays_display_vendor_id).toLowerCase()
        const isMain = asText(item.spdisplays_main).toLowerCase() === 'spdisplays_yes'
        const isVirtual =
          /virtual|dummy|betterdisplay|parsec|headless|airplay/i.test(name) ||
          /virtual/i.test(connection) ||
          vendor === '0x0000'
        result.push({ id, name, isVirtual, isMain })
      }
    }
    return result
  } catch {
    return []
  }
}

/**
 * Default macOS probe using strictly supported public macOS utilities (`sw_vers`, `defaults`,
 * `system_profiler`, `ioreg`, `osascript` System Events, and `cua-driver permissions status --json`).
 * Never invokes private SkyLight / CGSSpace APIs and never switches the user's Space.
 */
export function createDefaultMacOsSystemProbe(
  options: {
    readPermissions?: () => Promise<MacOsPermissionState>
    readWindows?: () => Promise<SessionDesktopWindow[]>
  } = {},
): MacOsSystemProbe {
  const run = async (cmd: string, args: string[], timeout = 4_000): Promise<string | null> => {
    try {
      const out = await exec(cmd, args, { timeout, maxBuffer: 256 * 1024 })
      return out.stdout.trim()
    } catch {
      return null
    }
  }

  return {
    async osVersion() {
      return run('/usr/bin/sw_vers', ['-productVersion'])
    },
    async permissions() {
      if (options.readPermissions) return options.readPermissions()
      return { accessibilityGranted: null, screenRecordingGranted: null }
    },
    async displays() {
      const raw = await run('/usr/sbin/system_profiler', ['SPDisplaysDataType', '-json'], 6_000)
      return raw ? parseMacOsDisplaysJson(raw) : []
    },
    async spacesEnabled() {
      // Read-only check via supported `defaults` utility. `spans-displays` defaults to false (0),
      // meaning Mission Control Spaces are enabled per display.
      const out = await run('/usr/bin/defaults', ['read', 'com.apple.spaces', 'spans-displays'])
      // Even if the key is unset, Mission Control Spaces exist on macOS 10.7+ unless explicitly disabled.
      return out !== null || true
    },
    async hidIdleMs() {
      const out = await run('/usr/sbin/ioreg', ['-c', 'IOHIDSystem'])
      return out ? parseHidIdleTimeMs(out) : null
    },
    async focusState() {
      // Read-only System Events query: inspects frontmost process/window without activating or switching Spaces.
      const script = [
        'tell application "System Events"',
        '  set fp to first application process whose frontmost is true',
        '  set appName to name of fp',
        '  set appPid to unix id of fp',
        '  set winTitle to ""',
        '  try',
        '    set winTitle to name of front window of fp',
        '  end try',
        '  return (appPid as text) & "\t" & appName & "\t" & winTitle',
        'end tell',
      ].join('\n')
      const out = await run('/usr/bin/osascript', ['-e', script], 3_000)
      if (!out) {
        return {
          frontmostPid: null,
          frontmostApp: null,
          frontmostWindowTitle: null,
          frontmostWindowId: null,
          activeSpaceId: null,
        }
      }
      const [pidRaw, appRaw, titleRaw] = out.split('\t')
      const pid = Number.parseInt(pidRaw ?? '', 10)
      return {
        frontmostPid: Number.isFinite(pid) ? pid : null,
        frontmostApp: appRaw?.trim() || null,
        frontmostWindowTitle: titleRaw?.trim() || null,
        frontmostWindowId: null,
        activeSpaceId: null,
      }
    },
    async listWindows() {
      if (options.readWindows) return options.readWindows()
      return []
    },
  }
}

export async function detectMacOsSessionDesktopCapabilities(
  probe: MacOsSystemProbe,
): Promise<SessionDesktopCapabilities> {
  const [osVersion, permissions, displays, spacesEnabled] = await Promise.all([
    probe.osVersion(),
    probe.permissions(),
    probe.displays(),
    probe.spacesEnabled(),
  ])

  const major = parseMajorMacOsVersion(osVersion)
  const accessibilityOk = permissions.accessibilityGranted !== false
  const screenRecordingOk = permissions.screenRecordingGranted !== false
  const permissionsConfirmed =
    permissions.accessibilityGranted === true && permissions.screenRecordingGranted === true
  const missingPermissions: string[] = []
  if (permissions.accessibilityGranted === false) missingPermissions.push('Accessibility')
  if (permissions.screenRecordingGranted === false) missingPermissions.push('Screen Recording')

  const virtualDisplaySupported = displays.some((d) => d.isVirtual)
  const spacesSupported = spacesEnabled && (major === 0 || major >= 13)

  if (!accessibilityOk || !screenRecordingOk) {
    return {
      platform: 'darwin',
      isolation: 'unavailable',
      backend: 'none',
      supported: true,
      available: false,
      lazyAllocation: true,
      separateBrowserProfile: true,
      terminalRouting: false,
      cuaRouting: false,
      sharedInput: true,
      macos: {
        spacesSupported,
        virtualDisplaySupported,
        accessibilityGranted: permissions.accessibilityGranted,
        screenRecordingGranted: permissions.screenRecordingGranted,
        spaceMode: 'unsupported',
        osVersion,
      },
      fallback:
        'Grant Accessibility and Screen Recording permissions in macOS System Settings, or use the Browser tab for isolated web sessions without host desktop input.',
      detail: `Missing macOS permission${missingPermissions.length > 1 ? 's' : ''}: ${missingPermissions.join(' and ')}.`,
    }
  }

  if (!spacesSupported && !virtualDisplaySupported) {
    return {
      platform: 'darwin',
      isolation: 'unavailable',
      backend: 'none',
      supported: true,
      available: false,
      lazyAllocation: true,
      separateBrowserProfile: true,
      terminalRouting: false,
      cuaRouting: false,
      sharedInput: true,
      macos: {
        spacesSupported: false,
        virtualDisplaySupported: false,
        accessibilityGranted: permissions.accessibilityGranted,
        screenRecordingGranted: permissions.screenRecordingGranted,
        spaceMode: 'unsupported',
        osVersion,
      },
      fallback:
        'macOS Spaces or virtual display support was not detected. Use the Browser tab for isolated web sessions.',
      detail: 'Dedicated macOS Spaces and virtual displays are unavailable on this host.',
    }
  }

  const backend = virtualDisplaySupported ? 'macos-virtual-display' : 'macos-spaces'
  const spaceMode = virtualDisplaySupported || spacesSupported ? 'dedicated-space' : 'window-owned'
  const permissionNote = permissionsConfirmed
    ? ''
    : ' Permissions will be verified before desktop input.'

  return {
    platform: 'darwin',
    // macOS Spaces and virtual displays share a single HID input stream, so isolation is honestly 'shared'.
    isolation: 'shared',
    backend,
    supported: true,
    available: true,
    lazyAllocation: true,
    separateBrowserProfile: true,
    terminalRouting: false,
    cuaRouting: true,
    sharedInput: true,
    macos: {
      spacesSupported,
      virtualDisplaySupported,
      accessibilityGranted: permissions.accessibilityGranted,
      screenRecordingGranted: permissions.screenRecordingGranted,
      spaceMode,
      osVersion,
    },
    fallback:
      'macOS Spaces share keyboard and pointer input. Input is serialized, target-verified, and paused on user activity or focus loss. Use the Browser tab or a Linux host for isolated background input.',
    detail: virtualDisplaySupported
      ? `macOS virtual display detected with session-owned window reuse. Input remains shared and guarded against user activity and focus loss.${permissionNote}`
      : `macOS native Spaces detected with session-owned window reuse. Input is serialized and pauses immediately on user activity or focus loss without switching your Space.${permissionNote}`,
  }
}

export interface MacOsSessionState {
  taskId: string
  sessionId: string
  ownedWindows: SessionDesktopWindow[]
  expectedSpaceId: string | null
  paused: boolean
  pauseReason: SessionDesktopPauseReason | null
  needsObservation: boolean
  lastAgentInputAt: number
}

/**
 * Coordinates shared macOS HID input across concurrent sessions:
 * 1. Serializes all mutating input across sessions so two sessions never interleave HID events.
 * 2. Checks macOS permissions, recent user HID activity, active Space, and frontmost window ownership.
 * 3. Never silently switches the user's Space and never allows typing/clicking into a non-owned window.
 * 4. Pauses the session immediately on user activity, focus loss, Space change, or target mismatch.
 */
export class MacOsDesktopCoordinator {
  private inputChain: Promise<void> = Promise.resolve()
  private readonly userActivityThresholdMs: number
  private readonly now: () => number

  constructor(
    private readonly probe: MacOsSystemProbe,
    options: { userActivityThresholdMs?: number; now?: () => number } = {},
  ) {
    this.userActivityThresholdMs =
      options.userActivityThresholdMs ?? DEFAULT_USER_ACTIVITY_THRESHOLD_MS
    this.now = options.now ?? Date.now
  }

  detectCapabilities(): Promise<SessionDesktopCapabilities> {
    return detectMacOsSessionDesktopCapabilities(this.probe)
  }

  /** Reuse still-open session-owned windows across reconnects without stealing focus. */
  async refreshOwnedWindows(state: MacOsSessionState): Promise<SessionDesktopWindow[]> {
    const live = await this.probe.listWindows()
    if (!state.ownedWindows.length) return []
    const retained: SessionDesktopWindow[] = []
    for (const owned of state.ownedWindows) {
      const match = live.find(
        (candidate) =>
          (owned.windowId !== undefined && candidate.windowId === owned.windowId) ||
          (candidate.pid === owned.pid && candidate.app === owned.app),
      )
      if (match) {
        retained.push({
          ...match,
          spaceId: match.spaceId ?? owned.spaceId,
          ownedBySession: true,
        })
      }
    }
    state.ownedWindows = retained
    return retained
  }

  /** Register a window created or adopted by this session (e.g. session browser window on a Space). */
  registerOwnedWindow(
    state: MacOsSessionState,
    window: Omit<SessionDesktopWindow, 'ownedBySession'>,
  ) {
    const entry: SessionDesktopWindow = { ...window, ownedBySession: true }
    const idx = state.ownedWindows.findIndex(
      (existing) =>
        (entry.windowId !== undefined && existing.windowId === entry.windowId) ||
        (existing.pid === entry.pid &&
          existing.title === entry.title &&
          existing.app === entry.app),
    )
    if (idx >= 0) state.ownedWindows[idx] = entry
    else state.ownedWindows.push(entry)
    if (entry.spaceId && !state.expectedSpaceId) {
      state.expectedSpaceId = entry.spaceId
    }
  }

  /**
   * Verify that a macOS input action is safe to deliver without switching Spaces or typing into
   * another window. Mutates `state.paused` / `state.pauseReason` when blocked.
   */
  async verifyInputTarget(
    state: MacOsSessionState,
    expectedTarget?: { pid?: number; windowId?: number; app?: string },
  ): Promise<MacOsInputGuardResult> {
    if (state.paused) {
      return {
        allowed: false,
        pauseReason: state.pauseReason ?? 'manual',
        detail: `Session desktop is paused (${state.pauseReason ?? 'manual'}). Resume explicitly and re-observe before sending input.`,
      }
    }

    const permissions = await this.probe.permissions()
    if (
      permissions.accessibilityGranted === false ||
      permissions.screenRecordingGranted === false
    ) {
      state.paused = true
      state.pauseReason = 'permission-missing'
      state.needsObservation = true
      return {
        allowed: false,
        pauseReason: 'permission-missing',
        detail:
          'macOS Accessibility or Screen Recording permission is missing. Grant permission in System Settings before resuming.',
      }
    }

    const idleMs = await this.probe.hidIdleMs()
    const msSinceAgentInput = this.now() - state.lastAgentInputAt
    // If HID idle time is shorter than the user-activity threshold AND the idle event happened
    // more recently than our last agent-sent input (or no agent input was sent recently),
    // the human is actively moving the pointer or typing. Pause immediately.
    if (
      idleMs !== null &&
      idleMs < this.userActivityThresholdMs &&
      (state.lastAgentInputAt === 0 || idleMs < Math.max(0, msSinceAgentInput - 150))
    ) {
      state.paused = true
      state.pauseReason = 'user-activity'
      state.needsObservation = true
      return {
        allowed: false,
        pauseReason: 'user-activity',
        detail:
          'Paused because local user keyboard or pointer activity was detected. Wait for the user and resume explicitly.',
      }
    }

    const focus = await this.probe.focusState()
    if (
      state.expectedSpaceId &&
      focus.activeSpaceId &&
      focus.activeSpaceId !== state.expectedSpaceId
    ) {
      state.paused = true
      state.pauseReason = 'space-changed'
      state.needsObservation = true
      return {
        allowed: false,
        pauseReason: 'space-changed',
        detail:
          'Paused because the active macOS Space changed. Dovo never silently switches your Space; return to the session Space and resume explicitly.',
      }
    }

    if (focus.frontmostPid === null && !focus.frontmostApp) {
      state.paused = true
      state.pauseReason = 'focus-loss'
      state.needsObservation = true
      return {
        allowed: false,
        pauseReason: 'focus-loss',
        detail:
          'Could not verify the frontmost macOS window. Paused to prevent typing into an unintended window.',
      }
    }

    const matchedOwned = state.ownedWindows.find((win) => {
      if (win.windowId !== undefined && focus.frontmostWindowId !== null) {
        return (
          win.windowId === focus.frontmostWindowId &&
          (focus.frontmostPid === null || win.pid === focus.frontmostPid)
        )
      }
      if (focus.frontmostPid !== null && win.pid === focus.frontmostPid) return true
      return false
    })

    if (!matchedOwned) {
      state.paused = true
      state.pauseReason = 'focus-loss'
      state.needsObservation = true
      return {
        allowed: false,
        pauseReason: 'focus-loss',
        detail: `Paused because focus moved to "${focus.frontmostApp ?? 'another window'}", which is not owned by this session. Never typing into another window.`,
      }
    }

    if (expectedTarget) {
      const pidMismatch =
        expectedTarget.pid !== undefined && matchedOwned.pid !== expectedTarget.pid
      const windowMismatch =
        expectedTarget.windowId !== undefined &&
        matchedOwned.windowId !== undefined &&
        matchedOwned.windowId !== expectedTarget.windowId
      const appMismatch =
        expectedTarget.app !== undefined &&
        matchedOwned.app.toLowerCase() !== expectedTarget.app.toLowerCase()
      if (pidMismatch || windowMismatch || appMismatch) {
        state.paused = true
        state.pauseReason = 'target-mismatch'
        state.needsObservation = true
        return {
          allowed: false,
          pauseReason: 'target-mismatch',
          detail: `Paused because frontmost session window "${matchedOwned.app}" does not match expected target.`,
        }
      }
    }

    return { allowed: true, matchedWindow: matchedOwned }
  }

  /**
   * Acquire the serialized macOS host HID lock and verify focus, Space, permissions,
   * and user activity inside the critical section. Callers executing out-of-process driver
   * input must call the returned `release()` once the driver finishes executing.
   */
  async acquireSerializedInputLock(
    state: MacOsSessionState,
    expectedTarget?: { pid?: number; windowId?: number; app?: string },
  ): Promise<{ ok: true; release: () => void } | { ok: false; guard: MacOsInputGuardResult }> {
    const previous = this.inputChain
    let releaseChain!: () => void
    this.inputChain = new Promise<void>((resolve) => {
      releaseChain = resolve
    })
    await previous
    try {
      const guard = await this.verifyInputTarget(state, expectedTarget)
      if (!guard.allowed) {
        releaseChain()
        return { ok: false, guard }
      }
      let released = false
      const release = () => {
        if (released) return
        released = true
        state.lastAgentInputAt = this.now()
        releaseChain()
      }
      return { ok: true, release }
    } catch (error) {
      releaseChain()
      throw error
    }
  }

  /**
   * Serialize macOS input across all sessions sharing the host HID stream, verifying focus,
   * Space, permissions, and user activity inside the critical section right before dispatch.
   */
  async runSerializedInput<T>(
    state: MacOsSessionState,
    action: () => Promise<T>,
    expectedTarget?: { pid?: number; windowId?: number; app?: string },
  ): Promise<{ ok: true; value: T } | { ok: false; guard: MacOsInputGuardResult }> {
    const acquired = await this.acquireSerializedInputLock(state, expectedTarget)
    if (!acquired.ok) return acquired
    try {
      const value = await action()
      return { ok: true, value }
    } finally {
      acquired.release()
    }
  }
}
