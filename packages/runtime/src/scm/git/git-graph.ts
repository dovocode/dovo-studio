import { isAbsolute, relative, resolve, sep } from 'node:path'
import {
  assignGitGraphLanes,
  type GitBlameLine,
  type GitBlameResponse,
  type GitGraphCommit,
  type GitGraphResponse,
} from '@dovo/protocol'
import { exec } from '../../process.js'
import { HttpError } from '../../errors.js'

const GRAPH_SEPARATOR = '\x1f'
const GRAPH_RECORD_SEP = '\x1e'

/** Read topological commit graph with parents, refs, and assigned visual rail lanes. */
export async function readGitGraph(
  repoPath: string,
  options?: { limit?: number; branch?: string },
): Promise<GitGraphResponse> {
  const limit = Math.max(5, Math.min(options?.limit ?? 60, 250))
  const args = [
    '-c',
    'core.hooksPath=/dev/null',
    '-c',
    'core.fsmonitor=false',
    'log',
    '--topo-order',
    '--decorate=short',
    `--max-count=${limit + 1}`,
    `--format=${GRAPH_RECORD_SEP}%H${GRAPH_SEPARATOR}%h${GRAPH_SEPARATOR}%P${GRAPH_SEPARATOR}%D${GRAPH_SEPARATOR}%s${GRAPH_SEPARATOR}%an${GRAPH_SEPARATOR}%aI`,
  ]
  if (options?.branch && !options.branch.startsWith('-')) {
    args.push(options.branch)
  } else {
    args.push('HEAD', '--all')
  }

  let out: { stdout: string; stderr: string }
  try {
    out = await exec('git', args, { cwd: repoPath })
  } catch (error) {
    throw new HttpError(
      400,
      error instanceof Error ? error.message : 'Could not read git commit graph.',
    )
  }

  const records = out.stdout
    .split(GRAPH_RECORD_SEP)
    .map((r) => r.trim())
    .filter(Boolean)

  const truncated = records.length > limit
  const rawCommits: Array<Omit<GitGraphCommit, 'lane'>> = records.slice(0, limit).map((rec) => {
    const [
      hash = '',
      shortHash = '',
      parentsRaw = '',
      refsRaw = '',
      subject = '',
      authorName = '',
      authorDate = '',
    ] = rec.split(GRAPH_SEPARATOR)
    const parents = parentsRaw.trim().split(/\s+/).filter(Boolean)
    const refs = refsRaw
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean)
    return {
      hash: hash.trim(),
      shortHash: shortHash.trim(),
      parents,
      refs,
      subject: subject.trim().slice(0, 500),
      authorName: authorName.trim().slice(0, 160),
      authorDate: authorDate.trim().slice(0, 80),
    }
  })

  let branch: string | undefined
  try {
    const branchOut = await exec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoPath })
    branch = branchOut.stdout.trim() || undefined
  } catch {
    branch = undefined
  }

  return {
    ...(branch ? { branch } : {}),
    commits: assignGitGraphLanes(rawCommits),
    truncated,
  }
}

const SAFE_BLAME_REV = /^[0-9a-fA-F]{4,64}(?:\^\d*|~\d+)?$/

/** Read inline `git blame --porcelain` for a repository file with strict path containment. */
export async function readGitBlame(
  repoPath: string,
  relPath: string,
  options?: { maxLines?: number; rev?: string },
): Promise<GitBlameResponse> {
  const cleaned = relPath.trim().replace(/^\/+/, '')
  if (!cleaned || cleaned.startsWith('-')) {
    throw new HttpError(400, 'Invalid file path for git blame.')
  }
  const rev = options?.rev?.trim()
  if (rev && !SAFE_BLAME_REV.test(rev)) {
    throw new HttpError(400, 'Invalid revision for git blame.')
  }
  const absRepo = resolve(repoPath)
  const absTarget = resolve(absRepo, cleaned)
  const rel = relative(absRepo, absTarget)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new HttpError(403, 'Blame path must stay inside the repository.')
  }

  const maxLines = Math.max(10, Math.min(options?.maxLines ?? 500, 3000))
  let out: { stdout: string; stderr: string }
  try {
    out = await exec(
      'git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'core.fsmonitor=false',
        'blame',
        '--porcelain',
        '-L',
        `1,${maxLines}`,
        ...(rev ? [rev] : []),
        '--',
        rel,
      ],
      { cwd: absRepo },
    )
  } catch (error) {
    throw new HttpError(
      400,
      error instanceof Error ? error.message : 'Could not run git blame on file.',
    )
  }

  const lines: GitBlameLine[] = []
  const metaByCommit = new Map<string, { author: string; authorTime?: string; summary: string }>()
  let currentHash = ''
  let currentLineNumber = 0
  let currentAuthor = 'Unknown'
  let currentTime: string | undefined
  let currentSummary = ''

  for (const rawLine of out.stdout.split(/\r?\n/)) {
    const headerMatch = /^([0-9a-f]{40})\s+\d+\s+(\d+)/i.exec(rawLine)
    if (headerMatch) {
      currentHash = headerMatch[1]!
      currentLineNumber = Number(headerMatch[2])
      const cached = metaByCommit.get(currentHash)
      if (cached) {
        currentAuthor = cached.author
        currentTime = cached.authorTime
        currentSummary = cached.summary
      }
      continue
    }
    if (rawLine.startsWith('author ')) {
      currentAuthor = rawLine.slice('author '.length).trim()
    } else if (rawLine.startsWith('author-time ')) {
      const epochSec = Number(rawLine.slice('author-time '.length).trim())
      if (Number.isFinite(epochSec)) {
        currentTime = new Date(epochSec * 1000).toISOString()
      }
    } else if (rawLine.startsWith('summary ')) {
      currentSummary = rawLine.slice('summary '.length).trim()
    } else if (rawLine.startsWith('\t') && currentHash && currentLineNumber > 0) {
      metaByCommit.set(currentHash, {
        author: currentAuthor,
        authorTime: currentTime,
        summary: currentSummary,
      })
      lines.push({
        lineNumber: currentLineNumber,
        commitHash: currentHash,
        shortHash: currentHash.slice(0, 8),
        author: currentAuthor.slice(0, 160),
        ...(currentTime ? { authorTime: currentTime } : {}),
        summary: currentSummary.slice(0, 400),
        text: rawLine.slice(1),
      })
    }
  }

  return {
    path: rel,
    lines,
    truncated: lines.length >= maxLines,
  }
}

/** Order a PR stack bottom-up (base PR first, dependent PRs after) for safe stack auto-merge. */
export function orderPrStackForAutoMerge(
  pulls: readonly { number: number; headRefName: string; baseRefName: string; state: string }[],
  targetPullNumber: number,
  includeStack: boolean,
): number[] {
  const byNumber = new Map(pulls.map((p) => [p.number, p]))
  const target = byNumber.get(targetPullNumber)
  if (!target) return [targetPullNumber]
  if (!includeStack) return [targetPullNumber]

  const byHead = new Map(pulls.filter((p) => p.state === 'open').map((p) => [p.headRefName, p]))
  const chain: number[] = []
  const visited = new Set<number>()
  let cursor: typeof target | undefined = target
  while (cursor && !visited.has(cursor.number)) {
    visited.add(cursor.number)
    chain.unshift(cursor.number)
    cursor = byHead.get(cursor.baseRefName)
  }
  return chain
}
