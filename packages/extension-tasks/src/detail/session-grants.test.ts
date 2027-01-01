import { createElement } from 'react'
import { mount } from '@dovo/extension-runtime/testing'
import type { ActiveSessionGrant } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { SessionGrantsMenu } from './session-grants-menu'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText:
    () =>
    (text: string, values: Record<string, unknown> = {}) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
}))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  Popover: { Root: 'popover', Trigger: 'div', Content: 'div' },
  Tooltip: 'div',
  TooltipTrigger: 'div',
  TooltipContent: () => null,
}))

const grant = (id: string, label: string): ActiveSessionGrant => ({
  id,
  label,
  taskId: 'thread',
  toolPattern: '*',
  actionKind: 'ordinary',
  grantedAt: '2027-01-01T10:00:00Z',
})
const shell = grant('shell', 'Run pnpm test')
const web = grant('web', 'Open example.com')
let failing: Set<string>
let tried: string[]
const request = (async (_path: string, { grantId }: { grantId: string }) => {
  tried.push(grantId)
  if (failing.has(grantId)) throw new Error('The computer is offline.')
  return { ok: true }
}) as WorkspaceContextValue['request']
const menu = (grants: readonly ActiveSessionGrant[]) =>
  createElement(SessionGrantsMenu, { grants, connected: true, request })
const failed = 'Still active. The computer is offline.'
type Screen = ReturnType<typeof mount>
const failures = (screen: Screen) =>
  screen
    .nodes()
    .filter((node) => node.type === 'li' && node.text.includes(failed))
    .map((node) => node.text.replace(/Turn off.*/, ''))
const idle = (screen: Screen) =>
  vi.waitFor(() => expect(screen.get('Turn off Run pnpm test').props.disabled).toBe(false))

beforeEach(() => {
  failing = new Set(['shell'])
  tried = []
})

it('keeps a failure after the menu closes, until that permission is tried again', async () => {
  const screen = mount(menu([shell, web]))
  screen.click('Revoke all')
  await idle(screen)
  expect(tried).toEqual(['shell', 'web'])
  expect(failures(screen)).toEqual(['Run pnpm test'])

  const toggle = screen.nodes().find((node) => node.type === 'popover')!.props.onOpenChange as
    | ((open: boolean) => void)
    | undefined
  toggle?.(false)
  toggle?.(true)
  expect(failures(screen)).toEqual(['Run pnpm test'])

  screen.click('Turn off Open example.com')
  await idle(screen)
  expect(failures(screen)).toEqual(['Run pnpm test'])

  failing.clear()
  screen.click('Turn off Run pnpm test')
  await idle(screen)
  expect(failures(screen)).toEqual([])
})

it('forgets a failure once the computer no longer lists the permission', async () => {
  const screen = mount(menu([shell, web]))
  screen.click('Turn off Run pnpm test')
  await idle(screen)
  expect(failures(screen)).toEqual(['Run pnpm test'])
  screen.update(menu([web]))
  expect(failures(screen)).toEqual([])
})

it('names the permission on each button', () => {
  const screen = mount(menu([shell, web]))
  expect(
    screen
      .nodes()
      .filter((node) => node.text === 'Turn off')
      .map((node) => node.props['aria-label']),
  ).toEqual(['Turn off Run pnpm test', 'Turn off Open example.com'])
})
