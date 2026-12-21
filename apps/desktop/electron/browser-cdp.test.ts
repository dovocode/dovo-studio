import { it, expect, vi } from 'vite-plus/test'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import {
  assertSafeCdpJsonValue,
  createBrowserCdp,
  createBrowserConsoleRing,
  isAllowedLoopbackHost,
  parseCdpCommand,
} from './browser-cdp'
import { request as httpRequest } from 'node:http'
import { decode, desktopBrowserHostSchema } from '@dovo/protocol'

async function expectRejectedSocket(endpoint: string, origin?: string) {
  const client = new WebSocket(endpoint, { origin })
  await new Promise<void>((resolve, reject) => {
    client.once('error', () => resolve())
    client.once('open', () => {
      client.terminate()
      reject(new Error('Unauthorized CDP connection opened'))
    })
  })
}

function createContents() {
  let attached = false
  const debuggerApi = Object.assign(new EventEmitter(), {
    isAttached: () => attached,
    attach: vi.fn<() => void>(() => {
      attached = true
    }),
    detach: vi.fn<() => void>(() => {
      attached = false
    }),
    sendCommand: vi.fn<
      (
        method: string,
        params?: Record<string, unknown>,
        sessionId?: string,
      ) => Promise<{ result: { type: string; value: number } }>
    >(async () => ({ result: { type: 'number', value: 42 } })),
  })
  return {
    debugger: debuggerApi,
    getTitle: () => 'Preview',
    getURL: () => 'https://example.com',
    isDestroyed: () => false,
  }
}

it('reports first and last client transitions once, including target revocation', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dovo-cdp-connections-'))
  const changed = vi.fn<(id: string, connected: boolean) => void>()
  const bridge = await createBrowserCdp(directory, changed)
  const contents = createContents()
  const clients: WebSocket[] = []
  const key = 'background'
  const connect = async (endpoint: string) => {
    const client = new WebSocket(endpoint)
    clients.push(client)
    await new Promise<void>((resolve, reject) => {
      client.once('open', resolve)
      client.once('error', reject)
    })
    return client
  }
  const closed = (client: WebSocket) =>
    new Promise<void>((resolve) => client.once('close', () => resolve()))
  try {
    const endpoint = bridge.register(key, 'task', 'work', contents)
    const first = await connect(endpoint)
    const second = await connect(endpoint)
    expect(changed.mock.calls).toEqual([[key, true]])
    const firstClosed = closed(first)
    first.close()
    await firstClosed
    expect(bridge.connected(key)).toBe(true)
    expect(changed.mock.calls).toEqual([[key, true]])
    const secondClosed = closed(second)
    second.close()
    await secondClosed
    await vi.waitFor(() =>
      expect(changed.mock.calls).toEqual([
        [key, true],
        [key, false],
      ]),
    )
    expect(contents.debugger.detach).toHaveBeenCalledOnce()
    const third = await connect(endpoint)
    const fourth = await connect(endpoint)
    const revoked = Promise.all([closed(third), closed(fourth)])
    bridge.remove(key)
    await revoked
    expect(changed.mock.calls).toEqual([
      [key, true],
      [key, false],
      [key, true],
      [key, false],
    ])
    bridge.remove(key)
    await bridge.close()
    expect(changed).toHaveBeenCalledTimes(4)
  } finally {
    for (const client of clients) client.terminate()
    await bridge.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('isolates page discovery, forwards CDP, blocks application targets and revokes sockets', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dovo-cdp-test-'))
  const contents = createContents()
  const debuggerApi = contents.debugger
  const bridge = await createBrowserCdp(directory)
  let socket: WebSocket | undefined
  try {
    // The IPC caller keys registrations by window and tab, not a numeric page ID.
    const key = JSON.stringify([1, 'studio:browser:tab-a'])
    const endpoint = bridge.register(key, 'task-a', 'work', contents)
    bridge.register(JSON.stringify([2, 'task-b']), 'task-b', 'personal', contents)
    bridge.register(
      JSON.stringify([1, 'studio:browser:tab-shared']),
      'studio:browser',
      'work',
      contents,
      'tab-shared',
    )
    expect(bridge.register(key, 'task-a', 'work', contents)).toBe(endpoint)
    const hostFile = JSON.parse(
      readFileSync(join(directory, 'desktop-browser-host.json'), 'utf8'),
    ) as { targets: { taskId: string; tabId?: string; profileId: string }[] }
    expect(hostFile.targets).toContainEqual(
      expect.objectContaining({ taskId: 'studio:browser', tabId: 'tab-shared', profileId: 'work' }),
    )
    expect(hostFile.targets.find((target) => target.taskId === 'task-a')?.tabId).toBeUndefined()
    const url = new URL(endpoint)
    const token = url.pathname.split('/')[1]
    const discovery = await fetch(`http://${url.host}/${token}/json/list`)
    const pages: unknown = await discovery.json()
    expect(pages).toEqual([
      {
        id: '1',
        type: 'page',
        title: 'Preview',
        url: 'https://example.com',
        webSocketDebuggerUrl: endpoint,
      },
    ])
    expect((await fetch(`http://${url.host}/wrong/json/list`)).status).toBe(404)
    await expectRejectedSocket(endpoint.replace('/page/1', '/page/2'))
    await expectRejectedSocket(endpoint.replace(`/${token}/`, `/${'0'.repeat(64)}/`))
    await expectRejectedSocket(endpoint, 'https://example.com')
    expect(statSync(join(directory, 'desktop-browser-host.json')).mode & 0o777).toBe(0o600)
    expect(readFileSync(join(directory, 'desktop-browser-host.json'), 'utf8')).toContain('task-a')
    socket = new WebSocket(endpoint)
    const client = socket
    await new Promise<void>((resolve, reject) => {
      client.once('open', resolve)
      client.once('error', reject)
    })
    expect(bridge.connected(key)).toBe(true)
    const command = (id: number, method: string) =>
      new Promise<unknown>((resolve) => {
        client.once('message', (raw) =>
          resolve(JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : 'null')),
        )
        client.send(JSON.stringify({ id, method, params: {} }))
      })
    expect(await command(1, 'Runtime.evaluate')).toEqual({
      id: 1,
      result: { result: { type: 'number', value: 42 } },
    })
    expect(debuggerApi.sendCommand).toHaveBeenCalledWith('Runtime.evaluate', {}, undefined)
    expect(await command(2, 'Target.getTargets')).toMatchObject({
      id: 2,
      error: { message: expect.stringContaining('page-scoped') },
    })
    expect(await command(3, 'Browser.getVersion')).toMatchObject({
      id: 3,
      error: { message: expect.stringContaining('page-scoped') },
    })
    expect(await command(4, 'Dovo.getPageCertificate')).toMatchObject({
      id: 4,
      error: { message: expect.stringContaining('unavailable for this target') },
    })
    expect(debuggerApi.sendCommand).toHaveBeenCalledOnce()
    const closed = new Promise<void>((resolve) => client.once('close', () => resolve()))
    bridge.remove(key)
    await closed
    expect(bridge.connected(key)).toBe(false)
    expect((await fetch(`http://${url.host}/${token}/json/list`)).status).toBe(404)
    await expectRejectedSocket(endpoint)
    const replacement = bridge.register(key, 'task-a', 'work', contents)
    expect(replacement).not.toBe(endpoint)
    expect(new URL(replacement).pathname.split('/').at(-1)).not.toBe('1')
  } finally {
    socket?.terminate()
    await bridge.close()
    expect(existsSync(join(directory, 'desktop-browser-host.json'))).toBe(false)
    rmSync(directory, { recursive: true, force: true })
  }
})

it('keeps failed registrations and metadata updates out of live targets, preserving discovery on cleanup', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dovo-cdp-transaction-'))
  const bridge = await createBrowserCdp(directory)
  const contents = createContents()
  const path = join(directory, 'desktop-browser-host.json')
  const readHost = () => decode(desktopBrowserHostSchema, JSON.parse(readFileSync(path, 'utf8')))
  const key = JSON.stringify([7, 'shared:tab/opaque?key#one'])
  const retryKey = 'shared:tab/opaque?key#two'
  let socket: WebSocket | undefined
  try {
    const endpoint = bridge.register(key, 'survivor', 'work', contents, 'original-tab')
    const original = readHost()
    // A directory at the atomic-write path makes publication fail with a real I/O error.
    mkdirSync(`${path}.tmp`)
    try {
      expect(() => bridge.register(retryKey, 'failed-task', 'work', contents)).toThrow(/EISDIR/)
      expect(() => bridge.register(key, 'survivor', 'work', contents, 'failed-tab')).toThrow(
        /EISDIR/,
      )
      expect(readHost()).toEqual(original)
    } finally {
      rmSync(`${path}.tmp`, { recursive: true, force: true })
    }
    bridge.register(retryKey, 'retry-task', 'work', contents)
    expect(readHost().targets).toEqual([
      original.targets[0],
      expect.objectContaining({ taskId: 'retry-task' }),
    ])
    bridge.remove(retryKey)
    expect(readHost()).toEqual(original)
    const url = new URL(endpoint)
    const discovery = await fetch(`http://${url.host}/${url.pathname.split('/')[1]}/json/list`)
    expect(await discovery.json()).toEqual([
      expect.objectContaining({ webSocketDebuggerUrl: endpoint }),
    ])
    socket = new WebSocket(readHost().targets[0]!.endpoint)
    const client = socket
    await new Promise<void>((resolve, reject) => {
      client.once('open', resolve)
      client.once('error', reject)
    })
    expect(bridge.connected(key)).toBe(true)
  } finally {
    socket?.terminate()
    await bridge.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('cleans up after the first registration fails without publishing a failed target', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dovo-cdp-first-save-'))
  const bridge = await createBrowserCdp(directory)
  const path = join(directory, 'desktop-browser-host.json')
  const key = JSON.stringify([1, 'shared:first-tab'])
  try {
    mkdirSync(`${path}.tmp`)
    expect(() => bridge.register(key, 'task', 'work', createContents())).toThrow(/EISDIR/)
    rmSync(`${path}.tmp`, { recursive: true })
    bridge.remove(key)
    expect(existsSync(path)).toBe(false)
  } finally {
    await bridge.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('rejects DNS-rebinding Host headers and Sec-Fetch/Origin headers before token checks on HTTP and WS', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dovo-cdp-headers-'))
  const bridge = await createBrowserCdp(directory)
  const contents = createContents()
  try {
    const endpoint = bridge.register('tab-1', 'studio:browser', 'work', contents, 'tab-1')
    const url = new URL(endpoint)
    const token = url.pathname.split('/')[1]!
    const port = Number(url.port)
    expect(isAllowedLoopbackHost(`127.0.0.1:${port}`, port)).toBe(true)
    expect(isAllowedLoopbackHost(`localhost:${port}`, port)).toBe(true)
    expect(isAllowedLoopbackHost(`evil.example:${port}`, port)).toBe(false)
    expect(isAllowedLoopbackHost(`127.0.0.1:${port + 1}`, port)).toBe(false)

    const rawHttpStatus = (headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const req = httpRequest(
          { hostname: '127.0.0.1', port, path: `/${token}/json/list`, method: 'GET', headers },
          (res) => {
            res.resume()
            resolve(res.statusCode ?? 0)
          },
        )
        req.on('error', reject)
        req.end()
      })

    expect(await rawHttpStatus({ Host: `evil.example:${port}` })).toBe(403)
    expect(await rawHttpStatus({ Host: `127.0.0.1:${port}`, Origin: 'https://evil.example' })).toBe(
      403,
    )
    expect(await rawHttpStatus({ Host: `127.0.0.1:${port}`, 'Sec-Fetch-Site': 'cross-site' })).toBe(
      403,
    )
    expect(await rawHttpStatus({ Host: `127.0.0.1:${port}`, 'Sec-Fetch-Dest': 'empty' })).toBe(403)
    expect(await rawHttpStatus({ Host: `127.0.0.1:${port}` })).toBe(200)

    const expectWsRejected = (headers: Record<string, string>) =>
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(endpoint, { headers })
        ws.once('error', () => resolve())
        ws.once('open', () => {
          ws.terminate()
          reject(new Error('Expected WebSocket rejection'))
        })
      })
    await expectWsRejected({ Host: `evil.example:${port}` })
    await expectWsRejected({ 'Sec-Fetch-Site': 'same-origin' })
    await expectWsRejected({ 'Sec-Fetch-Dest': 'websocket' })
  } finally {
    await bridge.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('rejects prototype keys, non-finite numbers, caps in-flight replies, and fences revoked consent', async () => {
  expect(() =>
    parseCdpCommand('{"id":1,"method":"Runtime.evaluate","params":{"__proto__":{}}}'),
  ).toThrow(/forbidden key/i)
  expect(() =>
    parseCdpCommand('{"id":1,"method":"Runtime.evaluate","params":{"constructor":{}}}'),
  ).toThrow(/forbidden key/i)
  expect(() => assertSafeCdpJsonValue({ x: Number.NaN })).toThrow(/non-finite/i)
  expect(() => assertSafeCdpJsonValue({ x: Number.POSITIVE_INFINITY })).toThrow(/non-finite/i)

  const directory = mkdtempSync(join(tmpdir(), 'dovo-cdp-fence-'))
  const bridge = await createBrowserCdp(directory, undefined, { maxInFlightReplies: 2 })
  const pendingResolvers: Array<(value: { result: { type: string; value: number } }) => void> = []
  const contents = createContents()
  contents.debugger.sendCommand.mockImplementation(
    () =>
      new Promise((resolve) => {
        pendingResolvers.push(resolve)
      }),
  )
  let client: WebSocket | undefined
  try {
    const endpoint = bridge.register('tab-fence', 'studio:browser', 'work', contents, 'tab-fence')
    client = new WebSocket(endpoint)
    await new Promise<void>((resolve, reject) => {
      client!.once('open', resolve)
      client!.once('error', reject)
    })
    const messages: unknown[] = []
    client.on('message', (raw) => {
      messages.push(JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : 'null'))
    })
    // Fill the 2-slot in-flight cap and verify the 3rd request is rejected with -32001.
    client.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {} }))
    client.send(JSON.stringify({ id: 2, method: 'Runtime.evaluate', params: {} }))
    client.send(JSON.stringify({ id: 3, method: 'Runtime.evaluate', params: {} }))
    await vi.waitFor(() =>
      expect(messages).toContainEqual(
        expect.objectContaining({ error: expect.objectContaining({ code: -32001 }) }),
      ),
    )
    const closed = new Promise<number>((resolve) => client!.once('close', (code) => resolve(code)))
    const generation = bridge.revokeConsent()
    expect(generation).toBe(1)
    expect(await closed).toBe(4001)
    // Resolving in-flight promises after revocation must not throw or send late replies.
    for (const resolve of pendingResolvers) resolve({ result: { type: 'number', value: 99 } })
    const host = decode(
      desktopBrowserHostSchema,
      JSON.parse(readFileSync(join(directory, 'desktop-browser-host.json'), 'utf8')),
    )
    expect(host.targets[0]?.epoch).toBe(2)
  } finally {
    client?.terminate()
    await bridge.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('serves bounded Dovo.consoleDelta watermarks and authoritative Dovo.focusedFrameOrigin', async () => {
  const ring = createBrowserConsoleRing(3)
  ring.record({ level: 'info', text: 'one' })
  ring.record({ level: 'warning', text: 'two' })
  ring.record({ level: 'error', text: 'three' })
  ring.record({ level: 'info', text: 'four' })
  const overflow = ring.readDelta({ after: 1, generation: 1 })
  expect(overflow).toMatchObject({
    generation: 1,
    latestSeq: 4,
    reset: false,
    dropped: 0,
  })
  expect(overflow.entries.map((entry) => entry.text)).toEqual(['two', 'three', 'four'])
  ring.record({ level: 'info', text: 'five' })
  const droppedDelta = ring.readDelta({ after: 1, generation: 1 })
  expect(droppedDelta.dropped).toBe(1)
  expect(droppedDelta.entries.map((entry) => entry.text)).toEqual(['three', 'four', 'five'])

  const directory = mkdtempSync(join(tmpdir(), 'dovo-cdp-dovo-methods-'))
  const bridge = await createBrowserCdp(directory, undefined, { consoleCapacity: 3 })
  const emitter = new EventEmitter()
  const mainFrame = {
    url: 'https://app.example/dashboard',
    processId: 7,
    routingId: 1,
    frameTreeNodeId: 10,
  }
  let focusedFrame: typeof mainFrame | null = mainFrame
  const contents = {
    ...createContents(),
    getURL: () => mainFrame.url,
    get mainFrame() {
      return mainFrame
    },
    get focusedFrame() {
      return focusedFrame
    },
    on: emitter.on.bind(emitter),
    removeListener: emitter.removeListener.bind(emitter),
  }
  let client: WebSocket | undefined
  try {
    const endpoint = bridge.register(
      'tab-console',
      'studio:browser',
      'work',
      contents,
      'tab-console',
    )
    client = new WebSocket(endpoint)
    await new Promise<void>((resolve, reject) => {
      client!.once('open', resolve)
      client!.once('error', reject)
    })
    const send = (id: number, method: string, params?: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolve) => {
        client!.once('message', (raw) =>
          resolve(JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : 'null')),
        )
        client!.send(JSON.stringify({ id, method, params }))
      })

    emitter.emit('console-message', {
      level: 'error',
      message: 'boom 1',
      lineNumber: 12,
      sourceId: 'app.js',
    })
    emitter.emit('console-message', {}, 2, 'warn 2', 34, 'lib.js')
    const first = await send(1, 'Dovo.consoleDelta', { after: 0 })
    expect(first.result).toMatchObject({
      generation: 1,
      latestSeq: 2,
      reset: false,
      dropped: 0,
      entries: [
        expect.objectContaining({ seq: 1, level: 'error', text: 'boom 1', line: 12 }),
        expect.objectContaining({ seq: 2, level: 'warning', text: 'warn 2', line: 34 }),
      ],
    })

    // Main-frame navigation resets the console generation.
    emitter.emit('did-navigate')
    emitter.emit('console-message', { level: 'info', message: 'after nav' })
    const afterNav = await send(2, 'Dovo.consoleDelta', { after: 2, generation: 1 })
    expect(afterNav.result).toMatchObject({
      generation: 2,
      reset: true,
      entries: [expect.objectContaining({ text: 'after nav' })],
    })

    // Focused frame origin reports main frame and detects cross-origin iframe focus shift.
    const mainFocus = await send(3, 'Dovo.focusedFrameOrigin', {
      expectedOrigin: 'https://app.example',
      requireMatch: true,
    })
    expect(mainFocus.result).toMatchObject({
      origin: 'https://app.example',
      isMainFrame: true,
      matched: true,
      documentId: '7:1:10:nav2',
    })

    focusedFrame = {
      url: 'https://payments.other/card',
      processId: 9,
      routingId: 3,
      frameTreeNodeId: 22,
    }
    const mismatch = await send(4, 'Dovo.focusedFrameOrigin', {
      expectedOrigin: 'https://app.example',
      requireMatch: true,
    })
    expect(mismatch.error).toMatchObject({
      message: expect.stringContaining('Focused frame origin mismatch'),
    })
  } finally {
    client?.terminate()
    await bridge.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
