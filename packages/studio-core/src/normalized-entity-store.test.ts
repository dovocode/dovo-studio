import { describe, expect, it, vi } from 'vite-plus/test'
import type { NormalizedEntityPatch } from '@dovo/protocol'
import {
  applyNormalizedEntityPatch,
  createNormalizedEntityStore,
  emptyNormalizedEntities,
  selectFileLocks,
  selectStreamChunks,
  selectTask,
  selectTaskToolCalls,
  selectToolCall,
} from './normalized-entity-store'

const at = '2026-12-29T05:00:00.000Z'
const patch = (
  entityKind: NormalizedEntityPatch['entityKind'],
  entityId: string,
  revision: number,
  op: NormalizedEntityPatch['op'],
  payload?: Record<string, unknown>,
): NormalizedEntityPatch => ({ entityKind, entityId, revision, op, payload, timestamp: at })

describe('applyNormalizedEntityPatch', () => {
  it('merges a patch into its entity and keeps every other entity identical', () => {
    const first = [
      patch('task', 'a', 1, 'upsert', { title: 'A', status: 'running' }),
      patch('task', 'b', 1, 'upsert', { title: 'B' }),
    ].reduce(applyNormalizedEntityPatch, emptyNormalizedEntities)
    const next = applyNormalizedEntityPatch(
      first,
      patch('task', 'a', 2, 'patch', { status: 'done' }),
    )
    expect(selectTask(next, 'a')?.fields).toEqual({ title: 'A', status: 'done' })
    expect(selectTask(next, 'b')).toBe(selectTask(first, 'b'))
    expect(next.tool_call).toBe(first.tool_call)
    expect(selectTask(first, 'a')?.fields.status).toBe('running')
  })

  it('drops a late patch, and does not bring back a deleted entity', () => {
    const current = applyNormalizedEntityPatch(
      emptyNormalizedEntities,
      patch('task', 'a', 5, 'upsert', { title: 'New' }),
    )
    expect(
      applyNormalizedEntityPatch(current, patch('task', 'a', 4, 'upsert', { title: 'Old' })),
    ).toBe(current)
    const deleted = applyNormalizedEntityPatch(current, patch('task', 'a', 6, 'delete'))
    expect(selectTask(deleted, 'a')).toBeUndefined()
    const late = applyNormalizedEntityPatch(
      deleted,
      patch('task', 'a', 5, 'upsert', { title: 'Old' }),
    )
    expect(late).toBe(deleted)
    const restored = applyNormalizedEntityPatch(
      late,
      patch('task', 'a', 7, 'upsert', { title: 'B' }),
    )
    expect(selectTask(restored, 'a')?.fields.title).toBe('B')
  })

  it('reaches the same state when a reconnect delivers a patch twice', () => {
    const change = patch('tool_call', 't', 3, 'upsert', { taskId: 'a', status: 'running' })
    const once = applyNormalizedEntityPatch(emptyNormalizedEntities, change)
    expect(applyNormalizedEntityPatch(once, change)).toBe(once)
  })

  it('ignores a partial update for an entity this client never loaded', () => {
    expect(
      applyNormalizedEntityPatch(emptyNormalizedEntities, patch('task', 'x', 1, 'patch', { a: 1 })),
    ).toBe(emptyNormalizedEntities)
  })
})

describe('entity selectors', () => {
  const state = [
    patch('message_chunk', 'c2', 2, 'upsert', { messageId: 'm', index: 1, text: 'world' }),
    patch('message_chunk', 'c1', 1, 'upsert', { messageId: 'm', index: 0, text: 'hello ' }),
    patch('message_chunk', 'c3', 1, 'upsert', { messageId: 'other', index: 0, text: '!' }),
    patch('tool_call', 't1', 1, 'upsert', { taskId: 'a', status: 'running' }),
    patch('file_lock', 'l1', 1, 'upsert', { filePath: 'src/a.ts', taskId: 'a' }),
    patch('file_lock', 'l2', 1, 'upsert', { filePath: 'src/b.ts', taskId: 'b' }),
  ].reduce(applyNormalizedEntityPatch, emptyNormalizedEntities)

  it('reads stream chunks in written order for one message', () => {
    expect(selectStreamChunks(state, 'm').map((chunk) => chunk.fields.text)).toEqual([
      'hello ',
      'world',
    ])
  })

  it('reads tool calls by thread and file claims by path', () => {
    expect(selectToolCall(state, 't1')?.fields.status).toBe('running')
    expect(selectTaskToolCalls(state, 'a').map((tool) => tool.id)).toEqual(['t1'])
    expect(selectTaskToolCalls(state, 'b')).toEqual([])
    expect(selectFileLocks(state, 'src/a.ts').map((lock) => lock.fields.taskId)).toEqual(['a'])
  })
})

describe('createNormalizedEntityStore', () => {
  it('wakes only the readers of the entity and owner that changed', () => {
    const store = createNormalizedEntityStore()
    store.apply([
      patch('message_chunk', 'a0', 1, 'upsert', { messageId: 'a', index: 0, text: 'a' }),
      patch('message_chunk', 'b0', 1, 'upsert', { messageId: 'b', index: 0, text: 'b' }),
    ])
    const readA = vi.fn()
    const readB = vi.fn()
    store.subscribeOwned('message_chunk', 'a', readA)
    const stop = store.subscribeOwned('message_chunk', 'b', readB)
    const before = store.owned('message_chunk', 'b')
    store.apply([
      patch('message_chunk', 'a1', 2, 'upsert', { messageId: 'a', index: 1, text: '2' }),
    ])
    expect(readA).toHaveBeenCalledTimes(1)
    expect(readB).not.toHaveBeenCalled()
    expect(store.owned('message_chunk', 'b')).toBe(before)
    expect(store.owned('message_chunk', 'a')).toHaveLength(2)

    stop()
    store.apply([
      patch('message_chunk', 'b1', 3, 'upsert', { messageId: 'b', index: 1, text: '3' }),
    ])
    expect(readB).not.toHaveBeenCalled()
  })

  it('does not wake readers when a reconnect snapshot repeats the same content', () => {
    const store = createNormalizedEntityStore()
    const task = { id: 'a', title: 'A' }
    store.hydrateTasks([task], 1, at)
    const read = vi.fn()
    store.subscribeEntity('task', 'a', read)
    store.hydrateTasks([{ ...task }], 2, at)
    expect(read).not.toHaveBeenCalled()
    store.hydrateTasks([{ ...task, title: 'B' }], 3, at)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('hydrates from a snapshot without undoing a newer patch', () => {
    const store = createNormalizedEntityStore()
    store.hydrateTasks([{ id: 'a' }, { id: 'gone' }], 1, at)
    store.apply([patch('task', 'new', 9, 'upsert', { title: 'Added after the snapshot' })])
    store.hydrateTasks([{ id: 'a' }], 4, at)
    expect(store.entity('task', 'a')).toBeDefined()
    expect(store.entity('task', 'gone')).toBeUndefined()
    expect(store.entity('task', 'new')?.fields.title).toBe('Added after the snapshot')
  })
})
