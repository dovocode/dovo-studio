import { decode, mutableStruct, liveTaskPropsSchema } from '@dovo/protocol'
import { Effect, Schema } from 'effect'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { activityPayload, LiveActivities, type LiveActivityOptions } from './live-activities'
import { Apns } from './apns'
import { openDatabase } from '../storage/database'
import { WorkspaceStore } from '../storage/workspace'
import { Devices } from '../auth/devices'
import { deferred } from '../testing/integration'
import { taskSchema, liveTaskProps } from '@dovo/protocol'
const cleanups: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
})
type ManagedSend = NonNullable<ConstructorParameters<typeof LiveActivities>[6]>
type RelaySend = NonNullable<NonNullable<ConstructorParameters<typeof LiveActivities>[5]>['send']>
function setup(delivery?: {
  relay?: ConstructorParameters<typeof LiveActivities>[5]
  managed?: ConstructorParameters<typeof LiveActivities>[6]
  options?: LiveActivityOptions
}) {
  const db = openDatabase(':memory:')
  const store = new WorkspaceStore(db)
  const devices = new Devices(db, 'owner-secret')
  const device = devices.add('Phone', 'phone-secret')
  const task = decode(taskSchema, {
    id: 'task',
    example: false,
    draft: '',
    title: 'Implement updates',
    repositoryId: '',
    agentId: '',
    execution: 'main',
    status: 'running',
    createdAt: '2026-09-23T00:00:00Z',
    messages: [],
    files: [],
    turns: [
      {
        id: 'turn',
        assistantId: 'reply',
        agentId: '',
        provider: 'codex',
        model: '',
        reasoning: '',
        startedAt: '2026-09-23T00:00:00Z',
        status: 'running',
      },
    ],
  })
  store.update((w) => ({
    ...w,
    tasks: [task],
  }))
  const apns = new Apns({
    keyPath: '',
    keyId: '',
    teamId: '',
    bundleId: 'com.dovo.studio',
    production: false,
  })
  const send = vi.spyOn(apns, 'send').mockResolvedValue(200)
  let input = false
  const service = new LiveActivities(
    db,
    store,
    devices,
    () => input,
    apns,
    delivery?.relay,
    delivery?.managed,
    delivery?.options,
  )
  cleanups.push(async () => {
    await service.dispose()
    db.close()
  })
  const registration = {
    activityId: 'activity',
    taskId: 'task',
    turnId: 'turn',
    pushToken: 'a'.repeat(64),
  }
  return {
    db,
    store,
    devices,
    device,
    task,
    service,
    send,
    registration,
    input: () => {
      input = true
    },
  }
}
it('sends Expo-compatible state changes and an end event, without duplicate snapshot pushes', async () => {
  const f = setup()
  f.service.register(f.device, f.registration)
  await f.service.flush()
  await f.service.flush()
  expect(f.send).toHaveBeenCalledTimes(1)
  f.input()
  await f.service.flush()
  expect(f.send.mock.calls[1]?.[1]).toMatchObject({
    aps: {
      event: 'update',
      'content-state': {
        name: 'DovoTask',
        props: expect.stringContaining('Needs input'),
      },
    },
  })
  f.store.updateTask('task', (t) => ({
    ...t,
    status: 'review',
  }))
  await f.service.flush()
  expect(f.send.mock.calls[2]?.[1]).toMatchObject({
    aps: {
      event: 'end',
      'dismissal-date': expect.any(Number),
    },
  })
  await f.service.flush()
  expect(f.send).toHaveBeenCalledTimes(3)
})
it('stops delivery after revocation and expires invalid push tokens', async () => {
  const f = setup()
  f.service.register(f.device, f.registration)
  f.devices.revoke(f.device)
  await f.service.flush()
  expect(f.send).not.toHaveBeenCalled()
  f.service.register('owner', f.registration)
  f.send.mockResolvedValue(410)
  await f.service.flush()
  await f.service.flush()
  expect(f.send).toHaveBeenCalledTimes(1)
})
it('rejects old turns and makes unregister scoped to the authenticated device', async () => {
  const f = setup()
  expect(() =>
    f.service.register(f.device, {
      ...f.registration,
      turnId: 'old',
    }),
  ).toThrow('no longer running')
  f.service.register(f.device, f.registration)
  f.service.remove('other-phone', 'activity')
  await f.service.flush()
  expect(f.send).toHaveBeenCalledOnce()
})
it('keeps a failed delivery for the next scheduled attempt and reports its status', async () => {
  const f = setup()
  f.service.register(f.device, f.registration)
  f.send.mockResolvedValue(503)
  await f.service.flush()
  await f.service.flush()
  expect(f.send).toHaveBeenCalledTimes(1)
  expect(f.service.status().error).toContain('push delivery')
  expect(f.db.prepare('SELECT count(*) as count FROM live_activities').get()).toEqual({
    count: 1,
  })
})
it('bounds push content and uses Unix seconds for stale and dismissal dates', () => {
  const f = setup()
  const props = liveTaskProps(
    {
      ...f.task,
      title: 'x'.repeat(1000),
    },
    'Mac',
    'Project',
    false,
  )
  expect(props.title).toHaveLength(100)
  const payload = activityPayload(props, false, 100_000)
  expect(payload.aps).toMatchObject({
    timestamp: 100,
    'stale-date': 400,
  })
  expect(payload.aps['content-state']).toEqual({
    name: 'DovoTask',
    props: JSON.stringify(props),
  })
})

it('pushes the current action, queue size, and other active threads while backgrounded', async () => {
  const f = setup()
  f.store.update((workspace) => ({
    ...workspace,
    tasks: [
      {
        ...f.task,
        activeRunId: 'run-1',
        activity: 'Running formatting checks',
        queue: [{ id: 'queued', role: 'user', text: 'Next', createdAt: '2026-09-23T00:00:00Z' }],
      },
      { ...f.task, id: 'second' },
      { ...f.task, id: 'archived', archived: true },
    ],
  }))
  f.service.register(f.device, { ...f.registration, runtimeId: 'phone-profile' })
  await f.service.flush()
  const pushedProps = (payload: unknown) => {
    const content = decode(
      mutableStruct({
        aps: mutableStruct({
          'content-state': mutableStruct({ props: Schema.String }),
        }),
      }),
      payload,
    )
    return decode(liveTaskPropsSchema, JSON.parse(content.aps['content-state'].props))
  }
  expect(pushedProps(f.send.mock.calls[0]?.[1])).toMatchObject({
    activity: 'Running formatting checks',
    queued: 1,
    activeThreads: 2,
    // Stop in a pushed activity needs both to reach the exact run.
    runtimeId: 'phone-profile',
    runId: 'run-1',
  })
  f.input()
  await f.service.flush()
  expect(pushedProps(f.send.mock.calls[1]?.[1])).toMatchObject({
    status: 'Needs input',
    activity: 'Waiting for your reply or approval',
  })
})
it('bounds activity details and prefers the current preparation step over stale provider activity', () => {
  const f = setup()
  expect(
    liveTaskProps({ ...f.task, activity: 'x'.repeat(500) }, 'Mac', '', false).activity,
  ).toHaveLength(140)
  expect(
    liveTaskProps({ ...f.task, activity: 'commandExecution' }, 'Mac', '', false).activity,
  ).toBe('Running a command')
  expect(liveTaskProps({ ...f.task, activity: 'Grep' }, 'Mac', '', false).activity).toBe(
    'Searching files',
  )
  const preparing = {
    ...f.task,
    runPhase: 'preparing' as const,
    activity: 'Previous action',
    preparation: { steps: ['fetch', 'worktree'], current: 'worktree', startedAt: f.task.createdAt },
  }
  expect(liveTaskProps(preparing, 'Mac', '', false).activity).toBe('Create worktree')
  expect(liveTaskProps({ ...f.task, status: 'review' }, 'Mac', '', false).activity).toBe(
    'Ready for review',
  )
})

it('refreshes unchanged background activities only after three minutes, with immediate input updates', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
  try {
    const f = setup()
    f.service.register(f.device, f.registration)
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(1)
    clock.mockReturnValue(1_060_000)
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(1)
    clock.mockReturnValue(1_180_000)
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(2)
    clock.mockReturnValue(1_181_000)
    f.input()
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(3)
    expect(f.send.mock.calls[2]?.[1]).toMatchObject({ aps: { 'stale-date': 1481 } })
  } finally {
    clock.mockRestore()
  }
})

it('coalesces progress for thirty seconds and sends the latest state, with urgent input and end delivery', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
  try {
    const f = setup()
    f.service.register(f.device, f.registration)
    await f.service.flush()
    expect(f.send.mock.calls[0]?.[2]).toEqual({ priority: 5 })
    for (let second = 3; second < 30; second += 3) {
      clock.mockReturnValue(1_000_000 + second * 1000)
      f.store.updateTask('task', (task) => ({ ...task, activity: `Step ${second}` }))
      await f.service.flush()
    }
    expect(f.send).toHaveBeenCalledOnce()
    clock.mockReturnValue(1_030_000)
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(2)
    expect(f.send.mock.calls[1]?.[1]).toMatchObject({
      aps: { 'content-state': { props: expect.stringContaining('Step 27') } },
    })
    clock.mockReturnValue(1_031_000)
    f.input()
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(3)
    expect(f.send.mock.calls[2]?.[2]).toEqual({ priority: 10 })
    f.store.updateTask('task', (task) => ({ ...task, status: 'failed' }))
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(4)
    expect(f.send.mock.calls[3]?.[2]).toEqual({ priority: 10 })
    expect(f.send.mock.calls[3]?.[1]).toMatchObject({ aps: { event: 'end' } })
  } finally {
    clock.mockRestore()
  }
})

it('updates and ends through a scoped managed grant without host Apple credentials', async () => {
  const managed = vi.fn<ManagedSend>().mockResolvedValue({ delivered: true, invalidToken: false })
  const f = setup({ managed })
  const service = new LiveActivities(f.db, f.store, f.devices, () => false, undefined, {}, managed)
  const registration = {
    ...f.registration,
    runtimeId: 'host',
    environment: 'production',
    managedToken: 'm'.repeat(43),
  }
  expect(service.register(f.device, registration).configured).toBe(true)
  expect(service.status('other-device').configured).toBe(false)
  await service.flush()
  expect(managed).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'liveactivity',
      platform: 'ios',
      runtimeId: 'host',
      activityId: 'activity',
      taskId: 'task',
      turnId: 'turn',
      environment: 'production',
      token: registration.pushToken,
      event: 'update',
      props: expect.objectContaining({ status: 'Working' }),
    }),
    registration.managedToken,
  )
  expect(f.send).not.toHaveBeenCalled()
  f.store.updateTask('task', (task) => ({ ...task, status: 'failed' }))
  await service.flush()
  expect(managed).toHaveBeenLastCalledWith(
    expect.objectContaining({ event: 'end', props: expect.objectContaining({ status: 'Failed' }) }),
    registration.managedToken,
  )
  await service.flush()
  expect(managed).toHaveBeenCalledTimes(2)
  await service.dispose()
})

it('uses the standalone relay and stops a rejected grant without falling back to direct APNs', async () => {
  const send = vi.fn<RelaySend>().mockResolvedValue({ delivered: true, invalidToken: false })
  const managed = vi.fn<ManagedSend>().mockResolvedValue({ delivered: false, invalidToken: true })
  const f = setup({ relay: { send }, managed })
  const registration = { ...f.registration, runtimeId: 'host', environment: 'sandbox' }
  f.service.register(f.device, registration)
  await f.service.flush()
  expect(send).toHaveBeenCalledOnce()
  f.service.register(f.device, { ...registration, managedToken: 'm'.repeat(43) })
  await f.service.flush()
  await f.service.flush()
  expect(managed).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledOnce()
  expect(f.send).not.toHaveBeenCalled()
})

it('preserves a rotated registration when an older in-flight delivery is rejected', async () => {
  let rejectOld = (_value: { delivered: boolean; invalidToken: boolean }) => {}
  const managed = vi
    .fn<ManagedSend>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          rejectOld = resolve
        }),
    )
    .mockResolvedValue({ delivered: true, invalidToken: false })
  const f = setup({ managed })
  const registration = {
    ...f.registration,
    runtimeId: 'host',
    environment: 'sandbox',
    managedToken: 'm'.repeat(43),
  }
  f.service.register(f.device, registration)
  const pending = f.service.flush()
  await vi.waitFor(() => expect(managed).toHaveBeenCalledOnce())
  f.service.register(f.device, { ...registration, managedToken: 'n'.repeat(43) })
  rejectOld({ delivered: false, invalidToken: true })
  await pending
  await f.service.flush()
  expect(managed).toHaveBeenCalledTimes(2)
  expect(managed.mock.calls[1]?.[1]).toBe('n'.repeat(43))
})

it('skips an unreadable registration and still delivers the next activity', async () => {
  const f = setup()
  const other = f.devices.add('Other Phone', 'other-phone-secret')
  const goodToken = 'b'.repeat(64)
  f.service.register(f.device, f.registration)
  f.service.register(other, { ...f.registration, pushToken: goodToken })
  f.db.prepare('UPDATE live_activities SET value=? WHERE device_id=?').run('{', f.device)
  await f.service.flush()
  expect(f.send.mock.calls.map(([token]) => token)).toEqual([goodToken])
  expect(f.service.status(f.device).error).toContain('push delivery')
})

it('backs off only the failed activity and retries it at its own deadline', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
  try {
    const f = setup()
    const other = f.devices.add('Other Phone', 'other-phone-secret')
    const badToken = f.registration.pushToken
    const goodToken = 'b'.repeat(64)
    f.service.register(f.device, f.registration)
    f.service.register(other, { ...f.registration, pushToken: goodToken })
    f.send.mockImplementation(async (token) => {
      if (token === badToken) throw new Error('Connection reset')
      return 200
    })
    await f.service.flush()
    expect(f.send.mock.calls.map(([token]) => token)).toEqual([badToken, goodToken])
    f.input()
    clock.mockReturnValue(1_003_000)
    await f.service.flush()
    expect(f.send.mock.calls.map(([token]) => token)).toEqual([badToken, goodToken, goodToken])
    expect(f.service.status(f.device).error).toContain('push delivery')
    f.send.mockResolvedValue(200)
    clock.mockReturnValue(1_060_000)
    await f.service.flush()
    expect(f.send.mock.calls.map(([token]) => token)).toEqual([
      badToken,
      goodToken,
      goodToken,
      badToken,
    ])
    expect(f.service.status(f.device).error).toBeNull()
  } finally {
    clock.mockRestore()
  }
})

it('counts only unexpired registrations for the device registering a new activity', () => {
  const now = 1_000_000
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    const f = setup()
    for (let i = 0; i < 8; i++)
      f.service.register(f.device, { ...f.registration, activityId: `activity-${i}` })
    f.service.register('owner', f.registration)
    expect(() => f.service.register(f.device, f.registration)).toThrow('Too many')
    clock.mockReturnValue(now + 8 * 60 * 60_000)
    expect(f.service.register(f.device, f.registration).configured).toBe(true)
    expect(
      f.db.prepare('SELECT activity_id FROM live_activities WHERE device_id=?').all(f.device),
    ).toEqual([{ activity_id: f.registration.activityId }])
    expect(
      f.db.prepare('SELECT activity_id FROM live_activities WHERE device_id=?').all('owner'),
    ).toEqual([{ activity_id: f.registration.activityId }])
  } finally {
    clock.mockRestore()
  }
})

it('disposes after the active send without starting the remaining deliveries', async () => {
  const f = setup()
  f.service.register(f.device, f.registration)
  f.service.register(f.device, { ...f.registration, activityId: 'second' })
  const send = deferred<number>()
  f.send.mockReturnValueOnce(send.promise)
  const flush = f.service.flush()
  await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce())
  const disposed = f.service.dispose()
  try {
    await Effect.runPromise(Effect.yieldNow)
    expect(f.send).toHaveBeenCalledOnce()
  } finally {
    send.resolve(200)
  }
  await Promise.all([flush, disposed])
  expect(f.send).toHaveBeenCalledOnce()
})

it('sends immediate coalesced updates on register, input change, and end while ignoring noisy progress ticks', async () => {
  const f = setup({ options: { pollIntervalMs: 60_000, coalesceMs: 20 } })
  f.service.start()

  f.service.register(f.device, f.registration)
  await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1), { timeout: 1000 })

  // Noisy activity text updates stay deferred to periodic/30s throttling.
  f.store.updateTask('task', (t) => ({ ...t, activity: 'Reading files' }))
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(f.send).toHaveBeenCalledTimes(1)

  // Input change wakes immediately and coalesces repeated triggers.
  f.input()
  f.service.notifyInputChange()
  f.service.notifyInputChange()
  await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(2), { timeout: 1000 })
  expect(f.send.mock.calls[1]?.[1]).toMatchObject({
    aps: {
      event: 'update',
      'content-state': { props: expect.stringContaining('Needs input') },
    },
  })

  // Task completion ends the Live Activity immediately.
  f.store.updateTask('task', (t) => ({ ...t, status: 'review' }))
  await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(3), { timeout: 1000 })
  expect(f.send.mock.calls[2]?.[1]).toMatchObject({ aps: { event: 'end' } })
})

it('bounds deliveries per flush pass and cleans up timers and listeners on dispose', async () => {
  const f = setup({ options: { pollIntervalMs: 60_000, coalesceMs: 30, maxDeliveriesPerFlush: 2 } })
  for (let i = 0; i < 4; i++) {
    f.service.register(f.device, { ...f.registration, activityId: `activity-${i}` })
  }
  await f.service.flush()
  expect(f.send).toHaveBeenCalledTimes(2)
  await f.service.flush()
  expect(f.send).toHaveBeenCalledTimes(4)

  const cleanup = vi.fn<() => void>()
  f.service.onDispose(cleanup)
  f.service.start()
  f.store.updateTask('task', (t) => ({ ...t, status: 'review' }))
  await f.service.dispose()
  await f.service.dispose()
  expect(cleanup).toHaveBeenCalledTimes(1)

  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(f.send).toHaveBeenCalledTimes(4)
})
