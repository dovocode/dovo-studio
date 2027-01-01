import { expect, it, vi } from 'vite-plus/test'
import { decode, runtimeRegistrySchema, toggleRuntimePinned } from '@dovo/protocol'
import { elements, hooks } from '../tasks/test-hooks'
import DevicesScreen from './devices'
import { DeviceHostSettings } from './device-host-settings'

const read = vi.fn<() => Promise<unknown>>()
const draftState = vi.fn()
let skipped = 0
let registry = decode(runtimeRegistrySchema, {
  version: 1,
  activeId: 'first',
  profiles: ['first', 'second'].map((id) => ({
    id,
    name: id,
    connection: { address: 'http://' + id + '.lan', token: 'test-device-token-12345' },
  })),
})
function toggle(id: string) {
  registry = decode(
    runtimeRegistrySchema,
    JSON.parse(JSON.stringify(toggleRuntimePinned(registry, id))),
  )
}

vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const { hooks } = await import('../tasks/test-hooks')
  return { ...react, ...hooks, useContext: () => toggle }
})
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  RefreshControl: 'RefreshControl',
  View: 'View',
  ScrollView: 'ScrollView',
}))
vi.mock('expo-router', () => ({ useLocalSearchParams: () => ({}) }))
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new-host' }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  InterfaceText: 'I18n',
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../runtime/connection/provider', () => ({
  RuntimeScope: 'Scope',
  ToggleRuntimePin: {},
  useRuntime: () => ({
    ...registry,
    connected: true,
    profile: registry.profiles[1],
    read,
    overviews: registry.profiles.map((profile) => ({ profile, connected: false })),
  }),
}))
vi.mock('../runtime/connection/mutation-storage', () => ({
  lastCorruptRecoveryCount: () => skipped,
}))
vi.mock('../runtime/preferences/settings-target', () => ({
  useSettingsDraft: (...args: unknown[]) => draftState(...args),
}))
vi.mock('../runtime/state/application-state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('../runtime/connection/connection-type', () => ({ useConnectionTypes: () => () => null }))
vi.mock('../ui/controls/use-action', () => ({
  useAction: () => ({ act: (run: () => void) => run() }),
}))
vi.mock('../ui/content/runtime-icon', () => ({ runtimeIconName: () => 'computer' }))
vi.mock('./settings-theme', () => ({
  SettingsPage: 'Page',
  SettingsSheet: 'Sheet',
  useSettingsTheme: () => ({ colors: {}, styles: {} }),
}))
vi.mock('./settings-controls', () => ({
  SettingsAction: 'Action',
  SettingsField: 'Field',
  SettingsChoice: 'Choice',
}))
vi.mock('./settings-group', () => ({
  SettingsGroup: 'Group',
  SettingsRow: 'Row',
  SettingsSwitchRow: 'Switch',
  settingsInset: 0,
  settingsTextInset: 0,
}))
vi.mock('./settings-search', () => ({ SettingsScrollView: 'Scroll' }))
vi.mock('../ui/layout/scroll', () => ({ AppScrollView: 'ScrollView' }))
vi.mock('./device-host-editor', () => ({ DeviceHostEditor: 'Editor' }))
vi.mock('../runtime/connection/database-space', () => ({ DatabaseSpace: 'DatabaseSpace' }))
vi.mock('../shell/companion-copy', () => ({
  companionCopy: 'companionCopy',
  useCompanionCopy: () => ({
    quickAi: 'Quick AI',
    shortcutsQuickAiIos: 'Shortcuts iOS',
    shortcutsQuickAiAndroid: 'Shortcuts Android',
    shortcutsQuickAiUrl: 'dovo://quick-ai',
    shortcutsSearchUrl: 'dovo://search',
  }),
}))
vi.mock('../shell/quick-open', () => ({ openQuickOpen: 'openQuickOpen' }))
vi.mock('../runtime/connection/account-panel', () => ({ AccountPanel: 'AccountPanel' }))
vi.mock('../runtime/connection/service-url-settings', () => ({
  ServiceUrlSettings: 'ServiceUrlSettings',
}))
vi.mock('../runtime/connection/runtime-icon-settings', () => ({
  RuntimeIconSettings: 'RuntimeIconSettings',
}))
vi.mock('./computer-updates', () => ({ ComputerUpdates: 'ComputerUpdates' }))
vi.mock('../runtime/preferences/task-default-settings', () => ({
  TaskDefaultSettings: 'TaskDefaultSettings',
}))
vi.mock('../runtime/connection/runtime-preferences', () => ({
  RuntimePreferences: 'RuntimePreferences',
}))
vi.mock('../runtime/state/activity', () => ({ ActivityLog: 'ActivityLog' }))
vi.mock('../runtime/preferences/command-settings', () => ({ CommandSettings: 'CommandSettings' }))
vi.mock('../runtime/connection/pair-computer', () => ({ PairComputer: 'PairComputer' }))
vi.mock('../runtime/connection/upgrade-internet', () => ({ UpgradeInternet: 'UpgradeInternet' }))
vi.mock('../runtime/connection/connect-settings', () => ({ ConnectSettings: 'ConnectSettings' }))
vi.mock('../runtime/connection/relay-settings', () => ({ RelaySettings: 'RelaySettings' }))
vi.mock('../runtime/connection/local-network-setting', () => ({
  LocalNetworkSetting: 'LocalNetworkSetting',
}))
vi.mock('../runtime/connection/peer-relay-choice', () => ({ PeerRelayChoice: 'PeerRelayChoice' }))
vi.mock('../runtime/connection/connection-help', () => ({ ConnectionHelp: 'ConnectionHelp' }))
vi.mock('../ui/content/text', () => ({ Text: 'Text' }))
vi.mock('../ui/layout/screen-header', () => ({ ScreenHeader: 'ScreenHeader' }))
vi.mock('../tasks/list/mobile-quick-unlock-sheet', () => ({
  MobileQuickUnlockSheet: 'MobileQuickUnlockSheet',
}))

function openComputer() {
  hooks.reset()
  const list = () => elements(hooks.render(DevicesScreen))
  const rows = list().filter((node) => node.testID)
  const row = rows.find((node) => node.testID === 'Computer second')!
  ;(row.onPress as () => void)()
  const screen = list().find((node) => node.onClose && typeof node.component === 'function')!
  hooks.reset()
  const settings = () =>
    elements(hooks.render(() => (screen.component as (props: unknown) => React.ReactNode)(screen)))
  return { order: rows.map((node) => node.testID), settings }
}

it('pins and unpins the selected computer without changing the active connection', () => {
  const original = openComputer()
  const pin = original.settings().find((node) => node.label === 'Pin')!
  ;(pin.onPress as () => void)()
  const pinned = openComputer()
  expect(pinned.order).toEqual(['Computer second', 'Computer first'])
  const unpin = pinned.settings().find((node) => node.label === 'Unpin')!
  ;(unpin.onPress as () => void)()
  expect(openComputer().order).toEqual(original.order)
  expect(registry.activeId).toBe('first')
})

it.each([0, 2])('waits for recovery before showing empty or skipped (%i)', async (count) => {
  const { settings } = openComputer()
  const row = settings().find((node) => node.title === 'Recovered edits')!
  ;(row.onPress as () => void)()
  const panel = settings().find((node) => typeof node.component === 'function')!
  hooks.reset()
  skipped = 0
  read.mockResolvedValueOnce({ edits: [] })
  const view = () => elements(hooks.render(panel.component as () => React.ReactNode))
  expect(view().some((node) => node.children === 'Loading…')).toBe(true)
  expect(view().some((node) => node.children === 'No recovered edits.')).toBe(false)
  skipped = count
  await vi.waitFor(() => expect(view().some((node) => node.children === 'Loading…')).toBe(false))
  expect(view().some((node) => node.children === 'No recovered edits.')).toBe(!count)
  if (count)
    expect(view().find((node) => node.accessibilityRole === 'alert')?.children).toContain(count)
})

it('registers a standalone host draft until the editor is cancelled', async () => {
  hooks.reset()
  read.mockResolvedValueOnce({ enabled: true, hosts: [] })
  const view = () => elements(hooks.render(() => DeviceHostSettings({})))
  await vi.waitFor(() => expect(view().some((node) => node.label === 'Add device host')).toBe(true))
  const add = view().find((node) => node.label === 'Add device host')!
  ;(add.onPress as () => void)()
  const editor = view().find((node) => node.draft)!
  expect(draftState).toHaveBeenLastCalledWith(true, false)
  ;(editor.onCancel as () => void)()
  view()
  expect(draftState).toHaveBeenLastCalledWith(false, false)
})
