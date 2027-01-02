import {
  isDirector,
  directorNeedsUser,
  type DirectorCrewCounts,
  type NestedThread,
  type Task,
  type TaskMetadata,
} from '@dovo/protocol'
import type { DirectorText } from './copy'

export type DirectorStatusTone = 'active' | 'attention' | 'danger' | 'calm'

export type DirectorStatus = {
  readonly source: 'live' | 'checkpoint' | 'activity' | 'counts' | 'unanswered'
  readonly text: string
  readonly tone: DirectorStatusTone
  /** When the Director wrote this line. */
  readonly at?: string
}

type DirectorTask = Pick<TaskMetadata, 'captain' | 'bot' | 'status'> &
  Partial<Pick<Task, 'statusCheckpoint' | 'activity' | 'turns'>>

/** A checkpoint from an earlier turn describes work that is already over. */
function freshCheckpoint(task: DirectorTask) {
  const checkpoint = task.statusCheckpoint
  if (!checkpoint?.summary.trim()) return undefined
  const started = Date.parse(task.turns?.at(-1)?.startedAt ?? '')
  return Number.isFinite(started) && Date.parse(checkpoint.updatedAt) < started
    ? undefined
    : checkpoint
}

export type DirectorCountsInput = Pick<
  DirectorCrewCounts,
  'totalNeedsInput' | 'crewFailed' | 'crewRunning' | 'watchingRunning' | 'crewCompleted'
>

export function directorCountsText(
  counts: DirectorCountsInput | undefined,
  uiText: DirectorText,
): string {
  if (!counts) return ''
  const working = counts.crewRunning + counts.watchingRunning
  return [
    counts.totalNeedsInput && uiText('{value0} need you', { value0: counts.totalNeedsInput }),
    counts.crewFailed && uiText('{value0} failed', { value0: counts.crewFailed }),
    working && uiText('{value0} working', { value0: working }),
    counts.crewCompleted && uiText('{value0} done', { value0: counts.crewCompleted }),
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * The one line that tells the user what the Director is doing. An unanswered message comes before
 * counts and old checkpoints, because those would hide that nobody replied.
 */
export function resolveDirectorStatus(
  task: DirectorTask,
  counts: DirectorCrewCounts | undefined,
  uiText: DirectorText,
): DirectorStatus | undefined {
  if (!isDirector(task)) return undefined
  const running = task.status === 'running'
  if (!running && directorNeedsUser(task))
    return {
      source: 'unanswered',
      text: uiText('The Director stopped without answering. Show its activity'),
      tone: 'attention',
    }
  const tone = running ? 'active' : task.status === 'failed' ? 'danger' : 'calm'
  const live = task.captain?.status
  if (live?.text.trim()) return { source: 'live', text: live.text, tone, at: live.updatedAt }
  const checkpoint = freshCheckpoint(task)
  if (checkpoint)
    return { source: 'checkpoint', text: checkpoint.summary, tone, at: checkpoint.updatedAt }
  if (running)
    return { source: 'activity', text: task.activity?.trim() || uiText('Working'), tone: 'active' }
  const text = directorCountsText(counts, uiText)
  return text
    ? { source: 'counts', text, tone: counts?.totalNeedsInput ? 'attention' : tone }
    : undefined
}

type RowChild = Pick<NestedThread, 'phase' | 'needsInput'>

const attachedKey = (runtimeId: string, threadId: string) => `${runtimeId}:${threadId}`

/** The sidebar tree already holds local and remote crew. Attached threads come from their watches. */
export function directorRowCounts(
  task: Pick<TaskMetadata, 'captain' | 'threadWatches'>,
  children: readonly RowChild[],
): DirectorCrewCounts {
  const attached = new Set(
    task.captain?.attached?.map((ref) => attachedKey(ref.runtimeId, ref.threadId)),
  )
  const watching = (task.threadWatches ?? []).filter(
    (watch) =>
      watch.status === 'watching' &&
      !watch.delegated &&
      attached.has(attachedKey(watch.runtimeId, watch.threadId)),
  )
  const waits = (child: RowChild) => child.needsInput ?? child.phase === 'needs-input'
  const crew = (...phases: RowChild['phase'][]) =>
    children.filter((child) => !waits(child) && phases.includes(child.phase)).length
  const watched = (phase: 'running' | 'needs-input') =>
    watching.filter((watch) => !watch.offline && watch.snapshot?.phase === phase).length
  const crewNeedsInput = children.filter(waits).length
  return {
    crewTotal: children.length,
    crewRunning: crew('running', 'stopping'),
    crewNeedsInput,
    crewFailed: crew('failed'),
    crewCompleted: crew('completed', 'review'),
    watchingTotal: attached.size,
    watchingRunning: watched('running'),
    watchingNeedsInput: watched('needs-input'),
    watchingOffline: watching.filter((watch) => watch.offline).length,
    totalNeedsInput: crewNeedsInput + watched('needs-input'),
  }
}

/** The second line of a Director row: what it is doing, or how its crew stands. */
export function directorRowSummary(
  task: DirectorTask & Pick<TaskMetadata, 'threadWatches'>,
  children: readonly RowChild[],
  uiText: DirectorText,
):
  | { readonly line: string; readonly counts: string; readonly tone: DirectorStatusTone }
  | undefined {
  if (!isDirector(task)) return undefined
  const counts = directorRowCounts(task, children)
  const status = resolveDirectorStatus(task, counts, uiText)
  const text = directorCountsText(counts, uiText)
  return {
    line:
      status?.source === 'unanswered'
        ? uiText('Stopped without answering')
        : (status?.text ?? task.captain?.description?.trim()) || uiText('No active crew'),
    counts: status?.source === 'counts' ? '' : text,
    tone: counts.totalNeedsInput ? 'attention' : (status?.tone ?? 'calm'),
  }
}
