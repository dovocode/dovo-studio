import { createHash } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  SessionDesktopBackend,
  SessionDesktopCapabilities,
  SessionDesktopInfo,
  SessionDesktopIsolation,
  SessionDesktopPauseReason,
  SessionDesktopResolution,
  SessionDesktopWindow,
} from '@dovo/protocol'
import { errorMessage, HttpError } from '../errors.js'
import {
  createLinuxSessionLauncher,
  type LinuxSessionDisplayHandle,
  type LinuxSessionLauncher,
  type LinuxSessionMetadata,
} from './session-desktop-linux.js'
import {
  createDefaultMacOsSystemProbe,
  MacOsDesktopCoordinator,
  type MacOsSessionState,
  type MacOsSystemProbe,
} from './session-desktop-macos.js'
import type { DesktopDriver } from './remote-desktop.js'

const DEFAULT_IDLE_TTL_MS = 15 * 60_000
const DEFAULT_RESOLUTION: SessionDesktopResolution = '1920x1080'

export interface PersistedSessionDesktopRecord {
  taskId: string
  sessionId: string
  browserProfileId: string
  browserProfileDir: string
  backend: SessionDesktopBackend
  resolution: SessionDesktopResolution
  display: string | null
  authority?: string
  runtimeDir?: string
  xvfbPid?: number
  sessionPid?: number
  ownedWindows?: SessionDesktopWindow[]
  expectedSpaceId?: string | null
  humanTakeover?: boolean
  paused?: boolean
  pauseReason?: SessionDesktopPauseReason | null
  detail?: string | null
  allocatedAt: string
  lastActiveAt: string
  expiresAt: string
}

export interface SessionDesktopPersistence {
  loadAll(): PersistedSessionDesktopRecord[]
  save(record: PersistedSessionDesktopRecord): void
  remove(taskId: string): void
}

export function createMemorySessionDesktopPersistence(): SessionDesktopPersistence {
  const records = new Map<string, PersistedSessionDesktopRecord>()
  return {
    loadAll: () => [...records.values()].map((r) => ({ ...r })),
    save: (record) => {
      records.set(record.taskId, { ...record })
    },
    remove: (taskId) => {
      records.delete(taskId)
    },
  }
}

export function sessionDesktopId(runtimeId: string, taskId: string): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([runtimeId, taskId]))
    .digest('hex')
    .slice(0, 20)
  return `sd-${digest}`
}

export function sessionBrowserProfileId(runtimeId: string, taskId: string): string {
  const digest = createHash('sha256')
    .update(JSON.stringify(['browser-profile', runtimeId, taskId]))
    .digest('hex')
    .slice(0, 16)
  return `session-desktop-${digest}`
}

type ManagedSession = {
  taskId: string
  sessionId: string
  browserProfileId: string
  browserProfileDir: string
  sessionDir: string
  state: SessionDesktopInfo['state']
  isolation: SessionDesktopIsolation
  backend: SessionDesktopBackend
  resolution: SessionDesktopResolution
  linux?: LinuxSessionDisplayHandle
  macos?: MacOsSessionState
  agentTurns: number
  viewerConnected: boolean
  humanTakeover: boolean
  needsObservation: boolean
  paused: boolean
  pauseReason: SessionDesktopPauseReason | null
  allocatedAt: string | null
  lastActiveAt: string | null
  expiresAt: string | null
  idleDeadlineMs: number | null
  idleTimer?: ReturnType<typeof setTimeout>
  recoveredFromCrash: boolean
  detail: string | null
  fallback: string | null
}

export interface SessionDesktopManagerOptions {
  runtimeId: string
  baseDir?: string
  platform?: NodeJS.Platform
  idleTtlMs?: number
  now?: () => number
  persistence?: SessionDesktopPersistence
  linuxLauncher?: LinuxSessionLauncher
  macosProbe?: MacOsSystemProbe
  macosUserActivityThresholdMs?: number
  onChange?: () => void
  onActivity?: (taskId: string, event: string, detail: Record<string, unknown>) => void
}

function unsupportedPlatformCapabilities(platform: NodeJS.Platform): SessionDesktopCapabilities {
  return {
    platform,
    isolation: 'unavailable',
    backend: 'none',
    supported: false,
    available: false,
    lazyAllocation: true,
    separateBrowserProfile: true,
    terminalRouting: false,
    cuaRouting: false,
    sharedInput: true,
    fallback:
      'Per-session virtual desktops are supported on Linux (private Xvfb displays) and macOS (native Spaces/virtual displays). Use the Browser tab for isolated web automation on this host.',
    detail: `Per-session virtual desktops are not supported on ${platform}.`,
  }
}

/**
 * Manages lazy per-session virtual desktops across threads:
 * - Lazy allocation on first desktop demand (CUA, Desktop view, explicit allocate)
 * - Deterministic session & browser-profile reuse on reconnect
 * - Automatic idle expiry & explicit/thread-deletion cleanup
 * - Startup crash recovery of persisted records and orphan Xvfb processes
 * - Linux isolated Xvfb displays vs macOS serialized shared-input Spaces/virtual displays
 */
export class SessionDesktopManager {
  private readonly runtimeId: string
  private readonly baseDir: string
  private readonly platform: NodeJS.Platform
  private readonly idleTtlMs: number
  private readonly now: () => number
  private readonly persistence: SessionDesktopPersistence
  private readonly linuxLauncher: LinuxSessionLauncher
  private readonly macosCoordinator?: MacOsDesktopCoordinator
  private readonly onChange: () => void
  private readonly onActivity: (
    taskId: string,
    event: string,
    detail: Record<string, unknown>,
  ) => void

  private sessions = new Map<string, ManagedSession>()
  private starting = new Map<string, Promise<SessionDesktopInfo>>()
  private cachedCapabilities: SessionDesktopCapabilities
  private _revision = 0
  private disposed = false

  constructor(options: SessionDesktopManagerOptions) {
    this.runtimeId = options.runtimeId
    this.baseDir = options.baseDir ?? join(tmpdir(), 'dovo-session-desktops')
    this.platform = options.platform ?? process.platform
    this.idleTtlMs = options.idleTtlMs ?? DEFAULT_IDLE_TTL_MS
    this.now = options.now ?? Date.now
    this.persistence = options.persistence ?? createMemorySessionDesktopPersistence()
    this.linuxLauncher = options.linuxLauncher ?? createLinuxSessionLauncher()
    this.onChange = options.onChange ?? (() => {})
    this.onActivity = options.onActivity ?? (() => {})

    if (this.platform === 'linux') {
      this.cachedCapabilities = this.linuxLauncher.detect()
    } else if (this.platform === 'darwin') {
      const probe = options.macosProbe ?? createDefaultMacOsSystemProbe()
      this.macosCoordinator = new MacOsDesktopCoordinator(probe, {
        userActivityThresholdMs: options.macosUserActivityThresholdMs,
        now: this.now,
      })
      // Initial conservative synchronous snapshot before async macOS probe completes.
      this.cachedCapabilities = {
        platform: 'darwin',
        isolation: 'shared',
        backend: 'macos-spaces',
        supported: true,
        available: true,
        lazyAllocation: true,
        separateBrowserProfile: true,
        terminalRouting: false,
        cuaRouting: true,
        sharedInput: true,
        macos: {
          spacesSupported: true,
          virtualDisplaySupported: false,
          accessibilityGranted: null,
          screenRecordingGranted: null,
          spaceMode: 'dedicated-space',
        },
        fallback:
          'macOS Spaces share keyboard and pointer input. Input is serialized, target-verified, and paused on user activity or focus loss.',
        detail: 'Detecting macOS Spaces, virtual display, and privacy permissions.',
      }
    } else {
      this.cachedCapabilities = unsupportedPlatformCapabilities(this.platform)
    }
  }

  get revision(): number {
    return this._revision
  }

  private bump() {
    this._revision++
    this.onChange()
  }

  capabilities(): SessionDesktopCapabilities {
    if (this.platform === 'linux') {
      this.cachedCapabilities = this.linuxLauncher.detect()
    }
    return this.cachedCapabilities
  }

  async refreshCapabilities(): Promise<SessionDesktopCapabilities> {
    if (this.disposed) return this.cachedCapabilities
    const previous = this.cachedCapabilities
    let next: SessionDesktopCapabilities
    if (this.platform === 'linux') {
      next = this.linuxLauncher.detect()
    } else if (this.platform === 'darwin' && this.macosCoordinator) {
      next = await this.macosCoordinator.detectCapabilities()
      if (this.disposed) return this.cachedCapabilities
    } else {
      next = unsupportedPlatformCapabilities(this.platform)
    }
    this.cachedCapabilities = next
    if (JSON.stringify(previous) !== JSON.stringify(next)) {
      this.bump()
    }
    return next
  }

  /**
   * Recover persisted session records after a runtime crash or restart:
   * - Cleans up verified orphaned Linux Xvfb/session processes and stale Xauthority files.
   * - Purges expired sessions and their temporary browser profiles.
   * - Preserves unexpired sessions as recoverable (`state: 'stopped'`, `recoveredFromCrash: true`)
   *   so reconnecting to the thread reuses the same sessionId and per-session browser profile.
   */
  async recoverOnStartup(): Promise<{ recovered: string[]; purged: string[] }> {
    const records = this.persistence.loadAll()
    const recovered: string[] = []
    const purged: string[] = []
    const currentNow = this.now()

    for (const record of records) {
      let orphanCleaned = true
      if (this.platform === 'linux' && record.backend === 'linux-xvfb') {
        const orphan: Partial<LinuxSessionMetadata> = {
          taskId: record.taskId,
          sessionId: record.sessionId,
          display: record.display ?? undefined,
          authority: record.authority,
          runtimeDir: record.runtimeDir,
          xvfbPid: record.xvfbPid,
          sessionPid: record.sessionPid,
        }
        try {
          const result = await this.linuxLauncher.cleanupOrphan(orphan)
          if (result === false) orphanCleaned = false
        } catch {
          orphanCleaned = false
        }
      }

      const expiresAtMs = Date.parse(record.expiresAt)
      const isExpired = !Number.isFinite(expiresAtMs) || expiresAtMs <= currentNow
      if (isExpired && !record.humanTakeover) {
        if (!orphanCleaned) {
          // Keep persisted record until the orphaned Xvfb/session process is confirmed exited.
          continue
        }
        this.persistence.remove(record.taskId)
        await rm(join(this.baseDir, record.sessionId), { recursive: true, force: true }).catch(
          () => {},
        )
        purged.push(record.taskId)
        continue
      }

      const caps = this.capabilities()
      const sessionDir = join(this.baseDir, record.sessionId)
      const humanTakeover = record.humanTakeover === true
      const paused = humanTakeover || record.paused === true
      const pauseReason = humanTakeover ? 'human-takeover' : (record.pauseReason ?? null)
      const restored: ManagedSession = {
        taskId: record.taskId,
        sessionId: record.sessionId,
        browserProfileId: record.browserProfileId,
        browserProfileDir: record.browserProfileDir,
        sessionDir,
        state: 'stopped',
        isolation: caps.isolation,
        backend: caps.backend,
        resolution: record.resolution,
        ...(this.platform === 'darwin'
          ? {
              macos: {
                taskId: record.taskId,
                sessionId: record.sessionId,
                ownedWindows: record.ownedWindows ? [...record.ownedWindows] : [],
                expectedSpaceId: record.expectedSpaceId ?? null,
                paused,
                pauseReason,
                needsObservation: true,
                lastAgentInputAt: 0,
              },
            }
          : {}),
        agentTurns: 0,
        viewerConnected: false,
        humanTakeover,
        needsObservation: true,
        paused,
        pauseReason,
        allocatedAt: record.allocatedAt,
        lastActiveAt: record.lastActiveAt,
        expiresAt: record.expiresAt,
        idleDeadlineMs: expiresAtMs,
        recoveredFromCrash: true,
        detail: humanTakeover
          ? (record.detail ??
            'Human takeover active. Agent desktop actions stay paused until you hand control back.')
          : 'Recovered after runtime restart. Reconnect or run a desktop action to resume this session.',
        fallback: caps.fallback,
      }
      this.sessions.set(record.taskId, restored)
      this.scheduleIdleCleanup(restored)
      recovered.push(record.taskId)
    }

    if (recovered.length || purged.length) {
      this.bump()
    }
    return { recovered, purged }
  }

  private toInfo(taskId: string, session?: ManagedSession): SessionDesktopInfo {
    const caps = this.cachedCapabilities
    if (!session) {
      return {
        taskId,
        sessionId: sessionDesktopId(this.runtimeId, taskId),
        state: caps.available ? 'unallocated' : 'unavailable',
        isolation: caps.isolation,
        backend: caps.backend,
        controlOwner: 'idle',
        viewerConnected: false,
        humanTakeover: false,
        needsObservation: false,
        paused: false,
        pauseReason: null,
        display: null,
        resolution: DEFAULT_RESOLUTION,
        browserProfileId: sessionBrowserProfileId(this.runtimeId, taskId),
        windowManager: caps.linux?.windowManager ?? null,
        ownedWindows: [],
        allocatedAt: null,
        lastActiveAt: null,
        expiresAt: null,
        recoveredFromCrash: false,
        sharedInput: caps.sharedInput,
        detail: caps.detail,
        fallback: caps.fallback,
      }
    }

    const controlOwner: SessionDesktopInfo['controlOwner'] = session.humanTakeover
      ? 'human'
      : session.agentTurns > 0
        ? 'agent'
        : 'idle'

    return {
      taskId: session.taskId,
      sessionId: session.sessionId,
      state: session.paused && session.state === 'running' ? 'paused' : session.state,
      isolation: session.isolation,
      backend: session.backend,
      controlOwner,
      viewerConnected: session.viewerConnected,
      humanTakeover: session.humanTakeover,
      needsObservation: session.needsObservation,
      paused: session.paused,
      pauseReason: session.pauseReason,
      display: session.linux?.display ?? session.macos?.expectedSpaceId ?? null,
      resolution: session.resolution,
      browserProfileId: session.browserProfileId,
      windowManager: session.linux?.windowManager ?? null,
      ownedWindows: session.macos ? [...session.macos.ownedWindows] : [],
      allocatedAt: session.allocatedAt,
      lastActiveAt: session.lastActiveAt,
      expiresAt: session.expiresAt,
      recoveredFromCrash: session.recoveredFromCrash,
      sharedInput: session.isolation !== 'isolated',
      detail: session.detail,
      fallback: session.fallback,
    }
  }

  status(taskId: string): SessionDesktopInfo {
    return this.toInfo(taskId, this.sessions.get(taskId))
  }

  list(): SessionDesktopInfo[] {
    return [...this.sessions.values()].map((session) => this.toInfo(session.taskId, session))
  }

  /**
   * Lazily allocate or reconnect/reuse the virtual desktop for `taskId`.
   * Concurrent calls for the same taskId share one in-flight allocation.
   */
  async ensure(
    taskId: string,
    options: { resolution?: SessionDesktopResolution } = {},
  ): Promise<SessionDesktopInfo> {
    if (this.disposed) throw new HttpError(409, 'Runtime is shutting down.')
    const existing = this.sessions.get(taskId)
    if (existing && existing.state === 'running') {
      // Reuse active session on reconnect!
      this.touch(existing)
      if (existing.macos && this.macosCoordinator) {
        await this.macosCoordinator.refreshOwnedWindows(existing.macos).catch(() => {})
        this.persist(existing)
      }
      this.bump()
      return this.toInfo(taskId, existing)
    }

    const inFlight = this.starting.get(taskId)
    if (inFlight) return inFlight

    const promise = this.allocate(taskId, options, existing).finally(() => {
      if (this.starting.get(taskId) === promise) this.starting.delete(taskId)
    })
    this.starting.set(taskId, promise)
    return promise
  }

  private async allocate(
    taskId: string,
    options: { resolution?: SessionDesktopResolution },
    previous?: ManagedSession,
  ): Promise<SessionDesktopInfo> {
    const caps = await this.refreshCapabilities()
    const sessionId = previous?.sessionId ?? sessionDesktopId(this.runtimeId, taskId)
    const browserProfileId =
      previous?.browserProfileId ?? sessionBrowserProfileId(this.runtimeId, taskId)
    const sessionDir = previous?.sessionDir ?? join(this.baseDir, sessionId)
    const browserProfileDir = previous?.browserProfileDir ?? join(sessionDir, 'browser-profile')
    const resolution = options.resolution ?? previous?.resolution ?? DEFAULT_RESOLUTION

    if (!caps.available) {
      throw new HttpError(
        409,
        [caps.detail, caps.fallback].filter(Boolean).join(' ') ||
          'Virtual desktop is unavailable on this computer.',
      )
    }

    const nowIso = new Date(this.now()).toISOString()
    const session: ManagedSession = previous ?? {
      taskId,
      sessionId,
      browserProfileId,
      browserProfileDir,
      sessionDir,
      state: 'starting',
      isolation: caps.isolation,
      backend: caps.backend,
      resolution,
      agentTurns: 0,
      viewerConnected: false,
      humanTakeover: false,
      needsObservation: false,
      paused: false,
      pauseReason: null,
      allocatedAt: nowIso,
      lastActiveAt: nowIso,
      expiresAt: null,
      idleDeadlineMs: null,
      recoveredFromCrash: false,
      detail: caps.detail,
      fallback: caps.fallback,
    }
    session.state = 'starting'
    session.isolation = caps.isolation
    session.backend = caps.backend
    session.resolution = resolution
    session.detail = caps.detail
    session.fallback = caps.fallback
    this.sessions.set(taskId, session)
    this.bump()

    try {
      if (this.platform === 'linux') {
        const handle = await this.linuxLauncher.start({
          taskId,
          sessionId,
          sessionDir,
          browserProfileDir,
          resolution,
        })
        if (this.disposed || this.sessions.get(taskId) !== session) {
          await handle.stop().catch(() => {})
          throw new HttpError(409, 'Session desktop allocation was cancelled.')
        }
        session.linux = handle
        session.state = 'running'
        session.allocatedAt ??= nowIso
        session.detail = `Private Xvfb display ${handle.display}${handle.windowManager ? ` (${handle.windowManager})` : ''}.`
        this.touch(session)
        this.persist(session)
        this.onActivity(taskId, 'session-desktop-allocated', {
          sessionId,
          backend: 'linux-xvfb',
          display: handle.display,
          recoveredFromCrash: session.recoveredFromCrash,
        })

        // Detect mid-session Xvfb/WM crashes and mark recoverable for the next reconnect.
        void handle.exited.then((reason) => {
          if (this.sessions.get(taskId) !== session || session.linux !== handle) return
          session.linux = undefined
          if (session.state === 'stopped') return
          session.state = 'error'
          session.recoveredFromCrash = true
          session.detail = `Session desktop crashed (${reason}). Reconnect to recover automatically.`
          this.onActivity(taskId, 'session-desktop-crashed', { sessionId, reason })
          this.scheduleIdleCleanup(session)
          this.bump()
        })
      } else if (this.platform === 'darwin' && this.macosCoordinator) {
        const macosState: MacOsSessionState = session.macos ?? {
          taskId,
          sessionId,
          ownedWindows: [],
          expectedSpaceId: null,
          paused: false,
          pauseReason: null,
          needsObservation: false,
          lastAgentInputAt: 0,
        }
        await this.macosCoordinator.refreshOwnedWindows(macosState).catch(() => {})
        session.macos = macosState
        session.state = 'running'
        session.allocatedAt ??= nowIso
        session.detail = caps.detail
        this.touch(session)
        this.persist(session)
        this.onActivity(taskId, 'session-desktop-allocated', {
          sessionId,
          backend: caps.backend,
          ownedWindows: macosState.ownedWindows.length,
        })
      } else {
        throw new HttpError(409, caps.detail ?? 'Per-session desktop is unsupported on this host.')
      }

      this.bump()
      return this.toInfo(taskId, session)
    } catch (error) {
      if (this.sessions.get(taskId) === session) {
        session.state = 'error'
        session.detail = errorMessage(error)
        this.bump()
      }
      throw error
    }
  }

  private touch(session: ManagedSession) {
    const currentNow = this.now()
    session.lastActiveAt = new Date(currentNow).toISOString()
    if (session.agentTurns > 0 || session.viewerConnected || session.humanTakeover) {
      this.clearIdleTimer(session)
      session.idleDeadlineMs = currentNow + this.idleTtlMs
      session.expiresAt = new Date(session.idleDeadlineMs).toISOString()
    } else {
      session.idleDeadlineMs = currentNow + this.idleTtlMs
      session.expiresAt = new Date(session.idleDeadlineMs).toISOString()
      this.scheduleIdleCleanup(session)
    }
  }

  private clearIdleTimer(session: ManagedSession) {
    if (session.idleTimer) {
      clearTimeout(session.idleTimer)
      session.idleTimer = undefined
    }
  }

  private scheduleIdleCleanup(session: ManagedSession) {
    this.clearIdleTimer(session)
    if (
      this.disposed ||
      session.agentTurns > 0 ||
      session.viewerConnected ||
      session.humanTakeover
    ) {
      return
    }
    const deadline = session.idleDeadlineMs ?? this.now() + this.idleTtlMs
    session.idleDeadlineMs = deadline
    session.expiresAt = new Date(deadline).toISOString()
    const delayMs = Math.max(0, deadline - this.now())
    session.idleTimer = setTimeout(() => {
      session.idleTimer = undefined
      void this.release(session.taskId, { removeProfile: true, reason: 'expired' }).catch(() => {})
    }, delayMs)
    session.idleTimer.unref?.()
  }

  private persist(session: ManagedSession) {
    const currentNow = this.now()
    this.persistence.save({
      taskId: session.taskId,
      sessionId: session.sessionId,
      browserProfileId: session.browserProfileId,
      browserProfileDir: session.browserProfileDir,
      backend: session.backend,
      resolution: session.resolution,
      display: session.linux?.display ?? null,
      authority: session.linux?.authority,
      runtimeDir: session.linux?.runtimeDir,
      xvfbPid: session.linux?.xvfbPid,
      sessionPid: session.linux?.sessionPid,
      ownedWindows: session.macos?.ownedWindows,
      expectedSpaceId: session.macos?.expectedSpaceId ?? null,
      humanTakeover: session.humanTakeover,
      paused: session.paused,
      pauseReason: session.pauseReason,
      detail: session.detail,
      allocatedAt: session.allocatedAt ?? new Date(currentNow).toISOString(),
      lastActiveAt: session.lastActiveAt ?? new Date(currentNow).toISOString(),
      expiresAt: session.expiresAt ?? new Date(currentNow + this.idleTtlMs).toISOString(),
    })
  }

  /**
   * Environment overrides for processes (terminals, browsers, Cua) that belong to `taskId`.
   * Returns undefined when no isolated Linux session desktop is running for `taskId` (lazy!).
   */
  launchEnvForTask(taskId: string): Record<string, string> | undefined {
    const session = this.sessions.get(taskId)
    if (!session?.linux || session.state !== 'running') return undefined
    return session.linux.launchEnv()
  }

  /**
   * Browser profile routing for `taskId` when it has an allocated session desktop.
   * Ensures each session gets its own isolated Chromium user-data-dir and (on Linux) display env.
   */
  browserProfileForTask(taskId: string):
    | {
        profileId: string
        profileDir: string
        env?: Record<string, string>
        headed: boolean
      }
    | undefined {
    const session = this.sessions.get(taskId)
    if (!session || (session.state !== 'running' && session.state !== 'paused')) return undefined
    return {
      profileId: session.browserProfileId,
      profileDir: session.browserProfileDir,
      env: session.linux?.launchEnv(),
      headed: Boolean(session.linux),
    }
  }

  /**
   * Acquire an agent turn lease on `taskId`'s session desktop (lazily allocating it).
   * Keeps the desktop from expiring while the turn runs.
   */
  async acquireAgentTurn(taskId: string): Promise<{
    info: SessionDesktopInfo
    env: Record<string, string>
    release: () => void
  }> {
    await this.ensure(taskId)
    const session = this.sessions.get(taskId)
    if (!session) throw new HttpError(409, 'Session desktop became unavailable.')
    session.agentTurns++
    this.clearIdleTimer(session)
    this.touch(session)
    this.persist(session)
    this.bump()

    let released = false
    return {
      info: this.toInfo(taskId, session),
      env: session.linux?.launchEnv() ?? {
        DOVO_SESSION_DESKTOP_ID: session.sessionId,
        DOVO_SESSION_BROWSER_PROFILE_DIR: session.browserProfileDir,
      },
      release: () => {
        if (released) return
        released = true
        session.agentTurns = Math.max(0, session.agentTurns - 1)
        this.touch(session)
        this.persist(session)
        this.bump()
      },
    }
  }

  /** Register a macOS window owned by `taskId` so input guards can verify & reuse it. */
  registerOwnedWindow(
    taskId: string,
    window: Omit<SessionDesktopWindow, 'ownedBySession'>,
  ): SessionDesktopInfo {
    const session = this.sessions.get(taskId)
    if (!session) throw new HttpError(409, 'Allocate this thread desktop first.')
    if (session.macos && this.macosCoordinator) {
      this.macosCoordinator.registerOwnedWindow(session.macos, window)
      this.persist(session)
      this.bump()
    }
    return this.toInfo(taskId, session)
  }

  /**
   * Acquire a guarded agent desktop operation lock for `taskId`.
   * On macOS, holds the host HID serialization lock until the returned `release()` is called
   * (so out-of-process MCP proxy driver calls stay serialized end-to-end).
   */
  async acquireGuardedAgentOperation(
    taskId: string,
    operation: 'observe' | 'input',
    expectedTarget?: { pid?: number; windowId?: number; app?: string },
  ): Promise<
    | { ok: true; release: () => void }
    | { ok: false; pauseReason?: SessionDesktopPauseReason; reason: string }
  > {
    const session = this.sessions.get(taskId)
    if (!session || session.state !== 'running') {
      return { ok: false, reason: 'Session desktop is not running.' }
    }
    if (session.humanTakeover) {
      return {
        ok: false,
        pauseReason: 'human-takeover',
        reason:
          'A person has taken control of this thread desktop. Wait until they hand control back, then observe again.',
      }
    }
    if (session.paused) {
      return {
        ok: false,
        pauseReason: session.pauseReason ?? 'manual',
        reason:
          session.detail ??
          `This thread desktop is paused (${session.pauseReason ?? 'manual'}). Resume explicitly and observe again.`,
      }
    }
    if (operation === 'input' && session.needsObservation) {
      return {
        ok: false,
        reason:
          'Observe this thread desktop again after human takeover or pause before sending input.',
      }
    }

    if (operation === 'input' && session.macos && this.macosCoordinator) {
      const acquired = await this.macosCoordinator.acquireSerializedInputLock(
        session.macos,
        expectedTarget,
      )
      if (!acquired.ok) {
        session.paused = true
        session.pauseReason = acquired.guard.pauseReason ?? 'focus-loss'
        session.needsObservation = true
        session.detail = acquired.guard.detail ?? 'macOS input blocked to protect user focus.'
        this.onActivity(taskId, 'session-desktop-input-blocked', {
          sessionId: session.sessionId,
          pauseReason: session.pauseReason,
          detail: session.detail,
        })
        this.persist(session)
        this.bump()
        return {
          ok: false,
          pauseReason: session.pauseReason,
          reason: session.detail,
        }
      }
      return {
        ok: true,
        release: () => {
          acquired.release()
          this.touch(session)
        },
      }
    }

    return {
      ok: true,
      release: () => {
        if (operation === 'observe' && session.needsObservation) {
          session.needsObservation = false
          if (session.macos) session.macos.needsObservation = false
          this.bump()
        }
        this.touch(session)
      },
    }
  }

  /**
   * Gate an agent observe/input operation on `taskId`'s session desktop.
   * On macOS, serializes input, checks user activity, active Space, permissions, and owned window focus.
   * On all platforms, blocks agent input during human takeover, pause, or missing re-observation.
   */
  async runGuardedAgentOperation<T>(
    taskId: string,
    operation: 'observe' | 'input',
    action: () => Promise<T>,
    expectedTarget?: { pid?: number; windowId?: number; app?: string },
  ): Promise<
    { ok: true; value: T } | { ok: false; pauseReason?: SessionDesktopPauseReason; reason: string }
  > {
    const acquired = await this.acquireGuardedAgentOperation(taskId, operation, expectedTarget)
    if (!acquired.ok) return acquired
    try {
      const value = await action()
      return { ok: true, value }
    } finally {
      acquired.release()
    }
  }

  /** Explicit human takeover (pauses agent control and requires fresh observation on handback). */
  async takeover(taskId: string, reason?: string): Promise<SessionDesktopInfo> {
    await this.ensure(taskId)
    const session = this.sessions.get(taskId)!
    session.humanTakeover = true
    session.paused = true
    session.pauseReason = 'human-takeover'
    session.needsObservation = true
    if (session.macos) {
      session.macos.paused = true
      session.macos.pauseReason = 'human-takeover'
      session.macos.needsObservation = true
    }
    session.detail = reason?.trim()
      ? `Human takeover active: ${reason.trim()}`
      : 'Human takeover active. Agent desktop actions are paused until you hand control back.'
    this.clearIdleTimer(session)
    this.persist(session)
    this.onActivity(taskId, 'session-desktop-takeover', {
      sessionId: session.sessionId,
      reason: reason?.trim() || null,
    })
    this.bump()
    return this.toInfo(taskId, session)
  }

  /** Reversible handback from human takeover back to idle/agent-eligible state. */
  handback(taskId: string): SessionDesktopInfo {
    const session = this.sessions.get(taskId)
    if (!session) return this.status(taskId)
    session.humanTakeover = false
    if (session.pauseReason === 'human-takeover') {
      session.paused = false
      session.pauseReason = null
    }
    session.needsObservation = true
    if (session.macos) {
      if (session.macos.pauseReason === 'human-takeover') {
        session.macos.paused = false
        session.macos.pauseReason = null
      }
      session.macos.needsObservation = true
    }
    session.detail = session.linux
      ? `Private Xvfb display ${session.linux.display}. Control returned; agent must observe again before input.`
      : 'Control returned; agent must observe again before input.'
    this.touch(session)
    this.persist(session)
    this.onActivity(taskId, 'session-desktop-handback', { sessionId: session.sessionId })
    this.bump()
    return this.toInfo(taskId, session)
  }

  pause(taskId: string, reason: SessionDesktopPauseReason = 'manual', detail?: string) {
    const session = this.sessions.get(taskId)
    if (!session) return this.status(taskId)
    session.paused = true
    session.pauseReason = reason
    session.needsObservation = true
    if (session.macos) {
      session.macos.paused = true
      session.macos.pauseReason = reason
      session.macos.needsObservation = true
    }
    if (detail) session.detail = detail
    this.persist(session)
    this.bump()
    return this.toInfo(taskId, session)
  }

  resume(taskId: string): SessionDesktopInfo {
    const session = this.sessions.get(taskId)
    if (!session) return this.status(taskId)
    session.humanTakeover = false
    session.paused = false
    session.pauseReason = null
    session.needsObservation = true
    if (session.macos) {
      session.macos.paused = false
      session.macos.pauseReason = null
      session.macos.needsObservation = true
    }
    session.detail = session.linux
      ? `Private Xvfb display ${session.linux.display}. Resumed; agent must observe again before input.`
      : 'Resumed; agent must observe again before input.'
    this.touch(session)
    this.persist(session)
    this.bump()
    return this.toInfo(taskId, session)
  }

  extend(taskId: string, extraMinutes = 15): SessionDesktopInfo {
    const session = this.sessions.get(taskId)
    if (!session || session.state === 'unallocated' || session.state === 'unavailable') {
      throw new HttpError(409, 'Start this thread desktop before extending its idle timeout.')
    }
    const base = Math.max(this.now(), session.idleDeadlineMs ?? this.now())
    const maxDeadline = this.now() + 24 * 60 * 60_000
    session.idleDeadlineMs = Math.min(maxDeadline, base + extraMinutes * 60_000)
    session.expiresAt = new Date(session.idleDeadlineMs).toISOString()
    this.scheduleIdleCleanup(session)
    this.persist(session)
    this.bump()
    return this.toInfo(taskId, session)
  }

  /**
   * Connect a human viewer (via RemoteDesktop `start-session`) to `taskId`'s virtual desktop.
   * Starts in view-only mode; toggling control calls explicit takeover/handback.
   */
  async connectViewer(
    taskId: string,
    openDriver: (env: Record<string, string>) => Promise<DesktopDriver>,
    options?: { explicitHandback?: boolean },
  ): Promise<DesktopDriver> {
    const explicitHandback = options?.explicitHandback ?? true
    await this.ensure(taskId)
    const session = this.sessions.get(taskId)
    if (!session || session.state !== 'running') {
      throw new HttpError(409, 'Session desktop is unavailable.')
    }
    if (session.viewerConnected) {
      throw new HttpError(409, 'Another viewer is already watching this thread desktop.')
    }
    session.viewerConnected = true
    this.clearIdleTimer(session)
    this.bump()

    const env = session.linux?.launchEnv() ?? {
      DOVO_SESSION_DESKTOP_ID: session.sessionId,
      DOVO_SESSION_BROWSER_PROFILE_DIR: session.browserProfileDir,
    }
    try {
      const driver = await openDriver(env)
      return {
        ...driver,
        setHumanControl: (enabled: boolean) => {
          driver.setHumanControl?.(enabled)
          if (enabled) {
            session.humanTakeover = true
            session.paused = true
            session.pauseReason = 'human-takeover'
            session.needsObservation = true
            if (session.macos) {
              session.macos.paused = true
              session.macos.pauseReason = 'human-takeover'
              session.macos.needsObservation = true
            }
            session.detail =
              'Human takeover active. Agent desktop actions are paused until you hand control back.'
            this.persist(session)
            this.onActivity(taskId, 'session-desktop-takeover', {
              sessionId: session.sessionId,
              source: 'viewer',
            })
            this.bump()
          } else {
            this.handback(taskId)
          }
        },
        close: async () => {
          try {
            await driver.close()
          } finally {
            session.viewerConnected = false
            if (session.humanTakeover && !explicitHandback) {
              // Legacy fallback for older clients that cannot trigger explicit hand-back.
              this.handback(taskId)
            } else {
              // Keep human takeover active across viewer disconnect until explicit hand-back
              // from any authorized paired device.
              this.touch(session)
              this.persist(session)
              this.bump()
            }
          }
        },
      }
    } catch (error) {
      session.viewerConnected = false
      this.touch(session)
      this.bump()
      throw error
    }
  }

  /** Clean up a thread's session desktop (processes, Xauthority, timers, and optionally profile dir). */
  async release(
    taskId: string,
    options: { removeProfile?: boolean; reason?: string } = {},
  ): Promise<void> {
    const session = this.sessions.get(taskId)
    if (!session) {
      this.persistence.remove(taskId)
      return
    }
    this.clearIdleTimer(session)
    this.sessions.delete(taskId)
    session.state = 'stopped'
    const linux = session.linux
    session.linux = undefined
    if (linux) {
      await linux.stop().catch(() => {})
    }
    this.persistence.remove(taskId)
    if (options.removeProfile) {
      await rm(session.sessionDir, { recursive: true, force: true }).catch(() => {})
    }
    this.onActivity(taskId, 'session-desktop-released', {
      sessionId: session.sessionId,
      reason: options.reason ?? 'manual',
      removeProfile: Boolean(options.removeProfile),
    })
    this.bump()
  }

  /** Clean up everything owned by a deleted or settled thread. */
  async cleanupTask(taskId: string, reason = 'thread-cleanup'): Promise<void> {
    await this.release(taskId, { removeProfile: true, reason })
  }

  async dispose(): Promise<void> {
    this.disposed = true
    const taskIds = [...this.sessions.keys()]
    await Promise.all(
      taskIds.map((taskId) => {
        const session = this.sessions.get(taskId)
        if (!session) return Promise.resolve()
        this.clearIdleTimer(session)
        const linux = session.linux
        session.linux = undefined
        return linux ? linux.stop().catch(() => {}) : Promise.resolve()
      }),
    )
    this.sessions.clear()
  }
}
