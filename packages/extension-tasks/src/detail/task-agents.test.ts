import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { createTask, type Task } from '@dovo/studio-core'
import { createWorkspace } from '@dovo/studio-core/testing'
import { mount } from '@dovo/extension-runtime/testing'
import { TaskAgents } from './task-agents'

const sandbox = { mode: 'mise' } as const

const state = vi.hoisted(() => ({
  connected: true,
  tasks: [] as Task[],
  repositories: [] as Array<Record<string, unknown>>,
  request: vi.fn<() => Promise<{ ok: true }>>(async () => ({ ok: true })),
  messageResponseCalls: 0,
}))

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))

vi.mock('@dovo/studio-core/state', async () => ({
  useApplicationState: (await import('react')).useState,
}))

vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useStudioHost: () => ({ navigate: () => {} }),
  useConfirmation: () => async () => true,
  useAppPreferences: () => ({ hideFinishedSubagents: false }),
  updateAppPreferences: () => {},
}))

vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (select: (store: Record<string, unknown>) => unknown) =>
    select({
      connected: state.connected,
      workspace: {
        ...createWorkspace(),
        tasks: state.tasks,
        agents: [],
        repositories: state.repositories,
      },
      request: state.request,
      snapshot: {
        runtimeId: 'runtime-1',
        approvals: [],
        questions: [],
        manualSubagentSpawnSupported: true,
        subagentPermissionMetadataSupported: true,
      },
      activeRuntimeId: 'runtime-1',
    }),
}))

vi.mock('./confirm-stop', () => ({
  useConfirmStopSubagents: () => async () => true,
}))

vi.mock('./task-workflows', () => ({
  TaskWorkflows: () => null,
}))

vi.mock('./child-thread-name', () => ({
  ChildThreadName: () => null,
}))

vi.mock('./worker-progress', () => ({
  WorkerProgressCheck: () => null,
}))

vi.mock('../list/nested-threads', () => ({
  NestedThreads: () => null,
}))

vi.mock('../chat/competitive-workspace-ui', () => ({
  DynamicWorkflowStepCard: () => null,
  SwarmBoardPanel: () => null,
}))

vi.mock('@dovo/studio-ui', () => ({
  Button: ({ children, ...props }: { children?: unknown }) =>
    createElement('button', props, children as never),
  Input: (props: Record<string, unknown>) => createElement('input', props),
  MessageResponse: ({ children }: { children?: unknown }) => {
    state.messageResponseCalls += 1
    return createElement('div', { 'data-testid': 'message-response' }, children as never)
  },
  Select: ({ children }: { children?: unknown }) => createElement('div', null, children as never),
  SelectContent: ({ children }: { children?: unknown }) =>
    createElement('div', null, children as never),
  SelectItem: ({ children, ...props }: { children?: unknown }) =>
    createElement('option', props, children as never),
  SelectTrigger: ({ children, ...props }: { children?: unknown }) =>
    createElement('button', props, children as never),
  SelectValue: () => null,
  Textarea: (props: Record<string, unknown>) => createElement('textarea', props),
  Toggle: () => null,
  cn: (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' '),
  // Codex runs only on the host. Claude also runs in the sandbox.
  useHarnessAvailability: (...[, , , , sandboxed]: unknown[]) => ({
    available: new Set(sandboxed ? ['harness:claude'] : ['harness:codex', 'harness:claude']),
    providers: [],
  }),
  useHarnessCatalog: () => ({ catalog: null, models: [], reasoning: [] }),
}))

beforeEach(() => {
  state.connected = true
  state.tasks = []
  state.repositories = []
  state.messageResponseCalls = 0
})

it('does not eagerly mount collapsed subagent prompts or markdown results', () => {
  const parent: Task = {
    id: 'parent',
    title: 'Parent thread',
    repositoryId: 'repo',
    agentId: '',
    status: 'review',
    createdAt: '2026-12-08T20:00:00Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
    subagents: Array.from({ length: 25 }, (_, index) => ({
      id: `worker-${index}`,
      name: `Worker ${index}`,
      provider: 'codex' as const,
      status: 'completed' as const,
      prompt: `SECRET_PROMPT_${index}`,
      result: `SECRET_RESULT_${index}`,
      startedAt: '2026-12-08T20:00:00Z',
      updatedAt: '2026-12-08T20:01:00Z',
      finishedAt: '2026-12-08T20:01:00Z',
    })),
  }
  state.tasks = [parent]

  const html = renderToStaticMarkup(
    createElement(TaskAgents, { task: parent, onOpenThread: () => {} }),
  )
  expect(html).toContain('Worker 0')
  expect(html).toContain('Worker 24')
  expect(html).not.toContain('SECRET_PROMPT_0')
  expect(html).not.toContain('SECRET_RESULT_0')
  expect(state.messageResponseCalls).toBe(0)
})

it.each([
  ['Host overrides a sandboxed project', { mode: 'off' } as const, true],
  ['the sandbox is chosen for the thread', sandbox, false],
  ['the thread follows a sandboxed project', undefined, false],
])('offers host-only harnesses correctly when %s', (_, containerSandbox, offered) => {
  state.repositories = [
    {
      id: 'studio',
      name: 'studio',
      path: '/studio',
      branch: 'main',
      taskDefaults: { containerSandbox: sandbox },
    },
  ]
  const task: Task = {
    ...createTask({ repositoryId: 'studio', title: 'Thread', agentId: '', objective: '' }),
    containerSandbox,
  }
  state.tasks = [task]
  const screen = mount(
    createElement(TaskAgents, { task, onOpenThread: () => {}, defaultSpawnOpen: true }),
  )
  const values = screen
    .nodes()
    .filter((node) => node.type === 'option')
    .map((node) => node.props.value)
  expect(values).toContain('harness:claude')
  expect(values.includes('harness:codex')).toBe(offered)
})
