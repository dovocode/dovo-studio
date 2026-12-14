import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { Schema } from 'effect'
import {
  compileUrlPattern,
  findMatchingPattern,
  hostAndParentDomains,
  matchesUrlPattern,
  normalizeHostname,
  normalizeUrlForPolicy,
  type CompiledUrlPattern,
  type NormalizedUrl,
} from './browser-policy-patterns.js'

export const MAX_REPUTATION_FILE_BYTES = 16 * 1024 * 1024
export const MAX_REPUTATION_ENTRIES = 250_000
export const MAX_REPUTATION_FEEDS = 32

const CONTROL_CHARS = /\p{Cc}/u
const WORLD_WRITABLE_BIT = 0o002
const SHA256_HEX = /^[a-f0-9]{64}$/i

const HOSTS_BOILERPLATE = new Set([
  'localhost',
  'localhost.localdomain',
  'local',
  'broadcasthost',
  'ip6-localhost',
  'ip6-loopback',
  'ip6-localnet',
  'ip6-mcastprefix',
  'ip6-allnodes',
  'ip6-allrouters',
  'ip6-allhosts',
  '0.0.0.0',
  '127.0.0.1',
])

export const reputationCategorySchema = Schema.Literals([
  'malware',
  'phishing',
  'unwanted',
  'blocked',
])
export type ReputationCategory = Schema.Schema.Type<typeof reputationCategorySchema>

export const reputationFeedFormatSchema = Schema.Literals(['auto', 'json', 'hosts', 'lines'])
export type ReputationFeedFormat = Schema.Schema.Type<typeof reputationFeedFormatSchema>

export const reputationFeedConfigSchema = Schema.Struct({
  id: Schema.optional(Schema.String),
  path: Schema.String,
  format: Schema.optional(reputationFeedFormatSchema),
  category: Schema.optional(reputationCategorySchema),
})
export type ReputationFeedConfig = Schema.Schema.Type<typeof reputationFeedConfigSchema>

const reputationJsonEntrySchema = Schema.Struct({
  pattern: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  host: Schema.optional(Schema.String),
  sha256: Schema.optional(Schema.String),
  category: Schema.optional(reputationCategorySchema),
  reason: Schema.optional(Schema.String),
})

export const reputationJsonFeedSchema = Schema.Struct({
  version: Schema.Literals([1]),
  name: Schema.optional(Schema.String),
  updatedAt: Schema.optional(Schema.String),
  entries: Schema.Array(reputationJsonEntrySchema),
})
export type ReputationJsonFeed = Schema.Schema.Type<typeof reputationJsonFeedSchema>

export type PolicyFileStat = {
  isFile: () => boolean
  isSymbolicLink: () => boolean
  mode: number
  size: number
  mtimeMs: number
  ino?: number
}

export type PolicyFsAdapter = {
  lstatSync: (filePath: string) => PolicyFileStat
  readFileSync: (filePath: string, encoding: 'utf8') => string
}

export const defaultPolicyFs: PolicyFsAdapter = {
  lstatSync: (filePath) => lstatSync(filePath),
  readFileSync: (filePath, encoding) => readFileSync(filePath, encoding),
}

export type FileFingerprint = {
  path: string
  exists: boolean
  size?: number
  mtimeMs?: number
  ino?: number
}

export type ReputationEntryMeta = {
  feedId: string
  category: ReputationCategory
  reason?: string
  matchedEntry: string
}

export type ReputationMatch = {
  feedId: string
  category: ReputationCategory
  reason?: string
  matchedEntry: string
  matchType: 'host' | 'subdomain' | 'url' | 'url_prefix' | 'sha256'
}

export type LoadedFeedSummary = {
  id: string
  path: string
  format: Exclude<ReputationFeedFormat, 'auto'>
  entryCount: number
  updatedAt?: string
}

export type OfflineReputationIndex = {
  feeds: LoadedFeedSummary[]
  fingerprints: FileFingerprint[]
  entryCount: number
  errors: string[]
  match: (url: NormalizedUrl) => ReputationMatch | undefined
}

export type LoadReputationOptions = {
  /** Directory containing the parent policy file (used to contain relative feed paths). */
  baseDir?: string
  platform?: NodeJS.Platform
  fs?: PolicyFsAdapter
  allowlist?: readonly CompiledUrlPattern[]
}

function pathApi(platform: NodeJS.Platform) {
  return platform === 'win32' ? win32 : posix
}

function isCleanAbsolutePath(filePath: string, platform: NodeJS.Platform): boolean {
  if (!filePath || CONTROL_CHARS.test(filePath)) return false
  const trimmed = filePath.trim()
  if (platform === 'win32') {
    if (!/^[A-Za-z]:[\\/]/.test(trimmed)) return false
    return !trimmed.split(/[\\/]+/).includes('..')
  }
  if (!trimmed.startsWith('/')) return false
  return !trimmed.split('/').includes('..')
}

export function resolveSafeFeedPath(
  configuredPath: string,
  baseDir: string | undefined,
  platform: NodeJS.Platform,
): { ok: true; path: string } | { ok: false; error: string } {
  if (typeof configuredPath !== 'string') {
    return { ok: false, error: 'Reputation feed path must be a string.' }
  }
  const trimmed = configuredPath.trim()
  if (!trimmed || CONTROL_CHARS.test(trimmed)) {
    return { ok: false, error: 'Reputation feed path is empty or contains control characters.' }
  }
  const api = pathApi(platform)
  if (api.isAbsolute(trimmed)) {
    if (!isCleanAbsolutePath(trimmed, platform)) {
      return {
        ok: false,
        error: `Reputation feed path must be a clean absolute path without traversal: ${trimmed}`,
      }
    }
    return { ok: true, path: api.normalize(trimmed) }
  }
  if (!baseDir) {
    return {
      ok: false,
      error: `Relative reputation feed path requires a base policy directory: ${trimmed}`,
    }
  }
  const normalizedBase = api.normalize(baseDir)
  const resolved = api.resolve(normalizedBase, trimmed)
  const rel = api.relative(normalizedBase, resolved)
  if (!rel || rel.startsWith('..') || api.isAbsolute(rel)) {
    return {
      ok: false,
      error: `Relative reputation feed path escapes the policy directory: ${trimmed}`,
    }
  }
  return { ok: true, path: resolved }
}

export function fingerprintFile(
  filePath: string,
  fs: PolicyFsAdapter = defaultPolicyFs,
): FileFingerprint {
  try {
    const stat = fs.lstatSync(filePath)
    return {
      path: filePath,
      exists: true,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      ino: stat.ino,
    }
  } catch {
    return { path: filePath, exists: false }
  }
}

export function fingerprintsMatch(
  left: readonly FileFingerprint[],
  right: readonly FileFingerprint[],
): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) {
    const a = left[i]!
    const b = right[i]!
    if (
      a.path !== b.path ||
      a.exists !== b.exists ||
      a.size !== b.size ||
      a.mtimeMs !== b.mtimeMs ||
      a.ino !== b.ino
    ) {
      return false
    }
  }
  return true
}

export function readSafeLocalFile(
  filePath: string,
  options: {
    maxBytes: number
    platform: NodeJS.Platform
    fs: PolicyFsAdapter
    label: string
  },
):
  | { ok: true; content: string; stat: PolicyFileStat }
  | { ok: false; code?: string; error: string } {
  let stat: PolicyFileStat
  try {
    stat = options.fs.lstatSync(filePath)
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        ? error.code
        : undefined
    return {
      ok: false,
      code,
      error: `${options.label} could not be accessed (${code ?? 'read error'}).`,
    }
  }
  if (stat.isSymbolicLink()) {
    return { ok: false, error: `${options.label} must not be a symbolic link.` }
  }
  if (!stat.isFile()) {
    return { ok: false, error: `${options.label} must be a regular file.` }
  }
  if (options.platform !== 'win32' && (stat.mode & WORLD_WRITABLE_BIT) !== 0) {
    return { ok: false, error: `${options.label} must not be world-writable.` }
  }
  if (stat.size > options.maxBytes) {
    return {
      ok: false,
      error: `${options.label} exceeds the ${options.maxBytes}-byte size limit.`,
    }
  }
  try {
    const content = options.fs.readFileSync(filePath, 'utf8')
    if (Buffer.byteLength(content, 'utf8') > options.maxBytes) {
      return {
        ok: false,
        error: `${options.label} exceeds the ${options.maxBytes}-byte size limit.`,
      }
    }
    return { ok: true, content, stat }
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        ? error.code
        : undefined
    return {
      ok: false,
      code,
      error: `${options.label} could not be read (${code ?? 'read error'}).`,
    }
  }
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

type IndexTables = {
  hosts: Map<string, ReputationEntryMeta>
  subdomainsOnly: Map<string, ReputationEntryMeta>
  exactUrls: Map<string, ReputationEntryMeta>
  urlPrefixesByHost: Map<string, Array<{ pattern: CompiledUrlPattern; meta: ReputationEntryMeta }>>
  sha256Hashes: Map<string, ReputationEntryMeta>
  entryCount: number
}

function addHostEntry(
  tables: IndexTables,
  rawHost: string,
  meta: ReputationEntryMeta,
): { ok: true } | { ok: false; error: string } {
  const trimmed = rawHost.trim()
  const subdomainsOnly = trimmed.startsWith('*.')
  const candidate = subdomainsOnly ? trimmed.slice(2) : trimmed
  const normalized = normalizeHostname(candidate)
  if (!normalized) {
    return { ok: false, error: `Invalid reputation host entry: ${rawHost}` }
  }
  const target = subdomainsOnly ? tables.subdomainsOnly : tables.hosts
  if (!target.has(normalized)) {
    target.set(normalized, meta)
    tables.entryCount++
  }
  return { ok: true }
}

function addUrlOrPatternEntry(
  tables: IndexTables,
  rawInput: string,
  meta: ReputationEntryMeta,
  treatAsExactUrl: boolean,
): { ok: true } | { ok: false; error: string } {
  const trimmed = rawInput.trim()
  if (!trimmed || CONTROL_CHARS.test(trimmed)) {
    return { ok: false, error: `Invalid reputation entry: ${rawInput}` }
  }
  if (treatAsExactUrl && !trimmed.endsWith('*')) {
    const normalized = normalizeUrlForPolicy(trimmed)
    if (!normalized || (normalized.protocol !== 'http:' && normalized.protocol !== 'https:')) {
      return { ok: false, error: `Invalid reputation URL entry: ${rawInput}` }
    }
    if (!tables.exactUrls.has(normalized.canonical)) {
      tables.exactUrls.set(normalized.canonical, meta)
      tables.entryCount++
    }
    return { ok: true }
  }

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
  if (!hasScheme && !trimmed.includes('/') && !trimmed.includes('?') && !trimmed.includes(':')) {
    return addHostEntry(tables, trimmed, meta)
  }

  const compiled = compileUrlPattern(trimmed)
  if (!compiled || compiled.wildcardAll || !compiled.host) {
    return { ok: false, error: `Unsupported reputation pattern (must target a host): ${rawInput}` }
  }
  // If it's a plain host pattern with no scheme/port/path/query, store in fast O(1) host set.
  if (
    !compiled.scheme &&
    compiled.port === undefined &&
    compiled.pathPrefix === undefined &&
    compiled.queryPrefix === undefined &&
    compiled.matchSubdomains
  ) {
    const target = compiled.subdomainsOnly ? tables.subdomainsOnly : tables.hosts
    if (!target.has(compiled.host)) {
      target.set(compiled.host, meta)
      tables.entryCount++
    }
    return { ok: true }
  }

  const bucket = tables.urlPrefixesByHost.get(compiled.host) ?? []
  bucket.push({ pattern: compiled, meta })
  tables.urlPrefixesByHost.set(compiled.host, bucket)
  tables.entryCount++
  return { ok: true }
}

function addSha256Entry(
  tables: IndexTables,
  rawHash: string,
  meta: ReputationEntryMeta,
): { ok: true } | { ok: false; error: string } {
  const cleaned = rawHash.trim().toLowerCase()
  if (!SHA256_HEX.test(cleaned)) {
    return { ok: false, error: `Invalid SHA-256 hash in reputation feed: ${rawHash}` }
  }
  if (!tables.sha256Hashes.has(cleaned)) {
    tables.sha256Hashes.set(cleaned, meta)
    tables.entryCount++
  }
  return { ok: true }
}

function detectFormat(
  configured: ReputationFeedFormat | undefined,
  filePath: string,
): Exclude<ReputationFeedFormat, 'auto'> {
  if (configured && configured !== 'auto') return configured
  if (filePath.toLowerCase().endsWith('.json')) return 'json'
  return 'lines'
}

function parseJsonFeed(
  content: string,
  feedId: string,
  defaultCategory: ReputationCategory,
  tables: IndexTables,
): { ok: true; added: number; updatedAt?: string } | { ok: false; error: string } {
  let rawJson: unknown
  try {
    rawJson = JSON.parse(content)
  } catch {
    return { ok: false, error: `Reputation feed "${feedId}" contains invalid JSON.` }
  }
  let parsed: ReputationJsonFeed
  try {
    parsed = Schema.decodeUnknownSync(reputationJsonFeedSchema, {
      errors: 'all',
      onExcessProperty: 'error',
    })(rawJson)
  } catch {
    return { ok: false, error: `Reputation feed "${feedId}" failed schema validation.` }
  }
  const before = tables.entryCount
  for (const entry of parsed.entries) {
    if (tables.entryCount >= MAX_REPUTATION_ENTRIES) {
      return {
        ok: false,
        error: `Reputation entries exceed the maximum limit of ${MAX_REPUTATION_ENTRIES}.`,
      }
    }
    const category = entry.category ?? defaultCategory
    const reason = entry.reason?.trim() || undefined
    const specified = [entry.pattern, entry.url, entry.host, entry.sha256].filter(
      (value) => value !== undefined,
    )
    if (specified.length !== 1) {
      return {
        ok: false,
        error: `Reputation feed "${feedId}" entry must specify exactly one of pattern, url, host, or sha256.`,
      }
    }
    if (entry.sha256 !== undefined) {
      const res = addSha256Entry(tables, entry.sha256, {
        feedId,
        category,
        ...(reason ? { reason } : {}),
        matchedEntry: `sha256:${entry.sha256.trim().toLowerCase()}`,
      })
      if (!res.ok) return res
    } else if (entry.host !== undefined) {
      const res = addHostEntry(tables, entry.host, {
        feedId,
        category,
        ...(reason ? { reason } : {}),
        matchedEntry: entry.host.trim(),
      })
      if (!res.ok) return res
    } else if (entry.url !== undefined) {
      const res = addUrlOrPatternEntry(
        tables,
        entry.url,
        {
          feedId,
          category,
          ...(reason ? { reason } : {}),
          matchedEntry: entry.url.trim(),
        },
        true,
      )
      if (!res.ok) return res
    } else if (entry.pattern !== undefined) {
      const res = addUrlOrPatternEntry(
        tables,
        entry.pattern,
        {
          feedId,
          category,
          ...(reason ? { reason } : {}),
          matchedEntry: entry.pattern.trim(),
        },
        false,
      )
      if (!res.ok) return res
    }
  }
  return { ok: true, added: tables.entryCount - before, updatedAt: parsed.updatedAt }
}

function parseLineFeed(
  content: string,
  feedId: string,
  format: 'hosts' | 'lines',
  defaultCategory: ReputationCategory,
  tables: IndexTables,
): { ok: true; added: number } | { ok: false; error: string } {
  const before = tables.entryCount
  const lines = content.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!
    const withoutComment = rawLine.split('#')[0]?.trim() ?? ''
    if (!withoutComment) continue
    if (tables.entryCount >= MAX_REPUTATION_ENTRIES) {
      return {
        ok: false,
        error: `Reputation entries exceed the maximum limit of ${MAX_REPUTATION_ENTRIES}.`,
      }
    }
    const lower = withoutComment.toLowerCase()
    if (format === 'lines' && lower.startsWith('sha256:')) {
      const hash = withoutComment.slice('sha256:'.length)
      const res = addSha256Entry(tables, hash, {
        feedId,
        category: defaultCategory,
        matchedEntry: `sha256:${hash.trim().toLowerCase()}`,
      })
      if (!res.ok) return { ok: false, error: `${feedId}:${i + 1}: ${res.error}` }
      continue
    }

    const tokens = withoutComment.split(/\s+/)
    const isHostsLine =
      format === 'hosts' ||
      (tokens.length >= 2 &&
        (tokens[0] === '0.0.0.0' ||
          tokens[0] === '127.0.0.1' ||
          tokens[0] === '::' ||
          tokens[0] === '::1'))

    if (isHostsLine) {
      if (tokens.length < 2) {
        return { ok: false, error: `${feedId}:${i + 1}: Expected "<ip> <hostname>" hosts entry.` }
      }
      for (let t = 1; t < tokens.length; t++) {
        const token = tokens[t]!.toLowerCase()
        if (HOSTS_BOILERPLATE.has(token)) continue
        const res = addHostEntry(tables, token, {
          feedId,
          category: defaultCategory,
          matchedEntry: token,
        })
        if (!res.ok) return { ok: false, error: `${feedId}:${i + 1}: ${res.error}` }
      }
      continue
    }

    if (tokens.length !== 1) {
      return { ok: false, error: `${feedId}:${i + 1}: Unexpected whitespace in reputation entry.` }
    }
    const token = tokens[0]!
    const treatAsExact = /^https?:\/\//i.test(token) && !token.endsWith('*') && !token.endsWith('/')
    const res = addUrlOrPatternEntry(
      tables,
      token,
      {
        feedId,
        category: defaultCategory,
        matchedEntry: token,
      },
      treatAsExact,
    )
    if (!res.ok) return { ok: false, error: `${feedId}:${i + 1}: ${res.error}` }
  }
  return { ok: true, added: tables.entryCount - before }
}

function matchAgainstTables(tables: IndexTables, url: NormalizedUrl): ReputationMatch | undefined {
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    // 1. Exact URL match (entries without query also match URLs carrying query parameters)
    const exactMeta =
      tables.exactUrls.get(url.canonical) ?? tables.exactUrls.get(url.canonicalWithoutQuery)
    if (exactMeta) {
      return { ...exactMeta, matchType: 'url' }
    }

    // 2. Host & parent domain lookup (O(number of labels))
    const domainChain = hostAndParentDomains(url.hostname)
    for (let i = 0; i < domainChain.length; i++) {
      const candidate = domainChain[i]!
      const hostMeta = tables.hosts.get(candidate)
      if (hostMeta) {
        return { ...hostMeta, matchType: i === 0 ? 'host' : 'subdomain' }
      }
      if (i > 0) {
        const subMeta = tables.subdomainsOnly.get(candidate)
        if (subMeta) {
          return { ...subMeta, matchType: 'subdomain' }
        }
      }
      // 3. Host-bucketed URL prefix / scheme / port patterns
      const bucket = tables.urlPrefixesByHost.get(candidate)
      if (bucket) {
        for (const item of bucket) {
          if (matchesUrlPattern(item.pattern, url)) {
            return { ...item.meta, matchType: 'url_prefix' }
          }
        }
      }
    }

    // 4. Local SHA-256 hash lookup (only computed if index contains hashes; zero network)
    if (tables.sha256Hashes.size > 0) {
      const candidates = new Set<string>([url.canonical, url.canonicalWithoutQuery])
      for (const domain of domainChain) candidates.add(domain)
      for (const candidate of candidates) {
        const digest = sha256Hex(candidate)
        const hashMeta = tables.sha256Hashes.get(digest)
        if (hashMeta) {
          return { ...hashMeta, matchType: 'sha256' }
        }
      }
    }
  }

  // Also check inner origin of `blob:https://...` URLs so sites cannot bypass reputation checks via Blob URLs.
  if (url.innerUrl) {
    return matchAgainstTables(tables, url.innerUrl)
  }
  return undefined
}

/**
 * Load and index local operator-provided offline reputation blocklist feeds.
 * Strictly local disk reads only — never contacts any remote service or sends URLs anywhere.
 */
export function loadOfflineReputationIndex(
  feedConfigs: readonly ReputationFeedConfig[],
  options: LoadReputationOptions = {},
): OfflineReputationIndex {
  const platform = options.platform ?? process.platform
  const fs = options.fs ?? defaultPolicyFs
  const allowlist = options.allowlist ?? []

  const tables: IndexTables = {
    hosts: new Map(),
    subdomainsOnly: new Map(),
    exactUrls: new Map(),
    urlPrefixesByHost: new Map(),
    sha256Hashes: new Map(),
    entryCount: 0,
  }
  const feeds: LoadedFeedSummary[] = []
  const fingerprints: FileFingerprint[] = []
  const errors: string[] = []

  if (feedConfigs.length > MAX_REPUTATION_FEEDS) {
    errors.push(`Too many reputation feeds configured (maximum ${MAX_REPUTATION_FEEDS}).`)
  }

  const limited = feedConfigs.slice(0, MAX_REPUTATION_FEEDS)
  for (let i = 0; i < limited.length; i++) {
    const config = limited[i]!
    const feedId = config.id?.trim() || `feed-${i + 1}`
    const defaultCategory: ReputationCategory = config.category ?? 'blocked'
    const resolved = resolveSafeFeedPath(config.path, options.baseDir, platform)
    if (!resolved.ok) {
      errors.push(`${feedId}: ${resolved.error}`)
      continue
    }

    fingerprints.push(fingerprintFile(resolved.path, fs))
    const fileRead = readSafeLocalFile(resolved.path, {
      maxBytes: MAX_REPUTATION_FILE_BYTES,
      platform,
      fs,
      label: `Reputation feed "${feedId}"`,
    })
    if (!fileRead.ok) {
      errors.push(fileRead.error)
      continue
    }

    const format = detectFormat(config.format, resolved.path)
    if (format === 'json') {
      const parsed = parseJsonFeed(fileRead.content, feedId, defaultCategory, tables)
      if (!parsed.ok) {
        errors.push(parsed.error)
        continue
      }
      feeds.push({
        id: feedId,
        path: resolved.path,
        format,
        entryCount: parsed.added,
        ...(parsed.updatedAt ? { updatedAt: parsed.updatedAt } : {}),
      })
    } else {
      const parsed = parseLineFeed(fileRead.content, feedId, format, defaultCategory, tables)
      if (!parsed.ok) {
        errors.push(parsed.error)
        continue
      }
      feeds.push({
        id: feedId,
        path: resolved.path,
        format,
        entryCount: parsed.added,
      })
    }
  }

  return {
    feeds,
    fingerprints,
    entryCount: tables.entryCount,
    errors,
    match(url: NormalizedUrl): ReputationMatch | undefined {
      if (allowlist.length > 0 && findMatchingPattern(allowlist, url)) {
        return undefined
      }
      return matchAgainstTables(tables, url)
    },
  }
}
