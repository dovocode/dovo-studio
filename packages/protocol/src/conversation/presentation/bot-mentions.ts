import { threadReferenceLink } from './studio-links.js'
import type { Agent, Task } from '../../workspace.js'
import {
  acpHarnessName,
  harnessIconProvider,
  type HarnessBrandTarget,
} from '../../tasks/acp-harness.js'
import { compareBotActivity } from '../../tasks/bot-activity.js'
import { studioReference } from '../../runtime/studio-reference.js'
import { insertPrompt } from './resource-mentions.js'
import { messageReferences } from './composer-references.js'
import { parseStudioReference } from '../../runtime/studio-reference.js'
import type { RuntimeIcon } from '../../runtime/connection/runtime-icon.js'

export type BotMention = {
  kind?: 'thread'
  reference: string
  name: string
  detail: string
  avatar?: string
}

export type RuntimeMentionSource = {
  runtimeId: string
  name: string
  host?: string
  runtimeIcon?: RuntimeIcon
  active?: boolean
  connected?: boolean
  error?: string | null
}

export type RuntimeMention = {
  kind: 'runtime'
  reference: string
  runtimeId: string
  name: string
  detail: string
  runtimeIcon?: RuntimeIcon
  muted?: boolean
}

/** Public Bot identity only. Sending a mention saves a child copy without dispatching work. */
export function botMentionSuggestions(
  sources: readonly { runtimeId: string; name: string; tasks: readonly Task[] }[],
  query: string,
): BotMention[] {
  const needle = query.toLowerCase()
  return sources
    .flatMap((source) =>
      source.tasks
        .filter(
          (task) =>
            task.bot &&
            !task.archivedAt &&
            !task.archived &&
            !task.replica &&
            !task.delegation &&
            `${task.title} ${task.bot.role} ${source.name}`.toLowerCase().includes(needle),
        )
        .map((task) => ({ task, source })),
    )
    .sort(
      (a, b) =>
        compareBotActivity(a.task, b.task) || a.source.runtimeId.localeCompare(b.source.runtimeId),
    )
    .slice(0, 8)
    .map(({ task, source }) => ({
      reference: studioReference(source.runtimeId, 'thread', task.id),
      name: task.title,
      detail: `Bot · ${source.name}${task.bot?.state === 'paused' ? ' · Paused' : ''}`,
      avatar: task.bot?.avatar,
    }))
}

export function agentMentionSuggestions(
  runtimeId: string,
  repositoryId: string | undefined,
  agents: readonly (Pick<Agent, 'id' | 'name'> & HarnessBrandTarget)[],
  query: string,
) {
  const needle = query.toLowerCase()
  return agents
    .filter((agent) => agent.name.toLowerCase().includes(needle))
    .slice(0, 8)
    .map((agent) => {
      const iconProvider = harnessIconProvider(agent)
      return {
        kind: 'agent' as const,
        reference: `agent:${[runtimeId, repositoryId ?? '', agent.id].map(encodeURIComponent).join('/')}`,
        name: agent.name,
        provider: agent.provider,
        ...(iconProvider !== agent.provider ? { iconProvider } : {}),
        detail: `Agent · ${acpHarnessName(agent) ?? agent.provider}`,
      }
    })
}

export function insertBotMention(
  text: string,
  start: number,
  caret: number,
  bot: Pick<BotMention, 'name' | 'reference'>,
) {
  return insertPrompt(text, start, caret, `@${bot.name} (\`${bot.reference}\`) `)
}

export const insertAgentMention = insertBotMention

/** Only explicit saved mentions in sent prose, never bare IDs, code or historical messages. */
export function botMentionTargets(text: string) {
  return messageReferences(text, { skills: [], mcpServers: [] }).flatMap((reference) => {
    if (reference.kind !== 'bot') return []
    const match = /\\?\(\s*`(studio:[^`\s]+)`\s*\\?\)$/.exec(
      text.slice(reference.start, reference.end),
    )
    const target = match && parseStudioReference(match[1])
    return target?.kind === 'thread' ? [target] : []
  })
}

/** Search thread titles without loading or copying their private conversation history. */
export function contextMentionSuggestions(
  sources: Parameters<typeof botMentionSuggestions>[0],
  query: string,
): BotMention[] {
  const explicit = query.toLowerCase().startsWith('thread:')
  const needle = (explicit ? query.slice(7) : query).toLowerCase()
  const threads: BotMention[] = !explicit
    ? []
    : sources
        .flatMap((source) =>
          source.tasks
            .filter(
              (task) =>
                !task.bot &&
                !task.example &&
                !task.replica &&
                !task.delegation &&
                `${task.title} ${source.name}`.toLowerCase().includes(needle),
            )
            .map((task) => ({
              kind: 'thread' as const,
              reference: threadReferenceLink(source.runtimeId, task.id),
              name: task.title || 'Untitled thread',
              detail: `Thread · ${source.name}${task.archived || task.archivedAt ? ' · Archived' : ''}`,
            })),
        )
        .slice(0, 8)
  return [...(explicit ? [] : botMentionSuggestions(sources, query)), ...threads]
}
export function insertThreadMention(
  text: string,
  start: number,
  caret: number,
  thread: Pick<BotMention, 'name' | 'reference'>,
) {
  const label = thread.name.replace(/[\\[\]]/g, '\\$&').replace(/[\r\n]/g, ' ')
  return insertPrompt(text, start, caret, `[${label}](${thread.reference}) `)
}

/** Suggest paired computers/runtimes for `@` handoff mentions (`@Mac Studio (\`runtime:<id>\`)`). */
export function runtimeMentionSuggestions(
  sources: readonly RuntimeMentionSource[],
  query: string,
): RuntimeMention[] {
  const lowered = query.toLowerCase()
  const explicit = lowered.startsWith('runtime:')
  const needle = (explicit ? lowered.slice('runtime:'.length) : lowered).trim()
  const deduped = new Map<string, RuntimeMentionSource>()
  for (const source of sources) {
    const runtimeId = source.runtimeId.trim()
    const name = source.name.trim()
    if (!runtimeId || !name) continue
    const existing = deduped.get(runtimeId)
    if (
      !existing ||
      (!existing.connected && source.connected) ||
      (!existing.active && source.active)
    ) {
      deduped.set(runtimeId, { ...source, runtimeId, name })
    }
  }
  const rank = (source: RuntimeMentionSource) => {
    if (source.connected && !source.active) return 0
    if (source.connected && source.active) return 1
    if (!source.error) return 2
    return 3
  }
  return [...deduped.values()]
    .filter((source) => {
      if (!needle) return true
      const status = source.connected
        ? source.active
          ? 'this computer current online'
          : 'online'
        : source.error
          ? 'offline'
          : 'connecting'
      return `${source.name} ${source.host ?? ''} ${source.runtimeId} runtime computer ${status}`
        .toLowerCase()
        .includes(needle)
    })
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .slice(0, 8)
    .map((source) => {
      const host = source.host?.trim()
      const showHost = !!host && host.toLowerCase() !== source.name.toLowerCase()
      const status = source.connected
        ? source.active
          ? 'This computer'
          : 'Online'
        : source.error
          ? 'Offline'
          : 'Connecting'
      const detailParts = ['Runtime', ...(showHost ? [host] : []), status]
      const muted = !source.connected && !!source.error
      return {
        kind: 'runtime' as const,
        reference: `runtime:${encodeURIComponent(source.runtimeId)}`,
        runtimeId: source.runtimeId,
        name: source.name,
        detail: detailParts.join(' · '),
        ...(source.runtimeIcon ? { runtimeIcon: source.runtimeIcon } : {}),
        ...(muted ? { muted: true } : {}),
      }
    })
}

export function insertRuntimeMention(
  text: string,
  start: number,
  caret: number,
  runtime: Pick<RuntimeMention, 'name' | 'reference'>,
) {
  return insertPrompt(text, start, caret, `@${runtime.name} (\`${runtime.reference}\`) `)
}
