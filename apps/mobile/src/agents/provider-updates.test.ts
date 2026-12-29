import { expect, it } from 'vite-plus/test'
import type { AcpInstallation, AcpRegistryAgent } from '@dovo/protocol'
import { outdatedProviders, updateProviders, type ProviderUpdateState } from './provider-updates'

const entry = (id: string, version: string, available = true): AcpRegistryAgent => ({
  id,
  name: id,
  version,
  description: '',
  distribution: 'npx',
  available,
})
const installed = (registryId: string, version: string): AcpInstallation => ({
  id: `install-${registryId}`,
  registryId,
  name: registryId,
  version,
  distribution: 'npx',
  installedAt: '2026-12-01T00:00:00Z',
})

it('finds installed agents with another registry version that this computer can run', () => {
  const agents = [entry('gemini', '2.0'), entry('goose', '1.0'), entry('mac-only', '3.0', false)]
  expect(
    outdatedProviders({ agents }, [
      installed('gemini', '1.9'),
      installed('goose', '1.0'),
      installed('mac-only', '2.0'),
    ]),
  ).toEqual([{ id: 'gemini', name: 'gemini', from: '1.9', to: '2.0' }])
  expect(outdatedProviders(null, [installed('gemini', '1.9')])).toEqual([])
})

it('updates two at a time and finishes the rest after one fails', async () => {
  const updates = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id, from: '1', to: '2' }))
  const states: Record<string, ProviderUpdateState> = {}
  let running = 0
  let most = 0
  await updateProviders(
    updates,
    async (id) => {
      most = Math.max(most, ++running)
      await Promise.resolve()
      running--
      if (id === 'b') throw new Error('Disk full')
    },
    (id, state) => {
      states[id] = state
    },
  )
  expect(most).toBe(2)
  expect(states).toEqual({
    a: { status: 'updated' },
    b: { status: 'failed', error: 'Disk full' },
    c: { status: 'updated' },
    d: { status: 'updated' },
  })
})
