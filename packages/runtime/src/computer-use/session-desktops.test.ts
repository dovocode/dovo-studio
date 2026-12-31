import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { SessionDesktopCapabilities } from '@dovo/protocol'
import type {
  LinuxSessionDisplayHandle,
  LinuxSessionLauncher,
  LinuxSessionMetadata,
} from './session-desktop-linux.js'
import type { MacOsSystemProbe } from './session-desktop-macos.js'
import { createMemorySessionDesktopPersistence, SessionDesktopManager } from './session-desktops.js'

function createFakeLinuxLauncher(available = true) {
  let nextDisplay = 50
  const started: Array<{
    taskId: string
    sessionId: string
    display: string
    stop: ReturnType<typeof vi.fn>
    crash: (reason: string) => void
  }> = []
  const cleanedOrphans: Array<Partial<LinuxSessionMetadata>> = []

  const capabilities: SessionDesktopCapabilities = available
    ? {
        platform: 'linux',
        isolation: 'isolated',
        backend: 'linux-xvfb',
        supported: true,
        available: true,
        lazyAllocation: true,
        separateBrowserProfile: true,
        terminalRouting: true,
        cuaRouting: true,
        sharedInput: false,
        linux: { missingTools: [], windowManager: 'openbox' },
        fallback: null,
        detail: 'Isolated Xvfb display per session.',
      }
    : {
        platform: 'linux',
        isolation: 'unavailable',
        backend: 'none',
        supported: true,
        available: false,
        lazyAllocation: true,
        separateBrowserProfile: false,
        terminalRouting: false,
        cuaRouting: false,
        sharedInput: false,
        linux: { missingTools: ['Xvfb'], windowManager: null },
        fallback: 'Use the Browser tab.',
        detail: 'Install Xvfb.',
      }

  const launcher: LinuxSessionLauncher = {
    detect: () => capabilities,
    async start({ taskId, sessionId, sessionDir, browserProfileDir, resolution }) {
      const display = `:${nextDisplay++}`
      const authority = join(sessionDir, 'Xauthority')
      const bus = `unix:path=${join(sessionDir, 'bus')}`
      const runtimeDir = join(sessionDir, 'runtime')
      let crash!: (reason: string) => void
      const exited = new Promise<string>((resolve) => {
        crash = resolve
      })
      const stop = vi.fn(async () => {})
      started.push({ taskId, sessionId, display, stop, crash })
      const handle: LinuxSessionDisplayHandle = {
        display,
        authority,
        bus,
        runtimeDir,
        browserProfileDir,
        windowManager: 'openbox',
        resolution,
        xvfbPid: 10_000 + nextDisplay,
        sessionPid: 20_000 + nextDisplay,
        exited,
        launchEnv: () => ({
          DISPLAY: display,
          XAUTHORITY: authority,
          DBUS_SESSION_BUS_ADDRESS: bus,
          XDG_RUNTIME_DIR: runtimeDir,
          WAYLAND_DISPLAY: '',
          DOVO_SESSION_DESKTOP_ID: sessionId,
          DOVO_SESSION_BROWSER_PROFILE_DIR: browserProfileDir,
        }),
        stop,
      }
      return handle
    },
    async cleanupOrphan(metadata) {
      cleanedOrphans.push(metadata)
    },
  }

  return { launcher, started, cleanedOrphans }
}

describe('SessionDesktopManager lifecycle', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    vi.useRealTimers()
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  })

  it('allocates lazily, deduplicates concurrent starts, and reuses on reconnect', async () => {
    const baseDir = await mkdtemp(join(tmpdir(), 'dovo-sd-mgr-'))
    tempDirs.push(baseDir)
    const fake = createFakeLinuxLauncher(true)
    const manager = new SessionDesktopManager({
      runtimeId: 'rt-1',
      baseDir,
      platform: 'linux',
      linuxLauncher: fake.launcher,
    })

    // Status before demand does NOT allocate.
    const before = manager.status('task-1')
    expect(before.state).toBe('unallocated')
    expect(fake.started).toHaveLength(0)
    expect(manager.launchEnvForTask('task-1')).toBeUndefined()
    expect(manager.browserProfileForTask('task-1')).toBeUndefined()

    // Concurrent ensure calls deduplicate into a single Xvfb display.
    const [a, b] = await Promise.all([manager.ensure('task-1'), manager.ensure('task-1')])
    expect(fake.started).toHaveLength(1)
    expect(a.state).toBe('running')
    expect(a.display).toBe(':50')
    expect(b.display).toBe(':50')
    expect(a.sessionId).toBe(b.sessionId)

    // Launch env and browser profile are routed once allocated.
    const env = manager.launchEnvForTask('task-1')
    expect(env?.DISPLAY).toBe(':50')
    expect(env?.WAYLAND_DISPLAY).toBe('')
    const profile = manager.browserProfileForTask('task-1')
    expect(profile?.headed).toBe(true)
    expect(profile?.profileId).toBe(a.browserProfileId)

    // Subsequent reconnect reuses the exact same display and sessionId.
    const reconnected = await manager.ensure('task-1')
    expect(reconnected.display).toBe(':50')
    expect(fake.started).toHaveLength(1)

    // A second concurrent thread gets a separate display and browser profile.
    const second = await manager.ensure('task-2')
    expect(second.display).toBe(':51')
    expect(second.browserProfileId).not.toBe(a.browserProfileId)
    expect(fake.started).toHaveLength(2)

    await manager.dispose()
  })

  it('cleans up expired idle sessions automatically and deletes their directories', async () => {
    vi.useFakeTimers()
    const baseDir = await mkdtemp(join(tmpdir(), 'dovo-sd-ttl-'))
    tempDirs.push(baseDir)
    let nowMs = 1_700_000_000_000
    const persistence = createMemorySessionDesktopPersistence()
    const fake = createFakeLinuxLauncher(true)
    const manager = new SessionDesktopManager({
      runtimeId: 'rt-ttl',
      baseDir,
      platform: 'linux',
      idleTtlMs: 60_000,
      now: () => nowMs,
      persistence,
      linuxLauncher: fake.launcher,
    })

    await manager.ensure('task-expire')
    expect(manager.status('task-expire').state).toBe('running')
    expect(persistence.loadAll()).toHaveLength(1)

    // Advance past idle TTL.
    nowMs += 65_000
    await vi.advanceTimersByTimeAsync(65_000)

    expect(fake.started[0]?.stop).toHaveBeenCalledTimes(1)
    expect(manager.status('task-expire').state).toBe('unallocated')
    expect(persistence.loadAll()).toHaveLength(0)

    await manager.dispose()
  })

  it('recovers after mid-session display crash and after runtime restart crash', async () => {
    const baseDir = await mkdtemp(join(tmpdir(), 'dovo-sd-crash-'))
    tempDirs.push(baseDir)
    let nowMs = 1_700_000_000_000
    const persistence = createMemorySessionDesktopPersistence()
    const fake1 = createFakeLinuxLauncher(true)

    const manager1 = new SessionDesktopManager({
      runtimeId: 'rt-crash',
      baseDir,
      platform: 'linux',
      idleTtlMs: 15 * 60_000,
      now: () => nowMs,
      persistence,
      linuxLauncher: fake1.launcher,
    })

    const active = await manager1.ensure('task-live')
    await manager1.ensure('task-old')

    // Simulate mid-session Xvfb crash on task-live.
    fake1.started[0]!.crash('Xvfb exited unexpectedly (SIGKILL)')
    await new Promise((r) => setTimeout(r, 10))
    expect(manager1.status('task-live').state).toBe('error')
    expect(manager1.status('task-live').recoveredFromCrash).toBe(true)

    // Reconnecting re-allocates a fresh display while preserving sessionId & browserProfileId.
    const relaunched = await manager1.ensure('task-live')
    expect(relaunched.state).toBe('running')
    expect(relaunched.sessionId).toBe(active.sessionId)
    expect(relaunched.browserProfileId).toBe(active.browserProfileId)
    expect(relaunched.display).toBe(':52')

    // Now simulate abrupt runtime restart: expire task-old but keep task-live unexpired.
    const records = persistence.loadAll()
    const oldRecord = records.find((r) => r.taskId === 'task-old')!
    persistence.save({
      ...oldRecord,
      expiresAt: new Date(nowMs - 10_000).toISOString(),
    })

    const fake2 = createFakeLinuxLauncher(true)
    const manager2 = new SessionDesktopManager({
      runtimeId: 'rt-crash',
      baseDir,
      platform: 'linux',
      idleTtlMs: 15 * 60_000,
      now: () => nowMs,
      persistence,
      linuxLauncher: fake2.launcher,
    })
    const recovery = await manager2.recoverOnStartup()
    expect(recovery.recovered).toEqual(['task-live'])
    expect(recovery.purged).toEqual(['task-old'])
    // Both persisted records had orphan cleanup invoked for their prior PIDs/displays.
    expect(fake2.cleanedOrphans).toHaveLength(2)
    expect(manager2.status('task-live').recoveredFromCrash).toBe(true)
    expect(manager2.status('task-live').state).toBe('stopped')
    expect(manager2.status('task-old').state).toBe('unallocated')

    await manager1.dispose()
    await manager2.dispose()
  })

  it('blocks agent input during human takeover and requires re-observation after handback', async () => {
    const baseDir = await mkdtemp(join(tmpdir(), 'dovo-sd-takeover-'))
    tempDirs.push(baseDir)
    const fake = createFakeLinuxLauncher(true)
    const manager = new SessionDesktopManager({
      runtimeId: 'rt-takeover',
      baseDir,
      platform: 'linux',
      linuxLauncher: fake.launcher,
    })

    await manager.ensure('task-1')
    const taken = await manager.takeover('task-1', 'Signing in')
    expect(taken.humanTakeover).toBe(true)
    expect(taken.controlOwner).toBe('human')
    expect(taken.paused).toBe(true)

    const blocked = await manager.runGuardedAgentOperation('task-1', 'input', async () => 'click')
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) expect(blocked.pauseReason).toBe('human-takeover')

    // Hand back control: input still requires a fresh observation first.
    const handedBack = manager.handback('task-1')
    expect(handedBack.humanTakeover).toBe(false)
    expect(handedBack.needsObservation).toBe(true)

    const beforeObserve = await manager.runGuardedAgentOperation(
      'task-1',
      'input',
      async () => 'click',
    )
    expect(beforeObserve.ok).toBe(false)

    const observed = await manager.runGuardedAgentOperation(
      'task-1',
      'observe',
      async () => 'frame',
    )
    expect(observed.ok).toBe(true)

    const afterObserve = await manager.runGuardedAgentOperation(
      'task-1',
      'input',
      async () => 'click-ok',
    )
    expect(afterObserve).toEqual({ ok: true, value: 'click-ok' })

    await manager.dispose()
  })

  it('enforces macOS shared-input guards through SessionDesktopManager and falls back when unsupported', async () => {
    const baseDir = await mkdtemp(join(tmpdir(), 'dovo-sd-mac-'))
    tempDirs.push(baseDir)

    let frontmostApp = 'Google Chrome'
    let frontmostPid = 3333
    let frontmostWindowId = 12
    const probe: MacOsSystemProbe = {
      osVersion: async () => '15.2',
      permissions: async () => ({ accessibilityGranted: true, screenRecordingGranted: true }),
      displays: async () => [{ id: '1', name: 'Main', isVirtual: false, isMain: true }],
      spacesEnabled: async () => true,
      hidIdleMs: async () => 10_000,
      focusState: async () => ({
        frontmostPid,
        frontmostApp,
        frontmostWindowTitle: 'Tab',
        frontmostWindowId,
        activeSpaceId: 'space-1',
      }),
      listWindows: async () => [
        {
          pid: 3333,
          windowId: 12,
          app: 'Google Chrome',
          title: 'Tab',
          spaceId: 'space-1',
          ownedBySession: true,
        },
      ],
    }

    const macManager = new SessionDesktopManager({
      runtimeId: 'rt-mac',
      baseDir,
      platform: 'darwin',
      macosProbe: probe,
    })
    const info = await macManager.ensure('task-mac')
    expect(info.isolation).toBe('shared')
    expect(info.sharedInput).toBe(true)
    macManager.registerOwnedWindow('task-mac', {
      pid: 3333,
      windowId: 12,
      app: 'Google Chrome',
      title: 'Tab',
      spaceId: 'space-1',
    })

    // Allowed when owned window is focused.
    const allowed = await macManager.runGuardedAgentOperation('task-mac', 'input', async () => 'ok')
    expect(allowed).toEqual({ ok: true, value: 'ok' })

    // Focus moves to user's Mail window: input blocked and session auto-paused.
    frontmostApp = 'Mail'
    frontmostPid = 8888
    frontmostWindowId = 99
    const blocked = await macManager.runGuardedAgentOperation('task-mac', 'input', async () => 'no')
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) expect(blocked.pauseReason).toBe('focus-loss')
    expect(macManager.status('task-mac').paused).toBe(true)

    // Unsupported platform fallback (e.g. win32).
    const winManager = new SessionDesktopManager({
      runtimeId: 'rt-win',
      baseDir,
      platform: 'win32',
    })
    expect(winManager.capabilities().isolation).toBe('unavailable')
    expect(winManager.capabilities().fallback).toContain('Browser tab')
    await expect(winManager.ensure('task-win')).rejects.toThrow()

    await macManager.dispose()
    await winManager.dispose()
  })

  it('bumps revision only when macOS capability probes change and ignores probes after dispose', async () => {
    const baseDir = await mkdtemp(join(tmpdir(), 'dovo-sd-caps-'))
    tempDirs.push(baseDir)

    let osVersion = '15.2'
    let pendingProbe: PromiseWithResolvers<string | null> | undefined
    const onChange = vi.fn<() => void>()
    const probe: MacOsSystemProbe = {
      osVersion: () => (pendingProbe ? pendingProbe.promise : Promise.resolve(osVersion)),
      permissions: async () => ({ accessibilityGranted: true, screenRecordingGranted: true }),
      displays: async () => [{ id: '1', name: 'Main', isVirtual: false, isMain: true }],
      spacesEnabled: async () => true,
      hidIdleMs: async () => 10_000,
      focusState: async () => ({
        frontmostPid: null,
        frontmostApp: null,
        frontmostWindowTitle: null,
        frontmostWindowId: null,
        activeSpaceId: null,
      }),
      listWindows: async () => [],
    }

    const manager = new SessionDesktopManager({
      runtimeId: 'rt-mac-caps',
      baseDir,
      platform: 'darwin',
      macosProbe: probe,
      onChange,
    })

    expect(manager.revision).toBe(0)
    await manager.refreshCapabilities()
    expect(manager.revision).toBe(1)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(manager.capabilities().macos?.osVersion).toBe('15.2')

    // Repeat probe with unchanged output does not wake sync again.
    await manager.refreshCapabilities()
    expect(manager.revision).toBe(1)
    expect(onChange).toHaveBeenCalledTimes(1)

    // In-flight probe resolving after dispose neither mutates cached capabilities nor notifies.
    osVersion = '15.3'
    pendingProbe = Promise.withResolvers<string | null>()
    const lateRefresh = manager.refreshCapabilities()
    await manager.dispose()
    pendingProbe.resolve('15.3')
    await lateRefresh
    expect(manager.revision).toBe(1)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(manager.capabilities().macos?.osVersion).toBe('15.2')
  })
})
