/** Compare selected values with Object.is, or plain records field by field with Object.is. */
export function sameShallowFields<A>(previous: A, next: A): boolean {
  if (Object.is(previous, next)) return true
  if (
    previous === null ||
    next === null ||
    typeof previous !== 'object' ||
    typeof next !== 'object' ||
    Array.isArray(previous) ||
    Array.isArray(next)
  ) {
    return false
  }
  const previousProto = Object.getPrototypeOf(previous)
  const nextProto = Object.getPrototypeOf(next)
  if (
    (previousProto !== Object.prototype && previousProto !== null) ||
    (nextProto !== Object.prototype && nextProto !== null)
  ) {
    return false
  }
  const previousRecord = previous as Record<PropertyKey, unknown>
  const nextRecord = next as Record<PropertyKey, unknown>
  const keys = Object.keys(nextRecord)
  if (Object.keys(previousRecord).length !== keys.length) return false
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    if (!Object.prototype.hasOwnProperty.call(previousRecord, key)) return false
    if (!Object.is(previousRecord[key], nextRecord[key])) return false
  }
  return true
}
