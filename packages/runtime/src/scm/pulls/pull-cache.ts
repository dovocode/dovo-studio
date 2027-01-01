import { retrievalFresh, retrievalWatching } from '../../retrieval/context.js'
import {
  pullStacks,
  pullOverviewStacks,
  stackSummary,
  type PullDetail,
  type PullSummary,
} from '@dovo/protocol'
import { mutableStruct, mutableArray } from '@dovo/protocol'
import { decode, decodeResult } from '@dovo/protocol'
import { retainUnavailableSections } from './cached-detail.js'
import type Database from 'better-sqlite3'
import { Effect, Fiber, Layer, ManagedRuntime, Schema } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import {
  pullPageSchema,
  pullStackSchema,
  pullDetailSchema,
  pullRevision,
  type PullDetailSection,
} from '@dovo/protocol'
import type { PullRequests } from './pulls.js'
import type { WorkspaceStore } from '../../storage/workspace.js'
import {
  errorMessage,
  HttpError,
  RuntimeOperationError,
  runtimeOperation,
  runtimeFailure,
  type RuntimeFailure,
} from '../../errors.js'
const rowSchema = mutableStruct({
  value: Schema.String,
  updated: Schema.Number.pipe(Schema.check(Schema.isFinite())),
})
type PullReader = {
  list: (
    cwd: string,
    state: 'open' | 'closed' | 'all',
    page: number,
    background?: boolean,
  ) => ReturnType<PullRequests['list']>
  nativeStack?: (
    cwd: string,
    number: number,
    stackNumber: number,
  ) => ReturnType<PullRequests['nativeStack']>
  detail: (cwd: string, number: number) => ReturnType<PullRequests['detail']>
  section?: (
    cwd: string,
    number: number,
    section: PullDetailSection,
  ) => ReturnType<PullRequests['detail']>
  status?: (cwd: string, number: number, background?: boolean) => ReturnType<PullRequests['detail']>
  feedback?: (cwd: string, number: number) => ReturnType<PullRequests['detail']>
}
export class PullCache {
  private pending = new Map<
    string,
    { fiber: Fiber.Fiber<unknown, RuntimeFailure>; forced: boolean }
  >()
  private executor = ManagedRuntime.make(Layer.empty)
  private invalidated = new Set<string>()
  private missing = new Map<string, { at: number; error: RuntimeFailure }>()
  private failedAt = new Map<string, number>()
  private errors = new Map<string, string>()
  private detailSequence = 0
  private acceptedDetails = new Map<string, number>()
  private acceptDetail(detail: PullDetail, scope: string, number: number, attempt: number) {
    const key = JSON.stringify([scope, number])
    if (attempt < (this.acceptedDetails.get(key) ?? 0)) return
    this.onDetail?.(detail)
    this.acceptedDetails.delete(key)
    this.acceptedDetails.set(key, attempt)
    if (this.acceptedDetails.size > 500)
      this.acceptedDetails.delete(this.acceptedDetails.keys().next().value!)
  }
  private stopped = false
  private scopes = new Map<string, string>()
  private memory = new Map<
    string,
    { raw: string; updated: number; schema: unknown; value: unknown; fresh?: unknown }
  >()
  private overviewMemo = new WeakMap<object, { key: string; value: typeof pullPageSchema.Type }>()
  private selectRow: Database.Statement<[string]>
  private insertRow: Database.Statement<[string, string, number]>
  private pruneRows: Database.Statement<[]>
  private deleteRow: Database.Statement<[string]>
  constructor(
    private db: Database.Database,
    private pulls: PullReader & { forDestination?: (destination: string) => PullReader },
    _store: WorkspaceStore,
    private identity?: (cwd: string, refresh: boolean) => Promise<string>,
    private onDetail?: (detail: PullDetail) => void,
  ) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS pull_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS pull_cache_aliases (cwd TEXT NOT NULL, scope TEXT NOT NULL, PRIMARY KEY(cwd,scope))',
    )
    if (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pull_cache_scopes'")
        .get()
    )
      db.transaction(() => {
        db.exec(
          'INSERT OR IGNORE INTO pull_cache_aliases(cwd,scope) SELECT cwd,scope FROM pull_cache_scopes; DROP TABLE pull_cache_scopes',
        )
      })()
    this.selectRow = db.prepare('SELECT value,updated FROM pull_cache WHERE key=?')
    this.insertRow = db.prepare(
      'INSERT OR REPLACE INTO pull_cache(key,value,updated) VALUES(?,?,?)',
    )
    this.pruneRows = db.prepare(
      'DELETE FROM pull_cache WHERE key IN (SELECT key FROM pull_cache ORDER BY updated DESC LIMIT -1 OFFSET 500)',
    )
    this.deleteRow = db.prepare('DELETE FROM pull_cache WHERE key=?')
  }
  private rememberMemory(
    key: string,
    raw: string,
    updated: number,
    schema: unknown,
    value: unknown,
    fresh?: unknown,
  ) {
    this.memory.delete(key)
    this.memory.set(key, { raw, updated, schema, value, fresh })
    while (this.memory.size > 128) {
      const oldest = this.memory.keys().next().value
      if (oldest === undefined) break
      this.memory.delete(oldest)
    }
  }
  private rejectCachedFallback(error: unknown): boolean {
    if (error instanceof RuntimeOperationError) return this.rejectCachedFallback(error.cause)
    const parsed = decodeResult(mutableStruct({ status: Schema.Number }), error)
    return parsed.success && [401, 403, 409].includes(parsed.data.status)
  }
  private validateDestination(result: { destination?: string }, scope: string) {
    if (result.destination !== undefined && result.destination !== scope)
      throw new HttpError(
        409,
        'This integration destination changed during the read. Refresh before continuing.',
      )
  }
  private rememberScope(cwd: string, scope: string) {
    if (this.scopes.get(cwd) === scope) return
    this.scopes.set(cwd, scope)
    this.db
      .prepare('INSERT OR IGNORE INTO pull_cache_aliases(cwd,scope) VALUES(?,?)')
      .run(cwd, scope)
  }
  private readEffect<T extends { cachedAt?: string; stale?: boolean; refreshError?: string }, I>(
    key: string,
    schema: Schema.Codec<T, I>,
    fetch: () => Promise<T>,
    force: boolean,
    reconcile?: (fresh: T, cached?: T) => T,
    ttl = 120_000,
    acceptCached?: (value: T) => boolean,
    live = false,
  ): Effect.Effect<T, RuntimeFailure> {
    return Effect.gen({ self: this }, function* () {
      if (this.stopped && force)
        return yield* Effect.fail(runtimeFailure(new Error('Pull cache is closed')))
      const row = yield* runtimeOperation(() =>
        decode(Schema.UndefinedOr(rowSchema), this.selectRow.get(key)),
      )
      let cached: T | undefined
      let cachedFresh: T | undefined
      if (row) {
        const mem = this.memory.get(key)
        if (mem && mem.schema === schema && mem.updated === row.updated && mem.raw === row.value) {
          this.memory.delete(key)
          this.memory.set(key, mem)
          cached = mem.value as T
          cachedFresh = mem.fresh as T | undefined
        } else {
          const parsed = yield* Effect.result(
            runtimeOperation(() => decode(schema, JSON.parse(row.value))),
          )
          if (parsed._tag === 'Success') {
            cached = parsed.success
            cachedFresh = !cached.stale
              ? {
                  ...cached,
                  cachedAt: cached.cachedAt ?? new Date(row.updated).toISOString(),
                  stale: false,
                  refreshError: undefined,
                }
              : undefined
            this.rememberMemory(key, row.value, row.updated, schema, cached, cachedFresh)
          } else {
            this.memory.delete(key)
            yield* runtimeOperation(() => this.deleteRow.run(key))
          }
        }
      } else this.memory.delete(key)
      if (cached && acceptCached && !acceptCached(cached)) {
        cached = undefined
        cachedFresh = undefined
      }
      const refresh: Effect.Effect<T, RuntimeFailure> = Effect.suspend(() => {
        if (this.stopped) return Effect.fail(runtimeFailure(new Error('Pull cache is closed')))
        const existing = this.pending.get(key)
        if (existing) {
          // A manual refresh must not reuse the background snapshot it is replacing.
          if (force && !existing.forced)
            return Fiber.await(existing.fiber).pipe(Effect.andThen(refresh))
          return Fiber.join(existing.fiber).pipe(
            Effect.flatMap((value) => runtimeOperation(() => decode(schema, value))),
          )
        }
        const worker = Effect.gen({ self: this }, function* () {
          // Register ownership before a synchronous SDK failure can finish this worker.
          yield* Effect.yieldNow
          const started = Date.now()
          const fetched = yield* runtimeOperation(() => retrievalFresh(force || live, fetch))
          return yield* runtimeOperation(() => {
            const updated = Date.now()
            const value = {
              ...(reconcile ? reconcile(fetched, cached) : fetched),
              cachedAt: fetched.cachedAt ?? new Date(updated).toISOString(),
              stale: this.invalidated.has(key),
            }
            const raw = JSON.stringify(value)
            this.insertRow.run(key, raw, started)
            this.pruneRows.run()
            const fresh = !value.stale
              ? { ...value, stale: false, refreshError: undefined }
              : undefined
            this.rememberMemory(key, raw, started, schema, value, fresh)
            this.missing.delete(key)
            this.errors.delete(key)
            this.failedAt.delete(key)
            return fresh ?? value
          })
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              const cause = error instanceof RuntimeOperationError ? error.cause : error
              const status = decodeResult(mutableStruct({ status: Schema.Number }), cause)
              this.missing.delete(key)
              if (status.success && status.data.status === 404) {
                this.missing.set(key, { at: Date.now(), error })
                while (this.missing.size > 500)
                  this.missing.delete(this.missing.keys().next().value!)
              }
              this.errors.set(key, errorMessage(error))
              this.failedAt.set(key, Date.now())
              if (this.errors.size > 500) {
                const oldest = this.errors.keys().next().value
                if (oldest) {
                  this.errors.delete(oldest)
                  this.failedAt.delete(oldest)
                }
              }
            }),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              this.pending.delete(key)
              this.invalidated.delete(key)
            }),
          ),
          Effect.uninterruptible,
        )
        const fiber = this.executor.runFork(worker)
        this.pending.set(key, { fiber, forced: force })
        return Fiber.join(fiber)
      })
      const stale = !!cached?.stale || (!!row && Date.now() - row.updated >= ttl)
      const missing = this.missing.get(key)
      // Confirmed missing PRs are credential/destination scoped; an explicit refresh bypasses this.
      if (!force && missing && Date.now() - missing.at < 30 * 60_000)
        return cached && row
          ? {
              ...cached,
              cachedAt: cached.cachedAt ?? new Date(row.updated).toISOString(),
              stale: true,
              refreshError: errorMessage(missing.error),
            }
          : yield* Effect.fail(missing.error)
      if (cached && row && !force) {
        const failedAt = this.failedAt.get(key)
        const canRefresh =
          !this.stopped && stale && (failedAt === undefined || Date.now() - failedAt >= 60000)
        if (canRefresh && live)
          return yield* refresh.pipe(
            Effect.catch((error) =>
              this.rejectCachedFallback(error)
                ? Effect.fail(error)
                : Effect.succeed({ ...cached, stale: true, refreshError: errorMessage(error) }),
            ),
          )
        if (canRefresh) this.executor.runFork(refresh.pipe(Effect.ignore)) // Failure is retained for the next cached response.
        const refreshError = this.errors.get(key)
        if (!stale && !refreshError && cachedFresh) return cachedFresh
        return {
          ...cached,
          cachedAt: cached.cachedAt ?? new Date(row.updated).toISOString(),
          stale,
          refreshError,
        }
      }
      const failedAt = this.failedAt.get(key)
      if (!cached && !force && failedAt !== undefined && Date.now() - failedAt < 60000)
        return yield* Effect.fail(
          runtimeFailure(new Error(this.errors.get(key) ?? 'PR refresh temporarily unavailable')),
        )
      return yield* refresh.pipe(
        Effect.catch((error) =>
          cached && row && !this.rejectCachedFallback(error)
            ? Effect.succeed({
                ...cached,
                cachedAt: cached.cachedAt ?? new Date(row.updated).toISOString(),
                stale: true,
                refreshError: errorMessage(error),
              })
            : Effect.fail(error),
        ),
      )
    })
  }
  listEffect(
    cwd: string,
    state: 'open' | 'closed' | 'all',
    page: number,
    force = false,
    background = false,
    expectedScope?: string,
    source?: { identity: () => Promise<string>; reader: PullReader },
  ) {
    return Effect.gen({ self: this }, function* () {
      const identify = source?.identity ?? this.identity
      const scope = identify
        ? yield* runtimeOperation(() =>
            identify(cwd, force && !background && expectedScope === undefined),
          )
        : cwd
      if (expectedScope !== undefined && scope !== expectedScope)
        throw new HttpError(
          409,
          'This integration reader account or destination changed. Refresh before continuing.',
        )
      this.rememberScope(cwd, scope)
      return yield* this.readEffect(
        JSON.stringify(['list', scope, state, page]),
        pullPageSchema,
        async () => {
          const result = await (
            source?.reader ??
            this.pulls.forDestination?.(scope) ??
            this.pulls
          ).list(cwd, state, page, background)
          this.validateDestination(result, scope)
          return result
        },
        force,
      )
    })
  }
  /** Reuse bounded, credential-scoped list caches instead of loading every PR detail. */
  stackCatalogEffect(
    cwd: string,
    force = false,
    seed?: typeof pullPageSchema.Type,
    expectedScope?: string,
  ) {
    return Effect.gen({ self: this }, function* () {
      const pulls: PullSummary[] = []
      let complete = false
      let warning: string | undefined
      for (let page = 1; page <= 10; page++) {
        const result = yield* Effect.result(
          page === 1 && seed?.page === 1
            ? Effect.succeed(seed)
            : this.listEffect(cwd, 'open', page, force, false, expectedScope ?? seed?.destination),
        )
        if (result._tag === 'Failure') {
          warning = errorMessage(result.failure)
          break
        }
        const value = result.success
        pulls.push(...value.pulls)
        if (value.stale || value.refreshError)
          warning = value.refreshError ?? 'Stack information is cached.'
        if (!value.hasMore) {
          complete = !warning
          break
        }
        if (!value.pulls.length) break
      }
      if (!complete && !warning)
        warning = 'Stack information is partial. Only the first 10 pages of open PRs were checked.'
      return { pulls, complete, warning }
    })
  }
  overviewEffect(
    cwd: string,
    state: 'open' | 'closed' | 'all',
    page: number,
    force = false,
    expectedScope?: string,
    source?: { identity: () => Promise<string>; reader: PullReader },
  ) {
    return Effect.gen({ self: this }, function* () {
      // Decorate only this page; overview reads must not fetch a stack catalog.
      const result = yield* this.listEffect(cwd, state, page, force, false, expectedScope, source)
      const memoKey = `${state}:${page}`
      const memo = this.overviewMemo.get(result)
      if (memo && memo.key === memoKey) return memo.value
      const pulls = pullOverviewStacks(
        result.pulls,
        state === 'open' && page === 1 && !result.hasMore && !result.stale && !result.refreshError,
      )
      const value = {
        ...result,
        pulls,
      }
      this.overviewMemo.set(result, { key: memoKey, value })
      return value
    })
  }
  stackEffect(
    cwd: string,
    number: number,
    force = false,
    expectedScope?: string,
    nativeNumber?: number,
  ) {
    return Effect.gen({ self: this }, function* () {
      if (nativeNumber) {
        const identify = this.identity
        const scope = identify ? yield* runtimeOperation(() => identify(cwd, false)) : cwd
        if (expectedScope !== undefined && scope !== expectedScope)
          throw new HttpError(
            409,
            'This integration reader account or destination changed. Refresh before continuing.',
          )
        const reader = this.pulls.forDestination?.(scope) ?? this.pulls
        const read = reader.nativeStack
        if (read) {
          const result = yield* Effect.result(
            this.readEffect(
              JSON.stringify(['native-stack', scope, number, nativeNumber]),
              mutableStruct({
                stack: Schema.optional(pullStackSchema),
                cachedAt: Schema.optional(Schema.String),
                stale: Schema.optional(Schema.Boolean),
                refreshError: Schema.optional(Schema.String),
              }),
              async () => ({ stack: await read.call(reader, cwd, number, nativeNumber) }),
              force,
              undefined,
              60_000,
            ),
          )
          if (result._tag === 'Failure') {
            if (this.rejectCachedFallback(result.failure)) return yield* Effect.fail(result.failure)
            return {
              stack: undefined,
              warning: `Native stack unavailable: ${errorMessage(result.failure)}`,
            }
          }
          return {
            stack: result.success.stack,
            warning: result.success.stale
              ? (result.success.refreshError ?? 'Stack information is cached.')
              : undefined,
          }
        }
      }
      const catalog = yield* this.stackCatalogEffect(cwd, force, undefined, expectedScope)
      return {
        stack: pullStacks(catalog.pulls, catalog.complete).get(number),
        warning: catalog.warning,
      }
    })
  }
  stack(cwd: string, number: number, force = false) {
    return runClientEffect(this.stackEffect(cwd, number, force))
  }
  detailWithStackEffect(cwd: string, number: number, force = false, expectedScope?: string) {
    return Effect.gen({ self: this }, function* () {
      const detail = yield* this.detailEffect(cwd, number, force, expectedScope)
      if (detail.pull.state !== 'open')
        return { ...detail, stack: undefined, pull: { ...detail.pull, stack: undefined } }
      const { stack, warning } = yield* this.stackEffect(
        cwd,
        number,
        force,
        expectedScope ?? detail.destination,
        detail.pull.stack?.nativeNumber,
      )
      return {
        ...detail,
        stack,
        pull: {
          ...detail.pull,
          stack: stack ? stackSummary(stack) : warning ? detail.pull.stack : undefined,
        },
        warnings: [...detail.warnings, ...(warning ? [warning] : [])],
      }
    })
  }
  list(
    cwd: string,
    state: 'open' | 'closed' | 'all',
    page: number,
    force = false,
    background = false,
  ) {
    return runClientEffect(this.listEffect(cwd, state, page, force, background))
  }
  detailEffect(cwd: string, number: number, force = false, expectedScope?: string) {
    return Effect.gen({ self: this }, function* () {
      const identify = this.identity
      const scope = identify
        ? yield* runtimeOperation(() => identify(cwd, force && expectedScope === undefined))
        : cwd
      if (expectedScope !== undefined && scope !== expectedScope)
        throw new HttpError(
          409,
          'This integration reader account or destination changed. Refresh before continuing.',
        )
      this.rememberScope(cwd, scope)
      let attempt = 0
      return yield* this.readEffect(
        JSON.stringify(['detail', scope, number]),
        pullDetailSchema,
        async () => {
          attempt = ++this.detailSequence
          const result = await (this.pulls.forDestination?.(scope) ?? this.pulls).detail(
            cwd,
            number,
          )
          this.validateDestination(result, scope)
          return result
        },
        force,
        (fresh, cached) => {
          const detail = retainUnavailableSections(fresh, cached)
          this.acceptDetail(detail, scope, number, attempt)
          return detail
        },
        300_000,
      )
    })
  }
  sectionEffect(
    cwd: string,
    number: number,
    section: PullDetailSection,
    force = false,
    expectedScope?: string,
    revision?: string,
    source?: { identity: () => Promise<string>; reader: PullReader },
  ): Effect.Effect<PullDetail, RuntimeFailure> {
    return Effect.gen({ self: this }, function* () {
      const identify = source?.identity ?? this.identity
      const scope = identify
        ? yield* runtimeOperation(() => identify(cwd, force && expectedScope === undefined))
        : cwd
      if (expectedScope !== undefined && scope !== expectedScope)
        throw new HttpError(
          409,
          'This integration reader account or destination changed. Refresh before continuing.',
        )
      this.rememberScope(cwd, scope)
      let attempt = 0
      return yield* this.readEffect(
        JSON.stringify(['section', scope, number, section]),
        pullDetailSchema,
        async () => {
          attempt = ++this.detailSequence
          const reader = source?.reader ?? this.pulls.forDestination?.(scope) ?? this.pulls
          if (section === 'stack') {
            const detail = await runClientEffect(
              this.sectionEffect(cwd, number, 'overview', false, scope, revision, source),
            )
            if (detail.pull.state !== 'open') return detail
            const { stack, warning } = await runClientEffect(
              this.stackEffect(cwd, number, force, scope, detail.pull.stack?.nativeNumber),
            )
            return {
              ...detail,
              stack,
              pull: {
                ...detail.pull,
                stack: stack ? stackSummary(stack) : warning ? detail.pull.stack : undefined,
              },
              warnings: warning ? [warning] : [],
            }
          }
          const result = await (reader.section
            ? reader.section(cwd, number, section)
            : reader.detail(cwd, number))
          this.validateDestination(result, scope)
          return result
        },
        force,
        (fresh, cached) => {
          const detail = retainUnavailableSections(fresh, cached)
          if (section === 'changes') this.acceptDetail(detail, scope, number, attempt)
          return detail
        },
        section === 'changes'
          ? 300_000
          : section === 'status' || section === 'checks'
            ? 10_000
            : 60_000,
        revision ? (detail) => pullRevision(detail) === revision : undefined,
        section === 'status' || section === 'checks',
      )
    })
  }
  detail(cwd: string, number: number, force = false) {
    return runClientEffect(this.detailEffect(cwd, number, force))
  }
  /** Feedback watches share a credential-scoped cache without loading files or annotations. */
  feedback(
    cwd: string,
    number: number,
    force = false,
    background = false,
    target?: { identity: () => Promise<string>; feedback: NonNullable<PullReader['feedback']> },
  ) {
    return runClientEffect(
      Effect.gen({ self: this }, function* () {
        const identify = this.identity
        const scope = target
          ? yield* runtimeOperation(() => target.identity())
          : identify
            ? yield* runtimeOperation(() => identify(cwd, false))
            : cwd
        this.rememberScope(cwd, scope)
        return yield* this.readEffect(
          JSON.stringify(['feedback', scope, number]),
          pullDetailSchema,
          () =>
            retrievalWatching(async () => {
              const reader = this.pulls.forDestination?.(scope) ?? this.pulls
              const result = await (target
                ? target.feedback(cwd, number)
                : reader.feedback
                  ? reader.feedback(cwd, number)
                  : reader.detail(cwd, number))
              this.validateDestination(result, scope)
              return result
            }, background),
          force,
          retainUnavailableSections,
        )
      }),
    )
  }
  status(cwd: string, number: number, force = false, background = false) {
    return runClientEffect(
      Effect.gen({ self: this }, function* () {
        const identify = this.identity
        const scope = identify ? yield* runtimeOperation(() => identify(cwd, false)) : cwd
        this.rememberScope(cwd, scope)
        return yield* this.readEffect(
          JSON.stringify(['status', scope, number]),
          pullDetailSchema,
          async () => {
            const reader = this.pulls.forDestination?.(scope) ?? this.pulls
            const result = await (reader.status
              ? reader.status(cwd, number, background)
              : reader.detail(cwd, number))
            this.validateDestination(result, scope)
            return result
          },
          force,
        )
      }),
    )
  }
  invalidateAll() {
    this.invalidate()
  }
  invalidate(cwd?: string, number?: number) {
    // Worktree aliases survive a runtime restart, even before this checkout is read again.
    const saved = decode(
      mutableArray(mutableStruct({ scope: Schema.String })),
      cwd === undefined
        ? []
        : this.db.prepare('SELECT scope FROM pull_cache_aliases WHERE cwd=?').all(cwd),
    )
    const scopes = new Set([cwd, ...saved.map((entry) => entry.scope)])
    const matches = (key: string) => {
      try {
        const parsed = decodeResult(
          Schema.TupleWithRest(Schema.Tuple([Schema.String, Schema.String, Schema.Unknown]), [
            Schema.Unknown,
          ]),
          JSON.parse(key),
        )
        return (
          parsed.success &&
          (cwd === undefined || scopes.has(parsed.data[1])) &&
          (parsed.data[0] === 'list' ||
            ((parsed.data[0] === 'section' ||
              parsed.data[0] === 'detail' ||
              parsed.data[0] === 'status' ||
              parsed.data[0] === 'feedback' ||
              parsed.data[0] === 'native-stack') &&
              (number === undefined || parsed.data[2] === number)))
        )
      } catch {
        return false // Ignore corrupt cache keys; they are not workspace records.
      }
    }
    const keys = decode(
      mutableArray(mutableStruct({ key: Schema.String })),
      this.db.prepare('SELECT key FROM pull_cache').all(),
    )
      .map((row) => row.key)
      .filter(matches)
    if (keys.length) {
      // Mark matching rows stale directly in SQLite only when not already stale,
      // avoiding parsing/rewriting every cached PR JSON blob on repeated invalidations.
      const markStale = this.db.prepare(
        "UPDATE pull_cache SET value = json_set(value, '$.stale', json('true')) WHERE key = ? AND json_valid(value) = 1 AND json_extract(value, '$.stale') IS NOT 1",
      )
      const deleteInvalid = this.db.prepare(
        'DELETE FROM pull_cache WHERE key = ? AND json_valid(value) = 0',
      )
      this.db.transaction(() => {
        for (const key of keys) {
          this.memory.delete(key)
          deleteInvalid.run(key)
          markStale.run(key)
          this.errors.delete(key)
          this.failedAt.delete(key)
        }
      })()
    }
    for (const key of this.memory.keys()) if (matches(key)) this.memory.delete(key)
    for (const key of this.missing.keys()) if (matches(key)) this.missing.delete(key)
    for (const key of this.errors.keys()) if (matches(key)) this.errors.delete(key)
    for (const key of this.failedAt.keys()) if (matches(key)) this.failedAt.delete(key)
    for (const key of this.pending.keys()) if (matches(key)) this.invalidated.add(key)
  }
  disposeEffect() {
    return Effect.gen({ self: this }, function* () {
      this.stopped = true
      yield* Effect.forEach(this.pending.values(), ({ fiber }) => Fiber.await(fiber), {
        discard: true,
      })
      yield* runtimeOperation(() => this.executor.dispose())
    }).pipe(Effect.uninterruptible)
  }
  dispose() {
    return runClientEffect(this.disposeEffect())
  }
}
