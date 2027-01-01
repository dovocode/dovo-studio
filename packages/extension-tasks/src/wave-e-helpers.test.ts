import { describe, expect, it } from 'vite-plus/test'
import type { BriefDetail, EgressPolicy, GitGraphCommit, SovereignApp } from '@dovo/protocol'
import { evaluateEgressDryRun } from './bots/bot-egress-model'
import { formatBriefMarkdown } from './briefs/brief-pane'
import { serializeDashboardCsv } from './dashboards/data-source'
import { blameAgeWarmth, buildGitGraphEdges } from './files/git-graph-view'
import { paginateRowEntries, sortRowEntries } from './files/rich-data-viewers'
import {
  buildSovereignVersionDiff,
  filterSovereignRows,
  serializeSovereignRowsCsv,
  serializeSovereignRowsJson,
} from './sovereign-apps/sovereign-app-model'

describe('Wave E pure helpers (#124-#130)', () => {
  it('serializes dashboard data into CSV (#124)', () => {
    const csv = serializeDashboardCsv([
      { repo: 'api', status: 'green, fast' },
      { repo: 'web', status: 'failed' },
    ])
    expect(csv).toContain('repo,status')
    expect(csv).toContain('api,"green, fast"')
  })

  it('formats full Brief Markdown export (#125)', () => {
    const detail = {
      brief: { id: 'b1', title: 'Sync Spec', summary: 'Offline-first sync.' },
      decisions: [
        {
          id: 'd1',
          decisionKey: '0001',
          title: 'Use SQLite',
          ruling: 'Store locally in WAL mode.',
          body: 'Fast and reliable.',
          status: 'local-accepted',
        },
      ],
      pages: [{ id: 'p1', slug: 'arch', title: 'Architecture', body: '## Overview\nDetails.' }],
      workItems: [{ id: 'w1', title: 'Add tests', status: 'done', description: 'Cover retries.' }],
      prototypes: [{ id: 'pr1', title: 'Mockup', version: 2, status: 'approved', fileCount: 1 }],
    } as unknown as BriefDetail
    const md = formatBriefMarkdown(detail)
    expect(md).toContain('# Sync Spec')
    expect(md).toContain('### #0001: Use SQLite (local-accepted)')
    expect(md).toContain('### Architecture')
    expect(md).toContain('- [x] **Add tests** (done)')
  })

  it('diffs Sovereign App versions and filters/exports rows (#126)', () => {
    const app = {
      id: 'app1',
      slug: 'tracker',
      name: 'Tracker',
      description: 'Local tracker',
      activeVersion: 2,
      previousVersion: 1,
      status: 'running',
      pinnedDesktop: false,
      pinnedMobile: false,
      databaseFile: 'tracker.db',
      uiEntryKind: 'a2ui',
      uiSource: '{}',
      migrations: [
        { version: 1, name: 'init', upSql: 'CREATE TABLE t(id INT);', downSql: 'DROP TABLE t;' },
        {
          version: 2,
          name: 'add_col',
          upSql: 'ALTER TABLE t ADD COLUMN note TEXT;',
          downSql: 'ALTER TABLE t DROP COLUMN note;',
        },
      ],
      permissions: [],
      versions: [
        {
          version: 1,
          bundleHash: 'aaaa1111',
          summary: 'Initial release',
          smokeTestPassed: true,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          version: 2,
          bundleHash: 'bbbb2222',
          summary: 'Added notes column',
          smokeTestPassed: true,
          createdAt: '2026-01-02T00:00:00.000Z',
        },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    } as SovereignApp
    const diff = buildSovereignVersionDiff(app, 1, 2)
    expect(diff?.bundleChanged).toBe(true)
    expect(diff?.migrationsBetween.map((m) => m.name)).toEqual(['add_col'])

    const rows = [
      { id: 1, name: 'Alpha' },
      { id: 2, name: 'Beta, Inc.' },
    ]
    const filtered = filterSovereignRows(rows, ['id', 'name'], 'beta')
    expect(filtered).toHaveLength(1)
    expect(serializeSovereignRowsCsv(filtered, ['id', 'name'])).toBe('id,name\n2,"Beta, Inc."')
    expect(JSON.parse(serializeSovereignRowsJson(filtered, ['id', 'name']))).toEqual([
      { id: 2, name: 'Beta, Inc.' },
    ])
  })

  it('dry-runs egress URL rules accurately (#127)', () => {
    const policy: EgressPolicy = {
      scopeId: 'bot-1',
      scopeKind: 'bot',
      mode: 'allowlisted',
      allowedDomains: ['*.github.com'],
      blockedDomains: ['evil.github.com'],
      allowLocalNetwork: false,
      credentialInjections: [],
      updatedAt: '2026-06-01T10:00:00.000Z',
    }
    const allowed = evaluateEgressDryRun(policy, 'https://api.github.com/repos')
    expect(allowed.valid && allowed.decision).toBe('allowed')
    expect(allowed.valid && allowed.matchedRule).toBe('*.github.com')

    const blocked = evaluateEgressDryRun(policy, 'https://evil.github.com/steal')
    expect(blocked.valid && blocked.decision).toBe('blocked')
    expect(blocked.valid && blocked.matchedRule).toBe('evil.github.com')

    const invalid = evaluateEgressDryRun(policy, 'not a valid host !!')
    expect(invalid.valid).toBe(false)
  })

  it('builds Git graph SVG rail edges and blame age warmth (#128-#129)', () => {
    const commits: GitGraphCommit[] = [
      {
        hash: 'aaa1111',
        shortHash: 'aaa1111',
        parents: ['bbb2222', 'ccc3333'],
        refs: ['HEAD -> main'],
        subject: 'Merge feat',
        authorName: 'Dev',
        authorDate: '2026-01-03T00:00:00.000Z',
        lane: 0,
      },
      {
        hash: 'bbb2222',
        shortHash: 'bbb2222',
        parents: ['ddd4444'],
        refs: [],
        subject: 'Main commit',
        authorName: 'Dev',
        authorDate: '2026-01-02T00:00:00.000Z',
        lane: 0,
      },
      {
        hash: 'ccc3333',
        shortHash: 'ccc3333',
        parents: ['ddd4444'],
        refs: ['feat'],
        subject: 'Feat commit',
        authorName: 'Dev',
        authorDate: '2026-01-02T00:00:00.000Z',
        lane: 1,
      },
      {
        hash: 'ddd4444',
        shortHash: 'ddd4444',
        parents: [],
        refs: [],
        subject: 'Root',
        authorName: 'Dev',
        authorDate: '2026-01-01T00:00:00.000Z',
        lane: 0,
      },
    ]
    const edges = buildGitGraphEdges(commits)
    expect(edges).toHaveLength(4)
    expect(edges.some((edge) => edge.fromRow === 0 && edge.toRow === 2 && edge.toLane === 1)).toBe(
      true,
    )
    expect(blameAgeWarmth('2026-01-01T00:00:00.000Z', 1767225600000, 1767398400000)).toBe(0)
    expect(blameAgeWarmth('2026-01-03T00:00:00.000Z', 1767225600000, 1767398400000)).toBe(1)
  })

  it('sorts view-only CSV rows and paginates past 500 rows (#130)', () => {
    const entries = Array.from({ length: 650 }, (_, idx) => ({
      row: [String(650 - idx), `Row ${idx}`],
      idx,
    }))
    const sorted = sortRowEntries(entries, { col: 0, dir: 'asc' })
    expect(sorted[0]?.row[0]).toBe('1')
    expect(sorted[649]?.row[0]).toBe('650')
    // Original indices preserved without mutating source order
    expect(sorted[0]?.idx).toBe(649)

    const page2 = paginateRowEntries(sorted, 2, 250)
    expect(page2.totalPages).toBe(3)
    expect(page2.startIndex).toBe(500)
    expect(page2.endIndex).toBe(650)
    expect(page2.items).toHaveLength(150)
  })
})
