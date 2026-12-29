import { hostname } from 'node:os'
import {
  taskFamilyWorking,
  threadChildren,
  type SideConversation,
  type Task,
  type TaskSummary,
  type ThreadMoveReview,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import { errorMessage } from '../../errors.js'

/** Why a thread must keep its computer, whatever its current work is. */
export function threadMoveIssue(task: TaskSummary): string | undefined {
  // Bot identity, private memory and routines belong to this computer.
  if (task.bot) return 'Bots stay on the computer that runs them.'
  if (
    task.pullRequest ||
    task.workItem ||
    task.linkedCheckouts?.length ||
    task.pendingLinkedCheckouts?.length
  )
    return 'Threads with linked checkouts, pull requests or work items must keep their computer. Unlink them before moving.'
  if (task.delegation || task.sideThread || task.importedCodexSession || task.importedPiSession)
    return 'Imported sessions and child threads must stay with their original execution. Use a new independent thread.'
  if (task.status === 'draft')
    return 'Choose the harness or computer in the draft settings before starting this thread.'
  return undefined
}

const count = (total: number, noun: string) => `${total} ${noun}${total === 1 ? '' : 's'}`

/** Work that keeps a thread on this computer until it finishes. */
export function threadMoveWaitsFor(s: Services, task: TaskSummary): string[] {
  const terminals = s.terminals
    .list()
    .filter((terminal) => terminal.taskId === task.id && !terminal.exited).length
  let automation: string | undefined
  try {
    s.jobs.requireTaskIdle(task.id)
  } catch (error) {
    automation = errorMessage(error)
  }
  const running = !!task.activeRunId || task.status === 'running'
  return [
    ...(task.runPhase === 'finalizing'
      ? ['Changes from this turn to be saved']
      : running
        ? ['The current turn to finish']
        : []),
    // The turn itself also marks the family as working.
    ...(!running && taskFamilyWorking(s.store.get().tasks, task.id)
      ? ['Child agents to finish or be stopped']
      : []),
    ...(task.queue?.length ? [`${count(task.queue.length, 'queued message')} to finish`] : []),
    ...(task.subagentInbox?.length ? ['Worker results to be handled'] : []),
    ...(task.draftTurnSettings ? ['Next-message settings to be cleared'] : []),
    ...(terminals ? [`${count(terminals, 'open terminal')} to close`] : []),
    ...(automation ? [automation] : []),
  ]
}

const working = (task: Pick<Task, 'activeRunId' | 'status'>) =>
  !!task.activeRunId || task.status === 'running'

/** Every conversation that belongs to this thread but does not move with it. */
export function sideConversations(s: Services, task: TaskSummary): SideConversation[] {
  const { tasks } = s.store.get()
  const questions = s.questions.list()
  const sideChats = new Set(
    threadChildren([{ runtimeId: null, runtimeIdentity: s.runtimeId, tasks }], {
      id: task.id,
      runtimeId: null,
      runtimeIdentity: s.runtimeId,
    }).map((child) => child.task.id),
  )
  const local = tasks
    .filter(
      (child) =>
        sideChats.has(child.id) ||
        child.delegation?.parentTaskId === task.id ||
        (child.groupedParent?.threadId === task.id && !child.groupedParent.runtimeId),
    )
    .map((child): SideConversation => ({
      kind: sideChats.has(child.id) ? 'side-chat' : 'subthread',
      runtimeId: s.runtimeId,
      computerName: hostname(),
      threadId: child.id,
      title: child.title.slice(0, 400),
      pendingQuestions: questions.filter((question) => question.taskId === child.id).length,
      running: working(child),
      offline: false,
    }))
  const watched = (task.threadWatches ?? [])
    .filter((watch) => watch.runtimeId !== 'local')
    .map((watch): SideConversation => ({
      kind: 'watched-thread',
      runtimeId: watch.snapshot?.runtimeId ?? watch.runtimeId,
      computerName: watch.computerName.slice(0, 200),
      threadId: watch.threadId,
      title: (watch.snapshot?.title ?? 'Thread').slice(0, 400),
      pendingQuestions: watch.snapshot?.questions?.length ?? 0,
      running: watch.snapshot?.phase === 'running',
      offline: watch.offline,
    }))
  // An earlier move may already have left conversations on other computers.
  const all = [...local, ...watched, ...(task.sideConversationsElsewhere ?? [])]
  return [
    ...new Map(
      all.map((item) => [JSON.stringify([item.runtimeId, item.threadId]), item] as const).reverse(),
    ).values(),
  ]
    .reverse()
    .slice(0, 200)
}

export function threadMoveReview(s: Services, id: string): ThreadMoveReview {
  const task = s.store.taskSummary(id)
  return {
    issue: threadMoveIssue(task),
    waitingFor: threadMoveWaitsFor(s, task),
    sideConversations: sideConversations(s, task),
  }
}
