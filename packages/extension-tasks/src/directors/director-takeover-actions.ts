import { useRef, useState } from 'react'
import {
  directorAttachedRefs,
  isDirector,
  latestTaskTurn,
  sameDirectorCrewRef,
} from '@dovo/protocol'
import { useConfirmation, useToast } from '@dovo/studio-core'
import {
  directorClaimRequests,
  directorMoveBlockText,
  planDirectorMove,
  planDirectorMoveUndo,
  planGroupMove,
  recordDirectorMove,
  type DirectorMoveRecord,
  type MoveCandidate,
} from '@dovo/studio-core/directors'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { TaskEntry, TaskSource } from '../list/task-collection'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import {
  canonicalRuntimeIdForSource,
  captainAttachSupported,
  claimDirectorThreads,
  directorTakeoverSupported,
  releaseDirectorThread,
  updateCaptainCrew,
} from '../captains/captain-actions'

export type MoveEntry = Pick<TaskEntry, 'task' | 'source'>

export type DirectorTarget = MoveEntry & {
  readonly key: string
  readonly runtimeId: string
  /** Older computers can only watch a thread. */
  readonly canMove: boolean
}

export function activeDirectors(sources: readonly TaskSource[]): readonly DirectorTarget[] {
  return sources.flatMap((source) => {
    if (!source.online || !captainAttachSupported(source.snapshot)) return []
    const runtimeId = canonicalRuntimeIdForSource(source)
    return (source.workspace?.tasks ?? [])
      .filter((task) => isDirector(task) && !task.archived && !task.archivedAt && !task.replica)
      .map((task) => ({
        key: `${runtimeId}:${task.id}`,
        task,
        source,
        runtimeId,
        canMove: directorTakeoverSupported(source.snapshot),
      }))
  })
}

/** The other threads in the same overview group, so a move can offer to bring them along. */
export function threadGroupEntries(
  sources: readonly TaskSource[],
  { task, source }: MoveEntry,
): readonly MoveEntry[] {
  const ownerOf = (groupSource: TaskSource, runtimeId: string | undefined) =>
    runtimeId
      ? sources.find((item) => canonicalRuntimeIdForSource(item) === runtimeId)
      : groupSource
  for (const groupSource of sources)
    for (const group of groupSource.snapshot?.threadGroups ?? []) {
      const members = group.members.flatMap((member): MoveEntry[] => {
        const owner = ownerOf(groupSource, member.runtimeId)
        const found = owner?.workspace.tasks.find((item) => item.id === member.taskId)
        return owner && found ? [{ task: found, source: owner }] : []
      })
      if (
        members.some(
          (member) => member.task.id === task.id && member.source.runtimeId === source.runtimeId,
        )
      )
        return members
    }
  return []
}

const candidateFor = ({ task, source }: MoveEntry): MoveCandidate => ({
  runtimeId: canonicalRuntimeIdForSource(source),
  computerName: source.name,
  online: source.online,
  takeoverSupported: directorTakeoverSupported(source.snapshot),
  task: { ...task, latestTurnId: latestTaskTurn(task)?.id },
})

const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/** Move threads to a Director, or watch them where a computer cannot hand them over yet. */
export function useDirectorMove(
  sources: readonly TaskSource[],
  onError: (message: string) => void,
) {
  const uiText = useInterfaceText()
  const toast = useToast()
  const confirm = useConfirmation('director-move')
  const store = useTaskActionStore()
  const [busy, setBusy] = useState(false)
  // Undo runs after later renders, so it needs the threads as they are then.
  const latest = useRef(sources)
  latest.current = sources

  const watch = async (director: DirectorTarget, candidates: readonly MoveCandidate[]) => {
    const client = taskActionClient(store, director.source)
    const attached = directorAttachedRefs(director.task)
    for (const { runtimeId, task } of candidates) {
      const ref = { runtimeId, threadId: task.id }
      if (!attached.some((item) => sameDirectorCrewRef(item, ref)))
        await updateCaptainCrew(client, { taskId: director.task.id, action: 'attach', ref })
    }
    toast.notify({
      title:
        candidates.length === 1
          ? uiText('{value0} now watches {value1}', {
              value0: director.task.title,
              value1: candidates[0]!.task.title,
            })
          : uiText('{value0} now watches {value1} threads', {
              value0: director.task.title,
              value1: candidates.length,
            }),
      description: uiText(
        'Update the computer to let a Director run threads, not only watch them.',
      ),
      durationMs: 8000,
    })
  }

  const undo = async (director: DirectorTarget, records: readonly DirectorMoveRecord[]) => {
    const current = latest.current.flatMap((source) =>
      (source.workspace?.tasks ?? []).map((task) => candidateFor({ task, source })),
    )
    const plan = planDirectorMoveUndo(records, current)
    const client = taskActionClient(store, director.source)
    const failures: string[] = []
    for (const { ref, claimId, previousClaim, wasWatched } of plan.undo) {
      const previousOwner =
        previousClaim &&
        latest.current.find(
          (source) => canonicalRuntimeIdForSource(source) === previousClaim.directorRuntimeId,
        )
      try {
        if (previousClaim && previousClaim.directorTaskId !== director.task.id && previousOwner) {
          const { results } = await claimDirectorThreads(taskActionClient(store, previousOwner), {
            taskId: previousClaim.directorTaskId,
            targets: [ref],
            forceTransfer: true,
          })
          const reasons = results.flatMap((result) => (result.ok ? [] : [result.reason]))
          if (reasons.length || !results.length) {
            failures.push(reasons.join(' ') || uiText('Could not update thread'))
            continue
          }
        } else {
          const { released } = await releaseDirectorThread(client, {
            taskId: director.task.id,
            target: ref,
            claimId,
          })
          if (!released) {
            failures.push(uiText('Could not update thread'))
            continue
          }
        }
        if (wasWatched)
          await updateCaptainCrew(client, { taskId: director.task.id, action: 'attach', ref })
      } catch (cause) {
        failures.push(errorText(cause))
      }
    }
    if (failures.length) onError(failures.join(' '))
    else if (plan.skipped)
      onError(
        uiText('Undo kept {value0} threads that changed after the move.', { value0: plan.skipped }),
      )
  }

  const claim = async (
    director: DirectorTarget,
    targets: readonly MoveCandidate[],
    confirmed: readonly MoveCandidate[] = [],
  ) => {
    const client = taskActionClient(store, director.source)
    const watched = directorAttachedRefs(director.task)
    const records: DirectorMoveRecord[] = []
    const failures: string[] = []
    for (const request of directorClaimRequests(director.task.id, targets, confirmed))
      try {
        const { results } = await claimDirectorThreads(client, request)
        records.push(...recordDirectorMove(targets, results, watched))
        failures.push(...results.flatMap((item) => (item.ok ? [] : [item.reason])))
      } catch (cause) {
        // Threads that already moved still need their Undo.
        failures.push(errorText(cause))
      }
    return { records, failures }
  }

  const confirmTransfer = (director: DirectorTarget, transfers: readonly MoveCandidate[]) =>
    transfers.length
      ? confirm({
          title: uiText('Take over from another Director?'),
          description: uiText(
            '{value0} will run {value1}. The other Director stops steering and keeps its history.',
            {
              value0: director.task.title,
              value1: transfers.map(({ task }) => task.title).join(', '),
            },
          ),
          confirmLabel: uiText('Move to Director'),
        })
      : Promise.resolve(true)

  const move = async (
    director: DirectorTarget,
    entries: readonly MoveEntry[],
    group: readonly MoveEntry[] = [],
  ) => {
    if (busy) return
    setBusy(true)
    onError('')
    try {
      const destination = { runtimeId: director.runtimeId, taskId: director.task.id }
      const candidates = entries.map(candidateFor)
      const plan = planDirectorMove(destination, candidates)
      const older = plan.blocked.flatMap((item) =>
        item.block === 'update' ? [item.candidate] : [],
      )
      if (!director.canMove || !plan.targets.length) {
        const watched = director.canMove ? older : [...plan.targets, ...older]
        if (watched.length) return await watch(director, watched)
        const first = plan.blocked[0]
        if (first) onError(directorMoveBlockText(first.block, first.candidate.computerName, uiText))
        return
      }
      if (!(await confirmTransfer(director, plan.transfers))) return
      const moved = await claim(director, plan.targets, plan.transfers)
      const others = planGroupMove(destination, candidates, group.map(candidateFor))
      // A thread that another Director runs moves only when the user picks that thread.
      const rest = others.targets.filter((item) => !others.transfers.includes(item))
      const more =
        rest.length > 0 &&
        moved.records.length > 0 &&
        (await confirm({
          title: uiText('Move the rest of the group too?'),
          description: uiText('{value0} can also run {value1}.', {
            value0: director.task.title,
            value1: rest.map(({ task }) => task.title).join(', '),
          }),
          confirmLabel: uiText('Move {value0} more', { value0: rest.length }),
        }))
          ? await claim(director, rest)
          : { records: [], failures: [] }
      const records = [...moved.records, ...more.records]
      const failures = [...moved.failures, ...more.failures]
      if (failures.length) onError(failures.join(' '))
      if (records.length)
        toast.notify({
          title:
            records.length === 1
              ? uiText('Moved 1 thread to {value0}', { value0: director.task.title })
              : uiText('Moved {value0} threads to {value1}', {
                  value0: records.length,
                  value1: director.task.title,
                }),
          description: plan.blocked.length
            ? uiText('{value0} threads could not move.', { value0: plan.blocked.length })
            : undefined,
          durationMs: 8000,
          action: { label: uiText('Undo'), onClick: () => void undo(director, records) },
        })
    } catch (cause) {
      onError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return { busy, move }
}
