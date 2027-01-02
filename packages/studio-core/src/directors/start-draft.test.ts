import { expect, it, vi } from 'vite-plus/test'
import { captainStartIntentSchema, decode } from '@dovo/protocol'
import {
  createDirectorDraftStore,
  directorStartIntent,
  emptyDirectorStartDraft,
} from './start-draft'
import { directorTemplates } from './templates'

const memory = () => {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }
}

it('restores a draft after a restart and forgets it once cleared', () => {
  const storage = memory()
  createDirectorDraftStore(() => storage).set('t', { enabled: true, rules: 'Run tests ' })
  const restarted = createDirectorDraftStore(() => storage)
  expect(restarted.get('t')).toMatchObject({ enabled: true, rules: 'Run tests ' })
  expect(restarted.get('t')).toBe(restarted.get('t'))
  restarted.clear('t')
  expect(createDirectorDraftStore(() => storage).get('t')).toEqual(emptyDirectorStartDraft)
})

it('keeps working in memory when storage is refused or holds invalid data', () => {
  const refused = createDirectorDraftStore(() => {
    throw new Error('Storage is disabled')
  })
  const listener = vi.fn<() => void>()
  refused.subscribe(listener)
  refused.set('t', { description: 'Release' })
  expect(refused.get('t').description).toBe('Release')
  expect(listener).toHaveBeenCalledTimes(1)
  const storage = memory()
  storage.values.set('dovo:director-draft:t', '{"enabled":"yes"}')
  expect(createDirectorDraftStore(() => storage).get('t')).toEqual(emptyDirectorStartDraft)
})

it('sends only filled settings that the runtime accepts', () => {
  const v2 = { v2Supported: true }
  const enabled = { ...emptyDirectorStartDraft, enabled: true }
  expect(directorStartIntent(emptyDirectorStartDraft, v2)).toBeUndefined()
  expect(directorStartIntent({ ...enabled, rules: '  ', wake: 'manual' }, v2)).toEqual({
    enabled: true,
    wake: 'manual',
  })
  const older = { ...enabled, rules: 'Run tests', instructions: 'Plan first' }
  expect(directorStartIntent(older, { v2Supported: false })).toEqual({
    enabled: true,
    rules: 'Run tests',
  })
  for (const { id, settings } of directorTemplates((text) => text)) {
    const intent = directorStartIntent({ ...enabled, ...settings, preset: id }, v2)
    expect(decode(captainStartIntentSchema, intent)).toMatchObject({ preset: id, ...settings })
  }
})
