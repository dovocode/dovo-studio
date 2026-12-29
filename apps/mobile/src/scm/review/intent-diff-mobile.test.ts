import { describe, expect, it } from 'vite-plus/test'
import { buildMobileIntentDiffGroups, classifyIntentDiffCategory } from './intent-diff-logic'

describe('intent-diff-mobile', () => {
  it('classifies changed files into semantic review categories', () => {
    expect(classifyIntentDiffCategory('packages/protocol/src/tasks/decision-deck.ts')).toBe(
      'contract',
    )
    expect(
      classifyIntentDiffCategory('apps/mobile/src/runtime/connection/offline-sqlite-mirror.ts'),
    ).toBe('runtime')
    expect(classifyIntentDiffCategory('apps/mobile/src/workspace/decision-deck-mobile.tsx')).toBe(
      'ui',
    )
    expect(classifyIntentDiffCategory('apps/mobile/app.config.ts')).toBe('config')
    expect(
      classifyIntentDiffCategory('apps/mobile/src/workspace/decision-deck-mobile.test.ts'),
    ).toBe('tests')
    expect(classifyIntentDiffCategory('README.md')).toBe('cleanup')
  })

  it('orders groups by contract, runtime, ui, config, tests, cleanup and folds cleanup by default', () => {
    const groups = buildMobileIntentDiffGroups([
      { path: 'README.md', additions: 4, deletions: 2 },
      {
        path: 'apps/mobile/src/workspace/decision-deck-mobile.test.ts',
        additions: 80,
        deletions: 0,
      },
      { path: 'apps/mobile/src/workspace/decision-deck-mobile.tsx', additions: 200, deletions: 10 },
      { path: 'packages/protocol/src/tasks/decision-deck.ts', additions: 50, deletions: 0 },
    ])

    expect(groups.map((g) => g.category)).toEqual(['contract', 'ui', 'tests', 'cleanup'])
    expect(groups[0]?.blastRadiusScore).toBeGreaterThan(groups[3]!.blastRadiusScore)
    expect(groups[3]?.foldedByDefault).toBe(true)
    expect(groups[0]?.foldedByDefault).toBe(false)
    expect(groups[2]?.proofStatus).toBe('verified')
  })
})
