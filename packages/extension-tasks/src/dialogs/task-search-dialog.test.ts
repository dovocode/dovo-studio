import { describe, expect, it } from 'vite-plus/test'
import { runtimeRecoveryScope, type Task } from '@dovo/protocol'
import type { TaskEntry, TaskSource } from '../list/task-collection'
import {
  collectLocalStartupDraftEntries,
  matchesSearchEntryFilters,
  mergeSwitcherEntries,
  splitSearchHighlight,
  switcherEntryDetail,
  switcherEntryStatus,
} from './task-search-dialog'

function makeSource(overrides: Partial<TaskSource> = {}): TaskSource {
  return {
    runtimeId: 'mac-mini',
    connection: { address: 'http://192.168.1.10:4242', token: 'tok-1' },
    address: 'http://192.168.1.10:4242',
    name: 'Mac Mini',
    online: true,
    snapshot: null,
    workspace: {
      tasks: [],
      agents: [],
      repositories: [{ id: 'repo-alpha', name: 'Alpha', path: '/repos/alpha' } as never],
    } as never,
    ...overrides,
  }
}

function makeEntry(
  overrides: Partial<Task> = {},
  sourceOverrides: Partial<TaskSource> = {},
): TaskEntry {
  const source = makeSource(sourceOverrides)
  const task = {
    id: 'task-1',
    title: 'New thread',
    objective: '',
    agentId: '',
    repositoryId: 'repo-alpha',
    status: 'draft',
    draft: 'Investigate websocket retry delay',
    draftAttachments: [{ id: 'att-1', name: 'trace.log' }],
    messages: [],
    files: [],
    createdAt: '2026-12-28T10:00:00.000Z',
    updatedAt: '2026-12-28T10:05:00.000Z',
    ...overrides,
  } as unknown as Task
  return {
    key: JSON.stringify([source.runtimeId, task.id]),
    task,
    source,
    needsInput: false,
    projectKey: JSON.stringify([source.runtimeId, task.repositoryId]),
    projectName: 'Alpha',
  }
}

describe('TaskSearchDialog local drafts and sidebar labels (#27)', () => {
  it('reuses sidebar status labels and includes computer, project, status, offline state, and attachments', () => {
    const onlineDraft = makeEntry()
    expect(switcherEntryStatus(onlineDraft)).toBe('Draft')
    expect(switcherEntryDetail(onlineDraft)).toBe('Alpha · Mac Mini · Draft · 1 attachment')

    const offlineDraft = makeEntry({}, { online: false })
    expect(switcherEntryDetail(offlineDraft)).toBe(
      'Alpha · Mac Mini · Draft · Offline · 1 attachment',
    )

    const waitingTask = makeEntry({ status: 'review', waitingForFeedback: true, draft: '' })
    expect(switcherEntryStatus(waitingTask)).toBe('Waiting')
    expect(switcherEntryDetail(waitingTask)).toBe('Alpha · Mac Mini · Waiting')
  })

  it('discovers unsaved local startup drafts from recovery storage without creating workspace threads', () => {
    const source = makeSource({ online: false })
    const scope = runtimeRecoveryScope({
      ...source.connection!,
      runtimeId: source.runtimeId ?? undefined,
    })
    const map = new Map<string, string>([
      [
        `dovo.composer-recovery.v1.${scope}.draft-local-1`,
        JSON.stringify({
          text: 'Draft offline refactor plan',
          id: 'rev-1',
          startup: { repositoryId: 'repo-alpha', editedAt: Date.parse('2026-12-28T11:00:00Z') },
        }),
      ],
    ])
    const storage = {
      get length() {
        return map.size
      },
      key(index: number) {
        return [...map.keys()][index] ?? null
      },
      getItem(key: string) {
        return map.get(key) ?? null
      },
    }

    const discovered = collectLocalStartupDraftEntries([source], [], storage)
    expect(discovered).toHaveLength(1)
    expect(discovered[0].task.id).toBe('draft-local-1')
    expect(discovered[0].task.draft).toBe('Draft offline refactor plan')
    expect(discovered[0].projectName).toBe('Alpha')
    expect(discovered[0].source.name).toBe('Mac Mini')
    expect(switcherEntryDetail(discovered[0], { localDraft: true })).toBe(
      'Alpha · Mac Mini · Draft · Offline',
    )
    // Workspace tasks remain untouched (no thread created)
    expect(source.workspace.tasks).toHaveLength(0)

    // Deduplicates once the draft is committed/present in entries
    const merged = mergeSwitcherEntries([discovered[0]], discovered)
    expect(merged.entries).toHaveLength(1)
  })

  it('filters entries by project, computer, status, role, and date range and highlights query matches', () => {
    const now = Date.parse('2026-12-30T12:00:00Z')
    const entry = makeEntry({
      status: 'review',
      waitingForFeedback: true,
      updatedAt: '2026-12-29T18:00:00.000Z',
    })
    expect(
      matchesSearchEntryFilters(
        entry,
        {
          projectKey: entry.projectKey,
          computerId: 'mac-mini',
          status: 'waiting',
          role: 'assistant',
          dateRange: '24h',
        },
        { role: 'assistant', now },
      ),
    ).toBe(true)
    expect(
      matchesSearchEntryFilters(
        entry,
        {
          projectKey: '',
          computerId: 'mac-mini',
          status: 'waiting',
          role: 'user',
          dateRange: '24h',
        },
        { role: 'assistant', now },
      ),
    ).toBe(false)
    expect(
      matchesSearchEntryFilters(
        makeEntry({ updatedAt: '2026-12-01T00:00:00.000Z' }),
        { projectKey: '', computerId: '', status: 'all', role: 'all', dateRange: '7d' },
        { now },
      ),
    ).toBe(false)

    const parts = splitSearchHighlight('Investigate websocket retry delay', 'websocket delay')
    expect(parts).toEqual([
      { text: 'Investigate ', match: false },
      { text: 'websocket', match: true },
      { text: ' retry ', match: false },
      { text: 'delay', match: true },
    ])
  })
})
