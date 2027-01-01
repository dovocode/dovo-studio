import type {
  ArtifactLibraryEntry,
  BriefDecision,
  BriefDetail,
  BriefWorkStatus,
  ModelRaceSummaryRow,
  SovereignApp,
} from '@dovo/protocol'

export type PersistedArtifactPrefs = {
  state: 'all' | ArtifactLibraryEntry['threadState']
  format: 'all' | ArtifactLibraryEntry['format']
  sort: 'updated' | 'oldest' | 'title'
  layout: 'preview' | 'list'
  pinnedOnly: boolean
}

export const DEFAULT_ARTIFACT_PREFS: PersistedArtifactPrefs = {
  state: 'all',
  format: 'all',
  sort: 'updated',
  layout: 'preview',
  pinnedOnly: false,
}

const ARTIFACT_PREFS_KEY = 'dovo.artifacts.prefs.v1'
const ARTIFACT_PINS_KEY = 'dovo.artifacts.pins.v1'
const DECK_UNDO_MS_KEY = 'dovo.decision-deck.undo-ms.v1'

export function readArtifactLibraryPrefs(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): PersistedArtifactPrefs {
  if (!storage) return { ...DEFAULT_ARTIFACT_PREFS }
  try {
    const raw = storage.getItem(ARTIFACT_PREFS_KEY)
    if (!raw) return { ...DEFAULT_ARTIFACT_PREFS }
    const parsed = JSON.parse(raw) as Partial<PersistedArtifactPrefs>
    const states = ['all', 'active', 'settled', 'archived'] as const
    const formats = ['all', 'markdown', 'mdx', 'html', 'svg', 'code'] as const
    const sorts = ['updated', 'oldest', 'title'] as const
    return {
      state:
        typeof parsed.state === 'string' && (states as readonly string[]).includes(parsed.state)
          ? (parsed.state as PersistedArtifactPrefs['state'])
          : 'all',
      format:
        typeof parsed.format === 'string' && (formats as readonly string[]).includes(parsed.format)
          ? (parsed.format as PersistedArtifactPrefs['format'])
          : 'all',
      sort:
        typeof parsed.sort === 'string' && (sorts as readonly string[]).includes(parsed.sort)
          ? (parsed.sort as PersistedArtifactPrefs['sort'])
          : 'updated',
      layout: parsed.layout === 'list' ? 'list' : 'preview',
      pinnedOnly: parsed.pinnedOnly === true,
    }
  } catch {
    return { ...DEFAULT_ARTIFACT_PREFS }
  }
}

export function writeArtifactLibraryPrefs(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  prefs: PersistedArtifactPrefs,
): void {
  if (!storage) return
  try {
    storage.setItem(ARTIFACT_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore quota errors.
  }
}

export function readPinnedArtifactKeys(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): string[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(ARTIFACT_PINS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
  } catch {
    return []
  }
}

export function writePinnedArtifactKeys(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  keys: readonly string[],
): void {
  if (!storage) return
  try {
    storage.setItem(ARTIFACT_PINS_KEY, JSON.stringify([...new Set(keys)]))
  } catch {
    // Ignore quota errors.
  }
}

export function togglePinnedKey(keys: readonly string[], key: string): string[] {
  return keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]
}

export function formatArtifactThreadLink(params: {
  computerName: string
  threadTitle: string
  taskId: string
  artifactTitle: string
  artifactId: string
}): string {
  return `${params.artifactTitle} (${params.threadTitle} on ${params.computerName}) [dovo://tasks/${params.taskId}?artifact=${params.artifactId}]`
}

export function formatBriefDecisionCitation(
  briefTitle: string,
  decision: Pick<BriefDecision, 'decisionKey' | 'title' | 'ruling'>,
): string {
  return `[Brief: ${briefTitle} · Decision #${decision.decisionKey}: ${decision.title}] ${decision.ruling}`.trim()
}

export function filterBriefDetailByQuery(
  detail: Pick<BriefDetail, 'decisions' | 'pages' | 'workItems'>,
  rawQuery: string,
  workStatusFilter: 'all' | BriefWorkStatus = 'all',
) {
  const q = rawQuery.trim().toLowerCase()
  const decisions = q
    ? detail.decisions.filter((d) =>
        `${d.decisionKey} ${d.title} ${d.ruling} ${d.body}`.toLowerCase().includes(q),
      )
    : [...detail.decisions]
  const pages = q
    ? detail.pages.filter((p) => `${p.title} ${p.slug} ${p.body}`.toLowerCase().includes(q))
    : [...detail.pages]
  const workItems = detail.workItems.filter((item) => {
    if (workStatusFilter !== 'all' && item.status !== workStatusFilter) return false
    if (!q) return true
    return `${item.title} ${item.description} ${item.status}`.toLowerCase().includes(q)
  })
  return { decisions, pages, workItems }
}

export const DECISION_QUICK_NOTES = [
  'Run tests first',
  'Keep scope smaller',
  'Needs clarification',
] as const

export const DECK_UNDO_GRACE_OPTIONS_MS = [3000, 5000, 10000] as const

export function readDeckUndoGraceMs(storage: Pick<Storage, 'getItem'> | null | undefined): number {
  if (!storage) return 3000
  try {
    const raw = Number(storage.getItem(DECK_UNDO_MS_KEY))
    if ((DECK_UNDO_GRACE_OPTIONS_MS as readonly number[]).includes(raw)) return raw
  } catch {
    // Ignore storage errors.
  }
  return 3000
}

export function writeDeckUndoGraceMs(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  ms: number,
): void {
  if (!storage) return
  try {
    storage.setItem(DECK_UNDO_MS_KEY, String(ms))
  } catch {
    // Ignore storage errors.
  }
}

export type SovereignAppSort = 'pinned' | 'updated' | 'name'

export function filterAndSortSovereignApps(
  apps: readonly SovereignApp[],
  query: string,
  sort: SovereignAppSort,
): SovereignApp[] {
  const q = query.trim().toLowerCase()
  const filtered = q
    ? apps.filter((app) =>
        `${app.name} ${app.description ?? ''} ${app.slug}`.toLowerCase().includes(q),
      )
    : [...apps]
  return filtered.sort((a, b) => {
    if (sort === 'pinned') {
      const pinDiff =
        Number(b.pinnedDesktop || b.pinnedMobile) - Number(a.pinnedDesktop || a.pinnedMobile)
      if (pinDiff !== 0) return pinDiff
    }
    if (sort === 'name') return a.name.localeCompare(b.name, undefined, { numeric: true })
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
  })
}

export type LineDiffEntry = {
  kind: 'same' | 'added' | 'removed'
  text: string
}

/** Lightweight LCS line diff bounded for UI previews. */
export function computeSimpleLineDiff(leftText: string, rightText: string): LineDiffEntry[] {
  const a = leftText ? leftText.split(/\r?\n/) : []
  const b = rightText ? rightText.split(/\r?\n/) : []
  if (a.length * b.length > 160_000) {
    return [
      ...a.map((text): LineDiffEntry => ({ kind: 'removed', text })),
      ...b.map((text): LineDiffEntry => ({ kind: 'added', text })),
    ]
  }
  const rows = a.length + 1
  const cols = b.length + 1
  const dp = new Int32Array(rows * cols)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i * cols + j] =
        a[i] === b[j]
          ? dp[(i + 1) * cols + (j + 1)]! + 1
          : Math.max(dp[(i + 1) * cols + j]!, dp[i * cols + (j + 1)]!)
    }
  }
  const out: LineDiffEntry[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i]! })
      i++
      j++
    } else if (dp[(i + 1) * cols + j]! >= dp[i * cols + (j + 1)]!) {
      out.push({ kind: 'removed', text: a[i]! })
      i++
    } else {
      out.push({ kind: 'added', text: b[j]! })
      j++
    }
  }
  while (i < a.length) out.push({ kind: 'removed', text: a[i++]! })
  while (j < b.length) out.push({ kind: 'added', text: b[j++]! })
  return out
}

export function formatRaceScorecardMarkdown(params: {
  recommendation?: string
  rows: ReadonlyArray<{
    id: string
    label: string
    revision: string
    result: string
  }>
  summaryById: ReadonlyMap<string, ModelRaceSummaryRow>
}): string {
  const lines: string[] = ['## Model race scorecard', '']
  if (params.recommendation) lines.push(params.recommendation, '')
  lines.push('| Contender | Checkpoint | Tests | Diff | Cost |', '| --- | --- | --- | --- | --- |')
  for (const row of params.rows) {
    const s = params.summaryById.get(row.id)
    const diff = s
      ? s.lineCountsKnown
        ? `${s.filesChanged}f (+${s.insertions}/-${s.deletions})`
        : `${s.filesChanged} files`
      : 'Baseline'
    const cost = s?.estimatedCostUsd !== undefined ? `$${s.estimatedCostUsd.toFixed(4)}` : 'n/a'
    lines.push(
      `| ${row.label.replaceAll('|', '\\|')} | \`${row.revision.slice(0, 8)}\` | ${row.result.replaceAll('|', '\\|')} | ${diff} | ${cost} |`,
    )
  }
  return lines.join('\n') + '\n'
}
