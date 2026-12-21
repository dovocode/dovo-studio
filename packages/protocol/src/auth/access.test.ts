import { expect, it } from 'vite-plus/test'
import {
  accessLabel,
  accessModes,
  selectableAccessModes,
  supportsAccess,
  supportsUtilities,
} from './access'

it('offers four access modes while retaining existing read-only selections', () => {
  expect(accessModes.map((mode) => mode.id)).toEqual([
    'ask',
    'workspace-write',
    'auto',
    'full-access',
  ])
  expect(selectableAccessModes().map((mode) => mode.id)).toEqual(accessModes.map((mode) => mode.id))
  expect(selectableAccessModes('read-only').at(-1)?.id).toBe('read-only')
  expect(accessLabel('read-only')).toBe('Read only')
})

it('does not present Hermes approval policies as a read-only sandbox', () => {
  expect(supportsAccess('hermes', 'read-only')).toBe(false)
  for (const mode of accessModes) expect(supportsAccess('hermes', mode.id)).toBe(true)
})

it('offers the native Grok Build and installed Kiro permission modes', () => {
  expect(selectableAccessModes('workspace-write', 'grok').map(({ id }) => id)).toEqual([
    'ask',
    'auto',
    'full-access',
  ])
  expect(selectableAccessModes('auto', 'acp', 'kiro').map(({ id }) => id)).toEqual([
    'ask',
    'full-access',
  ])
})

it('restricts utilities to providers with a tool-disable boundary', () => {
  for (const provider of ['hermes', 'grok', 'muse'] as const) {
    expect(supportsUtilities(provider)).toBe(false)
    expect(supportsAccess(provider, 'read-only')).toBe(false)
  }
  expect(supportsUtilities('vibe')).toBe(false)
  expect(supportsAccess('vibe', 'read-only')).toBe(true)
  expect(supportsUtilities('copilot')).toBe(true)
})

it('offers Cursor supervised, auto-accept edits, auto-review, and full access modes', async () => {
  const { resolveProviderAccess, changeAgentProvider, defaultTaskHarness } =
    await import('../index.js')
  expect(selectableAccessModes('full-access', 'cursor').map((mode) => mode.id)).toEqual([
    'ask',
    'workspace-write',
    'auto',
    'full-access',
  ])
  expect(selectableAccessModes('read-only', 'cursor').at(-1)?.id).toBe('read-only')
  expect(supportsAccess('cursor', 'ask')).toBe(true)
  expect(supportsAccess('cursor', 'workspace-write')).toBe(true)
  expect(supportsAccess('cursor', 'read-only')).toBe(true)
  expect(resolveProviderAccess('cursor', 'ask')).toBe('ask')
  expect(resolveProviderAccess('cursor', 'workspace-write')).toBe('workspace-write')
  expect(resolveProviderAccess('cursor', 'auto')).toBe('auto')
  expect(
    changeAgentProvider(
      { ...defaultTaskHarness('codex'), id: 'a', name: 'A', permission: 'ask' },
      'cursor',
    ).permission,
  ).toBe('ask')
})
