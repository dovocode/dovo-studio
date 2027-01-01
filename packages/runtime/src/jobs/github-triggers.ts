import type Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Automation, GithubTrigger } from '@dovo/protocol'
import { GithubEvents, githubDeliverySchema, type GithubDelivery } from './github-events.js'
import { HttpError, errorMessage } from '../errors.js'

const stateSchema = z.object({
  signature: z.string(),
  streamKey: z.string().optional(),
  since: z.iso.datetime(),
  startedAt: z.iso.datetime(),
  pending: z.array(githubDeliverySchema),
  heads: z.record(z.string(), z.string()),
})
type State = z.infer<typeof stateSchema>
const rowSchema = z.object({ value: z.string() })

function githubStreamKey(config: Pick<GithubTrigger, 'host' | 'repository' | 'event'>): string {
  return JSON.stringify({ host: config.host, repository: config.repository, event: config.event })
}

function storedStreamKey(state: State): string | undefined {
  if (state.streamKey) return state.streamKey
  try {
    const parsed = JSON.parse(state.signature) as Partial<GithubTrigger>
    if (parsed.host && parsed.repository && parsed.event) {
      return githubStreamKey({
        host: parsed.host,
        repository: parsed.repository,
        event: parsed.event,
      })
    }
  } catch {
    // Older malformed signature falls back to reset.
  }
  return undefined
}

/** Durable polling progress and deliveries, independent of the lifetime of a client. */
export class GithubTriggers {
  private stopped = false
  private busy = false
  private next = new Map<string, number>()
  private signatures = new Map<string, string>()
  private errors = new Map<string, string>()
  /** Committed state of enabled triggers. This class is the only writer of these documents, so
   * idle ticks need neither SQL nor parsing; a failed write drops the entry to reload it. */
  private states = new Map<string, State>()
  /** Enabled trigger ids at the last stale-document sweep. */
  private reconciled?: string
  private pendingCountCache = new Map<string, number>()
  constructor(
    private db: Database.Database,
    private events: Pick<GithubEvents, 'collect'> & Partial<Pick<GithubEvents, 'dispose'>>,
    private flows: () => Automation[],
    private start: (id: string, key: string, payload: GithubDelivery) => unknown,
    private report: (id: string, message: string) => void,
    private pollingSeed = '',
  ) {
    this.db.exec(`CREATE TABLE IF NOT EXISTS github_trigger_pending (
      flow_id TEXT NOT NULL,
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(flow_id, dedupe_key)
    );
    CREATE INDEX IF NOT EXISTS github_trigger_pending_flow_seq
      ON github_trigger_pending(flow_id, seq)`)
  }
  private nextPoll(id: string, now: number) {
    if (!this.pollingSeed) return now + 60_000
    const offset =
      createHash('sha256').update(`${this.pollingSeed}:${id}`).digest().readUInt32BE() % 60_000
    const next = Math.floor(now / 60_000) * 60_000 + offset
    return next > now ? next : next + 60_000
  }
  private save(id: string, state: State) {
    this.states.delete(id)
    const compact: State = state.pending.length ? { ...state, pending: [] } : state
    this.db
      .prepare(
        'INSERT INTO documents VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
      )
      .run(`github-trigger:${id}`, JSON.stringify(compact))
    this.states.set(id, compact)
  }
  private pendingCount(id: string): number {
    const cached = this.pendingCountCache.get(id)
    if (cached !== undefined) return cached
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM github_trigger_pending WHERE flow_id = ?')
      .get(id) as { cnt?: number } | undefined
    const count = Number(row?.cnt ?? 0)
    this.pendingCountCache.set(id, count)
    return count
  }
  private enqueuePendingRows(id: string, deliveries: GithubDelivery[], nowIso: string): number {
    if (!deliveries.length) return 0
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO github_trigger_pending (flow_id, dedupe_key, payload, created_at) VALUES (?, ?, ?, ?)',
    )
    let inserted = 0
    for (const delivery of deliveries) {
      const dedupeKey = `${delivery.event}:${delivery.id}`
      const res = insert.run(id, dedupeKey, JSON.stringify(delivery), nowIso)
      if (res.changes > 0) inserted += 1
    }
    if (inserted > 0) {
      this.pendingCountCache.set(id, this.pendingCount(id) + inserted)
    }
    return inserted
  }
  private clearPendingRows(id: string) {
    this.db.prepare('DELETE FROM github_trigger_pending WHERE flow_id = ?').run(id)
    this.pendingCountCache.set(id, 0)
  }
  private load(id: string): State | undefined {
    const row = this.db
      .prepare('SELECT value FROM documents WHERE id=?')
      .get(`github-trigger:${id}`)
    if (!row) return undefined
    const parsed = stateSchema.parse(JSON.parse(rowSchema.parse(row).value))
    if (parsed.pending.length > 0) {
      // Drain legacy inline pending array into row-indexed storage once (upgrade & rollback safe).
      this.db.transaction(() => {
        this.enqueuePendingRows(id, parsed.pending, new Date().toISOString())
        this.save(id, { ...parsed, pending: [] })
      })()
      return { ...parsed, pending: [] }
    }
    // Seed pendingCountCache once during load so subsequent idle ticks execute zero SQL.
    const cntRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM github_trigger_pending WHERE flow_id = ?')
      .get(id) as { cnt?: number } | undefined
    this.pendingCountCache.set(id, Number(cntRow?.cnt ?? 0))
    return parsed
  }
  private forget(id: string) {
    this.states.delete(id)
    this.pendingCountCache.delete(id)
    this.next.delete(id)
    this.signatures.delete(id)
    this.errors.delete(id)
  }
  private current(id: string, signature: string) {
    const flow = this.flows().find((flow) => flow.id === id && flow.enabled)
    const config = flow?.nodes.find(
      (node) => node.data.kind === 'trigger' && node.data.trigger === 'github',
    )?.data.github
    return !this.stopped && !!config && JSON.stringify(config) === signature
  }
  async tick(now = Date.now()) {
    if (this.busy || this.stopped) return
    this.busy = true
    try {
      const flows = this.flows()
      const enabled = new Set(
        flows
          .filter(
            (flow) =>
              flow.enabled &&
              flow.nodes.some(
                (node) => node.data.kind === 'trigger' && node.data.trigger === 'github',
              ),
          )
          .map((flow) => flow.id),
      )
      // Pausing or deleting a trigger discards queued external deliveries. Re-enable starts fresh.
      // Only a changed set of enabled triggers, or a new process, can leave stale documents.
      const reconciled = [...enabled].sort().join('\n')
      if (this.reconciled !== reconciled) {
        for (const row of this.db
          .prepare("SELECT id FROM documents WHERE id LIKE 'github-trigger:%'")
          .all()) {
          const id = z.object({ id: z.string() }).parse(row).id.slice('github-trigger:'.length)
          if (!enabled.has(id)) {
            this.db.prepare('DELETE FROM documents WHERE id=?').run(`github-trigger:${id}`)
            this.clearPendingRows(id)
          }
        }
        for (const ids of [this.states, this.next, this.signatures, this.errors])
          for (const id of ids.keys()) if (!enabled.has(id)) this.forget(id)
        this.reconciled = reconciled
      }
      for (const flow of flows) {
        if (!enabled.has(flow.id) || this.stopped) continue
        const config = flow.nodes.find((node) => node.data.kind === 'trigger')?.data.github
        if (!config) {
          this.fail(flow.id, 'Configure the GitHub trigger before enabling it.')
          continue
        }
        const signature = JSON.stringify(config)
        if (this.signatures.get(flow.id) !== signature) {
          this.next.delete(flow.id)
          this.signatures.set(flow.id, signature)
        }
        const cached = this.states.get(flow.id)
        // Nothing to poll or deliver until the next poll is due.
        if (
          cached?.signature === signature &&
          this.pendingCount(flow.id) === 0 &&
          (this.next.get(flow.id) ?? 0) > now
        )
          continue
        try {
          let state = cached ?? this.load(flow.id)
          const streamKey = githubStreamKey(config)
          if (!state) {
            state = {
              signature,
              streamKey,
              since: new Date(now).toISOString(),
              startedAt: new Date(now).toISOString(),
              pending: [],
              heads: {},
            }
            this.save(flow.id, state)
            this.pendingCountCache.set(flow.id, 0)
            if (this.pollingSeed) this.next.set(flow.id, this.nextPoll(flow.id, now))
          } else if (state.signature !== signature) {
            if (storedStreamKey(state) === streamKey) {
              // Compatible filter/metadata edit on the same repository + event stream:
              // preserve pending deliveries, cursor, and branch heads so nothing is dropped.
              state = {
                ...state,
                signature,
                streamKey,
              }
            } else {
              this.clearPendingRows(flow.id)
              state = {
                signature,
                streamKey,
                since: new Date(now).toISOString(),
                startedAt: new Date(now).toISOString(),
                pending: [],
                heads: {},
              }
            }
            this.save(flow.id, state)
            if (this.pollingSeed) this.next.set(flow.id, this.nextPoll(flow.id, now))
          }
          if ((this.next.get(flow.id) ?? 0) <= now) {
            this.next.set(flow.id, this.nextPoll(flow.id, now))
            try {
              await this.poll(flow.id, config, state, now)
              this.errors.delete(flow.id)
            } catch (error) {
              this.fail(flow.id, errorMessage(error))
            }
          }
          if (!this.current(flow.id, signature)) continue
          // Drain row-indexed pending deliveries in FIFO order with O(1) single-row deletes.
          // Skip SQL entirely when no pending rows exist for this flow.
          if (this.pendingCount(flow.id) === 0) continue
          const pendingRows = this.db
            .prepare(
              'SELECT seq, payload FROM github_trigger_pending WHERE flow_id = ? ORDER BY seq ASC',
            )
            .all(flow.id) as Array<{ seq: number; payload: string }>
          const deleteRow = this.db.prepare('DELETE FROM github_trigger_pending WHERE seq = ?')
          for (const row of pendingRows) {
            let delivery: GithubDelivery
            try {
              delivery = githubDeliverySchema.parse(JSON.parse(row.payload))
            } catch {
              deleteRow.run(row.seq)
              this.pendingCountCache.delete(flow.id)
              continue
            }
            const key = `github:${config.host}:${config.repository}:${delivery.event}:${delivery.id}`
            if (!this.db.prepare('SELECT 1 FROM deliveries WHERE key=?').get(`${flow.id}:${key}`)) {
              try {
                this.start(flow.id, key, delivery)
              } catch (error) {
                if (error instanceof HttpError && error.status === 409) break
                throw error
              }
            }
            deleteRow.run(row.seq)
            const currentCount = this.pendingCountCache.get(flow.id)
            if (currentCount !== undefined) {
              this.pendingCountCache.set(flow.id, Math.max(0, currentCount - 1))
            }
          }
        } catch (error) {
          this.fail(flow.id, errorMessage(error))
        }
      }
    } finally {
      this.busy = false
    }
  }
  private async poll(id: string, config: GithubTrigger, state: State, now: number) {
    // Overlap one minute for GitHub indexing delays; durable receipts remove duplicates.
    const since = new Date(
      Math.max(Date.parse(state.since) - 60_000, Date.parse(state.startedAt)),
    ).toISOString()
    const until = new Date(now).toISOString()
    const result = await this.events.collect(config, since, until, state.heads)
    if (!this.current(id, state.signature)) return
    const freshDeliveries: GithubDelivery[] = []
    for (const delivery of result.deliveries) {
      const key = `${delivery.event}:${delivery.id}`
      if (
        this.db
          .prepare('SELECT 1 FROM deliveries WHERE key=?')
          .get(`${id}:github:${config.host}:${config.repository}:${key}`)
      )
        continue
      freshDeliveries.push(delivery)
    }
    // Enqueue pending rows before saving cursor so even if a cursor write fails,
    // already-accepted events are still drained and receipts prevent duplicates on retry.
    if (freshDeliveries.length) {
      this.enqueuePendingRows(id, freshDeliveries, until)
    }
    state.since = until
    state.heads = result.heads
    this.save(id, state)
  }
  private fail(id: string, message: string) {
    if (this.stopped) return
    if (this.errors.get(id) !== message) this.report(id, `GitHub trigger failed: ${message}`)
    this.errors.set(id, message)
  }
  dispose() {
    this.stopped = true
    this.events.dispose?.()
  }
}
