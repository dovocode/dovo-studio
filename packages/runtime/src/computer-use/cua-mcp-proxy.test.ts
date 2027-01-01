import { expect, it, vi } from 'vite-plus/test'
import { createCuaMcpProxy, isDesktopMutatingOrObservingTool } from './cua-mcp-proxy.js'
type Gate = Parameters<typeof createCuaMcpProxy>[0]
type Send = Parameters<typeof createCuaMcpProxy>[1]
const call = (name: string) => ({
  id: 1,
  jsonrpc: '2.0' as const,
  method: 'tools/call',
  params: { name },
})
it('forwards discovery, resources and guides without desktop access', async () => {
  const gate = vi.fn<Gate>()
  const driver = vi.fn<Send>()
  const proxy = createCuaMcpProxy(gate, driver, vi.fn<Send>())
  for (const method of ['tools/list', 'resources/list', 'resources/read'])
    await proxy.request({ ...call(''), method })
  await proxy.request(call('get_guide'))
  expect(driver).toHaveBeenCalledTimes(4)
  expect(gate).not.toHaveBeenCalled()
})
it('blocks unknown and packed calls and explains recovery', async () => {
  const driver = vi.fn<Send>()
  const client = vi.fn<Send>()
  const proxy = createCuaMcpProxy(
    async () => ({ kind: 'locked', recovery: 'device-signed' }),
    driver,
    client,
  )
  for (const name of [
    'unknown_tool',
    'apps',
    'computer',
    'run_script',
    'run_steps',
    'type_text',
    'get_window_state',
  ]) {
    expect(isDesktopMutatingOrObservingTool(name)).toBe(true)
    await proxy.request(call(name))
  }
  expect(driver).not.toHaveBeenCalled()
  expect(JSON.stringify(client.mock.calls)).toContain('paired-device')
})
it('normalizes a driver race and releases the turn', async () => {
  const gate = vi.fn<Gate>(async (action: string) =>
    action === 'acquire'
      ? { kind: 'allowed' as const }
      : { kind: 'locked' as const, recovery: 'remote-desktop' as const },
  )
  const client = vi.fn<Send>()
  const proxy = createCuaMcpProxy(gate, vi.fn<Send>(), client)
  await proxy.request(call('click'))
  await proxy.response({ id: 1, jsonrpc: '2.0', error: { code: -1, message: 'screen_locked' } })
  expect(gate).toHaveBeenCalledWith('locked', 'input', 'click')
  expect(JSON.stringify(client.mock.calls)).toContain('Remote Desktop')
  await proxy.close()
  expect(gate).toHaveBeenLastCalledWith('release')
})

it('attaches full Cua skill lazily once on first desktop tool call and skips if get_guide was called', async () => {
  const gate = vi.fn<Gate>(async () => ({ kind: 'allowed' as const }))
  const client = vi.fn<Send>()
  const loadSkill = vi.fn<() => Promise<string>>(async () => 'Full lazy Cua skill body')
  const proxy = createCuaMcpProxy(gate, vi.fn<Send>(), client, loadSkill)

  await proxy.request({ ...call('list_windows'), id: 10 })
  await proxy.response({
    id: 10,
    jsonrpc: '2.0',
    result: { content: [{ type: 'text', text: 'windows: []' }] },
  })
  expect(loadSkill).toHaveBeenCalledTimes(1)
  expect(client).toHaveBeenLastCalledWith({
    id: 10,
    jsonrpc: '2.0',
    result: {
      content: [
        { type: 'text', text: 'windows: []' },
        { type: 'text', text: 'Full lazy Cua skill body' },
      ],
    },
  })

  await proxy.request({ ...call('list_apps'), id: 11 })
  await proxy.response({
    id: 11,
    jsonrpc: '2.0',
    result: { content: [{ type: 'text', text: 'apps: []' }] },
  })
  expect(loadSkill).toHaveBeenCalledTimes(1)
  expect(client).toHaveBeenLastCalledWith({
    id: 11,
    jsonrpc: '2.0',
    result: { content: [{ type: 'text', text: 'apps: []' }] },
  })

  const loadSkill2 = vi.fn<() => Promise<string>>(async () => 'Should not load')
  const client2 = vi.fn<Send>()
  const proxy2 = createCuaMcpProxy(gate, vi.fn<Send>(), client2, loadSkill2)
  await proxy2.request({ ...call('get_guide'), id: 20 })
  await proxy2.request({ ...call('list_windows'), id: 21 })
  await proxy2.response({
    id: 21,
    jsonrpc: '2.0',
    result: { content: [{ type: 'text', text: 'windows: []' }] },
  })
  expect(loadSkill2).not.toHaveBeenCalled()
})

it('runs the stdio bridge and rotates the loopback token on shutdown', async () => {
  const { spawn } = await import('node:child_process')
  const { createServer } = await import('node:http')
  const { once } = await import('node:events')
  const { createInterface } = await import('node:readline')
  const received: string[] = []
  const server = createServer((req, res) => {
    let body = ''
    req
      .setEncoding('utf8')
      .on('data', (chunk) => {
        body += chunk
      })
      .on('end', () => {
        const { action } = JSON.parse(body)
        received.push(action + ' ' + req.headers.authorization)
        res.end(JSON.stringify({ kind: 'allowed', token: 'rotated' }))
      })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Loopback unavailable')
  const moduleUrl = new URL('./cua-mcp-proxy.ts', import.meta.url)
  const driver =
    "require('node:readline').createInterface({input:process.stdin}).on('line',line=>console.log(JSON.stringify({id:JSON.parse(line).id,jsonrpc:'2.0',result:{}})))"
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import {runCuaMcpProxy} from ${JSON.stringify(moduleUrl.href)};await runCuaMcpProxy()`,
    ],
    {
      env: {
        ...process.env,
        DOVO_CUA_PROXY: JSON.stringify({
          command: process.execPath,
          args: ['-e', driver],
          env: {},
          token: 'initial',
          url: 'http://127.0.0.1:' + address.port,
        }),
      },
    },
  )
  try {
    const closed = once(child, 'close')
    const lines = createInterface({ input: child.stdout })
    child.stdin.write(JSON.stringify(call('click')) + '\n')
    const [line] = await Promise.race([once(lines, 'line'), closed])
    expect(JSON.parse(line)).toMatchObject({ id: 1, result: {} })
    child.stdin.end()
    expect((await closed)[0]).toBe(0)
    expect(received).toEqual([
      'acquire Bearer initial',
      'complete Bearer rotated',
      'release Bearer rotated',
    ])
  } finally {
    child.kill()
    server.close()
  }
})
