import { parsePatch, type StructuredPatch } from 'diff'
import type { ThemedToken } from '@shikijs/types'
import {
  fileLanguage,
  maxSyntaxSourceLength,
  type SyntaxTokenize,
} from '../../ui/content/syntax-highlighter'
import { diffRows, fileDiffRows, type DiffRow } from './diff-lines'

export type HighlightedDiffRow = DiffRow & { spans?: ThemedToken[] }

export function parsedDiffLanguages(
  files: readonly StructuredPatch[],
  path?: string,
  previousPath?: string,
) {
  return files.flatMap((file) => [
    fileLanguage(previousPath ?? path ?? file.oldFileName),
    fileLanguage(path ?? file.newFileName),
  ])
}

function rowTokens(tokens: ThemedToken[] | undefined, text: string) {
  if (!tokens) return undefined
  const content = tokens.map((token) => token.content).join('')
  if (content === text) return tokens
  // Shiki removes CRLF terminators; jsdiff retains CR as part of each patch line.
  if (`${content}\r` === text) {
    const last = tokens.at(-1)
    return [...tokens, { content: '\r', offset: (last?.offset ?? 0) + (last?.content.length ?? 0) }]
  }
  return undefined
}

/** Resolve grammar names from patch headers as well as explicit rename paths. */
export function diffLanguages(patch: string, path?: string, previousPath?: string) {
  try {
    return parsedDiffLanguages(parsePatch(patch), path, previousPath)
  } catch {
    return []
  }
}

/** Tokenize each side independently; omitted hunks must not carry lexical state forward. */
export function highlightedDiffRows(
  patch: string,
  path?: string,
  previousPath?: string,
  tokenize?: SyntaxTokenize,
  source?: { before?: string; after?: string },
  preParsed?: readonly StructuredPatch[],
): HighlightedDiffRow[] {
  if (!tokenize) return diffRows(patch)
  // Keep large/generated patches readable without blocking the native JS thread with a tokenizer.
  let budget = 128 * 1024
  let files: readonly StructuredPatch[]
  if (preParsed) {
    files = preParsed
  } else {
    try {
      files = parsePatch(patch)
    } catch {
      return diffRows(patch)
    }
  }
  const rows = files.flatMap((file) => {
    const result: HighlightedDiffRow[] = fileDiffRows(file)
    const oldLanguage = fileLanguage(previousPath ?? path ?? file.oldFileName)
    const newLanguage = fileLanguage(path ?? file.newFileName)
    for (const [side, language] of [
      ['old', oldLanguage],
      ['new', newLanguage],
    ] as const) {
      if (!language) continue
      const content =
        files.length === 1 ? (side === 'old' ? source?.before : source?.after) : undefined
      if (content !== undefined) {
        // If a complete file exceeds the budget, leave it plain rather than guessing its state.
        if (content.length > maxSyntaxSourceLength || content.length > budget) continue
        budget -= content.length
        const lines = tokenize(content, language)
        for (const row of result) {
          const number = side === 'old' ? row.before : row.after
          const tokens = rowTokens(number === undefined ? undefined : lines?.[number - 1], row.text)
          // Never map stale/full-file tokens onto different patch contents.
          if (tokens && (side === 'new' || row.kind === 'deletion')) row.spans = tokens
        }
        continue
      }
      const highlightHunk = (hunk: HighlightedDiffRow[]) => {
        const code = hunk.filter((row) =>
          side === 'old' ? row.before !== undefined : row.after !== undefined,
        )
        const size = code.reduce((total, row) => total + row.text.length + 1, 0)
        if (!size || size > 32 * 1024 || size > budget) return
        budget -= size
        const lines = tokenize(code.map((row) => row.text).join('\n'), language)
        code.forEach((row, index) => {
          if (side === 'new' || row.kind === 'deletion')
            row.spans = rowTokens(lines?.[index], row.text)
        })
      }
      let start = 0
      result.forEach((row, index) => {
        if (!row.text.startsWith('@@') || row.kind !== 'header') return
        highlightHunk(result.slice(start, index))
        start = index + 1
      })
      highlightHunk(result.slice(start))
    }
    return result
  })
  return rows.length ? rows : diffRows(patch)
}

const CHUNK_CHAR_LIMIT = 32 * 1024
const CHUNK_MAX_LINE_LENGTH = 8 * 1024

/**
 * Highlight a slice of diff rows (e.g. a 100-row virtualized viewport chunk) without
 * exceeding Shiki's single-call budget, enabling smooth syntax highlighting on diffs up to 2 MB.
 */
export function highlightDiffRowSlice(
  rows: readonly DiffRow[],
  startIndex: number,
  endIndex: number,
  oldLanguage: string | undefined,
  newLanguage: string | undefined,
  tokenize: SyntaxTokenize,
): (ThemedToken[] | undefined)[] {
  const count = Math.max(0, Math.min(endIndex, rows.length) - startIndex)
  const spans: (ThemedToken[] | undefined)[] = Array.from({ length: count })
  if (!count) return spans

  const highlightSide = (side: 'old' | 'new', language: string | undefined) => {
    if (!language) return
    let batch: { offset: number; row: DiffRow }[] = []
    let batchChars = 0
    const flush = () => {
      if (!batch.length) return
      const lines = tokenize(batch.map((item) => item.row.text).join('\n'), language)
      batch.forEach((item, index) => {
        if (side === 'new' || item.row.kind === 'deletion') {
          const tokens = rowTokens(lines?.[index], item.row.text)
          if (tokens) spans[item.offset] = tokens
        }
      })
      batch = []
      batchChars = 0
    }
    for (let offset = 0; offset < count; offset++) {
      const row = rows[startIndex + offset]!
      if (row.kind === 'header') {
        flush()
        continue
      }
      const belongs = side === 'old' ? row.before !== undefined : row.after !== undefined
      if (!belongs) continue
      if (row.text.length > CHUNK_MAX_LINE_LENGTH) {
        flush()
        continue
      }
      const nextChars = batchChars + row.text.length + 1
      if (batch.length > 0 && nextChars > CHUNK_CHAR_LIMIT) flush()
      batch.push({ offset, row })
      batchChars += row.text.length + 1
    }
    flush()
  }

  highlightSide('old', oldLanguage)
  highlightSide('new', newLanguage)
  return spans
}
