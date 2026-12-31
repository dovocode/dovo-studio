import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vite-plus/test'
import { WebSocket, WebSocketServer } from 'ws'
import { STUDIO_BROWSER_SCOPE } from '@dovo/protocol'
import { DesktopBrowserStream } from './desktop-browser-stream.js'
import { BrowserLiveTools } from './browser-live-tools.js'
import type { BrowserOutput } from './browser.js'

it('streams a live desktop tab over CDP, forwards inputs, and never closes or resizes the host tab', async ({
  onTestFinished,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'dovo-desktop-stream-'))
  const token = 'b'.repeat(64)
  const receivedMethods: string[] = []
  let activeClient: WebSocket | undefined

  const server = createServer((req, res) => {
    if (req.url === `/${token}/json`) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify([
          { id: '1', type: 'page', title: 'KLIPY Partner', url: 'https://partner.klipy.com/' },
        ]),
      )
      return
    }
    res.writeHead(404).end()
  })
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (client) => {
      activeClient = client
      client.on('message', (raw) => {
        const text = (
          Array.isArray(raw) ? Buffer.concat(raw) : Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
        ).toString('utf8')
        const msg = JSON.parse(text) as {
          id: number
          method: string
          params?: Record<string, unknown>
        }
        receivedMethods.push(msg.method)
        let result: unknown = {}
        if (msg.method === 'Page.getLayoutMetrics') {
          result = { cssLayoutViewport: { clientWidth: 1440, clientHeight: 900 } }
        } else if (msg.method === 'Page.getNavigationHistory') {
          result = {
            currentIndex: 0,
            entries: [{ id: 1, url: 'https://partner.klipy.com/', title: 'KLIPY Partner' }],
          }
        } else if (msg.method === 'Page.captureScreenshot') {
          result = { data: Buffer.from('jpeg-sharp').toString('base64') }
        } else if (msg.method === 'Runtime.evaluate') {
          const expr = typeof msg.params?.expression === 'string' ? msg.params.expression : ''
          if (expr.includes('elementFromPoint')) {
            result = {
              result: {
                value: {
                  pageUrl: 'https://partner.klipy.com/',
                  linkUrl: 'https://partner.klipy.com/keys',
                  editable: false,
                },
              },
            }
          } else if (expr.includes('document.querySelector(')) {
            result = { result: { value: 'Deploy: Healthy' } }
          } else {
            result = {
              result: {
                value: {
                  url: 'https://partner.klipy.com/',
                  title: 'KLIPY Partner',
                  editable: true,
                  audible: true,
                },
              },
            }
          }
        } else if (msg.method === 'Page.startScreencast') {
          setTimeout(() => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(
                JSON.stringify({
                  method: 'Page.screencastFrame',
                  params: {
                    data: Buffer.from('jpeg-live').toString('base64'),
                    sessionId: 42,
                    metadata: { deviceWidth: 1440, deviceHeight: 900 },
                  },
                }),
              )
            }
          }, 10)
        }
        client.send(JSON.stringify({ id: msg.id, result }))
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing mock server address')

  const previousDistribution = process.env.DOVO_RELEASE_DISTRIBUTION
  const previousDatabase = process.env.DOVO_DATABASE_PATH
  process.env.DOVO_RELEASE_DISTRIBUTION = 'desktop'
  process.env.DOVO_DATABASE_PATH = join(directory, 'runtime.sqlite')
  writeFileSync(
    join(directory, 'desktop-browser-host.json'),
    JSON.stringify({
      pid: process.pid,
      targets: [
        {
          taskId: STUDIO_BROWSER_SCOPE,
          tabId: 'tab-mac-1',
          profileId: 'default',
          endpoint: `ws://127.0.0.1:${address.port}/${token}/devtools/page/1`,
        },
        {
          taskId: STUDIO_BROWSER_SCOPE,
          tabId: 'tab-private',
          profileId: 'private-11111111-2222-3333-4444-555555555555',
          endpoint: `ws://127.0.0.1:${address.port}/${token}/devtools/page/2`,
        },
      ],
    }),
  )

  const liveTools = new BrowserLiveTools()
  liveTools.enableRewind('desktop:tab-mac-1', false)
  liveTools.upsertRegionBinding({
    id: 'region-1',
    url: 'https://partner.klipy.com/',
    profileId: 'default',
    isPrivate: false,
    selector: '.deploy-status',
    anchorText: 'Deploy',
    status: 'active',
  })
  const stream = new DesktopBrowserStream(liveTools)
  onTestFinished(async () => {
    await stream.closeAll()
    wss.close()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    if (previousDistribution === undefined) delete process.env.DOVO_RELEASE_DISTRIBUTION
    else process.env.DOVO_RELEASE_DISTRIBUTION = previousDistribution
    if (previousDatabase === undefined) delete process.env.DOVO_DATABASE_PATH
    else process.env.DOVO_DATABASE_PATH = previousDatabase
    rmSync(directory, { recursive: true, force: true })
  })

  // Private desktop tabs cannot be opened via studio streaming.
  await expect(stream.open('desktop:tab-private')).rejects.toThrow(/not open/i)

  const opened = await stream.open('desktop:tab-mac-1')
  expect(opened).toEqual({ url: 'https://partner.klipy.com/', title: 'KLIPY Partner' })

  const messages: BrowserOutput[] = []
  const detach = await stream.attach('desktop:tab-mac-1', (msg) => messages.push(msg))

  await expect.poll(() => messages.some((m) => m.type === 'state')).toBe(true)
  await expect.poll(() => messages.some((m) => m.type === 'frame')).toBe(true)
  // Acknowledge the frame on viewer receipt and test adaptive latency tiering (#66).
  stream.ackViewerFrame('desktop:tab-mac-1')
  stream.observeDelivery('desktop:tab-mac-1', 260)
  expect(messages.find((m) => m.type === 'state')).toMatchObject({
    url: 'https://partner.klipy.com/',
    title: 'KLIPY Partner',
    editable: true,
    loadProgress: 1,
    audible: true,
  })
  expect(messages.find((m) => m.type === 'frame')).toMatchObject({
    width: 1440,
    height: 900,
  })

  // Plain resize must never mutate the desktop window's device metrics.
  await stream.input('desktop:tab-mac-1', { type: 'resize', width: 390, height: 700 }, () => {})
  await stream.input(
    'desktop:tab-mac-1',
    { type: 'pointer', pointerType: 'mouse', phase: 'down', x: 100, y: 120, button: 'left' },
    () => {},
  )
  await stream.input('desktop:tab-mac-1', { type: 'text', text: 'hello' }, () => {})
  await stream.input(
    'desktop:tab-mac-1',
    { type: 'contextMenuHitTest', requestId: 'ctx-1', x: 50, y: 60 },
    () => {},
  )

  expect(receivedMethods).toContain('Page.startScreencast')
  expect(receivedMethods).toContain('Page.screencastFrameAck')
  expect(receivedMethods).toContain('Input.dispatchMouseEvent')
  expect(receivedMethods).toContain('Input.insertText')
  expect(receivedMethods).not.toContain('Emulation.setDeviceMetricsOverride')
  expect(messages.find((m) => m.type === 'contextMenu')).toMatchObject({
    requestId: 'ctx-1',
    linkUrl: 'https://partner.klipy.com/keys',
  })

  // Explicit phone layout (#67), zoom (#68), dialog/mute & unsupported-action notices (#69).
  await stream.input(
    'desktop:tab-mac-1',
    { type: 'phoneLayout', enabled: true, width: 390, height: 844 },
    () => {},
  )
  await stream.input('desktop:tab-mac-1', { type: 'zoom', direction: 'in' }, () => {})
  await stream.input('desktop:tab-mac-1', { type: 'mute', muted: true }, () => {})
  await stream.input('desktop:tab-mac-1', { type: 'stop' }, () => {})
  await stream.input('desktop:tab-mac-1', { type: 'dialog', accept: true }, () => {})
  await stream.input(
    'desktop:tab-mac-1',
    { type: 'printPdf', requestId: '00000000-0000-4000-8000-000000000001' },
    () => {},
  )
  expect(receivedMethods).toContain('Emulation.setDeviceMetricsOverride')
  expect(receivedMethods).toContain('Emulation.setPageScaleFactor')
  expect(receivedMethods).toContain('Page.stopLoading')
  expect(receivedMethods).toContain('Page.handleJavaScriptDialog')
  expect(messages.some((m) => m.type === 'notice' && /Print to PDF/i.test(m.message))).toBe(true)

  // Tab Rewind recorded streamed frames and region bindings sampled live DOM text.
  const rewind = liveTools.inspectRewind('desktop:tab-mac-1')
  expect(rewind.frames.length).toBeGreaterThan(0)
  expect(rewind.frames[0]?.dataUrl).toMatch(/^data:image\/jpeg;base64,/)
  await stream.sampleRegionBindings()
  expect(liveTools.listRegionBindings()[0]?.lastText).toBe('Deploy: Healthy')

  // Detaching the last viewer clears phone layout/zoom, stops screencasting, and never closes the tab.
  detach()
  await expect.poll(() => activeClient?.readyState === WebSocket.CLOSED).toBe(true)
  expect(receivedMethods).toContain('Emulation.clearDeviceMetricsOverride')
  expect(receivedMethods).toContain('Page.stopScreencast')
  expect(receivedMethods).not.toContain('Page.close')
})
