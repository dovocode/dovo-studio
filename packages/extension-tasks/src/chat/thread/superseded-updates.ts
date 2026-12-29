import { watchMessage, type ConversationTurn } from '@dovo/protocol'

type Message = ConversationTurn['messages'][number]
type Group = ConversationTurn & { key: string }

/** A quiet progress note from a worker. Failures and requests for a person always stay open. */
function quietUpdate(message: Message) {
  if (message.role !== 'user') return false
  const update = watchMessage(message)
  return (
    update?.kind === 'thread' &&
    update.tone !== 'danger' &&
    update.tone !== 'warning' &&
    !update.thread?.failedChecks
  )
}

const isUpdateGroup = (group: Group) => {
  const prompts = group.messages.filter((message) => message.role === 'user')
  return prompts.length > 0 && prompts.every((message) => watchMessage(message)?.kind === 'thread')
}
const quietGroup = (group: Group) =>
  group.status === 'completed' &&
  group.messages.every((message) => message.role === 'assistant' || quietUpdate(message))
const landedReply = (group: Group) =>
  group.status === 'completed' &&
  group.messages.some((message) => message.role === 'assistant' && !!message.text.trim())

export type ThreadRow<G extends Group> =
  | { kind: 'turn'; group: G }
  /** Stands where the first replaced update was. `messageIds` lists what it hides. */
  | { kind: 'fold'; key: string; count: number; open: boolean; messageIds: readonly string[] }

const withoutUpdates = new WeakMap<Group, Group>()
function replyOnly<G extends Group>(group: G): G {
  const known = withoutUpdates.get(group)
  if (known) return known as G
  const reply = { ...group, messages: group.messages.filter((message) => !quietUpdate(message)) }
  withoutUpdates.set(group, reply)
  return reply
}

function foldRun<G extends Group>(
  run: readonly G[],
  isOpen: (fold: { key: string; messageIds: readonly string[] }) => boolean,
): ThreadRow<G>[] {
  const turns = (groups: readonly G[]) => groups.map((group) => ({ kind: 'turn' as const, group }))
  const reply = run.filter(landedReply).at(-1)
  if (!reply) return turns(run)
  const replaced = new Set(run.slice(0, run.indexOf(reply)).filter(quietGroup))
  const hidden = [
    ...[...replaced].flatMap((group) => group.messages),
    ...reply.messages.filter(quietUpdate),
  ]
  const count = hidden.filter(quietUpdate).length
  if (count < 2) return turns(run)
  const first = [...replaced][0] ?? reply
  const messageIds = hidden.map((message) => message.id)
  const key = `updates:${first.key}`
  const open = isOpen({ key, messageIds })
  return run.flatMap((group): ThreadRow<G>[] => [
    ...(group === first ? [{ kind: 'fold' as const, key, count, open, messageIds }] : []),
    ...(open || !replaced.has(group)
      ? [{ kind: 'turn' as const, group: !open && group === reply ? replyOnly(group) : group }]
      : []),
  ])
}

/**
 * Consecutive worker updates answer one request. When the last of them has a reply, that reply
 * replaces the earlier ones. A turn that starts with a person's prompt is never folded.
 */
export function foldSupersededUpdates<G extends Group>(
  groups: readonly G[],
  isOpen: (fold: { key: string; messageIds: readonly string[] }) => boolean,
): ThreadRow<G>[] {
  const rows: ThreadRow<G>[] = []
  let index = 0
  while (index < groups.length) {
    let end = index
    while (end < groups.length && isUpdateGroup(groups[end]!)) end++
    if (end === index) {
      rows.push({ kind: 'turn', group: groups[index]! })
      index++
    } else {
      rows.push(...foldRun(groups.slice(index, end), isOpen))
      index = end
    }
  }
  return rows
}
