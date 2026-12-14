import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  decode,
  taskSchema,
  questionPromptSchema,
  type QuestionPrompt,
  type RelayNotification,
} from '@dovo/protocol'
import {
  PushNotifications,
  hasRelevantPushWorkspaceChange,
  notificationRelay,
  managedNotification,
  type PushNotificationOptions,
} from './push'
import { createServices } from '../services'
import { deferred } from '../testing/integration'
import { openDatabase } from '../storage/database'
import { WorkspaceStore } from '../storage/workspace'
import { Devices } from '../auth/devices'
const subagents = [
  {
    name: 'local',
    metadata: { delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'worker' } },
  },
  {
    name: 'targeted',
    metadata: { spawnParent: { runtimeId: 'parent-runtime', threadId: 'parent' } },
  },
] as const
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function setup(managed = false, options?: PushNotificationOptions) {
  let service: PushNotifications
  const db = openDatabase(':memory:'),
    store = new WorkspaceStore(db, (change) => service?.workspace?.(change)),
    devices = new Devices(db, 'owner-token')
  const device = devices.add('Phone', 'phone-token')
  const send = vi
    .fn<
      (
        value: RelayNotification,
        token?: string,
        origin?: string,
      ) => Promise<{ delivered: boolean; invalidToken: boolean }>
    >()
    .mockResolvedValue({ delivered: true, invalidToken: false })
  let input:
    | { id: string; preview: string; type?: 'question' | 'approval'; prompt?: QuestionPrompt }
    | Array<{
        id: string
        preview: string
        type?: 'question' | 'approval'
        prompt?: QuestionPrompt
      }>
    | undefined
  const indexInputs = vi.fn<ConstructorParameters<typeof PushNotifications>[3]>(
    () => () => (input ? (Array.isArray(input) ? input : [input]) : []),
  )
  service = new PushNotifications(
    db,
    store,
    devices,
    indexInputs,
    managed ? {} : { send },
    send,
    options,
  )
  cleanups.push(async () => {
    await service.dispose()
    db.close()
  })
  store.update((workspace) => ({
    ...workspace,
    tasks: [
      decode(taskSchema, {
        id: 'task',
        title: 'Ship changes',
        repositoryId: '',
        agentId: '',
        execution: 'main',
        status: 'running',
        createdAt: '',
        messages: [],
        files: [],
        draft: '',
        example: false,
      }),
    ],
  }))
  const registration = {
    runtimeId: 'phone-runtime-id',
    platform: 'ios',
    token: 'a'.repeat(64),
    environment: 'sandbox',
    ...(managed ? { managedToken: 'm'.repeat(43) } : {}),
  }
  service.register(device, registration)
  return {
    db,
    store,
    devices,
    device,
    send,
    indexInputs,
    service,
    registration,
    input: (value: typeof input) => {
      input = value
    },
  }
}
it('delivers a completion between polls with a damaged registration on another device', async () => {
  const f = setup()
  const damaged = f.devices.add('Damaged phone', 'other-token')
  f.db.prepare('INSERT INTO push_devices VALUES (?,?)').run(damaged, '{broken')
  f.store.updateTask('task', (task) => ({ ...task, status: 'draft' }))
  await f.service.flush()
  f.store.updateTask('task', (task) => ({ ...task, status: 'running' }))
  f.store.updateTask('task', (task) => ({ ...task, status: 'review' }))
  await f.service.flush()
  await f.service.flush()
  expect(f.send.mock.calls.map(([message]) => message.data.kind)).toEqual(['done'])
  expect(
    f.db.prepare('SELECT value FROM push_devices WHERE device_id=?').pluck().get(damaged),
  ).toBe('{broken')
})

it('keeps a renewed registration when an older test reports its token invalid', async () => {
  const f = setup()
  let invalid = () => {}
  f.send.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        invalid = () => resolve({ delivered: false, invalidToken: true })
      }),
  )
  const test = f.service.test(f.device)
  f.service.register(f.device, { ...f.registration, token: 'b'.repeat(64) })
  invalid()
  await expect(test).rejects.toThrow('Run the test again')
  expect(f.service.status(f.device).registered).toBe(true)
})
it('only sends direct actions to capable phones and keeps secret questions out of action data', async () => {
  const f = setup()
  await f.service.flush()
  const prompt = decode(questionPromptSchema, {
    title: 'Branch',
    questions: [
      {
        id: 'branch',
        header: 'Branch',
        question: 'Which branch?',
        options: [{ label: 'Main', value: 'main' }],
      },
    ],
  })
  f.input({ id: 'old-phone', preview: 'Which branch?', type: 'question', prompt })
  await f.service.flush()
  expect(f.send.mock.calls.at(-1)?.[0].data.question).toBeUndefined()
  f.service.register(f.device, { ...f.registration, questionActions: 1 })
  f.input({ id: 'new-phone', preview: 'Which branch?', type: 'question', prompt })
  await f.service.flush()
  expect(f.send.mock.calls.at(-1)?.[0]).toMatchObject({
    body: 'Branch\nWhich branch?\n1. Main',
    data: {
      question: JSON.stringify({
        fieldId: 'branch',
        mode: 'choice',
        choices: [{ label: 'Main', value: 'main' }],
      }),
    },
  })
  f.input({
    id: 'secret',
    preview: 'Answer in Dovo',
    type: 'question',
    prompt: { ...prompt, questions: [{ ...prompt.questions[0], secret: true }] },
  })
  await f.service.flush()
  expect(f.send.mock.calls.at(-1)?.[0].data.question).toBeUndefined()
})
it('sends task titles, previews and the phone’s runtime identity for input and completion, without replaying the baseline', async () => {
  const f = setup()
  await f.service.flush()
  expect(f.send).not.toHaveBeenCalled()
  f.input({ id: 'question', preview: 'Which worktree should be used?' })
  await f.service.flush()
  await f.service.flush()
  expect(f.send).toHaveBeenCalledTimes(1)
  expect(f.send.mock.calls[0][0]).toMatchObject({
    title: 'Ship changes · Needs your input',
    body: 'Which worktree should be used?',
    data: { runtimeId: 'phone-runtime-id', taskId: 'task', kind: 'input' },
  })
  f.input(undefined)
  f.store.updateTaskHistory('task', (task) => ({
    ...task,
    status: 'review',
    messages: [{ id: 'reply', role: 'assistant', text: 'Changes verified.', createdAt: '' }],
  }))
  await f.service.flush()
  expect(f.send).toHaveBeenCalledTimes(2)
  expect(f.send.mock.calls[1][0]).toMatchObject({
    body: 'Changes verified.',
    data: { kind: 'done' },
  })
  expect(JSON.stringify(f.store.get())).not.toContain(f.registration.token)
})
it('persists retry records across restart without replaying successful deliveries', async () => {
  const f = setup()
  await f.service.flush()
  f.send.mockRejectedValueOnce(new Error('Offline relay'))
  f.input({ id: 'question', preview: 'Needs attention' })
  await f.service.flush()
  expect(f.service.status(f.device).error).toContain('Push delivery failed')
  const reopened = new PushNotifications(
    f.db,
    f.store,
    f.devices,
    () => () => [{ id: 'question', preview: 'Needs attention' }],
    { send: f.send },
  )
  f.db.prepare('UPDATE push_outbox SET next=0').run()
  await reopened.flush()
  await reopened.flush()
  expect(f.send).toHaveBeenCalledTimes(2)
  expect(f.send.mock.calls[0][0].id).toBe(f.send.mock.calls[1][0].id)
  await reopened.dispose()
})
it.each(
  subagents.flatMap((agent) =>
    (['review', 'done'] as const).map((status) => ({ ...agent, status })),
  ),
)(
  'does not enqueue a finished push for a $name agent becoming $status',
  async ({ metadata, status }) => {
    const f = setup()
    f.store.updateTask('task', (task) => ({
      ...task,
      ...metadata,
    }))
    await f.service.flush()
    f.store.updateTask('task', (task) => ({ ...task, status }))
    await f.service.flush()
    expect(f.send).not.toHaveBeenCalled()
    expect(f.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])
  },
)
it.each(subagents)('keeps $name agent failures and input notifications', async ({ metadata }) => {
  const f = setup()
  f.store.updateTask('task', (task) => ({
    ...task,
    ...metadata,
  }))
  await f.service.flush()
  f.input({ id: 'approval', preview: 'Needs approval', type: 'approval' })
  await f.service.flush()
  f.input(undefined)
  f.store.updateTask('task', (task) => ({ ...task, status: 'failed' }))
  await f.service.flush()
  expect(f.send.mock.calls.map(([message]) => message.data.kind)).toEqual(['input', 'failed'])
})
it.each(subagents)(
  'drops an already queued $name completion after restarting notification delivery',
  async ({ metadata }) => {
    const f = setup()
    await f.service.flush()
    f.send.mockRejectedValueOnce(new Error('Relay offline'))
    f.store.updateTask('task', (task) => ({ ...task, status: 'review' }))
    await f.service.flush()
    expect(f.send).toHaveBeenCalledOnce()
    expect(f.db.prepare('SELECT id FROM push_outbox').all()).toHaveLength(1)
    // Model an outbox entry produced by a runtime before delegated completions were suppressed.
    f.store.updateTask('task', (task) => ({
      ...task,
      ...metadata,
    }))
    const reopened = new PushNotifications(f.db, f.store, f.devices, () => () => [], {
      send: f.send,
    })
    try {
      f.db.prepare('UPDATE push_outbox SET next=0').run()
      await reopened.flush()
      expect(f.send).toHaveBeenCalledOnce()
      expect(f.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])
    } finally {
      await reopened.dispose()
    }
  },
)
it('stops delivery after device revocation and removes invalid tokens', async () => {
  const f = setup()
  await f.service.flush()
  f.devices.revoke(f.device)
  f.input({ id: 'question', preview: 'No push to a revoked device' })
  await f.service.flush()
  expect(f.send).not.toHaveBeenCalled()
  expect(f.service.status(f.device).registered).toBe(false)
  const next = f.devices.add('New phone', 'new-phone-token')
  f.service.register(next, f.registration)
  f.send.mockResolvedValue({ delivered: false, invalidToken: true })
  f.input({ id: 'second-question', preview: 'Token expired' })
  await f.service.flush()
  expect(f.service.status(next).registered).toBe(false)
})
it('does not delete a newly rotated registration when an old in-flight token is rejected', async () => {
  const f = setup()
  await f.service.flush()
  let finish: (value: { delivered: boolean; invalidToken: boolean }) => void = () => {
    throw new Error('No delivery started')
  }
  f.send.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  f.input({ id: 'question', preview: 'Rotate token' })
  const pending = f.service.flush()
  f.service.register(f.device, { ...f.registration, token: 'b'.repeat(64) })
  finish({ delivered: false, invalidToken: true })
  await pending
  expect(f.service.status(f.device).registered).toBe(true)
})
it('keeps missing or invalid relay configuration isolated and preserves LAN HTTP support', async () => {
  expect(notificationRelay({})).toEqual({})
  expect(
    notificationRelay({
      DOVO_NOTIFICATION_RELAY_URL: 'invalid',
      DOVO_NOTIFICATION_RELAY_TOKEN: 'a'.repeat(32),
    }).error,
  ).toBeDefined()
  expect(
    notificationRelay({
      DOVO_NOTIFICATION_RELAY_URL: 'http://relay.lan:8080',
      DOVO_NOTIFICATION_RELAY_TOKEN: 'a'.repeat(32),
    }).send,
  ).toBeTypeOf('function')
})

it('does not deliver an input preview after the question was answered during a relay outage', async () => {
  const f = setup()
  await f.service.flush()
  f.send.mockRejectedValueOnce(new Error('Offline relay'))
  f.input({ id: 'question', preview: 'Old question' })
  await f.service.flush()
  f.input(undefined)
  const reopened = new PushNotifications(f.db, f.store, f.devices, () => () => [], {
    send: f.send,
  })
  f.db.prepare('UPDATE push_outbox SET next=0').run()
  await reopened.flush()
  expect(f.send).toHaveBeenCalledTimes(1)
  expect(f.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])
  await reopened.dispose()
})

it('notifies each concurrent request with its exact identity and drops replaced requests on retry', async () => {
  const f = setup()
  await f.service.flush()
  f.input([
    { id: 'first', preview: 'First', type: 'question' },
    { id: 'second', preview: 'Second', type: 'question' },
  ])
  await f.service.flush()
  expect(f.send.mock.calls.map(([message]) => message.data.inputId)).toEqual(['first', 'second'])
  expect(f.send.mock.calls[1][0].data.inputType).toBe('question')
  f.send.mockRejectedValueOnce(new Error('Offline relay'))
  f.input([
    { id: 'second', preview: 'Second', type: 'question' },
    { id: 'old', preview: 'Old', type: 'question' },
  ])
  await f.service.flush()
  f.input([
    { id: 'second', preview: 'Second', type: 'question' },
    { id: 'new', preview: 'New', type: 'question' },
  ])
  const reopened = new PushNotifications(
    f.db,
    f.store,
    f.devices,
    () => () => [
      { id: 'second', preview: 'Second', type: 'question' },
      { id: 'new', preview: 'New', type: 'question' },
    ],
    { send: f.send },
  )
  f.db.prepare('UPDATE push_outbox SET next=0').run()
  await reopened.flush()
  expect(f.send.mock.calls.map(([message]) => message.data.inputId)).toEqual([
    'first',
    'second',
    'old',
    'new',
  ])
  expect(f.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])
  await reopened.dispose()
})

it('delivers questions already pending on the first capture without replaying them later', async () => {
  const f = setup()
  f.input({ id: 'first-question', preview: 'Choose', type: 'question' })
  await f.service.flush()
  await f.service.flush()
  expect(f.send).toHaveBeenCalledOnce()
  expect(f.send.mock.calls[0][0].data).toMatchObject({
    inputId: 'first-question',
    inputType: 'question',
  })
})

it('keeps title, project and preview Unicode intact when an emoji crosses the limit', async () => {
  const f = setup()
  f.store.update((workspace) => ({
    ...workspace,
    repositories: [
      { id: 'repo', name: `${'z'.repeat(199)}🚀`, path: '/tmp/project', branch: 'main' },
    ],
  }))
  f.store.updateTask('task', (task) => ({
    ...task,
    repositoryId: 'repo',
    title: `${'x'.repeat(159)}🚀`,
  }))
  f.input({ id: 'emoji', type: 'question', preview: `${'y'.repeat(349)}🚀` })
  await f.service.flush()
  expect(f.send).toHaveBeenCalledOnce()
  expect(f.send.mock.calls[0]?.[0]).toMatchObject({
    title: 'x'.repeat(159),
    body: 'y'.repeat(349),
    data: { project: 'z'.repeat(199) },
  })
})

it('discards notifications for archived threads and completion notifications superseded by another run', async () => {
  const f = setup()
  await f.service.flush()
  f.send.mockRejectedValueOnce(new Error('Relay offline'))
  f.input({ id: 'question', preview: 'Needs input' })
  await f.service.flush()
  f.store.updateTask('task', (task) => ({ ...task, archived: true }))
  const reopened = new PushNotifications(
    f.db,
    f.store,
    f.devices,
    () => () => [{ id: 'question', preview: 'Needs input' }],
    { send: f.send },
  )
  f.db.prepare('UPDATE push_outbox SET next=0').run()
  await reopened.flush()
  expect(f.send).toHaveBeenCalledOnce()
  expect(f.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])
  await reopened.dispose()
  f.store.updateTask('task', (task) => ({ ...task, archived: false, status: 'review' }))
  f.input(undefined)
  const completion = new PushNotifications(f.db, f.store, f.devices, () => () => [], {
    send: f.send,
  })
  f.send.mockRejectedValueOnce(new Error('Relay offline'))
  await completion.flush()
  f.store.updateTask('task', (task) => ({ ...task, status: 'running' }))
  const latest = new PushNotifications(f.db, f.store, f.devices, () => () => [], { send: f.send })
  f.db.prepare('UPDATE push_outbox SET next=0').run()
  await latest.flush()
  expect(f.send).toHaveBeenCalledTimes(2)
  expect(f.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])
  await latest.dispose()
  await completion.dispose()
})

it.each(['release', 'restart', 'failure'])(
  'keeps input immediate and releases deferred race alerts on %s',
  async (mode) => {
    const f = setup()
    const finish = f.service.deferRaceCompletions('race')
    f.store.updateTaskHistory('task', (task) => ({
      ...task,
      raceId: 'race',
      turns: [
        {
          id: 'first',
          assistantId: 'reply',
          agentId: '',
          provider: 'codex',
          model: '',
          status: 'running',
          startedAt: '',
        },
      ],
    }))
    f.input({ id: 'approval', preview: 'Check the change' })
    await f.service.flush()
    const kinds = () => f.send.mock.calls.map(([message]) => message.data.kind)
    expect(kinds()).toEqual(['input'])
    f.input(undefined)
    f.store.updateTask('task', (task) => ({
      ...task,
      status: mode === 'failure' ? 'failed' : 'review',
    }))
    await f.service.flush()
    expect(kinds()).toEqual(mode === 'failure' ? ['input', 'failed'] : ['input'])
    if (mode === 'failure') return
    if (mode === 'restart') {
      await f.service.dispose()
      const reopened = new PushNotifications(f.db, f.store, f.devices, () => () => [], {
        send: f.send,
      })
      await reopened.flush()
      await reopened.dispose()
    } else {
      finish()
      await f.service.flush()
      await f.service.flush()
    }
    expect(kinds()).toEqual(['input', 'done'])
  },
)

it('discards an old-turn input even if its question has not been cleared yet', async () => {
  const f = setup()
  const turn = {
    id: 'old',
    assistantId: 'reply',
    agentId: '',
    provider: 'codex' as const,
    model: '',
    status: 'running' as const,
    startedAt: '',
  }
  f.store.updateTaskHistory('task', (task) => ({ ...task, turns: [turn] }))
  await f.service.flush()
  f.send.mockRejectedValueOnce(new Error('Relay offline'))
  f.input({ id: 'old-question', preview: 'Old run' })
  await f.service.flush()
  expect(f.send.mock.calls[0][0].data.turnId).toBe('old')
  f.store.updateTaskHistory('task', (task) => ({ ...task, turns: [turn, { ...turn, id: 'new' }] }))
  const reopened = new PushNotifications(
    f.db,
    f.store,
    f.devices,
    () => () => [{ id: 'old-question', preview: 'Old run' }],
    { send: f.send },
  )
  f.db.prepare('UPDATE push_outbox SET next=0').run()
  await reopened.flush()
  expect(f.send).toHaveBeenCalledOnce()
  expect(f.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])
  await reopened.dispose()
})

it('delivers managed pushes without runtime relay configuration and keeps scoped credentials out of messages', async () => {
  const f = setup(true)
  await f.service.flush()
  expect(f.service.status(f.device)).toMatchObject({ configured: true, registered: true })
  f.input({ id: 'question', preview: 'Choose a branch' })
  await f.service.flush()
  expect(f.send).toHaveBeenCalledOnce()
  expect(f.send.mock.calls[0][1]).toBe('m'.repeat(43))
  expect(f.send.mock.calls[0][0]).not.toHaveProperty('managedToken')
  expect(JSON.stringify(f.store.get())).not.toContain('m'.repeat(43))
})
it('routes managed push grants only to their selected Connect origin', async () => {
  const f = setup(true)
  const origin = 'https://connect.example.com'
  f.service.register(f.device, { ...f.registration, managedOrigin: origin })
  await f.service.flush()
  f.input({ id: 'question', preview: 'Choose a branch' })
  await f.service.flush()
  expect(f.send).toHaveBeenCalledWith(expect.anything(), 'm'.repeat(43), origin)
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ delivered: true, invalidToken: false }))
  vi.stubGlobal('fetch', send)
  await managedNotification(f.send.mock.calls[0][0], 'm'.repeat(43), origin)
  expect(send).toHaveBeenCalledWith(
    origin + '/v1/push/send',
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer ' + 'm'.repeat(43) }),
      redirect: 'error',
    }),
  )
})
it('preserves pending messages across managed credential renewal and does not remove renewed grants on stale failures', async () => {
  const f = setup(true)
  await f.service.flush()
  let finish: (value: { delivered: boolean; invalidToken: boolean }) => void = () => {
    throw new Error('No pending delivery')
  }
  f.send.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  f.input({ id: 'question', preview: 'Needs attention' })
  const pending = f.service.flush()
  f.service.register(f.device, { ...f.registration, managedToken: 'n'.repeat(43) })
  expect(f.db.prepare('SELECT id FROM push_outbox').all()).toHaveLength(1)
  finish({ delivered: false, invalidToken: true })
  await pending
  expect(f.service.status(f.device).registered).toBe(true)
  f.input({ id: 'second-question', preview: 'Still subscribed' })
  await f.service.flush()
  expect(f.send.mock.calls.at(-1)?.[1]).toBe('n'.repeat(43))
})

it('keeps progress, cancellations and PR check results out of notification banners', async () => {
  const f = setup()
  f.service.register(f.device, f.registration)
  await f.service.flush()
  f.store.updateTask('task', (task) => ({
    ...task,
    activity: 'Editing files',
    pullStatus: {
      number: 1,
      url: 'https://github.com/example/repo/pull/1',
      state: 'open',
      checks: 'pending',
      checkedAt: '',
    },
  }))
  await f.service.flush()
  for (const checks of ['passed', 'pending', 'failed'] as const) {
    f.store.updateTask('task', (task) => ({
      ...task,
      pullStatus: task.pullStatus ? { ...task.pullStatus, checks } : undefined,
    }))
    await f.service.flush()
  }
  f.store.updateTaskHistory('task', (task) => ({
    ...task,
    status: 'cancelled',
    turns: [
      {
        id: 'turn',
        assistantId: 'reply',
        agentId: '',
        provider: 'codex',
        model: '',
        status: 'cancelled',
        startedAt: '',
      },
    ],
  }))
  await f.service.flush()
  expect(f.send).not.toHaveBeenCalled()
})

it.each([
  { status: 'failed', kinds: ['failed'] },
  { status: 'review', kinds: ['done'] },
  { status: 'done', kinds: ['done'] },
  { status: 'cancelled', kinds: [] },
  { status: 'draft', kinds: [] },
] as const)(
  'notifies only actual completion or failure when a running task becomes $status',
  async ({ status, kinds }) => {
    const f = setup()
    await f.service.flush()
    f.store.updateTask('task', (task) => ({ ...task, status }))
    await f.service.flush()
    await f.service.flush()
    expect(f.send.mock.calls.map(([message]) => message.data.kind)).toEqual(kinds)
  },
)

it('sends a test only to the requested registered device through its configured transport', async () => {
  for (const managed of [false, true]) {
    const f = setup(managed)
    await expect(f.service.test('unregistered')).rejects.toThrow('Enable notifications')
    await expect(f.service.test(f.device)).resolves.toEqual({ ok: true })
    expect(f.send).toHaveBeenCalledWith(
      expect.objectContaining({
        token: f.registration.token,
        title: 'Dovo test notification',
        data: {
          runtimeId: f.registration.runtimeId,
          taskId: 'dovo-notification-test',
          kind: 'done',
        },
      }),
      ...(managed ? ['m'.repeat(43), undefined] : []),
    )
  }
})
it('reports rejected tests and clears expired registrations', async () => {
  const f = setup()
  f.send.mockResolvedValueOnce({ delivered: false, invalidToken: false })
  await expect(f.service.test(f.device)).rejects.toThrow('did not accept')
  expect(f.service.status(f.device).registered).toBe(true)
  f.send.mockResolvedValueOnce({ delivered: false, invalidToken: true })
  await expect(f.service.test(f.device)).rejects.toThrow('push token expired')
  expect(f.service.status(f.device).registered).toBe(false)
})

it('isolates an unreadable push registration without deleting it or preventing startup', () => {
  const f = setup(true)
  f.db.prepare('UPDATE push_devices SET value=? WHERE device_id=?').run('not-json', f.device)
  expect(() => f.service.start()).not.toThrow()
  expect(f.service.status(f.device)).toMatchObject({
    registered: false,
    error: expect.stringContaining('preserved'),
  })
  expect(
    f.db.prepare('SELECT value FROM push_devices WHERE device_id=?').pluck().get(f.device),
  ).toBe('not-json')
})
it('backs off a failing device without delaying another device', async () => {
  const f = setup()
  const healthy = f.devices.add('Tablet', 'tablet-token')
  f.service.register(healthy, { ...f.registration, token: 'b'.repeat(64) })
  await f.service.flush()
  const sent: string[] = []
  f.send.mockImplementation(async (message) => {
    sent.push(message.token)
    if (message.token === f.registration.token) throw new Error('Phone provider unavailable')
    return { delivered: true, invalidToken: false }
  })
  f.input([
    { id: 'first', preview: 'First question' },
    { id: 'second', preview: 'Second question' },
  ])
  await f.service.flush()
  await f.service.flush()
  // One attempt for the failing phone, then both messages wait. The tablet receives both.
  expect(sent.filter((token) => token === f.registration.token)).toHaveLength(1)
  expect(sent.filter((token) => token === 'b'.repeat(64))).toHaveLength(2)
  expect(
    f.db.prepare('SELECT device_id AS deviceId, attempt FROM push_outbox ORDER BY attempt').all(),
  ).toEqual([
    { deviceId: f.device, attempt: 0 },
    { deviceId: f.device, attempt: 1 },
  ])
  expect(f.service.status(f.device).error).toContain('Push delivery failed')

  // A new message for the tablet is still delivered while the phone waits.
  f.input([
    { id: 'first', preview: 'First question' },
    { id: 'second', preview: 'Second question' },
    { id: 'third', preview: 'Third question' },
  ])
  await f.service.flush()
  expect(sent.filter((token) => token === 'b'.repeat(64))).toHaveLength(3)
  expect(sent.filter((token) => token === f.registration.token)).toHaveLength(1)
  expect(f.service.status(f.device).error).toContain('Push delivery failed')
  expect(f.service.status(healthy).error).toBeNull()

  // When the retry time arrives, the phone receives its messages again.
  f.send.mockResolvedValue({ delivered: true, invalidToken: false })
  f.db.prepare('UPDATE push_outbox SET next=0').run()
  await f.service.flush()
  expect(f.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])
  expect(f.service.status(f.device).error).toBeNull()
})

it.each(['{broken', '{"data":{}}'])(
  'isolates a malformed queued notification without blocking valid notifications',
  async (broken) => {
    const f = setup()
    const healthy = f.devices.add('Tablet', 'tablet-token')
    f.service.register(healthy, { ...f.registration, token: 'b'.repeat(64) })
    f.db
      .prepare('INSERT INTO push_outbox VALUES (?,?,?,?,0,0)')
      .run('unreadable', f.device, broken, Date.now() + 60_000)
    f.input({ id: 'permission', preview: 'Review this action' })

    await f.service.flush()
    expect(f.send.mock.calls.map(([notification]) => notification.token).sort()).toEqual([
      f.registration.token,
      'b'.repeat(64),
    ])
    expect(f.service.status(f.device).error).toContain('queued notification is unreadable')
    expect(f.service.status(healthy).error).toBeNull()
    expect(f.db.prepare('SELECT id, value FROM push_outbox').all()).toEqual([
      { id: 'unreadable', value: broken },
    ])
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(2)
  },
)

it('rebuilds an unreadable notification state from durable task events', async () => {
  const f = setup()
  await f.service.flush()
  f.db.prepare('UPDATE push_states SET value=? WHERE task_id=?').run('not-json', 'task')
  f.store.updateTask('task', (task) => ({ ...task, status: 'review' }))
  await f.service.flush()
  expect(f.send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ data: expect.objectContaining({ taskId: 'task', kind: 'done' }) }),
  )
  await f.service.flush()
  expect(f.send).toHaveBeenCalledOnce()
})

it('sends the latest assistant preview to two phones without retaining the conversation', async () => {
  const f = setup()
  const second = f.devices.add('Second phone', 'second-token')
  f.store.updateTaskHistory('task', (task) => ({
    ...task,
    messages: [
      { id: 'first', role: 'assistant', text: 'Earlier assistant reply' },
      { id: 'background', role: 'assistant', text: 'Latest background reply' },
      { id: 'follow-up', role: 'user', text: 'A more recent user message' },
    ],
  }))
  f.service.register(second, { ...f.registration, token: 'b'.repeat(64) })
  await f.service.flush()
  f.store.updateTask('task', (task) => ({ ...task, status: 'review' }))
  const store = new WorkspaceStore(f.db)
  const service = new PushNotifications(f.db, store, f.devices, () => () => [], { send: f.send })
  try {
    expect(store.retainedHistories().tasks).toEqual([])
    await service.flush()
    const messages = f.send.mock.calls.map(([message]) => message)
    expect(messages.map(({ data, body }) => ({ kind: data.kind, body }))).toEqual([
      { kind: 'done', body: 'Latest background reply' },
      { kind: 'done', body: 'Latest background reply' },
    ])
    expect(new Set(messages.map(({ token }) => token)).size).toBe(2)
    expect(store.retainedHistories().tasks).toEqual([])
  } finally {
    await service.dispose()
  }
})

it('delivers to a healthy phone while another phone waits, in each phone’s own order', async () => {
  const f = setup()
  const second = f.devices.add('Healthy phone', 'healthy-phone-token')
  f.service.register(second, { ...f.registration, token: 'b'.repeat(64) })
  await f.service.flush()
  const held = deferred<void>()
  const firstStarted = deferred<void>()
  const delivered = { slow: [] as string[], healthy: [] as string[] }
  f.send.mockImplementation(async (message) => {
    if (message.token === f.registration.token) {
      firstStarted.resolve()
      await held.promise
      delivered.slow.push(message.data.inputId!)
    } else delivered.healthy.push(message.data.inputId!)
    return { delivered: true, invalidToken: false }
  })
  f.input([
    { id: 'first', preview: 'First question' },
    { id: 'second', preview: 'Second question' },
  ])
  const flush = f.service.flush()
  try {
    await firstStarted.promise
    await vi.waitFor(() => expect(delivered.healthy).toEqual(['first', 'second']))
    expect(delivered.slow).toEqual([])
    expect(
      f.send.mock.calls.filter(([message]) => message.token === f.registration.token),
    ).toHaveLength(1)
    expect(f.service.flush()).toBe(flush)
  } finally {
    held.resolve()
    await flush
  }
  expect(delivered.slow).toEqual(['first', 'second'])
  await f.service.flush()
  expect(f.send).toHaveBeenCalledTimes(4)
})

it('captures relevant workspace and input changes immediately with coalescing while ignoring noisy updates', async () => {
  const f = setup(false, { pollIntervalMs: 60_000, coalesceMs: 20 })
  f.store.update((workspace) => ({
    ...workspace,
    tasks: [
      ...workspace.tasks,
      decode(taskSchema, {
        id: 'second',
        title: 'Second task',
        repositoryId: '',
        agentId: '',
        execution: 'main',
        status: 'running',
        createdAt: '',
        messages: [],
        files: [],
        draft: '',
        example: false,
      }),
    ],
  }))
  f.service.start()
  await vi.waitFor(() => expect(f.indexInputs).toHaveBeenCalledTimes(1))

  // Noisy workspace updates must not trigger an immediate capture.
  f.store.updateTask('task', (task) => ({ ...task, activity: 'Editing files', draft: 'typing...' }))
  f.store.updateTask('task', (task) => ({
    ...task,
    pullStatus: {
      number: 7,
      url: 'https://github.com/example/repo/pull/7',
      state: 'open',
      checks: 'passed',
      checkedAt: '',
    },
  }))
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(f.indexInputs).toHaveBeenCalledTimes(1)
  expect(f.send).not.toHaveBeenCalled()

  // A burst of relevant workspace + input changes coalesces into one immediate capture pass.
  f.store.updateTask('task', (task) => ({ ...task, status: 'review' }))
  f.store.updateTask('second', (task) => ({ ...task, status: 'failed' }))
  f.service.notifyInputChange()
  f.service.notifyInputChange()

  await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(2))
  // Baseline capture + one single coalesced capture pass for all four triggers.
  expect(f.indexInputs).toHaveBeenCalledTimes(2)
  expect(f.send.mock.calls.map(([m]) => `${m.data.taskId}:${m.data.kind}`)).toEqual([
    'task:done',
    'second:failed',
  ])
})

it('captures remote delegated human inputs immediately while ignoring revision-only watch updates', () => {
  const f = setup()
  const base = f.store.get()
  f.store.updateTask('task', (task) => ({
    ...task,
    threadWatches: [
      {
        runtimeId: 'remote-rt',
        threadId: 'child-1',
        computerName: 'Remote Mac',
        relation: 'spawned',
        delegated: true,
        status: 'watching',
        offline: false,
        snapshot: {
          runtimeId: 'remote-rt',
          title: 'Remote worker',
          phase: 'running',
          revision: 'rev-1',
          attention: [],
          watches: { pipelines: 0, pullRequests: 0, failures: 0 },
          humanInputs: [],
        },
      },
    ],
  }))
  const revisionOnly = f.store.get()
  expect(hasRelevantPushWorkspaceChange(base, revisionOnly)).toBe(false)

  f.store.updateTask('task', (task) => ({
    ...task,
    threadWatches: [
      {
        ...task.threadWatches![0]!,
        snapshot: {
          ...task.threadWatches![0]!.snapshot!,
          revision: 'rev-2',
          humanInputs: [
            {
              id: 'remote-q1',
              kind: 'question',
              title: 'Pick target',
              runtimeId: 'remote-rt',
              taskId: 'child-1',
              threadTitle: 'Remote worker',
            },
          ],
        },
      },
    ],
  }))
  const withInput = f.store.get()
  expect(hasRelevantPushWorkspaceChange(revisionOnly, withInput)).toBe(true)
})

it('coalesces relevant changes arriving during an in-flight delivery into one follow-up pass', async () => {
  const f = setup(false, { pollIntervalMs: 60_000, coalesceMs: 15 })
  f.service.start()
  await vi.waitFor(() => expect(f.indexInputs).toHaveBeenCalledTimes(1))

  const firstStarted = deferred<void>()
  const releaseFirst = deferred<void>()
  let call = 0
  f.send.mockImplementation(async () => {
    call++
    if (call === 1) {
      firstStarted.resolve()
      await releaseFirst.promise
    }
    return { delivered: true, invalidToken: false }
  })

  f.input({ id: 'first', preview: 'First', type: 'question' })
  f.service.notifyInputChange()
  await firstStarted.promise

  // Trigger multiple changes while the first delivery is blocked.
  f.input([
    { id: 'first', preview: 'First', type: 'question' },
    { id: 'second', preview: 'Second', type: 'question' },
    { id: 'third', preview: 'Third', type: 'question' },
  ])
  f.service.notifyInputChange()
  f.service.notifyInputChange()
  await new Promise((resolve) => setTimeout(resolve, 35))

  releaseFirst.resolve()
  await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(3))
  expect(f.send.mock.calls.map(([m]) => m.data.inputId)).toEqual(['first', 'second', 'third'])
})

it('keeps periodic reconciliation fallback for unnotified state changes', async () => {
  const f = setup(false, { pollIntervalMs: 80, coalesceMs: 20 })
  f.service.start()
  await vi.waitFor(() => expect(f.indexInputs).toHaveBeenCalledTimes(1))

  // Change input without calling notifyInputChange(); periodic reconciliation must catch it.
  f.input({ id: 'polled', preview: 'Caught by periodic fallback', type: 'question' })
  await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce(), { timeout: 1500 })
  expect(f.send.mock.calls[0]?.[0].data.inputId).toBe('polled')
})

it('processes a batch from 2,000 stale entries with a median below 50 ms without sending them', async () => {
  const f = setup()
  const insert = f.db.prepare('INSERT INTO push_outbox VALUES (?,?,?,?,0,0)')
  const expires = Date.now() + 300000
  f.db.transaction(() => {
    for (let i = 0; i < 2000; i++) {
      const id = String(i).padStart(64, '0')
      const message = {
        ...f.registration,
        id,
        title: 'Example',
        body: 'Fixture',
        data: { runtimeId: f.registration.runtimeId, taskId: 'removed-' + i, kind: 'input' },
      }
      insert.run(id, f.device, JSON.stringify(message), expires)
    }
  })()
  const samples = []
  for (let pass = 1; pass <= 7; pass++) {
    const start = performance.now()
    await f.service.flush()
    samples.push(performance.now() - start)
    expect(f.db.prepare('SELECT count(*) FROM push_outbox').pluck().get()).toBe(2000 - 20 * pass)
  }
  expect(f.send).not.toHaveBeenCalled()
  expect(samples.sort((a, b) => a - b)[3]).toBeLessThan(50)
})

it('preserves a burst of 80 pending notifications across bounded delivery batches until delivered or expired', async () => {
  const f = setup()
  await f.service.flush()

  // 80 concurrent inputs exceed the default 20-item delivery batch; none are pruned or dropped.
  f.input(
    Array.from({ length: 80 }, (_, i) => ({
      id: `burst-${i}`,
      preview: `Question ${i}`,
      type: 'question' as const,
    })),
  )

  for (let pass = 1; pass <= 4; pass++) {
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(pass * 20)
    expect(f.db.prepare('SELECT id FROM push_outbox').all()).toHaveLength(80 - pass * 20)
  }

  expect(new Set(f.send.mock.calls.map(([m]) => m.data.inputId)).size).toBe(80)
  expect(f.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])

  // During a relay outage, all 80 pending items stay in push_outbox until normal expiration.
  const outage = setup()
  await outage.service.flush()
  outage.send.mockRejectedValue(new Error('Relay offline'))
  outage.input(
    Array.from({ length: 80 }, (_, i) => ({
      id: `outage-${i}`,
      preview: `Outage ${i}`,
      type: 'question' as const,
    })),
  )
  await outage.service.flush()
  expect(outage.send).toHaveBeenCalledTimes(1)
  expect(outage.db.prepare('SELECT id FROM push_outbox').all()).toHaveLength(80)

  // Normal expiration still removes expired outbox rows.
  outage.db.prepare('UPDATE push_outbox SET expires=1').run()
  await outage.service.flush()
  expect(outage.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])
})

it('suppresses pushes for an actively focused desktop viewer reversibly, including queued retries, without muting mobile or other threads', async () => {
  const f = setup()
  f.store.update((workspace) => ({
    ...workspace,
    tasks: [
      ...workspace.tasks,
      decode(taskSchema, {
        id: 'other',
        title: 'Other task',
        repositoryId: '',
        agentId: '',
        execution: 'main',
        status: 'running',
        createdAt: '',
        messages: [],
        files: [],
        draft: '',
        example: false,
      }),
    ],
  }))
  await f.service.flush()

  let mute = true
  f.service.setMuteWhenDesktopFocused(() => mute)
  f.service.setViewerPresence({
    clientId: 'desktop-1',
    taskId: 'task',
    focused: true,
    surface: 'desktop',
    ttlMs: 30_000,
  })

  // Completion on focused 'task' is suppressed; completion on unfocused 'other' still delivers.
  f.store.updateTask('task', (task) => ({ ...task, status: 'review' }))
  f.store.updateTask('other', (task) => ({ ...task, status: 'review' }))
  await f.service.flush()
  expect(f.send.mock.calls.map(([m]) => `${m.data.taskId}:${m.data.kind}`)).toEqual(['other:done'])

  // Releasing focus does not retroactively replay the already-seen completion.
  f.service.setViewerPresence({ clientId: 'desktop-1', taskId: null, focused: false })
  await f.service.flush()
  expect(f.send).toHaveBeenCalledTimes(1)

  // Queued retry is dropped if desktop focuses the thread before retry delivers.
  f.send.mockRejectedValueOnce(new Error('Relay offline'))
  f.input({ id: 'retry-q', preview: 'Retry question', type: 'question' })
  await f.service.flush()
  // Only 'task' and 'other' had queued pushes; focus 'task' before retry.
  f.service.setViewerPresence({
    clientId: 'desktop-1',
    taskId: 'task',
    focused: true,
    surface: 'desktop',
  })
  f.db.prepare('UPDATE push_outbox SET next=0').run()
  await f.service.flush()
  expect(f.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])
  expect(
    f.send.mock.calls.filter(([m]) => m.data.taskId === 'task' && m.data.inputId === 'retry-q'),
  ).toHaveLength(1)

  // Reversible preference: disabling mute allows delivery while desktop remains focused.
  mute = false
  f.input({ id: 'unmuted-q', preview: 'Unmuted', type: 'question' })
  await f.service.flush()
  expect(
    f.send.mock.calls.some(([m]) => m.data.taskId === 'task' && m.data.inputId === 'unmuted-q'),
  ).toBe(true)

  // Mobile viewer presence never suppresses pushes even when mute is enabled.
  mute = true
  f.service.setViewerPresence({ clientId: 'desktop-1', taskId: null, focused: false })
  f.service.setViewerPresence({
    clientId: 'phone-1',
    taskId: 'task',
    focused: true,
    surface: 'mobile',
  })
  expect(f.service.isSuppressedByActiveViewer('task')).toBe(false)

  // Expired lease does not suppress.
  f.service.setViewerPresence({
    clientId: 'desktop-old',
    taskId: 'task',
    focused: true,
    surface: 'desktop',
    ttlMs: 5_000,
    nowMs: 1_000,
  })
  expect(f.service.isSuppressedByActiveViewer('task', 10_000)).toBe(false)
})

it('suppresses routine done pushes during quiet hours at capture and retry while still delivering failures', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-13T21:00:00Z'))
  try {
    const f = setup()
    f.store.update((workspace) => ({
      ...workspace,
      automations: [
        {
          id: 'flow-1',
          name: 'Nightly',
          enabled: true,
          createdAt: '2026-11-13T00:00:00Z',
          updatedAt: '2026-11-13T00:00:00Z',
          nodes: [],
          edges: [],
          policy: { quietHours: { start: '22:00', end: '07:00', timezone: 'UTC' } },
        },
      ],
    }))
    f.store.updateTask('task', (task) => ({ ...task, origin: 'flow-1', status: 'running' }))
    await f.service.flush()

    // Queued outside quiet hours, fails once, then quiet hours begin before retry -> dropped.
    f.send.mockRejectedValueOnce(new Error('Relay offline'))
    f.store.updateTask('task', (task) => ({ ...task, status: 'review' }))
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(1)
    expect(f.db.prepare('SELECT id FROM push_outbox').all()).toHaveLength(1)

    clock.mockReturnValue(Date.parse('2026-11-13T22:30:00Z'))
    f.db.prepare('UPDATE push_outbox SET next=0').run()
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(1)
    expect(f.db.prepare('SELECT id FROM push_outbox').all()).toEqual([])

    // During quiet hours, done is suppressed at capture, while failure still delivers.
    f.store.updateTask('task', (task) => ({ ...task, status: 'running' }))
    await f.service.flush()
    f.store.updateTask('task', (task) => ({ ...task, status: 'done' }))
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(1)

    f.store.updateTask('task', (task) => ({ ...task, status: 'running' }))
    await f.service.flush()
    f.store.updateTask('task', (task) => ({ ...task, status: 'failed' }))
    await f.service.flush()
    expect(f.send).toHaveBeenCalledTimes(2)
    expect(f.send.mock.calls[1]?.[0].data.kind).toBe('failed')
  } finally {
    clock.mockRestore()
  }
})

it('cleans up coalesced timers and listeners on dispose without post-dispose deliveries or errors', async () => {
  const f = setup(false, { pollIntervalMs: 60_000, coalesceMs: 30 })
  f.service.start()
  await vi.waitFor(() => expect(f.indexInputs).toHaveBeenCalledTimes(1))

  const externalCleanup = vi.fn<() => void>()
  f.service.onDispose(externalCleanup)

  f.input({ id: 'after-dispose', preview: 'Should not send', type: 'question' })
  f.service.notifyInputChange()
  f.store.updateTask('task', (task) => ({ ...task, status: 'review' }))
  await f.service.dispose()
  await f.service.dispose()
  expect(externalCleanup).toHaveBeenCalledTimes(1)

  // Post-dispose mutations and timer window elapsing must not fire captures or throws.
  f.service.notifyInputChange()
  f.store.updateTask('task', (task) => ({ ...task, status: 'failed' }))
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(f.send).not.toHaveBeenCalled()
})

it('wires approval, question, and secure input events in createServices for immediate delivery and clean teardown', async () => {
  vi.stubEnv('DOVO_NOTIFICATION_RELAY_URL', 'http://relay.local:8080')
  vi.stubEnv('DOVO_NOTIFICATION_RELAY_TOKEN', 'r'.repeat(32))
  const delivered: RelayNotification[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_url, init) => {
      if (typeof init?.body === 'string') {
        delivered.push(JSON.parse(init.body) as RelayNotification)
      }
      return Response.json({ delivered: true, invalidToken: false })
    }),
  )
  const db = openDatabase(':memory:')
  const s = createServices(db, 'owner-token-with-at-least-thirty-two-chars')
  const controller = new AbortController()
  try {
    const phone = s.devices.add('Phone', 'phone-token-32-chars-minimum-0000')
    s.store.update((workspace) => ({
      ...workspace,
      tasks: [
        decode(taskSchema, {
          id: 'task',
          title: 'Wired task',
          repositoryId: '',
          agentId: '',
          execution: 'main',
          status: 'running',
          createdAt: '',
          messages: [],
          files: [],
          draft: '',
          example: false,
        }),
      ],
    }))
    s.pushNotifications.register(phone, {
      runtimeId: 'phone-rt',
      platform: 'ios',
      token: 'a'.repeat(64),
      environment: 'sandbox',
    })
    s.pushNotifications.start()
    await s.pushNotifications.flush()

    // Auto-allowed web approval must not emit a push notification.
    s.preferences.save({ ...s.preferences.get(), allowWebRequests: true })
    await expect(
      s.approvals.request('task', 'Web fetch', '{}', controller.signal, 'web'),
    ).resolves.toBe('approve')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(delivered).toHaveLength(0)

    // Real approval immediately triggers push delivery well under the 3s poll interval.
    const approval = s.approvals.request('task', 'Run deploy', '{}', controller.signal)
    await vi.waitFor(
      () => expect(delivered.some((m) => m.data.inputType === 'approval')).toBe(true),
      { timeout: 1000 },
    )

    // Question immediately triggers push delivery.
    const question = s.questions.request(
      'task',
      decode(questionPromptSchema, {
        title: 'Choose region',
        questions: [
          {
            id: 'region',
            header: 'Region',
            question: 'Which region?',
            options: [{ label: 'EU', value: 'eu' }],
          },
        ],
      }),
      controller.signal,
    )
    await vi.waitFor(
      () => expect(delivered.some((m) => m.data.inputType === 'question')).toBe(true),
      { timeout: 1000 },
    )

    // Secure input immediately triggers push delivery.
    s.secureInputs.request(
      'task',
      'run-1',
      {
        key: 'api-key',
        title: 'API key',
        prompt: 'Enter key',
        destination: {
          kind: 'command',
          command: '/fixture/consumer',
          args: [],
          appendNewline: false,
        },
      },
      '/tmp',
      controller.signal,
      async () => {},
    )
    await vi.waitFor(
      () => expect(delivered.some((m) => m.data.inputId?.startsWith('secure-input:'))).toBe(true),
      { timeout: 1000 },
    )

    controller.abort()
    await Promise.all([approval, question])
  } finally {
    await s.pushNotifications.dispose()
    await s.liveActivities.dispose()
    await s.tasks.dispose()
    s.acpController.abort()
    db.close()
    vi.unstubAllEnvs()
  }
})
