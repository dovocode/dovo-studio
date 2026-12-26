import { beforeEach, expect, it, vi } from 'vite-plus/test'

const device = vi.hoisted(() => ({
  OS: 'ios',
  Version: '26.1',
  lowPower: false,
  theme: { mode: 'dark', highContrast: false, reduceTransparency: false },
}))
vi.mock('react-native', () => ({ Platform: device }))
vi.mock('expo-router', () => ({ Stack: () => null }))
vi.mock('../../runtime/state/power', () => ({
  useLowPowerMode: () => device.lowPower,
  usePowerConstrained: () => device.lowPower,
}))
vi.mock('../theme', () => ({
  useTheme: () => ({ ...device.theme, colors: { background: '#101014', text: '#fff' } }),
}))

async function headerOptions() {
  vi.resetModules()
  const { NavigationStack } = await import('./navigation-stack')
  const { headerTransparent, headerStyle, headerBlurEffect, scrollEdgeEffects } = NavigationStack({
    title: 'Threads',
  }).props.screenOptions
  return { headerTransparent, headerStyle, headerBlurEffect, scrollEdgeEffects }
}
const solid = {
  headerTransparent: false,
  headerStyle: { backgroundColor: '#101014' },
  headerBlurEffect: undefined,
  scrollEdgeEffects: undefined,
}

beforeEach(() => {
  device.OS = 'ios'
  device.Version = '26.1'
  device.lowPower = false
  device.theme = { mode: 'dark', highContrast: false, reduceTransparency: false }
})

it('uses the system Liquid Glass bar and soft edge effects on iOS 26', async () => {
  expect(await headerOptions()).toEqual({
    headerTransparent: undefined,
    headerStyle: undefined,
    headerBlurEffect: undefined,
    scrollEdgeEffects: { top: 'soft', bottom: 'soft' },
  })
})

it.each([
  ['dark', 'systemChromeMaterialDark'],
  ['light', 'systemChromeMaterialLight'],
])('gives the %s header a system material before iOS 26', async (mode, headerBlurEffect) => {
  device.Version = '18.5'
  device.theme.mode = mode
  expect(await headerOptions()).toEqual({
    headerTransparent: true,
    headerStyle: undefined,
    headerBlurEffect,
    scrollEdgeEffects: undefined,
  })
})

it.each(['highContrast', 'reduceTransparency'] as const)(
  'keeps a solid header with %s',
  async (setting) => {
    device.theme[setting] = true
    expect(await headerOptions()).toEqual(solid)
  },
)

it('keeps a solid header in Low Power Mode', async () => {
  device.lowPower = true
  expect(await headerOptions()).toEqual(solid)
})

it('keeps a solid header on Android', async () => {
  device.OS = 'android'
  expect(await headerOptions()).toEqual(solid)
})

it.each([
  ['iOS 26', {}, true],
  ['iOS 18, where the bar is already a material', { Version: '18.5' }, false],
  ['high contrast', { theme: { ...device.theme, highContrast: true } }, false],
  ['Reduce Transparency', { theme: { ...device.theme, reduceTransparency: true } }, false],
  ['Low Power Mode', { lowPower: true }, false],
  ['Android', { OS: 'android' }, false],
])('decides whether bar controls bring their own glass: %s', async (_, change, glass) => {
  Object.assign(device, change)
  vi.resetModules()
  const { useLiquidGlass } = await import('./floating-chrome')
  expect(useLiquidGlass()).toBe(glass)
})
