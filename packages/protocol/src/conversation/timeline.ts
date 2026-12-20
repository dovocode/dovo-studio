import type { AcpInstallation } from '../auth/acp-registry.js'
import type { Agent, Task, TaskTurn } from '../workspace.js'
import type { recentTools } from '../automation/activity.js'
import { acpHarnessName } from '../tasks/acp-harness.js'
import { artifactReferences } from './artifacts.js'
import { hasToolImages } from './tool-images.js'
import { toolPresentation } from './presentation/tool-presentation.js'

type Conversation = Pick<Task, 'messages' | 'turns'>
type Tool = ReturnType<typeof recentTools>[number]
type Compaction = NonNullable<Task['compactions']>[number]

/** Explicit ownership survives steering. Timestamps recover older stored executions. */
export function conversationMessageTurns(task: Conversation) {
  const result = new Map<string, TaskTurn>()
  if (!task.turns?.length) return result
  const byId = new Map(task.turns.map((turn) => [turn.id, turn]))
  const positions = new Map(task.messages.map((message, index) => [message.id, index]))
  // Range minima locate the rightmost invalid or older timestamp that stops a legacy scan.
  const size = 2 ** Math.ceil(Math.log2(Math.max(1, task.messages.length)))
  const minimum = new Float64Array(size * 2).fill(Infinity)
  for (let index = 0; index < task.messages.length; index++) {
    const time = Date.parse(task.messages[index]!.createdAt ?? '')
    minimum[size + index] = Number.isFinite(time) ? time : -Infinity
  }
  for (let index = size - 1; index > 0; index--)
    minimum[index] = Math.min(minimum[index * 2]!, minimum[index * 2 + 1]!)
  // Skip positions already visited: earlier turns retain timestamp ownership, while explicit IDs override later.
  const previous = Array.from({ length: task.messages.length + 1 }, (_, index) => index)
  const findPrevious = (position: number) => {
    let root = position
    while (previous[root] !== root) root = previous[root]!
    while (previous[position] !== root) {
      const next = previous[position]!
      previous[position] = root
      position = next
    }
    return root
  }
  const boundary = (end: number, start: number) => {
    const search = (node: number, left: number, right: number): number => {
      if (left >= end || minimum[node]! >= start) return -1
      if (right - left === 1) return left
      const middle = (left + right) / 2
      const later = search(node * 2 + 1, middle, right)
      return later === -1 ? search(node * 2, left, middle) : later
    }
    return search(1, 0, size)
  }
  for (const turn of task.turns ?? []) {
    const end = positions.get(turn.assistantId)
    if (end === undefined) continue
    result.set(turn.assistantId, turn)
    const start = Date.parse(turn.startedAt)
    if (!Number.isFinite(start)) continue
    const stop = boundary(end, start)
    for (let position = findPrevious(end); position > stop + 1; position = findPrevious(position)) {
      const index = position - 1
      const message = task.messages[index]!
      if (!message.turnId && !result.has(message.id)) result.set(message.id, turn)
      previous[position] = findPrevious(position - 1)
    }
  }
  for (const message of task.messages) {
    const turn = message.turnId ? byId.get(message.turnId) : undefined
    if (turn) result.set(message.id, turn)
  }
  return result
}

export type ConversationTurn = {
  id: string
  messages: Task['messages']
  status: TaskTurn['status'] | 'waiting'
  turn?: TaskTurn
}

/** A request owns resumed executions and steering inputs until the next request. */
export function conversationTurns(task: Conversation): ConversationTurn[] {
  return groupConversationTurns(task, conversationMessageTurns(task))
}

export type HarnessHandoffMarker = {
  provider: TaskTurn['provider']
  label?: string
  previousProvider?: TaskTurn['provider']
  previousLabel?: string
}

export type HarnessHandoffContext = {
  agents?: readonly Agent[]
  acpInstallations?: readonly AcpInstallation[]
}

const noHandoffs: {
  before: ReadonlyMap<string, HarnessHandoffMarker>
  latest?: HarnessHandoffMarker
} = { before: new Map() }

function resolveAcpHandoffLabel(
  provider: TaskTurn['provider'] | undefined,
  storedLabel: string | undefined,
  agentId: string | undefined,
  task: Partial<Pick<Task, 'harness' | 'agentId'>>,
  allowTaskFallback: boolean,
  context?: HarnessHandoffContext,
): string | undefined {
  if (provider !== 'acp') return undefined
  const installations = context?.acpInstallations ?? []
  if (storedLabel) {
    return installations.find((entry) => entry.id === storedLabel)?.name ?? storedLabel
  }
  const agents = context?.agents ?? []
  const byId = (id: string | undefined) => {
    if (!id) return undefined
    const matched = agents.find((entry) => entry.id === id)
    if (matched?.provider === 'acp') return acpHarnessName(matched, installations)
    return acpHarnessName({ id, provider: 'acp' }, installations)
  }
  const fromTurnAgent = byId(agentId)
  if (fromTurnAgent) return fromTurnAgent
  if (!allowTaskFallback) return undefined
  if (task.harness?.provider === 'acp') {
    const fromTaskHarness = acpHarnessName(task.harness, installations)
    if (fromTaskHarness) return fromTaskHarness
  }
  return byId(task.agentId)
}

function handoffMarker(
  provider: TaskTurn['provider'],
  label: string | undefined,
  previousProvider: TaskTurn['provider'] | undefined,
  previousLabel: string | undefined,
): HarnessHandoffMarker {
  return {
    provider,
    ...(label ? { label } : {}),
    previousProvider,
    ...(previousLabel ? { previousLabel } : {}),
  }
}

/** Place the saved handoff at its receipt time. Older turns show observed provider changes. */
export function conversationHarnessHandoffs(
  task: Conversation & Pick<Task, 'harnessHandoff'> & Partial<Pick<Task, 'harness' | 'agentId'>>,
  hasEarlier: boolean,
  groups?: readonly ConversationTurn[],
  context?: HarnessHandoffContext,
): typeof noHandoffs {
  const receipt = task.harnessHandoff
  const receiptTime = Date.parse(receipt?.createdAt ?? '')
  const firstTurn = task.turns?.[0]
  if (
    !receipt &&
    !task.turns?.some(
      (turn) =>
        turn.provider !== firstTurn?.provider ||
        (turn.provider === 'acp' &&
          (turn.harnessLabel !== firstTurn?.harnessLabel || turn.agentId !== firstTurn?.agentId)),
    )
  )
    return noHandoffs

  const before = new Map<string, HarnessHandoffMarker>()
  let previous: TaskTurn['provider'] | undefined
  let previousLabel: string | undefined
  let pending = !!receipt && Number.isFinite(receiptTime)
  const turns = groups ?? conversationTurns(task)
  // Older threads created before harnessLabel was persisted only retain the active ACP harness on the task.
  let tailStart = turns.length
  const latestProvider = [...turns].reverse().find((group) => group.turn)?.turn?.provider
  if (latestProvider) {
    for (let index = turns.length - 1; index >= 0; index--) {
      const provider = turns[index]?.turn?.provider
      if (provider && provider !== latestProvider) break
      tailStart = index
    }
  }
  const receiptLabel = receipt
    ? resolveAcpHandoffLabel(receipt.provider, receipt.harnessLabel, undefined, task, true, context)
    : undefined
  for (let index = 0; index < turns.length; index++) {
    const group = turns[index]!
    const message = group.messages[0]
    if (!message) continue
    const provider = group.turn?.provider
    const label = resolveAcpHandoffLabel(
      provider,
      group.turn?.harnessLabel,
      group.turn?.agentId,
      task,
      index >= tailStart,
      context,
    )
    const time = Date.parse(message.createdAt ?? '')
    const turnTime = Date.parse(group.turn?.startedAt ?? '')
    if (
      receipt &&
      pending &&
      (time >= receiptTime || (provider === receipt.provider && turnTime >= receiptTime))
    ) {
      // The receipt may be in an older page. Its first known boundary needs no duplicate divider.
      if (!hasEarlier || group !== turns[0])
        before.set(
          message.id,
          handoffMarker(receipt.provider, receiptLabel ?? label, previous, previousLabel),
        )
      pending = false
    } else if (
      previous &&
      provider &&
      (previous !== provider || (previousLabel !== label && (previousLabel || label)))
    ) {
      before.set(message.id, handoffMarker(provider, label, previous, previousLabel))
    }
    if (provider) {
      previous = provider
      previousLabel = label
    }
  }
  if (receipt && pending && (!hasEarlier || turns.length))
    return {
      before,
      latest: handoffMarker(receipt.provider, receiptLabel, previous, previousLabel),
    }
  return before.size ? { before } : noHandoffs
}

function groupConversationTurns(
  task: Conversation,
  owners: Map<string, TaskTurn>,
): ConversationTurn[] {
  const runs = new Map<string, string>()
  let nextRun: string | undefined
  for (const message of [...task.messages].reverse()) {
    if (message.forkedMidTurn) {
      // Mid-turn forked Q&A is its own logical exchange; do not let a later Agent run absorb it.
      nextRun = undefined
      continue
    }
    const turn = owners.get(message.id)
    if (turn) nextRun = turn.runId ?? turn.id
    if (message.role === 'user') {
      if (nextRun) runs.set(message.id, nextRun)
      nextRun = undefined
    }
  }
  const groups: ConversationTurn[] = []
  let currentRun: string | undefined
  for (const message of task.messages) {
    const owner = owners.get(message.id)
    const run = message.forkedMidTurn
      ? undefined
      : message.role === 'user'
        ? runs.get(message.id)
        : owner?.runId
    const previousGroup = groups[groups.length - 1]
    const crossesForkBoundary =
      Boolean(previousGroup) &&
      ((message.role === 'assistant' &&
        !message.forkedMidTurn &&
        previousGroup!.messages.some((item) => item.forkedMidTurn)) ||
        (message.role === 'user' && message.forkedMidTurn))
    if (
      !groups.length ||
      crossesForkBoundary ||
      (message.role === 'user' && (!run || run !== currentRun)) ||
      (message.role === 'assistant' && run && currentRun && run !== currentRun)
    ) {
      currentRun = run
      groups.push({ id: message.id, messages: [], status: 'waiting' })
    }
    if (run) currentRun = run
    const group = groups[groups.length - 1]!
    group.messages.push(message)
    const turn = owners.get(message.id)
    if (turn) {
      group.status = turn.status
      group.turn =
        group.turn && group.turn.startedAt < turn.startedAt
          ? { ...turn, startedAt: group.turn.startedAt }
          : turn
    } else if (!group.turn && message.role === 'assistant' && message.text.trim())
      group.status = 'completed'
  }
  return groups
}

export const conversationTurnLabel = (status: ConversationTurn['status']) =>
  ({
    waiting: 'Awaiting response',
    running: 'Working',
    completed: 'Completed',
    failed: 'Failed',
    cancelled: 'Stopped',
  })[status]

/** Shared presentation metadata lets native virtualized cells fold one logical response. */
export function conversationPresentation(task: Conversation) {
  const owners = conversationMessageTurns(task)
  return messagePresentation(groupConversationTurns(task, owners), owners)
}

function messagePresentation(groups: readonly ConversationTurn[], owners: Map<string, TaskTurn>) {
  const result = new Map<
    string,
    {
      groupId: string
      status: ConversationTurn['status']
      header: boolean
      final: boolean
      footer: boolean
      turn?: TaskTurn
      groupTurn?: TaskTurn
    }
  >()
  for (const group of groups) {
    const assistants = group.messages.filter((message) => message.role === 'assistant')
    const final = assistants.at(-1)
    for (const message of group.messages)
      result.set(message.id, {
        groupId: group.id,
        status: group.status,
        header: assistants[0]?.id === message.id,
        final: final?.id === message.id,
        footer: assistants.at(-1)?.id === message.id,
        turn: owners.get(message.id),
        groupTurn: group.turn,
      })
  }
  return result
}

/** Old events use their start time; new events name their original assistant message. */
export function conversationToolsByMessage(
  task: Conversation,
  tools: Tool[],
  owners = conversationMessageTurns(task),
) {
  const byTurn = new Map<string, Conversation['messages']>()
  if (tools.some((tool) => tool.messageId === undefined && tool.turnId)) {
    // Modern records already name the message. Only older records need timestamp candidates.
    for (const message of task.messages) {
      if (message.role !== 'assistant') continue
      const turn = owners.get(message.id)
      if (!turn) continue
      const messages = byTurn.get(turn.id) ?? []
      messages.push(message)
      byTurn.set(turn.id, messages)
    }
  }
  const result = new Map<string, Tool[]>()
  for (const tool of [...tools].reverse()) {
    const candidates = tool.turnId ? byTurn.get(tool.turnId) : undefined
    const messageId =
      tool.messageId ??
      candidates
        ?.slice()
        .reverse()
        .find(
          (message) => !!message.createdAt && message.createdAt <= (tool.startedAt ?? tool.time),
        )?.id ??
      candidates?.at(-1)?.id
    if (!messageId) continue
    const group = result.get(messageId) ?? []
    group.push(tool)
    result.set(messageId, group)
  }
  return result
}

/** Rich results and reasoning belong only to their producing message, including when history is not loaded yet. */
export function unassignedConversationTools(
  task: Conversation,
  tools: Tool[],
  byMessage = conversationToolsByMessage(task, tools),
) {
  if (!tools.length) return tools
  const assigned = new Set(task.messages.flatMap((message) => byMessage.get(message.id) ?? []))
  return tools.filter(
    (tool) =>
      !assigned.has(tool) &&
      !artifactReferences(tool.payload).length &&
      !hasToolImages(tool.payload) &&
      tool.kind !== 'reasoning' &&
      toolPresentation(tool.payload, tool.summary, tool.inputPayload).kind !== 'reasoning',
  )
}

function indexConversation(
  task: Conversation,
  groups: ConversationTurn[],
  owners: Map<string, TaskTurn>,
) {
  let presentation: ReturnType<typeof messagePresentation> | undefined
  let previousTools: Tool[] | undefined
  let previousActivity:
    | {
        byMessage: Map<string, Tool[]>
        byTurn: Map<string, Tool[]>
        unassigned: Tool[]
      }
    | undefined
  return {
    owners,
    orderedTurns: task.turns,
    presentation: () => (presentation ??= messagePresentation(groups, owners)),
    activity(tools: Tool[]) {
      if (tools === previousTools && previousActivity) return previousActivity
      const byMessage = conversationToolsByMessage(task, tools, owners)
      const byTurn = new Map<string, Tool[]>()
      for (const tool of tools) {
        if (!tool.turnId) continue
        const group = byTurn.get(tool.turnId) ?? []
        group.push(tool)
        byTurn.set(tool.turnId, group)
      }
      const activity = {
        byMessage,
        byTurn,
        unassigned: unassignedConversationTools(task, tools, byMessage),
      }
      previousTools = tools
      previousActivity = activity
      return activity
    },
  }
}

type ConversationTimeline = {
  groups: ConversationTurn[]
  index: ReturnType<typeof indexConversation>
}

/** Reuse turn ownership and activity placement when only the last message's content changes. */
export function createConversationTimeline() {
  let previous: Conversation | undefined
  let timeline: ConversationTimeline | undefined
  return ({ messages, turns }: Conversation): ConversationTimeline => {
    const previousTurns = previous?.turns
    const sameTurns =
      previousTurns === turns ||
      (previousTurns?.length === turns?.length &&
        previousTurns?.every((turn, index) => turn === turns?.[index]))
    if (previous?.messages === messages && sameTurns && timeline) return timeline
    const beforeMessages = previous?.messages
    const before = beforeMessages?.at(-1)
    const after = messages.at(-1)
    if (
      timeline &&
      sameTurns &&
      beforeMessages?.length === messages.length &&
      before &&
      after &&
      before.role === 'assistant' &&
      after.role === before.role &&
      after.id === before.id &&
      after.createdAt === before.createdAt &&
      after.turnId === before.turnId &&
      (timeline.index.owners.has(after.id) || !!after.text.trim() === !!before.text.trim()) &&
      beforeMessages.every(
        (message, index) => index === messages.length - 1 || message === messages[index],
      )
    ) {
      const groups = timeline.groups.slice()
      const last = groups.length - 1
      const group = groups[last]!
      groups[last] = { ...group, messages: [...group.messages.slice(0, -1), after] }
      timeline = { groups, index: timeline.index }
    } else {
      const task = { messages, turns }
      const owners = conversationMessageTurns(task)
      const groups = groupConversationTurns(task, owners)
      timeline = { groups, index: indexConversation(task, groups, owners) }
    }
    previous = { messages, turns }
    return timeline
  }
}

export type ThreadBlock =
  | { kind: 'activity'; key: string; offset: number; tools: Tool[] }
  | { kind: 'compaction'; offset: number; event: Compaction }
  | { kind: 'text'; offset: number; text: string }

/** Tools attach to provider message boundaries, never arbitrary streaming character offsets. */
export function threadTimeline(
  text: string,
  tools: Tool[],
  compactions: Compaction[] = [],
  textBreaks: readonly number[] = [],
): ThreadBlock[] {
  const boundaries = [
    ...new Set(
      [0, ...textBreaks, text.length].map((offset) => Math.min(text.length, Math.max(0, offset))),
    ),
  ].sort((a, b) => a - b)
  const boundary = (raw: number) => {
    let low = 0,
      high = boundaries.length
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2)
      if (boundaries[middle]! >= raw) high = middle
      else low = middle + 1
    }
    return boundaries[low] ?? text.length
  }
  const precedingBoundary = (raw: number) => {
    let low = 0,
      high = boundaries.length
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2)
      if (boundaries[middle]! <= raw) low = middle + 1
      else high = middle
    }
    return boundaries[Math.max(0, low - 1)] ?? 0
  }
  const at = new Map<
    number,
    Array<{ kind: 'tool'; tool: Tool } | { kind: 'compaction'; event: Compaction }>
  >()
  for (const tool of tools) {
    const raw = Math.max(0, tool.textOffset ?? text.length)
    const offset =
      tool.kind === 'reasoning' && tool.textOffset !== undefined && raw < text.length
        ? precedingBoundary(raw)
        : boundary(raw)
    const entries = at.get(offset) ?? []
    entries.push({ kind: 'tool', tool })
    at.set(offset, entries)
  }
  for (const event of compactions) {
    const offset = boundary(Math.max(0, event.textOffset ?? text.length))
    const entries = at.get(offset) ?? []
    entries.push({ kind: 'compaction', event })
    at.set(offset, entries)
  }
  const blocks: ThreadBlock[] = []
  let cursor = 0
  for (const offset of boundaries) {
    if (offset > cursor)
      blocks.push({ kind: 'text', offset: cursor, text: text.slice(cursor, offset) })
    const entries = (at.get(offset) ?? []).sort((left, right) => {
      const time = (entry: typeof left) =>
        entry.kind === 'tool' ? (entry.tool.startedAt ?? entry.tool.time) : entry.event.at
      return time(left).localeCompare(time(right))
    })
    let current: Tool[] = []
    let segment = 'start'
    let sequence = 0
    const flush = () => {
      if (current.length)
        blocks.push({
          kind: 'activity',
          key: `activity:${Math.min(...current.map((tool) => tool.textOffset ?? offset))}:${segment}:${sequence++}`,
          offset,
          tools: current,
        })
      current = []
    }
    for (const entry of entries) {
      if (entry.kind === 'tool') {
        if (current.length && current[0]?.turnId !== entry.tool.turnId) flush()
        current.push(entry.tool)
      } else {
        flush()
        blocks.push({ kind: 'compaction', offset, event: entry.event })
        segment = entry.event.at
      }
    }
    flush()
    cursor = offset
  }
  return blocks
}

export function finalReplyIndex(blocks: ThreadBlock[], running: boolean) {
  return running
    ? -1
    : blocks.reduce((last, block, index) => (block.kind === 'text' ? index : last), -1)
}
