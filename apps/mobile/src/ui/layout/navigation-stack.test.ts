import { beforeEach, expect, it, vi } from 'vite-plus/test'

const device = vi.hoisted(() => ({
  OS: 'ios',
  Version: '26.1',
  theme: { mode: 'dark', highContrast: false, reduceTransparency: false },
}))
vi.mock('react-native', () => ({ Platform: device }))
vi.mock('expo-router', () => ({ Stack: () => null }))
vi.mock('../theme', () => ({
  useTheme: () => ({ ...device.theme, colors: { background: '#101014', text: '#fff' } }),
}))

async function headerOptions() {
  vi.resetModules()
  const { NavigationStack } = await import('./navigation-stack')
  const { headerTransparent, headerStyle, headerBlurEffect } = NavigationStack({ title: 'Threads' })
    .props.screenOptions
  return { headerTransparent, headerStyle, headerBlurEffect }
}
const solid = {
  headerTransparent: false,
  headerStyle: { backgroundColor: '#101014' },
  headerBlurEffect: undefined,
}

beforeEach(() => {
  device.OS = 'ios'
  device.Version = '26.1'
  device.theme = { mode: 'dark', highContrast: false, reduceTransparency: false }
})

it('leaves the iOS 26 header to UIKit so Liquid Glass has no second blur under it', async () => {
  expect(await headerOptions()).toEqual({
    headerTransparent: true,
    headerStyle: undefined,
    headerBlurEffect: undefined,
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
  })
})

it.each(['highContrast', 'reduceTransparency'] as const)(
  'keeps a solid header with %s',
  async (setting) => {
    device.theme[setting] = true
    expect(await headerOptions()).toEqual(solid)
  },
)

it('keeps a solid header on Android', async () => {
  device.OS = 'android'
  expect(await headerOptions()).toEqual(solid)
})
