import type { ReactElement } from 'react'
import { beforeEach, expect, it, vi } from 'vite-plus/test'

const device = vi.hoisted(() => ({
  OS: 'ios',
  Version: '26.1',
  lowPower: false,
  theme: { mode: 'dark', highContrast: false, reduceTransparency: false },
}))
const part = vi.hoisted(() => (name: string) => Object.assign(() => null, { displayName: name }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useRef: (current: unknown) => ({ current }),
}))
vi.mock('react-native', () => ({
  Platform: device,
  Pressable: part('Pressable'),
  View: part('View'),
  StyleSheet: { flatten: (style: unknown) => Object.assign({}, ...[style].flat()) },
}))
vi.mock('@expo/ui/swift-ui', () => ({
  Button: part('Button'),
  Capsule: part('Capsule'),
  Host: part('Host'),
  Menu: part('Menu'),
  RoundedRectangle: part('RoundedRectangle'),
}))
vi.mock('@expo/ui/swift-ui/modifiers', () => ({
  foregroundStyle: () => 'fill',
  glassEffect: () => 'glass',
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../controls/icon', () => ({ Icon: part('Icon') }))
vi.mock('../controls/native-icon', () => ({
  NativeIcon: part('NativeIcon'),
  NativeMenuButton: part('NativeMenuButton'),
}))
vi.mock('../../runtime/state/power', () => ({
  useLowPowerMode: () => device.lowPower,
  usePowerConstrained: () => device.lowPower,
}))
vi.mock('../theme', () => ({
  useTheme: () => ({ ...device.theme, colors: { surface: '#1c1e22', border: '#333' } }),
}))

const shown = (element: ReactElement) => (element.type as { displayName?: string }).displayName

/** What stands behind a floating bar and behind a round button such as Close. */
async function floatingControls() {
  vi.resetModules()
  const { Surface } = await import('./surface.ios')
  const { SolidSurface } = await import('./solid-surface')
  const { IconButton } = await import('../controls/icon-button')
  const bar = Surface({ glass: true, borderRadius: 20 })
  const close = IconButton({
    label: 'Close',
    icon: 'close',
    variant: 'bordered',
    onPress: () => undefined,
  })
  return {
    bar: bar.type === SolidSurface ? 'solid' : 'glass',
    close:
      shown(close) === 'Host'
        ? 'glass'
        : (
            close.props as { style: (state: { pressed: boolean }) => { backgroundColor: string } }
          ).style({ pressed: false }).backgroundColor,
  }
}

const solid = { bar: 'solid', close: '#1c1e22' }

beforeEach(() => {
  device.OS = 'ios'
  device.Version = '26.1'
  device.lowPower = false
  device.theme = { mode: 'dark', highContrast: false, reduceTransparency: false }
})

it('draws the system glass on iOS 26', async () => {
  expect(await floatingControls()).toEqual({ bar: 'glass', close: 'glass' })
})

it('uses a solid palette fill before iOS 26 instead of an imitation', async () => {
  device.Version = '18.5'
  expect(await floatingControls()).toEqual(solid)
})

it.each([
  ['Reduce Transparency', () => (device.theme.reduceTransparency = true)],
  ['high contrast', () => (device.theme.highContrast = true)],
  ['Low Power Mode', () => (device.lowPower = true)],
])('uses a solid palette fill with %s on iOS 26', async (_setting, turnOn) => {
  turnOn()
  expect(await floatingControls()).toEqual(solid)
})
