/**
 * Lexicographically sortable fractional indexing keys for CRDT list ordering (bookmarks, pins, groups).
 * Allows arbitrary insertions between any two adjacent keys without renumbering siblings.
 */

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const BASE = ALPHABET.length
const MID_CHAR = ALPHABET[Math.floor(BASE / 2)]! // 'V'
const FIRST_CHAR = ALPHABET[0]! // '0'
const LAST_CHAR = ALPHABET[BASE - 1]! // 'z'

function indexOfChar(ch: string): number {
  const idx = ALPHABET.indexOf(ch)
  if (idx < 0) throw new Error(`Invalid fractional order character: ${ch}`)
  return idx
}

/** Generate a key strictly between `a` (exclusive) and `b` (exclusive), where `a < b`. */
export function orderKeyBetween(
  a: string | null | undefined,
  b: string | null | undefined,
): string {
  const left = a ?? ''
  const right = b ?? ''
  if (left && right && left >= right) {
    throw new Error(`Invalid order bounds: left (${left}) must be < right (${right})`)
  }

  let prefix = ''
  let i = 0
  for (;;) {
    const lo = i < left.length ? indexOfChar(left[i]!) : 0
    const hi = i < right.length ? indexOfChar(right[i]!) : BASE
    if (lo === hi) {
      prefix += i < left.length ? left[i]! : FIRST_CHAR
      i++
      continue
    }
    if (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2)
      return prefix + ALPHABET[mid]!
    }
    // Adjacent characters (hi === lo + 1): keep left's char and bisect the suffix strictly > left.
    prefix += i < left.length ? left[i]! : FIRST_CHAR
    i++
    // Now we only need a suffix strictly greater than left.slice(i).
    while (i < left.length) {
      const c = indexOfChar(left[i]!)
      if (c < BASE - 1) {
        const mid = Math.floor((c + BASE) / 2)
        return prefix + ALPHABET[mid]!
      }
      prefix += LAST_CHAR
      i++
    }
    return prefix + MID_CHAR
  }
}

/** Generate `count` evenly spaced initial order keys in ascending lexicographic order. */
export function orderKeysForList(count: number): string[] {
  const result: string[] = []
  let prev: string | null = null
  for (let i = 0; i < count; i++) {
    const key = orderKeyBetween(prev, null)
    result.push(key)
    prev = key
  }
  return result
}
