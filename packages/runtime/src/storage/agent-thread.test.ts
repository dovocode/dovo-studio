import Database from 'better-sqlite3'
import { describe, expect, it } from 'vite-plus/test'
import { AgentThreadStore } from './agent-thread.js'

describe('AgentThreadStore', () => {
  it('stores events idempotently, paginates cleanly, and cleans up on delete', () => {
    const db = new Database(':memory:')
    const store = new AgentThreadStore(db)

    const first = store.append({
      id: 'subagent-result:child-1:v1',
      taskId: 'task-1',
      kind: 'child-result',
      childId: 'child-1',
      childTitle: 'Schema audit',
      status: 'review',
      text: 'Found 3 call sites',
      createdAt: '2026-12-20T10:00:00.000Z',
    })
    expect(first.inserted).toBe(true)
    expect(first.total).toBe(1)

    // Idempotent duplicate delivery
    const duplicate = store.append({
      id: 'subagent-result:child-1:v1',
      taskId: 'task-1',
      kind: 'child-result',
      childId: 'child-1',
      childTitle: 'Schema audit',
      status: 'review',
      text: 'Found 3 call sites',
      createdAt: '2026-12-20T10:00:00.000Z',
    })
    expect(duplicate.inserted).toBe(false)
    expect(duplicate.total).toBe(1)

    store.append({
      id: 'msg:a-2',
      taskId: 'task-1',
      turnId: 't-2',
      kind: 'assistant-message',
      messageId: 'a-2',
      trigger: 'subagent',
      createdAt: '2026-12-20T10:01:00.000Z',
    })
    store.append({
      id: 'fork:m-3',
      taskId: 'task-1',
      kind: 'mid-turn-fork',
      userMessageId: 'u-3',
      assistantMessageId: 'a-3',
      steered: false,
      createdAt: '2026-12-20T10:02:00.000Z',
    })

    const latestPage = store.page('task-1', undefined, 2)
    expect(latestPage.events.map((e) => e.id)).toEqual(['msg:a-2', 'fork:m-3'])
    expect(latestPage.total).toBe(3)
    expect(latestPage.before).toBeTruthy()

    const earlierPage = store.page('task-1', latestPage.before, 2)
    expect(earlierPage.events.map((e) => e.id)).toEqual(['subagent-result:child-1:v1'])
    expect(earlierPage.before).toBeUndefined()

    store.deleteTask('task-1')
    expect(store.summary('task-1')).toEqual({ total: 0, revision: 0 })
    db.close()
  })
})
