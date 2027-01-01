import { createElement } from 'react'
import { runtimeProfile, type RuntimeOverview } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { createWorkspace } from '@dovo/studio-core/testing'
import { mount } from '@dovo/extension-runtime/testing'
import { expect, it, vi } from 'vite-plus/test'
import { BotCreateForm } from './bot-create'
import { botCreateHosts, botHostNeedsUpdate } from './bot-create-host'

let store: WorkspaceContextValue
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspace: () => store,
  useStudioHost: () => ({}),
  useConfirmation: () => async () => true,
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('./bot-template-gallery', () => ({ BotTemplateGalleryAndImport: () => null }))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  ChoicePicker: 'select',
  FormField: 'label',
  HarnessFields: () => null,
  Input: 'input',
  Textarea: 'textarea',
  permissionPolicyUIIssue: () => undefined,
}))

const computer = (name: string, overview: Partial<RuntimeOverview>): RuntimeOverview => ({
  profile: runtimeProfile({
    address: `http://${name}.lan:51464`,
    token: `${name}-device-token-123456`,
  }),
  snapshot: null,
  connected: false,
  lastSeen: null,
  error: null,
  pulls: null,
  pullError: null,
  ...overview,
})
const snapshot = (botsSupported?: boolean) =>
  ({ botsSupported, workspace: createWorkspace() }) as unknown as RuntimeOverview['snapshot']
const show = (...runtimes: RuntimeOverview[]) => {
  store = {
    runtimes,
    runtimeRegistry: { profiles: runtimes.map((entry) => entry.profile) },
    activeRuntimeId: null,
    localRuntimeId: null,
    connection: null,
  } as unknown as WorkspaceContextValue
  return store
}

it('asks for an update only after a computer reports that it lacks Bots', () => {
  const hosts = botCreateHosts(
    show(
      computer('asleep', { error: 'Connection refused' }),
      computer('old', { connected: true, snapshot: snapshot() }),
      computer('current', { connected: true, snapshot: snapshot(true) }),
    ),
  )
  expect(hosts.map((host) => [host.name, host.hasSnapshot, botHostNeedsUpdate(host)])).toEqual([
    ['asleep.lan', false, false],
    ['old.lan', true, true],
    ['current.lan', true, false],
  ])
})

it('labels a sleeping computer as offline and an old one as needing an update', () => {
  show(
    computer('asleep', { error: 'Connection refused' }),
    computer('old', { connected: true, snapshot: snapshot() }),
  )
  const screen = mount(
    createElement(BotCreateForm, {
      navigating: false,
      onCancel: () => {},
      onCreated: async () => true,
    }),
  )
  const labels = screen
    .nodes()
    .filter((node) => node.type === 'option')
    .map((node) => node.text)
  expect(labels).toEqual(['asleep.lan · Offline', 'old.lan · Online · Update required'])
  expect(screen.text()).toContain('This computer is offline. Your draft is kept.')
})
