import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { decode, defaultTaskHarness, snapshotSchema } from '@dovo/protocol'
import { runThreadCommand } from './thread-cli.js'

const tempDirs: string[] = []

function makeDataDir() {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-thread-cli-'))
  tempDirs.push(dir)
  writeFileSync(
    join(dir, 'runtime-connection.json'),
    JSON.stringify({
      address: 'http://127.0.0.1:51464',
      token: 'test-owner-token-at-least-thirty-two-characters',
      pid: process.pid,
    }),
  )
  return dir
}

function makeSnapshot(overrides?: Partial<typeof snapshotSchema.Type>) {
  return decode(snapshotSchema, {
    owner: true,
    revision: 5,
    threadStartSupported: true,
    workspace: {
      version: 1,
      agents: [{ ...defaultTaskHarness('codex'), id: 'agent-1', name: 'Codex' }],
      repositories: [
        { id: 'repo-web', name: 'web-app', path: '/work/web-app', branch: 'main' },
        { id: 'scratch', name: 'General', path: '/work/scratch', branch: '', kind: 'scratch' },
      ],
      tasks: [
        {
          id: '11111111-aaaa-4bbb-8ccc-000000000001',
          title: 'Fix login redirect',
          repositoryId: 'repo-web',
          agentId: 'agent-1',
          execution: 'worktree',
          checkoutBranch: 'dovo/fix-login',
          status: 'running',
          createdAt: '2026-12-07T14:55:00.000Z',
          updatedAt: '2026-12-07T15:00:00.000Z',
          messages: [],
          files: [
            {
              path: 'src/auth.ts',
              before: 'line1\nold\nline3',
              after: 'line1\nnew\nextra\nline3',
              viewed: false,
            },
          ],
          draft: '',
          example: false,
        },
        {
          id: '22222222-aaaa-4bbb-8ccc-000000000002',
          title: 'Broken build',
          repositoryId: 'repo-web',
          agentId: 'agent-1',
          execution: 'main',
          status: 'failed',
          error: 'Exit code 1',
          createdAt: '2026-12-07T13:55:00.000Z',
          updatedAt: '2026-12-07T14:00:00.000Z',
          messages: [],
          files: [],
          draft: '',
          example: false,
        },
      ],
      automations: [],
      runtimeAddress: 'http://127.0.0.1:51464',
    },
    approvals: [
      {
        id: 'app-1',
        taskId: '11111111-aaaa-4bbb-8ccc-000000000001',
        title: 'Run pnpm test',
        detail: 'pnpm test',
        createdAt: '2026-12-07T15:01:00.000Z',
      },
    ],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
    ...overrides,
  })
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('thread-cli', () => {
  it('lists active threads in JSON and text format', async () => {
    const dir = makeDataDir()
    const snapshot = makeSnapshot()
    const mockFetch = vi.fn(async () => Response.json(snapshot))
    let out = ''
    const code = await runThreadCommand(dir, 'threads', [], { json: true }, 'dovo-server', {
      stdout: { write: (chunk: string) => ((out += chunk), true) },
      fetch: mockFetch as typeof fetch,
    })
    expect(code).toBe(0)
    const parsed = JSON.parse(out) as Array<{ id: string; status: string; project: string }>
    expect(parsed.map((item) => item.id)).toEqual([
      '11111111-aaaa-4bbb-8ccc-000000000001',
      '22222222-aaaa-4bbb-8ccc-000000000002',
    ])
    expect(parsed[0]?.project).toBe('web-app')
  })

  it('lists pending approvals and failed threads in inbox', async () => {
    const dir = makeDataDir()
    const snapshot = makeSnapshot()
    const mockFetch = vi.fn(async () => Response.json(snapshot))
    let out = ''
    await runThreadCommand(dir, 'inbox', [], { json: true }, 'dovo-server', {
      stdout: { write: (chunk: string) => ((out += chunk), true) },
      fetch: mockFetch as typeof fetch,
    })
    const items = JSON.parse(out) as Array<{ kind: string; taskId: string }>
    expect(items.map((item) => item.kind)).toEqual(['approval', 'failed'])
    expect(items[0]?.taskId).toBe('11111111-aaaa-4bbb-8ccc-000000000001')
    expect(items[1]?.taskId).toBe('22222222-aaaa-4bbb-8ccc-000000000002')
  })

  it('starts a thread matching the current working directory project', async () => {
    const dir = makeDataDir()
    const snapshot = makeSnapshot()
    const requests: Array<{ url: string; body?: unknown }> = []
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      requests.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      if (url.includes('/api/snapshot')) return Response.json(snapshot)
      return Response.json({ ok: true, revision: 6 })
    })
    let out = ''
    await runThreadCommand(
      dir,
      'start',
      ['Fix', 'flaky', 'test'],
      { worktree: true, json: true },
      'dovo-server',
      {
        stdout: { write: (chunk: string) => ((out += chunk), true) },
        cwd: '/work/web-app/src',
        fetch: mockFetch as typeof fetch,
      },
    )
    const started = JSON.parse(out) as { project: string; execution: string; ok: boolean }
    expect(started.project).toBe('web-app')
    expect(started.execution).toBe('worktree')
    expect(started.ok).toBe(true)
    const post = requests.find((entry) => entry.url.endsWith('/api/tasks/message'))
    expect(post?.body).toMatchObject({
      text: 'Fix flaky test',
      createTask: {
        repositoryId: 'repo-web',
        execution: 'worktree',
        status: 'draft',
      },
    })
  })

  it('prints thread diff resolved by ID prefix', async () => {
    const dir = makeDataDir()
    const snapshot = makeSnapshot()
    const mockFetch = vi.fn(async () => Response.json(snapshot))
    let out = ''
    await runThreadCommand(dir, 'diff', ['11111111'], { stat: true }, 'dovo-server', {
      stdout: { write: (chunk: string) => ((out += chunk), true) },
      fetch: mockFetch as typeof fetch,
    })
    expect(out).toContain('modified')
    expect(out).toContain('+2 -1')
    expect(out).toContain('src/auth.ts')
  })

  it('attaches to a thread running terminal or prints thread summary in JSON/text', async () => {
    const dir = makeDataDir()
    const snapshotWithTerminal = makeSnapshot({
      terminals: [
        {
          id: 'term-live-1',
          taskId: '11111111-aaaa-4bbb-8ccc-000000000001',
          title: 'dev server',
          directory: '/work/web-app',
          exited: false,
        },
      ],
    })
    const attachTerminal = vi.fn(async () => 0)
    const mockFetch = vi.fn(async () => Response.json(snapshotWithTerminal))
    let _out = ''
    const code = await runThreadCommand(dir, 'attach', ['11111111'], {}, 'dovo-server', {
      stdout: { write: (chunk: string) => ((_out += chunk), true) },
      fetch: mockFetch as typeof fetch,
      attachTerminal,
    })
    expect(code).toBe(0)
    expect(attachTerminal).toHaveBeenCalledWith('term-live-1')

    let jsonOut = ''
    await runThreadCommand(dir, 'attach', ['11111111'], { json: true }, 'dovo-server', {
      stdout: { write: (chunk: string) => ((jsonOut += chunk), true) },
      fetch: mockFetch as typeof fetch,
      attachTerminal,
    })
    const parsed = JSON.parse(jsonOut) as { id: string; terminalId: string | null }
    expect(parsed.id).toBe('11111111-aaaa-4bbb-8ccc-000000000001')
    expect(parsed.terminalId).toBe('term-live-1')
  })

  it('loads deferred/large file diffs via /api/tasks/file/preview instead of reporting added +0/-0', async () => {
    const dir = makeDataDir()
    const snapshot = makeSnapshot({
      workspace: {
        ...makeSnapshot().workspace,
        tasks: [
          {
            ...makeSnapshot().workspace.tasks[0]!,
            files: [
              {
                path: 'src/large.ts',
                before: '',
                after: '',
                viewed: false,
                preview: {
                  kind: 'deferred',
                  before: { hash: 'a'.repeat(40), size: 70_000, mode: '100644' },
                  after: { hash: 'b'.repeat(40), size: 70_010, mode: '100644' },
                },
              },
            ],
          },
        ],
      },
    })
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/api/tasks/file/preview')) {
        return Response.json({
          before: { kind: 'text', size: 12, text: 'alpha\nbeta\n', truncated: false },
          after: { kind: 'text', size: 18, text: 'alpha\ngamma\ndelta\n', truncated: false },
        })
      }
      return Response.json(snapshot)
    })
    let out = ''
    await runThreadCommand(dir, 'diff', ['11111111'], { json: true }, 'dovo-server', {
      stdout: { write: (chunk: string) => ((out += chunk), true) },
      fetch: mockFetch as typeof fetch,
    })
    const parsed = JSON.parse(out) as {
      files: Array<{
        path: string
        status: string
        additions: number
        deletions: number
        diff?: string
      }>
    }
    expect(parsed.files[0]).toMatchObject({
      path: 'src/large.ts',
      status: 'modified',
      additions: 2,
      deletions: 1,
    })
    expect(parsed.files[0]?.diff).toContain('-beta')
    expect(parsed.files[0]?.diff).toContain('+gamma')
  })

  it('counts exact lines for added and deleted files with trailing newlines', async () => {
    const dir = makeDataDir()
    const snapshot = makeSnapshot({
      workspace: {
        ...makeSnapshot().workspace,
        tasks: [
          {
            ...makeSnapshot().workspace.tasks[0]!,
            files: [
              { path: 'added.txt', before: '', after: 'a\nb\n', viewed: false },
              { path: 'deleted.txt', before: 'x\ny\nz\n', after: '', viewed: false },
            ],
          },
        ],
      },
    })
    const mockFetch = vi.fn(async () => Response.json(snapshot))
    let out = ''
    await runThreadCommand(dir, 'diff', ['11111111'], { stat: true }, 'dovo-server', {
      stdout: { write: (chunk: string) => ((out += chunk), true) },
      fetch: mockFetch as typeof fetch,
    })
    expect(out).toContain('added      +2 -0  added.txt')
    expect(out).toContain('deleted    +0 -3  deleted.txt')
  })

  it('resolves Windows project subdirectories in thread start', async () => {
    const dir = makeDataDir()
    const base = makeSnapshot()
    const snapshot = makeSnapshot({
      workspace: {
        ...base.workspace,
        repositories: [
          { id: 'repo-win', name: 'win-app', path: 'C:\\work\\app', branch: 'main' },
          {
            id: 'scratch',
            name: 'General',
            path: 'C:\\work\\scratch',
            branch: '',
            kind: 'scratch',
          },
        ],
      },
    })
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes('/api/snapshot')) return Response.json(snapshot)
      return Response.json({ ok: true, revision: 7 })
    })
    let out = ''
    await runThreadCommand(dir, 'start', ['Fix', 'the', 'test'], { json: true }, 'dovo-server', {
      stdout: { write: (chunk: string) => ((out += chunk), true) },
      cwd: 'C:\\work\\app\\src\\nested',
      fetch: mockFetch as typeof fetch,
    })
    const started = JSON.parse(out) as { project: string; repositoryId: string }
    expect(started.project).toBe('win-app')
    expect(started.repositoryId).toBe('repo-win')
  })

  it('reports damaged runtime-connection.json distinctly from a stopped runtime', async () => {
    const dir = makeDataDir()
    writeFileSync(join(dir, 'runtime-connection.json'), '{not-valid-json')
    await expect(
      runThreadCommand(dir, 'threads', [], {}, 'dovo-server', {
        stdout: { write: () => true },
      }),
    ).rejects.toThrow(/Could not read runtime connection file/)
  })
})

it('starts on the local checkout with --local', async () => {
  const snapshot = makeSnapshot()
  const requests: unknown[] = []
  await runThreadCommand(makeDataDir(), 'start', ['test'], { local: true, json: true }, 'dovo', {
    cwd: '/work/web-app',
    stdout: { write: () => true },
    fetch: async (_, init) => {
      if (!init?.body) return Response.json(snapshot)
      requests.push(JSON.parse(String(init.body)))
      return Response.json({ ok: true, revision: 6 })
    },
  })
  expect(requests).toMatchObject([{ createTask: { execution: 'main' } }])
})
it('shows attributed messages, settles and reopens against the runtime over HTTP', async () => {
  const { startRuntime } = await import('@dovo/runtime')
  const dir = makeDataDir()
  const token = 'test-owner-token-at-least-thirty-two-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  try {
    writeFileSync(
      join(dir, 'runtime-connection.json'),
      JSON.stringify({ address: 'http://127.0.0.1:' + runtime.port, token, pid: process.pid }),
    )
    const { workspace } = makeSnapshot()
    const task = workspace.tasks[1]
    runtime.services.store.update(() => ({
      ...workspace,
      tasks: [
        {
          ...task,
          messages: [
            {
              id: 'm',
              role: 'user',
              text: 'Hi',
              createdAt: task.createdAt,
              source: {
                kind: 'thread',
                runtimeId: 'computer',
                threadId: 'source',
                title: 'Sender',
                computerName: 'Laptop',
              },
            },
          ],
        },
      ],
    }))
    const run = async (command: 'show' | 'settle' | 'unsettle') => {
      let output = ''
      await runThreadCommand(dir, command, [task.id], { json: true }, 'dovo', {
        stdout: {
          write: (chunk: string) => {
            output += chunk
            return true
          },
        },
      })
      return JSON.parse(output)
    }
    expect((await run('show')).messages[0].sender).toMatchObject({
      role: 'user',
      device: { runtimeId: 'computer', name: 'Laptop' },
    })
    for (const command of ['settle', 'settle', 'unsettle', 'unsettle'] as const) {
      expect((await run(command)).archived).toBe(command === 'settle')
      expect(runtime.services.store.taskSummary(task.id).archived).toBe(command === 'settle')
    }
  } finally {
    await runtime.close()
  }
}, 30000)
