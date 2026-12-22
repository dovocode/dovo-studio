import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parse } from 'shell-quote'
import { appleDeviceCommand, appleGuiBuild } from './apple-device-command'

const command = vi.hoisted(() =>
  vi.fn<
    (file: string, args: string[], options: unknown) => Promise<{ stdout: string; stderr: string }>
  >(),
)
const spawnMock = vi.hoisted(() =>
  vi.fn<(file: string, args: string[], options: { env?: NodeJS.ProcessEnv }) => unknown>(),
)
vi.mock('node:child_process', () => ({
  execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: command }),
  spawn: spawnMock,
}))
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  command.mockReset()
  spawnMock.mockReset()
})
function scriptDirectory(args: string[]) {
  const script = parse(args.at(-1)!).at(-1)
  if (typeof script !== 'string') throw new Error('Expected a script path')
  return dirname(script)
}
const options = { timeout: 1000, maxBuffer: 10000 }

it('uses argv in a login shell without evaluating device IDs or artifact paths as shell code', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  command.mockResolvedValue({ stdout: 'installed', stderr: '' })
  const args = ['devicectl', 'device', 'install', 'app', '/tmp/$(touch bad); app.app']
  expect(await appleDeviceCommand('xcrun', args, options)).toEqual({
    stdout: 'installed',
    stderr: '',
  })
  expect(command).toHaveBeenCalledWith(
    '/bin/zsh',
    ['-l', '-c', 'exec "$@"', 'dovo-device', 'xcrun', ...args],
    options,
  )
})

it('retries CoreDevice session failures in the same logged-in user’s GUI Terminal and cleans its files', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  let directory = ''
  command.mockImplementation(async (file, args) => {
    if (file === '/bin/zsh') throw new Error('com.apple.dt.CoreDeviceError error 4016')
    if (file === '/usr/bin/stat') return { stdout: String(process.getuid?.()), stderr: '' }
    directory = scriptDirectory(args)
    const script = await readFile(join(directory, 'command.zsh'), 'utf8')
    expect(script).toContain('#!/bin/zsh -l')
    expect(parse(script.split('\n')[2]).slice(0, 3)).toEqual(['xcrun', 'install', 'a;$(bad).app'])
    await writeFile(join(directory, 'stdout'), 'installed')
    await writeFile(join(directory, 'stderr'), '')
    await writeFile(join(directory, 'exit'), '0')
    return { stdout: '', stderr: '' }
  })
  expect(await appleDeviceCommand('xcrun', ['install', 'a;$(bad).app'], options)).toEqual({
    stdout: 'installed',
    stderr: '',
  })
  await expect(readdir(directory)).rejects.toThrow('ENOENT')
})

it('retries SSH keychain signing failures in the logged-in user’s GUI Terminal', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  command.mockImplementation(async (file, args) => {
    if (file === '/bin/zsh')
      throw new Error('errSecInternalComponent: User interaction is not allowed')
    if (file === '/usr/bin/stat') return { stdout: String(process.getuid?.()), stderr: '' }
    const directory = scriptDirectory(args)
    await writeFile(join(directory, 'stdout'), 'signed')
    await writeFile(join(directory, 'stderr'), '')
    await writeFile(join(directory, 'exit'), '0')
    return { stdout: '', stderr: '' }
  })
  expect(
    await appleDeviceCommand(
      'codesign',
      ['--verify', '--deep', '--strict', '/tmp/App.app'],
      options,
    ),
  ).toEqual({
    stdout: 'signed',
    stderr: '',
  })
})

it('keeps signing and authorization failures visible and refuses another desktop user', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  command.mockRejectedValueOnce(new Error('Signing certificate missing'))
  await expect(appleDeviceCommand('codesign', [], options)).rejects.toThrow('Signing certificate')
  expect(command).toHaveBeenCalledTimes(1)
  command.mockRejectedValueOnce(new Error('CoreDeviceError error 4000: device is disconnected'))
  await expect(appleDeviceCommand('xcrun', [], options)).rejects.toThrow('device is disconnected')
  expect(command).toHaveBeenCalledTimes(2)
  command
    .mockRejectedValueOnce(new Error('CoreDeviceError error 4016'))
    .mockResolvedValueOnce({ stdout: '-1', stderr: '' })
  await expect(appleDeviceCommand('xcrun', [], options)).rejects.toThrow(
    'Sign in to the Mac desktop',
  )
})

it.each(['abort', 'timeout'] as const)(
  'cleans the GUI command and terminates its child on %s',
  async (mode) => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
    const controller = new AbortController()
    let directory = ''
    command.mockImplementation(async (file, args) => {
      if (file === '/bin/zsh') throw new Error('CoreDeviceError error 4016')
      if (file === '/usr/bin/stat') return { stdout: String(process.getuid?.()), stderr: '' }
      directory = scriptDirectory(args)
      await writeFile(join(directory, 'pid'), '12345')
      if (mode === 'abort') controller.abort()
      return { stdout: '', stderr: '' }
    })
    await expect(
      appleDeviceCommand('xcrun', [], { ...options, timeout: 1, signal: controller.signal }),
    ).rejects.toThrow(mode === 'abort' ? /abort/i : /timed out/)
    expect(kill).toHaveBeenCalledWith(12345, 'SIGTERM')
    await expect(readdir(directory)).rejects.toThrow('ENOENT')
  },
)

function fakeChild(outcome: { code?: number; stdout?: string; stderr?: string; pid?: number }) {
  const child = new EventEmitter() as EventEmitter & {
    pid: number
    stdout: EventEmitter
    stderr: EventEmitter
  }
  child.pid = outcome.pid ?? 4321
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  queueMicrotask(() => {
    if (outcome.stdout) child.stdout.emit('data', Buffer.from(outcome.stdout))
    if (outcome.stderr) child.stderr.emit('data', Buffer.from(outcome.stderr))
    child.emit('close', outcome.code ?? 0)
  })
  return child
}

it('runs appleGuiBuild directly in a login shell without leaking ELECTRON_RUN_AS_NODE', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
  spawnMock.mockImplementation((_file, _args, opts: { env?: NodeJS.ProcessEnv }) => {
    expect(opts.env?.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(opts.env?.DOVO_APPLE_TEAM_ID).toBe('ABCDE12345')
    return fakeChild({ code: 0, stdout: 'built' })
  })
  const result = await appleGuiBuild('/bin/zsh', ['-c', 'echo built'], {
    ...options,
    env: { DOVO_APPLE_TEAM_ID: 'ABCDE12345' },
  })
  expect(result).toEqual({ stdout: 'built', stderr: '' })
  expect(command).not.toHaveBeenCalled()
})

it('falls back to GUI Terminal when appleGuiBuild hits a keychain error in logFile and strips ELECTRON_RUN_AS_NODE in runner', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  const temp = await mkdtemp(join(tmpdir(), 'dovo-build-log-'))
  const logFile = join(temp, 'build.log')
  try {
    await writeFile(
      logFile,
      'codesign failed: errSecInternalComponent: User interaction is not allowed\n',
    )
    spawnMock.mockReturnValue(fakeChild({ code: 1 }))
    command.mockImplementation(async (file, args) => {
      if (file === '/usr/bin/stat') return { stdout: String(process.getuid?.()), stderr: '' }
      const directory = scriptDirectory(args)
      const script = await readFile(join(directory, 'command.zsh'), 'utf8')
      expect(script).toContain('delete childEnv.ELECTRON_RUN_AS_NODE')
      await writeFile(join(directory, 'stdout'), 'gui-built')
      await writeFile(join(directory, 'stderr'), '')
      await writeFile(join(directory, 'exit'), '0')
      return { stdout: '', stderr: '' }
    })
    const result = await appleGuiBuild('/bin/zsh', ['-c', 'build'], {
      ...options,
      logFile,
      env: { CI: '1' },
    })
    expect(result).toEqual({ stdout: 'gui-built', stderr: '' })
    expect(command).toHaveBeenCalledWith(
      '/usr/bin/osascript',
      expect.any(Array),
      expect.any(Object),
    )
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

it('fails fast without launching Terminal on non-keychain build failures', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  const temp = await mkdtemp(join(tmpdir(), 'dovo-build-log-'))
  const logFile = join(temp, 'build.log')
  try {
    await writeFile(logFile, 'error: No profiles for com.dovo.studio were found\n')
    spawnMock.mockReturnValue(fakeChild({ code: 65 }))
    await expect(
      appleGuiBuild('/bin/zsh', ['-c', 'build'], {
        ...options,
        logFile,
        env: { CI: '1' },
      }),
    ).rejects.toThrow('Apple build command failed (exit 65)')
    expect(command).not.toHaveBeenCalled()
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
