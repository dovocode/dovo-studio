import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect } from 'effect'
import { backgroundRuntimeDefinition, ensureBackgroundRuntime } from './background-runtime'

let home = ''
afterEach(async () => {
  if (home) await rm(home, { recursive: true, force: true })
})
async function fixture() {
  home = await mkdtemp(join(tmpdir(), 'dovo-launch-agent-'))
  return {
    home,
    uid: 501,
    directory: join(home, 'Dovo & Studio'),
    node: '/Applications/Dovo Studio.app/Contents/Resources/runtime/bin/node',
    entrypoint: '/Applications/Dovo Studio.app/Contents/Resources/runtime/dist/index.js',
    host: '127.0.0.1',
    port: '8787',
    path: '/usr/bin:/bin',
  }
}
it('installs a private, persistent service for a fresh Mac profile', async () => {
  const options = await fixture()
  const command = vi.fn<(args: string[]) => Promise<void>>(async (args: string[]) => {
    if (args[0] === 'print') throw new Error('No service')
  })
  await Effect.runPromise(ensureBackgroundRuntime(options, command))
  const { label } = backgroundRuntimeDefinition(options)
  const path = join(home, 'Library', 'LaunchAgents', `${label}.plist`)
  expect(command.mock.calls).toEqual([
    [['print', `gui/501/${label}`]],
    [['bootstrap', 'gui/501', path]],
  ])
  const plist = await readFile(path, 'utf8')
  expect(plist).toContain('Dovo &amp; Studio')
  expect(plist).toContain('<key>KeepAlive</key><true/>')
  expect(plist).toContain('<key>DOVO_TERMINAL_HOLDER_SUPERVISOR</key><string>launchd</string>')
  expect(plist).not.toContain('AbandonProcessGroup')
  expect(plist).not.toContain('DOVO_OWNER_TOKEN')
  expect((await stat(path)).mode & 0o777).toBe(0o600)
  expect(
    backgroundRuntimeDefinition({ ...options, directory: options.directory + '2' }).label,
  ).not.toBe(label)
})
it('leaves a loaded background service running', async () => {
  const options = await fixture()
  const command = vi.fn<(args: string[]) => Promise<void>>(async () => {})
  await Effect.runPromise(ensureBackgroundRuntime(options, command))
  expect(command).toHaveBeenCalledTimes(1)
  const { label } = backgroundRuntimeDefinition(options)
  await expect(
    readFile(join(home, 'Library', 'LaunchAgents', `${label}.plist`)),
  ).rejects.toMatchObject({
    code: 'ENOENT',
  })
})
it('surfaces bootstrap failures instead of falling back to a desktop-owned process', async () => {
  const options = await fixture()
  const command = vi.fn<(args: string[]) => Promise<void>>(async () => {
    throw new Error('launchd unavailable')
  })
  await expect(Effect.runPromise(ensureBackgroundRuntime(options, command))).rejects.toThrow(
    'Could not start the Mac background runtime',
  )
})

it('stores provider credentials outside the plist and restores them on the next launch', async () => {
  const options = await fixture()
  let loaded = false
  const command = vi.fn<(args: string[]) => Promise<void>>(async (args) => {
    if (args[0] === 'print' && !loaded) throw new Error('No service')
    if (args[0] === 'bootstrap') loaded = true
  })
  await Effect.runPromise(
    ensureBackgroundRuntime(
      {
        ...options,
        environment: { ANTHROPIC_API_KEY: 'fixture-key', UNRELATED_SECRET: 'not-copied' },
      },
      command,
    ),
  )
  const { label } = backgroundRuntimeDefinition(options)
  const plist = await readFile(join(home, 'Library', 'LaunchAgents', `${label}.plist`), 'utf8')
  expect(plist).not.toContain('fixture-key')
  expect(plist).toContain('DOVO_RUNTIME_ENV_FILE')
  await Effect.runPromise(ensureBackgroundRuntime(options, command))
  const path = join(options.directory, 'runtime-environment.json')
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ ANTHROPIC_API_KEY: 'fixture-key' })
  expect((await stat(path)).mode & 0o777).toBe(0o600)
})

it('unloads only the expected app-owned process before an update', async () => {
  const { stopBackgroundRuntimeForUpdate } = await import('./background-runtime')
  const options = await fixture()
  const command = vi.fn<(args: string[]) => Promise<string>>(async (args) =>
    args[0] === 'print' ? '\npid = 2147483647\n' : '',
  )
  await Effect.runPromise(
    stopBackgroundRuntimeForUpdate(options.directory, 501, 2147483647, command),
  )
  expect(command.mock.calls.at(-1)?.[0]).toEqual([
    'bootout',
    `gui/501/${backgroundRuntimeDefinition(options).label}`,
  ])
  command.mockClear()
  await expect(
    Effect.runPromise(stopBackgroundRuntimeForUpdate(options.directory, 501, 123, command)),
  ).rejects.toThrow('ownership changed')
  expect(command).toHaveBeenCalledTimes(1)
})

it('restores Node startup certificate settings before the service process launches', async () => {
  const options = await fixture()
  let loaded = false
  const command = vi.fn<(args: string[]) => Promise<void>>(async (args) => {
    if (args[0] === 'print' && !loaded) throw new Error('No service')
    if (args[0] === 'bootstrap') loaded = true
  })
  await Effect.runPromise(
    ensureBackgroundRuntime(
      {
        ...options,
        environment: {
          NODE_EXTRA_CA_CERTS: '/private/company & root.pem',
          SSL_CERT_FILE: '/private/ssl.pem',
        },
      },
      command,
    ),
  )
  await Effect.runPromise(ensureBackgroundRuntime(options, command))
  const { label } = backgroundRuntimeDefinition(options)
  const plist = await readFile(join(home, 'Library', 'LaunchAgents', `${label}.plist`), 'utf8')
  expect(plist).toContain('<key>NODE_EXTRA_CA_CERTS</key>')
  expect(plist).toContain('/private/company &amp; root.pem')
  expect(plist).toContain('<key>SSL_CERT_FILE</key>')
})

it('keeps desktop release metadata in launchd without putting it in the credential store', async () => {
  const options = await fixture()
  const command = vi.fn<(args: string[]) => Promise<void>>(async (args) => {
    if (args[0] === 'print') throw new Error('No service')
  })
  await Effect.runPromise(
    ensureBackgroundRuntime(
      {
        ...options,
        environment: {
          DOVO_RELEASE_DISTRIBUTION: 'desktop',
          DOVO_RELEASE_VERSION: '0.0.7-nightly.76',
          DOVO_DICTATION_BINARY:
            '/Applications/Dovo Studio.app/Contents/Resources/dictation/dovo-dictation',
          DOVO_RIPGREP_BINARY: '/Applications/Dovo Studio.app/Contents/Resources/ripgrep/rg',
        },
      },
      command,
    ),
  )
  const { label } = backgroundRuntimeDefinition(options)
  const plist = await readFile(join(home, 'Library', 'LaunchAgents', `${label}.plist`), 'utf8')
  expect(plist).toContain('<key>DOVO_RELEASE_DISTRIBUTION</key><string>desktop</string>')
  expect(plist).toContain('<key>DOVO_RELEASE_VERSION</key><string>0.0.7-nightly.76</string>')
  expect(plist).toContain(
    '<key>DOVO_DICTATION_BINARY</key><string>/Applications/Dovo Studio.app/Contents/Resources/dictation/dovo-dictation</string>',
  )
  expect(plist).toContain(
    '<key>DOVO_RIPGREP_BINARY</key><string>/Applications/Dovo Studio.app/Contents/Resources/ripgrep/rg</string>',
  )
  expect(
    JSON.parse(await readFile(join(options.directory, 'runtime-environment.json'), 'utf8')),
  ).toEqual({})
})

it('recognizes only the authenticated PID and exact app entrypoint for a runtime handoff', async () => {
  const { backgroundRuntimeMatches } = await import('./background-runtime')
  const options = await fixture()
  const command = vi.fn<(args: string[]) => Promise<string>>(
    async () => `pid = 123\narguments = {\n  ${options.node}\n  ${options.entrypoint}\n}\n`,
  )
  expect(
    await backgroundRuntimeMatches(options.directory, 501, 123, options.entrypoint, command),
  ).toBe(true)
  expect(
    await backgroundRuntimeMatches(options.directory, 501, 124, options.entrypoint, command),
  ).toBe(false)
  expect(
    await backgroundRuntimeMatches(
      options.directory,
      501,
      123,
      options.entrypoint + '-other',
      command,
    ),
  ).toBe(false)
})
