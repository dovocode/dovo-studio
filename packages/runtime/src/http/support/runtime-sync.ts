import { randomUUID } from 'node:crypto'
import { Effect } from 'effect'
import { WebSocket } from 'ws'
import {
  decode,
  createActivityCompactor,
  snapshotDelta,
  activityDelta,
  syncInputSchema,
  type RuntimeSnapshot,
  type SyncFrame,
  type SyncTicketRequest,
  type activitySchema,
} from '@dovo/protocol'
import type { Schema } from 'effect'
import type { Services } from '../../services.js'
import type { Activity } from '../../storage/activity.js'
import { reprojectRuntimeSnapshot, runtimeSnapshot } from './runtime-snapshot.js'
import { memoryAttribution } from '../../diagnostics/memory-attribution.js'
import { snapshotTag } from './body.js'
import { createSyncFrameDeflater } from './sync-frame-deflate.js'
import { createActivityVersions } from './activity-versions.js'

type ActivityEvent = Schema.Schema.Type<typeof activitySchema>['events'][number]
type Client = {
  socket: WebSocket
  /** Present only when the socket itself does not compress. */
  deflater?: ReturnType<typeof createSyncFrameDeflater>
  ready: boolean
  detailScopes: Set<string>
  scopes: Map<string, ActivityEvent[]>
  activityVersions: Map<string, number>
  /** The list each scope's next delta changes, for clients which negotiated `threadDeltas`. */
  activityCursors: Map<string, string>
  heartbeat: number
  progress: boolean
  progressSentAt: number
  resuming: boolean
  bufferLimit: number
  sequence: number
}
type ActivityVersions = {
  full: ReturnType<typeof createActivityVersions>
  compact: ReturnType<typeof createActivityVersions>
}
type View = {
  id: string
  taskIds?: readonly string[]
  pagedHistory: boolean
  settledLimit?: number
  compact: boolean
  fieldUpdates: boolean
  incremental: boolean
  fileUpdates: boolean
  collectionUpdates: boolean
  threadDeltas: boolean
  checkpointMetadata: boolean
  device: { id: string; owner: boolean }
  epoch: string
  expiry?: ReturnType<typeof setTimeout>
  token: string
  clients: Set<Client>
  snapshot?: RuntimeSnapshot
  tag?: string
  sequence: number
  signature: string
  checked: number
  authVersion: number
  authCheckedAt: number
  history: Array<{ sequence: number; wire: string }>
  bytes: number
  pending?: Promise<void>
  publishing?: Promise<void>
  publishAgain?: boolean
}
const hubs = new WeakMap<Services, RuntimeSync>()
export function attachRuntimeSync(
  socket: WebSocket,
  token: string,
  services: Services,
  compact = false,
  fieldUpdates = false,
  taskIds?: readonly string[],
  pagedHistory = false,
  taskUpdates = false,
  settledLimit?: number,
  incremental = false,
  fileUpdates = false,
  checkpointMetadata = false,
  collectionUpdates = false,
  initialSync?: SyncTicketRequest,
  progress = false,
  deflateFrames = false,
  threadDeltas = false,
) {
  let hub = hubs.get(services)
  if (!hub) {
    hub = new RuntimeSync(services)
    hubs.set(services, hub)
  }
  hub.attach(
    socket,
    token,
    compact,
    fieldUpdates,
    taskIds,
    pagedHistory,
    taskUpdates,
    settledLimit,
    incremental,
    fileUpdates,
    checkpointMetadata,
    collectionUpdates,
    initialSync,
    progress,
    deflateFrames,
    threadDeltas,
  )
}
export async function disposeRuntimeSync(services: Services) {
  const hub = hubs.get(services)
  hubs.delete(services)
  await hub?.dispose()
}
class RuntimeSync {
  private controller = new AbortController()
  private views = new Map<string, View>()
  private timer?: ReturnType<typeof setTimeout>
  private wakeup?: ReturnType<typeof setTimeout>
  private lastWake = 0
  private stopCommitted?: () => void
  private stopActivity?: () => void
  private stopRevoked?: () => void
  private wake() {
    if (this.controller.signal.aborted || this.wakeup) return
    // Leading-edge flush after idle (>20ms) for sub-millisecond first-token/update delivery,
    // while keeping trailing 20ms (50Hz) coalescing during rapid bursts.
    const delay = Math.max(0, 20 - (Date.now() - this.lastWake))
    this.wakeup = setTimeout(() => {
      this.wakeup = undefined
      this.lastWake = Date.now()
      try {
        this.tick()
      } catch (error) {
        console.error('[runtime-sync] wakeup tick failed:', error)
      }
    }, delay)
    this.wakeup.unref()
  }
  private activityScopes = new Map<
    string,
    {
      watch: ReturnType<Activity['watchScope']>
      users: number
      revision: number
      full: ActivityEvent[]
      compact?: ActivityEvent[]
      compactEvents: ReturnType<typeof createActivityCompactor>
      versions: ActivityVersions
    }
  >()
  /** Versions of scopes nobody watches now, so a revisit or reconnect can resume them. */
  private idleActivity = new Map<
    string,
    { versions: ActivityVersions; expiry: ReturnType<typeof setTimeout> }
  >()
  private retainActivity(scope: string, versions: ActivityVersions) {
    const expiry = setTimeout(() => this.idleActivity.delete(scope), 5 * 60 * 1000)
    expiry.unref()
    this.idleActivity.set(scope, { versions, expiry })
    for (const oldest of this.idleActivity.keys()) {
      if (this.idleActivity.size <= 8) break
      this.takeActivity(oldest)
    }
  }
  private takeActivity(scope: string) {
    const idle = this.idleActivity.get(scope)
    if (!idle) return
    clearTimeout(idle.expiry)
    this.idleActivity.delete(scope)
    return idle.versions
  }
  private releaseScope(scope: string) {
    const entry = this.activityScopes.get(scope)
    if (entry && !--entry.users) {
      entry.watch.stop()
      this.activityScopes.delete(scope)
      this.retainActivity(scope, entry.versions)
    }
  }
  // Share a projection only between identical history scopes. Modern connections must never
  // construct a full-workspace baseline merely to discard most of its histories afterward.
  private projections = new Map<
    string,
    {
      signature: string
      stateSignature: string
      checked: number
      pending: Promise<RuntimeSnapshot>
      resolved?: RuntimeSnapshot
    }
  >()
  private lastOwnerSnapshot?: {
    signature: string
    stateSignature: string
    checked: number
    snapshot: RuntimeSnapshot
  }
  private inflightBase?: {
    signature: string
    stateSignature: string
    checked: number
    hasDetailTasks: boolean
    pending: Promise<RuntimeSnapshot>
  }
  private projectionKey(view: View) {
    return JSON.stringify([
      view.taskIds && [...new Set(view.taskIds)].sort(),
      view.pagedHistory,
      view.settledLimit,
      view.checkpointMetadata,
    ])
  }
  constructor(private services: Services) {}
  async dispose() {
    this.controller.abort()
    this.stopCommitted?.()
    this.stopActivity?.()
    this.stopRevoked?.()
    clearTimeout(this.wakeup)
    clearTimeout(this.timer)
    const pending: Promise<void>[] = []
    for (const view of this.views.values()) {
      clearTimeout(view.expiry)
      if (view.pending) pending.push(view.pending)
      if (view.publishing) pending.push(view.publishing)
      for (const client of view.clients) {
        client.ready = false
        client.socket.close(1001, 'Runtime shutting down')
      }
    }
    this.views.clear()
    for (const entry of this.activityScopes.values()) entry.watch.stop()
    this.activityScopes.clear()
    for (const { expiry } of this.idleActivity.values()) clearTimeout(expiry)
    this.idleActivity.clear()
    for (const projection of this.projections.values())
      pending.push(projection.pending.then(() => {}))
    this.projections.clear()
    this.lastOwnerSnapshot = undefined
    this.inflightBase = undefined
    await Promise.allSettled(pending)
  }
  private view(
    token: string,
    compact: boolean,
    fieldUpdates: boolean,
    taskIds?: readonly string[],
    pagedHistory = false,
    settledLimit?: number,
    incremental = false,
    fileUpdates = false,
    checkpointMetadata = false,
    collectionUpdates = false,
    threadDeltas = false,
  ) {
    const device = this.services.devices.authenticate(token)
    const viewId = JSON.stringify([
      device.id,
      collectionUpdates
        ? 'collections'
        : fileUpdates
          ? 'files'
          : incremental
            ? 'incremental'
            : fieldUpdates
              ? 'fields'
              : compact
                ? 'lean'
                : 'legacy',
      taskIds ? [...taskIds].sort() : null,
      pagedHistory,
      settledLimit,
      checkpointMetadata,
      threadDeltas,
    ])
    let view = this.views.get(viewId)
    if (!view || view.token !== token) {
      view = {
        id: viewId,
        device,
        taskIds,
        pagedHistory,
        settledLimit,
        compact,
        fieldUpdates,
        incremental,
        fileUpdates,
        collectionUpdates,
        threadDeltas,
        checkpointMetadata,
        epoch: randomUUID(),
        token,
        clients: new Set(),
        sequence: 0,
        signature: '',
        checked: 0,
        authVersion: this.services.devices.version(),
        authCheckedAt: Date.now(),
        history: [],
        bytes: 0,
      }
      this.views.set(viewId, view)
    }
    return view
  }
  private leave(view: View, client: Client) {
    view.clients.delete(client)
    if (!view.clients.size && !this.controller.signal.aborted) {
      const key = this.projectionKey(view)
      if (
        ![...this.views.values()].some(
          (other) => other.clients.size && this.projectionKey(other) === key,
        )
      )
        this.projections.delete(key)
      view.expiry = setTimeout(
        () => {
          if (!view.clients.size && this.views.get(view.id) === view) this.views.delete(view.id)
        },
        5 * 60 * 1000,
      )
      view.expiry.unref()
    }
  }
  private trimViews() {
    for (const [id, cached] of this.views) {
      if (this.views.size <= 8) break
      if (!cached.clients.size) {
        clearTimeout(cached.expiry)
        this.views.delete(id)
      }
    }
  }
  attach(
    socket: WebSocket,
    token: string,
    compact: boolean,
    fieldUpdates: boolean,
    taskIds?: readonly string[],
    pagedHistory = false,
    taskUpdates = false,
    settledLimit?: number,
    incremental = false,
    fileUpdates = false,
    checkpointMetadata = false,
    collectionUpdates = false,
    initialSync?: SyncTicketRequest,
    progress = false,
    deflateFrames = false,
    threadDeltas = false,
  ) {
    let current = this.view(
      token,
      compact,
      fieldUpdates,
      taskIds,
      pagedHistory,
      settledLimit,
      incremental,
      fileUpdates,
      checkpointMetadata,
      collectionUpdates,
      threadDeltas,
    )
    clearTimeout(current.expiry)
    const connectedAt = Date.now()
    const client: Client = {
      socket,
      ...(deflateFrames && !socket.extensions.includes('permessage-deflate')
        ? {
            deflater: createSyncFrameDeflater({
              send: (frame) => {
                if (socket.readyState === WebSocket.OPEN) socket.send(frame)
              },
              fail: () => socket.close(1011, 'Sync compression failed'),
            }),
          }
        : {}),
      ready: false,
      scopes: new Map(),
      detailScopes: new Set(),
      activityVersions: new Map(),
      activityCursors: new Map(),
      heartbeat: connectedAt,
      progress,
      progressSentAt: connectedAt,
      resuming: false,
      bufferLimit: 16 * 1024 * 1024,
      sequence: 0,
    }
    current.clients.add(client)
    // Retain a bounded replay cache for reconnects, without holding inactive device histories forever.
    this.trimViews()
    // Allow slow initial snapshot projections to finish (up to 60s) when the client negotiated
    // progress frames and a resume build is actively in flight; otherwise enforce the 10s limit.
    let timeout: ReturnType<typeof setTimeout> | undefined
    const scheduleHandshakeTimeout = () => {
      clearTimeout(timeout)
      const wait = client.progress && client.resuming ? 4000 : 10000
      timeout = setTimeout(() => {
        if (client.ready || socket.readyState !== WebSocket.OPEN) return
        if (
          client.progress &&
          client.resuming &&
          current.pending &&
          Date.now() - connectedAt < 60_000
        ) {
          client.progressSentAt = Date.now()
          this.sendControl(
            client,
            JSON.stringify({ type: 'progress', phase: 'building' } satisfies SyncFrame),
          )
          scheduleHandshakeTimeout()
          return
        }
        socket.close(1008, 'Sync handshake timed out')
      }, wait)
    }
    scheduleHandshakeTimeout()
    let handling = Promise.resolve()
    let queued = 0
    let pendingWatch: { input: Schema.Schema.Type<typeof syncInputSchema> } | undefined
    const enqueue = (input: Schema.Schema.Type<typeof syncInputSchema>) => {
      // Watch describes the complete desired selection. Replace obsolete pending work
      // without delaying the first request or crossing an ordered resume barrier.
      if (input.type === 'watch' && pendingWatch?.input.type === 'watch') {
        pendingWatch.input =
          input.tasks !== undefined
            ? input
            : {
                ...pendingWatch.input,
                scopes: input.scopes,
                detailScopes: input.detailScopes,
                watchId: input.watchId ?? pendingWatch.input.watchId,
                activityCursors: input.activityCursors,
              }
        return
      }
      const request = { input }
      pendingWatch = input.type === 'watch' ? request : undefined
      if (++queued > 32) {
        queued--
        socket.close(1008, 'Too many sync requests')
        return
      }
      handling = handling.then(async () => {
        try {
          if (pendingWatch === request) pendingWatch = undefined
          if (this.controller.signal.aborted || socket.readyState !== WebSocket.OPEN) return
          this.services.devices.authenticate(token)
          const input = request.input
          if (input.type === 'watch') {
            let switchedView = false
            if (taskUpdates && input.tasks) {
              const nextView = this.view(
                token,
                compact,
                fieldUpdates,
                [...new Set(input.tasks)],
                pagedHistory,
                settledLimit,
                incremental,
                fileUpdates,
                checkpointMetadata,
                collectionUpdates,
                threadDeltas,
              )
              if (nextView !== current) {
                // If the client only lags the current view by contiguous replayable deltas,
                // catch it up first so we can send a small `selection` delta instead of a full
                // baseline snapshot over an external link.
                if (
                  input.selectionDelta &&
                  client.ready &&
                  client.sequence < current.sequence &&
                  this.writable(client)
                ) {
                  const replay = current.history.filter((item) => item.sequence > client.sequence)
                  if (replay[0]?.sequence === client.sequence + 1) {
                    for (const item of replay) {
                      if (!this.writable(client)) break
                      this.send(client, item.wire)
                      client.sequence = item.sequence
                    }
                  }
                }
                // The view's current snapshot is a valid predecessor only when
                // this client was sent that exact cursor. A lagging client rebases.
                const previous =
                  input.selectionDelta && client.ready && client.sequence === current.sequence
                    ? current.snapshot
                    : undefined
                const previousEpoch = current.epoch
                const base = client.sequence
                client.ready = false
                this.leave(current, client)
                current = nextView
                clearTimeout(current.expiry)
                current.clients.add(client)
                this.trimViews()
                await this.refresh(current, undefined, true)
                if (this.controller.signal.aborted || socket.readyState !== WebSocket.OPEN) return
                const resume = incremental ? input.resume : undefined
                const replay = current.history.filter(
                  (item) => resume && item.sequence > resume.sequence,
                )
                const canResume =
                  resume &&
                  resume.epoch === current.epoch &&
                  resume.sequence <= current.sequence &&
                  (resume.sequence === current.sequence ||
                    replay[0]?.sequence === resume.sequence + 1)
                if (canResume) {
                  this.send(
                    client,
                    JSON.stringify({
                      type: 'selection-resume',
                      epoch: current.epoch,
                      sequence: resume.sequence,
                      through: current.sequence,
                    } satisfies SyncFrame),
                  )
                  client.sequence = resume.sequence
                  this.catchUp(current, client)
                  switchedView = true
                } else if (current.snapshot && current.tag) {
                  this.send(
                    client,
                    JSON.stringify(
                      previous
                        ? ({
                            type: 'selection',
                            previousEpoch,
                            base,
                            epoch: current.epoch,
                            sequence: current.sequence,
                            tag: current.tag,
                            delta: snapshotDelta(
                              previous,
                              current.snapshot,
                              compact,
                              fieldUpdates,
                              incremental,
                              fileUpdates,
                              collectionUpdates,
                            ),
                          } satisfies SyncFrame)
                        : ({
                            type: 'snapshot',
                            epoch: current.epoch,
                            sequence: current.sequence,
                            tag: current.tag,
                            snapshot: current.snapshot,
                          } satisfies SyncFrame),
                    ),
                  )
                  client.sequence = current.sequence
                  switchedView = true
                }
                client.ready = true
              }
            }
            const details = new Set(input.detailScopes ?? [])
            const next = new Map<string, ActivityEvent[]>()
            const nextVersions = new Map<string, number>()
            const nextCursors = new Map<string, string>()
            for (const scope of input.scopes) {
              if (this.services.store.get().tasks.some((task) => task.id === scope)) {
                const sameDetail = details.has(scope) === client.detailScopes.has(scope)
                next.set(scope, sameDetail ? (client.scopes.get(scope) ?? []) : [])
                const existingVersion = sameDetail ? client.activityVersions.get(scope) : undefined
                if (existingVersion !== undefined) nextVersions.set(scope, existingVersion)
                const cursor = sameDetail ? client.activityCursors.get(scope) : undefined
                if (cursor !== undefined) nextCursors.set(scope, cursor)
              }
            }
            client.detailScopes = details
            for (const scope of client.scopes.keys()) if (!next.has(scope)) this.releaseScope(scope)
            for (const scope of next.keys()) {
              if (client.scopes.has(scope)) continue
              let entry = this.activityScopes.get(scope)
              if (!entry) {
                entry = {
                  watch: this.services.activity.watchScope(scope, () => this.wake()),
                  users: 0,
                  revision: -1,
                  full: [],
                  compactEvents: createActivityCompactor(),
                  versions: this.takeActivity(scope) ?? {
                    full: createActivityVersions(),
                    compact: createActivityVersions(),
                  },
                }
                this.activityScopes.set(scope, entry)
              }
              entry.users++
            }
            if (threadDeltas && input.activityCursors)
              for (const scope of next.keys()) {
                if (nextCursors.has(scope)) continue
                const versions = this.activityScopes.get(scope)?.versions
                const held = versions?.[details.has(scope) ? 'full' : 'compact'].find(
                  input.activityCursors,
                )
                if (!held) continue
                next.set(scope, held.events)
                nextCursors.set(scope, held.cursor)
              }
            client.scopes = next
            client.activityVersions = nextVersions
            client.activityCursors = nextCursors
            if (incremental && input.watchId !== undefined)
              this.send(
                client,
                JSON.stringify({ type: 'watch-ack', watchId: input.watchId } satisfies SyncFrame),
              )
            if (switchedView && client.ready && client.scopes.size) {
              // Yield so the selection/snapshot frame containing thread messages begins
              // compressing and flushing to TCP before synchronous SQLite activity reads run.
              const activeView = current
              setImmediate(() => {
                if (this.controller.signal.aborted || !activeView.clients.has(client)) return
                if (client.ready && this.writable(client))
                  this.flushClientActivity(activeView, client)
                else this.wake()
              })
            } else if (client.ready && this.writable(client)) {
              this.flushClientActivity(current, client)
            } else {
              this.wake()
            }
            return
          }
          if (client.resuming) return
          client.resuming = true
          if (client.progress && !client.ready) scheduleHandshakeTimeout()
          // Frames already sent on this socket precede this acknowledgement. A stale
          // resume crossing a live update must not replay those same deltas again.
          const continuing =
            client.ready &&
            input.epoch === current.epoch &&
            input.sequence !== undefined &&
            input.sequence <= client.sequence
          client.ready = false
          await this.refresh(current)
          if (this.controller.signal.aborted || socket.readyState !== WebSocket.OPEN) return
          const sequence = input.sequence
          const replay = current.history.filter(
            (item) => sequence !== undefined && item.sequence > sequence,
          )
          const canReplay =
            input.epoch === current.epoch &&
            sequence !== undefined &&
            sequence <= current.sequence &&
            (sequence === current.sequence || replay[0]?.sequence === sequence + 1)
          if (continuing) this.catchUp(current, client)
          else if (canReplay) for (const item of replay) this.send(client, item.wire)
          else if (current.snapshot && current.tag)
            this.send(
              client,
              JSON.stringify({
                type: 'snapshot',
                epoch: current.epoch,
                sequence: current.sequence,
                tag: current.tag,
                snapshot: current.snapshot,
              } satisfies SyncFrame),
            )
          this.send(
            client,
            JSON.stringify({
              type: 'heartbeat',
              epoch: current.epoch,
              sequence: continuing ? client.sequence : current.sequence,
            } satisfies SyncFrame),
          )
          client.ready = true
          if (!continuing) client.sequence = current.sequence
          client.resuming = false
          client.heartbeat = Date.now()
          clearTimeout(timeout)
        } catch {
          socket.close(1008, 'Invalid sync request')
        } finally {
          queued--
        }
      })
    }
    socket.on('message', (raw) => {
      let input: Schema.Schema.Type<typeof syncInputSchema>
      try {
        this.services.devices.authenticate(token)
        const buffer = Buffer.isBuffer(raw)
          ? raw
          : Array.isArray(raw)
            ? Buffer.concat(raw)
            : Buffer.from(raw)
        input = decode(syncInputSchema, JSON.parse(buffer.toString('utf8')))
      } catch {
        socket.close(1008, 'Invalid sync request')
        return
      }
      enqueue(input)
    })
    if (initialSync) {
      enqueue({
        type: 'resume',
        ...(initialSync.resume?.epoch !== undefined ? { epoch: initialSync.resume.epoch } : {}),
        ...(initialSync.resume?.sequence !== undefined
          ? { sequence: initialSync.resume.sequence }
          : {}),
      })
      if (initialSync.scopes?.length) {
        enqueue({
          type: 'watch',
          scopes: initialSync.scopes,
          ...(initialSync.detailScopes?.length ? { detailScopes: initialSync.detailScopes } : {}),
          ...(initialSync.activityCursors ? { activityCursors: initialSync.activityCursors } : {}),
        })
      }
    }
    socket.on('close', () => {
      clearTimeout(timeout)
      client.deflater?.close()
      for (const scope of client.scopes.keys()) this.releaseScope(scope)
      client.scopes.clear()
      client.activityVersions.clear()
      client.activityCursors.clear()
      this.leave(current, client)
      if (![...this.views.values()].some((item) => item.clients.size)) {
        this.stopCommitted?.()
        this.stopCommitted = undefined
        this.stopActivity?.()
        this.stopActivity = undefined
        this.stopRevoked?.()
        this.stopRevoked = undefined
        clearTimeout(this.timer)
        this.timer = undefined
        clearTimeout(this.wakeup)
        this.wakeup = undefined
        this.projections.clear()
        this.lastOwnerSnapshot = undefined
        this.inflightBase = undefined
      }
    })
    if (!this.timer) {
      this.stopCommitted = this.services.store.onCommitted(() => this.wake())
      this.stopActivity = this.services.activity.onRecorded((kind, scope) => {
        if (kind === 'approval' || kind === 'question' || scope === 'secure-input') this.wake()
      })
      this.stopRevoked = this.services.devices.subscribeRevoked((deviceId) => {
        for (const view of this.views.values()) {
          if (view.device.owner || view.device.id !== deviceId) continue
          for (const client of view.clients)
            client.socket.close(1008, 'Device authentication required')
        }
      })
      this.scheduleTick()
    }
  }
  private buffered(client: Client) {
    return client.socket.bufferedAmount + (client.deflater?.pendingBytes() ?? 0)
  }
  private transmit(client: Client, wire: string) {
    if (client.deflater) client.deflater.write(wire)
    else client.socket.send(wire)
  }
  private send(client: Client, wire: string) {
    if (client.socket.readyState !== WebSocket.OPEN) return
    if (this.buffered(client) === 0)
      client.bufferLimit = Math.max(16 * 1024 * 1024, Buffer.byteLength(wire) * 2)
    if (this.buffered(client) > client.bufferLimit) {
      client.socket.close(1013, 'Sync client is too slow')
      return
    }
    this.transmit(client, wire)
  }
  private sendControl(client: Client, wire: string) {
    // Allow tiny liveness/progress frames past the 64 KB data backpressure gate so slow
    // readers draining a baseline stay alive while still respecting `client.bufferLimit`.
    if (client.socket.readyState !== WebSocket.OPEN) return false
    if (this.buffered(client) >= client.bufferLimit) return false
    this.transmit(client, wire)
    return true
  }
  private keepAlive(view: View) {
    const now = Date.now()
    for (const client of view.clients) {
      if (client.socket.readyState !== WebSocket.OPEN) continue
      if (client.ready && !client.resuming) {
        if (now - client.heartbeat >= 15000) {
          if (
            this.sendControl(
              client,
              JSON.stringify({
                type: 'heartbeat',
                epoch: view.epoch,
                sequence: client.sequence,
              } satisfies SyncFrame),
            )
          )
            client.heartbeat = now
        } else if (
          client.progress &&
          view.publishing &&
          now - client.progressSentAt >= 4000 &&
          now - client.heartbeat >= 4000
        ) {
          if (
            this.sendControl(
              client,
              JSON.stringify({ type: 'progress', phase: 'building' } satisfies SyncFrame),
            )
          )
            client.progressSentAt = now
        }
      } else if (
        client.progress &&
        (view.publishing || view.pending) &&
        now - client.progressSentAt >= 4000 &&
        now - client.heartbeat >= 4000
      ) {
        if (
          this.sendControl(
            client,
            JSON.stringify({ type: 'progress', phase: 'building' } satisfies SyncFrame),
          )
        )
          client.progressSentAt = now
      }
    }
  }
  private writable(client: Client) {
    // Bound queued live traffic to a small window. A single baseline/frame may be
    // larger; wait for it to drain instead of piling updates behind it or reconnecting.
    return client.socket.readyState === WebSocket.OPEN && this.buffered(client) < 64 * 1024
  }
  private catchUp(view: View, client: Client) {
    if (client.sequence === view.sequence || !this.writable(client)) return
    const replay = view.history.filter((item) => item.sequence > client.sequence)
    if (replay[0]?.sequence === client.sequence + 1) {
      for (const item of replay) {
        if (!this.writable(client)) break
        this.send(client, item.wire)
        client.sequence = item.sequence
      }
    } else if (view.snapshot && view.tag) {
      // A healthy peer may have advanced a shared view past the bounded replay cache.
      // Rebase only that lagging client; never send a delta with a missing predecessor.
      this.send(
        client,
        JSON.stringify({
          type: 'snapshot',
          epoch: view.epoch,
          sequence: view.sequence,
          tag: view.tag,
          snapshot: view.snapshot,
        } satisfies SyncFrame),
      )
      client.sequence = view.sequence
    }
  }
  private refresh(
    view: View,
    signatures?: { signature: string; stateSignature: string },
    preferFastReproject = false,
  ): Promise<void> {
    if (view.pending) return view.pending
    const next = signatures ?? this.signatures()
    const pending = this.build(
      view,
      next.signature,
      next.stateSignature,
      preferFastReproject,
    ).finally(() => {
      if (view.pending === pending) view.pending = undefined
    })
    view.pending = pending
    return pending
  }
  private stateSignature() {
    const s = this.services
    return JSON.stringify([
      s.approvals.revision,
      s.questions.revision,
      s.secureInputs.revision,
      s.botSuggestions.revision,
      s.botRooms.revision,
      s.botItems.revision,
      s.terminals.revision,
      s.jobs.revision,
      s.studioExtensions.revision,
      s.projectTransfers.revision,
      s.scheduledMoves.revision,
      s.devices.version(),
      s.pairing.pending(),
      s.peers.upgrades.pending(),
      s.peers.internet.status(),
      s.peers.relay.status(),
      s.defaults.version(),
      s.acpInstallations.revision,
      s.sandboxes.revision,
      s.threadGroups.revision,
      s.sessionGrants.revision,
      s.externalTrust.revision,
      s.linearSettings.revision,
      s.preferences.revision,
      s.sessionLifecycle.revision,
      s.sessionDesktops.revision,
      s.browserTakeover.revision,
      s.agentWidgets.revision,
      s.mdxSignals.revision,
      s.terminalBrowserOpen.revision,
      s.snapshotProjector.signature(),
    ])
  }
  private signatures() {
    const stateSignature = this.stateSignature()
    return {
      signature: `${this.services.store.version()}:${stateSignature}`,
      stateSignature,
    }
  }
  private async build(
    view: View,
    signature: string,
    stateSignature: string,
    preferFastReproject = false,
  ) {
    const s = this.services
    if (signature === view.signature && (preferFastReproject || Date.now() - view.checked < 15000))
      return
    // Share the expensive workspace projection/hash across desktop and phone, but filter
    // trust metadata before serializing each authenticated device's own view.
    const key = this.projectionKey(view)
    let projection = this.projections.get(key)
    let baseChecked: number | undefined
    if (
      !projection ||
      projection.signature !== signature ||
      (!preferFastReproject && Date.now() - projection.checked >= 15000)
    ) {
      const now = Date.now()
      let reusableBase: RuntimeSnapshot | undefined
      let pendingBase: Promise<RuntimeSnapshot> | undefined
      if (view.taskIds) {
        if (
          this.lastOwnerSnapshot &&
          this.lastOwnerSnapshot.stateSignature === stateSignature &&
          (preferFastReproject || now - this.lastOwnerSnapshot.checked < 15000)
        ) {
          reusableBase = this.lastOwnerSnapshot.snapshot
          baseChecked = this.lastOwnerSnapshot.checked
        } else {
          for (const sibling of this.projections.values()) {
            if (
              sibling.stateSignature === stateSignature &&
              (preferFastReproject || now - sibling.checked < 15000) &&
              sibling.resolved
            ) {
              reusableBase = sibling.resolved
              baseChecked = sibling.checked
              break
            }
          }
          if (
            !reusableBase &&
            this.inflightBase &&
            this.inflightBase.stateSignature === stateSignature &&
            (preferFastReproject || now - this.inflightBase.checked < 15000) &&
            (!this.inflightBase.hasDetailTasks || view.taskIds.length > 0)
          ) {
            pendingBase = this.inflightBase.pending
            baseChecked = this.inflightBase.checked
          }
        }
      }
      const effectiveChecked = baseChecked ?? now
      const isBaseBuild = !reusableBase && !pendingBase
      const pending = (async () => {
        let base = reusableBase
        if (!base && pendingBase) {
          try {
            const candidate = await pendingBase
            if (!this.controller.signal.aborted && this.stateSignature() === stateSignature) {
              base = candidate
            }
          } catch {
            // Fall back to building a fresh snapshot if the sibling base projection failed.
          }
        }
        return memoryAttribution(s).measure('sync snapshot', () =>
          Effect.runPromise(
            base && view.taskIds
              ? reprojectRuntimeSnapshot(
                  s,
                  base,
                  view.taskIds,
                  view.pagedHistory,
                  view.settledLimit,
                  view.checkpointMetadata,
                )
              : runtimeSnapshot(
                  s,
                  { id: 'owner', owner: true },
                  false,
                  view.taskIds,
                  view.pagedHistory,
                  view.settledLimit,
                  view.checkpointMetadata,
                ),
            {
              signal: this.controller.signal,
            },
          ),
        )
      })()
      const nextProjection: {
        signature: string
        stateSignature: string
        checked: number
        pending: Promise<RuntimeSnapshot>
        resolved?: RuntimeSnapshot
      } = {
        signature,
        stateSignature,
        checked: effectiveChecked,
        pending,
      }
      projection = nextProjection
      this.projections.set(key, nextProjection)
      if (isBaseBuild) {
        const inflight = {
          signature,
          stateSignature,
          checked: now,
          hasDetailTasks: (view.taskIds?.length ?? 0) > 0,
          pending,
        }
        this.inflightBase = inflight
        const clearInflight = () => {
          if (this.inflightBase === inflight) this.inflightBase = undefined
        }
        void pending.then(clearInflight, clearInflight)
      }
      nextProjection.pending.then(
        (resolved) => {
          nextProjection.resolved = resolved
          this.lastOwnerSnapshot = {
            signature,
            stateSignature,
            checked: effectiveChecked,
            snapshot: resolved,
          }
        },
        () => {
          if (this.projections.get(key) === nextProjection) this.projections.delete(key)
        },
      )
    }
    const common = await projection.pending
    const next = view.device.owner
      ? common
      : {
          ...common,
          owner: false,
          devices: common.devices.filter((device) => device.id === view.device.id),
          pendingDevices: [],
          pendingPeerUpgrades: [],
          internetSetupSupported: !s.peers.internet.contains(view.device.id),
          relaySetupSupported: !s.peers.internet.contains(view.device.id),
        }
    const tag = memoryAttribution(s).measure('sync tag', () => snapshotTag(next))
    view.signature = signature
    view.checked = Math.min(Date.now(), projection.checked)
    if (!tag || tag === view.tag) return
    const previous = view.snapshot
    const base = view.sequence
    view.sequence++
    view.snapshot = next
    view.tag = tag
    if (!previous) return
    const wire = memoryAttribution(s).measure('sync delta', () =>
      JSON.stringify({
        type: 'delta',
        epoch: view.epoch,
        sequence: view.sequence,
        base,
        ...(view.threadDeltas ? {} : { tag }),
        delta: snapshotDelta(
          previous,
          next,
          view.compact,
          view.fieldUpdates,
          view.incremental,
          view.fileUpdates,
          view.collectionUpdates,
        ),
      } satisfies SyncFrame),
    )
    view.history.push({ sequence: view.sequence, wire })
    view.bytes += wire.length * 2
    while (view.history.length > 256 || view.bytes > 4 * 1024 * 1024)
      view.bytes -= view.history.shift()!.wire.length * 2
    for (const client of view.clients) {
      if (!client.ready) continue
      if (client.sequence === base && this.writable(client)) {
        // The latest delta can exceed the replay budget. Healthy clients can still
        // consume it directly, without downloading an even larger full baseline.
        this.send(client, wire)
        client.sequence = view.sequence
      } else this.catchUp(view, client)
    }
  }
  private scheduleTick() {
    if (this.controller.signal.aborted) return
    const catchingUp = [...this.views.values()].some((view) =>
      [...view.clients].some(
        (client) => client.ready && (client.sequence !== view.sequence || !this.writable(client)),
      ),
    )
    this.timer = setTimeout(
      () => {
        try {
          this.tick()
        } catch (error) {
          console.error('[runtime-sync] periodic tick failed:', error)
        } finally {
          this.scheduleTick()
        }
      },
      catchingUp ? 200 : 500,
    )
    this.timer.unref()
  }
  private verifyViewAuth(view: View, now: number) {
    // Owner tokens are immutable for the lifetime of the runtime and verified at view creation.
    if (view.device.owner) return true
    const version = this.services.devices.version()
    if (version === view.authVersion && now - view.authCheckedAt < 15_000) return true
    try {
      this.services.devices.authenticate(view.token)
      view.authVersion = version
      view.authCheckedAt = now
      return true
    } catch {
      for (const client of view.clients) client.socket.close(1008, 'Device authentication required')
      return false
    }
  }
  private hasPendingClientWork(view: View) {
    for (const client of view.clients) {
      if (!client.ready || !this.writable(client)) continue
      if (client.sequence !== view.sequence) return true
      for (const scope of client.scopes.keys()) {
        const cached = this.activityScopes.get(scope)
        if (!cached) continue
        if (
          !client.activityVersions.has(scope) ||
          client.activityVersions.get(scope) !== cached.watch.revision()
        )
          return true
      }
    }
    return false
  }
  private tick() {
    if (this.controller.signal.aborted) return
    const now = Date.now()
    const signatures = this.signatures()
    for (const view of this.views.values()) {
      if (!view.clients.size) continue
      if (!this.verifyViewAuth(view, now)) continue
      // Deliver heartbeats and build-progress frames independently of refresh completion
      // and the 64 KB data backpressure gate so slow builds or draining frames do not
      // trigger client disconnect/baseline storms.
      this.keepAlive(view)
      const needsRefresh = signatures.signature !== view.signature || now - view.checked >= 15000
      if (!needsRefresh && !this.hasPendingClientWork(view)) continue
      if (view.publishing) {
        view.publishAgain = true
        continue
      }
      view.publishing = this.publish(view, signatures).finally(() => {
        view.publishing = undefined
        if (!view.publishAgain) return
        view.publishAgain = false
        if (view.clients.size) this.wake()
      })
    }
  }
  private flushClientActivity(view: View, client: Client) {
    for (const [scope, previous] of client.scopes) {
      if (!this.writable(client)) break
      const cached = this.activityScopes.get(scope)
      if (!cached) continue
      const revision = cached.watch.revision()
      const initial = !client.activityVersions.has(scope)
      if (!initial && client.activityVersions.get(scope) === revision) continue
      if (cached.revision !== revision) {
        cached.full = this.services.activity.list('', 'task-activity', 0, scope).events
        cached.compact = undefined
        cached.revision = revision
      }
      const detailed = client.detailScopes.has(scope)
      const events = detailed ? cached.full : (cached.compact ??= cached.compactEvents(cached.full))
      if (view.threadDeltas) {
        const version = cached.versions[detailed ? 'full' : 'compact'].record(events)
        const base = client.activityCursors.get(scope)
        // A resumed list gets an answer even without changes, because the client waits for it.
        if (initial || base !== version.cursor)
          this.send(
            client,
            JSON.stringify(
              base === undefined
                ? ({
                    type: 'activity',
                    scope,
                    cursor: version.cursor,
                    order: version.events.map((event) => event.id),
                    events: version.events,
                  } satisfies SyncFrame)
                : ({
                    type: 'activity-delta',
                    scope,
                    base,
                    cursor: version.cursor,
                    delta: activityDelta(previous, version.events, true),
                  } satisfies SyncFrame),
            ),
          )
        client.scopes.set(scope, version.events)
        client.activityVersions.set(scope, revision)
        client.activityCursors.set(scope, version.cursor)
        continue
      }
      if (view.compact && !initial) {
        const delta = activityDelta(previous, events)
        if (delta.changes.length || delta.order) {
          this.send(
            client,
            JSON.stringify({
              type: 'activity-delta',
              scope,
              delta,
            } satisfies SyncFrame),
          )
        }
      } else {
        const old = previous.length
          ? new Map(previous.map((event) => [event.id, event]))
          : undefined
        const changed = old
          ? events.filter((event) => {
              const prior = old.get(event.id)
              return (
                !prior ||
                (prior !== event &&
                  (event.payload !== prior.payload ||
                    event.summary !== prior.summary ||
                    event.time !== prior.time ||
                    event.kind !== prior.kind ||
                    event.scope !== prior.scope))
              )
            })
          : events
        if (
          initial ||
          changed.length ||
          events.length !== previous.length ||
          events.some((event, index) => event.id !== previous[index]?.id)
        )
          this.send(
            client,
            JSON.stringify({
              type: 'activity',
              scope,
              order: events.map((event) => event.id),
              events: changed,
            } satisfies SyncFrame),
          )
      }
      client.scopes.set(scope, events)
      client.activityVersions.set(scope, revision)
    }
  }
  private async publish(view: View, signatures: { signature: string; stateSignature: string }) {
    // Coalesce state changes while every reader is backed up. The next writable
    // tick builds one delta from the last published state to the latest workspace.
    if (![...view.clients].some((client) => client.ready && this.writable(client))) return
    try {
      await this.refresh(view, signatures)
      if (this.controller.signal.aborted) return
      for (const client of view.clients) {
        if (!client.ready || !this.writable(client)) continue
        this.catchUp(view, client)
        this.flushClientActivity(view, client)
      }
      this.keepAlive(view)
    } catch {
      for (const client of view.clients) client.socket.close(1011, 'Sync unavailable')
    }
  }
}
