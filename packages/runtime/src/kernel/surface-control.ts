import type Database from 'better-sqlite3'
import { HttpError } from '../errors.js'
import type { RuntimeCommit } from '../storage/runtime-commit.js'
import type { BrowserObservationSnapshot, ObservationGuard } from '../previews/observation-guard.js'

export type SurfaceKind = 'browser' | 'simulator' | 'desktop'
export type SurfaceController = 'agent' | 'person'

export interface SurfaceLeaseRecord {
  surfaceKey: string
  surfaceKind: SurfaceKind
  controller: SurfaceController
  generation: number
  holderDeviceId?: string
  holderDeviceName?: string
  holderConnected: boolean
  explicitHandback: boolean
  taskId?: string
  reason?: string
  requiresFreshObservation: boolean
  lastObservedGeneration: number
  updatedAt: string
}

type LeaseRow = {
  surface_key: string
  surface_kind: string
  controller: string
  generation: number
  holder_device_id: string | null
  holder_device_name: string | null
  holder_connected: number
  explicit_handback: number
  task_id: string | null
  reason: string | null
  requires_fresh_observation: number
  last_observed_generation: number
  updated_at: string
}

function rowToLease(row: LeaseRow): SurfaceLeaseRecord {
  return {
    surfaceKey: row.surface_key,
    surfaceKind: row.surface_kind as SurfaceKind,
    controller: row.controller as SurfaceController,
    generation: row.generation,
    holderDeviceId: row.holder_device_id ?? undefined,
    holderDeviceName: row.holder_device_name ?? undefined,
    holderConnected: row.holder_connected === 1,
    explicitHandback: row.explicit_handback === 1,
    taskId: row.task_id ?? undefined,
    reason: row.reason ?? undefined,
    requiresFreshObservation: row.requires_fresh_observation === 1,
    lastObservedGeneration: row.last_observed_generation,
    updatedAt: row.updated_at,
  }
}

/**
 * Unified durable human-vs-agent controller lease across `browser`, `simulator`, and `desktop`
 * surfaces backed by core SQLite and `RuntimeCommit`.
 *
 * Guarantees:
 * - Human takeover immediately bumps `generation` and aborts all queued/in-flight agent actions.
 * - Takeover survives client disconnect (`holderConnected = false`) until explicit Hand back
 *   when `explicitHandback = true` (falling back cleanly to disconnect release for legacy clients).
 * - After Hand back, `requiresFreshObservation = true` blocks agent clicks/input until a fresh
 *   observation is recorded at the new `generation` (verified with `ObservationGuard`).
 */
export class SurfaceControl {
  private readonly agentAbortControllers = new Map<string, Set<AbortController>>()

  constructor(
    private readonly db: Database.Database,
    private readonly commit: RuntimeCommit,
    private readonly observationGuard?: ObservationGuard,
    private readonly onChange?: () => void,
  ) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS surface_control_leases (
        surface_key TEXT PRIMARY KEY,
        surface_kind TEXT NOT NULL,
        controller TEXT NOT NULL,
        generation INTEGER NOT NULL,
        holder_device_id TEXT,
        holder_device_name TEXT,
        holder_connected INTEGER NOT NULL DEFAULT 1,
        explicit_handback INTEGER NOT NULL DEFAULT 1,
        task_id TEXT,
        reason TEXT,
        requires_fresh_observation INTEGER NOT NULL DEFAULT 0,
        last_observed_generation INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
    `)
  }

  get revision(): number {
    return this.commit.topicRevision('surface-control')
  }

  get(surfaceKey: string): SurfaceLeaseRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM surface_control_leases WHERE surface_key = ?')
      .get(surfaceKey) as LeaseRow | undefined
    return row ? rowToLease(row) : undefined
  }

  list(filter?: {
    surfaceKind?: SurfaceKind
    controller?: SurfaceController
  }): SurfaceLeaseRecord[] {
    const clauses: string[] = []
    const params: unknown[] = []
    if (filter?.surfaceKind) {
      clauses.push('surface_kind = ?')
      params.push(filter.surfaceKind)
    }
    if (filter?.controller) {
      clauses.push('controller = ?')
      params.push(filter.controller)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT * FROM surface_control_leases ${where} ORDER BY updated_at DESC`)
      .all(...params) as LeaseRow[]
    return rows.map(rowToLease)
  }

  /** Register a queued or in-flight agent input AbortController so human takeover aborts it immediately. */
  registerAgentInput(surfaceKey: string, controller: AbortController): () => void {
    let bucket = this.agentAbortControllers.get(surfaceKey)
    if (!bucket) {
      bucket = new Set()
      this.agentAbortControllers.set(surfaceKey, bucket)
    }
    bucket.add(controller)
    return () => {
      bucket.delete(controller)
      if (bucket.size === 0) this.agentAbortControllers.delete(surfaceKey)
    }
  }

  private abortQueuedAgentInputs(surfaceKey: string, reason: string): number {
    const bucket = this.agentAbortControllers.get(surfaceKey)
    if (!bucket) return 0
    let aborted = 0
    for (const ctrl of [...bucket]) {
      if (!ctrl.signal.aborted) {
        ctrl.abort(new HttpError(409, reason))
        aborted += 1
      }
    }
    this.agentAbortControllers.delete(surfaceKey)
    return aborted
  }

  /** Transfer control to a human user, bumping generation and aborting queued agent inputs. */
  takeoverByPerson(input: {
    surfaceKey: string
    surfaceKind: SurfaceKind
    deviceId: string
    deviceName?: string
    taskId?: string
    reason?: string
    explicitHandback?: boolean
  }): { lease: SurfaceLeaseRecord; abortedAgentActions: number } {
    const nowIso = new Date().toISOString()
    const explicitHandback = input.explicitHandback !== false
    const lease = this.commit.commit('surface-control', (ctx) => {
      const existing = this.get(input.surfaceKey)
      const nextGen = (existing?.generation ?? 0) + 1
      this.db
        .prepare(
          `INSERT INTO surface_control_leases
             (surface_key, surface_kind, controller, generation, holder_device_id, holder_device_name, holder_connected, explicit_handback, task_id, reason, requires_fresh_observation, last_observed_generation, updated_at)
           VALUES (?, ?, 'person', ?, ?, ?, 1, ?, ?, ?, 1, ?, ?)
           ON CONFLICT(surface_key) DO UPDATE SET
             surface_kind = excluded.surface_kind,
             controller = 'person',
             generation = excluded.generation,
             holder_device_id = excluded.holder_device_id,
             holder_device_name = excluded.holder_device_name,
             holder_connected = 1,
             explicit_handback = excluded.explicit_handback,
             task_id = COALESCE(excluded.task_id, surface_control_leases.task_id),
             reason = excluded.reason,
             requires_fresh_observation = 1,
             updated_at = excluded.updated_at`,
        )
        .run(
          input.surfaceKey,
          input.surfaceKind,
          nextGen,
          input.deviceId,
          input.deviceName ?? null,
          explicitHandback ? 1 : 0,
          input.taskId ?? null,
          input.reason ?? 'Human takeover active',
          existing?.lastObservedGeneration ?? 0,
          nowIso,
        )
      ctx.emit('surface.takeover', input.surfaceKey, {
        surfaceKey: input.surfaceKey,
        surfaceKind: input.surfaceKind,
        generation: nextGen,
        deviceId: input.deviceId,
      })
      ctx.afterCommit(() => this.onChange?.())
      return this.get(input.surfaceKey)!
    })
    const abortedAgentActions = this.abortQueuedAgentInputs(
      input.surfaceKey,
      `Human takeover activated on ${input.surfaceKind} "${input.surfaceKey}".`,
    )
    return { lease, abortedAgentActions }
  }

  /**
   * Handle disconnect of the controlling device.
   * For explicit-handback clients (default), human control stays paused (`holderConnected = false`)
   * until an authorized device explicitly calls `handbackToAgent`.
   * For legacy clients (`explicitHandback = false`), control returns to agent with fresh-observation requirement.
   */
  recordDeviceDisconnect(deviceId: string): { keptPaused: string[]; releasedLegacy: string[] } {
    return this.commit.commit('surface-control', (ctx) => {
      const rows = this.db
        .prepare(
          "SELECT * FROM surface_control_leases WHERE controller = 'person' AND holder_device_id = ?",
        )
        .all(deviceId) as LeaseRow[]
      const nowIso = new Date().toISOString()
      const keptPaused: string[] = []
      const releasedLegacy: string[] = []
      for (const row of rows) {
        const lease = rowToLease(row)
        if (lease.explicitHandback) {
          this.db
            .prepare(
              'UPDATE surface_control_leases SET holder_connected = 0, updated_at = ? WHERE surface_key = ?',
            )
            .run(nowIso, lease.surfaceKey)
          keptPaused.push(lease.surfaceKey)
        } else {
          this.db
            .prepare(
              `UPDATE surface_control_leases
               SET controller = 'agent', generation = generation + 1, holder_connected = 0,
                   requires_fresh_observation = 1, updated_at = ?
               WHERE surface_key = ?`,
            )
            .run(nowIso, lease.surfaceKey)
          releasedLegacy.push(lease.surfaceKey)
        }
        ctx.emit('surface.holder_disconnected', lease.surfaceKey, {
          surfaceKey: lease.surfaceKey,
          keptPaused: lease.explicitHandback,
        })
      }
      if (rows.length > 0) ctx.afterCommit(() => this.onChange?.())
      return { keptPaused, releasedLegacy }
    })
  }

  /** Explicit Hand back from any authorized paired device. Requires a fresh observation before agent input resumes. */
  handbackToAgent(input: {
    surfaceKey: string
    surfaceKind?: SurfaceKind
    deviceId: string
  }): SurfaceLeaseRecord {
    return this.commit.commit('surface-control', (ctx) => {
      const existing = this.get(input.surfaceKey)
      const nextGen = (existing?.generation ?? 0) + 1
      const nowIso = new Date().toISOString()
      this.db
        .prepare(
          `INSERT INTO surface_control_leases
             (surface_key, surface_kind, controller, generation, holder_device_id, holder_device_name, holder_connected, explicit_handback, task_id, reason, requires_fresh_observation, last_observed_generation, updated_at)
           VALUES (?, ?, 'agent', ?, NULL, NULL, 0, 1, NULL, NULL, 1, 0, ?)
           ON CONFLICT(surface_key) DO UPDATE SET
             controller = 'agent',
             generation = excluded.generation,
             holder_device_id = NULL,
             holder_device_name = NULL,
             holder_connected = 0,
             reason = NULL,
             requires_fresh_observation = 1,
             updated_at = excluded.updated_at`,
        )
        .run(
          input.surfaceKey,
          existing?.surfaceKind ?? input.surfaceKind ?? 'browser',
          nextGen,
          nowIso,
        )
      ctx.emit('surface.handback', input.surfaceKey, {
        surfaceKey: input.surfaceKey,
        generation: nextGen,
        byDeviceId: input.deviceId,
      })
      ctx.afterCommit(() => this.onChange?.())
      return this.get(input.surfaceKey)!
    })
  }

  /** Record a fresh observation on the current surface generation, unlocking agent input after hand-back. */
  recordFreshObservation(
    surfaceKey: string,
    surfaceKind: SurfaceKind = 'browser',
    snapshot?: BrowserObservationSnapshot,
  ): { generation: number; observationId?: string } {
    const obs =
      snapshot && this.observationGuard ? this.observationGuard.record(snapshot) : undefined
    const generation = this.commit.commit('surface-control', (ctx) => {
      const existing = this.get(surfaceKey)
      const gen = existing?.generation ?? 1
      const nowIso = new Date().toISOString()
      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO surface_control_leases
               (surface_key, surface_kind, controller, generation, holder_device_id, holder_device_name, holder_connected, explicit_handback, task_id, reason, requires_fresh_observation, last_observed_generation, updated_at)
             VALUES (?, ?, 'agent', ?, NULL, NULL, 0, 1, NULL, NULL, 0, ?, ?)`,
          )
          .run(surfaceKey, surfaceKind, gen, gen, nowIso)
      } else {
        this.db
          .prepare(
            `UPDATE surface_control_leases
             SET requires_fresh_observation = 0, last_observed_generation = ?, updated_at = ?
             WHERE surface_key = ?`,
          )
          .run(gen, nowIso, surfaceKey)
      }
      ctx.emit('surface.observed', surfaceKey, { surfaceKey, generation: gen })
      return gen
    })
    return { generation, observationId: obs?.observationId }
  }

  /**
   * Authoritative pre-input check executed right before sending real browser/simulator/desktop input.
   * Rejects when human holds control, generation changed, or fresh observation is required after hand-back.
   */
  assertAgentInputAllowed(
    surfaceKey: string,
    opts?: {
      expectedGeneration?: number
      observationId?: string
      currentSnapshot?: BrowserObservationSnapshot
    },
  ): SurfaceLeaseRecord | undefined {
    const lease = this.get(surfaceKey)
    if (!lease) return undefined
    if (lease.controller === 'person') {
      throw new HttpError(
        409,
        `Human takeover is active on ${lease.surfaceKind} "${surfaceKey}". Agent input is paused until explicit Hand back.`,
      )
    }
    if (opts?.expectedGeneration !== undefined && lease.generation !== opts.expectedGeneration) {
      throw new HttpError(
        409,
        `Surface "${surfaceKey}" control generation changed (${opts.expectedGeneration} -> ${lease.generation}). Re-observe before retrying.`,
      )
    }
    if (lease.requiresFreshObservation || lease.lastObservedGeneration < lease.generation) {
      throw new HttpError(
        409,
        `Fresh observation required on ${lease.surfaceKind} "${surfaceKey}" after human hand-back before agent input can resume.`,
      )
    }
    if (opts?.observationId && opts.currentSnapshot && this.observationGuard) {
      const check = this.observationGuard.verifyBeforeAction(
        opts.observationId,
        opts.currentSnapshot,
      )
      if (!check.ok) {
        throw new HttpError(
          409,
          `Observation "${opts.observationId}" is stale (${check.reason}); capture a fresh observation before sending input.`,
        )
      }
    }
    return lease
  }
}
