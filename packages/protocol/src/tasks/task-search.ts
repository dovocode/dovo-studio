import { fromMarkdown } from 'mdast-util-from-markdown'
import type { Nodes } from 'mdast'
import { Schema } from 'effect'
import { maxValue, mutableArray, mutableStruct } from '../shared/schema.js'
import type { Task } from '../workspace.js'
export const taskSearchSchema = mutableStruct({
  taskIds: mutableArray(Schema.String),
  /** Older matching messages in a single-thread search; omitted for global search. */
  nextBefore: Schema.optional(Schema.String),
  hits: mutableArray(
    mutableStruct({
      taskId: Schema.String,
      messageId: Schema.String,
      snippet: Schema.String,
      role: Schema.String,
    }),
  ),
})
export type TaskSearchResult = Schema.Schema.Type<typeof taskSearchSchema>
/**
 * Limits which threads can supply message hits in a global search, before the hit limit applies.
 * `taskIds` still lists every matching thread. Older runtimes ignore this field.
 */
export const taskSearchScopeSchema = mutableStruct({
  archived: Schema.optional(Schema.Boolean),
  /** Project IDs on the searched computer. An empty string selects threads without a project. */
  repositoryIds: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 200)), 100)),
})
export type TaskSearchScope = Schema.Schema.Type<typeof taskSearchScopeSchema>
export type TaskSearchHit = TaskSearchResult['hits'][number]
/** Preserve quoted text for the client and runtime to fold with the same rules. */
export function taskSearchNeedle(query: string) {
  return query.trim().normalize('NFKD').replaceAll('\r', ' ')
}
// ASCII strings are already in NFKD form with no combining marks, final sigma, or smart quotes.
function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x7f) return false
  return true
}
const queryCache = new Map<string, { words: string[]; phrases: string[] }>()
const phrasePatternCache = new Map<string, RegExp>()

function taskSearchPhraseText(text: string) {
  if (isAscii(text)) return text.toLowerCase()
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(
      /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])(?:(?=\p{Diacritic})\p{M})+/gu,
      '$1',
    )
    .replace(/ς/g, 'σ')
    .replace(/[‘’]/g, "'")
}
export function taskSearchText(text: string) {
  if (isAscii(text)) return text.toLowerCase()
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/ς/g, 'σ')
    .replace(/[‘’]/g, "'")
}
function parsedSearchTerms(needle: string) {
  return [...taskSearchNeedle(needle).matchAll(/"([^"]+)"|([^\s"]+)/gu)]
}

export function taskSearchTerms(needle: string) {
  return [
    ...new Set(parsedSearchTerms(needle).map((match) => taskSearchText(match[1] ?? match[2]!))),
  ]
}

/** Unquoted terms match substrings. Quoted phrases match whole words in order. */
export function taskSearchQuery(needle: string) {
  const cached = queryCache.get(needle)
  if (cached) return cached
  const words = new Set<string>()
  const phrases = new Set<string>()
  for (const [, phrase, word] of parsedSearchTerms(needle)) {
    const term = word && taskSearchText(word)
    if (term) words.add(term)
    if (phrase?.trim()) phrases.add(taskSearchPhraseText(phrase.trim()))
  }
  const result = { words: [...words], phrases: [...phrases] }
  if (queryCache.size >= 128) {
    const oldest = queryCache.keys().next().value
    if (oldest !== undefined) queryCache.delete(oldest)
  }
  queryCache.set(needle, result)
  return result
}

const phraseWord = /(?:[\p{L}\p{N}\p{M}_]|\u200c|\u200d)/u.source
const startsWithPhraseWord = new RegExp(`^${phraseWord}`, 'u')
const endsWithPhraseWord = new RegExp(`${phraseWord}$`, 'u')

export function taskSearchPhrasePattern(phrase: string) {
  const cached = phrasePatternCache.get(phrase)
  if (cached) return cached
  const literal = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/gu, '\\s+')
  const pattern = new RegExp(
    `${startsWithPhraseWord.test(phrase) ? `(?<!${phraseWord})` : ''}${literal}${endsWithPhraseWord.test(phrase) ? `(?!${phraseWord})` : ''}`,
    'u',
  )
  if (phrasePatternCache.size >= 256) {
    const oldest = phrasePatternCache.keys().next().value
    if (oldest !== undefined) phrasePatternCache.delete(oldest)
  }
  phrasePatternCache.set(phrase, pattern)
  return pattern
}
/** Keep source offsets for highlights, including when a link hides a long URL. */
function visibleMessage(source: string) {
  if (!/[*_`[<]/.test(source)) return { text: source, offset: (index: number) => index }
  const spans: { start: number; end: number; source: number }[] = []
  let text = ''
  function append(value: string, start: number) {
    if (!value) return
    spans.push({ start: text.length, end: text.length + value.length, source: start })
    text += value
  }
  function visit(node: Nodes) {
    const start = node.position?.start.offset ?? 0
    const end = node.position?.end.offset ?? start
    if ('children' in node) {
      if (
        ['paragraph', 'heading', 'listItem', 'blockquote'].includes(node.type) &&
        text &&
        !text.endsWith('\n')
      )
        append('\n', Math.max(0, start - 1))
      node.children.forEach(visit)
    } else if (node.type === 'text' || node.type === 'html') append(source.slice(start, end), start)
    else if (node.type === 'inlineCode') {
      const raw = source.slice(start, end)
      const ticks = raw.match(/^`+/)?.[0].length ?? 0
      append(node.value, start + Math.max(ticks, raw.indexOf(node.value, ticks)))
    } else if (node.type === 'code') {
      if (text) append('\n', Math.max(0, start - 1))
      append(source.slice(start, end), start)
    } else if (node.type === 'break') append('\n', start)
  }
  visit(fromMarkdown(source))
  return {
    text,
    offset(index: number) {
      const span = spans.find((s) => s.start <= index && index < s.end)
      return span ? span.source + index - span.start : index
    },
  }
}
export function taskSearchPhraseMatches(text: string, phrase: string) {
  return taskSearchPhrasePattern(phrase).test(taskSearchPhraseText(visibleMessage(text).text))
}

function sourceRange(text: string, first: number, last: number, fold: (text: string) => string) {
  if (/^\p{ASCII}*$/u.test(text)) return { start: first, end: last }
  let offset = 0
  let start = 0
  let end = 0
  for (const { 0: cluster, index } of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    if (offset >= last) break
    const length = fold(cluster).length
    if (offset <= first && first < offset + length) start = index
    end = index + cluster.length
    offset += length
  }
  return { start, end }
}
/** Source UTF-16 offsets for the first matching term, even when folding expands a character
 * or removes combining marks. Consumers must never slice source text at folded offsets. */
export function taskSearchMatch(source: string, needle: string) {
  return messageMatch(source, needle)?.range
}
export function messageMatch(source: string, needle: string) {
  const { words, phrases } = taskSearchQuery(needle)
  const projection = phrases.length ? visibleMessage(source) : undefined
  const text = projection?.text ?? source
  if (!words.length && !phrases.length) return undefined
  let earliest: { start: number; end: number } | undefined
  for (const [terms, fold, matchTerm] of [
    [words, taskSearchText, (text, term) => [text.indexOf(term), term.length]],
    [
      phrases,
      taskSearchPhraseText,
      (text, term) => {
        const match = taskSearchPhrasePattern(term).exec(text)
        return match ? [match.index, match[0].length] : [-1, 0]
      },
    ],
  ] satisfies [
    string[],
    (text: string) => string,
    (text: string, term: string) => [number, number],
  ][]) {
    if (!terms.length) continue
    const folded = fold(text).replaceAll('\r', ' ')
    let first = folded.length
    let last = 0
    for (const term of terms) {
      const [at, length] = matchTerm(folded, term)
      if (at < 0) return undefined
      if (at < first) {
        first = at
        last = at + length
      } else if (at === first) last = Math.max(last, at + length)
    }
    const range = sourceRange(text, first, last, fold)
    if (!earliest || range.start < earliest.start) earliest = range
    else if (range.start === earliest.start)
      earliest = { start: range.start, end: Math.max(earliest.end, range.end) }
  }
  if (!earliest) return undefined
  return {
    text,
    visible: earliest,
    range: projection
      ? { start: projection.offset(earliest.start), end: projection.offset(earliest.end - 1) + 1 }
      : earliest,
  }
}
/** Most recently active threads first; equal timestamps keep workspace order. */
export function taskSearchOrder<T extends Pick<Task, 'createdAt' | 'updatedAt'>>(
  tasks: readonly T[],
): T[] {
  return [...tasks].sort((a, b) =>
    (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt),
  )
}
/** A matching message's hit, or undefined when any query term is missing. */
export function taskSearchHit(
  taskId: string,
  message: Pick<Task['messages'][number], 'id' | 'role' | 'text'>,
  needle: string,
): TaskSearchHit | undefined {
  const result = messageMatch(message.text, needle)
  if (!result) return undefined
  const { text, visible: match } = result
  let start = Math.max(0, match.start - 60),
    end = Math.min(text.length, match.end + 100)
  // Context boundaries must not split an astral character either.
  if (start > 0 && /[\udc00-\udfff]/.test(text[start]!)) start--
  if (end < text.length && /[\udc00-\udfff]/.test(text[end]!)) end++
  return {
    taskId,
    messageId: message.id,
    role: message.role,
    snippet: `${start ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`,
  }
}
/** Message hits in one global search. A full page can omit older matches. */
export const taskSearchHitLimit = 50
export function searchTaskMessages(
  tasks: readonly Task[],
  query: string,
  limit = taskSearchHitLimit,
) {
  const needle = taskSearchNeedle(query)
  if (!needle) return { taskIds: [], hits: [] }
  const taskIds: string[] = []
  const hits: TaskSearchHit[] = []
  for (const task of taskSearchOrder(tasks)) {
    let matched = false
    for (let at = task.messages.length - 1; at >= 0; at--) {
      const hit = taskSearchHit(task.id, task.messages[at]!, needle)
      if (!hit) continue
      matched = true
      if (hits.length >= limit) continue
      hits.push(hit)
    }
    if (matched) taskIds.push(task.id)
  }
  return { taskIds, hits }
}

export function messageResultRank(query: string, title: string, snippet: string) {
  const phrase = taskSearchText(query.replaceAll('"', '')).trim().replace(/\s+/g, ' ')
  if (!phrase) return 0
  const folded = taskSearchText(title).trim()
  if (folded === phrase) return 0
  if (folded.includes(phrase)) return 1
  return taskSearchText(snippet).includes(phrase) ? 2 : 3
}
