import {
  createRuntimeClient,
  activeRuntimeStreamRoute,
  reconcileRuntimeRoutes,
  resetRuntimeNetworkRoutes,
  startRuntimeSync,
  watchRuntimeTask,
  watchRuntimeSettled,
  watchRuntimeActivity,
  runtimeSnapshotPath,
  snapshotSchema,
  getRuntimeSnapshotTag,
  snapshotDelta,
  scopedTaskSummary,
  type DesktopSyncSubscription,
  type DesktopSyncEvent,
  type DesktopSyncCursor,
  type RuntimeConnection,
  type RuntimeSnapshot,
  type RuntimeSyncStatus,
} from '@dovo/protocol'

type Subscriber = {
  input: DesktopSyncSubscription
  publish: (event: DesktopSyncEvent) => void
  sequence?: number
  snapshot?: RuntimeSnapshot
  sourceVersion?: number
  sourceWorkspace?: RuntimeSnapshot['workspace']
  laggingCursor?: { epoch: string; sequence: number }
}
type Pool = {
  connection: RuntimeConnection
  subscribers: Map<string, Subscriber>
  tasks: Map<string, () => void>
  prepared?: { taskId: string; timer: ReturnType<typeof setTimeout> }
  settled?: { limit: number | undefined; stop: () => void }
  scopes: Map<string, { detailed: boolean; stop: () => void }>
  live?: ReturnType<typeof startRuntimeSync>
  status: RuntimeSyncStatus
  snapshot?: RuntimeSnapshot
  epoch: string
  sequence: number
  streamVersion: number
  activities: Map<string, Extract<DesktopSyncEvent, { type: 'activity' }>>
  timer?: ReturnType<typeof setTimeout>
  idleTimer?: ReturnType<typeof setTimeout>
  idleSince?: number
  request?: AbortController
  pollFailures: number
  nextPollAt: number
  unauthorized: boolean
  reachable: boolean
  stopped: boolean
}
const key = (connection: RuntimeConnection) =>
  JSON.stringify([connection.address, connection.token])
const MAX_IDLE_POOLS = 6
const PREPARE_LEASE_MS = 10_000
export type RuntimeConnectionsOptions = {
  /** Keep live WebSocket pools warm briefly after their last window unsubscribes so switching
   * back across computers reuses the open socket instead of re-handshaking. */
  idlePoolMs?: number
  /** Wait briefly before starting a competing HTTP fallback snapshot when a fresh WebSocket
   * pool connects. Status failures and wakes still trigger immediate HTTP fallback. */
  initialPollDelayMs?: number
}
/** The Electron process owns one stream and fallback poller per paired runtime. */
export class RuntimeConnections {
  private pools = new Map<string, Pool>()
  private subscriptions = new Map<string, Pool>()
  private readonly idlePoolMs: number
  private readonly initialPollDelayMs: number
  constructor(
    private start = startRuntimeSync,
    private request: (
      connection: RuntimeConnection,
      path: string,
      signal: AbortSignal,
    ) => Promise<RuntimeSnapshot> = (connection, path, signal) =>
      createRuntimeClient(connection).request(path, undefined, snapshotSchema, {
        method: 'GET',
        timeoutMs: 30000,
        signal,
      }),
    private recover?: (connection: RuntimeConnection) => Promise<RuntimeConnection | null>,
    options: RuntimeConnectionsOptions = {},
  ) {
    this.idlePoolMs = Math.max(0, options.idlePoolMs ?? 0)
    this.initialPollDelayMs = Math.max(0, options.initialPollDelayMs ?? 0)
  }
  subscribe(id: string, input: DesktopSyncSubscription, publish: Subscriber['publish']) {
    const poolKey = key(input.connection)
    let pool = this.pools.get(poolKey)
    const others = [...(pool?.subscribers.entries() ?? [])]
      .filter(([other]) => other !== id)
      .map(([, item]) => item.input)
    if (
      new Set([...others.flatMap((item) => item.tasks), ...input.tasks]).size > 8 ||
      new Set([...others.flatMap((item) => item.scopes), ...input.scopes]).size > 8
    )
      throw new Error('Open at most eight threads or activity scopes per computer.')
    const previous = this.subscriptions.get(id)
    if (previous && previous !== pool) this.unsubscribe(id)
    if (!pool) {
      pool = {
        connection: { ...input.connection },
        subscribers: new Map(),
        tasks: new Map(),
        scopes: new Map(),
        status: 'connecting',
        activities: new Map(),
        pollFailures: 0,
        nextPollAt: 0,
        unauthorized: false,
        stopped: false,
        reachable: false,
        epoch: crypto.randomUUID(),
        sequence: 0,
        streamVersion: 0,
      }
      this.pools.set(poolKey, pool)
    } else if (pool.idleTimer) {
      clearTimeout(pool.idleTimer)
      pool.idleTimer = undefined
      pool.idleSince = undefined
    }
    const old = pool.subscribers.get(id)
    // The stream retains this object, so reconcile optional route metadata in place.
    // Address and token identify the pool and cannot change here.
    const metadataChanged =
      JSON.stringify(pool.connection) !== JSON.stringify(input.connection) &&
      !!old &&
      JSON.stringify(old.input.connection) !== JSON.stringify(input.connection)
    if (metadataChanged) {
      reconcileRuntimeRoutes(pool.connection, input.connection)
      Object.assign(pool.connection, {
        ...input.connection,
        internet: input.connection.internet,
        accountSession: input.connection.accountSession,
        peer: input.connection.peer,
        runtimeId: input.connection.runtimeId,
        alternateAddresses: input.connection.alternateAddresses,
      })
      pool.request?.abort()
      pool.unauthorized = false
      pool.pollFailures = 0
      pool.nextPollAt = 0
      pool.live?.retry()
    }
    const selectionChanged =
      old &&
      (JSON.stringify(old.input.tasks) !== JSON.stringify(input.tasks) ||
        old.input.settledLimit !== input.settledLimit)
    const subscriber: Subscriber = {
      input,
      publish,
      sequence: old?.sequence,
      snapshot: old?.snapshot,
      sourceVersion: old?.sourceVersion,
      sourceWorkspace: old?.sourceWorkspace,
    }
    pool.subscribers.set(id, subscriber)
    this.subscriptions.set(id, pool)
    if (pool.prepared && input.tasks.includes(pool.prepared.taskId)) {
      clearTimeout(pool.prepared.timer)
      pool.prepared = undefined
    }
    this.watch(pool)
    this.ensureLive(pool)
    if (!pool.live!.online() && !pool.timer && !pool.request) {
      if (this.initialPollDelayMs > 0) {
        pool.timer = setTimeout(() => {
          pool.timer = undefined
          this.poll(pool, true)
        }, this.initialPollDelayMs)
        pool.timer.unref?.()
      } else {
        this.poll(pool, true)
      }
    }
    publish({ type: 'status', status: pool.status, online: pool.live!.online() })
    const route = activeRuntimeStreamRoute(pool.connection)
    if (route) publish({ type: 'stream-route', route })
    if (
      pool.reachable &&
      pool.snapshot &&
      this.covers(pool.snapshot, input.tasks) &&
      (subscriber.sourceVersion !== pool.sequence || selectionChanged)
    )
      this.updateSubscriber(pool, subscriber)
    for (const scope of input.scopes) {
      const cached = pool.activities.get(scope)
      if (cached) publish(cached)
    }
    if (
      old &&
      (JSON.stringify(old.input.tasks) !== JSON.stringify(input.tasks) ||
        old.input.settledLimit !== input.settledLimit) &&
      !(this.initialPollDelayMs > 0 && pool.timer && !pool.snapshot)
    )
      this.poll(pool, true)
  }
  /** Pre-warm a runtime WebSocket pool and prefetch a thread's detail before switching computers. */
  prepare(connection: RuntimeConnection, taskId: string, settledLimit?: number) {
    const poolKey = key(connection)
    let pool = this.pools.get(poolKey)
    if (!pool) {
      pool = {
        connection: { ...connection },
        subscribers: new Map(),
        tasks: new Map(),
        scopes: new Map(),
        status: 'connecting',
        activities: new Map(),
        pollFailures: 0,
        nextPollAt: 0,
        unauthorized: false,
        stopped: false,
        reachable: false,
        epoch: crypto.randomUUID(),
        sequence: 0,
        streamVersion: 0,
      }
      this.pools.set(poolKey, pool)
      if (settledLimit !== undefined) {
        pool.settled = {
          limit: settledLimit,
          stop: watchRuntimeSettled(pool.connection, settledLimit),
        }
      }
    }
    if (pool.stopped || pool.unauthorized) return
    if (pool.prepared?.taskId === taskId) {
      clearTimeout(pool.prepared.timer)
    } else if (pool.prepared) {
      clearTimeout(pool.prepared.timer)
      pool.prepared = undefined
    }
    // Avoid exceeding the 8-task cap when other windows already hold 8 threads on this computer.
    if (!pool.tasks.has(taskId) && pool.tasks.size >= 8) return
    const owner = pool
    const timer = setTimeout(() => {
      if (owner.prepared?.timer !== timer) return
      owner.prepared = undefined
      if (!owner.stopped) this.watch(owner)
    }, PREPARE_LEASE_MS)
    timer.unref?.()
    pool.prepared = { taskId, timer }
    if (!pool.subscribers.size) {
      pool.idleSince = Date.now()
      clearTimeout(pool.idleTimer)
      const ttl = this.idlePoolMs > 0 ? this.idlePoolMs : PREPARE_LEASE_MS
      pool.idleTimer = setTimeout(() => this.closePool(owner), ttl)
      pool.idleTimer.unref?.()
      this.trimIdlePools()
    }
    this.watch(pool)
    this.ensureLive(pool)
  }
  private ensureLive(pool: Pool) {
    if (pool.live) return
    const owner = pool
    pool.live = this.start(pool.connection, {
      onSnapshot: (snapshot) => {
        if (owner.stopped) return
        owner.streamVersion++
        owner.reachable = true
        owner.unauthorized = false
        owner.pollFailures = 0
        owner.nextPollAt = 0
        owner.request?.abort()
        this.publishSnapshot(owner, snapshot)
      },
      onStatus: (status) => {
        owner.status = status
        if (status === 'unauthorized') owner.unauthorized = true
        else if (status === 'live') {
          owner.unauthorized = false
          owner.pollFailures = 0
          owner.nextPollAt = 0
          clearTimeout(owner.timer)
          owner.timer = undefined
        }
        if (status !== 'live') {
          owner.reachable = false
          if (!owner.subscribers.size && !owner.prepared) {
            this.closePool(owner)
            return
          }
        }
        this.broadcast(owner, { type: 'status', status, online: status === 'live' })
        if (owner.subscribers.size) this.poll(owner, false)
      },
      onStreamRoute: (route) => this.broadcast(owner, { type: 'stream-route', route }),
      onWake: () => {
        if (owner.subscribers.size) this.poll(owner, false)
      },
    })
    if (pool.subscribers.size) {
      if (this.initialPollDelayMs > 0) {
        pool.timer = setTimeout(() => {
          pool.timer = undefined
          this.poll(pool, true)
        }, this.initialPollDelayMs)
        pool.timer.unref?.()
      } else {
        this.poll(pool, true)
      }
    }
  }
  private covers(snapshot: RuntimeSnapshot, tasks: string[]) {
    return !snapshot.detailTaskIds || tasks.every((id) => snapshot.detailTaskIds?.includes(id))
  }
  private project(snapshot: RuntimeSnapshot, subscriber: Subscriber): RuntimeSnapshot {
    const details = new Set(subscriber.input.tasks)
    const previous = subscriber.snapshot
    const sameSelection =
      previous?.detailTaskIds?.length === details.size &&
      previous.detailTaskIds.every((id) => details.has(id))
    if (previous && sameSelection && subscriber.sourceWorkspace === snapshot.workspace)
      return { ...snapshot, detailTaskIds: previous.detailTaskIds, workspace: previous.workspace }
    return {
      ...snapshot,
      detailTaskIds:
        sameSelection && previous?.detailTaskIds ? previous.detailTaskIds : [...details],
      workspace: {
        ...snapshot.workspace,
        tasks: snapshot.workspace.tasks.map((task) =>
          details.has(task.id) ? task : scopedTaskSummary(task),
        ),
      },
    }
  }
  private tag(pool: Pool, subscriber: Subscriber) {
    const tag = pool.snapshot && getRuntimeSnapshotTag(pool.snapshot)
    // The source tag describes the union view. Selection must be part of the
    // renderer tag so selecting a thread at the same revision installs its detail.
    return tag ? JSON.stringify([tag, [...new Set(subscriber.input.tasks)].sort()]) : undefined
  }
  private baseline(pool: Pool, subscriber: Subscriber) {
    if (!pool.snapshot || !this.covers(pool.snapshot, subscriber.input.tasks)) return
    const snapshot = this.project(pool.snapshot, subscriber)
    subscriber.publish({
      type: 'snapshot',
      snapshot,
      epoch: pool.epoch,
      sequence: subscriber.sequence ?? 0,
      tag: this.tag(pool, subscriber),
    })
    subscriber.sequence ??= 0
    subscriber.snapshot = snapshot
    subscriber.sourceVersion = pool.sequence
    subscriber.sourceWorkspace = pool.snapshot.workspace
    subscriber.laggingCursor = undefined
  }
  private updateSubscriber(pool: Pool, subscriber: Subscriber) {
    if (!pool.snapshot || !this.covers(pool.snapshot, subscriber.input.tasks)) return
    if (!subscriber.snapshot || subscriber.sequence === undefined) {
      this.baseline(pool, subscriber)
      return
    }
    const projected = this.project(pool.snapshot, subscriber)
    // A window's selection changes independently of the shared source version and of
    // other windows. Patch from its own last delivered projection, even across gaps.
    const base = subscriber.sequence
    subscriber.publish({
      type: 'delta',
      delta: snapshotDelta(subscriber.snapshot, projected, true, true, true, true, true),
      epoch: pool.epoch,
      base,
      sequence: base + 1,
      tag: this.tag(pool, subscriber),
    })
    subscriber.sequence = base + 1
    subscriber.snapshot = projected
    subscriber.sourceVersion = pool.sequence
    subscriber.sourceWorkspace = pool.snapshot.workspace
    subscriber.laggingCursor = undefined
  }
  private publishSnapshot(pool: Pool, snapshot: RuntimeSnapshot) {
    const previous = pool.snapshot
    if (
      previous?.runtimeInstanceId &&
      previous.runtimeInstanceId === snapshot.runtimeInstanceId &&
      previous.revision > snapshot.revision
    )
      return
    if (previous === snapshot) {
      for (const subscriber of pool.subscribers.values())
        if (subscriber.sourceVersion !== pool.sequence) this.updateSubscriber(pool, subscriber)
      return
    }
    const restarted = previous && previous.runtimeInstanceId !== snapshot.runtimeInstanceId
    if (restarted) {
      pool.epoch = crypto.randomUUID()
      for (const subscriber of pool.subscribers.values()) subscriber.sequence = undefined
    }
    pool.sequence++
    pool.snapshot = snapshot
    for (const subscriber of pool.subscribers.values()) {
      this.updateSubscriber(pool, subscriber)
    }
  }
  private broadcast(pool: Pool, event: DesktopSyncEvent) {
    if (pool.stopped) return
    for (const { input, publish } of pool.subscribers.values()) {
      if (event.type === 'activity' && !input.scopes.includes(event.scope)) continue
      if (event.type === 'snapshot' && !this.covers(event.snapshot, input.tasks)) continue
      publish(event)
    }
  }
  private watch(pool: Pool) {
    const inputs = [...pool.subscribers.values()].map((item) => item.input)
    if (inputs.length > 0) {
      const limit = inputs.some((input) => input.settledLimit === undefined)
        ? undefined
        : Math.max(...inputs.map((input) => input.settledLimit ?? 0))
      if (!pool.settled || pool.settled.limit !== limit) {
        const stop = watchRuntimeSettled(pool.connection, limit)
        pool.settled?.stop()
        pool.settled = { limit, stop }
      }
    }
    const tasks = new Set(inputs.flatMap((input) => input.tasks))
    if (pool.prepared) tasks.add(pool.prepared.taskId)
    const scopes = new Set(inputs.flatMap((input) => input.scopes))
    for (const [task, stop] of pool.tasks)
      if (!tasks.has(task)) {
        stop()
        pool.tasks.delete(task)
      }
    for (const task of tasks)
      if (!pool.tasks.has(task)) pool.tasks.set(task, watchRuntimeTask(pool.connection, task))
    for (const scope of scopes) {
      const detailed = inputs.some((input) => input.detailScopes.includes(scope))
      const existing = pool.scopes.get(scope)
      if (existing && existing.detailed === detailed) continue
      existing?.stop()
      pool.scopes.set(scope, {
        detailed,
        stop: watchRuntimeActivity(
          pool.connection,
          scope,
          (events) => {
            const event: DesktopSyncEvent = { type: 'activity', scope, events }
            pool.activities.set(scope, event)
            this.broadcast(pool, event)
          },
          detailed,
        ),
      })
    }
    for (const [scope, item] of pool.scopes)
      if (!scopes.has(scope)) {
        item.stop()
        pool.scopes.delete(scope)
        pool.activities.delete(scope)
      }
  }
  private poll(pool: Pool, force = false) {
    if (pool.stopped) return
    if (pool.live?.online()) {
      clearTimeout(pool.timer)
      pool.timer = undefined
      return
    }
    if (pool.unauthorized && !force) return
    if (force) {
      pool.nextPollAt = 0
      clearTimeout(pool.timer)
      pool.timer = undefined
    }
    if (pool.request) return
    const now = Date.now()
    if (!force && pool.nextPollAt > now) {
      if (!pool.timer)
        pool.timer = setTimeout(() => {
          pool.timer = undefined
          this.poll(pool, false)
        }, pool.nextPollAt - now)
      return
    }
    clearTimeout(pool.timer)
    pool.timer = undefined
    const controller = new AbortController()
    pool.request = controller
    const selection = runtimeSnapshotPath(pool.connection)
    const streamVersion = pool.streamVersion
    const superseded = () =>
      pool.stopped ||
      controller.signal.aborted ||
      streamVersion !== pool.streamVersion ||
      pool.live?.online()
    let failed = false
    void this.request(pool.connection, runtimeSnapshotPath(pool.connection), controller.signal)
      .then((snapshot) => {
        if (superseded() || selection !== runtimeSnapshotPath(pool.connection)) return
        pool.reachable = true
        pool.unauthorized = false
        pool.pollFailures = 0
        pool.nextPollAt = 0
        this.publishSnapshot(pool, snapshot)
      })
      .catch(async (error: unknown) => {
        if (superseded()) return
        failed = true
        pool.reachable = false
        const status =
          error && typeof error === 'object' && 'status' in error ? Number(error.status) : undefined
        if (status === 401) pool.unauthorized = true
        if (this.recover) {
          try {
            const latest = await this.recover(pool.connection)
            if (superseded()) return
            if (latest) {
              pool.unauthorized = false
              this.broadcast(pool, { type: 'connection', connection: latest })
              return
            }
          } catch (recoveryError) {
            if (superseded()) return
            this.broadcast(pool, {
              type: 'error',
              message:
                recoveryError instanceof Error
                  ? recoveryError.message
                  : 'Could not recover the local runtime.',
            })
            return
          }
        }
        if (!superseded())
          this.broadcast(pool, {
            type: 'error',
            message: error instanceof Error ? error.message : 'Cannot reach this runtime.',
          })
      })
      .finally(() => {
        pool.request = undefined
        if (!pool.stopped && !pool.live?.online() && !pool.unauthorized) {
          if (failed) {
            pool.pollFailures++
            const delay = Math.min(10000, 1000 * 2 ** Math.min(pool.pollFailures - 1, 4))
            pool.nextPollAt = Date.now() + delay
            pool.timer = setTimeout(() => {
              pool.timer = undefined
              this.poll(pool, false)
            }, delay)
          } else {
            const delay = selection !== runtimeSnapshotPath(pool.connection) ? 0 : 1000
            pool.nextPollAt = Date.now() + delay
            pool.timer = setTimeout(() => {
              pool.timer = undefined
              this.poll(pool, false)
            }, delay)
          }
        }
      })
  }
  refresh(id: string, retry: boolean, cursor?: DesktopSyncCursor) {
    const pool = this.subscriptions.get(id)
    if (!pool) return
    const subscriber = pool.subscribers.get(id)
    const exactMatch =
      !!cursor &&
      !!subscriber?.snapshot &&
      cursor.epoch === pool.epoch &&
      subscriber.sequence !== undefined &&
      cursor.sequence === subscriber.sequence
    const laggingMatch =
      !!cursor &&
      !!subscriber?.snapshot &&
      cursor.epoch === pool.epoch &&
      subscriber.sequence !== undefined &&
      cursor.sequence < subscriber.sequence
    let current = exactMatch
    if (subscriber && laggingMatch && cursor) {
      const sameLag =
        subscriber.laggingCursor?.epoch === cursor.epoch &&
        subscriber.laggingCursor?.sequence === cursor.sequence
      if (sameLag) {
        // Two refreshes still report the same older sequence on an idle workspace: rebase it.
        subscriber.laggingCursor = undefined
        current = false
      } else {
        // Allow one crossed in-flight IPC delta to settle before forcing a full baseline.
        subscriber.laggingCursor = { epoch: cursor.epoch, sequence: cursor.sequence }
        current = true
      }
    } else if (subscriber && exactMatch) {
      subscriber.laggingCursor = undefined
    }
    if (subscriber && !current) {
      // A renderer that lost its baseline cannot apply the next delta. Keep that
      // recovery intent through an outage and rebase it when the source returns.
      subscriber.snapshot = undefined
      subscriber.sourceVersion = undefined
      subscriber.sourceWorkspace = undefined
      subscriber.laggingCursor = undefined
      if (pool.reachable) this.baseline(pool, subscriber)
    }
    if (retry) {
      pool.unauthorized = false
      pool.pollFailures = 0
      pool.nextPollAt = 0
      pool.live?.retry()
    } else pool.live?.refresh()
    this.poll(pool, retry || !pool.unauthorized)
  }
  retryAll() {
    resetRuntimeNetworkRoutes()
    for (const pool of this.pools.values()) {
      if (pool.stopped) continue
      clearTimeout(pool.timer)
      pool.timer = undefined
      pool.pollFailures = 0
      pool.nextPollAt = 0
      pool.request?.abort()
      pool.live?.retry()
    }
  }
  private closePool(pool: Pool) {
    if (pool.stopped) return
    pool.stopped = true
    clearTimeout(pool.timer)
    pool.timer = undefined
    clearTimeout(pool.idleTimer)
    pool.idleTimer = undefined
    pool.idleSince = undefined
    if (pool.prepared) {
      clearTimeout(pool.prepared.timer)
      pool.prepared = undefined
    }
    pool.request?.abort()
    pool.live?.stop()
    pool.settled?.stop()
    for (const stop of pool.tasks.values()) stop()
    for (const item of pool.scopes.values()) item.stop()
    pool.tasks.clear()
    pool.scopes.clear()
    pool.activities.clear()
    const poolKey = key(pool.connection)
    if (this.pools.get(poolKey) === pool) this.pools.delete(poolKey)
  }
  private trimIdlePools() {
    const idle = [...this.pools.values()]
      .filter((entry) => !entry.subscribers.size && entry.idleSince !== undefined)
      .sort((a, b) => (a.idleSince ?? 0) - (b.idleSince ?? 0))
    while (idle.length > MAX_IDLE_POOLS) {
      const oldest = idle.shift()
      if (oldest) this.closePool(oldest)
    }
  }
  unsubscribe(id: string) {
    const pool = this.subscriptions.get(id)
    if (!pool) return
    this.subscriptions.delete(id)
    pool.subscribers.delete(id)
    if (pool.subscribers.size) {
      this.watch(pool)
      return
    }
    if (this.idlePoolMs > 0 && !pool.stopped && !pool.unauthorized && pool.live?.online()) {
      clearTimeout(pool.timer)
      pool.timer = undefined
      pool.request?.abort()
      // Drop watched thread details and activity scopes while idle so the server stops
      // streaming detail payloads, while keeping the authenticated WebSocket warm.
      this.watch(pool)
      pool.idleSince = Date.now()
      clearTimeout(pool.idleTimer)
      pool.idleTimer = setTimeout(() => this.closePool(pool), this.idlePoolMs)
      pool.idleTimer.unref?.()
      this.trimIdlePools()
      return
    }
    this.closePool(pool)
  }
  dispose() {
    for (const id of [...this.subscriptions.keys()]) this.unsubscribe(id)
    for (const pool of [...this.pools.values()]) this.closePool(pool)
  }
}
