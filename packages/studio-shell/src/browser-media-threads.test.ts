import { describe, expect, it } from 'vite-plus/test'
import type { useWorkspace } from '@dovo/studio-core'
type RuntimeEntry = ReturnType<typeof useWorkspace>['runtimes'][number]
import {
  capShareableThreadGroups,
  collectShareableThreads,
  defaultShareableThreadPreferences,
  groupShareableThreads,
} from './browser-media-threads'

function makeRuntime(overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
  return {
    profile: {
      id: 'mac-studio',
      name: 'mac-studio-van-dominic',
      nameIsCustom: true,
      address: 'http://localhost:4311',
      token: 'tok',
      icon: 'desktop',
    },
    connected: true,
    snapshot: {
      workspace: {
        repositories: [
          {
            id: 'repo-1',
            name: 'dovo-studio',
            path: '/repos/dovo-studio',
            branch: 'main',
            kind: 'git',
          },
          {
            id: 'scratch-1',
            name: 'General',
            path: '/tmp/scratch',
            branch: '',
            kind: 'scratch',
          },
        ],
        agents: [
          {
            id: 'agent-1',
            name: 'Claude Code',
            provider: 'claude',
            model: 'claude-sonnet-4',
          },
        ],
        tasks: [
          {
            id: 'task-open',
            title: 'Improve share picker thread rows',
            repositoryId: 'repo-1',
            agentId: 'agent-1',
            status: 'review',
            checkoutBranch: 'dovo/share-picker-rows',
            createdAt: '2026-12-11T09:00:00.000Z',
            updatedAt: '2026-12-11T09:50:00.000Z',
            messages: [
              {
                id: 'm1',
                role: 'user',
                text: 'Show threads like sidebar',
                createdAt: '2026-12-11T09:50:00.000Z',
              },
            ],
            linkedPullRequests: [
              {
                url: 'https://github.com/dovocode/dovo-studio/pull/1064',
                number: 1064,
                title: 'Share picker sidebar overview rows',
              },
            ],
            pullStatus: {
              url: 'https://github.com/dovocode/dovo-studio/pull/1064',
              state: 'open',
              draft: false,
            },
          },
          {
            id: 'task-input',
            title: 'Approve deployment change',
            repositoryId: 'scratch-1',
            agentId: 'agent-1',
            status: 'running',
            createdAt: '2026-12-11T08:00:00.000Z',
            updatedAt: '2026-12-11T09:55:00.000Z',
            messages: [
              {
                id: 'm2',
                role: 'user',
                text: 'Deploy build',
                createdAt: '2026-12-11T09:55:00.000Z',
              },
            ],
          },
          {
            id: 'task-settled',
            title: 'Old settled thread',
            repositoryId: 'repo-1',
            agentId: 'agent-1',
            status: 'done',
            archived: true,
            createdAt: '2026-12-10T09:00:00.000Z',
            updatedAt: '2026-12-10T10:00:00.000Z',
            messages: [
              {
                id: 'm3',
                role: 'user',
                text: 'Finished work',
                createdAt: '2026-12-10T09:00:00.000Z',
              },
            ],
          },
          {
            id: 'task-archived',
            title: 'Hidden archived thread',
            repositoryId: 'repo-1',
            status: 'done',
            archivedAt: '2026-12-10T12:00:00.000Z',
            createdAt: '2026-12-10T08:00:00.000Z',
            messages: [],
          },
        ],
      },
      questions: [{ id: 'q1', taskId: 'task-input' }],
      approvals: [],
      terminals: [{ id: 'term-1', taskId: 'task-open', exited: false }],
    },
    ...overrides,
  } as unknown as RuntimeEntry
}

describe('browser-media-threads', () => {
  const now = Date.parse('2026-12-11T10:00:00.000Z')

  it('collects sidebar metadata including project, stripped branch, PR, status, and terminals', () => {
    const threads = collectShareableThreads([makeRuntime()], now)
    expect(threads.map((t) => t.taskId)).toEqual(['task-open', 'task-input', 'task-settled'])

    const open = threads.find((t) => t.taskId === 'task-open')!
    expect(open.projectName).toBe('dovo-studio')
    expect(open.branchDisplay).toBe('share-picker-rows')
    expect(open.linkedPulls[0]?.number).toBe(1064)
    expect(open.terminals).toBe(1)
    expect(open.provider).toBe('claude')
    expect(open.computerName).toBe('mac-studio-van-dominic')

    const input = threads.find((t) => t.taskId === 'task-input')!
    expect(input.projectName).toBe('No Project')
    expect(input.general).toBe(true)
    expect(input.needsInput).toBe(true)
    expect(input.presentation.state).toBe('Needs input')
    expect(input.presentation.tone).toBe('attention')
  })

  it('groups threads like the sidebar overview with Settled collapsed by default and auto-expanded on search', () => {
    const threads = collectShareableThreads([makeRuntime()], now)
    const defaultGroups = groupShareableThreads(threads, {
      query: '',
      now,
      preferences: defaultShareableThreadPreferences,
      sectionOverrides: {},
    })

    expect(defaultGroups.map((g) => ({ id: g.id, open: g.open, count: g.total }))).toEqual([
      { id: 'needs-input', open: true, count: 1 },
      { id: 'active', open: true, count: 1 },
      { id: 'settled', open: false, count: 1 },
    ])

    const searchSettled = groupShareableThreads(threads, {
      query: 'settled',
      now,
      preferences: defaultShareableThreadPreferences,
      sectionOverrides: {},
    })
    expect(searchSettled).toHaveLength(1)
    expect(searchSettled[0]?.id).toBe('settled')
    expect(searchSettled[0]?.open).toBe(true)

    const searchByPr = groupShareableThreads(threads, {
      query: '#1064',
      now,
      preferences: defaultShareableThreadPreferences,
      sectionOverrides: {},
    })
    expect(searchByPr.flatMap((g) => g.threads.map((t) => t.taskId))).toEqual(['task-open'])
  })

  it('caps rendered rows across open sections at 200 without counting collapsed sections as truncated', () => {
    const tasks = Array.from({ length: 250 }, (_, i) => ({
      id: `thread-${i}`,
      title: `Thread ${i}`,
      createdAt: `2026-12-11T09:${String(i % 60).padStart(2, '0')}:00.000Z`,
      messages: [],
    }))
    const runtime = makeRuntime({
      snapshot: { workspace: { tasks } },
    } as unknown as Partial<RuntimeEntry>)
    const threads = collectShareableThreads([runtime], now)
    const groups = groupShareableThreads(threads, {
      query: '',
      now,
      preferences: defaultShareableThreadPreferences,
      sectionOverrides: {},
    })
    const capped = capShareableThreadGroups(groups, 200)
    expect(capped.rendered).toBe(200)
    expect(capped.totalOpen).toBe(250)
    expect(capped.truncated).toBe(true)
  })
})
