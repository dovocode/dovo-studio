import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'
import { automationRunNeedsReview, type JobRun } from '../runtime/connection/runtime.js'
import type { Automation, Task } from '../workspace.js'
import { singleLineText } from './input-request-text.js'
import type { TaskMetadata, TaskSummary } from './task-summary.js'
import { invokedBotId } from './thread-parent.js'
import { planAwaitingApproval } from '../conversation/workflow/plan-mode.js'
import { taskIsWorking } from './task-working.js'
import { taskSubagents } from './delegation.js'

export const attentionKindSchema = Schema.Literals([
  'approval',
  'question',
  'access-request',
  'bot-item-decision',
  'spend-limit-hold',
  'routine-review',
  'reviewed-action-card',
  'routine-failure',
  'thread-failure',
  'plan',
  'waiting-feedback',
  'ci-failure',
  'bot-wakeup',
  'pr-ready',
  'finished-turn',
])
export type AttentionKind = Schema.Schema.Type<typeof attentionKindSchema>

export const attentionPriorityRank: Record<AttentionKind, number> = {
  approval: 0,
  question: 0,
  'access-request': 1,
  'bot-item-decision': 1,
  'spend-limit-hold': 2,
  'routine-review': 2,
  'reviewed-action-card': 3,
  'routine-failure': 4,
  'thread-failure': 4,
  plan: 2,
  'waiting-feedback': 4,
  'ci-failure': 3,
  'bot-wakeup': 3,
  'pr-ready': 5,
  'finished-turn': 5,
}

export function needsInboxDecision(kind: AttentionKind) {
  return kind !== 'finished-turn' && kind !== 'pr-ready'
}

/** What an entry says when it has nothing to add to its kind. */
const plainText = {
  'thread-failure': 'Run failed',
  'waiting-feedback': 'Waiting for your feedback',
  'finished-turn': 'Turn finished',
  'routine-review': 'Routine step waiting for human review',
  'routine-failure': 'Latest routine attempt failed',
} satisfies Partial<Record<AttentionKind, string>>

/** The subtitle for a row that already names the kind. Empty when it would only repeat it. */
export function attentionDetail(entry: Pick<AttentionEntry, 'kind' | 'subtitle'>): string {
  const plain: string | undefined = (plainText as Partial<Record<AttentionKind, string>>)[
    entry.kind
  ]
  if (!plain) return entry.subtitle
  if (entry.subtitle === plain) return ''
  const prefix = `${plain} · `
  return entry.subtitle.startsWith(prefix) ? entry.subtitle.slice(prefix.length) : entry.subtitle
}

function failureReason(task: AttentionTask): string {
  const turn = task.turns?.at(-1) ?? task.history?.latestTurn
  const error = turn?.status === 'failed' ? turn.error : undefined
  return task.proofSummary?.label || singleLineText(error ?? '') || task.activity || ''
}

export function attentionPriority(kind: AttentionKind): number {
  return attentionPriorityRank[kind]
}

export const attentionEntrySchema = mutableStruct({
  key: maxValue(minValue(Schema.String, 1), 600),
  runtimeId: maxValue(minValue(Schema.String, 1), 200),
  runtimeName: maxValue(Schema.String, 200),
  kind: attentionKindSchema,
  entityId: maxValue(minValue(Schema.String, 1), 300),
  revision: maxValue(minValue(Schema.String, 1), 200),
  title: maxValue(minValue(Schema.String, 1), 400),
  subtitle: maxValue(Schema.String, 800),
  taskId: Schema.optional(maxValue(Schema.String, 300)),
  botFamilyId: Schema.optional(maxValue(Schema.String, 300)),
  itemId: Schema.optional(maxValue(Schema.String, 300)),
  runId: Schema.optional(maxValue(Schema.String, 300)),
  automationId: Schema.optional(maxValue(Schema.String, 300)),
  actionId: Schema.optional(maxValue(Schema.String, 300)),
  accessRequestId: Schema.optional(maxValue(Schema.String, 300)),
  isBot: Schema.Boolean,
  offline: Schema.Boolean,
  priority: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  updatedAt: isoDateTime(Schema.String),
  read: Schema.Boolean,
  dismissed: Schema.Boolean,
  canSettle: Schema.Boolean,
  canSnooze: Schema.Boolean,
})
export type AttentionEntry = Schema.Schema.Type<typeof attentionEntrySchema>

export const attentionBulkActionSchema = Schema.Literals([
  'mark-read',
  'dismiss',
  'snooze',
  'settle',
])
export type AttentionBulkAction = Schema.Schema.Type<typeof attentionBulkActionSchema>

export const attentionBulkPlanSchema = mutableStruct({
  action: attentionBulkActionSchema,
  appliedKeys: mutableArray(Schema.String),
  skippedKeys: mutableArray(Schema.String),
  skippedReasons: Schema.Record(Schema.String, Schema.String),
})
export type AttentionBulkPlan = Schema.Schema.Type<typeof attentionBulkPlanSchema>

export interface AttentionBotItemInput {
  id: string
  number: number
  botId: string
  title: string
  status: string
  revision: string
  updatedAt: string
  needsYou?: {
    comment?: string
    prompt?: { ask: string }
    a2uiSurfaceKey?: string
  }
}

export interface AttentionPendingInput {
  id: string
  taskId: string
  title: string
  subtitle?: string
  revision?: string
  createdAt: string
}

export interface AttentionAccessRequestInput {
  id: string
  botId: string
  connector: string
  senderName: string
  preview: string
  status: 'pending' | 'allowed' | 'denied'
  revision: string
  createdAt: string
}

/** Clients hold the latest turns; the runtime holds the same turn in the history summary. */
type AttentionTask = TaskMetadata & Partial<Pick<Task, 'turns'> & Pick<TaskSummary, 'history'>>

export interface AttentionRuntimeSource {
  runtimeId: string
  runtimeName: string
  runtimeIdentity?: string
  offline: boolean
  tasks: readonly AttentionTask[]
  automations: readonly Automation[]
  runs: readonly JobRun[]
  botItems?: readonly AttentionBotItemInput[]
  pendingApprovals?: readonly AttentionPendingInput[]
  pendingQuestions?: readonly AttentionPendingInput[]
  accessRequests?: readonly AttentionAccessRequestInput[]
}

export interface AttentionProjectionInput {
  sources: readonly AttentionRuntimeSource[]
  readKeys?: ReadonlySet<string> | readonly string[]
  dismissedKeys?: ReadonlySet<string> | readonly string[]
  now?: number
  includeDismissed?: boolean
}

export function attentionKey(
  runtimeId: string,
  kind: AttentionKind,
  entityId: string,
  revision: string,
): string {
  return `${runtimeId}:${kind}:${entityId}:${revision}`
}

export function isAttentionDismissed(
  entryKey: string,
  dismissedKeys: ReadonlySet<string>,
): boolean {
  return dismissedKeys.has(entryKey)
}

/** Exclude active turns, queued turns, delegated children, routine workers, archived, and settled threads from finished-turn noise. */
export function shouldIncludeTaskFinishedTurn(task: {
  status?: string
  activeRunId?: string | null
  archived?: boolean
  archivedAt?: string | null
  settledAt?: string | null
  snoozedUntil?: string | null
  delegation?: unknown
  botJob?: unknown
  parentTaskId?: string | null
  replica?: unknown
  unread?: boolean
}): boolean {
  if (task.archived || task.archivedAt || task.settledAt || task.snoozedUntil || task.replica)
    return false
  if (task.delegation || task.botJob || task.parentTaskId) return false
  if (task.activeRunId) return false
  if (task.status !== 'done' && task.status !== 'review') return false
  return task.unread !== false
}

function toKeySet(keys?: ReadonlySet<string> | readonly string[]): ReadonlySet<string> {
  if (!keys) return new Set<string>()
  return keys instanceof Set ? keys : new Set(keys)
}

function resolveBotFamilyId(
  task: TaskMetadata | undefined,
  tasksById: ReadonlyMap<string, TaskMetadata>,
  botChildrenToParent: ReadonlyMap<string, string>,
  runtimeIdentity?: string,
): string | undefined {
  if (!task) return undefined
  if (task.bot) return task.id
  if (task.botJob?.botId) return task.botJob.botId
  const invoked = invokedBotId(task, runtimeIdentity)
  if (invoked) return invoked
  const mapped = botChildrenToParent.get(task.id)
  if (mapped) return mapped
  let current = task.delegation?.parentTaskId
    ? tasksById.get(task.delegation.parentTaskId)
    : undefined
  const visited = new Set<string>([task.id])
  while (current && !visited.has(current.id)) {
    visited.add(current.id)
    if (current.bot) return current.id
    if (current.botJob?.botId) return current.botJob.botId
    current = current.delegation?.parentTaskId
      ? tasksById.get(current.delegation.parentTaskId)
      : undefined
  }
  return undefined
}

function compareAttentionEntries(a: AttentionEntry, b: AttentionEntry): number {
  return (
    a.priority - b.priority ||
    Number(a.read) - Number(b.read) ||
    b.updatedAt.localeCompare(a.updatedAt) ||
    a.key.localeCompare(b.key)
  )
}

/** Deterministic functional projection shared by Workspace Activity Inbox and Bot Home `Needs you`. */
export function projectAttentionInbox(input: AttentionProjectionInput): AttentionEntry[] {
  const now = input.now ?? Date.now()
  const readSet = toKeySet(input.readKeys)
  const dismissedSet = toKeySet(input.dismissedKeys)
  const entries: AttentionEntry[] = []

  const pushEntry = (raw: Omit<AttentionEntry, 'key' | 'priority' | 'read' | 'dismissed'>) => {
    const key = attentionKey(raw.runtimeId, raw.kind, raw.entityId, raw.revision)
    const dismissed = isAttentionDismissed(key, dismissedSet)
    if (dismissed && !input.includeDismissed) return
    entries.push({
      ...raw,
      key,
      priority: attentionPriority(raw.kind),
      read: readSet.has(key),
      dismissed,
    })
  }

  for (const source of input.sources) {
    const tasksById = new Map<string, TaskMetadata>()
    for (const task of source.tasks) tasksById.set(task.id, task)

    const botChildrenToParent = new Map<string, string>()
    for (const task of source.tasks) {
      if (!task.bot) continue
      for (const child of taskSubagents(task, source.tasks)) {
        const childId = child.taskId ?? child.id
        if (childId && childId !== task.id) botChildrenToParent.set(childId, task.id)
      }
    }

    const automationToBotId = new Map<string, string>()
    const automationsById = new Map<string, Automation>()
    for (const flow of source.automations) {
      automationsById.set(flow.id, flow)
      const botNode = flow.nodes.find((node) => node.data.kind === 'task' && node.data.botId)
      if (botNode?.data.botId) automationToBotId.set(flow.id, botNode.data.botId)
    }

    // 1. Approvals
    for (const approval of source.pendingApprovals ?? []) {
      const task = tasksById.get(approval.taskId)
      const botFamilyId = resolveBotFamilyId(
        task,
        tasksById,
        botChildrenToParent,
        source.runtimeIdentity,
      )
      pushEntry({
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        kind: 'approval',
        entityId: approval.id,
        revision: approval.revision ?? approval.createdAt,
        title: approval.title,
        subtitle: approval.subtitle ?? (task ? `Approval in ${task.title}` : 'Approval required'),
        taskId: approval.taskId,
        ...(botFamilyId ? { botFamilyId } : {}),
        isBot: Boolean(task?.bot),
        offline: source.offline,
        updatedAt: approval.createdAt,
        canSettle: false,
        canSnooze: false,
      })
    }

    // 2. Questions & secure input
    for (const question of source.pendingQuestions ?? []) {
      const task = tasksById.get(question.taskId)
      const botFamilyId = resolveBotFamilyId(
        task,
        tasksById,
        botChildrenToParent,
        source.runtimeIdentity,
      )
      pushEntry({
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        kind: 'question',
        entityId: question.id,
        revision: question.revision ?? question.createdAt,
        title: question.title,
        subtitle: question.subtitle ?? (task ? `Question in ${task.title}` : 'Input required'),
        taskId: question.taskId,
        ...(botFamilyId ? { botFamilyId } : {}),
        isBot: Boolean(task?.bot),
        offline: source.offline,
        updatedAt: question.createdAt,
        canSettle: false,
        canSnooze: false,
      })
    }

    // 3. External "Who can ask" access requests
    for (const req of source.accessRequests ?? []) {
      if (req.status !== 'pending') continue
      pushEntry({
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        kind: 'access-request',
        entityId: req.id,
        revision: req.revision,
        title: `${req.senderName} via ${req.connector}`,
        subtitle: req.preview || 'Requesting permission to message this Bot',
        taskId: req.botId,
        botFamilyId: req.botId,
        accessRequestId: req.id,
        isBot: true,
        offline: source.offline,
        updatedAt: req.createdAt,
        canSettle: false,
        canSnooze: false,
      })
    }

    // 4. Bot Item `needs-you` decisions
    for (const item of source.botItems ?? []) {
      if (item.status !== 'needs-you') continue
      const subtitle =
        item.needsYou?.prompt?.ask ??
        item.needsYou?.comment ??
        (item.needsYou?.a2uiSurfaceKey ? 'Interactive decision card ready' : 'Decision needed')
      pushEntry({
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        kind: 'bot-item-decision',
        entityId: item.id,
        revision: item.revision,
        title: `#${item.number} ${item.title}`,
        subtitle,
        taskId: item.botId,
        botFamilyId: item.botId,
        itemId: item.id,
        isBot: true,
        offline: source.offline,
        updatedAt: item.updatedAt,
        canSettle: false,
        canSnooze: false,
      })
    }

    // 5. Task-level holds, reviewed action cards, and finished turns
    for (const task of source.tasks) {
      if (task.archivedAt || task.replica) continue
      const botFamilyId = resolveBotFamilyId(
        task,
        tasksById,
        botChildrenToParent,
        source.runtimeIdentity,
      )
      const isBot = Boolean(task.bot)

      const taskAt = task.updatedAt ?? task.createdAt
      if (task.spendPause) {
        pushEntry({
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          kind: 'spend-limit-hold',
          entityId: task.id,
          revision: task.spendPause.at ?? taskAt,
          title: task.title,
          subtitle: 'Paused: unattended spend limit reached',
          taskId: task.id,
          ...(botFamilyId ? { botFamilyId } : {}),
          isBot,
          offline: source.offline,
          updatedAt: task.spendPause.at ?? taskAt,
          canSettle: false,
          canSnooze: false,
        })
      }

      for (const action of task.threadActions ?? []) {
        if (action.state !== 'prepared') continue
        pushEntry({
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          kind: 'reviewed-action-card',
          entityId: `${task.id}:${action.id}`,
          revision: action.updatedAt ?? action.createdAt,
          title: action.title || 'Prepared action ready for review',
          subtitle: `Prepared in ${task.title}`,
          taskId: task.id,
          ...(botFamilyId ? { botFamilyId } : {}),
          actionId: action.id,
          isBot,
          offline: source.offline,
          updatedAt: action.updatedAt ?? action.createdAt,
          canSettle: false,
          canSnooze: false,
        })
      }

      for (const proposal of task.bot?.skillProposals ?? []) {
        if (proposal.status !== 'pending') continue
        pushEntry({
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          kind: 'reviewed-action-card',
          entityId: `${task.id}:skill:${proposal.id}`,
          revision: proposal.createdAt,
          title: `Skill proposal: ${proposal.skill.name}`,
          subtitle: proposal.skill.description || `Proposed by ${task.title}`,
          taskId: task.id,
          botFamilyId: task.id,
          actionId: proposal.id,
          isBot: true,
          offline: source.offline,
          updatedAt: proposal.createdAt,
          canSettle: false,
          canSnooze: false,
        })
      }

      if (
        task.archived ||
        task.settledAt ||
        task.delegation ||
        task.spawnParent ||
        task.botJob ||
        (task.snoozedUntil && Date.parse(task.snoozedUntil) > now)
      )
        continue
      const working = taskIsWorking(task)
      let hasSignal = false
      const signal = (kind: AttentionKind, subtitle: string, revision = taskAt) => {
        hasSignal = true
        pushEntry({
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          kind,
          entityId: task.id,
          revision,
          title: task.title,
          subtitle,
          taskId: task.id,
          ...(botFamilyId ? { botFamilyId } : {}),
          isBot,
          offline: source.offline,
          updatedAt: revision,
          canSettle:
            !isBot &&
            !working &&
            (kind === 'pr-ready' || kind === 'waiting-feedback' || kind === 'thread-failure'),
          canSnooze: !isBot,
        })
      }
      const plan = !working && planAwaitingApproval(task)
      if (plan) signal('plan', 'Implementation plan ready for approval')
      const pull = task.pullStatus
      if (!working && pull?.state === 'open') {
        const sourceName = pull.number ? 'PR #' + pull.number : 'CI'
        if (pull.checks === 'failed')
          signal(
            'ci-failure',
            [
              sourceName + ' checks failed',
              (pull.failedChecks ?? []).filter(Boolean).slice(0, 3).join(', '),
            ]
              .filter(Boolean)
              .join(' · '),
          )
        else if (pull.checks === 'passed' && !pull.draft)
          signal('pr-ready', sourceName + ' checks passed')
      }
      const failedWakeup = task.bot?.wakeups?.find((w) => w.lastError)
      const fired = task.bot?.wakeups?.some((w) => w.lastFiredAt)
      if (failedWakeup)
        signal(
          'bot-wakeup',
          'Wake-up ' + failedWakeup.label + ' failed · ' + failedWakeup.lastError,
          failedWakeup.updatedAt,
        )
      else if (fired && (task.status === 'failed' || task.waitingForFeedback))
        signal(
          'bot-wakeup',
          task.status === 'failed'
            ? 'Scheduled Bot wake-up failed'
            : 'Bot wake-up is waiting for your feedback',
        )
      else if (!working && task.status === 'failed')
        signal(
          'thread-failure',
          [plainText['thread-failure'], failureReason(task)].filter(Boolean).join(' · '),
        )
      else if (!working && !plan && task.waitingForFeedback)
        signal('waiting-feedback', plainText['waiting-feedback'])
      if (
        !hasSignal &&
        !working &&
        shouldIncludeTaskFinishedTurn({ ...task, snoozedUntil: undefined })
      ) {
        pushEntry({
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          kind: 'finished-turn',
          entityId: task.id,
          revision: taskAt,
          title: task.title,
          subtitle:
            task.activity ||
            (task.status === 'review' ? 'Ready for review' : plainText['finished-turn']),
          taskId: task.id,
          ...(botFamilyId ? { botFamilyId } : {}),
          isBot,
          offline: source.offline,
          updatedAt: taskAt,
          canSettle: !isBot,
          canSnooze: !isBot,
        })
      }
    }

    // 6. Routine reviews & latest routine failures
    const latestRunByAutomation = new Map<string, JobRun>()
    for (const run of source.runs) {
      const botFamilyId = automationToBotId.get(run.automationId)
      const flow = automationsById.get(run.automationId)
      const flowName = flow?.name ?? 'Routine run'
      if (automationRunNeedsReview(run)) {
        pushEntry({
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          kind: 'routine-review',
          entityId: run.id,
          revision: run.updatedAt ?? run.createdAt,
          title: flowName,
          subtitle: plainText['routine-review'],
          ...(botFamilyId ? { taskId: botFamilyId, botFamilyId } : {}),
          runId: run.id,
          automationId: run.automationId,
          isBot: Boolean(botFamilyId),
          offline: source.offline,
          updatedAt: run.updatedAt ?? run.createdAt,
          canSettle: false,
          canSnooze: false,
        })
      }
      const existing = latestRunByAutomation.get(run.automationId)
      if (!existing || run.createdAt.localeCompare(existing.createdAt) > 0) {
        latestRunByAutomation.set(run.automationId, run)
      }
    }

    for (const [automationId, run] of latestRunByAutomation) {
      if (run.status !== 'failed') continue
      const botFamilyId = automationToBotId.get(automationId)
      const flowName = automationsById.get(automationId)?.name ?? 'Routine run'
      pushEntry({
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        kind: 'routine-failure',
        entityId: run.id,
        revision: run.updatedAt ?? run.createdAt,
        title: `${flowName} failed`,
        subtitle: run.error || plainText['routine-failure'],
        ...(botFamilyId ? { taskId: botFamilyId, botFamilyId } : {}),
        runId: run.id,
        automationId,
        isBot: Boolean(botFamilyId),
        offline: source.offline,
        updatedAt: run.updatedAt ?? run.createdAt,
        canSettle: false,
        canSnooze: false,
      })
    }
  }

  return entries.sort(compareAttentionEntries)
}

/** Strict subset of Workspace Attention Inbox powering Bot Home's `Needs you` list. */
export function projectBotHomeAttention(
  botId: string,
  runtimeId: string,
  input: AttentionProjectionInput,
): AttentionEntry[] {
  return projectAttentionInbox(input).filter(
    (entry) =>
      entry.runtimeId === runtimeId &&
      entry.botFamilyId === botId &&
      needsInboxDecision(entry.kind),
  )
}

/** Plan a multi-select bulk triage action. Bots are never settled or snoozed; offline entries skip server mutations. */
export function planAttentionBulkAction(
  entries: readonly AttentionEntry[],
  selectedKeys: ReadonlySet<string> | readonly string[],
  action: AttentionBulkAction,
): AttentionBulkPlan {
  const selected = toKeySet(selectedKeys)
  const appliedKeys: string[] = []
  const plannedThreads = new Set<string>()
  const skippedKeys: string[] = []
  const skippedReasons: Record<string, string> = {}

  for (const entry of entries) {
    if (!selected.has(entry.key)) continue
    if (action === 'mark-read' || action === 'dismiss') {
      appliedKeys.push(entry.key)
      continue
    }
    if (entry.offline) {
      skippedKeys.push(entry.key)
      skippedReasons[entry.key] = 'Computer is offline.'
      continue
    }
    const thread = JSON.stringify([entry.runtimeId, entry.taskId])
    if (entry.taskId && plannedThreads.has(thread)) {
      skippedKeys.push(entry.key)
      skippedReasons[entry.key] = 'Another selected item already covers this thread.'
      continue
    }
    if (action === 'settle') {
      if (entry.isBot || !entry.canSettle) {
        skippedKeys.push(entry.key)
        skippedReasons[entry.key] = entry.isBot
          ? 'Bots cannot be settled; use Pause in Bot settings.'
          : 'Only finished top-level threads can be settled.'
        continue
      }
      plannedThreads.add(thread)
      appliedKeys.push(entry.key)
      continue
    }
    if (action === 'snooze') {
      if (entry.isBot || !entry.canSnooze) {
        skippedKeys.push(entry.key)
        skippedReasons[entry.key] = entry.isBot
          ? 'Bots cannot be snoozed; use Pause in Bot settings.'
          : 'This attention item cannot be snoozed.'
        continue
      }
      plannedThreads.add(thread)
      appliedKeys.push(entry.key)
    }
  }

  return { action, appliedKeys, skippedKeys, skippedReasons }
}
