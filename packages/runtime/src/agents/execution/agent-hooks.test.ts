import { expect, it, vi } from 'vite-plus/test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { executeHook, runWithHooks } from './agent-hooks.js'
import type { AgentRun } from './types.js'

it('does not expose runtime credentials to project hooks', async () => {
  vi.stubEnv('DOVO_OWNER_TOKEN', 'synthetic-owner-token')
  try {
    const result = await executeHook(
      {
        name: 'environment',
        enabled: true,
        event: 'before-turn',
        command: 'node -e "process.stdout.write(String(process.env.DOVO_OWNER_TOKEN))"',
        timeoutSeconds: 10,
      },
      process.cwd(),
      new AbortController().signal,
    )
    expect(result).toMatchObject({ ok: true, output: 'undefined' })
  } finally {
    vi.unstubAllEnvs()
  }
})

it('runs a hook in its checkout and reports a failed command', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'dovo-hook-'))
  try {
    const hook = {
      name: 'check',
      enabled: true,
      event: 'after-turn' as const,
      command: 'node -e "process.stdout.write(process.cwd()); process.exit(2)"',
      timeoutSeconds: 10,
    }
    expect(await executeHook(hook, cwd, new AbortController().signal)).toMatchObject({
      ok: false,
      output: await realpath(cwd),
    })
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

it('returns a failed after-turn check to the same provider session and stops after two repairs', async () => {
  const run = {
    cwd: process.cwd(),
    prompt: 'original',
    sessionId: undefined,
    signal: new AbortController().signal,
    agent: { permission: 'full' },
    onSession: vi.fn<(id: string) => void>(),
  } as unknown as AgentRun
  const adapter = {
    run: vi.fn<(input: AgentRun) => Promise<void>>(async (input) => {
      input.onSession('same-session')
    }),
  }
  const report = vi.fn<(result: import('./agent-hooks.js').HookResult) => void>()
  const repairStarted = vi.fn<() => void>()
  const hook = {
    name: 'check',
    enabled: true,
    event: 'after-turn' as const,
    command: 'node -e "process.exit(1)"',
    timeoutSeconds: 10,
  }
  await expect(runWithHooks(adapter, run, [hook], report, repairStarted)).rejects.toThrow(
    'after two repair attempts',
  )
  expect(adapter.run).toHaveBeenCalledTimes(3)
  expect(adapter.run.mock.calls[1]?.[0]).toMatchObject({
    sessionId: 'same-session',
    attachments: undefined,
  })
  expect(adapter.run.mock.calls[1]?.[0].prompt).toContain('Required project/agent checks failed')
  expect(repairStarted).toHaveBeenCalledTimes(2)
  expect(report).toHaveBeenCalledTimes(3)
})

it('keeps independent matchers when two hooks share a name and rejects invalid regexes with hook context', async () => {
  const approve = vi.fn<AgentRun['approve']>(async () => 'approve')
  const run = {
    cwd: process.cwd(),
    prompt: 'original',
    sessionId: undefined,
    signal: new AbortController().signal,
    agent: { permission: 'full', provider: 'codex' },
    onSession: vi.fn<(id: string) => void>(),
    approve,
  } as unknown as AgentRun
  const adapter = {
    run: vi.fn<(input: AgentRun) => Promise<void>>(async (input) => {
      await input.approve('bash', 'echo ok', 'command', undefined, input.signal)
      await input.approve('write', 'file.ts', undefined, undefined, input.signal)
    }),
  }
  const report = vi.fn<(result: import('./agent-hooks.js').HookResult) => void>()
  const hooks = [
    {
      name: 'audit',
      enabled: true,
      event: 'permission-request' as const,
      matcher: '^bash$',
      command: 'node -e "process.stdout.write(\'bash-hook\')"',
      timeoutSeconds: 10,
    },
    {
      name: 'audit',
      enabled: true,
      event: 'permission-request' as const,
      matcher: '^write$',
      command: 'node -e "process.stdout.write(\'write-hook\')"',
      timeoutSeconds: 10,
    },
  ]

  await runWithHooks(adapter, run, hooks, report, vi.fn())
  expect(report.mock.calls.map(([result]) => result.output)).toEqual(['bash-hook', 'write-hook'])

  const invalidAdapter = { run: vi.fn<(input: AgentRun) => Promise<void>>() }
  await expect(
    runWithHooks(
      invalidAdapter,
      run,
      [
        {
          name: 'bad-matcher',
          enabled: true,
          event: 'permission-request' as const,
          matcher: '[unclosed',
          command: 'node -e "process.exit(0)"',
          timeoutSeconds: 10,
        },
      ],
      vi.fn(),
      vi.fn(),
    ),
  ).rejects.toThrow('Invalid matcher regex for hook "bad-matcher"')
  expect(invalidAdapter.run).not.toHaveBeenCalled()
})
