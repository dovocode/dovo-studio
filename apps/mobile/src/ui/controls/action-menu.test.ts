import { expect, it, vi } from 'vite-plus/test'
import { elements, hooks } from '../../tasks/test-hooks'
import { ActionMenu } from './action-menu'

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...(await import('../../tasks/test-hooks')).hooks,
}))
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  Modal: 'Modal',
  Pressable: 'Pressable',
  View: 'View',
  Keyboard: { metrics: () => undefined },
  useWindowDimensions: () => ({ width: 360, height: 640 }),
}))
vi.mock('react-native-screens', () => ({ FullWindowOverlay: 'Overlay' }))
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../layout/scroll', () => ({ AppScrollView: 'ScrollView' }))
vi.mock('../theme', () => ({ useTheme: () => ({ colors: {} }) }))
vi.mock('../content/text', () => ({ Text: 'Text' }))
vi.mock('./icon', () => ({ Icon: 'Icon' }))

it('activates once from TalkBack without a fresh press and ignores stale pointer releases', () => {
  hooks.reset()
  const onPress = vi.fn<() => void>()
  const onClose = vi.fn<() => void>()
  const show = (disabled = false) => {
    const menu = hooks.render(() =>
      ActionMenu({
        label: 'Actions',
        anchor: { x: 0, y: 0, width: 44, height: 44 },
        onClose,
        actions: [{ title: 'Send', label: 'Send', icon: 'send', disabled, onPress }],
      }),
    )
    return elements(menu).find((item) => item.accessibilityRole === 'menuitem')!
  }
  const action = show()
  expect(action.accessibilityActions).toEqual([{ name: 'activate' }])
  const activate = (item: Record<string, unknown>) =>
    (item.onAccessibilityAction as (event: unknown) => void)({
      nativeEvent: { actionName: 'activate' },
    })
  ;(action.onPress as () => void)()
  expect(onPress).not.toHaveBeenCalled()
  activate(action)
  activate(action)
  ;(action.onPress as () => void)()
  expect(onPress).toHaveBeenCalledTimes(1)
  expect(onClose).toHaveBeenCalledTimes(1)
  activate(show(true))
  expect(onPress).toHaveBeenCalledTimes(1)
  const fresh = show()
  ;(fresh.onPressIn as () => void)()
  ;(fresh.onPress as () => void)()
  expect(onPress).toHaveBeenCalledTimes(2)
})
