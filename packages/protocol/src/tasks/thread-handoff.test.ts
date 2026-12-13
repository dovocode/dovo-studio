import { describe, expect, it } from 'vite-plus/test'
import { decode, defaultTaskHarness } from '../index.js'
import {
  canonicalHandoffJson,
  findMachineHandoffJob,
  harnessHandoffRetryPayload,
  machineHandoffStatus,
  portableThreadSchema,
  preservedDraftSummary,
} from './thread-handoff.js'
import type { ProjectTransfer } from '../scm/repositories/project-transfer.js'

const baseJob = (overrides: Partial<ProjectTransfer> = {}): ProjectTransfer => ({
  id: '11111111-1111-4111-8111-111111111111',
  repositoryId: 'repo-1',
  sourceTaskId: 'task-1',
  targetId: 'runtime-b',
  targetName: 'Desktop',
  state: 'failed',
  transport: 'p2p',
  bytes: 50,
  totalBytes: 100,
  updatedAt: 10,
  ...overrides,
})

describe('portableThreadSchema mixed versions', () => {
  const attachmentId = '33333333-3333-4333-8333-333333333333'
  const basePayload = {
    sourceRuntimeId: 'rt-source',
    sourceTaskId: 'task-1',
    title: 'Continue elsewhere',
    createdAt: '2026-12-12T10:00:00.000Z',
    messages: [{ id: 'm1', role: 'user' as const, text: 'Original request' }],
    provider: 'codex' as const,
    permission: 'workspace-write' as const,
  }

  it('decodes an older source payload that omits draft and optional draft fields', () => {
    const decoded = decode(portableThreadSchema, basePayload)
    expect(decoded.draft).toBe('')
    expect(decoded.draftPlan).toBeUndefined()
    expect(decoded.draftAttachments).toBeUndefined()
    expect(decoded.messages).toHaveLength(1)
  })

  it('strips unknown future fields while preserving unsent draft and draft attachments', () => {
    const decoded = decode(portableThreadSchema, {
      ...basePayload,
      draft: 'Unsent follow-up',
      draftPlan: true,
      draftAttachments: [{ id: attachmentId, name: 'spec.png', mime: 'image/png', size: 1234 }],
      futureVersionMetadata: { protocol: 99, extra: true },
    })
    expect(decoded.draft).toBe('Unsent follow-up')
    expect(decoded.draftPlan).toBe(true)
    expect(decoded.draftAttachments).toEqual([
      { id: attachmentId, name: 'spec.png', mime: 'image/png', size: 1234 },
    ])
    expect('futureVersionMetadata' in decoded).toBe(false)
  })
})

describe('harnessHandoffRetryPayload', () => {
  it('treats reordered keys and undefined fields identically and preserves requestId', () => {
    const first = defaultTaskHarness('claude')
    const reordered = {
      permission: first.permission,
      provider: first.provider,
      model: first.model,
      reasoning: first.reasoning,
      endpoint: first.endpoint,
      instructions: first.instructions,
      approvalPolicy: first.approvalPolicy,
      sandboxMode: first.sandboxMode,
      serviceTier: undefined,
    }
    expect(canonicalHandoffJson(first)).toBe(canonicalHandoffJson(reordered))

    const initial = harnessHandoffRetryPayload(
      null,
      { id: 'task-1', harness: first, stop: true },
      () => '11111111-1111-4111-8111-111111111111',
    )
    // Lost reply after turn stopped: retry with stop=false keeps stop=true and same requestId.
    const retryAfterStop = harnessHandoffRetryPayload(
      initial,
      { id: 'task-1', harness: reordered, stop: false },
      () => '22222222-2222-4222-8222-222222222222',
    )
    expect(retryAfterStop).toBe(initial)
    expect(retryAfterStop.stop).toBe(true)
    expect(retryAfterStop.requestId).toBe('11111111-1111-4111-8111-111111111111')
  })

  it('upgrades stop from false to true while keeping requestId when a turn started concurrently', () => {
    const harness = defaultTaskHarness('claude')
    const initial = harnessHandoffRetryPayload(
      null,
      { id: 'task-1', harness, stop: false },
      () => '11111111-1111-4111-8111-111111111111',
    )
    const upgraded = harnessHandoffRetryPayload(
      initial,
      { id: 'task-1', harness, stop: true },
      () => '22222222-2222-4222-8222-222222222222',
    )
    expect(upgraded.requestId).toBe(initial.requestId)
    expect(upgraded.stop).toBe(true)
  })

  it('allocates a fresh requestId when switching to another harness or task', () => {
    const initial = harnessHandoffRetryPayload(
      null,
      { id: 'task-1', harness: defaultTaskHarness('claude'), stop: false },
      () => '11111111-1111-4111-8111-111111111111',
    )
    const otherHarness = harnessHandoffRetryPayload(
      initial,
      { id: 'task-1', harness: defaultTaskHarness('codex'), stop: false },
      () => '22222222-2222-4222-8222-222222222222',
    )
    expect(otherHarness.requestId).toBe('22222222-2222-4222-8222-222222222222')
  })
})

describe('machine handoff job lookup, status, and preserved draft copy', () => {
  it('never lets an older transfer for the same task hijack a newer handoff ID', () => {
    const oldJob = baseJob({ id: 'old-move', state: 'failed', targetName: 'Old Mac' })
    const handoff = {
      id: 'new-move',
      targetRuntimeId: 'runtime-b',
      state: 'moved' as const,
      targetTaskId: 'dest-task-2',
    }
    expect(findMachineHandoffJob(handoff, 'task-1', [oldJob])).toBeUndefined()
    expect(findMachineHandoffJob({ ...handoff, id: '' }, 'task-1', [oldJob])?.id).toBe('old-move')
  })

  it('allows opening a moved thread when transfer job history is absent (mixed version or pruned)', () => {
    const status = machineHandoffStatus(
      {
        id: 'new-move',
        targetRuntimeId: 'runtime-b',
        state: 'moved',
        targetTaskId: 'dest-task-2',
      },
      undefined,
      'Desktop',
    )
    expect(status.canOpen).toBe(true)
    expect(status.canRetry).toBe(false)
    expect(status.title).toContain('Desktop')
  })

  it('allows retrying an interrupted moved or preparing transfer in failed or cancelled state', () => {
    expect(
      machineHandoffStatus(
        { id: 'move-1', targetRuntimeId: 'runtime-b', state: 'moved', targetTaskId: 'dest-1' },
        baseJob({ id: 'move-1', state: 'cancelled' }),
        'Desktop',
      ),
    ).toMatchObject({ canRetry: true, canOpen: false, canCancel: false })

    expect(
      machineHandoffStatus(
        { id: 'move-1', targetRuntimeId: 'runtime-b', state: 'preparing' },
        baseJob({ id: 'move-1', state: 'cancelled' }),
        'Desktop',
      ),
    ).toMatchObject({ canRetry: true, canCancel: true, canOpen: false })
  })

  it('summarizes preserved unsent drafts and attachments with accurate counts', () => {
    expect(preservedDraftSummary({ draft: '   ', draftAttachments: [] })).toBeUndefined()
    expect(
      preservedDraftSummary({ draft: 'Continue here', draftAttachments: undefined }),
    ).toContain('unsent draft')
    expect(
      preservedDraftSummary({
        draft: '',
        draftAttachments: [{ id: 'a1', name: 'a.txt', mime: 'text/plain', size: 5 }],
      }),
    ).toContain('draft attachment stays')
    expect(
      preservedDraftSummary({
        draft: 'Continue here',
        draftAttachments: [
          { id: 'a1', name: 'a.txt', mime: 'text/plain', size: 5 },
          { id: 'a2', name: 'b.txt', mime: 'text/plain', size: 7 },
        ],
      }),
    ).toContain('unsent draft and 2 attachments')
  })
})
