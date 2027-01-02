import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../shared/schema.js'
import { checkpointFileCount } from '../scm/repositories/file-previews.js'
import type { Task, TaskTurn } from '../workspace.js'
import { conversationMessageTurns } from './timeline.js'
import { taskRunningSubagentCount } from '../tasks/task-working.js'

export const threadLaneSchema = Schema.Literals(['user', 'agent'])
export type ThreadLane = Schema.Schema.Type<typeof threadLaneSchema>

export const threadSplitModeSchema = Schema.Literals(['user', 'split', 'agent'])
export type ThreadSplitMode = Schema.Schema.Type<typeof threadSplitModeSchema>

const agentThreadEventBase = {
  id: Schema.String,
  taskId: Schema.String,
  turnId: Schema.optional(Schema.String),
  createdAt: Schema.String,
}

const agentThreadEventVariants = [
  mutableStruct({
    ...agentThreadEventBase,
    kind: Schema.Literal('child-result'),
    childId: Schema.String,
    childTitle: Schema.String,
    status: Schema.String,
    text: Schema.String,
  }),
  mutableStruct({
    ...agentThreadEventBase,
    kind: Schema.Literal('child-question'),
    childId: Schema.String,
    childTitle: Schema.String,
    questionId: Schema.String,
    text: Schema.String,
  }),
  mutableStruct({
    ...agentThreadEventBase,
    kind: Schema.Literal('watch-update'),
    watchId: Schema.String,
    runtimeId: Schema.String,
    threadId: Schema.String,
    title: Schema.String,
    text: Schema.String,
  }),
  mutableStruct({
    ...agentThreadEventBase,
    kind: Schema.Literal('assistant-message'),
    messageId: Schema.String,
    trigger: Schema.optional(Schema.Literals(['user', 'subagent', 'mixed'])),
  }),
  mutableStruct({
    ...agentThreadEventBase,
    kind: Schema.Literal('mid-turn-fork'),
    userMessageId: Schema.String,
    assistantMessageId: Schema.String,
    steered: Schema.optional(Schema.Boolean),
    delivery: Schema.optional(Schema.Literals(['steered', 'queued'])),
    directive: Schema.optional(Schema.String),
  }),
  mutableStruct({
    ...agentThreadEventBase,
    kind: Schema.Literal('agent-routed'),
    agentThreadId: Schema.String,
    userMessageId: Schema.String,
    delivery: Schema.Literals(['started', 'steered', 'queued', 'answered', 'recombined', 'failed']),
    summary: Schema.optional(Schema.String),
  }),
] as const

export type AgentThreadEvent = Schema.Schema.Type<(typeof agentThreadEventVariants)[number]>
export const agentThreadEventSchema: Schema.Codec<AgentThreadEvent, AgentThreadEvent> =
  Schema.Union(agentThreadEventVariants)

export const agentThreadPageSchema = mutableStruct({
  events: mutableArray(agentThreadEventSchema),
  before: Schema.optional(Schema.String),
  revision: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  total: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
})
export type AgentThreadPage = Schema.Schema.Type<typeof agentThreadPageSchema>

export const midTurnAnswerRequestSchema = mutableStruct({
  id: Schema.String,
  messageId: Schema.String,
  text: Schema.String,
})
export type MidTurnAnswerRequest = Schema.Schema.Type<typeof midTurnAnswerRequestSchema>

export const midTurnAnswerResponseSchema = mutableStruct({
  mode: Schema.Literals(['forked', 'direct', 'queued', 'steered']),
  userMessageId: Schema.String,
  assistantMessageId: Schema.optional(Schema.String),
  forkSessionId: Schema.optional(Schema.String),
  steered: Schema.optional(Schema.Boolean),
  delivery: Schema.optional(Schema.Literals(['steered', 'queued', 'answered'])),
  agentThreadId: Schema.optional(Schema.String),
})
export type MidTurnAnswerResponse = Schema.Schema.Type<typeof midTurnAnswerResponseSchema>

const HANDOFF_TAG_COMPLETE = /\[\[\s*HANDOFF_TO_AGENT\s*:\s*([\s\S]*?)\s*\]\]/i
const HANDOFF_TAG_PARTIAL = /\[\[\s*HANDOFF(?:_TO_AGENT)?(?:\s*:[\s\S]*)?$/i

/**
 * Extract an optional `[[HANDOFF_TO_AGENT: ...]]` directive emitted by a read-only mid-turn
 * prefix fork and strip any partial or complete tag from the user-visible text.
 */
export function parseMidTurnHandoff(rawText: string): {
  visibleText: string
  directive?: string
} {
  const match = rawText.match(HANDOFF_TAG_COMPLETE)
  if (match) {
    const directive = match[1]?.trim() || undefined
    const visibleText = rawText.replace(HANDOFF_TAG_COMPLETE, '').trimEnd()
    return { visibleText, ...(directive ? { directive } : {}) }
  }
  const visibleText = rawText.replace(HANDOFF_TAG_PARTIAL, '').trimEnd()
  return { visibleText }
}

type MessageLike = Pick<
  Task['messages'][number],
  | 'id'
  | 'role'
  | 'text'
  | 'subagentResultId'
  | 'audience'
  | 'turnId'
  | 'createdAt'
  | 'forkedMidTurn'
>

/**
 * Determine whether a message belongs exclusively to the Agent lane and should stay out of the
 * clean User lane. Legacy messages without `audience` or `trigger` remain visible unless marked
 * with `subagentResultId`.
 */
export function isAgentChannelMessage(
  message: Pick<MessageLike, 'role' | 'subagentResultId' | 'audience'>,
  turn?: Pick<TaskTurn, 'trigger' | 'settled' | 'status'>,
): boolean {
  if (message.subagentResultId) return true
  if (message.audience === 'agent') return true
  if (message.audience === 'user') return false
  if (message.role === 'assistant' && turn?.trigger === 'subagent') {
    // Failed or cancelled subagent wakeups surface only if explicitly marked user; running or
    // unsettled wakeups stay strictly in the Agent pane.
    return turn.settled !== true
  }
  return false
}

export type HiddenAgentWorkAnchor = {
  /** Number of hidden agent coordination turns/messages collapsed at this point. */
  hiddenStepCount: number
  /** Turn IDs folded into this anchor. */
  turnIds: readonly string[]
  /** Latest timestamp of the hidden work, if available. */
  lastActivityAt?: string
}

export type UserThreadProjection<T extends Pick<Task, 'messages' | 'turns'>> = {
  task: T
  hiddenMessageIds: ReadonlySet<string>
  hiddenTurnIds: ReadonlySet<string>
  hiddenAssistantCount: number
  hiddenFileCount: number
  /**
   * Maps the immediately preceding visible message ID (typically the user prompt that triggered
   * orchestration) to the hidden agent coordination work that occurred right after it.
   */
  hiddenAnchors: ReadonlyMap<string, HiddenAgentWorkAnchor>
}

/**
 * Project a conversation into its clean User-lane timeline without mutating stored history or
 * stripping checkpoint/turn ownership needed by diffs, undo, and replay.
 */
export function projectUserThread<T extends Pick<Task, 'messages' | 'turns'>>(
  task: T,
): UserThreadProjection<T> {
  const owners = conversationMessageTurns(task)
  const visibleMessages: Task['messages'] = []
  const hiddenMessageIds = new Set<string>()
  const hiddenTurnIds = new Set<string>()
  const hiddenAnchors = new Map<
    string,
    { hiddenStepCount: number; turnIds: string[]; lastActivityAt?: string }
  >()
  let hiddenAssistantCount = 0
  let lastVisibleId: string | undefined

  for (const message of task.messages) {
    const turn = owners.get(message.id)
    if (isAgentChannelMessage(message, turn)) {
      hiddenMessageIds.add(message.id)
      if (message.role === 'assistant') hiddenAssistantCount += 1
      if (turn) hiddenTurnIds.add(turn.id)
      if (lastVisibleId && message.role === 'assistant') {
        const existing = hiddenAnchors.get(lastVisibleId) ?? {
          hiddenStepCount: 0,
          turnIds: [],
        }
        existing.hiddenStepCount += 1
        if (turn && !existing.turnIds.includes(turn.id)) existing.turnIds.push(turn.id)
        if (message.createdAt) existing.lastActivityAt = message.createdAt
        hiddenAnchors.set(lastVisibleId, existing)
      }
      continue
    }
    visibleMessages.push(message)
    lastVisibleId = message.id
  }

  let hiddenFileCount = 0
  if (hiddenTurnIds.size && task.turns?.length) {
    for (const turn of task.turns) {
      if (hiddenTurnIds.has(turn.id) && turn.checkpoint) {
        hiddenFileCount += checkpointFileCount(turn.checkpoint)
      }
    }
  }

  return {
    task: hiddenMessageIds.size > 0 ? { ...task, messages: visibleMessages } : task,
    hiddenMessageIds,
    hiddenTurnIds,
    hiddenAssistantCount,
    hiddenFileCount,
    hiddenAnchors,
  }
}

/**
 * Single authoritative one-line status shared across the header control, User status bar,
 * sidebar row, and mobile Pair pill.
 */
export function agentThreadStatusLine(input: {
  working: boolean
  activeSubagents: number
  fileCount: number
  needsApproval?: boolean
  needsInput?: boolean
  status?: Task['status']
  activity?: string
}): string {
  if (input.needsApproval) return 'Needs approval'
  if (input.needsInput) return 'Needs input'
  const parts: string[] = []
  if (input.working) {
    parts.push('Working')
  } else if (input.status === 'failed') {
    parts.push('Failed')
  } else if (input.status === 'cancelled') {
    parts.push('Stopped')
  } else if (input.status === 'review' || input.status === 'done') {
    parts.push('Ready')
  }
  if (input.activeSubagents > 0) {
    parts.push(`${input.activeSubagents} ${input.activeSubagents === 1 ? 'subagent' : 'subagents'}`)
  }
  if (input.fileCount > 0) {
    parts.push(`${input.fileCount} ${input.fileCount === 1 ? 'file' : 'files'}`)
  }
  if (!parts.length && input.activity) return input.activity
  return parts.join(' · ')
}

/** Human-readable status label for subagent/worker chips across desktop and mobile. */
export function formatWorkerStatusLabel(status: string): string {
  switch (status) {
    case 'running':
    case 'working':
      return 'Working'
    case 'review':
    case 'done':
    case 'completed':
      return 'Ready'
    case 'failed':
      return 'Failed'
    case 'cancelled':
    case 'stopped':
      return 'Stopped'
    case 'draft':
    case 'queued':
    case 'pending':
      return 'Queued'
    default:
      return status.charAt(0).toUpperCase() + status.slice(1)
  }
}

export type AgentSubthreadBarPhase =
  | 'routing'
  | 'working'
  | 'needs-approval'
  | 'needs-input'
  | 'failed'
  | 'stopped'
  | 'ready'
  | 'standby'

export type AgentSubthreadBarState = {
  visible: boolean
  phase: AgentSubthreadBarPhase
  headline: string
  detail?: string
  agentThreadId?: string
  agentWorking: boolean
  activeSubagents: number
  fileCount: number
  queuedCount: number
}

/** Shared pure eligibility predicate for Main Thread -> Agent Subthread auto-routing. */
export function isEligibleMainThreadForAgentRouting(
  task: Pick<Task, 'delegation' | 'sideThread' | 'bot'> &
    Partial<Pick<Task, 'captain' | 'replica' | 'example' | 'origin' | 'archivedAt'>>,
): boolean {
  return (
    !task.delegation &&
    !task.sideThread &&
    !task.bot &&
    !task.captain?.enabled &&
    !task.replica &&
    !task.example &&
    task.origin !== 'code-review' &&
    !task.archivedAt
  )
}

/**
 * Pure domain state for the compact live Agent routing bar shown on a Main Thread across desktop
 * and mobile. Prioritizes blocking input/approvals, then active work, then settled status.
 */
export function deriveAgentSubthreadBarState(input: {
  routingEnabled: boolean
  mainTask: Pick<Task, 'id' | 'status' | 'agentThreadId' | 'delegation' | 'sideThread' | 'bot'> &
    Partial<Pick<Task, 'replica' | 'example' | 'origin' | 'archivedAt'>>
  agentSubthread?: Pick<
    Task,
    'id' | 'title' | 'status' | 'activity' | 'files' | 'queue' | 'subagents' | 'runPhase'
  >
  activeSubagents: number
  fileCount: number
  needsApproval?: boolean
  needsInput?: boolean
  hasAgentEvents?: boolean
}): AgentSubthreadBarState {
  const { mainTask, agentSubthread, routingEnabled, activeSubagents, fileCount } = input
  const isEligibleMainThread = isEligibleMainThreadForAgentRouting(mainTask)
  const linked = Boolean(agentSubthread)
  const agentWorking =
    agentSubthread?.status === 'running' || mainTask.status === 'running' || activeSubagents > 0
  const queuedCount = agentSubthread?.queue?.length ?? 0

  if (!linked && !routingEnabled && !input.hasAgentEvents && activeSubagents === 0) {
    return {
      visible: false,
      phase: 'standby',
      headline: '',
      agentWorking: false,
      activeSubagents: 0,
      fileCount,
      queuedCount: 0,
    }
  }

  if (input.needsApproval) {
    return {
      visible: true,
      phase: 'needs-approval',
      headline: 'Approval needed',
      detail: agentSubthread?.activity || undefined,
      agentThreadId: agentSubthread?.id ?? mainTask.agentThreadId,
      agentWorking,
      activeSubagents,
      fileCount,
      queuedCount,
    }
  }

  if (input.needsInput) {
    return {
      visible: true,
      phase: 'needs-input',
      headline: 'Input needed',
      detail: agentSubthread?.activity || undefined,
      agentThreadId: agentSubthread?.id ?? mainTask.agentThreadId,
      agentWorking,
      activeSubagents,
      fileCount,
      queuedCount,
    }
  }

  if (agentSubthread?.status === 'running') {
    const isPreparing = agentSubthread.runPhase === 'preparing' || !agentSubthread.runPhase
    const summaryParts: string[] = []
    if (agentSubthread.activity) summaryParts.push(agentSubthread.activity)
    if (activeSubagents > 0) {
      summaryParts.push(`${activeSubagents} ${activeSubagents === 1 ? 'helper' : 'helpers'}`)
    }
    if (queuedCount > 0) {
      summaryParts.push(`${queuedCount} queued`)
    }
    return {
      visible: true,
      phase: isPreparing ? 'routing' : 'working',
      headline: isPreparing ? 'Starting work…' : 'Working',
      detail: summaryParts.join(' · ') || undefined,
      agentThreadId: agentSubthread.id,
      agentWorking: true,
      activeSubagents,
      fileCount,
      queuedCount,
    }
  }

  if (agentSubthread?.status === 'failed') {
    return {
      visible: true,
      phase: 'failed',
      headline: 'Failed',
      detail: fileCount > 0 ? `${fileCount} ${fileCount === 1 ? 'file' : 'files'}` : undefined,
      agentThreadId: agentSubthread.id,
      agentWorking: false,
      activeSubagents,
      fileCount,
      queuedCount,
    }
  }

  if (agentSubthread?.status === 'cancelled') {
    return {
      visible: true,
      phase: 'stopped',
      headline: 'Stopped',
      detail: queuedCount > 0 ? `${queuedCount} queued` : undefined,
      agentThreadId: agentSubthread.id,
      agentWorking: false,
      activeSubagents,
      fileCount,
      queuedCount,
    }
  }

  if (linked) {
    const detailParts: string[] = []
    if (activeSubagents > 0) {
      detailParts.push(`${activeSubagents} ${activeSubagents === 1 ? 'helper' : 'helpers'}`)
    }
    if (fileCount > 0) {
      detailParts.push(`${fileCount} ${fileCount === 1 ? 'file' : 'files'}`)
    }
    if (queuedCount > 0) {
      detailParts.push(`${queuedCount} queued`)
    }
    return {
      visible: true,
      phase: agentWorking ? 'working' : 'ready',
      headline: agentWorking ? 'Working' : 'Done',
      detail: detailParts.join(' · ') || undefined,
      agentThreadId: agentSubthread?.id,
      agentWorking,
      activeSubagents,
      fileCount,
      queuedCount,
    }
  }

  if (routingEnabled && isEligibleMainThread) {
    return {
      visible: false,
      phase: 'standby',
      headline: '',
      agentWorking: false,
      activeSubagents,
      fileCount,
      queuedCount: 0,
    }
  }

  const fallback = agentThreadStatusLine({
    working: agentWorking,
    activeSubagents,
    fileCount,
    needsApproval: input.needsApproval,
    needsInput: input.needsInput,
    status: mainTask.status,
  })
  return {
    visible: Boolean(input.hasAgentEvents || activeSubagents > 0),
    phase: agentWorking ? 'working' : 'ready',
    headline: fallback || 'Done',
    agentWorking,
    activeSubagents,
    fileCount,
    queuedCount: 0,
  }
}

export type LinkedAgentRun = {
  id: string
  index: number
  total: number
  status: TaskTurn['status'] | 'running'
  startedAt?: string
  finishedAt?: string
  mainUserMessageId?: string
  mainAssistantMessageId?: string
  agentTurnId?: string
  checkpoint?: TaskTurn['checkpoint']
  /** Intermediate reasoning/assistant/tool messages from the linked execution turn, excluding the duplicated user prompt and final published reply. */
  engineMessages: Task['messages']
}

/**
 * Correlate turns of a linked primary Agent execution thread with their owning Main Thread turns
 * so the pinned/sheet Engine Room can inspect a specific run without duplicating prompts or final
 * answers already rendered in Main.
 */
export function projectLinkedAgentRuns(
  mainTask: Pick<Task, 'messages' | 'turns'>,
  agentSubthread?: Pick<Task, 'id' | 'status' | 'messages' | 'turns'>,
): LinkedAgentRun[] {
  if (!agentSubthread) return []
  const owners = conversationMessageTurns(agentSubthread)
  const messagesByTurn = new Map<string, Task['messages']>()
  const assignedMessageIds = new Set<string>()
  for (const message of agentSubthread.messages) {
    const turnId = owners.get(message.id)?.id ?? message.turnId
    if (!turnId) continue
    assignedMessageIds.add(message.id)
    const list = messagesByTurn.get(turnId) ?? []
    list.push(message)
    messagesByTurn.set(turnId, list)
  }

  // Fallback for messages without `turnId` whose timestamp precedes `turn.startedAt` (for example
  // a `routed:` user prompt queued right before the turn started): associate them with the first
  // turn whose `assistantId` appears at or after the message in `agentSubthread.messages`.
  const agentTurns = agentSubthread.turns ?? []
  if (agentTurns.length > 0 && assignedMessageIds.size < agentSubthread.messages.length) {
    const assistantTurnByMessageIndex = new Map<number, string>()
    const messageIndexById = new Map(agentSubthread.messages.map((m, idx) => [m.id, idx]))
    for (const turn of agentTurns) {
      const idx = messageIndexById.get(turn.assistantId)
      if (idx !== undefined) assistantTurnByMessageIndex.set(idx, turn.id)
    }
    let pendingUnassigned: Task['messages'] = []
    for (let i = 0; i < agentSubthread.messages.length; i++) {
      const message = agentSubthread.messages[i]!
      const boundaryTurnId = assistantTurnByMessageIndex.get(i)
      if (assignedMessageIds.has(message.id)) {
        if (boundaryTurnId && pendingUnassigned.length > 0) {
          const existing = messagesByTurn.get(boundaryTurnId) ?? []
          messagesByTurn.set(boundaryTurnId, [...pendingUnassigned, ...existing])
          pendingUnassigned = []
        }
        continue
      }
      pendingUnassigned.push(message)
    }
    const runningTurn = agentTurns.find((t) => t.status === 'running')
    if (runningTurn && pendingUnassigned.length > 0) {
      const existing = messagesByTurn.get(runningTurn.id) ?? []
      messagesByTurn.set(runningTurn.id, [...pendingUnassigned, ...existing])
    }
  }

  const agentTurnsById = new Map<string, TaskTurn>()
  const combinedTurns: TaskTurn[] = []
  for (const turn of agentSubthread.turns ?? []) {
    if (agentTurnsById.has(turn.id)) continue
    agentTurnsById.set(turn.id, turn)
    combinedTurns.push(turn)
  }
  for (const mainTurn of mainTask.turns ?? []) {
    if (agentTurnsById.has(mainTurn.id)) continue
    const routedAssistant = mainTask.messages.find(
      (m) =>
        m.role === 'assistant' &&
        (m.id === mainTurn.assistantId || m.turnId === mainTurn.id) &&
        m.routedAgentThreadId === agentSubthread.id,
    )
    if (!routedAssistant) continue
    agentTurnsById.set(mainTurn.id, mainTurn)
    combinedTurns.push(mainTurn)
  }
  combinedTurns.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))

  const mainUserByRoutedId = new Map<string, string>()
  const mainAssistantByRoutedId = new Map<string, string>()
  for (const message of mainTask.messages) {
    if (message.role === 'user' && message.routedAgentMessageId) {
      mainUserByRoutedId.set(message.routedAgentMessageId, message.id)
    }
    if (message.role === 'assistant' && message.routedAgentMessageId) {
      mainAssistantByRoutedId.set(message.routedAgentMessageId, message.id)
    }
  }

  const runs: LinkedAgentRun[] = []
  const total = combinedTurns.length
  for (let i = 0; i < combinedTurns.length; i++) {
    const turn = combinedTurns[i]!
    const turnMessages = messagesByTurn.get(turn.id) ?? []
    const routedUser = turnMessages.find((m) => m.role === 'user')
    const mainUserMessageId =
      (routedUser ? mainUserByRoutedId.get(routedUser.id) : undefined) ??
      (routedUser?.id.startsWith('routed:') ? routedUser.id.slice('routed:'.length) : undefined)
    const mainAssistantMessageId =
      (turn.assistantId ? mainAssistantByRoutedId.get(turn.assistantId) : undefined) ??
      mainTask.messages.find(
        (m) => m.role === 'assistant' && (m.turnId === turn.id || m.id === turn.assistantId),
      )?.id
    const isFinalPublished = (message: Task['messages'][number]) =>
      Boolean(
        mainAssistantMessageId &&
        turn.status !== 'running' &&
        turn.assistantId &&
        message.id === turn.assistantId,
      )
    const engineMessages = turnMessages.filter((message) => {
      if (routedUser && message.id === routedUser.id) return false
      if (isFinalPublished(message)) return false
      return true
    })
    runs.push({
      id: turn.id,
      index: i + 1,
      total,
      status: turn.status,
      startedAt: turn.startedAt,
      finishedAt: turn.finishedAt,
      mainUserMessageId,
      mainAssistantMessageId,
      agentTurnId: turn.id,
      checkpoint: turn.checkpoint,
      engineMessages,
    })
  }
  return runs
}

/**
 * True when the thread currently has active background coordinators — running subagents,
 * delegated child threads, or active CI pipeline / PR / thread watches — whose work should
 * continue uninterrupted when the user talks to the thread mid-turn.
 */
export function taskHasBackgroundCoordinators(
  task: Pick<Task, 'id' | 'subagents' | 'watchCounts' | 'threadWatches'>,
  tasks?: readonly Pick<Task, 'id' | 'status' | 'delegation'>[],
  hasRunningChildTasks = false,
): boolean {
  if (hasRunningChildTasks) return true
  if (taskRunningSubagentCount(task) > 0) return true
  if (
    tasks?.some((child) => child.delegation?.parentTaskId === task.id && child.status === 'running')
  )
    return true
  if ((task.watchCounts?.pipelines ?? 0) > 0) return true
  if ((task.watchCounts?.pullRequests ?? 0) > 0) return true
  if (task.threadWatches?.some((watch) => watch.status === 'watching' && !watch.paused)) return true
  return false
}

/**
 * Decide whether a mid-turn composer send should use `/api/tasks/mid-turn-answer` (an ephemeral
 * cached read-only prefix fork).
 *
 * - Explicit queuing (`mode === 'queue'`) never forks so queuing stays fast and reliable.
 * - On plain threads (no active subagents or pipeline/PR watchers), steering (`mode === 'steer'`)
 *   interrupts/steers the running agent directly so the user can keep interrupting while working.
 * - Only when steering a running thread that has active subagents or pipeline/PR watchers does it
 *   fork the thread mid-turn so background coordinators stay intact.
 */
export function shouldUseMidTurnFork(input: {
  userAgentThreadsSupported: boolean
  task: Pick<
    Task,
    'id' | 'status' | 'runPhase' | 'bot' | 'captain' | 'subagents' | 'watchCounts' | 'threadWatches'
  >
  tasks?: readonly Pick<Task, 'id' | 'status' | 'delegation'>[]
  hasRunningChildTasks?: boolean
  endpoint: '/api/tasks/message' | '/api/tasks/steer'
  mode: 'queue' | 'steer' | 'stage' | 'direct'
  hasTurnSettings?: boolean
  plan?: boolean
  attachmentCount: number
  text: string
}): boolean {
  const trimmed = input.text.trim()
  return (
    input.userAgentThreadsSupported &&
    input.task.status === 'running' &&
    input.task.runPhase !== 'finalizing' &&
    !input.task.bot &&
    !input.task.captain?.enabled &&
    input.endpoint === '/api/tasks/steer' &&
    input.mode === 'steer' &&
    !input.hasTurnSettings &&
    !input.plan &&
    input.attachmentCount === 0 &&
    trimmed.length > 0 &&
    !trimmed.startsWith('/') &&
    taskHasBackgroundCoordinators(input.task, input.tasks, input.hasRunningChildTasks)
  )
}
