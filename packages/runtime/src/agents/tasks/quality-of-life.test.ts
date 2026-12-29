import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdir, readFile, rm, stat, lstat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startRuntime } from '../../index'
import { fixture } from '../../testing/fixture'
import { deferred, runtimeIntegration, waitForRuntime } from '../../testing/integration'
import { exec } from '../../process'
import { randomUUID } from 'node:crypto'
import { Effect } from 'effect'
import { agentTurnSettings, defaultTaskHarness, resolveTaskAgent } from '@dovo/protocol'
import type { AgentAdapter, AgentRun } from '../execution/types'
import { HttpError } from '../../errors'

vi.setConfig(runtimeIntegration)

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
async function setup() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const ownerToken = 'quality-test-owner-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.commands.save({ ...s.commands.get(), shell: '/bin/sh', shellArgs: [] })
  s.store.update(() => f.workspace)
  const call = async (path: string, input: unknown) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }
  return { f, s, call }
}
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

it('retries an attachment-only turn with its access and clears settings from the previous model', async () => {
  const { s, call } = await setup()
  const task = s.tasks.create({
    title: 'Attachment retry',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: '',
  })
  const { attachment } = await s.attachments.upload({
    id: randomUUID(),
    taskId: task.id,
    name: 'request.txt',
    data: Buffer.from('Read this file.').toString('base64'),
  })
  const agent = resolveTaskAgent(task, s.store.get().agents)!
  const runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onText('Done')
    },
  })
  const turnSettings = agentTurnSettings(
    {
      ...agent,
      model: 'old-model',
      reasoning: 'xhigh',
      serviceTier: 'priority',
      permission: 'read-only',
    },
    true,
  )
  expect(
    (
      await call('/api/tasks/message', {
        id: task.id,
        messageId: 'attachment-only',
        text: '',
        attachmentIds: [attachment.id],
        turnSettings,
      })
    ).status,
  ).toBe(200)
  await waitForRuntime(() => {
    expect(s.store.task(task.id).status).toBe('review')
    expect(s.store.task(task.id).activeRunId).toBeUndefined()
  })
  const turnId = s.store.task(task.id).turns![0]!.id
  expect((await call('/api/tasks/retry', { id: task.id, turnId, model: 'new-model' })).status).toBe(
    200,
  )
  await waitForRuntime(() => expect(runs).toHaveLength(2))
  expect(runs[1]).toMatchObject({
    agent: { model: 'new-model', reasoning: '', permission: 'read-only' },
    attachments: [expect.objectContaining({ id: attachment.id })],
  })
  expect(runs[1]?.agent.serviceTier).toBeUndefined()
  expect(resolveTaskAgent(s.store.task(task.id), s.store.get().agents)?.permission).toBe(
    agent.permission,
  )
})

it('starts an active-thread fork at committed HEAD with conversation, settings and independent attachments', async () => {
  const { s, call } = await setup()
  const source = s.tasks.create({
    title: 'Source',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Original request',
    agentOverrides: { model: 'same-model' },
  })
  const cwd = await s.checkouts.directory(source.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  await writeFile(join(cwd, 'hello.txt'), 'committed in source worktree\n')
  await exec('git', ['add', 'hello.txt'], { cwd })
  await exec('git', ['commit', '-qm', 'Source worktree commit'], { cwd })
  const head = (await exec('git', ['rev-parse', 'HEAD'], { cwd })).stdout.trim()
  let finishSource: (() => void) | undefined
  const sourceRunning = new Promise<void>((resolve) => {
    finishSource = resolve
  })
  const forkPrompts: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run: async (run) => {
      if (run.cwd === cwd) {
        run.onPromptAccepted?.()
        await sourceRunning
      } else forkPrompts.push(run.prompt)
    },
  })
  const running = await s.tasks.start(source.id)
  try {
    await vi.waitFor(() => expect(s.store.task(source.id).runPhase).toBe('provider'))
    await writeFile(join(cwd, 'hello.txt'), 'uncommitted source edit\n')
    await writeFile(join(cwd, 'untracked.txt'), 'source only\n')
    const file = await s.attachments.upload({
      id: randomUUID(),
      taskId: source.id,
      name: 'context.txt',
      data: Buffer.from('attachment context').toString('base64'),
    })
    s.store.updateTaskHistory(source.id, (task) => ({
      ...task,
      messages: task.messages.map((message, index) =>
        index === 0 ? { ...message, attachments: [file.attachment] } : message,
      ),
    }))
    const before = s.store.task(source.id)
    const forkId = randomUUID()
    const input = {
      id: source.id,
      forkId,
      text: 'New direction',
      attachmentIds: [file.attachment.id],
    }
    const result = await call('/api/tasks/start-fork', input)
    expect(result.status).toBe(200)
    expect(result.body.id).toBe(forkId)
    await vi.waitFor(() => expect(forkPrompts).toHaveLength(1))
    const fork = s.store.task(forkId)
    expect(fork).toMatchObject({
      execution: 'worktree',
      agentId: source.agentId,
      agentOverrides: { model: 'same-model' },
      forkedFrom: { taskId: source.id, head },
    })
    expect(forkPrompts[0]).toContain('Original request')
    expect(forkPrompts[0]).toContain('New direction')
    expect(fork.sessionId).toBeUndefined()
    expect(fork.forkedFrom?.snapshot).toBeUndefined()
    expect(fork.messages.slice(0, before.messages.length).map((message) => message.text)).toEqual(
      before.messages.map((message) => message.text),
    )
    expect(
      fork.messages.some((message) => message.id === forkId && message.text === 'New direction'),
    ).toBe(true)
    const forkCwd = await s.checkouts.directory(forkId)
    cleanups.push(() => rm(forkCwd, { recursive: true, force: true }))
    expect(forkCwd).not.toBe(cwd)
    expect(await readFile(join(forkCwd, 'hello.txt'), 'utf8')).toBe(
      'committed in source worktree\n',
    )
    expect(await exists(join(forkCwd, 'untracked.txt'))).toBe(false)
    expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('uncommitted source edit\n')
    expect(s.store.task(source.id).status).toBe('running')
    expect(s.store.task(source.id).activeRunId).toBe(before.activeRunId)
    expect(s.store.task(source.id).queue).toEqual(before.queue)
    const copied = fork.messages.find((message) => message.id === forkId)?.attachments?.[0]
    expect(copied?.id).not.toBe(file.attachment.id)
    expect(s.attachments.read(forkId, copied?.id ?? '').data).toBe(
      Buffer.from('attachment context').toString('base64'),
    )
    // Earlier forks have no request fingerprint and still compare their copied input.
    s.store.updateTask(forkId, (task) => ({
      ...task,
      forkedFrom: task.forkedFrom && { ...task.forkedFrom, startFingerprint: undefined },
    }))
    expect((await call('/api/tasks/start-fork', input)).status).toBe(200)
    expect(forkPrompts).toHaveLength(1)
    expect(
      s.store.get().tasks.filter((task) => task.forkedFrom?.taskId === source.id),
    ).toHaveLength(1)
    expect(
      (await call('/api/tasks/start-fork', { ...input, text: 'Different input' })).status,
    ).toBe(409)
  } finally {
    finishSource?.()
    await running.done
  }
})

it.each(['archive', 'delete'] as const)(
  'does not start a fork when the source changes during Git preparation: %s',
  async (action) => {
    const { f, s, call } = await setup()
    const source = s.tasks.create({
      title: 'Source',
      agentId: 'agent',
      repositoryId: 'repo',
      execution: 'main',
      objective: '',
    })
    const forkId = randomUUID()
    let inspected!: () => void
    let release!: () => void
    const preparing = new Promise<void>((resolve) => (inspected = resolve))
    const pending = new Promise<void>((resolve) => (release = resolve))
    const command = s.git.command.bind(s.git)
    vi.spyOn(s.git, 'command').mockImplementation(async (cwd, args, ...options) => {
      const result = await command(cwd, args, ...options)
      if (args[0] === 'update-ref' && args[1] === `refs/dovo/forks/${forkId}/head`) {
        inspected()
        await pending
      }
      return result
    })
    const run = vi.fn<AgentAdapter['run']>(async () => {})
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
    const starting = call('/api/tasks/start-fork', {
      id: source.id,
      forkId,
      text: 'Do not launch',
      attachmentIds: [],
    })
    try {
      await preparing
      expect((await call('/api/tasks/lifecycle', { id: source.id, action })).status).toBe(200)
    } finally {
      release()
      await starting
    }
    expect((await starting).status).toBe(409)
    expect(s.store.get().tasks.some((task) => task.id === forkId)).toBe(false)
    expect(run).not.toHaveBeenCalled()
    expect(await exists(join(f.directory, 'hello.txt'))).toBe(true)
  },
)

it('replays a committed fork with attachments after the source is deleted', async () => {
  const { s, call } = await setup()
  const source = s.tasks.create({
    title: 'Source',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'main',
    objective: '',
  })
  const { attachment } = await s.attachments.upload({
    id: randomUUID(),
    taskId: source.id,
    name: 'input.txt',
    data: Buffer.from('Fork input').toString('base64'),
  })
  const forkId = randomUUID()
  const input = { id: source.id, forkId, text: 'Continue', attachmentIds: [attachment.id] }
  const run = vi.fn<AgentAdapter['run']>(async (turn) => turn.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  expect(await call('/api/tasks/start-fork', input)).toMatchObject({
    status: 200,
    body: { id: forkId },
  })
  await waitForRuntime(() => expect(s.store.taskSummary(forkId).status).toBe('review'))
  const cwd = await s.checkouts.directory(forkId)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect((await call('/api/tasks/lifecycle', { id: source.id, action: 'delete' })).status).toBe(200)
  expect(await call('/api/tasks/start-fork', input)).toMatchObject({
    status: 200,
    body: { id: forkId },
  })
  expect(
    (await call('/api/tasks/start-fork', { ...input, attachmentIds: [randomUUID()] })).status,
  ).toBe(409)
  expect(run).toHaveBeenCalledOnce()
  const copied = s.store.task(forkId).messages.find((message) => message.id === forkId)
    ?.attachments?.[0]
  expect(copied).toBeDefined()
  expect(s.attachments.read(forkId, copied!.id).data).toBe(
    Buffer.from('Fork input').toString('base64'),
  )
})

it('does not recreate a deleted fork on a late retry', async () => {
  const { s, call } = await setup()
  const source = s.tasks.create({
    title: 'Source',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'main',
    objective: '',
  })
  const forkId = randomUUID()
  const input = { id: source.id, forkId, text: 'Start once', attachmentIds: [] }
  const run = vi.fn<AgentAdapter['run']>(async (turn) => turn.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  expect((await call('/api/tasks/start-fork', input)).status).toBe(200)
  await waitForRuntime(() => expect(s.store.taskSummary(forkId).status).toBe('review'))
  const cwd = await s.checkouts.directory(forkId)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect((await call('/api/tasks/lifecycle', { id: forkId, action: 'delete' })).status).toBe(200)
  expect((await call('/api/tasks/start-fork', input)).status).toBe(409)
  expect(s.store.get().tasks.some((task) => task.id === forkId)).toBe(false)
  expect(run).toHaveBeenCalledOnce()
})

it.skipIf(process.platform === 'win32')(
  'discards a dangling symlink without following it',
  async () => {
    const { f, s, call } = await setup()
    const task = s.tasks.create({
      title: 'Restore file',
      agentId: 'agent',
      repositoryId: 'repo',
      objective: '',
      execution: 'main',
    })
    await symlink('missing', join(f.directory, 'dangling'))
    const response = await call('/api/tasks/file/restore', { id: task.id, path: 'dangling' })
    expect(response.status).toBe(200)
    await expect(lstat(join(f.directory, 'dangling'))).rejects.toHaveProperty('code', 'ENOENT')
  },
)
it('rejects legacy whole-turn restore requests and preserves later work', async () => {
  const { f, s, call } = await setup()
  await writeFile(join(f.directory, 'gone.txt'), 'will be deleted\n')
  await exec('git', ['add', 'gone.txt'], { cwd: f.directory })
  const task = s.tasks.create({
    title: 'Undo',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: 'Change files',
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run: async (run) => {
      await writeFile(join(run.cwd, 'hello.txt'), 'agent edit\n')
      await writeFile(join(run.cwd, 'new.txt'), 'created\n')
      await rm(join(run.cwd, 'gone.txt'))
    },
  })
  await (
    await s.tasks.start(task.id)
  ).done
  const turnId = s.store.task(task.id).turns?.at(-1)?.id ?? ''

  const preview = await call('/api/tasks/file/preview', { id: task.id, path: 'hello.txt', turnId })
  expect(preview.status).toBe(200)
  expect(preview.body).toMatchObject({
    before: { text: 'original\n' },
    after: { text: 'agent edit\n' },
  })
  expect(
    (await call('/api/tasks/file/preview', { id: task.id, path: '../outside', turnId })).status,
  ).toBe(404)
  expect(
    (await call('/api/tasks/file/preview', { id: task.id, path: '.gitignore', turnId })).status,
  ).toBe(404)
  expect(
    (await call('/api/tasks/file/preview', { id: task.id, path: 'hello.txt', turnId: 'missing' }))
      .status,
  ).toBe(404)
  const head = (await exec('git', ['rev-parse', 'HEAD'], { cwd: f.directory })).stdout
  const staged = (await exec('git', ['diff', '--cached', '--name-only'], { cwd: f.directory }))
    .stdout
  await writeFile(join(f.directory, 'new.txt'), 'created and edited\n')
  await writeFile(join(f.directory, 'later.txt'), 'another thread\n')
  for (const direction of ['undo', 'redo']) {
    expect((await call('/api/tasks/turn/restore', { id: task.id, turnId, direction })).status).toBe(
      410,
    )
  }
  expect(await readFile(join(f.directory, 'later.txt'), 'utf8')).toBe('another thread\n')
  expect(await readFile(join(f.directory, 'new.txt'), 'utf8')).toBe('created and edited\n')
  expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('agent edit\n')
  expect(await exists(join(f.directory, 'gone.txt'))).toBe(false)
  expect((await exec('git', ['rev-parse', 'HEAD'], { cwd: f.directory })).stdout).toBe(head)
  expect(
    (await exec('git', ['diff', '--cached', '--name-only'], { cwd: f.directory })).stdout,
  ).toBe(staged)
})

it('previews text files up to 100 MB while preserving the 1 MB editing limit', async () => {
  const { f, s, call } = await setup()
  const task = s.tasks.create({
    title: 'Large files',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: '',
  })
  const contents = 'é'.repeat(50 * 1024 * 1024)
  await writeFile(join(f.directory, 'large.txt'), contents)
  const preview = await call('/api/tasks/files/read', { id: task.id, path: 'large.txt' })
  expect(preview.status).toBe(200)
  expect(preview.body).toEqual({ path: 'large.txt', contents })
  const write = await call('/api/tasks/files/write', {
    id: task.id,
    path: 'large.txt',
    contents: 'small',
    expectedContents: 'small',
  })
  expect(write.status).toBe(413)
  expect(await readFile(join(f.directory, 'large.txt'), 'utf8')).toBe(contents)
  await writeFile(join(f.directory, 'large.txt'), contents + 'x')
  expect((await call('/api/tasks/files/read', { id: task.id, path: 'large.txt' })).status).toBe(413)
  await writeFile(join(f.directory, 'binary.txt'), 'text\0binary')
  expect((await call('/api/tasks/files/read', { id: task.id, path: 'binary.txt' })).status).toBe(
    415,
  )
})

it('runs a chat command in the task terminal, lists files for mentions, and removes unsent comments', async () => {
  const { f, s, call } = await setup()
  await writeFile(join(f.directory, 'notes.md'), 'untracked\n')
  const task = s.tasks.create({
    title: 'Tools',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: '',
  })
  const files = await call('/api/tasks/files', { id: task.id, query: 'not' })
  expect(files.body.files).toEqual(['notes.md'])
  const listed = await call('/api/tasks/files/list', { id: task.id })
  expect(listed.status).toBe(200)
  expect(listed.body.files).toContain('notes.md')
  const preview = await call('/api/tasks/files/read', { id: task.id, path: 'notes.md' })
  expect(preview.body).toEqual({ path: 'notes.md', contents: 'untracked\n' })
  const written = await call('/api/tasks/files/write', {
    id: task.id,
    path: 'notes.md',
    expectedContents: 'untracked\n',
    contents: 'edited\n',
  })
  expect(written.body).toEqual({ path: 'notes.md', contents: 'edited\n' })
  expect(await readFile(join(f.directory, 'notes.md'), 'utf8')).toBe('edited\n')
  expect(
    (
      await call('/api/tasks/files/write', {
        id: task.id,
        path: 'notes.md',
        expectedContents: 'untracked\n',
        contents: 'stale edit\n',
      })
    ).status,
  ).toBe(409)
  expect((await call('/api/tasks/files/read', { id: task.id, path: '../outside' })).status).toBe(
    400,
  )

  const first = await call('/api/terminals/run', {
    taskId: task.id,
    command: 'printf dovo-ran > ran.txt',
  })
  expect(first.status).toBe(200)
  expect(
    s.activity
      .list('', 'task-activity', 0, task.id)
      .events.filter((event) => event.summary === 'Terminal command'),
  ).toHaveLength(0)
  const again = await call('/api/terminals/run', { taskId: task.id, command: 'true' })
  // The same open terminal is reused.
  expect(again.body.id).toBe(first.body.id)
  const separate = await call('/api/terminals/run', {
    taskId: task.id,
    command: 'true',
    newTerminal: true,
  })
  expect(separate.status).toBe(200)
  const commandEvents = s.activity
    .list('', 'task-activity', 0, task.id)
    .events.filter((event) => event.summary === 'Terminal command')
  expect(commandEvents).toHaveLength(1)
  expect(JSON.parse(commandEvents[0]!.payload)).toMatchObject({
    terminalCommand: true,
    presentation: { kind: 'command', input: 'true' },
  })
  expect(separate.body.id).not.toBe(first.body.id)
  await vi.waitFor(
    async () => expect(await readFile(join(f.directory, 'ran.txt'), 'utf8')).toBe('dovo-ran'),
    {
      timeout: 5000,
    },
  )

  s.store.updateTask(task.id, (value) => ({
    ...value,
    files: [{ path: 'hello.txt', before: 'original\n', after: 'original\n', viewed: false }],
  }))
  expect(
    (
      await call('/api/tasks/feedback', {
        id: task.id,
        path: 'hello.txt',
        side: 'additions',
        start: 1,
        end: 1,
        excerpt: 'original',
        body: 'Rename this',
      })
    ).status,
  ).toBe(200)
  const comment = s.store.task(task.id).messages.at(-1)
  expect(comment?.diffComment?.body).toBe('Rename this')
  expect(
    (await call('/api/tasks/feedback/remove', { id: task.id, messageId: comment?.id })).status,
  ).toBe(200)
  expect(s.store.task(task.id).messages.some((message) => message.id === comment?.id)).toBe(false)
})

it('moves a task into its own worktree with its uncommitted changes, and back', async () => {
  const { f, s, call } = await setup()
  await exec('git', ['branch', '-M', 'main'], { cwd: f.directory })
  const task = s.tasks.create({
    title: 'Handoff',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: 'Work',
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run: async () => {},
  })
  await (
    await s.tasks.start(task.id)
  ).done
  // Uncommitted work of every kind: modified, staged new file, untracked file.
  await writeFile(join(f.directory, 'hello.txt'), 'edited in place\n')
  await writeFile(join(f.directory, 'staged.txt'), 'staged\n')
  await exec('git', ['add', 'staged.txt'], { cwd: f.directory })
  await writeFile(join(f.directory, 'untracked.txt'), 'untracked\n')

  const moved = await call('/api/tasks/handoff', { id: task.id, target: 'worktree' })
  expect(moved.status).toBe(200)
  const worktree = String(moved.body.cwd)
  cleanups.push(() => rm(worktree, { recursive: true, force: true }))
  expect(worktree).not.toBe(f.directory)
  expect(s.store.task(task.id).execution).toBe('worktree')
  expect(await readFile(join(worktree, 'hello.txt'), 'utf8')).toBe('edited in place\n')
  expect(await readFile(join(worktree, 'untracked.txt'), 'utf8')).toBe('untracked\n')
  expect(
    (await exec('git', ['diff', '--cached', '--name-only'], { cwd: worktree })).stdout.trim(),
  ).toBe('staged.txt')
  // The project folder is clean again; the applied recovery copy stays addressable.
  expect((await exec('git', ['status', '--porcelain'], { cwd: f.directory })).stdout).toBe('')
  expect((await exec('git', ['stash', 'list'], { cwd: f.directory })).stdout).toContain(
    'dovo: move task',
  )
  expect(s.store.task(task.id).messages.at(-1)?.text).toContain(
    'Changes are already applied; a recovery copy remains',
  )

  const back = await call('/api/tasks/handoff', { id: task.id, target: 'main' })
  expect(back.status).toBe(200)
  const branch = (
    await exec('git', ['branch', '--show-current'], { cwd: f.directory })
  ).stdout.trim()
  expect(branch).toBe(s.store.task(task.id).checkoutBranch)
  expect(branch).not.toBe('main')
  expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('edited in place\n')
  expect(await exists(worktree)).toBe(false)
  expect(s.store.task(task.id).execution).toBe('main')
  expect(s.store.task(task.id).messages.at(-1)?.text).toContain('moved this task back')
})
it('reports the recoverable stash when handoff removal and rollback both fail', async () => {
  const { f, s, call } = await setup()
  const task = s.tasks.create({
    title: 'Rollback',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: 'Work',
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run: async () => {},
  })
  await (
    await s.tasks.start(task.id)
  ).done
  const moved = await call('/api/tasks/handoff', { id: task.id, target: 'worktree' })
  expect(moved.status).toBe(200)
  const cwd = String(moved.body.cwd)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  await writeFile(join(cwd, 'hello.txt'), 'Keep my edits\n')
  const command = s.git.command.bind(s.git)
  vi.spyOn(s.git, 'command').mockImplementation(async (directory, args) => {
    if (args[0] === 'worktree' && args[1] === 'remove') throw new Error('Locked file')
    if (args[0] === 'stash' && args[1] === 'apply') throw new Error('Rollback failed')
    return command(directory, args)
  })
  const result = await call('/api/tasks/handoff', { id: task.id, target: 'main' })
  expect(result.status).toBe(409)
  expect(result.body.error).toContain(`safe in Git ref refs/dovo/handoff/${task.id}/`)
  expect(result.body.error).toContain('Rollback failed')
  expect((await exec('git', ['stash', 'list'], { cwd: f.directory })).stdout).toContain(
    'dovo: move task',
  )
})

it('adds a mentioned skill to that turn’s prompt even when it is not enabled', async () => {
  const { f, s } = await setup()
  s.store.update((workspace) => ({
    ...workspace,
    repositories: workspace.repositories.map((repository) => ({
      ...repository,
      resources: {
        mcpServers: [],
        skills: [
          {
            name: 'release-notes',
            description: 'Write release notes',
            enabled: false,
            content: 'Group changes by user impact.',
          },
        ],
      },
    })),
  }))
  const prompts: string[] = []
  const instructions: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run: async (run) => {
      prompts.push(run.prompt)
      instructions.push(run.agent.instructions)
    },
  })
  const task = s.tasks.create({
    title: 'Notes',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: '/release-notes for this week',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(prompts[0]).toContain('Group changes by user impact.')
  // Disabled skills stay out of the agent's standing instructions.
  expect(instructions[0]).not.toContain('Group changes by user impact.')
  // A fresh provider session receives saved history, but must not reactivate an old skill.
  s.store.updateTask(task.id, (current) => ({ ...current, sessionId: undefined }))
  await s.tasks.send(task.id, 'new-input', 'Explain the result without invoking that skill')
  await waitForRuntime(() => expect(s.store.task(task.id).activeRunId).toBeUndefined())
  expect(prompts[1]).toContain('/release-notes for this week')
  expect(prompts[1]).not.toContain('Group changes by user impact.')
  expect(f.directory).toBeTruthy()
})

it('reverts one file, forks from a turn with its files, retries, and marks review requests', async () => {
  const { f, s, call } = await setup()
  const prompts: string[] = []
  let attempt = 0
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run: async (run) => {
      prompts.push(run.prompt)
      attempt++
      await writeFile(join(run.cwd, 'hello.txt'), `attempt ${attempt}\n`)
      await writeFile(join(run.cwd, 'other.txt'), `other ${attempt}\n`)
    },
  })
  const task = s.tasks.create({
    title: 'Many',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: 'Edit',
  })
  const snapshotStarted = deferred<string>()
  const resumeSnapshot = deferred<void>()
  const saveSnapshot = s.git.turnAfterSnapshot.bind(s.git)
  vi.spyOn(s.git, 'turnAfterSnapshot').mockImplementationOnce(async (cwd, turnId) => {
    snapshotStarted.resolve(turnId)
    await resumeSnapshot.promise
    return saveSnapshot(cwd, turnId)
  })
  const started = await s.tasks.start(task.id)
  try {
    const finalizing = await snapshotStarted.promise
    const count = s.store.get().tasks.length
    const early = await call('/api/tasks/fork', { id: task.id, turnId: finalizing })
    expect(early.status).toBe(409)
    expect(early.body.error).toMatch(/still saving its file snapshot/)
    expect(s.store.get().tasks).toHaveLength(count)
  } finally {
    resumeSnapshot.resolve()
    await started.done
  }
  const turnId = s.store.task(task.id).turns?.at(-1)?.id ?? ''

  await writeFile(join(f.directory, 'later.txt'), 'created after the turn')
  const outside = await call('/api/tasks/file/restore', { id: task.id, path: 'later.txt', turnId })
  expect(outside.status).toBe(409)
  expect(await readFile(join(f.directory, 'later.txt'), 'utf8')).toBe('created after the turn')
  await rm(join(f.directory, 'later.txt'))

  // One file back to before the turn; the other keeps the agent's edit.
  expect(
    (await call('/api/tasks/file/restore', { id: task.id, path: 'hello.txt', turnId })).status,
  ).toBe(200)
  expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('original\n')
  expect(await readFile(join(f.directory, 'other.txt'), 'utf8')).toBe('other 1\n')
  // Discard to the last commit: the untracked file disappears.
  expect((await call('/api/tasks/file/restore', { id: task.id, path: 'other.txt' })).status).toBe(
    200,
  )
  expect(await exists(join(f.directory, 'other.txt'))).toBe(false)

  // Fork from the turn: a draft with the conversation, in a worktree holding that turn's files.
  const forked = await call('/api/tasks/fork', { id: task.id, turnId })
  expect(forked.status).toBe(200)
  const fork = s.store.task(String(forked.body.id))
  expect(fork).toMatchObject({ status: 'draft', execution: 'worktree' })
  expect(fork.messages.map((message) => message.role)).toEqual(['user', 'assistant'])
  expect(forked.body.messageId).toBe(fork.messages[1]?.id)
  expect(fork.forkedFrom?.messageId).toBe(fork.messages[1]?.id)
  const forkCwd = await s.checkouts.directory(fork.id)
  cleanups.push(() => rm(forkCwd, { recursive: true, force: true }))
  expect(await readFile(join(forkCwd, 'hello.txt'), 'utf8')).toBe('attempt 1\n')
  expect(await readFile(join(forkCwd, 'other.txt'), 'utf8')).toBe('other 1\n')
  expect(s.store.task(fork.id).forkedFrom?.snapshot).toBeUndefined()

  // Try again with another model: the request is repeated and the model override is set.
  expect((await call('/api/tasks/retry', { id: task.id, turnId, model: 'gpt-other' })).status).toBe(
    200,
  )
  await vi.waitFor(() => expect(s.store.task(task.id).status).not.toBe('running'), {
    timeout: 10000,
  })
  expect(s.store.task(task.id).agentOverrides?.model).toBe('gpt-other')
  expect(prompts.at(-1)).toContain('Try this again using the current files')
  expect(prompts.at(-1)).toContain('Edit')

  // A review request carries the review instructions in the prompt.
  expect(
    (
      await call('/api/tasks/message', {
        id: task.id,
        messageId: 'review-1',
        text: 'Review the changes so far.',
        review: true,
      })
    ).status,
  ).toBe(200)
  await vi.waitFor(() => expect(prompts).toHaveLength(3), { timeout: 10000 })
  expect(prompts.at(-1)).toContain('Review mode:')
})

it('starts empty threads in an existing worktree or forks its current files independently', async () => {
  const { s, call } = await setup()
  const source = s.tasks.create({
    title: 'Source',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Prepare',
  })
  const cwd = await s.checkouts.directory(source.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  const branch = (await exec('git', ['branch', '--show-current'], { cwd })).stdout.trim()
  s.store.updateTask(source.id, (task) => ({ ...task, checkoutBranch: branch }))
  await writeFile(join(cwd, 'hello.txt'), 'unsent edits\n')
  await writeFile(join(cwd, 'untracked.txt'), 'new file\n')
  const head = (await exec('git', ['rev-parse', 'HEAD'], { cwd })).stdout.trim()
  const reused = await call('/api/tasks/worktree-thread', { id: source.id, mode: 'reuse' })
  expect(reused.status).toBe(200)
  const next = s.store.task(String(reused.body.id))
  expect(next).toMatchObject({ messages: [], status: 'draft', existingWorktreePath: cwd })
  expect(await s.checkouts.directory(next.id)).toBe(cwd)
  const forked = await call('/api/tasks/worktree-thread', { id: source.id, mode: 'fork' })
  expect(forked.status).toBe(200)
  const fork = s.store.task(String(forked.body.id))
  expect(fork).toMatchObject({
    messages: [],
    status: 'draft',
    forkedFrom: { head, taskId: source.id },
  })
  await writeFile(join(cwd, 'hello.txt'), 'later source edit\n')
  s.store.updateTaskHistory(fork.id, (task) => ({
    ...task,
    messages: [{ id: 'first-fork-prompt', role: 'user', text: 'Continue' }],
  }))
  const forkCwd = await s.checkouts.directory(fork.id)
  cleanups.push(() => rm(forkCwd, { recursive: true, force: true }))
  expect(forkCwd).not.toBe(cwd)
  expect(await readFile(join(forkCwd, 'hello.txt'), 'utf8')).toBe('unsent edits\n')
  expect(await readFile(join(forkCwd, 'untracked.txt'), 'utf8')).toBe('new file\n')
  expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('later source edit\n')
  s.store.updateTask(source.id, (task) => ({ ...task, status: 'running' }))
  expect((await call('/api/tasks/worktree-thread', { id: source.id, mode: 'fork' })).status).toBe(
    409,
  )
})

it.each(['archived', 'deleted', 'restored after cleanup'] as const)(
  'does not start a thread in a resolved worktree when its source is %s',
  async (change) => {
    const { s, call } = await setup()
    const source = s.tasks.create({
      title: 'Source',
      agentId: 'agent',
      repositoryId: 'repo',
      execution: 'worktree',
      objective: 'Prepare',
    })
    const cwd = await s.checkouts.directory(source.id)
    cleanups.push(() => rm(cwd, { recursive: true, force: true }))
    const resolved = deferred<void>()
    const release = deferred<void>()
    const directory = s.checkouts.directory.bind(s.checkouts)
    vi.spyOn(s.checkouts, 'directory').mockImplementationOnce(async (id, signal) => {
      const result = await directory(id, signal)
      resolved.resolve()
      await release.promise
      return result
    })
    const starting = call('/api/tasks/worktree-thread', { id: source.id, mode: 'reuse' })
    const lifecycleStatuses: number[] = []
    let checkoutExistsAfterCleanup: boolean | undefined
    try {
      await resolved.promise
      lifecycleStatuses.push(
        (
          await call('/api/tasks/lifecycle', {
            id: source.id,
            action: change === 'deleted' ? 'delete' : 'archive',
          })
        ).status,
      )
      if (change === 'restored after cleanup') {
        lifecycleStatuses.push((await call('/api/scm/worktrees/remove', { path: cwd })).status)
        lifecycleStatuses.push(
          (await call('/api/tasks/lifecycle', { id: source.id, action: 'restore' })).status,
        )
        checkoutExistsAfterCleanup = await exists(cwd)
      }
    } finally {
      release.resolve()
      await starting
    }
    expect(lifecycleStatuses).toEqual(change === 'restored after cleanup' ? [200, 200, 200] : [200])
    expect(checkoutExistsAfterCleanup).toBe(change === 'restored after cleanup' ? false : undefined)
    expect((await starting).status).toBe(409)
    expect(s.store.get().tasks.some((task) => task.existingWorktreePath === cwd)).toBe(false)
  },
)

it('does not save a worktree fork when HEAD changes during its snapshot', async () => {
  const { s, call } = await setup()
  const source = s.tasks.create({
    title: 'Source',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Prepare',
  })
  const cwd = await s.checkouts.directory(source.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  const original = s.git.snapshot.bind(s.git)
  vi.spyOn(s.git, 'snapshot').mockImplementationOnce(async (...args) => {
    await writeFile(join(cwd, 'hello.txt'), 'New commit in the source checkout\n')
    await exec('git', ['commit', '-qam', 'Change source HEAD'], { cwd })
    return original(...args)
  })
  const input = { id: source.id, mode: 'fork' }
  expect((await call('/api/tasks/worktree-thread', input)).status).toBe(409)
  expect(s.store.get().tasks.some((task) => task.forkedFrom?.taskId === source.id)).toBe(false)
  expect((await exec('git', ['for-each-ref', 'refs/dovo/forks/'], { cwd })).stdout).toBe('')
  const retry = await call('/api/tasks/worktree-thread', input)
  expect(retry.status).toBe(200)
  expect(s.store.task(String(retry.body.id)).forkedFrom?.head).toBe(
    (await exec('git', ['rev-parse', 'HEAD'], { cwd })).stdout.trim(),
  )
})

it('places agent terminal commands in the current assistant message without creating a new reply', async () => {
  const { s, call } = await setup()
  const task = s.tasks.create({
    title: 'CLI',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  const time = new Date().toISOString()
  s.store.updateTaskHistory(task.id, (current) => ({
    ...current,
    status: 'running',
    queuePaused: true,
    queue: [],
    turns: [
      {
        id: 'terminal-turn',
        assistantId: 'assistant',
        agentId: 'agent',
        provider: 'codex',
        model: '',
        startedAt: time,
        status: 'running',
      },
    ],
    messages: [
      {
        id: 'assistant',
        role: 'assistant',
        text: 'Starting the server.',
        createdAt: time,
        turnId: 'terminal-turn',
      },
    ],
  }))
  const response = await call('/api/terminals/run', {
    taskId: task.id,
    command: 'printf started',
    newTerminal: true,
  })
  expect(response.status).toBe(200)
  const events = s.activity.list('', 'task-activity', 0, task.id).events
  const command = events.find((event) => event.summary === 'Terminal command')
  expect(command?.scope).toBe(task.id)
  expect(JSON.parse(command!.payload)).toMatchObject({
    turnId: 'terminal-turn',
    messageId: 'assistant',
    textOffset: 'Starting the server.'.length,
  })
  expect(s.store.task(task.id).messages).toHaveLength(1)
  const { recentTools, conversationToolsByMessage } = await import('@dovo/protocol')
  expect(
    conversationToolsByMessage(s.store.task(task.id), recentTools(events)).get('assistant'),
  ).toHaveLength(1)
})

it('browses working and linked folders, previews images without Git, and enforces linked write access', async () => {
  const { f, s, call } = await setup()
  const linked = join(f.directory, 'linked-folder')
  await mkdir(linked)
  await writeFile(join(linked, 'linked.txt'), 'linked original')
  const { default: sharp } = await import('sharp')
  await writeFile(
    join(linked, 'pixel.png'),
    await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } })
      .png()
      .toBuffer(),
  )
  s.store.update((workspace) => ({
    ...workspace,
    repositories: [
      ...workspace.repositories,
      { id: 'linked', name: 'Linked folder', path: linked, branch: '', kind: 'folder' },
    ],
  }))
  const task = s.tasks.create({
    title: 'Browse',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  s.store.updateTask(task.id, (task) => ({
    ...task,
    linkedCheckouts: [
      { id: 'link', repositoryId: 'linked', execution: 'main', access: 'read-only' },
    ],
  }))
  const input = { id: task.id, checkoutId: 'link', path: 'linked.txt' }
  const listing = await call('/api/tasks/files/list', input)
  expect(listing.status).toBe(200)
  expect(listing.body.files).toContain('linked.txt')
  expect((await call('/api/tasks/files/read', input)).body.contents).toBe('linked original')
  expect((await call('/api/tasks/files/read', { ...input, path: '../hello.txt' })).status).toBe(400)
  expect((await call('/api/tasks/files/list', { ...input, checkoutId: 'missing' })).status).toBe(
    404,
  )
  const preview = await call('/api/tasks/files/preview', { ...input, path: 'pixel.png' })
  expect(preview.status).toBe(200)
  expect(preview.body.after).toMatchObject({
    kind: 'image',
    image: expect.stringContaining('data:image/png;base64,'),
  })
  const write = { ...input, contents: 'edited', expectedContents: 'linked original' }
  expect((await call('/api/tasks/files/write', write)).status).toBe(403)
  s.store.updateTask(task.id, (task) => ({
    ...task,
    linkedCheckouts: task.linkedCheckouts?.map((link) => ({ ...link, access: 'edit' })),
  }))
  expect(
    (await call('/api/tasks/files/write', { ...write, expectedContents: 'stale' })).status,
  ).toBe(409)
  expect(await readFile(join(linked, 'linked.txt'), 'utf8')).toBe('linked original')
  expect((await call('/api/tasks/files/write', write)).status).toBe(200)
  expect(await readFile(join(linked, 'linked.txt'), 'utf8')).toBe('edited')
  const worktreeTask = s.tasks.create({
    title: 'Working folder',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Inspect files',
    execution: 'worktree',
  })
  const cwd = await s.checkouts.directory(worktreeTask.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  s.store.updateTask(worktreeTask.id, (task) => ({ ...task, status: 'done' }))
  await writeFile(join(cwd, 'worktree-only.txt'), 'worktree contents')
  expect((await call('/api/tasks/files/list', { id: worktreeTask.id })).body.files).toContain(
    'worktree-only.txt',
  )
  expect(
    (await call('/api/tasks/files/read', { id: worktreeTask.id, path: 'worktree-only.txt' })).body
      .contents,
  ).toBe('worktree contents')
})

it('retries Tune after an accepted first message and locks the provider it selects', async () => {
  const { s, call } = await setup()
  const codex = defaultTaskHarness('codex')
  const acp = defaultTaskHarness('acp')
  s.defaults.save({ ...s.defaults.get(), configured: true, harness: codex })
  s.preferences.save({ ...s.preferences.get(), enableSmartModelSelection: true })
  const runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    models: async () => ({
      models: [{ id: 'tuned-model', name: 'Tuned Model' }],
      reasoning: [],
    }),
    run: async (run) => {
      runs.push(run)
      run.onText('Done')
    },
  })
  const selection = vi
    .spyOn(s.titles, 'selectModelEffect')
    .mockImplementationOnce(() => Effect.fail(new HttpError(502, 'Selector unavailable')))
    .mockImplementation((input) => {
      const { request, candidates } = JSON.parse(input) as {
        request: string
        candidates: { id: string; model: string }[]
      }
      expect(request).toBe('Original Tune request')
      const chosen = candidates.find(({ model }) => model === 'tuned-model')
      expect(chosen).toBeDefined()
      return Effect.succeed(JSON.stringify({ id: chosen?.id, reason: 'Fits the request' }))
    })
  const task = s.tasks.create({
    title: 'Tune first message',
    agentId: '',
    repositoryId: 'repo',
    execution: 'main',
    objective: '',
    harness: acp,
    modelSelection: 'auto',
  })
  const first = { id: task.id, messageId: 'first', text: 'Original Tune request' }
  const later = { id: task.id, messageId: 'later', text: 'Keep this follow-up queued' }
  expect((await call('/api/tasks/message', first)).status).toBe(200)
  await waitForRuntime(() =>
    expect(s.store.taskSummary(task.id)).toMatchObject({
      status: 'failed',
      activeRunId: undefined,
      providerLock: 'acp',
      preparation: { current: 'tune', failed: true },
      error: 'Selector unavailable',
    }),
  )
  expect((await call('/api/tasks/message', { ...later, queueOnly: true })).status).toBe(200)
  expect(selection).toHaveBeenCalledTimes(1)
  expect(s.store.taskSummary(task.id).queue?.map(({ id }) => id)).toEqual(['first', 'later'])
  expect(() => s.store.updateTask(task.id, (current) => ({ ...current, harness: codex }))).toThrow(
    'This task uses acp',
  )
  expect(runs).toHaveLength(0)

  expect((await call('/api/tasks/run', { id: task.id })).status).toBe(200)
  await waitForRuntime(() =>
    expect(s.store.taskSummary(task.id)).toMatchObject({
      status: 'review',
      activeRunId: undefined,
    }),
  )
  expect(selection).toHaveBeenCalledTimes(2)
  expect(runs).toHaveLength(1)
  expect(runs[0]?.prompt).toContain(first.text)
  expect(runs[0]?.prompt).not.toContain(later.text)
  const recovered = s.store.task(task.id)
  expect(recovered).toMatchObject({
    providerLock: 'codex',
    harness: { provider: 'codex', model: 'tuned-model' },
    queuePaused: true,
    queue: [expect.objectContaining({ id: later.messageId, text: later.text })],
  })
  expect(recovered.error).toBeUndefined()
  expect(recovered.preparation).toBeUndefined()
  expect(recovered.messages.filter(({ role }) => role === 'user').map(({ id }) => id)).toEqual([
    first.messageId,
  ])
  expect(() => s.store.updateTask(task.id, (current) => ({ ...current, harness: acp }))).toThrow(
    'This task uses codex',
  )
})

it.each([false, true])(
  'retries a provider failure without undoing files or consuming queued prompts (paused=%s)',
  async (paused) => {
    const { s, call } = await setup()
    let attempts = 0
    const prompts: string[] = []
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: async () => ({ provider: 'codex', available: true, detail: '' }),
      run: async (run) => {
        attempts++
        prompts.push(run.prompt)
        if (attempts === 1) {
          await writeFile(join(run.cwd, 'hello.txt'), 'partial work\n')
          throw new Error('Exceeded retry limit, last status: 429 Too Many Requests')
        }
        expect(await readFile(join(run.cwd, 'hello.txt'), 'utf8')).toBe('partial work\n')
      },
    })
    const task = s.tasks.create({
      title: 'Retry failure',
      agentId: 'agent',
      repositoryId: 'repo',
      objective: 'Original failed request',
    })
    const first = await s.tasks.start(task.id)
    await first.done.catch(() => {})
    expect(s.store.task(task.id).status).toBe('failed')
    s.store.updateTask(task.id, (current) => ({
      ...current,
      queue: [
        {
          id: 'later',
          role: 'user',
          text: 'Unrelated queued request',
          createdAt: '2026-10-26T00:00:00Z',
          paused,
        },
      ],
    }))
    expect((await call('/api/tasks/retry-failed', { id: task.id })).status).toBe(200)
    await vi.waitFor(() => expect(s.store.task(task.id).status).not.toBe('running'), {
      timeout: 10000,
    })
    expect(attempts).toBe(2)
    expect(prompts[1]).toContain('Original failed request')
    expect(prompts[1]).not.toContain('Unrelated queued request')
    expect(s.store.task(task.id).queue).toEqual([
      {
        id: 'later',
        role: 'user',
        text: 'Unrelated queued request',
        createdAt: '2026-10-26T00:00:00Z',
        paused,
      },
    ])
    expect(s.store.task(task.id).queuePaused).toBe(true)
    expect((await call('/api/tasks/retry-failed', { id: task.id })).status).toBe(409)
    expect(attempts).toBe(2)
  },
)

it('loads larger working diffs through the authenticated task route without expanding snapshots', async () => {
  const { f, s, call } = await setup()
  const task = s.tasks.create({
    title: 'Large diff',
    repositoryId: 'repo',
    agentId: 'agent',
    execution: 'main',
    objective: 'Inspect a larger file',
  })
  const contents = 'unchanged line\n'.repeat(20000) + 'changed tail\n'
  await writeFile(join(f.directory, 'large.txt'), contents)
  const input = { id: task.id, path: 'large.txt', working: true }
  const compact = await call('/api/tasks/file/preview', input)
  expect(compact).toMatchObject({ status: 200, body: { after: { truncated: true } } })
  expect(await call('/api/tasks/file/preview', { ...input, full: true })).toMatchObject({
    status: 200,
    body: { after: { text: contents, truncated: false } },
  })
  expect(
    await call('/api/tasks/file/preview', { ...input, path: '../outside', full: true }),
  ).toMatchObject({ status: 400 })
  expect(
    await call('/api/tasks/file/preview', { ...input, turnId: 'missing', full: true }),
  ).toMatchObject({ status: 404 })
  expect(JSON.stringify(s.store.task(task.id))).not.toContain(contents)
})

it('retains external stash entries inserted during handoff instead of deleting by a stale reflog index', async () => {
  const { f, s, call } = await setup()
  const task = s.tasks.create({
    title: 'Concurrent stash',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: 'Work',
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run: async () => {},
  })
  await (
    await s.tasks.start(task.id)
  ).done
  await writeFile(join(f.directory, 'hello.txt'), 'handoff changes\n')
  const command = s.git.command.bind(s.git)
  let applied = false
  const addExternal = async (label: string) => {
    await writeFile(join(f.directory, `${label}.txt`), label)
    await command(f.directory, ['stash', 'push', '--include-untracked', '-m', label])
  }
  vi.spyOn(s.git, 'command').mockImplementation(async (cwd, args, env) => {
    const result = await command(cwd, args, env)
    if (args[0] === 'stash' && args[1] === 'apply') {
      applied = true
      await addExternal('external-one')
    }
    // Reproduce an external insertion after numeric lookup but before deletion.
    if (applied && args[0] === 'stash' && args[1] === 'list' && args.includes('--format=%H'))
      await addExternal('external-two')
    return result
  })
  const moved = await call('/api/tasks/handoff', { id: task.id, target: 'worktree' })
  expect(moved.status).toBe(200)
  const cwd = String(moved.body.cwd)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('handoff changes\n')
  const stashes = await command(f.directory, ['stash', 'list', '--format=%gs'])
  expect(stashes).toContain('external-one')
  expect(stashes).toContain('dovo: move task')
  expect(s.store.task(task.id).messages.at(-1)?.text).toContain('recovery copy remains')
})
