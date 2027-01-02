import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { Schema } from 'effect'
import {
  collectDirectorCrew,
  collectDirectorDecisions,
  decode,
  directorGoalInputSchema,
  subagentSpawnSchema,
} from '@dovo/protocol'
import { HttpError, errorMessage } from '../errors.js'
import { requireDirector, changeDirector, steerManaged } from '../agents/tasks/director-claims.js'
import { directorNews, clearDirectorStatus } from '../agents/tasks/director-attention.js'
import type { Services } from '../services.js'
import type { RunPolicy } from '../auth/run-credentials.js'
import { spawnChild } from '../studio/subagents.js'
import { directorTools } from './director-schemas.js'

export async function runDirectorTool(s: Services, run: RunPolicy, raw: unknown) {
  const { name, command } = decode(
    Schema.Struct({ name: Schema.String, command: Schema.Unknown }),
    raw,
  )
  if (!run.director) throw new HttpError(403, 'Director tools require a Director turn.')
  const { taskId, runId } = run
  s.tasks.assertToolScope(taskId, runId)
  const task = requireDirector(s, taskId)
  const { captain } = task
  const now = new Date().toISOString()
  switch (name) {
    case 'director_status_update': {
      const { status } = decode(directorTools[name].schema, command)
      if (
        status !== null &&
        (!status.trim() || /[\p{Cc}\u2028\u2029<>]|\*\*|\x60|\]\(/u.test(status))
      )
        throw new HttpError(400, 'Use a single line of plain text.')
      const text = status && s.secretScrubber.scrub(status.trim(), true).slice(0, 60)
      const live = text ? { text, updatedAt: now } : undefined
      s.store.updateTask(taskId, (t) =>
        text
          ? {
              ...t,
              captain: { ...captain, status: live },
              statusCheckpoint: {
                status: 'in-progress',
                summary: text,
                updatedAt: now,
                updatedBy: 'agent',
                turnId: runId,
              },
            }
          : { ...t, ...clearDirectorStatus(t) },
      )
      return { ok: true, status: live ?? null }
    }
    case 'director_notify_user': {
      const input = decode(directorTools[name].schema, command)
      if (!input.text.trim() || !input.key.trim())
        throw new HttpError(400, 'Provide a key and visible message.')
      const id =
        'director-news:' +
        createHash('sha256')
          .update(JSON.stringify([taskId, input.key]))
          .digest('hex')
      if (s.store.taskMessage(taskId, id)) return { ok: true, id, duplicate: true }
      const text = s.secretScrubber.scrub(input.text, true).slice(0, 8000)
      s.store.updateTaskHistory(taskId, (t) => ({
        ...t,
        captain: directorNews(captain, true, now),
        messages: [
          ...t.messages,
          { id, role: 'assistant', audience: 'user', text, turnId: runId, createdAt: now },
        ],
      }))
      s.pushNotifications.enqueueDirectorNews(taskId, id, text)
      return { ok: true, id }
    }
    case 'director_notes':
      return s.directors.notes(
        { ...decode(directorTools[name].schema, command), taskId },
        captain.briefId,
      )
    case 'director_goal': {
      const input = decode(directorTools[name].schema, command)
      if (input.action === 'update') {
        if (input.goal === undefined) throw new HttpError(400, 'Provide a goal or null.')
        const goal = input.goal
          ? { ...decode(directorGoalInputSchema, input.goal), updatedAt: now }
          : undefined
        changeDirector(s, taskId, { goal })
      }
      return { goal: s.store.taskSummary(taskId).captain?.goal ?? null }
    }
    case 'director_crew_status': {
      const context = {
        captainTask: { ...task, threadWatches: s.threadWatch.list(taskId) },
        localRuntimeId: s.runtimeId,
        localComputerName: hostname(),
        localSnapshot: {
          runtimeId: s.runtimeId,
          workspace: {
            tasks: s.store.get().tasks.map((t) => ({
              ...t,
              messages: [],
              turns: t.history.latestTurn ? [t.history.latestTurn] : [],
            })),
          },
          approvals: s.approvals.list(),
          questions: s.questions.list(),
          secureInputs: s.secureInputs.list(),
        },
      }
      const { crew, watching } = collectDirectorCrew(context)
      return {
        spawned: crew,
        managed: watching.filter((t) => t.mode === 'managed'),
        watched: watching.filter((t) => t.mode !== 'managed'),
        pendingDecisions: collectDirectorDecisions({ ...context, includeSelf: true }).map(
          ({ key, kind, threadId, title }) => ({ key, kind, threadId, title }),
        ),
        goal: captain.goal,
        workItems: captain.briefId
          ? s.briefs
              .getDetail(captain.briefId)
              .workItems.map(({ id, title, status }) => ({ id, title, status }))
          : [],
      }
    }
    case 'director_steer_thread': {
      const input = decode(directorTools[name].schema, command)
      if (run.readOnly) throw new HttpError(403, 'Read-only turns cannot steer workers.')
      return steerManaged(
        s,
        taskId,
        run.permissions,
        input.threadId,
        input.message,
        input.runtimeId,
      )
    }
    case 'director_dispatch_wave': {
      const { workers, briefWorkItemIds } = decode(directorTools[name].schema, command)
      const items = captain.briefId ? s.briefs.getDetail(captain.briefId).workItems : []
      if (briefWorkItemIds?.some((id) => !items.some((item) => item.id === id)))
        throw new HttpError(400, 'Choose work items from the bound Brief.')
      const refs = briefWorkItemIds?.length
        ? '\nBrief ' + captain.briefId + ' work items: ' + briefWorkItemIds.join(', ')
        : ''
      const inputs = workers.map((worker) =>
        decode(subagentSpawnSchema, {
          ...captain.crewDefaults,
          ...worker,
          taskId,
          parentRunId: runId,
          execution: 'worktree',
          prompt: worker.prompt + refs,
        }),
      )
      const settled = await Promise.allSettled(inputs.map((input) => spawnChild(s, input, run)))
      return {
        results: settled.map((result, index) =>
          result.status === 'fulfilled'
            ? { ok: true, key: inputs[index].key, child: result.value }
            : { ok: false, key: inputs[index].key, reason: errorMessage(result.reason) },
        ),
      }
    }
    default:
      throw new HttpError(400, 'Unknown Director tool.')
  }
}
