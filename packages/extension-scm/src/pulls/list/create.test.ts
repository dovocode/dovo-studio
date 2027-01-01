import { expect, it, vi } from 'vite-plus/test'
import { Children, isValidElement, type ReactNode } from 'react'
import { CreatePull } from './create'

let index = 0
const states: unknown[] = []
function useState<T>(initial: T | (() => T)) {
  const slot = index++
  if (!(slot in states))
    states[slot] = typeof initial === 'function' ? (initial as () => T)() : initial
  return [
    states[slot],
    (value: T) => {
      states[slot] = value
    },
  ]
}
vi.mock('@dovo/studio-core/state', () => ({ useApplicationState: useState }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => void) => effect(),
  useRef: <T>(current: T) => ({ current }),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({ useInterfaceText: () => String }))
let connected = true
vi.mock('@dovo/studio-core', () => ({
  useWorkspace: () => ({ connected, workspace: { repositories: [], tasks: [] } }),
  useStudioHost: () => ({}),
  readAppPreferences: () => ({ pullDraft: true }),
  useAppPreferences: () => ({ prePushVerifyEnabled: false, prePushVerifyCommands: {} }),
  pullCreateOptionsSchema: {},
}))
let resolveDetail: (value: unknown) => void
const detail = new Promise((resolve) => {
  resolveDetail = resolve
})
vi.mock('../../connections/verified-read', () => ({
  useVerifiedRead: () => async (path: string) => {
    if (path.endsWith('/detail')) return detail
    if (path.endsWith('/overview')) return { pulls: [] }
    return { draft: true }
  },
}))

type Control = {
  children?: ReactNode
  'aria-label'?: string
  checked?: boolean
  disabled?: boolean
  onValueChange?: (value: string) => void
  onCheckedChange?: (value: boolean) => void
}
function controls() {
  index = 0
  const tree = CreatePull({ initialRepositoryId: 'repo', onClose: () => {}, onCreated: () => {} })
  const items: Control[] = []
  function visit(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (!isValidElement<Control>(child)) return
      items.push(child.props)
      visit(child.props.children)
    })
  }
  visit(tree)
  return items
}

it('keeps the explicit draft choice through reconnect and locks base during parent lookup', async () => {
  controls()
  await vi.waitFor(() =>
    expect(controls().find((item) => item.onCheckedChange)?.checked).toBe(true),
  )
  controls().find((item) => item.onCheckedChange)!.onCheckedChange!(false)
  connected = false
  controls()
  connected = true
  controls()
  await vi.waitFor(() =>
    expect(controls().find((item) => item.onCheckedChange)?.checked).toBe(false),
  )
  controls().find((item) => item['aria-label'] === 'Parent pull request')!.onValueChange!('1')
  const base = () => controls().find((item) => item['aria-label'] === 'New PR base branch')
  expect(base()?.disabled).toBe(true)
  resolveDetail({ pull: { state: 'closed' } })
  await vi.waitFor(() => expect(base()?.disabled).toBe(false))
})
vi.mock('@dovo/studio-ui', () => ({
  ...Object.fromEntries(
    [
      'Button',
      'Checkbox',
      'ChoicePicker',
      'Dialog',
      'DialogContent',
      'DialogDescription',
      'DialogHeader',
      'DialogTitle',
      'FormField',
      'Input',
      'Textarea',
    ].map((name) => [name, name]),
  ),
}))
