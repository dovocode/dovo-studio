import { fromMarkdown } from 'mdast-util-from-markdown'
import type { Nodes } from 'mdast'

export type MarkdownCodePart =
  | { kind: 'markdown'; text: string; offset: number }
  | {
      kind: 'code'
      text: string
      language?: string
      filename?: string
      line?: number
      endLine?: number
      offset: number
    }

export interface CodeFenceHeader {
  language?: string
  filename?: string
  line?: number
  endLine?: number
}

function parsePositiveLine(raw?: string): number | undefined {
  if (!raw) return undefined
  const num = Number.parseInt(raw, 10)
  return Number.isSafeInteger(num) && num >= 1 ? num : undefined
}

/**
 * Validate that a code-fence filename refers to a safe relative path within the originating
 * checkout. Rejects URLs, absolute paths, drive letters, control characters, and `..` traversal.
 */
export function validateCheckoutCodeLocation(filename?: string): string | undefined {
  if (!filename) return undefined
  const trimmed = filename.trim()
  if (!trimmed || trimmed.length > 512) return undefined
  if (/\p{Cc}/u.test(trimmed)) return undefined
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return undefined
  if (/^(?:\/|\\|[a-zA-Z]:[\\/]|~[\\/])/.test(trimmed)) return undefined
  const normalized = trimmed.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!normalized || normalized.startsWith('/')) return undefined
  const segments = normalized.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..'))
    return undefined
  return normalized
}

function splitPathAndLines(token: string): {
  filename?: string
  line?: number
  endLine?: number
} {
  const cleaned = token.trim().replace(/^["']|["']$/g, '')
  if (!cleaned) return {}
  // Match path#L10-L20, path#L10, path:10-20, path:10:5, path:10
  const hashMatch = cleaned.match(/^(.+?)#L(\d+)(?:-L?(\d+))?$/i)
  if (hashMatch) {
    const line = parsePositiveLine(hashMatch[2])
    const endLine = parsePositiveLine(hashMatch[3])
    return {
      filename: hashMatch[1],
      line,
      endLine: endLine && line && endLine >= line ? endLine : undefined,
    }
  }
  const colonMatch = cleaned.match(/^(.+?):(\d+)(?:-(\d+)|:\d+)?$/)
  if (colonMatch) {
    const line = parsePositiveLine(colonMatch[2])
    const endLine = parsePositiveLine(colonMatch[3])
    return {
      filename: colonMatch[1],
      line,
      endLine: endLine && line && endLine >= line ? endLine : undefined,
    }
  }
  return { filename: cleaned }
}

function looksLikeFilePath(value: string): boolean {
  if (!value || /\s/.test(value)) return false
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) return false
  return value.includes('/') || /\.[A-Za-z0-9_-]{1,16}$/.test(value)
}

/**
 * Parse recognized filename and line metadata from Markdown code-fence info strings, e.g.:
 * - ```ts
 * - ```ts src/auth.ts:42
 * - ```ts:src/auth.ts:42
 * - ```ts title="src/auth.ts" line=42
 * - ```tsx file="app/index.tsx" lines=10-20
 */
export function parseCodeFenceHeader(lang?: string | null, meta?: string | null): CodeFenceHeader {
  let language: string | undefined = lang?.trim() || undefined
  let filename: string | undefined
  let line: number | undefined
  let endLine: number | undefined

  if (language) {
    // Handle ```ts:src/auth.ts:42 or ```tsx:src/app.tsx#L12
    const colonIndex = language.indexOf(':')
    if (colonIndex > 0) {
      const left = language.slice(0, colonIndex)
      const right = language.slice(colonIndex + 1)
      if (/^[A-Za-z0-9_+-]+$/.test(left) && right) {
        const parsed = splitPathAndLines(right)
        if (parsed.filename && looksLikeFilePath(parsed.filename)) {
          language = left
          filename = parsed.filename
          line = parsed.line
          endLine = parsed.endLine
        }
      } else {
        const parsed = splitPathAndLines(language)
        if (parsed.filename && looksLikeFilePath(parsed.filename)) {
          language = undefined
          filename = parsed.filename
          line = parsed.line
          endLine = parsed.endLine
        }
      }
    } else if (looksLikeFilePath(language)) {
      const parsed = splitPathAndLines(language)
      if (parsed.filename) {
        language = undefined
        filename = parsed.filename
        line = parsed.line
        endLine = parsed.endLine
      }
    }
  }

  const metaText = meta?.trim()
  if (metaText) {
    // Key=value pairs: title="...", file="...", path="...", filename="...", line=42, lines=10-20
    const tokenRegex =
      /(?:([A-Za-z_][A-Za-z0-9_-]*)=(?:"([^"]*)"|'([^']*)'|([^\s]+))|\{(\d+)(?:-(\d+))?\}|"([^"]+)"|'([^']+)'|([^\s]+))/g
    let match: RegExpExecArray | null
    while ((match = tokenRegex.exec(metaText)) !== null) {
      const key = match[1]?.toLowerCase()
      const kvValue = match[2] ?? match[3] ?? match[4]
      const braceStart = match[5]
      const braceEnd = match[6]
      const bare = match[7] ?? match[8] ?? match[9]

      if (key && kvValue !== undefined) {
        if (key === 'title' || key === 'file' || key === 'filename' || key === 'path') {
          const parsed = splitPathAndLines(kvValue)
          if (parsed.filename) {
            filename = parsed.filename
            if (parsed.line !== undefined) line = parsed.line
            if (parsed.endLine !== undefined) endLine = parsed.endLine
          }
        } else if (
          key === 'line' ||
          key === 'startline' ||
          key === 'lines' ||
          key === 'highlight'
        ) {
          const rangeMatch = kvValue.match(/^L?(\d+)(?:-L?(\d+))?$/i)
          if (rangeMatch) {
            const start = parsePositiveLine(rangeMatch[1])
            const end = parsePositiveLine(rangeMatch[2])
            if (start !== undefined) line = start
            if (end !== undefined && start !== undefined && end >= start) endLine = end
          }
        }
      } else if (braceStart) {
        const start = parsePositiveLine(braceStart)
        const end = parsePositiveLine(braceEnd)
        if (start !== undefined && line === undefined) {
          line = start
          if (end !== undefined && end >= start) endLine = end
        }
      } else if (bare) {
        if (!filename) {
          const parsed = splitPathAndLines(bare)
          if (parsed.filename && looksLikeFilePath(parsed.filename)) {
            filename = parsed.filename
            if (parsed.line !== undefined) line = parsed.line
            if (parsed.endLine !== undefined) endLine = parsed.endLine
            continue
          }
        }
        const loneLine = bare.match(/^L(\d+)(?:-L?(\d+))?$/i)
        if (loneLine && line === undefined) {
          const start = parsePositiveLine(loneLine[1])
          const end = parsePositiveLine(loneLine[2])
          if (start !== undefined) line = start
          if (end !== undefined && start !== undefined && end >= start) endLine = end
        }
      }
    }
  }

  return {
    language,
    ...(filename ? { filename } : {}),
    ...(line !== undefined ? { line } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
  }
}

/** Only complete fenced code at the current tree level can become a native code view. */
export function completedMarkdownFence(text: string, node: Nodes) {
  if (node.type !== 'code') return
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  if (start === undefined || end === undefined) return
  const raw = text.slice(start, end)
  const opening = raw.match(/^ {0,3}(`{3,}|~{3,})/)
  const closing = raw
    .split('\n')
    .at(-1)
    ?.match(/^ {0,3}(`{3,}|~{3,})\s*$/)
  if (
    !opening ||
    !closing ||
    raw.indexOf('\n') === -1 ||
    opening[1][0] !== closing[1][0] ||
    closing[1].length < opening[1].length
  )
    return
  const header = parseCodeFenceHeader(node.lang, node.meta)
  return {
    start,
    end,
    text: node.value,
    language: header.language,
    ...(header.filename ? { filename: header.filename } : {}),
    ...(header.line !== undefined ? { line: header.line } : {}),
    ...(header.endLine !== undefined ? { endLine: header.endLine } : {}),
  }
}

/** Extract standalone completed fences; nested lists and unfinished streaming Markdown stay intact. */
export function markdownCodeBlocks(text: string): MarkdownCodePart[] {
  const parts: MarkdownCodePart[] = []
  let offset = 0
  if (/(?:^|\n) {0,3}(?:`{3,}|~{3,})/.test(text)) {
    for (const node of fromMarkdown(text).children) {
      const fence = completedMarkdownFence(text, node)
      if (!fence) continue
      if (fence.start > offset)
        parts.push({ kind: 'markdown', text: text.slice(offset, fence.start), offset })
      parts.push({
        kind: 'code',
        text: fence.text,
        language: fence.language,
        ...(fence.filename ? { filename: fence.filename } : {}),
        ...(fence.line !== undefined ? { line: fence.line } : {}),
        ...(fence.endLine !== undefined ? { endLine: fence.endLine } : {}),
        offset: fence.start,
      })
      offset = fence.end
    }
  }
  if (offset < text.length || !parts.length)
    parts.push({ kind: 'markdown', text: text.slice(offset), offset })
  return parts
}
