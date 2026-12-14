import { expect, it } from 'vite-plus/test'
import {
  rankLauncherRow,
  compareLauncherRows,
  matchLauncherText,
  type RankableLauncherRow,
} from './launcher-ranker'

function rank(title: string, query: string, extra: Partial<RankableLauncherRow> = {}) {
  return rankLauncherRow({ id: title, title, kind: 'app', detail: '', ...extra }, query, {
    fuzzy: true,
  })
}

it('orders title tiers and highlights initials across camel case and separators', () => {
  const titles = [
    'VSC',
    'VSCode',
    'Open VSC',
    'Visual Studio Code',
    'avsc',
    'verylongscatteredcharacters',
  ]
  const scores = titles.map((title) => rank(title, 'vsc')!.score)
  for (let i = 1; i < scores.length; i++) expect(scores[i - 1]).toBeGreaterThan(scores[i]!)
  expect(rank('VisualStudio-Code', 'vsc')?.titleHighlights).toEqual([
    [0, 1],
    [6, 7],
    [13, 14],
  ])
  expect(rank('Google Chrome', 'gc')?.titleHighlights).toEqual([
    [0, 1],
    [7, 8],
  ])
})

it('requires all tokens, merges overlapping highlights and weights fields', () => {
  expect(rank('Snap window left', 'left snap nap')?.titleHighlights).toEqual([
    [0, 4],
    [12, 16],
  ])
  expect(
    rank('Thread', 'pr failed', { detail: 'PR #42 · Checks failed' })?.titleHighlights,
  ).toEqual([])
  expect(rank('Thread', 'pr failed', { detail: 'PR #42' })).toBeUndefined()
  expect(rank('ENG-42', 'jira 42', { category: 'Jira' })?.score).toBeGreaterThan(
    rank('ENG-42', 'jira 42', { detail: 'Jira' })!.score,
  )
})

it('rewards tight runs and gates subsequences and edits behind fuzzy search', () => {
  expect(matchLauncherText('Chrome', 'chme', true)?.highlights).toEqual([
    [0, 2],
    [4, 6],
  ])
  expect(matchLauncherText('Chrome', 'chme', false)).toBeUndefined()
  expect(rank('Chrome', 'chme')!.score).toBeGreaterThan(rank('Chrome', 'chorme')!.score)
  for (const typo of ['setings', 'settinngs', 'settongs'])
    expect(rank('Palette settings', typo)).toBeDefined()
  expect(rank('Chrome', 'chorme')?.titleHighlights).toEqual([[0, 6]])
  expect(rank('cat', 'cta')).toBeUndefined()
})

it('bounds boosts and keeps catalog-only hits', () => {
  const strong = { learnedScore: 1e6, learnedQueryScore: 1e6, pinned: true, priority: 1e6 }
  expect(rank('Chrome', 'chrome')!.score).toBeGreaterThan(
    rank('Browser', 'chrome', { ...strong, detail: 'Chrome' })!.score,
  )
  expect(rank('Chrome', 'ch', { learnedQueryScore: 3 })!.score).toBeGreaterThan(
    rank('Chrome', 'ch', { learnedScore: 3 })!.score,
  )
  expect(rank('Thread', 'branch', { isEntry: true, priority: 2 })!.score).toBeGreaterThan(
    rank('Thread', 'branch', { isEntry: true })!.score,
  )
  expect(rank('Thread', '  ', strong)).toEqual({ score: 0, titleHighlights: [] })
})

it('breaks score ties by pin, urgency, learning and length', () => {
  const rows = [
    { title: 'long' },
    { title: 'a' },
    { title: 'learned', learnedScore: 3 },
    { title: 'urgent', priority: 2 },
    { title: 'pin', pinned: true },
    { title: 'hit', score: 1 },
  ]
  expect(
    rows
      .map((row) => ({ score: 0, ...row }))
      .sort(compareLauncherRows)
      .map((row) => row.title),
  ).toEqual(['hit', 'pin', 'urgent', 'learned', 'a', 'long'])
})

it('ranks exact and prefix command aliases ahead of title matches', () => {
  const aliased = rankLauncherRow(
    { id: 'gh', title: 'GitHub Search', detail: 'https://github.com', kind: 'Link', alias: 'gh' },
    'gh',
    { fuzzy: true },
  )
  const titleExact = rankLauncherRow(
    { id: 'exact', title: 'gh', detail: 'Application', kind: 'App' },
    'gh',
    { fuzzy: true },
  )
  const prefix = rankLauncherRow(
    {
      id: 'clip',
      title: 'Clipboard history',
      detail: 'Search copied text',
      kind: 'History',
      alias: 'ch',
    },
    'c',
    { fuzzy: true },
  )
  expect(aliased!.score).toBeGreaterThan(titleExact!.score)
  expect(prefix!.score).toBeGreaterThan(100)
})

it('matches translated and alternate app names via aliases', () => {
  const settingsRow = {
    id: '/System/Applications/System Settings.app',
    title: 'Systeeminstellingen',
    detail: 'Application · System Settings',
    kind: 'App',
    aliases: ['System Settings', 'Systemeinstellungen', 'Settings'],
  }
  const byEnglish = rankLauncherRow(settingsRow, 'system settings', { fuzzy: true })
  const byGerman = rankLauncherRow(settingsRow, 'systemeinstellungen', { fuzzy: true })
  const byLocalized = rankLauncherRow(settingsRow, 'systeeminstellingen', { fuzzy: true })
  expect(byEnglish?.score).toBeGreaterThan(100)
  expect(byGerman?.score).toBeGreaterThan(100)
  expect(byLocalized!.score).toBeGreaterThan(byEnglish!.score)
})
