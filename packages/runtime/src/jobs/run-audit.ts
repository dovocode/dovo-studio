import { Schema } from 'effect'
import {
  decode,
  mutableArray,
  mutableStruct,
  routineChangeForRun,
  runAuditSchema,
  taskFamilyIds,
} from '@dovo/protocol'
import type Database from 'better-sqlite3'
import type { WorkspaceStore } from '../storage/workspace.js'
import type { StoredRun } from './run-state.js'
import { redact } from '../storage/activity.js'
import { decompressText, storedTextSchema } from '../storage/compression.js'
import { getTelemetryDatabase } from '../storage/telemetry-db.js'
import { routineChanges } from './routine-provenance.js'

/** Only isolated step workers and their descendants belong to this audit. Never claim a
 * coordinator Bot's shared history, even for older runs that executed there directly. */
export function runAudit(
  db: Database.Database,
  store: WorkspaceStore,
  run: StoredRun,
  roots: readonly string[],
  offset: number,
  output: boolean,
) {
  const workspace = store.get()
  const generatedAt = new Date().toISOString()
  const through = run.finishedAt ?? generatedAt
  const ids = new Set(roots.flatMap((id) => [...taskFamilyIds(workspace.tasks, id)]))
  for (const task of workspace.tasks) if (task.bot) ids.delete(task.id)
  const threads = workspace.tasks
    .filter((task) => ids.has(task.id))
    .map((task) => ({
      id: task.id,
      title: String(redact(task.title)),
      turns: (store.task(task.id).turns ?? [])
        .filter((turn) => turn.startedAt >= run.createdAt && turn.startedAt <= through)
        .map((turn) => store.usagePricing.price({ taskId: task.id, title: task.title, turn }).turn)
        .map((turn) => ({
          id: turn.id,
          provider: turn.provider,
          model: turn.model,
          startedAt: turn.startedAt,
          finishedAt: turn.finishedAt,
          status: turn.status,
          tokens: turn.tokens,
          estimatedCostUsd: turn.estimatedCostUsd,
          mixedModels: turn.mixedModels,
        })),
    }))
  const turns = threads.flatMap((task) => task.turns)
  const event = mutableStruct({
    id: Schema.String,
    time: Schema.String,
    kind: Schema.String,
    taskId: Schema.String,
    summary: Schema.String,
    payload: Schema.optional(storedTextSchema),
  })
  const scopes = [...ids]
  const telemetryDb = getTelemetryDatabase(db)
  const events = !scopes.length
    ? []
    : decode(
        mutableArray(event),
        telemetryDb
          .prepare(
            `SELECT id,time,kind,scope AS taskId,substr(summary,1,2000) AS summary${output ? ',payload' : ''} FROM activity
     WHERE scope IN (${scopes.map(() => '?').join(',')}) AND time>=? AND time<=?
     AND kind IN ('command','tool','agent-event') ORDER BY time,id LIMIT 101 OFFSET ?`,
          )
          .all(...scopes, run.createdAt, through, offset),
      )
  return decode(runAuditSchema, {
    runId: run.id,
    automationId: run.automationId,
    generatedAt,
    threads,
    events: events.slice(0, 100).map((event) => {
      const text = event.payload === undefined ? undefined : decompressText(event.payload)
      return {
        ...event,
        summary: String(redact(event.summary)),
        payload: text === undefined ? undefined : String(redact(text.slice(0, 32768))),
        outputTruncated: text === undefined ? undefined : text.length > 32768,
      }
    }),
    nextOffset: events.length > 100 ? offset + 100 : undefined,
    ...(output && offset === 0 && run.mcpEvent
      ? { mcpEventInput: redact(run.triggerPayload) }
      : {}),
    ...(output && offset === 0
      ? {
          results: (run.steps ?? []).flatMap((step) => {
            const saved = run.outputs?.[step.nodeId]
            return step.status === 'completed' &&
              step.taskId === saved?.taskId &&
              step.turnId &&
              saved?.result !== undefined
              ? [
                  {
                    nodeId: step.nodeId,
                    taskId: saved.taskId,
                    attempt: step.attempt,
                    turnId: step.turnId,
                    value: redact(saved.result),
                  },
                ]
              : []
          }),
        }
      : {}),
    estimatedCostUsd: turns.reduce((sum, turn) => sum + (turn.estimatedCostUsd ?? 0), 0),
    tokens: turns.reduce((sum, turn) => sum + (turn.tokens ?? 0), 0),
    usageIncomplete: turns.some(
      (turn) => turn.tokens === undefined || turn.estimatedCostUsd === undefined,
    ),
    routineChange: routineChangeForRun(routineChanges(db, store, run.automationId), run.createdAt),
  })
}
