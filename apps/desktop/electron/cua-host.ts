import { randomBytes, timingSafeEqual } from 'node:crypto'
import { accessSync, constants, statSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import { createLockedUseHost, type LockedUseHost } from './locked-use-host.js'

export type EmbeddedCuaMcpConfig = {
  command: string
  args: string[]
  env: Record<string, string>
}

export type EmbeddedCuaConnectionSnapshot = {
  socketPath: string
  pid: number
  generation: string
  driverVersion: string
  contractVersion: string
  mcpProtocolVersion: string
  mcp: EmbeddedCuaMcpConfig
}

export type EmbeddedCuaPermissionsSnapshot = {
  supported: boolean
  granted: boolean
  accessibility: boolean
  screenRecording: boolean
}

export type EmbeddedCuaDiagnosticsSnapshot = {
  lifecyclePhase: string
  exitCode: number | null
  stderrTail: string
  stderrTruncated: boolean
}

export type EmbeddedCuaHostSnapshot = {
  bundledBinary: string | null
  state: 'stopped' | 'starting' | 'running' | 'failed'
  connection: EmbeddedCuaConnectionSnapshot | null
  permissions: EmbeddedCuaPermissionsSnapshot
  diagnostics: EmbeddedCuaDiagnosticsSnapshot | null
  lastError: string | null
}

type RawEmbeddedConnection = {
  socketPath: string
  pid: number
  generation: string
  driverVersion: string
  contractVersion: string
  mcpProtocolVersion: string
  mcp: {
    command: string
    args: string[]
    environment: Array<{ name: string; value: string }>
  }
}

type RawEmbeddedDiagnostics = {
  lifecyclePhase: string
  exitCode?: number
  stderrTail: string
  stderrTruncated: boolean
}

type RawEmbeddedExit = {
  generation: string
  code?: number
  success: boolean
}

type RawEmbeddedHost = {
  start(): Promise<RawEmbeddedConnection>
  restart(): Promise<RawEmbeddedConnection>
  stop(): Promise<void>
  connection(): RawEmbeddedConnection | undefined
  lastDiagnostics(): RawEmbeddedDiagnostics | undefined
  waitForExit(generation: string): Promise<RawEmbeddedExit>
  uniffiDestroy?: () => void
}

type RawMacOsPermissions = {
  accessibility: boolean
  screenRecording: boolean
}

export type CuaSdkBridge = {
  createHost(binaryPath: string, hostBundleId: string): RawEmbeddedHost
  currentMacOsPermissionStatus(): RawMacOsPermissions
  requestMacOSPermissions(): RawMacOsPermissions
  hasRequiredMacOSPermissions(status: RawMacOsPermissions): boolean
  openMacOSScreenRecordingSettings(): Promise<void>
}

export function formatCuaHostError(error: unknown): string {
  if (error instanceof Error) {
    const inner = (error as { inner?: unknown }).inner
    if (inner && typeof inner === 'object') {
      const reason =
        'reason' in inner && typeof inner.reason === 'string' && inner.reason.trim()
          ? inner.reason.trim()
          : 'message' in inner && typeof inner.message === 'string' && inner.message.trim()
            ? inner.message.trim()
            : null
      if (reason && !error.message.includes(reason)) {
        return `${error.message}: ${reason}`
      }
    }
    return error.message
  }
  return String(error)
}

export async function loadDefaultCuaSdkBridge(): Promise<CuaSdkBridge> {
  const [sdk, electronSdk] = await Promise.all([
    import('@trycua/cua-driver'),
    import('@trycua/cua-driver/electron'),
  ])
  return {
    createHost(binaryPath, hostBundleId) {
      return sdk.EmbeddedCuaDriverHost.withOptions(
        sdk.EmbeddedDriverHostOptions.new({
          binaryPath,
          hostBundleId,
          captureStderr: true,
          inheritStderr: false,
          noOverlay: false,
          approveCapabilityManifest: false,
          dangerouslyBypassApprovals: false,
          environment: [],
        }),
      )
    },
    currentMacOsPermissionStatus: () => sdk.currentMacOsPermissionStatus(),
    requestMacOSPermissions: () => electronSdk.requestMacOSPermissions(),
    hasRequiredMacOSPermissions: (status) => electronSdk.hasRequiredMacOSPermissions(status),
    openMacOSScreenRecordingSettings: () => electronSdk.openMacOSScreenRecordingSettings(),
  }
}

function isExecutableFile(path: string, platform: NodeJS.Platform): boolean {
  try {
    accessSync(path, platform === 'win32' ? constants.F_OK : constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function serializeConnection(connection: RawEmbeddedConnection): EmbeddedCuaConnectionSnapshot {
  const env: Record<string, string> = {}
  for (const item of connection.mcp.environment) {
    if (item.name) env[item.name] = item.value
  }
  return {
    socketPath: connection.socketPath,
    pid: connection.pid,
    generation: connection.generation,
    driverVersion: connection.driverVersion,
    contractVersion: connection.contractVersion,
    mcpProtocolVersion: connection.mcpProtocolVersion,
    mcp: {
      command: connection.mcp.command,
      args: [...connection.mcp.args],
      env,
    },
  }
}

function serializeDiagnostics(
  diagnostics: RawEmbeddedDiagnostics | undefined,
): EmbeddedCuaDiagnosticsSnapshot | null {
  if (!diagnostics) return null
  return {
    lifecyclePhase: diagnostics.lifecyclePhase,
    exitCode: diagnostics.exitCode ?? null,
    stderrTail: diagnostics.stderrTail,
    stderrTruncated: diagnostics.stderrTruncated,
  }
}

function authorized(request: IncomingMessage, token: string): boolean {
  const header = request.headers.authorization
  if (!header || !header.startsWith('Bearer ')) return false
  const received = Buffer.from(header.slice('Bearer '.length))
  const expected = Buffer.from(token)
  return received.length === expected.length && timingSafeEqual(received, expected)
}

function writeJson(response: ServerResponse, status: number, payload: unknown) {
  const body = JSON.stringify(payload)
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  response.end(body)
}

export type CuaHostController = {
  binaryPath(): string | null
  status(): Promise<EmbeddedCuaHostSnapshot>
  start(): Promise<EmbeddedCuaHostSnapshot>
  restart(): Promise<EmbeddedCuaHostSnapshot>
  stop(): Promise<EmbeddedCuaHostSnapshot>
  requestPermissions(): Promise<EmbeddedCuaHostSnapshot>
  env(): Record<string, string>
  dispose(): Promise<void>
}

export type CreateCuaHostOptions = {
  bundleDirectory: string
  hostBundleId: string
  stateFilePath?: string
  platform?: NodeJS.Platform
  loadSdk?: () => Promise<CuaSdkBridge>
  checkBinary?: (path: string) => boolean
  /** Serves /locked-use/* on the control server. Omit it where locked use is unavailable. */
  lockedUse?: LockedUseHost
}

export function createCuaHostController(options: CreateCuaHostOptions): CuaHostController {
  const platform = options.platform ?? process.platform
  const binaryName = platform === 'win32' ? 'cua-driver.exe' : 'cua-driver'
  const candidateBinary = join(options.bundleDirectory, binaryName)
  const checkBinary = options.checkBinary ?? ((path) => isExecutableFile(path, platform))
  const loadSdk = options.loadSdk ?? loadDefaultCuaSdkBridge

  let sdkPromise: Promise<CuaSdkBridge> | undefined
  let host: RawEmbeddedHost | undefined
  let activeConnection: EmbeddedCuaConnectionSnapshot | null = null
  let state: EmbeddedCuaHostSnapshot['state'] = 'stopped'
  let lastError: string | null = null
  let lastDiagnostics: EmbeddedCuaDiagnosticsSnapshot | null = null
  let pendingStart: Promise<EmbeddedCuaHostSnapshot> | undefined
  let opGeneration = 0
  let disposed = false

  const token = randomBytes(32).toString('hex')
  let server: Server | undefined
  let serverUrl: string | undefined

  const resolveBinary = () => (checkBinary(candidateBinary) ? candidateBinary : null)

  const getSdk = () => {
    if (!sdkPromise) {
      sdkPromise = loadSdk().catch((error) => {
        sdkPromise = undefined
        throw error
      })
    }
    return sdkPromise
  }

  const readPermissions = async (): Promise<EmbeddedCuaPermissionsSnapshot> => {
    if (platform !== 'darwin') {
      return {
        supported: false,
        granted: true,
        accessibility: true,
        screenRecording: true,
      }
    }
    try {
      const sdk = await getSdk()
      const raw = sdk.currentMacOsPermissionStatus()
      return {
        supported: true,
        granted: sdk.hasRequiredMacOSPermissions(raw),
        accessibility: raw.accessibility,
        screenRecording: raw.screenRecording,
      }
    } catch (error) {
      lastError = formatCuaHostError(error)
      return {
        supported: true,
        granted: false,
        accessibility: false,
        screenRecording: false,
      }
    }
  }

  const snapshot = async (): Promise<EmbeddedCuaHostSnapshot> => ({
    bundledBinary: resolveBinary(),
    state,
    connection: activeConnection,
    permissions: await readPermissions(),
    diagnostics: lastDiagnostics,
    lastError,
  })

  const watchExit = (instance: RawEmbeddedHost, generation: string) => {
    void instance
      .waitForExit(generation)
      .then((exit) => {
        if (disposed || activeConnection?.generation !== generation) return
        activeConnection = null
        lastDiagnostics = serializeDiagnostics(instance.lastDiagnostics())
        if (exit.success) {
          state = 'stopped'
        } else {
          state = 'failed'
          lastError = `Bundled Cua Driver exited unexpectedly${exit.code !== undefined ? ` (code ${exit.code})` : ''}.`
        }
      })
      .catch(() => {
        /* Host disposed or replaced before exit notification settled. */
      })
  }

  const ensureHost = async (binary: string): Promise<RawEmbeddedHost> => {
    if (host) return host
    const sdk = await getSdk()
    host = sdk.createHost(binary, options.hostBundleId)
    return host
  }

  const startInternal = async (
    forceRestart: boolean,
    generation: number,
  ): Promise<EmbeddedCuaHostSnapshot> => {
    if (disposed || generation !== opGeneration) {
      throw new Error('Cua Driver start was cancelled.')
    }
    const binary = resolveBinary()
    if (!binary) {
      state = 'failed'
      lastError = 'Bundled Cua Driver executable was not found in this Dovo Studio installation.'
      throw new Error(lastError)
    }
    const permissions = await readPermissions()
    if (disposed || generation !== opGeneration) {
      throw new Error('Cua Driver start was cancelled.')
    }
    if (permissions.supported && !permissions.granted) {
      state = 'stopped'
      const missing = [
        ...(!permissions.accessibility ? ['Accessibility'] : []),
        ...(!permissions.screenRecording ? ['Screen Recording'] : []),
      ].join(' and ')
      lastError = `Grant ${missing || 'macOS'} permission to Dovo Studio before starting Cua Driver.`
      throw new Error(lastError)
    }
    state = 'starting'
    lastError = null
    try {
      const instance = await ensureHost(binary)
      if (disposed || generation !== opGeneration) {
        throw new Error('Cua Driver start was cancelled.')
      }
      const connection = forceRestart ? await instance.restart() : await instance.start()
      if (disposed || generation !== opGeneration) {
        await instance.stop().catch(() => undefined)
        throw new Error('Cua Driver start was cancelled.')
      }
      activeConnection = serializeConnection(connection)
      lastDiagnostics = serializeDiagnostics(instance.lastDiagnostics())
      state = 'running'
      watchExit(instance, activeConnection.generation)
      return await snapshot()
    } catch (error) {
      if (!disposed && generation === opGeneration) {
        activeConnection = null
        state = 'failed'
        lastDiagnostics = serializeDiagnostics(host?.lastDiagnostics())
        const detail = formatCuaHostError(error)
        const stderr = lastDiagnostics?.stderrTail?.trim()
        lastError = stderr ? `${detail}\n${stderr}` : detail
        throw new Error(lastError)
      }
      throw error
    }
  }

  const start = (): Promise<EmbeddedCuaHostSnapshot> => {
    if (activeConnection && state === 'running') return snapshot()
    if (pendingStart) return pendingStart
    const generation = ++opGeneration
    const run = startInternal(false, generation).finally(() => {
      if (pendingStart === run) pendingStart = undefined
    })
    pendingStart = run
    return run
  }

  const restart = (): Promise<EmbeddedCuaHostSnapshot> => {
    const generation = ++opGeneration
    const run = startInternal(Boolean(host), generation).finally(() => {
      if (pendingStart === run) pendingStart = undefined
    })
    pendingStart = run
    return run
  }

  const stop = async (): Promise<EmbeddedCuaHostSnapshot> => {
    opGeneration++
    pendingStart = undefined
    if (host) {
      try {
        await host.stop()
      } catch (error) {
        lastError = formatCuaHostError(error)
      }
      lastDiagnostics = serializeDiagnostics(host.lastDiagnostics())
    }
    activeConnection = null
    state = 'stopped'
    return snapshot()
  }

  const requestPermissions = async (): Promise<EmbeddedCuaHostSnapshot> => {
    if (platform !== 'darwin') return snapshot()
    const sdk = await getSdk()
    const before = sdk.hasRequiredMacOSPermissions(sdk.currentMacOsPermissionStatus())
    const updated = sdk.requestMacOSPermissions()
    const granted = sdk.hasRequiredMacOSPermissions(updated)
    if (!granted && !updated.screenRecording) {
      await sdk.openMacOSScreenRecordingSettings()
    }
    if (granted && activeConnection && state === 'running' && !before) {
      return restart()
    }
    if (granted && state !== 'running' && resolveBinary()) {
      try {
        return await start()
      } catch {
        // Return the fresh status with diagnostics if autostart fails.
      }
    }
    return snapshot()
  }

  const writeStateFile = async (url: string) => {
    if (!options.stateFilePath) return
    const directory = dirname(options.stateFilePath)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const temp = `${options.stateFilePath}.${process.pid}.tmp`
    await writeFile(
      temp,
      JSON.stringify({
        url,
        token,
        pid: process.pid,
        binaryPath: resolveBinary(),
      }),
      { mode: 0o600 },
    )
    await rename(temp, options.stateFilePath)
  }

  const startControlServer = () => {
    const http = createServer((request, response) => {
      if (!authorized(request, token)) {
        writeJson(response, 401, { error: 'Unauthorized' })
        return
      }
      const method = request.method ?? 'GET'
      const path = (request.url ?? '/').split('?')[0] ?? '/'
      const handle = async () => {
        if (options.lockedUse && path.startsWith('/locked-use/')) {
          const result = await options.lockedUse.handle(method, path, request)
          if (result) return result
        }
        request.resume()
        if (method === 'GET' && path === '/status') return snapshot()
        if (method === 'POST' && path === '/start') return start()
        if (method === 'POST' && path === '/stop') return stop()
        if (method === 'POST' && path === '/restart') return restart()
        if (method === 'POST' && path === '/permissions') return requestPermissions()
        writeJson(response, 404, { error: 'Not found' })
        return undefined
      }
      void handle()
        .then((result) => {
          if (result !== undefined) writeJson(response, 200, result)
        })
        .catch((error) => {
          writeJson(response, 409, { error: formatCuaHostError(error) })
        })
    })
    http.on('error', (error) => {
      console.error('Cua host control server failed:', error)
    })
    http.listen(0, '127.0.0.1', () => {
      const address = http.address()
      if (!address || typeof address === 'string') return
      serverUrl = `http://127.0.0.1:${address.port}`
      void writeStateFile(serverUrl).catch((error) => {
        console.error('Could not write Cua host discovery file:', error)
      })
    })
    http.unref()
    server = http
  }

  startControlServer()

  return {
    binaryPath: resolveBinary,
    status: snapshot,
    start,
    restart,
    stop,
    requestPermissions,
    env: () => {
      const result: Record<string, string> = {}
      const binary = resolveBinary()
      if (binary) result.DOVO_CUA_BINARY = binary
      if (serverUrl) {
        result.DOVO_CUA_HOST_URL = serverUrl
        result.DOVO_CUA_HOST_TOKEN = token
      }
      if (options.stateFilePath) result.DOVO_CUA_HOST_FILE = options.stateFilePath
      return result
    },
    dispose: async () => {
      if (disposed) return
      disposed = true
      // Lock the Mac first, so stopping the driver never leaves an unattended desktop open.
      await options.lockedUse?.dispose()
      await stop()
      if (host) {
        try {
          host.uniffiDestroy?.()
        } catch {
          /* Ignore teardown errors during app exit. */
        }
        host = undefined
      }
      if (server) {
        const closing = server
        server = undefined
        closing.closeAllConnections?.()
        await new Promise<void>((resolveClose) => closing.close(() => resolveClose()))
      }
      if (options.stateFilePath) {
        await rm(options.stateFilePath, { force: true }).catch(() => undefined)
      }
    },
  }
}

export function registerCuaHost(
  bundleDirectory: string,
  hostBundleId: string,
  stateFilePath?: string,
  lockedUseDirectory?: string,
) {
  return createCuaHostController({
    bundleDirectory,
    hostBundleId,
    stateFilePath,
    lockedUse:
      process.platform === 'darwin' && lockedUseDirectory
        ? createLockedUseHost({ directory: lockedUseDirectory })
        : undefined,
  })
}
