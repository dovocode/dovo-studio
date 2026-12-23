import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
} from '../../shared/schema.js'
import {
  parseMdxUiBlock,
  type MdxUiBlock,
  type MdxUiNode,
  type MdxUiTone,
} from './mdx-ui-blocks.js'

export const MDX_SIGNAL_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/
export const MDX_SIGNAL_MAX_PER_TASK = 64
export const MDX_SIGNAL_MAX_BYTES = 64 * 1024
export const MDX_SIGNAL_MAX_ACTIONS = 16
export const MDX_SIGNAL_MAX_EVENTS_PER_TASK = 128
export const MDX_SIGNAL_MAX_SLOT_DEPTH = 4

export const mdxSignalKeySchema = maxValue(minValue(Schema.String, 1), 120).pipe(
  Schema.check(Schema.isPattern(MDX_SIGNAL_KEY_PATTERN)),
)
export type MdxSignalKey = Schema.Schema.Type<typeof mdxSignalKeySchema>

const actionEventNameSchema = maxValue(minValue(Schema.String, 1), 80).pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/)),
)

const jsonRecordSchema = Schema.Record(Schema.String, Schema.Unknown)

export const mdxSignalActionHandlerSchema = Schema.Union([
  mutableStruct({
    kind: Schema.Literal('update-signal'),
    patch: Schema.optional(jsonRecordSchema),
    mdx: Schema.optional(maxValue(Schema.String, MDX_SIGNAL_MAX_BYTES)),
    targetKey: Schema.optional(mdxSignalKeySchema),
    confirm: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({
    kind: Schema.Literal('emit-event'),
    name: Schema.optional(actionEventNameSchema),
    confirm: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({
    kind: Schema.Literal('send-prompt'),
    prompt: maxValue(minValue(Schema.String, 1), 4000),
    confirm: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({
    kind: Schema.Literal('mcp-tool'),
    server: maxValue(minValue(Schema.String, 1), 80),
    tool: maxValue(minValue(Schema.String, 1), 160),
    arguments: Schema.optional(jsonRecordSchema),
    resultSignal: Schema.optional(mdxSignalKeySchema),
    resultPointer: Schema.optional(maxValue(Schema.String, 512)),
    resultMdxPointer: Schema.optional(maxValue(Schema.String, 512)),
    confirm: Schema.optional(Schema.Boolean),
  }),
])
export type MdxSignalActionHandler = Schema.Schema.Type<typeof mdxSignalActionHandlerSchema>

export const mdxSignalEntrySchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  key: mdxSignalKeySchema,
  revision: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  value: Schema.optional(Schema.Unknown),
  mdx: Schema.optional(maxValue(Schema.String, MDX_SIGNAL_MAX_BYTES)),
  actions: Schema.optional(Schema.Record(Schema.String, mdxSignalActionHandlerSchema)),
  source: Schema.optional(maxValue(Schema.String, 160)),
  updatedAt: isoDateTime(Schema.String),
})
export type MdxSignalEntry = Schema.Schema.Type<typeof mdxSignalEntrySchema>

export const mdxSignalBindingSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  subscriptionId: maxValue(minValue(Schema.String, 1), 128),
  signalKey: mdxSignalKeySchema,
  pointer: Schema.optional(maxValue(Schema.String, 512)),
  mdxPointer: Schema.optional(maxValue(Schema.String, 512)),
  merge: Schema.optional(Schema.Boolean),
})
export type MdxSignalBinding = Schema.Schema.Type<typeof mdxSignalBindingSchema>

export const mdxSignalEventSchema = mutableStruct({
  seq: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  id: maxValue(minValue(Schema.String, 1), 120),
  taskId: maxValue(minValue(Schema.String, 1), 200),
  key: mdxSignalKeySchema,
  event: actionEventNameSchema,
  payload: Schema.optional(Schema.Unknown),
  createdAt: isoDateTime(Schema.String),
})
export type MdxSignalEvent = Schema.Schema.Type<typeof mdxSignalEventSchema>

export const mdxSignalDispatchRequestSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  key: mdxSignalKeySchema,
  event: actionEventNameSchema,
  payload: Schema.optional(Schema.Unknown),
  confirmed: Schema.optional(Schema.Boolean),
})
export type MdxSignalDispatchRequest = Schema.Schema.Type<typeof mdxSignalDispatchRequestSchema>

export const mdxSignalDispatchResponseSchema = mutableStruct({
  ok: Schema.Boolean,
  requiresConfirmation: Schema.optional(Schema.Boolean),
  handlerKind: Schema.optional(
    Schema.Literals(['update-signal', 'emit-event', 'send-prompt', 'mcp-tool']),
  ),
  summary: Schema.optional(Schema.String),
  signal: Schema.optional(mdxSignalEntrySchema),
  eventId: Schema.optional(Schema.String),
  result: Schema.optional(Schema.Unknown),
})
export type MdxSignalDispatchResponse = Schema.Schema.Type<typeof mdxSignalDispatchResponseSchema>

export const mdxSignalsToolInputSchema = mutableStruct({
  action: Schema.Literals([
    'list',
    'get',
    'set',
    'patch',
    'delete',
    'bind_mcp_event',
    'unbind_mcp_event',
    'read_events',
  ]),
  key: Schema.optional(mdxSignalKeySchema),
  value: Schema.optional(Schema.Unknown),
  patch: Schema.optional(jsonRecordSchema),
  mdx: Schema.optional(maxValue(Schema.String, MDX_SIGNAL_MAX_BYTES)),
  actions: Schema.optional(Schema.Record(Schema.String, mdxSignalActionHandlerSchema)),
  expectedRevision: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
    ),
  ),
  subscriptionId: Schema.optional(maxValue(minValue(Schema.String, 1), 128)),
  pointer: Schema.optional(maxValue(Schema.String, 512)),
  mdxPointer: Schema.optional(maxValue(Schema.String, 512)),
  merge: Schema.optional(Schema.Boolean),
  afterSeq: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
})
export type MdxSignalsToolInput = Schema.Schema.Type<typeof mdxSignalsToolInputSchema>

export const mdxSignalsListResponseSchema = mutableStruct({
  signals: mutableArray(mdxSignalEntrySchema),
  bindings: Schema.optional(mutableArray(mdxSignalBindingSchema)),
})

const FORBIDDEN_POINTER_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor'])

/** Safely resolves a JSON Pointer (e.g. `"/metrics/p95"` or `""`) against an unknown value. */
export function resolveMdxSignalPointer(value: unknown, pointer?: string): unknown {
  if (!pointer || pointer === '/' || pointer === '') return value
  const normalized = pointer.startsWith('/') ? pointer.slice(1) : pointer
  const parts = normalized
    .split('/')
    .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
  let current: unknown = value
  for (const part of parts) {
    if (FORBIDDEN_POINTER_SEGMENTS.has(part)) return undefined
    if (current === null || current === undefined) return undefined
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(part)) return undefined
      const index = Number(part)
      if (!Number.isSafeInteger(index) || index < 0 || index >= current.length) return undefined
      current = current[index]
    } else if (typeof current === 'object') {
      const record = current as Record<string, unknown>
      if (!Object.prototype.hasOwnProperty.call(record, part)) return undefined
      current = record[part]
    } else {
      return undefined
    }
  }
  return current
}

const EXACT_SIGNAL_REF_RE =
  /^\$signal:([A-Za-z0-9][A-Za-z0-9._:-]{0,119})(?:\/([^\s|]+))?(?:\|(.*))?$/
const INLINE_SIGNAL_TEMPLATE_RE =
  /\{\{\s*signal:([A-Za-z0-9][A-Za-z0-9._:-]{0,119})(?:\/([^\s|}]+))?(?:\|([^}]*))?\s*\}\}/g

function formatSignalScalar(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined
  if (typeof raw === 'string') return raw
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw)
  return undefined
}

function lookupSignalValue(
  signals: ReadonlyMap<string, MdxSignalEntry>,
  key: string,
  pointer?: string,
): unknown {
  const entry = signals.get(key)
  if (!entry) return undefined
  return resolveMdxSignalPointer(entry.value, pointer ? `/${pointer}` : undefined)
}

/**
 * Resolves `$signal:key/path|fallback` and `{{signal:key/path|fallback}}` references inside a string.
 * Leaves the fallback (or original literal if no fallback is given) untouched when the signal is absent.
 */
export function resolveMdxSignalString(
  input: string,
  signals: ReadonlyMap<string, MdxSignalEntry>,
): string {
  if (!input.includes('$signal:') && !input.includes('{{')) return input
  const exact = EXACT_SIGNAL_REF_RE.exec(input.trim())
  if (exact) {
    const [, key, pointer, fallback] = exact
    const formatted = formatSignalScalar(lookupSignalValue(signals, key, pointer))
    if (formatted !== undefined) return formatted
    return fallback !== undefined ? fallback : input
  }
  if (!input.includes('{{')) return input
  return input.replace(
    INLINE_SIGNAL_TEMPLATE_RE,
    (match, key: string, pointer?: string, fallback?: string) => {
      const formatted = formatSignalScalar(lookupSignalValue(signals, key, pointer))
      if (formatted !== undefined) return formatted
      return fallback !== undefined ? fallback : match
    },
  )
}

const VALID_TONES = new Set<MdxUiTone>(['neutral', 'info', 'success', 'warning', 'danger'])

function resolvePlainValue(
  value: unknown,
  signals: ReadonlyMap<string, MdxSignalEntry>,
  keyHint?: string,
): unknown {
  if (typeof value === 'string') {
    const resolved = resolveMdxSignalString(value, signals)
    if (keyHint === 'tone' && !VALID_TONES.has(resolved as MdxUiTone)) {
      return VALID_TONES.has(value as MdxUiTone) ? value : 'neutral'
    }
    return resolved
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolvePlainValue(item, signals))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = resolvePlainValue(v, signals, k)
    }
    return out
  }
  return value
}

function resolveNestedArray(
  items: readonly unknown[],
  signals: ReadonlyMap<string, MdxSignalEntry>,
  depth: number,
  ancestors: ReadonlySet<string>,
): unknown[] {
  return items.map((item) => {
    if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>
      const hasNestedNodeField = Object.entries(record).some(
        ([fieldKey, fieldValue]) =>
          (fieldKey === 'children' && Array.isArray(fieldValue)) ||
          (fieldKey === 'cards' && Array.isArray(fieldValue)),
      )
      if (hasNestedNodeField) {
        const nextItem: Record<string, unknown> = {}
        for (const [fieldKey, fieldValue] of Object.entries(record)) {
          if (fieldKey === 'children' && Array.isArray(fieldValue)) {
            nextItem[fieldKey] = resolveNodeList(
              fieldValue as MdxUiNode[],
              signals,
              depth,
              ancestors,
            )
          } else if (fieldKey === 'cards' && Array.isArray(fieldValue)) {
            nextItem[fieldKey] = resolveNestedArray(fieldValue, signals, depth, ancestors)
          } else {
            nextItem[fieldKey] = resolvePlainValue(fieldValue, signals, fieldKey)
          }
        }
        return nextItem
      }
    }
    return resolvePlainValue(item, signals)
  })
}

function resolveNodeList(
  nodes: readonly MdxUiNode[],
  signals: ReadonlyMap<string, MdxSignalEntry>,
  depth: number,
  ancestors: ReadonlySet<string>,
): MdxUiNode[] {
  const result: MdxUiNode[] = []
  for (const node of nodes) {
    if (node.kind === 'slot') {
      const entry = signals.get(node.name)
      const liveMdx = entry?.mdx?.trim()
      if (liveMdx && depth < MDX_SIGNAL_MAX_SLOT_DEPTH && !ancestors.has(node.name)) {
        const parsed = parseMdxUiBlock(liveMdx, { allowMixedMarkdown: true })
        if (parsed && parsed.nodes.length > 0) {
          const nextAncestors = new Set(ancestors)
          nextAncestors.add(node.name)
          const resolvedChildren = resolveNodeList(parsed.nodes, signals, depth + 1, nextAncestors)
          result.push({
            ...node,
            liveRevision: entry?.revision,
            resolvedChildren,
          })
          continue
        }
      }
      // If no live MDX is present, resolve signal references inside fallback children (or value string).
      const resolvedFallback = resolveNodeList(node.children, signals, depth + 1, ancestors)
      const scalarFallback =
        entry?.value !== undefined
          ? formatSignalScalar(resolveMdxSignalPointer(entry.value, node.pointer))
          : undefined
      result.push({
        ...node,
        liveRevision: entry?.revision,
        resolvedText: scalarFallback,
        children: resolvedFallback,
      })
      continue
    }

    // Resolve nested child arrays on container nodes while recursively resolving string bindings.
    const nextRecord: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node)) {
      if ((k === 'children' || k === 'findings') && Array.isArray(v)) {
        nextRecord[k] = resolveNodeList(v as MdxUiNode[], signals, depth, ancestors)
      } else if ((k === 'proNodes' || k === 'conNodes') && Array.isArray(v)) {
        nextRecord[k] = v.map((group) =>
          Array.isArray(group)
            ? resolveNodeList(group as MdxUiNode[], signals, depth, ancestors)
            : group,
        )
      } else if (Array.isArray(v) && node.kind !== 'file-tree') {
        nextRecord[k] = resolveNestedArray(v, signals, depth, ancestors)
      } else if (k === 'kind') {
        nextRecord[k] = v
      } else {
        nextRecord[k] = resolvePlainValue(v, signals, k)
      }
    }
    result.push(nextRecord as MdxUiNode)
  }
  return result
}

/**
 * Purely resolves all `<Slot>` substitutions and `$signal:key/path` bindings in a parsed `MdxUiBlock`.
 * Returns the original block reference unchanged when `signals` is empty.
 */
export function resolveMdxUiBlock(
  block: MdxUiBlock,
  signals: ReadonlyMap<string, MdxSignalEntry> | undefined,
): MdxUiBlock {
  if (!signals || signals.size === 0) return block
  return {
    ...block,
    nodes: resolveNodeList(block.nodes, signals, 0, new Set()),
  }
}

/** Builds a lookup Map from a snapshot signal array scoped to a single thread. */
export function indexTaskMdxSignals(
  entries: readonly MdxSignalEntry[] | undefined,
  taskId: string | undefined,
): ReadonlyMap<string, MdxSignalEntry> {
  const map = new Map<string, MdxSignalEntry>()
  if (!entries || !taskId) return map
  for (const entry of entries) {
    if (entry.taskId === taskId) map.set(entry.key, entry)
  }
  return map
}
