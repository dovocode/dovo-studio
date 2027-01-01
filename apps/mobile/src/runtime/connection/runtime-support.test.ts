import { expect, it } from 'vite-plus/test'
import {
  connectionStatusText,
  isAwaitingWorkspace,
  unsupportedFeatureText,
} from './runtime-support'

const text = (value: string) => value
const update = 'Update this computer'

it.each([
  ['a connected computer without the feature', { connected: true, snapshot: {} }, update],
  [
    'a connected computer that sent no workspace',
    { connected: true, snapshot: null },
    'Connecting…',
  ],
  ['a saved workspace before the first reply', { connected: false, snapshot: {} }, 'Connecting…'],
  [
    'a saved workspace after a failed request',
    { connected: false, snapshot: {}, error: 'Timed out' },
    'This computer is offline.',
  ],
])('explains a missing feature on %s', (_name, runtime, expected) => {
  expect(unsupportedFeatureText({ error: null, ...runtime }, update, text)).toBe(expected)
})

it('calls a computer offline only after a request failed', () => {
  expect(connectionStatusText({ connected: false, error: null }, text)).toBe('Connecting…')
  expect(connectionStatusText({ connected: false, error: '' }, text)).toBe('Connecting…')
  expect(connectionStatusText({ connected: false, error: 'Timed out' }, text)).toBe('Offline')
})

it('waits for a paired computer only until it answers or fails', () => {
  const connecting = { connected: false, error: null }
  expect(isAwaitingWorkspace({ ...connecting, snapshot: null })).toBe(true)
  expect(isAwaitingWorkspace({ ...connecting, snapshot: {} })).toBe(false)
  expect(isAwaitingWorkspace({ ...connecting, snapshot: null, error: 'Timed out' })).toBe(false)
})
