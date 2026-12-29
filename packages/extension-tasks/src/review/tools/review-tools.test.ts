import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { IntentDiffGroup, RedTeamFinding, StackedPrSlice } from '@dovo/protocol'
import { IntentDiffGroups } from './intent-diff'
import { blastRadiusShade, intentSections, stackPrompt } from './intent-model'
import { RedTeamFindings } from './red-team'
import { StackSlices } from './stack-preview'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))

const group = (updates: Partial<IntentDiffGroup>): IntentDiffGroup => ({
  id: 'contract-0',
  title: 'contract',
  category: 'contract',
  summary: '1 files',
  files: ['packages/protocol/src/a.ts'],
  callerCount: 0,
  blastRadiusScore: 45,
  proofStatus: 'unverified',
  foldedByDefault: false,
  ...updates,
})
const groups = [
  group({}),
  group({
    id: 'tests-0',
    title: 'Login tests',
    category: 'tests',
    files: ['src/login.test.ts', 'src/gone.test.ts'],
    blastRadiusScore: 5,
    proofStatus: 'verified',
    callerCount: 3,
    foldedByDefault: true,
  }),
]
const paths = ['packages/protocol/src/a.ts', 'src/login.test.ts', 'README.md']

describe('changes by intent', () => {
  it('keeps every open file reachable, also when the computer did not group it', () => {
    const { sections, ungrouped } = intentSections(groups, paths)
    expect(sections.map(({ shown }) => shown)).toEqual([
      ['packages/protocol/src/a.ts'],
      ['src/login.test.ts'],
    ])
    expect(ungrouped).toEqual(['README.md'])
    expect(intentSections(groups, ['README.md']).sections).toEqual([])
  })

  const html = renderToStaticMarkup(
    createElement(IntentDiffGroups, {
      groups,
      paths,
      selected: 'src/login.test.ts',
      onOpenFile: () => {},
    }),
  )

  it('gives the blast radius as a number and not only as a shade', () => {
    expect(html).toContain('aria-label="Contracts: blast radius 45 of 100"')
    expect(html).toContain('Blast radius 45')
    expect(blastRadiusShade(0)).not.toBe(blastRadiusShade(100))
  })

  it('shows proof per group, folds cleanup and hides an unmeasured caller count', () => {
    expect(html).toContain('data-proof="unverified"')
    expect(html).toContain('data-proof="verified"')
    expect(html.match(/<details open="">/g)).toHaveLength(1)
    expect(html).toContain('3 callers')
    expect(html).not.toContain('0 callers')
  })
})

describe('pull request stack', () => {
  const slices: StackedPrSlice[] = [
    {
      order: 2,
      branchName: 'dovo/ui',
      title: 'UI',
      files: ['b.tsx'],
      dependsOnOrder: 1,
      compilesCleanly: false,
    },
    {
      order: 1,
      branchName: 'dovo/contract',
      title: 'Contract',
      files: ['a.ts'],
      compilesCleanly: true,
    },
  ]

  it('lists the base first and never claims a build that did not run', () => {
    const html = renderToStaticMarkup(createElement(StackSlices, { slices }))
    expect(html.indexOf('1. Contract')).toBeLessThan(html.indexOf('2. UI'))
    expect(html).toContain('Not built on its own yet')
    expect(html).toContain('This is a preview. No branch or pull request exists yet.')
    expect(html).not.toContain('Add this plan')
  })

  it('asks for the same order and branches in the message', () => {
    expect(stackPrompt(slices)).toContain('2. UI (dovo/ui, on top of 1): b.tsx')
  })
})

describe('red-team findings', () => {
  const finding: RedTeamFinding = {
    id: 'one',
    severity: 'high',
    category: 'race',
    filePath: 'src/store.ts',
    line: 4,
    title: 'Lost update',
    reproSummary: 'Save from two tabs.',
    reviewerModel: 'recorded verification',
    executableExploitVerified: false,
  }
  const render = (findings: RedTeamFinding[]) =>
    renderToStaticMarkup(createElement(RedTeamFindings, { findings, onOpenFile: () => {} }))

  it('names the file, the source and what is not proven', () => {
    const html = render([finding])
    expect(html).toContain('src/store.ts:4')
    expect(html).toContain('Reported by recorded verification.')
    expect(html).toContain('No test reproduces this yet.')
  })

  it('does not call an empty result safe', () => {
    expect(render([])).toContain('This does not replace a full review.')
  })
})
