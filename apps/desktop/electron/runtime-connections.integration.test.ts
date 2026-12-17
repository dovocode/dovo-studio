import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  startRuntimeSync,
  applySnapshotDelta,
  type RuntimeSnapshot,
  type DesktopSyncEvent,
  type DesktopSyncSubscription,
} from '@dovo/protocol'
import { startRuntime } from '../../../packages/runtime/src/index.js'
import { runtimeIntegration } from '../../../packages/runtime/src/testing/integration.js'
import { RuntimeConnections } from './runtime-connections.js'
vi.setConfig(runtimeIntegration)
const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})
it('shares a real HTTP runtime stream, unions thread histories, and keeps the popout live after main closes', async () => {
  const token = 'shared-desktop-runtime-owner-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanups.push(runtime.close)
  runtime.services.store.update((workspace) => ({
    ...workspace,
    tasks: ['author', 'reviewer'].map((id) => ({
      id,
      title: id,
      agentId: '',
      repositoryId: '',
      status: 'draft',
      createdAt: '2026-10-12',
      messages: [{ id: id + '-message', role: 'assistant', text: id + ' history' }],
      files: ['a.ts', 'b.ts'].map((path) => ({
        path,
        before: '',
        after: 'source\n'.repeat(1000),
        viewed: false,
      })),
      draft: '',
      example: false,
    })),
  }))
  const start = vi.fn<typeof startRuntimeSync>((...args) => startRuntimeSync(...args))
  const manager = new RuntimeConnections(start)
  cleanups.push(() => manager.dispose())
  const input = (id: string): DesktopSyncSubscription => ({
    id,
    connection: { address: `http://127.0.0.1:${runtime.port}`, token },
    tasks: [id],
    scopes: [id],
    detailScopes: [id],
  })
  const main: DesktopSyncEvent[] = [],
    popout: DesktopSyncEvent[] = []
  let mainSnapshot: RuntimeSnapshot | undefined
  let mainSequence: number | undefined
  const publishMain = (event: DesktopSyncEvent) => {
    main.push(event)
    if (event.type === 'snapshot') {
      mainSnapshot = event.snapshot
      mainSequence = event.sequence
    } else if (event.type === 'delta') {
      if (!mainSnapshot || event.base !== mainSequence || event.sequence !== event.base + 1)
        throw Error('Invalid main window cursor')
      mainSnapshot = applySnapshotDelta(mainSnapshot, event.delta)
      mainSequence = event.sequence
    }
  }
  manager.subscribe('main', input('author'), publishMain)
  let popoutSnapshot: RuntimeSnapshot | undefined
  let popoutSequence: number | undefined
  manager.subscribe('popout', input('reviewer'), (event) => {
    popout.push(event)
    if (event.type === 'snapshot') {
      popoutSnapshot = event.snapshot
      popoutSequence = event.sequence
    } else if (event.type === 'delta') {
      if (!popoutSnapshot || event.base !== popoutSequence || event.sequence !== event.base + 1)
        throw new Error('Invalid popout cursor')
      popoutSnapshot = applySnapshotDelta(popoutSnapshot, event.delta)
      popoutSequence = event.sequence
    }
  })
  await vi.waitFor(() =>
    expect(main.some((event) => event.type === 'status' && event.online)).toBe(true),
  )
  await vi.waitFor(() =>
    expect(
      popout.some(
        (event) => event.type === 'snapshot' && event.snapshot.detailTaskIds?.includes('reviewer'),
      ),
    ).toBe(true),
  )
  const snapshot = popout.find((event) => event.type === 'snapshot')
  expect(snapshot?.type === 'snapshot' ? snapshot.snapshot.detailTaskIds : []).toEqual(['reviewer'])
  expect(popoutSnapshot?.workspace.tasks.find((task) => task.id === 'author')?.messages).toEqual([])
  expect(
    popoutSnapshot?.workspace.tasks.find((task) => task.id === 'reviewer')?.messages[0]?.text,
  ).toBe('reviewer history')
  const mainBaseline = main.find((event) => event.type === 'snapshot')
  expect(mainBaseline?.type === 'snapshot' ? mainBaseline.snapshot.detailTaskIds : []).toEqual([
    'author',
  ])
  expect(start).toHaveBeenCalledOnce()
  const handoffStart = main.length
  manager.subscribe('main', { ...input('reviewer'), id: 'author' }, publishMain)
  expect(main.slice(handoffStart).some((event) => event.type === 'snapshot')).toBe(false)
  expect(mainSnapshot?.detailTaskIds).toEqual(['reviewer'])
  expect(mainSnapshot?.workspace.tasks.find((task) => task.id === 'author')?.messages).toEqual([])
  runtime.services.store.updateTask('reviewer', (task) => ({
    ...task,
    draft: 'Changed through runtime',
  }))
  await vi.waitFor(() =>
    expect(popoutSnapshot?.workspace.tasks.find((task) => task.id === 'reviewer')?.draft).toBe(
      'Changed through runtime',
    ),
  )
  expect(popout.some((event) => event.type === 'delta')).toBe(true)
  const beforeFiles = popoutSnapshot?.workspace.tasks.find((task) => task.id === 'reviewer')?.files
  const reviewStart = popout.length
  runtime.services.store.updateTaskHistory('reviewer', (task) => ({
    ...task,
    files: task.files.map((file, index) => (index === 0 ? { ...file, viewed: true } : file)),
  }))
  await vi.waitFor(() =>
    expect(
      popoutSnapshot?.workspace.tasks.find((task) => task.id === 'reviewer')?.files[0]?.viewed,
    ).toBe(true),
  )
  const review = popout.slice(reviewStart).find((event) => event.type === 'delta')
  expect(
    review?.type === 'delta' ? review.delta.workspace.tasks?.changes[0]?.files : undefined,
  ).toEqual({ changes: [{ path: 'a.ts', fieldDelta: { values: { viewed: true }, removed: [] } }] })
  expect(JSON.stringify(review).length).toBeLessThan(1000)
  expect(popoutSnapshot?.workspace.tasks.find((task) => task.id === 'reviewer')?.files[1]).toBe(
    beforeFiles?.[1],
  )
  manager.unsubscribe('main')
  runtime.services.store.updateTask('reviewer', (task) => ({
    ...task,
    draft: 'Still connected after main closes',
  }))
  await vi.waitFor(() =>
    expect(popoutSnapshot?.workspace.tasks.find((task) => task.id === 'reviewer')?.draft).toBe(
      'Still connected after main closes',
    ),
  )
  runtime.services.activity.add('tool', 'reviewer', 'Shared activity', {
    toolId: 'shared',
    status: 'completed',
  })
  await vi.waitFor(() =>
    expect(
      popout.some(
        (event) =>
          event.type === 'activity' &&
          event.events.some((item) => item.summary === 'Shared activity'),
      ),
    ).toBe(true),
  )
  expect(start).toHaveBeenCalledOnce()
})

it('keeps a real runtime WebSocket pool warm when switching to another machine and back with settledLimit set', async () => {
  const tokenA = 'machine-a-runtime-owner-token-at-least-32-characters'
  const tokenB = 'machine-b-runtime-owner-token-at-least-32-characters'
  const runtimeA = await startRuntime({ databasePath: ':memory:', ownerToken: tokenA, port: 0 })
  const runtimeB = await startRuntime({ databasePath: ':memory:', ownerToken: tokenB, port: 0 })
  cleanups.push(runtimeA.close, runtimeB.close)
  runtimeA.services.store.update((workspace) => ({
    ...workspace,
    tasks: ['alpha', 'beta'].map((id) => ({
      id,
      title: id,
      agentId: '',
      repositoryId: '',
      status: 'draft',
      createdAt: '2026-10-12',
      messages: [{ id: `${id}-m1`, role: 'assistant', text: `${id} on A` }],
      files: [],
      draft: '',
      example: false,
    })),
  }))
  runtimeB.services.store.update((workspace) => ({
    ...workspace,
    tasks: [
      {
        id: 'gamma',
        title: 'gamma',
        agentId: '',
        repositoryId: '',
        status: 'draft',
        createdAt: '2026-10-12',
        messages: [{ id: 'gamma-m1', role: 'assistant', text: 'gamma on B' }],
        files: [],
        draft: '',
        example: false,
      },
    ],
  }))

  const connA = { address: `http://127.0.0.1:${runtimeA.port}`, token: tokenA }
  const connB = { address: `http://127.0.0.1:${runtimeB.port}`, token: tokenB }
  const start = vi.fn<typeof startRuntimeSync>((...args) => startRuntimeSync(...args))
  const manager = new RuntimeConnections(start, undefined, undefined, {
    idlePoolMs: 60_000,
    initialPollDelayMs: 2500,
  })
  cleanups.push(() => manager.dispose())

  const eventsA: DesktopSyncEvent[] = []
  manager.subscribe(
    'main',
    {
      id: 'main',
      connection: connA,
      tasks: ['alpha'],
      settledLimit: 30,
      scopes: [],
      detailScopes: [],
    },
    (event) => eventsA.push(event),
  )
  await vi.waitFor(() =>
    expect(
      eventsA.some(
        (event) => event.type === 'snapshot' && event.snapshot.detailTaskIds?.includes('alpha'),
      ),
    ).toBe(true),
  )

  // Switch the window to Machine B — Machine A's live WebSocket pool must stay warm (not close).
  const eventsB: DesktopSyncEvent[] = []
  manager.subscribe(
    'main',
    {
      id: 'main',
      connection: connB,
      tasks: ['gamma'],
      settledLimit: 30,
      scopes: [],
      detailScopes: [],
    },
    (event) => eventsB.push(event),
  )
  await vi.waitFor(() =>
    expect(
      eventsB.some(
        (event) => event.type === 'snapshot' && event.snapshot.detailTaskIds?.includes('gamma'),
      ),
    ).toBe(true),
  )
  expect(start).toHaveBeenCalledTimes(2)

  // Switch back to Machine A (different thread 'beta') — must reuse the warm pool without calling start() again!
  const eventsA2: DesktopSyncEvent[] = []
  manager.subscribe(
    'main',
    {
      id: 'main',
      connection: connA,
      tasks: ['beta'],
      settledLimit: 30,
      scopes: [],
      detailScopes: [],
    },
    (event) => eventsA2.push(event),
  )
  await vi.waitFor(() =>
    expect(
      eventsA2.some(
        (event) =>
          event.type === 'snapshot' &&
          event.snapshot.workspace.tasks.find((t) => t.id === 'beta')?.messages[0]?.text ===
            'beta on A',
      ),
    ).toBe(true),
  )
  expect(start).toHaveBeenCalledTimes(2)
})
