import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { runThreadCommand } from './thread-cli.js'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function makeDataDir() {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-wave-b-'))
  tempDirs.push(dir)
  writeFileSync(
    join(dir, 'runtime-connection.json'),
    JSON.stringify({
      address: 'http://127.0.0.1:51464',
      token: 'owner-token-at-least-thirty-two-characters-long',
      pid: process.pid,
    }),
  )
  return dir
}

function makeSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    owner: true,
    threadStartSupported: true,
    defaults: {
      provider: 'claude',
      model: 'claude-sonnet',
      execution: 'worktree',
      harness: {
        provider: 'claude',
        model: 'claude-sonnet',
        instructions: '',
        permission: 'ask',
        endpoint: '',
      },
    },
    approvals: [
      {
        id: 'appr-11111111',
        taskId: '11111111-aaaa-4bbb-8ccc-111111111111',
        title: 'Run tests',
        detail: 'pnpm test',
        kind: 'command',
        createdAt: '2026-12-31T10:00:00.000Z',
      },
    ],
    questions: [
      {
        id: 'ques-22222222',
        taskId: '11111111-aaaa-4bbb-8ccc-111111111111',
        createdAt: '2026-12-31T10:00:00.000Z',
        prompt: {
          title: 'Choose branch',
          questions: [
            {
              id: 'branch',
              header: 'Branch',
              question: 'Which target branch?',
              kind: 'text',
            },
          ],
        },
      },
    ],
    secureInputs: [],
    runs: [],
    terminals: [],
    workspace: {
      version: 1,
      agents: [],
      repositories: [{ id: 'repo-1', name: 'web', path: '/work/web', branch: 'main' }],
      tasks: [
        {
          id: '11111111-aaaa-4bbb-8ccc-111111111111',
          title: 'Ship Wave B',
          repositoryId: 'repo-1',
          agentId: 'agent-1',
          status: 'running',
          activeRunId: 'run-99999999',
          createdAt: '2026-12-31T09:59:00.000Z',
          updatedAt: '2026-12-31T10:00:00.000Z',
          messages: [],
          files: [],
          draft: '',
          example: false,
        },
      ],
      automations: [],
      runtimeAddress: '',
    },
    ...overrides,
  }
}

describe('Wave B thread CLI lifecycle commands', () => {
  it('supports send, stop, approve, deny, answer, and wait with prefix matching', async () => {
    const dir = makeDataDir()
    const calls: Array<{ url: string; body?: unknown }> = []
    const snapshot = makeSnapshot()
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ url, body: parsedBody })
      if (url.includes('/api/snapshot')) return Response.json(snapshot)
      if (url.endsWith('/api/tasks/message')) return Response.json({ ok: true, revision: 12 })
      return Response.json({ ok: true })
    })

    const run = async (
      cmd: 'send' | 'stop' | 'approve' | 'deny' | 'answer' | 'wait',
      args: string[],
      vals: Record<string, unknown> = { json: true },
    ) => {
      let out = ''
      const code = await runThreadCommand(dir, cmd, args, vals, 'dovo-server', {
        stdout: { write: (chunk: string) => ((out += chunk), true) },
        fetch: mockFetch as typeof fetch,
        sleep: async () => {},
        now: () => 1_000_000,
      })
      return { code, out: JSON.parse(out) as Record<string, unknown> }
    }

    const sent = await run('send', ['11111111', 'Please', 'continue'])
    expect(sent.code).toBe(0)
    expect(sent.out).toMatchObject({ id: '11111111-aaaa-4bbb-8ccc-111111111111', ok: true })

    const stopped = await run('stop', ['11111111'])
    expect(stopped.code).toBe(0)
    expect(stopped.out).toMatchObject({ runId: 'run-99999999', stopped: true })

    const approved = await run('approve', ['appr-1111'], { json: true, remember: true })
    expect(approved.code).toBe(0)
    expect(approved.out).toMatchObject({ decision: 'approved', remember: true })

    const denied = await run('deny', ['11111111'], { json: true, reason: 'Use staging' })
    expect(denied.code).toBe(0)
    expect(denied.out).toMatchObject({ decision: 'denied' })
    expect(calls.at(-1)?.body).toMatchObject({
      id: 'appr-11111111',
      allow: false,
      decision: { kind: 'deny', reason: 'Use staging' },
    })

    const answered = await run('answer', ['11111111', 'release/v2'])
    expect(answered.code).toBe(0)
    expect(answered.out).toMatchObject({
      id: 'ques-22222222',
      fieldId: 'branch',
      answer: 'release/v2',
    })

    const waited = await run('wait', ['11111111'], { json: true, timeout: '5', poll: '10' })
    expect(waited.code).toBe(0)
    expect(waited.out).toMatchObject({ waitingForInput: true, timedOut: false })
  })
})
