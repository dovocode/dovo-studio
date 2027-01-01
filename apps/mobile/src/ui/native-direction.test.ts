import { beforeEach, expect, it, vi } from 'vite-plus/test'

const native = vi.hoisted(() => ({
  platform: 'ios',
  allowRTL: vi.fn<(value: boolean) => void>(),
  forceRTL: vi.fn<(value: boolean) => void>(),
  swapLeftAndRightInRTL: vi.fn<(value: boolean) => void>(),
}))
vi.mock('react-native', () => ({
  I18nManager: native,
  Platform: {
    get OS() {
      return native.platform
    },
  },
}))
import { syncNativeDirection } from './native-direction'

beforeEach(() => {
  vi.clearAllMocks()
  native.platform = 'ios'
})

it('mirrors native chrome for a right-to-left language', () => {
  syncNativeDirection('rtl')
  expect(native.allowRTL).toHaveBeenLastCalledWith(true)
  expect(native.forceRTL).toHaveBeenLastCalledWith(true)
})

it('returns to left-to-right, also on a phone set to a right-to-left language', () => {
  syncNativeDirection('rtl')
  syncNativeDirection('ltr')
  expect(native.allowRTL).toHaveBeenLastCalledWith(false)
  expect(native.forceRTL).toHaveBeenLastCalledWith(false)
})

it('leaves the browser build alone', () => {
  native.platform = 'web'
  syncNativeDirection('rtl')
  expect(native.forceRTL).not.toHaveBeenCalled()
})
