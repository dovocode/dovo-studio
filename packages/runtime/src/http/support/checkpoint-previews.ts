import { diffLines } from 'diff'
import {
  changedFileFingerprint,
  whitespaceOnlyTextChange,
  type ChangedFile,
  type ConversationPage,
  type Task,
  type TaskTurn,
} from '@dovo/protocol'

const checkpointFiles = new WeakMap<ChangedFile[], ChangedFile[]>()

function lineCount(text: string) {
  return text ? text.split('\n').length - Number(text.endsWith('\n')) : 0
}

function deferFiles(files: ChangedFile[]) {
  const cached = checkpointFiles.get(files)
  if (cached) return cached
  const projected = files.map((file): ChangedFile => {
    const { before, after } = file
    // Keep lightweight patches available inline. Bound work for an old, completely replaced file.
    if (file.preview || file.diskContents !== undefined || before.length + after.length < 4096)
      return file
    let additions = before ? 0 : lineCount(after)
    let deletions = after ? 0 : lineCount(before)
    if (before && after) {
      const changes = diffLines(before, after, { maxEditLength: 512 })
      if (!changes) return file
      for (const change of changes) {
        if (change.added) additions += change.count
        if (change.removed) deletions += change.count
      }
    }
    return {
      ...file,
      before: '',
      after: '',
      preview: {
        kind: 'deferred',
        savedCheckpoint: {
          fingerprint: changedFileFingerprint(file),
          additions,
          deletions,
          whitespaceOnly: !!before && !!after && whitespaceOnlyTextChange(before, after),
        },
      },
    }
  })
  const next = projected.some((file, index) => file !== files[index]) ? projected : files
  checkpointFiles.set(files, next)
  return next
}

const checkpoints = new WeakMap<
  NonNullable<TaskTurn['checkpoint']>,
  NonNullable<TaskTurn['checkpoint']>
>()
function deferCheckpoint(turn: TaskTurn): TaskTurn {
  const checkpoint = turn.checkpoint
  if (!checkpoint) return turn
  let next = checkpoints.get(checkpoint)
  if (!next) {
    const files = checkpoint.after ? deferFiles(checkpoint.files) : checkpoint.files
    const linked = checkpoint.linked?.map((link) => {
      const files = link.after ? deferFiles(link.files) : link.files
      return files === link.files ? link : { ...link, files }
    })
    next =
      files !== checkpoint.files ||
      linked?.some((link, index) => link !== checkpoint.linked?.[index])
        ? { ...checkpoint, files, ...(linked ? { linked } : {}) }
        : checkpoint
    checkpoints.set(checkpoint, next)
  }
  return next === checkpoint ? turn : { ...turn, checkpoint: next }
}

const projectedTasks = new WeakMap<Task, Task>()
/** Serialize compact review descriptors while keeping the authoritative backup in history. */
export function deferTaskCheckpointPreviews(task: Task): Task {
  const cached = projectedTasks.get(task)
  if (cached) return cached
  const turns = task.turns?.map(deferCheckpoint)
  const next = turns?.some((turn, index) => turn !== task.turns?.[index])
    ? { ...task, turns }
    : task
  projectedTasks.set(task, next)
  return next
}

/** Strip inline file bodies from paged history checkpoints when the client fetches previews on demand. */
export function deferConversationPageCheckpoints(page: ConversationPage): ConversationPage {
  const turns = page.turns.map(deferCheckpoint)
  return turns.some((turn, index) => turn !== page.turns[index]) ? { ...page, turns } : page
}
