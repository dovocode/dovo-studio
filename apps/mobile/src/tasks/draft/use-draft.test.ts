import { expect, it, vi } from 'vite-plus/test'
import { runClientEffect } from '@dovo/client-runtime'
import type { SetStateAction } from 'react'
import { createDraftStorage, type PendingQueueRestore } from './storage'
import { useDraft } from './use-draft'

let drafts: ReturnType<typeof createDraftStorage>
let slot = 0
const hooks: unknown[] = []
const effects: Array<() => void | (() => void)> = []
function useState<T>(initial: T) {
  const index = slot++
  if (!(index in hooks)) hooks[index] = initial
  return [
    hooks[index] as T,
    (next: SetStateAction<T>) => {
      hooks[index] =
        typeof next === 'function' ? (next as (previous: T) => T)(hooks[index] as T) : next
    },
  ] as const
}

vi.mock('react', () => ({
  useState,
  useRef: <T>(initial: T) => useState({ current: initial })[0],
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void | (() => void)) => effects.push(effect),
}))
vi.mock('../../runtime/state/application-state', () => ({ useApplicationState: useState }))
vi.mock('../../runtime/connection/provider', () => ({ useRuntime: () => ({ activeId: 'host' }) }))
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}))
vi.mock('./runtime-drafts', () => ({
  get drafts() {
    return drafts
  },
}))

it('exposes a pending queue restore only once the disk write succeeds', async () => {
  const pending: PendingQueueRestore = {
    requestId: 'restore',
    messageId: 'message',
    text: 'Follow up',
    attachmentIds: [],
    turnSettings: null,
    draftTurnSettings: null,
    connection: 'host',
  }
  let saved: string | null = null
  let diskFull = true
  const setItem = vi.fn<(key: string, value: string) => Promise<void>>(async (_key, value) => {
    if (diskFull) throw new Error('Disk full')
    saved = value
  })
  drafts = createDraftStorage({
    getItem: async () => saved,
    setItem,
    removeItem: async () => {
      saved = null
    },
  })
  const render = () => {
    slot = 0
    effects.length = 0
    return useDraft('thread')
  }
  render()
  const cleanup = effects.slice().map((effect) => effect())
  try {
    await vi.waitFor(() => expect(render().ready).toBe(true))
    await expect(runClientEffect(render().stageRestoreEffect(pending))).rejects.toThrow('Disk full')
    expect(saved).toBeNull()
    expect(render().pendingRestore).toBeUndefined()
    diskFull = false
    const retry = { ...pending, requestId: 'retry' }
    await runClientEffect(render().stageRestoreEffect(retry))
    expect(saved).toContain(retry.requestId)
    expect(render().pendingRestore).toEqual(retry)
    diskFull = true
    await expect(runClientEffect(render().stageRestoreEffect(retry))).rejects.toThrow('Disk full')
    expect(saved).toContain(retry.requestId)
    expect(render().pendingRestore).toEqual(retry)
  } finally {
    for (const dispose of cleanup) dispose?.()
  }
})
