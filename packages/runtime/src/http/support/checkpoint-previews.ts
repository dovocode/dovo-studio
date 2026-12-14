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

function splitLines(text: string) {
  if (!text) return []
  const lines = text.split('\n')
  if (text.endsWith('\n')) lines.pop()
  return lines
}

function fallbackLineDelta(before: string, after: string) {
  const beforeLines = splitLines(before)
  const afterLines = splitLines(after)
  const minLength = Math.min(beforeLines.length, afterLines.length)
  let prefix = 0
  while (prefix < minLength && beforeLines[prefix] === afterLines[prefix]) prefix++
  let suffix = 0
  while (
    suffix < minLength - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  )
    suffix++
  return {
    deletions: beforeLines.length - prefix - suffix,
    additions: afterLines.length - prefix - suffix,
  }
}

function deferFiles(files: ChangedFile[]) {
  const cached = checkpointFiles.get(files)
  if (cached) return cached
  const projected = files.map((file): ChangedFile => {
    const { before, after } = file
    // Keep lightweight patches available inline. Bound diff work for huge rewritten files.
    if (file.preview || file.diskContents !== undefined || before.length + after.length < 4096)
      return file
    let additions = before ? 0 : lineCount(after)
    let deletions = after ? 0 : lineCount(before)
    if (before && after) {
      const changes = diffLines(before, after, { maxEditLength: 512 })
      if (!changes) {
        const delta = fallbackLineDelta(before, after)
        additions = delta.additions
        deletions = delta.deletions
      } else {
        for (const change of changes) {
          if (change.added) additions += change.count
          if (change.removed) deletions += change.count
        }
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
export function deferCheckpoint(turn: TaskTurn): TaskTurn {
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

const deferredTurnsCache = new WeakMap<readonly TaskTurn[], TaskTurn[]>()
export function deferTurns(turns: readonly TaskTurn[] | undefined): TaskTurn[] | undefined {
  if (!turns) return undefined
  const cached = deferredTurnsCache.get(turns)
  if (cached) return cached
  const projected = turns.map(deferCheckpoint)
  const next = projected.some((turn, index) => turn !== turns[index])
    ? projected
    : (turns as TaskTurn[])
  deferredTurnsCache.set(turns, next)
  return next
}

const projectedTasks = new WeakMap<Task, Task>()
/** Serialize compact review descriptors while keeping the authoritative backup in history. */
export function deferTaskCheckpointPreviews(task: Task): Task {
  const cached = projectedTasks.get(task)
  if (cached) return cached
  const turns = deferTurns(task.turns)
  const next = turns && turns !== task.turns ? { ...task, turns } : task
  projectedTasks.set(task, next)
  return next
}

/** Strip inline file bodies from paged history checkpoints when the client fetches previews on demand. */
export function deferConversationPageCheckpoints(page: ConversationPage): ConversationPage {
  const turns = deferTurns(page.turns)!
  return turns !== page.turns ? { ...page, turns } : page
}
