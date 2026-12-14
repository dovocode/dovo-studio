import type { AgentAdapter } from '../agents/execution/types'
import { expect, it, vi } from 'vite-plus/test'
import { Approvals } from '../agents/execution/approvals'
import { Activity, redact } from './activity'
import { openDatabase } from './database'
import { WorkspaceStore } from './workspace'
import { recentTools, type Task } from '@dovo/protocol'

it('indexes tool pages and lookups by saved call identity without indexing unrelated activity', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db)
    const insert = db.prepare('INSERT INTO activity VALUES(?,?,?,?,?,?)')
    insert.run('old', '2026-01-01', 'tool', 'task', 'Old unreadable entry', '{')
    log.add('tool', 'task', 'Check', { turnId: 'turn', toolId: 'call', status: 'failed' }, 'end')
    expect(log.overview(0, 'task', true).events).toContainEqual(
      expect.objectContaining({ id: 'end', status: 'failed' }),
    )
    const plans = [
      db
        .prepare(
          "EXPLAIN QUERY PLAN SELECT * FROM activity WHERE scope=? AND kind='tool' ORDER BY time DESC,id DESC LIMIT 100",
        )
        .all('task'),
      db
        .prepare(
          'EXPLAIN QUERY PLAN SELECT * FROM activity_tool_index WHERE scope=? AND turn_id=? AND tool_id=?',
        )
        .all('task', 'turn', 'call'),
    ]
    expect(plans[0]).toContainEqual(
      expect.objectContaining({ detail: expect.stringContaining('activity_tool_scope_time') }),
    )
    expect(plans[1]).toContainEqual(
      expect.objectContaining({ detail: expect.stringContaining('activity_tool_index_call') }),
    )
    const legacyExpressionIndexes = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='index' AND name IN ('activity_tool_call','activity_tool_blocks','activity_terminal_receipt')",
      )
      .all()
    expect(legacyExpressionIndexes).toEqual([])
  } finally {
    db.close()
  }
})

it('keeps the first input and full duration when progress and completion fall on a later page', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db)
    const insert = db.prepare('INSERT INTO activity VALUES(?,?,?,?,?,?)')
    const tool = (id: string, time: string, status: string) =>
      insert.run(
        id,
        time,
        'tool',
        'task',
        id,
        JSON.stringify({ turnId: 'turn', toolId: 'call', status }),
      )
    tool('start', '2026-01-01T09:00:00Z', 'running')
    for (let index = 0; index < 98; index++)
      insert.run(String(index), '2026-01-01T09:00:05Z', 'agent', 'task', 'Other activity', '{}')
    tool('progress', '2026-01-01T09:00:10Z', 'in_progress')
    tool('finish', '2026-01-01T09:00:11Z', 'completed')

    const page = log.overview(0, 'task')
    expect(page.events[0]).toMatchObject({
      id: 'finish',
      inputEventId: 'start',
      durationMs: 11000,
    })
    expect(page.before).toBe('100')
    expect(log.overview(100, 'task').events).toEqual([])

    // With identical times a call still belongs to exactly one page.
    db.prepare("UPDATE activity SET time='2026-01-01T09:00:00Z'").run()
    db.prepare("UPDATE activity SET id='-finish' WHERE id='finish'").run()
    db.prepare("UPDATE activity SET id='001' WHERE id='start'").run()
    const tied = [0, 100].flatMap((offset) => log.overview(offset, 'task').events)
    expect(tied.filter((event) => event.kind === 'tool')).toMatchObject([
      { id: '-finish', inputEventId: '001' },
    ])
  } finally {
    db.close()
  }
})

it('keeps one command across pages while retaining failed wrappers and calls from other turns and threads', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db)
    const command = 'pnpm test'
    const insert = db.prepare('INSERT INTO activity VALUES(?,?,?,?,?,?)')
    insert.run(
      'receipt',
      '2026-01-01T09:00:00Z',
      'tool',
      'task',
      'Terminal command',
      JSON.stringify({
        turnId: 'turn',
        toolId: 'terminal:1',
        status: 'completed',
        terminalCommand: true,
        presentation: { kind: 'command', title: command, input: command, output: 'Run complete.' },
      }),
    )
    for (let index = 0; index < 99; index++)
      insert.run(String(index), '2026-01-01T09:00:05Z', 'agent', 'task', 'Other activity', '{}')
    for (const [id, scope, turnId, status] of [
      ['ok', 'task', 'turn', 'completed'],
      ['failure', 'task', 'turn', 'failed'],
      ['other-turn', 'task', 'other', 'completed'],
      ['other-task', 'other', 'turn', 'completed'],
    ])
      insert.run(
        id,
        '2026-01-01T09:00:10Z',
        'tool',
        scope,
        'terminal_run',
        JSON.stringify({
          turnId,
          toolId: id,
          status,
          event: { item: { tool: 'terminal_run', arguments: { command } } },
        }),
      )

    const commands = [0, 100]
      .flatMap((offset) => log.overview(offset).events)
      .filter((event) => event.kind === 'tool')
    expect(commands.map((event) => event.id).sort()).toEqual([
      'failure',
      'other-task',
      'other-turn',
      'receipt',
    ])
    expect(commands.find((event) => event.id === 'receipt')).toMatchObject({
      command,
      preview: 'Run complete.',
    })
  } finally {
    db.close()
  }
})

it('ends only pending provider tools from the selected session, including older pages and split Claude calls', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db)
    const add = (toolId: string, status: string, providerSessionId = 'lost', providerTool = true) =>
      log.add('tool', 'parent', toolId, {
        turnId: 'turn',
        toolId,
        status,
        providerTool,
        providerSessionId,
      })
    add('pending', 'running')
    add('completed', 'running')
    add('completed', 'completed')
    add('stopped', 'cancelled')
    add('new-session', 'running', 'new')
    add('app-owned', 'running', 'lost', false)
    log.add('tool', 'child', 'Independent', {
      turnId: 'turn',
      toolId: 'independent',
      status: 'running',
      providerTool: true,
      providerSessionId: 'lost',
    })
    log.add('tool', 'parent', 'Split calls', {
      turnId: 'turn',
      toolId: 'a,b',
      providerTool: true,
      providerSessionId: 'lost',
      status: 'running',
      event: {
        message: {
          content: [
            { type: 'tool_use', id: 'a', name: 'Read', input: { file_path: '/a' } },
            { type: 'tool_use', id: 'b', name: 'Read', input: { file_path: '/b' } },
          ],
        },
      },
    })
    for (let index = 0; index < 110; index++)
      log.add('tool', 'parent', 'Later', {
        turnId: 'other',
        toolId: String(index),
        status: 'completed',
      })
    log.finishProviderTools('parent', { sessionId: 'lost' }, 'interrupted')
    log.finishProviderTools('parent', { sessionId: 'lost' }, 'failed')
    const events = [0, 100].flatMap((offset) => log.list('', 'tool', offset, 'parent').events)
    const status = Object.fromEntries(
      recentTools(events).map((tool) => [JSON.parse(tool.payload).toolId, tool.status]),
    )
    expect(status).toMatchObject({
      pending: 'interrupted',
      a: 'interrupted',
      b: 'interrupted',
      completed: 'completed',
      stopped: 'cancelled',
      'new-session': 'running',
      'app-owned': 'running',
    })
    expect(recentTools(log.list('', 'tool', 0, 'child').events)[0].status).toBe('running')
  } finally {
    db.close()
  }
})

it('settles a failed attempt without changing tools from another turn', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db)
    for (const turnId of ['failed', 'new'])
      log.add('tool', 'task', 'Read', {
        turnId,
        toolId: 'read',
        status: 'running',
        providerTool: true,
      })
    log.finishProviderTools('task', { turnId: 'failed' }, 'failed')
    expect(
      recentTools(log.list('', 'tool', 0, 'task').events).map((tool) => [tool.turnId, tool.status]),
    ).toEqual(
      expect.arrayContaining([
        ['failed', 'failed'],
        ['new', 'running'],
      ]),
    )
  } finally {
    db.close()
  }
})
it('notifies only affected activity owners and detaches stopped listeners', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db)
    const notify = vi.fn<() => void>()
    const first = log.watchScope('task', notify)
    const second = log.watchScope('task', notify)
    log.add('tool', 'child', 'Unrelated')
    log.add('request', 'task', 'Request')
    expect(notify).not.toHaveBeenCalled()
    log.add('tool', 'task', 'Artifact', {}, 'artifact:one:1')
    expect(notify).toHaveBeenCalledTimes(2)
    first.stop()
    first.stop()
    log.removeArtifacts('task')
    expect(notify).toHaveBeenCalledTimes(3)
    second.stop()
    log.add('tool', 'task', 'Later')
    log.pruneBefore(new Date(Date.now() + 60000).toISOString())
    expect(notify).toHaveBeenCalledTimes(3)
  } finally {
    db.close()
  }
})
it.each(['preparing', 'finalizing', 'provider'] as const)(
  'does not resurrect pruned assistant history when restarting during %s',
  (runPhase) => {
    const db = openDatabase(':memory:')
    try {
      const activity = new Activity(db)
      const store = new WorkspaceStore(db, (change) => activity.workspace(change))
      store.update((workspace) => ({
        ...workspace,
        tasks: [
          {
            id: 'task',
            title: 'Task',
            repositoryId: '',
            agentId: '',
            status: 'review',
            createdAt: new Date().toISOString(),
            messages: [{ id: 'finished-answer', role: 'assistant', text: 'Pruned answer' }],
            turns: [
              {
                id: 'finished-turn',
                assistantId: 'finished-answer',
                status: 'completed',
                agentId: '',
                provider: 'codex',
                model: '',
                startedAt: new Date().toISOString(),
                finishedAt: new Date().toISOString(),
              },
            ],
            files: [],
            draft: '',
            example: false,
          },
        ],
      }))
      activity.pruneBefore(new Date(Date.now() + 60_000).toISOString())
      store.updateTaskHistory('task', (task) => ({
        ...task,
        status: 'running',
        runPhase,
        // A running task without a saved turn gives no evidence that an older reply
        // was in flight. Recovery must not guess from the last message in its history.
        turns: runPhase === 'provider' ? undefined : task.turns,
      }))
      const reopenedActivity = new Activity(db)
      new WorkspaceStore(db, (change) => reopenedActivity.workspace(change))
      expect(reopenedActivity.list('', 'message', 0).events).toEqual([])
    } finally {
      db.close()
    }
  },
)
it('retains message history after tasks are removed and keeps the streamed message current', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db),
      store = new WorkspaceStore(db, (change) => log.workspace(change))
    store.update((w) => ({
      ...w,
      tasks: [
        {
          id: 'task',
          title: 'Test',
          repositoryId: 'repo',
          agentId: 'agent',
          status: 'running',
          createdAt: new Date().toISOString(),
          messages: [{ id: 'm', role: 'assistant', text: 'Hi' }],
          files: [],
          draft: '',
          example: false,
        },
      ],
    }))
    store.updateTaskHistory('task', (t) => ({
      ...t,
      messages: [{ id: 'm', role: 'assistant', text: 'Hi there' }],
    }))
    store.update((w) => ({ ...w, tasks: [] }))
    const events = log.list('', 'message', 0).events
    expect(events).toHaveLength(1)
    expect(events[0].payload).toContain('Hi there')
  } finally {
    db.close()
  }
})
it('redacts credentials from structured integration records', () => {
  expect(
    redact({
      token: 'secret',
      nested: { password: 'hidden', managementKey: 'private-hub-key' },
      text: 'Bearer abc',
    }),
  ).toEqual({
    token: '[redacted]',
    nested: { password: '[redacted]', managementKey: '[redacted]' },
    text: 'Bearer [redacted]',
  })
})

it('retains approval requests and decisions, redacting CLI credentials without losing exit codes', async () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db)
    const approvals = new Approvals(log)
    const result = approvals.request(
      'task',
      'Run tool',
      'Tool details',
      new AbortController().signal,
    )
    const id = approvals.list()[0].id
    approvals.respond(id, true)
    await expect(result).resolves.toBe('approve')
    expect(log.list('', 'approval', 0).events).toHaveLength(2)
    expect(redact({ args: ['cli', '--token', 'private'], exitCode: 1 })).toEqual({
      args: ['cli', '--token', '[redacted]'],
      exitCode: 1,
    })
  } finally {
    db.close()
  }
})

it('remembers exact command approvals per project and allows them after restart', async () => {
  const db = openDatabase(':memory:')
  try {
    const store = new WorkspaceStore(db)
    store.update((workspace) => ({
      ...workspace,
      repositories: [{ id: 'repo', name: 'Project', path: '/tmp/project', branch: 'main' }],
      tasks: [
        {
          id: 'task',
          title: 'Test',
          repositoryId: 'repo',
          agentId: 'agent',
          status: 'running',
          createdAt: new Date().toISOString(),
          messages: [],
          files: [],
          draft: '',
          example: false,
        },
      ],
    }))
    const approvals = new Approvals(undefined, store)
    const first = approvals.request(
      'task',
      'Run command',
      JSON.stringify({ command: 'pnpm test' }),
      new AbortController().signal,
      'command',
    )
    approvals.respond(approvals.list()[0].id, true, true)
    await expect(first).resolves.toBe('always')
    expect(store.get().repositories[0].approvedCommands).toEqual(['pnpm test'])
    const reopened = new Approvals(undefined, new WorkspaceStore(db))
    await expect(
      reopened.request(
        'task',
        'Run command',
        JSON.stringify({ command: 'pnpm test' }),
        new AbortController().signal,
        'command',
      ),
    ).resolves.toBe('approve')
    expect(reopened.list()).toHaveLength(0)
    const other = reopened.request(
      'task',
      'Run command',
      JSON.stringify({ command: 'pnpm build' }),
      new AbortController().signal,
      'command',
    )
    expect(reopened.list()).toHaveLength(1)
    reopened.respond(reopened.list()[0].id, false)
    await expect(other).resolves.toBe('deny')
  } finally {
    db.close()
  }
})

it('reads tools and reasoning together while excluding raw diagnostics and other task scopes', () => {
  const db = openDatabase(':memory:')
  try {
    const activity = new Activity(db)
    activity.add('tool', 'one', 'Read file', { toolId: 'tool' }, 'tool')
    activity.add('reasoning', 'one', 'Reasoning', { reasoning: { text: 'First' } }, 'summary')
    activity.add('reasoning', 'one', 'Reasoning', { reasoning: { text: 'Final' } }, 'summary')
    activity.add('agent-event', 'one', 'Raw provider event', {})
    activity.add('reasoning', 'two', 'Other task reasoning', {})
    const rows = activity.list('', 'task-activity', 0, 'one').events
    expect(rows.map((row) => row.kind).sort()).toEqual(['reasoning', 'tool'])
    expect(rows.find((row) => row.id === 'summary')?.payload).toContain('Final')
    expect(activity.list('Final', 'task-activity', 0, 'one').events).toHaveLength(1)
    expect(activity.list('', 'tool', 0, 'one').events).toHaveLength(1)
  } finally {
    db.close()
  }
})

it('redacts historical literal credentials when upgrading the activity database', () => {
  const db = openDatabase(':memory:')
  try {
    new Activity(db)
    db.prepare('DELETE FROM documents WHERE id=?').run('activity-redaction-v4')
    db.prepare('INSERT INTO activity VALUES (?, ?, ?, ?, ?, ?)').run(
      'old',
      new Date().toISOString(),
      'request',
      'mcp',
      'Old request',
      JSON.stringify({
        envValues: { CUSTOM_VALUE: 'historical-secret' },
        'X-API-Key': 'historical-key',
        error: 'env.KEY: Expected string, actual "historical-error-secret"',
      }),
    )
    db.prepare('INSERT INTO activity VALUES (?, ?, ?, ?, ?, ?)').run(
      'corrupt',
      new Date().toISOString(),
      'request',
      'mcp',
      'historical-unknown-secret',
      '{"envValues":{"KEY":"historical-unknown-secret"',
    )
    const upgraded = new Activity(db)
    const encoded = JSON.stringify(upgraded.list('', '', 0))
    expect(encoded).not.toContain('historical-secret')
    expect(encoded).not.toContain('historical-key')
    expect(encoded).not.toContain('historical-error-secret')
    expect(encoded).not.toContain('historical-unknown-secret')
  } finally {
    db.close()
  }
})

it('filters scoped activity without losing tool kinds, search matches, or pagination', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db)
    log.add('tool', 'thread', 'Command', { text: 'needle' }, 'a')
    log.add('reasoning', 'thread', 'Thinking', {}, 'b')
    log.add('task-activity', 'thread', 'State', {}, 'c')
    log.add('message', 'thread', 'Message', {}, 'd')
    log.add('tool', 'other', 'Command', { text: 'needle' }, 'e')
    db.prepare('UPDATE activity SET time=?').run('2026-10-01T12:00:00Z')
    expect(log.list('', 'task-activity', 0, 'thread').events.map((item) => item.id)).toEqual([
      'c',
      'b',
      'a',
    ])
    expect(log.list('needle', 'task-activity', 0, 'thread').events.map((item) => item.id)).toEqual([
      'a',
    ])
    expect(log.list('', 'task-activity', 1, 'thread').events.map((item) => item.id)).toEqual([
      'b',
      'a',
    ])
    expect(log.list('', 'tool', 0, 'thread').events.map((item) => item.id)).toEqual(['a'])
    expect(log.list('', '', 0, 'thread').events).toHaveLength(4)
    expect(log.list('', '', 0).events).toHaveLength(5)
  } finally {
    db.close()
  }
})

it('never serializes unchanged historical messages during metadata and streaming updates', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db),
      store = new WorkspaceStore(db)
    store.update((workspace) => ({
      ...workspace,
      tasks: [
        {
          id: 'task',
          title: 'Task',
          repositoryId: 'repo',
          agentId: 'agent',
          createdAt: '2026-10-01T00:00:00Z',
          status: 'draft',
          draft: '',
          files: [],
          messages: [
            { id: 'old', role: 'user', text: 'Large history' },
            { id: 'current', role: 'assistant', text: 'First' },
          ],
          example: false,
        },
      ],
    }))
    const before = store.get(),
      summary = before.tasks[0]!,
      task = store.task('task')
    const serialize = vi.fn<() => never>(() => {
      throw new Error('Unchanged history was serialized')
    })
    Object.defineProperty(task.messages[0], 'toJSON', { value: serialize })
    const audit = (after: Task) =>
      log.workspace({
        before,
        after: { ...before, tasks: [{ ...summary, activity: after.activity }] },
        histories: new Map([['task', { before: task, after }]]),
      })
    audit({ ...task, activity: 'Working', messages: [...task.messages] })
    audit({
      ...task,
      messages: [task.messages[0]!, { ...task.messages[1]!, text: 'Streamed' }],
    })
    expect(serialize).not.toHaveBeenCalled()
    expect(log.list('', 'message', 0).events).toHaveLength(1)
  } finally {
    db.close()
  }
})

it('audits streaming content only at boundaries, completion and removal while history stays live', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db)
    const store = new WorkspaceStore(db, (change) => log.workspace(change))
    store.update((workspace) => ({
      ...workspace,
      tasks: [
        {
          id: 'stream',
          title: 'Stream',
          repositoryId: '',
          agentId: '',
          createdAt: new Date().toISOString(),
          status: 'running',
          messages: [{ id: 'answer', role: 'assistant', text: '' }],
          files: [],
          draft: '',
          example: false,
        },
      ],
    }))
    const add = vi.spyOn(log, 'add')
    const begin = performance.now()
    for (let index = 1; index <= 100; index++) {
      store.updateTaskHistory('stream', (task) => ({
        ...task,
        messages: [{ id: 'answer', role: 'assistant', text: 'x'.repeat(index * 1000) }],
      }))
      expect(store.task('stream').messages[0].text.length).toBe(index * 1000)
    }
    expect(add.mock.calls.filter(([kind]) => kind === 'message')).toHaveLength(0)
    store.updateTaskHistory('stream', (task) => ({
      ...task,
      messages: task.messages.map((message) => ({ ...message, textBreaks: [message.text.length] })),
    }))
    store.updateTask('stream', (task) => ({ ...task, status: 'review' }))
    const calls = add.mock.calls.filter(([kind]) => kind === 'message')
    expect(calls).toHaveLength(1)
    const payloadCharacters = calls.reduce((sum, call) => sum + JSON.stringify(call[3]).length, 0)
    expect(payloadCharacters).toBeLessThan(101000)
    console.log(
      JSON.stringify({
        benchmark: 'stream-audit',
        updates: 100,
        messageWrites: calls.length,
        payloadCharacters,
        ms: performance.now() - begin,
      }),
    )
    expect(log.list('', 'message', 0).events[0].payload).toContain('x'.repeat(100000))
  } finally {
    db.close()
  }
})

it('keeps fake-provider streaming history live while auditing only meaningful boundaries', async () => {
  const { startRuntime } = await import('../index')
  const { fixture } = await import('../testing/fixture')
  const f = await fixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'stream-audit-test-owner-token-with-32-characters',
    port: 0,
  })
  try {
    const s = runtime.services
    s.store.update(() => f.workspace)
    const add = vi.spyOn(s.activity, 'add')
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        for (let index = 0; index < 12; index++) {
          run.onText('x'.repeat(1000))
          await vi.waitFor(() =>
            expect(s.store.task(run.taskId!).messages.at(-1)?.text.length).toBe((index + 1) * 1000),
          )
          if (index === 5) run.onTextBoundary?.()
        }
      },
    })
    const task = s.tasks.create({
      title: 'Stream',
      agentId: 'agent',
      repositoryId: 'repo',
      objective: 'Write',
    })
    await (
      await s.tasks.start(task.id)
    ).done
    expect(s.store.task(task.id).messages.at(-1)?.text).toBe('x'.repeat(12000))
    const writes = add.mock.calls.filter(
      ([kind, , summary]) => kind === 'message' && summary.startsWith('assistant'),
    )
    expect(writes).toHaveLength(2)
    expect(
      s.activity.list('', 'message', 0).events.some((row) => row.summary.startsWith('user')),
    ).toBe(true)
  } finally {
    vi.restoreAllMocks()
    await runtime.close()
    await f.cleanup()
  }
}, 15000)

it('tracks only watched thread activity and invalidates pruning without retaining stopped watches', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db)
    const first = log.watchScope('task'),
      second = log.watchScope('task')
    const initial = first.revision()
    log.add('tool', 'child', 'Unrelated')
    log.add('request', 'task', 'Unrelated request')
    expect(first.revision()).toBe(initial)
    log.add('tool', 'task', 'Artifact', {}, 'artifact:one:1')
    expect(first.revision()).toBeGreaterThan(initial)
    expect(second.revision()).toBe(first.revision())
    first.stop()
    first.stop()
    const stopped = first.revision()
    log.removeArtifacts('task')
    expect(second.revision()).toBeGreaterThan(stopped)
    second.stop()
    const released = second.revision()
    log.add('tool', 'task', 'Later')
    expect(second.revision()).toBe(released)
    const resumed = log.watchScope('task')
    expect(resumed.revision()).toBeGreaterThan(released)
    const beforePrune = resumed.revision()
    log.pruneBefore(new Date(Date.now() + 60000).toISOString())
    expect(resumed.revision()).toBeGreaterThan(beforePrune)
    resumed.stop()
  } finally {
    db.close()
  }
})

it('redacts supported embedded credential formats before persistence and on upgrade', () => {
  const db = openDatabase(':memory:')
  try {
    const text =
      'X-API-Key: header-secret Authorization: Basic dXNlcjpwYXNz JSON {"access_token":"json-secret","password":"escaped \\"quoted\\" secret"} ?ticket=url-secret&keep=visible'
    const log = new Activity(db)
    log.add('command', 'task', text, { output: text })
    const saved = JSON.stringify(log.list('', '', 0))
    for (const secret of ['header-secret', 'dXNlcjpwYXNz', 'json-secret', 'url-secret', 'quoted'])
      expect(saved).not.toContain(secret)
    expect(saved).toContain('keep=visible')
    db.prepare('DELETE FROM documents WHERE id=?').run('activity-redaction-v4')
    db.prepare('UPDATE activity SET payload=?,summary=?').run(
      JSON.stringify({ output: text }),
      text,
    )
    const upgraded = JSON.stringify(new Activity(db).list('', '', 0))
    for (const secret of ['header-secret', 'dXNlcjpwYXNz', 'json-secret', 'url-secret'])
      expect(upgraded).not.toContain(secret)
  } finally {
    db.close()
  }
})

it('uses partial indexes for task-activity and artifact lookups', () => {
  const db = openDatabase(':memory:')
  try {
    const log = new Activity(db)
    log.add('tool', 'task-1', 'Run check', { ok: true }, 'tool-1')
    log.add('tool', 'task-1', 'Artifact', { ok: true }, 'artifact:a1:1')
    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT * FROM (SELECT * FROM activity WHERE scope=? AND kind IN ('task-activity','tool','reasoning') ORDER BY time DESC,id DESC LIMIT 100 OFFSET ?) UNION SELECT * FROM activity WHERE scope=? AND kind='tool' AND id GLOB 'artifact:*' ORDER BY time DESC,id DESC`,
      )
      .all('task-1', 0, 'task-1')
      .map((row) => {
        const detail = (row as { detail?: unknown }).detail
        return typeof detail === 'string' ? detail : ''
      })
      .join('\n')
    expect(plan).toContain('activity_task_events')
    expect(plan).toContain('activity_task_artifacts')
  } finally {
    db.close()
  }
})

it('caps oversized tool payloads while preserving head/tail excerpts, image data, artifacts, and compacting legacy rows', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { toolImages } = await import('@dovo/protocol')
  const dir = await mkdtemp(join(tmpdir(), 'dovo-activity-cap-'))
  const dbPath = join(dir, 'runtime.sqlite')
  const db = openDatabase(dbPath)
  try {
    // New persistent databases enable incremental auto_vacuum automatically.
    expect(db.pragma('auto_vacuum', { simple: true })).toBe(2)

    const log = new Activity(db)
    const hugeOutput = `START-MARKER\n${'x'.repeat(400_000)}\nEND-SUCCESS-MARKER`
    log.add(
      'tool',
      'task',
      'Huge tool',
      {
        turnId: 'turn-1',
        toolId: 'call-1',
        status: 'completed',
        presentation: {
          kind: 'command',
          title: 'pnpm test',
          input: 'pnpm test',
          output: hugeOutput,
        },
      },
      'huge-tool',
    )
    const stored = log.event('huge-tool', 'task')!
    expect(Buffer.byteLength(stored.payload)).toBeLessThanOrEqual(64 * 1024)
    expect(stored.payload).toContain('START-MARKER')
    expect(stored.payload).toContain('END-SUCCESS-MARKER')
    expect(stored.payload).toContain('[truncated')

    // Image data URLs and base64 image blocks stay intact while sibling large text is capped.
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b0AAAAASUVORK5CYII=' +
      'A'.repeat(80_000)
    log.add(
      'tool',
      'task',
      'Screenshot',
      {
        turnId: 'turn-1',
        toolId: 'img-1',
        status: 'completed',
        image: `data:image/png;base64,${pngBase64}`,
        extraLog: 'y'.repeat(100_000),
      },
      'img-tool',
    )
    const imgPayload = log.imagePayload('task', 'img-tool')!
    expect(toolImages(imgPayload)).toHaveLength(1)
    expect(imgPayload).toContain(pngBase64)
    expect(imgPayload).toContain('[truncated')

    // Artifact rows preserve full payloads.
    log.add('tool', 'task', 'Artifact', { body: 'z'.repeat(90_000) }, 'artifact:a1:1')
    expect(Buffer.byteLength(log.event('artifact:a1:1', 'task')!.payload)).toBeGreaterThan(90_000)

    // Legacy oversized raw-SQL tool rows compact cleanly while keeping sidecar index searchable.
    db.prepare('INSERT INTO activity VALUES(?,?,?,?,?,?)').run(
      'legacy-huge',
      '2025-01-01T00:00:00.000Z',
      'tool',
      'task',
      'Legacy huge',
      JSON.stringify({
        turnId: 'turn-old',
        toolId: 'legacy-call',
        status: 'completed',
        presentation: { kind: 'command', title: 'legacy', input: 'legacy', output: hugeOutput },
      }),
    )
    const compact = log.compactLargeToolPayloadsBefore('2026-01-01T00:00:00.000Z', 100)
    expect(compact.compacted).toBe(1)
    expect(Buffer.byteLength(log.event('legacy-huge', 'task')!.payload)).toBeLessThanOrEqual(
      64 * 1024,
    )
    expect(
      db.prepare('SELECT turn_id, tool_id FROM activity_tool_index WHERE id=?').get('legacy-huge'),
    ).toEqual({ turn_id: 'turn-old', tool_id: 'legacy-call' })

    // Byte-budget pruning deletes oldest non-artifact rows while preserving artifact rows.
    for (let i = 0; i < 20; i++) {
      db.prepare('INSERT INTO activity VALUES(?,?,?,?,?,?)').run(
        `bulk-${String(i).padStart(2, '0')}`,
        `2025-02-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
        'tool',
        'task',
        `Bulk ${i}`,
        JSON.stringify({ padding: 'p'.repeat(20_000) }),
      )
    }
    const pruned = log.pruneToByteBudget(150_000, 10)
    expect(pruned).toBe(10)
    expect(log.event('artifact:a1:1', 'task')).toBeDefined()
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
