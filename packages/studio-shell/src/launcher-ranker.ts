export type RankableLauncherRow = {
  id: string
  title: string
  detail: string
  kind: string
  category?: string
  searchText?: string
  alias?: string
  aliases?: string[]
  priority?: number
  isEntry?: boolean
  pinned?: boolean
  learnedScore?: number
  learnedQueryScore?: number
}

type Range = [number, number]
export type LauncherMatchResult = {
  score: number
  titleHighlights: Range[]
}

type Match = { score: number; highlights: Range[] }

function merge(ranges: Range[]) {
  const result: Range[] = []
  for (const range of ranges.sort((a, b) => a[0] - b[0])) {
    const last = result.at(-1)
    if (last && last[1] >= range[0]) last[1] = Math.max(last[1], range[1])
    else result.push(range)
  }
  return result
}

function boundary(text: string, i: number) {
  return (
    i === 0 ||
    /[^\p{L}\p{N}]/u.test(text[i - 1]!) ||
    (/[a-z0-9]/.test(text[i - 1]!) && /[A-Z]/.test(text[i]!))
  )
}

function oneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  if (a.length !== b.length)
    return a.slice(i + Number(a.length > b.length)) === b.slice(i + Number(b.length > a.length))
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  )
}

export function matchLauncherText(
  haystack: string,
  query: string,
  fuzzy: boolean,
): Match | undefined {
  const q = query.trim().toLowerCase()
  if (!q) return { score: 0, highlights: [] }
  const text = haystack.toLowerCase()
  const first = text.indexOf(q)
  if (first === 0) return { score: text === q ? 120 : 100, highlights: [[0, q.length]] }
  for (let i = first; i >= 0; i = text.indexOf(q, i + 1)) {
    if (boundary(haystack, i))
      return { score: 90 - (5 * i) / text.length, highlights: [[i, i + q.length]] }
  }
  if (q.length >= 2 && !q.includes(' ')) {
    const initials: Range[] = []
    for (let i = 0; i < text.length; i++) {
      if (text[i] === q[initials.length] && boundary(haystack, i)) {
        initials.push([i, i + 1])
        if (initials.length === q.length)
          return { score: 80 - (5 * i) / text.length, highlights: merge(initials) }
      }
    }
  }
  if (first >= 0)
    return {
      score: 60 + 5 / (1 + first) + (5 * q.length) / text.length,
      highlights: [[first, first + q.length]],
    }
  if (!fuzzy || q.length < 2) return
  const hits: Range[] = []
  let next = 0
  let quality = 0
  for (let j = 0; j < q.length; j++) {
    const i = text.indexOf(q[j]!, next)
    if (i < 0) return
    if (boundary(haystack, i)) quality += 8
    if (j && i === next) quality += 14
    hits.push([i, i + 1])
    next = i + 1
  }
  const start = hits[0]![0]
  const gaps = next - start - q.length
  return { score: Math.max(8, 36 + quality / q.length - 2 * start - gaps), highlights: merge(hits) }
}

function titleMatch(title: string, token: string, fuzzy: boolean): Match | undefined {
  const match = matchLauncherText(title, token, fuzzy)
  if (!fuzzy || token.length < 4 || (match && match.score >= 20)) return match
  for (const word of title.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (oneEdit(word[0].toLowerCase(), token))
      return { score: 20, highlights: [[word.index, word.index + word[0].length]] }
  }
  return match
}

function boost(value = 0, limit: number, scale: number) {
  return limit * (1 - Math.exp(-Math.max(0, value) / scale))
}

export function rankLauncherRow(
  row: RankableLauncherRow,
  query: string,
  options: { fuzzy: boolean },
): LauncherMatchResult | undefined {
  const q = query.trim().toLowerCase()
  if (!q) return { score: 0, titleHighlights: [] }
  const { fuzzy } = options
  const bonus =
    boost(row.learnedQueryScore, 15, 3) +
    boost(row.learnedScore, 6, 10) +
    boost(row.priority, 8, 2) +
    (row.pinned ? 4 : 0)
  const normalizedAlias = row.alias?.trim().toLowerCase()
  if (normalizedAlias) {
    if (normalizedAlias === q) return { score: 140 + bonus, titleHighlights: [] }
    if (normalizedAlias.startsWith(q)) return { score: 112 + bonus, titleHighlights: [] }
  }
  const bestAliasPhrase = (queryText: string) => {
    let best = 0
    for (const candidate of row.aliases ?? []) {
      const m = matchLauncherText(candidate, queryText, false)
      if (m && m.score > best) best = m.score
    }
    return best
  }
  const tokens = q.split(/\s+/)
  if (tokens.length > 1) {
    const phrase = matchLauncherText(row.title, q, false)
    if (phrase) return { score: phrase.score + bonus, titleHighlights: phrase.highlights }
    const aliasPhrase = bestAliasPhrase(q)
    if (aliasPhrase) return { score: aliasPhrase * 0.95 + bonus, titleHighlights: [] }
  }
  const highlights: Range[] = []
  let total = 0
  for (const token of tokens) {
    const title = titleMatch(row.title, token, fuzzy)
    if (title) {
      total += title.score
      highlights.push(...title.highlights)
      continue
    }
    let aliasScore = 0
    for (const candidate of row.aliases ?? []) {
      const match = titleMatch(candidate, token, fuzzy)
      if (match && match.score > aliasScore) aliasScore = match.score
    }
    if (aliasScore > 0) {
      total += aliasScore * 0.95
      continue
    }
    const field = (value?: string) =>
      value ? (matchLauncherText(value, token, fuzzy)?.score ?? 0) : 0
    const score = Math.max(
      field(row.kind) * 0.45,
      field(row.category) * 0.45,
      field(row.detail) * 0.25,
      field(row.searchText) * 0.35,
    )
    if (!score) return row.isEntry ? { score: 1 + bonus, titleHighlights: [] } : undefined
    total += score
  }
  return { score: total / tokens.length + bonus, titleHighlights: merge(highlights) }
}

type ScoredRow = Pick<RankableLauncherRow, 'pinned' | 'priority' | 'learnedScore' | 'title'> & {
  score: number
}
export function compareLauncherRows(a: ScoredRow, b: ScoredRow): number {
  return (
    b.score - a.score ||
    Number(!!b.pinned) - Number(!!a.pinned) ||
    (b.priority ?? 0) - (a.priority ?? 0) ||
    (b.learnedScore ?? 0) - (a.learnedScore ?? 0) ||
    a.title.length - b.title.length
  )
}
