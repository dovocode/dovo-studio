import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  buildUnifiedHunksFromTexts,
  decode,
  diffHunksToolInputSchema,
  discardUnifiedHunk,
  modelRaceToolInputSchema,
  secondModelReviewToolInputSchema,
  summarizeModelRace,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { pickModelRaceWinner, startModelRace } from '../http/endpoints/model-race.js'

function unwrapCommand(raw: unknown): unknown {
  return raw && typeof raw === 'object' && 'command' in raw
    ? (raw as { command: unknown }).command
    : raw
}

export async function runModelRaceTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(modelRaceToolInputSchema, unwrapCommand(raw))
  const currentTask = s.store.taskSummary(taskId)

  if (command.action === 'status') {
    const ids = command.taskIds ?? []
    const tasks = ids
      .map((id) => s.store.get().tasks.find((item) => item.id === id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
    return { competitors: summarizeModelRace(tasks) }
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

export async function runDiffHunksTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(diffHunksToolInputSchema, unwrapCommand(raw))
  const task = s.store.task(taskId)
  const file = task.files.find((entry) => entry.path === command.path)
  if (!file) throw new HttpError(404, `No changed file found at ${command.path}`)

  const hunks = buildUnifiedHunksFromTexts(file.before, file.after)
  if (command.action === 'list') {
    return { path: file.path, hunks }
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
  const fullPath = resolve(cwd, file.path)
  if (!fullPath.startsWith(`${resolve(cwd)}/`)) {
    throw new HttpError(400, 'Refusing to write outside the thread checkout directory.')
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

export async function runSecondModelReviewTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(secondModelReviewToolInputSchema, unwrapCommand(raw))
  if (command.action === 'read') {
    return s.taskReviews.read(taskId)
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
