import { createHash } from 'node:crypto'
import { decode, readVersionSchema } from '@dovo/protocol'
import { Schema } from 'effect'

const readVersions = new WeakMap<object, WeakMap<object, { value: unknown; readVersion: string }>>()

/** Compare only after ordinary account/destination guards and cache reads complete. */
export function conditionalRead<T, I>(
  input: Record<string, unknown>,
  result: unknown,
  schema: Schema.Codec<T, I>,
) {
  if (input.conditional !== true) return result
  const known = decode(Schema.UndefinedOr(readVersionSchema), input.knownVersion)
  if (result && typeof result === 'object') {
    const bySchema = readVersions.get(result)
    const cached = bySchema?.get(schema as object)
    if (cached) {
      return known === cached.readVersion
        ? { unchanged: true as const, readVersion: cached.readVersion }
        : { value: cached.value as T, readVersion: cached.readVersion }
    }
  }
  // Apply defaults consistently on both the first load and the persisted cache read.
  const value = decode(schema, result)
  const canonical = JSON.stringify(value, (key, field: unknown) =>
    key === 'stale' && field === false
      ? undefined
      : field && typeof field === 'object' && !Array.isArray(field)
        ? Object.fromEntries(Object.entries(field).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : field,
  )
  const readVersion = createHash('sha256').update(canonical).digest('hex')
  if (result && typeof result === 'object') {
    let bySchema = readVersions.get(result)
    if (!bySchema) {
      bySchema = new WeakMap()
      readVersions.set(result, bySchema)
    }
    bySchema.set(schema as object, { value, readVersion })
  }
  return known === readVersion ? { unchanged: true as const, readVersion } : { value, readVersion }
}
