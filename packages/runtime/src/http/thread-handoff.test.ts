import { afterEach, expect, it, vi } from 'vite-plus/test'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultTaskHarness, lockedTaskProvider } from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { waitForRuntime } from '../testing/integration.js'
import { portableThread } from '../agents/tasks/thread-handoff.js'
import type { AgentRun, AgentAdapter } from '../agents/execution/types.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of cleanups.splice(0).reverse()) await close()
})
async function setup() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = 'thread-handoff-owner-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  const task = s.tasks.create({
    title: 'Keep this conversation',
    repositoryId: 'repo',
    agentId: 'agent',
    execution: 'main',
    objective: 'Implement the original request',
  })
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    status: 'review',
    sessionId: 'private-provider-session',
    sessionAgentId: 'old-fingerprint',
    contextUsage: { used: 400, limit: 500, updatedAt: new Date().toISOString() },
    nativeTodos: [{ id: 'todo', text: 'Finish the work', status: 'pending' }],
    messages: [
      ...task.messages,
      { id: 'answer', role: 'assistant', text: 'The first part is done.' },
    ],
    turns: [
      {
        id: 'old-turn',
        assistantId: 'answer',
        agentId: 'agent',
        provider: 'codex',
        model: 'old',
        status: 'completed',
        startedAt: new Date().toISOString(),
      },
    ],
  }))
  const post = (path: string, input: unknown, method = 'POST') =>
    fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  return { f, s, task, post }
}
it('changes the current harness while keeping history, checklist, files and old provider facts', async () => {
  const { f, s, task, post } = await setup()
  await writeFile(join(f.directory, 'hello.txt'), 'Uncommitted work\n')
  const before = s.store.task(task.id)
  const input = {
    id: task.id,
    requestId: randomUUID(),
    harness: defaultTaskHarness('claude'),
    stop: false,
  }
  const response = await post('/api/tasks/continue-harness', input)
  expect(await response.text()).toBe('{"ok":true}')
  expect(response.status).toBe(200)
  const changed = s.store.task(task.id)
  expect(changed.messages).toEqual(before.messages)
  expect(changed.turns).toEqual(before.turns)
  expect(changed.nativeTodos).toEqual(before.nativeTodos)
  expect(changed.sessionId).toBeUndefined()
  expect(changed.contextUsage).toBeUndefined()
  expect(lockedTaskProvider(changed, s.store.get().agents)).toBe('claude')
  expect(changed.harnessHandoff?.checkpoint).toMatch(/^[a-f0-9]{40}$/)
  expect(
    await s.git.command(f.directory, ['show', `${changed.harnessHandoff?.checkpoint}:hello.txt`]),
  ).toBe('Uncommitted work\n')
  expect((await post('/api/tasks/continue-harness', input)).status).toBe(200)
  expect(
    (await post('/api/tasks/continue-harness', { ...input, harness: defaultTaskHarness('codex') }))
      .status,
  ).toBe(409)
  expect(
    (
      await post(
        '/api/workspace',
        {
          collection: 'tasks',
          id: task.id,
          changes: { harness: { before: changed.harness, after: defaultTaskHarness('codex') } },
        },
        'PATCH',
      )
    ).status,
  ).toBe(409)
  const calls: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      calls.push(run)
      run.onText('Continued safely')
    },
  })
  const run = await s.tasks.start(task.id)
  await run.done
  expect(calls).toHaveLength(1)
  expect(calls[0].sessionId).toBeUndefined()
  expect(calls[0].prompt).toContain('Implement the original request')
  expect(calls[0].prompt).toContain('The first part is done.')
  expect(calls[0].prompt).toContain('Finish the work')
  expect(s.store.task(task.id).turns?.at(-1)?.provider).toBe('claude')
})
it('keeps completed turn recovery on its original harness until saving finishes', async () => {
  const { s, task, post } = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (provider) => provider.onText('Saved answer'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const snapshot = s.git.snapshot.bind(s.git)
  vi.spyOn(s.git, 'snapshot')
    .mockImplementationOnce(snapshot)
    .mockRejectedValueOnce(new Error('Change storage unavailable'))
    .mockImplementation(snapshot)
  await (
    await s.tasks.start(task.id)
  ).done
  const held = s.store.task(task.id)
  expect(held).toMatchObject({ status: 'review', runPhase: 'finalizing' })
  const input = {
    id: task.id,
    requestId: randomUUID(),
    harness: defaultTaskHarness('claude'),
    stop: false,
  }
  const blocked = await post('/api/tasks/continue-harness', input)
  expect(blocked.status).toBe(409)
  expect(await blocked.text()).toContain('Finish saving changes')
  expect(s.store.task(task.id)).toEqual(held)

  await (
    await s.tasks.start(task.id)
  ).done
  expect((await post('/api/tasks/continue-harness', input)).status).toBe(200)
  expect(s.store.task(task.id).messages).toEqual(held.messages)
  expect(run).toHaveBeenCalledOnce()
})

it('rejects queued input and computer fences, including forged client handoff fields', async () => {
  const { s, task, post } = await setup()
  const input = {
    id: task.id,
    requestId: randomUUID(),
    harness: defaultTaskHarness('claude'),
    stop: false,
  }
  s.store.updateTask(task.id, (task) => ({
    ...task,
    queue: [{ id: 'queued', role: 'user', text: 'Do this next', createdAt: '' }],
  }))
  expect((await post('/api/tasks/continue-harness', input)).status).toBe(409)
  expect(s.store.task(task.id).sessionId).toBe('private-provider-session')
  s.store.updateTask(task.id, (task) => ({
    ...task,
    queue: undefined,
    machineHandoff: { id: input.requestId, targetRuntimeId: 'other', state: 'moved' },
  }))
  expect((await post('/api/tasks/continue-harness', input)).status).toBe(409)
  await expect(s.tasks.start(task.id)).rejects.toThrow(/another computer/)
  expect(() => s.tasks.reviewUndoBackup(task.id, 'old-turn')).toThrow(/another computer/)
  await expect(s.tasks.restoreFile(task.id, 'hello.txt')).rejects.toThrow(/another computer/)
  expect(() => s.tasks.removeFeedback(task.id, 'old-message')).toThrow(/another computer/)
  await expect(s.tasks.send(task.id, 'new-message', 'Do not run twice')).rejects.toThrow(
    /another computer/,
  )
  expect(
    (
      await post(
        '/api/workspace',
        {
          collection: 'tasks',
          id: task.id,
          changes: {
            machineHandoff: { before: s.store.task(task.id).machineHandoff, after: null },
          },
        },
        'PATCH',
      )
    ).status,
  ).toBe(409)
})
it('waits for a stopped worker before changing its harness and keeps the partial reply', async () => {
  const { s, task, post } = await setup()
  let abortObserved = false
  let began!: () => void
  const started = new Promise<void>((resolve) => {
    began = resolve
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onText('Partial work before stop')
      began()
      await new Promise<void>((resolve) =>
        run.signal.addEventListener(
          'abort',
          () => {
            abortObserved = true
            resolve()
          },
          { once: true },
        ),
      )
    },
  })
  const active = await s.tasks.start(task.id)
  const stopped = active.done.then(
    () => undefined,
    (error: unknown) => error,
  )
  await started
  const denied = await post('/api/tasks/continue-harness', {
    id: task.id,
    requestId: randomUUID(),
    harness: defaultTaskHarness('claude'),
    stop: false,
  })
  expect(denied.status).toBe(409)
  expect(abortObserved).toBe(false)
  const response = await post('/api/tasks/continue-harness', {
    id: task.id,
    requestId: randomUUID(),
    harness: defaultTaskHarness('claude'),
    stop: true,
  })
  expect(response.status).toBe(200)
  expect(String(await stopped)).toContain('Cancelled by user')
  expect(abortObserved).toBe(true)
  expect(
    s.store
      .task(task.id)
      .messages.some((message) => message.text.includes('Partial work before stop')),
  ).toBe(true)
  expect(s.store.task(task.id).harness?.provider).toBe('claude')
  expect(s.store.task(task.id).status).toBe('review')
})
it('rechecks input after the stop boundary and preserves a racing message instead of leaving it behind', async () => {
  const { s, task, post } = await setup()
  const stop = s.tasks.stopForHandoff.bind(s.tasks)
  vi.spyOn(s.tasks, 'stopForHandoff').mockImplementation(async (...args) => {
    await stop(...args)
    s.store.updateTask(task.id, (task) => ({
      ...task,
      queue: [{ id: 'racing-input', role: 'user', text: 'Keep this late input', createdAt: '' }],
    }))
  })
  const response = await post('/api/tasks/continue-harness', {
    id: task.id,
    requestId: randomUUID(),
    harness: defaultTaskHarness('claude'),
    stop: false,
  })
  expect(response.status).toBe(409)
  expect(s.store.task(task.id).queue?.[0]?.text).toBe('Keep this late input')
  expect(s.store.task(task.id).harness?.provider ?? 'codex').toBe('codex')
  expect(s.store.task(task.id).harnessHandoff).toBeUndefined()
})

it('preserves unsent draft and draft attachments across interrupted harness handoffs and mixed-version retries', async () => {
  const { s, task, post } = await setup()
  const uploaded = await s.attachments.upload({
    id: randomUUID(),
    taskId: task.id,
    name: 'draft-notes.txt',
    data: Buffer.from('Unsent attachment bytes').toString('base64'),
  })
  s.store.updateTask(task.id, (current) => ({
    ...current,
    draft: 'Finish the remaining edge cases',
    draftPlan: true,
    draftAttachments: [uploaded.attachment],
  }))

  const requestId = randomUUID()
  const harness = defaultTaskHarness('claude')
  const firstInput = { id: task.id, requestId, harness, stop: true }
  const first = await post('/api/tasks/continue-harness', firstInput)
  expect(first.status).toBe(200)

  // Rollback compatibility: the stored receipt matches the legacy raw JSON hash.
  const receiptRow = s.db
    .prepare('SELECT value FROM documents WHERE id=?')
    .get(`harness-handoff:${requestId}`) as { value: string } | undefined
  expect(receiptRow?.value).toBe(
    createHash('sha256').update(JSON.stringify(firstInput)).digest('hex'),
  )

  // Retry after a lost reply where the client now sees an idle thread (stop: false)
  // and serializes harness fields in a different key order.
  const mixedVersionRetry = await post('/api/tasks/continue-harness', {
    stop: false,
    harness: {
      sandboxMode: harness.sandboxMode,
      approvalPolicy: harness.approvalPolicy,
      permission: harness.permission,
      instructions: harness.instructions,
      endpoint: harness.endpoint,
      reasoning: harness.reasoning,
      model: harness.model,
      provider: harness.provider,
    },
    requestId,
    id: task.id,
  })
  expect(mixedVersionRetry.status).toBe(200)

  // Conflicting harness or task ID for the same requestId still fails with 409.
  expect(
    (
      await post('/api/tasks/continue-harness', {
        id: task.id,
        requestId,
        harness: defaultTaskHarness('codex'),
        stop: false,
      })
    ).status,
  ).toBe(409)
  expect(
    (
      await post('/api/tasks/continue-harness', {
        id: 'other-task',
        requestId,
        harness,
        stop: false,
      })
    ).status,
  ).toBe(409)

  const after = s.store.task(task.id)
  expect(after.draft).toBe('Finish the remaining edge cases')
  expect(after.draftPlan).toBe(true)
  expect(after.draftAttachments).toEqual([uploaded.attachment])
  expect(s.attachments.read(task.id, uploaded.attachment.id).data).toBe(
    Buffer.from('Unsent attachment bytes').toString('base64'),
  )
})

it('coalesces concurrent duplicate harness handoffs and rejects conflicting in-flight requests', async () => {
  const { s, task, post } = await setup()
  const originalSnapshot = s.git.snapshot.bind(s.git)
  let releaseSnapshot!: () => void
  let snapshotStarted!: () => void
  const started = new Promise<void>((resolve) => {
    snapshotStarted = resolve
  })
  const hold = new Promise<void>((resolve) => {
    releaseSnapshot = resolve
  })
  const snapshotSpy = vi.spyOn(s.git, 'snapshot').mockImplementation(async (...args) => {
    snapshotStarted()
    await hold
    return originalSnapshot(...args)
  })

  const requestId = randomUUID()
  const input = { id: task.id, requestId, harness: defaultTaskHarness('claude'), stop: false }
  const first = post('/api/tasks/continue-harness', input)
  await started
  const duplicate = post('/api/tasks/continue-harness', input)
  const conflict = await post('/api/tasks/continue-harness', {
    ...input,
    harness: defaultTaskHarness('codex'),
  })
  expect(conflict.status).toBe(409)
  releaseSnapshot()
  const [firstRes, duplicateRes] = await Promise.all([first, duplicate])
  expect(firstRes.status).toBe(200)
  expect(duplicateRes.status).toBe(200)
  expect(snapshotSpy).toHaveBeenCalledTimes(1)
  expect(s.store.task(task.id).harness?.provider).toBe('claude')
})

it('reconciles attachment metadata in portableThread, guards missing draft attachments, and tolerates missing legacy history attachments', async () => {
  const { s, task } = await setup()
  const draftUpload = await s.attachments.upload({
    id: randomUUID(),
    taskId: task.id,
    name: 'plan.txt',
    data: Buffer.from('Actual draft bytes').toString('base64'),
  })
  const staleMetadata = { ...draftUpload.attachment, size: 1 }
  s.store.updateTaskHistory(task.id, (current) => ({
    ...current,
    draft: 'Carry this draft',
    draftPlan: true,
    // Simulate drifted size + duplicate entry from an older runtime, plus a missing legacy message attachment.
    draftAttachments: [staleMetadata, staleMetadata],
    messages: [
      ...current.messages,
      {
        id: 'legacy-fork-msg',
        role: 'user',
        text: 'Message with a pruned legacy attachment',
        attachments: [
          {
            id: randomUUID(),
            name: 'deleted-source.txt',
            mime: 'text/plain',
            size: 10,
          },
        ],
      },
    ],
  }))

  const portable = portableThread(s, task.id)
  expect(portable.draft).toBe('Carry this draft')
  expect(portable.draftPlan).toBe(true)
  expect(portable.draftAttachments).toHaveLength(1)
  expect(portable.draftAttachments?.[0]).toEqual({
    ...draftUpload.attachment,
    size: Buffer.byteLength('Actual draft bytes'),
  })
  expect(portable.messages.at(-1)?.text).toBe('Message with a pruned legacy attachment')
  expect(portable.messages.at(-1)?.attachments).toEqual([])

  // Missing unsent draft attachment must fail clearly rather than silently dropping user input.
  s.store.updateTask(task.id, (current) => ({
    ...current,
    draftAttachments: [
      { id: randomUUID(), name: 'missing-draft.png', mime: 'image/png', size: 42 },
    ],
  }))
  expect(() => portableThread(s, task.id)).toThrow(/missing-draft\.png/)
})

it('preserves unsent draft and multiple attachments with drifted metadata across an interrupted computer handoff retry', async () => {
  const previousRoot = process.env.DOVO_DATA_ROOT
  const transferRoot = await mkdtemp(join(tmpdir(), 'dovo-handoff-e2e-'))
  process.env.DOVO_DATA_ROOT = transferRoot
  cleanups.push(async () => {
    if (previousRoot === undefined) delete process.env.DOVO_DATA_ROOT
    else process.env.DOVO_DATA_ROOT = previousRoot
    await rm(transferRoot, { recursive: true, force: true })
  })

  const f = await fixture()
  cleanups.push(f.cleanup)
  const ownerToken = 'cross-computer-handoff-token-at-least-32-characters'
  const source = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  const target = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  cleanups.push(source.close, target.close)

  source.services.store.update(() => f.workspace)
  source.services.retrievalPeers.register('owner', {
    sessionId: 'handoff-e2e',
    peers: [
      {
        id: target.services.runtimeId,
        name: 'Destination',
        connection: {
          address: `http://127.0.0.1:${target.port}`,
          token: ownerToken,
          runtimeId: target.services.runtimeId,
        },
      },
    ],
  })

  const task = source.services.tasks.create({
    title: 'Move draft across computers',
    repositoryId: 'repo',
    agentId: '',
    execution: 'main',
    objective: 'Initial work',
  })
  const firstDraftFile = await source.services.attachments.upload({
    id: randomUUID(),
    taskId: task.id,
    name: 'notes.txt',
    data: Buffer.from('Draft attachment one').toString('base64'),
  })
  const secondDraftFile = await source.services.attachments.upload({
    id: randomUUID(),
    taskId: task.id,
    name: 'diagram.bin',
    data: Buffer.from('Second draft attachment payload').toString('base64'),
  })
  source.services.store.updateTaskHistory(task.id, (current) => ({
    ...current,
    status: 'review',
    draft: 'Continue this unsent follow-up on Desktop',
    draftPlan: true,
    // Include drifted size on the first attachment to verify portableThread reconciliation end to end.
    draftAttachments: [{ ...firstDraftFile.attachment, size: 1 }, secondDraftFile.attachment],
    messages: [
      ...current.messages,
      { id: 'reply-1', role: 'assistant', text: 'First step finished.' },
    ],
  }))

  // Interrupt activation until explicitly restored so recovery must retry idempotently.
  const activateSpy = vi
    .spyOn(target.services.projectTransfers, 'activate')
    .mockImplementation(() => {
      throw new Error('Activation reply lost')
    })

  const postSource = (path: string, body: unknown) =>
    fetch(`http://127.0.0.1:${source.port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  const transferId = randomUUID()
  const started = await postSource('/api/scm/project-transfer/start', {
    id: transferId,
    repositoryId: 'repo',
    targetId: target.services.runtimeId,
    ignoredFiles: [],
    handoff: { taskId: task.id, stop: false },
  })
  expect(started.status).toBe(200)
  await waitForRuntime(() =>
    expect(source.services.projectTransfers.list()[0]?.state).toBe('failed'),
  )
  expect(source.services.store.task(task.id).machineHandoff?.state).toBe('moved')
  expect(target.services.store.get().tasks).toHaveLength(1)
  expect(target.services.store.get().tasks[0]?.machineHandoff?.state).toBe('staged')

  activateSpy.mockRestore()
  const retried = await postSource('/api/scm/project-transfer/retry', { id: transferId })
  expect(retried.status).toBe(200)
  await waitForRuntime(() =>
    expect(source.services.projectTransfers.list()[0]?.state).toBe('completed'),
  )

  expect(target.services.store.get().tasks).toHaveLength(1)
  const targetTaskId = source.services.projectTransfers.list()[0]!.targetTaskId!
  const received = target.services.store.task(targetTaskId)
  expect(received.machineHandoff).toBeUndefined()
  expect(received.draft).toBe('Continue this unsent follow-up on Desktop')
  expect(received.draftPlan).toBe(true)
  expect(received.draftAttachments).toHaveLength(2)
  expect(received.draftAttachments?.[0]?.id).not.toBe(firstDraftFile.attachment.id)
  expect(received.draftAttachments?.[1]?.id).not.toBe(secondDraftFile.attachment.id)
  expect(
    target.services.attachments.read(received.id, received.draftAttachments![0]!.id).data,
  ).toBe(Buffer.from('Draft attachment one').toString('base64'))
  expect(
    target.services.attachments.read(received.id, received.draftAttachments![1]!.id).data,
  ).toBe(Buffer.from('Second draft attachment payload').toString('base64'))
})
