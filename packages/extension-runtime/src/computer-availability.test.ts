import { createElement, type ReactElement } from 'react'
import { runtimeProfile, type RuntimeOverview } from '@dovo/protocol'
import { mount } from './testing'
import { describe, expect, it, vi } from 'vite-plus/test'
import { ComputerSshSettings } from './computer-ssh-settings'
import { ConnectSettings } from './connect-settings'
import { DeviceManager } from './device-manager'
import { RuntimeIconSettings } from './runtime-icon-settings'
import { RemoteDesktopPreferences } from './runtime-preferences'

let store: object
vi.mock('./workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: object) => unknown) => select(store),
  useSelectedWorkspaceExact: (select: (value: object) => unknown) => select(store),
}))
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useAppPreferences: () => ({}),
  useAccount: () => ({ client: {}, directory: null, login: null, loaded: true }),
  useStudioHost: () => ({
    accountStorage: {},
    openExternalLink: async () => {},
    navigate: () => {},
  }),
}))
vi.mock('@dovo/studio-core/state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('@dovo/studio-ui/runtime-icon', () => ({ RuntimeIcon: () => null }))
vi.mock('@dovo/studio-ui', () => ({
  Badge: 'span',
  Button: 'button',
  Checkbox: 'input',
  Input: 'input',
}))
vi.mock('./relay-settings', () => ({ RelaySettings: () => null }))
vi.mock('./desktop-network', () => ({ DesktopNetwork: () => null }))
vi.mock('./pairing-guide', () => ({ PairingGuide: () => null }))

const profile = runtimeProfile(
  { address: 'http://desk.lan:51464', token: 'desk-device-token-123456' },
  'Desk',
)
const offline = { connected: false, error: 'Connection refused', snapshot: null }
const waking = { connected: false, error: null, snapshot: null }
const outdated = { connected: true, error: null, snapshot: {} }
type State = { connected: boolean; error: string | null; snapshot: object | null }

/** Renders one settings section for a computer in this state. */
function render(section: (source: RuntimeOverview) => ReactElement, state: State) {
  store = {
    connected: state.connected,
    syncError: state.error,
    snapshot: state.snapshot,
    connection: profile.connection,
    activeRuntimeId: profile.id,
    runtimeRegistry: { profiles: [profile] },
  }
  return mount(section({ profile, ...state } as unknown as RuntimeOverview)).text()
}

describe.each([
  [
    'Computer icon',
    (source: RuntimeOverview) => createElement(RuntimeIconSettings, { source }),
    'Reconnect this computer to customize its icon.',
    'Update this runtime to customize its icon.',
  ],
  [
    'SSH address',
    (source: RuntimeOverview) => createElement(ComputerSshSettings, { source }),
    'Reconnect this computer to share its SSH address.',
    'Update this computer to share its SSH address.',
  ],
  [
    'Dovo Connect',
    () => createElement(ConnectSettings),
    'Reconnect this computer to enable Connect from a paired device.',
    'Update Dovo on this computer to enable Connect from a paired device.',
  ],
  [
    'Remote desktop',
    () => createElement(RemoteDesktopPreferences),
    'Reconnect this computer to use remote desktop.',
    'Remote desktop requires a newer runtime. Update this computer to use it.',
  ],
])('%s', (_, section, reconnect, update) => {
  it.each([
    ['offline', offline, reconnect],
    ['waking', waking, 'Connecting…'],
    ['connected without a snapshot', { ...waking, connected: true }, 'Connecting…'],
    ['outdated', outdated, update],
  ])('explains a computer that is %s', (_, state, message) => {
    const text = render(section, state)
    expect([reconnect, 'Connecting…', update].filter((entry) => text.includes(entry))).toEqual([
      message,
    ])
  })
})

describe('Trusted devices', () => {
  const empty = 'No paired devices yet'
  it.each([
    ['offline', offline, 'Reconnect this computer to see its paired devices.'],
    ['waking', waking, 'Connecting…'],
    ['loaded without devices', { ...outdated, snapshot: { devices: [] } }, empty],
  ])('describes the list of a computer that is %s', (_, state, message) => {
    const text = render(() => createElement(DeviceManager), state)
    expect(text).toContain(message)
    expect(text.includes(empty)).toBe(message === empty)
  })
})
