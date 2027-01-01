import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, stat, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import {
  buildMobilePreviewUrl,
  buildUnifiedHunksFromTexts,
  codeReviewToolInputSchema,
  containerSandboxEnabled,
  contextControlToolInputSchema,
  decode,
  devServersToolInputSchema,
  docExtractToolInputSchema,
  forgeWorkToolInputSchema,
  gitContextToolInputSchema,
  guardrailsBenchToolInputSchema,
  STUDIO_TERMINAL_SCOPE,
  terminalQueryToolInputSchema,
  usageTelemetryToolInputSchema,
  workspaceIntelToolInputSchema,
  worktreeOpsToolInputSchema,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { computeOperationDigest } from '../kernel/operation-journal.js'
import { resolveContainedPath, resolveToolCheckoutDir } from './code-intel-tools.js'
import { threadContainerSandbox } from '../sandbox/thread-terminal.js'
import {
  checkTaskModelFit,
  computeTaskContextBreakdown,
  recoverTaskContextOverflow,
} from '../agents/tasks/context-breakdown.js'
import { spreadsheetPreview } from '../scm/repositories/spreadsheet-preview.js'
import { MAX_RTF_BYTES, parseRtf } from '../scm/repositories/rtf-preview.js'
import { buildModelScorecard, evaluateShadowCiEligibility } from './empirical-oracle.js'
import { evaluateFormalGuardrails, runQuantumBenchmarks } from './frontier-engines.js'
import {
  runAnalyzeBlastRadiusTool,
  runCheckFileCollisionsTool,
  runDailyDigestTool,
  runEnvDoctorTool,
  runExportSessionBriefTool,
  runLinkedPrPlanTool,
  runProposeProjectRuleTool,
  runVisualDiffTool,
} from './intelligence-tools.js'
import {
  compactTaskMessages,
  restoreSelectiveCompactionSnapshotIntoTask,
} from '../agents/tasks/selective-compaction.js'
import { refreshTaskChanges } from '../scm/git/task-changes.js'
import { compareTaskWorktrees, takeWorktreeFile } from '../scm/tasks/worktree-compare.js'
import { runDiffHunksTool } from './workflow-tools.js'
import { agentPrimitiveStore } from './operation-store.js'
import { parseGitPorcelainZ } from './git-porcelain.js'

const runExec = promisify(execFile)

function unwrapCommand(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && 'command' in raw) {
    const inner = (raw as { command: unknown }).command
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) return inner
  }
  return raw
}

// Per-(taskId, terminalId) delta read cursors so agents don't re-read full scrollback.
const terminalReadCursors = new Map<string, number>()

async function runGitCmd(cwd: string, args: string[], timeoutMs = 15_000): Promise<string> {
  const { stdout } = await runExec('git', args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
  })
  return stdout
}

async function runGhCmd(
  s: Services,
  cwd: string,
  args: string[],
  timeoutMs = 30_000,
): Promise<string> {
  const ghEnv = await s.pulls.githubEnvironment(cwd).catch(() => ({}))
  const { stdout } = await runExec('gh', args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, ...ghEnv },
  })
  return stdout
}

function readLiveTerminalBuffer(s: Services, taskId: string, terminalId: string): string {
  try {
    const session = s.terminals?.get?.(terminalId)
    if (!session) return ''
    if (session.info.taskId !== taskId && session.info.taskId !== STUDIO_TERMINAL_SCOPE) {
      throw new HttpError(403, '[OUTSIDE_SCOPE] Terminal belongs to another thread.')
    }
    return session.buffer ?? ''
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) throw error
    return ''
  }
}

/**
 * `git_context` — Compact git status, diff stats, bounded file hunks, hunk stage/unstage,
 * compact log, line-range blame, worktree compare, and cherry-pick files.
 */
export async function runGitContextTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(gitContextToolInputSchema, unwrapCommand(raw))
  const cwd = await resolveToolCheckoutDir(s, taskId, command.checkoutId)

  if (command.action === 'summary') {
    const [branchRaw, porcelain, aheadBehind] = await Promise.all([
      runGitCmd(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'HEAD'),
      runGitCmd(cwd, ['status', '--porcelain=v1', '-z', '-uall']).catch(() => ''),
      runGitCmd(cwd, ['rev-list', '--left-right', '--count', '@{u}...HEAD']).catch(() => ''),
    ])
    const staged: string[] = []
    const unstaged: string[] = []
    const untracked: string[] = []
    const conflicted: string[] = []
    for (const entry of parseGitPorcelainZ(porcelain)) {
      if (entry.conflicted) conflicted.push(entry.path)
      else if (entry.untracked) untracked.push(entry.path)
      else {
        if (entry.indexStatus !== ' ') staged.push(entry.path)
        if (entry.worktreeStatus !== ' ') unstaged.push(entry.path)
      }
    }
    const [behindStr, aheadStr] = aheadBehind.trim().split(/\s+/)
    return {
      branch: branchRaw.trim(),
      behind: Number(behindStr ?? 0) || 0,
      ahead: Number(aheadStr ?? 0) || 0,
      stagedCount: staged.length,
      unstagedCount: unstaged.length,
      untrackedCount: untracked.length,
      conflicted,
      staged: staged.slice(0, 40),
      unstaged: unstaged.slice(0, 40),
      untracked: untracked.slice(0, 40),
    }
  }

  if (command.action === 'diff_stat') {
    const args = command.base
      ? ['diff', '--numstat', `${command.base}...HEAD`]
      : ['diff', '--numstat', 'HEAD']
    if (command.paths?.length) args.push('--', ...command.paths)
    const numstat = await runGitCmd(cwd, args).catch(() =>
      !command.base
        ? runGitCmd(cwd, [
            'diff',
            '--numstat',
            '--cached',
            ...(command.paths?.length ? ['--', ...command.paths] : []),
          ]).catch(() => '')
        : '',
    )
    const files = numstat
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [added, removed, path] = line.split('\t')
        return {
          path: path ?? '',
          added: added === '-' ? 0 : Number(added ?? 0),
          removed: removed === '-' ? 0 : Number(removed ?? 0),
          binary: added === '-',
        }
      })
    return {
      base: command.base ?? 'HEAD',
      fileCount: files.length,
      totalAdded: files.reduce((sum, f) => sum + f.added, 0),
      totalRemoved: files.reduce((sum, f) => sum + f.removed, 0),
      files: files.slice(0, 120),
    }
  }

  if (command.action === 'diff_file') {
    if (!command.path) throw new HttpError(400, 'Provide path for action="diff_file".')
    const filePath = command.path
    resolveContainedPath(cwd, filePath)
    const task = s.store.task(taskId)
    const tracked = task.files.find((f) => f.path === filePath)
    if (tracked) {
      const allHunks = buildUnifiedHunksFromTexts(tracked.before, tracked.after)
      const hunkOffset = Math.min(allHunks.length, Math.max(0, command.hunkOffset ?? 0))
      const maxHunks = command.limit ?? 20
      const MAX_DIFF_BYTES = 16 * 1024
      const selected: typeof allHunks = []
      let usedBytes = 0
      let truncatedByBytes = false
      for (let i = hunkOffset; i < allHunks.length && selected.length < maxHunks; i++) {
        const hunk = allHunks[i]!
        const hunkBytes = Buffer.byteLength(JSON.stringify(hunk), 'utf8')
        if (selected.length > 0 && usedBytes + hunkBytes > MAX_DIFF_BYTES) {
          truncatedByBytes = true
          break
        }
        selected.push(hunk)
        usedBytes += hunkBytes
      }
      const nextHunkIndex = hunkOffset + selected.length
      const hasMore = nextHunkIndex < allHunks.length
      return {
        path: filePath,
        hunkCount: allHunks.length,
        hunkOffset,
        returnedHunks: selected.length,
        hunks: selected,
        ...(hasMore ? { hasMore: true, nextHunkIndex } : {}),
        ...(truncatedByBytes ? { truncatedByBytes: true } : {}),
      }
    }
    const patch = await runGitCmd(cwd, ['diff', 'HEAD', '--', filePath]).catch(() =>
      runGitCmd(cwd, ['diff', '--cached', '--', filePath]).catch(() =>
        runGitCmd(cwd, ['diff', '--', filePath]).catch(() => ''),
      ),
    )
    const patchLines = patch.split('\n')
    const headerLines: string[] = []
    const patchHunks: string[] = []
    let currentHunk: string[] | null = null
    for (const line of patchLines) {
      if (line.startsWith('@@ ')) {
        if (currentHunk) patchHunks.push(currentHunk.join('\n'))
        currentHunk = [line]
      } else if (currentHunk) {
        currentHunk.push(line)
      } else {
        headerLines.push(line)
      }
    }
    if (currentHunk) patchHunks.push(currentHunk.join('\n'))
    if (patchHunks.length > 0) {
      const hunkOffset = Math.min(patchHunks.length, Math.max(0, command.hunkOffset ?? 0))
      const maxHunks = command.limit ?? 20
      const MAX_DIFF_BYTES = 16 * 1024
      const header = headerLines.join('\n')
      let usedBytes = Buffer.byteLength(header, 'utf8')
      const selected: string[] = []
      let truncatedByBytes = false
      for (let i = hunkOffset; i < patchHunks.length && selected.length < maxHunks; i++) {
        const hunkText = patchHunks[i]!
        const hunkBytes = Buffer.byteLength(hunkText, 'utf8') + 1
        if (selected.length > 0 && usedBytes + hunkBytes > MAX_DIFF_BYTES) {
          truncatedByBytes = true
          break
        }
        selected.push(hunkText)
        usedBytes += hunkBytes
      }
      const nextHunkIndex = hunkOffset + selected.length
      const hasMore = nextHunkIndex < patchHunks.length
      const combined = [header, ...selected].filter(Boolean).join('\n')
      const truncated = truncatedByBytes || Buffer.byteLength(combined, 'utf8') > MAX_DIFF_BYTES
      return {
        path: filePath,
        hunkCount: patchHunks.length,
        hunkOffset,
        returnedHunks: selected.length,
        patch: combined.slice(0, MAX_DIFF_BYTES),
        truncated,
        ...(hasMore ? { hasMore: true, nextHunkIndex } : {}),
        ...(truncatedByBytes ? { truncatedByBytes: true } : {}),
      }
    }
    return { path: filePath, patch: patch.slice(0, 16_000), truncated: patch.length > 16_000 }
  }

  if (command.action === 'stage_hunk' || command.action === 'unstage_hunk') {
    if (readOnly) throw new HttpError(403, 'Hunk staging requires write access.')
    if (!command.path) throw new HttpError(400, 'Provide path to stage/unstage a hunk.')
    resolveContainedPath(cwd, command.path)
    let tracked = s.store.task(taskId).files.find((f) => f.path === command.path)
    if (!tracked) {
      await refreshTaskChanges(s.store, s.git, taskId, cwd).catch(() => undefined)
      tracked = s.store.task(taskId).files.find((f) => f.path === command.path)
    }
    if (!tracked) throw new HttpError(404, `No tracked diff found for ${command.path}`)
    const hunks = buildUnifiedHunksFromTexts(tracked.before, tracked.after)
    const idx = command.hunkIndex ?? 0
    const hunk = hunks[idx]
    if (!hunk) throw new HttpError(404, `Hunk #${idx} not found in ${command.path}`)
    const fullPatch = `--- a/${command.path}\n+++ b/${command.path}\n${hunk.header}\n${hunk.lines.join('\n')}\n`
    const applyArgs =
      command.action === 'stage_hunk'
        ? ['apply', '--cached', '--unidiff-zero', '-']
        : ['apply', '--cached', '--reverse', '--unidiff-zero', '-']
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = execFile('git', applyArgs, { cwd }, (err) => {
        if (err) rejectPromise(new HttpError(409, err.message))
        else resolvePromise()
      })
      child.stdin?.end(fullPatch)
    })
    return { ok: true as const, action: command.action, path: command.path, hunkIndex: idx }
  }

  if (command.action === 'list_hunks' || command.action === 'discard_hunk') {
    if (command.action === 'discard_hunk' && readOnly) {
      throw new HttpError(403, '[READ_ONLY] Discarding hunks requires write access.')
    }
    return runDiffHunksTool(
      s,
      taskId,
      {
        action: command.action === 'list_hunks' ? 'list' : 'discard',
        path: command.path,
        hunkIndex: command.hunkIndex,
      },
      readOnly,
    )
  }

  if (command.action === 'stage_paths' || command.action === 'unstage_paths') {
    if (readOnly) throw new HttpError(403, `[READ_ONLY] ${command.action} requires write access.`)
    const targets = command.paths?.length ? command.paths : command.path ? [command.path] : []
    if (!targets.length)
      throw new HttpError(400, `Provide path or paths for action="${command.action}".`)
    for (const rel of targets) resolveContainedPath(cwd, rel)
    if (command.action === 'stage_paths') {
      await runGitCmd(cwd, ['add', '--', ...targets])
    } else {
      const hasHead = await runGitCmd(cwd, ['rev-parse', '--verify', 'HEAD'])
        .then(() => true)
        .catch(() => false)
      if (hasHead) {
        await runGitCmd(cwd, ['reset', 'HEAD', '--', ...targets])
      } else {
        await runGitCmd(cwd, ['rm', '--cached', '--quiet', '--ignore-unmatch', '--', ...targets])
      }
    }
    const staged = (await runGitCmd(cwd, ['diff', '--cached', '--name-only', '-z']).catch(() => ''))
      .split('\0')
      .filter(Boolean)
    return { ok: true as const, action: command.action, paths: targets, stagedFiles: staged }
  }

  if (command.action === 'prepare_commit' || command.action === 'commit') {
    const head = (await runGitCmd(cwd, ['rev-parse', 'HEAD']).catch(() => '')).trim()
    const branch = (
      await runGitCmd(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')
    ).trim()
    const staged = (await runGitCmd(cwd, ['diff', '--cached', '--name-only', '-z']).catch(() => ''))
      .split('\0')
      .filter(Boolean)
    const store = agentPrimitiveStore(s)
    if (command.action === 'prepare_commit') {
      if (!staged.length && !command.paths?.length) {
        throw new HttpError(400, 'No staged files to commit. Stage paths or hunks first.')
      }
      const selected = command.paths?.length ? command.paths : staged
      const unrelatedStaged = staged.filter((file) => !selected.includes(file))
      const proposal = store.createProposal({
        taskId,
        kind: 'git_commit',
        title: `Commit on ${branch}: ${(command.message ?? 'Update').split('\n')[0]?.slice(0, 72)}`,
        expectedHead: head,
        runtimeId: s.runtimeId,
        payload: {
          branch,
          expectedHead: head,
          message: command.message ?? '',
          files: selected,
          unrelatedStaged,
        },
      })
      return {
        proposalId: proposal.id,
        operationId: proposal.operationId,
        status: 'pending_approval' as const,
        branch,
        expectedHead: head,
        files: selected,
        unrelatedStaged,
        note: 'Prepared commit proposal. Pass proposalId and expectedHead to action="commit" once authorized.',
      }
    }
    if (readOnly) throw new HttpError(403, '[READ_ONLY] git_context.commit requires write access.')
    if (!command.message?.trim()) throw new HttpError(400, 'Provide message for action="commit".')
    if (command.expectedHead && head && command.expectedHead !== head) {
      throw new HttpError(
        409,
        `[STALE_REVISION] HEAD is now ${head}, expected ${command.expectedHead}. Prepare a new commit proposal.`,
      )
    }
    if (command.paths?.length) {
      for (const rel of command.paths) resolveContainedPath(cwd, rel)
      if (!command.allowUnrelatedStaged) {
        const unrelated = staged.filter((file) => !command.paths!.includes(file))
        if (unrelated.length) {
          throw new HttpError(
            409,
            `[STALE_REVISION] Unrelated staged files exist (${unrelated.slice(0, 5).join(', ')}). Preserve them or pass allowUnrelatedStaged:true.`,
          )
        }
      }
      await runGitCmd(cwd, ['add', '--', ...command.paths])
    }
    const stagedNow = (
      await runGitCmd(cwd, ['diff', '--cached', '--name-only', '-z']).catch(() => '')
    )
      .split('\0')
      .filter(Boolean)
    if (!stagedNow.length) throw new HttpError(400, 'Nothing staged to commit.')
    await runGitCmd(cwd, ['commit', '-m', command.message.trim()])
    const newHead = (await runGitCmd(cwd, ['rev-parse', 'HEAD']).catch(() => '')).trim()
    const op = store.createOperation({
      taskId,
      kind: 'git_commit',
      title: `Committed ${newHead.slice(0, 8)} on ${branch}`,
      status: 'succeeded',
      expectedRevision: newHead,
      result: { commit: newHead, branch, files: stagedNow },
    })
    if (command.proposalId) {
      const prop = store.proposals.get(command.proposalId)
      if (prop && prop.taskId === taskId) {
        prop.consumedAt = new Date().toISOString()
        store.updateOperation(prop.operationId, {
          status: 'succeeded',
          result: { commit: newHead },
        })
      }
    }
    await refreshTaskChanges(s.store, s.git, taskId, cwd).catch(() => undefined)
    return { ok: true as const, commit: newHead, branch, files: stagedNow, operationId: op.id }
  }

  if (command.action === 'prepare_push' || command.action === 'push') {
    const head = (await runGitCmd(cwd, ['rev-parse', 'HEAD']).catch(() => '')).trim()
    const branch =
      command.branch?.trim() ||
      (await runGitCmd(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim()
    const remote = command.remote?.trim() || 'origin'
    const store = agentPrimitiveStore(s)
    if (command.action === 'prepare_push') {
      const ahead = (
        await runGitCmd(cwd, ['log', `${remote}/${branch}..HEAD`, '--oneline']).catch(() => '')
      )
        .split('\n')
        .filter(Boolean)
      const proposal = store.createProposal({
        taskId,
        kind: 'git_push',
        title: `Push ${branch} (${head.slice(0, 8)}) to ${remote}`,
        expectedHead: head,
        runtimeId: s.runtimeId,
        payload: {
          remote,
          branch,
          expectedHead: head,
          setUpstream: Boolean(command.setUpstream),
          aheadCount: ahead.length,
          commits: ahead.slice(0, 10),
        },
      })
      return {
        proposalId: proposal.id,
        operationId: proposal.operationId,
        status: 'pending_approval' as const,
        remote,
        branch,
        expectedHead: head,
        aheadCount: ahead.length,
        commits: ahead.slice(0, 10),
        note: 'Push requires explicit human approval or an active external-send session grant.',
      }
    }
    if (readOnly) throw new HttpError(403, '[READ_ONLY] git_context.push requires write access.')
    if (command.expectedHead && head && command.expectedHead !== head) {
      throw new HttpError(
        409,
        `[STALE_REVISION] HEAD is now ${head}, expected ${command.expectedHead}. Prepare a fresh push proposal.`,
      )
    }
    const pushTarget = { cwd, remote, branch }
    const pushInput = { expectedHead: head, setUpstream: Boolean(command.setUpstream) }
    const pushDigest = computeOperationDigest('git_context.push', pushTarget, pushInput)
    const approvedOp = s.operationJournal.findApprovedForDigest(
      'git_context.push',
      pushDigest,
      taskId,
    )
    const granted = s.sessionGrants.matches({
      taskId,
      toolName: 'git_context',
      buttonLabel: 'publish',
    })
    if (!granted.covered && !approvedOp) {
      const proposal = store.createProposal({
        taskId,
        kind: 'git_push',
        title: `Push ${branch} (${head.slice(0, 8)}) to ${remote}`,
        expectedHead: head,
        runtimeId: s.runtimeId,
        payload: { remote, branch, expectedHead: head, setUpstream: Boolean(command.setUpstream) },
      })
      const stagedOp = s.operationJournal.prepare({
        actionKey: 'git_context.push',
        idempotencyKey: `git_push:${taskId}:${pushDigest}`,
        taskId,
        kind: 'git_push',
        title: `Push ${branch} (${head.slice(0, 8)}) to ${remote}`,
        target: pushTarget,
        input: pushInput,
        digest: pushDigest,
        requiresDecision: true,
      })
      throw new HttpError(
        403,
        `[APPROVAL_REQUIRED] External push requires Decision Deck approval or a session external-send grant. Staged proposal ${proposal.id} (operation ${stagedOp.id}, digest ${stagedOp.digest.slice(0, 19)}).`,
      )
    }
    const pushOp =
      approvedOp ??
      s.operationJournal.prepare({
        actionKey: 'git_context.push',
        taskId,
        kind: 'git_push',
        title: `Push ${branch} (${head.slice(0, 8)}) to ${remote}`,
        target: pushTarget,
        input: pushInput,
        digest: pushDigest,
        requiresDecision: false,
      })
    const pushArgs = ['push', ...(command.setUpstream ? ['-u'] : []), remote, branch]
    const { entry } = await s.operationJournal.runDispatched(pushOp.id, {
      expectedDigest: pushDigest,
      executor: async () => {
        await s.git.command(cwd, pushArgs)
        return { remote, branch, head }
      },
    })
    store.createOperation({
      taskId,
      kind: 'git_push',
      title: `Pushed ${branch} (${head.slice(0, 8)}) to ${remote}`,
      status: 'succeeded',
      expectedRevision: head,
      result: { remote, branch, head, journalOperationId: entry.id },
    })
    return { ok: true as const, remote, branch, head, operationId: entry.id }
  }

  if (command.action === 'log_compact') {
    const limit = command.limit ?? 15
    const args = [
      'log',
      `-n`,
      String(limit),
      '--pretty=format:%h%x09%cs%x09%an%x09%s',
      ...(command.path ? ['--', command.path] : []),
    ]
    const rawLog = await runGitCmd(cwd, args).catch(() => '')
    const commits = rawLog
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [hash, date, author, subject] = line.split('\t')
        return { hash, date, author, subject }
      })
    return { count: commits.length, commits }
  }

  if (command.action === 'blame_range') {
    if (!command.path) throw new HttpError(400, 'Provide path for action="blame_range".')
    resolveContainedPath(cwd, command.path)
    const start = command.startLine ?? 1
    const end = command.endLine ?? start + 40
    if (end < start) {
      throw new HttpError(400, 'endLine must be greater than or equal to startLine.')
    }
    const rawBlame = await runGitCmd(cwd, [
      'blame',
      '-L',
      `${start},${end}`,
      '--line-porcelain',
      '--',
      command.path,
    ])
    const entries: Array<{
      line: number
      hash: string
      author: string
      summary: string
      code: string
    }> = []
    let current: { line: number; hash: string; author: string; summary: string } | null = null
    for (const line of rawBlame.split('\n')) {
      const header = /^([0-9a-f]{40})\s+\d+\s+(\d+)/.exec(line)
      if (header) {
        current = { line: Number(header[2]), hash: header[1]!.slice(0, 8), author: '', summary: '' }
      } else if (current && line.startsWith('author ')) {
        current.author = line.slice(7).trim()
      } else if (current && line.startsWith('summary ')) {
        current.summary = line.slice(8).trim()
      } else if (current && line.startsWith('\t')) {
        entries.push({ ...current, code: line.slice(1) })
        current = null
      }
    }
    return { path: command.path, startLine: start, endLine: end, entries }
  }

  if (command.action === 'compare_worktrees') {
    if (!command.otherTaskId) throw new HttpError(400, 'Provide otherTaskId to compare worktrees.')
    const left = s.store.task(taskId)
    const right = s.store.task(command.otherTaskId)
    const files = await compareTaskWorktrees(s, left, right)
    return {
      leftTaskId: left.id,
      rightTaskId: right.id,
      fileCount: files.length,
      files: files.map((f) => ({
        path: f.path,
        status: f.status,
        leftSummary: f.leftSummary,
        rightSummary: f.rightSummary,
      })),
    }
  }

  // cherry_pick_files
  if (readOnly) throw new HttpError(403, 'cherry_pick_files requires write access.')
  if (!command.sourceTaskId || !command.paths?.length) {
    throw new HttpError(400, 'Provide sourceTaskId and paths for action="cherry_pick_files".')
  }
  const sourceDir = await resolveToolCheckoutDir(s, command.sourceTaskId)
  const appliedPaths: string[] = []
  const failedPaths: string[] = []
  const errors: Record<string, string> = {}
  for (const rel of command.paths) {
    try {
      await takeWorktreeFile(s.git, sourceDir, cwd, rel)
      appliedPaths.push(rel)
    } catch (err) {
      failedPaths.push(rel)
      errors[rel] = err instanceof Error ? err.message : String(err)
    }
  }
  await refreshTaskChanges(s.store, s.git, taskId, cwd).catch(() => undefined)
  return {
    ok: failedPaths.length === 0,
    appliedPaths,
    failedPaths,
    ...(Object.keys(errors).length ? { errors } : {}),
  }
}

/**
 * `terminal_query` — Structured OSC 133 command blocks, server-side regex scrollback search,
 * and cursor-based delta reads so agents never re-read 32 KiB terminal buffers.
 */
export function runTerminalQueryTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(terminalQueryToolInputSchema, unwrapCommand(raw))
  const terminalId = command.terminalId

  if (command.action === 'blocks') {
    const all = s.dailyErgonomics.listTerminalCommandBlocks(terminalId)
    const limit = command.last ?? 10
    const slice = all.slice(-limit)
    return {
      terminalId,
      totalBlocks: all.length,
      blocks: slice,
    }
  }

  if (command.action === 'search') {
    if (!command.pattern) throw new HttpError(400, 'Provide pattern for action="search".')
    try {
      new RegExp(command.pattern)
    } catch (err) {
      throw new HttpError(
        400,
        `Invalid search pattern: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
    const blocks = s.dailyErgonomics.listTerminalCommandBlocks(terminalId)
    const blockText = blocks.map((b) => `$ ${b.command}\n${b.outputPreview ?? ''}`).join('\n')
    const fallbackText = blockText || readLiveTerminalBuffer(s, taskId, terminalId)
    const matches = s.dailyErgonomics
      .searchTerminalOutput(terminalId, command.pattern, fallbackText)
      .slice(0, command.maxMatches ?? 30)
    return { terminalId, pattern: command.pattern, matchCount: matches.length, matches }
  }

  // action === 'delta'
  const blocks = s.dailyErgonomics.listTerminalCommandBlocks(terminalId)
  const blockText = blocks.map((b) => `$ ${b.command}\n${b.outputPreview ?? ''}`).join('\n---\n')
  const fullText = blockText || readLiveTerminalBuffer(s, taskId, terminalId)
  const cursorKey = `${taskId}:${terminalId}`
  const offset = command.sinceOffset ?? terminalReadCursors.get(cursorKey) ?? 0
  const safeOffset = offset < 0 || offset > fullText.length ? 0 : offset
  const delta = fullText.slice(safeOffset, safeOffset + 12_000)
  const nextOffset = safeOffset + delta.length
  terminalReadCursors.set(cursorKey, nextOffset)
  return {
    terminalId,
    offset: safeOffset,
    nextOffset,
    hasMore: nextOffset < fullText.length,
    delta,
  }
}

/**
 * `context_control` — Inspect per-category context token budget, check model fit,
 * and reversibly apply/restore selective compaction snapshots.
 */
export function runContextControlTool(s: Services, taskId: string, raw: unknown, readOnly = false) {
  const command = decode(contextControlToolInputSchema, unwrapCommand(raw))

  if (command.action === 'inspect') {
    return computeTaskContextBreakdown(s, taskId, {
      ...(command.contextLimit ? { contextLimit: command.contextLimit } : {}),
    })
  }

  if (command.action === 'check_fit') {
    return checkTaskModelFit(s, {
      taskId,
      modelContextLimit: command.contextLimit ?? 200_000,
      ...(command.tpmLimit ? { tpmLimit: command.tpmLimit } : {}),
    })
  }

  if (command.action === 'distill_thread' || command.action === 'resume_recap') {
    if (readOnly && command.action === 'distill_thread' && command.target === 'eval') {
      throw new HttpError(
        403,
        '[READ_ONLY] Distilling a thread to a local eval requires write access.',
      )
    }
    return s.leapfrog.runMcpTool(
      s,
      taskId,
      {
        action: command.action,
        ...(command.action === 'distill_thread' && command.target
          ? { distillTarget: command.target }
          : {}),
      },
      readOnly,
    )
  }

  if (readOnly) throw new HttpError(403, 'Context compaction requires write access.')

  if (command.action === 'selective_compact') {
    const task = s.store.task(taskId)
    if (task.status === 'running') {
      throw new HttpError(409, 'Cannot compact thread history while the thread is running.')
    }
    const direction = command.direction ?? 'up_to_here'
    const keepRecent = command.keepRecentMessages ?? 4
    let anchorId = command.anchorMessageId
    if (!anchorId) {
      const defaultIdx =
        direction === 'up_to_here' ? task.messages.length - keepRecent - 1 : Math.max(0, keepRecent)
      if (defaultIdx < 0 || defaultIdx >= task.messages.length) {
        throw new HttpError(
          400,
          'Not enough older messages to compact while keeping recent messages.',
        )
      }
      anchorId = task.messages[defaultIdx]?.id
    }
    if (!anchorId) throw new HttpError(400, 'No messages available to compact.')
    const { snapshot, messages } = compactTaskMessages(s, {
      taskId,
      direction,
      anchorMessageId: anchorId,
      summaryText: command.summaryText,
    })
    return {
      ok: true as const,
      compactionId: snapshot.compactionId,
      replacedCount: snapshot.replacedCount,
      remainingCount: messages.length,
      restorable: true as const,
    }
  }

  if (command.action === 'restore') {
    if (!command.compactionId) {
      throw new HttpError(400, 'Provide compactionId to restore a compaction snapshot.')
    }
    if (!restoreSelectiveCompactionSnapshotIntoTask(s, command.compactionId, taskId)) {
      throw new HttpError(404, 'Compaction snapshot not found for this thread.')
    }
    return {
      ok: true as const,
      compactionId: command.compactionId,
      restoredMessages: s.store.task(taskId).messages.length,
    }
  }

  // overflow_recover
  return recoverTaskContextOverflow(s, taskId, {
    ...(command.keepRecentMessages ? { keepRecentMessages: command.keepRecentMessages } : {}),
  })
}

/**
 * `forge_work` — Unified PR summary, unresolved comments, PR revision diff, and issue
 * read/search/link across GitHub, GitLab, Azure, Bitbucket, Jira, and Linear using
 * Dovo's authenticated local forge caches.
 */
export async function runForgeWorkTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(forgeWorkToolInputSchema, unwrapCommand(raw))
  const task = s.store.taskSummary(taskId)
  const cwd = await resolveToolCheckoutDir(s, taskId)

  if (command.action === 'merge_train' || command.action === 'rollback_train') {
    if (readOnly)
      throw new HttpError(403, `[READ_ONLY] forge_work.${command.action} requires write access.`)
    if (command.action === 'rollback_train') {
      if (!command.trainId) {
        throw new HttpError(400, 'Provide trainId for action="rollback_train".')
      }
      return s.leapfrog.runMcpTool(
        s,
        taskId,
        { action: 'rollback_train', trainId: command.trainId },
        readOnly,
      )
    }
    return s.leapfrog.runMcpTool(
      s,
      taskId,
      {
        action: 'merge_train',
        ...(command.subthreadIds ? { subthreadIds: command.subthreadIds } : {}),
        ...(command.verifyCommand ? { verifyCommand: command.verifyCommand } : {}),
      },
      readOnly,
    )
  }

  if (
    command.action === 'prepare_pr' ||
    command.action === 'create_pr' ||
    command.action === 'update_pr' ||
    command.action === 'prepare_comment_reply' ||
    command.action === 'comment_reply' ||
    command.action === 'prepare_artifact' ||
    command.action === 'publish_artifact'
  ) {
    const cwd = await resolveToolCheckoutDir(s, taskId)
    const head = (await runGitCmd(cwd, ['rev-parse', 'HEAD']).catch(() => '')).trim()
    const currentBranch = (
      await runGitCmd(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')
    ).trim()
    const store = agentPrimitiveStore(s)

    if (command.action === 'prepare_pr') {
      const proposal = store.createProposal({
        taskId,
        kind: command.number ? 'pr_update' : 'pr_create',
        title: command.title ?? `Draft PR from ${currentBranch}`,
        expectedHead: head,
        runtimeId: s.runtimeId,
        payload: {
          number: command.number,
          title: command.title ?? task.title,
          body: command.body ?? '',
          base: command.base ?? 'main',
          head: command.head ?? currentBranch,
          draft: command.draft !== false,
          expectedHead: head,
        },
      })
      return {
        proposalId: proposal.id,
        operationId: proposal.operationId,
        status: 'pending_approval' as const,
        expectedHead: head,
        proposal: proposal.payload,
        note: 'PR proposal staged for review. Nothing leaves this machine until approved or covered by an external-send session grant.',
      }
    }

    if (command.action === 'prepare_comment_reply') {
      if (!command.number || !command.body?.trim()) {
        throw new HttpError(400, 'Provide number and body for action="prepare_comment_reply".')
      }
      const proposal = store.createProposal({
        taskId,
        kind: 'pr_comment',
        title: `Reply on PR #${command.number}`,
        expectedHead: head,
        runtimeId: s.runtimeId,
        payload: {
          number: command.number,
          commentId: command.commentId,
          body: command.body.trim(),
          resolveThread: Boolean(command.resolveThread),
        },
      })
      return {
        proposalId: proposal.id,
        operationId: proposal.operationId,
        status: 'pending_approval' as const,
        proposal: proposal.payload,
      }
    }

    if (command.action === 'prepare_artifact') {
      if (!command.number || !command.artifactPath) {
        throw new HttpError(400, 'Provide number and artifactPath for action="prepare_artifact".')
      }
      const abs = resolveContainedPath(cwd, command.artifactPath)
      const info = await stat(abs)
      const proposal = store.createProposal({
        taskId,
        kind: 'pr_artifact',
        title: `Attach ${command.artifactLabel ?? command.artifactPath} to PR #${command.number}`,
        expectedHead: head,
        runtimeId: s.runtimeId,
        payload: {
          number: command.number,
          artifactPath: command.artifactPath,
          artifactLabel: command.artifactLabel ?? command.artifactPath,
          bytes: info.size,
        },
      })
      return {
        proposalId: proposal.id,
        operationId: proposal.operationId,
        status: 'pending_approval' as const,
        proposal: proposal.payload,
      }
    }

    if (readOnly) {
      throw new HttpError(403, `[READ_ONLY] forge_work.${command.action} requires write access.`)
    }
    if (command.expectedHead && head && command.expectedHead !== head) {
      throw new HttpError(
        409,
        `[STALE_REVISION] HEAD is now ${head}, expected ${command.expectedHead}. Prepare a fresh proposal.`,
      )
    }
    const forgeActionKey = `forge_work.${command.action}`
    const forgeTarget = {
      cwd,
      number: command.number,
      head: command.head ?? currentBranch,
      base: command.base ?? 'main',
    }
    const forgeInput = {
      title: command.title,
      body: command.body,
      commentId: command.commentId,
      artifactPath: command.artifactPath,
      artifactLabel: command.artifactLabel,
      draft: command.draft,
      expectedHead: head,
    }
    const forgeDigest = computeOperationDigest(forgeActionKey, forgeTarget, forgeInput)
    const approvedForgeOp = s.operationJournal.findApprovedForDigest(
      forgeActionKey,
      forgeDigest,
      taskId,
    )
    const granted = s.sessionGrants.matches({
      taskId,
      toolName: 'forge_work',
      buttonLabel: 'publish',
    })
    if (!granted.covered && !approvedForgeOp) {
      const kind =
        command.action === 'comment_reply'
          ? 'pr_comment'
          : command.action === 'publish_artifact'
            ? 'pr_artifact'
            : command.action === 'update_pr'
              ? 'pr_update'
              : 'pr_create'
      const proposal = store.createProposal({
        taskId,
        kind,
        title: command.title ?? `PR ${command.action}`,
        expectedHead: head,
        runtimeId: s.runtimeId,
        payload: { ...command, expectedHead: head },
      })
      const stagedOp = s.operationJournal.prepare({
        actionKey: forgeActionKey,
        idempotencyKey: `${forgeActionKey}:${taskId}:${forgeDigest}`,
        taskId,
        kind,
        title: command.title ?? `PR ${command.action}`,
        target: forgeTarget,
        input: forgeInput,
        digest: forgeDigest,
        requiresDecision: true,
      })
      throw new HttpError(
        403,
        `[APPROVAL_REQUIRED] External forge mutation "${command.action}" requires Decision Deck approval or an active external-send session grant. Staged proposal ${proposal.id} (operation ${stagedOp.id}, digest ${stagedOp.digest.slice(0, 19)}).`,
      )
    }

    const forgeOp =
      approvedForgeOp ??
      s.operationJournal.prepare({
        actionKey: forgeActionKey,
        taskId,
        kind: command.action,
        title: command.title ?? `PR ${command.action}`,
        target: forgeTarget,
        input: forgeInput,
        digest: forgeDigest,
        requiresDecision: false,
      })

    if (command.action === 'create_pr') {
      const { entry, output: created } = await s.operationJournal.runDispatched(forgeOp.id, {
        expectedDigest: forgeDigest,
        executor: () =>
          s.pulls.create(cwd, {
            title: command.title ?? task.title,
            body: command.body ?? '',
            base: command.base ?? 'main',
            head: command.head ?? currentBranch,
            draft: command.draft !== false,
          }),
      })
      store.createOperation({
        taskId,
        kind: 'pr_create',
        title: `Created PR #${created.number}`,
        status: 'succeeded',
        expectedRevision: head,
        result: created,
      })
      return { ok: true as const, pull: created, operationId: entry.id }
    }

    if (command.action === 'update_pr') {
      if (!command.number) throw new HttpError(400, 'Provide number for action="update_pr".')
      const args = ['pr', 'edit', String(command.number)]
      if (command.title) args.push('--title', command.title)
      if (command.body !== undefined) args.push('--body', command.body)
      if (command.base) args.push('--base', command.base)
      const { entry } = await s.operationJournal.runDispatched(forgeOp.id, {
        expectedDigest: forgeDigest,
        executor: async () => {
          await runGhCmd(s, cwd, args)
          return { number: command.number }
        },
      })
      store.createOperation({
        taskId,
        kind: 'pr_update',
        title: `Updated PR #${command.number}`,
        status: 'succeeded',
        expectedRevision: head,
        result: { number: command.number },
      })
      return { ok: true as const, number: command.number, operationId: entry.id }
    }

    if (command.action === 'comment_reply') {
      if (!command.number || !command.body?.trim()) {
        throw new HttpError(400, 'Provide number and body for action="comment_reply".')
      }
      const { entry, output: posted } = await s.operationJournal.runDispatched(forgeOp.id, {
        expectedDigest: forgeDigest,
        executor: () =>
          s.pulls.comment(cwd, {
            number: command.number!,
            body: command.body!.trim(),
            ...(command.commentId ? { replyToId: command.commentId } : {}),
          }),
      })
      store.createOperation({
        taskId,
        kind: 'pr_comment',
        title: `Commented on PR #${command.number}`,
        status: 'succeeded',
        expectedRevision: head,
        result: posted,
      })
      return { ok: true as const, comment: posted, operationId: entry.id }
    }

    // publish_artifact
    if (!command.number || !command.artifactPath) {
      throw new HttpError(400, 'Provide number and artifactPath for action="publish_artifact".')
    }
    const absArtifact = resolveContainedPath(cwd, command.artifactPath)
    const artifactInfo = await stat(absArtifact)
    if (!artifactInfo.isFile()) {
      throw new HttpError(400, `Artifact "${command.artifactPath}" must be a regular file.`)
    }
    const attachSpec = command.artifactLabel
      ? `${absArtifact}#${command.artifactLabel}`
      : absArtifact
    const { entry } = await s.operationJournal.runDispatched(forgeOp.id, {
      expectedDigest: forgeDigest,
      executor: async () => {
        await runGhCmd(s, cwd, ['pr', 'edit', String(command.number), '--attach', attachSpec])
        return {
          number: command.number,
          artifactPath: command.artifactPath,
          bytes: artifactInfo.size,
        }
      },
    })
    store.createOperation({
      taskId,
      kind: 'pr_artifact',
      title: `Published artifact ${command.artifactLabel ?? command.artifactPath} to PR #${command.number}`,
      status: 'succeeded',
      expectedRevision: head,
      result: {
        number: command.number,
        artifactPath: command.artifactPath,
        bytes: artifactInfo.size,
      },
    })
    return {
      ok: true as const,
      number: command.number,
      artifactPath: command.artifactPath,
      bytes: artifactInfo.size,
      operationId: entry.id,
    }
  }

  if (
    command.action === 'pr_summary' ||
    command.action === 'pr_comments' ||
    command.action === 'pr_diff_since' ||
    command.action === 'compare_revisions'
  ) {
    const linked = task.linkedPullRequests?.[0]
    const number = command.number ?? linked?.number
    if (!number) {
      const list = await s.pullCache.list(cwd, 'open', 1, false)
      return {
        message: 'No PR number linked or specified; returning open PRs for this repo.',
        pulls: list.pulls.slice(0, command.limit ?? 10).map((p) => ({
          number: p.number,
          title: p.title,
          state: p.state,
          head: p.head,
          base: p.base,
          draft: p.draft,
        })),
      }
    }
    const detail = await s.pullCache.detail(cwd, number, false)
    const pull = detail.pull
    if (command.action === 'pr_summary') {
      return {
        number: pull.number,
        title: pull.title,
        state: pull.state,
        draft: pull.draft,
        head: pull.head,
        base: pull.base,
        mergeable: pull.mergeable,
        url: pull.url,
        checkSummary: detail.checks.slice(0, 20).map((c) => ({
          name: c.name,
          status: c.status,
          summary: c.summary,
        })),
        changedFiles: detail.files.length,
        bodyPreview: (pull.body ?? '').slice(0, 1200),
      }
    }
    if (command.action === 'pr_comments') {
      const comments = detail.comments ?? []
      const filtered =
        command.unresolvedOnly !== false
          ? comments.filter((c) => c.resolved !== true && c.outdated !== true)
          : comments
      const offset = Math.min(filtered.length, Math.max(0, command.offset ?? 0))
      const limit = command.limit ?? 10
      const page = filtered.slice(offset, offset + limit)
      const nextOffset = offset + page.length
      const hasMore = nextOffset < filtered.length
      return {
        number: pull.number,
        totalComments: comments.length,
        filteredComments: filtered.length,
        offset,
        returnedComments: page.length,
        ...(hasMore ? { hasMore: true, nextOffset } : {}),
        comments: page.map((c) => ({
          id: c.id,
          author: c.author,
          path: c.path,
          line: c.line,
          resolved: c.resolved,
          body: c.body.slice(0, 500),
          date: c.date,
        })),
      }
    }
    // pr_diff_since / compare_revisions
    const baseRev = command.baseRevision ?? pull.base
    const headRev = command.headRevision ?? pull.headSha ?? 'HEAD'
    const statOut = await runGitCmd(cwd, ['diff', '--stat', `${baseRev}...${headRev}`]).catch(() =>
      runGitCmd(cwd, ['diff', '--stat', `${baseRev}...HEAD`]).catch(() => ''),
    )
    return {
      number: pull.number,
      baseRevision: baseRev,
      headRevision: headRev,
      head: pull.head,
      prHeadSha: pull.headSha,
      changedFiles: detail.files
        .map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions }))
        .slice(0, 60),
      diffStat: statOut.slice(0, 8000),
    }
  }

  if (command.action === 'issue_search' || command.action === 'issue_read') {
    const query = command.query?.trim() ?? command.issueId?.trim() ?? ''
    const repo = s.store.get().repositories.find((r) => r.id === task.repositoryId)
    const rawResult = (await s.forgeWork.request(task.repositoryId, 'issues', {
      ...(query ? { query } : {}),
      limit: command.limit ?? 15,
    })) as {
      items?: Array<{ id?: string; key?: string; title?: string; state?: string; url?: string }>
    }
    const items = rawResult.items ?? []
    if (command.action === 'issue_read' && command.issueId) {
      const match = items.find(
        (item) => item.id === command.issueId || item.key === command.issueId,
      )
      return {
        repository: repo?.name ?? task.repositoryId,
        issue: match ?? null,
        availableCount: items.length,
      }
    }
    return {
      repository: repo?.name ?? task.repositoryId,
      count: items.length,
      items: items.slice(0, command.limit ?? 15).map((item) => ({
        id: item.id,
        key: item.key,
        title: item.title,
        state: item.state,
        url: item.url,
      })),
    }
  }

  // link_issue
  if (readOnly) throw new HttpError(403, 'Linking issues requires write access.')
  if (!command.issueId) throw new HttpError(400, 'Provide issueId for action="link_issue".')
  const key = command.issueId.trim()
  s.store.updateTask(taskId, (current) => ({
    ...current,
    statusCheckpoint: {
      status: current.statusCheckpoint?.status ?? 'in-progress',
      summary: current.statusCheckpoint?.summary
        ? `${current.statusCheckpoint.summary} [${key}]`.slice(0, 280)
        : `Linked issue ${key}`,
      updatedAt: new Date().toISOString(),
      updatedBy: 'agent' as const,
    },
  }))
  return { ok: true as const, taskId, linkedIssueId: key }
}

/**
 * `code_review` — Read/resolve native Dovo code review findings, organize a grouped review
 * guide, and inspect AI-vs-human line attribution.
 */
export async function runCodeReviewTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(codeReviewToolInputSchema, unwrapCommand(raw))

  if (command.action === 'list_findings') {
    const report = await s.taskReviews.read(taskId)
    const latest = command.reviewId
      ? report.reviews.find((r) => r.id === command.reviewId)
      : report.reviews[0]
    if (!latest) return { taskId, reviewId: null, findings: [] }
    const findings =
      command.unresolvedOnly !== false
        ? latest.findings.filter((f) => f.status === 'open')
        : latest.findings
    return {
      taskId,
      reviewId: latest.id,
      status: latest.status,
      totalFindings: latest.findings.length,
      findings: findings.map((f) => ({
        id: f.id,
        severity: f.severity,
        path: f.path,
        line: f.line,
        status: f.status,
        title: f.title,
        impact: f.impact.slice(0, 300),
        suggestion: f.suggestion.slice(0, 400),
      })),
    }
  }

  if (command.action === 'resolve_finding') {
    if (readOnly) throw new HttpError(403, 'Updating review findings requires write access.')
    if (!command.findingId) throw new HttpError(400, 'Provide findingId.')
    const report = await s.taskReviews.read(taskId)
    const reviewId =
      command.reviewId ??
      report.reviews.find((r) => r.findings.some((f) => f.id === command.findingId))?.id
    if (!reviewId) throw new HttpError(404, 'Review containing that findingId was not found.')
    const updated = await s.taskReviews.finding(
      taskId,
      reviewId,
      command.findingId,
      command.status ?? 'resolved',
      command.note,
    )
    return {
      ok: true as const,
      reviewId,
      findingId: command.findingId,
      reviewCount: updated.reviews.length,
    }
  }

  if (command.action === 'organize_guide') {
    const task = s.store.task(taskId)
    const groups = new Map<string, string[]>()
    for (const file of task.files) {
      const area = file.path.includes('/') ? file.path.split('/').slice(0, 2).join('/') : '(root)'
      const list = groups.get(area) ?? []
      list.push(file.path)
      groups.set(area, list)
    }
    return {
      taskId,
      totalFiles: task.files.length,
      groups: [...groups.entries()].map(([area, files]) => ({ area, files })),
    }
  }

  if (command.action === 'start') {
    if (readOnly)
      throw new HttpError(403, '[READ_ONLY] Starting a code review requires write access.')
    const started = await s.taskReviews.start(
      taskId,
      randomUUID(),
      undefined,
      command.scope === 'branch' ? 'branch' : 'working',
    )
    const store = agentPrimitiveStore(s)
    const op = store.createOperation({
      taskId,
      kind: 'code_review_start',
      title: `Started ${command.scope ?? 'working'} review`,
      status: 'succeeded',
      result: { reviewCount: started.reviews.length },
    })
    return { ok: true as const, operationId: op.id, latestReviewId: started.reviews[0]?.id ?? null }
  }

  if (command.action === 'stop') {
    if (readOnly)
      throw new HttpError(403, '[READ_ONLY] Stopping a code review requires write access.')
    const report = await s.taskReviews.read(taskId)
    const reviewId = command.reviewId ?? report.reviews[0]?.id
    if (!reviewId) throw new HttpError(404, 'No active review found to stop.')
    const stopped = await s.taskReviews.stop(taskId, reviewId)
    return { ok: true as const, reviewId, reviewCount: stopped.reviews.length }
  }

  if (
    command.action === 'save_draft' ||
    command.action === 'add_finding' ||
    command.action === 'request_fix'
  ) {
    if (readOnly)
      throw new HttpError(403, `[READ_ONLY] code_review.${command.action} requires write access.`)
    const store = agentPrimitiveStore(s)
    const evidence = store.recordEvidence({
      taskId,
      kind: 'review_finding',
      producer: `code_review.${command.action}`,
      revision: command.expectedHead,
      runtimeId: s.runtimeId,
      summary:
        command.title ?? command.note ?? `${command.action} on ${command.filePath ?? 'thread'}`,
      data: {
        reviewId: command.reviewId,
        findingId: command.findingId,
        filePath: command.filePath,
        line: command.line,
        severity: command.severity ?? 'warning',
        note: command.note,
      },
    })
    return { ok: true as const, action: command.action, evidenceId: evidence.id }
  }

  if (command.action === 'prepare_publish' || command.action === 'publish') {
    const store = agentPrimitiveStore(s)
    const report = await s.taskReviews.read(taskId)
    const review = command.reviewId
      ? report.reviews.find((r) => r.id === command.reviewId)
      : report.reviews[0]
    if (command.action === 'prepare_publish') {
      const proposal = store.createProposal({
        taskId,
        kind: 'review_publish',
        title: `Publish review (${command.event ?? 'COMMENT'}) for PR #${command.pullNumber ?? 'current'}`,
        expectedHead: command.expectedHead,
        runtimeId: s.runtimeId,
        payload: {
          reviewId: review?.id,
          pullNumber: command.pullNumber,
          event: command.event ?? 'COMMENT',
          findingCount: review?.findings.length ?? 0,
          note: command.note,
        },
      })
      return {
        proposalId: proposal.id,
        operationId: proposal.operationId,
        status: 'pending_approval' as const,
        proposal: proposal.payload,
        note: 'Review publish staged. Requires human approval or an external-send session grant.',
      }
    }
    if (readOnly) throw new HttpError(403, '[READ_ONLY] Publishing a review requires write access.')
    const granted = s.sessionGrants.matches({
      taskId,
      toolName: 'code_review',
      buttonLabel: 'publish',
    })
    if (!granted.covered) {
      const proposal = store.createProposal({
        taskId,
        kind: 'review_publish',
        title: `Publish review (${command.event ?? 'COMMENT'})`,
        expectedHead: command.expectedHead,
        runtimeId: s.runtimeId,
        payload: {
          reviewId: review?.id,
          pullNumber: command.pullNumber,
          event: command.event ?? 'COMMENT',
        },
      })
      throw new HttpError(
        403,
        `[APPROVAL_REQUIRED] Publishing review externally requires human approval or an external-send session grant. Staged proposal ${proposal.id}.`,
      )
    }
    const task = s.store.taskSummary(taskId)
    const pullNumber = command.pullNumber ?? task.linkedPullRequests?.[0]?.number
    if (!pullNumber) {
      throw new HttpError(
        400,
        'Provide pullNumber (or link a PR to this thread) for action="publish".',
      )
    }
    const cwd = await resolveToolCheckoutDir(s, taskId)
    const event = command.event ?? 'COMMENT'
    const eventFlag =
      event === 'APPROVE'
        ? '--approve'
        : event === 'REQUEST_CHANGES'
          ? '--request-changes'
          : '--comment'
    const openFindings = (review?.findings ?? []).filter((f) => f.status === 'open')
    const findingsText = openFindings
      .slice(0, 20)
      .map(
        (f) =>
          `- **${f.severity.toUpperCase()}** \`${f.path}${f.line ? `:${f.line}` : ''}\`: ${f.title}\n  ${f.impact}`,
      )
      .join('\n')
    const reviewBody = [command.note?.trim(), findingsText].filter(Boolean).join('\n\n')
    if (!reviewBody && event !== 'APPROVE') {
      throw new HttpError(
        400,
        'Provide note or ensure the review has open findings before publishing a review comment.',
      )
    }
    const ghArgs = ['pr', 'review', String(pullNumber), eventFlag]
    if (reviewBody) ghArgs.push('--body', reviewBody)
    await runGhCmd(s, cwd, ghArgs)
    const op = store.createOperation({
      taskId,
      kind: 'review_publish',
      title: `Published review ${review?.id ?? ''} on PR #${pullNumber}`,
      status: 'succeeded',
      expectedRevision: command.expectedHead,
      result: {
        reviewId: review?.id,
        pullNumber,
        event,
        findingCount: openFindings.length,
      },
    })
    return {
      ok: true as const,
      operationId: op.id,
      reviewId: review?.id ?? null,
      pullNumber,
      event,
    }
  }

  // attribution
  return {
    taskId,
    attribution: s.lineAttributions.summarizeCheckout(taskId),
  }
}

/**
 * `doc_extract` — Sandboxed, bounded spreadsheet (`.xlsx`/`.csv`), PDF, and RTF extraction
 * contained to the thread checkout without shelling out to Python/Node scripts.
 */
export async function runDocExtractTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(docExtractToolInputSchema, unwrapCommand(raw))
  const root = await resolveToolCheckoutDir(s, taskId, command.checkoutId)
  const fullPath = resolveContainedPath(root, command.path)
  const info = await stat(fullPath)
  if (info.size > 16 * 1024 * 1024) {
    throw new HttpError(413, 'Document exceeds 16 MB extraction limit.')
  }
  const bytes = await readFile(fullPath)

  if (command.action === 'spreadsheet_sheets' || command.action === 'spreadsheet_slice') {
    const preview = await spreadsheetPreview(bytes, command.sheet)
    if (command.action === 'spreadsheet_sheets') {
      return {
        path: command.path,
        sheets: preview.sheets,
        activeSheet: preview.sheet,
        previewRowCount: preview.rows.length,
        truncated: preview.truncated,
      }
    }
    const startRow = command.startRow ?? 0
    const maxRows = command.maxRows ?? 50
    const headers = preview.rows[0] ?? []
    const colIndexes = command.columns?.length
      ? command.columns
          .map((col) => headers.findIndex((h) => h.toLowerCase() === col.toLowerCase()))
          .filter((idx) => idx >= 0)
      : null
    const sliced = preview.rows
      .slice(startRow, startRow + maxRows)
      .map((row) => (colIndexes ? colIndexes.map((idx) => row[idx] ?? '') : row))
    return {
      path: command.path,
      sheet: preview.sheet,
      startRow,
      returnedRows: sliced.length,
      totalPreviewRows: preview.rows.length,
      truncated: preview.truncated || startRow + maxRows < preview.rows.length,
      rows: sliced,
    }
  }

  if (command.action === 'rtf_text') {
    if (bytes.byteLength > MAX_RTF_BYTES) {
      throw new HttpError(413, 'RTF document exceeds 8 MB limit.')
    }
    const paragraphs = parseRtf(bytes)
    const text = paragraphs
      .map((spans) => spans.map((span) => span.text).join(''))
      .join('\n')
      .slice(0, 24_000)
    return { path: command.path, paragraphCount: paragraphs.length, text }
  }

  // pdf_info / pdf_pages — lightweight local extraction using pdftotext if installed, else bounded ASCII stream fallback
  const header = bytes.subarray(0, 8).toString('latin1')
  if (!header.startsWith('%PDF-')) {
    throw new HttpError(422, 'File does not start with a %PDF- header.')
  }
  const rawLatin1 = bytes.toString('latin1')
  const pageMatches = rawLatin1.match(/\/Type\s*\/Page\b/g)
  const estimatedPages = Math.max(1, pageMatches ? pageMatches.length : 1)
  if (command.action === 'pdf_info') {
    return {
      path: command.path,
      bytes: bytes.byteLength,
      version: header.trim(),
      estimatedPages,
    }
  }
  const startPage = command.startPage ?? 1
  const endPage = command.endPage ?? Math.min(estimatedPages, startPage + 4)
  try {
    const { stdout } = await runExec(
      'pdftotext',
      ['-f', String(startPage), '-l', String(endPage), fullPath, '-'],
      { timeout: 10_000, maxBuffer: 1024 * 1024 },
    )
    return {
      path: command.path,
      startPage,
      endPage,
      estimatedPages,
      extractor: 'pdftotext',
      text: stdout.slice(0, 24_000),
      truncated: stdout.length > 24_000,
    }
  } catch {
    // Fallback: extract printable text literal tokens `(text)` from PDF streams without external binaries
    const chunks: string[] = []
    const literalPattern = /\(([^()\\]{2,200})\)/g
    let match: RegExpExecArray | null
    while ((match = literalPattern.exec(rawLatin1)) !== null && chunks.length < 400) {
      const cleaned = match[1]!.replace(/[^\x20-\x7e]+/g, ' ').trim()
      if (cleaned.length >= 2) chunks.push(cleaned)
    }
    return {
      path: command.path,
      startPage,
      endPage,
      estimatedPages,
      extractor: 'stream-fallback',
      text: chunks.join(' ').slice(0, 16_000),
    }
  }
}

/**
 * `dev_servers` — List detected dev servers (with LAN/Tailscale preview URLs), wait for an
 * HTTP port to become ready without `sleep` loops, tail logs, or stop a server owned by this thread.
 */
export async function runDevServersTool(
  s: Services,
  taskId: string,
  raw: unknown,
  origin?: string,
  readOnly = false,
) {
  const command = decode(devServersToolInputSchema, unwrapCommand(raw))
  const { servers } = await s.threadServers.list(taskId)
  const runtimeOrigin = origin

  if (command.action === 'list') {
    return {
      taskId,
      servers: servers.map((srv) => ({
        pid: srv.pid,
        port: srv.port,
        name: srv.name,
        source: srv.source,
        started: srv.started,
        localUrl: `http://127.0.0.1:${srv.port}`,
        ...(runtimeOrigin
          ? { mobilePreviewUrl: buildMobilePreviewUrl(runtimeOrigin, taskId, srv.port) }
          : {}),
      })),
    }
  }

  if (command.action === 'wait_ready') {
    const port = command.port ?? servers[0]?.port
    if (!port) throw new HttpError(400, 'Provide port (or start a dev server first).')
    const urlPath = command.path?.startsWith('/') ? command.path : `/${command.path ?? ''}`
    const targetUrl = `http://127.0.0.1:${port}${urlPath}`
    const deadline = Date.now() + (command.timeoutMs ?? 20_000)
    let lastError = 'unreachable'
    while (Date.now() < deadline) {
      try {
        const res = await fetch(targetUrl, { signal: AbortSignal.timeout(2000) })
        return {
          ready: true as const,
          port,
          url: targetUrl,
          status: res.status,
          ...(runtimeOrigin
            ? { mobilePreviewUrl: buildMobilePreviewUrl(runtimeOrigin, taskId, port) }
            : {}),
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err)
        await delay(300)
      }
    }
    return { ready: false as const, port, url: targetUrl, error: lastError }
  }

  if (command.action === 'logs_tail') {
    const terminalId = command.terminalId
    if (!terminalId) throw new HttpError(400, 'Provide terminalId for action="logs_tail".')
    const blocks = s.dailyErgonomics.listTerminalCommandBlocks(terminalId)
    const maxLines = command.lines ?? 50
    const blockText = blocks.map((b) => b.outputPreview ?? '').join('\n')
    const sourceText = blockText.trim() ? blockText : readLiveTerminalBuffer(s, taskId, terminalId)
    const text = sourceText.split('\n').slice(-maxLines).join('\n')
    return { terminalId, lines: maxLines, tail: text.slice(-8000) }
  }

  // stop
  if (readOnly) throw new HttpError(403, 'Stopping dev servers requires write access.')
  const target = servers.find(
    (srv) =>
      (command.pid !== undefined && srv.pid === command.pid) ||
      (command.port !== undefined && srv.port === command.port),
  )
  if (!target) throw new HttpError(404, 'Matching thread-owned dev server not found.')
  return s.threadServers.stop(
    { taskId, pid: target.pid, port: target.port, started: target.started },
    () => {},
  )
}

/**
 * `worktree_ops` — List repository worktrees, compare parallel thread worktrees,
 * cherry-pick files, spawn a shared-worktree follow-up thread, or sweep stale git locks.
 */
export async function runWorktreeOpsTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(worktreeOpsToolInputSchema, unwrapCommand(raw))
  const cwd = await resolveToolCheckoutDir(s, taskId)

  if (command.action === 'list_worktrees') {
    const out = await runGitCmd(cwd, ['worktree', 'list', '--porcelain']).catch(() => '')
    const items: Array<{ path: string; branch?: string; head?: string }> = []
    let cur: { path: string; branch?: string; head?: string } | null = null
    for (const line of out.split('\n')) {
      if (line.startsWith('worktree ')) {
        if (cur) items.push(cur)
        cur = { path: line.slice(9).trim() }
      } else if (cur && line.startsWith('HEAD ')) {
        cur.head = line.slice(5).trim().slice(0, 10)
      } else if (cur && line.startsWith('branch ')) {
        cur.branch = line
          .slice(7)
          .trim()
          .replace(/^refs\/heads\//, '')
      }
    }
    if (cur) items.push(cur)
    return { count: items.length, worktrees: items }
  }

  if (command.action === 'compare') {
    if (!command.otherTaskId) throw new HttpError(400, 'Provide otherTaskId to compare.')
    return runGitContextTool(
      s,
      taskId,
      { action: 'compare_worktrees', otherTaskId: command.otherTaskId },
      readOnly,
    )
  }

  if (command.action === 'cherry_pick_files') {
    return runGitContextTool(
      s,
      taskId,
      {
        action: 'cherry_pick_files',
        sourceTaskId: command.sourceTaskId,
        paths: command.paths,
      },
      readOnly,
    )
  }

  if (command.action === 'sweep_locks') {
    if (readOnly) throw new HttpError(403, 'Sweeping git locks requires write access.')
    const gitDir = (await runGitCmd(cwd, ['rev-parse', '--git-dir']).catch(() => '.git')).trim()
    const resolvedGitDir = resolve(cwd, gitDir)
    const lockCandidates = ['index.lock', 'HEAD.lock', 'shallow.lock']
    const removed: string[] = []
    for (const lockName of lockCandidates) {
      const full = join(resolvedGitDir, lockName)
      try {
        const st = await stat(full)
        if (Date.now() - st.mtimeMs > 60_000) {
          await unlink(full)
          removed.push(lockName)
        }
      } catch {
        /* lock absent */
      }
    }
    return { ok: true as const, removedLocks: removed }
  }

  // spawn_shared
  if (readOnly) throw new HttpError(403, 'Spawning a shared-worktree thread requires write access.')
  if (!command.prompt) throw new HttpError(400, 'Provide prompt for action="spawn_shared".')
  const source = s.store.task(taskId)
  const now = new Date().toISOString()
  const nextId = randomUUID()
  s.store.update((w) => ({
    ...w,
    tasks: [
      {
        id: nextId,
        title: command.title?.trim() || `${source.title} (shared worktree)`,
        repositoryId: source.repositoryId,
        agentId: command.agentId ?? source.agentId,
        execution: source.execution,
        ...(source.checkoutBranch ? { checkoutBranch: source.checkoutBranch } : {}),
        groupedParent: { threadId: source.id, label: 'Shared worktree' },
        status: 'draft' as const,
        draft: command.prompt!,
        example: false,
        messages: [],
        files: [],
        createdAt: now,
        updatedAt: now,
      },
      ...w.tasks,
    ],
  }))
  return {
    ok: true as const,
    taskId: nextId,
    sharedWithTaskId: source.id,
    note: 'Created shared-worktree follow-up thread with draft ready to run.',
  }
}

/**
 * `usage_telemetry` — Live thread token/cost summary, ACP quota pools, and empirical model scorecard.
 */
export function runUsageTelemetryTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(usageTelemetryToolInputSchema, unwrapCommand(raw))

  if (command.action === 'quota_pools') {
    const pools = { ...s.dailyErgonomics.listAcpQuotaPools() }
    const liveLimits = s.store.get().planLimits ?? []
    for (const limit of liveLimits) {
      const groupKey = limit.agentId ?? limit.account?.label ?? limit.provider
      const resetMs = limit.resetsAt
        ? limit.resetsAt < 1e12
          ? limit.resetsAt * 1000
          : limit.resetsAt
        : undefined
      const entry = {
        id: limit.windowId ?? `${limit.provider}:${limit.window}`,
        label: `${limit.provider} · ${limit.window}`,
        remainingRatio: Math.max(
          0,
          Math.min(1, Math.round((100 - limit.usedPercent) * 100) / 10_000),
        ),
        ...(resetMs ? { resetsAt: new Date(resetMs).toISOString() } : {}),
      }
      const existing = pools[groupKey] ?? []
      if (!existing.some((item) => item.id === entry.id)) {
        pools[groupKey] = [...existing, entry]
      }
    }
    return { pools }
  }

  if (command.action === 'model_scorecard') {
    return { scorecard: buildModelScorecard(s) }
  }

  // thread_spend
  const targetId = command.taskId ?? taskId
  const task = s.store.task(targetId)
  const turns = task.turns ?? []
  const totalEstimatedUsd = turns.reduce((sum, turn) => sum + (turn.estimatedCostUsd ?? 0), 0)
  const breakdown = computeTaskContextBreakdown(s, targetId)
  return {
    taskId: targetId,
    turnCount: turns.length,
    estimatedTokens: breakdown.totalTokens,
    estimatedCostUsd: Math.round(totalEstimatedUsd * 10_000) / 10_000,
    contextBreakdown: breakdown,
  }
}

/**
 * `guardrails_bench` — Check living formal guardrails (Lean/TLA+/Bend), benchmark candidate
 * worktrees head-to-head, or evaluate shadow CI fix eligibility.
 */
export async function runGuardrailsBenchTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(guardrailsBenchToolInputSchema, unwrapCommand(raw))

  if (command.action === 'check_guardrails') {
    const task = s.store.task(taskId)
    const editedPaths = task.files.map((f) => f.path)
    const cwd = await s.checkouts.reviewDirectory(taskId).catch(() => undefined)
    const head = cwd
      ? (await runGitCmd(cwd, ['rev-parse', 'HEAD']).catch(() => 'HEAD')).trim()
      : 'HEAD'
    const recorded = s.revisionChecks.listForTask(taskId)
    return {
      taskId,
      revision: head,
      ...evaluateFormalGuardrails(editedPaths, head, recorded),
    }
  }

  if (command.action === 'shadow_ci_eligibility') {
    return evaluateShadowCiEligibility(s, taskId)
  }

  // benchmark_worktrees
  if (readOnly) throw new HttpError(403, 'Benchmarking worktrees requires write/command access.')
  if (
    s.store.get().tasks.some((task) => task.id === taskId) &&
    containerSandboxEnabled(threadContainerSandbox(s.store, taskId))
  ) {
    throw new HttpError(
      403,
      '[CONTAINER_SANDBOX] benchmark_worktrees cannot execute host commands for a container-sandboxed thread.',
    )
  }
  if (!command.benchmarkCommand) {
    throw new HttpError(400, 'Provide benchmarkCommand for action="benchmark_worktrees".')
  }
  const ids = command.taskIds?.length ? command.taskIds : [taskId]
  const candidates: Array<{ id: string; label: string; cwd: string; benchmarkCommand: string }> = []
  for (const id of ids) {
    if (id !== taskId) {
      const target = s.store.get().tasks.find((task) => task.id === id)
      const owned =
        target &&
        (target.groupedParent?.threadId === taskId || target.spawnParent?.threadId === taskId)
      if (!owned) {
        throw new HttpError(
          403,
          `[OUTSIDE_SCOPE] benchmark_worktrees may only benchmark this thread or its child threads ("${id}").`,
        )
      }
      if (containerSandboxEnabled(threadContainerSandbox(s.store, id))) {
        throw new HttpError(
          403,
          `[CONTAINER_SANDBOX] Cannot run host benchmark commands against container-sandboxed thread "${id}".`,
        )
      }
    }
    const dir = await s.checkouts.reviewDirectory(id).catch(() => undefined)
    if (!dir) continue
    const t = s.store.taskSummary(id)
    candidates.push({
      id,
      label: t.title || id,
      cwd: dir,
      benchmarkCommand: command.benchmarkCommand,
    })
  }
  if (!candidates.length) {
    throw new HttpError(409, 'No candidate worktree directories available to benchmark.')
  }
  const ranked = await runQuantumBenchmarks(candidates, command.timeoutMs ?? 30_000)
  return { benchmarkCommand: command.benchmarkCommand, ranked }
}

/**
 * `workspace_intel` — Consolidated action-dispatched wrapper for low-frequency diagnostics &
 * intelligence tools (`file_collisions`, `blast_radius`, `daily_digest`, `session_brief`,
 * `linked_pr_plan`, `propose_project_rule`, `env_doctor`, `visual_diff`).
 */
export async function runWorkspaceIntelTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(workspaceIntelToolInputSchema, unwrapCommand(raw))
  switch (command.action) {
    case 'file_collisions':
      return runCheckFileCollisionsTool(s, taskId, {})
    case 'blast_radius':
      return runAnalyzeBlastRadiusTool(s, taskId, {})
    case 'daily_digest':
      return runDailyDigestTool(s, command.windowHours ? { windowHours: command.windowHours } : {})
    case 'session_brief':
      return runExportSessionBriefTool(s, taskId, {})
    case 'linked_pr_plan':
      return runLinkedPrPlanTool(s, taskId, {})
    case 'propose_project_rule':
      return runProposeProjectRuleTool(s, taskId, {
        file: command.file ?? 'AGENTS.md',
        rule: command.rule,
        rationale: command.rationale,
      })
    case 'env_doctor':
      return runEnvDoctorTool(s, taskId, {})
    case 'visual_diff':
      return runVisualDiffTool(s, taskId, {
        beforePath: command.beforePath,
        afterPath: command.afterPath,
      })
  }
}
