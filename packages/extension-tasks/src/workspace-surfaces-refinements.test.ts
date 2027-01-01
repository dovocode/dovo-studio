import { describe, expect, it } from 'vite-plus/test'
import type { BriefDetail, ModelRaceSummaryRow, SovereignApp } from '@dovo/protocol'
import {
  computeSimpleLineDiff,
  filterAndSortSovereignApps,
  filterBriefDetailByQuery,
  formatArtifactThreadLink,
  formatBriefDecisionCitation,
  formatRaceScorecardMarkdown,
  readArtifactLibraryPrefs,
  readDeckUndoGraceMs,
  readPinnedArtifactKeys,
  togglePinnedKey,
  writeArtifactLibraryPrefs,
  writeDeckUndoGraceMs,
  writePinnedArtifactKeys,
} from './workspace-surfaces-refinements'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

describe('workspace-surfaces-refinements', () => {
  it('persists artifact library preferences and pins', () => {
    const store = memoryStorage()
    writeArtifactLibraryPrefs(store, {
      state: 'active',
      format: 'mdx',
      sort: 'title',
      layout: 'list',
      pinnedOnly: true,
    })
    expect(readArtifactLibraryPrefs(store)).toEqual({
      state: 'active',
      format: 'mdx',
      sort: 'title',
      layout: 'list',
      pinnedOnly: true,
    })
    const pinned = togglePinnedKey([], 'a:1:2')
    writePinnedArtifactKeys(store, pinned)
    expect(readPinnedArtifactKeys(store)).toEqual(['a:1:2'])
    expect(togglePinnedKey(pinned, 'a:1:2')).toEqual([])
    expect(
      formatArtifactThreadLink({
        computerName: 'Mac',
        threadTitle: 'Auth fix',
        taskId: 't1',
        artifactTitle: 'Report',
        artifactId: 'art1',
      }),
    ).toContain('dovo://tasks/t1?artifact=art1')
  })

  it('filters Brief detail across sections and formats citations', () => {
    const detail = {
      decisions: [
        { decisionKey: '0001', title: 'Use HTTP for LAN', ruling: 'Never force HTTPS', body: '' },
        { decisionKey: '0002', title: 'SQLite WAL', ruling: 'Enable WAL mode', body: '' },
      ],
      pages: [{ title: 'LAN guide', slug: 'lan', body: 'Keep HTTP working' }],
      workItems: [
        { id: 'w1', title: 'Add LAN test', description: 'HTTP check', status: 'ready' },
        { id: 'w2', title: 'Update docs', description: 'WAL section', status: 'done' },
      ],
    } as unknown as BriefDetail

    const filtered = filterBriefDetailByQuery(detail, 'http', 'ready')
    expect(filtered.decisions).toHaveLength(1)
    expect(filtered.pages).toHaveLength(1)
    expect(filtered.workItems).toHaveLength(1)
    expect(formatBriefDecisionCitation('Network', detail.decisions[0]!)).toBe(
      '[Brief: Network · Decision #0001: Use HTTP for LAN] Never force HTTPS',
    )
  })

  it('persists Decision Deck undo grace period', () => {
    const store = memoryStorage()
    expect(readDeckUndoGraceMs(store)).toBe(3000)
    writeDeckUndoGraceMs(store, 10000)
    expect(readDeckUndoGraceMs(store)).toBe(10000)
  })

  it('filters and sorts sovereign apps with pinned first', () => {
    const apps = [
      {
        id: 'a1',
        name: 'Beta',
        slug: 'beta',
        pinnedDesktop: false,
        pinnedMobile: false,
        updatedAt: '2026-04-02T00:00:00Z',
      },
      {
        id: 'a2',
        name: 'Alpha',
        slug: 'alpha',
        pinnedDesktop: true,
        pinnedMobile: false,
        updatedAt: '2026-04-01T00:00:00Z',
      },
    ] as unknown as SovereignApp[]
    expect(filterAndSortSovereignApps(apps, '', 'pinned').map((a) => a.id)).toEqual(['a2', 'a1'])
    expect(filterAndSortSovereignApps(apps, 'bet', 'name').map((a) => a.id)).toEqual(['a1'])
  })

  it('computes line diffs and formats race scorecards', () => {
    const diff = computeSimpleLineDiff('a\nb\nc', 'a\nx\nc\nd')
    expect(diff).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'removed', text: 'b' },
      { kind: 'added', text: 'x' },
      { kind: 'same', text: 'c' },
      { kind: 'added', text: 'd' },
    ])
    const md = formatRaceScorecardMarkdown({
      recommendation: 'Claude passed all tests.',
      rows: [{ id: 't1', label: 'Claude', revision: 'abcdef1234', result: '4 passed, 0 failed' }],
      summaryById: new Map<string, ModelRaceSummaryRow>([
        [
          't1',
          {
            id: 't1',
            label: 'Claude',
            filesChanged: 2,
            lineCountsKnown: true,
            insertions: 15,
            deletions: 3,
            estimatedCostUsd: 0.042,
          } as ModelRaceSummaryRow,
        ],
      ]),
    })
    expect(md).toContain('| Claude | `abcdef12` | 4 passed, 0 failed | 2f (+15/-3) | $0.0420 |')
  })
})
