import { expect, it, vi } from 'vite-plus/test'
import { Terminals } from './terminals'
import { fixture } from '../testing/fixture'
import { runtimeIntegration, waitForRuntime } from '../testing/integration'
import { createServer } from 'node:net'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
vi.setConfig(runtimeIntegration)
function killIfRunning(pid: number) {
  try {
    process.kill(pid)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error
  }
}

it('keeps the runtime listener port out of project commands but honors command overrides', async () => {
  const f = await fixture()
  const terminals = new Terminals()
  const runtimeListener = createServer()
  try {
    await new Promise<void>((resolve) => runtimeListener.listen(0, '127.0.0.1', resolve))
    const address = runtimeListener.address()
    if (!address || typeof address === 'string') throw new Error('Invalid listener fixture')
    vi.stubEnv('PORT', String(address.port))
    const session = terminals.createCommand(
      'task',
      f.directory,
      {
        command: process.execPath,
        args: [
          '-e',
          `const server = require('node:net').createServer();
           server.on('error', error => { console.log(error.code); process.exit(1); });
           server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => console.log('project-port:' + server.address().port));`,
        ],
        env: {},
      },
      'Project server',
    )
    await waitForRuntime(() => {
      const output = terminals.get(session.id).buffer
      expect(output).not.toContain('EADDRINUSE')
      const match = output.match(/project-port:(\d+)/)
      expect(match).not.toBeNull()
      expect(Number(match![1])).not.toBe(address.port)
    })
    const explicit = terminals.createCommand(
      'task',
      f.directory,
      {
        command: process.execPath,
        args: ['-e', "console.log('configured-port:' + process.env.PORT)"],
        env: { PORT: '24680' },
      },
      'Configured command',
    )
    await waitForRuntime(() =>
      expect(terminals.get(explicit.id).buffer).toContain('configured-port:24680'),
    )
    expect(runtimeListener.listening).toBe(true)
  } finally {
    vi.unstubAllEnvs()
    await terminals.dispose()
    await new Promise<void>((resolve) => runtimeListener.close(() => resolve()))
    await f.cleanup()
  }
})

for (const foreground of [false, true])
  it.skipIf(process.platform === 'win32')(
    `releases a child server port after closing its ${foreground ? 'interactive foreground' : 'launcher'} terminal`,
    async () => {
      const f = await fixture()
      const terminals = new Terminals()
      const unrelated = createServer((socket) => socket.destroy())
      let descendantPid: number | undefined
      let replacement: ReturnType<typeof createServer> | undefined
      try {
        await new Promise<void>((resolve) => unrelated.listen(0, '127.0.0.1', resolve))
        const record = join(f.directory, 'listener.json')
        const source = `
          process.on('SIGHUP', () => {});
          process.on('SIGTERM', () => {});
          const server = require('node:net').createServer();
          server.listen(0, '127.0.0.1', () => {
            require('node:fs').writeFileSync(process.argv[1], JSON.stringify({pid:process.pid,port:server.address().port}));
            console.log('listener-ready');
          });`
        const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`
        const session = terminals.createCommand(
          'task',
          f.directory,
          foreground
            ? {
                command: '/bin/bash',
                // The trailing command keeps bash alive while job control gives the server its own group.
                args: [
                  '--noprofile',
                  '--norc',
                  '-i',
                  '-c',
                  `${quote(process.execPath)} -e ${quote(source)} ${quote(record)}; :`,
                ],
                env: {},
              }
            : {
                command: process.execPath,
                args: [
                  '-e',
                  `require('node:child_process').spawn(process.execPath, ['-e', process.argv[1], process.argv[2]], {stdio:'inherit'}); setInterval(()=>{},1000)`,
                  source,
                  record,
                ],
                env: {},
              },
          'Child server',
        )
        let port = 0
        await waitForRuntime(async () => {
          const saved: unknown = JSON.parse(await readFile(record, 'utf8'))
          if (
            !saved ||
            typeof saved !== 'object' ||
            !('pid' in saved) ||
            typeof saved.pid !== 'number' ||
            !('port' in saved) ||
            typeof saved.port !== 'number'
          )
            throw new Error('Invalid listener fixture')
          descendantPid = saved.pid
          port = saved.port
          expect(terminals.get(session.id).buffer).toContain('listener-ready')
        })
        const root = terminals.get(session.id).process
        if (!root) throw new Error('Expected a running terminal')
        const rootPid = root.pid
        const detach = terminals.attach(session.id, () => {})
        detach()
        const reattach = terminals.attach(session.id, () => {})
        expect((await terminals.ensure('task', async () => f.directory)).id).toBe(session.id)
        expect(terminals.get(session.id).process?.pid).toBe(rootPid)
        reattach()
        await terminals.close(session.id)
        await terminals.dispose()
        replacement = createServer((socket) => socket.destroy())
        await new Promise<void>((resolve, reject) => {
          replacement!.once('error', reject)
          replacement!.listen(port, '127.0.0.1', resolve)
        })
        expect(unrelated.listening).toBe(true)
      } finally {
        if (descendantPid) killIfRunning(descendantPid)
        if (replacement?.listening)
          await new Promise<void>((resolve) => replacement!.close(() => resolve()))
        await new Promise<void>((resolve) => unrelated.close(() => resolve()))
        await terminals.dispose()
        await f.cleanup()
      }
    },
  )
it.skipIf(process.platform !== 'win32')(
  'closes the Windows pseudoconsole and its child processes',
  async () => {
    const f = await fixture()
    const terminals = new Terminals()
    let descendantPid: number | undefined
    try {
      const session = terminals.createCommand(
        'task',
        f.directory,
        {
          command: process.execPath,
          args: [
            '-e',
            `const { spawn } = require('node:child_process');
             const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
             console.log('descendant:' + child.pid);
             setInterval(() => {}, 1000);`,
          ],
          env: {},
        },
        'Owned process tree',
      )
      await waitForRuntime(() => {
        const match = terminals.get(session.id).buffer.match(/descendant:(\d+)/)
        expect(match).not.toBeNull()
        descendantPid = Number(match![1])
      })
      await terminals.close(session.id)
      await terminals.dispose()
      await waitForRuntime(() => expect(() => process.kill(descendantPid!, 0)).toThrow(/ESRCH/))
    } finally {
      await terminals.dispose()
      // Keep failed regression runs from leaving a background process behind.
      if (descendantPid) killIfRunning(descendantPid)
      await f.cleanup()
    }
  },
)
it.skipIf(process.platform === 'win32')('stops commands that ignore terminal hangup', async () => {
  const f = await fixture()
  const terminals = new Terminals()
  try {
    const session = terminals.createCommand(
      'task',
      f.directory,
      {
        command: process.execPath,
        args: [
          '-e',
          "process.on('SIGHUP', () => {}); console.log('hangup-ready'); setInterval(() => {}, 1000)",
        ],
        env: {},
      },
      'Ignores hangup',
    )
    const child = terminals.get(session.id)
    const terminal = child.process
    if (!terminal) throw new Error('Expected a running terminal')
    await waitForRuntime(() => expect(child.buffer).toContain('hangup-ready'))
    await terminals.close(session.id)
    await terminals.dispose()
    expect(child.info.exited).toBe(true)
    expect(() => process.kill(terminal.pid, 0)).toThrow(/ESRCH/)
  } finally {
    await terminals.dispose()
    await f.cleanup()
  }
})
it('waits for previously closed terminals to exit before completing disposal', async () => {
  const f = await fixture()
  const terminals = new Terminals()
  try {
    const session = terminals.createCommand(
      'task',
      f.directory,
      {
        command: process.execPath,
        args: ['-e', 'console.log("terminal-ready"); setInterval(() => {}, 1000)'],
        env: {},
      },
      'Owned process',
    )
    let exited = false
    const terminal = terminals.get(session.id).process
    if (!terminal) throw new Error('Expected a running terminal')
    terminal.onExit(() => {
      exited = true
    })
    const closed = terminals.close(session.id)
    expect(terminals.close(session.id)).toBe(closed)
    await terminals.dispose()
    await closed
    expect(terminals.list()).toEqual([])
    expect(exited).toBe(true)
  } finally {
    await terminals.dispose()
    await f.cleanup()
  }
})
it.skipIf(process.platform === 'win32')(
  'retains a parent and both child links after an unconfirmed close and allows a retry',
  async () => {
    const terminals = new Terminals()
    const launch = (parentTerminalId?: string) =>
      terminals.createCommand(
        'studio:terminals',
        process.cwd(),
        { command: process.execPath, args: ['-e', 'setTimeout(() => {}, 15000)'], env: {} },
        'Close fixture',
        undefined,
        undefined,
        { parentTerminalId },
      )
    try {
      const parent = launch()
      const children = [launch(parent.id), launch(parent.id)]
      const processToClose = terminals.get(parent.id).process
      if (!processToClose) throw new Error('Missing parent PTY')
      const identity = vi.spyOn(processToClose, 'pid', 'get').mockReturnValue(-1)
      try {
        await expect(terminals.close(parent.id)).rejects.toThrow('Could not identify')
        expect(terminals.get(parent.id).info.exited).toBe(false)
        for (const child of children)
          expect(terminals.get(child.id).info.parentTerminalId).toBe(parent.id)
      } finally {
        identity.mockRestore()
      }
      await terminals.close(parent.id)
      for (const child of children) {
        expect(terminals.get(child.id).info.parentTerminalId).toBeUndefined()
        expect(terminals.get(child.id).info.exited).toBe(false)
      }
    } finally {
      await terminals.dispose()
    }
  },
)
it('reuses a live shell across simultaneous terminal openings', async () => {
  const f = await fixture()
  const terminals = new Terminals()
  try {
    const directory = vi.fn<() => Promise<string>>(async () => f.directory)
    const [first, second] = await Promise.all([
      terminals.ensure('task', directory),
      terminals.ensure('task', directory),
    ])
    expect(first.id).toBe(second.id)
    expect(directory).toHaveBeenCalledTimes(1)
    expect((await terminals.ensure('task', directory)).id).toBe(first.id)
    await terminals.close(first.id)
    expect((await terminals.ensure('task', directory)).id).not.toBe(first.id)
  } finally {
    await terminals.dispose()
    await f.cleanup()
  }
})

it('matches the Lean SharedResourceOpen conformance cases for terminal openings', async () => {
  type SharedOpenCase = {
    input: {
      resource: 'preview' | 'terminal'
      initiator: 'keeps' | 'revoked'
      joiner: 'none' | 'authorized' | 'revoked'
    }
    final: {
      initiator: 'opened' | 'denied'
      joiner: 'opened' | 'denied' | 'absent'
      started: boolean
    }
  }
  const fixturePath = new URL(
    '../../../../verification/shared-resource-open-cases.jsonl',
    import.meta.url,
  )
  const cases = (await readFile(fixturePath, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as SharedOpenCase)
    .filter(({ input }) => input.resource === 'terminal')
  expect(cases.length).toBe(6)
  const f = await fixture()
  try {
    for (const { input, final } of cases) {
      const terminals = new Terminals()
      try {
        let release = () => {}
        const directory = () =>
          new Promise<string>((resolve) => {
            release = () => resolve(f.directory)
          })
        const access = { initiator: true, joiner: true }
        const caller = (name: keyof typeof access) => () => {
          if (!access[name]) throw new Error(`${name} was revoked`)
        }
        const outcome = (open: Promise<unknown>) =>
          open.then(
            () => 'opened' as const,
            () => 'denied' as const,
          )
        const initiator = outcome(
          terminals.ensure('task', directory, undefined, caller('initiator')),
        )
        const joiner =
          input.joiner === 'none'
            ? Promise.resolve('absent' as const)
            : outcome(terminals.ensure('task', directory, undefined, caller('joiner')))
        if (input.initiator === 'revoked') access.initiator = false
        if (input.joiner === 'revoked') access.joiner = false
        release()
        const result = {
          initiator: await initiator,
          joiner: await joiner,
          started: terminals.list().length > 0,
        }
        expect({ input, final: result }).toEqual({ input, final })
      } finally {
        await terminals.dispose()
      }
    }
  } finally {
    await f.cleanup()
  }
})

it('reclaims exited unattended sessions while preserving observed output and the live limit', async () => {
  const f = await fixture()
  const terminals = new Terminals()
  try {
    const first = terminals.createCommand(
      'task',
      f.directory,
      {
        command: process.execPath,
        args: [
          '-e',
          'console.log("retained-output"); process.stdin.once("data", () => process.exit(0))',
        ],
        env: {},
      },
      'Observed',
    )
    const detach = terminals.attach(first.id, () => {})
    for (let index = 1; index < 20; index++)
      terminals.createCommand(
        'task',
        f.directory,
        { command: process.execPath, args: ['-e', ''], env: {} },
        'Finished',
      )
    await waitForRuntime(() => expect(terminals.get(first.id).buffer).toContain('retained-output'))
    terminals.input(first.id, '\r')
    await vi.waitFor(() => expect(terminals.list().every((session) => session.exited)).toBe(true), {
      timeout: 10000,
    })
    const next = terminals.create('task', f.directory)
    expect(terminals.list()).toHaveLength(20)
    expect(terminals.get(first.id).buffer).toContain('retained-output')
    expect(terminals.get(next.id).info.exited).toBe(false)
    detach()
    await terminals.dispose()
    for (let index = 0; index < 20; index++) terminals.create('task', f.directory)
    expect(() => terminals.create('task', f.directory)).toThrow('limit 20')
  } finally {
    await terminals.dispose()
    await f.cleanup()
  }
})

it('retains pinned exited sessions at capacity until unpinned or explicitly closed', async () => {
  const f = await fixture()
  const terminals = new Terminals()
  try {
    const pinned = await Promise.all(
      Array.from({ length: 20 }, async (_, index) => {
        const receipt = join(f.directory, `pinned-exit-${index}`)
        const terminal = terminals.createCommand(
          'task',
          f.directory,
          {
            command: process.execPath,
            args: [
              '-e',
              `console.log('pinned-output');
               process.stdin.once('data', () => {
                 require('node:fs').writeFileSync(process.argv[1], 'received');
                 process.exit(0);
               });`,
              receipt,
            ],
            env: {},
          },
          'Pinned',
        )
        await terminals.update({ id: terminal.id, pinned: true })
        return { id: terminal.id, receipt }
      }),
    )
    const ids = pinned.map(({ id }) => id)
    // Establish captured output before exit: a burst of short-lived macOS PTYs can close
    // before their output is read. This test checks retention and eviction of captured data.
    await waitForRuntime(() => {
      for (const id of ids) expect(terminals.get(id).buffer).toContain('pinned-output')
    })
    for (const id of ids) terminals.input(id, '\r')
    await vi.waitFor(() => expect(terminals.list().every((session) => session.exited)).toBe(true), {
      timeout: 10000,
    })
    // ConPTY can close its output pipe before node-pty receives the exit code.
    // The receipt proves the fixture handled input and reached its exit path.
    const successfulExitCodes = process.platform === 'win32' ? [0, undefined] : [0]
    for (const { id, receipt } of pinned) {
      expect(await readFile(receipt, 'utf8')).toBe('received')
      expect(successfulExitCodes).toContain(terminals.get(id).info.exitCode)
    }
    expect(() => terminals.create('task', f.directory)).toThrow(
      'Close a terminal before opening another (limit 20)',
    )
    expect(terminals.list().map((session) => session.id)).toEqual(ids)
    expect(terminals.get(ids[0]!).buffer).toContain('pinned-output')

    const candidate = ids.at(-1)!
    await terminals.update({ id: candidate, pinned: false })
    const replacement = terminals.create('task', f.directory)
    expect(terminals.list()).toHaveLength(20)
    expect(() => terminals.get(candidate)).toThrow('Terminal not found')
    for (const id of ids.slice(0, -1)) expect(terminals.get(id).info.pinned).toBe(true)
    expect(terminals.get(replacement.id).info.exited).toBe(false)

    await terminals.close(ids[0]!)
    expect(() => terminals.get(ids[0]!)).toThrow('Terminal not found')
    terminals.create('task', f.directory)
    expect(terminals.list()).toHaveLength(20)
  } finally {
    await terminals.dispose()
    await f.cleanup()
  }
})

it.runIf(process.platform === 'linux')(
  'defaults minimal Linux PTY locales to UTF-8 and preserves an explicit locale',
  async () => {
    const f = await fixture()
    const terminals = new Terminals()
    try {
      vi.stubEnv('LANG', undefined)
      vi.stubEnv('LC_ALL', undefined)
      for (const [env, expected] of [
        [{}, 'C.UTF-8'],
        [{ LANG: 'POSIX', LC_ALL: 'C' }, 'C.UTF-8'],
        [{ LANG: 'de_DE.UTF-8' }, 'de_DE.UTF-8'],
      ] as const) {
        const session = terminals.createCommand(
          'task',
          f.directory,
          {
            command: process.execPath,
            args: ['-e', "console.log(process.env.LANG + ' ┌── café')"],
            env,
          },
          'UTF-8',
        )
        await waitForRuntime(() =>
          expect(terminals.get(session.id).buffer).toContain(expected + ' ┌── café'),
        )
      }
    } finally {
      vi.unstubAllEnvs()
      await terminals.dispose()
      await f.cleanup()
    }
  },
)
