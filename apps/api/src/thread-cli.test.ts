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
    let out = ''
    const code = await runThreadCommand(dir, 'attach', ['11111111'], {}, 'dovo-server', {
      stdout: { write: (chunk: string) => ((out += chunk), true) },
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
})
