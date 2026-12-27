import { describe, expect, it } from 'vite-plus/test'
import { buildThreadTree, type ThreadTreeEntry } from './thread-tree.js'
import { wouldCreateThreadParentCycle } from './thread-groups.js'

function makeEntry(
  id: string,
  overrides: Partial<ThreadTreeEntry['task']> = {},
  runtimeId: string | null = 'mac',
): ThreadTreeEntry {
  return {
    key: JSON.stringify([runtimeId, id]),
    needsInput: false,
    projectName: 'demo',
    source: {
      runtimeId,
      name: 'Mac Studio',
      online: true,
      snapshot: {
        runtimeId: runtimeId ?? 'mac',
        questions: [],
        approvals: [],
        secureInputs: [],
      },
    },
    task: {
      id,
      title: `Thread ${id}`,
      repositoryId: 'repo-1',
      agentId: 'agent-1',
      execution: 'worktree',
      status: 'done',
      draft: '',
      example: false,
      files: [],
      createdAt: '2026-12-11T19:00:00Z',
      updatedAt: '2026-12-11T19:00:00Z',
      ...overrides,
    },
  }
}

describe('thread parent linking & grouping', () => {
  it('detects self-links and multi-hop parent cycles', () => {
    const tasks = [
      { id: 'a' },
      { id: 'b', groupedParent: { threadId: 'a' } },
      { id: 'c', groupedParent: { threadId: 'b' } },
    ]
    expect(wouldCreateThreadParentCycle(tasks, ['a'], 'a')).toEqual({
      cycle: true,
      offendingTaskId: 'a',
    })
    expect(wouldCreateThreadParentCycle(tasks, ['a'], 'c')).toEqual({
      cycle: true,
      offendingTaskId: 'a',
    })
    expect(wouldCreateThreadParentCycle(tasks, ['d'], 'c')).toEqual({ cycle: false })
  })

  it('nests normal threads linked via groupedParent under their parent in buildThreadTree with role label', () => {
    const entries = [
      makeEntry('root'),
      makeEntry('sub-ui', { groupedParent: { threadId: 'root', label: 'UI' } }),
      makeEntry('sub-api', { groupedParent: { threadId: 'root', label: 'API' } }),
      makeEntry('nested', { groupedParent: { threadId: 'sub-ui' } }),
      makeEntry('orphan', { groupedParent: { threadId: 'deleted-parent' } }),
    ]
    const tree = buildThreadTree(entries)
    const rootIds = tree.roots.map((r) => r.task.id)
    expect(rootIds).toEqual(['root', 'orphan'])

    const rootNode = tree.nodes.get(JSON.stringify(['mac', 'root']))
    expect(rootNode?.children.map((c) => c.threadId)).toEqual(['sub-api', 'sub-ui'])
    expect(rootNode?.children[0]?.activity).toBe('API')
    expect(rootNode?.children[1]?.activity).toBe('UI')
    expect(rootNode?.children[1]?.children.map((c) => c.threadId)).toEqual(['nested'])
  })

  it('nests cross-computer normal threads linked via groupedParent.runtimeId', () => {
    const entries = [
      makeEntry('mac-root', {}, 'mac'),
      makeEntry(
        'linux-sub',
        { groupedParent: { threadId: 'mac-root', runtimeId: 'mac', label: 'Linux build' } },
        'linux',
      ),
    ]
    const tree = buildThreadTree(entries)
    expect(tree.roots.map((r) => r.task.id)).toEqual(['mac-root'])
    const macNode = tree.nodes.get(JSON.stringify(['mac', 'mac-root']))
    expect(macNode?.children.map((c) => c.threadId)).toEqual(['linux-sub'])
    expect(macNode?.children[0]?.activity).toBe('Linux build')
  })

  it('keeps legacy agent-thread children visible as normal nested subthreads', () => {
    const main = makeEntry('main-1', { status: 'review', agentThreadId: 'agent-1' })
    const agent = makeEntry('agent-1', {
      status: 'review',
      delegation: {
        parentTaskId: 'main-1',
        parentRunId: 'primary-agent',
        key: 'primary-agent',
        role: 'agent-thread' as const,
        completion: 'read' as const,
      },
    })
    const helper = makeEntry('helper-1', {
      status: 'running',
      delegation: {
        parentTaskId: 'agent-1',
        parentRunId: 'run-1',
        key: 'repro',
        role: 'subagent' as const,
        completion: 'pending' as const,
      },
    })

    const tree = buildThreadTree([main, agent, helper])
    expect(tree.roots.map((r) => r.task.id)).toEqual(['main-1'])

    const mainNode = tree.nodes.get(JSON.stringify(['mac', 'main-1']))
    expect(mainNode?.children.map((c) => c.threadId)).toEqual(['agent-1'])
    expect(mainNode?.children[0]?.children.map((c) => c.threadId)).toEqual(['helper-1'])
  })
})
