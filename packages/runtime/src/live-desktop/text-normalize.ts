/**
 * European-aware text normalization and fuzzy similarity for UI control matching.
 *
 * Folds Latin diacritics and special European letters (`ß -> ss`, `ł -> l`, `ø -> o`,
 * `æ -> ae`, `œ -> oe`, `đ -> d`, `þ -> th`) so localized labels and diacritic-stripped
 * OCR outputs (`Löschen` vs `Loschen`, `Paramètres` vs `Parametres`, `Usuń` vs `Usun`)
 * match reliably across all European languages.
 */
const EUROPEAN_FOLD_MAP: Record<string, string> = {
  ß: 'ss',
  ẞ: 'ss',
  ł: 'l',
  Ł: 'l',
  ø: 'o',
  Ø: 'o',
  æ: 'ae',
  Æ: 'ae',
  œ: 'oe',
  Œ: 'oe',
  đ: 'd',
  Đ: 'd',
  ð: 'd',
  Ð: 'd',
  þ: 'th',
  Þ: 'th',
}

const EUROPEAN_FOLD_RE = /[ßẞłŁøØæÆœŒđĐðÐþÞ]/g

export function foldEuropeanText(input: string): string {
  return input
    .replace(EUROPEAN_FOLD_RE, (ch) => EUROPEAN_FOLD_MAP[ch] ?? ch)
    .normalize('NFD')
    .replace(/\p{Diacritic}+/gu, '')
    .toLowerCase()
    .trim()
}

export function normalizeUiToken(input: string): string {
  return foldEuropeanText(input).replace(/[^\p{L}\p{N}]+/gu, '')
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  const dp = new Array<number>(n + 1)
  for (let j = 0; j <= n; j++) dp[j] = j
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!
    dp[0] = i
    for (let j = 1; j <= n; j++) {
      const cur = dp[j]!
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost)
      prev = cur
    }
  }
  return dp[n]!
}

export function uiLabelSimilarity(query: string, candidate: string): number {
  const nq = normalizeUiToken(query)
  const nc = normalizeUiToken(candidate)
  if (!nq || !nc) return 0
  if (nq === nc) return 1
  if (nq.length >= 3) {
    const words = foldEuropeanText(candidate)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
    for (const word of words) {
      if (word === nq) return 0.94
    }
    if (nc.includes(nq) || nq.includes(nc)) {
      const ratio = Math.min(nq.length, nc.length) / Math.max(nq.length, nc.length)
      return Math.max(ratio, 0.85 * Math.sqrt(ratio))
    }
  }
  const dist = levenshteinDistance(nq, nc)
  return Math.max(0, 1 - dist / Math.max(nq.length, nc.length))
}
