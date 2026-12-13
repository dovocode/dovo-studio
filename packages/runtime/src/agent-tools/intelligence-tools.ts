import { execFile } from 'node:child_process'
import { readFile, realpath, statfs } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import {
  analyzeBlastRadius,
  analyzeBlastRadiusToolInputSchema,
  analyzeThreadContext,
  buildDailyDigest,
  buildLinkedPrPlan,
  buildSessionBriefMarkdown,
  checkFileCollisionsToolInputSchema,
  dailyDigestToolInputSchema,
  decode,
  detectFileCollisions,
  envDoctorToolInputSchema,
  exportSessionBriefToolInputSchema,
  linkedPrPlanToolInputSchema,
  proposeProjectRuleToolInputSchema,
  visualDiffToolInputSchema,
  type TaskTurn,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'

const runExec = promisify(execFile)

function unwrapCommand(raw: unknown): unknown {
  return raw && typeof raw === 'object' && 'command' in raw
    ? (raw as { command: unknown }).command
    : raw
}

export function runCheckFileCollisionsTool(s: Services, taskId: string, raw: unknown) {
  decode(checkFileCollisionsToolInputSchema, unwrapCommand(raw))
  const collisions = detectFileCollisions(taskId, s.store.get().tasks)
  return { taskId, collisionCount: collisions.length, collisions }
}

export function runAnalyzeBlastRadiusTool(s: Services, taskId: string, raw: unknown) {
  decode(analyzeBlastRadiusToolInputSchema, unwrapCommand(raw))
  const task = s.store.task(taskId)
  return {
    taskId,
    ...analyzeBlastRadius(task.files.map((file) => file.path)),
    aiAttribution: s.lineAttributions.summarizeCheckout(task.id),
    context: analyzeThreadContext(task.messages),
  }
}

export function runDailyDigestTool(s: Services, raw: unknown) {
  const command = decode(dailyDigestToolInputSchema, unwrapCommand(raw))
  const now = Date.now()
  const hours = command.windowHours ?? 24
  const cutoff = now - hours * 3600000
  const tasks = s.store.get().tasks.filter((task) => !task.example && !task.replica)
  const ids = tasks
    .filter((t) => t.history.turns && Date.parse(t.updatedAt ?? t.createdAt) >= cutoff)
    .map((t) => t.id)
  // Workspace summaries only keep the latest turn. Project the four digest fields without reading any messages or checkpoint bodies into JS.
  type Turn = Pick<TaskTurn, 'startedAt' | 'finishedAt' | 'status' | 'estimatedCostUsd'>
  const turns = new Map<string, Turn[]>()
  if (ids.length) {
    const rows = s.db
      .prepare<
        [string],
        {
          taskId: string
          startedAt: string
          finishedAt: string | null
          status: TaskTurn['status']
          cost: number | null
        }
      >(`
    SELECT task_id AS taskId, json_extract(value,'$.startedAt') AS startedAt,
      json_extract(value,'$.finishedAt') AS finishedAt,json_extract(value,'$.status') AS status,
      json_extract(value,'$.estimatedCostUsd') AS cost
    FROM conversation_items WHERE kind='turn' AND task_id IN (SELECT value FROM json_each(?))
   `)
      .iterate(JSON.stringify(ids))
    for (const row of rows) {
      const group = turns.get(row.taskId) ?? []
      group.push({
        startedAt: row.startedAt,
        finishedAt: row.finishedAt ?? undefined,
        status: row.status,
        estimatedCostUsd: row.cost ?? undefined,
      })
      turns.set(row.taskId, group)
    }
  }
  return buildDailyDigest(
    tasks.map((t) => ({ ...t, turns: turns.get(t.id) })),
    now,
    hours,
  )
}

export function runExportSessionBriefTool(s: Services, taskId: string, raw: unknown) {
  decode(exportSessionBriefToolInputSchema, unwrapCommand(raw))
  const task = s.store.task(taskId)
  return {
    taskId,
    markdown: buildSessionBriefMarkdown(task),
  }
}

export function runLinkedPrPlanTool(s: Services, taskId: string, raw: unknown) {
  decode(linkedPrPlanToolInputSchema, unwrapCommand(raw))
  const task = s.store.taskSummary(taskId)
  const repos = s.store.get().repositories
  const primaryRepo = repos.find((r) => r.id === task.repositoryId)
  const primary = {
    repositoryId: task.repositoryId,
    name: primaryRepo?.name ?? task.repositoryId,
    branch: primaryRepo?.branch ?? 'main',
  }
  const linked = (task.linkedCheckouts ?? []).map((checkout) => {
    const repo = repos.find((r) => r.id === checkout.repositoryId)
    return {
      repositoryId: checkout.repositoryId,
      name: repo?.name ?? checkout.repositoryId,
      branch: repo?.branch ?? 'main',
    }
  })
  return {
    taskId,
    ...buildLinkedPrPlan(primary, linked),
  }
}

/** Propose a human-reviewable addition to AGENTS.md or CLAUDE.md without modifying disk directly. */
export async function runProposeProjectRuleTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(proposeProjectRuleToolInputSchema, unwrapCommand(raw))
  const cwd = await s.checkouts.reviewDirectory(taskId)
  if (!cwd) throw new HttpError(409, 'Checkout directory is not available for this thread.')
  const targetPath = resolve(cwd, command.file)
  let existing = ''
  try {
    existing = await readFile(targetPath, 'utf8')
  } catch {
    /* File does not exist yet. */
  }
  const bullet = command.rule.trim().startsWith('-')
    ? command.rule.trim()
    : `- ${command.rule.trim()}`
  const alreadyPresent = existing.includes(bullet)
  const proposedDiff = [
    `--- a/${command.file}`,
    `+++ b/${command.file}`,
    '@@ -0,0 +1,1 @@',
    `+${bullet}`,
  ].join('\n')
  return {
    file: command.file,
    rule: bullet,
    rationale: command.rationale.trim(),
    alreadyPresent,
    proposedDiff,
    requiresHumanApproval: true as const,
  }
}

/** Fast read-only environment and auth health check for the thread checkout. */
export async function runEnvDoctorTool(s: Services, taskId: string, raw: unknown) {
  decode(envDoctorToolInputSchema, unwrapCommand(raw))
  const cwd = (await s.checkouts.reviewDirectory(taskId)) ?? process.cwd()
  const checks: Array<{ name: string; ok: boolean; detail: string }> = []

  try {
    const { stdout } = await runExec('git', ['status', '--porcelain'], { cwd, timeout: 3000 })
    const dirtyCount = stdout.trim() ? stdout.trim().split('\n').length : 0
    checks.push({
      name: 'git',
      ok: true,
      detail: dirtyCount ? `${dirtyCount} uncommitted path(s)` : 'clean working tree',
    })
  } catch (error) {
    checks.push({
      name: 'git',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    })
  }

  try {
    await runExec('gh', ['auth', 'status'], { cwd, timeout: 3000 })
    checks.push({ name: 'gh_auth', ok: true, detail: 'authenticated' })
  } catch {
    checks.push({ name: 'gh_auth', ok: false, detail: 'gh CLI unavailable or not authenticated' })
  }

  try {
    const resolvedDir = await realpath(cwd).catch(() => cwd)
    const fsStats = await statfs(resolvedDir)
    const freeGb = Math.round(((fsStats.bavail * fsStats.bsize) / 1024 ** 3) * 10) / 10
    checks.push({
      name: 'disk_space',
      ok: freeGb >= 2,
      detail: `${freeGb} GB free`,
    })
  } catch {
    checks.push({ name: 'disk_space', ok: true, detail: 'unavailable' })
  }

  return {
    cwd,
    healthy: checks.every((check) => check.ok),
    checks,
  }
}

/**
 * Compare two screenshot files inside the thread checkout and report byte/size difference metrics
 * so agents can verify whether a UI change altered rendered output.
 */
export async function runVisualDiffTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(visualDiffToolInputSchema, unwrapCommand(raw))
  const cwd = await s.checkouts.reviewDirectory(taskId)
  if (!cwd) throw new HttpError(409, 'Checkout directory is not available for this thread.')
  const root = resolve(cwd)
  const beforeFull = resolve(root, command.beforePath)
  const afterFull = resolve(root, command.afterPath)
  if (!beforeFull.startsWith(`${root}/`) || !afterFull.startsWith(`${root}/`)) {
    throw new HttpError(400, 'Screenshot paths must stay inside the thread checkout directory.')
  }
  const [beforeBuf, afterBuf] = await Promise.all([readFile(beforeFull), readFile(afterFull)])
  const maxLen = Math.max(beforeBuf.length, afterBuf.length, 1)
  const minLen = Math.min(beforeBuf.length, afterBuf.length)
  let differingBytes = Math.abs(beforeBuf.length - afterBuf.length)
  for (let i = 0; i < minLen; i++) {
    if (beforeBuf[i] !== afterBuf[i]) differingBytes++
  }
  const diffRatio = Math.round((differingBytes / maxLen) * 10_000) / 10_000
  return {
    beforePath: command.beforePath,
    afterPath: command.afterPath,
    beforeBytes: beforeBuf.length,
    afterBytes: afterBuf.length,
    identical: differingBytes === 0,
    diffRatio,
  }
}
