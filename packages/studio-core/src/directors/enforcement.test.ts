import { expect, it } from 'vite-plus/test'
import { directorEnforcement, directorEnforcementText } from './enforcement'

const text = (value: string, values?: Readonly<Record<string, unknown>>) =>
  value.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key]))

it('promises read-only only for harnesses that have a read-only session', () => {
  expect(directorEnforcement('codex')).toBe('enforced')
  expect(directorEnforcement('claude')).toBe('enforced')
  expect(directorEnforcement('acp')).toBe('asks-first')
  for (const provider of ['hermes', 'grok', 'muse'] as const)
    expect(directorEnforcement(provider)).toBe('instructions-only')
  expect(directorEnforcement(undefined)).toBe('unknown')
})

it('says what Studio cannot block', () => {
  expect(directorEnforcementText('acp', text)).toContain('cannot block an edit')
  expect(directorEnforcementText('grok', text)).toContain('Studio cannot block it')
  expect(directorEnforcementText('codex', text)).toContain('cannot change files')
})
