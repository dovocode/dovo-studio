import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCuaHostController } from './cua-host.js'
import { createLockedUseHost, nativeLockedUse, type LockedUseNative } from './locked-use-host.js'

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** Stands in for the signed Swift guard and speaks the same line protocol on real pipes. */
const guardScript = `#!${process.execPath}
const { createInterface } = require('node:readline')
const { existsSync } = require('node:fs')
const say = (event) => process.stdout.write(JSON.stringify(event) + '\\n')
const has = (name) => existsSync(__dirname + '/' + name)
const [command] = process.argv.slice(2)
if (command === 'status') {
  say({ pluginInstalled: true, brokerRunning: true, inputMonitoringGranted: true,
    accessibilityGranted: true, screenLockImmediate: true, version: '1', error: null })
} else if (command === 'enroll') {
  process.stderr.write('Enrollment was canceled at the Mac.')
  process.exitCode = 1
} else if (command === 'session') {
  let ending = false
  const end = (message) => {
    if (ending) return
    ending = true
    say({ state: 'relocking', message })
    setTimeout(() => { say({ state: 'ended', message }); process.exit(0) }, 20)
  }
  createInterface({ input: process.stdin })
    .on('line', (line) => {
      const { action, reason } = JSON.parse(line)
      if (action === 'prepare') {
        if (has('reject')) { say({ state: 'failed', message: 'Bad signature' }); process.exit(1) }
        say({ state: 'prepared', expiresAt: '2026-12-27T12:05:00.000Z' })
      }
      if (action === 'activate') {
        say({ state: 'active', expiresAt: '2026-12-27T12:05:00.000Z' })
        if (has('touch')) setTimeout(end, 20, 'Local input')
        if (has('crash')) setTimeout(() => process.exit(3), 20)
      }
      if (action === 'revoke') end(reason)
    })
    .on('close', () => end('The desktop app closed.'))
}
`
const challenge = {
  challengeId: 'challenge-1',
  nonce: '0123456789abcdef0123456789abcdef',
  runtimeId: 'mac-1',
  taskId: 'task-1',
  turnId: 'turn-1',
  purpose: 'Check the build',
  scope: 'input',
  createdAt: '2026-12-27T12:00:00.000Z',
  expiresAt: '2026-12-27T12:02:00.000Z',
}
const grant = (grantId = 'grant-1') => ({
  grantId,
  deviceId: 'iphone',
  challenge,
  signature: 'signed',
})

let directory: string
const flag = (name: string) => writeFile(join(directory, name), '')
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dovo-locked-use-'))
  cleanups.push(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, 'package.json'), '{"type":"commonjs"}')
  await writeFile(join(directory, 'dovo-locked-use-guard'), guardScript, { mode: 0o755 })
})

/** Calls the routes through the authenticated control server that the runtime uses. */
async function serve({ leaseMs = 10_000, native = {} as Partial<LockedUseNative> } = {}) {
  const runAsAdministrator = vi.fn<LockedUseNative['runAsAdministrator']>(async () => {})
  const lockedUse = createLockedUseHost({
    directory,
    leaseMs,
    native: { ...nativeLockedUse(directory), runAsAdministrator, ...native },
  })
  const controller = createCuaHostController({
    bundleDirectory: directory,
    hostBundleId: 'com.dovo.studio',
    platform: 'linux',
    lockedUse,
  })
  cleanups.push(() => controller.dispose())
  await vi.waitFor(() => expect(controller.env().DOVO_CUA_HOST_URL).toBeDefined())
  const { DOVO_CUA_HOST_URL: url, DOVO_CUA_HOST_TOKEN: token } = controller.env()
  const call = async (action: string, body?: unknown) => {
    const response = await fetch(`${url}/locked-use/${action}`, {
      method: action === 'status' ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }
  const activate = async () => {
    expect((await call('prepare', grant())).body.grant.state).toBe('prepared')
    expect((await call('activate', { grantId: 'grant-1' })).body.grant.state).toBe('active')
  }
  return { call, activate, controller, runAsAdministrator, url }
}

it('runs one grant from preparation to a confirmed lock', async () => {
  const host = await serve()
  expect((await fetch(`${host.url}/locked-use/status`)).status).toBe(401)
  expect((await host.call('status')).body).toMatchObject({
    supported: true,
    brokerRunning: true,
    grant: { state: 'none' },
  })
  await host.activate()
  expect((await host.call('prepare', grant('grant-2'))).body.error).toContain('Another task')
  await host.call('revoke', { grantId: 'other', reason: 'stale' })
  expect((await host.call('status')).body.grant).toMatchObject({
    state: 'active',
    grantId: 'grant-1',
    expiresAt: '2026-12-27T12:05:00.000Z',
  })
  const ended = await host.call('revoke', { grantId: 'grant-1', reason: 'The turn ended.' })
  expect(ended.body.grant).toMatchObject({ state: 'none' })
  await host.activate()
})

it('passes on a broker rejection and refuses to activate it', async () => {
  await flag('reject')
  const host = await serve()
  expect(await host.call('prepare', grant())).toEqual({
    status: 409,
    body: { error: 'Bad signature' },
  })
  expect((await host.call('activate', { grantId: 'grant-1' })).status).toBe(409)
})

it('reports a lock that local input started', async () => {
  await flag('touch')
  const host = await serve()
  await host.activate()
  await vi.waitFor(async () => {
    expect((await host.call('status')).body.grant.state).toBe('none')
  })
})

it('reports a guard crash as a failure, because nothing confirmed the lock', async () => {
  await flag('crash')
  const host = await serve()
  await host.activate()
  await vi.waitFor(async () => {
    expect((await host.call('status')).body.grant).toMatchObject({ state: 'failed' })
  })
})

it('locks when the runtime stops polling, and stays unlocked while it polls', async () => {
  const host = await serve({ leaseMs: 300 })
  await host.activate()
  for (let poll = 0; poll < 5; poll++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect((await host.call('status')).body.grant.state).toBe('active')
  }
  await new Promise((resolve) => setTimeout(resolve, 600))
  expect((await host.call('status')).body.grant.state).toBe('none')
})

it('waits for the lock when the desktop app quits', async () => {
  const lines: string[] = []
  const native = nativeLockedUse(directory)
  const host = await serve({
    native: {
      startSession: () => {
        const session = native.startSession()
        session.onLine((line) => lines.push(JSON.parse(line).state))
        return session
      },
    },
  })
  await host.activate()
  await host.controller.dispose()
  expect(lines).toEqual(['prepared', 'active', 'relocking', 'ended'])
})

it('ends a session before removal and reports enrollment that was canceled', async () => {
  const host = await serve()
  await host.activate()
  const install = await host.call('install', {})
  expect(install.body.error).toContain('End the locked session')
  await host.call('uninstall', {})
  expect(host.runAsAdministrator).toHaveBeenCalledExactlyOnceWith('uninstall')
  const enrollment = { runtimeId: 'mac-1', deviceId: 'ipad', deviceName: 'iPad', publicKey: 'key' }
  expect(await host.call('enroll', enrollment)).toEqual({
    status: 409,
    body: { error: 'Enrollment was canceled at the Mac.' },
  })
})

it('rejects malformed, oversized and unknown requests', async () => {
  const host = await serve()
  expect((await host.call('prepare', { grantId: 'x' })).body.error).toContain('not valid')
  expect((await host.call('prepare', 'x'.repeat(20_000))).body.error).toContain('too large')
  expect((await host.call('unlock', {})).status).toBe(404)
})

it('says so when the build has no native components', async () => {
  await rm(join(directory, 'dovo-locked-use-guard'))
  const host = await serve()
  expect((await host.call('status')).body).toMatchObject({
    supported: false,
    error: expect.stringContaining('does not include'),
  })
})
