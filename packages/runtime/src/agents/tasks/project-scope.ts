import { open, readdir, realpath, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename } from 'node:path'
import type { Repository } from '@dovo/protocol'
import { safeFile } from '../../scm/repositories/paths.js'

const summaries = [
  'README.md',
  'readme.md',
  'package.json',
  'pyproject.toml',
  'Cargo.toml',
  'go.mod',
  'pnpm-workspace.yaml',
  'nx.json',
  'turbo.json',
]
const excluded = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.expo',
  'vendor',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  'Pods',
])

const containers = new Set([
  'apps',
  'packages',
  'services',
  'modules',
  'src',
  'lib',
  'tests',
  'docs',
])

type CachedEntry = { name: string; isDir: boolean; isFile: boolean }
type CachedManifest =
  | {
      kind: 'ok'
      content: string
      truncatedSource: boolean
    }
  | {
      kind: 'skip'
    }
  | {
      kind: 'error'
      message: string
    }
type RepoScopeCache = {
  rootIdentity: string
  expiresAt: number
  dirs: Map<string, { entries: CachedEntry[]; truncated: boolean }>
  manifests: Map<string, CachedManifest>
}
const SCOPE_CACHE_TTL_MS = 30_000
const SCOPE_CACHE_MAX_REPOS = 64
const repoScopeCache = new Map<string, RepoScopeCache>()

function getRepoCache(directory: string, rootIdentity: string): RepoScopeCache {
  const now = Date.now()
  const existing = repoScopeCache.get(directory)
  if (existing && existing.rootIdentity === rootIdentity && existing.expiresAt > now) {
    repoScopeCache.delete(directory)
    repoScopeCache.set(directory, existing)
    return existing
  }
  const fresh: RepoScopeCache = {
    rootIdentity,
    expiresAt: now + SCOPE_CACHE_TTL_MS,
    dirs: new Map(),
    manifests: new Map(),
  }
  repoScopeCache.delete(directory)
  repoScopeCache.set(directory, fresh)
  if (repoScopeCache.size > SCOPE_CACHE_MAX_REPOS) {
    const oldest = repoScopeCache.keys().next().value
    if (oldest !== undefined) repoScopeCache.delete(oldest)
  }
  return fresh
}

async function readCachedDirectory(
  directory: string,
  relPath: string,
  cache: RepoScopeCache,
): Promise<{ entries: CachedEntry[]; truncated: boolean }> {
  const cached = cache.dirs.get(relPath)
  if (cached) return cached
  const all = (
    await readdir(await safeFile(directory, relPath || '.'), { withFileTypes: true })
  ).filter(
    (entry) =>
      !excluded.has(entry.name) && (!entry.name.startsWith('.') || entry.name === '.github'),
  )
  const result = {
    entries: all.map((entry) => ({
      name: entry.name,
      isDir: entry.isDirectory(),
      isFile: entry.isFile(),
    })),
    truncated: false,
  }
  cache.dirs.set(relPath, result)
  return result
}

async function readCachedManifest(
  directory: string,
  path: string,
  documentLimit: number,
  cache: RepoScopeCache,
  signal: AbortSignal,
): Promise<CachedManifest> {
  const cacheKey = `${path}\0${documentLimit}`
  const cached = cache.manifests.get(cacheKey)
  if (cached) return cached
  signal.throwIfAborted()
  try {
    const handle = await open(
      await safeFile(directory, path),
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    )
    try {
      if (!(await handle.stat()).isFile()) {
        const result: CachedManifest = { kind: 'skip' }
        cache.manifests.set(cacheKey, result)
        return result
      }
      const limit = basename(path) === 'package.json' ? 65536 : documentLimit
      const buffer = Buffer.alloc(limit + 1)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      let content = buffer.subarray(0, Math.min(bytesRead, limit)).toString('utf8')
      if (content.includes('\0')) {
        const result: CachedManifest = { kind: 'skip' }
        cache.manifests.set(cacheKey, result)
        return result
      }
      if (basename(path) === 'package.json' && bytesRead <= limit) {
        try {
          const value: unknown = JSON.parse(content)
          if (value && typeof value === 'object' && !Array.isArray(value)) {
            const manifest = new Map(Object.entries(value))
            content = JSON.stringify(
              Object.fromEntries(
                [
                  'name',
                  'description',
                  'workspaces',
                  'dependencies',
                  'peerDependencies',
                  'optionalDependencies',
                  'devDependencies',
                ].flatMap((key) => {
                  const field = manifest.get(key)
                  if (field === undefined) return []
                  return [
                    [
                      key,
                      key.endsWith('Dependencies') || key === 'dependencies'
                        ? field && typeof field === 'object' && !Array.isArray(field)
                          ? Object.keys(field)
                          : []
                        : field,
                    ],
                  ]
                }),
              ),
            )
          }
        } catch {
          /* An incomplete manifest remains useful as an excerpt. */
        }
      }
      const result: CachedManifest = {
        kind: 'ok',
        content,
        truncatedSource: bytesRead > limit,
      }
      cache.manifests.set(cacheKey, result)
      return result
    } finally {
      await handle.close()
    }
  } catch (error) {
    signal.throwIfAborted()
    const result: CachedManifest = { kind: 'error', message: inspectionError(error) }
    cache.manifests.set(cacheKey, result)
    return result
  }
}

/** Bound traversal as well as output; package names and dependency edges help identify owners. */
async function discover(
  directory: string,
  budget: number,
  request: string,
  signal: AbortSignal,
  cache: RepoScopeCache,
) {
  const terms = [...new Set(request.toLowerCase().match(/[a-z0-9][a-z0-9_-]{2,}/g) ?? [])].slice(
    0,
    64,
  )
  const relevance = (path: string) =>
    terms.filter((term) => path.toLowerCase().includes(term)).length
  const pending = [{ path: '', depth: 0 }]
  const paths: string[] = [],
    documents: string[] = []
  let truncated = false,
    visited = 0
  while (pending.length && visited < 64) {
    signal.throwIfAborted()
    pending.sort(
      (a, b) =>
        relevance(b.path) - relevance(a.path) || a.depth - b.depth || a.path.localeCompare(b.path),
    )
    const remaining = 64 - visited
    const lead = pending[0]!
    const leadRel = relevance(lead.path)
    // Batch up to 8 directories sharing the same top priority tier concurrently while preserving
    // exact relevance-and-depth traversal order.
    let batchCount = 1
    while (
      batchCount < Math.min(8, remaining, pending.length) &&
      relevance(pending[batchCount]!.path) === leadRel &&
      pending[batchCount]!.depth === lead.depth
    ) {
      batchCount++
    }
    const batch = pending.splice(0, batchCount)
    visited += batch.length
    const listings = await Promise.all(
      batch.map(async (current) => {
        try {
          return {
            current,
            ok: true as const,
            data: await readCachedDirectory(directory, current.path, cache),
          }
        } catch (error) {
          return { current, ok: false as const, error }
        }
      }),
    )
    signal.throwIfAborted()
    for (const item of listings) {
      if (!item.ok) {
        if (!item.current.path) throw item.error
        truncated = true
        continue
      }
      const sorted = [...item.data.entries].sort(
        (a, b) =>
          relevance(b.name) - relevance(a.name) ||
          Number(containers.has(b.name)) - Number(containers.has(a.name)) ||
          a.name.localeCompare(b.name),
      )
      const entries = sorted.slice(0, 128)
      truncated ||= entries.length < sorted.length
      for (const entry of entries) {
        const path = item.current.path ? `${item.current.path}/${entry.name}` : entry.name
        if (entry.isDir) {
          paths.push(`${path}/`)
          if (item.current.depth < 3) pending.push({ path, depth: item.current.depth + 1 })
          else truncated = true
        } else if (entry.isFile) {
          // File names give the selector a source map without reading source or secrets.
          paths.push(path)
          if (summaries.includes(entry.name)) documents.push(path)
        }
      }
    }
  }
  truncated ||= pending.length > 0
  const map = paths
    .sort((a, b) => relevance(b) - relevance(a) || a.localeCompare(b))
    .slice(0, 96)
    .join(', ')
  const mapLimit = Math.min(2400, Math.floor(budget / 3))
  const evidence = [`Project paths (bounded, up to 4 levels): ${map.slice(0, mapLimit)}`]
  truncated ||= paths.length > 96 || map.length > mapLimit
  documents.sort((a, b) => {
    const score = (path: string) =>
      relevance(path) * 4 +
      (basename(path) === 'package.json' ? 3 : 0) +
      (!path.includes('/') ? 100 : 0)
    return score(b) - score(a) || a.localeCompare(b)
  })
  const selected = documents.slice(0, Math.min(16, Math.max(2, Math.floor(budget / 400))))
  const documentLimit = Math.min(
    2048,
    Math.max(
      1,
      Math.floor(
        (budget - evidence[0]!.length - selected.length * 80) / Math.max(1, selected.length),
      ),
    ),
  )
  truncated ||= selected.length < documents.length
  const manifestResults = await Promise.all(
    selected.map((path) => readCachedManifest(directory, path, documentLimit, cache, signal)),
  )
  signal.throwIfAborted()
  for (let i = 0; i < selected.length; i++) {
    const path = selected[i]!
    const result = manifestResults[i]!
    if (result.kind === 'skip') continue
    if (result.kind === 'error') {
      truncated = true
      evidence.push(`\n${path}: unavailable (${result.message})`)
      continue
    }
    evidence.push(`\n${path} (excerpt):\n${result.content.slice(0, documentLimit)}`)
    truncated ||= result.truncatedSource || result.content.length > documentLimit
  }
  const text = evidence.join('')
  return {
    available: true as const,
    evidence: text.slice(0, budget),
    truncated: truncated || text.length > budget,
  }
}

/** Small, read-only discovery hints; the selector can inspect relevant source afterwards. */
export async function projectScopeContext(
  projects: readonly Repository[],
  signal: AbortSignal,
  request = '',
) {
  const budget = Math.min(8000, Math.floor(96000 / Math.max(1, projects.length)))
  const catalog = []
  for (let offset = 0; offset < projects.length; offset += 8) {
    catalog.push(
      ...(await Promise.all(
        projects.slice(offset, offset + 8).map(async ({ id, name, path, gitIdentity, kind }) => {
          signal.throwIfAborted()
          try {
            const directory = await realpath(path)
            const rootInfo = await stat(directory, { bigint: true })
            if (!rootInfo.isDirectory()) throw new Error('Not a directory')
            const rootIdentity = `${rootInfo.dev}:${rootInfo.ino}:${rootInfo.mtimeNs}:${rootInfo.ctimeNs}`
            const cache = getRepoCache(directory, rootIdentity)
            const inspection = await discover(directory, budget, request, signal, cache)
            signal.throwIfAborted()
            return {
              id,
              name,
              path,
              gitIdentity,
              kind,
              inspection,
              directory,
            }
          } catch (error) {
            signal.throwIfAborted()
            return {
              id,
              name,
              path,
              gitIdentity,
              kind,
              inspection: {
                available: false as const,
                error: inspectionError(error),
              },
            }
          }
        }),
      )),
    )
  }
  return {
    projects: catalog.map(({ directory: _directory, ...project }) => project),
    directories: catalog.flatMap((project) =>
      project.directory
        ? [{ id: project.id, path: project.directory, access: 'read-only' as const }]
        : [],
    ),
  }
}

function inspectionError(error: unknown) {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : 'Could not inspect project folder'
}
