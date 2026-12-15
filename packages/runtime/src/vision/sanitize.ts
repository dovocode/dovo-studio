/**
 * Sanitize non-standard JSON floating-point tokens (`-nan`, `nan`, `NaN`, `inf`, `-inf`,
 * `Infinity`, `-Infinity`) that Cactus 4.0.0 Mirage occasionally emits in numeric fields
 * (for example, `"score":-nan` on tall screenshots with edge-touching bounding boxes).
 *
 * String literals are preserved verbatim so text containing `"nan"` or `"-nan"` is untouched.
 */
export function sanitizeCactusJson(raw: string): string {
  if (!/(?:nan|inf)/i.test(raw)) return raw
  let out = ''
  let i = 0
  const len = raw.length
  while (i < len) {
    const ch = raw[i]
    if (ch === '"') {
      const start = i
      i++
      while (i < len) {
        const c = raw[i]
        if (c === '\\') {
          i += 2
          continue
        }
        if (c === '"') {
          i++
          break
        }
        i++
      }
      out += raw.slice(start, i)
      continue
    }
    const slice = raw.slice(i)
    const match = /^(?:-?(?:nan|infinity|inf))\b/i.exec(slice)
    if (match) {
      const prev = i > 0 ? raw[i - 1] : ''
      if (prev === '' || prev === ':' || prev === ',' || prev === '[' || /\s/.test(prev)) {
        out += 'null'
        i += match[0].length
        continue
      }
    }
    out += ch
    i++
  }
  return out
}
