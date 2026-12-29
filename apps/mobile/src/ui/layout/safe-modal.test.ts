import type { ReactElement } from 'react'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { centeredInsets, SafeModal } from './safe-modal'

const device = vi.hoisted(() => ({ OS: 'android' }))
vi.mock('react-native', () => ({ Modal: 'Modal', Platform: device, View: 'View' }))
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: 'SafeAreaProvider',
  SafeAreaView: 'SafeAreaView',
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 48 }),
}))
vi.mock('../theme', () => ({ useTheme: () => ({ styles: { screen: { flex: 1 } } }) }))

type Node = ReactElement<{ children: Node; style?: unknown[] }>
function safeArea(transparent: boolean) {
  const modal = SafeModal({ transparent, children: null }) as Node
  const area = modal.props.children.props.children
  return typeof area.type === 'function'
    ? (area.type as (props: unknown) => Node)(area.props)
    : area
}

beforeEach(() => {
  device.OS = 'android'
})

it('keeps an Android dialog in the center beside a landscape cutout', () => {
  expect(safeArea(true).props.style).toContainEqual({ paddingVertical: 0, paddingHorizontal: 48 })
})

it('uses the larger inset on both opposite sides', () => {
  expect(centeredInsets({ top: 24, right: 0, bottom: 48, left: 0 })).toEqual({
    paddingVertical: 48,
    paddingHorizontal: 0,
  })
})

it('keeps the exact safe area for full screens and on iOS', () => {
  expect(safeArea(false).type).toBe('SafeAreaView')
  device.OS = 'ios'
  expect(safeArea(true).type).toBe('SafeAreaView')
})
