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
    directive: Schema.optional(Schema.String),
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
    'id' | 'status' | 'runPhase' | 'bot' | 'subagents' | 'watchCounts' | 'threadWatches'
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
