import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { decode, snapshotSchema, taskSchema } from '@dovo/protocol'
import {
  createLiveActionQueue,
  parseLiveActionFile,
  parseLiveActionUrl,
  sendLiveAction,
  type LiveAction,
  type LiveActionProblem,
} from './live-actions'

const now = Date.parse('2026-12-24T12:00:00.000Z')
const connection = { address: 'http://live-action.local', token: 'live-action-device-token' }
const minutes = (count: number) => count * 60_000
const stopRecord = (createdAt: number, runId?: string) =>
  JSON.stringify({
    runtimeId: 'computer',
    taskId: 'thread',
    targetId: 'thread',
    action: 'stop',
    runId,
    createdAt: new Date(createdAt).toISOString(),
  })

/** A computer with one running thread, reached through the real client over a fake network. */
let computer: {
  online: boolean
  /** Start times of the provider attempts, or none while the run is still in setup. */
  run: { id: string; startedAt: number; attempts?: number[] } | undefined
  rejection: { status: number; error: string } | undefined
  /** How far the computer's clock is ahead of the phone. */
  clockAhead: number
  sendsDate: boolean
}
let commands: { path: string; body: unknown }[]
let file: string
let problems: LiveActionProblem[]

beforeEach(() => {
  vi.useFakeTimers({ now })
  computer = {
    online: true,
    run: { id: 'run-1', startedAt: now - minutes(1), attempts: [now - minutes(1)] },
    rejection: undefined,
    clockAhead: 0,
    sendsDate: true,
  }
  commands = []
  file = '{}'
  problems = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, options) => {
      if (!computer.online) throw new TypeError('Network request failed')
      const { pathname } = new URL(input instanceof Request ? input.url : input)
      if (pathname === '/api/snapshot') {
        const headers = computer.sendsDate
          ? { date: new Date(Date.now() + computer.clockAhead).toUTCString() }
          : undefined
        return Response.json(snapshot(), { headers })
      }
      commands.push({ path: pathname, body: JSON.parse(options?.body as string) })
      return computer.rejection
        ? Response.json({ error: computer.rejection.error }, { status: computer.rejection.status })
        : Response.json({ ok: true })
    }),
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function snapshot() {
  const { run } = computer
  const task = decode(taskSchema, {
    id: 'thread',
    title: 'Build',
    repositoryId: '',
    agentId: '',
    status: run ? 'running' : 'done',
    createdAt: new Date(now - minutes(30)).toISOString(),
    messages: [],
    files: [],
    draft: '',
    example: false,
    ...(run && {
      activeRunId: run.id,
      workerAdmission: { queuedAt: new Date(run.startedAt).toISOString() },
      turns: run.attempts?.map((startedAt, index) => ({
        id: `attempt-${index}`,
        runId: run.id,
        assistantId: `assistant-${index}`,
        agentId: 'agent',
        provider: 'codex',
        model: 'gpt',
        status: index === run.attempts!.length - 1 ? 'running' : 'failed',
        startedAt: new Date(startedAt).toISOString(),
      })),
    }),
  })
  return decode(snapshotSchema, {
    revision: 1,
    owner: false,
    workspace: {
      version: 1,
      runtimeAddress: '',
      repositories: [],
      agents: [],
      tasks: [task],
      automations: [],
    },
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
}
const createQueue = () =>
  createLiveActionQueue({
    send: (action) => sendLiveAction(connection, action),
    onProblem: (problem) => problems.push(problem),
    file: {
      read: async () => file,
      write: async (content) => {
        file = content
      },
    },
  })
/** Drains while the client's short read retries run on the fake clock. */
async function drain(queue: ReturnType<typeof createQueue>) {
  const drained = queue.drain()
  await vi.advanceTimersByTimeAsync(5000)
  await drained
}
const stopCommand = { path: '/api/tasks/cancel', body: { id: 'thread', runId: 'run-1' } }

it('keeps an offline Stop and sends it exactly once when the computer connects', async () => {
  const queue = createQueue()
  file = stopRecord(now)
  computer.online = false
  await drain(queue)
  expect(file).toBe(stopRecord(now))
  expect(commands).toEqual([])
  expect(problems).toEqual([])

  computer.online = true
  await Promise.all([drain(queue), drain(queue)])
  await drain(queue)
  expect(commands).toEqual([stopCommand])
  expect(file).toBe('{}')
  expect(problems).toEqual([])
})

it('keeps a tapped link in memory until the computer connects', async () => {
  const queue = createQueue()
  computer.online = false
  const action = parseLiveActionUrl(
    'dovo://live-action/allow?runtimeId=computer&taskId=thread&targetId=approval-1',
    now,
  )
  expect(action).toBeDefined()
  void queue.add(action!)
  await drain(queue)
  computer.online = true
  await drain(queue)
  await drain(queue)
  expect(commands).toEqual([
    { path: '/api/approvals', body: { id: 'approval-1', allow: true, decision: 'approve' } },
  ])
})

it('clears an action that the computer rejects and reports the reason', async () => {
  const queue = createQueue()
  file = stopRecord(now)
  computer.rejection = { status: 409, error: 'This thread is not running.' }
  await drain(queue)
  expect(file).toBe('{}')
  expect(problems).toEqual([{ status: 'rejected', message: 'This thread is not running.' }])
  await drain(queue)
  expect(commands).toEqual([stopCommand])
})

it.each([
  ['old', stopRecord(now - minutes(5) - 1)],
  ['undated', stopRecord(now).replace(/"createdAt":"[^"]*"/, '"createdAt":""')],
])('drops an %s Stop without contacting the computer', async (_name, record) => {
  file = record
  await drain(createQueue())
  expect(fetch).not.toHaveBeenCalled()
  expect(file).toBe('{}')
  expect(problems).toEqual([{ status: 'expired' }])
})

it.each([
  ['running', [now - 1000]],
  ['still in setup', undefined],
])('never stops a newer run that is %s', async (_name, attempts) => {
  file = stopRecord(now - minutes(1))
  computer.run = { id: 'run-2', startedAt: now - 1000, attempts }
  await drain(createQueue())
  expect(commands).toEqual([])
  expect(file).toBe('{}')
  expect(problems).toEqual([{ status: 'expired' }])
})

it('stops the same run after the provider replaced its first attempt', async () => {
  file = stopRecord(now - 2000)
  computer.run = {
    id: 'run-1',
    startedAt: now - minutes(1),
    attempts: [now - minutes(1), now - 1000],
  }
  await drain(createQueue())
  expect(commands).toEqual([stopCommand])
  expect(problems).toEqual([])
})

const hour = minutes(60)
it.each([hour, -hour])(
  'stops the named run when the computer clock differs by %d ms',
  async (clockAhead) => {
    computer.clockAhead = clockAhead
    const startedAt = now - 1000 + clockAhead
    computer.run = { id: 'run-1', startedAt, attempts: [startedAt] }
    file = stopRecord(now, 'run-1')
    await drain(createQueue())
    expect(commands).toEqual([stopCommand])
    expect(problems).toEqual([])
  },
)

it.each([hour, -hour])(
  'never stops a run that replaced the named one when the clock differs by %d ms',
  async (clockAhead) => {
    computer.clockAhead = clockAhead
    const startedAt = now - minutes(2) + clockAhead
    computer.run = { id: 'run-2', startedAt, attempts: [startedAt] }
    file = stopRecord(now, 'run-1')
    await drain(createQueue())
    expect(commands).toEqual([])
    expect(problems).toEqual([{ status: 'expired' }])
    expect(file).toBe('{}')
  },
)

it.each([hour, -hour])(
  'compares ages for an older Stop when the clock differs by %d ms',
  async (clockAhead) => {
    computer.clockAhead = clockAhead
    const tapped = now - minutes(1)
    const older = tapped - 10_000 + clockAhead
    computer.run = { id: 'run-1', startedAt: older, attempts: [older] }
    file = stopRecord(tapped)
    await drain(createQueue())
    expect(commands).toEqual([stopCommand])

    const newer = tapped + 10_000 + clockAhead
    computer.run = { id: 'run-2', startedAt: newer, attempts: [newer] }
    file = stopRecord(tapped)
    await drain(createQueue())
    expect(commands).toEqual([stopCommand])
    expect(problems).toEqual([{ status: 'expired' }])
  },
)

it('compares an older Stop directly when the computer sends no date', async () => {
  computer.sendsDate = false
  file = stopRecord(now)
  await drain(createQueue())
  expect(commands).toEqual([stopCommand])
})

it('reads the run from a link and keeps links without one', () => {
  const link = 'dovo://live-action/stop?runtimeId=computer&taskId=thread&targetId=thread'
  expect(parseLiveActionUrl(`${link}&runId=run-1`, now)).toMatchObject({ runId: 'run-1' })
  expect(parseLiveActionUrl(link, now)).not.toHaveProperty('runId')
})

it('treats Stop as complete when the turn already finished', async () => {
  file = stopRecord(now)
  computer.run = undefined
  await drain(createQueue())
  expect(commands).toEqual([])
  expect(file).toBe('{}')
  expect(problems).toEqual([])
})

it('keeps an action that the widget writes during a send', async () => {
  const sent: LiveAction[] = []
  const newer = stopRecord(now + 1)
  file = stopRecord(now)
  await createLiveActionQueue({
    send: async (action) => {
      sent.push(action)
      if (sent.length === 1) file = newer
      return { status: 'done' }
    },
    onProblem: (problem) => problems.push(problem),
    file: {
      read: async () => file,
      write: async (content) => {
        file = content
      },
    },
  }).drain()
  expect(sent.map((action) => action.createdAt)).toEqual([now, now + 1])
  expect(file).toBe('{}')
})

it('ignores malformed records and links', () => {
  expect(parseLiveActionFile('not json')).toBeUndefined()
  expect(parseLiveActionFile('{"action":"delete","runtimeId":"a","taskId":"b"}')).toBeUndefined()
  expect(parseLiveActionUrl('dovo://live-action/stop?taskId=thread', now)).toBeUndefined()
  expect(parseLiveActionUrl('dovo://settings', now)).toBeUndefined()
})
