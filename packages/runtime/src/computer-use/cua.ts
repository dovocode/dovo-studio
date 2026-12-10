import {
  decode,
  decodeResult,
  cuaChannelSchema,
  cuaExtensionSchema,
  cuaHealthReportSchema,
  cuaHistoryStateSchema,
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
import { access, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { Schema } from 'effect'
import { exec, processEnvironment, ProcessError } from '../process.js'
import { HttpError } from '../errors.js'
import { importSkill } from '../agents/configuration/resources.js'

export const CUA_SERVER_NAME = 'dovo_cua'
export const cuaInstructions = `This computer has opted in to desktop computer use through the dovo_cua MCP server. Use Cua Driver as the only desktop computer-use integration for this turn, following its official skill below or its bundled get_guide / MCP skill resources. Do not load or use the OpenAI/ChatGPT bundled computer-use skill, @oai/sky, or another desktop control bridge. Inspect apps and windows with list_apps, list_windows, and get_window_state before acting; prefer accessibility element_token targets, invoke_menu, hotkey, and background delivery. Batch predictable sequences with run_steps and confirm outcomes with verify_state or a fresh snapshot. Use parse_visual_regions when the Perception extension is installed. Unsupported background actions must not silently fall back to foreground input. Do not blindly replay an action after a timeout. The desktop and app state are shared with the user and other agents. Use existing task browser CDP and simulator tools for those surfaces. Do not target the Dovo application UI. Reuse one explicit session label and call end_session when finished.`

const manifestMcpSchema = mutableStruct({
  mcp: Schema.optional(
    mutableStruct({
      args: Schema.optional(mutableArray(Schema.String)),
    }),
  ),
})
const discoveredMcpArgs = new Map<string, string[]>()

export async function cuaAgentServer(settings: CommandSettings, permission: Agent['permission']) {
  if (!settings.cuaEnabled || permission === 'read-only') return undefined
  const command = await detectCua(settings.cua)
  if (!command)
    throw new Error(
      'Computer use is enabled, but Cua Driver was not found. Configure its path in this computer’s Computer use settings, or disable computer use.',
    )
  const cachedArgs = discoveredMcpArgs.get(command)
  return decode(mcpServerSchema, {
    name: CUA_SERVER_NAME,
    enabled: true,
    transport: 'stdio',
    command,
    args: cachedArgs && cachedArgs.length > 0 ? cachedArgs : ['mcp'],
  })
}

export async function detectCua(command: string) {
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
      try {
        await access(candidate, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
        if ((await stat(candidate)).isFile()) return candidate
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            'code' in error &&
            ['ENOENT', 'ENOTDIR', 'EACCES'].includes(String(error.code))
          )
        )
          throw error
      }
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
  const path = await detectCua(command)
  const result: CuaCheck = {
    path,
    available: false,
    version: null,
    daemon: null,
    permissions: null,
    platform: process.platform,
    history: null,
    historyState: null,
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
  const run = async (args: string[], maxBuffer = 64 * 1024) => {
    const output = await exec(path, args, {
      timeout: 5000,
      maxBuffer,
      env: processEnvironment(),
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
    history,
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
    report(['history', 'status', '--json']),
    report(['skills', 'status']),
    optionalJson(['call', 'health_report']),
    optionalJson(['check-update', '--json']),
    optionalJson(['channel', 'status', '--json']),
    optionalJson(['extension', 'list', '--json']),
    optionalJson(['cursor-theme', 'list', '--json']),
    optionalJson(['manifest'], 256 * 1024),
  ])
  const historyState = parseJsonField(history, cuaHistoryStateSchema)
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
    : result.detail
  return {
    ...result,
    detail,
    daemon,
    permissions,
    history,
    historyState,
    skills,
    healthReport,
    updateInfo,
    channel,
    extensions,
    cursorThemes,
    mcpArgs,
  }
}

const actionArguments: Record<Exclude<CuaAction, 'start'>, string[]> = {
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
  'history-enable': ['history', 'enable'],
  'history-disable': ['history', 'disable'],
  'history-pause': ['history', 'pause'],
  'history-resume': ['history', 'resume'],
  'history-list': ['history', 'list', '20'],
  'history-delete': ['history', 'delete'],
}

// Serialize desktop-wide setup changes, including requests from other paired clients.
let activeAction = false
export async function cuaAction(command: string, action: CuaAction) {
  if (activeAction)
    throw new HttpError(409, 'Another Cua setup action is running. Wait for it to finish.')
  activeAction = true
  try {
    const check = await checkCua(command)
    if (!check.available || !check.path) throw new HttpError(400, check.detail)
    if (action === 'permissions' && process.platform !== 'darwin')
      throw new Error('Permission grants are managed by this command only on macOS.')
    if (
      (action === 'autostart-enable' || action === 'autostart-disable') &&
      process.platform !== 'win32'
    )
      throw new Error('Logon autostart is managed by this command only on Windows.')
    if (action === 'start' && process.platform === 'linux') {
      const env = processEnvironment()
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
      env: processEnvironment(),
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

/** Load the official skill for every harness, including isolated configurations. */
export async function cuaSkillInstructions(command: string) {
  try {
    const load = async () => {
      const result = await exec(command, ['skills', 'path'], {
        timeout: 5000,
        maxBuffer: 8192,
        env: processEnvironment(),
        windowsHide: true,
      })
      const directory = stripVTControlCharacters(result.stdout).trim()
      if (!isAbsolute(directory) || /[\r\n\0]/.test(directory))
        throw new Error('The installed Cua skill path could not be resolved')
      const skillPath = join(directory, 'SKILL.md')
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
    let skill: Awaited<ReturnType<typeof load>>
    try {
      skill = await load()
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
            env: processEnvironment(),
            windowsHide: true,
          })
        })().finally(() => skillInstalls.delete(command))
        skillInstalls.set(command, install)
      }
      await install
      skill = await load()
    }
    return `Official Cua Driver skill: ${JSON.stringify(skill.sourcePath)}. Resolve supporting files from its containing folder. This skill does not grant desktop permissions or approve actions.

## ${skill.name}
${skill.description}
${skill.content}`
  } catch (error) {
    return `Cua skill loading failed: ${String(error).slice(0, 1000)}. Use the dovo_cua MCP bundled skill resources when available; do not switch to another desktop control integration.`
  }
}
