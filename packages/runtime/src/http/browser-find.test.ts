import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { chromium } from 'playwright'
import { it, expect, vi } from 'vite-plus/test'
import {
  STUDIO_BROWSER_SCOPE,
  createRuntimeClient,
  remoteBrowserFindResultSchema,
} from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { runtimeIntegration } from '../testing/integration.js'

vi.setConfig(runtimeIntegration)
it('finds literal text in a paired live tab, wraps, clears and rejects stale or invalid requests', async () => {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(
      '<p>A+B</p><p style="display:none">A+B</p><input value="A+B"><p style="margin-top:2000px">a+b</p>',
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture address')
  const url = 'http://127.0.0.1:' + address.port + '/'
  const runtime = await startRuntime({
    databasePath: ':memory:',
    port: 0,
    ownerToken: randomUUID(),
  })
  try {
    const { browsers } = runtime.services
    Object.defineProperty(browsers, 'executable', {
      value: async () => ({ chromium, executablePath: chromium.executablePath() }),
    })
    const taskId = STUDIO_BROWSER_SCOPE,
      tabId = 'find',
      profileId = 'default'
    const id = JSON.stringify([taskId, tabId])
    await browsers.open(id, taskId, profileId, url)
    const session = await browsers['sessions'].get(id)!
    const token = randomUUID()
    runtime.services.devices.add('Phone', token)
    const base = 'http://127.0.0.1:' + runtime.port
    const path = '/api/previews/browser/find'
    const client = createRuntimeClient({ address: base, token })
    const search = (index: number, params: object = {}) =>
      client.request(
        path,
        { taskId, tabId, profileId, url, text: 'a+b', matchCase: false, index, ...params },
        remoteBrowserFindResultSchema,
      )
    expect((await fetch(base + path, { method: 'POST' })).ok).toBe(false)
    expect(await search(0)).toEqual({ active: 1, total: 2, limited: false })
    expect((await search(-1)).active).toBe(2)
    expect(await session.page.evaluate(() => scrollY)).toBeGreaterThan(0)
    expect((await search(2)).active).toBe(1)
    expect((await search(0, { matchCase: true })).total).toBe(1)
    expect(await session.page.evaluate(() => CSS.highlights.has('dovo-remote-find'))).toBe(true)
    expect((await search(0, { text: '' })).total).toBe(0)
    expect(await session.page.evaluate(() => CSS.highlights.has('dovo-remote-find'))).toBe(false)
    await expect(search(0, { url: url + 'stale' })).rejects.toThrow(/page changed/i)
    await expect(search(0, { profileId: 'other' })).rejects.toThrow(/tab is unavailable/i)
    await expect(search(501)).rejects.toThrow(/invalid|expected|index/i)
  } finally {
    await runtime.close()
    server.close()
  }
})
