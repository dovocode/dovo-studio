import {
  decode,
  nativeAgentWorking,
  taskIsWorking,
  threadProgressSchema,
  threadWatchSnapshotSchema,
  type WorkerProgress,
  type WorkerProgressRequest,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { HttpError } from '../errors.js'
import type { Services } from '../services.js'
import { routedStudioTool } from './peers.js'

/** What this thread last did, from saved provider events. Reading it never starts a turn. */
export function threadProgress(s: Services, id: string): typeof threadProgressSchema.Type {
  const task = s.store.taskSummary(id)
  const lastActivityAt = [
    task.history.latestTurn?.startedAt,
    task.updatedAt,
    s.activity.lastToolAt(id),
  ]
    .filter((time) => time !== undefined)
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1)
  return {
    ...(task.activity ? { activity: task.activity.slice(0, 500) } : {}),
    ...(lastActivityAt ? { lastActivityAt } : {}),
  }
}

export async function workerProgress(
  s: Services,
  { taskId, worker }: WorkerProgressRequest,
): Promise<WorkerProgress> {
  const parent = s.store.taskSummary(taskId)
  const now = new Date().toISOString()
  if (worker.kind === 'native') {
    const agent = parent.subagents?.find(
      (agent) => agent.source !== 'dovo' && agent.id === worker.agentId,
    )
    if (!agent) throw new HttpError(404, 'This worker is no longer part of the thread')
    return {
      status: agent.status,
      running: nativeAgentWorking(agent),
      ...(agent.activity ? { activity: agent.activity.slice(0, 500) } : {}),
      lastActivityAt: agent.updatedAt,
      confirmedAt: now,
      offline: false,
    }
  }
  const watch = s.threadWatch
    .list(taskId)
    .find(
      (watch) =>
        watch.threadId === worker.threadId &&
        (watch.runtimeId === worker.runtimeId ||
          watch.snapshot?.runtimeId === worker.runtimeId ||
          (!worker.runtimeId && watch.runtimeId === 'local')),
    )
  const local = !worker.runtimeId || ['local', s.runtimeId].includes(worker.runtimeId)
  if (local) {
    const child = s.store.taskSummary(worker.threadId)
    if (!watch && child.delegation?.parentTaskId !== taskId)
      throw new HttpError(403, 'This worker belongs to another thread')
    return {
      ...threadProgress(s, child.id),
      status: child.status,
      running: taskIsWorking(child),
      confirmedAt: now,
      offline: false,
    }
  }
  if (!watch) throw new HttpError(403, 'This worker belongs to another thread')
  if (watch.paused)
    throw new HttpError(403, 'This child monitor is paused by the parent permissions')
  const permissions = s.tasks.delegationCeiling(parent)
  if (!permissions) throw new HttpError(409, 'The agent of this thread is unavailable')
  try {
    const answer = await routedStudioTool(
      s,
      taskId,
      'threads',
      { action: 'snapshot', id: watch.threadId, progress: true },
      watch.runtimeId,
      () => {},
      {
        permissions,
        readOnly: true,
        studioTools: {
          threads: true,
          automations: false,
          browsers: false,
          ui: false,
          diagnostics: false,
        },
      },
      undefined,
      true,
    )
    const snapshot = decode(threadWatchSnapshotSchema, answer)
    const { progress } = decode(
      Schema.Struct({ progress: Schema.optional(threadProgressSchema) }),
      answer,
    )
    s.threadWatch.confirm(taskId, watch.runtimeId, watch.threadId, snapshot, now)
    return {
      ...(progress ?? { lastActivityAt: snapshot.statusAt }),
      status: snapshot.status ?? snapshot.phase,
      running: snapshot.phase !== 'completed' && snapshot.phase !== 'draft',
      confirmedAt: now,
      offline: false,
      computerName: watch.computerName,
    }
  } catch (error) {
    if (
      !(error instanceof HttpError) ||
      (error.status < 500 && ![404, 408, 429].includes(error.status))
    )
      throw error
    const saved = watch.snapshot
    return {
      status: saved?.status ?? saved?.phase ?? 'unknown',
      running: !!saved && saved.phase !== 'completed',
      ...(saved?.statusAt ? { lastActivityAt: saved.statusAt } : {}),
      ...(watch.lastSuccessAt ? { confirmedAt: watch.lastSuccessAt } : {}),
      offline: true,
      computerName: watch.computerName,
    }
  }
}
