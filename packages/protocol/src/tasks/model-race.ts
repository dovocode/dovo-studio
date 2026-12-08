import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct, strictStruct } from '../shared/schema.js'
import { taskHarnessSchema, type Task } from '../workspace.js'

const id = maxValue(minValue(Schema.String, 1), 200)

export const modelRaceCompetitorSchema = strictStruct({
  label: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  agentId: Schema.optional(id),
  harness: Schema.optional(taskHarnessSchema),
})
export type ModelRaceCompetitor = Schema.Schema.Type<typeof modelRaceCompetitorSchema>

export const modelRaceStartSchema = strictStruct({
  requestId: id,
  repositoryId: id,
  title: Schema.optional(maxValue(minValue(Schema.String, 1), 160)),
  prompt: maxValue(minValue(Schema.String, 1), 32000),
  competitors: mutableArray(modelRaceCompetitorSchema).pipe(
    Schema.check(Schema.isMinLength(2)),
    Schema.check(Schema.isMaxLength(4)),
  ),
})
export type ModelRaceStart = Schema.Schema.Type<typeof modelRaceStartSchema>

export const modelRaceResultSchema = mutableStruct({
  raceId: Schema.String,
  tasks: mutableArray(
    mutableStruct({
      id: Schema.String,
      label: Schema.String,
      provider: Schema.String,
      model: Schema.String,
    }),
  ),
})
export type ModelRaceResult = Schema.Schema.Type<typeof modelRaceResultSchema>

export const modelRacePickSchema = strictStruct({
  winnerId: id,
  loserIds: mutableArray(id).pipe(Schema.check(Schema.isMaxLength(10))),
  removeWorktrees: Schema.optional(Schema.Boolean),
})
export type ModelRacePick = Schema.Schema.Type<typeof modelRacePickSchema>

export interface ModelRaceSummaryRow {
  id: string
  title: string
  label: string
  status: Task['status']
  provider: string
  model: string
  filesChanged: number
  insertions: number
  deletions: number
  durationMs: number | undefined
}

export function summarizeModelRace(
  tasks: readonly Pick<
    Task,
    'id' | 'title' | 'raceLabel' | 'status' | 'harness' | 'files' | 'turns'
  >[],
): ModelRaceSummaryRow[] {
  const rank = (status: Task['status']) =>
    status === 'review' || status === 'done'
      ? 0
      : status === 'running'
        ? 1
        : status === 'failed'
          ? 2
          : 3
  return tasks
    .map((task) => {
      const latestTurn = task.turns?.at(-1)
      const durationMs =
        latestTurn?.startedAt && latestTurn.finishedAt
          ? Math.max(0, Date.parse(latestTurn.finishedAt) - Date.parse(latestTurn.startedAt))
          : undefined
      let insertions = 0
      let deletions = 0
      for (const file of task.files) {
        const beforeCount = file.before ? file.before.split('\n').length : 0
        const afterCount = file.after ? file.after.split('\n').length : 0
        if (afterCount >= beforeCount) insertions += afterCount - beforeCount
        else deletions += beforeCount - afterCount
      }
      return {
        id: task.id,
        title: task.title,
        label:
          task.raceLabel?.trim() || task.harness?.model || task.harness?.provider || task.title,
        status: task.status,
        provider: task.harness?.provider ?? '',
        model: task.harness?.model ?? '',
        filesChanged: task.files.length,
        insertions,
        deletions,
        durationMs,
      }
    })
    .sort((a, b) => rank(a.status) - rank(b.status) || a.filesChanged - b.filesChanged)
}
