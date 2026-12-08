import { botItemToolInputSchema, decode, type TaskSummary } from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'

type BotTaskSummary = TaskSummary & { bot: NonNullable<TaskSummary['bot']> }

function requireOwnBot(s: Services, taskId: string): BotTaskSummary {
  const task = s.store.taskSummary(taskId)
  if (!task.bot || task.replica || task.archivedAt) {
    throw new HttpError(403, 'Only this computer’s Bot coordinator can manage its own Bot items.')
  }
  return { ...task, bot: task.bot }
}

/** Let a Bot coordinator list, inspect, add, and update its own deliverable work items.
 * Read-only Bots can call `list` and `show`; mutating actions fail closed. */
export function runBotItemTool(s: Services, taskId: string, raw: unknown, readOnly = false) {
  const input =
    raw && typeof raw === 'object' && 'command' in raw
      ? decode(botItemToolInputSchema, (raw as { command: unknown }).command)
      : decode(botItemToolInputSchema, raw)
  const task = requireOwnBot(s, taskId)

  if (input.action === 'list') {
    return { items: s.botItems.list(task.id) }
  }
  if (input.action === 'show') {
    const item = input.id
      ? s.botItems.get(input.id)
      : input.number !== undefined
        ? s.botItems.getByNumber(input.number, task.id)
        : undefined
    if (!item || item.botId !== task.id) {
      throw new HttpError(404, 'Bot item not found for this Bot.')
    }
    return { item, events: s.botItems.events(item.id) }
  }

  if (readOnly) {
    throw new HttpError(403, 'Read-only Bots cannot create or modify Bot items.')
  }

  if (input.action === 'add') {
    if (!input.title?.trim()) {
      throw new HttpError(400, 'Provide a title when adding a Bot item.')
    }
    const item = s.botItems.create(
      {
        botId: task.id,
        title: input.title,
        description: input.description,
        doneMeans: input.doneMeans,
        status: input.status,
        waitState: input.waitState ?? undefined,
        needsYou: input.needsYou ?? undefined,
        links: input.links,
      },
      { kind: 'bot', id: task.id },
    )
    s.store.bumpRevision()
    return { item }
  }

  // action === 'set'
  const existing = input.id
    ? s.botItems.get(input.id)
    : input.number !== undefined
      ? s.botItems.getByNumber(input.number, task.id)
      : undefined
  if (!existing || existing.botId !== task.id) {
    throw new HttpError(404, 'Bot item not found for this Bot.')
  }
  const item = s.botItems.update(
    existing.id,
    input.expectedRevision,
    {
      title: input.title,
      description: input.description,
      doneMeans: input.doneMeans,
      status: input.status,
      waitState: input.waitState,
      needsYou: input.needsYou,
      links: input.links,
    },
    { kind: 'bot', id: task.id },
  )
  s.store.bumpRevision()
  return { item }
}
