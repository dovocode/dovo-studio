import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import type { Task } from '@dovo/protocol'
import { TaskAgents } from './task-agents'

const state = vi.hoisted(() => ({
  connected: true,
  tasks: [] as Task[],
  request: vi.fn<() => Promise<{ ok: true }>>(async () => ({ ok: true })),
  messageResponseCalls: 0,
}))

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))

vi.mock('@dovo/studio-core/state', () => ({
  useApplicationState: <T>(initial: T | (() => T)) => [
    typeof initial === 'function' ? (initial as () => T)() : initial,
    () => {},
  ],
}))

vi.mock('@dovo/studio-core', () => ({
  useStudioHost: () => ({ navigate: () => {} }),
  useConfirmation: () => async () => true,
  useAppPreferences: () => ({ hideFinishedSubagents: false }),
  updateAppPreferences: () => {},
  responses: { ok: {} },
  subagentElapsed: () => '1s',
  subagentMetadata: () => 'codex',
}))

vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (select: (store: Record<string, unknown>) => unknown) =>
    select({
      connected: state.connected,
      workspace: { tasks: state.tasks, agents: [], repositories: [] },
      request: state.request,
      snapshot: {
        runtimeId: 'runtime-1',
        approvals: [],
        questions: [],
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
  SelectItem: ({ children }: { children?: unknown }) =>
    createElement('div', null, children as never),
  SelectTrigger: ({ children }: { children?: unknown }) =>
    createElement('div', null, children as never),
  SelectValue: () => null,
  Textarea: (props: Record<string, unknown>) => createElement('textarea', props),
  Toggle: () => null,
  cn: (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' '),
  useHarnessAvailability: () => ({ available: new Set<string>(), providers: [] }),
  useHarnessCatalog: () => ({ models: [], reasoning: [] }),
}))

beforeEach(() => {
  state.connected = true
  state.tasks = []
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
