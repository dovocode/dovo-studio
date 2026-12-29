import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  buildMobilePreviewUrl,
  buildUnifiedHunksFromTexts,
  checkpointRewindToolInputSchema,
  decode,
  diffHunksToolInputSchema,
  discardUnifiedHunk,
  livePreviewToolInputSchema,
  modelRaceToolInputSchema,
  recallContextToolInputSchema,
  secondModelReviewToolInputSchema,
  summarizeModelRace,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { pickModelRaceWinner, startModelRace } from '../http/endpoints/model-race.js'
import { searchRuntimeHistory } from '../http/support/history-search.js'
import { refreshTaskChanges } from '../scm/git/task-changes.js'
import { resolveContainedPath } from './code-intel-tools.js'

const runGit = promisify(execFile)
const activeRewinds = new Set<string>()

async function captureWorkingTreeBackup(cwd: string): Promise<string | undefined> {
  const status = await runGit('git', ['status', '--porcelain'], { cwd }).catch(() => undefined)
  if (!status?.stdout.trim()) return undefined
  const tempIndex = join(tmpdir(), `dovo-rewind-idx-${randomUUID()}`)
  const env = { ...process.env, GIT_INDEX_FILE: tempIndex }
  try {
    await runGit('git', ['read-tree', 'HEAD'], { cwd, env }).catch(() => undefined)
    await runGit('git', ['add', '-A'], { cwd, env })
    const { stdout } = await runGit('git', ['write-tree'], { cwd, env })
    const tree = stdout.trim()
    if (tree) {
      await runGit('git', ['update-ref', `refs/dovo/rewind-backup/${Date.now()}`, tree], {
        cwd,
      }).catch(() => undefined)
      return tree
    }
    return undefined
  } finally {
    await rm(tempIndex, { force: true }).catch(() => undefined)
  }
}

function unwrapCommand(raw: unknown): unknown {
  return raw && typeof raw === 'object' && 'command' in raw
    ? (raw as { command: unknown }).command
    : raw
}

export async function runModelRaceTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(modelRaceToolInputSchema, unwrapCommand(raw))
  const currentTask = s.store.taskSummary(taskId)

  if (command.action === 'status') {
    const ids = command.taskIds ?? []
    const tasks = ids
      .map((id) => s.store.get().tasks.find((item) => item.id === id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
    return { competitors: summarizeModelRace(tasks) }
  }

  if (readOnly) {
    throw new HttpError(403, `[READ_ONLY] model_race.${command.action} requires write access.`)
  }

  if (command.action === 'pick') {
    if (!command.winnerId) throw new HttpError(400, 'Provide winnerId to pick a race winner.')
    return pickModelRaceWinner(s, {
      winnerId: command.winnerId,
      loserIds: command.loserIds ?? [],
    })
  }

  if (!command.prompt || !command.competitors?.length) {
    throw new HttpError(400, 'Provide prompt and 2–4 competitors to start a model race.')
  }
  return startModelRace(s, {
    requestId: command.requestId ?? randomUUID(),
    repositoryId: command.repositoryId ?? currentTask.repositoryId,
    ...(command.title ? { title: command.title } : {}),
    prompt: command.prompt,
    competitors: command.competitors,
  })
}

export async function runDiffHunksTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(diffHunksToolInputSchema, unwrapCommand(raw))
  const task = s.store.task(taskId)
  const file = task.files.find((entry) => entry.path === command.path)
  if (!file) throw new HttpError(404, `No changed file found at ${command.path}`)

  const hunks = buildUnifiedHunksFromTexts(file.before, file.after)
  if (command.action === 'list') {
    return { path: file.path, hunks }
  }

  if (readOnly) {
    throw new HttpError(403, '[READ_ONLY] Discarding diff hunks requires write access.')
  }
  if (command.hunkIndex === undefined) {
    throw new HttpError(400, 'Provide hunkIndex to discard a hunk.')
  }
  const target = hunks[command.hunkIndex]
  if (!target) {
    throw new HttpError(404, `Hunk #${command.hunkIndex} not found in ${file.path}`)
  }
  const nextContents = discardUnifiedHunk(file.after, target)
  if (nextContents === null) {
    throw new HttpError(409, 'Hunk no longer matches the current file contents.')
  }

  const cwd = await s.checkouts.reviewDirectory(taskId)
  if (!cwd) throw new HttpError(409, 'Checkout directory is not available for this thread.')
  const fullPath = resolveContainedPath(cwd, file.path)
  const diskContents = await readFile(fullPath, 'utf8').catch(() => undefined)
  if (diskContents === undefined || diskContents !== file.after) {
    throw new HttpError(
      409,
      `File ${file.path} changed on disk since the last diff refresh. Refresh before discarding hunks.`,
    )
  }
  await writeFile(fullPath, nextContents, 'utf8')
  s.store.updateTask(taskId, (current) => ({
    ...current,
    files: current.files.map((entry) =>
      entry.path === file.path
        ? { ...entry, after: nextContents, diskContents: nextContents }
        : entry,
    ),
  }))
  return {
    ok: true as const,
    path: file.path,
    discardedHunkIndex: command.hunkIndex,
    remainingHunks: buildUnifiedHunksFromTexts(file.before, nextContents).length,
  }
}

export async function runSecondModelReviewTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(secondModelReviewToolInputSchema, unwrapCommand(raw))
  if (command.action === 'read') {
    return s.taskReviews.read(taskId)
  }
  if (readOnly) {
    throw new HttpError(403, '[READ_ONLY] Starting a second-model review requires write access.')
  }
  const task = s.store.taskSummary(taskId)
  const agentId =
    command.agentId ?? s.store.projectSettings(task.repositoryId).taskBehavior?.autoVerifyAgentId
  return s.taskReviews.start(
    taskId,
    command.requestId ?? randomUUID(),
    agentId,
    command.scope ?? 'working',
  )
}

export function runRecallContextTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(recallContextToolInputSchema, unwrapCommand(raw))
  const task = s.store.taskSummary(taskId)
  const limit = command.limit ?? 6
  const query = command.query?.trim() ?? ''
  const relatedThreads = query
    ? searchRuntimeHistory(s, query, undefined, undefined, {
        repositoryIds: [task.repositoryId],
      })
        .hits.filter((hit) => hit.taskId !== taskId)
        .slice(0, limit)
        .map((hit) => {
          const target = s.store.get().tasks.find((item) => item.id === hit.taskId)
          return {
            taskId: hit.taskId,
            title: target?.title ?? hit.taskId,
            updatedAt: target?.updatedAt ?? target?.createdAt ?? '',
            snippet: hit.snippet,
          }
        })
    : s.store
        .get()
        .tasks.filter(
          (item) =>
            item.id !== taskId &&
            item.repositoryId === task.repositoryId &&
            !item.archivedAt &&
            !item.archived,
        )
        .sort((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt))
        .slice(0, limit)
        .map((target) => ({
          taskId: target.id,
          title: target.title,
          updatedAt: target.updatedAt ?? target.createdAt ?? '',
          snippet:
            s.store.latestAssistantText(target.id)?.slice(0, 240) ||
            `${target.status}: ${target.title}`,
        }))
  const memoryResult = s.memory.list(
    {
      scope: 'project',
      repositoryId: task.repositoryId,
      ...(query ? { query } : {}),
    },
    true,
  )
  return {
    query,
    relatedThreads,
    memories: memoryResult.entries.slice(0, limit).map((entry) => ({
      key: entry.key,
      scope: entry.scope,
      content: entry.content,
    })),
  }
}

export async function runCheckpointRewindTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(checkpointRewindToolInputSchema, unwrapCommand(raw))
  const task = s.store.task(taskId)
  const checkpoints = (task.turns ?? [])
    .map((turn, index) => ({
      index,
      turnId: turn.id,
      status: turn.status,
      afterTree: turn.checkpoint?.after,
      filesChanged: turn.checkpoint?.files?.length ?? 0,
      linkedCheckpoints: (turn.checkpoint?.linked ?? [])
        .filter((link) => Boolean(link.after && link.directory))
        .map((link) => ({
          checkoutId: link.checkoutId,
          repositoryId: link.repositoryId,
          repositoryName: link.repositoryName,
          directory: link.directory,
          afterTree: link.after!,
        })),
      estimatedCostUsd: turn.estimatedCostUsd,
      finishedAt: turn.finishedAt,
    }))
    .filter((entry) => Boolean(entry.afterTree))

  if (command.action === 'list') {
    return { taskId, checkpoints }
  }

  if (readOnly && !command.dryRun) {
    throw new HttpError(403, '[READ_ONLY] Rewinding a checkpoint requires write access.')
  }
  if (task.status === 'running') {
    throw new HttpError(409, 'Cannot rewind checkout files while the thread is running.')
  }
  if (!command.turnId) throw new HttpError(400, 'Provide turnId to rewind to a checkpoint.')
  const target = checkpoints.find((entry) => entry.turnId === command.turnId)
  if (!target?.afterTree) {
    throw new HttpError(404, `No saved file checkpoint found for turn ${command.turnId}.`)
  }
  const cwd = await s.checkouts.reviewDirectory(taskId)
  if (!cwd) throw new HttpError(409, 'Checkout directory is not available for this thread.')

  const includeLinked = command.includeLinked !== false
  const rewindPlan: Array<{
    checkoutId?: string
    repositoryName?: string
    directory: string
    afterTree: string
  }> = [{ directory: cwd, afterTree: target.afterTree }]

  if (includeLinked) {
    const seenDirs = new Set<string>([cwd])
    for (const linked of target.linkedCheckpoints) {
      if (seenDirs.has(linked.directory)) continue
      seenDirs.add(linked.directory)
      rewindPlan.push({
        checkoutId: linked.checkoutId,
        repositoryName: linked.repositoryName,
        directory: linked.directory,
        afterTree: linked.afterTree,
      })
    }
  }

  // Preflight every checkout target before modifying history in any repository.
  const preflightErrors: string[] = []
  for (const step of rewindPlan) {
    if (activeRewinds.has(step.directory)) {
      preflightErrors.push(
        `Another checkpoint rewind is already in progress for ${step.repositoryName ?? step.directory}.`,
      )
      continue
    }
    try {
      await runGit('git', ['rev-parse', '--verify', `${step.afterTree}^{tree}`], {
        cwd: step.directory,
      })
    } catch {
      preflightErrors.push(
        `Saved checkpoint tree ${step.afterTree} is missing in ${step.repositoryName ?? step.directory}.`,
      )
    }
  }
  if (preflightErrors.length > 0) {
    throw new HttpError(409, preflightErrors.join(' '))
  }
  if (command.dryRun) {
    return {
      ok: true as const,
      dryRun: true as const,
      taskId,
      turnId: target.turnId,
      targets: rewindPlan,
    }
  }

  for (const step of rewindPlan) activeRewinds.add(step.directory)
  const restoredTargets: Array<{
    checkoutId?: string
    repositoryName?: string
    directory: string
    restoredTree: string
    backupTree?: string
  }> = []
  const capturedBackups = new Map<string, string | undefined>()
  try {
    // Capture backup trees across all targets before touching any working tree.
    for (const step of rewindPlan) {
      capturedBackups.set(step.directory, await captureWorkingTreeBackup(step.directory))
    }
    // Apply rewind; if any later checkout fails, roll back previously modified checkouts.
    for (const step of rewindPlan) {
      await runGit('git', ['read-tree', '--reset', '-u', step.afterTree], { cwd: step.directory })
      restoredTargets.push({
        ...(step.checkoutId ? { checkoutId: step.checkoutId } : {}),
        ...(step.repositoryName ? { repositoryName: step.repositoryName } : {}),
        directory: step.directory,
        restoredTree: step.afterTree,
        ...(capturedBackups.get(step.directory)
          ? { backupTree: capturedBackups.get(step.directory) }
          : {}),
      })
    }
    await refreshTaskChanges(s.store, s.git, taskId, cwd).catch(() => undefined)
  } catch (error) {
    for (let i = restoredTargets.length - 1; i >= 0; i -= 1) {
      const done = restoredTargets[i]
      const rollbackTree = done.backupTree ?? 'HEAD'
      await runGit('git', ['read-tree', '--reset', '-u', rollbackTree], {
        cwd: done.directory,
      }).catch(() => undefined)
    }
    throw error
  } finally {
    for (const step of rewindPlan) activeRewinds.delete(step.directory)
  }
  const backupTree = restoredTargets[0]?.backupTree
  s.activity.add('task', taskId, `Rewound checkout files to turn #${target.index + 1}`, {
    turnId: target.turnId,
    restoredCount: restoredTargets.length,
    ...(backupTree ? { backupTree } : {}),
  })
  return {
    ok: true as const,
    taskId,
    turnId: target.turnId,
    restoredTree: target.afterTree,
    ...(backupTree ? { backupTree } : {}),
    restoredTargets,
  }
}

export async function runLivePreviewTool(
  s: Services,
  taskId: string,
  raw: unknown,
  runtimeAddress?: string,
) {
  decode(livePreviewToolInputSchema, unwrapCommand(raw))
  const result = await s.threadServers.list(taskId)
  return {
    taskId,
    supported: result.supported,
    servers: result.servers.map((server) => ({
      ...server,
      ...(runtimeAddress
        ? { mobilePreviewUrl: buildMobilePreviewUrl(runtimeAddress, taskId, server.port) }
        : {}),
    })),
  }
}
