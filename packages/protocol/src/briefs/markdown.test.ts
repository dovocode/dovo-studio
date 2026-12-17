import { describe, expect, it } from 'vite-plus/test'
import { canTransitionBriefWorkStatus } from './briefs.js'
import {
  computeBriefContentHash,
  formatDecisionMarkdown,
  formatPageMarkdown,
  nextDecisionKey,
  parseDecisionMarkdown,
  parsePageMarkdown,
  slugifyBriefSegment,
  validateDecisionGraph,
} from './markdown.js'

describe('brief markdown & graph validation', () => {
  it('round-trips decision markdown with deterministic content hash', () => {
    const md = formatDecisionMarkdown({
      id: '0007',
      brief: 'mobile-offline-sync',
      title: 'Store prototype bundles in SQLite',
      status: 'accepted',
      owner: 'dominic',
      createdAt: '2026-12-17T10:00:00Z',
      supersedes: ['0003'],
      ruling: 'Store immutable prototype files in SQLite tables.',
      body: '## Context\nRuntimeBackups snapshots the SQLite database atomically.',
    })

    const parsed = parseDecisionMarkdown(md, 'docs/decisions/0007-store-prototype-bundles.md')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.decision.id).toBe('0007')
    expect(parsed.decision.brief).toBe('mobile-offline-sync')
    expect(parsed.decision.title).toBe('Store prototype bundles in SQLite')
    expect(parsed.decision.status).toBe('accepted')
    expect(parsed.decision.owner).toBe('dominic')
    expect(parsed.decision.supersedes).toEqual(['0003'])
    expect(parsed.decision.supersededBy).toBeUndefined()
    expect(parsed.decision.ruling).toBe('Store immutable prototype files in SQLite tables.')
    expect(parsed.decision.body).toContain('RuntimeBackups snapshots')
    expect(parsed.decision.contentHash).toMatch(/^sha256:[a-f0-9]{64}$/)
  })

  it('rejects malformed frontmatter and unsupported status values', () => {
    const missing = parseDecisionMarkdown('# Just markdown', 'docs/decisions/bad.md')
    expect(missing).toMatchObject({ ok: false, diagnostic: { code: 'invalid-frontmatter' } })

    const badStatus = parseDecisionMarkdown(
      '---\nid: "0001"\ntitle: "Test"\nstatus: "draft"\n---\n\nBody',
      'docs/decisions/0001.md',
    )
    expect(badStatus).toMatchObject({ ok: false, diagnostic: { code: 'invalid-frontmatter' } })
  })

  it('round-trips page markdown and computes deterministic hashes', () => {
    const md = formatPageMarkdown({
      slug: 'mobile-offline-sync',
      brief: 'mobile-offline-sync',
      title: 'Mobile Offline Sync',
      updatedAt: '2026-12-17T10:00:00Z',
      body: '# Overview\n\nKeep drafts across reconnects.',
    })
    const parsed = parsePageMarkdown(md, 'docs/briefs/mobile-offline-sync.md')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.page.slug).toBe('mobile-offline-sync')
    expect(parsed.page.title).toBe('Mobile Offline Sync')
    expect(parsed.page.body).toContain('Keep drafts across reconnects.')
    expect(computeBriefContentHash('a\r\nb')).toBe(computeBriefContentHash('a\nb'))
  })

  it('detects duplicate IDs, missing targets, and supersedes cycles', () => {
    const diagnostics = validateDecisionGraph([
      { decisionKey: '0001', supersedes: ['0002'], supersededBy: undefined, promotedPath: 'a.md' },
      { decisionKey: '0002', supersedes: ['0001'], supersededBy: undefined, promotedPath: 'b.md' },
      { decisionKey: '0003', supersedes: ['9999'], supersededBy: undefined, promotedPath: 'c.md' },
      { decisionKey: '0003', supersedes: [], supersededBy: undefined, promotedPath: 'd.md' },
    ])
    const codes = diagnostics.map((d) => d.code)
    expect(codes).toContain('duplicate-id')
    expect(codes).toContain('missing-supersedes')
    expect(codes).toContain('supersedes-cycle')
  })

  it('generates clean slugs, next decision keys, and enforces work item transitions', () => {
    expect(slugifyBriefSegment('Use SQLite & WAL (v2)!')).toBe('use-sqlite-wal-v2')
    expect(nextDecisionKey(['0001', '0007', '0003'])).toBe('0008')
    expect(nextDecisionKey([])).toBe('0001')

    expect(canTransitionBriefWorkStatus('ready', 'claimed')).toBe(true)
    expect(canTransitionBriefWorkStatus('in_review', 'done')).toBe(true)
    expect(canTransitionBriefWorkStatus('done', 'ready')).toBe(true)
    expect(canTransitionBriefWorkStatus('ready', 'done')).toBe(false)
    expect(canTransitionBriefWorkStatus('done', 'in_progress')).toBe(false)
  })
})
