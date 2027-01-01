import { createHash } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type Database from 'better-sqlite3'
import { Schema } from 'effect'
import {
  decode,
  decodeResult,
  defaultTaskHarness,
  modelCatalogPresentation,
  modelCatalogSchema,
  modelDiscoveryInput,
  mutableStruct,
  providerSchema,
  type AcpInstallation,
  type AgentDiscovery,
  type ModelCatalog,
} from '@dovo/protocol'
import type { AgentRegistry } from '../configuration/registry.js'

const ttl = 5 * 60_000
const staleAfter = 60_000
const executableStatTtl = 15_000
const limit = 64
const rowSchema = mutableStruct({ value: Schema.String })
const sorted = (values: Record<string, string> | undefined) =>
  Object.fromEntries(Object.entries(values ?? {}).sort(([a], [b]) => a.localeCompare(b)))

const executableFingerprints = new Map<string, { fingerprint: string; checkedAt: number }>()
let fingerprintEpoch = 0

/** Clear cached executable stats so an explicit refresh immediately re-checks CLI binaries. */
export function clearExecutableFingerprintCache() {
  executableFingerprints.clear()
  fingerprintEpoch += 1
}

export function executableFingerprintEpoch() {
  return fingerprintEpoch
}

function statExecutable(candidate: string): string | undefined {
  try {
    const info = statSync(candidate)
    if (!info.isFile()) return undefined
    const resolved = realpathSync(candidate)
    const target = resolved === candidate ? info : statSync(resolved)
    return `${resolved}\0${Math.trunc(target.mtimeMs)}\0${target.size}`
  } catch {
    return undefined
  }
}

function executableCandidates(command: string, pathEnv: string | undefined, homeDir: string) {
  const extensions =
    process.platform === 'win32' && !/\.[a-z0-9]+$/i.test(command)
      ? ['', '.exe', '.cmd', '.bat']
      : ['']
  const hasSeparator = command.includes('/') || command.includes('\\')
  if (hasSeparator) {
    return extensions.map((ext) => `${command}${ext}`)
  }
  const candidates: string[] = []
  for (const dir of (pathEnv ?? '').split(delimiter)) {
    if (!dir) continue
    for (const ext of extensions) candidates.push(join(dir, `${command}${ext}`))
  }
  if (command === 'claude' && process.platform !== 'win32') {
    candidates.push(join(homeDir, '.local', 'bin', 'claude'))
  }
  return candidates
}

/** Fingerprint the resolved CLI binary (realpath, mtime, size) without spawning a process. */
export function resolveExecutableFingerprint(
  command: string,
  pathEnv: string | undefined,
  homeDir = homedir(),
): string {
  const trimmed = command.trim()
  if (!trimmed) return ''
  const cacheKey = `${trimmed}\0${pathEnv ?? ''}\0${homeDir}`
  const now = Date.now()
  const cached = executableFingerprints.get(cacheKey)
  if (cached && now - cached.checkedAt < executableStatTtl) return cached.fingerprint
  let fingerprint = 'missing'
  for (const candidate of executableCandidates(trimmed, pathEnv, homeDir)) {
    const found = statExecutable(candidate)
    if (found) {
      fingerprint = found
      break
    }
  }
  executableFingerprints.delete(cacheKey)
  executableFingerprints.set(cacheKey, { fingerprint, checkedAt: now })
  while (executableFingerprints.size > 128) {
    const oldest = executableFingerprints.keys().next().value
    if (oldest !== undefined) executableFingerprints.delete(oldest)
  }
  return fingerprint
}

function normalizeObservedModelId(id: string) {
  return id
    .trim()
    .toLowerCase()
    .replace(/^(?:anthropic|google)\//, '')
    .replace(/\[1m\]$/, '')
    .replace(/-\d{8}$/, '')
    .replace(/^(claude-(?:opus|sonnet|haiku|fable)-)(\d+)\.(\d+)$/, '$1$2-$3')
}

function catalogContentSignature(catalog: ModelCatalog): string {
  return JSON.stringify([
    catalog.models.map((model) => [
      model.id,
      model.resolvedModel ?? '',
      model.name,
      !!model.hidden,
      !!model.isDefault,
      model.defaultReasoning ?? '',
      (model.reasoning ?? []).map((level) => level.id),
    ]),
    catalog.reasoning.map((level) => level.id),
  ])
}

const CLAUDE_ALIAS_IDS = new Set(['default', 'opus', 'sonnet', 'haiku', 'fable', 'opusplan'])

function catalogCoversObservedModel(catalog: ModelCatalog, observedModel: string): boolean {
  const normalized = normalizeObservedModelId(observedModel)
  if (!normalized) return true
  const aliases =
    normalized === 'gemini-4-helium'
      ? [normalized, 'gemini-helium']
      : normalized === 'gemini-helium'
        ? [normalized, 'gemini-4-helium']
        : [normalized]
  for (const entry of catalog.models) {
    if (aliases.includes(normalizeObservedModelId(entry.id))) return true
    if (entry.resolvedModel && aliases.includes(normalizeObservedModelId(entry.resolvedModel)))
      return true
  }
  // Older Claude CLIs only advertise alias rows without resolvedModel; avoid thrashing on each turn.
  if (
    /^claude-(?:opus|sonnet|haiku|fable)(?:-|$)/.test(normalized) &&
    catalog.models.length > 0 &&
    catalog.models.every(
      (entry) => !entry.resolvedModel && CLAUDE_ALIAS_IDS.has(entry.id.toLowerCase()),
    )
  ) {
    return true
  }
  return false
}

/** Capture the effective launch/account configuration; only its digest can reach SQLite. */
export function configuredModelCatalogKey(
  input: AgentDiscovery,
  registry: Pick<AgentRegistry, 'configure' | 'launch'> &
    Partial<Pick<AgentRegistry, 'secretGeneration'>>,
  installations: readonly AcpInstallation[] = [],
): string {
  const agent = modelDiscoveryInput(registry.configure(input))
  const launch = registry.launch(agent)
  const installation =
    agent.provider === 'acp'
      ? installations.find((item) => item.id === agent.acpInstallationId)
      : undefined
  const effectivePath = launch?.env.PATH ?? agent.env?.PATH ?? process.env.PATH
  const effectiveHome = launch?.env.HOME ?? agent.env?.HOME ?? homedir()
  const effectiveCommand =
    launch?.command || agent.endpoint || (agent.provider === 'acp' ? '' : agent.provider)
  const binaryFingerprint = effectiveCommand
    ? resolveExecutableFingerprint(effectiveCommand, effectivePath, effectiveHome)
    : ''
  return createHash('sha256')
    .update(
      JSON.stringify([
        agent,
        effectivePath,
        agent.envSecrets ? (registry.secretGeneration ?? 0) : 0,
        launch ? { command: launch.command, args: launch.args, env: sorted(launch.env) } : null,
        installation
          ? [installation.version, installation.installedAt, !!installation.needsRepair]
          : null,
        binaryFingerprint,
      ]),
    )
    .digest('hex')
}

/** Snapshot generations contain no launch paths, environment values or private ACP config. */
export function modelCatalogGenerations(
  registry: Pick<AgentRegistry, 'configure' | 'launch'>,
  installations: readonly AcpInstallation[],
  cache?: Pick<ModelCatalogCache, 'revisionFor'>,
): Record<string, string> {
  return Object.fromEntries([
    ...providerSchema.literals.map((provider) => {
      const key = configuredModelCatalogKey(defaultTaskHarness(provider), registry)
      const revision = cache?.revisionFor(key) ?? 0
      return [
        provider,
        revision > 0
          ? createHash('sha256')
              .update(JSON.stringify([key, revision]))
              .digest('hex')
          : key,
      ]
    }),
    ...installations.map((installation) => {
      const input = { ...defaultTaskHarness('acp'), acpInstallationId: installation.id }
      // Broken/changing installations still need a stable, targeted invalidation marker.
      let launch: string | null = null
      let revision = 0
      try {
        launch = configuredModelCatalogKey(input, registry, installations)
        revision = cache?.revisionFor(launch) ?? 0
      } catch {
        /* not launchable */
      }
      return [
        `acp:${installation.id}`,
        createHash('sha256')
          .update(
            JSON.stringify([
              launch,
              installation.version,
              installation.installedAt,
              !!installation.needsRepair,
              ...(revision > 0 ? [revision] : []),
            ]),
          )
          .digest('hex'),
      ]
    }),
  ])
}

/** Live results are short lived. Durable presentation is always stale and never returned by get. */
export class ModelCatalogCache {
  private entries = new Map<string, { loadedAt: number; expires: number; value: ModelCatalog }>()
  private presentations = new Map<string, ModelCatalog>()
  private pending = new Map<string, Promise<ModelCatalog>>()
  private revalidating = new Map<string, Promise<void>>()
  private contentRevisions = new Map<string, number>()
  private changeVersion = 0
  private onChanged?: () => void
  private durable = true

  constructor(private readonly db: Database.Database) {
    try {
      db.exec(
        'CREATE TABLE IF NOT EXISTS model_catalog_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL)',
      )
      this.trimStored()
    } catch {
      this.durable = false
      console.warn('Could not initialize model catalog presentation cache')
    }
  }

  get version() {
    return this.changeVersion
  }

  setOnChanged(listener: (() => void) | undefined) {
    this.onChanged = listener
  }

  revisionFor(key: string) {
    return this.contentRevisions.get(key) ?? 0
  }

  private bumpRevision(key: string) {
    this.contentRevisions.set(key, (this.contentRevisions.get(key) ?? 0) + 1)
    this.trim(this.contentRevisions)
    this.changeVersion += 1
    this.onChanged?.()
  }

  /**
   * Invalidate a cached catalog when a turn executes a concrete model ID not yet advertised in
   * the cached catalog (for example after a server-side Opus 5.6 or Gemini Helium rollout).
   */
  observeExecutedModel(key: string, modelId: string): boolean {
    const trimmed = modelId.trim()
    if (!trimmed || trimmed === 'Multiple models') return false
    const existing = this.entries.get(key)?.value ?? this.presentations.get(key)
    if (!existing?.models.length) return false
    if (catalogCoversObservedModel(existing, trimmed)) return false
    this.entries.delete(key)
    this.bumpRevision(key)
    return true
  }

  private trim<T>(entries: Map<string, T>) {
    while (entries.size > limit) {
      const oldest = entries.keys().next().value
      if (oldest !== undefined) entries.delete(oldest)
    }
  }

  private trimStored() {
    this.db
      .prepare(
        'DELETE FROM model_catalog_cache WHERE key IN (SELECT key FROM model_catalog_cache ORDER BY updated DESC, rowid DESC LIMIT -1 OFFSET ?)',
      )
      .run(limit)
  }

  /** Presentation-only endpoint with freshness metadata for delegated model discovery. */
  peekWithMeta(key: string): {
    catalog: ModelCatalog
    fresh: boolean
    updatedAt?: string
  } | null {
    const live = this.entries.get(key)
    if (live && live.expires > Date.now()) {
      return {
        catalog: modelCatalogPresentation(live.value),
        fresh: true,
        updatedAt: new Date(live.expires - ttl).toISOString(),
      }
    }
    const catalog = this.peek(key)
    if (!catalog) return null
    let updatedAt: string | undefined
    if (this.durable) {
      try {
        const row = this.db
          .prepare('SELECT updated FROM model_catalog_cache WHERE key=?')
          .get(key) as { updated?: number } | undefined
        if (typeof row?.updated === 'number' && Number.isFinite(row.updated)) {
          updatedAt = new Date(row.updated).toISOString()
        }
      } catch {
        // Metadata lookup is best-effort.
      }
    }
    return { catalog, fresh: false, ...(updatedAt ? { updatedAt } : {}) }
  }

  /** Presentation-only endpoint: no provider lookup or launch, including after restart. */
  peek(key: string): ModelCatalog | null {
    const cached = this.presentations.get(key)
    if (cached) return modelCatalogPresentation(cached)
    if (!this.durable) return null
    try {
      const row = decodeResult(
        rowSchema,
        this.db.prepare('SELECT value FROM model_catalog_cache WHERE key=?').get(key),
      )
      if (!row.success) return null
      let parsed: unknown
      try {
        parsed = JSON.parse(row.data.value)
      } catch {
        this.db.prepare('DELETE FROM model_catalog_cache WHERE key=?').run(key)
        return null
      }
      const result = decodeResult(modelCatalogSchema, parsed)
      if (!result.success || !result.data.models.length) {
        this.db.prepare('DELETE FROM model_catalog_cache WHERE key=?').run(key)
        return null
      }
      const value = modelCatalogPresentation(result.data)
      this.presentations.set(key, value)
      this.trim(this.presentations)
      return value
    } catch {
      console.warn('Could not restore model catalog presentation')
      return null
    }
  }

  private save(key: string, value: ModelCatalog) {
    const presentation = modelCatalogPresentation(value)
    this.presentations.delete(key)
    this.presentations.set(key, presentation)
    this.trim(this.presentations)
    if (!this.durable) return
    try {
      this.db.transaction(() => {
        this.db
          .prepare('INSERT OR REPLACE INTO model_catalog_cache(key,value,updated) VALUES(?,?,?)')
          .run(key, JSON.stringify(presentation), Date.now())
        this.trimStored()
      })()
    } catch {
      console.warn('Could not save model catalog presentation')
    }
  }

  private revalidateInBackground(
    key: string,
    load: () => Promise<ModelCatalog>,
    validate: () => void,
    previousSignature: string,
  ) {
    if (this.revalidating.has(key) || this.pending.has(key)) return
    if (this.pending.size + this.revalidating.size >= limit) return
    const generation = this.entries.get(key)
    const task = Promise.resolve()
      .then(load)
      .then((loaded) => {
        const value = decode(modelCatalogSchema, loaded)
        validate()
        if (
          this.entries.get(key) !== generation ||
          !value.models.length ||
          value.supplementalModelsUnavailable
        )
          return
        const now = Date.now()
        const changed = catalogContentSignature(value) !== previousSignature
        this.entries.set(key, { loadedAt: now, expires: now + ttl, value })
        this.trim(this.entries)
        this.save(key, value)
        if (changed) this.bumpRevision(key)
      })
      .catch(() => {
        // Keep the existing cached entry until hard TTL expires; foreground calls surface errors.
      })
      .finally(() => {
        this.revalidating.delete(key)
      })
    this.revalidating.set(key, task)
  }

  get(
    key: string,
    load: () => Promise<ModelCatalog>,
    refresh = false,
    validate: () => void = () => {},
  ): Promise<ModelCatalog> {
    try {
      validate()
    } catch (error) {
      return Promise.reject(error)
    }
    const running = this.pending.get(key)
    if (running)
      return running.then((value) => {
        validate()
        return value
      })
    const cached = this.entries.get(key)
    const now = Date.now()
    if (!refresh && cached && cached.expires > now) {
      if (now - cached.loadedAt >= staleAfter) {
        this.revalidateInBackground(key, load, validate, catalogContentSignature(cached.value))
      }
      return Promise.resolve(cached.value)
    }
    if (this.pending.size >= limit)
      return Promise.reject(new Error('Too many model discoveries in progress'))
    const previousCatalog = cached?.value ?? this.presentations.get(key)
    const previousSignature = previousCatalog ? catalogContentSignature(previousCatalog) : undefined
    // Failed/empty refreshes invalidate readiness, while preserving last-good display metadata.
    this.entries.delete(key)
    const request = Promise.resolve()
      .then(load)
      .then((loaded) => {
        const value = decode(modelCatalogSchema, loaded)
        validate()
        if (value.models.length && !value.supplementalModelsUnavailable) {
          const loadedAt = Date.now()
          this.entries.set(key, { loadedAt, expires: loadedAt + ttl, value })
          this.trim(this.entries)
          this.save(key, value)
          if (previousSignature && catalogContentSignature(value) !== previousSignature) {
            this.bumpRevision(key)
          }
        }
        return value
      })
      .finally(() => this.pending.delete(key))
    this.pending.set(key, request)
    return request
  }
}
