import { expect, it, vi } from 'vite-plus/test'
import { createTask, type WorkspaceContextValue } from '@dovo/studio-core'
import type { RuntimeOverview, RuntimeSnapshot, Workspace } from '@dovo/protocol'
import { appendOwnerDraft, browserTabOwner, createOwnerThread } from './browser-tab-owner'

const thread = {
  ...createTask({ title: 'Fix login', objective: '', agentId: 'codex', repositoryId: 'repo' }),
  id: 'thread-b',
  draft: 'Look at this.',
}
const workspaceOf = (tasks: (typeof thread)[]) =>
  ({ repositories: [], tasks }) as unknown as Workspace

function computers({ remoteConnected = true, outcome = 'applied' } = {}) {
  const request = vi.fn<WorkspaceContextValue['request']>()
  const remoteRequests: { profile: string; path: string; input: unknown; method?: string }[] = []
  const store = {
    activeRuntimeId: 'computer-a',
    localRuntimeId: 'computer-a',
    connected: true,
    snapshot: { workspace: workspaceOf([]) } as unknown as RuntimeSnapshot,
    workspace: workspaceOf([]),
    request,
    refreshRuntime: vi.fn(() => Promise.resolve()),
    readRuntime: ((profile, path, input, _schema, method) => {
      remoteRequests.push({ profile: profile.id, path, input, method })
      return Promise.resolve({ outcome, reason: 'The thread was deleted.' })
    }) as WorkspaceContextValue['readRuntime'],
    runtimes: [
      {
        profile: { id: 'computer-b', name: 'B', url: 'http://100.64.0.10:4170' },
        connected: remoteConnected,
        snapshot: { workspace: workspaceOf([thread]) },
      },
    ] as unknown as RuntimeOverview[],
  }
  const edits = { flush: vi.fn(() => Promise.resolve()), setWorkspace: vi.fn() }
  return { store, request, remoteRequests, edits }
}
const remoteTab = { kind: 'remote', runtimeId: 'computer-b' } as const

it('sends every request of a remote tab to the computer of the tab', async () => {
  const { store, request, remoteRequests } = computers()
  const owner = browserTabOwner(remoteTab, true, store)
  await owner.request('/api/capsules/capture', { taskId: 'thread-b' }, {} as never)
  expect(owner.runtimeId).toBe('computer-b')
  expect(owner.workspace?.tasks[0]?.id).toBe('thread-b')
  expect(remoteRequests).toMatchObject([{ profile: 'computer-b', path: '/api/capsules/capture' }])
  expect(request).not.toHaveBeenCalled()
})

it('does not fall back to the active computer when the owner is offline', async () => {
  const { store, request, remoteRequests } = computers({ remoteConnected: false })
  const owner = browserTabOwner(remoteTab, true, store)
  expect(owner.connected).toBe(false)
  await expect(owner.request('/api/capsules/capture', {}, {} as never)).rejects.toThrow('offline')
  expect(request).not.toHaveBeenCalled()
  expect(remoteRequests).toEqual([])
})

it('uses the thread of a web tab, then the local computer, then the active computer', () => {
  const { store } = computers()
  const owner = (thread: { id: string; runtimeId: string } | undefined, local: string | null) =>
    browserTabOwner({ kind: 'web', thread }, true, { ...store, localRuntimeId: local }).runtimeId
  expect(owner({ id: 'thread-b', runtimeId: 'computer-b' }, 'computer-a')).toBe('computer-b')
  expect(owner(undefined, 'computer-b')).toBe('computer-b')
  expect(owner(undefined, null)).toBe('computer-a')
  expect(browserTabOwner(remoteTab, false, store).runtimeId).toBe('computer-a')
})

it('adds text to a draft on the computer of the tab and keeps the existing draft', async () => {
  const { store, remoteRequests, edits } = computers()
  await appendOwnerDraft(browserTabOwner(remoteTab, true, store), edits, 'thread-b', 'Page error')
  expect(remoteRequests).toMatchObject([
    {
      profile: 'computer-b',
      path: '/api/workspace',
      method: 'PATCH',
      input: {
        id: 'thread-b',
        changes: { draft: { before: 'Look at this.', after: 'Look at this.\n\nPage error' } },
      },
    },
  ])
  expect(edits.setWorkspace).not.toHaveBeenCalled()
})

it('creates a thread on the computer of the tab and reports a rejected edit', async () => {
  const accepted = computers()
  const task = { ...thread, id: 'thread-new' }
  await createOwnerThread(browserTabOwner(remoteTab, true, accepted.store), accepted.edits, task)
  expect(accepted.remoteRequests).toMatchObject([
    { profile: 'computer-b', input: { id: 'thread-new', create: { id: 'thread-new' } } },
  ])
  expect(accepted.edits.setWorkspace).not.toHaveBeenCalled()

  const rejected = computers({ outcome: 'rejected' })
  await expect(
    createOwnerThread(browserTabOwner(remoteTab, true, rejected.store), rejected.edits, task),
  ).rejects.toThrow('The thread was deleted.')
})
