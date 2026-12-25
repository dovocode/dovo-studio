import { compareVersions, type StateVersion } from '@dovo/durable-connections'
import type { ScopedSettingsValue } from '@dovo/protocol'
import { createHash, randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

/**
 * Item-level merges for shared settings.
 *
 * Replicas exchange one immutable version per category, and the newest version wins. A save also
 * names the items which it changed, inside its change ID. Runtimes use those names to combine
 * concurrent saves of one category into a new version. The change ID is opaque to older clients
 * and runtimes, so they store and forward it unchanged. A version without item names (an older
 * client, a restore, or a very large edit) replaces the complete category, as before.
 */
const PREFIX = 'items:'
const ITEM_LENGTH = 5
/** A change ID holds 100 characters: the prefix, a 16 character nonce, a colon and the items. */
const MAX_ITEMS = Math.floor((100 - PREFIX.length - 16 - 1) / ITEM_LENGTH)

type ItemCategory = 'agents' | 'prompts' | 'resources' | 'taskDefaults' | 'taskBehavior'
const itemCategories: readonly ItemCategory[] = [
  'agents',
  'prompts',
  'resources',
  'taskDefaults',
  'taskBehavior',
]
const isItemCategory = (value: string | undefined): value is ItemCategory =>
  itemCategories.some((category) => category === value)

/** Access fields describe one decision. Never combine them from two computers. */
const accessFields = ['permission', 'approvalPolicy', 'sandboxMode'] as const
const resourceLists = ['hooks', 'mcpServers', 'skills', 'plugins'] as const

const digest = (value: string, length: number) =>
  createHash('sha256').update(value).digest('base64url').slice(0, length)
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, canonical(item)]),
  )
}
const same = (a: unknown, b: unknown) => isDeepStrictEqual(canonical(a), canonical(b))

type Item = { list?: string; id: string; value: unknown }
const itemName = (category: ItemCategory, item: Pick<Item, 'list' | 'id'>) =>
  digest(JSON.stringify([category, item.list ?? null, item.id]), ITEM_LENGTH)
const orderName = (category: ItemCategory, list: string) =>
  digest(JSON.stringify([category, list, 'order', true]), ITEM_LENGTH)

function listsOf(category: ItemCategory, value: ScopedSettingsValue): Map<string, Item[]> {
  const keyed = <T>(list: string, items: readonly T[] | undefined, id: (item: T) => string) =>
    [list, (items ?? []).map((item) => ({ list, id: id(item), value: item }))] as const
  if (category === 'agents') return new Map([keyed('agents', value.agents, (agent) => agent.id)])
  if (category === 'prompts')
    return new Map([keyed('prompts', value.prompts, (prompt) => prompt.id)])
  if (category === 'resources')
    return new Map(
      resourceLists.map((list) =>
        keyed<{ name: string }>(list, value.resources?.[list], (item) => item.name),
      ),
    )
  return new Map()
}
function fieldsOf(category: ItemCategory, value: ScopedSettingsValue): Item[] {
  if (category === 'resources')
    return value.resources?.additionalInstructions === undefined
      ? []
      : [{ id: 'additionalInstructions', value: value.resources.additionalInstructions }]
  if (category !== 'taskDefaults' && category !== 'taskBehavior') return []
  const entries = Object.entries(value[category] ?? {}).filter(([, item]) => item !== undefined)
  if (category === 'taskBehavior') return entries.map(([id, item]) => ({ id, value: item }))
  const isAccess = (id: string) => accessFields.some((field) => field === id)
  const access = entries.filter(([id]) => isAccess(id))
  return [
    ...entries.filter(([id]) => !isAccess(id)).map(([id, item]) => ({ id, value: item })),
    ...(access.length ? [{ id: 'access', value: Object.fromEntries(access) }] : []),
  ]
}
function itemsOf(category: ItemCategory, value: ScopedSettingsValue) {
  const items = [...fieldsOf(category, value), ...[...listsOf(category, value).values()].flat()]
  return new Map(items.map((item) => [itemName(category, item), item]))
}

function changedItems(
  category: ItemCategory,
  before: ScopedSettingsValue,
  after: ScopedSettingsValue,
) {
  const previous = itemsOf(category, before)
  const next = itemsOf(category, after)
  const changed = [...new Set([...previous.keys(), ...next.keys()])].filter(
    (name) => !same(previous.get(name)?.value, next.get(name)?.value),
  )
  const oldLists = listsOf(category, before)
  for (const [list, items] of listsOf(category, after)) {
    const ids = items.map((item) => item.id)
    const old = (oldLists.get(list) ?? []).map((item) => item.id)
    if (
      !isDeepStrictEqual(
        ids.filter((id) => old.includes(id)),
        old.filter((id) => ids.includes(id)),
      )
    )
      changed.push(orderName(category, list))
  }
  return changed
}

/** Names the edited items of one save. A save with too many items replaces its categories. */
export function settingsChangeId(before: ScopedSettingsValue, after: ScopedSettingsValue) {
  const items = itemCategories.flatMap((category) => changedItems(category, before, after))
  const nonce = randomBytes(12).toString('base64url')
  return items.length > MAX_ITEMS ? nonce : `${PREFIX}${nonce}:${items.join('')}`
}
/** Undefined for a version which replaces the complete category. */
function claimedItems(changeId: string): string[] | undefined {
  const match = /^items:[\w-]{16}:((?:[\w-]{5})*)$/.exec(changeId)
  return match ? (match[1]?.match(/.{5}/g) ?? []) : undefined
}

function build(
  category: ItemCategory,
  base: ScopedSettingsValue,
  items: readonly Item[],
  orders: ReadonlyMap<string, readonly string[]>,
): ScopedSettingsValue {
  const fields = Object.fromEntries(
    items
      .filter((item) => item.list === undefined)
      .flatMap((item) =>
        item.id === 'access' && item.value && typeof item.value === 'object'
          ? Object.entries(item.value)
          : [[item.id, item.value] as const],
      ),
  )
  const list = (name: string) => {
    const order = orders.get(name) ?? []
    const position = (item: Item) => {
      const index = order.indexOf(item.id)
      return index < 0 ? order.length : index
    }
    return items
      .filter((item) => item.list === name)
      .sort((a, b) => position(a) - position(b))
      .map((item) => item.value)
  }
  let value: unknown
  if (category === 'agents' || category === 'prompts') value = list(category)
  else if (category === 'resources')
    value = {
      ...fields,
      ...Object.fromEntries(
        resourceLists.flatMap((name) => {
          const next = list(name)
          const required = name === 'mcpServers' || name === 'skills'
          // An absent optional list differs from an empty one: older clients omit `plugins`.
          return required || next.length || base.resources?.[name] ? [[name, next] as const] : []
        }),
      ),
    }
  else value = fields
  // Every item came from a decoded version of this category.
  return { [category]: value } as ScopedSettingsValue
}

function resolveCategory(
  category: ItemCategory,
  versions: readonly StateVersion<ScopedSettingsValue>[],
): ScopedSettingsValue | undefined {
  const winner = versions.at(-1)
  if (!winner || winner.deleted) return undefined
  const whole = versions.map((version) => !claimedItems(version.changeId)).lastIndexOf(true)
  const claiming = versions.slice(whole + 1)
  if (claiming.length < 2) return { [category]: winner.value[category] }
  const items = itemsOf(category, winner.value)
  const orders = new Map(
    [...listsOf(category, winner.value)].map(([list, entries]) => [
      list,
      entries.map((item) => item.id),
    ]),
  )
  for (const version of claiming) {
    if (version.deleted) continue
    const own = itemsOf(category, version.value)
    const claims = new Set(claimedItems(version.changeId))
    for (const name of claims) {
      const item = own.get(name)
      if (item) items.set(name, item)
      else items.delete(name)
    }
    for (const [list, entries] of listsOf(category, version.value))
      if (claims.has(orderName(category, list)))
        orders.set(
          list,
          entries.map((item) => item.id),
        )
  }
  // Undefined inherits a value. An empty category overrides it.
  if (!items.size && winner.value[category] === undefined) return {}
  return build(category, winner.value, [...items.values()], orders)
}

/**
 * Versions which combine concurrent item edits, or none when every category is complete. The
 * result depends only on the given versions, so paired runtimes create the same version.
 */
export function mergedSettingItems(
  versions: readonly StateVersion<ScopedSettingsValue>[],
): StateVersion<ScopedSettingsValue>[] {
  const groups = new Map<string, StateVersion<ScopedSettingsValue>[]>()
  const complete = new Map<string, StateVersion<ScopedSettingsValue>[]>()
  for (const version of versions) {
    const [key = '', category] = version.key.split('\n')
    if (category === undefined) complete.set(key, [...(complete.get(key) ?? []), version])
    else if (isItemCategory(category))
      groups.set(version.key, [...(groups.get(version.key) ?? []), version])
  }
  return [...groups].flatMap(([key, group]): StateVersion<ScopedSettingsValue>[] => {
    const [settingsKey = '', category] = key.split('\n')
    if (!isItemCategory(category)) return []
    const ordered = [...group, ...(complete.get(settingsKey) ?? [])].sort(compareVersions)
    const winner = ordered.at(-1)
    const value = resolveCategory(category, ordered)
    if (!winner || winner.deleted || !value || same(value, { [category]: winner.value[category] }))
      return []
    return [
      {
        key,
        updatedAt: winner.updatedAt + 1,
        changeId: `${PREFIX}${digest(JSON.stringify(canonical(value)), 16)}:`,
        deleted: false,
        value,
      },
    ]
  })
}
