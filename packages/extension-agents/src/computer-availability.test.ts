import { createElement, type ReactNode } from 'react'
import { runtimeProfile } from '@dovo/protocol'
import { createWorkspace } from '@dovo/studio-core/testing'
import { mount } from '../../extension-runtime/src/testing'
import { describe, expect, it, vi } from 'vite-plus/test'
import { HarnessInstructions } from './harness-instructions'
import { ScopedAgents } from './scoped-agents'

let store: object
vi.mock('./workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: object) => unknown) => select(store),
}))
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspaceSelector: (select: (value: object) => unknown) => select(store),
  useAppPreferences: () => ({}),
  useConfirmation: () => async () => true,
  useSettingsDraft: () => {},
}))
vi.mock('@dovo/studio-core/state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('@dovo/studio-core/harness-instructions', () => ({
  useHarnessInstructions: () => ({ files: [], notices: [], disabled: true }),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('@dovo/studio-ui/search-field', () => ({ SearchField: 'input' }))
vi.mock('@dovo/studio-ui/clipboard', () => ({ copyTextToClipboard: async () => {} }))
vi.mock('./agent-editor', () => ({ AgentEditor: () => null }))
vi.mock('./provider-check', () => ({ ProviderCheck: () => null }))
vi.mock('@dovo/studio-ui', () => ({
  AgentAvatar: () => null,
  Button: 'button',
  ChoicePicker: 'select',
  Disclosure: ({ children }: { children: ReactNode }) => children,
  FormField: 'label',
  SettingSource: () => null,
  Textarea: 'textarea',
}))

const profile = runtimeProfile(
  { address: 'http://desk.lan:51464', token: 'desk-device-token-123456' },
  'Desk',
)
describe.each([
  [
    'Agent profiles',
    () => createElement(ScopedAgents, { scope: 'global', onOpenRuntime: () => {} }),
    'Desk is offline. Reconnect it to manage its agent profiles.',
    'Update Dovo on Desk to manage agent profiles at every settings level.',
  ],
  [
    'Harness instruction files',
    () => createElement(HarnessInstructions),
    'Reconnect this computer to read or save files. Your drafts are kept.',
    'Update Dovo on this computer to edit harness instruction files.',
  ],
])('%s', (_, section, reconnect, update) => {
  it.each([
    ['offline', { connected: false, syncError: 'Connection refused', snapshot: null }, reconnect],
    ['waking', { connected: false, syncError: null, snapshot: null }, 'Connecting…'],
    [
      'waiting for its snapshot',
      { connected: true, syncError: null, snapshot: null },
      'Connecting…',
    ],
    ['outdated', { connected: true, syncError: null, snapshot: {} }, update],
  ])('explains a computer that is %s', (_, state, message) => {
    store = {
      ...state,
      workspace: { ...createWorkspace(), agents: [] },
      runtimes: [{ profile, connected: state.connected, snapshot: state.snapshot }],
      activeRuntimeId: profile.id,
      connection: profile.connection,
    }
    const text = mount(section()).text()
    expect([reconnect, 'Connecting…', update].filter((entry) => text.includes(entry))).toEqual([
      message,
    ])
  })
})
