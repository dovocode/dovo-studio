export interface TerminalUrlMatch {
  url: string
  start: number
  end: number
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`\u0000-\u001f]+/gi
const TRAILING_PUNCTUATION = /[.,;:!?'"]+$/

function trimBalancedTrailing(raw: string): string {
  let value = raw.replace(TRAILING_PUNCTUATION, '')
  while (value.endsWith(')') || value.endsWith(']') || value.endsWith('}')) {
    const close = value[value.length - 1]!
    const open = close === ')' ? '(' : close === ']' ? '[' : '{'
    let openCount = 0
    let closeCount = 0
    for (const ch of value) {
      if (ch === open) openCount++
      else if (ch === close) closeCount++
    }
    if (closeCount > openCount) {
      value = value.slice(0, -1).replace(TRAILING_PUNCTUATION, '')
    } else {
      break
    }
  }
  return value
}

/** Validate and return clickable http(s) URLs detected in a terminal text line (#73). */
export function extractTerminalUrls(line: string): TerminalUrlMatch[] {
  if (!line || (!line.includes('http://') && !line.includes('https://'))) return []
  const matches: TerminalUrlMatch[] = []
  URL_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = URL_PATTERN.exec(line)) !== null) {
    const cleaned = trimBalancedTrailing(match[0])
    if (!cleaned) continue
    try {
      const parsed = new URL(cleaned)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue
    } catch {
      continue
    }
    matches.push({
      url: cleaned,
      start: match.index,
      end: match.index + cleaned.length,
    })
  }
  return matches
}

/** Find the clickable http(s) URL under a zero-based character column in a terminal line (#73). */
export function terminalUrlAtColumn(line: string, column: number): string | undefined {
  if (column < 0) return undefined
  for (const hit of extractTerminalUrls(line)) {
    if (column >= hit.start && column < hit.end) return hit.url
  }
  return undefined
}
