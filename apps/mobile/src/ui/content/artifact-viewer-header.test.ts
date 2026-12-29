import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { expect, it, vi } from 'vite-plus/test'
import {
  artifactHeaderHeight,
  ArtifactViewerHeader,
  type ArtifactViewerAction,
} from './artifact-viewer-header'

vi.mock('react-native', () => ({ Pressable: 'Pressable', View: 'View' }))
vi.mock('../controls/icon', () => ({ Icon: 'Icon' }))
vi.mock('../layout/surface', () => ({ Surface: 'Surface' }))
vi.mock('./text', () => ({ Text: 'Text' }))
vi.mock('../theme', () => ({
  useTheme: () => ({
    colors: { text: '#fff', muted: '#999', accent: '#58f', selection: '#223', border: '#333' },
  }),
}))

type Host = { type: string; props: Record<string, unknown>; children: Host[]; text: string }

function render(node: ReactNode): Host[] {
  if (Array.isArray(node)) return node.flatMap(render)
  if (!isValidElement(node)) return []
  const element = node as ReactElement<Record<string, unknown>>
  if (typeof element.type === 'function')
    return render((element.type as (props: unknown) => ReactNode)(element.props))
  const children = element.props.children as ReactNode
  if (typeof element.type !== 'string') return render(children)
  return [
    {
      type: element.type,
      props: element.props,
      children: render(children),
      text: typeof children === 'string' ? children : '',
    },
  ]
}
const all = (nodes: Host[]): Host[] => nodes.flatMap((node) => [node, ...all(node.children)])

const action = (caption: string, icon: ArtifactViewerAction['icon']): ArtifactViewerAction => ({
  caption,
  icon,
  label: `${caption} action`,
  onPress: vi.fn(),
})
const actions = [
  action('Artifacts', 'artifactList'),
  action('Versions', 'history'),
  action('Code', 'code'),
  action('Export', 'share'),
  action('Reload', 'refresh'),
]
const view = (extra: Partial<Parameters<typeof ArtifactViewerHeader>[0]> = {}) =>
  all(
    render(
      createElement(ArtifactViewerHeader, {
        title: 'Quarterly numbers',
        details: 'HTML · Version 3 · Latest',
        actions,
        ...extra,
      }),
    ),
  )

it('is at least 50 px shorter than the stacked header it replaces', () => {
  // The old header: 18 + 44 px title row + 16 + toolbar (44 px button, 14 px caption, 8) + 14.
  const previousHeight = 18 + 44 + 16 + (44 + 14 + 8) + 14
  expect(artifactHeaderHeight).toBe(104)
  expect(previousHeight - artifactHeaderHeight).toBeGreaterThanOrEqual(50)
})

it('puts every action in one interactive glass capsule', () => {
  const surfaces = view().filter((node) => node.type === 'Surface')
  expect(surfaces).toHaveLength(1)
  expect(surfaces[0].props).toMatchObject({ glass: true, interactive: true, borderRadius: 999 })
  expect(surfaces[0].children.map((node) => node.props.accessibilityLabel)).toEqual(
    actions.map((item) => item.label),
  )
})

it('sizes each action from its caption, so no caption can be cut', () => {
  for (const button of view().filter((node) => node.type === 'Pressable')) {
    const style = (button.props.style as (state: { pressed: boolean }) => object)({
      pressed: false,
    })
    expect(style).not.toHaveProperty('width')
    expect(style).not.toHaveProperty('maxWidth')
    expect(style).toMatchObject({ flexGrow: 1, flexShrink: 0, minWidth: 44, minHeight: 44 })
    const caption = button.children.find((node) => node.type === 'Text')
    expect(caption?.props).not.toHaveProperty('numberOfLines')
  }
})

it('keeps the title and its details on one line each', () => {
  const texts = view().filter((node) => node.type === 'Text' && node.props.numberOfLines)
  expect(texts.map((node) => [node.text, node.props.numberOfLines])).toEqual([
    ['Quarterly numbers', 1],
    ['HTML · Version 3 · Latest', 1],
  ])
})

it('blocks a disabled action and marks the selected one', () => {
  const buttons = view({
    actions: [
      { ...actions[0], disabled: true },
      { ...actions[1], selected: true },
    ],
  }).filter((node) => node.type === 'Pressable')
  expect(buttons.map((node) => [node.props.disabled, node.props.accessibilityState])).toEqual([
    [true, { disabled: true, selected: false }],
    [false, { disabled: false, selected: true }],
  ])
})
