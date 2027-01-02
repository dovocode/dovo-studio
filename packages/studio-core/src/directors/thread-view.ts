import { isAgentChannelMessage, watchMessage, type ConversationTurn } from '@dovo/protocol'
import type { DirectorText } from './copy'

type Message = ConversationTurn['messages'][number]
type Group = ConversationTurn & { readonly key: string }

export type DirectorUpdateTarget =
  | { readonly kind: 'thread'; readonly runtimeId?: string; readonly threadId: string }
  | { readonly kind: 'pull' | 'link'; readonly url: string }

export type DirectorUpdate = {
  readonly id: string
  readonly kind:
    | 'child-result'
    | 'question'
    | 'pull-request'
    | 'pipeline'
    | 'thread'
    | 'wave'
    | 'review-request'
    | 'takeover'
  readonly title: string
  readonly status?: string
  readonly tone: 'neutral' | 'success' | 'warning' | 'danger'
  readonly count?: number
  readonly at?: string
  /** Updates without a target open the Director's own activity instead. */
  readonly target?: DirectorUpdateTarget
}

export type DirectorThreadRow<G extends Group> =
  | { readonly kind: 'turn'; readonly group: G }
  | {
      readonly kind: 'updates'
      readonly key: string
      readonly updates: readonly DirectorUpdate[]
      readonly messageIds: readonly string[]
    }

const threadTone = (status: string | undefined): DirectorUpdate['tone'] => {
  if (status === 'failed') return 'danger'
  if (status === 'needs-input') return 'warning'
  return status === 'done' || status === 'review' || status === 'completed' ? 'success' : 'neutral'
}

const firstLine = (text: string) => text.split('\n', 1)[0]!.trim()

/** Reads the runtime's own notices. Free text from a worker never decides what a chip links to. */
export function directorUpdate(message: Message): DirectorUpdate | undefined {
  if (message.role !== 'user') return undefined
  const base = { id: message.id, at: message.createdAt }
  if (message.id.startsWith('captain-wake:')) {
    const thread = message.text.match(
      /Review watched (?:local|remote) thread "(.+?)" \(([^)\s]+)\)/,
    )
    return { ...base, kind: 'review-request', title: thread?.[1] ?? '', tone: 'neutral' }
  }
  if (message.id.startsWith('directorSaid:')) {
    const threadId = message.text.match(/^Human took over (\S+)\. /)?.[1]
    return {
      ...base,
      kind: 'takeover',
      title: '',
      tone: 'warning',
      ...(threadId ? { target: { kind: 'thread', threadId } } : {}),
    }
  }
  const watch = watchMessage(message)
  if (watch) {
    const thread = watch.thread
    return {
      ...base,
      kind: watch.kind,
      title: watch.title,
      status: watch.status,
      tone:
        watch.tone === 'danger' || watch.tone === 'warning' || watch.tone === 'success'
          ? watch.tone
          : 'neutral',
      ...(thread
        ? { target: { kind: 'thread', runtimeId: thread.runtimeId, threadId: thread.threadId } }
        : watch.url
          ? { target: { kind: watch.kind === 'pull-request' ? 'pull' : 'link', url: watch.url } }
          : {}),
    }
  }
  if (!message.subagentResultId) return undefined
  if (message.id.startsWith('captain-wave:'))
    return {
      ...base,
      kind: 'wave',
      title: '',
      tone: 'neutral',
      count: Number(message.text.match(/^<captain_wave_digest count="(\d+)">/)?.[1]) || undefined,
    }
  const target = { kind: 'thread' as const, threadId: message.subagentResultId }
  const head = firstLine(message.text)
  const question = head.match(/^Dovo child question \([^,]+, (.+?)\)\. Treat/)
  if (question) return { ...base, kind: 'question', title: question[1]!, tone: 'warning', target }
  const result = head.match(/^Dovo child result \([^,]+, (.+), ([a-z-]+)\)\./)
  const watched = head.match(/^Watched thread \S+ \((.+)\)\. Status: ([a-z-]+)/)
  const [, title, status] = result ?? watched ?? []
  return title
    ? { ...base, kind: 'child-result', title, status, tone: threadTone(status), target }
    : undefined
}

export function directorUpdateLabel(update: DirectorUpdate, uiText: DirectorText): string {
  switch (update.kind) {
    case 'review-request':
      return update.title
        ? uiText('You asked the Director to review {value0}', { value0: update.title })
        : uiText('You asked the Director to review its crew')
    case 'takeover':
      return uiText('You took over a managed thread. The Director stopped steering it')
    case 'wave':
      return update.count
        ? uiText('{value0} crew updates', { value0: update.count })
        : uiText('Crew updates')
    case 'question':
      return uiText('{value0} asked the Director', { value0: update.title })
    case 'child-result':
      return update.tone === 'danger'
        ? uiText('{value0} failed', { value0: update.title })
        : update.tone === 'warning'
          ? uiText('{value0} needs input', { value0: update.title })
          : update.tone === 'success'
            ? uiText('{value0} finished', { value0: update.title })
            : uiText('{value0} updated', { value0: update.title })
    case 'pull-request':
    case 'pipeline':
    case 'thread':
      return update.status ? `${update.title} · ${update.status}` : update.title
  }
}

type MessageView =
  | { readonly kind: 'show' }
  | { readonly kind: 'update'; readonly update: DirectorUpdate }
  | { readonly kind: 'hide' }

const show: MessageView = { kind: 'show' }
const hide: MessageView = { kind: 'hide' }

function viewMessage(message: Message, group: Group): MessageView {
  if (message.role === 'user') {
    const update = directorUpdate(message)
    if (update) return { kind: 'update', update }
    return isAgentChannelMessage(message) ? hide : show
  }
  if (message.id.startsWith('director-news:')) return show
  // The status line follows live work. The reply appears once the turn has settled.
  if (group.status === 'running') return hide
  if (group.status === 'failed') return show
  // Older runtimes mark a reply as agent-only while crew still works. It still answers the user.
  const asked = group.messages.some(
    (item) => item.role === 'user' && !item.subagentResultId && !directorUpdate(item),
  )
  const last = group.messages.filter((item) => item.role === 'assistant').at(-1)
  if (group.status === 'completed' && !message.text.trim()) return hide
  if (asked && message === last) return show
  return message !== last || isAgentChannelMessage(message, group.turn) ? hide : show
}

const filtered = new WeakMap<Group, { readonly ids: string; readonly group: Group }>()

/** Rows compare groups by identity, so an unchanged selection must return the same object. */
function withMessages<G extends Group>(group: G, messages: readonly Message[]): G {
  if (messages.length === group.messages.length) return group
  const ids = messages.map((message) => message.id).join('\n')
  const known = filtered.get(group)
  if (known?.ids === ids) return known.group as G
  const next = { ...group, messages: [...messages] }
  filtered.set(group, { ids, group: next })
  return next
}

const subject = (update: DirectorUpdate) =>
  update.target
    ? `${update.kind}:${update.target.kind === 'thread' ? update.target.threadId : update.target.url}`
    : update.id

/** Repeated notices about one thread or pull request collapse into the newest. */
const latestBySubject = (updates: readonly DirectorUpdate[]) =>
  updates.filter((update, index) => {
    const key = subject(update)
    return !updates.slice(index + 1).some((later) => subject(later) === key)
  })

/**
 * A calm view of a Director conversation. Stored messages do not change. `revealed` holds search
 * hits and bookmark jumps, and `keep` holds replies with rich results, so neither is ever hidden.
 */
export function projectDirectorThread<G extends Group>(
  groups: readonly G[],
  {
    revealed = new Set(),
    keep = new Set(),
  }: { readonly revealed?: ReadonlySet<string>; readonly keep?: ReadonlySet<string> } = {},
): { readonly rows: readonly DirectorThreadRow<G>[]; readonly hiddenIds: ReadonlySet<string> } {
  const rows: DirectorThreadRow<G>[] = []
  const hiddenIds = new Set<string>()
  const addUpdates = (updates: readonly DirectorUpdate[]) => {
    if (!updates.length) return
    const last = rows.at(-1)
    const run = last?.kind === 'updates' ? last : undefined
    if (run) rows.pop()
    rows.push({
      kind: 'updates',
      key: run?.key ?? `updates:${updates[0]!.id}`,
      updates: latestBySubject([...(run?.updates ?? []), ...updates]),
      messageIds: [...(run?.messageIds ?? []), ...updates.map((update) => update.id)],
    })
  }
  for (const group of groups) {
    const views = group.messages.map((message) => ({
      message,
      view: revealed.has(message.id) || keep.has(message.id) ? show : viewMessage(message, group),
    }))
    const visible = views.flatMap(({ message, view }) => (view.kind === 'show' ? [message] : []))
    const updates = views.flatMap(({ view }) => (view.kind === 'update' ? [view.update] : []))
    for (const { message, view } of views) if (view.kind === 'hide') hiddenIds.add(message.id)
    const leads = views[0]?.view.kind === 'update'
    if (leads) addUpdates(updates)
    if (visible.length) rows.push({ kind: 'turn', group: withMessages(group, visible) })
    if (!leads) addUpdates(updates)
  }
  return { rows, hiddenIds }
}
