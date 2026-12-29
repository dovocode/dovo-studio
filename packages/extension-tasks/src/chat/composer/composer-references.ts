import {
  composerAgentReferenceProvider,
  composerAvatarBase64,
  composerBotReferenceAvatar,
  composerModelReference,
  composerReferences,
  composerTextReferences,
  resolveRuntimeReferenceDisplay,
  resolveStudioReferenceDisplay,
  harnessIconData,
  parseModelMention,
  type HarnessIconProvider,
  composerReferenceIcon,
  composerIconMasks,
  runtimeIconSchema,
  type RuntimeIcon,
  type ComposerReference,
  type ComposerReferenceResources,
} from '@dovo/protocol'
import { Fragment, type Node } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import { richSchema } from './rich-markdown'

export const contextReferencesKey = new PluginKey('context-references')

function referenceTransaction(state: EditorState, resources: ComposerReferenceResources) {
  const matches: ComposerReference[] = []
  const updates: {
    position: number
    node: Node
    provider: ComposerReference['provider']
    label?: string
    avatar?: string
    runtimeIcon?: RuntimeIcon
  }[] = []
  state.doc.descendants((block, position) => {
    if (!block.isTextblock) return true
    // Headings and code blocks deliberately accept text only.
    if (!block.type.contentMatch.matchType(richSchema.nodes.context_reference)) return false
    if (/(?:studio|agent|runtime):/.test(block.textContent)) {
      let identityRun = ''
      let identityOffsets: number[] = []
      const flushIdentities = () => {
        for (const reference of composerReferences(identityRun, resources).filter(
          (reference) =>
            reference.kind === 'bot' ||
            reference.kind === 'agent' ||
            (reference.kind === 'runtime' &&
              /\\?\(\s*`runtime:/.test(identityRun.slice(reference.start, reference.end))) ||
            (reference.kind === 'browser' &&
              /\\?\(\s*`studio:/.test(identityRun.slice(reference.start, reference.end))),
        ))
          matches.push({
            ...reference,
            start: identityOffsets[reference.start],
            end: identityOffsets[reference.end],
          })
        identityRun = ''
        identityOffsets = []
      }
      block.forEach((node, offset) => {
        if (!node.isText || node.marks.some((mark) => mark.type === richSchema.marks.link)) {
          flushIdentities()
          return
        }
        const start = position + 1 + offset
        const code = node.marks.some((mark) => mark.type === richSchema.marks.code)
        if (!identityOffsets.length) identityOffsets.push(start)
        if (code) {
          identityRun += '`'
          identityOffsets.push(start)
        }
        const text = node.text ?? ''
        identityRun += text
        for (let i = 0; i < text.length; i++) identityOffsets.push(start + i + 1)
        if (code) {
          identityRun += '`'
          identityOffsets.push(start + text.length)
        }
      })
      flushIdentities()
    }
    let run = ''
    let runStart = 0
    const flush = () => {
      for (const reference of composerTextReferences(run, resources))
        matches.push({
          ...reference,
          start: runStart + reference.start,
          end: runStart + reference.end,
        })
      run = ''
    }
    block.forEach((node, offset) => {
      const start = position + 1 + offset
      const code = node.marks.some((mark) => mark.type === richSchema.marks.code)
      const linked = node.marks.some((mark) => mark.type === richSchema.marks.link)
      if (!node.isText || code || linked) {
        flush()
        if (node.type === richSchema.nodes.context_reference) {
          const kind = node.attrs.kind
          if (kind === 'model' || kind === 'agent') {
            const model =
              kind === 'model'
                ? composerModelReference(node.textContent, resources.agents)
                : undefined
            const provider =
              kind === 'model'
                ? model?.provider
                : composerAgentReferenceProvider(
                    node.children.find((part) =>
                      part.marks.some((mark) => mark.type === richSchema.marks.code),
                    )?.text ?? '',
                    resources.agents,
                  )
            if (
              node.attrs.provider !== (provider ?? null) ||
              (model && model.label !== node.attrs.label)
            )
              updates.push({ position: start, node, provider, label: model?.label })
          } else if (kind === 'bot') {
            const avatar = composerBotReferenceAvatar(
              node.children.find((part) =>
                part.marks.some((mark) => mark.type === richSchema.marks.code),
              )?.text ?? '',
              resources.bots,
            )
            if (node.attrs.avatar !== (avatar ?? null))
              updates.push({ position: start, node, provider: undefined, avatar })
          } else if (kind === 'runtime') {
            const raw = node.textContent.trim()
            const target = raw.startsWith('@runtime:')
              ? raw.slice(1)
              : (node.children.find((part) =>
                  part.marks.some((mark) => mark.type === richSchema.marks.code),
                )?.text ?? '')
            const resolved = target
              ? resolveRuntimeReferenceDisplay(target, resources.studioItems)
              : undefined
            if (resolved) {
              const nextLabel = raw.startsWith('@runtime:') ? resolved.label : undefined
              const nextIcon = resolved.runtimeIcon ?? null
              if (
                (nextLabel && node.attrs.label !== nextLabel) ||
                node.attrs.runtimeIcon !== nextIcon
              )
                updates.push({
                  position: start,
                  node,
                  provider: undefined,
                  label: nextLabel,
                  runtimeIcon: resolved.runtimeIcon,
                })
            }
          } else if (kind === 'thread' || kind === 'browser' || kind === 'studio') {
            const raw = node.textContent.trim()
            if (/^@?studio:/.test(raw)) {
              const resolved = resolveStudioReferenceDisplay(
                raw.startsWith('@') ? raw.slice(1) : raw,
                resources.studioItems,
                resources.bots,
              )
              if (
                resolved &&
                (node.attrs.label !== resolved.label ||
                  node.attrs.avatar !== (resolved.avatar ?? null))
              )
                updates.push({
                  position: start,
                  node,
                  provider: undefined,
                  label: resolved.label,
                  avatar: resolved.avatar,
                })
            }
          }
          return
        }
        const model =
          code && !linked && node.isText
            ? composerModelReference(node.text ?? '', resources.agents)
            : undefined
        if (model) matches.push({ ...model, start, end: start + node.nodeSize })
        return
      }
      if (!run) runStart = start
      run += node.text
    })
    flush()
    return false
  })
  if (!matches.length && !updates.length) return null
  const tr = state.tr
  for (const { position, node, provider, avatar, runtimeIcon, label } of updates)
    tr.setNodeMarkup(position, undefined, {
      ...node.attrs,
      ...(label ? { label } : {}),
      ...(node.attrs.kind === 'bot' ||
      node.attrs.kind === 'thread' ||
      node.attrs.kind === 'browser' ||
      node.attrs.kind === 'studio'
        ? { avatar: avatar ?? null }
        : node.attrs.kind === 'runtime'
          ? { runtimeIcon: runtimeIcon ?? null }
          : { provider: provider ?? null }),
    })
  const distinct: ComposerReference[] = []
  for (const match of [...matches].sort(
    (a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start,
  )) {
    if (distinct.some((entry) => match.start < entry.end && match.end > entry.start)) continue
    distinct.push(match)
  }
  for (const match of distinct.sort((a, b) => b.start - a.start))
    tr.replaceWith(
      match.start,
      match.end,
      richSchema.nodes.context_reference.create(
        {
          kind: match.kind,
          label: match.label,
          provider: match.provider ?? null,
          avatar: match.avatar ?? null,
          runtimeIcon: match.runtimeIcon ?? null,
        },
        state.doc.slice(match.start, match.end).content,
      ),
    )
  return tr
}

/** Chips are an editing view over the existing Markdown, with no second saved draft format. */
export function contextReferences(resources: () => ComposerReferenceResources) {
  return new Plugin({
    key: contextReferencesKey,
    appendTransaction: (transactions, _before, state) =>
      transactions.some((tr) => tr.docChanged || tr.getMeta(contextReferencesKey))
        ? referenceTransaction(state, resources())
        : null,
  })
}

const expandedNodes = new WeakMap<Node, Node>()
/** Restore the original text and marks before Markdown serialization. */
export function expandReferences(node: Node, previous?: Node): Node {
  if (node.isText || !node.content.size) return node
  const cached = expandedNodes.get(node)
  if (cached && !previous) return cached
  const children: Node[] = []
  node.forEach((child) => {
    if (child.type === richSchema.nodes.context_reference)
      child.forEach((text) => children.push(text))
    else children.push(expandReferences(child))
  })
  // Reuse unchanged source blocks, including their exact delimiters and whitespace.
  if (previous)
    children.forEach((block, index) => {
      const before = previous.maybeChild(index)
      if (before?.eq(block)) children[index] = before
    })
  const expanded = node.copy(Fragment.from(children))
  const result = expanded.eq(node) ? node : expanded
  expandedNodes.set(node, result)
  return result
}

export function referenceNodeView(node: Node) {
  const dom = document.createElement('span')
  dom.className = 'dovo-composer-reference'
  dom.dataset.referenceKind = String(node.attrs.kind)
  dom.contentEditable = 'false'
  dom.title = node.textContent
  dom.setAttribute('aria-label', `${node.attrs.kind}: ${node.textContent}`)
  const botAvatar =
    (node.attrs.kind === 'bot' || node.attrs.kind === 'thread') &&
    typeof node.attrs.avatar === 'string' &&
    composerAvatarBase64(node.attrs.avatar)
      ? node.attrs.avatar
      : undefined
  const provider = (Object.keys(harnessIconData) as HarnessIconProvider[]).find(
    (entry) => entry === node.attrs.provider,
  )
  if (botAvatar) {
    const img = document.createElement('img')
    img.className =
      'dovo-composer-reference-icon dovo-composer-reference-avatar rounded-full object-cover'
    img.src = botAvatar
    img.alt = ''
    img.setAttribute('aria-hidden', 'true')
    dom.append(img)
  } else if (provider) {
    const data = harnessIconData[provider]
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    icon.classList.add('dovo-composer-reference-icon')
    icon.dataset.harness = provider
    icon.setAttribute('viewBox', data.viewBox)
    icon.setAttribute('fill', data.fill ?? 'currentColor')
    icon.setAttribute('aria-hidden', 'true')
    for (const path of data.paths) {
      const element = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      element.setAttribute('d', path.d)
      if (path.opacity !== undefined) element.setAttribute('opacity', String(path.opacity))
      icon.append(element)
    }
    dom.append(icon)
  } else {
    const kind = node.attrs.kind
    if (
      kind === 'file' ||
      kind === 'skill' ||
      kind === 'mcp' ||
      kind === 'model' ||
      kind === 'bot' ||
      kind === 'agent' ||
      kind === 'thread' ||
      kind === 'browser' ||
      kind === 'runtime' ||
      kind === 'studio'
    ) {
      const runtimeIcon =
        kind === 'runtime' &&
        typeof node.attrs.runtimeIcon === 'string' &&
        (runtimeIconSchema.literals as readonly string[]).includes(node.attrs.runtimeIcon)
          ? (node.attrs.runtimeIcon as RuntimeIcon)
          : undefined
      const key = composerReferenceIcon({ kind, label: String(node.attrs.label), runtimeIcon })
      const icon = document.createElement('span')
      icon.className = 'dovo-composer-reference-icon'
      icon.dataset.referenceIcon = key
      icon.setAttribute('aria-hidden', 'true')
      icon.style.maskImage = `url("${composerIconMasks[key]}")`
      icon.style.maskSize = 'contain'
      icon.style.maskRepeat = 'no-repeat'
      icon.style.backgroundColor = 'currentColor'
      dom.append(icon)
    }
  }
  const label = document.createElement('span')
  label.className = 'dovo-composer-reference-label'
  const text = String(node.attrs.label)
  const effort =
    node.attrs.kind === 'model' && parseModelMention(node.textContent.trim())?.reasoning
      ? text.lastIndexOf(' · ')
      : -1
  label.textContent = effort === -1 ? text : text.slice(0, effort)
  if (effort !== -1) {
    const pill = document.createElement('span')
    pill.className = 'dovo-composer-reference-effort'
    pill.textContent = text.slice(effort)
    label.append(pill)
  }
  dom.append(label)
  return { dom }
}
