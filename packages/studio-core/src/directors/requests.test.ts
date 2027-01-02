import { describe, expect, it } from 'vite-plus/test'
import {
  decode,
  pendingQuestionSchema,
  taskSchema,
  type Approval,
  type PendingQuestion,
  type PendingSecureInput,
} from '@dovo/protocol'
import {
  carryDirectorRequests,
  collectDirectorRequests,
  deckPosition,
  directorIsAnswering,
  directorRequestBlock,
  emptyDeck,
  reduceDeck,
  type DirectorRequest,
} from './requests'

const at = '2026-12-01T10:00:00.000Z'
const now = Date.parse(at)
const uiText = (text: string, values?: Readonly<Record<string, unknown>>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key]))

const task = (id: string, extra: object = {}) =>
  decode(taskSchema, {
    id,
    title: id,
    repositoryId: '',
    agentId: '',
    status: 'running',
    createdAt: at,
    messages: [],
    files: [],
    draft: '',
    example: false,
    ...extra,
  })

const question = (id: string, taskId: string, extra: object = {}): PendingQuestion =>
  decode(pendingQuestionSchema, {
    id,
    taskId,
    createdAt: at,
    prompt: {
      title: 'Questions',
      questions: [
        {
          id: 'q',
          header: 'Plan',
          question: `Question ${id}?`,
          options: [],
          multiple: false,
          custom: true,
        },
      ],
    },
    ...extra,
  })

const captain = (attached: object[] = []) => ({
  enabled: true,
  revision: 'r',
  updatedAt: at,
  attached,
})
const child = (id: string) =>
  task(id, {
    delegation: { parentTaskId: 'director', parentRunId: 'run', key: id, permission: 'ask' },
  })

const collect = (
  tasks: ReturnType<typeof task>[],
  pending: { questions?: PendingQuestion[]; approvals?: Approval[] },
  options: { localOnline?: boolean } = {},
) =>
  collectDirectorRequests({
    captainTask: tasks[0]!,
    localRuntimeId: 'mac',
    localComputerName: 'Mac',
    localSnapshot: {
      runtimeId: 'mac',
      workspace: { tasks },
      approvals: pending.approvals ?? [],
      questions: pending.questions ?? [],
      secureInputs: [],
    },
    localOnline: options.localOnline ?? true,
  })

describe('collectDirectorRequests', () => {
  it('lists crew and managed requests and leaves out the Director’s own', () => {
    const director = task('director', {
      captain: captain([{ runtimeId: 'mac', threadId: 'moved', addedAt: at, mode: 'managed' }]),
    })
    const requests = collect([director, child('worker'), task('moved')], {
      questions: [question('own', 'director'), question('a', 'worker'), question('b', 'moved')],
    })
    expect(requests.map(({ key, tier, kind }) => [key, tier, kind])).toEqual([
      ['mac:question:a', 'crew', 'question'],
      ['mac:question:b', 'managed', 'question'],
    ])
  })

  it('reads the lists a partial snapshot has and treats the others as empty', () => {
    const director = task('director', {
      captain: captain([{ runtimeId: 'linux', threadId: 'remote', addedAt: at }]),
    })
    const requests = collectDirectorRequests({
      captainTask: director,
      localRuntimeId: 'mac',
      localComputerName: 'Mac',
      localSnapshot: { runtimeId: 'mac', workspace: { tasks: [director] } },
      fleetSources: [
        {
          runtimeId: 'linux',
          profileId: 'profile-linux',
          name: 'Linux',
          online: true,
          snapshot: { runtimeId: 'linux', questions: [question('q', 'remote')] },
        },
        { runtimeId: 'nas', name: 'NAS', online: true, snapshot: { runtimeId: 'nas' } },
      ],
      localOnline: true,
    })
    expect(requests.map(({ key, kind }) => [key, kind])).toEqual([['linux:question:q', 'question']])
  })

  it('shows a question the Director is still answering, and only until the window ends', () => {
    const [request] = collect([task('director', { captain: captain() }), child('worker')], {
      questions: [
        question('a', 'worker', {
          routing: 'parent',
          directorAnswering: true,
          graceEndsAt: '2026-12-01T10:00:30.000Z',
        }),
        question('private', 'worker', { routing: 'parent' }),
      ],
    })
    expect(request?.key).toBe('mac:question:a')
    expect(directorIsAnswering(request!, now + 29_000)).toBe(true)
    expect(directorIsAnswering(request!, now + 30_000)).toBe(false)
  })

  it('blocks an answer while the owner is offline and names that computer', () => {
    const tasks = [task('director', { captain: captain() }), child('worker')]
    const pending = { questions: [question('a', 'worker')] }
    const [online] = collect(tasks, pending)
    const [offline] = collect(tasks, pending, { localOnline: false })
    expect(directorRequestBlock(online!, uiText)).toBeUndefined()
    expect(directorRequestBlock(offline!, uiText)).toBe('Mac is offline')
  })
})

describe('carryDirectorRequests', () => {
  const base = {
    requestId: 'a',
    tier: 'crew' as const,
    runtimeId: 'linux',
    profileId: 'linux',
    computerName: 'Linux',
    threadId: 'worker',
    threadTitle: 'Worker',
    title: 'Deploy token',
    local: false,
    online: true,
  }
  const secret: DirectorRequest = {
    ...base,
    key: 'linux:secure-input:a',
    kind: 'secure-input',
    secureInput: {
      id: 'a',
      taskId: 'worker',
      title: 'Deploy token',
      publicKey: 'PUBLIC-KEY',
      fields: [{ id: 'token', label: 'Token', value: 'hunter2' }],
    } as unknown as PendingSecureInput,
  }
  const facts = { online: () => true, stopped: () => false, settled: new Set<string>() }

  it('keeps an open form when its computer goes offline', () => {
    expect(carryDirectorRequests([secret], [], { ...facts, online: () => false })).toEqual([
      { ...secret, online: false },
    ])
  })

  it('turns a stopped request into a recovery card without any form content', () => {
    const [expired] = carryDirectorRequests([secret], [], { ...facts, stopped: () => true })
    expect(expired).toMatchObject({ kind: 'expired', requested: 'secure-input', key: secret.key })
    expect(JSON.stringify(expired)).not.toMatch(/hunter2|PUBLIC-KEY|fields/)
  })

  it('drops a request that was answered here or is no longer open', () => {
    expect(
      carryDirectorRequests([secret], [], {
        ...facts,
        stopped: () => true,
        settled: new Set([secret.key]),
      }),
    ).toEqual([])
    expect(carryDirectorRequests([secret], [], facts)).toEqual([])
  })
})

describe('reduceDeck', () => {
  const sync = (keys: string[], state = emptyDeck) => reduceDeck(state, { type: 'sync', keys })

  it('adds new requests last and stays on the open page', () => {
    const open = reduceDeck(sync(['a', 'b']), { type: 'pick', key: 'b' })
    const next = sync(['urgent', 'b', 'a'], open)
    expect(next).toEqual({ order: ['a', 'b', 'urgent'], picked: 'b', folded: false })
    expect(deckPosition(next)).toEqual({ page: 2, total: 3 })
  })

  it('moves to the next request after an answer, then back to the last one left', () => {
    const middle = reduceDeck(sync(['a', 'b', 'c']), { type: 'pick', key: 'b' })
    const last = sync(['a', 'c'], middle)
    expect(last.picked).toBe('c')
    expect(sync(['a'], last).picked).toBe('a')
    expect(sync(['a', 'new'], last).picked).toBe('new')
  })

  it('stays folded when a request arrives and opens again once the deck was empty', () => {
    const folded = reduceDeck(sync(['a']), { type: 'fold', folded: true })
    expect(sync(['a', 'b'], folded).folded).toBe(true)
    expect(sync(['b'], sync([], folded)).folded).toBe(false)
  })

  it('returns the same state when nothing changed', () => {
    const state = sync(['a', 'b'])
    expect(sync(['b', 'a'], state)).toBe(state)
    expect(reduceDeck(state, { type: 'step', by: -1 })).toBe(state)
  })
})
