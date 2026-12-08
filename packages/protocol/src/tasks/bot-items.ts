import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  uuidSchema,
} from '../shared/schema.js'

export const botItemStatusSchema = Schema.Literals([
  'needs-you',
  'in-progress',
  'waiting',
  'planned',
  'done',
  'canceled',
])
export type BotItemStatus = Schema.Schema.Type<typeof botItemStatusSchema>

export const botItemWaitReasonSchema = Schema.Literals([
  'quota-reset',
  'pipeline',
  'approval',
  'capacity',
  'external',
])
export type BotItemWaitReason = Schema.Schema.Type<typeof botItemWaitReasonSchema>

export const botItemWaitStateSchema = mutableStruct({
  reason: botItemWaitReasonSchema,
  label: maxValue(minValue(Schema.String, 1), 240),
  until: Schema.optional(isoDateTime(Schema.String)),
  autoManaged: Schema.Boolean,
})
export type BotItemWaitState = Schema.Schema.Type<typeof botItemWaitStateSchema>

export const botItemOptionSchema = mutableStruct({
  value: maxValue(minValue(Schema.String, 1), 120),
  label: maxValue(minValue(Schema.String, 1), 160),
  description: Schema.optional(maxValue(Schema.String, 400)),
  recommended: Schema.optional(Schema.Boolean),
})

export const botItemNeedsYouSchema = mutableStruct({
  comment: Schema.optional(maxValue(Schema.String, 2000)),
  prompt: Schema.optional(
    mutableStruct({
      ask: maxValue(minValue(Schema.String, 1), 1000),
      options: maxValue(mutableArray(botItemOptionSchema), 12),
      multi: Schema.optional(Schema.Boolean),
      allowCustom: Schema.optional(Schema.Boolean),
    }),
  ),
  /** Optional A2UI v1.0 surface key published in the Bot's thread for rich interactive decisions. */
  a2uiSurfaceKey: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
})
export type BotItemNeedsYou = Schema.Schema.Type<typeof botItemNeedsYouSchema>

export const botItemLinkSchema = mutableStruct({
  kind: Schema.Literals(['worker', 'run', 'pr', 'issue', 'thread', 'url']),
  target: maxValue(minValue(Schema.String, 1), 2048),
  label: maxValue(minValue(Schema.String, 1), 200),
})
export type BotItemLink = Schema.Schema.Type<typeof botItemLinkSchema>

export const botItemAssigneeSchema = Schema.Union([
  mutableStruct({ kind: Schema.Literal('owner') }),
  mutableStruct({
    kind: Schema.Literal('bot'),
    botId: maxValue(minValue(Schema.String, 1), 200),
  }),
])
export type BotItemAssignee = Schema.Schema.Type<typeof botItemAssigneeSchema>

export const botItemSchema = mutableStruct({
  id: uuidSchema,
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  botId: maxValue(minValue(Schema.String, 1), 200),
  title: maxValue(minValue(Schema.String, 1), 200),
  description: maxValue(Schema.String, 8000),
  doneMeans: maxValue(Schema.String, 2000),
  status: botItemStatusSchema,
  waitState: Schema.optional(botItemWaitStateSchema),
  needsYou: Schema.optional(botItemNeedsYouSchema),
  links: maxValue(mutableArray(botItemLinkSchema), 32),
  assignee: botItemAssigneeSchema,
  revision: uuidSchema,
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
  closedAt: Schema.optional(isoDateTime(Schema.String)),
})
export type BotItem = Schema.Schema.Type<typeof botItemSchema>

export const botItemEventSchema = mutableStruct({
  id: uuidSchema,
  itemId: uuidSchema,
  actorKind: Schema.Literals(['owner', 'bot', 'runtime']),
  actorId: maxValue(minValue(Schema.String, 1), 200),
  eventType: Schema.Literals([
    'created',
    'updated',
    'auto-wait',
    'auto-resume',
    'resolved',
    'reassigned',
    'reopened',
  ]),
  summary: maxValue(minValue(Schema.String, 1), 1000),
  createdAt: isoDateTime(Schema.String),
})
export type BotItemEvent = Schema.Schema.Type<typeof botItemEventSchema>

export function isBotItemTerminal(status: BotItemStatus): boolean {
  return status === 'done' || status === 'canceled'
}

export interface BotItemPatch {
  title?: string
  description?: string
  doneMeans?: string
  status?: BotItemStatus
  waitState?: BotItemWaitState | null
  needsYou?: BotItemNeedsYou | null
  links?: BotItemLink[]
}

export type BotItemTransitionResult =
  | { ok: true; item: BotItem; changed: boolean }
  | { ok: false; reason: 'stale-revision' | 'terminal-status' }

/** Apply a compare-and-set update to a Bot Item. Mirrors `BotItems.applyUpdate` in Lean 4. */
export function applyBotItemUpdate(
  current: BotItem,
  expectedRevision: string | undefined,
  patch: BotItemPatch,
  nextRevision: string,
  nowIso: string,
): BotItemTransitionResult {
  if (expectedRevision !== undefined && expectedRevision !== current.revision) {
    return { ok: false, reason: 'stale-revision' }
  }
  const nextStatus = patch.status ?? current.status
  const nextWaitState =
    patch.waitState === null
      ? undefined
      : patch.waitState !== undefined
        ? patch.waitState
        : nextStatus === 'waiting'
          ? current.waitState
          : undefined
  const nextNeedsYou =
    patch.needsYou === null
      ? undefined
      : patch.needsYou !== undefined
        ? patch.needsYou
        : nextStatus === 'needs-you'
          ? current.needsYou
          : undefined
  const nextClosedAt = isBotItemTerminal(nextStatus) ? (current.closedAt ?? nowIso) : undefined

  const next: BotItem = {
    ...current,
    title: patch.title !== undefined ? patch.title.trim() : current.title,
    description: patch.description !== undefined ? patch.description : current.description,
    doneMeans: patch.doneMeans !== undefined ? patch.doneMeans : current.doneMeans,
    status: nextStatus,
    ...(nextWaitState ? { waitState: nextWaitState } : {}),
    ...(nextNeedsYou ? { needsYou: nextNeedsYou } : {}),
    links: patch.links !== undefined ? patch.links : current.links,
    revision: nextRevision,
    updatedAt: nowIso,
    ...(nextClosedAt ? { closedAt: nextClosedAt } : {}),
  }
  if (!nextWaitState) delete next.waitState
  if (!nextNeedsYou) delete next.needsYou
  if (!nextClosedAt) delete next.closedAt

  return { ok: true, item: next, changed: true }
}

/** Reconcile automatic worker waits (quota, CI, capacity).
 * Never overwrites `needs-you`, manual `waiting`, `done`, or `canceled`.
 * Mirrors `BotItems.applyAutoWait` in Lean 4. */
export function applyBotItemAutoWait(
  current: BotItem,
  allLinkedWorkersWaiting: boolean,
  waitState: Omit<BotItemWaitState, 'autoManaged'> | undefined,
  nextRevision: string,
  nowIso: string,
): { item: BotItem; transition: 'none' | 'auto-wait' | 'auto-resume' } {
  if (
    current.status === 'needs-you' ||
    current.status === 'planned' ||
    isBotItemTerminal(current.status)
  ) {
    return { item: current, transition: 'none' }
  }
  if (current.status === 'waiting' && current.waitState?.autoManaged === false) {
    return { item: current, transition: 'none' }
  }
  if (allLinkedWorkersWaiting && waitState) {
    if (
      current.status === 'waiting' &&
      current.waitState?.autoManaged === true &&
      current.waitState.reason === waitState.reason &&
      current.waitState.label === waitState.label &&
      current.waitState.until === waitState.until
    ) {
      return { item: current, transition: 'none' }
    }
    return {
      transition: 'auto-wait',
      item: {
        ...current,
        status: 'waiting',
        waitState: { ...waitState, autoManaged: true },
        revision: nextRevision,
        updatedAt: nowIso,
      },
    }
  }
  if (!allLinkedWorkersWaiting && current.status === 'waiting' && current.waitState?.autoManaged) {
    const next: BotItem = {
      ...current,
      status: 'in-progress',
      revision: nextRevision,
      updatedAt: nowIso,
    }
    delete next.waitState
    return { transition: 'auto-resume', item: next }
  }
  return { item: current, transition: 'none' }
}

export type BotItemReassignResult =
  | { ok: true; item: BotItem; emitHandoffWakeup: boolean }
  | { ok: false; reason: 'stale-revision' | 'terminal-status' }

/** Reassign an open item to the owner (0 wake-ups) or another Bot on the same computer (1 wake-up).
 * Mirrors `BotItems.applyReassign` in Lean 4. */
export function applyBotItemReassign(
  current: BotItem,
  target: BotItemAssignee,
  expectedRevision: string | undefined,
  nextRevision: string,
  nowIso: string,
): BotItemReassignResult {
  if (expectedRevision !== undefined && expectedRevision !== current.revision) {
    return { ok: false, reason: 'stale-revision' }
  }
  if (isBotItemTerminal(current.status)) {
    return { ok: false, reason: 'terminal-status' }
  }
  const emitHandoffWakeup = target.kind === 'bot' && target.botId !== current.botId
  const nextBotId = target.kind === 'bot' ? target.botId : current.botId
  return {
    ok: true,
    emitHandoffWakeup,
    item: {
      ...current,
      botId: nextBotId,
      assignee: target,
      revision: nextRevision,
      updatedAt: nowIso,
    },
  }
}

export function groupBotItemsForHome(items: readonly BotItem[]) {
  const byUpdatedDesc = (a: BotItem, b: BotItem) =>
    b.updatedAt.localeCompare(a.updatedAt) || b.number - a.number
  return {
    needsYou: items.filter((item) => item.status === 'needs-you').sort(byUpdatedDesc),
    inProgress: items.filter((item) => item.status === 'in-progress').sort(byUpdatedDesc),
    waiting: items.filter((item) => item.status === 'waiting').sort(byUpdatedDesc),
    planned: items.filter((item) => item.status === 'planned').sort(byUpdatedDesc),
    closed: items.filter((item) => isBotItemTerminal(item.status)).sort(byUpdatedDesc),
  }
}
