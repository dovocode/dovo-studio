import { expect, it } from 'vite-plus/test'
import {
  runtimeProfile,
  type RuntimeSnapshot,
  type Task,
  type ThreadWaitBarrier,
} from '@dovo/protocol'
import { waitingBarriers } from './wait-barriers'

const token = 'fixture-token-at-least-32-characters-long'
const mac = runtimeProfile({ address: 'http://mac.lan:8787', token }, 'Mac')
const pc = runtimeProfile({ address: 'http://pc.lan:8787', token }, 'PC')

const barrier = (changes: Partial<ThreadWaitBarrier> = {}): ThreadWaitBarrier => ({
  id: 'barrier',
  status: 'waiting',
  mode: 'all',
  targets: [
    { taskId: 'api', desiredStates: ['done'], satisfied: true },
    { taskId: 'studio:pc-runtime:thread:web', desiredStates: ['done'], satisfied: false },
  ],
  action: { kind: 'send', taskId: 'release', prompt: 'Ship it' },
  createdAt: '2026-12-29T10:00:00Z',
  updatedAt: '2026-12-29T10:00:00Z',
  ...changes,
})

const snapshot = (tasks: Partial<Task>[], extra: Partial<RuntimeSnapshot> = {}) =>
  ({ workspace: { tasks }, ...extra }) as RuntimeSnapshot

const fleet = (barriers: ThreadWaitBarrier[], pcConnected = true) => [
  {
    profile: mac,
    connected: true,
    snapshot: snapshot([{ id: 'api', title: 'API', status: 'done' }], {
      threadBarrierSnapshotsSupported: true,
      activeBarriers: barriers,
    }),
  },
  {
    profile: pc,
    connected: pcConnected,
    snapshot: snapshot([{ id: 'web', title: 'Web app', status: 'running' }], {
      runtimeId: 'pc-runtime',
    }),
  },
]

it('shows the progress of targets on every computer', () => {
  const [waiting] = waitingBarriers(fleet([barrier()]))
  expect(waiting!.owner).toBe(mac)
  expect(waiting!.targets.map(({ title, state, runtimeId }) => [title, state, runtimeId])).toEqual([
    ['API', 'done', mac.id],
    ['Web app', 'running', pc.id],
  ])
  const [offline] = waitingBarriers(fleet([barrier()], false))
  expect(offline!.targets.map((target) => target.state)).toEqual(['done', 'offline'])
})

it('lists only barriers that wait, and only the ones that concern an open thread', () => {
  const entries = fleet([
    barrier(),
    barrier({ id: 'finished', status: 'triggered' }),
    barrier({ id: 'created-here', createdByTaskId: 'api' }),
  ])
  const ids = (taskId?: string) => waitingBarriers(entries, taskId).map((entry) => entry.barrier.id)
  expect(ids()).toEqual(['barrier', 'created-here'])
  expect(ids('api')).toEqual(['created-here'])
  expect(ids('other')).toEqual([])
})

it('stays empty for a computer that does not stream barriers', () => {
  const [entry] = fleet([barrier()])
  const older = { ...entry!, snapshot: { ...entry!.snapshot } }
  delete older.snapshot.threadBarrierSnapshotsSupported
  expect(waitingBarriers([older])).toEqual([])
})
