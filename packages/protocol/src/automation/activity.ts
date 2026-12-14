import { mutableStruct, mutableArray } from '../shared/schema.js'
import { Schema } from 'effect'
import { toolPresentation } from '../conversation/presentation/tool-presentation.js'
import { mcpAppReferences } from '../conversation/mcp-apps.js'
import { toolImages, toolImageReferences } from '../conversation/tool-images.js'
import { artifactReferences } from '../conversation/artifacts.js'
import { claudeToolStatus } from '../conversation/claude-tools.js'
/** Low-level CLI and raw provider diagnostics expire independently of activity history. */
export const DIAGNOSTIC_RETENTION_DAYS = 7
export const activityEventSchema = mutableStruct({
  id: Schema.String,
  time: Schema.String,
  kind: Schema.String,
  scope: Schema.String,
  summary: Schema.String,
  payload: Schema.String,
})
export const activitySchema = mutableStruct({ events: mutableArray(activityEventSchema) })
const toolPayload = mutableStruct({
  turnId: Schema.String,
  messageId: Schema.optional(Schema.String),
  toolId: Schema.String,
  terminalCommand: Schema.optional(Schema.Boolean),
  terminalWrapper: Schema.optional(Schema.Boolean),
  status: Schema.String,
  textOffset: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isFinite()),
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
})
const emptyRecord: Record<string, unknown> = {}
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : emptyRecord
function recordBlocks(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  for (let i = 0; i < value.length; i++) {
    const item = value[i]
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return []
  }
  return value as Record<string, unknown>[]
}
function parseToolPayload(value: unknown): Schema.Schema.Type<typeof toolPayload> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const v = value as Record<string, unknown>
  if (typeof v.turnId !== 'string' || typeof v.toolId !== 'string' || typeof v.status !== 'string')
    return undefined
  if (v.messageId !== undefined && typeof v.messageId !== 'string') return undefined
  if (v.terminalCommand !== undefined && typeof v.terminalCommand !== 'boolean') return undefined
  if (v.terminalWrapper !== undefined && typeof v.terminalWrapper !== 'boolean') return undefined
  if (
    v.textOffset !== undefined &&
    (typeof v.textOffset !== 'number' || !Number.isInteger(v.textOffset) || v.textOffset < 0)
  )
    return undefined
  const result: Schema.Schema.Type<typeof toolPayload> = {
    turnId: v.turnId,
    toolId: v.toolId,
    status: v.status,
  }
  if (v.messageId !== undefined) result.messageId = v.messageId
  if (v.terminalCommand !== undefined) result.terminalCommand = v.terminalCommand
  if (v.terminalWrapper !== undefined) result.terminalWrapper = v.terminalWrapper
  if (v.textOffset !== undefined) result.textOffset = v.textOffset
  return result
}
const PENDING_STATUSES = new Set(['started', 'running', 'in_progress', 'pending', 'inProgress'])
const pending = (status: string) => PENDING_STATUSES.has(status)
type Event = Schema.Schema.Type<typeof activitySchema>['events'][number]
function sameActivityEvent(event: Event, other: Event) {
  return (
    event === other ||
    (event.id === other.id &&
      event.time === other.time &&
      event.kind === other.kind &&
      event.scope === other.scope &&
      event.summary === other.summary &&
      event.payload === other.payload)
  )
}

/** Preserve references on unchanged polls without ignoring same-ID tool updates. */
export function retainActivityEvents(previous: Event[], next: Event[]): Event[] {
  if (previous === next) return previous
  if (previous.length !== next.length) return next
  return previous.every((event, index) => sameActivityEvent(event, next[index]!)) ? previous : next
}

export function conversationActivityEvents(events: Event[], archivedAt: string | undefined) {
  return archivedAt ? events.filter((event) => event.time > archivedAt) : events
}

type Tool = Event & {
  startedAt?: string
  status: string
  toolId?: string
  sourceEventId?: string
  turnId?: string
  messageId?: string
  inputPayload?: string
  inputEventId?: string
  textOffset?: number
}

// Claude can send several calls in one message and return their results individually.
function splitCalls(event: Event, payload?: unknown): (Event & { sourceEventId?: string })[] {
  if (payload === undefined)
    try {
      payload = JSON.parse(event.payload)
    } catch {
      return [event]
    }
  const envelope = object(payload)
  const data = object(envelope.event)
  const message = object(data.message)
  const blocks = recordBlocks(message.content)
  if (!blocks.length) return [event]
  const calls = blocks.filter((block) => claudeToolStatus(block) !== undefined)
  if (!calls.length) return [event]
  return calls.map((block) => {
    const id = claudeToolStatus(block) === 'running' ? block.id : block.tool_use_id
    if (typeof id !== 'string' || !id) return event
    return {
      ...event,
      id: `${event.id}:${id}`,
      sourceEventId: event.id,
      summary: typeof block.name === 'string' ? block.name : 'Tool result',
      payload: JSON.stringify({
        ...envelope,
        toolId: id,
        status: claudeToolStatus(block),
        event: {
          ...data,
          message: {
            ...message,
            content: [block],
          },
        },
      }),
    }
  })
}
export function recentTools(events: Event[]): Tool[] {
  type ParsedTool = {
    key: string
    event: Tool
    timeMs: number
    isPending: number
    terminalCommand: boolean
  }
  const parsed: ParsedTool[] = []
  for (let i = 0; i < events.length; i++) {
    const raw = events[i]!
    let rawPayload: unknown
    try {
      rawPayload = JSON.parse(raw.payload)
    } catch {
      rawPayload = undefined
    }
    const split = rawPayload === undefined ? [raw] : splitCalls(raw, rawPayload)
    for (let j = 0; j < split.length; j++) {
      const event = split[j]!
      let payload: unknown
      if (event === raw) {
        payload = rawPayload ?? {}
      } else {
        try {
          payload = JSON.parse(event.payload)
        } catch {
          payload = {}
        }
      }
      const tool = parseToolPayload(payload)
      const status = tool ? tool.status : 'recorded'
      parsed.push({
        key:
          tool && tool.toolId ? JSON.stringify([event.scope, tool.turnId, tool.toolId]) : event.id,
        timeMs: Date.parse(event.time) || 0,
        isPending: pending(status) ? 1 : 0,
        terminalCommand: object(payload).terminalCommand === true,
        event: {
          ...event,
          status,
          toolId: tool ? tool.toolId : undefined,
          turnId: tool ? tool.turnId : undefined,
          messageId: tool ? tool.messageId : undefined,
          textOffset: tool ? tool.textOffset : undefined,
        },
      })
    }
  }
  parsed.sort((a, b) => b.timeMs - a.timeMs || a.isPending - b.isPending)
  const tools = new Map<string, { tool: Tool; terminalCommand: boolean }>()
  for (let i = 0; i < parsed.length; i++) {
    const { key, event, isPending, terminalCommand } = parsed[i]!
    const entry = tools.get(key)
    if (!entry) {
      tools.set(key, {
        tool: { ...event, startedAt: event.time },
        terminalCommand,
      })
    } else {
      const previous = entry.tool
      const summary =
        (previous.summary === 'Tool result' || previous.summary === 'Tool update') &&
        event.summary !== 'Tool result' &&
        event.summary !== 'Tool update'
          ? event.summary
          : previous.summary
      const startedAt =
        event.time < (previous.startedAt ?? previous.time)
          ? event.time
          : (previous.startedAt ?? previous.time)
      entry.tool = {
        ...previous,
        startedAt,
        summary,
        inputPayload: isPending ? event.payload : previous.inputPayload,
        inputEventId: isPending ? (event.sourceEventId ?? event.id) : previous.inputEventId,
        textOffset: isPending ? (event.textOffset ?? previous.textOffset) : previous.textOffset,
        messageId: isPending ? (event.messageId ?? previous.messageId) : previous.messageId,
      }
    }
  }
  const result: Tool[] = []
  let commands: Set<string> | undefined
  for (const { tool, terminalCommand } of tools.values()) {
    result.push(tool)
    if (terminalCommand) {
      commands ??= new Set()
      commands.add(commandKey(tool))
    }
  }
  if (!commands) return result
  // The runtime records the actual command even when a harness wraps the MCP call in JS.
  // Keep that command card instead of a second card for the direct transport invocation.
  return result.filter((tool) => !commands.has(terminalWrapperKey(tool) ?? ''))
}

function commandKey(tool: Tool) {
  return JSON.stringify([
    tool.scope,
    tool.turnId ?? '',
    toolPresentation(tool.payload, tool.summary, tool.inputPayload).input,
  ])
}

function isTerminalWrapperEnvelope(envelope: Record<string, unknown>, summary: string) {
  if (envelope.terminalCommand === true) return false
  if (envelope.terminalWrapper === true) return true
  const event = object(envelope.event)
  const item = object(event.item)
  const blocks = recordBlocks(object(event.message).content)
  const update = object(event.update)
  const names = [
    summary,
    item.tool,
    object(object(event.properties).part).tool,
    update.name,
    update.title,
    ...blocks.map((block) => block.name),
  ]
  return names.some(
    (name) =>
      typeof name === 'string' &&
      /^(?:default_api:)?(?:mcp__dovo_task__|mcp_dovo_task_|mcp[:/]\s*dovo_task\s*[:/]\s*|@?dovo_task(?:___|__|_|(?:\s*[./:·-]\s*)))?terminal_run(?:\s*\(\s*(?:mcp|dovo_task(?:\s+mcp\s+server)?)\s*\))?$/i.test(
        name.trim(),
      ),
  )
}

/** A direct terminal_run wrapper can share its recorded command's card. */
export function terminalWrapperKey(tool: Tool): string | undefined {
  if (['failed', 'error', 'cancelled', 'interrupted'].includes(tool.status)) return
  for (const payload of [tool.payload, tool.inputPayload]) {
    if (!payload) continue
    let envelope: Record<string, unknown>
    try {
      envelope = object(JSON.parse(payload))
    } catch {
      continue
    }
    if (isTerminalWrapperEnvelope(envelope, tool.summary)) return commandKey(tool)
  }
}

/** Compact thread activity retains identity, status, commands and app references, never raw provider data. */
export function compactActivityEvents(events: Event[]): Event[] {
  return events.flatMap((event) => {
    if (!['tool', 'reasoning', 'task-activity'].includes(event.kind)) return [event]
    let original: unknown
    try {
      original = JSON.parse(event.payload)
    } catch {
      original = undefined
    }
    const originalImages = toolImages(original)
    return splitCalls(event, original).map((call) => {
      const metadata: unknown = call === event ? original : JSON.parse(call.payload)
      const fields = parseToolPayload(metadata)
      const terminalWrapper = isTerminalWrapperEnvelope(object(metadata), call.summary)
      const presentation = toolPresentation(call.payload, call.summary, undefined, metadata)
      const apps = mcpAppReferences(metadata)
      const artifacts = artifactReferences(metadata)
      const images = toolImageReferences(metadata, event.id)
      if (!images.length)
        for (const image of call === event ? originalImages : toolImages(metadata)) {
          const index = originalImages.findIndex((original) => original.uri === image.uri)
          if (index >= 0) images.push({ eventId: event.id, index, mime: image.mime })
        }
      return {
        ...call,
        payload: JSON.stringify({
          ...fields,
          ...(terminalWrapper ? { terminalWrapper: true } : {}),
          presentation: {
            ...presentation,
            input: presentation.kind === 'command' ? presentation.input : '',
            output:
              call.kind === 'reasoning' &&
              fields?.toolId.startsWith('reasoning:') &&
              presentation.kind === 'reasoning'
                ? presentation.output
                : '',
            // Compact search keeps its pattern in `detail`; otherwise mark that context
            // still has to be derived from the retained raw args.
            ...(presentation.kind === 'search' && !presentation.detail ? { contextAt: 1 } : {}),
          },
          ...(apps.length ? { mcpApps: apps } : {}),
          ...(artifacts.length ? { artifacts } : {}),
          ...(images.length ? { toolImages: images } : {}),
        }),
      }
    })
  })
}

/** Owned by one subscribed scope; discarded events release their raw payloads immediately. */
export function createActivityCompactor() {
  let retained = new Map<string, { source: Event; events: Event[] }>()
  return (events: Event[]): Event[] => {
    const next = new Map<string, { source: Event; events: Event[] }>()
    const compact = events.flatMap((event) => {
      const old = retained.get(event.id)
      const entry =
        old && sameActivityEvent(old.source, event)
          ? old
          : { source: event, events: compactActivityEvents([event]) }
      next.set(event.id, entry)
      return entry.events
    })
    retained = next
    return compact
  }
}

/** Reuse unchanged tool records across text streaming and incremental activity updates. */
export function createRecentTools() {
  let input: Event[] | undefined
  let previous: Tool[] = []
  return (events: Event[]): Tool[] => {
    if (input === events) return previous
    input = events
    const retained = new Map(
      previous.map((tool) => [JSON.stringify([tool.scope, tool.turnId, tool.id]), tool]),
    )
    const next = recentTools(events).map((tool) => {
      const old = retained.get(JSON.stringify([tool.scope, tool.turnId, tool.id]))
      return old &&
        old.time === tool.time &&
        old.kind === tool.kind &&
        old.summary === tool.summary &&
        old.payload === tool.payload &&
        old.startedAt === tool.startedAt &&
        old.status === tool.status &&
        old.inputPayload === tool.inputPayload &&
        old.inputEventId === tool.inputEventId &&
        old.textOffset === tool.textOffset &&
        old.messageId === tool.messageId
        ? old
        : tool
    })
    if (next.length !== previous.length || next.some((tool, index) => tool !== previous[index]))
      previous = next
    return previous
  }
}
