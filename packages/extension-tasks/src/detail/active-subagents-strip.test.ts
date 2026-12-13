import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import type { Task } from '@dovo/protocol'
import { ActiveSubagentsStrip } from './active-subagents-strip'

const state = vi.hoisted(() => ({
  connected: true,
  tasks: [] as Task[],
  request: vi.fn<() => Promise<{ ok: true }>>(async () => ({ ok: true })),
}))

vi.mock('@dovo/studio-core', () => ({
  useConfirmation: () => async () => true,
  responses: { ok: {} },
  useWorkspaceSelector: (
    select: (store: typeof state & { workspace: { tasks: Task[] } }) => unknown,
  ) =>
    select({
      ...state,
      workspace: { tasks: state.tasks },
    }),
  sameWorkspaceFields: (a: Record<string, unknown>, b: Record<string, unknown>) =>
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((key) => Object.is(a[key], b[key])),
}))

vi.mock('@dovo/studio-ui', () => ({
  Button: ({ children, ...props }: { children?: unknown }) =>
    createElement('button', props, children as never),
}))

function makeTask(id: string, subagents: Task['subagents']): Task {
  return {
    id,
    title: 'Parent thread',
    repositoryId: 'repo',
    agentId: '',
    status: 'running',
    createdAt: '2026-12-08T20:00:00Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
    subagents,
  }
}

beforeEach(() => {
  state.connected = true
  state.tasks = []
})

it('renders nothing when subagents have finished', () => {
  const parent = makeTask('parent', [
    {
      id: 'astra',
      name: 'Astra: Clarity',
      provider: 'codex',
      status: 'completed',
      startedAt: '2026-12-08T20:00:00Z',
      updatedAt: '2026-12-08T20:01:00Z',
      finishedAt: '2026-12-08T20:01:00Z',
      result: 'Done',
    },
    {
      id: 'sol',
      name: 'Sol: TS/TSX',
      provider: 'claude',
      status: 'failed',
      startedAt: '2026-12-08T20:00:00Z',
      updatedAt: '2026-12-08T20:02:00Z',
      finishedAt: '2026-12-08T20:02:00Z',
    },
  ])
  state.tasks = [parent]

  const html = renderToStaticMarkup(
    createElement(ActiveSubagentsStrip, { task: parent, onOpenAgents: () => {} }),
  )
  expect(html).toBe('')
})

it('still shows the live indicator while subagents are actively running', () => {
  const parent = makeTask('parent', [
    {
      id: 'astra',
      name: 'Astra: Clarity',
      provider: 'codex',
      status: 'working',
      startedAt: '2026-12-08T20:00:00Z',
      updatedAt: '2026-12-08T20:00:10Z',
    },
  ])
  state.tasks = [parent]

  const html = renderToStaticMarkup(
    createElement(ActiveSubagentsStrip, { task: parent, onOpenAgents: () => {} }),
  )
  expect(html).toContain('1 subagent running')
  expect(html).toContain('Astra: Clarity')
  expect(html).toContain('Inspect')
  expect(html).toContain('Stop all subagents')
})
