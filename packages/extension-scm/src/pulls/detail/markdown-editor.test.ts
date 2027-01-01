import { Children, isValidElement, type ReactNode } from 'react'
import { expect, it, vi } from 'vite-plus/test'
import { PullMarkdownEditor } from './markdown-editor'

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useId: () => 'pr-body',
  useRef: <T>(current: T) => ({ current }),
  useState: <T>(initial: T) => [initial, () => {}],
}))
vi.mock('@dovo/studio-core/interface-language', () => ({ useInterfaceText: () => String }))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  IconButton: 'button',
  Textarea: 'textarea',
  MessageResponse: 'div',
}))

type Node = { type: unknown; props: { children?: ReactNode; id?: string; htmlFor?: string } }
function elements(node: ReactNode): Node[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Node['props']>(child)
      ? [{ type: child.type, props: child.props }, ...elements(child.props.children)]
      : [],
  )
}

it('binds the visible label to the text field and keeps every button outside the label', () => {
  const all = elements(
    PullMarkdownEditor({
      label: 'Description',
      value: 'Body',
      onChange: () => {},
      disabled: false,
      baseURL: 'https://example.test/pull/7',
    }),
  )
  const labels = all.filter((element) => element.type === 'label')
  expect(labels.map(({ props }) => [props.htmlFor, props.children])).toEqual([
    ['pr-body', 'Description'],
  ])
  expect(all.find((element) => element.type === 'textarea')?.props.id).toBe('pr-body')
  // A label around the editor would press its first button, which is Write.
  expect(all.some((element) => element.type === 'button')).toBe(true)
})
