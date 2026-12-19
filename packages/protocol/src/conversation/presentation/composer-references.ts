import { explicitFileMentions, maskFileMentions } from './file-mentions.js'
import { modelMentionLabel, parseModelMention } from './model-mentions.js'
import { parseStudioReference, studioReference } from '../../runtime/studio-reference.js'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { providerSchema, type Agent } from '../../workspace.js'
import {
  harnessIconProvider,
  isAntigravityAcp,
  isAntigravityHarness,
  type HarnessBrandTarget,
} from '../../tasks/acp-harness.js'
import type { HarnessIconProvider } from '../../tasks/harness-icon-data.js'
import { runtimeIconSchema, type RuntimeIcon } from '../../runtime/connection/runtime-icon.js'
import { fileIconKind } from '../../scm/repositories/file-tree.js'

const runtimeIconNames = new Set<string>(runtimeIconSchema.literals)
const validRuntimeIcon = (value: unknown): RuntimeIcon | undefined =>
  typeof value === 'string' && runtimeIconNames.has(value) ? (value as RuntimeIcon) : undefined

export type ComposerReferenceBot = {
  reference: string
  avatar?: string
}

export type ComposerReferenceStudioItem = {
  reference: string
  label: string
  avatar?: string
  runtimeIcon?: RuntimeIcon
}

export type ComposerReferenceResources = {
  skills: readonly { name: string }[]
  mcpServers: readonly { name: string; enabled: boolean }[]
  agents?: readonly (Pick<Agent, 'id'> & Partial<Pick<Agent, 'name'>> & HarnessBrandTarget)[]
  bots?: readonly ComposerReferenceBot[]
  studioItems?: readonly ComposerReferenceStudioItem[]
}

export type ComposerReference = {
  start: number
  end: number
  kind:
    | 'file'
    | 'model'
    | 'skill'
    | 'mcp'
    | 'bot'
    | 'agent'
    | 'thread'
    | 'browser'
    | 'runtime'
    | 'studio'
  label: string
  provider?: HarnessIconProvider
  avatar?: string
  runtimeIcon?: RuntimeIcon
  reference?: string
}

export type ComposerReferenceIcon =
  | `file-${ReturnType<typeof fileIconKind>}`
  | 'skill'
  | 'mcp'
  | 'model'
  | 'thread'
  | 'browser'
  | 'runtime'
  | `runtime-${RuntimeIcon}`
  | 'studio'
export const composerReferenceIcon = (
  reference: Pick<ComposerReference, 'kind' | 'label' | 'runtimeIcon'>,
): ComposerReferenceIcon =>
  reference.kind === 'file'
    ? `file-${fileIconKind(reference.label)}`
    : reference.kind === 'bot' || reference.kind === 'agent'
      ? 'model'
      : reference.kind === 'runtime'
        ? reference.runtimeIcon && runtimeIconNames.has(reference.runtimeIcon)
          ? `runtime-${reference.runtimeIcon}`
          : 'runtime'
        : reference.kind

const scopedAgentReference = /^agent:[^/]+\/[^/]*\/([^/]+)$/
const safeAvatarDataUrl = /^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/

export function composerAvatarBase64(avatar: string | undefined): string | undefined {
  if (!avatar) return
  return safeAvatarDataUrl.exec(avatar.trim())?.[1]
}

export function composerReferenceBots(
  sources: readonly {
    runtimeId: string
    tasks?: readonly { id: string; bot?: { avatar?: string } }[]
  }[],
): ComposerReferenceBot[] {
  const bots: ComposerReferenceBot[] = []
  const seen = new Set<string>()
  for (const source of sources) {
    if (!source.runtimeId || !source.tasks?.length) continue
    for (const task of source.tasks) {
      const avatar = task.bot?.avatar
      if (!avatar || !composerAvatarBase64(avatar)) continue
      const reference = studioReference(source.runtimeId, 'thread', task.id)
      if (seen.has(reference)) continue
      seen.add(reference)
      bots.push({ reference, avatar })
    }
  }
  return bots
}

export function composerBotAvatarSignature(bots: readonly ComposerReferenceBot[]): string {
  return bots.map((bot) => `${bot.reference}=${bot.avatar ?? ''}`).join('\n')
}

export function parseBotAvatarSignature(signature: string): ComposerReferenceBot[] {
  if (!signature) return []
  return signature
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const split = line.indexOf('=')
      return split > 0
        ? { reference: line.slice(0, split), avatar: line.slice(split + 1) }
        : { reference: line }
    })
}

const stripBrowserTabPrefix = (id: string) =>
  id.replace(/^(?:desktop|workspace|agent-browser):/i, '')

const shortStudioId = (id: string) => {
  const clean = stripBrowserTabPrefix(id).trim()
  if (!clean) return id
  if (clean.length <= 12) return clean
  return clean.slice(0, 8)
}

const browserTabFallbackLabel = (url: string | undefined): string => {
  if (!url) return ''
  try {
    const parsed = new URL(url)
    return parsed.hostname.replace(/^www\./i, '') || url
  } catch {
    return ''
  }
}

export function composerReferenceStudioItems(
  sources: readonly {
    runtimeId: string
    name?: string
    runtimeIcon?: RuntimeIcon
    tasks?: readonly {
      id: string
      title?: string
      replica?: unknown
      bot?: { avatar?: string }
    }[]
  }[],
  tabs: readonly {
    id: string
    title?: string
    url?: string
    kind?: 'web' | 'remote'
    runtimeId?: string
    profileId?: string
  }[] = [],
  defaultRuntimeId = 'local',
): ComposerReferenceStudioItem[] {
  const items: ComposerReferenceStudioItem[] = []
  const seen = new Set<string>()
  const push = (item: ComposerReferenceStudioItem) => {
    if (!item.reference || !item.label || seen.has(item.reference)) return
    seen.add(item.reference)
    items.push(item)
  }
  for (const source of sources) {
    if (!source.runtimeId) continue
    const runtimeName = source.name?.trim()
    if (runtimeName) {
      const runtimeIcon = validRuntimeIcon(source.runtimeIcon)
      push({
        reference: `runtime:${encodeURIComponent(source.runtimeId)}`,
        label: runtimeName,
        ...(runtimeIcon ? { runtimeIcon } : {}),
      })
    }
    if (!source.tasks?.length) continue
    for (const task of source.tasks) {
      if (task.replica) continue
      const title = task.title?.trim()
      if (!title) continue
      const avatar = task.bot?.avatar
      try {
        push({
          reference: studioReference(source.runtimeId, 'thread', task.id),
          label: title,
          ...(avatar && composerAvatarBase64(avatar) ? { avatar } : {}),
        })
      } catch {
        // Skip invalid runtime IDs.
      }
    }
  }
  for (const tab of tabs) {
    if (!tab.id || (tab.profileId && tab.profileId.startsWith('private-'))) continue
    const label = tab.title?.trim() || browserTabFallbackLabel(tab.url)
    if (!label) continue
    const runtime = tab.runtimeId || defaultRuntimeId || 'local'
    const scopedId = tab.kind === 'web' ? `desktop:${tab.id}` : `workspace:${tab.id}`
    try {
      push({
        reference: studioReference(runtime, 'browser', scopedId),
        label,
      })
    } catch {
      // Skip invalid runtime IDs.
    }
  }
  return items
}

export function composerStudioItemsSignature(
  items: readonly ComposerReferenceStudioItem[],
): string {
  if (!items.length) return ''
  return JSON.stringify(
    items.map((item) =>
      item.avatar
        ? [item.reference, item.label, item.avatar]
        : item.runtimeIcon
          ? [item.reference, item.label, item.runtimeIcon]
          : [item.reference, item.label],
    ),
  )
}

export function parseStudioItemsSignature(signature: string): ComposerReferenceStudioItem[] {
  if (!signature) return []
  try {
    const parsed: unknown = JSON.parse(signature)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((entry) => {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || typeof entry[1] !== 'string')
        return []
      const third = typeof entry[2] === 'string' ? entry[2] : undefined
      const avatar = third && composerAvatarBase64(third) ? third : undefined
      const runtimeIcon = !avatar ? validRuntimeIcon(third) : undefined
      return [
        {
          reference: entry[0],
          label: entry[1],
          ...(avatar ? { avatar } : {}),
          ...(runtimeIcon ? { runtimeIcon } : {}),
        },
      ]
    })
  } catch {
    return []
  }
}

export function resolveStudioReferenceDisplay(
  rawReference: string,
  studioItems?: readonly ComposerReferenceStudioItem[],
  bots?: ComposerReferenceResources['bots'],
):
  | {
      kind: 'thread' | 'browser' | 'studio'
      label: string
      reference: string
      avatar?: string
    }
  | undefined {
  const parsed = parseStudioReference(rawReference)
  if (!parsed) return undefined
  const kind: 'thread' | 'browser' | 'studio' =
    parsed.kind === 'thread' ? 'thread' : parsed.kind === 'browser' ? 'browser' : 'studio'
  let match = studioItems?.find((entry) => entry.reference === rawReference)
  if (!match && studioItems?.length) {
    const targetCleanId = kind === 'browser' ? stripBrowserTabPrefix(parsed.id) : parsed.id
    match = studioItems.find((entry) => {
      const candidate = parseStudioReference(entry.reference)
      if (!candidate) return false
      if (kind === 'thread') return candidate.kind === 'thread' && candidate.id === parsed.id
      if (kind === 'browser')
        return (
          candidate.kind === 'browser' &&
          (candidate.id === parsed.id || stripBrowserTabPrefix(candidate.id) === targetCleanId)
        )
      return candidate.id === parsed.id
    })
  }
  const avatar =
    kind === 'thread'
      ? ((match?.avatar && composerAvatarBase64(match.avatar) ? match.avatar : undefined) ??
        composerBotReferenceAvatar(rawReference, bots))
      : undefined
  const fallbackLabel =
    kind === 'thread'
      ? `Thread · ${shortStudioId(parsed.id)}`
      : kind === 'browser'
        ? `Tab · ${shortStudioId(parsed.id)}`
        : `Studio · ${shortStudioId(parsed.id)}`
  return {
    kind,
    label: match?.label || fallbackLabel,
    reference: rawReference,
    ...(avatar ? { avatar } : {}),
  }
}

export function composerBotReferenceAvatar(
  reference: string,
  bots: ComposerReferenceResources['bots'],
): string | undefined {
  if (!bots?.length) return
  const exact = bots.find((entry) => entry.reference === reference)
  if (exact?.avatar && composerAvatarBase64(exact.avatar)) return exact.avatar
  const parsed = parseStudioReference(reference)
  if (!parsed || parsed.kind !== 'thread') return
  const byId = bots.find((entry) => {
    const candidate = parseStudioReference(entry.reference)
    return candidate?.kind === 'thread' && candidate.id === parsed.id
  })
  return byId?.avatar && composerAvatarBase64(byId.avatar) ? byId.avatar : undefined
}

export function composerAgentReferenceProvider(
  reference: string,
  agents: ComposerReferenceResources['agents'],
): ComposerReference['provider'] {
  const encodedId = scopedAgentReference.exec(reference)?.[1]
  if (!encodedId || !agents?.length) return
  try {
    const id = decodeURIComponent(encodedId)
    const agent = agents.find((entry) => entry.id === id)
    return agent ? harnessIconProvider(agent) : undefined
  } catch {
    return
  }
}

const runtimeReferenceToken = /^runtime:([A-Za-z0-9._%-]{1,200})$/

export function resolveRuntimeReferenceDisplay(
  rawReference: string,
  studioItems?: readonly ComposerReferenceStudioItem[],
):
  | {
      kind: 'runtime'
      label: string
      reference: string
      runtimeIcon?: RuntimeIcon
    }
  | undefined {
  const match = runtimeReferenceToken.exec(rawReference)
  if (!match) return undefined
  const encodedId = match[1]
  let decodedId = encodedId
  try {
    decodedId = decodeURIComponent(encodedId)
  } catch {
    // Keep raw token if percent-encoding is malformed.
  }
  const canonical = `runtime:${encodedId}`
  const found = studioItems?.find(
    (entry) => entry.reference === canonical || entry.reference === `runtime:${decodedId}`,
  )
  const runtimeIcon = validRuntimeIcon(found?.runtimeIcon)
  return {
    kind: 'runtime',
    label: found?.label || `Runtime · ${shortStudioId(decodedId)}`,
    reference: canonical,
    ...(runtimeIcon ? { runtimeIcon } : {}),
  }
}

const unescapeMarkdownPunctuation = (value: string) => value.replace(/\\([!-/:-@[-`{-~])/g, '$1')

/** Recognize saved mentions even when their agent, Bot, runtime or browser tab is no longer available. */
function savedMentionReferences(
  text: string,
  agents: ComposerReferenceResources['agents'],
  bots: ComposerReferenceResources['bots'],
  studioItems?: ComposerReferenceResources['studioItems'],
): ComposerReference[] {
  const found: ComposerReference[] = []
  for (const match of maskFileMentions(text).matchAll(
    /(^|\s)\\?@([^@\n\r`]+?)\s+\\?\(\s*`((?:studio|agent|runtime):[^`\s]+)`\s*\\?\)/g,
  )) {
    const rawLabel = unescapeMarkdownPunctuation(match[2])
    const labelText = rawLabel.trim()
    if (!labelText) continue
    const target = match[3]
    const start = match.index! + match[1].length
    const end = match.index! + match[0].length
    if (scopedAgentReference.test(target)) {
      const provider = composerAgentReferenceProvider(target, agents)
      found.push({
        start,
        end,
        kind: 'agent',
        label: `@${rawLabel}`,
        ...(provider ? { provider } : {}),
      })
      continue
    }
    if (runtimeReferenceToken.test(target)) {
      const resolved = resolveRuntimeReferenceDisplay(target, studioItems)
      found.push({
        start,
        end,
        kind: 'runtime',
        label: labelText,
        reference: target,
        ...(resolved?.runtimeIcon ? { runtimeIcon: resolved.runtimeIcon } : {}),
      })
      continue
    }
    const parsed = parseStudioReference(target)
    if (parsed?.kind === 'thread') {
      const avatar = composerBotReferenceAvatar(target, bots)
      found.push({
        start,
        end,
        kind: 'bot',
        label: `@${rawLabel}`,
        reference: target,
        ...(avatar ? { avatar } : {}),
      })
      continue
    }
    if (parsed?.kind === 'browser') {
      found.push({
        start,
        end,
        kind: 'browser',
        label: labelText,
        reference: target,
      })
    }
  }
  return found
}

export function composerTextReferences(
  text: string,
  resources: ComposerReferenceResources,
): ComposerReference[] {
  const filename = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
  const masked = maskFileMentions(text)
  const found: ComposerReference[] = explicitFileMentions(text)
    .filter((file) => file.end < text.length)
    .map(({ start, end, path }) => ({ start, end, kind: 'file', label: filename(path) }))
  for (const match of masked.matchAll(/(^|\s)([@$])([^\s@]+)(?=\s)/g)) {
    const name = match[3]
    if (
      match[2] === '@' &&
      (name.startsWith('file:') || name.startsWith('studio:') || name.startsWith('runtime:'))
    )
      continue
    const start = match.index + match[1].length
    const end = match.index + match[0].length
    const kind =
      match[2] === '$'
        ? resources.skills.some((skill) => skill.name === name) && 'skill'
        : resources.mcpServers.some((server) => server.enabled && server.name === name)
          ? 'mcp'
          : /[\\/]|\.[\w-]+$/.test(name) && 'file'
    if (kind)
      found.push({
        start,
        end,
        kind,
        label: kind === 'file' ? filename(name) : name,
      })
  }
  if (masked.includes('studio:')) {
    for (const match of masked.matchAll(
      /(^|[\s([{"'])(@?studio:[^\s@<>()[\]"`']+)(?=[.,;:!?)\]}"']*\s)/g,
    )) {
      const raw = match[2].replace(/[.,;:!?)\]}"']+$/, '')
      const canonical = raw.startsWith('@') ? raw.slice(1) : raw
      const resolved = resolveStudioReferenceDisplay(
        canonical,
        resources.studioItems,
        resources.bots,
      )
      if (!resolved) continue
      const start = match.index! + match[1].length
      const end = start + raw.length
      if (found.some((item) => start < item.end && end > item.start)) continue
      found.push({
        start,
        end,
        kind: resolved.kind,
        label: resolved.label,
        reference: resolved.reference,
        ...(resolved.avatar ? { avatar: resolved.avatar } : {}),
      })
    }
  }
  if (masked.includes('@runtime:')) {
    for (const match of masked.matchAll(
      /(^|[\s([{"'])(@runtime:[A-Za-z0-9._%-]+)(?=[.,;:!?)\]}"']*\s)/g,
    )) {
      const raw = match[2].replace(/[.,;:!?)\]}"']+$/, '')
      const resolved = resolveRuntimeReferenceDisplay(raw.slice(1), resources.studioItems)
      if (!resolved) continue
      const start = match.index! + match[1].length
      const end = start + raw.length
      if (found.some((item) => start < item.end && end > item.start)) continue
      found.push({
        start,
        end,
        kind: 'runtime',
        label: resolved.label,
        reference: resolved.reference,
        ...(resolved.runtimeIcon ? { runtimeIcon: resolved.runtimeIcon } : {}),
      })
    }
  }
  return found.sort((a, b) => a.start - b.start)
}

export function composerModelReference(
  text: string,
  agents: ComposerReferenceResources['agents'] = [],
): ComposerReference | undefined {
  const reference = parseModelMention(text)
  if (!reference) return
  const { harness, model } = reference
  const agent = harness.startsWith('agent:')
    ? agents.find((entry) => entry.id === harness.slice(6))
    : undefined
  const provider: HarnessIconProvider | undefined = harness.startsWith('acp:')
    ? isAntigravityAcp(harness.slice(4), '', [])
      ? 'antigravity'
      : 'acp'
    : agent
      ? harnessIconProvider(agent)
      : harness.startsWith('agent:') &&
          isAntigravityHarness({ provider: 'acp', id: harness.slice(6) })
        ? 'antigravity'
        : providerSchema.literals.find((provider) => harness === `harness:${provider}`)
  return {
    start: 0,
    end: text.length,
    kind: 'model',
    label: modelMentionLabel({
      reference: text,
      provider: agent?.name || (harness.startsWith('acp:') ? harness.slice(4) : ''),
      model,
      name: model,
    }),
    ...(provider ? { provider } : {}),
  }
}

/** Source offsets use UTF-16, as native text fields and JavaScript selections do. */
export function composerReferences(
  text: string,
  resources: ComposerReferenceResources,
): ComposerReference[] {
  if (!/[@$`]|studio:/.test(text)) return []
  const found: ComposerReference[] = []
  const references = composerTextReferences(text, resources)
  const fileRanges = references.filter(
    (item) => item.kind === 'file' && text.startsWith('@file:', item.start),
  )
  const excluded: { start: number; end: number; code: boolean }[] = []
  const visit = (node: ReturnType<typeof fromMarkdown>['children'][number]): void => {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start !== undefined && end !== undefined) {
      if (fileRanges.some((file) => start > file.start && end < file.end)) return
      if (
        [
          'heading',
          'code',
          'inlineCode',
          'link',
          'linkReference',
          'image',
          'imageReference',
        ].includes(node.type)
      )
        excluded.push({ start, end, code: node.type === 'inlineCode' })
      if (node.type === 'inlineCode') {
        const reference = composerModelReference(node.value, resources.agents)
        if (reference) found.push({ ...reference, start, end })
        return
      }
    }
    if (['heading', 'code', 'link', 'linkReference', 'image', 'imageReference'].includes(node.type))
      return
    if ('children' in node) for (const child of node.children) visit(child)
  }
  for (const node of fromMarkdown(text).children) visit(node)
  for (const reference of savedMentionReferences(
    text,
    resources.agents,
    resources.bots,
    resources.studioItems,
  ))
    if (
      !excluded.some(
        (range) =>
          reference.start < range.end &&
          reference.end > range.start &&
          !(range.code && range.start > reference.start && range.end < reference.end),
      )
    )
      found.push(reference)
  // File paths can contain Markdown punctuation such as __tests__. Match the complete
  // source token, then exclude code and links rather than splitting the path at style marks.
  for (const reference of references)
    if (
      !excluded.some((range) => reference.start < range.end && reference.end > range.start) &&
      !found.some((range) => reference.start < range.end && reference.end > range.start)
    )
      found.push(reference)
  return found.sort((a, b) => a.start - b.start)
}

/** Sent text has no unfinished caret token. Keep offsets in the unchanged message source. */
export function messageReferences(text: string, resources: ComposerReferenceResources) {
  return composerReferences(`${text} `, resources)
}

/** Studio & runtime references only — safe for assistant replies without chipping prose `@file`/`$skill`. */
export function studioMessageReferences(text: string, resources: ComposerReferenceResources) {
  if (!text.includes('studio:') && !text.includes('runtime:')) return []
  return messageReferences(text, resources).filter(
    (reference) =>
      reference.kind === 'thread' ||
      reference.kind === 'bot' ||
      reference.kind === 'browser' ||
      reference.kind === 'runtime' ||
      reference.kind === 'studio',
  )
}
