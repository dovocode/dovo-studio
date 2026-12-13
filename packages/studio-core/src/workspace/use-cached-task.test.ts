import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { createTask } from './actions'
import { createWorkspace } from './seed'
import type { Task, RuntimeSnapshot } from '@dovo/protocol'
import { useCachedTask } from './use-cached-task'

const read = vi.fn<() => Promise<null>>(async () => null)
let replica: Task | undefined
let recent: Task | undefined
let snapshot: Pick<RuntimeSnapshot, 'detailTaskIds'>
vi.mock('./context', () => ({
  useWorkspace: () => ({
    snapshot,
    readCache: { read },
    runtimeRegistry: { profiles: [] },
  }),
}))
vi.mock('./selector', () => ({
  useWorkspaceSelector: (select: (value: unknown) => unknown) =>
    select({
      snapshot,
      readCache: { read },
      runtimeRegistry: { profiles: [] },
    }),
  sameWorkspaceFields: Object.is,
}))
vi.mock('@dovo/protocol', async (original) => ({
  ...(await original<typeof import('@dovo/protocol')>()),
  cachedRuntimeThread: () => replica,
  recentRuntimeThread: () => recent,
}))
vi.mock('react', () => ({
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => effect(),
  useMemo: (factory: () => unknown) => factory(),
  useRef: (initial: unknown) => ({ current: initial }),
  useState: (initial: unknown) => [initial, () => {}],
}))

beforeEach(() => {
  read.mockClear()
  replica = undefined
  recent = undefined
  snapshot = { detailTaskIds: [] }
})

function threads() {
  const task = createTask({
    title: 'Thread',
    agentId: 'agent',
    objective: '',
    repositoryId: createWorkspace().repositories[0].id,
  })
  const running: NonNullable<Task['turns']>[number] = {
    id: 'running',
    assistantId: 'reply',
    agentId: 'agent',
    provider: 'codex',
    model: 'model',
    status: 'running',
    startedAt: '2026-10-02T12:00:00Z',
  }
  return {
    cached: {
      ...task,
      turns: [running],
      messages: [{ id: 'reply', role: 'assistant' as const, text: 'Cached history' }],
    },
    summary: { ...task, turns: [{ ...running, id: 'newer', assistantId: 'new-reply' }] },
  }
}

it('keeps loading when cached history contains a running turn absent from the summary', () => {
  const { cached, summary } = threads()
  replica = cached
  const detail = useCachedTask(summary)
  expect(detail.task).toBe(summary)
  expect(detail.loaded).toBe(false)
  expect(read).toHaveBeenCalledWith('snapshot', expect.anything())
})

it('marks compatible cached detail loaded and preserves its messages', () => {
  const { cached, summary } = threads()
  replica = cached
  const detail = useCachedTask({ ...summary, turns: cached.turns })
  expect(detail.loaded).toBe(true)
  expect(detail.task?.messages).toEqual(cached.messages)
  expect(read).not.toHaveBeenCalled()
})

it('prefers fresher recent in-memory history over an older persisted replica', () => {
  const { cached, summary } = threads()
  const compatibleSummary = { ...summary, turns: cached.turns }
  const fresher: Task = {
    ...cached,
    messages: [
      ...cached.messages,
      { id: 'fresh-reply', role: 'assistant' as const, text: 'Latest live message' },
    ],
  }
  replica = cached
  recent = fresher
  const detail = useCachedTask(compatibleSummary)
  expect(detail.loaded).toBe(true)
  expect(detail.task?.messages).toEqual(fresher.messages)
  expect(read).not.toHaveBeenCalled()
})

it('falls back to a compatible persisted replica when recent history is incompatible', () => {
  const { cached, summary } = threads()
  const completedTurn: NonNullable<Task['turns']>[number] = {
    ...summary.turns![0]!,
    status: 'completed',
    finishedAt: '2026-10-02T12:01:00Z',
  }
  const compatibleSummary: Task = { ...summary, turns: [completedTurn] }
  recent = cached
  replica = {
    ...cached,
    turns: [completedTurn],
    messages: [
      { id: 'new-reply', role: 'assistant' as const, text: 'Persisted completed history' },
    ],
  }
  const detail = useCachedTask(compatibleSummary)
  expect(detail.loaded).toBe(true)
  expect(detail.task?.messages).toEqual(replica.messages)
  expect(read).not.toHaveBeenCalled()
})
