import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { Children, isValidElement, type ReactNode } from 'react'
import { CreatePull } from './create'

let index = 0
let mounted = false
const states: unknown[] = []
vi.mock('@dovo/studio-core/state', () => ({
  useApplicationState: <T>(initial: T | (() => T)) => {
    const slot = index++
    if (!(slot in states))
      states[slot] = typeof initial === 'function' ? (initial as () => T)() : initial
    return [
      states[slot],
      (value: T) => {
        states[slot] = value
      },
    ]
  },
}))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => void) => {
    if (!mounted) effect()
  },
  useRef: <T>(current: T) => ({ current }),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({ useInterfaceText: () => String }))

let verification: unknown
type TestTask = {
  id: string
  title: string
  repositoryId: string
  execution?: string
  checkoutBranch?: string
  existingWorktreePath?: string
}
const primaryThread: TestTask = { id: 'task', title: 'Main thread', repositoryId: 'repo' }
const worktree = (id: string, checkoutBranch: string, existingWorktreePath?: string): TestTask => ({
  id,
  title: `Thread ${id}`,
  repositoryId: 'repo',
  execution: 'worktree',
  checkoutBranch,
  existingWorktreePath,
})
let tasks: TestTask[]
let command: string
const request = vi.fn(async (path: string, _input?: { taskId?: string }) =>
  path === '/api/terminals/run' ? verification : { number: 7 },
)
vi.mock('@dovo/studio-core', () => ({
  useWorkspace: () => ({
    connected: true,
    request,
    workspace: { repositories: [{ id: 'repo', name: 'Project', branch: 'feature' }], tasks },
  }),
  useStudioHost: () => ({}),
  readAppPreferences: () => ({ pullDraft: false }),
  useAppPreferences: () => ({
    prePushVerifyEnabled: true,
    prePushVerifyCommands: { repo: command },
  }),
  pullCreateOptionsSchema: {},
  pullActionResultSchema: {},
}))
vi.mock('../../connections/verified-read', () => ({
  useVerifiedRead: () => async (path: string) =>
    path.endsWith('/overview') ? { pulls: [] } : { draft: false, destination: 'origin' },
}))
vi.mock('@dovo/studio-ui', () =>
  Object.fromEntries(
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
)

type Control = {
  children?: ReactNode
  role?: string
  'aria-label'?: string
  onChange?: (event: { target: { value: string } }) => void
  value?: string
  onClick?: () => void
  onValueChange?: (value: string) => void
  onSubmit?: (event: { preventDefault: () => void }) => void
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
  visit(CreatePull({ initialRepositoryId: 'repo', onClose: () => {}, onCreated: () => {} }))
  mounted = true
  return items
}
const labelled = (label: string) => controls().find((item) => item['aria-label'] === label)
const alert = () => controls().find((item) => item.role === 'alert')?.children

const target = () => labelled('Verification target')?.children
const status = () => controls().find((item) => item.role === 'status')?.children
const setHead = (value: string) => labelled('New PR head branch')!.onChange!({ target: { value } })
const verifyNow = () => controls().find((item) => item.children === 'Run verify')!.onClick!()
const verifiedIn = () =>
  request.mock.calls
    .filter(([path]) => path === '/api/terminals/run')
    .map(([, input]) => input?.taskId)

async function submitPull(head = 'feature') {
  controls()
  await vi.waitFor(() => expect(states).toContainEqual({ draft: false, destination: 'origin' }))
  setHead(head)
  labelled('New PR title')!.onChange!({ target: { value: 'Keep drafts' } })
  labelled('New PR base branch')!.onChange!({ target: { value: 'main' } })
  controls().find((item) => item.onSubmit)!.onSubmit!({ preventDefault() {} })
}
const requested = () => request.mock.calls.map(([path]) => path)

beforeEach(() => {
  mounted = false
  states.length = 0
  request.mockClear()
  tasks = [primaryThread]
  command = 'pnpm test'
  verification = { running: false, exitCode: 0, outputTail: 'ok' }
})

it('creates the PR after the verification command exits with code 0', async () => {
  verification = { running: false, exitCode: 0, outputTail: 'ok' }
  await submitPull()
  await vi.waitFor(() =>
    expect(requested()).toEqual(['/api/terminals/run', '/api/scm/pulls/create']),
  )
})

it('does not create the PR while the verification command is still running', async () => {
  verification = { running: true, outputTail: 'RUN 12 of 90' }
  await submitPull()
  await vi.waitFor(() => expect(alert()).toContain('verification did not pass'))
  expect(requested()).toEqual(['/api/terminals/run'])
  expect(labelled('Verification output')?.children).toBe('RUN 12 of 90')
})

it('does not create the PR when no thread can run the verification command', async () => {
  tasks = []
  await submitPull()
  await vi.waitFor(() => expect(alert()).toContain('verification did not pass'))
  expect(requested()).toEqual([])
})

it('verifies in the worktree that has the head branch, not in the first thread', async () => {
  tasks = [worktree('a', 'feature-a'), worktree('b', 'feature-b')]
  await submitPull('feature-b')
  await vi.waitFor(() => expect(requested()).toContain('/api/scm/pulls/create'))
  expect(verifiedIn()).toEqual(['b'])
  expect(target()).toBe('Runs in Thread b · feature-b')
})

it('runs nothing and creates nothing when no checkout has the head branch', async () => {
  tasks = [worktree('a', 'feature-a'), primaryThread]
  await submitPull('feature-c')
  await vi.waitFor(() => expect(alert()).toContain('verification did not pass'))
  expect(target()).toContain('No thread in this project has feature-c checked out.')
  expect(requested()).toEqual([])
})

it('asks which checkout to use when two of them have the head branch', async () => {
  tasks = [worktree('a', 'feature'), worktree('b', 'feature', '/work/second')]
  await submitPull()
  await vi.waitFor(() => expect(alert()).toContain('Choose where to verify.'))
  expect(requested()).toEqual([])
  labelled('Verification checkout')!.onValueChange!('b')
  await submitPull()
  await vi.waitFor(() => expect(requested()).toContain('/api/scm/pulls/create'))
  expect(verifiedIn()).toEqual(['b'])
  // The choice stays visible, so it can be changed.
  expect(labelled('Verification checkout')!.value).toBe('b')
})

it('does not ask when threads share one checkout', async () => {
  tasks = [primaryThread, { ...primaryThread, id: 'second' }]
  await submitPull()
  await vi.waitFor(() => expect(verifiedIn()).toEqual(['task']))
})

it('hides a passed result as soon as the branch or the command changes', async () => {
  tasks = [worktree('a', 'feature-a'), worktree('b', 'feature-b')]
  controls()
  setHead('feature-a')
  verifyNow()
  await vi.waitFor(() => expect(status()).toBe('Verification passed.'))
  setHead('feature-b')
  expect(status()).toBeUndefined()
  setHead('feature-a')
  command = 'pnpm lint'
  expect(status()).toBeUndefined()
})

it('does not show a result that arrives after the branch changed', async () => {
  tasks = [worktree('a', 'feature-a'), worktree('b', 'feature-b')]
  let finish = () => {}
  verification = new Promise((resolve) => {
    finish = () => resolve({ running: false, exitCode: 0 })
  })
  controls()
  setHead('feature-a')
  verifyNow()
  setHead('feature-b')
  finish()
  await vi.waitFor(() =>
    expect(states).toContainEqual(expect.objectContaining({ status: 'Verification passed.' })),
  )
  expect(status()).toBeUndefined()
})
