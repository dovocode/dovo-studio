/** A reference keeps the prompt small. The full response remains in its source thread. */
export function responseReply(message: { id: string; text: string }) {
  const text = message.text.trim()
  const quote = text.slice(0, 500)
  return responseSelectionReply(message.id, quote + (text.length > 500 ? '\n…' : ''))
}

export function responseSelectionReply(messageId: string, selection: string, comment = '') {
  const note = comment.trim()
  return `[Reply to assistant message ${JSON.stringify(messageId)}. Use conversation_read with this messageId for more context.]\n${selection
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}\n\n${note ? note + '\n\n' : ''}`
}

export type UserMessageQuoteSegment =
  | { kind: 'text'; text: string }
  | { kind: 'quote'; quote: string; messageId?: string; label?: string }

const REPLY_HEADER_RE =
  /^\[Reply to assistant message "([^"\n]+)"(?:\. Use conversation_read with this messageId for more context\.)?\]$/
const LEGACY_REPLY_HEADER_RE = /^\[Replying to earlier response ([^\]]+)\]$/
const CITED_HEADER_RE = /^\[(Cited from (?:proposed plan|response)(?:\s*[—-]\s*[^\]]+)?)\]$/
const QUOTE_LINE_RE = /^>[ \t]?(.*)$/

function parseQuoteHeader(line: string): { messageId?: string; label: string } | null {
  const reply = REPLY_HEADER_RE.exec(line)
  if (reply) return { messageId: reply[1], label: 'Reply' }
  const legacy = LEGACY_REPLY_HEADER_RE.exec(line)
  if (legacy) return { messageId: legacy[1]?.trim(), label: 'Reply' }
  const cited = CITED_HEADER_RE.exec(line)
  if (cited) return { label: cited[1]! }
  return null
}

/**
 * Split a user message into plain text and structured quote blocks so UI surfaces can render
 * reply/citation quotes cleanly without exposing internal agent-prompt boilerplate.
 */
export function parseUserMessageQuotes(text: string): UserMessageQuoteSegment[] {
  if (!text) return []
  const normalized = text.replace(/\r\n/g, '\n')
  if (!normalized.includes('>') && !normalized.includes('[Reply to assistant message ')) {
    return [{ kind: 'text', text }]
  }

  const lines = normalized.split('\n')
  const segments: UserMessageQuoteSegment[] = []
  let textLines: string[] = []

  const flushText = () => {
    while (textLines.length && textLines[0]?.trim() === '') textLines.shift()
    while (textLines.length && textLines[textLines.length - 1]?.trim() === '') textLines.pop()
    if (textLines.length) {
      segments.push({ kind: 'text', text: textLines.join('\n') })
      textLines = []
    }
  }

  let index = 0
  while (index < lines.length) {
    const line = lines[index] ?? ''
    const header = parseQuoteHeader(line.trim())
    if (header) {
      let cursor = index + 1
      const quoted: string[] = []
      while (cursor < lines.length) {
        const match = QUOTE_LINE_RE.exec(lines[cursor] ?? '')
        if (!match) break
        quoted.push(match[1] ?? '')
        cursor++
      }
      if (quoted.length > 0) {
        flushText()
        segments.push({
          kind: 'quote',
          quote: quoted.join('\n').trim(),
          ...(header.messageId ? { messageId: header.messageId } : {}),
          label: header.label,
        })
        index = cursor
        continue
      }
    }

    const quoteMatch = QUOTE_LINE_RE.exec(line)
    if (quoteMatch) {
      const quoted: string[] = [quoteMatch[1] ?? '']
      let cursor = index + 1
      while (cursor < lines.length) {
        const nextMatch = QUOTE_LINE_RE.exec(lines[cursor] ?? '')
        if (!nextMatch) break
        quoted.push(nextMatch[1] ?? '')
        cursor++
      }
      const quoteBody = quoted.join('\n').trim()
      if (quoteBody) {
        flushText()
        segments.push({ kind: 'quote', quote: quoteBody })
        index = cursor
        continue
      }
    }

    textLines.push(line)
    index++
  }

  flushText()
  return segments.length ? segments : [{ kind: 'text', text }]
}

/** Single-line user-friendly preview that hides reply-prompt boilerplate in queues and lists. */
export function userMessagePreview(text: string): string {
  const segments = parseUserMessageQuotes(text)
  if (!segments.some((segment) => segment.kind === 'quote')) return text
  const textPart = segments
    .filter((segment): segment is { kind: 'text'; text: string } => segment.kind === 'text')
    .map((segment) => segment.text.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
  const firstQuote = segments.find(
    (segment): segment is { kind: 'quote'; quote: string; messageId?: string; label?: string } =>
      segment.kind === 'quote' && !!segment.quote.trim(),
  )
  const quoteSnippet = firstQuote
    ? (() => {
        const compact = firstQuote.quote.replace(/\s+/g, ' ').trim()
        if (compact.length <= 80) return `“${compact}”`
        const clipped = compact
          .slice(0, 79)
          .replace(/\s+\S*$/, '')
          .trimEnd()
        return `“${clipped || compact.slice(0, 79)}…”`
      })()
    : ''
  if (textPart && quoteSnippet) return `${textPart} · ${quoteSnippet}`
  return textPart || quoteSnippet || text
}
