import type { BotRecorder } from './bot-recorder.js'
import type { EgressProxy } from '../policy/egress-proxy.js'
import { runChecked, runCli } from '../sandbox/container-cli.js'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import {
  botDesktopAppIds,
  botDesktopAppNames,
  type Bot,
  type BotDesktopApp,
  type BotDesktopApps,
} from '@dovo/protocol'
import { HttpError, errorMessage } from '../errors.js'
import { processEnvironment } from '../process.js'
import { proxyServer } from '../mcp-apps/proxy-server.js'
import {
  botDesktopName,
  desktopGauges,
  desktopVolume,
  pruneDesktopImages,
  removeBotDesktop,
  selectedDesktopPackages,
  startBotDesktop,
  type BotDesktopOwner,
} from './bot-desktop.js'
import { CUA_SERVER_NAME } from './cua.js'
import { openDesktopDriver, type DesktopDriver } from './remote-desktop.js'

const keepAliveMs = 10 * 60_000
type Desktop = {
  owner: BotDesktopOwner
  instance: Awaited<ReturnType<typeof startBotDesktop>>
  installed: BotDesktopApp[]
  extra: string[]
  agent?: {
    token: string
    client?: Promise<Client>
    signal: AbortSignal
    progress: (text: string) => void
  }
  lastFrame?: string
  viewer?: boolean
  humanControl?: boolean
  needsObservation?: boolean
  pending?: Promise<unknown>
  timer?: NodeJS.Timeout
  deadline?: number
  remaining?: number
  warmPaused?: boolean
}

function desiredApps(settings: BotDesktopApps, installed: BotDesktopApp[]) {
  return botDesktopAppIds.filter(
    (id) => settings[id] === 'always' || (settings[id] === 'on-demand' && installed.includes(id)),
  )
}

function installTool(apps: BotDesktopApp[]) {
  return {
    name: 'install_app',
    description:
      'Install approved presets together for this Bot session. Preview apps with preview=true and wait for confirmation before restarting. Save work first. This restarts the desktop and closes open windows. ' +
      apps.map((id) => id + ' = ' + botDesktopAppNames[id]).join(', ') +
      (apps.includes('center')
        ? '. Use center to install App Center or apply saved selections after choosing Ubuntu apps in dovo-app-center.'
        : ''),
    inputSchema: {
      type: 'object' as const,
      properties: {
        app: { type: 'string', enum: apps },
        apps: {
          type: 'array',
          items: { type: 'string', enum: apps },
          minItems: 1,
          maxItems: apps.length,
          uniqueItems: true,
        },
        preview: { type: 'boolean' },
      },
      oneOf: [{ required: ['app'] }, { required: ['apps'] }],
      additionalProperties: false,
    },
  }
}

async function connectAgent(id: string) {
  const client = new Client({ name: 'dovo-bot-computer', version: '1' })
  const transport = new StdioClientTransport({
    command: 'docker',
    args: ['exec', '-i', id, 'cua-driver', 'mcp', '--foreground'],
    env: Object.fromEntries(
      Object.entries(processEnvironment()).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    ),
  })
  try {
    await client.connect(transport, { timeout: 15_000 })
    return client
  } catch (error) {
    await transport.close()
    throw error
  }
}

/** A turn and a paired viewer can share a live display, but only one can operate it. */
export class BotDesktops {
  recorder?: BotRecorder
  egressProxy?: EgressProxy
  async standby(owner: BotDesktopOwner, paused: boolean) {
    const name = botDesktopName(owner)
    const computer = this.computers.get(name)
    if (
      !computer ||
      computer.viewer ||
      computer.agent ||
      computer.humanControl ||
      this.maintenance.has(name)
    )
      throw new HttpError(409, 'Start an idle Bot desktop first')
    if (!!computer.warmPaused === paused) return
    this.maintenance.add(name)
    this.pause(computer)
    try {
      await runChecked(runCli, 'docker', [paused ? 'pause' : 'unpause', computer.instance.id], {
        timeout: 10000,
      })
      computer.warmPaused = paused
    } finally {
      this.maintenance.delete(name)
      if (!computer.warmPaused) this.idle(name, computer)
    }
  }
  private computers = new Map<string, Desktop>()
  private starting = new Map<string, AbortController>()
  private disposed = false

  private maintenance = new Set<string>()
  private logs = new Map<string, string[]>()
  constructor(
    private settings: (botId: string) => BotDesktopApps | undefined,
    private resolution: (id: string) => Bot['desktopResolution'] = () => undefined,
    private rememberImage?: (id: string, image: string) => Set<string>,
  ) {}
  private pause(computer: Desktop) {
    clearTimeout(computer.timer)
    if (computer.deadline !== undefined)
      computer.remaining = Math.max(0, computer.deadline - Date.now())
    computer.deadline = undefined
  }
  async details(owner: BotDesktopOwner) {
    const containerName = botDesktopName(owner)
    const c = this.computers.get(containerName)
    const gauges = c
      ? await desktopGauges(c.instance.id, c.instance.image)
      : { pidCount: 0, memoryMb: 0, diskMb: null, imageBuiltAt: null }
    return {
      running: !!c,
      containerName,
      status: this.starting.has(containerName)
        ? 'building'
        : c?.humanControl
          ? 'controlled'
          : c
            ? 'running'
            : 'stopped',
      resolution: c?.instance.resolution ?? this.resolution(owner.botId) ?? '1920x1080',
      idleRemainingMs: c?.deadline ? Math.max(0, c.deadline - Date.now()) : (c?.remaining ?? null),
      idleDeadlineAt: c?.deadline ? new Date(c.deadline).toISOString() : null,
      viewerConnected: !!c?.viewer,
      ...gauges,
      imageTag: c?.instance.image ?? null,
      selectedApps: c?.extra ?? [],
      logs: this.logs.get(containerName),
    }
  }
  runningId(owner: BotDesktopOwner) {
    const c = this.computers.get(botDesktopName(owner))
    if (!c) throw new HttpError(409, 'Please start the Bot computer first.')
    return c.instance.id
  }
  requireIdle(owner: BotDesktopOwner) {
    const name = botDesktopName(owner)
    if (this.maintenance.has(name) || this.starting.has(name) || this.computers.get(name)?.agent)
      throw new HttpError(409, 'Bot computer is busy.')
  }
  async remove(owner: BotDesktopOwner, keepData: boolean) {
    const name = botDesktopName(owner)
    await this.stop(name)
    await removeBotDesktop(owner, keepData)
  }
  async manage(
    owner: BotDesktopOwner,
    action:
      | 'start'
      | 'stop'
      | 'restart'
      | 'reset-chrome'
      | 'extend-idle'
      | 'refresh-image'
      | 'apply'
      | 'clear',
    disconnect: () => Promise<void>,
    options: { extraMinutes?: number; resolution?: Bot['desktopResolution']; packages?: string[] },
  ) {
    const name = botDesktopName(owner)
    const settings = this.settings(owner.botId)
    if (!settings || this.disposed) throw new HttpError(403, 'Bot computer disabled.')
    const current = this.computers.get(name)
    this.requireIdle(owner)
    if (action === 'extend-idle') {
      if (!current) throw new HttpError(409, 'Please start the Bot computer first.')
      this.pause(current)
      current.remaining = Math.min(
        24 * 60 * 60000,
        (current.remaining ?? keepAliveMs) + (options.extraMinutes ?? 10) * 60000,
      )
      this.idle(name, current)
      return []
    }
    this.maintenance.add(name)
    const logs: string[] = []
    this.logs.set(name, logs)
    const progress = (line: string) => {
      logs.push(line.slice(-1000))
      if (logs.length > 200) logs.shift()
    }
    try {
      const apps = desiredApps(settings, current?.installed ?? [])
      if (action === 'apply' || action === 'clear') {
        if (!settings.center) throw new HttpError(403, 'Enable App Center first.')
        if (!apps.includes('center'))
          apps.splice(0, apps.length, ...desiredApps(settings, [...apps, 'center']))
        if (action === 'clear' || options.packages)
          await selectedDesktopPackages(
            owner,
            AbortSignal.timeout(1200000),
            progress,
            action === 'clear' ? [] : options.packages,
          )
        if (action === 'clear' && !current) return logs
      }
      if (action === 'start' && current && !options.resolution) return logs
      await disconnect()
      if (action === 'stop' || action === 'reset-chrome') {
        await this.stop(name)
        if (action === 'reset-chrome') await desktopVolume(owner, action)
        return logs
      }
      const desktop = await this.start(
        owner,
        apps,
        AbortSignal.timeout(1500000),
        progress,
        current,
        true,
        options.resolution,
        action === 'refresh-image',
      )
      desktop.remaining = keepAliveMs
      this.idle(name, desktop)
      return logs
    } finally {
      this.maintenance.delete(name)
      this.logs.delete(name)
    }
  }

  private idle(name: string, computer: Desktop) {
    if (computer.agent || computer.viewer || this.computers.get(name) !== computer) return
    clearTimeout(computer.timer)
    const delay = computer.remaining ?? keepAliveMs
    computer.deadline = Date.now() + delay
    computer.timer = setTimeout(() => {
      void this.stop(name).catch((error) => console.error('Bot desktop cleanup failed', error))
    }, delay).unref()
  }

  private async start(
    owner: BotDesktopOwner,
    installed: BotDesktopApp[],
    signal: AbortSignal,
    progress: (text: string) => void,
    current?: Desktop,
    force = false,
    resolution = this.resolution(owner.botId),
    refresh = false,
  ) {
    const name = botDesktopName(owner)
    if (current?.viewer) throw new HttpError(409, 'Disconnect the viewer before changing Bot apps.')
    clearTimeout(current?.timer)
    const controller = new AbortController()
    this.starting.set(name, controller)
    const active = AbortSignal.any([signal, controller.signal])
    const permitted = () => {
      const settings = this.settings(owner.botId)
      return (
        settings &&
        !this.disposed &&
        !active.aborted &&
        isDeepStrictEqual(desiredApps(settings, installed), installed)
      )
    }
    try {
      const extra = installed.includes('center')
        ? await selectedDesktopPackages(owner, active, progress)
        : []
      if (!permitted()) throw new HttpError(409, 'Bot computer settings changed. Retry.')
      if (
        !force &&
        current &&
        this.computers.get(name) === current &&
        isDeepStrictEqual(current.installed, installed) &&
        isDeepStrictEqual(current.extra, extra)
      )
        return current
      const beforeStart = async () => {
        if (!permitted()) throw new HttpError(409, 'Bot computer settings changed. Retry.')
        if (!current) return
        if (current.agent) {
          const client = current.agent.client
          current.agent.client = undefined
          await client?.then(
            (c) => c.close(),
            () => {},
          )
        }
        await current.instance.close()
      }
      const proxyBinding = this.egressProxy
        ? await this.egressProxy.prepareContainerProxy({ scopeKind: 'bot', scopeId: owner.botId })
        : undefined
      const launch = (packages: string[]) =>
        startBotDesktop(
          owner,
          active,
          progress,
          installed,
          beforeStart,
          packages,
          resolution,
          refresh,
          proxyBinding,
        )
      // On a cold start, keep App Center reachable so the owner can undo a broken selection.
      let failedSelection: string | undefined
      const instance = await launch(extra).catch(async (error: unknown) => {
        if (current || !extra.length || !permitted()) {
          proxyBinding?.close()
          throw error
        }
        failedSelection = errorMessage(error)
        return launch([]).catch((fallbackError: unknown) => {
          proxyBinding?.close()
          throw fallbackError
        })
      })
      if (!permitted()) {
        await instance.close()
        proxyBinding?.close()
        throw new HttpError(409, 'Bot computer startup cancelled.')
      }
      const desktop = current ?? { owner, instance, installed, extra }
      if (this.rememberImage) {
        const keep = this.rememberImage(owner.botId, instance.image)
        if (instance.built)
          void pruneDesktopImages(keep).catch(() =>
            progress('Could not prune older desktop images.'),
          )
      }
      desktop.instance = instance
      desktop.installed = installed
      desktop.extra = failedSelection === undefined ? extra : []
      this.computers.set(name, desktop)
      void instance.exited.then(() => {
        if (this.computers.get(name)?.instance === instance) {
          this.computers.delete(name)
          proxyBinding?.close()
        }
      })
      if (failedSelection !== undefined) {
        this.idle(name, desktop)
        throw new HttpError(
          409,
          'Could not start with the selected apps. Open Bot computer and change the selection in App Center, then retry. ' +
            failedSelection,
        )
      }
      return desktop
    } finally {
      this.starting.delete(name)
      if (current) this.idle(name, current)
    }
  }

  async acquire(
    owner: BotDesktopOwner,
    url: string,
    signal: AbortSignal,
    progress: (text: string) => void,
  ) {
    if (this.disposed) throw new HttpError(409, 'Runtime shutting down.')
    signal.throwIfAborted()
    const settings = this.settings(owner.botId)
    if (!settings) throw new HttpError(403, 'Bot computer disabled.')
    const name = botDesktopName(owner)
    const desktop = this.computers.get(name)
    if (desktop?.agent || this.starting.has(name) || this.maintenance.has(name))
      throw new HttpError(409, 'Another turn is using this Bot computer. Finish that turn first.')
    if (desktop?.warmPaused) await this.standby(owner, false)
    if (desktop?.humanControl && !desktop.viewer)
      throw new HttpError(
        409,
        'Manual control is paused. Open Bot computer and return control before continuing.',
      )
    const apps = desiredApps(settings, desktop?.installed ?? [])
    const computer =
      desktop &&
      isDeepStrictEqual(apps, desktop.installed) &&
      (!apps.includes('center') || desktop.viewer)
        ? desktop
        : await this.start(owner, apps, signal, progress, desktop)
    this.pause(computer)
    computer.remaining = keepAliveMs
    const token = randomUUID()
    computer.agent = { token, signal, progress }
    return {
      name,
      server: proxyServer(CUA_SERVER_NAME, url, token),
      close: async () => {
        if (computer.agent?.token !== token) return
        this.starting.get(name)?.abort()
        const client = computer.agent.client
        computer.agent = undefined
        try {
          await client?.then(
            (c) => c.close(),
            () => {},
          )
        } finally {
          this.idle(name, computer)
        }
      },
    }
  }

  async rpc(token: string, method: string, params: unknown) {
    const computer = [...this.computers.values()].find((item) => item.agent?.token === token)
    if (!computer?.agent) throw new HttpError(401, 'Bot computer turn has ended.')
    const settings = this.settings(computer.owner.botId)
    if (!settings) throw new HttpError(403, 'Bot computer disabled.')
    if (method === 'resources/list') return { resources: [] }
    if (method === 'resources/templates/list') return { resourceTemplates: [] }
    if (method === 'prompts/list') return { prompts: [] }
    if (method !== 'tools/list' && method !== 'tools/call')
      throw new HttpError(400, 'Unsupported Bot computer operation.')
    if (method === 'tools/call' && (computer.viewer || computer.humanControl || computer.pending))
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text:
              computer.viewer || computer.humanControl
                ? 'A person is using this Bot computer. Wait for them to give control back, then observe again.'
                : 'A desktop operation is still in progress. Observe again before continuing.',
          },
        ],
      }
    const agent = computer.agent
    const client = () => (agent.client ??= connectAgent(computer.instance.id))
    const allowed = botDesktopAppIds.filter(
      (id) => settings[id] === 'on-demand' || (id === 'center' && settings[id] === 'always'),
    )
    if (method === 'tools/list') {
      const result = await (await client()).listTools()
      return allowed.length ? { ...result, tools: [...result.tools, installTool(allowed)] } : result
    }
    const call = CallToolRequestSchema.safeParse({ method, params })
    if (!call.success) throw new HttpError(400, 'Invalid Bot computer tool call.')
    const install = async () => {
      const args = call.data.params.arguments
      const requested: unknown[] = Array.isArray(args?.apps) ? args.apps : [args?.app]
      const ids = allowed.filter((candidate) => requested.includes(candidate))
      if (
        !args ||
        !ids.length ||
        ids.length !== requested.length ||
        ('apps' in args && ('app' in args || !Array.isArray(args.apps))) ||
        ('preview' in args && typeof args.preview !== 'boolean') ||
        Object.keys(args).some((key) => !['app', 'apps', 'preview'].includes(key))
      )
        throw new HttpError(403, 'This app is not enabled for on-demand installation.')
      const labels = ids.map((id) => botDesktopAppNames[id]).join(', ')
      const restart = ids.some((id) => id === 'center' || !computer.installed.includes(id))
      if (args.preview)
        return {
          content: [
            {
              type: 'text',
              text: `Bot ${computer.owner.botId} · this session · ${labels}. ${restart ? 'One desktop restart will close open windows. Save work before applying.' : 'Already installed.'} Cancel by skipping installation.`,
            },
          ],
        }
      if (restart) {
        const apps = desiredApps(settings, [...computer.installed, ...ids])
        await this.start(computer.owner, apps, agent.signal, agent.progress, computer)
      }
      return {
        content: [
          {
            type: 'text',
            text: labels + ' installed. Observe the desktop again before acting.',
          },
        ],
      }
    }
    if (
      computer.needsObservation &&
      !(
        (call.data.params.name === 'apps' &&
          Object.keys(call.data.params.arguments ?? {}).every((key) => key === 'select')) ||
        (call.data.params.name === 'computer' &&
          !Object.keys(call.data.params.arguments ?? {}).length)
      )
    )
      return {
        isError: true,
        content: [{ type: 'text', text: 'Observe the Bot desktop again after manual control.' }],
      }
    const pending =
      call.data.params.name === 'install_app'
        ? install().catch((error: unknown) => ({
            isError: true,
            content: [{ type: 'text', text: errorMessage(error) }],
          }))
        : client().then((c) => c.callTool(call.data.params))
    computer.pending = pending
    try {
      const result = await pending
      if (
        this.recorder &&
        !computer.viewer &&
        !computer.humanControl &&
        !('isError' in result && result.isError)
      ) {
        const frame =
          result.content instanceof Array
            ? result.content.find((part) => part?.type === 'image' && typeof part.data === 'string')
            : undefined
        this.recorder.record(
          computer.owner.botId,
          'cua_click',
          frame && typeof frame.mimeType === 'string'
            ? { data: frame.data, mimeType: frame.mimeType }
            : undefined,
        )
      }
      if (
        computer.needsObservation &&
        !('isError' in result && result.isError) &&
        call.data.params.name === 'computer' &&
        Array.isArray(result.content) &&
        result.content.some(
          (part: unknown) =>
            !!part &&
            typeof part === 'object' &&
            'type' in part &&
            part.type === 'image' &&
            'data' in part &&
            typeof part.data === 'string' &&
            part.data.length > 0,
        )
      )
        computer.needsObservation = false
      return result
    } finally {
      computer.pending = undefined
    }
  }

  status(owner: BotDesktopOwner) {
    const computer = this.computers.get(botDesktopName(owner))
    return {
      warmPaused: computer?.warmPaused ?? false,
      controller: computer?.humanControl
        ? 'Human control'
        : computer?.viewer
          ? 'View only'
          : computer?.agent
            ? 'Bot'
            : 'Idle',
      lastFrame: computer?.lastFrame,
      unavailable: !computer
        ? 'Please start the Bot computer first.'
        : computer.viewer
          ? 'Another viewer is connected.'
          : undefined,
    }
  }
  requestHumanControl(owner: BotDesktopOwner) {
    const computer = this.computers.get(botDesktopName(owner))
    if (!computer || computer.warmPaused)
      throw new HttpError(409, 'Start the Bot computer before requesting control')
    computer.humanControl = true
    computer.needsObservation = true
    this.recorder?.takeover(owner.botId, true)
  }
  async takeOver(owner: BotDesktopOwner): Promise<DesktopDriver> {
    if (!this.settings(owner.botId)) throw new HttpError(403, 'Bot computer disabled.')
    const name = botDesktopName(owner)
    if (this.starting.has(name) || this.maintenance.has(name))
      throw new HttpError(409, 'The Bot computer is starting. Retry when it is ready.')
    const computer = this.computers.get(name)
    if (!computer) throw new HttpError(409, 'Please start the Bot computer first.')
    if (computer.viewer) throw new HttpError(409, 'Someone is already viewing this Bot computer.')
    if (computer.warmPaused) await this.standby(owner, false)
    const recorder = this.recorder
    this.pause(computer)
    computer.viewer = true
    const release = () => {
      computer.viewer = false
      this.idle(name, computer)
    }
    try {
      // Block new calls before draining any actions already sent to Cua.
      await computer.pending?.catch(() => {})
      const driver = await openDesktopDriver({
        command: 'docker',
        args: [
          'exec',
          '-i',
          computer.instance.id,
          'cua-driver',
          'mcp',
          '--socket',
          '/home/bot/.cache/cua-driver/cua-driver.sock',
        ],
      })
      return {
        ...driver,
        async call(name, args) {
          const result = await driver.call(name, args)
          if (!result.isError && result.content.some((part) => part.type === 'image'))
            computer.lastFrame = new Date().toISOString()
          return result
        },
        setHumanControl(enabled: boolean) {
          computer.humanControl = enabled
          recorder?.takeover(owner.botId, enabled)
          if (enabled) computer.needsObservation = true
        },
        close: () => driver.close().finally(release),
      }
    } catch (error) {
      release()
      throw error
    }
  }

  async stop(name: string) {
    this.starting.get(name)?.abort()
    const computer = this.computers.get(name)
    if (!computer) return
    this.computers.delete(name)
    clearTimeout(computer.timer)
    await computer.instance.close()
  }

  async dispose() {
    this.disposed = true
    for (const controller of this.starting.values()) controller.abort()
    await Promise.all([...this.computers.keys()].map((name) => this.stop(name)))
  }
}
