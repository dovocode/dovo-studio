import { Children } from 'react'
import { expect, it, vi } from 'vite-plus/test'
import { SavedUploads } from '../runtime/connection/connection-status'
import { elements } from '../tasks/test-hooks'
import { OfflineOutboxSection } from './offline-outbox-section'

const computer = {
  connected: false,
  profile: { id: 'mac', name: 'Mac', connection: { address: 'http://mac' } },
  snapshot: { workspace: { tasks: [{ id: 'task', title: 'Review' }] } },
}
const upload = {
  id: 'upload',
  input: { id: '51d6c412-1b9a-4d6e-8d71-e027328c9106', taskId: 'task', name: 'note.txt', data: '' },
}
const actions: { id: string; label: string }[] = []
vi.mock('../runtime/connection/provider', () => ({
  useRuntime: () => ({
    overviews: [computer],
    mutationStatus: () => ({ pending: 1 + actions.length, actions }),
    attachmentUploads: () => [upload],
  }),
}))
vi.mock('expo-router', () => ({}))
vi.mock('react-native', () => ({ View: 'View' }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  InterfaceText: 'InterfaceText',
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../runtime/connection/account-context', () => ({}))
vi.mock('../runtime/connection/selector', () => ({}))
vi.mock('../runtime/connection/connection-progress', () => ({}))
vi.mock('../runtime/state/application-state', () => ({}))
vi.mock('../ui/controls/action', () => ({ Action: 'Action' }))
vi.mock('../ui/controls/use-action', () => ({ useAction: () => ({ busy: false }) }))
vi.mock('../ui/controls/pill', () => ({}))
vi.mock('../ui/layout/sheet', () => ({}))
vi.mock('../ui/layout/chrome-insets', () => ({}))
vi.mock('../ui/content/text', () => ({ Text: 'Text' }))
vi.mock('../ui/content/format-date', () => ({}))
vi.mock('../ui/theme', () => ({ useTheme: () => ({ styles: {} }) }))
vi.mock('./settings-theme', () => ({ useSettingsTheme: () => ({ colors: {}, styles: {} }) }))
vi.mock('./settings-controls', () => ({ SettingsAction: 'Action' }))
vi.mock('./settings-group', () => ({ SettingsGroup: 'Group', settingsInset: 16 }))

it('shows upload recovery in Settings and offers Clear only for ordinary actions', () => {
  const render = () => elements(OfflineOutboxSection())
  const onlyUploads = render()
  expect(onlyUploads.some((item) => item.label === 'Clear')).toBe(false)
  const props = onlyUploads.find((item) => item.component === SavedUploads)!
  const controls = () => SavedUploads(props as Parameters<typeof SavedUploads>[0])
  expect(Children.toArray(controls().props.children)).toHaveLength(1)
  expect(elements(controls())).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ children: 'note.txt · Review' }),
      expect.objectContaining({ label: 'Attach to current task draft', disabled: true }),
      expect.objectContaining({ label: 'Discard saved upload', disabled: true }),
    ]),
  )
  computer.connected = true
  actions.push({ id: 'message', label: 'Send message' })
  expect(render().some((item) => item.label === 'Clear')).toBe(true)
  expect(
    elements(controls()).find((item) => item.label === 'Attach to current task draft')?.disabled,
  ).toBe(false)
})
