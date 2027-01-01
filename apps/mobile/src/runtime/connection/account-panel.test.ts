import { expect, it, vi } from 'vite-plus/test'
import { elements, hooks } from '../../tasks/test-hooks'
import { AccountPanel } from './account-panel'

const unlink = vi.fn<(id: string) => void>()
const alert = vi.hoisted(() =>
  vi.fn<
    (title: string, message: string, buttons: { style: string; onPress?: () => void }[]) => void
  >(),
)
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...(await import('../../tasks/test-hooks')).hooks,
}))
vi.mock('react-native', () => ({ Alert: { alert }, View: 'View' }))
vi.mock('expo-crypto', () => ({}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  InterfaceText: 'I18n',
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('./provider', () => ({ useRuntime: () => ({ overviews: [] }) }))
vi.mock('./account-provider', () => ({
  useMobileAccount: () => ({
    client: { unlink, sessionId: () => 'session' },
    directory: {
      user: { id: 'me', name: 'Me' },
      servers: [
        { id: 'mac', name: 'Mac', internet: { online: true } },
        { id: 'pc', name: 'PC', address: 'http://pc' },
      ],
    },
  }),
}))
vi.mock('./peer-transport', () => ({}))
vi.mock('../../screens/settings-controls', () => ({
  SettingsAction: 'Action',
  SettingsChoice: 'Choice',
}))
vi.mock('../../screens/settings-theme', () => ({ useSettingsTheme: () => ({ styles: {} }) }))
vi.mock('../../ui/content/sharing-people', () => ({}))
vi.mock('../../ui/content/text', () => ({ Text: 'Text' }))

it('requires confirmation for Dovo Connect and keeps ordinary unlink available', () => {
  hooks.reset()
  const press = (label: string) => {
    const controls = elements(hooks.render(() => AccountPanel({ onPair: () => {} })))
    const button = controls.find((item) => item.label === label)!
    ;(button.onPress as () => void)()
  }
  press('Manage linked computers')
  press('Disable Dovo Connect for {value0}')
  const [, message, buttons] = alert.mock.calls[0]
  expect(message).toContain('LAN or VPN')
  expect(buttons[0].style).toBe('cancel')
  buttons[0].onPress?.()
  expect(unlink).not.toHaveBeenCalled()
  buttons[1].onPress?.()
  expect(unlink).toHaveBeenCalledExactlyOnceWith('mac')
  press('Unlink {value0}')
  expect(unlink).toHaveBeenLastCalledWith('pc')
  expect(alert).toHaveBeenCalledTimes(1)
})
