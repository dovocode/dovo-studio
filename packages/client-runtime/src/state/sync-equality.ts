/** Fast structural equality utilities replacing repeated JSON.stringify diffs on sync polling paths. */

export function sameStringArray(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function sameFlatRecord(
  a: Readonly<Record<string, unknown>> | undefined,
  b: Readonly<Record<string, unknown>> | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (let i = 0; i < keysA.length; i++) {
    const key = keysA[i]!
    if (!Object.hasOwn(b, key)) return false
    const va = a[key]
    const vb = b[key]
    if (Object.is(va, vb)) continue
    if (Array.isArray(va) && Array.isArray(vb)) {
      if (va.length !== vb.length) return false
      for (let j = 0; j < va.length; j++) {
        if (!sameSyncValue(va[j], vb[j])) return false
      }
      continue
    }
    if (va && vb && typeof va === 'object' && typeof vb === 'object') {
      if (!sameFlatRecord(va as Record<string, unknown>, vb as Record<string, unknown>))
        return false
      continue
    }
    return false
  }
  return true
}

export function sameSyncValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!sameSyncValue(a[i], b[i])) return false
    }
    return true
  }
  return sameFlatRecord(a as Record<string, unknown>, b as Record<string, unknown>)
}
