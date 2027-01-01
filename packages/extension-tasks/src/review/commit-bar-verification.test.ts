import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { Children, isValidElement, type ReactNode } from 'react'
import { createTask } from '@dovo/studio-core'
import { CommitBar } from './commit-bar'

let index = 0
const states: unknown[] = []
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: <T>(initial: T | (() => T)) => {
    const slot = index++
    if (!(slot in states))
      states[slot] = typeof initial === 'function' ? (initial as () => T)() : initial
    return [
      states[slot],
      (update: T | ((current: T) => T)) => {
        states[slot] =
          typeof update === 'function' ? (update as (current: T) => T)(states[slot] as T) : update
      },
    ]
  },
  useEffect: () => {},
  useMemo: <T>(create: () => T) => create(),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({ useInterfaceText: () => String }))
vi.mock('./tools/review-tools', () => ({ ReviewDrawer: () => null }))
vi.mock('./review-drafts', () => ({
  useReviewDraftText: () => ['Keep drafts on reconnect', () => {}, () => undefined],
}))
let verification: unknown
const request = vi.fn(async (path: string, _input?: unknown, _schema?: unknown) =>
  path === '/api/terminals/run' ? verification : { commit: '0123456789' },
)
vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (select: (store: unknown) => unknown) =>
    select({
      request,
      connected: true,
      workspace: { repositories: [] },
      snapshot: { hunkStagingSupported: true, commitAmendSupported: true },
    }),
}))
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useAppPreferences: () => ({
    prePushVerifyEnabled: true,
    prePushVerifyCommands: { repo: 'pnpm test' },
  }),
}))

const cleanTask = {
  ...createTask({ repositoryId: 'repo', title: 'Thread', agentId: '', objective: '' }),
  status: 'review' as const,
  files: [{ path: 'src/app.ts', viewed: false, before: 'a', after: 'b' }],
}
const conflictedTask = {
  ...cleanTask,
  files: [
    {
      path: 'src/app.ts',
      viewed: false,
      before: 'a',
      after: '<<<<<<< HEAD\na\n=======\nb\n>>>>>>> main\n',
    },
  ],
}
let task: typeof cleanTask
const onReference = vi.fn()
type KeyPress = { key: string; ctrlKey: boolean; shiftKey: boolean; preventDefault: () => void }
type Control = {
  children?: ReactNode
  role?: string
  'aria-label'?: string
  disabled?: boolean
  checked?: boolean
  onClick?: () => void
  onCheckedChange?: (checked: boolean) => void
  onKeyDown?: (event: KeyPress) => void
}
function controls() {
  index = 0
  const items: Control[] = []
  const visit = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement<Control>(child)) return
      items.push(child.props)
      visit(child.props.children)
    })
  visit(CommitBar({ task, onReference }))
  return items
}
const click = (label: string) => controls().find((item) => item.children === label)!.onClick!()
const labelled = (label: string) => controls().find((item) => item['aria-label'] === label)!
const press = (shiftKey: boolean) =>
  labelled('Commit message').onKeyDown!({
    key: 'Enter',
    ctrlKey: true,
    shiftKey,
    preventDefault() {},
  })
const status = () => controls().find((item) => item.role === 'status')?.children
const requested = () => request.mock.calls.map(([path]) => path)

beforeEach(() => {
  states.length = 0
  task = cleanTask
  request.mockClear()
  onReference.mockClear()
})

it('commits and pushes after the verification command exits with code 0', async () => {
  verification = { running: false, exitCode: 0, outputTail: 'ok' }
  click('Commit & push')
  await vi.waitFor(() => expect(status()).toBe('Committed 01234567 and pushed.'))
  expect(requested()).toEqual(['/api/terminals/run', '/api/tasks/commit'])
})

it('does not commit or push while the verification command is still running', async () => {
  verification = { running: true, outputTail: 'RUN 12 of 90' }
  click('Commit & push')
  await vi.waitFor(() => expect(status()).toContain('did not finish within 60 seconds'))
  expect(status()).toContain('Nothing was pushed.')
  expect(requested()).toEqual(['/api/terminals/run'])
})

it('asks the agent to fix a failure with the terminal output', async () => {
  verification = { running: false, exitCode: 1, outputTail: 'FAIL src/login.test.ts' }
  click('Commit & push')
  await vi.waitFor(() => expect(status()).toContain('Verification failed (exit 1).'))
  expect(requested()).toEqual(['/api/terminals/run'])
  click('Ask agent to fix')
  expect(onReference).toHaveBeenCalledWith(expect.stringContaining('FAIL src/login.test.ts'))
})

it.each([
  ['Ctrl+Enter', false, 'Commit all', ['/api/tasks/commit']],
  ['Ctrl+Shift+Enter', true, 'Commit & push', ['/api/terminals/run', '/api/tasks/commit']],
])('applies the rule of the button to %s', async (_, shiftKey, button, expected) => {
  verification = { running: false, exitCode: 0, outputTail: 'ok' }
  task = conflictedTask
  expect(controls().find((item) => item.children === button)!.disabled).toBe(true)
  press(shiftKey)
  click(button)
  await Promise.resolve()
  expect(requested()).toEqual([])
  task = cleanTask
  press(shiftKey)
  await vi.waitFor(() => expect(requested()).toEqual(expected))
})

it('locks Staged only and Amend to the submitted request until it finishes', async () => {
  let finishVerification = () => {}
  verification = new Promise((resolve) => {
    finishVerification = () => resolve({ running: false, exitCode: 0, outputTail: 'ok' })
  })
  labelled('Commit staged hunks only').onCheckedChange!(true)
  click('Commit & push')
  for (const option of ['Commit staged hunks only', 'Amend last commit'])
    expect(labelled(option).disabled).toBe(true)
  expect(labelled('Commit staged hunks only').checked).toBe(true)
  finishVerification()
  await vi.waitFor(() => expect(status()).toBe('Committed 01234567 and pushed.'))
  expect(request.mock.calls.at(-1)).toEqual([
    '/api/tasks/commit',
    { id: task.id, message: 'Keep drafts on reconnect', push: true, stagedOnly: true },
    expect.anything(),
  ])
  expect(labelled('Amend last commit').disabled).toBe(false)
})
