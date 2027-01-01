import { RuntimePreferences } from '../../storage/runtime-preferences'
import { expect, it, vi } from 'vite-plus/test'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../../storage/database'
import { WorkspaceStore } from '../../storage/workspace'
import { AgentRegistry } from '../configuration/registry'
import type { TaskCheckout } from '../../scm/tasks/task-checkout'
import { TitleGeneration } from './title-generation'
import { WorkspaceRouter } from './workspace-router'
import { decode, defaultTaskHarness, taskSchema } from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import type { AgentAdapter, AgentRun } from '../execution/types'

const FIXED_ISO = '2026-10-16T00:00:00.000Z'
function setup(checkouts?: ConstructorParameters<typeof TitleGeneration>[3]) {
  const db = openDatabase(':memory:')
  const store = new WorkspaceStore(db)
  store.update((w) => ({
    ...w,
    agents: [
      {
        id: 'harness',
        name: 'Title harness',
        provider: 'codex',
        model: 'task-model',
        reasoning: 'high',
        instructions: 'Perform project work',
        permission: 'full-access',
        endpoint: 'fixture-codex',
      },
    ],
  }))
  const registry = new AgentRegistry()
  const titles = new TitleGeneration(db, store, registry, checkouts)
  return { db, store, registry, titles }
}
it.each(['browser', 'terminal', 'thread'] as const)(
  'routes workspace input to %s without title settings or a provider',
  async (mode) => {
    const s = setup()
    const route = vi
      .spyOn(WorkspaceRouter.prototype, 'route')
      .mockResolvedValue({ mode, reason: 'GLiClass suggestion' })
    const provider = vi.spyOn(s.registry, 'get')
    try {
      expect(s.titles.read().model).toBe('')
      expect(await runClientEffect(s.titles.routeWorkspaceEffect({ text: 'pnpm test' }))).toEqual({
        mode,
        reason: 'GLiClass suggestion',
      })
      expect(route).toHaveBeenCalledWith('pnpm test', {})
      expect(provider).not.toHaveBeenCalled()
      expect(s.store.get().tasks).toEqual([])
    } finally {
      route.mockRestore()
      provider.mockRestore()
      await s.titles.dispose()
      await s.registry.dispose()
      s.db.close()
    }
  },
)
it('generates a title from attachment metadata without inventing message text', async () => {
  const s = setup()
  let captured: AgentRun | undefined
  vi.spyOn(s.registry, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      captured = run
      run.onText('Review screenshot')
    },
  })
  try {
    s.titles.save({ agentId: 'harness', model: 'title-model' })
    const attachment = {
      id: '8cf51548-a817-44fd-802f-1d22cb814101',
      name: 'dashboard.png',
      mime: 'image/png',
      size: 123,
    }
    expect(await s.titles.generate({ text: '', attachments: [attachment] })).toEqual({
      title: 'Review screenshot',
    })
    expect(captured?.prompt).toContain('dashboard.png')
    expect(captured?.prompt).toContain('image/png')
    await expect(s.titles.generate({ text: '  ' })).rejects.toThrow(/Provide text or attachments/)
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})
it('persists independent title settings and generates using a temporary read-only session', async () => {
  const s = setup()
  let captured: AgentRun | undefined
  vi.spyOn(s.registry, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      captured = run
      run.onText('Improve ')
      run.onText('task creation')
    },
  })
  try {
    s.titles.save({ agentId: 'harness', model: 'title-model', reasoning: 'low' })
    expect(new TitleGeneration(s.db, s.store, s.registry).read()).toEqual({
      agentId: 'harness',
      model: 'title-model',
      reasoning: 'low',
    })
    expect(await s.titles.generate({ text: 'Improve task creation\nKeep all context' })).toEqual({
      title: 'Improve task creation',
    })
    expect(captured?.agent).toMatchObject({
      endpoint: 'fixture-codex',
      model: 'title-model',
      reasoning: 'low',
      permission: 'read-only',
    })
    expect(captured?.agent.instructions).not.toContain('Perform project work')
    expect(captured?.prompt).toContain(JSON.stringify('Improve task creation\nKeep all context'))
    expect(captured?.sessionId).toBeUndefined()
    expect(captured?.ephemeral).toBe(true)
    expect(existsSync(captured?.cwd ?? '')).toBe(false)
    expect(await captured?.approve('Write', 'file')).toBe('deny')
    expect(s.store.get().agents[0].model).toBe('task-model')
    expect(s.store.get().tasks).toEqual([])
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})
it.each(['', 'A title\nUnexpected second line', 'x'.repeat(121)])(
  'rejects invalid model output %j',
  async (output) => {
    const s = setup()
    vi.spyOn(s.registry, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => run.onText(output),
    })
    try {
      await expect(s.titles.generate({ text: 'Create a task' })).rejects.toThrow(/title model/)
    } finally {
      await s.titles.dispose()
      await s.registry.dispose()
      s.db.close()
    }
  },
)
it('generates titles with a direct harness when no saved agents exist', async () => {
  const s = setup()
  s.store.update((w) => ({ ...w, agents: [] }))
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    input.onText('Direct harness title')
  })
  vi.spyOn(s.registry, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  try {
    s.titles.save({
      harness: { provider: 'claude', endpoint: 'custom-claude' },
      model: 'selected-model',
      reasoning: 'low',
    })
    expect(await s.titles.generate({ text: 'Make a title' })).toEqual({
      title: 'Direct harness title',
    })
    expect(run.mock.calls[0][0].agent).toMatchObject({
      provider: 'claude',
      endpoint: 'custom-claude',
      model: 'selected-model',
      reasoning: 'low',
    })
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})
it('answers side questions in an ephemeral session without joining the task', async () => {
  const s = setup()
  const task = decode(taskSchema, {
    id: 'aside-task',
    title: 'Existing task',
    repositoryId: 'repo',
    agentId: 'harness',
    status: 'draft',
    createdAt: FIXED_ISO,
    messages: [],
    files: [],
    draft: '',
    example: false,
  })
  s.store.update((workspace) => ({ ...workspace, tasks: [task] }))
  s.titles.save({ agentId: 'harness', model: 'utility-model', reasoning: '' })
  const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('The answer.'))
  vi.spyOn(s.registry, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  try {
    expect(
      await runClientEffect(s.titles.askEffect({ id: task.id, question: 'What happened?' })),
    ).toEqual({
      answer: 'The answer.',
    })
    expect(run.mock.calls[0][0]).toMatchObject({ ephemeral: true, tools: 'none' })
    expect(run.mock.calls[0][0].sessionId).toBeUndefined()
    expect(s.store.task(task.id).messages).toEqual(task.messages)
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it('persists separate side chats, includes their history, and follows archive and delete lifecycle', async () => {
  const s = setup()
  const task = decode(taskSchema, {
    id: 'side-owner',
    title: 'Parent',
    repositoryId: 'repo',
    agentId: 'harness',
    status: 'draft',
    createdAt: FIXED_ISO,
    messages: [],
    files: [],
    draft: '',
    example: false,
  })
  s.store.update((workspace) => ({ ...workspace, tasks: [task] }))
  s.titles.save({ agentId: 'harness', model: 'utility-model', reasoning: '' })
  const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Saved answer'))
  vi.spyOn(s.registry, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  try {
    const first = s.titles.saveSideChat({ id: task.id })
    const second = s.titles.saveSideChat({ id: task.id, title: 'Other topic' })
    await runClientEffect(
      s.titles.askSideChatEffect({ id: task.id, chatId: first.id, question: 'First question' }),
    )
    await runClientEffect(
      s.titles.askSideChatEffect({ id: task.id, chatId: first.id, question: 'Follow-up' }),
    )
    expect(run.mock.calls[1][0].prompt).toContain('First question')
    expect(run.mock.calls[1][0].prompt).toContain('Saved answer')
    expect(run.mock.calls[0][0]).toMatchObject({ ephemeral: true, tools: 'none' })
    expect(
      s.store.task(task.id).sideChats?.find((chat) => chat.id === first.id)?.messages,
    ).toHaveLength(2)
    expect(
      s.store.task(task.id).sideChats?.find((chat) => chat.id === second.id)?.messages,
    ).toEqual([])
    expect(new WorkspaceStore(s.db).task(task.id).sideChats).toEqual(
      s.store.task(task.id).sideChats,
    )
    await runClientEffect(
      s.titles.askSideChatEffect({
        id: task.id,
        chatId: second.id,
        question: 'Custom title first question',
      }),
    )
    expect(s.store.task(task.id).sideChats?.find((chat) => chat.id === second.id)?.title).toBe(
      'Other topic',
    )
    s.store.updateTask(task.id, (current) => ({
      ...current,
      sideChats: current.sideChats?.map((chat) =>
        chat.id === first.id
          ? {
              ...chat,
              messages: [
                {
                  id: 'large',
                  question: 'Old question',
                  answer: 'x'.repeat(39000),
                  status: 'completed',
                  createdAt: FIXED_ISO,
                },
                {
                  id: 'recent',
                  question: 'Recent question',
                  answer: 'y'.repeat(2000),
                  status: 'completed',
                  createdAt: FIXED_ISO,
                },
              ],
            }
          : chat,
      ),
    }))
    await runClientEffect(
      s.titles.askSideChatEffect({ id: task.id, chatId: first.id, question: 'Bounded history' }),
    )
    const serializedPrompt = run.mock.calls.at(-1)![0].prompt
    const prompt = JSON.parse(serializedPrompt.slice(serializedPrompt.indexOf('{')))
    expect(JSON.parse(prompt.history)).toEqual([
      { question: 'Recent question', answer: 'y'.repeat(2000) },
    ])
    s.store.updateTask(task.id, (current) => ({ ...current, archivedAt: FIXED_ISO }))
    expect(() => s.titles.saveSideChat({ id: task.id })).toThrow('Restore this thread')
    await expect(
      runClientEffect(
        s.titles.askSideChatEffect({ id: task.id, chatId: first.id, question: 'Truly archived' }),
      ),
    ).rejects.toThrow('Restore this thread')
    s.store.updateTask(task.id, (current) => ({ ...current, archivedAt: undefined }))
    s.store.updateTask(task.id, (current) => ({ ...current, archived: true }))
    expect(() => s.titles.saveSideChat({ id: task.id })).toThrow('Restore this thread')
    await expect(
      runClientEffect(
        s.titles.askSideChatEffect({ id: task.id, chatId: first.id, question: 'Archived' }),
      ),
    ).rejects.toThrow('Restore this thread')
    s.store.updateTask(task.id, (current) => ({ ...current, archived: false }))
    s.store.updateTaskHistory(task.id, (current) => ({
      ...current,
      sideChats: current.sideChats?.map((chat) =>
        chat.id === first.id
          ? {
              ...chat,
              messages: chat.messages.map((message, index) =>
                index === 0 ? { ...message, status: 'pending', answer: undefined } : message,
              ),
            }
          : chat,
      ),
    }))
    expect(() =>
      s.titles.saveSideChat({ id: task.id, chatId: first.id, draft: 'Already sent' }),
    ).toThrow('Wait for this side chat')
    const restarted = new TitleGeneration(s.db, s.store, s.registry)
    expect(
      s.store.task(task.id).sideChats?.find((chat) => chat.id === first.id)?.messages[0],
    ).toMatchObject({ status: 'failed', error: expect.stringContaining('Server restarted') })
    await restarted.dispose()
    s.titles.saveSideChat({ id: task.id, chatId: first.id, remove: true })
    expect(s.store.task(task.id).sideChats?.map((chat) => chat.id)).toEqual([second.id])
    expect(s.store.task(task.id).messages).toEqual([])
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it('cancels a deleted parent’s side request without recreating its saved data', async () => {
  const s = setup()
  const task = decode(taskSchema, {
    id: 'deleted-parent',
    title: 'Parent',
    repositoryId: 'repo',
    agentId: 'harness',
    status: 'draft',
    createdAt: FIXED_ISO,
    messages: [],
    files: [],
    draft: '',
    example: false,
  })
  s.store.update((workspace) => ({ ...workspace, tasks: [task] }))
  s.titles.save({ agentId: 'harness', model: 'utility-model', reasoning: '' })
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    await new Promise<void>((_, reject) => {
      if (input.signal.aborted) reject(new Error('Cancelled'))
      else
        input.signal.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true })
    })
  })
  vi.spyOn(s.registry, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  try {
    const chat = s.titles.saveSideChat({ id: task.id })
    const result = runClientEffect(
      s.titles.askSideChatEffect({ id: task.id, chatId: chat.id, question: 'Question' }),
    ).catch((error: unknown) => error)
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
    s.titles.cancelSideChats(task.id)
    s.store.update((workspace) => ({ ...workspace, tasks: [] }))
    expect(await result).toBeInstanceOf(Error)
    expect(s.store.get().tasks).toEqual([])
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it('organizes reviews with a request-local model without changing utility or coding settings', async () => {
  const s = setup()
  let captured: AgentRun | undefined
  vi.spyOn(s.registry, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      captured = run
      run.onText('{"groups":[]}')
    },
  })
  const before = s.titles.read()
  expect(
    await s.titles.organizeReview('{"changes":[]}', {
      agentId: 'harness',
      model: 'organizer-model',
      reasoning: 'low',
    }),
  ).toBe('{"groups":[]}')
  expect(captured?.agent).toMatchObject({
    model: 'organizer-model',
    reasoning: 'low',
    permission: 'read-only',
  })
  expect(captured?.tools).toBe('none')
  expect(captured?.ephemeral).toBe(true)
  expect(captured?.agent.instructions).toContain('Include each supplied changed path exactly once')
  expect(existsSync(captured?.cwd ?? '')).toBe(false)
  expect(s.titles.read()).toEqual(before)
  expect(s.store.get().agents[0].model).toBe('task-model')
  await s.titles.dispose()
  s.db.close()
})

it('side chats read the existing task checkout without sharing the coding session or deleting files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-side-checkout-'))
  await writeFile(join(directory, 'answer.txt'), 'Worktree-specific content')
  const fileDirectory = vi.fn<TaskCheckout['fileDirectory']>(async () => directory)
  const s = setup({ fileDirectory })
  const task = decode(taskSchema, {
    id: 'checkout-owner',
    title: 'Worktree context',
    repositoryId: 'repo',
    agentId: 'harness',
    status: 'running',
    sessionId: 'main-session',
    execution: 'worktree',
    createdAt: FIXED_ISO,
    messages: [{ id: 'context', role: 'user', text: 'Explain our new feature' }],
    files: [],
    draft: '',
    example: false,
  })
  s.store.update((workspace) => ({ ...workspace, tasks: [task] }))
  s.titles.save({ agentId: 'harness', model: 'utility-model', reasoning: '' })
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    expect(input.cwd).toBe(directory)
    expect(input.tools).toBeUndefined()
    expect(input.agent.permission).toBe('read-only')
    expect(input.agent.instructions).toContain('Never modify files')
    expect(input.agent.instructions).not.toContain('Do not use tools')
    expect(input.ephemeral).toBe(true)
    expect(input.sessionId).toBeUndefined()
    expect(input.taskId).toBeUndefined()
    expect(input.prompt).toContain('Explain our new feature')
    expect(await input.approve('Write', 'answer.txt')).toBe('deny')
    input.onActivity('tool')
    expect(input.signal.aborted).toBe(false)
    input.onText(await readFile(join(input.cwd, 'answer.txt'), 'utf8'))
  })
  vi.spyOn(s.registry, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  try {
    const chat = s.titles.saveSideChat({ id: task.id })
    expect(
      await runClientEffect(
        s.titles.askSideChatEffect({
          id: task.id,
          chatId: chat.id,
          question: 'What is in the checkout?',
        }),
      ),
    ).toEqual({ answer: 'Worktree-specific content' })
    expect(
      await runClientEffect(
        s.titles.askEffect({
          id: task.id,
          question: 'What is in the checkout?',
        }),
      ),
    ).toEqual({ answer: 'Worktree-specific content' })
    expect(fileDirectory.mock.calls).toEqual([[task.id], [task.id]])
    expect(await readFile(join(directory, 'answer.txt'), 'utf8')).toBe('Worktree-specific content')
    expect(s.store.task(task.id).sessionId).toBe('main-session')
    expect(s.store.task(task.id).status).toBe('running')
  } finally {
    await s.titles.dispose()
    s.db.close()
    await rm(directory, { recursive: true, force: true })
  }
})
it('fails a side-chat answer when its checkout is unavailable instead of using another directory', async () => {
  const s = setup({
    fileDirectory: async () => {
      throw new Error('Checkout unavailable')
    },
  })
  const task = decode(taskSchema, {
    id: 'missing-checkout',
    title: 'Missing checkout',
    repositoryId: 'repo',
    agentId: 'harness',
    status: 'draft',
    createdAt: FIXED_ISO,
    messages: [],
    files: [],
    draft: '',
    example: false,
  })
  s.store.update((workspace) => ({ ...workspace, tasks: [task] }))
  s.titles.save({ agentId: 'harness', model: 'utility-model', reasoning: '' })
  const adapter = vi.spyOn(s.registry, 'get')
  try {
    const chat = s.titles.saveSideChat({ id: task.id, draft: 'Question' })
    await expect(
      runClientEffect(
        s.titles.askSideChatEffect({
          id: task.id,
          chatId: chat.id,
          question: 'Question',
        }),
      ),
    ).rejects.toThrow('Checkout unavailable')
    expect(adapter).not.toHaveBeenCalled()
    expect(s.store.task(task.id).sideChats?.[0].messages[0]).toMatchObject({
      question: 'Question',
      status: 'failed',
    })
  } finally {
    await s.titles.dispose()
    s.db.close()
  }
})

function autoFixture() {
  const s = setup()
  new RuntimePreferences(s.db).save({ enableAutoProjectSelection: true })
  s.store.update((w) => ({
    ...w,
    repositories: [
      { id: 'scratch', kind: 'scratch', name: 'Private', path: '/scratch', branch: '' },
      {
        id: 'web',
        name: 'Dashboard',
        path: '/web',
        branch: 'main',
        taskDefaults: { execution: 'worktree' },
      },
      {
        id: 'api',
        name: 'Billing API',
        path: '/api',
        branch: 'main',
        taskDefaults: { execution: 'worktree' },
      },
    ],
  }))
  s.store.patch({
    collection: 'tasks',
    id: 'auto',
    changes: {},
    create: decode(taskSchema, {
      id: 'auto',
      title: 'New task',
      repositoryId: 'scratch',
      autoProject: true,
      agentId: '',
      status: 'draft',
      createdAt: '2026-10-16T00:00:00Z',
      messages: [],
      files: [],
      draft: '',
      example: false,
    }),
  })
  s.titles.save({ agentId: 'harness', model: 'small-title-model' })
  return s
}
it('selects primary and linked projects with the title model before creating any checkouts', async () => {
  const s = autoFixture()
  let captured: AgentRun | undefined
  vi.spyOn(s.registry, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      captured = run
      run.onText(
        JSON.stringify({
          status: 'selected',
          repositoryId: 'web',
          links: [{ repositoryId: 'api', access: 'read-only' }],
          reason: 'Dashboard needs API reference',
        }),
      )
    },
  })
  try {
    const result = await runClientEffect(
      s.titles.selectProjectsEffect({
        id: 'auto',
        text: 'Update the dashboard for the billing API',
      }),
    )
    expect(result).toMatchObject({
      repositoryId: 'web',
      execution: 'worktree',
      autoProject: undefined,
      linkedCheckouts: [{ repositoryId: 'api', access: 'read-only', execution: 'worktree' }],
      messages: [],
    })
    expect(captured?.agent.model).toBe('small-title-model')
    expect(captured?.tools).toBe('none')
    expect(captured?.prompt).toContain('Billing API')
    expect(result.linkedCheckoutSetup).toBeUndefined()
    expect(result.checkoutBranch).toBeUndefined()
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})
it.each(['direct', 'progress', 'wrapped'] as const)(
  'resolves Scope from its final %s response after read-only investigation',
  async (format) => {
    const s = autoFixture()
    const root = await realpath(await mkdtemp(join(tmpdir(), 'dovo-scope-output-')))
    s.store.update((workspace) => ({
      ...workspace,
      repositories: workspace.repositories.map((repo) =>
        repo.kind === 'scratch' ? repo : { ...repo, path: root },
      ),
    }))
    vi.spyOn(s.registry, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        expect(run.outputSchema).toMatchObject({
          type: 'object',
          required: ['status', 'repositoryId', 'links', 'reason'],
          additionalProperties: false,
        })
        if (format === 'progress') {
          run.onText('I will inspect the dashboard and billing contracts.')
          run.onTextBoundary?.()
          run.onActivity('Read')
          run.onTextBoundary?.()
        }
        const result = JSON.stringify({
          status: 'selected',
          repositoryId: 'web',
          links: [],
          reason: 'Dashboard owns the feature',
        })
        run.onText(
          format === 'wrapped'
            ? `Selected project:\n\`\`\`json ${result}\`\`\``
            : result.slice(0, 50),
        )
        if (format !== 'wrapped') run.onText(result.slice(50))
        run.onTextBoundary?.()
      },
    })
    try {
      const result = await runClientEffect(
        s.titles.selectProjectsEffect({ id: 'auto', text: 'Fix the dashboard' }),
      )
      expect(result).toMatchObject({
        repositoryId: 'web',
        linkedCheckouts: [],
        autoProject: undefined,
      })
    } finally {
      await s.titles.dispose()
      await s.registry.dispose()
      s.db.close()
      await rm(root, { recursive: true, force: true })
    }
  },
)

it.each([
  { status: 'selected', repositoryId: 'unknown', links: [], reason: '' },
  {
    status: 'selected',
    repositoryId: 'web',
    links: [{ repositoryId: 'web', access: 'edit' }],
    reason: '',
  },
  {
    status: 'selected',
    repositoryId: null,
    links: [{ repositoryId: 'api', access: 'edit' }],
    reason: '',
  },
  {
    status: 'selected',
    repositoryId: 'web',
    links: [
      { repositoryId: 'api', access: 'edit' },
      { repositoryId: 'api', access: 'read-only' },
    ],
    reason: '',
  },
  { nonsense: true },
  'not JSON',
])('preserves Scope drafts when the selection is invalid: %j', async (selection) => {
  const s = autoFixture()
  vi.spyOn(s.registry, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) =>
      run.onText(typeof selection === 'string' ? selection : JSON.stringify(selection)),
  })
  try {
    const before = s.store.task('auto')
    await expect(
      runClientEffect(s.titles.selectProjectsEffect({ id: 'auto', text: 'Update the app' })),
    ).rejects.toThrow(/Scope/)
    expect(s.store.task('auto')).toEqual(before)
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})
it.each([
  { status: 'selected', repositoryId: null, links: [] },
  { status: 'ambiguous', repositoryId: null, links: [] },
  { status: 'ambiguous', repositoryId: 'web', links: [] },
  { status: 'ambiguous', repositoryId: null, links: [{ repositoryId: 'api', access: 'edit' }] },
])(
  'falls back to General when Scope cannot confidently select a project: %j',
  async (selection) => {
    const s = autoFixture()
    s.store.updateTask('auto', (task) => ({
      ...task,
      autoProjectExecution: 'worktree',
      linkedCheckouts: [
        { id: 'old-link', repositoryId: 'web', execution: 'worktree', access: 'edit' },
      ],
      modelSelection: 'smart',
      harnessCustomized: true,
    }))
    vi.spyOn(s.registry, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        expect(run.agent.instructions).toContain('continue in General whenever no project')
        run.onText(JSON.stringify({ ...selection, reason: 'No matching project' }))
      },
    })
    try {
      const result = await runClientEffect(
        s.titles.selectProjectsEffect({ id: 'auto', text: 'Help plan a new service' }),
      )
      expect(result).toMatchObject({
        repositoryId: 'scratch',
        autoProjectFallback: true,
        autoProject: undefined,
        autoProjectExecution: undefined,
        linkedCheckouts: [],
        modelSelection: 'smart',
        messages: [],
      })
      expect(result.existingWorktreePath).toBeUndefined()
      expect(result.checkoutBranch).toBeUndefined()
      expect(result.linkedCheckoutSetup).toBeUndefined()
    } finally {
      await s.titles.dispose()
      await s.registry.dispose()
      s.db.close()
    }
  },
)
it('continues in General without calling a utility model when there are no discoverable projects', async () => {
  const s = autoFixture()
  s.store.update((workspace) => ({
    ...workspace,
    repositories: workspace.repositories.filter((repository) => repository.kind === 'scratch'),
  }))
  const get = vi.spyOn(s.registry, 'get')
  try {
    const result = await runClientEffect(
      s.titles.selectProjectsEffect({ id: 'auto', text: 'Help plan a new service' }),
    )
    expect(result).toMatchObject({
      repositoryId: 'scratch',
      autoProject: undefined,
      linkedCheckouts: [],
    })
    expect(get).not.toHaveBeenCalled()
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})
it('leaves archived projects out of automatic Scope choices', async () => {
  const s = autoFixture()
  s.store.update((workspace) => ({
    ...workspace,
    repositories: workspace.repositories.map((repository) =>
      repository.kind === 'scratch' ? repository : { ...repository, archived: true },
    ),
  }))
  const get = vi.spyOn(s.registry, 'get')
  try {
    const result = await runClientEffect(
      s.titles.selectProjectsEffect({ id: 'auto', text: 'Fix the billing API' }),
    )
    expect(result).toMatchObject({ repositoryId: 'scratch', linkedCheckouts: [] })
    expect(get).not.toHaveBeenCalled()
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})
it('keeps general conversations projectless and refuses a stale selection', async () => {
  const s = autoFixture()
  let changeDraft = false
  vi.spyOn(s.registry, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      if (changeDraft) s.store.updateTask('auto', (task) => ({ ...task, autoProject: undefined }))
      run.onText(
        JSON.stringify({
          status: 'selected',
          repositoryId: null,
          links: [],
          reason: 'General question',
        }),
      )
    },
  })
  try {
    expect(
      await runClientEffect(s.titles.selectProjectsEffect({ id: 'auto', text: 'Explain React' })),
    ).toMatchObject({ repositoryId: 'scratch', autoProject: undefined, linkedCheckouts: [] })
    s.store.updateTask('auto', (task) => ({ ...task, autoProject: true }))
    changeDraft = true
    await expect(
      runClientEffect(s.titles.selectProjectsEffect({ id: 'auto', text: 'Explain React' })),
    ).rejects.toThrow(/thread changed/)
    expect(s.store.task('auto').repositoryId).toBe('scratch')
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it.each(['main', 'worktree'] as const)(
  'applies Scope %s checkout choices to Git projects while folders stay local',
  async (execution) => {
    const s = autoFixture()
    s.store.update((w) => ({
      ...w,
      repositories: [
        ...w.repositories,
        { id: 'docs', kind: 'folder', name: 'Docs', path: '/docs', branch: '' },
      ],
    }))
    s.store.updateTask('auto', (task) => ({ ...task, autoProjectExecution: execution }))
    vi.spyOn(s.registry, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) =>
        run.onText(
          JSON.stringify({
            status: 'selected',
            repositoryId: 'web',
            links: [
              { repositoryId: 'api', access: 'edit' },
              { repositoryId: 'docs', access: 'read-only' },
            ],
            reason: '',
          }),
        ),
    })
    try {
      const result = await runClientEffect(
        s.titles.selectProjectsEffect({
          id: 'auto',
          text: 'Update billing and dashboard with docs as reference',
        }),
      )
      expect(result.execution).toBe(execution)
      expect(result.autoProjectExecution).toBeUndefined()
      expect(result.linkedCheckouts).toMatchObject([
        { repositoryId: 'api', execution },
        { repositoryId: 'docs', execution: 'main' },
      ])
    } finally {
      await s.titles.dispose()
      await s.registry.dispose()
      s.db.close()
    }
  },
)

it('rejects experimental Scope while disabled, including disabling during selection', async () => {
  const s = autoFixture()
  const preferences = new RuntimePreferences(s.db)
  preferences.save({ enableAutoProjectSelection: false })
  const get = vi.spyOn(s.registry, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      preferences.save({ enableAutoProjectSelection: false })
      run.onText(JSON.stringify({ status: 'selected', repositoryId: 'web', links: [], reason: '' }))
    },
  })
  try {
    const before = s.store.task('auto')
    await expect(
      runClientEffect(s.titles.selectProjectsEffect({ id: 'auto', text: 'Update dashboard' })),
    ).rejects.toThrow(/experimental and disabled/)
    expect(get).not.toHaveBeenCalled()
    preferences.save({ enableAutoProjectSelection: true })
    await expect(
      runClientEffect(s.titles.selectProjectsEffect({ id: 'auto', text: 'Update dashboard' })),
    ).rejects.toThrow(/experimental and disabled/)
    expect(s.store.task('auto')).toEqual(before)
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it('requires an explicit title harness/model and inherits it for selection unless overridden', async () => {
  const s = setup()
  new RuntimePreferences(s.db).save({ enableSmartModelSelection: true })
  try {
    expect(() => s.titles.save({ model: 'title-model' })).toThrow(
      'explicit utility harness and model',
    )
    expect(() => s.titles.save({ agentId: 'harness' })).toThrow(
      'explicit utility harness and model',
    )
    expect(s.titles.read('auto-selection')).toMatchObject({ inheritTitleModel: true })
    s.titles.save({ agentId: 'harness', model: 'title-model' })
    s.titles.save({ inheritTitleModel: true }, 'auto-selection')
    const runs: AgentRun[] = []
    vi.spyOn(s.registry, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        runs.push(run)
        run.onText('{"id":"0","reason":"Suitable"}')
      },
    })
    await runClientEffect(s.titles.selectModelEffect('{}'))
    expect(runs[0].agent.model).toBe('title-model')
    s.titles.save({ agentId: 'harness', model: 'selector-model' }, 'auto-selection')
    await runClientEffect(s.titles.selectModelEffect('{}'))
    expect(runs[1].agent.model).toBe('selector-model')
    expect(s.titles.read().model).toBe('title-model')
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it.each(['inherit', 'auto', 'smart'] as const)(
  'Scope projects use their separate %s model default instead of the ordinary Maestro task default',
  async (mode) => {
    const s = autoFixture()
    const preferences = new RuntimePreferences(s.db)
    preferences.save({ ...preferences.get(), autoProjectModelSelection: mode })
    s.store.updateTask('auto', (task) => ({
      ...task,
      modelSelection: 'smart',
      harnessCustomized: undefined,
    }))
    vi.spyOn(s.registry, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        run.onText(
          JSON.stringify({
            status: 'selected',
            repositoryId: 'web',
            links: [{ repositoryId: 'api', access: 'edit' }],
            reason: '',
          }),
        )
      },
    })
    try {
      const selected = await runClientEffect(
        s.titles.selectProjectsEffect({ id: 'auto', text: 'Update dashboard and API' }),
      )
      expect(selected.modelSelection).toBe(mode)
      expect(selected.linkedCheckouts).toMatchObject([{ repositoryId: 'api', access: 'edit' }])
    } finally {
      await s.titles.dispose()
      await s.registry.dispose()
      s.db.close()
    }
  },
)

it.each(['auto', 'smart'] as const)(
  'Scope keeps an explicitly chosen concrete model instead of triggering %s',
  async (mode) => {
    const s = autoFixture()
    const preferences = new RuntimePreferences(s.db)
    preferences.save({ ...preferences.get(), autoProjectModelSelection: mode })
    s.store.updateTask('auto', (task) => ({
      ...task,
      harness: { ...defaultTaskHarness('claude'), model: 'opus' },
      harnessCustomized: true,
      modelSelection: undefined,
    }))
    vi.spyOn(s.registry, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        run.onText(
          JSON.stringify({
            status: 'selected',
            repositoryId: 'web',
            links: [],
            reason: '',
          }),
        )
      },
    })
    try {
      const selected = await runClientEffect(
        s.titles.selectProjectsEffect({ id: 'auto', text: 'Update dashboard' }),
      )
      expect(selected.repositoryId).toBe('web')
      expect(selected.modelSelection).toBeUndefined()
      expect(selected.harness).toMatchObject({ provider: 'claude', model: 'opus' })
      expect(selected.harnessCustomized).toBe(true)
    } finally {
      await s.titles.dispose()
      await s.registry.dispose()
      s.db.close()
    }
  },
)

it('investigates catalogued source with read-only tools even when future links need edits', async () => {
  const s = autoFixture()
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dovo-scope-tools-')))
  let captured: AgentRun | undefined
  try {
    await writeFile(join(root, 'README.md'), 'Dashboard uses the billing API contracts.')
    s.store.update((w) => ({
      ...w,
      repositories: w.repositories.map((repo) =>
        repo.kind === 'scratch' ? repo : { ...repo, path: root },
      ),
    }))
    vi.spyOn(s.registry, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        captured = run
        expect(run.tools).toBeUndefined()
        expect(run.agent.permission).toBe('read-only')
        expect(run.agent.resources).toBeUndefined()
        expect(run.linkedDirectories).toEqual([
          { id: 'web', path: root, access: 'read-only' },
          { id: 'api', path: root, access: 'read-only' },
        ])
        expect(run.agent.instructions).toContain('callers, shared contracts')
        expect(run.prompt).toContain('Dashboard uses the billing API contracts')
        expect(await run.approve('Write', 'README.md')).toBe('deny')
        expect(await run.approve('Bash', 'git checkout -b change')).toBe('deny')
        run.onText(
          JSON.stringify({
            status: 'selected',
            repositoryId: 'web',
            links: [{ repositoryId: 'api', access: 'edit' }],
            reason: 'Update dashboard and API contract.',
          }),
        )
      },
    })
    const result = await runClientEffect(
      s.titles.selectProjectsEffect({ id: 'auto', text: 'Change billing behavior' }),
    )
    expect(result.linkedCheckouts?.[0].access).toBe('edit')
    expect(result.linkedCheckoutSetup).toBeUndefined()
    expect(result.messages).toEqual([])
    expect(captured?.sessionId).toBeUndefined()
    expect(captured?.taskId).toBeUndefined()
    expect(captured?.ephemeral).toBe(true)
    expect(existsSync(captured?.cwd ?? '')).toBe(false)
    expect(await readFile(join(root, 'README.md'), 'utf8')).toBe(
      'Dashboard uses the billing API contracts.',
    )
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('rejects a project whose path changes during Scope investigation', async () => {
  const s = autoFixture()
  const before = s.store.task('auto')
  vi.spyOn(s.registry, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      s.store.update((w) => ({
        ...w,
        repositories: w.repositories.map((repo) =>
          repo.id === 'api' ? { ...repo, path: '/replacement' } : repo,
        ),
      }))
      run.onText(
        JSON.stringify({
          status: 'selected',
          repositoryId: 'web',
          links: [{ repositoryId: 'api', access: 'read-only' }],
          reason: 'Needs API reference',
        }),
      )
    },
  })
  try {
    await expect(
      runClientEffect(s.titles.selectProjectsEffect({ id: 'auto', text: 'Change dashboard' })),
    ).rejects.toThrow('A project changed during Scope selection')
    expect(s.store.task('auto')).toEqual(before)
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it('keeps additional selector prompts separate when inheriting the title model', async () => {
  const s = autoFixture()
  new RuntimePreferences(s.db).save({
    enableAutoProjectSelection: true,
    enableSmartModelSelection: true,
  })
  const prompts = {
    scopePrompt: 'Prefer the implementation owner.',
    tunePrompt: 'Prefer fast models for small fixes.',
    maestroPrompt: 'Prefer Claude for interface work.',
  }
  s.titles.save({ inheritTitleModel: true, ...prompts }, 'auto-selection')
  expect(new TitleGeneration(s.db, s.store, s.registry).read('auto-selection')).toMatchObject(
    prompts,
  )
  const runs: AgentRun[] = []
  vi.spyOn(s.registry, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onText(
        JSON.stringify({ status: 'selected', repositoryId: null, links: [], reason: 'General' }),
      )
    },
  })
  try {
    await runClientEffect(s.titles.selectModelEffect('{}', 'auto'))
    await runClientEffect(s.titles.selectModelEffect('{}', 'smart'))
    await runClientEffect(s.titles.selectProjectsEffect({ id: 'auto', text: 'Plan a service' }))
    for (const [index, key] of (
      ['tunePrompt', 'maestroPrompt', 'scopePrompt'] as const
    ).entries()) {
      const instructions = runs[index]!.agent.instructions
      expect(instructions).toContain(prompts[key])
      for (const other of Object.keys(prompts).filter((other) => other !== key))
        expect(instructions).not.toContain(Reflect.get(prompts, other))
      expect(instructions).toContain('Return only JSON')
      expect(runs[index]!.agent.model).toBe('small-title-model')
    }
    expect(() =>
      s.titles.save({ inheritTitleModel: true, tunePrompt: 'x'.repeat(12001) }, 'auto-selection'),
    ).toThrow('12000')
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it('applies custom titlePrompt instructions on both native harness and direct text generator without leaking to selectors', async () => {
  const s = setup()
  const runs: AgentRun[] = []
  vi.spyOn(s.registry, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onText('Fix billing webhook retries')
    },
  })
  const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      JSON.stringify({
        choices: [{ message: { content: 'Fix billing webhook retries' } }],
      }),
    ),
  )
  try {
    s.titles.save({
      agentId: 'harness',
      model: 'title-model',
      titlePrompt: 'Keep titles under 6 words and never use em-dashes.',
    })
    expect(s.titles.read().titlePrompt).toBe('Keep titles under 6 words and never use em-dashes.')
    expect(await s.titles.generate({ text: 'Fix webhook retry backoff' })).toEqual({
      title: 'Fix billing webhook retries',
    })
    expect(runs[0]?.agent.instructions).toContain(
      'Keep titles under 6 words and never use em-dashes.',
    )
    expect(runs[0]?.agent.instructions).toContain('apply within the title rules below')

    s.titles.save({
      generator: { kind: 'openai', model: 'qwen4-35b-a3b', baseUrl: 'http://127.0.0.1:1234/v1' },
      titlePrompt: 'Use sentence case.',
    })
    expect(await s.titles.generate({ text: 'Fix webhook retry backoff' })).toEqual({
      title: 'Fix billing webhook retries',
    })
    const rawBody = fetcher.mock.calls[0]?.[1]?.body
    const body = JSON.parse(typeof rawBody === 'string' ? rawBody : '{}')
    expect(body.messages?.[0]?.content).toContain('Use sentence case.')

    expect(() =>
      s.titles.save({ agentId: 'harness', model: 'title-model', titlePrompt: 'x'.repeat(12001) }),
    ).toThrow('12000')
  } finally {
    fetcher.mockRestore()
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it('recovers a committed Scope selection after a lost reply and runtime restart without rerunning the model', async () => {
  const s = autoFixture()
  s.store.update((w) => ({
    ...w,
    repositories: w.repositories.filter((repo) => repo.kind === 'scratch'),
  }))
  const input = { id: 'auto', requestId: 'first-send', text: 'General planning question' }
  try {
    const selected = await runClientEffect(s.titles.selectProjectsEffect(input))
    const restarted = new TitleGeneration(s.db, s.store, s.registry)
    try {
      expect(await runClientEffect(restarted.selectProjectsEffect(input))).toEqual(selected)
      await expect(
        runClientEffect(restarted.selectProjectsEffect({ ...input, text: 'Different prompt' })),
      ).rejects.toThrow('another prompt')
      s.store.updateTask('auto', (current) => ({
        ...current,
        linkedCheckouts: [
          { id: 'manual', repositoryId: 'other', access: 'read-only', execution: 'main' },
        ],
      }))
      await expect(runClientEffect(restarted.selectProjectsEffect(input))).rejects.toThrow(
        'project changed',
      )
    } finally {
      await restarted.dispose()
    }
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it.each([false, true])(
  'generates titles without overwriting an intervening manual rename (%s)',
  async (rename) => {
    const s = autoFixture()
    s.store.updateTask('auto', (task) => ({ ...task, title: 'Provisional title' }))
    vi.spyOn(s.registry, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        if (rename) s.store.updateTask('auto', (task) => ({ ...task, title: 'My title' }))
        run.onText('Generated title')
      },
    })
    try {
      await runClientEffect(
        s.titles.generateEffect({
          text: 'Summarize this task',
          taskId: 'auto',
          expectedTitle: 'Provisional title',
        }),
      )
      expect(s.store.task('auto').title).toBe(rename ? 'My title' : 'Generated title')
    } finally {
      await s.titles.dispose()
      await s.registry.dispose()
      s.db.close()
    }
  },
)

it('uses a direct API target for utility text without launching a coding harness', async () => {
  const s = setup()
  const provider = vi.spyOn(s.registry, 'get')
  const fetcher = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'Useful title' } }] })),
    )
  try {
    s.titles.save({
      generator: { kind: 'openai', model: 'small', baseUrl: 'http://127.0.0.1:1234/v1' },
    })
    expect(s.titles.read().generator?.model).toBe('small')
    expect(await s.titles.generate({ text: 'Make this easier' })).toEqual({ title: 'Useful title' })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(provider).not.toHaveBeenCalled()
  } finally {
    fetcher.mockRestore()
    provider.mockRestore()
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

function suggestionTask() {
  const at = FIXED_ISO
  return decode(taskSchema, {
    id: 'suggestion',
    archived: true,
    title: 'Task',
    repositoryId: 'repo',
    agentId: 'harness',
    status: 'review',
    createdAt: at,
    files: [],
    draft: '',
    example: false,
    messages: [
      { id: 'user', role: 'user', text: 'Build a useful app', createdAt: at },
      { id: 'assistant', role: 'assistant', text: 'The app is ready.', createdAt: at },
    ],
    turns: [
      {
        id: 'turn',
        assistantId: 'assistant',
        agentId: 'harness',
        provider: 'codex',
        model: 'task-model',
        startedAt: at,
        status: 'completed',
      },
    ],
  })
}
it('keeps suggestions off by default and coalesces each completed human turn', async () => {
  const s = setup()
  const task = suggestionTask()
  s.store.update((workspace) => ({ ...workspace, tasks: [task] }))
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    input.onText('Add a settings page')
  })
  const provider = vi
    .spyOn(s.registry, 'get')
    .mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  try {
    expect(() => s.titles.suggestNextPrompt(task.id, 'turn')).toThrow('Enable')
    new RuntimePreferences(s.db).save({ suggestNextPrompt: true })
    s.store.update((workspace) => ({
      ...workspace,
      agents: workspace.agents.map((agent) => ({ ...agent, model: 'later-model' })),
    }))
    expect(
      await Promise.all([
        s.titles.suggestNextPrompt(task.id, 'turn'),
        s.titles.suggestNextPrompt(task.id, 'turn'),
      ]),
    ).toEqual([
      { turnId: 'turn', text: 'Add a settings page' },
      { turnId: 'turn', text: 'Add a settings page' },
    ])
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0][0]).toMatchObject({
      ephemeral: true,
      tools: 'none',
      agent: { model: 'task-model', permission: 'read-only' },
    })
    expect(s.store.task(task.id).messages).toEqual(task.messages)
    expect(s.store.task(task.id).draft).toBe(task.draft)
  } finally {
    provider.mockRestore()
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})
it('discards an outdated suggestion and ignores automation turns', async () => {
  const s = setup()
  const task = suggestionTask()
  s.store.update((workspace) => ({ ...workspace, tasks: [task] }))
  new RuntimePreferences(s.db).save({ suggestNextPrompt: true })
  let release: () => void = () => {}
  let readyResolve: () => void = () => {}
  const ready = new Promise<void>((resolve) => {
    readyResolve = resolve
  })
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    readyResolve()
    await new Promise<void>((resolve) => {
      release = resolve
    })
    input.onText('Stale suggestion')
  })
  const provider = vi
    .spyOn(s.registry, 'get')
    .mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  try {
    const result = s.titles.suggestNextPrompt(task.id, 'turn')
    await ready
    s.store.updateTask(task.id, (task) => ({ ...task, status: 'running' }))
    release()
    expect(await result).toEqual({ turnId: 'turn', text: '' })
    s.store.update((workspace) => ({
      ...workspace,
      tasks: workspace.tasks.map((current) =>
        current.id === task.id
          ? {
              ...task,
              status: 'review',
              messages: task.messages.map((message) =>
                message.role === 'user'
                  ? { ...message, source: { kind: 'system' as const, label: 'Automatic retry' } }
                  : message,
              ),
            }
          : current,
      ),
    }))
    expect(await s.titles.suggestNextPrompt(task.id, 'turn')).toEqual({ turnId: 'turn', text: '' })
    expect(run).toHaveBeenCalledTimes(1)
  } finally {
    release()
    provider.mockRestore()
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it('suggests the next prompt for completed ACP and Antigravity turns', async () => {
  const s = setup()
  const at = FIXED_ISO
  const agyAgent = {
    ...defaultTaskHarness('acp'),
    id: 'dovo:antigravity',
    name: 'Antigravity',
    endpoint: 'agy',
    args: ['acp'],
    model: 'gemini-4-neon',
  }
  const task = decode(taskSchema, {
    ...suggestionTask(),
    id: 'acp-suggestion',
    agentId: 'dovo:antigravity',
    turns: [
      {
        id: 'acp-turn',
        assistantId: 'assistant',
        agentId: 'dovo:antigravity',
        provider: 'acp',
        model: 'gemini-4-neon',
        startedAt: at,
        status: 'completed',
      },
    ],
  })
  s.store.update((workspace) => ({
    ...workspace,
    agents: [agyAgent],
    tasks: [task],
  }))
  new RuntimePreferences(s.db).save({ suggestNextPrompt: true })
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    input.onText('Run the regression suite')
  })
  const provider = vi
    .spyOn(s.registry, 'get')
    .mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  try {
    expect(await s.titles.suggestNextPrompt(task.id, 'acp-turn')).toEqual({
      turnId: 'acp-turn',
      text: 'Run the regression suite',
    })
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0][0]).toMatchObject({
      ephemeral: true,
      tools: 'none',
      agent: { provider: 'acp', model: 'gemini-4-neon', permission: 'read-only' },
    })
  } finally {
    provider.mockRestore()
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it.each(['success', 'invalid', 'edited'] as const)(
  'publishes Scope stages and clears only its progress after %s',
  async (outcome) => {
    const s = autoFixture()
    const gate = testGate()
    const stages: string[] = []
    const unsubscribe = s.store.onCommitted((_before, after) => {
      const step = after.tasks.find((task) => task.id === 'auto')?.preparation?.current
      if (step) stages.push(step)
    })
    vi.spyOn(s.registry, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        await gate.promise
        run.onText(
          outcome === 'invalid'
            ? 'invalid JSON'
            : JSON.stringify({
                status: 'selected',
                repositoryId: 'web',
                links: [],
                reason: 'Dashboard request',
              }),
        )
      },
    })
    const before = s.store.task('auto')
    let pending: Promise<unknown> | undefined
    try {
      pending = runClientEffect(
        s.titles.selectProjectsEffect({ id: 'auto', text: 'Change the dashboard' }),
      )
      await vi.waitFor(() =>
        expect(s.store.taskSummary('auto')).toMatchObject({
          status: 'draft',
          autoProject: true,
          preparation: { current: 'scope' },
        }),
      )
      expect(stages).toContain('scope-context')
      expect(stages).toContain('scope')
      if (outcome === 'edited')
        s.store.updateTask('auto', (task) => ({ ...task, draft: 'Keep my new draft' }))
      gate.resolve()
      const result = await pending.then(
        () => undefined,
        (error) => (error instanceof Error ? error.message : String(error)),
      )
      const expectedErrors = {
        success: undefined,
        invalid: expect.stringMatching(/Scope returned an invalid/),
        edited: expect.stringMatching(/thread changed during Scope/),
      }
      const expectedTasks = {
        success: expect.objectContaining({ repositoryId: 'web' }),
        invalid: before,
        edited: expect.objectContaining({ draft: 'Keep my new draft' }),
      }
      expect(result).toEqual(expectedErrors[outcome])
      expect(s.store.task('auto')).toEqual(expectedTasks[outcome])
      expect(s.store.task('auto').preparation).toBeUndefined()
    } finally {
      gate.resolve()
      await pending?.catch(() => {})
      unsubscribe()
      await s.titles.dispose()
      await s.registry.dispose()
      s.db.close()
    }
  },
)

function testGate() {
  let complete: () => void
  const promise = new Promise<void>((resolve) => {
    complete = resolve
  })
  return { promise, resolve: () => complete() }
}

it.each(
  (['quick', 'standard', 'thorough'] as const).flatMap((depth) =>
    (['review', 'combine'] as const).map((phase) => ({ depth, phase })),
  ),
)(
  'enforces the $depth PR tool policy for $phase through the provider boundary',
  async ({ depth, phase }) => {
    const s = setup()
    const tools = depth !== 'quick' && phase !== 'combine'
    const captured: AgentRun[] = []
    const provider = vi.spyOn(s.registry, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (input) => {
        captured.push(input)
        input.onText('Investigating the revision')
        input.onTextBoundary?.()
        if (tools) input.onActivity('Read')
        input.onText('{"summary":"Verified result","findings":[],"notVerified":[]}')
      },
    })
    try {
      const result = await s.titles.reviewPull(
        '{}',
        { agentId: 'harness', model: 'review-model', reasoning: '' },
        new AbortController().signal,
        phase,
        [],
        { depth, directory: '/captured-pr' },
      )
      expect(JSON.parse(result).summary).toBe('Verified result')
      const run = captured[0]
      expect(run.tools).toBe(tools ? undefined : 'none')
      expect(run.linkedDirectories).toEqual(
        tools ? [{ id: 'pr-source', path: '/captured-pr', access: 'read-only' }] : undefined,
      )
      expect(run.agent.permission).toBe('read-only')
      expect(run.agent.resources).toBeUndefined()
      expect(run.isolateSettings).toBe(true)
      expect(await run.approve('Write', 'Attempt to edit')).toBe('deny')
      expect(run.agent.instructions).toContain(tools ? 'Use read-only tools' : 'No tools, files')
      expect(s.store.get().tasks).toEqual([])
    } finally {
      provider.mockRestore()
      await s.titles.dispose()
      await s.registry.dispose()
      s.db.close()
    }
  },
)

it('runs title generation with tools disabled, isolated settings, and single-line wrapper cleanup', async () => {
  const s = setup()
  let captured: AgentRun | undefined
  vi.spyOn(s.registry, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      captured = run
      run.onText('<think>Pick concise title.</think>\nTitle: **Fix webhook retries — backoff**')
    },
  })
  try {
    s.titles.save({ agentId: 'harness', model: 'title-model' })
    expect(await s.titles.generate({ text: 'Fix webhook retry backoff' })).toEqual({
      title: 'Fix webhook retries - backoff',
    })
    expect(captured?.tools).toBe('none')
    expect(captured?.isolateSettings).toBe(true)
  } finally {
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
  }
})

it('allows Scope project selection to run against a direct text generator without crashing', async () => {
  const s = setup()
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'dovo-scope-gen-')))
  const scratchDir = await realpath(await mkdtemp(join(tmpdir(), 'dovo-scope-scratch-')))
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({ name: '@acme/billing-api', description: 'Stripe webhook service' }),
  )
  new RuntimePreferences(s.db).save({ enableAutoProjectSelection: true })
  s.store.update((w) => ({
    ...w,
    repositories: [
      { id: 'scratch', name: 'General', path: scratchDir, branch: 'main', kind: 'scratch' },
      { id: 'billing', name: 'billing-api', path: dir, branch: 'main' },
    ],
    tasks: [
      decode(taskSchema, {
        id: 'auto-gen',
        title: 'Draft',
        repositoryId: 'scratch',
        agentId: '',
        status: 'draft',
        createdAt: '',
        messages: [],
        files: [],
        draft: 'Fix Stripe webhook handling',
        example: false,
        autoProject: true,
      }),
    ],
  }))
  const provider = vi.spyOn(s.registry, 'get')
  const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                status: 'selected',
                repositoryId: 'billing',
                links: [],
                reason: 'billing-api owns Stripe webhooks.',
              }),
            },
          },
        ],
      }),
    ),
  )
  try {
    s.titles.save({
      generator: { kind: 'openai', model: 'qwen4-35b-a3b', baseUrl: 'http://127.0.0.1:1234/v1' },
    })
    const updated = await runClientEffect(
      s.titles.selectProjectsEffect({ id: 'auto-gen', text: 'Fix Stripe webhook handling' }),
    )
    expect(updated.repositoryId).toBe('billing')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(provider).not.toHaveBeenCalled()
  } finally {
    fetcher.mockRestore()
    provider.mockRestore()
    await s.titles.dispose()
    await s.registry.dispose()
    s.db.close()
    await rm(dir, { recursive: true, force: true })
    await rm(scratchDir, { recursive: true, force: true })
  }
})

it('accepts built-in title agents and executable-only ACP launches', () => {
  const { titles, db } = setup()
  try {
    expect(titles.save({ agentId: 'dovo:codex', model: 'test' })).toMatchObject({
      agentId: 'dovo:codex',
    })
    expect(
      titles.save({
        harness: { ...defaultTaskHarness('acp'), executablePath: '/opt/acp' },
        model: 'test',
      }),
    ).toMatchObject({ harness: { executablePath: '/opt/acp' } })
  } finally {
    db.close()
  }
})
