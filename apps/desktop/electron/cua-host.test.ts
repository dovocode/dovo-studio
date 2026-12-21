import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createCuaHostController,
  formatCuaHostError,
  loadDefaultCuaSdkBridge,
  type CuaHostController,
  type CuaSdkBridge,
} from './cua-host.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function mockBridge(overrides?: {
  permissions?: { accessibility: boolean; screenRecording: boolean }
  exitResolve?: { fn?: (exit: { generation: string; code?: number; success: boolean }) => void }
}) {
  let perms = overrides?.permissions ?? { accessibility: true, screenRecording: true }
  let generationCount = 0
  let started = false
  const openSettings = vi.fn<() => Promise<void>>(async () => {})
  const uniffiDestroy = vi.fn<() => void>()
  const stop = vi.fn<() => Promise<void>>(async () => {
    started = false
  })
  const makeConnection = () => ({
    socketPath: `/tmp/cua-${++generationCount}.sock`,
    pid: 4000 + generationCount,
    generation: `gen-${generationCount}`,
    driverVersion: '0.81.1',
    contractVersion: '1',
    mcpProtocolVersion: '2025-03-26',
    mcp: {
      command: '/bundled/cua-driver',
      args: ['mcp', '--socket', `/tmp/cua-${generationCount}.sock`],
      environment: [{ name: 'CUA_DRIVER_SOCKET', value: `/tmp/cua-${generationCount}.sock` }],
    },
  })
  const start = vi.fn<() => Promise<ReturnType<typeof makeConnection>>>(async () => {
    started = true
    return makeConnection()
  })
  const restart = vi.fn<() => Promise<ReturnType<typeof makeConnection>>>(async () => {
    started = true
    return makeConnection()
  })
  const createHost = vi.fn<CuaSdkBridge['createHost']>(() => ({
    start,
    restart,
    stop,
    connection: () => undefined,
    lastDiagnostics: () => ({
      lifecyclePhase: started ? 'running' : 'stopped',
      exitCode: started ? undefined : 1,
      stderrTail: started ? '' : 'daemon exited',
      stderrTruncated: false,
    }),
    waitForExit: () =>
      new Promise<{ generation: string; code?: number; success: boolean }>((resolve) => {
        if (overrides?.exitResolve) overrides.exitResolve.fn = resolve
      }),
    uniffiDestroy,
  }))
  const bridge: CuaSdkBridge = {
    createHost,
    currentMacOsPermissionStatus: () => perms,
    requestMacOSPermissions: () => {
      perms = { accessibility: true, screenRecording: perms.screenRecording }
      return perms
    },
    hasRequiredMacOSPermissions: (status) => status.accessibility && status.screenRecording,
    openMacOSScreenRecordingSettings: openSettings,
  }
  return {
    bridge,
    setPermissions: (next: { accessibility: boolean; screenRecording: boolean }) => {
      perms = next
    },
    openSettings,
    start,
    restart,
    stop,
    uniffiDestroy,
    createHost,
  }
}

async function waitForControlUrl(controller: CuaHostController) {
  await vi.waitFor(() => {
    expect(controller.env().DOVO_CUA_HOST_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  })
  return {
    url: controller.env().DOVO_CUA_HOST_URL,
    token: controller.env().DOVO_CUA_HOST_TOKEN,
  }
}

it('starts the embedded daemon, exposes MCP config over authenticated loopback HTTP, and observes unexpected exits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dovo-cua-host-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  const binary = join(dir, 'cua-driver')
  await writeFile(binary, '#!/bin/sh\n', { mode: 0o755 })
  const stateFile = join(dir, 'cua-host.json')
  const exitResolve: {
    fn?: (exit: { generation: string; code?: number; success: boolean }) => void
  } = {}
  const mock = mockBridge({ exitResolve })

  const controller = createCuaHostController({
    bundleDirectory: dir,
    hostBundleId: 'com.dovo.studio',
    stateFilePath: stateFile,
    platform: 'linux',
    loadSdk: async () => mock.bridge,
  })
  cleanups.push(() => controller.dispose())

  const { url, token } = await waitForControlUrl(controller)
  const persisted = JSON.parse(await readFile(stateFile, 'utf8'))
  expect(persisted).toMatchObject({ url, token, binaryPath: binary })

  // Unauthenticated calls are rejected.
  const unauth = await fetch(`${url}/status`)
  expect(unauth.status).toBe(401)

  // Starting returns the embedded daemon connection & MCP env.
  const startRes = await fetch(`${url}/start`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(startRes.status).toBe(200)
  const started = await startRes.json()
  expect(started).toMatchObject({
    bundledBinary: binary,
    state: 'running',
    connection: {
      generation: 'gen-1',
      socketPath: '/tmp/cua-1.sock',
      mcp: {
        command: '/bundled/cua-driver',
        args: ['mcp', '--socket', '/tmp/cua-1.sock'],
        env: { CUA_DRIVER_SOCKET: '/tmp/cua-1.sock' },
      },
    },
  })
  expect(mock.createHost).toHaveBeenCalledWith(binary, 'com.dovo.studio')

  // Unexpected daemon exit clears active connection and records diagnostics.
  exitResolve.fn?.({ generation: 'gen-1', code: 137, success: false })
  await vi.waitFor(async () => {
    const status = await controller.status()
    expect(status.state).toBe('failed')
    expect(status.connection).toBeNull()
    expect(status.lastError).toContain('137')
  })

  // Restart gets a new generation.
  const restarted = await controller.restart()
  expect(restarted.state).toBe('running')
  expect(restarted.connection?.generation).toBe('gen-2')

  await controller.dispose()
  expect(mock.stop).toHaveBeenCalled()
  expect(mock.uniffiDestroy).toHaveBeenCalledOnce()
})

it('blocks daemon start on macOS until required permissions are granted and opens Screen Recording settings', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dovo-cua-mac-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  const binary = join(dir, 'cua-driver')
  await writeFile(binary, '#!/bin/sh\n', { mode: 0o755 })
  const mock = mockBridge({ permissions: { accessibility: false, screenRecording: false } })

  const controller = createCuaHostController({
    bundleDirectory: dir,
    hostBundleId: 'com.dovo.studio',
    platform: 'darwin',
    loadSdk: async () => mock.bridge,
  })
  cleanups.push(() => controller.dispose())

  await expect(controller.start()).rejects.toThrow(/Accessibility and Screen Recording/)
  expect(mock.start).not.toHaveBeenCalled()

  // Requesting permissions calls requestMacOSPermissions and opens Screen Recording settings when missing.
  const afterRequest = await controller.requestPermissions()
  expect(mock.openSettings).toHaveBeenCalledOnce()
  expect(afterRequest.permissions).toEqual({
    supported: true,
    granted: false,
    accessibility: true,
    screenRecording: false,
  })

  // Once both grants are present, start succeeds.
  mock.setPermissions({ accessibility: true, screenRecording: true })
  const started = await controller.start()
  expect(started.state).toBe('running')
  expect(started.connection?.generation).toBe('gen-1')
})

it('constructs a real embedded host with the bundled @trycua/cua-driver SDK options', async () => {
  const bridge = await loadDefaultCuaSdkBridge()
  const host = bridge.createHost('/bin/true', 'com.dovo.studio')
  cleanups.push(async () => {
    host.uniffiDestroy?.()
  })
  expect(host).toBeDefined()
  expect(typeof host.start).toBe('function')
})

it('includes UniFFI inner error reasons when formatting embedded host failures', () => {
  const err = Object.assign(new Error('EmbeddedDriverError.Configuration'), {
    inner: { reason: 'environment variable DO_NOT_TRACK is not in the embedded safe allowlist' },
  })
  expect(formatCuaHostError(err)).toBe(
    'EmbeddedDriverError.Configuration: environment variable DO_NOT_TRACK is not in the embedded safe allowlist',
  )
})
