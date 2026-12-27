import { taskThreadInputSummary, type NestedThread, type Subagent, type Task } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import {
  agentRows,
  childAccessLabel,
  childAttention,
  remoteChildFacts,
  withRemoteFacts,
} from './agent-rows'

function agent(id: string, fields: Partial<Subagent> = {}): Subagent {
  return {
    id,
    taskId: 'thread',
    source: 'codex',
    title: id,
    status: 'running',
    ...fields,
  } as Subagent
}

function outline(
  agents: Subagent[],
  options: { owner?: Record<string, string>; input?: string[]; approval?: string[] } = {},
) {
  return agentRows(
    agents,
    ({ id }) => options.owner?.[id],
    ({ id }) =>
      options.approval?.includes(id)
        ? 'Needs approval'
        : options.input?.includes(id)
          ? 'Needs input'
          : undefined,
  ).map((row) => `${'  '.repeat(row.depth)}${row.agent.id}`)
}

describe('agent rows', () => {
  it('lists each agent once, below the agent that started it', () => {
    expect(
      outline([agent('review'), agent('build'), agent('lint', { parentId: 'review' })]),
    ).toEqual(['review', '  lint', 'build'])
  })

  it('nests native agents below the child thread that owns them', () => {
    expect(
      outline([agent('native'), agent('child', { source: 'dovo', taskId: 'child-thread' })], {
        owner: { native: 'child-thread' },
      }),
    ).toEqual(['child', '  native'])
  })

  it('puts the branch that waits for the user first and keeps its parent', () => {
    expect(
      outline([agent('build'), agent('review'), agent('question', { parentId: 'review' })], {
        input: ['question'],
      }),
    ).toEqual(['review', '  question', 'build'])
  })

  it('puts an approval before a question', () => {
    expect(
      outline([agent('build'), agent('question'), agent('approval')], {
        input: ['question'],
        approval: ['approval'],
      }),
    ).toEqual(['approval', 'question', 'build'])
  })

  it('keeps an agent whose parent is hidden', () => {
    expect(outline([agent('lint', { parentId: 'finished' })])).toEqual(['lint'])
  })

  it('shows every agent when saved parent links form a loop', () => {
    expect(outline([agent('a', { parentId: 'b' }), agent('b', { parentId: 'a' })])).toEqual([
      'a',
      '  b',
    ])
  })

  it('orders sibling agents newest-first while preserving parent nesting and attention priority', () => {
    expect(
      outline(
        [
          agent('older', { startedAt: '2026-12-27T10:00:00Z' }),
          agent('older-child-1', { parentId: 'older', startedAt: '2026-12-27T10:01:00Z' }),
          agent('older-child-2', { parentId: 'older', startedAt: '2026-12-27T10:02:00Z' }),
          agent('newer', { startedAt: '2026-12-27T10:03:00Z' }),
          agent('approval-oldest', { startedAt: '2026-12-27T09:59:00Z' }),
        ],
        { approval: ['approval-oldest'] },
      ),
    ).toEqual(['approval-oldest', 'newer', 'older', '  older-child-2', '  older-child-1'])
  })
})

const prompt = { title: 'Which API?', questions: [] }
const inputs = (
  requests: Partial<NonNullable<Parameters<typeof taskThreadInputSummary>[0]>>,
): ReturnType<typeof childAttention> =>
  childAttention(
    taskThreadInputSummary(
      { runtimeId: 'here', approvals: [], questions: [], ...requests },
      'child',
    ),
  )

describe('child attention', () => {
  const question = { id: 'q', taskId: 'child', createdAt: '2026-12-08T20:00:00Z', prompt }

  it('asks the user for approvals and for questions routed to the user', () => {
    const approval = {
      id: 'a',
      taskId: 'child',
      title: 'Run tests',
      detail: 'pnpm test',
      createdAt: '2026-12-08T20:00:00Z',
    }
    expect(inputs({ approvals: [approval], questions: [question] })).toBe('Needs approval')
    expect(inputs({ questions: [question] })).toBe('Needs input')
  })

  it('leaves questions routed to the parent agent alone', () => {
    expect(inputs({ questions: [{ ...question, routing: 'parent' }] })).toBeUndefined()
  })
})

describe('child access', () => {
  const remote = (fields: Partial<NestedThread> = {}): NestedThread => ({
    key: 'remote',
    runtimeId: 'profile',
    runtimeIdentity: 'laptop',
    threadId: 'child',
    title: 'Remote child',
    computerName: 'Laptop',
    phase: 'running',
    online: true,
    paused: false,
    children: [],
    ...fields,
  })
  const watch: NonNullable<Task['threadWatches']>[number] = {
    runtimeId: 'profile',
    threadId: 'child',
    computerName: 'Laptop',
    relation: 'spawned',
    status: 'watching',
    offline: false,
    delegated: true,
    snapshot: {
      runtimeId: 'laptop',
      title: 'Remote child',
      phase: 'running',
      revision: '1',
      attention: [],
      watches: { pipelines: 0, pullRequests: 0, failures: 0 },
    },
  }
  const activity = (
    child: NestedThread,
    fields: Partial<typeof watch> = {},
    snapshot: Partial<NonNullable<typeof watch.snapshot>> = {},
  ) => {
    const parent = {
      id: 'parent',
      threadWatches: [{ ...watch, ...fields, snapshot: { ...watch.snapshot!, ...snapshot } }],
    } as Task
    return withRemoteFacts([child], remoteChildFacts([parent], 'profile'), (text) => text)[0]
      ?.activity
  }

  it('names the access of a local child', () => {
    const child = { id: 'child', harness: { provider: 'codex', permission: 'read-only' } } as Task
    expect(childAccessLabel(child, [])).toBe('Read only')
  })

  it('shows remote access only when the computer reports it', () => {
    expect(activity(remote(), {}, { permission: 'full-access' })).toBe('Full access')
    expect(activity(remote())).toBeUndefined()
  })

  it('shows a pending remote approval', () => {
    expect(activity(remote({ approvals: 1 }), {}, { permission: 'ask' })).toBe(
      'Needs approval · Supervised',
    )
  })

  it('names the pause reason and falls back for older runtimes', () => {
    const paused = remote({ paused: true })
    expect(activity(paused, { paused: true, pauseReason: 'studio-tools-disabled' })).toBe(
      'Studio Threads turned off',
    )
    expect(activity(paused, { paused: true, pauseReason: 'parent-permissions-changed' })).toBe(
      'Parent permissions changed',
    )
    expect(activity(paused, { paused: true })).toBe('Paused')
  })
})
