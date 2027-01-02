import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv-provider.js'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import type { AgentAdapter } from '../agents/execution/types.js'
import { Schema } from 'effect'
import { taskToolsServer } from './config.js'
import * as previews from '../previews/devices.js'
import * as native from '../previews/simulator-native.js'
import {
  decode,
  mutableStruct,
  artifactWriteResponseSchema,
  artifactResponseSchema,
  pullDetailSchema,
} from '@dovo/protocol'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'

afterEach(() => vi.restoreAllMocks())

it('offers task-scoped simulator controls through a provider MCP connection', async () => {
  const token = 'task-tools-owner-token-at-least-thirty-two-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  runtime.services.deviceHosts.settings.save({ enabled: true, hosts: [] })
  const client = new Client({ name: 'task-tools-test', version: '1.0.0' })
  let transport: StdioClientTransport | undefined
  try {
    runtime.services.store.update((workspace) => ({
      ...workspace,
      tasks: [
        {
          id: 'task',
          title: 'Tool test',
          repositoryId: 'repo',
          agentId: '',
          status: 'draft',
          createdAt: new Date().toISOString(),
          messages: [],
          files: [],
          draft: '',
          example: false,
        },
      ],
    }))
    vi.spyOn(previews, 'previewDevices').mockResolvedValue({
      host: 'Test Mac',
      devices: [],
      diagnostics: [],
    })
    const png = Buffer.alloc(24)
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png)
    png.writeUInt32BE(1179, 16)
    png.writeUInt32BE(2556, 20)
    const screenshotData = png.toString('base64')
    const action = vi
      .spyOn(previews, 'previewDeviceAction')
      .mockResolvedValue({ ok: true, image: `data:image/png;base64,${screenshotData}` })
    runtime.services.preferences.save({ enableArtifacts: true })
    const server = taskToolsServer(
      'task',
      runtime.port,
      token,
      '127.0.0.1',
      false,
      true,
      undefined,
      false,
      false,
      [],
      true,
    )
    transport = new StdioClientTransport({
      command: server.command,
      args: server.args,
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).flatMap(([key, value]) =>
            value === undefined ? [] : [[key, value]],
          ),
        ),
        ...server.envValues,
      },
      stderr: 'ignore',
    })
    await client.connect(transport)
    const tools = (await client.listTools()).tools
    expect(tools.map((tool) => tool.name)).toContain('terminal_run')
    const browser = vi.spyOn(runtime.services.browsers, 'agentCommand').mockResolvedValue({
      ok: true,
      url: 'http://localhost:3000/',
      title: 'Test',
      snapshot: '- heading "Test"',
      elements: [{ selector: '#save', tag: 'button', name: 'Save' }],
      elementsTruncated: false,
      snapshotTruncated: false,
      image: 'aGVsbG8=',
    })
    const browserResult = await client.callTool({
      name: 'browser',
      arguments: { action: 'navigate', url: 'http://localhost:3000/', taskId: 'other' },
    })
    expect(browserResult.isError).not.toBe(true)
    expect(browser).toHaveBeenCalledWith(
      'task',
      { action: 'navigate', url: 'http://localhost:3000/' },
      expect.any(Function),
    )
    expect(browserResult.content).toEqual([
      {
        type: 'text',
        text: JSON.stringify({
          ok: true,
          url: 'http://localhost:3000/',
          title: 'Test',
          snapshot: '- heading "Test"',
          snapshotTruncated: false,
          elements: [{ selector: '#save', tag: 'button', name: 'Save' }],
          elementsTruncated: false,
        }),
      },
      { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' },
    ])
    const invalidBrowser = await client.callTool({
      name: 'browser',
      arguments: { action: 'fill', selector: 'input' },
    })
    expect(invalidBrowser.isError).toBe(true)
    expect(browser).toHaveBeenCalledTimes(1)
    browser.mockResolvedValueOnce({
      ok: true,
      url: 'http://localhost:3000/',
      title: 'Test',
      snapshot:
        '- RootWebArea "Test" [ref=1-1]\n  - heading "Test" [ref=1-2]\n  - StaticText "Verbose body copy" [ref=1-3]\n  - button "Save" [ref=1-4]',
      elements: [],
      elementsTruncated: false,
      snapshotTruncated: false,
    })
    const defaultInteractive = await client.callTool({
      name: 'browser',
      arguments: { action: 'snapshot' },
    })
    expect(defaultInteractive.isError).not.toBe(true)
    expect(JSON.parse(decodeToolText(defaultInteractive))).toMatchObject({
      snapshot: expect.stringContaining('button "Save"'),
      snapshotMeta: { mode: 'interactive', totalNodes: 4, keptNodes: 2 },
    })
    expect(decodeToolText(defaultInteractive)).not.toContain('Verbose body copy')
    browser.mockResolvedValueOnce({
      ok: true,
      url: 'http://localhost:3000/',
      title: 'Test',
      snapshot:
        '- RootWebArea "Test" [ref=1-1]\n  - heading "Test" [ref=1-2]\n  - StaticText "Verbose body copy" [ref=1-3]\n  - button "Save" [ref=1-4]',
      elements: [],
      elementsTruncated: false,
      snapshotTruncated: false,
    })
    const explicitFull = await client.callTool({
      name: 'browser',
      arguments: { action: 'snapshot', filter: 'full' },
    })
    expect(explicitFull.isError).not.toBe(true)
    expect(decodeToolText(explicitFull)).toContain('Verbose body copy')
    browser.mockResolvedValueOnce({
      ok: true,
      result: { answer: 42 },
      url: 'http://localhost:3000/',
      title: 'Test',
      snapshot: '',
      image: 'aGVsbG8=',
    })
    const evaluated = await client.callTool({
      name: 'browser',
      arguments: { action: 'evaluate', script: '({ answer: 42 })' },
    })
    expect(evaluated.isError).not.toBe(true)
    expect(JSON.parse(decodeToolText(evaluated))).toMatchObject({ result: { answer: 42 } })
    expect(browser).toHaveBeenLastCalledWith(
      'task',
      { action: 'evaluate', script: '({ answer: 42 })' },
      expect.any(Function),
    )
    for (const command of [
      { action: 'key', selector: 'ref=current-1', key: 'Enter' },
      { action: 'scroll', selector: '#results', deltaY: 200 },
    ]) {
      const result = await client.callTool({ name: 'browser', arguments: command })
      expect(result.isError).not.toBe(true)
      expect(browser).toHaveBeenLastCalledWith('task', command, expect.any(Function))
    }
    expect(
      (await client.callTool({ name: 'browser', arguments: { action: 'evaluate' } })).isError,
    ).toBe(true)
    expect((await client.callTool({ name: 'devices' })).isError).not.toBe(true)
    const invalid = await client.callTool({ name: 'device', arguments: { id: 3, action: 'boot' } })
    expect(invalid.isError).toBe(true)
    expect(action).not.toHaveBeenCalled()
    const oversized = await client.callTool({
      name: 'devices',
      arguments: { values: Array.from({ length: 10_001 }, () => 0) },
    })
    expect(oversized.isError).toBe(true)
    expect(decodeToolText(oversized)).toContain('10000 elements')
    expect((await client.callTool({ name: 'devices' })).isError).not.toBe(true)
    const scopedChildren = await client.callTool({
      name: 'subagent_list',
      arguments: { taskId: 'another-thread' },
    })
    expect(JSON.parse(decodeToolText(scopedChildren))).toMatchObject({ agents: [] })
    const idleSpawn = await client.callTool({
      name: 'subagent_spawn',
      arguments: {
        key: 'idle',
        name: 'Idle',
        prompt: 'Inspect',
        provider: 'claude',
      },
    })
    expect(idleSpawn.isError).toBe(true)
    expect(decodeToolText(idleSpawn)).toContain('active parent turn')
    expect(
      JSON.parse(decodeToolText(await client.callTool({ name: 'devices', arguments: {} }))),
    ).toMatchObject({
      host: 'Test Mac',
      devices: [],
      diagnostics: [],
      guidance: expect.stringContaining('Device Hub is enabled'),
    })
    const screenshot = await client.callTool({
      name: 'device',
      arguments: { id: 'ios:test', action: 'screenshot' },
    })
    expect(screenshot.content).toEqual([
      {
        type: 'text',
        text: JSON.stringify({ width: 1179, height: 2556, coordinateSpace: 'screenshot pixels' }),
      },
      { type: 'image', data: screenshotData, mimeType: 'image/png' },
    ])
    expect(action).toHaveBeenCalledWith(
      { taskId: 'task', id: 'ios:test', action: 'screenshot' },
      undefined,
      expect.any(Function),
    )
    const nativeTap = {
      id: 'ios:test',
      action: 'ui_tap',
      bundleId: 'com.dovo.studio',
      label: 'Close',
    }
    const nodes = [{ label: 'Threads', enabled: true }]
    action.mockResolvedValueOnce({ ok: true, nodes })
    const tapped = await client.callTool({ name: 'device', arguments: nativeTap })
    expect(tapped.isError).not.toBe(true)
    expect(JSON.parse(decodeToolText(tapped))).toEqual({ ok: true, nodes })
    expect(action).toHaveBeenLastCalledWith(
      { taskId: 'task', ...nativeTap },
      undefined,
      expect.any(Function),
    )

    const deployment = tools.find((tool) => tool.name === 'device_deploy')
    if (!deployment) throw new Error('Missing deployment tool')
    const resume = { action: 'resume', requestId: 'qa-deploy' }
    const validate = new AjvJsonSchemaValidator().getValidator(deployment.inputSchema)
    expect(validate(resume).valid).toBe(true)
    const deploy = vi.spyOn(runtime.services.deviceHosts, 'deploy').mockResolvedValue({
      ...resume,
      id: 'physical-ios:test',
      revision: 'a'.repeat(40),
      buildNumber: 1,
      status: 'running',
    })
    const resumed = await client.callTool({ name: 'device_deploy', arguments: resume })
    expect(resumed.isError).not.toBe(true)
    expect(deploy).toHaveBeenCalledWith(
      { taskId: 'task', ...resume },
      expect.any(String),
      true,
      undefined,
      expect.any(Function),
    )
    expect(JSON.parse(decodeToolText(resumed))).toMatchObject({ status: 'running' })
    const created = await client.callTool({
      name: 'artifact_create',
      arguments: {
        title: 'Notes',
        format: 'markdown',
        content: '# Persisted notes',
        taskId: 'another-thread',
      },
    })
    const result = decode(artifactWriteResponseSchema, JSON.parse(decodeToolText(created)))
    expect(result.artifact.taskId).toBe('task')
    expect(runtime.services.artifacts.read('task', result.artifact.id).content).toBe(
      '# Persisted notes',
    )
    const folder = await client.callTool({
      name: 'artifact_create',
      arguments: {
        title: 'Folder tool',
        format: 'html',
        files: [
          { path: 'index.html', content: '<script type="module" src="main.js"></script>' },
          { path: 'main.js', content: 'document.body.textContent="Folder tool ready";' },
        ],
      },
    })
    const folderResult = decode(artifactWriteResponseSchema, JSON.parse(decodeToolText(folder)))
    expect(folderResult.artifact.fileCount).toBe(2)
    expect(runtime.services.artifacts.read('task', folderResult.artifact.id).content).toContain(
      'Folder tool ready',
    )
    const read = await client.callTool({
      name: 'artifact_read',
      arguments: { id: result.artifact.id },
    })
    expect(decode(artifactResponseSchema, JSON.parse(decodeToolText(read))).artifact.revision).toBe(
      1,
    )
  } finally {
    await client.close()
    await transport?.close()
    await runtime.close()
  }
})
function decodeToolText(result: Awaited<ReturnType<Client['callTool']>>) {
  const item = CallToolResultSchema.parse(result).content.find((item) => item.type === 'text')
  if (!item || item.type !== 'text') throw new Error('Expected a text result')
  return item.text
}

it('keeps slow PR and multi-run pipeline registrations open through the MCP transport', async () => {
  const requests: Array<{ path: string; authorization?: string; agentAccess?: string }> = []
  const http = createServer(async (request, response) => {
    // Concurrent port discovery can probe this listener. Only tool calls have JSON bodies.
    if (request.method !== 'POST') {
      response.writeHead(405).end()
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const input = decode(
      mutableStruct({ action: Schema.String }),
      JSON.parse(Buffer.concat(chunks).toString()),
    )
    requests.push({
      path: request.url ?? '',
      authorization: request.headers.authorization,
      agentAccess:
        typeof request.headers['x-dovo-agent-access'] === 'string'
          ? request.headers['x-dovo-agent-access']
          : undefined,
    })
    if (input.action === 'watch')
      await new Promise((resolve) =>
        setTimeout(resolve, request.url === '/api/pipeline-watch' ? 2100 : 610),
      )
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ watches: [], action: input.action }))
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const address = http.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
  const config = taskToolsServer(
    'task',
    address.port,
    'test-token',
    '127.0.0.1',
    false,
    false,
    undefined,
    true,
    true,
  )
  // Advance only the child HTTP deadline: 61 and 210 seconds become short real delays.
  const clock = `const timeout=AbortSignal.timeout.bind(AbortSignal);AbortSignal.timeout=ms=>timeout(Math.ceil(ms/100));`
  const transport = new StdioClientTransport({
    command: config.command,
    args: ['--import', `data:text/javascript,${encodeURIComponent(clock)}`, ...config.args],
    env: { ...config.envValues },
    stderr: 'ignore',
  })
  const client = new Client({ name: 'watch-timeout-test', version: '1' })
  try {
    await client.connect(transport)
    for (const [name, arguments_] of [
      ['pull_request_watch', { action: 'watch', url: 'https://github.com/team/project/pull/7' }],
      ['pipeline_watch', { action: 'watch', runIds: ['7', '8', '9'] }],
      ['pipeline_watch', { action: 'status' }],
    ] as const) {
      const result = await client.callTool({ name, arguments: arguments_ })
      expect(result.isError).not.toBe(true)
      expect(JSON.parse(decodeToolText(result))).toMatchObject({ action: arguments_.action })
    }
    expect(requests).toEqual([
      { path: '/api/pull-request-watch', authorization: 'Bearer test-token', agentAccess: '1' },
      { path: '/api/pipeline-watch', authorization: 'Bearer test-token', agentAccess: '1' },
      { path: '/api/pipeline-watch', authorization: 'Bearer test-token', agentAccess: '1' },
    ])
  } finally {
    await client.close()
    await transport.close()
    await new Promise<void>((resolve, reject) =>
      http.close((error) => (error ? reject(error) : resolve())),
    )
  }
}, 15000)

it('allows device discovery and preview opening to finish through the MCP transport', async () => {
  const requests: Array<{
    path: string
    input: unknown
    authorization?: string
    agentAccess?: string
  }> = []
  const http = createServer(async (request, response) => {
    // Concurrent port discovery can probe this listener. Only tool calls have JSON bodies.
    if (request.method !== 'POST') {
      response.writeHead(405).end()
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const input: unknown = JSON.parse(Buffer.concat(chunks).toString())
    requests.push({
      path: request.url ?? '',
      input,
      authorization: request.headers.authorization,
      agentAccess:
        typeof request.headers['x-dovo-agent-access'] === 'string'
          ? request.headers['x-dovo-agent-access']
          : undefined,
    })
    if (request.url === '/api/previews/devices')
      await new Promise((resolve) => setTimeout(resolve, 2810))
    if (request.url === '/api/previews/simulator/open')
      await new Promise((resolve) => setTimeout(resolve, 4310))
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(
      JSON.stringify(
        request.url === '/api/previews/simulator/open'
          ? { id: 'session' }
          : request.url === '/api/previews/devices'
            ? { host: 'host', devices: [], diagnostics: [] }
            : { ok: true },
      ),
    )
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const address = http.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
  const config = taskToolsServer(
    'task',
    address.port,
    'test-token',
    '127.0.0.1',
    false,
    false,
    undefined,
    false,
    false,
    [],
    true,
  )
  // Scale only the child HTTP deadlines; discovery and opening take 281 and 431 seconds.
  const clock = `const timeout=AbortSignal.timeout.bind(AbortSignal);AbortSignal.timeout=ms=>timeout(Math.ceil(ms/100));`
  const transport = new StdioClientTransport({
    command: config.command,
    args: ['--import', `data:text/javascript,${encodeURIComponent(clock)}`, ...config.args],
    env: { ...config.envValues },
    stderr: 'ignore',
  })
  const client = new Client({ name: 'preview-timeout-test', version: '1' })
  try {
    await client.connect(transport)
    expect((await client.callTool({ name: 'devices' })).isError).not.toBe(true)
    expect(
      (
        await client.callTool({
          name: 'simulator_text',
          arguments: { id: 'remote:host:physical-ios:phone', value: 'hello' },
        })
      ).isError,
    ).not.toBe(true)
    expect(requests).toEqual([
      {
        path: '/api/previews/devices',
        input: { taskId: 'task' },
        authorization: 'Bearer test-token',
        agentAccess: '1',
      },
      {
        path: '/api/previews/simulator/open',
        input: { taskId: 'task', id: 'remote:host:physical-ios:phone' },
        authorization: 'Bearer test-token',
        agentAccess: '1',
      },
      {
        path: '/api/previews/simulator/input',
        input: { taskId: 'task', id: 'session', input: { type: 'text', text: 'hello' } },
        authorization: 'Bearer test-token',
        agentAccess: '1',
      },
    ])
  } finally {
    await client.close()
    await transport.close()
    await new Promise<void>((resolve, reject) =>
      http.close((error) => (error ? reject(error) : resolve())),
    )
  }
}, 15000)

it('routes Android swipes as one native gesture on the owning device session', async () => {
  const requests: Array<{ path: string; input: unknown }> = []
  const http = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    requests.push({
      path: request.url ?? '',
      input: JSON.parse(Buffer.concat(chunks).toString()),
    })
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(
      JSON.stringify(
        request.url === '/api/previews/simulator/open' ? { id: 'session' } : { ok: true },
      ),
    )
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const address = http.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
  const config = taskToolsServer(
    'task',
    address.port,
    'test-token',
    '127.0.0.1',
    false,
    false,
    undefined,
    false,
    false,
    [],
    true,
  )
  const transport = new StdioClientTransport({
    command: config.command,
    args: config.args,
    env: { ...config.envValues },
    stderr: 'ignore',
  })
  const client = new Client({ name: 'swipe-test', version: '1' })
  const coordinates = { startX: 600, startY: 1000, endX: 200, endY: 400 }
  try {
    await client.connect(transport)
    const listedNames = (await client.listTools()).tools.map((tool) => tool.name)
    expect(listedNames).toContain('device')
    expect(listedNames).not.toContain('simulator_swipe')
    for (const id of [
      'android:emulator',
      'remote:host:android:emulator',
      'physical-android:phone',
      'remote:host:physical-android:phone',
    ]) {
      requests.length = 0
      const result = await client.callTool({
        name: 'simulator_swipe',
        arguments: { id, ...coordinates },
      })
      expect(result.isError).not.toBe(true)
      expect(requests).toEqual([
        { path: '/api/previews/simulator/open', input: { taskId: 'task', id } },
        {
          path: '/api/previews/simulator/input',
          input: {
            taskId: 'task',
            id: 'session',
            input: { type: 'scroll', x: 300, y: 500, deltaX: 200, deltaY: 300 },
          },
        },
      ])
    }
    requests.length = 0
    const reversed = await client.callTool({
      name: 'simulator_swipe',
      arguments: { id: 'android:emulator', startX: 200, startY: 400, endX: 600, endY: 1000 },
    })
    expect(reversed.isError).not.toBe(true)
    expect(requests.at(-1)?.input).toMatchObject({
      input: { type: 'scroll', x: 100, y: 200, deltaX: -200, deltaY: -300 },
    })
    requests.length = 0
    for (const arguments_ of [
      { id: 'android:emulator', ...coordinates, startX: -1 },
      { id: 'android:emulator', ...coordinates, endY: 3841 },
      { id: 'android:emulator', startX: 100, startY: 100, endX: 200 },
      { id: 'not-a-device', ...coordinates },
    ]) {
      expect(
        (await client.callTool({ name: 'simulator_swipe', arguments: arguments_ })).isError,
      ).toBe(true)
    }
    expect(requests.some((request) => request.path === '/api/previews/simulator/input')).toBe(false)
  } finally {
    await client.close()
    await transport.close()
    await new Promise<void>((resolve, reject) =>
      http.close((error) => (error ? reject(error) : resolve())),
    )
  }
})

it('maps taps and both swipe endpoints from full-resolution iOS screenshots', async () => {
  const token = 'task-tools-owner-token-at-least-thirty-two-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  runtime.services.deviceHosts.settings.save({ enabled: true, hosts: [] })
  const client = new Client({ name: 'task-tap-test', version: '1.0.0' })
  let transport: StdioClientTransport | undefined
  try {
    runtime.services.store.update((workspace) => ({
      ...workspace,
      tasks: [
        {
          id: 'task',
          title: 'Tap test',
          repositoryId: 'repo',
          agentId: '',
          status: 'draft',
          createdAt: new Date().toISOString(),
          messages: [],
          files: [],
          draft: '',
          example: false,
        },
      ],
    }))
    vi.spyOn(previews, 'previewDevices').mockResolvedValue({
      host: 'Test Mac',
      diagnostics: [],
      devices: [
        { id: 'ios:test', name: 'iPhone', platform: 'ios', state: 'booted', runtime: 'iOS' },
      ],
    })
    const png = Buffer.alloc(24)
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png)
    png.writeUInt32BE(1179, 16)
    png.writeUInt32BE(2556, 20)
    vi.spyOn(previews, 'previewDeviceAction').mockResolvedValue({
      ok: true,
      image: `data:image/png;base64,${png.toString('base64')}`,
    })
    const input = vi.fn<native.NativeSimulator['input']>(async () => {})
    vi.spyOn(native, 'iosSimulator').mockResolvedValue({
      screenPoints: () => ({ width: 393, height: 852 }),
      input,
      start: () => () => {},
      release: async () => {},
      close: async () => {},
    })
    const server = taskToolsServer(
      'task',
      runtime.port,
      token,
      '127.0.0.1',
      false,
      false,
      undefined,
      false,
      false,
      [],
      true,
    )
    transport = new StdioClientTransport({
      command: server.command,
      args: server.args,
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).flatMap(([key, value]) =>
            value === undefined ? [] : [[key, value]],
          ),
        ),
        ...server.envValues,
      },
      stderr: 'ignore',
    })
    await client.connect(transport)
    const result = await client.callTool({
      name: 'simulator_tap',
      arguments: { id: 'ios:test', x: 600, y: 1200 },
    })
    expect(result.isError).not.toBe(true)
    expect(input.mock.calls.map(([value]) => value)).toEqual([
      { type: 'pointer', phase: 'down', pointerType: 'touch', button: 'left', x: 200, y: 400 },
      { type: 'pointer', phase: 'up', pointerType: 'touch', button: 'left', x: 200, y: 400 },
    ])
    input.mockClear()
    const screenshots = vi.mocked(previews.previewDeviceAction)
    screenshots.mockClear()
    const swipe = await client.callTool({
      name: 'simulator_swipe',
      arguments: { id: 'ios:test', startX: 600, startY: 1800, endX: 300, endY: 600 },
    })
    expect(swipe.isError).not.toBe(true)
    expect(input.mock.calls.map(([value]) => value)).toEqual([
      { type: 'scroll', x: 200, y: 600, deltaX: 100, deltaY: 400 },
    ])
    expect(screenshots).toHaveBeenCalledTimes(1)
    input.mockClear()
    const hold = await client.callTool({
      name: 'simulator_gesture',
      arguments: { id: 'ios:test', gesture: 'long-press', x: 600, y: 1200, durationMs: 50 },
    })
    expect(hold.isError).not.toBe(true)
    expect(input.mock.calls.map(([value]) => value)).toEqual([
      { type: 'pointer', phase: 'down', pointerType: 'touch', button: 'left', x: 200, y: 400 },
      { type: 'pointer', phase: 'up', pointerType: 'touch', button: 'left', x: 200, y: 400 },
    ])
    input.mockClear()
    for (const [name, arguments_] of [
      ['simulator_key', { id: 'ios:test', key: 'Meta+a' }],
      ['simulator_button', { id: 'ios:test', button: 'home' }],
    ] as const) {
      expect((await client.callTool({ name, arguments: arguments_ })).isError).not.toBe(true)
    }
    expect(input.mock.calls.map(([value]) => value)).toEqual([
      { type: 'key', key: 'Meta+a' },
      { type: 'key', key: 'Home' },
    ])
    for (const action of ['capabilities', 'deep-link', 'stop', 'uninstall'])
      expect(
        (await client.listTools()).tools.find((tool) => tool.name === 'device')?.inputSchema
          .properties?.action,
      ).toMatchObject({ enum: expect.arrayContaining([action]) })
  } finally {
    await client.close()
    await transport?.close()
    await runtime.close()
  }
})

it('keeps read-only providers from sending task terminal or device input', async () => {
  const server = taskToolsServer(
    'task',
    1,
    'unused-token',
    '127.0.0.1',
    true,
    true,
    undefined,
    false,
    false,
    [],
    true,
  )
  const client = new Client({ name: 'read-only-test', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: server.command,
    args: server.args,
    env: { ...server.envValues },
    stderr: 'ignore',
  })
  try {
    await client.connect(transport)
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual([
      'code',
      'vision',
      'knowledge_brain',
      'capability_lease',
      'egress_proxy',
      'decision_deck',
      'bug_capsule',
      'proof_ledger',
      'sovereign_app',
      'mission_program',
      'client_vault',
      'frontier_ops',
      'tactic_commons',
      'counterfactual_sovereignty',
      'protocol_compiler',
      'meshware',
      'mcp_events',
      'conversation_read',
      'dovo_help',
      'ask_question',
      'thread_prepare',
      'a2ui',
      'response_prepare',
      'automation_list',
      'automation_prepare',
      'todos',
      'studio_extensions',
      'brief',
      'dashboards',
      'linked_projects',
      'browser',
      'workflow',
      'subagent_spawn',
      'subagent_spawn_many',
      'subagent_list',
      'subagent_answer',
      'subagent_send',
      'subagent_read',
      'subagent_wait',
      'subagent_cancel',
      'subagent_detach',
      'task_checkpoint',
      'model_race',
      'thread_wait_barrier',
      'thread_grouping',
      'overview_sections',
      'agent_widgets',
      'mdx_signals',
      'pr_stack_merge',
      'second_model_review',
      'checkpoint_rewind',
      'code_intel',
      'verify_run',
      'git_context',
      'terminal_query',
      'context_control',
      'forge_work',
      'code_review',
      'doc_extract',
      'dev_servers',
      'worktree_ops',
      'usage_telemetry',
      'semantic_search',
      'workspace_intel',
      'bot_intelligence',
      'operation',
      'workspace_bundle',
      'watch',
      'ui_flow',
      'room',
      'desktop_cua',
      'prepare_proposal',
      'artifact_list',
      'artifact_read',
      'artifact_comments',
      'devices',
      'device',
    ])
    expect(
      (
        await client.callTool({
          name: 'browser',
          arguments: { action: 'navigate', url: 'http://localhost:3000' },
        })
      ).isError,
    ).toBe(true)
    for (const name of ['simulator_key', 'simulator_button', 'simulator_gesture'])
      expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain(name)
    expect(
      (
        await client.callTool({
          name: 'browser',
          arguments: { action: 'evaluate', script: '1 + 1' },
        })
      ).isError,
    ).toBe(true)
    expect(
      (
        await client.callTool({
          name: 'artifact_create',
          arguments: { title: 'Blocked', format: 'html', content: '<h1>Blocked</h1>' },
        })
      ).isError,
    ).toBe(true)
    expect(
      (
        await client.callTool({
          name: 'artifact_comments',
          arguments: {
            action: 'create',
            id: 'artifact-1',
            anchor: { exact: 'Blocked' },
            body: 'Blocked',
          },
        })
      ).isError,
    ).toBe(true)
    expect(
      (await client.callTool({ name: 'terminal_run', arguments: { command: 'echo unsafe' } }))
        .isError,
    ).toBe(true)
    expect(
      (await client.callTool({ name: 'device', arguments: { id: 'ios:test', action: 'boot' } }))
        .isError,
    ).toBe(true)
    expect(
      (
        await client.callTool({
          name: 'meshware',
          arguments: { action: 'create_channel', name: 'Blocked', participants: ['a'] },
        })
      ).isError,
    ).toBe(true)
    expect(
      (
        await client.callTool({
          name: 'simulator_swipe',
          arguments: { id: 'android:test', startX: 100, startY: 500, endX: 100, endY: 100 },
        })
      ).isError,
    ).toBe(true)
  } finally {
    await client.close()
    await transport.close()
  }
})

it('does not advertise or execute artifacts unless explicitly enabled', async () => {
  const server = taskToolsServer('task', 1, 'unused-token', '127.0.0.1')
  const client = new Client({ name: 'disabled-artifacts-test', version: '1' })
  const transport = new StdioClientTransport({
    command: server.command,
    args: server.args,
    env: { ...server.envValues },
    stderr: 'ignore',
  })
  try {
    await client.connect(transport)
    expect((await client.listTools()).tools.some((tool) => tool.name.startsWith('artifact_'))).toBe(
      false,
    )
    expect(
      (await client.listTools()).tools.some((tool) => tool.name === 'pull_request_watch'),
    ).toBe(false)
    expect(
      (
        await client.callTool({
          name: 'artifact_create',
          arguments: { title: 'Blocked', format: 'markdown', content: 'Blocked' },
        })
      ).isError,
    ).toBe(true)
    expect(
      (await client.callTool({ name: 'artifact_read', arguments: { id: 'blocked' } })).isError,
    ).toBe(true)
  } finally {
    await client.close()
    await transport.close()
  }
})

it('registers a project-scoped PR watch through MCP and immediately rejects old sessions when disabled', async () => {
  const f = await fixture()
  const token = 'pr-watch-mcp-owner-token-at-least-thirty-two-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const s = runtime.services
  const client = new Client({ name: 'pr-watch-test', version: '1' })
  let transport: StdioClientTransport | undefined
  try {
    s.store.update(() => f.workspace)
    const task = s.tasks.create({
      title: 'PR',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: '',
    })
    const url = 'https://github.com/team/project/pull/7'
    vi.spyOn(s.pulls, 'watchSource').mockImplementation(async (_url, id) => ({
      repositoryId: id ?? 'repo',
    }))
    const read = vi.spyOn(s.pullCache, 'feedback').mockResolvedValue(
      decode(pullDetailSchema, {
        pull: {
          number: 7,
          title: 'PR',
          url,
          state: 'open',
          draft: false,
          author: 'me',
          updatedAt: '2026-10-07',
          head: 'fix',
          base: 'main',
          labels: [],
          repositoryUrl: 'https://github.com/team/project',
          headSha: 'a'.repeat(40),
          baseSha: 'b'.repeat(40),
          body: '',
          additions: 0,
          deletions: 0,
          changedFiles: 0,
          mergeable: true,
          reviewers: [],
          assignees: [],
        },
        comments: [],
        checks: [],
        files: [],
        warnings: [],
      }),
    )
    s.preferences.save({ enablePullRequestWatching: true })
    const server = taskToolsServer(
      task.id,
      runtime.port,
      token,
      '127.0.0.1',
      false,
      false,
      undefined,
      true,
    )
    transport = new StdioClientTransport({
      command: server.command,
      args: server.args,
      env: { ...server.envValues },
      stderr: 'ignore',
    })
    await client.connect(transport)
    expect((await client.listTools()).tools.map((tool) => tool.name)).toContain(
      'pull_request_watch',
    )
    const watch = await client.callTool({
      name: 'pull_request_watch',
      arguments: { action: 'watch', url },
    })
    expect(watch.isError).not.toBe(true)
    expect(JSON.parse(decodeToolText(watch))).toMatchObject({
      watches: [{ number: 7, url, status: 'watching' }],
      failedChecks: [],
    })
    expect(read).toHaveBeenCalledWith(f.directory, 7, true)
    expect(s.db.prepare('SELECT task_id FROM task_pull_watches').all()).toEqual([
      { task_id: task.id },
    ])
    for (const extra of [{ runId: '7' }, { taskId: 'another-thread' }]) {
      const rejected = await client.callTool({
        name: 'pull_request_watch',
        arguments: { action: 'stop', ...extra },
      })
      expect(rejected.isError).toBe(true)
      expect(
        s.db
          .prepare("SELECT json_extract(value, '$.status') AS status FROM task_pull_watches")
          .all(),
      ).toEqual([{ status: 'watching' }])
    }
    expect(
      (await client.callTool({ name: 'pull_request_watch', arguments: { action: 'watch' } }))
        .isError,
    ).toBe(true)
    expect(
      (await client.callTool({ name: 'pull_request_watch', arguments: { action: 'invalid' } }))
        .isError,
    ).toBe(true)
    expect(
      JSON.parse(
        decodeToolText(
          await client.callTool({ name: 'pull_request_watch', arguments: { action: 'stop' } }),
        ),
      ),
    ).toMatchObject({ watches: [{ status: 'stopped' }] })
    const linkedUrl = 'https://github.com/team/linked/pull/7'
    const linkedDetail = await s.pullCache.feedback(f.directory, 7, true)
    read.mockResolvedValue({ ...linkedDetail, pull: { ...linkedDetail.pull, url: linkedUrl } })
    s.store.update((workspace) => ({
      ...workspace,
      repositories: [
        ...workspace.repositories,
        { id: 'linked', name: 'Linked', path: `${f.directory}/linked`, branch: 'main' },
      ],
      tasks: workspace.tasks.map((entry) =>
        entry.id === task.id
          ? {
              ...entry,
              linkedCheckouts: [
                { id: 'linked', repositoryId: 'linked', execution: 'main', access: 'edit' },
              ],
            }
          : entry,
      ),
    }))
    expect(
      JSON.parse(
        decodeToolText(
          await client.callTool({
            name: 'pull_request_watch',
            arguments: { action: 'watch', repositoryId: 'linked', url: linkedUrl },
          }),
        ),
      ),
    ).toMatchObject({ watches: [{ repositoryId: 'linked', status: 'watching' }] })
    expect(read).toHaveBeenLastCalledWith(`${f.directory}/linked`, 7, true)
    expect(
      JSON.parse(
        decodeToolText(
          await client.callTool({
            name: 'pull_request_watch',
            arguments: { action: 'status', repositoryId: 'repo' },
          }),
        ),
      ),
    ).toMatchObject({ watches: [{ repositoryId: 'repo', status: 'stopped' }] })
    expect(
      JSON.parse(
        decodeToolText(
          await client.callTool({
            name: 'pull_request_watch',
            arguments: { action: 'stop', url: linkedUrl },
          }),
        ),
      ),
    ).toMatchObject({ watches: [{ repositoryId: 'linked', status: 'stopped' }] })
    s.preferences.save({ enablePullRequestWatching: false })
    const disabled = await client.callTool({
      name: 'pull_request_watch',
      arguments: { action: 'watch', url },
    })
    expect(disabled.isError).toBe(true)
    expect(decodeToolText(disabled)).toContain('Enable the experimental PR feedback watcher')
    const unauthenticated = await fetch(`http://127.0.0.1:${runtime.port}/api/pull-request-watch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: task.id, action: 'status' }),
    })
    expect(unauthenticated.status).toBe(401)
    const pairedToken = 'paired-pr-watch-test-token'
    s.devices.add('Test phone', pairedToken)
    s.preferences.save({ enablePullRequestWatching: true })
    const paired = await fetch(`http://127.0.0.1:${runtime.port}/api/pull-request-watch`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pairedToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: task.id, action: 'watch', url }),
    })
    expect(paired.status).toBe(403)
    s.store.update((workspace) => ({
      ...workspace,
      agents: workspace.agents.map((agent) => ({ ...agent, permission: 'read-only' })),
    }))
    const readOnly = await client.callTool({
      name: 'pull_request_watch',
      arguments: { action: 'watch', url },
    })
    expect(readOnly.isError).toBe(true)
    expect(decodeToolText(readOnly)).toContain('read-only threads')
  } finally {
    await client.close()
    await transport?.close()
    await runtime.close()
    await f.cleanup()
  }
})

it('does not advertise the PR watcher in read-only harnesses, even with the flag enabled', async () => {
  const server = taskToolsServer(
    'task',
    1,
    'unused-token',
    '127.0.0.1',
    true,
    false,
    undefined,
    true,
  )
  const client = new Client({ name: 'readonly-pr-watch-test', version: '1' })
  const transport = new StdioClientTransport({
    command: server.command,
    args: server.args,
    env: { ...server.envValues },
    stderr: 'ignore',
  })
  try {
    await client.connect(transport)
    expect(
      (await client.listTools()).tools.some((tool) => tool.name === 'pull_request_watch'),
    ).toBe(false)
    expect(
      (
        await client.callTool({
          name: 'pull_request_watch',
          arguments: { action: 'watch', url: 'https://github.com/a/b/pull/7' },
        })
      ).isError,
    ).toBe(true)
  } finally {
    await client.close()
    await transport.close()
  }
})

it.each(['ask', 'read-only'] as const)(
  'launches and receives a cross-harness child through run-scoped MCP (%s)',
  async (permission) => {
    const f = await fixture()
    const token = 'task-tools-owner-token-at-least-thirty-two-characters'
    const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
    try {
      const s = runtime.services
      s.store.update(() => ({
        ...f.workspace,
        agents: f.workspace.agents.map((agent) => ({ ...agent, permission })),
      }))
      vi.spyOn(s.agents, 'get').mockResolvedValue({
        probe: vi.fn<AgentAdapter['probe']>(),
        run: async (run) => {
          if (run.agent.provider === 'claude') {
            run.onText('Answer from Claude')
            return
          }
          if (!run.taskId) throw new Error('Expected a parent task')
          const configuration = run.agent.resources?.mcpServers.find(
            (server) => server.name === 'dovo_task',
          )
          if (!configuration) throw new Error('Expected the run-scoped task tools')
          expect(configuration.envValues?.DOVO_TASK_TOKEN).toBeUndefined()
          expect(configuration.envValues?.DOVO_TASK_CREDENTIAL_FILE).toBeTruthy()
          const client = new Client({ name: 'parent-tools-test', version: '1.0.0' })
          const transport = new StdioClientTransport({
            command: configuration.command,
            args: configuration.args,
            env: { ...configuration.envValues },
            stderr: 'ignore',
          })
          try {
            await client.connect(transport)
            const plan = {
              action: 'create',
              id: 'review-flow',
              name: 'Review changes',
              phases: [{ id: 'inspect', title: 'Inspect' }],
            }
            const created = await client.callTool({ name: 'workflow', arguments: plan })
            expect(created.isError).not.toBe(true)
            expect(
              (
                await client.callTool({
                  name: 'workflow',
                  arguments: { ...plan, taskId: 'forged-parent' },
                })
              ).isError,
            ).toBe(true)
            expect(
              (
                await client.callTool({
                  name: 'workflow',
                  arguments: {
                    ...plan,
                    id: 'duplicate-phases',
                    phases: [plan.phases[0], plan.phases[0]],
                  },
                })
              ).isError,
            ).toBe(true)
            expect(JSON.parse(decodeToolText(created))).toMatchObject({
              id: 'review-flow',
              state: 'queued',
            })
            expect((await client.callTool({ name: 'workflow', arguments: plan })).isError).not.toBe(
              true,
            )
            expect(
              (
                await client.callTool({
                  name: 'workflow',
                  arguments: { ...plan, name: 'Changed plan' },
                })
              ).isError,
            ).toBe(true)
            const arguments_ = {
              key: 'review',
              name: 'Review',
              prompt: 'Review current files',
              provider: 'claude',
            }
            for (const extra of [
              { permissions: 'read-only' },
              { taskId: 'forged-parent', parentRunId: 'forged-attempt' },
            ]) {
              const rejected = await client.callTool({
                name: 'subagent_spawn',
                arguments: { ...arguments_, ...extra },
              })
              expect(rejected.isError).toBe(true)
              expect(s.store.get().tasks).toHaveLength(1)
            }
            const spawned = await client.callTool({
              name: 'subagent_spawn',
              arguments: arguments_,
            })
            const { id } = decode(
              mutableStruct({ id: Schema.String }),
              JSON.parse(decodeToolText(spawned)),
            )
            const membership = {
              action: 'attach',
              id: 'review-flow',
              phaseId: 'inspect',
              childId: id,
            }
            expect(
              (await client.callTool({ name: 'workflow', arguments: membership })).isError,
            ).not.toBe(true)
            expect(
              (await client.callTool({ name: 'workflow', arguments: membership })).isError,
            ).not.toBe(true)
            expect(
              (
                await client.callTool({
                  name: 'workflow',
                  arguments: { ...membership, childId: run.taskId },
                })
              ).isError,
            ).toBe(true)
            expect(
              (
                await client.callTool({
                  name: 'workflow',
                  arguments: { ...membership, phaseId: 'missing' },
                })
              ).isError,
            ).toBe(true)
            expect(s.store.task(run.taskId).workflows?.[0]?.members).toHaveLength(1)
            expect(s.store.task(id).delegation?.parentTaskId).toBe(run.taskId)
            expect(s.store.task(id).harness?.permission).toBe(permission)
            const waited = await client.callTool({
              name: 'subagent_wait',
              arguments: { id, timeoutMs: 20000 },
            })
            expect(JSON.parse(decodeToolText(waited))).toMatchObject({
              id,
              running: false,
              status: 'review',
              result: 'Answer from Claude',
            })
            const workflow = await client.callTool({
              name: 'workflow',
              arguments: { action: 'read', id: 'review-flow' },
            })
            expect(JSON.parse(decodeToolText(workflow))).toMatchObject({
              state: 'completed',
              phases: [
                {
                  id: 'inspect',
                  state: 'completed',
                  members: [{ id, provider: 'claude', state: 'completed' }],
                },
              ],
            })
            const list = await client.callTool({ name: 'subagent_list', arguments: {} })
            expect(JSON.parse(decodeToolText(list))).toMatchObject({
              agents: [{ id, status: 'review' }],
            })
            run.onText('Received the child answer')
          } finally {
            await client.close()
            await transport.close()
          }
        },
      })
      const parent = s.tasks.create({
        title: 'Parent',
        repositoryId: 'repo',
        agentId: 'agent',
        objective: 'Delegate review',
      })
      await (
        await s.tasks.start(parent.id)
      ).done
      expect(s.store.task(parent.id).status).toBe('review')
    } finally {
      await runtime.close()
      await f.cleanup()
    }
  },
  30000,
)

it('isolates agent commands from the user shell and closes only terminals opened by that tool session', async () => {
  const f = await fixture()
  const token = 'terminal-cleanup-owner-token-with-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const client = new Client({ name: 'terminal-cleanup-test', version: '1' })
  let transport: StdioClientTransport | undefined
  try {
    const s = runtime.services
    s.store.update(() => f.workspace)
    const task = s.tasks.create({
      title: 'Terminal',
      agentId: 'agent',
      repositoryId: 'repo',
      objective: '',
    })
    const user = s.terminals.create(task.id, f.directory)
    const input = vi.spyOn(s.terminals, 'input')
    const runId = randomUUID()
    s.store.updateTask(task.id, (current) => ({ ...current, activeRunId: runId }))
    const runToken = s.runCredentials.issue(
      {
        taskId: task.id,
        runId,
        permissions: { provider: 'codex', permission: 'full-access' },
        readOnly: false,
        artifacts: false,
        pipelineWatching: false,
        pullRequestWatching: false,
        deviceHub: false,
        memoryScopes: [],
      },
      new AbortController().signal,
    )
    const config = taskToolsServer(
      task.id,
      runtime.port,
      runToken,
      '127.0.0.1',
      false,
      false,
      runId,
    )
    transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        createRequire(import.meta.url).resolve('tsx'),
        fileURLToPath(new URL('./server.ts', import.meta.url)),
      ],
      env: { ...config.envValues },
      stderr: 'ignore',
    })
    await client.connect(transport)
    expect((await client.listTools()).tools.map((tool) => tool.name)).toContain('terminal_close')
    expect((await client.listTools()).tools.map((tool) => tool.name)).toContain('terminal_rename')
    for (const title of ['   ', 'bad\nname', '\u202eSpoof', 'x'.repeat(257)]) {
      expect(
        (
          await client.callTool({
            name: 'terminal_run',
            arguments: { command: 'printf invalid', title },
          })
        ).isError,
      ).toBe(true)
      expect(s.terminals.list().map((terminal) => terminal.id)).toEqual([user.id])
      expect(input).not.toHaveBeenCalled()
    }
    const opened = await client.callTool({
      name: 'terminal_run',
      arguments: { command: 'printf tool-output', title: '  Build server  ' },
    })
    const { id } = decode(mutableStruct({ id: Schema.String }), JSON.parse(decodeToolText(opened)))
    expect(id).not.toBe(user.id)
    expect(s.terminals.get(id).info).toMatchObject({
      title: 'Build server',
      customTitle: 'Build server',
    })
    const terminalProcess = s.terminals.get(id).process
    expect(
      (
        await client.callTool({
          name: 'terminal_rename',
          arguments: { id: user.id, title: 'Forbidden' },
        })
      ).isError,
    ).toBe(true)
    expect(
      (await client.callTool({ name: 'terminal_rename', arguments: { id, title: '   ' } })).isError,
    ).toBe(true)
    expect(s.terminals.get(id).info.title).toBe('Build server')
    expect(
      (await client.callTool({ name: 'terminal_rename', arguments: { id, title: '  Tests  ' } }))
        .isError,
    ).not.toBe(true)
    expect(s.terminals.get(id).info).toMatchObject({ title: 'Tests', customTitle: 'Tests' })
    expect(
      (await client.callTool({ name: 'terminal_rename', arguments: { id, title: null } })).isError,
    ).not.toBe(true)
    expect(s.terminals.get(id).info.customTitle).toBeUndefined()
    expect(s.terminals.get(id).info.title).not.toBe('Tests')
    expect(s.terminals.get(id).process).toBe(terminalProcess)
    expect(input).toHaveBeenCalledTimes(1)
    expect(input).toHaveBeenCalledWith(id, 'printf tool-output\r')
    expect(
      (
        await client.callTool({
          name: 'terminal_input',
          arguments: { id, data: 'printf submitted', submit: true },
        })
      ).isError,
    ).not.toBe(true)
    expect(input).toHaveBeenLastCalledWith(id, 'printf submitted\r')
    expect(
      (await client.callTool({ name: 'terminal_input', arguments: { id, data: 'raw\\r' } }))
        .isError,
    ).not.toBe(true)
    expect(input).toHaveBeenLastCalledWith(id, 'raw\\r')
    const beforeInput = input.mock.calls.length
    for (const arguments_ of [
      { id, data: 'bad', submit: 'true' },
      { id: user.id, data: 'forbidden', submit: true },
    ])
      expect(
        (await client.callTool({ name: 'terminal_input', arguments: arguments_ })).isError,
      ).toBe(true)
    expect(input).toHaveBeenCalledTimes(beforeInput)
    expect(input.mock.calls.every(([target]) => target === id)).toBe(true)
    const command = s.activity
      .list('', 'task-activity', 0, task.id)
      .events.find((event) => event.summary === 'Terminal command')
    expect(command).toBeDefined()
    expect(JSON.parse(command!.payload)).toMatchObject({
      terminalCommand: true,
      presentation: { kind: 'command', input: 'printf tool-output' },
    })
    expect(
      (await client.callTool({ name: 'terminal_close', arguments: { id: user.id } })).isError,
    ).toBe(true)
    expect((await client.callTool({ name: 'terminal_close', arguments: { id } })).isError).not.toBe(
      true,
    )
    expect(s.terminals.list().map((terminal) => terminal.id)).toEqual([user.id])
    expect(
      (await client.callTool({ name: 'terminal_rename', arguments: { id, title: 'Closed' } }))
        .isError,
    ).toBe(true)
  } finally {
    await client.close()
    await transport?.close()
    await runtime.close()
    await f.cleanup()
  }
}, 15000)

it('offers pipeline watches beside PR watches, scopes IDs and enforces runtime opt-in and authentication', async () => {
  const f = await fixture()
  const token = 'pipeline-tools-owner-token-at-least-thirty-two-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const client = new Client({ name: 'pipeline-watch-test', version: '1' })
  let transport: StdioClientTransport | undefined
  try {
    const s = runtime.services
    s.store.update(() => f.workspace)
    const task = s.tasks.create({
      title: 'Watch runs',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: '',
    })
    const read = vi
      .spyOn(s.forgeWork, 'request')
      .mockImplementation(async (_repo, _operation, input) => {
        const { id } = decode(mutableStruct({ id: Schema.String }), input)
        return {
          run: {
            id,
            title: 'Build',
            url: `https://github.com/team/project/actions/runs/${id}`,
            ref: 'main',
            sha: 'a'.repeat(40),
            actor: 'author',
            status: 'running',
            createdAt: '',
            updatedAt: '',
          },
          jobs: [],
          cachedAt: new Date().toISOString(),
        }
      })
    s.preferences.save({ enablePipelineWatching: true, enablePullRequestWatching: true })
    const server = taskToolsServer(
      task.id,
      runtime.port,
      token,
      '127.0.0.1',
      false,
      false,
      undefined,
      true,
      true,
    )
    transport = new StdioClientTransport({
      command: server.command,
      args: server.args,
      env: { ...server.envValues },
      stderr: 'ignore',
    })
    await client.connect(transport)
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['pipeline_watch', 'pull_request_watch']),
    )
    const result = await client.callTool({
      name: 'pipeline_watch',
      arguments: { action: 'watch', runIds: ['7', '8'] },
    })
    expect(result.isError).not.toBe(true)
    expect(JSON.parse(decodeToolText(result))).toMatchObject({
      watches: [
        { runId: '7', status: 'watching' },
        { runId: '8', status: 'watching' },
      ],
    })
    for (const id of ['7', '8'])
      expect(read).toHaveBeenCalledWith(
        'repo',
        'pipelines/detail',
        { id, refresh: true, section: 'jobs' },
        false,
        expect.objectContaining({ repositoryId: 'repo' }),
      )
    expect(s.db.prepare('SELECT DISTINCT task_id FROM task_pipeline_watches').all()).toEqual([
      { task_id: task.id },
    ])
    for (const extra of [{ runId: '7' }, { taskId: 'another' }]) {
      const rejected = await client.callTool({
        name: 'pipeline_watch',
        arguments: { action: 'stop', ...extra },
      })
      expect(rejected.isError).toBe(true)
      expect(
        s.db
          .prepare(
            "SELECT run_id, json_extract(value, '$.status') AS status FROM task_pipeline_watches ORDER BY run_id",
          )
          .all(),
      ).toEqual([
        { run_id: '7', status: 'watching' },
        { run_id: '8', status: 'watching' },
      ])
    }
    s.store.update((workspace) => ({
      ...workspace,
      repositories: [
        ...workspace.repositories,
        { id: 'linked', name: 'Linked', path: `${f.directory}/linked`, branch: 'main' },
      ],
      tasks: workspace.tasks.map((entry) =>
        entry.id === task.id
          ? {
              ...entry,
              linkedCheckouts: [
                { id: 'linked', repositoryId: 'linked', execution: 'main', access: 'edit' },
              ],
            }
          : entry,
      ),
    }))
    expect(
      JSON.parse(
        decodeToolText(
          await client.callTool({
            name: 'pipeline_watch',
            arguments: { action: 'watch', repositoryId: 'linked', runIds: ['7'] },
          }),
        ),
      ),
    ).toMatchObject({ watches: [{ repositoryId: 'linked', runId: '7', status: 'watching' }] })
    expect(read).toHaveBeenLastCalledWith(
      'linked',
      'pipelines/detail',
      { id: '7', refresh: true, section: 'jobs' },
      false,
      expect.objectContaining({ repositoryId: 'linked' }),
    )
    expect(
      JSON.parse(
        decodeToolText(
          await client.callTool({
            name: 'pipeline_watch',
            arguments: { action: 'stop', repositoryId: 'linked' },
          }),
        ),
      ),
    ).toMatchObject({ watches: [{ repositoryId: 'linked', status: 'stopped' }] })
    expect(
      JSON.parse(
        decodeToolText(
          await client.callTool({
            name: 'pipeline_watch',
            arguments: { action: 'status', repositoryId: 'repo', runIds: ['7'] },
          }),
        ),
      ),
    ).toMatchObject({ watches: [{ repositoryId: 'repo', status: 'watching' }] })
    for (const arguments_ of [
      { action: 'watch' },
      { action: 'watch', runIds: [] },
      { action: 'watch', runIds: [7] },
      { action: 'invalid' },
    ]) {
      expect(
        (await client.callTool({ name: 'pipeline_watch', arguments: arguments_ })).isError,
      ).toBe(true)
    }
    const resolveSource = vi
      .spyOn(s.pulls, 'watchSource')
      .mockResolvedValue({ repositoryId: 'repo' })
    const directUrl = 'https://github.com/team/project/actions/runs/9'
    const direct = await client.callTool({
      name: 'pipeline_watch',
      arguments: { action: 'watch', url: directUrl },
    })
    expect(direct.isError).not.toBe(true)
    expect(JSON.parse(decodeToolText(direct))).toMatchObject({
      watches: [{ runId: '9', url: directUrl }],
    })
    expect(resolveSource).toHaveBeenCalledWith(
      'https://github.com/team/project/pull/1',
      'repo',
      undefined,
    )
    s.preferences.save({ enablePipelineWatching: false })
    expect(
      decodeToolText(
        await client.callTool({ name: 'pipeline_watch', arguments: { action: 'status' } }),
      ),
    ).toContain('Enable the experimental pipeline watcher')
    expect(
      (
        await fetch(`http://127.0.0.1:${runtime.port}/api/pipeline-watch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ taskId: task.id, action: 'status' }),
        })
      ).status,
    ).toBe(401)
    const pairedToken = 'paired-pipeline-watch-test-token'
    s.devices.add('Paired phone', pairedToken)
    expect(
      (
        await fetch(`http://127.0.0.1:${runtime.port}/api/pipeline-watch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pairedToken}` },
          body: JSON.stringify({ taskId: task.id, action: 'status' }),
        })
      ).status,
    ).toBe(403)
  } finally {
    await client.close()
    await transport?.close()
    await runtime.close()
    await f.cleanup()
  }
})

it.each([
  { readOnly: true, enabled: true },
  { readOnly: false, enabled: false },
])('hides pipeline watches when access or opt-in is absent: %j', async ({ readOnly, enabled }) => {
  const server = taskToolsServer(
    'task',
    1,
    'unused-token',
    '127.0.0.1',
    readOnly,
    false,
    undefined,
    false,
    enabled,
  )
  const client = new Client({ name: 'pipeline-gating-test', version: '1' })
  const transport = new StdioClientTransport({
    command: server.command,
    args: server.args,
    env: { ...server.envValues },
    stderr: 'ignore',
  })
  try {
    await client.connect(transport)
    expect((await client.listTools()).tools.some((tool) => tool.name === 'pipeline_watch')).toBe(
      false,
    )
    expect(
      (
        await client.callTool({
          name: 'pipeline_watch',
          arguments: { action: 'watch', runIds: ['7'] },
        })
      ).isError,
    ).toBe(true)
  } finally {
    await client.close()
    await transport.close()
  }
})

it('rejects subagent and watcher operations from a retired MCP turn', async () => {
  const f = await fixture()
  const token = 'retired-subagent-tools-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const client = new Client({ name: 'retired-parent-tools', version: '1.0.0' })
  let transport: StdioClientTransport | undefined
  let configuration: ReturnType<typeof taskToolsServer> | undefined
  let childId = ''
  try {
    const s = runtime.services
    s.store.update(() => f.workspace)
    s.preferences.save({ enablePipelineWatching: true, enablePullRequestWatching: true })
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        if (run.agent.provider === 'claude') {
          run.onText('Child answer')
          return
        }
        if (!run.taskId) throw new Error('Expected parent')
        configuration = taskToolsServer(
          run.taskId,
          runtime.port,
          token,
          '127.0.0.1',
          false,
          false,
          s.store.task(run.taskId).activeRunId,
          true,
          true,
        )
        await s.pipelineWatch.command({
          taskId: run.taskId,
          parentRunId: s.store.task(run.taskId).activeRunId,
          action: 'status',
        })
        await s.pullRequestWatch.command({
          taskId: run.taskId,
          parentRunId: s.store.task(run.taskId).activeRunId,
          action: 'status',
        })
        childId = s.tasks.subagentSpawn({
          taskId: run.taskId,
          key: 'retired',
          name: 'Child',
          prompt: 'Work',
          provider: 'claude',
        }).id
        await s.tasks.subagentWait(run.taskId, childId)
        run.onText('Parent complete')
      },
    })
    const parent = s.tasks.create({
      title: 'Parent',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Work',
    })
    await (
      await s.tasks.start(parent.id)
    ).done
    if (!configuration) throw new Error('Expected tool configuration')
    transport = new StdioClientTransport({
      command: configuration.command,
      args: configuration.args,
      env: { ...configuration.envValues },
      stderr: 'ignore',
    })
    await client.connect(transport)
    for (const name of ['subagent_list', 'subagent_read', 'subagent_wait', 'subagent_cancel']) {
      const result = await client.callTool({
        name,
        arguments: { id: childId, timeoutMs: 1, parentRunId: s.store.task(parent.id).activeRunId },
      })
      expect(result.isError).toBe(true)
      expect(decodeToolText(result)).toContain('parent turn has ended')
    }
    expect(s.store.task(childId).delegation?.completion).toBe('read')
    for (const name of ['pipeline_watch', 'pull_request_watch']) {
      for (const action of ['watch', 'status', 'stop']) {
        const result = await client.callTool({
          name,
          arguments: {
            action,
            ...(name === 'pipeline_watch' ? { runIds: ['7'] } : {}),
            url: 'https://github.com/team/project/pull/7',
          },
        })
        expect(result.isError).toBe(true)
        expect(decodeToolText(result)).toContain('parent turn has ended')
      }
    }
  } finally {
    await client.close()
    await transport?.close()
    await runtime.close()
    await f.cleanup()
  }
}, 30000)

it('keeps device tools hidden while Device Hub is off', async () => {
  const configuration = taskToolsServer('task', 1, 'unused-token', '127.0.0.1')
  const client = new Client({ name: 'disabled-device-hub-test', version: '1' })
  const transport = new StdioClientTransport({
    command: configuration.command,
    args: configuration.args,
    env: { ...configuration.envValues },
    stderr: 'ignore',
  })
  try {
    await client.connect(transport)
    const names = (await client.listTools()).tools.map((tool) => tool.name)
    expect(names).toContain('browser')
    for (const name of [
      'devices',
      'device',
      'device_install',
      'device_deploy',
      'device_forward',
      'simulator_tap',
      'simulator_swipe',
      'simulator_key',
      'simulator_button',
      'simulator_gesture',
      'simulator_text',
    ])
      expect(names).not.toContain(name)
    expect((await client.callTool({ name: 'devices', arguments: {} })).isError).toBe(true)
  } finally {
    await client.close()
    await transport.close()
  }
})

it('omits host terminal execution under an explicit restricted native sandbox while keeping child controls', async () => {
  const config = taskToolsServer(
    'task',
    1,
    'unused',
    '127.0.0.1',
    false,
    false,
    undefined,
    false,
    false,
    [],
    false,
    'workspace-write',
  )
  const client = new Client({ name: 'sandbox-policy-test', version: '1' })
  const transport = new StdioClientTransport({
    command: config.command,
    args: config.args,
    env: { ...config.envValues },
    stderr: 'ignore',
  })
  try {
    await client.connect(transport)
    const names = (await client.listTools()).tools.map((tool) => tool.name)
    expect(names).toContain('subagent_spawn')
    expect(names).not.toContain('terminal_run')
    expect(names).not.toContain('terminal_input')
    expect(names).not.toContain('terminal_rename')
    expect(
      (await client.callTool({ name: 'terminal_run', arguments: { command: 'fixture' } })).isError,
    ).toBe(true)
  } finally {
    await client.close()
    await transport.close()
  }
})

it('offers linked_projects as a regular task tool and stages scoped General links for the next turn', async () => {
  const f = await fixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'linked-tools-test-owner-token-at-least-32-chars',
    port: 0,
  })
  const client = new Client({ name: 'linked-projects-test', version: '1' })
  let transport: StdioClientTransport | undefined
  try {
    const s = runtime.services
    s.store.update(() => f.workspace)
    const scratch = await s.scratch.ensure()
    const task = s.tasks.create({
      title: 'General',
      repositoryId: scratch.id,
      agentId: 'agent',
      objective: 'Configure linked project',
    })
    const runId = randomUUID()
    s.store.updateTask(task.id, (t) => ({ ...t, status: 'running', activeRunId: runId }))
    const token = s.runCredentials.issue(
      {
        taskId: task.id,
        runId,
        permissions: { provider: 'codex', permission: 'ask' },
        readOnly: false,
        artifacts: false,
        pipelineWatching: false,
        pullRequestWatching: false,
        deviceHub: false,
        memoryScopes: [],
      },
      new AbortController().signal,
    )
    const config = taskToolsServer(task.id, runtime.port, token, '127.0.0.1', false, true, runId)
    transport = new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: { ...config.envValues },
      stderr: 'ignore',
    })
    await client.connect(transport)
    const catalog = (await client.listTools()).tools
    const linkTool = catalog.find((tool) => tool.name === 'linked_projects')
    expect(linkTool?.inputSchema.properties?.action).toEqual({
      type: 'string',
      enum: ['list', 'projects', 'worktrees', 'add'],
    })
    expect(linkTool?.inputSchema.properties).toHaveProperty('checkout')
    expect(linkTool?.inputSchema.properties).toHaveProperty('repositoryId')
    const projects = await client.callTool({
      name: 'linked_projects',
      arguments: { action: 'projects' },
    })
    expect(projects.isError).not.toBe(true)
    expect(JSON.parse(decodeToolText(projects))).toMatchObject({
      projects: [{ id: 'repo', supportsWorktrees: true }],
    })
    expect(
      (
        await client.callTool({
          name: 'linked_projects',
          arguments: { action: 'worktrees', repositoryId: 'repo' },
        })
      ).isError,
    ).not.toBe(true)
    const checkout = {
      id: 'general-link',
      repositoryId: 'repo',
      execution: 'worktree',
      access: 'edit',
      branch: 'feature/general',
    }
    const add = { action: 'add', checkout }
    if (!linkTool) throw new Error('Missing linked_projects schema')
    const validate = new AjvJsonSchemaValidator().getValidator(linkTool.inputSchema)
    for (const input of [
      add,
      { ...add, checkout: JSON.stringify(checkout) },
      { action: 'projects' },
      { action: 'worktrees', repositoryId: 'repo' },
    ]) {
      expect(validate(input).valid).toBe(true)
    }
    for (const input of [
      {},
      { action: 'add' },
      { action: 'worktrees' },
      { ...add, checkout: { ...checkout, access: 'admin' } },
    ]) {
      expect(validate(input).valid).toBe(false)
    }
    expect((await client.callTool({ name: 'linked_projects', arguments: add })).isError).not.toBe(
      true,
    )
    expect(
      (
        await client.callTool({
          name: 'linked_projects',
          arguments: { ...add, checkout: JSON.stringify(checkout) },
        })
      ).isError,
    ).not.toBe(true)
    expect(
      (
        await client.callTool({
          name: 'linked_projects',
          arguments: {
            ...add,
            checkout: JSON.stringify({ ...checkout, baseBranch: null, existingWorktreePath: null }),
          },
        })
      ).isError,
    ).not.toBe(true)
    for (const value of [
      '{broken',
      'null',
      JSON.stringify({ ...checkout, id: '../escape' }),
      JSON.stringify({ ...checkout, access: 'admin' }),
    ]) {
      const result = await client.callTool({
        name: 'linked_projects',
        arguments: { ...add, checkout: value },
      })
      expect(result.isError).toBe(true)
    }
    expect((await client.callTool({ name: 'linked_projects', arguments: add })).isError).not.toBe(
      true,
    )
    expect(s.store.task(task.id).linkedCheckouts).toBeUndefined()
    expect(s.store.task(task.id).pendingLinkedCheckouts).toEqual([checkout])
    expect(
      (
        await client.callTool({
          name: 'linked_projects',
          arguments: { ...add, checkout: { ...checkout, access: 'read-only' } },
        })
      ).isError,
    ).toBe(true)
    expect(
      (
        await client.callTool({
          name: 'linked_projects',
          arguments: { ...add, checkout: { ...checkout, id: 'bad', repositoryId: scratch.id } },
        })
      ).isError,
    ).toBe(true)
    expect(
      (await client.callTool({ name: 'linked_projects', arguments: { action: 'add' } })).isError,
    ).toBe(true)
    const post = (input: unknown, credential = token) =>
      fetch('http://127.0.0.1:' + runtime.port + '/api/linked-projects', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + credential, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      })
    expect((await post({ taskId: 'other', parentRunId: runId, command: add })).status).toBe(403)
    expect((await post({ taskId: task.id, command: add })).status).toBe(403)
    expect((await post({ taskId: task.id, parentRunId: 'wrong', command: add })).status).toBe(403)
    const pendingLinks = s.store.taskSummary(task.id).pendingLinkedCheckouts
    s.preferences.save({ enableLinkedProjectsTool: false })
    const disabledCall = await client.callTool({
      name: 'linked_projects',
      arguments: { action: 'list' },
    })
    expect(disabledCall.isError).toBe(true)
    expect(decodeToolText(disabledCall)).toContain('disabled on this computer')
    expect((await post({ taskId: task.id, parentRunId: runId, command: add })).status).toBe(403)
    expect(s.store.taskSummary(task.id).pendingLinkedCheckouts).toEqual(pendingLinks)
    const disabledClient = new Client({ name: 'disabled-linked-projects-test', version: '1' })
    const disabledTransport = new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: { ...config.envValues, DOVO_TASK_LINKED_PROJECTS_ENABLED: '0' },
      stderr: 'ignore',
    })
    try {
      await disabledClient.connect(disabledTransport)
      expect((await disabledClient.listTools()).tools.map((tool) => tool.name)).not.toContain(
        'linked_projects',
      )
      expect((await disabledClient.listTools()).tools.map((tool) => tool.name)).toContain('todos')
    } finally {
      await disabledClient.close()
      await disabledTransport.close()
    }
    s.preferences.save({ enableLinkedProjectsTool: true })
    expect(
      (await client.callTool({ name: 'linked_projects', arguments: { action: 'list' } })).isError,
    ).not.toBe(true)
    const reader = s.runCredentials.issue(
      {
        taskId: task.id,
        runId,
        permissions: { provider: 'codex', permission: 'read-only' },
        readOnly: true,
        artifacts: false,
        pipelineWatching: false,
        pullRequestWatching: false,
        deviceHub: false,
        memoryScopes: [],
      },
      new AbortController().signal,
    )
    expect(
      (await post({ taskId: task.id, parentRunId: runId, command: { action: 'list' } }, reader))
        .status,
    ).toBe(200)
    expect(
      (await post({ taskId: task.id, parentRunId: runId, command: { action: 'projects' } }, reader))
        .status,
    ).toBe(200)
    expect((await post({ taskId: task.id, parentRunId: runId, command: add }, reader)).status).toBe(
      403,
    )
    // The replaced run credential is rejected even by an already connected MCP transport.
    expect(
      (await client.callTool({ name: 'linked_projects', arguments: { action: 'list' } })).isError,
    ).toBe(true)
  } finally {
    await client.close()
    await transport?.close()
    await rm(runtime.services.scratch.root, { recursive: true, force: true })
    await runtime.close()
    await f.cleanup()
  }
}, 30000)

it('validates encoded Studio and plan metadata before HTTP dispatch', async () => {
  const requests: unknown[] = []
  const http = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = Buffer.concat(chunks).toString()
    requests.push(body ? JSON.parse(body) : null)
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ ok: true }))
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const address = http.address()
  if (!address || typeof address === 'string') throw new Error('No test address')
  const config = taskToolsServer(
    'task',
    address.port,
    'test-token',
    '127.0.0.1',
    false,
    false,
    'run',
    false,
    false,
    [],
    false,
    undefined,
    undefined,
    { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
  )
  const client = new Client({ name: 'encoded-studio-test', version: '1' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      '--import',
      createRequire(import.meta.url).resolve('tsx'),
      fileURLToPath(new URL('./server.ts', import.meta.url)),
    ],
    env: config.envValues,
    stderr: 'ignore',
  })
  try {
    await client.connect(transport)
    const commands = [
      { name: 'studio_threads', part: 'threads', command: { action: 'read', id: 'thread-42' } },
      {
        name: 'studio_automations',
        part: 'automations',
        command: { action: 'run', id: 'workflow-42', requestId: 'run-42' },
      },
      { name: 'studio_browsers', part: 'browsers', command: { action: 'snapshot', id: 'tab-42' } },
      { name: 'studio_diagnostics', part: 'diagnostics', command: { action: 'health' } },
    ]
    for (const { name, part, command } of commands) {
      for (const value of [command, JSON.stringify(command)]) {
        expect(
          (await client.callTool({ name, arguments: { runtimeId: 'runtime-42', command: value } }))
            .isError,
        ).not.toBe(true)
        expect(requests.at(-1)).toEqual({
          taskId: 'task',
          parentRunId: 'run',
          part,
          runtimeId: 'runtime-42',
          command,
        })
      }
      const before = requests.length
      for (const value of [
        { ...command, runtimeId: 'runtime-42' },
        JSON.stringify({ ...command, runtimeId: 'runtime-42' }),
        '{broken',
        'null',
      ]) {
        expect((await client.callTool({ name, arguments: { command: value } })).isError).toBe(true)
      }
      expect(requests).toHaveLength(before)
    }
    const child = { key: 'review-api', name: 'Review API', prompt: 'Review input validation' }
    for (const target of [
      {},
      { checkoutId: 'linked-42' },
      { provider: 'claude' },
      { provider: 'opencode' },
      { provider: 'acp', agentId: 'configured-agent' },
      { agentId: 'configured-agent' },
      { runtimeId: 'runtime-42' },
      { repositoryId: 'repo-42' },
    ]) {
      expect(
        (await client.callTool({ name: 'subagent_spawn', arguments: { ...child, ...target } }))
          .isError,
      ).not.toBe(true)
      expect(requests.at(-1)).toEqual({ ...child, ...target, taskId: 'task', parentRunId: 'run' })
    }
    const beforeChild = requests.length
    for (const target of [
      { provider: 'acp' },
      { agentId: '' },
      { provider: 'claude', permissions: 'read-only' },
      { provider: 'claude', taskId: 'forged-parent', parentRunId: 'forged-attempt' },
    ])
      expect(
        (await client.callTool({ name: 'subagent_spawn', arguments: { ...child, ...target } }))
          .isError,
      ).toBe(true)
    expect(requests).toHaveLength(beforeChild)
    for (const command of [
      { action: 'list' },
      { action: 'set', items: [{ id: 'old', text: 'Keep existing work', status: 'in-progress' }] },
      { action: 'set', items: [] },
    ]) {
      expect((await client.callTool({ name: 'todos', arguments: command })).isError).not.toBe(true)
      expect(requests.at(-1)).toEqual({ taskId: 'task', parentRunId: 'run', command })
    }
    const beforeChecklist = requests.length
    for (const command of [
      {},
      { action: 'set' },
      { action: 'list', items: [] },
      { action: 'set', items: [{ text: 'Bad', status: 'done' }] },
    ])
      expect((await client.callTool({ name: 'todos', arguments: command })).isError).toBe(true)
    expect(requests).toHaveLength(beforeChecklist)
    const plan = {
      action: 'create',
      id: 'review',
      name: 'Review',
      phases: [{ id: 'read', title: 'Read' }],
    }
    for (const phases of [plan.phases, JSON.stringify(plan.phases)]) {
      expect(
        (await client.callTool({ name: 'workflow', arguments: { ...plan, phases } })).isError,
      ).not.toBe(true)
      expect(requests.at(-1)).toEqual({ taskId: 'task', parentRunId: 'run', command: plan })
    }
    const before = requests.length
    for (const phases of ['null', '[]', '{}', '{broken', '[{}]'])
      expect(
        (await client.callTool({ name: 'workflow', arguments: { ...plan, phases } })).isError,
      ).toBe(true)
    expect(requests).toHaveLength(before)

    // Verify subagent_spawn documents reasoning provenance and shared error path appends recovery hint
    const listedTools = (await client.listTools()).tools
    const spawnTool = listedTools.find((tool) => tool.name === 'subagent_spawn')
    const spawnProps = spawnTool?.inputSchema?.properties as
      | Record<string, { description?: string }>
      | undefined
    expect(spawnProps?.reasoning?.description ?? '').toMatch(/reasoning|@/i)
    const badSpawn = await client.callTool({
      name: 'subagent_spawn',
      arguments: { ...child, provider: 'acp' },
    })
    expect(badSpawn.isError).toBe(true)
    const badSpawnContent = Array.isArray(badSpawn.content) ? badSpawn.content : []
    const badSpawnText =
      badSpawnContent.find(
        (item): item is { type: 'text'; text: string } =>
          typeof item === 'object' &&
          item !== null &&
          'type' in item &&
          item.type === 'text' &&
          'text' in item &&
          typeof item.text === 'string',
      )?.text ?? ''
    expect(badSpawnText).toContain('[subagent_spawn]')
    expect(badSpawnText).toContain('tools.search({query:"subagent_spawn"})')
  } finally {
    await client.close()
    await transport.close()
    await new Promise<void>((resolve, reject) =>
      http.close((error) => (error ? reject(error) : resolve())),
    )
  }
})
