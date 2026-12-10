import { createHash } from 'node:crypto'
import { parseStudioReference } from '@dovo/protocol'

/** Opaque, bounded reference; ownership is always checked against the parent's saved watches. */
export function targetedChildId(watch: { runtimeId: string; threadId: string }) {
  return `target:${createHash('sha256')
    .update(JSON.stringify([watch.runtimeId, watch.threadId]))
    .digest('hex')}`
}

/** Match either the opaque `target:<hash>` ID or an explicit `studio:<runtime>:thread:<id>` reference
 * against an owned delegated watch on this runtime. */
export function matchesTargetedChild(
  localRuntimeId: string,
  watch: { runtimeId: string; threadId: string },
  candidate: string,
): boolean {
  if (targetedChildId(watch) === candidate) return true
  const parsed = parseStudioReference(candidate)
  if (!parsed || parsed.kind !== 'thread' || parsed.id !== watch.threadId) return false
  return (
    parsed.runtimeId === watch.runtimeId ||
    (watch.runtimeId === 'local' && parsed.runtimeId === localRuntimeId) ||
    (parsed.runtimeId === 'local' && watch.runtimeId === localRuntimeId)
  )
}
