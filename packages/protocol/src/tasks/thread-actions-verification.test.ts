import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import {
  classifyThreadSendRaceError,
  encodeThreadActionRequest,
  resolveComposerSendRaceFallback,
  resolveThreadComposerActions,
  resolveThreadSendRaceFallback,
  type EncodedThreadActionRequest,
  type ThreadComposerAction,
  type ThreadActionCapabilities,
  type ThreadActionInput,
  type ThreadComposerBucket,
  type ThreadSendRaceErrorKind,
} from './thread-composer-actions.js'

type LeanEncodedRequest = {
  endpoint: '/api/tasks/message' | '/api/tasks/steer'
  sendNow: boolean
  queueOnly: boolean
  preserveQueuePause: boolean
}

type LeanPolicyCase = {
  kind: 'policy'
  name: string
  input: Omit<ThreadActionInput, 'retryMode'> & {
    retryMode: ThreadActionInput['retryMode'] | null
  }
  expected: {
    bucket: ThreadComposerBucket
    allowedActions: ThreadComposerAction[]
    defaultAction: ThreadComposerAction
    alternateRunningAction: ThreadComposerAction | null
    hasPausedQueue: boolean
    canSteer: boolean
    encodings: Array<{ action: ThreadComposerAction; request: LeanEncodedRequest }>
  }
}

type LeanRaceCase = {
  kind: 'race'
  name: string
  action: ThreadComposerAction
  errorKind: ThreadSendRaceErrorKind
  capabilities: ThreadActionCapabilities
  runtimeState: {
    running: boolean
    botPaused: boolean
    queueCount: number
    queuePaused: boolean
    headPaused: boolean
  }
  expectedFallback: LeanEncodedRequest | null
  expectedAdmission: {
    accepted: boolean
    started: boolean
    startedOnlyNewMessage: boolean
    nextQueueCount: number
    nextQueuePaused: boolean
  } | null
}

type LeanCase = LeanPolicyCase | LeanRaceCase

const fixturePath = fileURLToPath(
  new URL('../../../../verification/thread-action-cases.jsonl', import.meta.url),
)

const cases: LeanCase[] = readFileSync(fixturePath, 'utf8')
  .trim()
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as LeanCase)

function normalizeRequest(req: EncodedThreadActionRequest | undefined): LeanEncodedRequest | null {
  if (!req) return null
  if (req.endpoint === '/api/tasks/steer') {
    return {
      endpoint: '/api/tasks/steer',
      sendNow: false,
      queueOnly: false,
      preserveQueuePause: false,
    }
  }
  return {
    endpoint: '/api/tasks/message',
    sendNow: req.sendNow === true,
    queueOnly: req.queueOnly === true,
    preserveQueuePause: req.preserveQueuePause === true,
  }
}

describe('ThreadActions Lean 4 JSONL conformance', () => {
  const policyCases = cases.filter((entry): entry is LeanPolicyCase => entry.kind === 'policy')
  const raceCases = cases.filter((entry): entry is LeanRaceCase => entry.kind === 'race')

  it('covers every composer bucket and recoverable race error in the Lean vectors', () => {
    expect(policyCases.length).toBeGreaterThanOrEqual(20)
    expect(raceCases.length).toBeGreaterThanOrEqual(10)
    expect(new Set(policyCases.map((entry) => entry.expected.bucket))).toEqual(
      new Set([
        'running',
        'running_stopping',
        'bot_paused',
        'idle_paused_queue',
        'idle_draining_queue',
        'idle_empty',
      ]),
    )
    expect(new Set(raceCases.map((entry) => entry.errorKind))).toEqual(
      new Set([
        'steer_turn_finished',
        'steer_turn_stopping',
        'steer_plan_only',
        'steer_busy',
        'steer_not_ready',
        'steer_goal_must_queue',
        'direct_agent_running',
        'non_recoverable',
      ]),
    )
  })

  it.each(policyCases)('policy vector: $name', (entry) => {
    const input: ThreadActionInput = {
      ...entry.input,
      retryMode: entry.input.retryMode ?? undefined,
    }
    const policy = resolveThreadComposerActions(input)
    expect(policy.bucket).toBe(entry.expected.bucket)
    expect(policy.allowedActions).toEqual(entry.expected.allowedActions)
    expect(policy.defaultAction).toBe(entry.expected.defaultAction)
    expect(policy.alternateRunningAction ?? null).toBe(entry.expected.alternateRunningAction)
    expect(policy.hasPausedQueue).toBe(entry.expected.hasPausedQueue)
    expect(policy.canSteer).toBe(entry.expected.canSteer)

    for (const encoding of entry.expected.encodings) {
      const encoded = encodeThreadActionRequest(
        encoding.action,
        policy.bucket,
        input.capabilities,
        { stoppedChildResume: input.stoppedChildResume },
      )
      expect(normalizeRequest(encoded)).toEqual(encoding.request)
    }
  })

  it.each(raceCases)('race fallback vector: $name', (entry) => {
    const fallback = resolveThreadSendRaceFallback(
      entry.action,
      entry.errorKind,
      entry.capabilities,
    )
    expect(normalizeRequest(fallback)).toEqual(entry.expectedFallback)
  })

  it('classifies HTTP 409 steer and sendNow errors into automatic recovery fallbacks', () => {
    const conflict = (message: string, status = 409) =>
      Object.assign(new Error(message), { status })
    const caps: ThreadActionCapabilities = {
      directMessageSupported: true,
      promptQueueStagingSupported: true,
      queuePausePreservationSupported: true,
    }
    expect(
      resolveComposerSendRaceFallback(
        'steer',
        conflict('The turn finished. Send this as a follow-up instead.'),
        caps,
      ),
    ).toEqual({ endpoint: '/api/tasks/message', preserveQueuePause: true })
    expect(
      resolveComposerSendRaceFallback(
        'steer',
        conflict('The turn is stopping. Queue this message instead.'),
        caps,
      ),
    ).toEqual({ endpoint: '/api/tasks/message', preserveQueuePause: true })
    expect(
      resolveComposerSendRaceFallback(
        'steer',
        conflict('The agent is planning read-only. Queue this message instead.'),
        caps,
      ),
    ).toEqual({ endpoint: '/api/tasks/message', preserveQueuePause: true })
    expect(
      resolveComposerSendRaceFallback(
        'steer',
        conflict('A steering request is already being applied'),
        caps,
      ),
    ).toEqual({ endpoint: '/api/tasks/message', preserveQueuePause: true })
    expect(
      resolveComposerSendRaceFallback(
        'steer',
        conflict('Grok is not ready for steering. Queue this message instead.'),
        caps,
      ),
    ).toEqual({ endpoint: '/api/tasks/message', preserveQueuePause: true })
    expect(
      resolveComposerSendRaceFallback(
        'sendNow',
        conflict('The agent is running. Steer it or queue this message instead.'),
        caps,
      ),
    ).toEqual({ endpoint: '/api/tasks/message', queueOnly: true })
    expect(
      resolveComposerSendRaceFallback(
        'steer',
        conflict('The turn finished. Send this as a follow-up instead.', 500),
        caps,
      ),
    ).toBeUndefined()
    expect(classifyThreadSendRaceError(conflict('This thread is being deleted.'))).toBe(
      'non_recoverable',
    )
  })
})
