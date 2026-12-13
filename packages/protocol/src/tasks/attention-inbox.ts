import { hasUnviewedTaskCompletion, latestTaskTurn, type Task } from '../workspace.js'
import type { TaskSummary } from './task-summary.js'
import { isSnoozed } from './task-priority.js'
import { taskIsWorking } from './task-working.js'
import type { Approval } from '../runtime/connection/runtime.js'
import { indexTaskInputOwners } from './delegation.js'
import type { RuntimeOverview } from '../runtime/connection/runtime-fleet.js'
import {
  notificationQuestion,
  notificationQuestionBody,
  type NotificationQuestion,
} from '../runtime/notification-questions.js'
import { planAwaitingApproval } from '../conversation/workflow/plan-mode.js'
import type { RevisionVerificationState } from './proof-receipt.js'

export type AttentionInboxKind =
  | 'approval'
  | 'question'
  | 'plan'
  | 'ci_failure'
  | 'bot_wakeup'
  | 'pr_ready'
  | 'review'

export type AttentionInboxFilter = 'all' | 'blocking' | 'ci_pr' | 'bots_threads'

export type AttentionInboxItem = {
  id: string
  kind: AttentionInboxKind
  priority: number
  runtimeId: string
  runtimeName: string
  taskId: string
  repositoryId?: string
  title: string
  summary: string
  detail?: string
  updatedAt: string
  requestId?: string
  allowOnce?: boolean
  scopes?: Approval['scopes']
  rememberRule?: Approval['rememberRule']
  requestedBy?: string
  pullNumber?: number
  pull?: Task['pullStatus']
  question?: NotificationQuestion
  proofSummary?: string
  proofState?: RevisionVerificationState
  isBot?: boolean
}

export type GroupedAttentionInboxItem = AttentionInboxItem & {
  groupedMembers?: AttentionInboxItem[]
}

export const ATTENTION_INBOX_LABELS: Record<AttentionInboxKind, string> = {
  approval: 'Approval',
  question: 'Question',
  plan: 'Plan',
  ci_failure: 'CI failed',
  bot_wakeup: 'Bot wake-up',
  pr_ready: 'Checks passed',
  review: 'Review',
}

const PRIORITY: Record<AttentionInboxKind, number> = {
  approval: 1,
  question: 2,
  plan: 3,
  ci_failure: 4,
  bot_wakeup: 5,
  pr_ready: 6,
  review: 7,
}

function taskTimestamp(task: Task | TaskSummary): string {
  const latest = latestTaskTurn(task)
  return latest?.finishedAt ?? latest?.startedAt ?? task.createdAt
}

function compareDesc(a: string, b: string): number {
  return a === b ? 0 : a > b ? -1 : 1
}

export function buildAttentionInbox(
  overviews: readonly RuntimeOverview[],
  now = Date.now(),
): AttentionInboxItem[] {
  const items: AttentionInboxItem[] = []
  for (const entry of overviews) {
    const snapshot = entry.snapshot
    if (!snapshot) continue
    const runtimeId = entry.profile.id
    const runtimeName = entry.profile.name
    const tasks = snapshot.workspace?.tasks ?? []
    const inputOwner = indexTaskInputOwners(tasks)
    const byId = new Map(tasks.map((task) => [task.id, task]))

    for (const approval of snapshot.approvals ?? []) {
      const ownerId = inputOwner(approval.taskId)
      const task = byId.get(ownerId)
      if (!task || task.archivedAt || isSnoozed(task, now)) continue
      items.push({
        id: `approval:${runtimeId}:${approval.id}`,
        kind: 'approval',
        priority: PRIORITY.approval,
        runtimeId,
        runtimeName,
        taskId: ownerId,
        repositoryId: task.repositoryId,
        title: task.title,
        summary: approval.title || approval.detail || 'Permission approval requested',
        detail: approval.detail,
        updatedAt: approval.createdAt ?? taskTimestamp(task),
        requestId: approval.id,
        allowOnce: approval.scopes?.once !== false,
        scopes: approval.scopes,
        rememberRule: approval.rememberRule,
        requestedBy:
          ownerId !== approval.taskId
            ? byId.get(approval.taskId)?.title || approval.taskId
            : undefined,
        isBot: !!task.bot,
      })
    }

    for (const question of snapshot.questions ?? []) {
      if (question.routing === 'parent') continue
      const ownerId = inputOwner(question.taskId)
      const task = byId.get(ownerId)
      if (!task || task.archivedAt || isSnoozed(task, now)) continue
      const firstQuestion = question.prompt?.questions?.[0]?.question
      const quickQuestion = question.prompt ? notificationQuestion(question.prompt) : undefined
      items.push({
        id: `question:${runtimeId}:${question.id}`,
        kind: 'question',
        priority: PRIORITY.question,
        runtimeId,
        runtimeName,
        taskId: ownerId,
        repositoryId: task.repositoryId,
        title: task.title,
        summary:
          firstQuestion || question.prompt?.title || 'Agent question waiting for your answer',
        detail:
          quickQuestion?.mode === 'choice' ? notificationQuestionBody(question.prompt) : undefined,
        updatedAt: question.createdAt ?? taskTimestamp(task),
        requestId: question.id,
        question: quickQuestion,
        isBot: !!task.bot,
      })
    }

    for (const task of tasks) {
      if (task.archivedAt || task.archived || task.settledAt || isSnoozed(task, now)) continue
      if (task.delegation || task.spawnParent) continue

      const working = taskIsWorking(task)
      if (!working && planAwaitingApproval(task)) {
        items.push({
          id: `plan:${runtimeId}:${task.id}`,
          kind: 'plan',
          priority: PRIORITY.plan,
          runtimeId,
          runtimeName,
          taskId: task.id,
          repositoryId: task.repositoryId,
          title: task.title,
          summary: 'Plan ready for approval',
          updatedAt: taskTimestamp(task),
          isBot: !!task.bot,
        })
      }

      const pull = task.pullStatus
      if (pull?.state === 'open' && pull.checks === 'failed' && !working) {
        const failedNames = pull.failedChecks?.filter(Boolean).slice(0, 2).join(', ')
        items.push({
          id: `ci_failure:${runtimeId}:${task.id}`,
          kind: 'ci_failure',
          priority: PRIORITY.ci_failure,
          runtimeId,
          runtimeName,
          taskId: task.id,
          repositoryId: task.repositoryId,
          title: task.title,
          summary: failedNames
            ? pull.number
              ? `PR #${pull.number} failed: ${failedNames}`
              : `CI failed: ${failedNames}`
            : pull.number
              ? `PR #${pull.number} checks failed`
              : 'CI checks failed',
          updatedAt: taskTimestamp(task),
          pullNumber: pull.number,
          pull,
          isBot: !!task.bot,
        })
      } else if (pull?.state === 'open' && pull.checks === 'passed' && !pull.draft && !working) {
        items.push({
          id: `pr_ready:${runtimeId}:${task.id}`,
          kind: 'pr_ready',
          priority: PRIORITY.pr_ready,
          runtimeId,
          runtimeName,
          taskId: task.id,
          repositoryId: task.repositoryId,
          title: task.title,
          summary: pull.number ? `PR #${pull.number} checks passed` : 'Pull request checks passed',
          updatedAt: taskTimestamp(task),
          pullNumber: pull.number,
          pull,
          isBot: !!task.bot,
        })
      }

      const unviewed = hasUnviewedTaskCompletion(task)
      const isBotThread = !!(task.bot || task.botJob || task.botMention || task.botConversation)
      const failedWakeup = task.bot?.wakeups?.find((wakeup) => Boolean(wakeup.lastError))
      const botWakeupFired = !!task.bot?.wakeups?.some((wakeup) => wakeup.lastFiredAt)
      if (
        task.bot &&
        (failedWakeup || (botWakeupFired && (task.status === 'failed' || task.waitingForFeedback)))
      ) {
        items.push({
          id: `bot_wakeup:${runtimeId}:${task.id}`,
          kind: 'bot_wakeup',
          priority: PRIORITY.bot_wakeup,
          runtimeId,
          runtimeName,
          taskId: task.id,
          repositoryId: task.repositoryId,
          title: task.title,
          summary: failedWakeup
            ? `Wake-up "${failedWakeup.label}" failed: ${failedWakeup.lastError}`
            : task.status === 'failed'
              ? 'Scheduled Bot wake-up failed'
              : 'Bot wake-up waiting for your feedback',
          updatedAt: failedWakeup?.updatedAt ?? taskTimestamp(task),
          isBot: true,
        })
        continue
      }

      if (
        !planAwaitingApproval(task) &&
        (task.status === 'failed' ||
          task.waitingForFeedback ||
          (!isBotThread && task.status === 'review' && unviewed))
      ) {
        const proofSummary = task.proofSummary?.label
        const proofState = task.proofSummary?.status
        items.push({
          id: `review:${runtimeId}:${task.id}`,
          kind: 'review',
          priority: PRIORITY.review,
          runtimeId,
          runtimeName,
          taskId: task.id,
          repositoryId: task.repositoryId,
          title: task.title,
          summary:
            task.status === 'failed'
              ? ['Run failed', proofSummary].filter(Boolean).join(' · ')
              : task.waitingForFeedback
                ? 'Waiting for your feedback'
                : proofSummary || 'Ready for review',
          updatedAt: taskTimestamp(task),
          proofSummary,
          proofState,
          isBot: isBotThread,
        })
      }
    }
  }

  return items.sort(
    (a, b) =>
      a.priority - b.priority || compareDesc(a.updatedAt, b.updatedAt) || a.id.localeCompare(b.id),
  )
}

/** Collapse identical pending approvals on the same computer + project into one batch row. */
export function groupIdenticalApprovals(
  items: readonly AttentionInboxItem[],
): GroupedAttentionInboxItem[] {
  const result: GroupedAttentionInboxItem[] = []
  const approvalGroups = new Map<string, GroupedAttentionInboxItem>()
  for (const item of items) {
    if (item.kind !== 'approval') {
      result.push(item)
      continue
    }
    const key = JSON.stringify([
      item.runtimeId,
      item.repositoryId ?? '',
      item.summary,
      item.detail,
      item.allowOnce,
      item.scopes?.session,
      item.scopes?.always,
      item.rememberRule === undefined ? 'unspecified' : item.rememberRule,
      item.requestedBy,
    ])
    const existing = approvalGroups.get(key)
    if (!existing) {
      const entry: GroupedAttentionInboxItem = { ...item }
      approvalGroups.set(key, entry)
      result.push(entry)
    } else {
      if (!existing.groupedMembers) existing.groupedMembers = [{ ...existing }]
      existing.groupedMembers.push(item)
    }
  }
  return result
}

export function isBlockingAttentionKind(kind: AttentionInboxKind): boolean {
  return kind === 'approval' || kind === 'question' || kind === 'plan'
}

export function filterAttentionInbox(
  items: readonly AttentionInboxItem[],
  filter: AttentionInboxFilter,
): AttentionInboxItem[] {
  if (filter === 'all') return [...items]
  if (filter === 'blocking') return items.filter((item) => isBlockingAttentionKind(item.kind))
  if (filter === 'ci_pr')
    return items.filter((item) => item.kind === 'ci_failure' || item.kind === 'pr_ready')
  return items.filter((item) => item.kind === 'bot_wakeup' || item.kind === 'review')
}

export function attentionInboxCounts(items: readonly AttentionInboxItem[]) {
  let blocking = 0
  let ciPr = 0
  let botsThreads = 0
  for (const item of items) {
    if (isBlockingAttentionKind(item.kind)) blocking += 1
    else if (item.kind === 'ci_failure' || item.kind === 'pr_ready') ciPr += 1
    else botsThreads += 1
  }
  return { total: items.length, blocking, ciPr, botsThreads }
}
