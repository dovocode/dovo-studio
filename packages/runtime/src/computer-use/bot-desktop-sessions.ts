import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { HttpError } from '../errors.js'
import { processEnvironment } from '../process.js'
import { proxyServer } from '../mcp-apps/proxy-server.js'
import { botDesktopName, startBotDesktop, type BotDesktopOwner } from './bot-desktop.js'
import { CUA_SERVER_NAME } from './cua.js'
import { openDesktopDriver, type DesktopDriver } from './remote-desktop.js'

const keepAliveMs = 10 * 60_000
type Desktop = Awaited<ReturnType<typeof startBotDesktop>> & {
  agent?: { botId: string; token: string; client?: Promise<Client> }
  viewer?: boolean
  pending?: Promise<unknown>
  timer?: NodeJS.Timeout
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

  constructor(private enabled: (botId: string) => boolean) {}

  private idle(name: string, computer: Desktop) {
    if (computer.agent || computer.viewer || this.computers.get(name) !== computer) return
    clearTimeout(computer.timer)
    computer.timer = setTimeout(() => {
      void this.stop(name).catch((error) => console.error('Bot desktop cleanup failed', error))
    }, keepAliveMs).unref()
  }

  async acquire(
    owner: BotDesktopOwner,
    url: string,
    signal: AbortSignal,
    progress: (text: string) => void,
  ) {
    if (this.disposed) throw new HttpError(409, 'Runtime shutting down.')
    signal.throwIfAborted()
    if (!this.enabled(owner.botId)) throw new HttpError(403, 'Bot computer disabled.')
    const name = botDesktopName(owner)
    let desktop = this.computers.get(name)
    if (desktop?.agent || this.starting.has(name))
      throw new HttpError(409, 'Another turn is using this Bot computer. Finish that turn first.')
    if (!desktop) {
      const controller = new AbortController()
      this.starting.set(name, controller)
      try {
        const created = await startBotDesktop(
          owner,
          AbortSignal.any([signal, controller.signal]),
          progress,
        )
        if (this.disposed || signal.aborted || !this.enabled(owner.botId)) {
          await created.close()
          throw new HttpError(409, 'Bot computer startup cancelled.')
        }
        desktop = created
        this.computers.set(name, created)
        void created.exited.then(() => {
          if (this.computers.get(name) === created) this.computers.delete(name)
        })
      } finally {
        this.starting.delete(name)
      }
    }
    const computer = desktop
    clearTimeout(computer.timer)
    const token = randomUUID()
    computer.agent = { token, botId: owner.botId }
    return {
      name,
      server: proxyServer(CUA_SERVER_NAME, url, token),
      close: async () => {
        if (computer.agent?.token !== token) return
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
    if (!this.enabled(computer.agent.botId)) throw new HttpError(403, 'Bot computer disabled.')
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
    const client = () => (agent.client ??= connectAgent(computer.id))
    if (method === 'tools/list') return (await client()).listTools()
    const call = CallToolRequestSchema.safeParse({ method, params })
    if (!call.success) throw new HttpError(400, 'Invalid Bot computer tool call.')
    const pending = client().then((c) => c.callTool(call.data.params))
    computer.pending = pending
    try {
      return await pending
    } finally {
      computer.pending = undefined
    }
  }

  async takeOver(owner: BotDesktopOwner): Promise<DesktopDriver> {
    if (!this.enabled(owner.botId)) throw new HttpError(403, 'Bot computer disabled.')
    const name = botDesktopName(owner)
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
          computer.id,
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
    const computer = this.computers.get(name)
    if (!computer) return
    this.computers.delete(name)
    clearTimeout(computer.timer)
    await computer.close()
  }

  async dispose() {
    this.disposed = true
    for (const controller of this.starting.values()) controller.abort()
    await Promise.all([...this.computers.keys()].map((name) => this.stop(name)))
  }
}
