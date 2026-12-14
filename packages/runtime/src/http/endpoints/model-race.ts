import { createHash, randomUUID } from 'node:crypto'
import { Effect } from 'effect'
import {
  decode,
  defaultTaskHarness,
  modelRacePickSchema,
  modelRaceStartSchema,
  type ModelRaceResult,
  type Task,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import { compareFirstTurns } from './race-comparison.js'
import { regressionIsolationEnabled } from '../../jobs/isolate-regression.js'
import { HttpError } from '../../errors.js'
import { removeWorktreeEffect } from '../../scm/git/worktrees.js'

/**
 * Start a parallel Best-of-N multi-model race in isolated git worktrees.
 * Idempotent on `requestId` so retries return the same race tasks without duplicating work.
 */
export async function startModelRace(s: Services, raw: unknown): Promise<ModelRaceResult> {
  const input = decode(modelRaceStartSchema, raw)
  const repo = s.store.get().repositories.find((entry) => entry.id === input.repositoryId)
  if (!repo) throw new HttpError(404, 'Project not found')

  const receiptKey = `model-race:${input.requestId}`
  const existing = s.db.prepare('SELECT value FROM documents WHERE id=?').pluck().get(receiptKey)
  if (typeof existing === 'string') {
    return JSON.parse(existing) as ModelRaceResult
  }

  if (input.compareWhenReady && !regressionIsolationEnabled())
    throw new HttpError(403, 'Offline Node checks are disabled on this computer.')
  const raceId = randomUUID()
  const now = new Date().toISOString()
  const baseTitle = input.title?.trim() || input.prompt.trim().slice(0, 60)
  const agents = s.store.agentsFor(repo.id)
  const created: ModelRaceResult['tasks'] = []
  const tasksToInsert: Task[] = []

  for (let i = 0; i < input.competitors.length; i++) {
    const comp = input.competitors[i]!
    const savedAgent = comp.agentId ? agents.find((a) => a.id === comp.agentId) : undefined
    if (comp.agentId && !savedAgent)
      throw new HttpError(409, 'A selected agent is no longer available. Review the agents again.')
    const harness = comp.harness ?? (savedAgent ? { ...savedAgent } : defaultTaskHarness('codex'))
    const label = comp.label?.trim() || savedAgent?.name || `${harness.provider}/${harness.model}`
    const taskId = randomUUID()
    tasksToInsert.push({
      id: taskId,
      repositoryId: input.repositoryId,
      title: `[Race · ${label}] ${baseTitle}`,
      raceId,
      raceLabel: label,
      agentId: savedAgent?.id ?? '',
      harness,
      execution: 'worktree',
      status: 'draft',
      createdAt: now,
      updatedAt: now,
      messages: [],
      files: [],
      draft: '',
      example: false,
    })
    created.push({
      id: taskId,
      label,
      provider: harness.provider,
      model: harness.model,
    })
  }

  s.store.update((workspace) => ({
    ...workspace,
    tasks: [...workspace.tasks, ...tasksToInsert],
  }))

  const result: ModelRaceResult = { raceId, tasks: created }
  s.db
    .prepare('INSERT OR REPLACE INTO documents (id,value) VALUES (?,?)')
    .run(receiptKey, JSON.stringify(result))

  const started = Promise.all(
    created.map((entry, idx) => {
      const messageId = createHash('sha256')
        .update(`${input.requestId}:${idx}:${entry.id}`)
        .digest('hex')
      return s.tasks.send(entry.id, messageId, input.prompt, [])
    }),
  )

  if (input.compareWhenReady) void compareFirstTurns(s, result, started)
  await started
  return result
}

const picking = new WeakMap<Services, Set<string>>()

/** Keep the winning race thread active and archive losing competitors cleanly. */
export async function pickModelRaceWinner(s: Services, raw: unknown) {
  const input = decode(modelRacePickSchema, raw)
  const winner = s.store.taskSummary(input.winnerId)
  const competitors = new Set(
    s.store
      .get()
      .tasks.filter((task) => task.raceId === winner.raceId)
      .map((task) => task.id),
  )
  if (!winner.raceId || input.loserIds.some((id) => !competitors.has(id)))
    throw new HttpError(409, 'Select competitors from the same model race.')
  if (winner.archived || winner.archivedAt)
    throw new HttpError(409, 'This competitor is already archived.')
  const locks = picking.get(s) ?? new Set<string>()
  if (locks.has(winner.raceId))
    throw new HttpError(409, 'Someone is already choosing a winner for this race.')
  picking.set(s, locks)
  locks.add(winner.raceId)
  try {
    const now = new Date().toISOString()
    const archivedIds: string[] = []
    const removedWorktrees: string[] = []
    const shouldRemoveWorktrees = input.removeWorktrees === true
    for (const loserId of new Set(input.loserIds)) {
      if (loserId === input.winnerId) continue
      const loser = s.store.get().tasks.find((task) => task.id === loserId)
      if (!loser || loser.archived || loser.archivedAt) continue
      try {
        s.tasks.cancel(loserId)
      } catch {
        /* Loser may already be idle. */
      }
      await s.tasks.waitUntilIdle(loserId)
      await s.agents.releaseTask(loserId).catch(() => undefined)
      const worktreeDir = shouldRemoveWorktrees
        ? await s.checkouts.reviewDirectory(loserId).catch(() => undefined)
        : undefined
      s.store.updateTask(loserId, (task) => ({
        ...task,
        archivedAt: task.archivedAt ?? now,
        archived: true,
      }))
      archivedIds.push(loserId)
      if (worktreeDir) {
        const removed = await Effect.runPromise(
          Effect.result(removeWorktreeEffect(s, worktreeDir, false, true)),
        )
        if (removed._tag === 'Success') removedWorktrees.push(worktreeDir)
      }
    }
    if (archivedIds.length)
      s.activity.add(
        'task',
        input.winnerId,
        `Selected as model race winner (archived ${archivedIds.length} competing thread${archivedIds.length === 1 ? '' : 's'}${removedWorktrees.length ? `, removed ${removedWorktrees.length} worktree${removedWorktrees.length === 1 ? '' : 's'}` : ''})`,
      )
    return {
      ok: true as const,
      winnerId: input.winnerId,
      archivedIds,
      removedWorktrees: removedWorktrees.length,
    }
  } finally {
    locks.delete(winner.raceId)
  }
}
