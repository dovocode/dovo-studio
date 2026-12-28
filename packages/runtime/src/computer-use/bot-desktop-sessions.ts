import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import {
  botDesktopAppIds,
  botDesktopAppNames,
  type BotDesktopApp,
  type BotDesktopApps,
} from '@dovo/protocol'
import { HttpError, errorMessage } from '../errors.js'
import { processEnvironment } from '../process.js'
import { proxyServer } from '../mcp-apps/proxy-server.js'
import {
  botDesktopName,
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
  viewer?: boolean
  pending?: Promise<unknown>
  timer?: NodeJS.Timeout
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
      'Install an approved preset for this desktop session. Save work first. This restarts the desktop and closes open windows. ' +
      apps.map((id) => id + ' = ' + botDesktopAppNames[id]).join(', ') +
      (apps.includes('center')
        ? '. Use center to install App Center or apply saved selections after choosing Ubuntu apps in dovo-app-center.'
        : ''),
    inputSchema: {
      type: 'object' as const,
      properties: { app: { type: 'string', enum: apps } },
      required: ['app'],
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
  private computers = new Map<string, Desktop>()
  private starting = new Map<string, AbortController>()
  private disposed = false

  constructor(private settings: (botId: string) => BotDesktopApps | undefined) {}

  private idle(name: string, computer: Desktop) {
    if (computer.agent || computer.viewer || this.computers.get(name) !== computer) return
    clearTimeout(computer.timer)
    computer.timer = setTimeout(() => {
      void this.stop(name).catch((error) => console.error('Bot desktop cleanup failed', error))
    }, keepAliveMs).unref()
  }

  private async start(
    owner: BotDesktopOwner,
    installed: BotDesktopApp[],
    signal: AbortSignal,
    progress: (text: string) => void,
    current?: Desktop,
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
      const launch = (packages: string[]) =>
        startBotDesktop(owner, active, progress, installed, beforeStart, packages)
      // On a cold start, keep App Center reachable so the owner can undo a broken selection.
      let failedSelection: string | undefined
      const instance = await launch(extra).catch((error: unknown) => {
        if (current || !extra.length || !permitted()) throw error
        failedSelection = errorMessage(error)
        return launch([])
      })
      if (!permitted()) {
        await instance.close()
        throw new HttpError(409, 'Bot computer startup cancelled.')
      }
      const desktop = current ?? { owner, instance, installed, extra }
      desktop.instance = instance
      desktop.installed = installed
      desktop.extra = failedSelection === undefined ? extra : []
      this.computers.set(name, desktop)
      void instance.exited.then(() => {
        if (this.computers.get(name)?.instance === instance) this.computers.delete(name)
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
    if (desktop?.agent || this.starting.has(name))
      throw new HttpError(409, 'Another turn is using this Bot computer. Finish that turn first.')
    const apps = desiredApps(settings, desktop?.installed ?? [])
    const computer =
      desktop &&
      isDeepStrictEqual(apps, desktop.installed) &&
      (!apps.includes('center') || desktop.viewer)
        ? desktop
        : await this.start(owner, apps, signal, progress, desktop)
    clearTimeout(computer.timer)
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
    if (method === 'tools/call' && (computer.viewer || computer.pending))
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: computer.viewer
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
      const id = allowed.find((candidate) => candidate === args?.app)
      if (!id || !args || Object.keys(args).length !== 1)
        throw new HttpError(403, 'This app is not enabled for on-demand installation.')
      if (!computer.installed.includes(id) || id === 'center') {
        const apps = desiredApps(settings, [...computer.installed, id])
        await this.start(computer.owner, apps, agent.signal, agent.progress, computer)
      }
      return {
        content: [
          {
            type: 'text',
            text:
              botDesktopAppNames[id] + ' is installed. Observe the desktop again before acting.',
          },
        ],
      }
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
      return await pending
    } finally {
      computer.pending = undefined
    }
  }

  async takeOver(owner: BotDesktopOwner): Promise<DesktopDriver> {
    if (!this.settings(owner.botId)) throw new HttpError(403, 'Bot computer disabled.')
    const name = botDesktopName(owner)
    if (this.starting.has(name))
      throw new HttpError(409, 'The Bot computer is starting. Retry when it is ready.')
    const computer = this.computers.get(name)
    if (!computer)
      throw new HttpError(409, 'Send this Bot a writable message to start its computer first.')
    if (computer.viewer) throw new HttpError(409, 'Someone is already viewing this Bot computer.')
    clearTimeout(computer.timer)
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
      return { ...driver, close: () => driver.close().finally(release) }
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
