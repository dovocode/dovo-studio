import { describe, expect, it } from 'vite-plus/test'
import { RuntimeRequestError, type DecisionDeckItem, type RuntimeSnapshot } from '@dovo/protocol'
import {
  decisionWasRejected,
  deckEntries,
  deckKeyCommand,
  deckReducer,
  emptyDeck,
  type DeckEntry,
  type DeckEvent,
  type DeckReceipt,
} from './deck-model'

const item = (id: string, updates: Partial<DecisionDeckItem> = {}): DecisionDeckItem => ({
  id,
  kind: 'approval',
  runtimeId: 'desk',
  runtimeName: 'desk',
  title: `Approve ${id}`,
  summary: '',
  urgency: 'normal',
  createdAt: '2026-03-02T10:00:00.000Z',
  actionChoices: [],
  ...updates,
})
const snapshot = (value: object = {}) =>
  ({
    workspace: { tasks: [], repositories: [] },
    approvals: [],
    questions: [],
    ...value,
  }) as unknown as RuntimeSnapshot
const question = (options: { value: string; label: string }[], count = 1) => ({
  id: 'ask',
  taskId: 'task',
  createdAt: '2026-03-02T10:00:00.000Z',
  prompt: {
    title: 'Pick a database',
    questions: Array.from({ length: count }, (_, index) => ({
      id: `q${index}`,
      header: '',
      question: 'Which one?',
      options,
      multiple: false,
      custom: true,
      secret: false,
      inputType: 'text',
    })),
  },
})
const receipt = (key: string, updates: Partial<DeckReceipt> = {}): DeckReceipt => ({
  key,
  requestId: `request-${key}`,
  decision: 'approve',
  title: key,
  runtimeName: 'Desk',
  resolvedAt: '2026-03-02T10:01:00.000Z',
  ...updates,
})
const play = (...events: DeckEvent[]) => events.reduce(deckReducer, emptyDeck)
const decide = (key: string, updates: object = {}) =>
  ({ type: 'decided', key, decision: 'approve', requestId: `request-${key}`, ...updates }) as const

describe('fleet decision list', () => {
  it('puts urgent items from any computer first and keeps equal IDs apart', () => {
    const entries = deckEntries([
      {
        runtimeId: 'desk',
        runtimeName: 'Desk',
        online: true,
        snapshot: snapshot(),
        items: [item('1')],
      },
      {
        runtimeId: 'laptop',
        runtimeName: 'Laptop',
        online: true,
        snapshot: snapshot(),
        items: [item('1', { urgency: 'critical' })],
      },
    ])
    expect(entries.map(({ runtimeName }) => runtimeName)).toEqual(['Laptop', 'Desk'])
    expect(new Set(entries.map(({ key }) => key)).size).toBe(2)
  })

  it('shows approvals and questions of an older computer from its snapshot', () => {
    const entries = deckEntries([
      {
        runtimeId: 'old',
        runtimeName: 'Old computer',
        online: true,
        snapshot: snapshot({
          workspace: { tasks: [{ id: 'task', title: 'Add billing' }], repositories: [] },
          approvals: [
            {
              id: 'run',
              taskId: 'task',
              title: 'Run a command',
              detail: 'pnpm test',
              createdAt: '2026-03-02T09:00:00.000Z',
            },
          ],
          questions: [question([{ value: 'pg', label: 'Postgres' }])],
        }),
      },
    ])
    expect(
      entries.map(({ via, decisions, threadTitle }) => ({ via, decisions, threadTitle })),
    ).toEqual([
      { via: 'snapshot', decisions: ['approve', 'deny'], threadTitle: 'Add billing' },
      { via: 'snapshot', decisions: ['answer'], threadTitle: 'Add billing' },
    ])
  })

  it('sends a form with several questions to its thread', () => {
    const [entry] = deckEntries([
      {
        runtimeId: 'desk',
        runtimeName: 'Desk',
        online: true,
        snapshot: snapshot({ questions: [question([], 2)] }),
        items: [item('ask', { kind: 'question' })],
      },
    ])
    expect(entry).toMatchObject({ question: undefined, decisions: ['deny', 'snooze'] })
  })

  it('never offers Approve where the approval needs a permission choice in the thread', () => {
    const [entry] = deckEntries([
      {
        runtimeId: 'desk',
        runtimeName: 'Desk',
        online: true,
        snapshot: snapshot({ approvals: [{ id: 'run', scopes: { once: false } }] }),
        items: [item('run')],
      },
    ])
    expect(entry?.decisions).toEqual(['deny', 'snooze'])
  })

  it('offers only what the computer accepts for the item', () => {
    const [entry] = deckEntries([
      {
        runtimeId: 'desk',
        runtimeName: 'Desk',
        online: true,
        snapshot: snapshot(),
        items: [
          item('budget', {
            kind: 'budget_pause',
            actionChoices: ['approve', 'snooze'].map((id) => ({
              id,
              label: id,
              style: 'secondary',
            })),
          }),
        ],
      },
    ])
    expect(entry?.decisions).toEqual(['approve', 'snooze'])
  })
})

describe('deck decisions', () => {
  const listed = { type: 'listed', keys: ['a', 'b', 'c'] } as const

  it('moves to the next item after its own decision and keeps a receipt', () => {
    const state = play(listed, decide('a'), { type: 'resolved', receipt: receipt('a') })
    expect(state).toMatchObject({ activeKey: 'b', order: ['b', 'c'], attempts: {} })
    expect(state.receipts).toHaveLength(1)
  })

  it('does not bring a resolved item back before the computer updates its list', () => {
    const state = play(listed, decide('a'), { type: 'resolved', receipt: receipt('a') }, listed)
    expect(state).toMatchObject({ activeKey: 'b', order: ['b', 'c'], settled: ['a'] })
  })

  it('selects nothing when another device resolved the open item', () => {
    const state = play(listed, { type: 'listed', keys: ['b', 'c'] })
    expect(state).toMatchObject({ activeKey: undefined, removedElsewhere: true })
    expect(deckReducer(state, { type: 'listed', keys: ['b', 'c'] }).activeKey).toBeUndefined()
    expect(deckReducer(state, { type: 'moved', step: 1 })).toMatchObject({
      activeKey: 'b',
      removedElsewhere: false,
    })
  })

  it('continues when the list drops an item before its receipt arrives', () => {
    const early = play(listed, decide('a'), { type: 'listed', keys: ['b', 'c'] })
    expect(early).toMatchObject({ activeKey: 'b', removedElsewhere: false })
    expect(deckReducer(early, { type: 'resolved', receipt: receipt('a') })).toMatchObject({
      activeKey: 'b',
      attempts: {},
      receipts: [{ key: 'a' }],
    })
  })

  it('keeps the open item when more urgent work arrives', () => {
    expect(play(listed, { type: 'listed', keys: ['new', 'a', 'b'] }).activeKey).toBe('a')
  })

  it('ignores a second decision while the first is on its way', () => {
    const state = play(listed, decide('a'), decide('a', { decision: 'deny', requestId: 'other' }))
    expect(state.attempts['a']).toEqual({
      requestId: 'request-a',
      decision: 'approve',
      phase: 'sending',
    })
  })

  it('retries a lost decision with the same request ID and never switches it', () => {
    const lost = play(listed, decide('a'), {
      type: 'failed',
      key: 'a',
      error: 'Timed out',
      rejected: false,
    })
    expect(lost.attempts['a']?.phase).toBe('unconfirmed')
    expect(deckReducer(lost, decide('a', { decision: 'deny', requestId: 'other' }))).toBe(lost)
    const retried = deckReducer(lost, decide('a', { requestId: 'other' }))
    expect(retried.attempts['a']).toMatchObject({ requestId: 'request-a', phase: 'sending' })
    const twice = [receipt('a'), receipt('a')].reduce(
      (state, value) => deckReducer(state, { type: 'resolved', receipt: value }),
      retried,
    )
    expect(twice.receipts).toHaveLength(1)
  })

  it('allows a new decision after the computer rejected the first', () => {
    const state = play(
      listed,
      decide('a'),
      { type: 'failed', key: 'a', error: 'Not allowed', rejected: true },
      decide('a', { decision: 'deny', requestId: 'second' }),
    )
    expect(state.attempts['a']).toMatchObject({ decision: 'deny', requestId: 'second' })
  })

  it.each([
    [new RuntimeRequestError({ kind: 'request', message: 'Expired', status: 409 }), true],
    [new RuntimeRequestError({ kind: 'request', message: 'Timeout', status: 408 }), false],
    [new RuntimeRequestError({ kind: 'request', message: 'Proxy', status: 502 }), false],
    [new RuntimeRequestError({ kind: 'connection', message: 'Offline' }), false],
    [new Error('Unknown'), false],
  ])('reads %s as rejected: %s', (cause, rejected) => {
    expect(decisionWasRejected(cause)).toBe(rejected)
  })
})

describe('deck keys', () => {
  const entry = (updates: Partial<DeckEntry> = {}): DeckEntry => ({
    key: 'a',
    runtimeId: 'desk',
    runtimeName: 'Desk',
    online: true,
    item: item('a'),
    decisions: ['approve', 'deny', 'snooze'],
    via: 'deck',
    ...updates,
  })
  const press = (key: string, updates: object = {}) => ({
    key,
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...updates,
  })

  it.each([
    ['j', { kind: 'move', step: 1 }],
    ['k', { kind: 'move', step: -1 }],
    ['a', { kind: 'decide', decision: 'approve' }],
    ['r', { kind: 'decide', decision: 'deny' }],
    ['x', undefined],
  ])('maps %s', (key, expected) => {
    expect(deckKeyCommand(press(key), entry(), 1000)).toEqual(expected)
  })

  it('never decides an item that just replaced another one or on a held key', () => {
    expect(deckKeyCommand(press('a'), entry(), 399)).toBeUndefined()
    expect(deckKeyCommand(press('a'), entry(), 400)).toBeDefined()
    expect(deckKeyCommand(press('a', { repeat: true }), entry(), 1000)).toBeUndefined()
  })

  it('leaves browser shortcuts and offline computers alone', () => {
    expect(deckKeyCommand(press('r', { ctrlKey: true }), entry(), 1000)).toBeUndefined()
    expect(deckKeyCommand(press('a'), entry({ online: false }), 1000)).toBeUndefined()
    expect(deckKeyCommand(press('a'), undefined, 1000)).toBeUndefined()
  })

  it('opens the answer field for a question and takes over for a captcha', () => {
    expect(deckKeyCommand(press('a'), entry({ decisions: ['answer'] }), 1000)).toEqual({
      kind: 'focus-answer',
    })
    expect(deckKeyCommand(press('a'), entry({ decisions: ['takeover'] }), 1000)).toEqual({
      kind: 'decide',
      decision: 'takeover',
    })
  })
})
