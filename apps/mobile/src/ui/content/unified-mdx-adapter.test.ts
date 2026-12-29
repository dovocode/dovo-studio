import { describe, expect, it } from 'vite-plus/test'
import { normalizeUnifiedMdxBlock, parseUnifiedMdxBlockSpec } from './unified-mdx-logic'

describe('unified-mdx-adapter', () => {
  it('validates UnifiedMdxBlockSpec payloads and normalizes all five block kinds', () => {
    const checklist = parseUnifiedMdxBlockSpec({
      kind: 'Checklist',
      version: 1,
      title: 'Release verification',
      ariaRole: 'list',
      items: [{ id: 'c1', label: 'Typecheck mobile', checked: true, detail: '0 errors' }],
    })
    expect(checklist).not.toBeNull()
    expect(normalizeUnifiedMdxBlock(checklist!)).toEqual({
      kind: 'Checklist',
      title: 'Release verification',
      items: [{ id: 'c1', label: 'Typecheck mobile', checked: true, detail: '0 errors' }],
    })

    const steps = normalizeUnifiedMdxBlock({
      kind: 'Steps',
      version: 1,
      ariaRole: 'list',
      items: [
        { id: 's1', title: 'Build schema', status: 'done' },
        { id: 's2', title: 'Verify tests', status: 'active' },
      ],
    })
    expect(steps.kind === 'Steps' && steps.items[1]?.status).toBe('active')

    const table = normalizeUnifiedMdxBlock({
      kind: 'Table',
      version: 1,
      ariaRole: 'table',
      items: [
        { check: 'typecheck', status: 'pass', ms: 420 },
        { check: 'vitest', status: 'pass', ms: 810 },
      ],
    })
    expect(table).toEqual({
      kind: 'Table',
      title: undefined,
      table: {
        columns: ['check', 'status', 'ms'],
        rows: [
          ['typecheck', 'pass', '420'],
          ['vitest', 'pass', '810'],
        ],
      },
    })

    const metrics = normalizeUnifiedMdxBlock({
      kind: 'MetricGrid',
      version: 1,
      title: 'Fleet health',
      ariaRole: 'region',
      items: [{ label: 'Pass rate', value: '99.4%', delta: '+1.2%' }],
    })
    expect(metrics.kind === 'MetricGrid' && metrics.items[0]?.delta).toBe('+1.2%')

    const findings = normalizeUnifiedMdxBlock({
      kind: 'Finding',
      version: 1,
      ariaRole: 'list',
      items: [
        {
          id: 'f1',
          severity: 'high',
          title: 'Missing offline fallback',
          filePath: 'apps/mobile/src/screens/remote-desktop.tsx',
          line: 88,
          summary: 'Must preserve HTTP LAN/VPN transport.',
        },
      ],
    })
    expect(findings.kind === 'Finding' && findings.items[0]?.location).toBe(
      'apps/mobile/src/screens/remote-desktop.tsx:88',
    )

    expect(parseUnifiedMdxBlockSpec({ kind: 'Unknown', version: 2 })).toBeNull()
  })
})
