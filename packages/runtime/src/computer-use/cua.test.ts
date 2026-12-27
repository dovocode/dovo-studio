import { decode, commandsSchema } from '@dovo/protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import {
  BUNDLED_CUA_SKILL_VERSION,
  CUA_PERCEPTION_VERSION,
  bundledCuaBinary,
  bundledCuaSkillPath,
  checkCua,
  cuaPerceptionTarget,
  detectCua,
  cuaAgentServer,
  resolveCuaAgentServer,
  cuaInstructions,
  cuaAction,
  cuaSkillInstructions,
  syncCuaDaemonForSettings,
} from './cua.js'
import { exec, ProcessError } from '../process.js'

vi.mock('../process.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../process.js')>()),
  exec: vi.fn<typeof exec>(),
  processEnvironment: () => ({}),
}))
const home = vi.hoisted(() => ({ path: '' }))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => home.path,
}))
let directory: string
const binary = () => (process.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver')
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dovo-cua-'))
  home.path = directory
  vi.stubEnv('LOCALAPPDATA', directory)
  vi.stubEnv('PATH', directory)
  vi.mocked(exec).mockReset()
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(directory, { recursive: true, force: true })
})

it('detects the driver on this runtime PATH and honors a literal path with spaces', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  expect(await detectCua('')).toBe(path)
  const custom = join(directory, `custom driver${process.platform === 'win32' ? '.exe' : ''}`)
  await writeFile(custom, '', { mode: 0o755 })
  expect(await detectCua(custom)).toBe(custom)
  expect(await detectCua(join(directory, 'missing'))).toBeNull()
})

it('rejects directories instead of treating them as executables', async () => {
  const path = join(directory, binary())
  await mkdir(path)
  expect(await detectCua(path)).toBeNull()
})

it('reports version separately from daemon and permission check failures', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  vi.mocked(exec).mockImplementation(async (_command, args) => {
    if (args?.[0] === '--version') return { stdout: 'cua-driver 0.33.1\n', stderr: '' }
    throw new Error('Daemon is not running')
  })
  const result = await checkCua(path)
  expect(result).toMatchObject({ available: true, path, version: 'cua-driver 0.33.1' })
  expect(result.daemon).toContain('Daemon is not running')
  expect(result.detail).toContain('Desktop control has not been tested')
  expect(vi.mocked(exec).mock.calls.every(([command]) => command === path)).toBe(true)
  expect(result.permissions).toEqual(
    process.platform === 'darwin' ? 'Check failed: Error: Daemon is not running' : null,
  )
})

it('reports an executable that fails to launch without attempting desktop probes', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  vi.mocked(exec).mockRejectedValue(new Error('Invalid executable'))
  expect(await checkCua(path)).toMatchObject({
    available: false,
    path,
    version: null,
    daemon: null,
    permissions: null,
  })
  expect(exec).toHaveBeenCalledTimes(1)
})

it('returns actionable missing-path diagnostics without launching a process', async () => {
  const result = await checkCua(join(directory, 'missing'))
  expect(result).toMatchObject({ available: false, path: null })
  expect(result.detail).toContain('configured')
  expect(exec).not.toHaveBeenCalled()
})

it('does not report another program as an installed Cua Driver', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  vi.mocked(exec).mockResolvedValue({ stdout: 'v26.8.1', stderr: '' })
  const result = await checkCua(path)
  expect(result.available).toBe(false)
  expect(result.detail).toContain('did not identify itself as Cua Driver')
  expect(exec).toHaveBeenCalledTimes(1)
})

it('only supplies desktop tools to writable agents on an opted-in computer', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  const disabled = decode(commandsSchema, { cua: path })
  expect(await cuaAgentServer(disabled, 'full-access')).toBeUndefined()
  const enabled = { ...disabled, cuaEnabled: true }
  expect(await cuaAgentServer(enabled, 'read-only')).toBeUndefined()
  for (const permission of ['ask', 'workspace-write', 'auto', 'full-access'] as const) {
    expect(await cuaAgentServer(enabled, permission)).toMatchObject({
      name: 'dovo_cua',
      enabled: true,
      transport: 'stdio',
      command: path,
      args: ['mcp'],
    })
  }
  expect(exec).not.toHaveBeenCalled()
})

it('fails clearly if desktop tools are enabled with a missing driver', async () => {
  const enabled = decode(commandsSchema, { cua: join(directory, 'missing'), cuaEnabled: true })
  await expect(cuaAgentServer(enabled, 'ask')).rejects.toThrow('Computer use is enabled')
  expect(await cuaAgentServer(enabled, 'read-only')).toBeUndefined()
})

it('detects the standard install folder even when a desktop process has an older PATH', async () => {
  const install =
    process.platform === 'win32'
      ? join(directory, 'Programs', 'Cua', 'cua-driver', 'bin')
      : join(directory, '.local', 'bin')
  await mkdir(install, { recursive: true })
  const path = join(install, binary())
  await writeFile(path, '', { mode: 0o755 })
  expect(await detectCua('')).toBe(path)
  expect(await detectCua('explicit-missing-command')).toBeNull()
})

it('runs only fixed action arguments and returns fresh driver status', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  vi.mocked(exec).mockImplementation(async (_command, args) => ({
    stdout: args?.[0] === '--version' ? 'cua-driver 0.82.1' : 'result',
    stderr: '',
  }))
  const result = await cuaAction(path, 'sessions')
  expect(result.output).toBe('result')
  expect(result.check).toMatchObject({ available: true, skills: 'result' })
  expect(exec).toHaveBeenCalledWith(
    path,
    ['sessions'],
    expect.objectContaining({ timeout: 60000, windowsHide: true }),
  )
  expect(vi.mocked(exec).mock.calls.every(([command]) => command === path)).toBe(true)
  expect(vi.mocked(exec).mock.calls.some(([, args]) => args?.[0] === 'history')).toBe(false)
})

it('does not run setup actions against an unrecognized executable', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  vi.mocked(exec).mockResolvedValue({ stdout: 'Some other app', stderr: '' })
  await expect(cuaAction(path, 'doctor')).rejects.toThrow('did not identify itself')
  expect(exec).toHaveBeenCalledTimes(1)
})

it('serializes shared daemon setup and releases the lock after failure', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  vi.mocked(exec).mockImplementation(async (_command, args) => {
    if (args?.[0] === '--version') return { stdout: 'cua-driver 0.82.1', stderr: '' }
    if (args?.[0] === 'stop') throw new Error('stop failed')
    return { stdout: 'status', stderr: '' }
  })
  const first = cuaAction(path, 'stop')
  await expect(cuaAction(path, 'doctor')).rejects.toThrow('Another Cua setup action')
  await expect(first).rejects.toThrow('stop failed')
  await expect(cuaAction(path, 'sessions')).resolves.toMatchObject({ output: 'status' })
})

it.runIf(process.platform === 'darwin')(
  'starts the macOS permission-owning app rather than a shell daemon',
  async () => {
    const path = join(directory, binary())
    await writeFile(path, '', { mode: 0o755 })
    vi.mocked(exec).mockImplementation(async (_command, args) => ({
      stdout: args?.[0] === '--version' ? 'cua-driver 0.33.1' : 'ok',
      stderr: '',
    }))
    await cuaAction(path, 'start')
    expect(exec).toHaveBeenCalledWith(
      '/usr/bin/open',
      ['-n', '-g', '-a', 'CuaDriver', '--args', 'serve'],
      expect.anything(),
    )
  },
)

it('exposes an installed official skill source to isolated harnesses', async () => {
  const skill = join(directory, 'skill with spaces')
  await mkdir(skill)
  await writeFile(join(skill, 'SKILL.md'), officialSkill)
  vi.mocked(exec).mockResolvedValue({ stdout: skill, stderr: '' })
  const instructions = await cuaSkillInstructions('cua-driver')
  expect(instructions).toContain(JSON.stringify(await realpath(join(skill, 'SKILL.md'))))
  expect(instructions).toContain('Use accessibility targets; read ./references/desktop.md.')
  expect(exec).toHaveBeenCalledExactlyOnceWith('cua-driver', ['skills', 'path'], expect.anything())
})

const officialSkill = `---
name: cua-driver
description: Official Cua desktop control
---
Use accessibility targets; read ./references/desktop.md.
`

it('installs a missing official pack once for concurrent opted-in turns', async () => {
  const skill = join(directory, 'skill')
  await mkdir(skill)
  vi.mocked(exec).mockImplementation(async (_command, args) => {
    if (args?.[1] === 'install') await writeFile(join(skill, 'SKILL.md'), officialSkill)
    return { stdout: skill, stderr: '' }
  })
  const instructions = await Promise.all([
    cuaSkillInstructions('custom-cua'),
    cuaSkillInstructions('custom-cua'),
  ])
  expect(instructions.every((text) => text.includes('Use accessibility targets'))).toBe(true)
  expect(vi.mocked(exec).mock.calls.filter(([, args]) => args?.[1] === 'install')).toEqual([
    ['custom-cua', ['skills', 'install'], expect.objectContaining({ timeout: 60000 })],
  ])
})

it.each(['invalid', 'oversized', 'relative-path'])(
  'reports %s skills without attempting to reinstall or switch bridges',
  async (kind) => {
    const skill = join(directory, 'skill')
    await mkdir(skill)
    await writeFile(join(skill, 'SKILL.md'), kind === 'oversized' ? 'x'.repeat(64001) : 'invalid')
    vi.mocked(exec).mockResolvedValue({
      stdout: kind === 'relative-path' ? 'relative/path' : skill,
      stderr: '',
    })
    const instructions = await cuaSkillInstructions('cua-driver')
    expect(instructions).toContain('Cua skill loading failed')
    expect(instructions).toContain('do not switch to another desktop control integration')
    expect(exec).toHaveBeenCalledTimes(1)
  },
)

it('keeps installation errors visible and allows a later explicit turn to recover', async () => {
  const skill = join(directory, 'missing-pack')
  vi.mocked(exec).mockImplementation(async (_command, args) => {
    if (args?.[1] === 'install') throw new Error('download unavailable')
    return { stdout: skill, stderr: '' }
  })
  expect(await cuaSkillInstructions('cua-driver')).toContain('download unavailable')
  await mkdir(skill)
  await writeFile(join(skill, 'SKILL.md'), officialSkill)
  expect(await cuaSkillInstructions('cua-driver')).toContain('Use accessibility targets')
  expect(vi.mocked(exec).mock.calls.filter(([, args]) => args?.[1] === 'install')).toHaveLength(1)
  vi.mocked(exec).mockRejectedValue(new Error('unsupported command'))
  expect(await cuaSkillInstructions('cua-driver')).toContain('unsupported command')
})

it('keeps driver errors visible and never retries a failed action', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  vi.mocked(exec).mockImplementation(async (_command, args) => {
    if (args?.[0] === 'doctor')
      throw new ProcessError({
        message: 'Command failed',
        cause: new Error('timeout'),
        stdout: '',
        stderr: 'Diagnostics failed',
      })
    return { stdout: args?.[0] === '--version' ? 'cua-driver 0.82.1' : 'status', stderr: '' }
  })
  await expect(cuaAction(path, 'doctor')).rejects.toThrow('Diagnostics failed')
  expect(vi.mocked(exec).mock.calls.filter(([, args]) => args?.[0] === 'doctor')).toHaveLength(1)
})

it('parses structured health report, updates, channel, extensions, cursor themes, and manifest mcpArgs', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  vi.mocked(exec).mockImplementation(async (_command, args) => {
    const key = args?.join(' ') ?? ''
    if (key === '--version') return { stdout: 'cua-driver 0.40.2\n', stderr: '' }
    if (key === 'call health_report') {
      return {
        stdout: JSON.stringify({
          schema_version: '1',
          platform: 'darwin',
          driver_version: '0.40.2',
          overall: 'degraded',
          checks: [
            { name: 'daemon', status: 'pass', message: 'Daemon healthy' },
            {
              name: 'permissions',
              status: 'fail',
              message: 'Screen recording pending',
              hint: 'Enable Screen Recording in System Settings',
            },
          ],
        }),
        stderr: '',
      }
    }
    if (key === 'check-update --json') {
      return {
        stdout: JSON.stringify({
          current_version: '0.40.2',
          latest_version: '0.73.7',
          update_available: true,
          current_channel: 'stable',
          selected_channel: 'stable',
          release_notes_url: 'https://github.com/trycua/cua/releases/tag/v0.73.7',
        }),
        stderr: '',
      }
    }
    if (key === 'channel status --json') {
      return {
        stdout: JSON.stringify({
          current_channel: 'stable',
          current_version: '0.40.2',
          selected_channel: 'stable',
        }),
        stderr: '',
      }
    }
    if (key === 'extension list --json') {
      return {
        stdout: JSON.stringify([
          {
            id: 'cua-perception',
            display_name: 'Cua Perception',
            description: 'OCR and UI parsing',
            installed: true,
            active_version: '0.40.2',
            healthy: true,
            detail: 'ready',
          },
        ]),
        stderr: '',
      }
    }
    if (key === 'cursor-theme list --json') {
      return { stdout: JSON.stringify(['cua.default', 'cua.high-contrast']), stderr: '' }
    }
    if (key === 'manifest') {
      return {
        stdout: JSON.stringify({
          mcp: { command: 'cua-driver', args: ['mcp', '--stdio'] },
        }),
        stderr: '',
      }
    }
    return { stdout: 'ok', stderr: '' }
  })

  const check = await checkCua(path)
  expect(check.available).toBe(true)
  expect(check.healthReport).toMatchObject({
    overall: 'degraded',
    checks: [
      { name: 'daemon', status: 'pass', message: 'Daemon healthy' },
      {
        name: 'permissions',
        status: 'fail',
        message: 'Screen recording pending',
        hint: 'Enable Screen Recording in System Settings',
      },
    ],
  })
  expect(check.detail).toContain('Health report degraded')
  expect(check.updateInfo).toMatchObject({
    current_version: '0.40.2',
    latest_version: '0.73.7',
    update_available: true,
  })
  expect(check.channel).toMatchObject({ current_channel: 'stable', selected_channel: 'stable' })
  expect(check.extensions).toHaveLength(1)
  expect(check.extensions?.[0]?.id).toBe('cua-perception')
  expect(check.cursorThemes).toEqual(['cua.default', 'cua.high-contrast'])
  expect(check.mcpArgs).toEqual(['mcp', '--stdio'])

  // Manifest mcpArgs are cached per binary path and reused by cuaAgentServer without calling exec.
  vi.mocked(exec).mockClear()
  const enabled = decode(commandsSchema, { cua: path, cuaEnabled: true })
  expect(await cuaAgentServer(enabled, 'auto')).toMatchObject({
    name: 'dovo_cua',
    command: path,
    args: ['mcp', '--stdio'],
  })
  expect(exec).not.toHaveBeenCalled()
})

it('runs new fixed cuaActions including update, channels, extensions, health, and platform guards', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  vi.mocked(exec).mockImplementation(async (_command, args) => ({
    stdout: args?.[0] === '--version' ? 'cua-driver 0.40.2' : 'done',
    stderr: '',
  }))

  await cuaAction(path, 'health')
  expect(exec).toHaveBeenCalledWith(path, ['call', 'health_report'], expect.anything())

  await cuaAction(path, 'check-update')
  expect(exec).toHaveBeenCalledWith(
    path,
    ['check-update', '--no-cache', '--json'],
    expect.anything(),
  )

  await cuaAction(path, 'update')
  expect(exec).toHaveBeenCalledWith(
    path,
    ['update', '--apply'],
    expect.objectContaining({ timeout: 120000 }),
  )

  await cuaAction(path, 'channel-nightly')
  expect(exec).toHaveBeenCalledWith(
    path,
    ['channel', 'set', 'nightly', '--json'],
    expect.anything(),
  )

  await cuaAction(path, 'extensions')
  expect(exec).toHaveBeenCalledWith(path, ['extension', 'list', '--json'], expect.anything())
})

it.runIf(process.platform !== 'win32')(
  'rejects Windows-only autostart actions on non-Windows runtimes',
  async () => {
    const path = join(directory, binary())
    await writeFile(path, '', { mode: 0o755 })
    vi.mocked(exec).mockResolvedValue({ stdout: 'cua-driver 0.40.2', stderr: '' })
    await expect(cuaAction(path, 'autostart-enable')).rejects.toThrow('Windows')
  },
)

it('caches parsed cuaSkillInstructions by file mtime and invalidates on update', async () => {
  const skill = join(directory, 'cached-skill')
  await mkdir(skill)
  const skillFile = join(skill, 'SKILL.md')
  await writeFile(skillFile, officialSkill)
  const fakeCommand = join(directory, 'cua-cached-cmd')
  vi.mocked(exec).mockResolvedValue({ stdout: skill, stderr: '' })

  const first = await cuaSkillInstructions(fakeCommand)
  const second = await cuaSkillInstructions(fakeCommand)
  expect(first).toBe(second)
  expect(first).toContain('Use accessibility targets')
  // Only one skills path probe + readFile on repeated calls with unchanged mtime.
  expect(vi.mocked(exec).mock.calls.filter(([cmd]) => cmd === fakeCommand)).toHaveLength(2)

  // Update SKILL.md with distinct content and a newer mtime.
  const updated = `---\nname: cua-driver\ndescription: Updated\n---\nFresh Cua workflow instructions.\n`
  await new Promise((resolve) => setTimeout(resolve, 20))
  await writeFile(skillFile, updated)
  const third = await cuaSkillInstructions(fakeCommand)
  expect(third).toContain('Fresh Cua workflow instructions.')
})

it('resolves bundled Cua binaries across DOVO_CUA_BINARY, Desktop resources, and server archives while honoring explicit overrides', async () => {
  const bundledDir = join(directory, 'resources', 'cua')
  await mkdir(bundledDir, { recursive: true })
  const bundled = join(bundledDir, binary())
  await writeFile(bundled, '', { mode: 0o755 })

  expect(
    await bundledCuaBinary({
      envBinary: '',
      discoveryBinary: null,
      execPath: join(directory, 'resources', 'runtime', 'bin', 'node'),
      entrypoint: undefined,
    }),
  ).toBe(bundled)

  vi.stubEnv('DOVO_CUA_BINARY', bundled)
  expect(await detectCua('')).toBe(bundled)

  const custom = join(directory, `custom-${binary()}`)
  await writeFile(custom, '', { mode: 0o755 })
  expect(await detectCua(custom)).toBe(custom)
})

it('uses the Electron embedded Cua host for MCP server config, status checks, and start/stop actions', async () => {
  const bundled = join(directory, 'bundled', binary())
  await mkdir(join(directory, 'bundled'), { recursive: true })
  await writeFile(bundled, '', { mode: 0o755 })
  vi.stubEnv('DOVO_CUA_BINARY', bundled)

  const calls: string[] = []
  let running = false
  const server = createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer secret-host-token') {
      res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }))
      return
    }
    const route = `${req.method} ${req.url}`
    calls.push(route)
    if (route === 'POST /start') running = true
    if (route === 'POST /stop') running = false
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({
        bundledBinary: bundled,
        state: running ? 'running' : 'stopped',
        connection: running
          ? {
              socketPath: '/tmp/dovo-embedded-cua.sock',
              pid: 4242,
              generation: 'gen-1',
              driverVersion: '0.81.1',
              contractVersion: '1',
              mcpProtocolVersion: '2025-03-26',
              mcp: {
                command: bundled,
                args: ['mcp', '--socket', '/tmp/dovo-embedded-cua.sock'],
                env: { CUA_DRIVER_SOCKET: '/tmp/dovo-embedded-cua.sock' },
              },
            }
          : null,
        permissions: {
          supported: false,
          granted: true,
          accessibility: true,
          screenRecording: true,
        },
        lastError: null,
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No address')
  vi.stubEnv('DOVO_CUA_HOST_URL', `http://127.0.0.1:${address.port}`)
  vi.stubEnv('DOVO_CUA_HOST_TOKEN', 'secret-host-token')

  try {
    const enabled = decode(commandsSchema, { cua: '', cuaEnabled: true })
    const mcp = await cuaAgentServer(enabled, 'auto')
    expect(mcp).toMatchObject({
      name: 'dovo_cua',
      enabled: true,
      transport: 'stdio',
      command: bundled,
      args: ['mcp', '--socket', '/tmp/dovo-embedded-cua.sock'],
      envValues: {
        CUA_DRIVER_SOCKET: '/tmp/dovo-embedded-cua.sock',
        DO_NOT_TRACK: '1',
        CUA_TELEMETRY: '0',
      },
    })

    vi.mocked(exec).mockResolvedValue({ stdout: 'cua-driver 0.81.1', stderr: '' })
    const checked = await checkCua('')
    expect(checked).toMatchObject({
      path: bundled,
      available: true,
      bundled: true,
      embeddedHost: {
        state: 'running',
        pid: 4242,
        generation: 'gen-1',
        socketPath: '/tmp/dovo-embedded-cua.sock',
      },
    })
    expect(checked.skills).toContain(`Bundled Dovo skill pack:`)
    expect(checked.skills).toContain(`(v${BUNDLED_CUA_SKILL_VERSION})`)

    const stopped = await cuaAction('', 'stop')
    expect(stopped.output).toContain('Stopped bundled Cua Driver daemon')
    expect(stopped.check.embeddedHost?.state).toBe('stopped')
    expect(calls).toContain('POST /start')
    expect(calls).toContain('POST /stop')
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it('loads the bundled 0.87.0 Cua Driver skill pack offline when using the bundled binary', async () => {
  const bundledSkill = await bundledCuaSkillPath()
  expect(bundledSkill).toBeTruthy()
  const skillDir = dirname(bundledSkill!)
  for (const guide of [
    'SKILL.md',
    'WORKFLOW.md',
    'RUNTIME.md',
    'BROWSER.md',
    'RECORDING.md',
    'VISUAL.md',
    'EMBEDDING.md',
    'MACOS.md',
    'WINDOWS.md',
    'LINUX.md',
    'README.md',
  ]) {
    expect((await stat(join(skillDir, guide))).isFile()).toBe(true)
  }

  const bundled = join(directory, binary())
  await writeFile(bundled, '', { mode: 0o755 })
  vi.stubEnv('DOVO_CUA_BINARY', bundled)

  const instructions = await cuaSkillInstructions(bundled)
  expect(instructions).toContain(JSON.stringify(await realpath(bundledSkill!)))
  expect(instructions).toContain('## cua-driver')
  expect(instructions).toContain('run_steps')
  expect(instructions).toContain('get_window_state')
  expect(exec).not.toHaveBeenCalled()
})

it('auto-starts and stops the embedded Cua Driver daemon when computer use is toggled', async () => {
  const bundled = join(directory, binary())
  await writeFile(bundled, '', { mode: 0o755 })
  vi.stubEnv('DOVO_CUA_BINARY', bundled)

  let running = false
  const calls: string[] = []
  const server = createServer((req, res) => {
    const route = `${req.method} ${req.url}`
    calls.push(route)
    if (route === 'POST /start') running = true
    if (route === 'POST /stop') running = false
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({
        bundledBinary: bundled,
        state: running ? 'running' : 'stopped',
        connection: running
          ? {
              socketPath: '/tmp/dovo-embedded-cua.sock',
              pid: 4242,
              generation: 'gen-1',
              driverVersion: '0.82.1',
              contractVersion: '1',
              mcpProtocolVersion: '2025-03-26',
              mcp: { command: bundled, args: ['mcp'], env: {} },
            }
          : null,
        permissions: {
          supported: false,
          granted: true,
          accessibility: true,
          screenRecording: true,
        },
        lastError: null,
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No address')
  vi.stubEnv('DOVO_CUA_HOST_URL', `http://127.0.0.1:${address.port}`)
  vi.stubEnv('DOVO_CUA_HOST_TOKEN', 'secret-host-token')

  try {
    await syncCuaDaemonForSettings({ cua: '', cuaEnabled: true }, { cua: '', cuaEnabled: false })
    expect(running).toBe(true)
    expect(calls).toContain('POST /start')

    await syncCuaDaemonForSettings({ cua: '', cuaEnabled: false }, { cua: '', cuaEnabled: true })
    expect(running).toBe(false)
    expect(calls).toContain('POST /stop')
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it('installs and removes Cua Perception via signed catalog with SHA-256 verification and rejects tampered archives', async () => {
  const target = cuaPerceptionTarget()
  if (!target) return
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })

  const archiveBytes = Buffer.from('fake-signed-cua-perception-tar-gz')
  let servedArchiveBytes = archiveBytes
  const archiveSha = createHash('sha256').update(archiveBytes).digest('hex')
  const catalogName = `cua-perception-${CUA_PERCEPTION_VERSION}-${target}.catalog.json`
  const archiveName = `cua-perception-${CUA_PERCEPTION_VERSION}-${target}.tar.gz`
  const catalogJson = JSON.stringify({
    payload: {
      extension_id: 'cua-perception',
      version: CUA_PERCEPTION_VERSION,
      target,
      archive: archiveName,
      archive_sha256: archiveSha,
    },
    signature_algorithm: 'ed25519',
    signature: 'fake-ed25519-signature',
  })

  const server = createServer((req, res) => {
    if (req.url === `/${catalogName}`) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(catalogJson)
      return
    }
    if (req.url === `/${archiveName}`) {
      res.writeHead(200, { 'Content-Type': 'application/gzip' }).end(servedArchiveBytes)
      return
    }
    res.writeHead(404).end('not found')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No address')
  vi.stubEnv('DOVO_CUA_PERCEPTION_DOWNLOAD_BASE_URL', `http://127.0.0.1:${address.port}`)

  const recordedCommands: Array<{
    args: readonly string[]
    env: Record<string, string | undefined> | undefined
  }> = []
  let installed = false
  vi.mocked(exec).mockImplementation(async (_command, args = [], opts) => {
    recordedCommands.push({
      args: [...args],
      env: opts?.env as Record<string, string | undefined> | undefined,
    })
    const key = args.join(' ')
    if (key === '--version') return { stdout: 'cua-driver 0.82.1', stderr: '' }
    if (key === 'extension list --json') {
      return {
        stdout: JSON.stringify([
          {
            id: 'cua-perception',
            display_name: 'Cua Perception',
            description: 'OCR and UI parsing',
            installed,
            active_version: installed ? CUA_PERCEPTION_VERSION : null,
            healthy: installed,
            detail: installed ? 'ready' : 'not installed',
          },
        ]),
        stderr: '',
      }
    }
    if (args[0] === 'extension' && args[1] === 'inspect') {
      return { stdout: 'Signature verified (ed25519)', stderr: '' }
    }
    if (args[0] === 'extension' && args[1] === 'install') {
      installed = true
      return { stdout: `Installed cua-perception ${CUA_PERCEPTION_VERSION}`, stderr: '' }
    }
    if (args[0] === 'extension' && args[1] === 'remove') {
      installed = false
      return { stdout: 'Removed cua-perception', stderr: '' }
    }
    return { stdout: 'ok', stderr: '' }
  })

  try {
    const installResult = await cuaAction(path, 'extension-install-perception')
    expect(installResult.output).toContain('Signature verified')
    expect(installResult.check.extensions?.[0]?.installed).toBe(true)
    const inspectCall = recordedCommands.find(
      (c) => c.args[0] === 'extension' && c.args[1] === 'inspect',
    )
    const installCall = recordedCommands.find(
      (c) => c.args[0] === 'extension' && c.args[1] === 'install',
    )
    expect(inspectCall?.args).toContain('--catalog')
    expect(installCall?.args).toContain('--catalog')
    expect(installCall?.args).not.toContain('--allow-unsigned-local')
    expect(installCall?.env?.DO_NOT_TRACK).toBe('1')
    expect(installCall?.env?.CUA_TELEMETRY).toBe('0')

    const removeResult = await cuaAction(path, 'extension-remove-perception')
    expect(removeResult.output).toContain('Removed cua-perception')
    expect(removeResult.check.extensions?.[0]?.installed).toBe(false)

    // Tampered archive fails SHA-256 verification before touching cua-driver
    servedArchiveBytes = Buffer.from('tampered-payload')
    await expect(cuaAction(path, 'extension-install-perception')).rejects.toThrow(
      /SHA-256 mismatch/,
    )
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
it('preserves the driver path for skill discovery behind the proxy', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  const result = await resolveCuaAgentServer(
    decode(commandsSchema, { cua: path, cuaEnabled: true }),
    'auto',
    { url: 'http://127.0.0.1/gate', token: 'test', env: { DISPLAY: ':55' } },
  )
  expect(result?.driverCommand).toBe(path)
  expect(result?.server.command).toBe(process.execPath)
  expect(result?.server.args.join(' ')).not.toContain('test')
  expect(cuaInstructions).toContain('wait_for_desktop_ready')
})

it('falls back to the detected driver when an embedded desktop host endpoint is unreachable', async () => {
  const path = join(directory, binary())
  await writeFile(path, '', { mode: 0o755 })
  vi.stubEnv('DOVO_CUA_HOST_URL', 'http://127.0.0.1:1')
  vi.stubEnv('DOVO_CUA_HOST_TOKEN', 'stale-token')
  const server = await cuaAgentServer(
    decode(commandsSchema, { cua: '', cuaEnabled: true }),
    'full-access',
  )
  expect(server).toMatchObject({
    name: 'dovo_cua',
    command: path,
    args: ['mcp'],
  })
})
