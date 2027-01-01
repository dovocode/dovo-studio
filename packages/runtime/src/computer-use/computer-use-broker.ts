import type { Commands } from '../storage/commands.js'
import { BotDesktops } from './bot-desktop-sessions.js'
import type { SessionDesktopManager } from './session-desktops.js'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type {
  BotDesktopApps,
  CommandSettings,
  ComputerUseTaskStatus,
  CuaComputerUseStatus,
  CuaDisplaySleepStatus,
  CuaPrivateDesktopStatus,
  CuaLockedUseStatus,
  DesktopLockSummary,
  DesktopReadiness,
  DesktopReadinessTarget,
  LockedUseChallenge,
} from '@dovo/protocol'

export type ReadinessProbe = (target: DesktopReadinessTarget) => Promise<DesktopReadiness>
export interface DisplaySleepGuardAdapter {
  status(): CuaDisplaySleepStatus
  acquire(turnId: string): Promise<() => void | Promise<void>>
}
export interface PrivateDesktopAdapter {
  status(): CuaPrivateDesktopStatus
  ensureStarted(): Promise<CuaPrivateDesktopStatus>
  launchEnv(): Record<string, string> | null
}
export interface LockedUseProviderAdapter {
  status(): Promise<CuaLockedUseStatus>
  snapshot(): CuaLockedUseStatus
  listPendingChallenges(): LockedUseChallenge[]
  isGrantActive(owner?: { turnId?: string; scope?: LockedUseChallenge['scope'] }): boolean
  createChallenge(
    input: Pick<LockedUseChallenge, 'taskId' | 'turnId' | 'scope' | 'purpose'>,
  ): Promise<LockedUseChallenge>
  endTurn(turnId: string, reason?: string): Promise<void>
}
export type TurnOwner = { taskId: string; turnId: string; source: string; connectionId?: string }
type Request = TurnOwner & { operation: LockedUseChallenge['scope']; purpose?: string }
type Acquisition =
  | { kind: 'allowed'; lease: { valid(): boolean } }
  | { kind: 'locked'; recovery: 'device-signed'; challenge: LockedUseChallenge }
  | { kind: 'locked'; recovery: 'remote-desktop' | 'local-unlock'; challenge?: never }
  | { kind: 'unavailable'; reason: string }
type Turn = {
  owner: TurnOwner
  status?: ComputerUseTaskStatus
  release?: () => void | Promise<void>
  releaseOperationGuard?: () => void
  operationGuardTimer?: ReturnType<typeof setTimeout>
  sessionDesktopRelease?: () => void
  sessionDesktopIsolated?: boolean
  target?: DesktopReadinessTarget
}
type Options = {
  settings(): Pick<
    CommandSettings,
    'cuaPreventDisplaySleep' | 'cuaPrivateDesktop' | 'cuaLockedUseEnabled'
  >
  readiness: ReadinessProbe
  displaySleep: DisplaySleepGuardAdapter
  privateDesktop: PrivateDesktopAdapter
  sessionDesktops?: SessionDesktopManager
  lockedUseProvider: LockedUseProviderAdapter
  recovery(): CuaComputerUseStatus['recovery']
  onReleaseAgentViewer(taskId: string): Promise<unknown>
  changed(): void
  botResolution?: ConstructorParameters<typeof BotDesktops>[1]
  rememberImage?: ConstructorParameters<typeof BotDesktops>[2]
  botDesktopApps?: (botId: string) => BotDesktopApps | undefined
  humanViewerActive?(): boolean
  proxyUrl: string | (() => string)
}
// Tasks owns the private turn runner. Both services and the runner share this Commands instance.
const turnBrokers = new WeakMap<Commands, ComputerUseBroker>()
export function bindTurnBroker(commands: Commands, broker: ComputerUseBroker) {
  turnBrokers.set(commands, broker)
}
export function turnBroker(commands: Commands) {
  return turnBrokers.get(commands)
}
export function computerUseBroker(context: object) {
  return (context as { computerUseBroker?: ComputerUseBroker }).computerUseBroker
}

export class ComputerUseBroker {
  readonly botDesktops: BotDesktops
  private turns = new Map<string, Turn>()
  private tokens = new Map<string, Turn>()
  private queue = Promise.resolve()
  private disposed = false
  private cachedReadiness: { readiness: DesktopReadiness; checkedAt: number } | null = null
  private summaryRefresh: Promise<void> | null = null
  constructor(private options: Options) {
    this.botDesktops = new BotDesktops(
      options.botDesktopApps ?? (() => undefined),
      options.botResolution,
      options.rememberImage,
    )
  }
  registerTurn(owner: TurnOwner) {
    if (this.disposed || this.turns.has(owner.turnId))
      throw new Error('Computer use turn unavailable')
    this.turns.set(owner.turnId, { owner })
  }
  private find(owner: TurnOwner) {
    const turn = this.turns.get(owner.turnId)
    return turn?.owner.taskId === owner.taskId ? turn : undefined
  }
  mintTurnToken(owner: TurnOwner) {
    const turn = this.find(owner)
    if (!turn) throw new Error('Computer use turn ended')
    const token = randomUUID()
    this.tokens.set(token, turn)
    return token
  }
  verifyAndConsumeTurnToken(token: string) {
    const turn = this.tokens.get(token)
    this.tokens.delete(token)
    return turn?.owner
  }
  private loopbackUrl() {
    const endpoint = this.options.proxyUrl
    const url = new URL(typeof endpoint === 'string' ? endpoint : endpoint())
    if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error('Expected loopback broker URL')
    return url
  }
  botDesktopUrl() {
    return new URL('/api/commands/cua/bot', this.loopbackUrl()).href
  }
  async proxyConfig(owner: TurnOwner) {
    const turn = this.find(owner)
    if (!turn) throw new Error('Computer use turn ended')
    const url = this.loopbackUrl()
    const sessionDesktops = this.options.sessionDesktops
    if (sessionDesktops && sessionDesktops.capabilities().available) {
      const lease = await sessionDesktops.acquireAgentTurn(owner.taskId)
      turn.sessionDesktopRelease?.()
      turn.sessionDesktopRelease = lease.release
      turn.sessionDesktopIsolated = lease.info.isolation === 'isolated'
      turn.target = turn.sessionDesktopIsolated ? 'private-desktop' : 'physical'
      return { url: url.href, token: this.mintTurnToken(owner), env: lease.env }
    }
    const requested = process.platform === 'linux' && this.options.settings().cuaPrivateDesktop
    if (requested) await this.options.privateDesktop.ensureStarted()
    const env = requested ? this.options.privateDesktop.launchEnv() : {}
    turn.target = this.target()
    if (!env || (turn.target === 'private-desktop') !== requested)
      throw new Error('Private desktop unavailable. Check Xvfb settings.')
    return { url: url.href, token: this.mintTurnToken(owner), env }
  }
  private target(): DesktopReadinessTarget {
    return process.platform === 'linux' &&
      this.options.settings().cuaPrivateDesktop &&
      this.options.privateDesktop.status().running
      ? 'private-desktop'
      : 'physical'
  }
  async inspect(target = this.target()): Promise<CuaComputerUseStatus> {
    const [readiness, lockedUse] = await Promise.all([
      this.options.readiness(target),
      this.options.lockedUseProvider.status(),
    ])
    if (target === 'physical') {
      this.cachedReadiness = { readiness: { ...readiness, target }, checkedAt: Date.now() }
    }
    return {
      readiness: { ...readiness, target },
      displaySleep: this.options.displaySleep.status(),
      privateDesktop: this.options.privateDesktop.status(),
      lockedUse,
      recovery: this.options.recovery(),
    }
  }
  lockSummary(): DesktopLockSummary {
    const lockedUse = this.options.lockedUseProvider.snapshot()
    const recovery = this.options.recovery()
    const cached = this.cachedReadiness
    return {
      platform: cached?.readiness.platform ?? process.platform,
      state: cached?.readiness.state ?? 'unknown',
      remoteUnlockSupported: recovery.remoteUnlockSupported,
      remoteDesktopEnabled: recovery.remoteDesktopEnabled,
      lockedUseEnabled: lockedUse.enabled,
      lockedUseState: lockedUse.state,
      lockedUseGrantState: lockedUse.grant.state,
      enrolledDeviceIds: lockedUse.enrolledDevices.map((device) => device.deviceId),
      checkedAt: cached?.checkedAt ?? 0,
    }
  }
  refreshSummaryIfStale(maxAgeMs = 15_000): void {
    if (this.disposed || this.summaryRefresh || process.env.VITEST) return
    if (process.platform !== 'darwin' && !this.isLockedUseActive()) return
    const now = Date.now()
    if (this.cachedReadiness && now - this.cachedReadiness.checkedAt < maxAgeMs) return
    const before = this.lockSummary()
    this.summaryRefresh = this.inspect('physical')
      .then(() => {
        if (this.disposed) return
        const after = this.lockSummary()
        if (
          before.state !== after.state ||
          before.lockedUseState !== after.lockedUseState ||
          before.lockedUseGrantState !== after.lockedUseGrantState ||
          before.lockedUseEnabled !== after.lockedUseEnabled ||
          before.remoteDesktopEnabled !== after.remoteDesktopEnabled ||
          before.enrolledDeviceIds.join(',') !== after.enrolledDeviceIds.join(',')
        ) {
          this.options.changed()
        }
      })
      .catch(() => {})
      .finally(() => {
        this.summaryRefresh = null
      })
  }
  async createManualChallenge(input: {
    purpose?: string
    scope?: LockedUseChallenge['scope']
    taskId?: string
  }): Promise<LockedUseChallenge> {
    const taskId = input.taskId?.trim() || 'manual-unlock'
    const turnId = `manual:${randomUUID()}`
    const challenge = await this.options.lockedUseProvider.createChallenge({
      taskId,
      turnId,
      scope: input.scope ?? 'input',
      purpose: (input.purpose?.trim() || 'Manual remote unlock').slice(0, 300),
    })
    this.cachedReadiness = {
      readiness: { platform: process.platform, state: 'locked', target: 'physical' },
      checkedAt: Date.now(),
    }
    this.options.changed()
    return challenge
  }
  isLockedUseActive() {
    const provider = this.options.lockedUseProvider
    const grant = provider.snapshot().grant
    return (
      provider.isGrantActive() ||
      grant.state === 'preparing' ||
      grant.state === 'active' ||
      grant.state === 'relocking'
    )
  }
  async isLockedForRemoteDesktop() {
    return (
      this.isLockedUseActive() ||
      (await this.options.readiness('physical')).state !== 'ready' ||
      this.isLockedUseActive()
    )
  }
  listTaskStatuses() {
    const pending = this.listPendingChallenges()
    return Array.from(this.turns.values()).flatMap(({ owner, status }) => {
      if (!status) return []
      if (
        !status.pendingChallenge ||
        pending.some((c) => c.challengeId === status.pendingChallenge?.challengeId)
      )
        return [status]
      const { pendingChallenge: _pendingChallenge, ...rest } = status
      const provider = this.options.lockedUseProvider
      const grant = provider.snapshot().grant
      const state: ComputerUseTaskStatus['state'] = provider.isGrantActive({ turnId: owner.turnId })
        ? 'active'
        : grant.state === 'preparing' && grant.taskId === owner.taskId
          ? 'waiting_for_approval'
          : 'revoked'
      return [{ ...rest, state }]
    })
  }
  listPendingChallenges() {
    return this.options.lockedUseProvider
      .listPendingChallenges()
      .filter(
        (c) =>
          c.turnId.startsWith('manual:') || this.turns.get(c.turnId)?.owner.taskId === c.taskId,
      )
  }
  private async update(turn: Turn, value: Omit<ComputerUseTaskStatus, 'taskId' | 'updatedAt'>) {
    if (value.state !== 'active') await this.drop(turn)
    turn.status = { taskId: turn.owner.taskId, updatedAt: Date.now(), ...value }
    this.options.changed()
  }
  private drop(turn: Turn) {
    const release = turn.release
    turn.release = undefined
    return release?.()
  }
  private releaseOperationGuard(turn: Turn) {
    if (turn.operationGuardTimer) {
      clearTimeout(turn.operationGuardTimer)
      turn.operationGuardTimer = undefined
    }
    const release = turn.releaseOperationGuard
    turn.releaseOperationGuard = undefined
    release?.()
  }
  completeOperation(turnId: string) {
    const turn = this.turns.get(turnId)
    if (!turn) return
    this.releaseOperationGuard(turn)
  }
  async releaseTurn(turnId: string, reason: string) {
    const turn = this.turns.get(turnId)
    if (!turn) return
    this.turns.delete(turnId)
    this.releaseOperationGuard(turn)
    turn.sessionDesktopRelease?.()
    turn.sessionDesktopRelease = undefined
    for (const [key, value] of this.tokens) if (value === turn) this.tokens.delete(key)
    this.options.changed()
    await Promise.all([
      turn.status ? this.options.onReleaseAgentViewer(turn.owner.taskId) : undefined,
      this.drop(turn),
      turn.status ? this.options.lockedUseProvider.endTurn(turnId, reason) : undefined,
    ])
  }
  async disconnect(connectionId: string) {
    await Promise.all(
      Array.from(this.turns.values())
        .filter((t) => t.owner.connectionId === connectionId)
        .map((t) => this.releaseTurn(t.owner.turnId, 'disconnect')),
    )
  }
  lockedTurns() {
    return [...this.turns.values()]
      .filter(
        (turn) =>
          turn.target === 'private-desktop' ||
          turn.status?.pendingChallenge ||
          this.options.lockedUseProvider.isGrantActive({ turnId: turn.owner.turnId }),
      )
      .map((turn) => turn.owner)
  }
  async revokeAll(reason: string) {
    await Promise.all(Array.from(this.turns.keys(), (id) => this.releaseTurn(id, reason)))
  }
  async dispose() {
    this.disposed = true
    await Promise.all([this.revokeAll('shutdown'), this.botDesktops.dispose()])
  }
  acquire(request: Request) {
    return this.enqueue(request, false)
  }
  handleDriverLockedError(request: TurnOwner & Partial<Request>) {
    return this.enqueue({ ...request, operation: request.operation ?? 'observe' }, true)
  }
  private enqueue(request: Request, locked: boolean) {
    const result = this.queue.then(() => this.gate(request, locked))
    this.queue = result.then(
      () => {},
      () => {},
    )
    return result
  }
  private async gate(request: Request, locked: boolean): Promise<Acquisition> {
    const turn = this.find(request)
    const unavailable = async (reason: string) => {
      if (turn && this.find(request) === turn)
        await this.update(turn, { state: 'unavailable', detail: reason })
      return { kind: 'unavailable' as const, reason }
    }
    if (!turn) return unavailable('Turn ended')
    const sessionDesktops = this.options.sessionDesktops
    if (sessionDesktops && turn.sessionDesktopRelease) {
      this.releaseOperationGuard(turn)
      const guarded = await sessionDesktops.acquireGuardedAgentOperation(
        request.taskId,
        request.operation,
      )
      if (!guarded.ok) {
        if (guarded.pauseReason === 'human-takeover') {
          await this.update(turn, { state: 'waiting_for_control', detail: guarded.reason })
          return { kind: 'unavailable' as const, reason: guarded.reason }
        }
        return unavailable(guarded.reason)
      }
      turn.releaseOperationGuard = guarded.release
      turn.operationGuardTimer = setTimeout(() => {
        if (turn.releaseOperationGuard === guarded.release) {
          this.releaseOperationGuard(turn)
        }
      }, 60_000)
      turn.operationGuardTimer.unref?.()
      if (turn.sessionDesktopIsolated) {
        await this.update(turn, { state: 'active' })
        const status = turn.status
        return {
          kind: 'allowed' as const,
          lease: {
            valid: () => {
              const st = sessionDesktops.status(request.taskId)
              return (
                this.find(request) === turn &&
                turn.status === status &&
                st.state === 'running' &&
                !st.paused &&
                !st.humanTakeover
              )
            },
          },
        }
      }
    }
    const physical = request.source === 'desktop_cua'
    const target = physical ? 'physical' : this.target()
    if (!physical && turn.target && target !== turn.target)
      return unavailable('Desktop changed. Start a new turn.')
    const { readiness, lockedUse, recovery } = await this.inspect(target)
    if (this.find(request) !== turn) return unavailable('Turn ended')
    const provider = this.options.lockedUseProvider
    const settings = this.options.settings()
    const grant = lockedUse.grant
    const signed =
      lockedUse.enabled &&
      settings.cuaLockedUseEnabled &&
      readiness.platform === 'darwin' &&
      lockedUse.state === 'ready' &&
      lockedUse.enrolledDevices.length > 0
    const scope = { turnId: request.turnId, scope: request.operation }
    const active =
      grant.state === 'active' &&
      signed &&
      grant.taskId === request.taskId &&
      provider.isGrantActive(scope)
    if (locked && active) {
      await this.drop(turn)
      await provider.endTurn(request.turnId)
      if (provider.isGrantActive(scope)) return unavailable('Waiting for the desktop to relock')
      return this.gate(request, true)
    }
    if (!locked && readiness.state !== 'ready' && readiness.state !== 'locked')
      return unavailable(readiness.state)
    if (
      grant.state === 'active' ||
      provider.isGrantActive() ||
      grant.state === 'preparing' ||
      grant.state === 'relocking'
    ) {
      if (active && physical)
        return unavailable(
          'An approved locked session is active. Use dovo_cua for this turn. Remote Desktop remains locked.',
        )
      if (!active || locked) return unavailable('Locked computer use is reserved or relocking')
    }
    if (readiness.state === 'ready' && !locked && turn.status?.pendingChallenge && !active)
      await provider.endTurn(request.turnId)
    if (locked || (readiness.state === 'locked' && !active)) {
      await this.drop(turn)
      await this.options.onReleaseAgentViewer(request.taskId)
      if (this.find(request) !== turn) return unavailable('Turn ended')
      if (signed) {
        let challenge = this.listPendingChallenges().find(
          (c) => c.turnId === request.turnId && c.scope === request.operation,
        )
        if (!challenge) {
          challenge = await provider.createChallenge({
            taskId: request.taskId,
            turnId: request.turnId,
            scope: request.operation,
            purpose: (request.purpose ?? request.source).slice(0, 300),
          })
          if (this.find(request) !== turn) {
            await provider.endTurn(request.turnId)
            return unavailable('Turn ended')
          }
        }
        await this.update(turn, {
          state: 'waiting_for_approval',
          recovery: 'device-signed',
          pendingChallenge: challenge,
        })
        return { kind: 'locked' as const, recovery: 'device-signed' as const, challenge }
      }
      const method = recovery.remoteUnlockSupported
        ? ('remote-desktop' as const)
        : ('local-unlock' as const)
      await this.update(turn, { state: 'waiting_for_unlock', recovery: method })
      return { kind: 'locked' as const, recovery: method }
    }
    if (!active && target === 'physical' && this.options.humanViewerActive?.()) {
      await this.update(turn, { state: 'waiting_for_control' })
      return {
        kind: 'unavailable' as const,
        reason: 'Ask the viewer to return control to the agent.',
      }
    }
    if (!settings.cuaPreventDisplaySleep) await this.drop(turn)
    else if (!turn.release) {
      const release = await this.options.displaySleep.acquire(request.turnId)
      if (this.find(request) !== turn) {
        await release()
        return unavailable('Turn ended')
      }
      turn.release = release
    }
    if (this.find(request) !== turn) return unavailable('Turn ended')
    if (!active && this.isLockedUseActive())
      return unavailable('Locked use started during acquisition')
    if (active && provider.snapshot().grant.state !== 'active')
      return unavailable('Locked use ended')
    await this.update(turn, { state: 'active' })
    const status = turn.status
    const grantValid = () => {
      const current = provider.snapshot().grant
      return active
        ? current.state === 'active' &&
            current.grantId === grant.grantId &&
            provider.isGrantActive(scope) &&
            current.taskId === request.taskId &&
            Date.parse(current.expiresAt) > Date.now() &&
            this.options.settings().cuaLockedUseEnabled
        : !this.isLockedUseActive()
    }
    return {
      kind: 'allowed' as const,
      lease: {
        valid: () => this.find(request) === turn && turn.status === status && grantValid(),
      },
    }
  }
  async waitForReady({
    taskId,
    timeoutMs,
    signal,
    check,
  }: {
    taskId: string
    timeoutMs: number
    signal?: AbortSignal
    check?: () => void
  }) {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      signal?.throwIfAborted()
      check?.()
      const computerUse = await this.inspect()
      signal?.throwIfAborted()
      const status = this.listTaskStatuses().find((t) => t.taskId === taskId)
      const grant = computerUse.lockedUse.grant
      const active =
        grant.state === 'active' &&
        grant.taskId === taskId &&
        Array.from(this.turns.values()).some(
          (t) =>
            t.owner.taskId === taskId &&
            this.options.lockedUseProvider.isGrantActive({ turnId: t.owner.turnId }),
        ) &&
        Date.parse(grant.expiresAt) > Date.now()
      const result = {
        ...computerUse.readiness,
        computerUse,
        recovery:
          status?.recovery ??
          (computerUse.readiness.state === 'locked'
            ? computerUse.recovery.remoteUnlockSupported
              ? 'remote-desktop'
              : 'local-unlock'
            : undefined),
        grantActive: active,
      }
      const left = deadline - Date.now()
      if (
        result.state === 'unknown' ||
        result.state === 'no_graphical_session' ||
        active ||
        left <= 0
      )
        return result
      if (
        result.state === 'ready' &&
        !this.isLockedUseActive() &&
        !this.options.humanViewerActive?.()
      )
        return result
      await delay(Math.min(left, 500), undefined, { signal })
    }
  }
}

// Mount only on a loopback POST route. Each successful exchange rotates the bearer.
export async function brokerExchange(broker: ComputerUseBroker, token: string, body: unknown) {
  if (!body || typeof body !== 'object' || !('action' in body))
    throw new Error('Invalid broker request')
  const { action } = body
  if (action !== 'release' && action !== 'acquire' && action !== 'locked' && action !== 'complete')
    throw new Error('Invalid broker action')
  const owner = broker.verifyAndConsumeTurnToken(token)
  if (!owner) throw new Error('Invalid turn token')
  if (action === 'release') {
    await broker.releaseTurn(owner.turnId, 'proxy closed')
    return { kind: 'released' }
  }
  if (action === 'complete') {
    broker.completeOperation(owner.turnId)
    return { kind: 'completed', token: broker.mintTurnToken(owner) }
  }
  const operation =
    'operation' in body && body.operation === 'observe' ? ('observe' as const) : ('input' as const)
  const request = {
    ...owner,
    operation,
    purpose: 'purpose' in body && typeof body.purpose === 'string' ? body.purpose : undefined,
  }
  const result = await (action === 'locked'
    ? broker.handleDriverLockedError(request)
    : broker.acquire(request))
  if (result.kind === 'allowed' && !result.lease.valid())
    throw new Error('Computer use authorization ended')
  return {
    ...(result.kind === 'allowed' ? { kind: result.kind } : result),
    token: broker.mintTurnToken(owner),
  }
}
