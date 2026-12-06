import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { buildRecoveryCapsule, type RecoveryCapsule } from '@dovo/protocol'

const runExec = promisify(execFile)

export type ShadowReplayRequest = {
  id: string
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  headers?: Record<string, string>
  body?: string
}

export type ShadowReplayDivergence = {
  requestId: string
  path: string
  baseStatus: number
  headStatus: number
  baseBody: string
  headBody: string
  baseDurationMs: number
  headDurationMs: number
  reason: 'status_mismatch' | 'body_mismatch'
}

export type ShadowReplayReport = {
  total: number
  matched: number
  diverged: number
  divergences: ShadowReplayDivergence[]
}

function normalizeResponseBody(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw))
  } catch {
    return raw.trim()
  }
}

/**
 * Production Shadow-Replay (#14): replay a sanitized tape of requests against both
 * `baseUrl` and `headUrl` locally, reporting exact status/body divergences and latency deltas.
 */
export async function runShadowReplay(input: {
  baseUrl: string
  headUrl: string
  tape: readonly ShadowReplayRequest[]
  timeoutMs?: number
}): Promise<ShadowReplayReport> {
  const divergences: ShadowReplayDivergence[] = []
  let matched = 0
  const baseRoot = input.baseUrl.replace(/\/+$/, '')
  const headRoot = input.headUrl.replace(/\/+$/, '')
  const timeoutMs = input.timeoutMs ?? 10000

  for (const req of input.tape) {
    const init: RequestInit = {
      method: req.method,
      headers: req.headers,
      body: req.method === 'GET' ? undefined : req.body,
      signal: AbortSignal.timeout(timeoutMs),
    }
    const [baseRes, headRes] = await Promise.all([
      (async () => {
        const t0 = Date.now()
        const r = await fetch(`${baseRoot}${req.path}`, init)
        const text = await r.text()
        return { status: r.status, body: text, ms: Date.now() - t0 }
      })(),
      (async () => {
        const t0 = Date.now()
        const r = await fetch(`${headRoot}${req.path}`, init)
        const text = await r.text()
        return { status: r.status, body: text, ms: Date.now() - t0 }
      })(),
    ])
    const baseNorm = normalizeResponseBody(baseRes.body)
    const headNorm = normalizeResponseBody(headRes.body)
    if (baseRes.status !== headRes.status) {
      divergences.push({
        requestId: req.id,
        path: req.path,
        baseStatus: baseRes.status,
        headStatus: headRes.status,
        baseBody: baseRes.body.slice(0, 1000),
        headBody: headRes.body.slice(0, 1000),
        baseDurationMs: baseRes.ms,
        headDurationMs: headRes.ms,
        reason: 'status_mismatch',
      })
    } else if (baseNorm !== headNorm) {
      divergences.push({
        requestId: req.id,
        path: req.path,
        baseStatus: baseRes.status,
        headStatus: headRes.status,
        baseBody: baseRes.body.slice(0, 1000),
        headBody: headRes.body.slice(0, 1000),
        baseDurationMs: baseRes.ms,
        headDurationMs: headRes.ms,
        reason: 'body_mismatch',
      })
    } else {
      matched += 1
    }
  }
  return {
    total: input.tape.length,
    matched,
    diverged: divergences.length,
    divergences,
  }
}

/**
 * Autonomous Git Bisect (#16): locate the exact culprit commit inside a disposable
 * detached worktree without disturbing the user's primary working tree.
 */
export async function runAutonomousBisect(input: {
  repoCwd: string
  goodRef: string
  badRef: string
  testCommand: string
  timeoutMs?: number
}): Promise<{ culpritCommit: string; subject: string; capsule: RecoveryCapsule }> {
  const scratchRoot = await mkdtemp(join(tmpdir(), 'dovo-bisect-'))
  const worktreeDir = join(scratchRoot, 'wt')
  let added = false
  try {
    await runExec('git', ['worktree', 'add', '--detach', worktreeDir, input.badRef], {
      cwd: input.repoCwd,
      timeout: 15000,
    })
    added = true

    await runExec('git', ['bisect', 'start', input.badRef, input.goodRef], {
      cwd: worktreeDir,
      timeout: 15000,
    })
    const { stdout } = await runExec('git', ['bisect', 'run', 'bash', '-lc', input.testCommand], {
      cwd: worktreeDir,
      timeout: input.timeoutMs ?? 60000,
      maxBuffer: 1024 * 1024,
    })
    const match = stdout.match(/^([0-9a-f]{40}) is the first bad commit/m)
    let culpritCommit = match?.[1]
    if (!culpritCommit) {
      try {
        const { stdout: badOut } = await runExec('git', ['rev-parse', 'refs/bisect/bad'], {
          cwd: worktreeDir,
          timeout: 5000,
        })
        culpritCommit = badOut.trim()
      } catch {
        culpritCommit = input.badRef
      }
    }
    const { stdout: subjectOut } = await runExec(
      'git',
      ['show', '-s', '--format=%s', culpritCommit],
      { cwd: worktreeDir, timeout: 10000 },
    )
    const subject = subjectOut.trim()
    return {
      culpritCommit,
      subject,
      capsule: buildRecoveryCapsule({
        culpritCommit,
        failedCheck: input.testCommand,
        patchSummary: `Bisected breaking commit ${culpritCommit.slice(0, 7)}: ${subject}`,
        proofState: 'missing',
      }),
    }
  } finally {
    if (added) {
      try {
        await runExec('git', ['bisect', 'reset'], { cwd: worktreeDir, timeout: 5000 })
      } catch {
        // Ignore
      }
      try {
        await runExec('git', ['worktree', 'remove', '--force', worktreeDir], {
          cwd: input.repoCwd,
          timeout: 10000,
        })
      } catch {
        // Ignore
      }
    }
    await rm(scratchRoot, { recursive: true, force: true }).catch(() => {})
  }
}
