import type { Subagent } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { agentRows } from './agent-rows'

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
  options: { owner?: Record<string, string>; waiting?: string[] } = {},
) {
  return agentRows(
    agents,
    ({ id }) => options.owner?.[id],
    ({ id }) => options.waiting?.includes(id) ?? false,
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
        waiting: ['question'],
      }),
    ).toEqual(['review', '  question', 'build'])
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
})
