import { describe, expect, it } from 'vite-plus/test'
import {
  isValidPullArtifactName,
  pullArtifactCommitStatus,
  pullArtifactFormatLabel,
  pullArtifactUpsertInputSchema,
  pullArtifactUrl,
} from './pull-artifacts.js'
import { decode } from '../../shared/schema.js'

describe('pull-artifacts protocol helpers', () => {
  it('validates GitHub pull request artifact names', () => {
    expect(isValidPullArtifactName('Assessment')).toBe(true)
    expect(isValidPullArtifactName('Visual Diff')).toBe(true)
    expect(isValidPullArtifactName('Copilot Code Review')).toBe(true)
    expect(isValidPullArtifactName('ui-walkthrough_v1.2')).toBe(true)
    expect(isValidPullArtifactName('a')).toBe(true)

    expect(isValidPullArtifactName('')).toBe(false)
    expect(isValidPullArtifactName('123')).toBe(false)
    expect(isValidPullArtifactName('-leading-dash')).toBe(false)
    expect(isValidPullArtifactName('trailing space ')).toBe(false)
    expect(isValidPullArtifactName('path/not-allowed')).toBe(false)
    expect(isValidPullArtifactName('a'.repeat(232))).toBe(false)
  })

  it('classifies commit association against the PR head SHA', () => {
    const head = '969d614991210b9c6120bee0fe6ddd47afd1f1c6'
    expect(pullArtifactCommitStatus({ commitOid: head }, head)).toBe('current')
    expect(pullArtifactCommitStatus({ commitOid: head.toUpperCase() }, head)).toBe('current')
    expect(pullArtifactCommitStatus({ commitOid: 'a'.repeat(40) }, head)).toBe('outdated')
    expect(pullArtifactCommitStatus({ commitOid: undefined }, head)).toBe('unassociated')
  })

  it('decodes upsert inputs and builds artifact URLs and labels', () => {
    const parsed = decode(pullArtifactUpsertInputSchema, {
      number: 1,
      name: 'Visual Diff',
      type: 'embedded_html',
      body: '<!doctype html><html><body>OK</body></html>',
      commitOid: '969d614991210b9c6120bee0fe6ddd47afd1f1c6',
    })
    expect(parsed.type).toBe('embedded_html')
    expect(pullArtifactUrl('https://github.com/owner/repo/pull/1/', 5)).toBe(
      'https://github.com/owner/repo/pull/1/artifacts/5',
    )
    expect(pullArtifactFormatLabel('generic')).toBe('Markdown')
    expect(pullArtifactFormatLabel('embedded_html')).toBe('HTML')
  })
})
