import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../shared/schema.js'

export const wireIdTableEnvelopeSchema = mutableStruct({
  format: Schema.Literal('dovo-id-table-v1'),
  table: mutableArray(Schema.String),
  payload: Schema.Unknown,
})
export type WireIdTableEnvelope = Schema.Schema.Type<typeof wireIdTableEnvelopeSchema>

const MIN_INTERN_LENGTH = 14
const REF_MARKER = '$id'

/** Compact wire payload by interning repeated long strings (UUIDs, repo paths, task IDs)
 * into a deduplicated integer lookup table. Only strings seen >= 2 times are interned so
 * small payloads never grow. */
export function encodeWithIdTable(value: unknown): WireIdTableEnvelope {
  const counts = new Map<string, number>()

  function countStrings(node: unknown) {
    if (typeof node === 'string') {
      if (node.length >= MIN_INTERN_LENGTH) {
        counts.set(node, (counts.get(node) ?? 0) + 1)
      }
      return
    }
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) countStrings(item)
      return
    }
    for (const v of Object.values(node as Record<string, unknown>)) {
      countStrings(v)
    }
  }

  countStrings(value)

  const table: string[] = []
  const indexByString = new Map<string, number>()
  for (const [str, count] of counts.entries()) {
    if (count >= 2) {
      indexByString.set(str, table.length)
      table.push(str)
    }
  }

  function replace(node: unknown): unknown {
    if (typeof node === 'string') {
      const idx = indexByString.get(node)
      return idx !== undefined ? { [REF_MARKER]: idx } : node
    }
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(replace)
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = replace(v)
    }
    return out
  }

  return {
    format: 'dovo-id-table-v1',
    table,
    payload: replace(value),
  }
}

/** Restore a payload encoded with `encodeWithIdTable`. */
export function decodeWithIdTable<T = unknown>(envelope: WireIdTableEnvelope): T {
  const { table, payload } = envelope
  function restore(node: unknown): unknown {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(restore)
    const rec = node as Record<string, unknown>
    const keys = Object.keys(rec)
    if (keys.length === 1 && keys[0] === REF_MARKER && typeof rec[REF_MARKER] === 'number') {
      const idx = rec[REF_MARKER]
      return idx >= 0 && idx < table.length ? table[idx] : node
    }
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(rec)) {
      out[k] = restore(v)
    }
    return out
  }
  return restore(payload) as T
}
