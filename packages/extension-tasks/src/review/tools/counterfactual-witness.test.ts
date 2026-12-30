import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  CounterfactualReview,
  formatWitnessDraft,
  meaningfulCheck,
  summarizeDarkCodeBadge,
} from './counterfactual-witness'

const fleet = vi.hoisted(() => ({ channels: [] as { id: string; name: string }[] }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('@dovo/studio-core/use-fleet', () => ({
  useFleetClient: () => ({
    connected: true,
    snapshot: { proofCarryingProtocolsSupported: true },
  }),
  useFleetRead: (feature: string) => ({
    unavailable: '',
    error: '',
    loading: false,
    reload: () => {},
    data:
      feature === 'meshware'
        ? { channels: fleet.channels, kernels: [], oracleGates: [] }
        : {
            witnesses: [
              {
                id: 'w-1',
                leftCandidateId: 'left',
                rightCandidateId: 'right',
                inputJson: '-1',
                leftOutputJson: '0',
                rightOutputJson: '-1',
                createdAt: '2026-12-29T10:00:00.000Z',
              },
            ],
            beliefs: [],
            darkCodeReports: [],
          },
  }),
}))

describe('compare approaches', () => {
  const render = () =>
    renderToStaticMarkup(createElement(CounterfactualReview, { taskId: 'task-1', revision: 'a' }))

  it('offers a shared check only when a channel exists', () => {
    fleet.channels = []
    expect(render()).not.toContain('Add a check to a shared channel')
    fleet.channels = [{ id: 'mesh-1', name: 'Portal' }]
    expect(render()).toContain('Add a check to a shared channel')
  })

  it('names no channel before a person chooses one, and leaves rules to the Checks tab', () => {
    fleet.channels = [{ id: 'mesh-1', name: 'Portal' }]
    const html = render()
    expect(html).toContain('Different results')
    expect(html).toContain('Untested branches')
    expect(html).not.toContain('Portal')
    expect(html).not.toContain('deny')
  })
})

describe('counterfactual witness helpers', () => {
  it('accepts a shared check only when it reads a field of the data', () => {
    expect(meaningfulCheck('nextState.total >= 0')).toBe(true)
    expect(meaningfulCheck('op["amount"] <= state?.limit')).toBe(true)
    expect(meaningfulCheck('nextState !== null && typeof nextState === "object"')).toBe(false)
    expect(meaningfulCheck('"nextState.total" !== ""')).toBe(false)
    expect(meaningfulCheck('true')).toBe(false)
    expect(meaningfulCheck('')).toBe(false)
  })

  it('formats distinguishing witness and compiled Vitest invariant for the thread draft', () => {
    const draft = formatWitnessDraft({
      id: 'w-1',
      leftCandidateId: 'clamp-zero',
      rightCandidateId: 'keep-negative',
      inputJson: '-1',
      leftOutputJson: '{"ok":true,"value":0}',
      rightOutputJson: '{"ok":true,"value":-1}',
      chosenCandidateId: 'clamp-zero',
      compiledTestCode: 'expect(0).toBe(0)',
      createdAt: '2026-12-29T10:00:00.000Z',
    })
    expect(draft).toContain('clamp-zero vs keep-negative')
    expect(draft).toContain('Compiled invariant test:')
    expect(draft).toContain('expect(0).toBe(0)')
  })

  it('summarizes uncovered dark branches honestly', () => {
    expect(
      summarizeDarkCodeBadge({
        id: 'd-1',
        scope: 'sync',
        totalBranches: 10,
        coveredBranches: 6,
        uncoveredBranches: 4,
        coveragePct: 60,
        honestStatus: 'partial',
        entries: [],
        createdAt: '2026-12-29T10:00:00.000Z',
      }),
    ).toBe('6/10 branches covered (4 untested)')
  })
})
