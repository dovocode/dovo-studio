import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { remoteBrowserHtml } from '../packages/protocol/dist/generated/browser-viewer.js'
import { chromium } from './browser/harness.mjs'

const targetServer = http.createServer((req, res) => {
  if (req.url === '/cancel-test') {
    res.writeHead(401, {
      'Content-Type': 'text/html; charset=utf-8',
      'WWW-Authenticate': 'Basic realm="Cancel Realm"',
    })
    res.end('<html><head><title>401 Cancelled</title></head><body>Unauthorized</body></html>')
    return
  }
  const auth = req.headers.authorization ?? ''
  const expected = `Basic ${Buffer.from('alice:s3cr3t').toString('base64')}`
  if (auth === expected) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(
      '<html><head><title>Signed In OK</title></head><body><h1>Welcome alice</h1></body></html>',
    )
    return
  }
  res.writeHead(401, {
    'Content-Type': 'text/html; charset=utf-8',
    'WWW-Authenticate': 'Basic realm="Staging Admin"',
  })
  res.end('<html><head><title>401 Unauthorized</title></head><body>Unauthorized</body></html>')
})

await new Promise((resolve) => targetServer.listen(0, '127.0.0.1', resolve))
const targetAddr = targetServer.address()
assert(targetAddr && typeof targetAddr === 'object')
const targetPort = targetAddr.port

// Serve host page and WebSocket on the same loopback origin/port (matching Dovo runtime).
const hostServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(
    `<!doctype html><html><body style="margin:0"><iframe id="viewer" style="width:100vw;height:100vh;border:0"></iframe></body></html>`,
  )
})
const wsServer = new WebSocketServer({ server: hostServer })
await new Promise((resolve) => hostServer.listen(0, '127.0.0.1', resolve))
const wsAddr = hostServer.address()
assert(wsAddr && typeof wsAddr === 'object')
const hostUrl = `http://127.0.0.1:${wsAddr.port}/host`
const wsUrl = `ws://127.0.0.1:${wsAddr.port}`

const browser = await chromium.launch()
const targetCtx = await browser.newContext()
const targetPage = await targetCtx.newPage()
const cdp = await targetCtx.newCDPSession(targetPage)

let activeWs = null
let pendingAuth = null
const attempts = new Map()

const sendState = async () => {
  if (!activeWs || activeWs.readyState !== 1) return
  const title = await targetPage.title().catch(() => '')
  activeWs.send(
    JSON.stringify({
      type: 'state',
      url: targetPage.url(),
      title,
      back: false,
      forward: false,
      loading: false,
      editable: false,
    }),
  )
}

cdp.on('Fetch.requestPaused', ({ requestId }) => {
  void cdp.send('Fetch.continueRequest', { requestId }).catch(() => {})
})
cdp.on('Fetch.authRequired', (event) => {
  const challenge = event.authChallenge
  const parsed = new URL(challenge.origin || event.request.url)
  const key = `${challenge.source}:${challenge.origin}:${challenge.realm}`
  const attempt = (attempts.get(key) ?? 0) + 1
  attempts.set(key, attempt)
  const id = randomUUID()
  pendingAuth = { id, requestId: event.requestId, key }
  activeWs?.send(
    JSON.stringify({
      type: 'authChallenge',
      id,
      url: event.request.url,
      origin: challenge.origin,
      host: parsed.hostname,
      port: parsed.port ? Number(parsed.port) : undefined,
      scheme: challenge.scheme,
      realm: challenge.realm,
      isProxy: challenge.source === 'Proxy',
      attempt,
    }),
  )
})
await cdp.send('Fetch.enable', { handleAuthRequests: true, patterns: [{ urlPattern: '*' }] })

wsServer.on('connection', (ws) => {
  activeWs = ws
  void sendState()
  ws.on('message', async (raw) => {
    const msg = JSON.parse(String(raw))
    if (msg.type === 'navigate') {
      void targetPage
        .goto(msg.url)
        .then(() => sendState())
        .catch(() => sendState())
    } else if (msg.type === 'auth' && pendingAuth && pendingAuth.id === msg.id) {
      const current = pendingAuth
      pendingAuth = null
      if (!msg.accept) attempts.delete(current.key)
      ws.send(JSON.stringify({ type: 'authChallengeClosed', id: current.id }))
      await cdp.send('Fetch.continueWithAuth', {
        requestId: current.requestId,
        authChallengeResponse: msg.accept
          ? {
              response: 'ProvideCredentials',
              username: msg.username ?? '',
              password: msg.password ?? '',
            }
          : { response: 'CancelAuth' },
      })
    }
  })
})

try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 760 } })
  page.setDefaultTimeout(20000)
  page.on('console', (m) => {
    if (m.type() === 'error') console.error('[console]', m.text())
  })
  page.on('pageerror', (e) => console.error('[pageerror]', e))
  await page.goto(hostUrl)
  await page.evaluate(
    ({ html, wsUrl }) => {
      window.__STATE_TITLES__ = []
      window.addEventListener('message', (event) => {
        if (event.data?.channel === 'dovo-browser' && event.data?.type === 'state') {
          window.__STATE_TITLES__.push(event.data.title)
        }
      })
      const iframe = document.getElementById('viewer')
      iframe.addEventListener('load', () => {
        iframe.contentWindow.postMessage(
          { channel: 'dovo-browser', type: 'connect', url: wsUrl },
          '*',
        )
      })
      iframe.srcdoc = html
    },
    { html: remoteBrowserHtml, wsUrl },
  )

  const viewer = page.frameLocator('#viewer')
  const address = viewer.locator('#address')
  await address.waitFor()
  await page.waitForFunction(() => {
    const iframe = document.getElementById('viewer')
    const input = iframe?.contentDocument?.getElementById('address')
    return input && !input.disabled
  })

  // 1. Navigate to HTTP Basic Auth protected URL.
  await address.fill(`http://127.0.0.1:${targetPort}/protected`)
  await address.press('Enter')

  // 2. Verify Sign in modal appears with host, Basic scheme, and Staging Admin realm.
  await viewer.locator('#authDialog[open]').waitFor()
  const titleText = await viewer.locator('#authTitle').textContent()
  assert.equal(titleText, `Sign in to 127.0.0.1:${targetPort}`)
  const metaText = await viewer.locator('#authMeta').textContent()
  assert(
    metaText?.includes('Basic authentication') && metaText?.includes('Staging Admin'),
    metaText,
  )
  assert.equal(await viewer.locator('#authWarning').isHidden(), true)

  // 3. Test Show / Hide password toggle.
  await viewer.locator('#authUsername').fill('alice')
  await viewer.locator('#authPassword').fill('wrong-pw')
  await viewer.locator('#authTogglePassword').click()
  assert.equal(await viewer.locator('#authPassword').getAttribute('type'), 'text')
  await viewer.locator('#authTogglePassword').click()
  assert.equal(await viewer.locator('#authPassword').getAttribute('type'), 'password')

  // 4. Submit wrong credentials -> server re-challenges -> retry alert appears (attempt 2).
  await viewer.locator('#submitAuth').click()
  await viewer.locator('#authRetry').waitFor({ state: 'visible' })
  const retryText = await viewer.locator('#authRetry').textContent()
  assert(retryText?.includes('rejected your previous credentials'), retryText)

  // 5. Submit valid credentials -> modal closes, password cleared, authenticated page loads.
  await viewer.locator('#authUsername').fill('alice')
  await viewer.locator('#authPassword').fill('s3cr3t')
  await viewer.locator('#submitAuth').click()
  await viewer.locator('#authDialog[open]').waitFor({ state: 'detached' })
  assert.equal(await viewer.locator('#authPassword').inputValue(), '')
  await page.waitForFunction(() => window.__STATE_TITLES__.includes('Signed In OK'))

  // 6. Navigate to a second realm and click Cancel -> modal closes cleanly and 401 page completes.
  await address.fill(`http://127.0.0.1:${targetPort}/cancel-test`)
  await address.press('Enter')
  await viewer.locator('#authDialog[open]').waitFor()
  const cancelMeta = await viewer.locator('#authMeta').textContent()
  assert(cancelMeta?.includes('Cancel Realm'), cancelMeta)
  await viewer.locator('#cancelAuth').click()
  await viewer.locator('#authDialog[open]').waitFor({ state: 'detached' })
  await page.waitForFunction(() => window.__STATE_TITLES__.includes('401 Cancelled'))

  console.log(
    'PASS: check-browser-auth-popup.mjs (Basic auth sign-in, show/hide toggle, retry alert, success, and cancel verified end-to-end)',
  )
} finally {
  await browser.close()
  wsServer.close()
  hostServer.close()
  targetServer.close()
}
