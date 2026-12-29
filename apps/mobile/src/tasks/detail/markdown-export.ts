import {
  conversationActivityEvents,
  redactCredentialText,
  createConversationTimeline,
  toolPresentation,
  type ChatMessage,
  type Task,
  type TaskTurn,
} from '@dovo/protocol'
import { taskToolEvents, type ToolEvents } from '../conversation/state/tool-events'

export const ACTIVITY_PAGE_SIZE = 100
export const MAX_ACTIVITY_PAGES = 20

export type ExportableConversationTask = Pick<
  Task,
  'id' | 'title' | 'status' | 'messages' | 'turns' | 'archivedAt'
>

export type MarkdownExportOptions = {
  readonly title?: string
  readonly firstIndex: number
  readonly lastIndex: number
  readonly includeToolOutput: boolean
  readonly includeAttachmentNames: boolean
}

const INTERNAL_CONTROL_PATTERNS = [
  /^\s*<!--\s*dovo:internal\b/i,
  /^\s*<dovo-(?:control|internal|system)\b/i,
  /^\s*\[dovo:control\]/i,
]

/** Returns true when a message is an internal control or agent-lane record that must never be exported (#98). */
export function isExcludedFromMarkdownExport(message: ChatMessage): boolean {
  if (message.audience === 'agent' || Boolean(message.subagentResultId)) return true
  if (message.source?.kind === 'system') return true
  const trimmed = message.text.trim()
  if (INTERNAL_CONTROL_PATTERNS.some((pattern) => pattern.test(trimmed))) return true
  if (!trimmed && !message.attachments?.length) return true
  return false
}

/**
 * Merges messages and turns across multiple history pages in chronological order,
 * deduplicating by ID and omitting internal control / agent-lane messages (#98).
 */
export function collectExportableMessages(
  pages: readonly {
    readonly messages: readonly ChatMessage[]
    readonly turns?: readonly TaskTurn[]
  }[],
): { readonly messages: ChatMessage[]; readonly turns: TaskTurn[] } {
  const seenMessages = new Set<string>()
  const messages: ChatMessage[] = []
  const seenTurns = new Set<string>()
  const turns: TaskTurn[] = []

  for (const page of pages) {
    for (const message of page.messages) {
      if (seenMessages.has(message.id)) continue
      seenMessages.add(message.id)
      if (!isExcludedFromMarkdownExport(message)) {
        messages.push(message)
      }
    }
    for (const turn of page.turns ?? []) {
      if (seenTurns.has(turn.id)) continue
      seenTurns.add(turn.id)
      turns.push(turn)
    }
  }
  return { messages, turns }
}

/**
 * Paginates real `/api/activity` events for a task (`scope: taskId, kind: 'task-activity', includeDetails: true`),
 * deduplicating artifact union rows across pages and applying the archive boundary (#98).
 */
export async function readTaskActivityEvents(
  taskId: string,
  archivedAt: string | null | undefined,
  readPage: (offset: number, signal: AbortSignal) => Promise<ToolEvents>,
  signal: AbortSignal,
): Promise<ToolEvents> {
  const archiveBoundary = archivedAt ?? undefined
  const seen = new Set<string>()
  const merged: ToolEvents[number][] = []

  for (let page = 0; page < MAX_ACTIVITY_PAGES; page++) {
    if (signal.aborted) throw new Error('Activity loading was cancelled.')
    const offset = page * ACTIVITY_PAGE_SIZE
    const events = await readPage(offset, signal)
    if (signal.aborted) throw new Error('Activity loading was cancelled.')

    let nonArtifactCount = 0
    let added = 0
    let oldestNonArtifactTime: string | undefined

    for (const event of events) {
      if (event.scope !== taskId) continue
      const isArtifact = event.id.startsWith('artifact:')
      if (!isArtifact) {
        nonArtifactCount += 1
        if (!oldestNonArtifactTime || event.time < oldestNonArtifactTime) {
          oldestNonArtifactTime = event.time
        }
      }
      if (seen.has(event.id)) continue
      seen.add(event.id)
      merged.push(event)
      added += 1
    }

    if (nonArtifactCount < ACTIVITY_PAGE_SIZE || added === 0) break
    if (archiveBoundary && oldestNonArtifactTime && oldestNonArtifactTime <= archiveBoundary) break
  }

  return conversationActivityEvents(merged, archiveBoundary)
}

/** Computes a backtick fence strictly longer than any backtick run inside content so code blocks stay valid (#98). */
export function safeMarkdownFence(content: string): string {
  const matches = content.match(/`+/g)
  const longest = matches?.reduce((longest, match) => Math.max(longest, match.length), 0) ?? 0
  return '`'.repeat(Math.max(3, longest + 1))
}

function sanitizeExportText(text: string): string {
  // Remove inline internal control blocks while preserving visible text and Markdown code fences verbatim.
  return text
    .replace(/<!--\s*dovo:internal[\s\S]*?-->/gi, '')
    .replace(/<dovo-(?:private|internal|secret)>[\s\S]*?<\/dovo-(?:private|internal|secret)>/gi, '')
    .trim()
}

function formatToolBlock(
  title: string,
  detail: string | undefined,
  output: string,
  diff: string,
): string | null {
  if (!output && !diff) return null
  const label = detail && detail !== title ? `${title} (${detail})` : title
  const blocks: string[] = [`#### Tool: ${label}`]
  if (output) {
    const fence = safeMarkdownFence(output)
    blocks.push(`${fence}text\n${output}\n${fence}`)
  }
  if (diff && diff !== output) {
    const fence = safeMarkdownFence(diff)
    blocks.push(`${fence}diff\n${diff}\n${fence}`)
  }
  return blocks.join('\n\n')
}

/**
 * Renders an exact selected message range [firstIndex..lastIndex] as Markdown (#98).
 * Uses real task activity events (`taskToolEvents` + `createConversationTimeline` + `toolPresentation`)
 * to attach sanitized tool outputs and diffs to their owning assistant replies.
 */
export function renderMarkdownExportRange(
  task: ExportableConversationTask,
  activityEvents: ToolEvents,
  options: MarkdownExportOptions,
): string {
  const title = sanitizeExportText(options.title ?? task.title)
  const { messages: exportableMessages } = collectExportableMessages([
    { messages: task.messages, turns: task.turns },
  ])
  if (exportableMessages.length === 0) return redactCredentialText(`# ${title}\n`)

  const clampedFirst = Math.max(0, Math.min(exportableMessages.length - 1, options.firstIndex))
  const clampedLast = Math.max(0, Math.min(exportableMessages.length - 1, options.lastIndex))
  const start = Math.min(clampedFirst, clampedLast)
  const end = Math.max(clampedFirst, clampedLast)

  const toolsByMessage =
    options.includeToolOutput && activityEvents.length > 0
      ? createConversationTimeline()({
          messages: task.messages,
          turns: task.turns,
        }).index.activity(
          taskToolEvents(
            task,
            conversationActivityEvents(activityEvents, task.archivedAt ?? undefined),
          ),
        ).byMessage
      : undefined

  const sections: string[] = []
  for (const message of exportableMessages.slice(start, end + 1)) {
    const speaker = message.role === 'user' ? '**You**' : '**Agent**'
    const parts: string[] = [speaker]
    const body = sanitizeExportText(message.text)
    if (body) parts.push(body)

    if (options.includeAttachmentNames && message.attachments?.length) {
      const names = message.attachments.map((file) => file.name).join(', ')
      parts.push(`_Attached: ${names}_`)
    }

    if (options.includeToolOutput && message.role === 'assistant' && toolsByMessage) {
      const messageTools = toolsByMessage.get(message.id) ?? []
      const toolBlocks: string[] = []
      for (const tool of messageTools) {
        const presentation = toolPresentation(tool.payload, tool.summary, tool.inputPayload)
        if (presentation.kind === 'reasoning') continue
        const block = formatToolBlock(
          sanitizeExportText(presentation.title),
          presentation.detail ? sanitizeExportText(presentation.detail) : undefined,
          sanitizeExportText(presentation.output),
          sanitizeExportText(presentation.diff ?? ''),
        )
        if (block) toolBlocks.push(block)
      }
      if (toolBlocks.length > 0) {
        parts.push(toolBlocks.join('\n\n'))
      }
    }

    if (parts.length > 1) {
      sections.push(parts.join('\n\n'))
    }
  }

  return redactCredentialText([`# ${title}`, ...sections].join('\n\n---\n\n') + '\n')
}

/** Copies the rendered Markdown only when the user confirms; cancelling leaves the clipboard untouched (#98). */
export async function completeMarkdownExport(
  markdown: string,
  options: {
    readonly confirmed: boolean
    readonly writeClipboard: (text: string) => Promise<void> | void
  },
): Promise<'copied' | 'cancelled'> {
  if (!options.confirmed) return 'cancelled'
  await options.writeClipboard(markdown)
  return 'copied'
}
