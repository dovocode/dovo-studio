import { mutableArray, mutableStruct, decode, decodeResult } from '@dovo/protocol'
import type Database from 'better-sqlite3'
import { Effect, Schema } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import {
  errorMessage,
  runtimeFailure,
  runtimeOperation,
  RuntimeOperationError,
  type RuntimeFailure,
} from '../../errors.js'

const rowSchema = mutableStruct({
  value: Schema.String,
  updated: Schema.Number.pipe(Schema.check(Schema.isFinite())),
})

type CacheResult = {
  cachedAt?: string
  stale?: boolean
  refreshError?: string
}
type Loaded<T> = T & { cachedAt: string; stale?: boolean; refreshError?: string }

/** Fresh entries are served as is. Entries older than the fresh window are served at once and
 * refreshed behind the response, so several clients polling one source share one load. */
const FRESH_TTL = 30_000
const STALE_TTL = 300_000

export class ForgeWorkCache {
  private versions = new Map<string, number>()
  private loads = new Map<
    string,
    { promise: Promise<unknown>; interest: number; keep: boolean; source: string }
  >()
  private failures = new Map<string, { source: string; failure: RuntimeFailure; at: number }>()
  private memory = new Map<
    string,
    {
      source: string
      raw: string
      updated: number
      schema: unknown
      value: unknown
      fresh: unknown
    }
  >()
  private selectRow: Database.Statement<[string]>
  private insertRow: Database.Statement<[string, string, string, number]>
  private pruneRows: Database.Statement<[]>
  private deleteRow: Database.Statement<[string]>
  private deleteSourceRows: Database.Statement<[string]>

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS forge_work_cache (key TEXT PRIMARY KEY, source TEXT NOT NULL, value TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS forge_work_cache_source ON forge_work_cache(source);
      CREATE INDEX IF NOT EXISTS forge_work_cache_updated ON forge_work_cache(updated DESC);`)
    this.selectRow = db.prepare('SELECT value,updated FROM forge_work_cache WHERE key=?')
    this.insertRow = db.prepare(
      'INSERT OR REPLACE INTO forge_work_cache(key,source,value,updated) VALUES(?,?,?,?)',
    )
    this.pruneRows = db.prepare(
      'DELETE FROM forge_work_cache WHERE key IN (SELECT key FROM forge_work_cache ORDER BY updated DESC LIMIT -1 OFFSET 500)',
    )
    this.deleteRow = db.prepare('DELETE FROM forge_work_cache WHERE key=?')
    this.deleteSourceRows = db.prepare('DELETE FROM forge_work_cache WHERE source=?')
  }

  private rememberMemory(
    key: string,
    source: string,
    raw: string,
    updated: number,
    schema: unknown,
    value: unknown,
    fresh: unknown,
  ) {
    this.memory.delete(key)
    this.memory.set(key, { source, raw, updated, schema, value, fresh })
    while (this.memory.size > 128) {
      const oldest = this.memory.keys().next().value
      if (oldest === undefined) break
      this.memory.delete(oldest)
    }
  }

  clear() {
    const sources = decode(
      mutableArray(mutableStruct({ source: Schema.String })),
      this.db.prepare('SELECT DISTINCT source FROM forge_work_cache').all(),
    )
    for (const source of new Set([
      ...sources.map((row) => row.source),
      ...[...this.loads.values()].map((load) => load.source),
    ]))
      this.versions.set(source, (this.versions.get(source) ?? 0) + 1)
    this.db.prepare('DELETE FROM forge_work_cache').run()
    this.loads.clear()
    this.failures.clear()
    this.memory.clear()
  }

  invalidateEffect(source: string): Effect.Effect<void, RuntimeFailure> {
    return runtimeOperation(() => {
      this.versions.set(source, (this.versions.get(source) ?? 0) + 1)
      this.deleteSourceRows.run(source)
      for (const [key, value] of this.failures)
        if (value.source === source) this.failures.delete(key)
      for (const [key, value] of this.loads) if (value.source === source) this.loads.delete(key)
      for (const [key, value] of this.memory) if (value.source === source) this.memory.delete(key)
    })
  }

  invalidate(source: string): Promise<void> {
    return runClientEffect(this.invalidateEffect(source))
  }

  private read<T extends CacheResult, I>(key: string, schema: Schema.Codec<T, I>, source = '') {
    const row = decode(Schema.UndefinedOr(rowSchema), this.selectRow.get(key))
    if (!row) {
      this.memory.delete(key)
      return undefined
    }
    const mem = this.memory.get(key)
    if (mem && mem.schema === schema && mem.updated === row.updated && mem.raw === row.value) {
      this.memory.delete(key)
      this.memory.set(key, mem)
      return {
        updated: row.updated,
        value: mem.value as T,
        fresh: mem.fresh as Loaded<T>,
      }
    }
    try {
      const value = decode(schema, JSON.parse(row.value))
      const fresh: Loaded<T> = { ...value, cachedAt: new Date(row.updated).toISOString() }
      this.rememberMemory(
        key,
        source || (mem?.source ?? ''),
        row.value,
        row.updated,
        schema,
        value,
        fresh,
      )
      return { updated: row.updated, value, fresh }
    } catch {
      this.memory.delete(key)
      this.deleteRow.run(key)
      return undefined
    }
  }

  /** The stored entry without loading, for callers that decide how much to fetch. */
  peek<T extends CacheResult, I>(key: string, schema: Schema.Codec<T, I>) {
    return this.read(key, schema)
  }

  /** One in-flight load per key. A result is persisted while a caller still waits for it or
   * a background refresh asked for it; an interrupted foreground read leaves nothing behind.
   * Late results stay out of an invalidated source. */
  private start<T extends CacheResult, I>(
    options: {
      key: string
      source: string
      schema: Schema.Codec<T, I>
      load: () => Promise<T>
      validateSource: () => void
      retainLoad?: () => () => Promise<void>
    },
    background: boolean,
  ) {
    const { key, source, schema, validateSource } = options
    let entry = this.loads.get(key) as
      | { promise: Promise<Loaded<T>>; interest: number; keep: boolean; source: string }
      | undefined
    if (!entry) {
      const version = this.versions.get(source) ?? 0
      const created = { interest: 0, keep: false, source } as {
        promise: Promise<Loaded<T>>
        interest: number
        keep: boolean
        source: string
      }
      const release = options.retainLoad?.()
      created.promise = (async () => {
        const value = decode(schema, await options.load())
        validateSource()
        const updated = Date.now()
        const current = version === (this.versions.get(source) ?? 0)
        const fresh: Loaded<T> = { ...value, cachedAt: new Date(updated).toISOString() }
        if (current && (created.interest > 0 || created.keep)) {
          const raw = JSON.stringify(value)
          this.insertRow.run(key, source, raw, updated)
          this.pruneRows.run()
          this.rememberMemory(key, source, raw, updated, schema, value, fresh)
        }
        if (current) this.failures.delete(key)
        return current ? fresh : { ...fresh, stale: true }
      })()
        .catch((error: unknown) => {
          if (version === (this.versions.get(source) ?? 0)) {
            this.failures.delete(key)
            this.failures.set(key, { source, failure: runtimeFailure(error), at: Date.now() })
            if (this.failures.size > 500) {
              const oldest = this.failures.keys().next().value
              if (oldest !== undefined) this.failures.delete(oldest)
            }
          }
          throw error
        })
        .finally(async () => {
          if (this.loads.get(key) === created) this.loads.delete(key)
          await release?.()
        })
      entry = created
      this.loads.set(key, created)
    }
    if (background) entry.keep = true
    else entry.interest++
    return entry
  }

  readEffect<T extends CacheResult, I>(options: {
    key: string
    source: string
    schema: Schema.Codec<T, I>
    refresh: boolean
    load: () => Promise<T>
    validateSource: () => void
    retainLoad?: () => () => Promise<void>
    acceptCached?: (value: T) => boolean
  }): Effect.Effect<Loaded<T>, RuntimeFailure> {
    return Effect.gen({ self: this }, function* () {
      const { key, source, schema, refresh, validateSource } = options
      const stored = yield* runtimeOperation(() => this.read(key, schema, source))
      const cached =
        stored && (!options.acceptCached || options.acceptCached(stored.value)) ? stored : undefined
      yield* runtimeOperation(validateSource)
      const previous = this.failures.get(key)
      const failure =
        previous?.failure instanceof RuntimeOperationError
          ? previous.failure.cause
          : previous?.failure
      const rejected = decodeResult(mutableStruct({ status: Schema.Number }), failure)
      const blocked = rejected.success && [401, 403, 409].includes(rejected.data.status)
      if (previous && !refresh && Date.now() - previous.at < FRESH_TTL) {
        if (!cached || blocked) return yield* Effect.fail(previous.failure)
        return {
          ...cached.value,
          cachedAt: new Date(cached.updated).toISOString(),
          stale: true,
          refreshError: errorMessage(previous.failure),
        }
      }
      const age = cached ? Date.now() - cached.updated : Infinity
      if (cached && !refresh && !previous && age < FRESH_TTL) return cached.fresh
      if (cached && !refresh && !blocked && age < STALE_TTL) {
        // Serve what is known and refresh behind it; the next read sees the result.
        void this.start(options, true).promise.catch(() => undefined)
        return {
          ...cached.value,
          cachedAt: new Date(cached.updated).toISOString(),
          stale: true,
          refreshError: previous ? errorMessage(previous.failure) : undefined,
        }
      }
      const entry = this.start(options, false)
      const refreshed = yield* Effect.result(runtimeOperation(() => entry.promise)).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            entry.interest--
          }),
        ),
      )
      if (refreshed._tag === 'Success') return refreshed.success

      yield* runtimeOperation(validateSource)
      const refreshFailure =
        refreshed.failure instanceof RuntimeOperationError
          ? refreshed.failure.cause
          : refreshed.failure
      const status = decodeResult(mutableStruct({ status: Schema.Number }), refreshFailure)
      if (cached && !(status.success && [401, 403, 409].includes(status.data.status)))
        return {
          ...cached.value,
          cachedAt: new Date(cached.updated).toISOString(),
          stale: true,
          refreshError: errorMessage(refreshed.failure),
        }
      return yield* Effect.fail(refreshed.failure)
    })
  }
}
