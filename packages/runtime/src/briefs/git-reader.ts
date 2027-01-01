import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import {
  isSafeGitRefName,
  parseDecisionMarkdown,
  parsePageMarkdown,
  validateDecisionGraph,
  type BriefDiagnostic,
  type ParsedDecisionMarkdown,
  type ParsedPageMarkdown,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { processEnvironment } from '../process.js'
import { GitBlobReader } from '../scm/git/cat-file-batch.js'
import { hardenedGitConfig } from '../scm/git/hardened-git.js'

const MAX_MARKDOWN_BLOB_BYTES = 256 * 1024
const MAX_GIT_STDOUT_BYTES = 16 * 1024 * 1024
const MAX_GIT_STDERR_BYTES = 64 * 1024
const GIT_TIMEOUT_MS = 15_000

function safeGitEnv(extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const base: NodeJS.ProcessEnv = { ...processEnvironment(), ...extra }
  const existing = Number(base.GIT_CONFIG_COUNT ?? 0)
  let count = Number.isSafeInteger(existing) && existing > 0 ? existing : 0
  for (const [key, value] of hardenedGitConfig) {
    base[`GIT_CONFIG_KEY_${count}`] = key
    base[`GIT_CONFIG_VALUE_${count}`] = value
    count++
  }
  base.GIT_CONFIG_COUNT = String(count)
  return base
}

async function runGit(
  executable: string,
  cwd: string,
  args: readonly string[],
  options: { stdin?: string; env?: NodeJS.ProcessEnv; allowFailure?: boolean } = {},
): Promise<{ stdout: string; stderr: string; code: number }> {
  return await new Promise((resolve, reject) => {
    const child = spawn(executable, [...args], {
      cwd,
      env: safeGitEnv(options.env),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let stdoutBytes = 0
    let stderrBytes = 0
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGKILL')
      reject(new HttpError(504, `Git command timed out: git ${args[0] ?? ''}`))
    }, GIT_TIMEOUT_MS)
    timer.unref()

    child.stdin.on('error', () => {
      // Early child exit or timeout can emit EPIPE on stdin; close/error handlers settle the promise.
    })
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return
      stdoutBytes += chunk.byteLength
      if (stdoutBytes > MAX_GIT_STDOUT_BYTES) {
        settled = true
        clearTimeout(timer)
        child.kill('SIGKILL')
        reject(new HttpError(413, `Git output exceeded limit: git ${args[0] ?? ''}`))
        return
      }
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrBytes >= MAX_GIT_STDERR_BYTES) return
      const remaining = MAX_GIT_STDERR_BYTES - stderrBytes
      const slice = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk
      stderrBytes += slice.byteLength
      stderr += slice.toString('utf8')
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const exitCode = code ?? 1
      if (exitCode !== 0 && !options.allowFailure) {
        reject(new Error(stderr.trim() || `git ${args[0] ?? ''} exited with code ${exitCode}`))
        return
      }
      resolve({ stdout, stderr, code: exitCode })
    })
    if (options.stdin !== undefined) {
      child.stdin.write(options.stdin, 'utf8')
    }
    child.stdin.end()
  })
}

export function normalizeBriefRepoPath(rawPath: string): string {
  const normalized = posix.normalize(rawPath.replace(/\\/g, '/')).replace(/^\/+|\/+$/g, '')
  if (
    !normalized ||
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.includes('/../') ||
    normalized === '.git' ||
    normalized.startsWith('.git/') ||
    normalized.includes('\0')
  ) {
    throw new HttpError(400, `Invalid repository path for Brief document: "${rawPath}".`)
  }
  return normalized
}

export function assertBriefGitRef(ref: string): string {
  const trimmed = ref.trim()
  if (!trimmed || (trimmed !== 'HEAD' && !isSafeGitRefName(trimmed))) {
    throw new HttpError(400, `Invalid Git ref: "${ref}".`)
  }
  return trimmed
}

export interface BriefGitReadResult {
  ref: string
  commitSha: string
  decisions: Array<{ filePath: string; decision: ParsedDecisionMarkdown }>
  pages: Array<{ filePath: string; page: ParsedPageMarkdown }>
  diagnostics: BriefDiagnostic[]
}

interface TreeBlobEntry {
  hash: string
  size: number
  path: string
}

function parseLsTreeOutput(output: string): TreeBlobEntry[] {
  const entries: TreeBlobEntry[] = []
  for (const record of output.split('\0')) {
    if (!record) continue
    const tab = record.indexOf('\t')
    if (tab < 0) continue
    const meta = record.slice(0, tab).trim().split(/\s+/)
    const filePath = record.slice(tab + 1)
    if (meta.length < 4) continue
    const [mode, type, hash, sizeRaw] = meta
    if (type !== 'blob' || mode === '120000' || mode === '160000') continue
    const size = Number.parseInt(sizeRaw ?? '', 10)
    if (!hash || !Number.isSafeInteger(size) || size < 0 || size > MAX_MARKDOWN_BLOB_BYTES) continue
    if (!filePath.toLowerCase().endsWith('.md')) continue
    entries.push({ hash, size, path: filePath })
  }
  return entries
}

export class BriefGitReader {
  constructor(private readonly gitExecutable: () => string) {}

  async resolveDefaultRef(repoDirectory: string, explicitRef?: string): Promise<string> {
    if (explicitRef?.trim()) return assertBriefGitRef(explicitRef)
    const git = this.gitExecutable()
    const sym = await runGit(git, repoDirectory, ['symbolic-ref', '--short', 'HEAD'], {
      allowFailure: true,
    })
    const headBranch = sym.stdout.trim()
    if (sym.code === 0 && headBranch && isSafeGitRefName(headBranch)) {
      return headBranch
    }
    return 'HEAD'
  }

  /**
   * Reads settled decisions and pages from `ref` using Git plumbing only
   * (`rev-parse`, `ls-tree`, `GitBlobReader`). Never touches any checkout or worktree.
   */
  async readSnapshot(input: {
    repoDirectory: string
    ref?: string
    decisionsPath: string
    pagesPath: string
    fetchRemote?: boolean
  }): Promise<BriefGitReadResult> {
    const git = this.gitExecutable()
    const ref = await this.resolveDefaultRef(input.repoDirectory, input.ref)
    const decisionsDir = normalizeBriefRepoPath(input.decisionsPath)
    const pagesDir = normalizeBriefRepoPath(input.pagesPath)

    if (input.fetchRemote) {
      await runGit(git, input.repoDirectory, ['fetch', '--no-tags', '--prune', 'origin'], {
        allowFailure: false,
      })
    }

    const rev = await runGit(git, input.repoDirectory, ['rev-parse', '--verify', `${ref}^{commit}`])
    const commitSha = rev.stdout.trim()
    if (!/^[a-f0-9]{40,64}$/i.test(commitSha)) {
      throw new Error(`Could not resolve commit SHA for ref "${ref}".`)
    }

    const listDir = async (dir: string): Promise<TreeBlobEntry[]> => {
      const listed = await runGit(
        git,
        input.repoDirectory,
        ['ls-tree', '-r', '-l', '-z', commitSha, '--', dir],
        { allowFailure: true },
      )
      if (listed.code !== 0) {
        const detail = listed.stderr.trim() || `git ls-tree exited with code ${listed.code}`
        throw new Error(
          `Failed to read Brief path "${dir}" at ${commitSha.slice(0, 12)}: ${detail}`,
        )
      }
      if (!listed.stdout) return []
      return parseLsTreeOutput(listed.stdout)
    }

    const [decisionBlobs, pageBlobs] = await Promise.all([listDir(decisionsDir), listDir(pagesDir)])
    const reader = new GitBlobReader(git, input.repoDirectory, undefined, undefined, safeGitEnv())
    const decisions: Array<{ filePath: string; decision: ParsedDecisionMarkdown }> = []
    const pages: Array<{ filePath: string; page: ParsedPageMarkdown }> = []
    const diagnostics: BriefDiagnostic[] = []

    try {
      for (const blob of decisionBlobs) {
        const text = await reader.text(blob.hash, blob.size)
        if (text === '\0') {
          diagnostics.push({
            code: 'read-error',
            filePath: blob.path,
            message: 'Skipped binary file in decisions folder.',
          })
          continue
        }
        const parsed = parseDecisionMarkdown(text, blob.path)
        if (parsed.ok) {
          decisions.push({ filePath: blob.path, decision: parsed.decision })
        } else {
          diagnostics.push(parsed.diagnostic)
        }
      }

      for (const blob of pageBlobs) {
        const text = await reader.text(blob.hash, blob.size)
        if (text === '\0') {
          diagnostics.push({
            code: 'read-error',
            filePath: blob.path,
            message: 'Skipped binary file in Brief pages folder.',
          })
          continue
        }
        const parsed = parsePageMarkdown(text, blob.path)
        if (parsed.ok) {
          pages.push({ filePath: blob.path, page: parsed.page })
        } else {
          diagnostics.push(parsed.diagnostic)
        }
      }
    } finally {
      await reader.close()
    }

    const graphDiagnostics = validateDecisionGraph(
      decisions.map(({ filePath, decision }) => ({
        decisionKey: decision.id,
        supersedes: decision.supersedes,
        supersededBy: decision.supersededBy,
        promotedPath: filePath,
      })),
    )
    diagnostics.push(...graphDiagnostics)

    return {
      ref,
      commitSha,
      decisions,
      pages,
      diagnostics,
    }
  }

  /**
   * Commits one Markdown file directly via Git object/index/ref plumbing without touching the
   * repository's real `.git/index`, main checkout, or any active agent worktree.
   */
  async commitMarkdownFile(input: {
    repoDirectory: string
    baseRef?: string
    mode: 'branch' | 'direct'
    branchName?: string
    filePath: string
    content: string
    commitMessage: string
  }): Promise<{ commitSha: string; branch: string; filePath: string; mode: 'branch' | 'direct' }> {
    const git = this.gitExecutable()
    const baseRef = await this.resolveDefaultRef(input.repoDirectory, input.baseRef)
    const filePath = normalizeBriefRepoPath(input.filePath)

    const parentRes = await runGit(git, input.repoDirectory, [
      'rev-parse',
      '--verify',
      `${baseRef}^{commit}`,
    ])
    const parentSha = parentRes.stdout.trim()

    let targetBranch: string
    let targetRef: string
    let expectedOldRefSha: string

    if (input.mode === 'branch') {
      const requested = input.branchName?.trim() || `brief/${Date.now()}`
      targetBranch = assertBriefGitRef(requested.replace(/^refs\/heads\//, ''))
      targetRef = `refs/heads/${targetBranch}`
      const existingRef = await runGit(
        git,
        input.repoDirectory,
        ['rev-parse', '--verify', targetRef],
        { allowFailure: true },
      )
      if (existingRef.code === 0 && existingRef.stdout.trim()) {
        throw new HttpError(409, `Branch "${targetBranch}" already exists. Choose another name.`)
      }
      expectedOldRefSha = '0000000000000000000000000000000000000000'
    } else {
      if (baseRef === 'HEAD') {
        throw new HttpError(
          409,
          'Direct commit requires a named branch, not detached HEAD. Commit to a new branch instead.',
        )
      }
      targetBranch = assertBriefGitRef(baseRef.replace(/^refs\/heads\//, ''))
      targetRef = `refs/heads/${targetBranch}`

      // Guard: refuse direct ref update if the main checkout is currently on targetBranch.
      const checkedOut = await runGit(
        git,
        input.repoDirectory,
        ['symbolic-ref', '--quiet', 'HEAD'],
        { allowFailure: true },
      )
      if (checkedOut.code === 0 && checkedOut.stdout.trim() === targetRef) {
        const status = await runGit(git, input.repoDirectory, ['status', '--porcelain'], {
          allowFailure: true,
        })
        if (status.stdout.trim()) {
          throw new HttpError(
            409,
            `Branch "${targetBranch}" is currently checked out with local changes. Use branch mode so your checkout stays untouched.`,
          )
        }
      }
      expectedOldRefSha = parentSha
    }

    const tempDir = await mkdtemp(join(tmpdir(), 'dovo-brief-index-'))
    const tempIndex = join(tempDir, 'index')
    try {
      const indexEnv = { GIT_INDEX_FILE: tempIndex }
      await runGit(git, input.repoDirectory, ['read-tree', parentSha], { env: indexEnv })
      const hashRes = await runGit(git, input.repoDirectory, ['hash-object', '-w', '--stdin'], {
        stdin: input.content,
        env: indexEnv,
      })
      const blobSha = hashRes.stdout.trim()
      await runGit(
        git,
        input.repoDirectory,
        ['update-index', '--add', '--cacheinfo', `100644,${blobSha},${filePath}`],
        { env: indexEnv },
      )
      const treeRes = await runGit(git, input.repoDirectory, ['write-tree'], { env: indexEnv })
      const treeSha = treeRes.stdout.trim()

      // Ensure commit-tree works even in environments without global git user.name/email.
      const nameRes = await runGit(git, input.repoDirectory, ['config', '--get', 'user.name'], {
        allowFailure: true,
      })
      const emailRes = await runGit(git, input.repoDirectory, ['config', '--get', 'user.email'], {
        allowFailure: true,
      })
      const commitEnv: NodeJS.ProcessEnv = {
        ...indexEnv,
        ...(!nameRes.stdout.trim()
          ? { GIT_AUTHOR_NAME: 'Dovo Studio', GIT_COMMITTER_NAME: 'Dovo Studio' }
          : {}),
        ...(!emailRes.stdout.trim()
          ? { GIT_AUTHOR_EMAIL: 'studio@dovo.local', GIT_COMMITTER_EMAIL: 'studio@dovo.local' }
          : {}),
      }

      const commitRes = await runGit(
        git,
        input.repoDirectory,
        ['commit-tree', treeSha, '-p', parentSha, '-m', input.commitMessage],
        { env: commitEnv },
      )
      const commitSha = commitRes.stdout.trim()

      const updateRes = await runGit(
        git,
        input.repoDirectory,
        ['update-ref', targetRef, commitSha, expectedOldRefSha],
        { allowFailure: true },
      )
      if (updateRes.code !== 0) {
        throw new HttpError(
          409,
          `Could not fast-forward "${targetBranch}" (${updateRes.stderr.trim() || 'ref moved'}). Retry using branch mode.`,
        )
      }

      // If direct mode updated the clean checked-out main branch, fast-forward the working tree safely.
      if (input.mode === 'direct') {
        const checkedOut = await runGit(
          git,
          input.repoDirectory,
          ['symbolic-ref', '--quiet', 'HEAD'],
          { allowFailure: true },
        )
        if (checkedOut.code === 0 && checkedOut.stdout.trim() === targetRef) {
          await runGit(git, input.repoDirectory, ['read-tree', '-m', '-u', parentSha, commitSha], {
            allowFailure: true,
          })
        }
      }

      return { commitSha, branch: targetBranch, filePath, mode: input.mode }
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  }
}
