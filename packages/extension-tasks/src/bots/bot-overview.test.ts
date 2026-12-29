import { describe, expect, it } from 'vite-plus/test'
import type { BotRoom, BotRoomDispatch, BotWakeup, Task } from '@dovo/protocol'
import { createTask } from '@dovo/studio-core'
import type { TaskEntry, TaskSource } from '../list/task-collection'
import { botCapabilities } from './capabilities'
import { fleetRows, fleetSummary, spentToday, untilText } from './fleet/fleet-model'
import { decode } from '@dovo/protocol'
import { intelligenceOverviewSchema, intelligenceSummary } from './intelligence-summary'
import { frameAge, liveController } from './live-view-model'
import { requestBotComputer, takeBotComputerRequest } from './computer-request'
import {
  insertMention,
  markRoomSeen,
  mentionedMembers,
  mentionMatches,
  mentionQuery,
  roomClaims,
  roomTextParts,
  unreadRooms,
} from './rooms/room-model'
import { botWakeupState, pausedUntil } from './wakeup-state'

const now = Date.parse('2026-12-29T12:00:00.000Z')
const minute = 60_000
const at = (offset: number) => new Date(now + offset).toISOString()

const wakeup = (id: string, changes: Partial<BotWakeup> = {}): BotWakeup => ({
  id,
  label: `Wake ${id}`,
  prompt: 'Check the queue',
  kind: 'recurring',
  schedule: '0 * * * *',
  wakeAt: at(30 * minute),
  enabled: true,
  source: 'human',
  createdAt: at(-60 * minute),
  updatedAt: at(-60 * minute),
  ...changes,
})
const bot = (id: string, changes: Partial<NonNullable<Task['bot']>> = {}, task = {}): Task => ({
  ...createTask({ title: `Bot ${id}`, repositoryId: 'repo', agentId: '', objective: '' }),
  id,
  status: 'review',
  bot: {
    role: 'Helper',
    responsibilities: '',
    state: 'active',
    revision: 'r1',
    createdAt: at(-60 * minute),
    updatedAt: at(-60 * minute),
    ...changes,
  },
  ...task,
})
const quietNow = { start: '11:00', end: '13:00', timezone: 'UTC' }

describe('wake-up state (#146)', () => {
  it('pauses and resumes without changing which wake-ups are on', () => {
    const wakeups = [wakeup('a'), wakeup('b', { enabled: false })]
    const before = botWakeupState({ wakeups }, now)
    expect(before).toMatchObject({ state: 'scheduled', pausable: ['a'], resumable: [] })
    const held = wakeups.map((item) =>
      before.pausable.includes(item.id) ? { ...item, snoozedUntil: pausedUntil(now) } : item,
    )
    expect(botWakeupState({ wakeups: held }, now)).toEqual({
      state: 'paused',
      pausable: [],
      resumable: ['a'],
    })
  })

  it('leaves a wake-up that the person snoozed separately alone', () => {
    const state = botWakeupState(
      { wakeups: [wakeup('a', { snoozedUntil: at(120 * minute) })] },
      now,
    )
    expect(state).toMatchObject({ state: 'scheduled', pausable: [], resumable: [] })
    expect(state.next?.at).toBe(now + 120 * minute)
  })

  it('shows quiet hours only while they hold back a due wake-up', () => {
    const quiet = (changes: Partial<BotWakeup>) =>
      botWakeupState({ wakeups: [wakeup('a', { quietHours: quietNow, ...changes })] }, now).state
    expect(quiet({ wakeAt: at(-minute) })).toBe('quiet')
    expect(quiet({ lastOutcome: 'deferred-quiet-hours' })).toBe('quiet')
    expect(quiet({ wakeAt: at(5 * minute) })).toBe('scheduled')
    expect(
      quiet({ wakeAt: at(-minute), quietHours: { ...quietNow, start: '22:00', end: '07:00' } }),
    ).toBe('scheduled')
  })
})

const source = (tasks: Task[], snapshot = {}, online = true) =>
  ({
    runtimeId: 'mac',
    name: 'Mac',
    online,
    workspace: { tasks, repositories: [], agents: [] },
    snapshot: { runtimeId: 'mac-id', ...snapshot },
  }) as unknown as TaskSource
const entry = (task: Task, owner: TaskSource, needsInput = false): TaskEntry => ({
  key: task.id,
  task,
  source: owner,
  needsInput,
  projectKey: '',
  projectName: '',
})

describe('Bot Fleet (#138)', () => {
  const turn = (startedAt: string, estimatedCostUsd?: number) =>
    ({ startedAt, estimatedCostUsd }) as NonNullable<Task['turns']>[number]

  it('puts Bots that need the person first and counts work', () => {
    const tasks = [
      bot('idle'),
      bot('paused', { state: 'paused' }),
      bot(
        'running',
        { desktop: true, followedThreadIds: ['asking', 'missing'] },
        {
          status: 'running',
          activeRunId: 'run',
        },
      ),
      bot('asking'),
      bot('archived', {}, { archivedAt: at(0) }),
    ]
    const owner = source(tasks, {
      botDesktopSupported: true,
      approvals: [{ id: 'approval', taskId: 'asking' }],
      botItems: [
        { id: '1', botId: 'idle', status: 'planned' },
        { id: '2', botId: 'idle', status: 'done' },
      ],
    })
    const rows = fleetRows(
      tasks.map((task) => entry(task, owner, task.id === 'asking')),
      [owner],
      now,
    )
    expect(rows.map((row) => [row.entry.task.id, row.state])).toEqual([
      ['asking', 'needs-input'],
      ['running', 'running'],
      ['idle', 'idle'],
      ['paused', 'paused'],
    ])
    expect(rows[1]).toMatchObject({ desktop: true, workers: { total: 2, waiting: 1 } })
    expect(rows[2]?.openItems).toBe(1)
    expect(fleetSummary(rows)).toMatchObject({ total: 4, running: 1, needsInput: 1 })
  })

  it('shows a Bot on a disconnected computer as offline', () => {
    const task = bot('a', {}, { status: 'running', activeRunId: 'run' })
    const owner = source([task], {}, false)
    expect(fleetRows([entry(task, owner)], [owner], now)[0]?.state).toBe('offline')
  })

  it('adds only turns that started today, with delegated threads', () => {
    const today = new Date(now)
    today.setHours(0, 5, 0, 0)
    const yesterday = new Date(today.getTime() - 10 * minute)
    const parent = bot(
      'a',
      {},
      {
        turns: [turn(yesterday.toISOString(), 5), turn(today.toISOString(), 0.25), turn(at(0))],
      },
    )
    const child = {
      ...bot('child'),
      bot: undefined,
      delegation: { parentTaskId: 'a' },
      turns: [turn(today.toISOString(), 0.5)],
    } as unknown as Task
    const other = bot('b', {}, { turns: [turn(today.toISOString(), 9)] })
    expect(spentToday([parent, child, other], 'a', now)).toBeCloseTo(0.75)
  })

  it('describes the next wake-up', () => {
    expect(untilText(now - 1, now)).toBe('due now')
    expect(untilText(now + 5 * minute, now)).toBe('in 5m')
    expect(untilText(now + 180 * minute, now)).toBe('in 3h')
    expect(untilText(now + 3 * 1440 * minute, now)).toBe('in 3d')
  })
})

describe('Bot capabilities (#147)', () => {
  const full = {
    botDesktopSupported: true,
    botOrchestratorSupported: true,
    botWakeupsSupported: true,
    botRoomsSupported: true,
    unattendedSpendLimitSupported: true,
  } as const

  it('leaves out features an older computer does not have', () => {
    expect(botCapabilities(bot('a'), {}, now).map((item) => item.id)).toEqual(['mode'])
  })

  it('reads a new Bot as off everywhere', () => {
    const items = botCapabilities(bot('a'), full, now)
    expect(items.map((item) => item.value)).toEqual([
      'Shared',
      'Assistant',
      'None',
      'No limit',
      'None',
    ])
    expect(items.every((item) => item.state === 'off')).toBe(true)
  })

  it('reads a configured Bot and flags what needs attention', () => {
    const task = bot(
      'a',
      {
        desktop: true,
        followedThreadIds: [],
        wakeups: [wakeup('a', { lastOutcome: 'failed' })],
      },
      { spendPause: { at: at(0), spentUsd: 5, limitUsd: 5 } },
    )
    const room = { members: [{ botId: 'a' }] } as BotRoom
    const items = botCapabilities(
      task,
      { ...full, unattendedSpendLimitUsd: 5, botRooms: [room] },
      now,
    )
    expect(items.map((item) => [item.id, item.value, item.state])).toEqual([
      ['desktop', 'Own computer', 'on'],
      ['mode', 'Orchestrator', 'on'],
      ['wakeups', 'Failing', 'attention'],
      ['budget', 'Limit reached', 'attention'],
      ['rooms', '1', 'on'],
    ])
  })
})

describe('Bot Rooms (#141)', () => {
  const member = (botId: string, displayName: string) => ({
    runtimeId: 'mac-id',
    botId,
    displayName,
    addedAt: at(0),
  })
  const members = [member('r', 'Release'), member('n', 'Release Notes'), member('c', 'C++ Bot')]

  it('finds mentions by full name, longest first', () => {
    const ids = (text: string) => mentionedMembers(text, members).map((item) => item.botId)
    expect(ids('@Release Notes please draft')).toEqual(['n'])
    expect(ids('Hi @release, and @c++ bot too')).toEqual(['r', 'c'])
    expect(ids('mail me@Release or @Releases')).toEqual([])
    expect(roomTextParts('Ask @Release now', members)).toEqual([
      { text: 'Ask ' },
      { text: '@Release', member: members[0] },
      { text: ' now' },
    ])
  })

  it('completes the @word at the caret', () => {
    const text = 'Ask @rel about it'
    const query = mentionQuery(text, 8)
    expect(query).toEqual({ start: 4, query: 'rel' })
    expect(mentionMatches(members, query!.query)).toHaveLength(2)
    expect(insertMention(text, 8, query!.start, members[1]!)).toEqual({
      text: 'Ask @Release Notes about it',
      caret: 19,
    })
    expect(mentionQuery(text, text.length)).toBeUndefined()
    expect(mentionQuery('a@b', 3)).toBeUndefined()
  })

  it('names the Bot that claimed a message and links its thread', () => {
    const dispatch = (changes: Partial<BotRoomDispatch>): BotRoomDispatch => ({
      dispatchId: 'd1',
      messageId: 'm1',
      memberRuntimeId: 'mac-id',
      memberBotId: 'r',
      status: 'queued',
      updatedAt: at(0),
      ...changes,
    })
    const claims = roomClaims(
      { id: 'm1' },
      [
        dispatch({ status: 'working', remoteTaskId: 'thread-1' }),
        dispatch({ dispatchId: 'd2', memberBotId: 'n', status: 'offline' }),
        dispatch({ dispatchId: 'd3', messageId: 'other' }),
      ],
      members,
    )
    expect(claims).toMatchObject([
      { member: 'Release', label: 'Claimed by {value0}', taskId: 'thread-1', tone: 'active' },
      { member: 'Release Notes', label: '{value0} is offline', tone: 'waiting' },
    ])
    expect(claims[1]).not.toHaveProperty('taskId')
  })

  it('counts rooms with activity after the last visit', () => {
    const room = (id: string, updatedAt: string, archivedAt?: string) =>
      ({ id, createdAt: at(-60 * minute), updatedAt, archivedAt }) as BotRoom
    const rooms = [
      room('new', at(-60 * minute)),
      room('active', at(-minute)),
      room('archived', at(-minute), at(0)),
    ]
    expect(unreadRooms(rooms, {})).toBe(1)
    const seen = markRoomSeen({ elsewhere: at(0) }, rooms[1]!)
    expect(seen).toEqual({ elsewhere: at(0), active: at(-minute) })
    expect(unreadRooms(rooms, seen)).toBe(0)
    expect(unreadRooms([room('active', at(0))], seen)).toBe(1)
  })
})

describe('Live views (#142)', () => {
  it('uses one controller wording for browsers and desktops', () => {
    expect(['Bot', 'Human control', 'Person controlling', 'View only'].map(liveController)).toEqual(
      ['bot', 'you', 'you', 'view-only'],
    )
    expect(['Idle', 'No active controller'].map(liveController)).toEqual(['idle', 'idle'])
  })

  it('shows how old the last frame is', () => {
    expect(frameAge(at(-12_000), now)).toBe('12s ago')
    expect(frameAge(at(-2000), now)).toBe('just now')
    expect(frameAge(at(-90 * minute), now)).toBe('1h ago')
    expect(frameAge(undefined, now)).toBeUndefined()
  })
})

describe('Bot intelligence on Bot Home (#140)', () => {
  it('shows the highest autonomy, saved wakes and pending promotions', () => {
    const overview = decode(intelligenceOverviewSchema, {
      signalGate: { quietSkips: 3, wakesAllowed: 1 },
      autonomy: {
        policies: [
          { actionKind: 'fix_ci', level: 'draft', updatedAt: at(0) },
          { actionKind: 'triage_issue', level: 'shadow', updatedAt: at(0) },
        ],
        promotionCandidates: [
          { actionKind: 'fix_ci', reason: '12 accepted fixes', recommendedLevel: 'auto-act' },
        ],
      },
    })
    expect(intelligenceSummary(overview)).toMatchObject({
      level: 'draft',
      quietSkips: 3,
      savedTokens: 13_500,
      promotions: [{ actionKind: 'fix_ci', recommendedLevel: 'auto-act' }],
    })
    expect(
      intelligenceSummary({
        signalGate: { quietSkips: 0 },
        autonomy: { policies: [], promotionCandidates: [] },
      }).level,
    ).toBe('suggest')
  })
})

describe('opening a Bot computer from the sidebar (#146)', () => {
  it('waits for that Bot and opens once', () => {
    requestBotComputer('a', true)
    expect(takeBotComputerRequest('b')).toBeUndefined()
    expect(takeBotComputerRequest('a')).toEqual({ botId: 'a', takeover: true })
    expect(takeBotComputerRequest('a')).toBeUndefined()
  })
})
