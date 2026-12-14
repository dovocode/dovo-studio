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
import { fileIconKind } from '../../scm/repositories/file-tree.js'

export type ComposerReferenceBot = {
  reference: string
  avatar?: string
}

export type ComposerReferenceResources = {
  skills: readonly { name: string }[]
  mcpServers: readonly { name: string; enabled: boolean }[]
  agents?: readonly (Pick<Agent, 'id'> & Partial<Pick<Agent, 'name'>> & HarnessBrandTarget)[]
  bots?: readonly ComposerReferenceBot[]
}

export type ComposerReference = {
  start: number
  end: number
  kind: 'file' | 'model' | 'skill' | 'mcp' | 'bot' | 'agent'
  label: string
  provider?: HarnessIconProvider
  avatar?: string
}

export type ComposerReferenceIcon =
  | `file-${ReturnType<typeof fileIconKind>}`
  | 'skill'
  | 'mcp'
  | 'model'
export const composerReferenceIcon = (
  reference: Pick<ComposerReference, 'kind' | 'label'>,
): ComposerReferenceIcon =>
  reference.kind === 'file'
    ? `file-${fileIconKind(reference.label)}`
    : reference.kind === 'bot' || reference.kind === 'agent'
      ? 'model'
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

/** Recognize saved mentions even when their agent or Bot is no longer available. */
function savedMentionReferences(
  text: string,
  agents: ComposerReferenceResources['agents'],
  bots: ComposerReferenceResources['bots'],
): ComposerReference[] {
  const found: ComposerReference[] = []
  for (const match of maskFileMentions(text).matchAll(
    /(^|\s)@([^@\n\r`]+?) \(`((?:studio|agent):[^`\s]+)`\)/g,
  )) {
    const kind = scopedAgentReference.test(match[3]) ? 'agent' : 'bot'
    if ((kind === 'bot' && parseStudioReference(match[3])?.kind !== 'thread') || !match[2].trim())
      continue
    const start = match.index! + match[1].length
    const provider = kind === 'agent' ? composerAgentReferenceProvider(match[3], agents) : undefined
    const avatar = kind === 'bot' ? composerBotReferenceAvatar(match[3], bots) : undefined
    found.push({
      start,
      end: match.index! + match[0].length,
      kind,
      label: `@${match[2]}`,
      ...(provider ? { provider } : {}),
      ...(avatar ? { avatar } : {}),
    })
  }
  return found
}

export function composerTextReferences(
  text: string,
  resources: ComposerReferenceResources,
): ComposerReference[] {
  const filename = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
  const found: ComposerReference[] = explicitFileMentions(text)
    .filter((file) => file.end < text.length)
    .map(({ start, end, path }) => ({ start, end, kind: 'file', label: filename(path) }))
  for (const match of maskFileMentions(text).matchAll(/(^|\s)([@$])([^\s@]+)(?=\s)/g)) {
    const name = match[3]
    if (match[2] === '@' && name.startsWith('file:')) continue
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
  if (!/[@$`]/.test(text)) return []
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
  for (const reference of savedMentionReferences(text, resources.agents, resources.bots))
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
