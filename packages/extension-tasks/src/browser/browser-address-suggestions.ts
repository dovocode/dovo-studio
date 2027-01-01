import {
  isBrowserLocalFileUrl,
  isPrivateBrowserProfile,
  parseBrowserSearchBang,
  type CustomBrowserSearchBang,
} from '@dovo/protocol'
import { browserPageKey, type BrowserTab } from './shared-browser-tabs'

export type BrowserAddressScope = 'tabs' | 'bookmarks' | 'history'
export type BrowserAddressSource = 'Tab' | 'Bookmark' | 'History'

export type BrowserAddressScopeOption = {
  scope: BrowserAddressScope
  keyword: `@${BrowserAddressScope}`
  label: string
  actionLabel: string
  description: string
  placeholder: string
  emptyLabel: string
  source: BrowserAddressSource
}

export const BROWSER_ADDRESS_SCOPES: readonly BrowserAddressScopeOption[] = [
  {
    scope: 'tabs',
    keyword: '@tabs',
    label: 'Tabs',
    actionLabel: 'Search Tabs',
    description: 'Search open tabs',
    placeholder: 'Search open tabs',
    emptyLabel: 'No open tabs',
    source: 'Tab',
  },
  {
    scope: 'bookmarks',
    keyword: '@bookmarks',
    label: 'Bookmarks',
    actionLabel: 'Search Bookmarks',
    description: 'Search saved bookmarks',
    placeholder: 'Search bookmarks',
    emptyLabel: 'No bookmarks saved yet',
    source: 'Bookmark',
  },
  {
    scope: 'history',
    keyword: '@history',
    label: 'History',
    actionLabel: 'Search History',
    description: 'Search browsing history',
    placeholder: 'Search history',
    emptyLabel: 'No browsing history yet',
    source: 'History',
  },
] as const

export function browserAddressScopeOption(scope: BrowserAddressScope): BrowserAddressScopeOption {
  return BROWSER_ADDRESS_SCOPES.find((item) => item.scope === scope) ?? BROWSER_ADDRESS_SCOPES[0]!
}

export type ParsedBrowserAddress =
  | {
      kind: 'unscoped'
      query: string
    }
  | {
      kind: 'scope-picker'
      prefix: string
      exactScope?: BrowserAddressScope
      options: BrowserAddressScopeOption[]
      blockedScope?: BrowserAddressScope
    }
  | {
      kind: 'scoped'
      scope: BrowserAddressScope
      /** Raw query after the single whitespace separator following `@<scope>`. */
      query: string
      unavailableInPrivate: boolean
    }

export type BrowserBangPickerInput =
  | {
      mode: 'leading'
      prefix: string
    }
  | {
      mode: 'trailing'
      prefix: string
      beforeQuery: string
    }

const LEADING_BANG_PICKER_RE = /^\s*!([a-z0-9_-]*)$/i
const TRAILING_BANG_PICKER_RE = /^([\s\S]*\S)\s+!([a-z0-9_-]*)$/i

/** Detect when the user is actively typing a `!bang` at the start or end of the address bar. */
export function parseBrowserBangPickerInput(
  rawValue: string,
  customBangs?: readonly CustomBrowserSearchBang[],
): BrowserBangPickerInput | undefined {
  const leading = LEADING_BANG_PICKER_RE.exec(rawValue)
  if (leading) {
    return {
      mode: 'leading',
      prefix: leading[1]!.toLowerCase(),
    }
  }
  const trailing = TRAILING_BANG_PICKER_RE.exec(rawValue)
  if (trailing) {
    const beforeQuery = trailing[1]!.trim()
    // Do not open a second bang picker if an earlier bang already matched.
    if (parseBrowserSearchBang(beforeQuery, customBangs)) return undefined
    return {
      mode: 'trailing',
      prefix: trailing[2]!.toLowerCase(),
      beforeQuery,
    }
  }
  return undefined
}

const ACTIVE_SCOPE_RE = /^\s*@(tabs|bookmarks|history)[\t ]([\s\S]*)$/i
const EXACT_SCOPE_RE = /^\s*@(tabs|bookmarks|history)$/i
const SCOPE_PREFIX_RE = /^\s*@([a-z]*)$/i

function isScopeAvailable(scope: BrowserAddressScope, privateProfile: boolean): boolean {
  return !privateProfile || scope === 'tabs'
}

export function parseBrowserAddressInput(
  rawValue: string,
  profileId: string,
): ParsedBrowserAddress {
  const privateProfile = isPrivateBrowserProfile(profileId)
  const activeMatch = ACTIVE_SCOPE_RE.exec(rawValue)
  if (activeMatch) {
    const scope = activeMatch[1]!.toLowerCase() as BrowserAddressScope
    return {
      kind: 'scoped',
      scope,
      query: activeMatch[2] ?? '',
      unavailableInPrivate: !isScopeAvailable(scope, privateProfile),
    }
  }

  const exactMatch = EXACT_SCOPE_RE.exec(rawValue)
  if (exactMatch) {
    const scope = exactMatch[1]!.toLowerCase() as BrowserAddressScope
    const available = isScopeAvailable(scope, privateProfile)
    return {
      kind: 'scope-picker',
      prefix: rawValue.trim(),
      exactScope: scope,
      options: available ? [browserAddressScopeOption(scope)] : [],
      blockedScope: available ? undefined : scope,
    }
  }

  const prefixMatch = SCOPE_PREFIX_RE.exec(rawValue)
  if (prefixMatch) {
    const fragment = prefixMatch[1]!.toLowerCase()
    const matchingAll = BROWSER_ADDRESS_SCOPES.filter((option) => option.scope.startsWith(fragment))
    if (matchingAll.length > 0) {
      const available = matchingAll.filter((option) =>
        isScopeAvailable(option.scope, privateProfile),
      )
      return {
        kind: 'scope-picker',
        prefix: rawValue.trim(),
        options: available,
        blockedScope:
          available.length === 0 && matchingAll.length === 1 ? matchingAll[0]!.scope : undefined,
      }
    }
  }

  return {
    kind: 'unscoped',
    query: rawValue,
  }
}

/** Bounded Optimal String Alignment distance (insert, delete, substitute, adjacent transpose).
 * Returns a distance <= maxDistance, or maxDistance + 1 when the distance exceeds maxDistance. */
export function boundedEditDistance(a: string, b: string, maxDistance: number): number {
  const aLen = a.length
  const bLen = b.length
  if (a === b) return 0
  if (Math.abs(aLen - bLen) > maxDistance) return maxDistance + 1
  if (aLen === 0) return bLen
  if (bLen === 0) return aLen

  let prevPrev = new Array<number>(bLen + 1).fill(0)
  let prev = new Array<number>(bLen + 1)
  let curr = new Array<number>(bLen + 1)

  for (let j = 0; j <= bLen; j++) prev[j] = j

  for (let i = 1; i <= aLen; i++) {
    curr[0] = i
    let rowMin = i
    const aChar = a.charCodeAt(i - 1)
    for (let j = 1; j <= bLen; j++) {
      const bChar = b.charCodeAt(j - 1)
      const cost = aChar === bChar ? 0 : 1
      let best = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost)
      if (i > 1 && j > 1 && aChar === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === bChar) {
        best = Math.min(best, prevPrev[j - 2]! + 1)
      }
      curr[j] = best
      if (best < rowMin) rowMin = best
    }
    if (rowMin > maxDistance) return maxDistance + 1
    const swap = prevPrev
    prevPrev = prev
    prev = curr
    curr = swap
  }
  return prev[bLen]! <= maxDistance ? prev[bLen]! : maxDistance + 1
}

type IndexedCandidate = {
  tab: BrowserTab
  source: BrowserAddressSource
  sourceRank: number
  inputOrder: number
  lowerUrl: string
  bareHost: string
  bareHostPort: string
  displayUrl: string
  isRootPath: boolean
  hostTokens: string[]
  pathTokens: string[]
  title: string
  titleTokens: string[]
}

const TOKEN_SPLIT_RE = /[^a-z0-9\p{L}\p{N}]+/iu

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function tokenize(value: string): string[] {
  return value
    .split(TOKEN_SPLIT_RE)
    .map((part) => part.trim())
    .filter(Boolean)
}

function stripUrlPrefix(value: string): string {
  const withoutScheme = value.replace(/^https?:\/\//i, '')
  const withoutWww = withoutScheme.replace(/^www\./i, '')
  const trimmedSlash = withoutWww.replace(/\/+$/, '')
  return trimmedSlash || withoutWww || withoutScheme || value
}

const suggestionIndex = new WeakMap<BrowserTab, IndexedCandidate>()

function indexCandidate(
  tab: BrowserTab,
  source: BrowserAddressSource,
  sourceRank: number,
  inputOrder: number,
): IndexedCandidate {
  const lowerUrl = tab.url.toLowerCase()
  const title = (tab.title || '').toLowerCase()
  const cached = suggestionIndex.get(tab)
  if (cached && cached.lowerUrl === lowerUrl && cached.title === title)
    return cached.source === source && cached.inputOrder === inputOrder
      ? cached
      : { ...cached, source, sourceRank, inputOrder }
  let bareHost = ''
  let bareHostPort = ''
  let displayUrl = lowerUrl
  let isRootPath = false
  let pathText = ''

  if (/^https?:\/\//i.test(tab.url)) {
    try {
      const parsed = new URL(tab.url)
      const hostname = parsed.hostname.toLowerCase()
      const hostPort = parsed.host.toLowerCase()
      bareHost = hostname.startsWith('www.') ? hostname.slice(4) : hostname
      bareHostPort = hostPort.startsWith('www.') ? hostPort.slice(4) : hostPort
      const decodedPath = safeDecodeUri(
        `${parsed.pathname}${parsed.search}${parsed.hash}`,
      ).toLowerCase()
      isRootPath = parsed.pathname === '/' && !parsed.search && !parsed.hash
      pathText = isRootPath ? '' : decodedPath
      displayUrl = `${bareHostPort}${pathText}`
    } catch {
      displayUrl = stripUrlPrefix(lowerUrl)
    }
  } else {
    displayUrl = safeDecodeUri(lowerUrl.replace(/^file:\/\//i, ''))
    pathText = displayUrl
  }

  const hostTokens = tokenize(bareHostPort)
  const pathTokens = tokenize(pathText)
  const titleTokens = tokenize(title)

  const indexed = {
    tab,
    source,
    sourceRank,
    inputOrder,
    lowerUrl,
    bareHost,
    bareHostPort,
    displayUrl,
    isRootPath,
    hostTokens,
    pathTokens,
    title,
    titleTokens,
  }
  suggestionIndex.set(tab, indexed)
  return indexed
}

function maxTypoDistance(term: string): number {
  if (term.length < 4) return 0
  if (term.length >= 7) return 2
  return 1
}

function matchesTypoGuard(term: string, target: string, distance: number): boolean {
  if (distance === 0) return true
  // Short 4-char typos need matching first character or first-two transposition to avoid noise
  // like "host" matching "post".
  if (term.length === 4) {
    return (
      term.charCodeAt(0) === target.charCodeAt(0) ||
      (target.length >= 2 &&
        term.charCodeAt(0) === target.charCodeAt(1) &&
        term.charCodeAt(1) === target.charCodeAt(0))
    )
  }
  return true
}

function bestTypoDistanceAgainstTarget(
  term: string,
  target: string,
  maxDist: number,
): { distance: number; isPrefix: boolean; firstCharMatch: boolean } | undefined {
  if (!target || target.length < 3) return undefined
  let best: { distance: number; isPrefix: boolean; firstCharMatch: boolean } | undefined

  const tryTarget = (slice: string, isPrefix: boolean) => {
    if (Math.abs(term.length - slice.length) > maxDist) return
    const distance = boundedEditDistance(term, slice, maxDist)
    if (distance > maxDist || distance === 0) return
    if (!matchesTypoGuard(term, slice, distance)) return
    const firstCharMatch = term.charCodeAt(0) === slice.charCodeAt(0)
    if (
      !best ||
      distance < best.distance ||
      (distance === best.distance &&
        ((!isPrefix && best.isPrefix) ||
          (isPrefix === best.isPrefix && firstCharMatch && !best.firstCharMatch)))
    ) {
      best = { distance, isPrefix, firstCharMatch }
    }
  }

  // Full token/host match
  tryTarget(target, false)

  // Prefix typo match on longer targets (e.g., "loclah" -> "localhost", "documnt" -> "documentation")
  if (target.length > term.length) {
    const minLen = Math.max(3, term.length - maxDist)
    const maxLen = Math.min(target.length - 1, term.length + maxDist)
    for (let len = minLen; len <= maxLen; len++) {
      tryTarget(target.slice(0, len), true)
    }
  }

  return best
}

function bestTypoScore(term: string, targets: readonly string[], tier: 'host' | 'other'): number {
  const maxDist = maxTypoDistance(term)
  if (maxDist === 0) return 0
  let bestScore = 0
  for (const target of targets) {
    const match = bestTypoDistanceAgainstTarget(term, target, maxDist)
    if (!match) continue
    let score: number
    if (match.distance === 1) {
      score = tier === 'host' ? (match.isPrefix ? 290 : 320) : match.isPrefix ? 210 : 240
      if (match.firstCharMatch) score += tier === 'host' ? 20 : 15
    } else {
      score = tier === 'host' ? (match.isPrefix ? 170 : 195) : match.isPrefix ? 125 : 145
      if (match.firstCharMatch) score += 10
    }
    if (score > bestScore) bestScore = score
  }
  return bestScore
}

function scoreSingleAtom(candidate: IndexedCandidate, rawAtom: string): number {
  const atom = stripUrlPrefix(rawAtom)
  let best = 0

  // 1. Exact host or host:port match
  if (candidate.bareHost && (atom === candidate.bareHost || atom === candidate.bareHostPort)) {
    best = Math.max(best, 1000)
  }

  // 2. Display URL prefix (e.g. "github.com/org" against "github.com/org/repo")
  if (candidate.displayUrl.startsWith(atom) || candidate.lowerUrl.startsWith(rawAtom)) {
    const coverage = Math.min(1, atom.length / Math.max(1, candidate.displayUrl.length))
    best = Math.max(best, 920 + Math.round(coverage * 60))
  }

  // 3. Host prefix match (e.g. "git" against "github.com")
  if (
    candidate.bareHostPort &&
    (candidate.bareHostPort.startsWith(atom) || candidate.bareHost.startsWith(atom))
  ) {
    const coverage = Math.min(1, atom.length / Math.max(1, candidate.bareHost.length))
    best = Math.max(best, 820 + Math.round(coverage * 80))
  }

  // 4. Host token prefix match (e.g. "docs" in "api.docs.example.com" or "3000" in "localhost:3000")
  for (const token of candidate.hostTokens) {
    if (token === atom) {
      best = Math.max(best, 790)
    } else if (token.startsWith(atom)) {
      const coverage = Math.min(1, atom.length / token.length)
      best = Math.max(best, 740 + Math.round(coverage * 40))
    }
  }

  // 5. Title prefix / word-start match
  if (candidate.title) {
    if (candidate.title === rawAtom) {
      best = Math.max(best, 730)
    } else if (candidate.title.startsWith(rawAtom)) {
      const coverage = Math.min(1, rawAtom.length / candidate.title.length)
      best = Math.max(best, 680 + Math.round(coverage * 40))
    }
    for (const token of candidate.titleTokens) {
      if (token === rawAtom) {
        best = Math.max(best, 640)
      } else if (token.startsWith(rawAtom)) {
        const coverage = Math.min(1, rawAtom.length / token.length)
        best = Math.max(best, 595 + Math.round(coverage * 35))
      }
    }
  }

  // 6. Path token prefix match
  for (const token of candidate.pathTokens) {
    if (token === atom) {
      best = Math.max(best, 590)
    } else if (token.startsWith(atom)) {
      const coverage = Math.min(1, atom.length / token.length)
      best = Math.max(best, 550 + Math.round(coverage * 30))
    }
  }

  // 7. Substring matches (host > title > URL)
  if (best < 500) {
    const hostIndex = candidate.bareHostPort.indexOf(atom)
    if (hostIndex >= 0) {
      best = Math.max(best, 460 - Math.min(40, hostIndex * 2))
    }
    const titleIndex = candidate.title.indexOf(rawAtom)
    if (titleIndex >= 0) {
      best = Math.max(best, 400 - Math.min(40, titleIndex))
    }
    const urlIndex = candidate.displayUrl.indexOf(atom)
    if (urlIndex >= 0) {
      best = Math.max(best, 360 - Math.min(40, urlIndex))
    } else if (candidate.lowerUrl.includes(rawAtom)) {
      best = Math.max(best, 340)
    }
  }

  if (best > 0) return best

  // 8. Bounded Damerau-Levenshtein typo tolerance when no exact/prefix/substring matched
  const hostTargets = [
    ...(candidate.bareHost ? [candidate.bareHost] : []),
    ...(candidate.bareHostPort && candidate.bareHostPort !== candidate.bareHost
      ? [candidate.bareHostPort]
      : []),
    ...candidate.hostTokens,
  ]
  const hostTypo = bestTypoScore(atom, hostTargets, 'host')
  const otherTypo = bestTypoScore(
    rawAtom,
    [...candidate.titleTokens, ...candidate.pathTokens],
    'other',
  )
  return Math.max(hostTypo, otherTypo)
}

function scoreTerm(candidate: IndexedCandidate, term: string): number {
  const direct = scoreSingleAtom(candidate, term)
  if (direct > 0) return direct

  // Support compound URL/filename queries with a typo in one segment, e.g. "gihub.com/org" or "reprot.pdf".
  const cleaned = stripUrlPrefix(term)
  const splitGroups = [
    cleaned.includes('/') ? cleaned.split('/').filter(Boolean) : [],
    /[/.]/.test(cleaned) ? cleaned.split(/[/.]+/).filter(Boolean) : [],
  ]
  for (const segments of splitGroups) {
    if (segments.length < 2) continue
    let sum = 0
    let matched = true
    for (const segment of segments) {
      const score = scoreSingleAtom(candidate, segment)
      if (score === 0) {
        matched = false
        break
      }
      sum += score
    }
    if (matched) return Math.round(sum / segments.length)
  }
  return 0
}

const SOURCE_BONUS: Record<BrowserAddressSource, number> = {
  Tab: 45,
  Bookmark: 30,
  History: 10,
}

export type BrowserAddressSuggestion = {
  tab: BrowserTab
  source: BrowserAddressSource
}

export function browserAddressSuggestions(
  query: string,
  tabs: readonly BrowserTab[],
  bookmarks: readonly BrowserTab[],
  visits: readonly BrowserTab[],
  profileId: string,
  limit = 8,
): BrowserAddressSuggestion[] {
  const privateProfile = isPrivateBrowserProfile(profileId)
  const parsed = parseBrowserAddressInput(query, profileId)

  let searchQuery = ''
  let groups: Array<{
    items: readonly BrowserTab[]
    source: BrowserAddressSource
    sourceRank: number
  }>

  if (parsed.kind === 'scoped') {
    if (parsed.unavailableInPrivate) return []
    searchQuery = parsed.query
    groups =
      parsed.scope === 'tabs'
        ? [{ items: tabs, source: 'Tab', sourceRank: 0 }]
        : parsed.scope === 'bookmarks'
          ? [{ items: bookmarks, source: 'Bookmark', sourceRank: 1 }]
          : [{ items: visits, source: 'History', sourceRank: 2 }]
  } else if (parsed.kind === 'scope-picker') {
    if (!parsed.exactScope || parsed.blockedScope) return []
    searchQuery = ''
    groups =
      parsed.exactScope === 'tabs'
        ? [{ items: tabs, source: 'Tab', sourceRank: 0 }]
        : parsed.exactScope === 'bookmarks'
          ? [{ items: bookmarks, source: 'Bookmark', sourceRank: 1 }]
          : [{ items: visits, source: 'History', sourceRank: 2 }]
  } else {
    searchQuery = parsed.query
    groups = [
      { items: tabs, source: 'Tab', sourceRank: 0 },
      ...(!privateProfile
        ? [
            { items: bookmarks, source: 'Bookmark' as const, sourceRank: 1 },
            { items: visits, source: 'History' as const, sourceRank: 2 },
          ]
        : []),
    ]
  }

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const terms = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : []

  // Empty query preserves deterministic source priority and input order while filtering & deduplicating.
  if (terms.length === 0) {
    const seen = new Set<string>()
    const result: BrowserAddressSuggestion[] = []
    for (const { items, source } of groups) {
      for (const tab of items) {
        if (
          !tab.url ||
          (!/^https?:\/\//i.test(tab.url) && !isBrowserLocalFileUrl(tab.url)) ||
          tab.previewOf ||
          (privateProfile ? tab.profileId !== profileId : isPrivateBrowserProfile(tab.profileId))
        )
          continue
        const key = browserPageKey(tab)
        if (seen.has(key)) continue
        seen.add(key)
        result.push({ tab, source })
        if (result.length === limit) return result
      }
    }
    return result
  }

  const cleanedFullQuery = stripUrlPrefix(normalizedQuery)
  const candidates: IndexedCandidate[] = []
  let inputOrder = 0
  for (const { items, source, sourceRank } of groups) {
    for (const tab of items) {
      if (
        !tab.url ||
        (!/^https?:\/\//i.test(tab.url) && !isBrowserLocalFileUrl(tab.url)) ||
        tab.previewOf ||
        (privateProfile ? tab.profileId !== profileId : isPrivateBrowserProfile(tab.profileId))
      )
        continue
      candidates.push(indexCandidate(tab, source, sourceRank, inputOrder++))
    }
  }

  let minVisitedAt = Infinity
  let maxVisitedAt = -Infinity
  for (const candidate of candidates) {
    const visitedAt = candidate.tab.visitedAt
    if (typeof visitedAt === 'number' && Number.isFinite(visitedAt)) {
      if (visitedAt < minVisitedAt) minVisitedAt = visitedAt
      if (visitedAt > maxVisitedAt) maxVisitedAt = visitedAt
    }
  }
  const visitedSpan = maxVisitedAt > minVisitedAt ? maxVisitedAt - minVisitedAt : 0

  type ScoredEntry = {
    candidate: IndexedCandidate
    score: number
  }
  const bestByKey = new Map<string, ScoredEntry>()

  for (const candidate of candidates) {
    let termScoreTotal = 0
    let matchedAll = true
    for (const term of terms) {
      const termScore = scoreTerm(candidate, term)
      if (termScore === 0) {
        matchedAll = false
        break
      }
      termScoreTotal += termScore
    }
    if (!matchedAll) continue

    let score = Math.round(termScoreTotal / terms.length)

    // Whole-query exact/prefix bonus
    if (
      candidate.bareHost &&
      (cleanedFullQuery === candidate.bareHost ||
        cleanedFullQuery === candidate.bareHostPort ||
        cleanedFullQuery === candidate.displayUrl)
    ) {
      score += 300
      if (candidate.isRootPath) score += 40
    } else if (
      candidate.displayUrl.startsWith(cleanedFullQuery) ||
      candidate.lowerUrl.startsWith(normalizedQuery)
    ) {
      score += 180
      if (candidate.isRootPath) score += 25
    } else if (candidate.title.startsWith(normalizedQuery)) {
      score += 100
    }

    // Gentle preference for shorter/cleaner URLs
    score += Math.max(0, 25 - Math.floor(candidate.displayUrl.length / 10))

    // Source priority, active profile affinity, pinned status, and normalized recency
    if (parsed.kind === 'unscoped') {
      score += SOURCE_BONUS[candidate.source]
    }
    if (candidate.tab.profileId === profileId) {
      score += 30
    }
    if (candidate.source === 'Tab' && candidate.tab.pinned) {
      score += 12
    }
    if (
      visitedSpan > 0 &&
      typeof candidate.tab.visitedAt === 'number' &&
      Number.isFinite(candidate.tab.visitedAt)
    ) {
      score += Math.round(((candidate.tab.visitedAt - minVisitedAt) / visitedSpan) * 20)
    }

    const key = browserPageKey(candidate.tab)
    const existing = bestByKey.get(key)
    if (
      !existing ||
      score > existing.score ||
      (score === existing.score && candidate.sourceRank < existing.candidate.sourceRank)
    ) {
      bestByKey.set(key, { candidate, score })
    }
  }

  return [...bestByKey.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.candidate.sourceRank - b.candidate.sourceRank ||
        (b.candidate.tab.visitedAt ?? 0) - (a.candidate.tab.visitedAt ?? 0) ||
        a.candidate.inputOrder - b.candidate.inputOrder,
    )
    .slice(0, limit)
    .map(({ candidate }) => ({ tab: candidate.tab, source: candidate.source }))
}

export type BrowserAddressInlineCompletion = {
  typed: string
  completion: string
  suffix: string
  url: string
}

/** Suppress inline completion on paste, deletion, cut, or multi-character bulk edits. */
export function shouldPreventInlineCompletion(
  previousTyped: string,
  nextValue: string,
  options?: { pasted?: boolean; deleted?: boolean },
): boolean {
  if (options?.pasted || options?.deleted) return true
  if (nextValue.length <= previousTyped.length) return true
  if (nextValue.length - previousTyped.length > 1) return true
  return false
}

export function browserAddressInlineCompletion(
  rawInput: string,
  visits: readonly BrowserTab[],
  profileId: string,
  preventInline = false,
): BrowserAddressInlineCompletion | undefined {
  if (
    preventInline ||
    !rawInput ||
    /\s/.test(rawInput) ||
    rawInput.startsWith('@') ||
    rawInput.startsWith('!')
  )
    return undefined
  if (isPrivateBrowserProfile(profileId)) return undefined

  const lowerInput = rawInput.toLowerCase()
  const schemeMatch = /^(https?:\/\/)/i.exec(rawInput)
  const schemePrefix = schemeMatch ? schemeMatch[1]!.toLowerCase() : ''
  const afterScheme = schemePrefix ? rawInput.slice(schemePrefix.length) : rawInput
  if (!afterScheme) return undefined

  const wantsPath = afterScheme.includes('/')
  const keepWww = afterScheme.toLowerCase().startsWith('www.')

  type Candidate = {
    completion: string
    suffix: string
    url: string
    sameProfile: boolean
    visitedAt: number
    inputOrder: number
  }

  let best: Candidate | undefined
  let inputOrder = 0
  for (const tab of visits) {
    if (!tab.url || tab.previewOf || isPrivateBrowserProfile(tab.profileId)) continue
    if (!/^https?:\/\//i.test(tab.url)) continue
    let parsed: URL
    try {
      parsed = new URL(tab.url)
    } catch {
      continue
    }
    const protocolPrefix = `${parsed.protocol.toLowerCase()}//`
    if (schemePrefix && protocolPrefix !== schemePrefix) continue

    const hostPort = parsed.host.toLowerCase()
    const matchHost = keepWww
      ? hostPort
      : hostPort.startsWith('www.')
        ? hostPort.slice(4)
        : hostPort
    if (!matchHost) continue

    let target: string
    let targetUrl: string
    if (wantsPath) {
      // Only inline-complete path URLs without query or fragment.
      if (parsed.search || parsed.hash) continue
      const path = parsed.pathname === '/' ? '/' : parsed.pathname.replace(/\/+$/, '')
      target = `${schemePrefix}${matchHost}${path}`
      targetUrl = `${parsed.protocol}//${parsed.host}${parsed.pathname}`
    } else {
      target = `${schemePrefix}${matchHost}`
      targetUrl = `${parsed.protocol}//${parsed.host}/`
    }

    const lowerTarget = target.toLowerCase()
    if (!lowerTarget.startsWith(lowerInput) || target.length <= rawInput.length) continue

    const suffix = target.slice(rawInput.length)
    const candidate: Candidate = {
      completion: `${rawInput}${suffix}`,
      suffix,
      url: targetUrl,
      sameProfile: tab.profileId === profileId,
      visitedAt:
        typeof tab.visitedAt === 'number' && Number.isFinite(tab.visitedAt) ? tab.visitedAt : 0,
      inputOrder: inputOrder++,
    }

    if (
      !best ||
      (candidate.sameProfile && !best.sameProfile) ||
      (candidate.sameProfile === best.sameProfile && candidate.visitedAt > best.visitedAt) ||
      (candidate.sameProfile === best.sameProfile &&
        candidate.visitedAt === best.visitedAt &&
        candidate.completion.length < best.completion.length) ||
      (candidate.sameProfile === best.sameProfile &&
        candidate.visitedAt === best.visitedAt &&
        candidate.completion.length === best.completion.length &&
        candidate.inputOrder < best.inputOrder)
    ) {
      best = candidate
    }
  }

  if (!best) return undefined
  return {
    typed: rawInput,
    completion: best.completion,
    suffix: best.suffix,
    url: best.url,
  }
}
