import type { AgentWidget, AgentWidgetInteraction } from '@dovo/protocol'
import type { ReactElement, ReactNode } from 'react'
import { expect, it, vi } from 'vite-plus/test'
import { AgentWidgetsPanel } from './agent-widgets-panel'

const part = vi.hoisted(() => () => () => null)
vi.mock('react-native', () => ({ Alert: {}, Linking: {}, Pressable: part(), View: part() }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, string>) =>
    text.replace(/\{(\w+)\}/g, (_match, key: string) => values?.[key] ?? ''),
}))
vi.mock('../ui/theme', () => ({ useTheme: () => ({ colors: {}, styles: {} }) }))
vi.mock('../ui/content/text', () => ({ Text: part() }))
vi.mock('../ui/controls/action', () => ({ Action: part() }))
vi.mock('../ui/controls/icon', () => ({ Icon: part() }))
vi.mock('../ui/controls/icon-button', () => ({ IconButton: part() }))

type Props = {
  children?: ReactNode
  label?: string
  accessibilityLabel?: string
  accessibilityRole?: string
  accessibilityState?: { checked?: boolean }
  onPress?: () => void
}
function elements(node: ReactNode): Array<ReactElement<Props>> {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const element = node as ReactElement<Props>
  return [element, ...elements(element.props.children)]
}

const widget: AgentWidget = {
  id: 'release',
  title: 'Release',
  updatedAt: '2026-12-25T12:00:00.000Z',
  elements: [
    {
      kind: 'checklist',
      id: 'steps',
      items: [
        { id: 'build', label: 'Build', checked: true },
        { id: 'ship', label: 'Ship', checked: false },
      ],
    },
    { kind: 'counter', id: 'retries', label: 'Retries', value: 2 },
  ],
}

function panel(supported = true) {
  const sent: AgentWidgetInteraction[] = []
  const shown = elements(
    AgentWidgetsPanel({
      supported,
      widgets: [widget],
      onInteract: async (interaction) => {
        sent.push(interaction)
        return { outcome: { allowed: true }, widget }
      },
    }),
  )
  return { sent, shown }
}

it('shows checklist items as checkboxes that say whether they are done', () => {
  const { sent, shown } = panel()
  const boxes = shown.filter(({ props }) => props.accessibilityRole === 'checkbox')
  expect(
    boxes.map(({ props }) => [props.accessibilityLabel, props.accessibilityState?.checked]),
  ).toEqual([
    ['Build', true],
    ['Ship', false],
  ])
  boxes[1].props.onPress?.()
  expect(sent).toEqual([
    { kind: 'toggle-checklist', widgetId: 'release', elementId: 'steps', itemId: 'ship' },
  ])
})

it('steps a counter with buttons that name what they change', () => {
  const { sent, shown } = panel()
  for (const label of ['Decrease Retries', 'Increase Retries'])
    shown.find(({ props }) => props.label === label)?.props.onPress?.()
  expect(sent).toEqual([
    { kind: 'step-counter', widgetId: 'release', elementId: 'retries', delta: -1 },
    { kind: 'step-counter', widgetId: 'release', elementId: 'retries', delta: 1 },
  ])
})

it('stays hidden on a computer without agent widgets', () => {
  expect(panel(false).shown).toEqual([])
})
