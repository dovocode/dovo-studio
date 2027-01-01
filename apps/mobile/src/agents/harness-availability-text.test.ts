import { expect, it } from 'vite-plus/test'
import { harnessAvailabilityText } from './harness-availability-text'

const text = (value: string, values?: Record<string, unknown>) =>
  value.replace('{value0}', String(values?.value0))
const probe = { available: new Set<string>(), error: '', loaded: false, loading: false }

it('explains a pending, failed and empty provider check', () => {
  const message = (state: Partial<typeof probe>) =>
    harnessAvailabilityText({ ...probe, ...state }, text)
  expect(message({ loading: true })).toBe('Checking available providers…')
  expect(message({ error: 'Timed out' })).toBe('Could not check available providers: Timed out')
  expect(message({ loaded: true })).toContain('No providers available')
  expect(message({ loaded: true, available: new Set(['harness:codex']) })).toBe('')
  // Nothing was asked yet, for example while the computer is offline.
  expect(message({})).toBe('')
})
