import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { Task } from '@dovo/protocol'
import {
  DelegationRelationBar,
  formatSubagentUsageLabel,
  summarizeSubagentUsage,
} from './delegation-relation-bar'

let mockState: {
  workspace: { tasks: Task[]; agents: [] }
  request: () => Promise<unknown>
  connected: boolean
  snapshot: { parentChildResumeSupported: boolean }
}

vi.mock('@dovo/studio-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dovo/studio-core')>()
  return {
    ...actual,
    useWorkspaceSelector: <T>(selector: (state: typeof mockState) => T) => selector(mockState),
  }
})

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))

function makeTask(overrides: Partial<Task> & { id: string; title: string }): Task {
  return {
    repositoryId: 'repo-1',
    agentId: 'agent-1',
    status: 'review',
    createdAt: '2027-01-01T00:00:00.000Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
    ...overrides,
  }
}

describe('DelegationRelationBar', () => {
  it('does not render a Delegated usage banner on parent threads with delegated children', () => {
    const parent = makeTask({ id: 'parent-1', title: 'Main thread' })
    const child = makeTask({
      id: 'child-1',
      title: 'Worker 1',
      delegation: {
        parentTaskId: parent.id,
        parentRunId: 'run-1',
        key: 'worker-1',
        role: 'subagent',
        completion: 'read',
      },
      turns: [
        {
          id: 't-1',
          assistantId: 'm-1',
          agentId: 'agent-1',
          provider: 'codex',
          model: 'gpt-5',
          status: 'completed',
          startedAt: '2027-01-01T00:00:00.000Z',
          finishedAt: '2027-01-01T00:01:00.000Z',
          tokens: 120_000,
          estimatedCostUsd: 1.25,
        },
      ],
    })
    mockState = {
      workspace: { tasks: [parent, child], agents: [] },
      request: vi.fn<() => Promise<unknown>>(),
      connected: true,
      snapshot: { parentChildResumeSupported: true },
    }

    const html = renderToStaticMarkup(
      createElement(DelegationRelationBar, {
        task: parent,
        onOpenParent: () => {},
      }),
    )
    expect(html).toBe('')
    expect(formatSubagentUsageLabel(summarizeSubagentUsage([child]))).toBe(
      '1 subagent (120k tok · ~$1.25)',
    )
  })

  it('renders parent inbox recovery without delegated usage text and keeps child parent links', () => {
    const parent = makeTask({
      id: 'parent-2',
      title: 'Coordinator',
      subagentInbox: [
        {
          id: 'inbox-1',
          role: 'user',
          text: 'Worker done',
          createdAt: '2027-01-01T00:02:00.000Z',
        },
      ],
    })
    const child = makeTask({
      id: 'child-2',
      title: 'Worker 2',
      delegation: {
        parentTaskId: parent.id,
        parentRunId: 'run-2',
        key: 'worker-2',
        role: 'subagent',
        completion: 'pending',
      },
      turns: [
        {
          id: 't-2',
          assistantId: 'm-2',
          agentId: 'agent-1',
          provider: 'codex',
          model: 'gpt-5',
          status: 'completed',
          startedAt: '2027-01-01T00:00:00.000Z',
          finishedAt: '2027-01-01T00:01:00.000Z',
          tokens: 55_000,
          estimatedCostUsd: 0.5,
        },
      ],
    })
    mockState = {
      workspace: { tasks: [parent, child], agents: [] },
      request: vi.fn<() => Promise<unknown>>(),
      connected: true,
      snapshot: { parentChildResumeSupported: true },
    }

    const parentHtml = renderToStaticMarkup(
      createElement(DelegationRelationBar, {
        task: parent,
        onOpenParent: () => {},
      }),
    )
    expect(parentHtml).toContain('1 finished child result waiting')
    expect(parentHtml).not.toContain('Delegated usage')
    expect(parentHtml).not.toContain('tok')

    const childHtml = renderToStaticMarkup(
      createElement(DelegationRelationBar, {
        task: child,
        onOpenParent: () => {},
      }),
    )
    expect(childHtml).toContain('Child of')
    expect(childHtml).toContain('Coordinator')
    expect(childHtml).toContain('Open parent')
  })
})
