import { createElement, type ReactNode } from 'react'
import { createTask } from '@dovo/studio-core'
import { createWorkspace } from '@dovo/studio-core/testing'
import { mount } from '@dovo/extension-runtime/testing'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { ComposerWorkspace } from './composer-workspace'

type Reply = { resolve: (value: unknown) => void; reject: (error: Error) => void }
let replies: Map<string, Reply>
const computer = (name: string) => (path: string, input: { repositoryId: string }) =>
  new Promise((resolve, reject) => {
    replies.set(`${name} ${path} ${input.repositoryId}`, { resolve, reject })
  })
const workspace = {
  ...createWorkspace(),
  repositories: ['api', 'web'].map((id) => ({ id, name: id, path: `/${id}`, branch: 'main' })),
}
let store: { request: unknown; workspace: object; [key: string]: unknown }

vi.mock('../../workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: object) => unknown) => select(store),
}))
vi.mock('@dovo/studio-core/state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('./composer-project', () => ({ ComposerProject: () => null }))
vi.mock('./composer-sandbox', () => ({ ComposerSandbox: () => null }))
vi.mock('./worktree-setup-preview', () => ({ WorktreeSetupPreview: () => null }))
vi.mock('@dovo/studio-ui', () => {
  const Trigger = ({ children }: { children: ReactNode }) => children
  return {
    Button: 'button',
    Checkbox: 'input',
    ChoicePicker: 'select',
    ComposerWorkspaceBar: 'div',
    Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
      open ? children : null,
    DialogContent: 'dialog',
    DialogTitle: 'h2',
    DropdownMenu: {
      Root: 'div',
      Trigger,
      Content: 'div',
      RadioGroup: 'radiogroup',
      RadioItem: 'div',
      ItemIndicator: () => null,
    },
    LinkedCheckoutEditor: () => null,
    Popover: { Root: 'popover', Trigger, Content: 'div' },
  }
})

const draft = createTask({ repositoryId: 'api', title: 'Thread', agentId: '', objective: '' })
const composer = (repositoryId: string) =>
  createElement(ComposerWorkspace, {
    task: { ...draft, repositoryId },
    disabled: false,
    onMachineMoving: () => {},
  })
type Screen = ReturnType<typeof mount>
const openWorktrees = (screen: Screen) => {
  const menu = screen.nodes().find((node) => node.type === 'radiogroup')
  ;(menu!.props.onValueChange as (value: string) => void)('existing')
}
const openBranches = (screen: Screen) => {
  const popover = screen.nodes().find((node) => node.type === 'popover')
  ;(popover!.props.onOpenChange as (open: boolean) => void)(true)
}
const reply = (name: string) => replies.get(name)!
const settled = () => new Promise((resolve) => setImmediate(resolve))
const worktrees = (project: string) => ({
  worktrees: [{ path: `/worktrees/${project}-fix`, branch: `${project}-fix`, dirty: false }],
})
const branches = (name: string) => ({
  current: 'main',
  revision: '1',
  branches: [{ name, ref: `refs/heads/${name}`, checkedOut: false }],
})
const desk = computer('desk')
beforeEach(() => {
  replies = new Map()
  store = { request: desk, connected: true, snapshot: {}, workspace, setWorkspace: () => {} }
})

it('never offers the worktrees of the previous project', async () => {
  const screen = mount(composer('api'))
  openWorktrees(screen)
  reply('desk /api/scm/worktrees/choices api').resolve(worktrees('api'))
  await vi.waitFor(() => expect(screen.text()).toContain('/worktrees/api-fix'))

  screen.update(composer('web'))
  openWorktrees(screen)
  expect(screen.text()).not.toContain('/worktrees/api-fix')
  expect(screen.text()).toContain('Loading worktrees…')
  reply('desk /api/scm/worktrees/choices web').resolve(worktrees('web'))
  await vi.waitFor(() => expect(screen.text()).toContain('/worktrees/web-fix'))
})

it.each([
  ['a reply', (late: Reply) => late.resolve(worktrees('api')), '/worktrees/api-fix'],
  ['an error', (late: Reply) => late.reject(new Error('api is gone')), 'api is gone'],
])('ignores %s that arrives after the project changed', async (_, finish, stale) => {
  const screen = mount(composer('api'))
  openWorktrees(screen)
  screen.update(composer('web'))
  openWorktrees(screen)
  finish(reply('desk /api/scm/worktrees/choices api'))
  await settled()
  expect(screen.text()).not.toContain(stale)
  expect(screen.text()).toContain('Loading worktrees…')
})

it('drops the branches and pending state of the previous project', async () => {
  const screen = mount(composer('api'))
  openBranches(screen)
  reply('desk /api/scm/branches api').resolve(branches('api-release'))
  await vi.waitFor(() => expect(screen.find('api-release')).toBeDefined())

  openBranches(screen)
  const late = reply('desk /api/scm/branches api')
  screen.update(composer('web'))
  expect(screen.find('api-release')).toBeUndefined()
  expect(screen.text()).not.toContain('Loading branches…')

  openBranches(screen)
  late.resolve(branches('api-release'))
  await settled()
  expect(screen.find('api-release')).toBeUndefined()
  expect(screen.text()).toContain('Loading branches…')
  reply('desk /api/scm/branches web').resolve(branches('web-release'))
  await vi.waitFor(() => expect(screen.find('web-release')).toBeDefined())
  expect(screen.text()).not.toContain('Loading branches…')
})

it('drops the worktrees of the previous computer', async () => {
  const screen = mount(composer('api'))
  openWorktrees(screen)
  store = { ...store, request: computer('laptop') }
  screen.update(composer('api'))
  openWorktrees(screen)
  reply('laptop /api/scm/worktrees/choices api').resolve(worktrees('laptop'))
  await vi.waitFor(() => expect(screen.text()).toContain('/worktrees/laptop-fix'))
  reply('desk /api/scm/worktrees/choices api').resolve(worktrees('desk'))
  await settled()
  expect(screen.text()).toContain('/worktrees/laptop-fix')
  expect(screen.text()).not.toContain('/worktrees/desk-fix')
})
