import {
  decode,
  decodeResult,
  cuaChannelSchema,
  cuaExtensionSchema,
  cuaHealthReportSchema,
  cuaUpdateInfoSchema,
  mcpServerSchema,
  mutableArray,
  mutableStruct,
  type Agent,
  type CommandSettings,
  type CuaCheck,
  type CuaAction,
} from '@dovo/protocol'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, constants } from 'node:fs'
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { Schema } from 'effect'
import { exec, processEnvironment, ProcessError } from '../process.js'
import { HttpError } from '../errors.js'
import { importSkill } from '../agents/configuration/resources.js'

export const CUA_SERVER_NAME = 'dovo_cua'
export const BUNDLED_CUA_SKILL_VERSION = '0.87.0'
export const CUA_PERCEPTION_VERSION = '0.2.1'
export const CUA_PERCEPTION_TAG = `cua-perception-v${CUA_PERCEPTION_VERSION}`
const CUA_PERCEPTION_DEFAULT_DOWNLOAD_BASE_URL = `https://github.com/trycua/cua/releases/download/${CUA_PERCEPTION_TAG}`
const CUA_NO_TELEMETRY_ENV = {
  DO_NOT_TRACK: '1',
  CUA_TELEMETRY: '0',
} as const

function cuaEnv(extra?: Record<string, string>): Record<string, string> {
  return {
    ...processEnvironment(),
    ...(extra ?? {}),
    ...CUA_NO_TELEMETRY_ENV,
  }
}

export function cuaPerceptionTarget(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): 'aarch64-apple-darwin' | 'x86_64-unknown-linux-gnu' | 'x86_64-pc-windows-msvc' | null {
  if (platform === 'darwin' && arch === 'arm64') return 'aarch64-apple-darwin'
  if (platform === 'linux' && arch === 'x64') return 'x86_64-unknown-linux-gnu'
  if (platform === 'win32' && arch === 'x64') return 'x86_64-pc-windows-msvc'
  return null
}

const cuaPerceptionCatalogSchema = mutableStruct({
  payload: mutableStruct({
    extension_id: Schema.String,
    version: Schema.String,
    target: Schema.String,
    archive: Schema.String,
    archive_sha256: Schema.String,
  }),
  signature_algorithm: Schema.String,
  signature: Schema.String,
})
export const cuaInstructions = `This computer has opted in to desktop computer use through the dovo_cua MCP server. Use Cua Driver as the only desktop computer-use integration for this turn, following its official skill below or its bundled get_guide({topic}) / skill://cua-driver/* MCP resources. Do not load or use the OpenAI/ChatGPT bundled computer-use skill, @oai/sky, or another desktop control bridge. When the tool list exposes packed tools (apps, computer), select one app with apps and batch known actions in computer; on the full tool list (embedded/socket hosts), inspect narrowly with list_apps, list_windows, and targeted get_window_state({pid, window_id, query}) or since:"latest" diffs, prefer accessibility element_token targets, invoke_menu, hotkey, and background delivery, batch predictable sequences with run_steps({steps, observe:{}}), use run_script when a flow needs loops, branches, or retries, and confirm outcomes at checkpoints with verify_state or a fresh snapshot. Use parse_visual_regions when the Perception extension is installed. Unsupported background actions must not silently fall back to foreground input. Do not blindly replay an action after a timeout. The desktop and app state are shared with the user and other agents. Use existing task browser CDP and simulator tools for those surfaces. Do not target the Dovo application UI. Reuse one explicit session label and call end_session when finished.
On screen_locked, stop desktop actions. Never ask for OS passwords in chat. Ask the user to approve the unlock request on an enrolled paired device for device-signed recovery, or unlock in Remote Desktop or locally. Wait via studio_diagnostics wait_for_desktop_ready and take a fresh observation before continuing. On macOS, use locked_input: true only for type_text or press_key targeting a sole on-screen window when the user explicitly requested locked typing. Never bypass broker approval.`

const manifestMcpSchema = mutableStruct({
  mcp: Schema.optional(
    mutableStruct({
      args: Schema.optional(mutableArray(Schema.String)),
    }),
  ),
})
const embeddedHostDiscoverySchema = mutableStruct({
  url: Schema.String,
  token: Schema.String,
  pid: Schema.optional(Schema.Number),
  binaryPath: Schema.optional(Schema.NullOr(Schema.String)),
})
const embeddedHostSnapshotSchema = mutableStruct({
  bundledBinary: Schema.NullOr(Schema.String),
  state: Schema.Literals(['stopped', 'starting', 'running', 'failed']),
  connection: Schema.NullOr(
    mutableStruct({
      socketPath: Schema.String,
      pid: Schema.Number,
      generation: Schema.String,
      driverVersion: Schema.String,
      contractVersion: Schema.String,
      mcpProtocolVersion: Schema.String,
      mcp: mutableStruct({
        command: Schema.String,
        args: mutableArray(Schema.String),
        env: Schema.Record(Schema.String, Schema.String),
      }),
    }),
  ),
  permissions: mutableStruct({
    supported: Schema.Boolean,
    granted: Schema.Boolean,
    accessibility: Schema.Boolean,
    screenRecording: Schema.Boolean,
  }),
  lastError: Schema.NullOr(Schema.String),
})
type EmbeddedHostSnapshot = Schema.Schema.Type<typeof embeddedHostSnapshotSchema>
const discoveredMcpArgs = new Map<string, string[]>()

function isLoopbackControlUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1' && Boolean(parsed.port)
  } catch {
    return false
  }
}

async function isExecutableFile(candidate: string, platform = process.platform): Promise<boolean> {
  try {
    await access(candidate, platform === 'win32' ? constants.F_OK : constants.X_OK)
    return (await stat(candidate)).isFile()
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      ['ENOENT', 'ENOTDIR', 'EACCES'].includes(String(error.code))
    )
      return false
    throw error
  }
}

async function readEmbeddedHostDiscovery(): Promise<{
  url: string
  token: string
  binaryPath: string | null
} | null> {
  const envUrl = process.env.DOVO_CUA_HOST_URL?.trim()
  const envToken = process.env.DOVO_CUA_HOST_TOKEN?.trim()
  if (envUrl && envToken && isLoopbackControlUrl(envUrl)) {
    return {
      url: envUrl,
      token: envToken,
      binaryPath: process.env.DOVO_CUA_BINARY?.trim() || null,
    }
  }
  const hostFile =
    process.env.DOVO_CUA_HOST_FILE?.trim() ||
    (process.env.DOVO_DATABASE_PATH && process.env.DOVO_DATABASE_PATH !== ':memory:'
      ? join(dirname(resolve(process.env.DOVO_DATABASE_PATH)), 'cua-host.json')
      : '')
  if (!hostFile) return null
  try {
    const raw = JSON.parse(await readFile(hostFile, 'utf8'))
    const decoded = decodeResult(embeddedHostDiscoverySchema, raw)
    if (!decoded.success || !isLoopbackControlUrl(decoded.data.url)) return null
    return {
      url: decoded.data.url,
      token: decoded.data.token,
      binaryPath: decoded.data.binaryPath ?? null,
    }
  } catch {
    return null
  }
}

async function requestEmbeddedCuaHost(
  method: 'GET' | 'POST',
  endpointPath: '/status' | '/start' | '/stop' | '/restart' | '/permissions',
  { allowUnavailable = false } = {},
): Promise<EmbeddedHostSnapshot | null> {
  const endpoint = await readEmbeddedHostDiscovery()
  if (!endpoint) return null
  let response: Response
  try {
    response = await fetch(`${endpoint.url}${endpointPath}`, {
      method,
      headers: { Authorization: `Bearer ${endpoint.token}` },
      signal: AbortSignal.timeout(20000),
    })
  } catch (error) {
    if (allowUnavailable) return null
    throw new Error(
      `Desktop Cua Driver host is unavailable: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const text = await response.text()
  let parsed: unknown = null
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    parsed = null
  }
  if (!response.ok) {
    const message =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string'
        ? parsed.error
        : `Desktop Cua Driver host failed (${response.status}).`
    if (allowUnavailable) return null
    throw new HttpError(response.status === 409 ? 409 : 502, message)
  }
  const decoded = decodeResult(embeddedHostSnapshotSchema, parsed)
  if (!decoded.success) {
    if (allowUnavailable) return null
    throw new Error('Desktop Cua Driver host returned an invalid status payload.')
  }
  return decoded.data
}

function toProtocolEmbeddedHost(snapshot: EmbeddedHostSnapshot | null) {
  if (!snapshot) return null
  return {
    state: snapshot.state,
    pid: snapshot.connection?.pid ?? null,
    generation: snapshot.connection?.generation ?? null,
    socketPath: snapshot.connection?.socketPath ?? null,
    permissionsSupported: snapshot.permissions.supported,
    permissionsGranted: snapshot.permissions.granted,
    accessibility: snapshot.permissions.accessibility,
    screenRecording: snapshot.permissions.screenRecording,
    lastError: snapshot.lastError,
  }
}

/** Locate the official `cua-driver` skill pack bundled with `@dovo/runtime`. */
export async function bundledCuaSkillPath(): Promise<string | null> {
  const candidates = [
    fileURLToPath(new URL('../cua-skill/SKILL.md', import.meta.url)),
    fileURLToPath(new URL('../../cua-skill/SKILL.md', import.meta.url)),
  ]
  for (const candidate of candidates) {
    try {
      if ((await stat(candidate)).isFile()) return candidate
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        ['ENOENT', 'ENOTDIR', 'EACCES'].includes(String(error.code))
      )
        continue
      throw error
    }
  }
  return null
}

/** Resolve Dovo's bundled `cua-driver` binary across packaged Desktop, server archives, and env overrides. */
export async function bundledCuaBinary(
  options: {
    platform?: NodeJS.Platform
    envBinary?: string | undefined
    execPath?: string
    entrypoint?: string | undefined
    discoveryBinary?: string | null
  } = {},
): Promise<string | null> {
  const platform = options.platform ?? process.platform
  const name = platform === 'win32' ? 'cua-driver.exe' : 'cua-driver'
  const envBinary =
    options.envBinary !== undefined ? options.envBinary : process.env.DOVO_CUA_BINARY
  const execPath = options.execPath ?? process.execPath
  const entrypoint = options.entrypoint !== undefined ? options.entrypoint : process.argv[1]
  const discoveryBinary =
    options.discoveryBinary !== undefined
      ? options.discoveryBinary
      : (await readEmbeddedHostDiscovery())?.binaryPath
  const candidates = [
    envBinary?.trim(),
    discoveryBinary?.trim(),
    // Packaged dovo-server archive: <root>/libexec/node -> <root>/libexec/cua/<name>
    join(dirname(execPath), 'cua', name),
    // Packaged Desktop runtime: <resources>/runtime/bin/node -> <resources>/cua/<name>
    resolve(dirname(execPath), '..', '..', 'cua', name),
    // Entrypoint-relative fallback across self-updates.
    ...(entrypoint ? [resolve(dirname(entrypoint), '..', '..', 'cua', name)] : []),
  ].filter((candidate): candidate is string => Boolean(candidate))
  for (const candidate of candidates) {
    const resolved = resolve(candidate)
    if (await isExecutableFile(resolved, platform)) return resolved
  }
  return null
}

export async function resolveCuaMcpLaunch(
  command: string,
  privateDesktop = false,
): Promise<{
  command: string
  args: string[]
  env: Record<string, string>
  embedded: boolean
} | null> {
  if (!command && !privateDesktop) {
    const embedded = await requestEmbeddedCuaHost('POST', '/start', { allowUnavailable: true })
    if (embedded?.connection) {
      return {
        command: embedded.connection.mcp.command,
        args: embedded.connection.mcp.args,
        env: { ...embedded.connection.mcp.env, ...CUA_NO_TELEMETRY_ENV },
        embedded: true,
      }
    }
  }
  const path = await detectCua(command)
  if (!path) return null
  const cachedArgs = discoveredMcpArgs.get(path)
  return {
    command: path,
    args: cachedArgs && cachedArgs.length > 0 ? cachedArgs : ['mcp'],
    env: { ...CUA_NO_TELEMETRY_ENV },
    embedded: false,
  }
}

export async function cuaAgentServer(settings: CommandSettings, permission: Agent['permission']) {
  return (await resolveCuaAgentServer(settings, permission))?.server
}

type CuaProxyConfig = { url: string; token: string; env: Record<string, string> }
export async function resolveCuaAgentServer(
  settings: CommandSettings,
  permission: Agent['permission'],
  config?: CuaProxyConfig | Promise<CuaProxyConfig>,
) {
  if (!settings.cuaEnabled || permission === 'read-only') return undefined
  const proxy = await config
  const launch = await resolveCuaMcpLaunch(settings.cua, Boolean(proxy?.env.DISPLAY))
  if (!launch)
    throw new Error(
      'Computer use is enabled, but Cua Driver was not found. Configure its path in this computer’s Computer use settings, or disable computer use.',
    )
  const moduleUrl = new URL(
    import.meta.url.endsWith('.ts') ? './cua-mcp-proxy.ts' : './cua-mcp-proxy.js',
    import.meta.url,
  )
  const driverCommand = launch.embedded
    ? ((await readEmbeddedHostDiscovery())?.binaryPath ?? launch.command)
    : launch.command
  const server = decode(mcpServerSchema, {
    name: CUA_SERVER_NAME,
    enabled: true,
    transport: 'stdio',
    command: proxy ? process.execPath : launch.command,
    args: proxy
      ? [
          '--input-type=module',
          '-e',
          `import {runCuaMcpProxy} from ${JSON.stringify(moduleUrl.href)}; await runCuaMcpProxy()`,
        ]
      : launch.args,
    envValues: proxy
      ? {
          ELECTRON_RUN_AS_NODE: '1',
          DOVO_CUA_PROXY: JSON.stringify({
            ...proxy,
            command: launch.command,
            args: launch.args,
            env: { ...launch.env, ...proxy.env },
            skillCommand: driverCommand,
          }),
        }
      : launch.env,
  })
  return { server, driverCommand }
}

export async function detectCua(command: string) {
  if (!command) {
    const bundled = await bundledCuaBinary()
    if (bundled) return bundled
  }
  const explicit = isAbsolute(command) || command.includes('/') || command.includes('\\')
  const name = command || 'cua-driver'
  const directories = explicit
    ? ['']
    : [
        ...(process.env.PATH ?? '').split(delimiter).filter(Boolean),
        ...(!command
          ? process.platform === 'win32'
            ? process.env.LOCALAPPDATA
              ? [join(process.env.LOCALAPPDATA, 'Programs', 'Cua', 'cua-driver', 'bin')]
              : []
            : [join(homedir(), '.local', 'bin')]
          : []),
      ]
  const extensions = process.platform === 'win32' && !/\.[^\\/]+$/.test(name) ? ['', '.exe'] : ['']
  for (const directory of directories) {
    for (const extension of extensions) {
      const candidate = explicit ? resolve(name) : resolve(directory, name + extension)
      if (await isExecutableFile(candidate)) return candidate
    }
  }
  return null
}

function parseJsonField<T, I>(raw: string | null, schema: Schema.Codec<T, I>): T | null {
  if (!raw) return null
  try {
    const decoded = decodeResult(schema, JSON.parse(raw))
    return decoded.success ? decoded.data : null
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
}

export async function checkCua(command: string): Promise<CuaCheck> {
  const [path, bundledPath] = await Promise.all([detectCua(command), bundledCuaBinary()])
  const bundled = Boolean(bundledPath && path && resolve(path) === resolve(bundledPath))
  const embeddedSnapshot =
    !command || bundled
      ? await requestEmbeddedCuaHost('GET', '/status', { allowUnavailable: true })
      : null
  const embeddedHost = toProtocolEmbeddedHost(embeddedSnapshot)
  const result: CuaCheck = {
    computerUse: null,
    path,
    available: false,
    bundled,
    version: null,
    daemon: null,
    permissions: null,
    platform: process.platform,
    embeddedHost,
    skills: null,
    healthReport: null,
    updateInfo: null,
    channel: null,
    extensions: null,
    cursorThemes: null,
    mcpArgs: null,
    detail: command
      ? 'The configured Cua Driver executable was not found or is not executable.'
      : 'Cua Driver was not found on this runtime. Install it or enter its full executable path.',
  }
  if (!path) return result
  const env = cuaEnv(embeddedSnapshot?.connection?.mcp.env)
  const run = async (args: string[], maxBuffer = 64 * 1024) => {
    const output = await exec(path, args, {
      timeout: 5000,
      maxBuffer,
      env,
      windowsHide: true,
    })
    return stripVTControlCharacters(output.stdout || output.stderr)
      .trim()
      .slice(0, maxBuffer)
  }
  try {
    result.version = (await run(['--version'])).slice(0, 4000)
    if (!/\bcua[-_ ]driver\b/i.test(result.version)) {
      result.detail =
        'The configured executable did not identify itself as Cua Driver. Check its path.'
      return result
    }
    result.available = true
    result.detail = 'Executable responds. Desktop control has not been tested.'
  } catch (error) {
    result.detail = `Cua Driver could not run: ${String(error)}`
    return result
  }
  const report = async (args: string[]) => {
    try {
      return (await run(args)).slice(0, 4000)
    } catch (error) {
      return `Check failed: ${String(error)}`
    }
  }
  const optionalJson = async (args: string[], maxBuffer = 128 * 1024) => {
    try {
      return await run(args, maxBuffer)
    } catch {
      return null
    }
  }
  const [
    daemon,
    permissions,
    skills,
    healthRaw,
    updateRaw,
    channelRaw,
    extensionsRaw,
    themesRaw,
    manifestRaw,
  ] = await Promise.all([
    report(['status']),
    process.platform === 'darwin' ? report(['permissions', 'status']) : Promise.resolve(null),
    report(['skills', 'status']),
    optionalJson(['call', 'health_report']),
    optionalJson(['check-update', '--json']),
    optionalJson(['channel', 'status', '--json']),
    optionalJson(['extension', 'list', '--json']),
    optionalJson(['cursor-theme', 'list', '--json']),
    optionalJson(['manifest'], 256 * 1024),
  ])
  const healthReport = parseJsonField(healthRaw, cuaHealthReportSchema)
  const updateInfo = parseJsonField(updateRaw, cuaUpdateInfoSchema)
  const channel = parseJsonField(channelRaw, cuaChannelSchema)
  const extensions = parseJsonField(extensionsRaw, mutableArray(cuaExtensionSchema))
  const cursorThemes = parseJsonField(themesRaw, mutableArray(Schema.String))
  const manifest = parseJsonField(manifestRaw, manifestMcpSchema)
  const mcpArgs =
    manifest?.mcp?.args &&
    manifest.mcp.args.length > 0 &&
    manifest.mcp.args.every((arg) => arg.length > 0 && !/[\0\r\n]/.test(arg))
      ? manifest.mcp.args
      : null
  if (mcpArgs) discoveredMcpArgs.set(path, mcpArgs)
  const detail = healthReport
    ? healthReport.overall === 'ok'
      ? `Health report passed (${healthReport.checks.filter((check) => check.status === 'pass').length} checks ok).`
      : `Health report ${healthReport.overall}: ${
          healthReport.checks
            .filter((check) => check.status === 'fail')
            .map((check) => check.message)
            .join('; ') || 'see diagnostics'
        }.`
    : embeddedHost?.state === 'running'
      ? `Bundled Cua Driver daemon is running (PID ${embeddedHost.pid ?? 'unknown'}).`
      : embeddedHost?.lastError
        ? embeddedHost.lastError
        : result.detail
  const resolvedPermissions = embeddedHost?.permissionsSupported
    ? `Accessibility: ${embeddedHost.accessibility ? 'granted' : 'missing'} · Screen Recording: ${embeddedHost.screenRecording ? 'granted' : 'missing'}`
    : permissions
  const resolvedDaemon =
    embeddedHost?.state === 'running'
      ? `Embedded host running (PID ${embeddedHost.pid ?? 'unknown'}, socket ${embeddedHost.socketPath ?? 'managed'})`
      : daemon
  const bundledSkill = bundled ? await bundledCuaSkillPath() : null
  const resolvedSkills = bundledSkill
    ? [`Bundled Dovo skill pack: ${dirname(bundledSkill)} (v${BUNDLED_CUA_SKILL_VERSION})`, skills]
        .filter(Boolean)
        .join('\n')
    : skills
  return {
    ...result,
    detail,
    daemon: resolvedDaemon,
    permissions: resolvedPermissions,
    skills: resolvedSkills,
    healthReport,
    updateInfo,
    channel,
    extensions,
    cursorThemes,
    mcpArgs,
  }
}

const actionArguments: Record<
  Exclude<
    CuaAction,
    | `locked-use-${string}`
    | 'start'
    | 'extension-install-perception'
    | 'extension-remove-perception'
  >,
  string[]
> = {
  stop: ['stop'],
  permissions: ['permissions', 'grant'],
  health: ['call', 'health_report'],
  doctor: ['doctor'],
  'test-desktop': ['call', 'list_apps'],
  sessions: ['sessions'],
  'check-update': ['check-update', '--no-cache', '--json'],
  update: ['update', '--apply'],
  'channel-stable': ['channel', 'set', 'stable', '--json'],
  'channel-nightly': ['channel', 'set', 'nightly', '--json'],
  extensions: ['extension', 'list', '--json'],
  'autostart-enable': ['autostart', 'enable'],
  'autostart-disable': ['autostart', 'disable'],
  'skills-install': ['skills', 'install'],
  'skills-update': ['skills', 'update'],
}

async function downloadFileWithSha256(url: string, targetPath: string): Promise<string> {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(240000),
  })
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (${response.status}) for ${url}`)
  }
  const hash = createHash('sha256')
  const fileStream = createWriteStream(targetPath)
  const readable = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0])
  readable.on('data', (chunk: Buffer | Uint8Array) => {
    hash.update(chunk)
  })
  await pipeline(readable, fileStream)
  return hash.digest('hex')
}

/**
 * Best-effort daemon sync when Computer Use is toggled or when the runtime boots with
 * Computer Use already enabled. Never throws so saving settings or booting never fails.
 */
export async function syncCuaDaemonForSettings(
  settings: Pick<CommandSettings, 'cua' | 'cuaEnabled'>,
  previous?: Pick<CommandSettings, 'cua' | 'cuaEnabled'>,
): Promise<void> {
  try {
    const [path, bundledPath, discovery] = await Promise.all([
      detectCua(settings.cua),
      bundledCuaBinary(),
      readEmbeddedHostDiscovery(),
    ])
    const isBundled = Boolean(bundledPath && path && resolve(path) === resolve(bundledPath))
    const useEmbeddedHost = (!settings.cua || isBundled) && Boolean(discovery)

    if (settings.cuaEnabled) {
      if (useEmbeddedHost) {
        await requestEmbeddedCuaHost('POST', '/start', { allowUnavailable: true })
        return
      }
      if (!path) return
      const env = cuaEnv()
      try {
        const status = await exec(path, ['status'], {
          timeout: 3000,
          maxBuffer: 16 * 1024,
          env,
          windowsHide: true,
        })
        if (/\brunning\b/i.test(`${status.stdout}\n${status.stderr}`)) return
      } catch {
        // Not running or status check failed; attempt best-effort start below.
      }
      if (process.platform === 'linux') {
        if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return
        const child = spawn(path, ['serve'], {
          detached: true,
          stdio: 'ignore',
          env,
          windowsHide: true,
        })
        child.unref()
        return
      }
      if (process.platform === 'darwin') {
        await exec('/usr/bin/open', ['-n', '-g', '-a', 'CuaDriver', '--args', 'serve'], {
          timeout: 5000,
          maxBuffer: 16 * 1024,
          env,
          windowsHide: true,
        }).catch(() => {})
        return
      }
      await exec(path, ['autostart', 'kick'], {
        timeout: 5000,
        maxBuffer: 16 * 1024,
        env,
        windowsHide: true,
      }).catch(() => {})
      return
    }

    if (previous?.cuaEnabled && !settings.cuaEnabled && useEmbeddedHost) {
      const current = await requestEmbeddedCuaHost('GET', '/status', { allowUnavailable: true })
      if (current?.state === 'running' || current?.state === 'starting') {
        await requestEmbeddedCuaHost('POST', '/stop', { allowUnavailable: true })
      }
    }
  } catch {
    // Best-effort lifecycle sync: settings save and runtime boot must remain resilient.
  }
}

// Serialize desktop-wide setup changes, including requests from other paired clients.
let activeAction = false
export async function cuaAction(command: string, action: CuaAction) {
  if (
    action === 'locked-use-install' ||
    action === 'locked-use-uninstall' ||
    action === 'locked-use-status' ||
    action === 'locked-use-revoke'
  )
    throw new HttpError(409, 'Locked computer access requires the runtime provider.')
  if (activeAction)
    throw new HttpError(409, 'Another Cua setup action is running. Wait for it to finish.')
  activeAction = true
  try {
    const check = await checkCua(command)
    if (!check.available || !check.path) throw new HttpError(400, check.detail)
    const useEmbeddedHost =
      (!command || check.bundled) && Boolean(await readEmbeddedHostDiscovery())
    if (useEmbeddedHost && (action === 'start' || action === 'stop' || action === 'permissions')) {
      if (action === 'permissions' && process.platform !== 'darwin')
        throw new Error('Permission grants are managed by this command only on macOS.')
      const endpoint = action === 'start' ? '/start' : action === 'stop' ? '/stop' : '/permissions'
      const hostResult = await requestEmbeddedCuaHost('POST', endpoint)
      const fresh = await checkCua(command)
      const output =
        action === 'start'
          ? hostResult?.connection
            ? `Started bundled Cua Driver daemon (PID ${hostResult.connection.pid}, generation ${hostResult.connection.generation}).`
            : 'Requested bundled Cua Driver daemon start.'
          : action === 'stop'
            ? 'Stopped bundled Cua Driver daemon.'
            : hostResult?.permissions.granted
              ? 'macOS Accessibility and Screen Recording permissions are granted to Dovo Studio.'
              : 'Requested macOS permissions for Dovo Studio. Approve Accessibility and Screen Recording in System Settings, then start Cua Driver.'
      return { output, check: fresh }
    }
    if (action === 'permissions' && process.platform !== 'darwin')
      throw new Error('Permission grants are managed by this command only on macOS.')
    if (
      (action === 'autostart-enable' || action === 'autostart-disable') &&
      process.platform !== 'win32'
    )
      throw new Error('Logon autostart is managed by this command only on Windows.')
    const embeddedStatus = useEmbeddedHost
      ? await requestEmbeddedCuaHost('GET', '/status', { allowUnavailable: true })
      : null
    const env = cuaEnv(embeddedStatus?.connection?.mcp.env)
    if (action === 'extension-install-perception') {
      const target = cuaPerceptionTarget()
      if (!target) {
        throw new Error(
          `Cua Perception prebuilt releases are available for macOS arm64, Linux x64, and Windows x64 (this host is ${process.platform}/${process.arch}).`,
        )
      }
      const baseUrl = (
        process.env.DOVO_CUA_PERCEPTION_DOWNLOAD_BASE_URL?.trim() ||
        CUA_PERCEPTION_DEFAULT_DOWNLOAD_BASE_URL
      ).replace(/\/+$/, '')
      const catalogName = `cua-perception-${CUA_PERCEPTION_VERSION}-${target}.catalog.json`
      const expectedArchiveName = `cua-perception-${CUA_PERCEPTION_VERSION}-${target}.tar.gz`
      const stagingDir = await mkdtemp(join(tmpdir(), 'dovo-cua-perception-'))
      try {
        const catalogResponse = await fetch(`${baseUrl}/${catalogName}`, {
          redirect: 'follow',
          signal: AbortSignal.timeout(30000),
        })
        if (!catalogResponse.ok) {
          throw new Error(
            `Could not download Cua Perception catalog (${catalogResponse.status}). Check your internet connection and retry.`,
          )
        }
        const catalogText = await catalogResponse.text()
        const parsedCatalog = decodeResult(cuaPerceptionCatalogSchema, JSON.parse(catalogText))
        if (!parsedCatalog.success) {
          throw new Error('Downloaded Cua Perception catalog failed schema validation.')
        }
        const payload = parsedCatalog.data.payload
        if (
          payload.extension_id !== 'cua-perception' ||
          payload.target !== target ||
          payload.archive !== expectedArchiveName ||
          !/^[a-f0-9]{64}$/i.test(payload.archive_sha256)
        ) {
          throw new Error('Downloaded Cua Perception catalog metadata did not match this platform.')
        }
        const catalogPath = join(stagingDir, catalogName)
        const archivePath = join(stagingDir, expectedArchiveName)
        await writeFile(catalogPath, catalogText, 'utf8')
        const computedSha = await downloadFileWithSha256(
          `${baseUrl}/${expectedArchiveName}`,
          archivePath,
        )
        if (computedSha.toLowerCase() !== payload.archive_sha256.toLowerCase()) {
          throw new Error(
            `Cua Perception archive SHA-256 mismatch (expected ${payload.archive_sha256}, got ${computedSha}). Aborting install.`,
          )
        }
        const inspectResult = await exec(
          check.path,
          ['extension', 'inspect', 'cua-perception', '--catalog', catalogPath],
          { timeout: 60000, maxBuffer: 256 * 1024, env, windowsHide: true },
        )
        const installResult = await exec(
          check.path,
          ['extension', 'install', 'cua-perception', '--catalog', catalogPath],
          { timeout: 180000, maxBuffer: 256 * 1024, env, windowsHide: true },
        )
        if (useEmbeddedHost && embeddedStatus?.state === 'running') {
          await requestEmbeddedCuaHost('POST', '/restart', { allowUnavailable: true })
        }
        const output =
          stripVTControlCharacters(
            [inspectResult.stdout, inspectResult.stderr, installResult.stdout, installResult.stderr]
              .filter(Boolean)
              .join('\n'),
          )
            .trim()
            .slice(0, 16000) || `Installed Cua Perception ${CUA_PERCEPTION_VERSION}.`
        return { output, check: await checkCua(command) }
      } finally {
        await rm(stagingDir, { recursive: true, force: true })
      }
    }
    if (action === 'extension-remove-perception') {
      const removeResult = await exec(check.path, ['extension', 'remove', 'cua-perception'], {
        timeout: 60000,
        maxBuffer: 256 * 1024,
        env,
        windowsHide: true,
      })
      if (useEmbeddedHost && embeddedStatus?.state === 'running') {
        await requestEmbeddedCuaHost('POST', '/restart', { allowUnavailable: true })
      }
      const output =
        stripVTControlCharacters(
          [removeResult.stdout, removeResult.stderr].filter(Boolean).join('\n'),
        )
          .trim()
          .slice(0, 16000) || 'Removed Cua Perception.'
      return { output, check: await checkCua(command) }
    }
    if (action === 'start' && process.platform === 'linux') {
      if (!env.DISPLAY && !env.WAYLAND_DISPLAY)
        throw new Error(
          'Start cua-driver serve in a terminal inside the Linux desktop session and leave it open.',
        )
      const child = spawn(check.path, ['serve'], {
        detached: true,
        stdio: 'ignore',
        env,
        windowsHide: true,
      })
      child.unref()
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 600))
      const fresh = await checkCua(command)
      return {
        output: fresh.daemon || 'Started cua-driver serve in the current Linux desktop session.',
        check: fresh,
      }
    }
    const executable =
      action === 'start' && process.platform === 'darwin' ? '/usr/bin/open' : check.path
    const args =
      action === 'start'
        ? process.platform === 'darwin'
          ? ['-n', '-g', '-a', 'CuaDriver', '--args', 'serve']
          : ['autostart', 'kick']
        : actionArguments[action]
    const result = await exec(executable, args, {
      timeout: action === 'update' ? 120000 : 60000,
      maxBuffer: 256 * 1024,
      env,
      windowsHide: true,
    })
    return {
      output:
        stripVTControlCharacters([result.stdout, result.stderr].filter(Boolean).join('\n'))
          .trim()
          .slice(0, 16000) || 'Command completed. Refresh status after any OS prompts or relaunch.',
      check: await checkCua(command),
    }
  } catch (error) {
    if (error instanceof ProcessError) {
      const detail = stripVTControlCharacters(String(error.stderr || error.stdout))
        .trim()
        .slice(0, 4000)
      const reason = error.signal
        ? `The driver command timed out or was interrupted (${error.signal}). ${detail}`
        : detail || error.message
      throw new Error(
        `Cua ${action} failed: ${reason}. Refresh status before retrying; the action may have partially completed.`,
      )
    }
    throw error
  } finally {
    activeAction = false
  }
}

const skillInstalls = new Map<string, Promise<void>>()
const skillCache = new Map<
  string,
  { mtimeMs: number; skill: Awaited<ReturnType<typeof importSkill>> }
>()

async function loadCachedSkill(skillPath: string) {
  const fileStat = await stat(skillPath)
  const cached = skillCache.get(skillPath)
  if (cached && cached.mtimeMs === fileStat.mtimeMs) return cached.skill
  const loaded = await importSkill({ path: skillPath })
  skillCache.set(skillPath, { mtimeMs: fileStat.mtimeMs, skill: loaded })
  while (skillCache.size > 16) {
    const oldest = skillCache.keys().next().value
    if (oldest === undefined) break
    skillCache.delete(oldest)
  }
  return loaded
}

async function resolveCuaSkill(command: string) {
  const bundledBinary = await bundledCuaBinary()
  const usesBundledBinary = Boolean(bundledBinary && resolve(command) === resolve(bundledBinary))
  const bundledSkill = usesBundledBinary ? await bundledCuaSkillPath() : null
  if (bundledSkill) {
    return loadCachedSkill(bundledSkill)
  }
  const load = async () => {
    const result = await exec(command, ['skills', 'path'], {
      timeout: 5000,
      maxBuffer: 8192,
      env: cuaEnv(),
      windowsHide: true,
    })
    const directory = stripVTControlCharacters(result.stdout).trim()
    if (!isAbsolute(directory) || /[\r\n\0]/.test(directory))
      throw new Error('The installed Cua skill path could not be resolved')
    return loadCachedSkill(join(directory, 'SKILL.md'))
  }
  try {
    return await load()
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    let install = skillInstalls.get(command)
    if (!install) {
      install = (async () => {
        // Another turn may have completed installation since our first read.
        try {
          await load()
          return
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
        }
        await exec(command, ['skills', 'install'], {
          timeout: 60000,
          maxBuffer: 64 * 1024,
          env: cuaEnv(),
          windowsHide: true,
        })
      })().finally(() => skillInstalls.delete(command))
      skillInstalls.set(command, install)
    }
    await install
    return load()
  }
}

/** Load the official skill for every harness, including isolated configurations. */
export async function cuaSkillInstructions(command: string) {
  try {
    const skill = await resolveCuaSkill(command)
    return `Official Cua Driver skill: ${JSON.stringify(skill.sourcePath)}. Resolve supporting files from its containing folder. This skill does not grant desktop permissions or approve actions.

## ${skill.name}
${skill.description}
${skill.content}`
  } catch (error) {
    return `Cua skill loading failed: ${String(error).slice(0, 1000)}. Use the dovo_cua MCP bundled skill resources when available; do not switch to another desktop control integration.`
  }
}

/** Lightweight skill pointer for base turn instructions; full guide loads lazily on first desktop use. */
export async function cuaSkillSummary(command: string) {
  try {
    const skill = await resolveCuaSkill(command)
    return `Official Cua Driver skill: ${JSON.stringify(skill.sourcePath)} (${skill.name}: ${skill.description}). Read this skill file or call dovo_cua get_guide({topic}) before your first desktop action; supporting files live in its containing folder. Full skill instructions also attach lazily on first desktop tool use. This skill does not grant desktop permissions or approve actions.`
  } catch (error) {
    return `Cua skill loading failed: ${String(error).slice(0, 1000)}. Use the dovo_cua MCP bundled skill resources when available; do not switch to another desktop control integration.`
  }
}
