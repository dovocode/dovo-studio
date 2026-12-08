import { access, readdir } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { homedir } from 'node:os'

export interface DiscoveredLocalRepo {
  name: string
  path: string
  hasOrca: boolean
  hasConductor: boolean
}

const DEFAULT_ROOT_NAMES = [
  'Projects',
  'projects',
  'code',
  'Code',
  'dev',
  'Dev',
  'src',
  'workspace',
  'work',
  'repos',
  'Developer',
]

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'target',
  'vendor',
  '.venv',
  'venv',
  '__pycache__',
])

async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target)
    return true
  } catch {
    return false
  }
}

/**
 * Bounded, read-only scan of standard home project folders (max depth 2, max 30 repos)
 * so first-run users can add existing local Git repositories or Orca/Conductor workspaces in 1 click.
 */
export async function discoverLocalRepositories(options?: {
  home?: string
  existingPaths?: readonly string[]
  maxResults?: number
  deadlineMs?: number
}): Promise<DiscoveredLocalRepo[]> {
  const home = options?.home ?? homedir()
  const maxResults = Math.max(1, Math.min(50, options?.maxResults ?? 24))
  const deadline = Date.now() + (options?.deadlineMs ?? 1500)
  const existing = new Set((options?.existingPaths ?? []).map((p) => resolve(p)))
  const seen = new Set<string>()
  const results: DiscoveredLocalRepo[] = []

  const roots: string[] = []
  for (const name of DEFAULT_ROOT_NAMES) {
    const candidate = resolve(join(home, name))
    if (seen.has(candidate)) continue
    if (await pathExists(candidate)) {
      seen.add(candidate)
      roots.push(candidate)
    }
  }

  const visit = async (dir: string, depth: number): Promise<void> => {
    if (results.length >= maxResults || Date.now() >= deadline) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (results.length >= maxResults || Date.now() >= deadline) return
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
      const full = resolve(join(dir, entry.name))
      if (existing.has(full) || seen.has(full)) continue
      seen.add(full)
      const [hasGit, hasOrca, hasConductor] = await Promise.all([
        pathExists(join(full, '.git')),
        pathExists(join(full, 'orca.yaml')),
        pathExists(join(full, 'conductor.json')),
      ])
      if (hasGit || hasOrca || hasConductor) {
        results.push({
          name: basename(full),
          path: full,
          hasOrca,
          hasConductor,
        })
        // Do not descend into discovered repositories.
        continue
      }
      if (depth < 2) await visit(full, depth + 1)
    }
  }

  for (const root of roots) {
    if (results.length >= maxResults || Date.now() >= deadline) break
    await visit(root, 1)
  }

  return results
}
