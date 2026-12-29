import { describe, expect, it } from 'vite-plus/test'
import type { AcpInstallation, AcpRegistryAgent, ModelCatalog } from '@dovo/protocol'
import { fastModels } from './fast-models'
import {
  outdatedProviders,
  shownUpdates,
  updateProviders,
  type ProviderUpdateState,
} from './provider-updates'

const entry = (id: string, version: string, available = true): AcpRegistryAgent => ({
  id,
  name: id.toUpperCase(),
  version,
  description: '',
  authors: [],
  license: 'MIT',
  distribution: 'npx',
  available,
})
const installed = (id: string, version: string): AcpInstallation => ({
  id,
  registryId: id,
  name: id.toUpperCase(),
  version,
  distribution: 'npx',
  installedAt: '2026-12-29T10:00:00.000Z',
})
const update = (id: string) => ({ id, name: id, from: '1', to: '2' })

describe('outdatedProviders', () => {
  it('lists only installed agents with another available version', () => {
    expect(
      outdatedProviders(
        {
          agents: [
            entry('gemini', '2.0.0'),
            entry('copilot', '1.0.0'),
            entry('kiro', '3.0.0', false),
            entry('not-installed', '9.0.0'),
          ],
        },
        [installed('gemini', '1.0.0'), installed('copilot', '1.0.0'), installed('kiro', '2.0.0')],
      ),
    ).toEqual([{ id: 'gemini', name: 'GEMINI', from: '1.0.0', to: '2.0.0' }])
    expect(outdatedProviders(null, [installed('gemini', '1.0.0')])).toEqual([])
  })
})

describe('updateProviders', () => {
  it('runs at most two updates at once and continues after a failure', async () => {
    const release = new Map<string, (error?: Error) => void>()
    const states: Record<string, ProviderUpdateState> = {}
    const run = updateProviders(
      ['a', 'b', 'c'].map(update),
      (id) =>
        new Promise((resolve, reject) =>
          release.set(id, (error) => (error ? reject(error) : resolve(undefined))),
        ),
      (id, state) => {
        states[id] = state
      },
    )
    expect(states).toEqual({
      a: { status: 'updating' },
      b: { status: 'updating' },
      c: { status: 'waiting' },
    })
    release.get('a')!(new Error('This agent is busy.'))
    await expect.poll(() => states.c).toEqual({ status: 'updating' })
    expect(states.a).toEqual({ status: 'failed', error: 'This agent is busy.' })
    release.get('b')!()
    release.get('c')!()
    await run
    expect(states.b).toEqual({ status: 'updated' })
    expect(states.c).toEqual({ status: 'updated' })
  })
})

describe('shownUpdates', () => {
  it('keeps finished agents visible and shows the failed one once', () => {
    const lastRun = { updates: [update('a'), update('b')], busy: false }
    expect(shownUpdates([update('b')], lastRun).map(({ id }) => id)).toEqual(['b', 'a'])
    expect(shownUpdates([], { ...lastRun, busy: true })).toEqual(lastRun.updates)
    expect(shownUpdates([], undefined)).toEqual([])
  })
})

describe('fastModels', () => {
  const catalog = {
    models: [
      { id: 'gpt-fast', name: 'GPT Fast', serviceTiers: [{ id: 'priority', name: 'Fast' }] },
      { id: 'gpt-flex', name: 'GPT Flex', serviceTiers: [{ id: 'flex', name: 'Flex' }] },
      { id: 'gpt-mini', name: 'GPT Mini' },
    ],
    reasoning: [],
  } as ModelCatalog

  it('names the models that offer Fast mode', () => {
    expect(fastModels(catalog).map(({ id }) => id)).toEqual(['gpt-fast'])
    expect(fastModels(null)).toEqual([])
  })

  it('names none when managed policy blocks Fast mode', () => {
    expect(
      fastModels({ ...catalog, codex: { fastModeBlocked: true } } as unknown as ModelCatalog),
    ).toEqual([])
  })
})
