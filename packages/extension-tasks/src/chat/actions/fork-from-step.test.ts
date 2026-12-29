import { createElement, Fragment, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Task, TaskTurn } from '@dovo/protocol'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { stepForkPoints } from './fork-at-turn'
import { ForkFromStep } from './fork-from-step'

const turn = (id: string, updates: Partial<TaskTurn> = {}) =>
  ({ id, status: 'completed', checkpoint: { after: `tree-${id}` }, ...updates }) as TaskTurn
type Question = { title: string; description: string; details?: string }
const fixture = vi.hoisted(() => ({
  task: {} as Record<string, unknown>,
  confirm: vi.fn<(question: Question) => Promise<boolean>>(),
  request: vi.fn<(path: string, body: unknown) => Promise<{ id: string }>>(),
  navigate: vi.fn<(target: unknown) => void>(),
  items: [] as { children: string; onSelect: () => void }[],
}))

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))
vi.mock('@dovo/studio-core', () => ({
  useWorkspaceSelector: (select: (value: unknown) => unknown) =>
    select({
      connected: true,
      request: fixture.request,
      workspace: { tasks: [fixture.task], repositories: [] },
    }),
  sameWorkspaceFields: Object.is,
  useConfirmation: () => fixture.confirm,
  useStudioHost: () => ({ navigate: fixture.navigate }),
}))
vi.mock('@dovo/studio-ui', () => {
  const Pass = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children)
  return {
    DropdownMenu: { Root: Pass, Trigger: Pass },
    MenuContent: Pass,
    MenuItem: (props: { children: string; onSelect: () => void }) => {
      fixture.items.push(props)
      return null
    },
    MessageAction: Pass,
  }
})

const show = (turnId: string) => {
  fixture.items = []
  renderToStaticMarkup(createElement(ForkFromStep, { taskId: 'task', turnId, step: 'pnpm test' }))
  return fixture.items
}

beforeEach(() => {
  vi.clearAllMocks()
  fixture.task = { id: 'task', execution: 'worktree', turns: [turn('one'), turn('two')] }
})

describe('fork points of a step', () => {
  const task = (updates: Partial<Task>) => ({ ...fixture.task, ...updates }) as Task

  it('offers the turn before the step and the turn of the step', () => {
    const points = stepForkPoints(task({}), 'two')
    expect([points.before?.id, points.after?.id]).toEqual(['one', 'two'])
  })

  it('offers only the earlier turn while the step still runs or its files are being saved', () => {
    const running = task({ turns: [turn('one'), turn('two', { status: 'running' })] })
    expect(stepForkPoints(running, 'two').after).toBeUndefined()
    const saving = task({
      turns: [turn('one'), turn('two', { checkpoint: undefined })],
      activeRunId: 'two',
      runPhase: 'finalizing',
    })
    expect(stepForkPoints(saving, 'two')).toMatchObject({ before: { id: 'one' }, after: undefined })
  })

  it('offers nothing for a Bot or an unknown turn', () => {
    expect(stepForkPoints(task({ bot: {} as Task['bot'] }), 'two')).toEqual({})
    expect(stepForkPoints(task({}), 'gone')).toEqual({})
    expect(show('gone')).toEqual([])
  })
})

it('forks at the turn before the step and names the step', async () => {
  fixture.confirm.mockResolvedValue(true)
  fixture.request.mockResolvedValue({ id: 'fork' })
  const [before] = show('two')
  expect(before?.children).toBe('Fork before this turn')
  before?.onSelect()
  await vi.waitFor(() => expect(fixture.navigate).toHaveBeenCalledOnce())
  expect(fixture.confirm.mock.calls[0]?.[0].details).toBe('Selected step: pnpm test')
  expect(fixture.request.mock.calls[0]?.slice(0, 2)).toEqual([
    '/api/tasks/fork',
    { id: 'task', turnId: 'one' },
  ])
})

it('forks nothing when the person cancels', async () => {
  fixture.confirm.mockResolvedValue(false)
  show('two')[1]?.onSelect()
  await vi.waitFor(() => expect(fixture.confirm).toHaveBeenCalledOnce())
  expect(fixture.request).not.toHaveBeenCalled()
})
