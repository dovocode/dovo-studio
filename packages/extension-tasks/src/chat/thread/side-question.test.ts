import { expect, it, vi } from 'vite-plus/test'
import { Children, isValidElement, type ReactNode } from 'react'
import { SideQuestion } from './side-question'
import { createTask } from '@dovo/studio-core'

let index = 0
const states: unknown[] = []
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  memo: <T>(component: T) => component,
  useState: <T>(initial: T) => {
    const slot = index++
    if (!(slot in states)) states[slot] = initial
    return [
      states[slot],
      (value: T) => {
        states[slot] = value
      },
    ]
  },
  useEffect: (effect: () => void) => effect(),
  useRef: <T>(current: T) => ({ current }),
}))
vi.mock('../../detail/use-committed-callback', () => ({
  useCommittedCallback: <T>(handler: T) => handler,
}))
vi.mock('./task-message-response', () => ({ TaskMessageResponse: () => null }))
vi.mock('@dovo/studio-core/interface-language', () => ({ useInterfaceText: () => String }))
const request = vi.fn<(path: string, input: unknown, schema: unknown) => Promise<unknown>>(
  async () => ({}),
)
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspaceSelector: () => ({ connected: true, request }),
}))
type Control = {
  children?: ReactNode
  open?: boolean
  onSubmit?: (e: { preventDefault: () => void }) => void
  onSelect?: () => void
}
it.each(['Rename chat', 'Delete chat'])(
  'binds %s to the original chat and closes on removal',
  (action) => {
    states.length = 0
    request.mockClear()
    const task = createTask({ repositoryId: 'repo', title: 'Thread', agentId: '', objective: '' })
    const render = (ids: string[]) => {
      index = 0
      const view = SideQuestion({
        task,
        drafts: {},
        setDrafts: () => {},
        onAddToComposer: () => {},
      })
      const tree = view.type({
        ...view.props,
        sideChats: ids.map((id) => ({ id, title: id, messages: [], draft: '' })),
      })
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
    const open = () =>
      render(['a', 'b']).find((item) => item.children === action && item.onSelect)!.onSelect!()
    const submit = (items: Control[]) =>
      items.filter((item) => item.onSubmit).at(-1)!.onSubmit!({ preventDefault() {} })
    open()
    const removed = render(['b'])
    expect(removed.some((item) => item.open)).toBe(false)
    submit(removed)
    expect(request).not.toHaveBeenCalled()
    open()
    submit(render(['b', 'a']))
    expect(request).toHaveBeenCalledWith(
      '/api/tasks/side-chat/save',
      expect.objectContaining({ chatId: 'a' }),
      expect.anything(),
    )
  },
)
vi.mock('@dovo/studio-ui', () => ({
  ...Object.fromEntries(
    [
      'Button',
      'Conversation',
      'ConversationContent',
      'ConversationScrollButton',
      'Dialog',
      'DialogContent',
      'DialogDescription',
      'DialogFooter',
      'DialogTitle',
      'DropdownMenu',
      'Input',
      'Select',
      'SelectContent',
      'SelectItem',
      'SelectTrigger',
      'SelectValue',
      'Textarea',
    ].map((name) => [name, name]),
  ),
  DropdownMenu: {
    Root: 'root',
    Trigger: 'trigger',
    Content: 'content',
    Item: 'item',
    Portal: 'portal',
  },
}))
