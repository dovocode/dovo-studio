import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { WebSocket } from 'ws'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import {
  decode,
  decodeRemoteDesktopFrame,
  responses,
  remoteDesktopResponseSchema,
  type RemoteDesktopInput,
  type RemoteDesktopRequest,
} from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import { botDesktopName } from '../../computer-use/bot-desktop.js'
import { setupBotRuntime } from '../../testing/bots.js'
import { deferred, waitForRuntime } from '../../testing/integration.js'

it.runIf(process.env.DOVO_TEST_BOT_DESKTOP === '1')(
  'hands Chrome to a paired viewer and back on the same live Ubuntu computer',
  async () => {
    const f = await setupBotRuntime()
    const { task } = await f.create()
    const s = f.runtime.services
    const botId = task.id
    const name = botDesktopName({ botId, runtimeId: s.runtimeId })
    const desktops = s.computerUseBroker.botDesktops
    const another = { runtimeId: s.runtimeId, botId: (await f.create()).task.id }
    const otherName = botDesktopName(another)
    const held = deferred<void>()
    f.runtime.run.mockImplementation(async (input) => {
      await held.promise
      input.onText('Done')
    })
    const id = randomUUID()
    const viewer = async (command: RemoteDesktopRequest) => {
      const response = await f.request('/api/remote-desktop', command)
      if (!response.ok) throw new Error(await response.text())
      return decode(remoteDesktopResponseSchema, await response.json())
    }
    const client = new Client({ name: 'dovo-test-bot', version: '1' })
    try {
      const toggle = await f.request('/api/bots/update', {
        id: botId,
        desktop: true,
        desktopApps: { geany: 'on-demand', center: 'always' },
        expectedRevision: s.store.taskSummary(botId).bot!.revision,
      })
      expect(toggle.status).toBe(200)
      await f.request('/api/tasks/message', {
        id: botId,
        messageId: randomUUID(),
        text: 'Check Chrome',
      })
      await waitForRuntime(
        () => expect(f.inputs.length || s.store.taskSummary(botId).error).toBeTruthy(),
        20 * 60_000,
      )
      expect(s.store.taskSummary(botId).error).toBeFalsy()
      const server = f.inputs[0].agent.resources!.mcpServers.find(
        (server) => server.name === 'dovo_cua',
      )!
      await client.connect(
        new StdioClientTransport({
          command: server.command,
          args: server.args,
          env: server.envValues,
        }),
      )
      expect((await client.listTools()).tools.map((t) => t.name)).toEqual(
        expect.arrayContaining(['apps', 'install_app']),
      )
      const install = () =>
        client.callTool({ name: 'install_app', arguments: { app: 'geany' } }, undefined, {
          timeout: 10 * 60_000,
        })
      const exec = (target: string, ...args: string[]) =>
        execFileSync('docker', ['exec', target, ...args], { encoding: 'utf8' }).trim()
      expect(exec(name, 'id', '-u')).toBe('10001')
      exec(
        name,
        'sh',
        '-ec',
        'for tool in rg fd jq git python3 sqlite3 pdftotext; do command -v "$tool"; done',
      )
      exec(name, 'test', '!', '-e', '/usr/bin/geany')
      exec(name, 'test', '-f', '/usr/local/share/applications/dovo-app-center.desktop')
      exec(
        name,
        'python3',
        '-c',
        `
import gi, runpy
gi.require_version('Gtk', '3.0')
from gi.repository import GLib, Gtk
def choose():
    window = next(w for w in Gtk.Window.list_toplevels() if w.get_title() == 'App Center')
    controls = window.get_child().get_children()
    search = next(c for c in controls if isinstance(c, Gtk.SearchEntry))
    search.set_text('galculator')
    search.emit('search-changed')
    view = next(c for c in controls if isinstance(c, Gtk.ScrolledWindow)).get_child()
    row = next(r for r in view.get_model() if r[2] == 'galculator')
    view.get_column(0).get_cells()[0].emit('toggled', str(row.path))
    window.destroy()
GLib.idle_add(choose)
GLib.timeout_add_seconds(8, Gtk.main_quit)
runpy.run_path('/usr/local/bin/dovo-app-center')
`,
      )
      expect(exec(name, 'dovo-app-center', '--selected')).toBe('galculator')
      exec(name, 'touch', '/home/bot/only-first')
      await expect(install()).resolves.toMatchObject({
        content: [{ text: expect.stringContaining('Geany is installed') }],
      })
      exec(name, 'test', '-x', '/usr/bin/geany')
      exec(name, 'test', '-x', '/usr/bin/galculator')
      exec(name, 'test', '-e', '/home/bot/only-first')
      expect(exec(name, 'id', '-u')).toBe('10001')
      const apps = () => client.callTool({ name: 'apps', arguments: {} })
      await waitForRuntime(
        async () => expect(JSON.stringify(await apps())).toMatch(/Google-chrome/i),
        30_000,
      )
      const start = { action: 'start-bot', botId, id } as const
      const result = await viewer(start)
      expect(result.session).toMatchObject({
        botId,
        control: false,
        capabilities: { platform: 'linux' },
      })
      expect(result.frame?.image).toContain('data:image/')
      expect(await apps()).toMatchObject({ isError: true })
      expect(await install()).toMatchObject({ isError: true })
      expect(
        (await f.request('/api/runtime/preferences/save', { enableRemoteDesktop: false })).status,
      ).toBe(200)
      expect(s.remoteDesktop.status()?.botId).toBe(botId)
      await expect(
        viewer({
          action: 'input',
          id,
          requestId: randomUUID(),
          frameId: result.frame!.id,
          input: { type: 'key', key: 'a' },
        }),
      ).rejects.toThrow('Enable control')
      expect(() => s.remoteDesktop.authorizeUnlock(id, 'other', () => {})).toThrow('cannot unlock')
      await viewer({ action: 'control', id, enabled: true })
      let frame = result.frame!
      async function send(input: RemoteDesktopInput) {
        const after = await viewer({
          action: 'input',
          id,
          requestId: randomUUID(),
          frameId: frame.id,
          input,
        })
        expect(after.frame).toBeDefined()
        frame = after.frame!
      }
      await send({ type: 'key', key: 'l', modifiers: ['ctrl'] })
      await send({ type: 'text', text: 'chrome://settings/' })
      await send({ type: 'key', key: 'enter' })
      await viewer({ action: 'stop', id })
      await waitForRuntime(async () =>
        expect(JSON.stringify(await apps())).toMatch(/Settings - Google Chrome/),
      )
      await client.close()
      held.resolve()
      await waitForRuntime(() => expect(s.store.taskSummary(botId).status).toBe('review'))
      const resumed = randomUUID()
      expect((await viewer({ ...start, id: resumed })).frame?.width).toBeGreaterThan(0)
      const ticket = await f.request('/api/remote-desktop/stream-ticket', { id: resumed })
      const auth = decode(responses.ticket, await ticket.json())
      const stream = new WebSocket(
        `ws://127.0.0.1:${f.runtime.port}/ws/remote-desktop/stream?ticket=${encodeURIComponent(auth.ticket)}`,
      )
      try {
        let firstFrame: ArrayBuffer | undefined
        stream.binaryType = 'arraybuffer'
        stream.on('message', (data, binary) => {
          if (binary && data instanceof ArrayBuffer) firstFrame ??= data
        })
        await waitForRuntime(() => expect(firstFrame).toBeDefined())
        expect(decodeRemoteDesktopFrame(new Uint8Array(firstFrame!)).mimeType).toBe('image/webp')
      } finally {
        stream.close()
      }
      await viewer({ action: 'stop', id: resumed })
      await desktops.stop(name)
      const otherToggle = await f.request('/api/bots/update', {
        id: another.botId,
        desktop: true,
        expectedRevision: s.store.taskSummary(another.botId).bot!.revision,
      })
      expect(otherToggle.ok).toBe(true)
      const acquire = (id: string) =>
        desktops.acquire(
          { botId: id, runtimeId: s.runtimeId },
          s.computerUseBroker.botDesktopUrl(),
          new AbortController().signal,
          () => {},
        )
      const restarted = await acquire(botId)
      const second = await acquire(another.botId)
      execFileSync('docker', ['exec', name, 'test', '-f', '/home/bot/only-first'])
      exec(name, 'test', '!', '-e', '/usr/bin/geany')
      exec(otherName, 'test', '!', '-e', '/usr/bin/geany')
      exec(name, 'test', '-x', '/usr/bin/galculator')
      exec(otherName, 'test', '!', '-e', '/usr/bin/galculator')
      execFileSync('docker', ['exec', otherName, 'test', '!', '-e', '/home/bot/only-first'])
      await second.close()
      await restarted.close()
      exec(
        name,
        'sh',
        '-ec',
        'echo \'["--help", "not-a-package", "geany;exit"]\' > .config/dovo-apps.json',
      )
      const removed = await acquire(botId)
      exec(name, 'test', '!', '-e', '/usr/bin/galculator')
      await removed.close()
    } finally {
      held.resolve()
      await client.close()
      await s.remoteDesktop.stop()
      await Promise.all([desktops.stop(name), desktops.stop(otherName)])
      execFileSync('docker', ['volume', 'rm', '-f', name, otherName])
    }
  },
  22 * 60_000,
)
