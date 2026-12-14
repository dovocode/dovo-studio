import type { TaskSummary } from './task-summary.js'
import { diffLines } from 'diff'
import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct, strictStruct } from '../shared/schema.js'
import { taskHarnessSchema, type ChangedFile, type Task } from '../workspace.js'

const id = maxValue(minValue(Schema.String, 1), 200)

export const modelRaceCompetitorSchema = strictStruct({
  label: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  agentId: Schema.optional(id),
  harness: Schema.optional(taskHarnessSchema),
})
export type ModelRaceCompetitor = Schema.Schema.Type<typeof modelRaceCompetitorSchema>

export const modelRaceStartSchema = strictStruct({
  compareWhenReady: Schema.optional(Schema.Literal(true)),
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

export type ModelRaceLineCounts =
  | { lineCountsKnown: true; insertions: number; deletions: number }
  | { lineCountsKnown: false; insertions: undefined; deletions: undefined }

export type ModelRaceSummaryRow = {
  id: string
  title: string
  label: string
  status: Task['status']
  provider: string
  model: string
  filesChanged: number
  durationMs: number | undefined
  estimatedCostUsd?: number
  verification: NonNullable<Task['proofSummary']>['status']
  revision?: string
  checksPassed: number
  checksFailed: number
} & ModelRaceLineCounts

const MAX_PURE_FILE_CHARS = 1024 * 1024
const MAX_FILE_DIFF_CHARS = 256 * 1024
const MAX_TASK_DIFF_CHARS = 2 * 1024 * 1024
const MAX_EDIT_LENGTH = 512

const UNKNOWN_LINE_COUNTS: ModelRaceLineCounts = {
  lineCountsKnown: false,
  insertions: undefined,
  deletions: undefined,
}

type DiffCounts = { insertions: number; deletions: number } | undefined
const fileLineCountsCache = new WeakMap<
  ChangedFile,
  { before: string; after: string; counts: DiffCounts }
>()

const lineCount = (text: string) =>
  text ? text.split('\n').length - Number(text.endsWith('\n')) : 0

const hasLoadedEmptyBody = (file: ChangedFile) =>
  file.diskContents !== undefined ||
  file.workingRevision !== undefined ||
  file.comparisonRevision !== undefined

function diffInlineTextCounts(before: string, after: string): DiffCounts {
  if (!before) return { insertions: lineCount(after), deletions: 0 }
  if (!after) return { insertions: 0, deletions: lineCount(before) }
  const changes = diffLines(before, after, { maxEditLength: MAX_EDIT_LENGTH })
  if (!changes) return undefined
  let insertions = 0
  let deletions = 0
  for (const change of changes) {
    if (change.added) insertions += change.count
    if (change.removed) deletions += change.count
  }
  return { insertions, deletions }
}

function summarizeTaskLineCounts(files: readonly ChangedFile[]): ModelRaceLineCounts {
  if (files.length === 0) return { lineCountsKnown: true, insertions: 0, deletions: 0 }
  let totalDiffChars = 0
  for (const file of files) {
    if (file.preview) {
      if (!file.preview.savedCheckpoint) return UNKNOWN_LINE_COUNTS
      continue
    }
    if (!file.before && !file.after) {
      if (!hasLoadedEmptyBody(file)) return UNKNOWN_LINE_COUNTS
      continue
    }
    if (file.before === file.after) continue
    const combined = file.before.length + file.after.length
    if (combined > (file.before && file.after ? MAX_FILE_DIFF_CHARS : MAX_PURE_FILE_CHARS))
      return UNKNOWN_LINE_COUNTS
    totalDiffChars += combined
    if (totalDiffChars > MAX_TASK_DIFF_CHARS) return UNKNOWN_LINE_COUNTS
  }

  let insertions = 0
  let deletions = 0
  for (const file of files) {
    if (file.preview?.savedCheckpoint) {
      insertions += file.preview.savedCheckpoint.additions
      deletions += file.preview.savedCheckpoint.deletions
      continue
    }
    if (file.before === file.after) continue
    const cached = fileLineCountsCache.get(file)
    const counts =
      cached && cached.before === file.before && cached.after === file.after
        ? cached.counts
        : diffInlineTextCounts(file.before, file.after)
    if (!cached || cached.before !== file.before || cached.after !== file.after) {
      fileLineCountsCache.set(file, { before: file.before, after: file.after, counts })
    }
    if (!counts) return UNKNOWN_LINE_COUNTS
    insertions += counts.insertions
    deletions += counts.deletions
  }
  return { lineCountsKnown: true, insertions, deletions }
}

export function summarizeModelRace(
  tasks: readonly (Pick<
    Task,
    'id' | 'title' | 'raceLabel' | 'status' | 'harness' | 'files' | 'turns' | 'proofSummary'
  > &
    Partial<Pick<TaskSummary, 'history'>>)[],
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
    .map((task): ModelRaceSummaryRow => {
      const latestTurn = task.turns?.at(-1) ?? task.history?.latestTurn
      const proof = task.proofSummary
      const checkpoint = task.turns?.at(-1)?.checkpoint
      const verification = !proof?.revision
        ? 'missing'
        : checkpoint &&
            (checkpoint.after !== proof.revision || checkpoint.undone || checkpoint.restorePending)
          ? 'stale'
          : proof.status
      const durationMs =
        latestTurn?.startedAt && latestTurn.finishedAt
          ? Math.max(0, Date.parse(latestTurn.finishedAt) - Date.parse(latestTurn.startedAt))
          : undefined
      const lineCounts = summarizeTaskLineCounts(task.files)
      return {
        id: task.id,
        title: task.title,
        label:
          task.raceLabel?.trim() || task.harness?.model || task.harness?.provider || task.title,
        status: task.status,
        provider: task.harness?.provider ?? '',
        model: task.harness?.model ?? '',
        filesChanged: task.files.length,
        ...lineCounts,
        durationMs: Number.isFinite(durationMs) ? durationMs : undefined,
        estimatedCostUsd: latestTurn?.estimatedCostUsd,
        verification,
        revision: proof?.revision,
        checksPassed: proof?.checksPassed ?? 0,
        checksFailed: proof?.checksFailed ?? 0,
      }
    })
    .sort((a, b) => rank(a.status) - rank(b.status) || a.filesChanged - b.filesChanged)
}
