import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { Browser, Page, Route } from 'playwright'
import type { CheckpointAppFrame, CheckpointAppInput, CheckpointAppRequest } from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { archiveGitTree } from '../jobs/isolate-regression.js'

const exec = promisify(execFile)
const lifetimeSeconds = 600
const viewport = { width: 390, height: 600 }
const origin = 'http://checkpoint.invalid'
const dockerHost = '--host=unix:///var/run/docker.sock'
export function checkpointAppsEnabled() {
  return process.platform === 'linux' && process.env.DOVO_CHECKPOINT_APPS === '1'
}

type Selection = Pick<CheckpointAppRequest, 'taskId' | 'turnId' | 'revision'>
function keyOf({ taskId, turnId, revision }: Selection) {
  return JSON.stringify([taskId, turnId, revision])
}

// The only HTTP client that can reach the app runs inside its network namespace.
// Transport HTTP bodies over stdin/stdout. No host port, user profile or runtime token.
const relay = `
const http = require('node:http')
const chunks = []
process.stdin.on('data', chunk => chunks.push(chunk)).on('end', () => {
  const {path, method, headers, body} = JSON.parse(Buffer.concat(chunks).toString())
  const req = http.request({host:'127.0.0.1', port:3000, path, method, headers}, res => {
    process.stdout.write(res.statusCode + ' ' + (res.headers['content-type'] || 'application/octet-stream') + '\\n')
    res.pipe(process.stdout)
  })
  req.on('error', () => process.exit(1))
  req.end(Buffer.from(body, 'base64'))
})
`

// Runs inside the same offline container as a project-supplied preview.
const staticServer = `
const { createServer } = require('node:http')
const { realpathSync, readFileSync } = require('node:fs')
const { extname, resolve } = require('node:path')
const root = resolve(process.argv[1])
const mime = { '.js':'text/javascript', '.mjs':'text/javascript', '.html':'text/html', '.css':'text/css', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.json':'application/json', '.woff2':'font/woff2' }
createServer((req,res)=>{
  try {
    const path = decodeURIComponent(new URL(req.url,'http://localhost').pathname)
    const file = realpathSync(resolve(root, '.' + (path==='/'?'/index.html':path)))
    const type = mime[extname(file)]
    if (type && file.startsWith(root+'/') && file.startsWith('/work/') && req.method==='GET'){
      res.setHeader('content-type',type)
      return res.end(readFileSync(file))
    }
  } catch {}
  res.writeHead(404).end()
}).listen(3000,'127.0.0.1')
`

async function auditViewports(page: Page) {
  const results = []
  try {
    for (const size of [viewport, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size)
      await page.screenshot({ type: 'jpeg', quality: 30, timeout: 4000 })
      const buttons = page.getByRole('button')
      const width = await page.locator('html').evaluate((node) => node.scrollWidth)
      results.push({
        width: size.width,
        overflow: Math.max(0, width - size.width),
        controls: await buttons.count(),
        unnamedButtons: await page.getByRole('button', { name: '', exact: true }).count(),
      })
    }
    return results
  } finally {
    await page.setViewportSize(viewport)
  }
}

class CheckpointApp {
  readonly sessionId = randomUUID()
  readonly expiresAt = new Date(Date.now() + lifetimeSeconds * 1000).toISOString()
  private readonly name = 'dovo-preview-' + this.sessionId
  private readonly controller = new AbortController()
  private browser?: Browser
  private pending = 0
  private lastResponse = 0
  private sequence = 0
  private active = false
  private readonly ready: Promise<Page>
  private readonly timer: NodeJS.Timeout
  private closing?: Promise<void>

  constructor(
    cwd: string,
    revision: string,
    private readonly release: () => void,
  ) {
    this.timer = setTimeout(() => void this.close(), lifetimeSeconds * 1000).unref()
    this.ready = this.launch(cwd, revision)
    void this.ready.catch(() => this.close())
  }

  private async docker(args: string[], input?: Buffer) {
    const run = exec('docker', [dockerHost, ...args], {
      // Wait for Docker to finish creating the named container before cleanup can remove it.
      signal: args[0] === 'run' ? undefined : this.controller.signal,
      encoding: 'buffer',
      timeout: 10000,
      maxBuffer: 4 * 1024 * 1024,
    })
    run.child.stdin?.on('error', () => {}).end(input)
    return (await run).stdout
  }

  private async serve(route: Route) {
    const request = route.request()
    const url = new URL(request.url())
    const body = request.postDataBuffer()
    if (url.origin !== origin || this.pending >= 8 || (body?.length ?? 0) > 512 * 1024)
      return route.abort()
    this.pending++
    try {
      const headers = request.headers()
      const payload = {
        path: url.pathname + url.search,
        method: request.method(),
        headers: { 'content-type': headers['content-type'], accept: headers.accept },
        body: body?.toString('base64') ?? '',
      }
      const result = await this.docker(
        ['exec', '-i', this.name, 'node', '-e', relay],
        Buffer.from(JSON.stringify(payload)),
      )
      const line = result.indexOf(10)
      if (line < 4 || line > 512) throw new Error('Invalid response')
      const status = Number(result.subarray(0, 3).toString())
      if (!Number.isInteger(status) || status < 200 || status > 599)
        throw new Error('Invalid status')
      await route.fulfill({
        status,
        body: result.subarray(line + 1),
        contentType: result.subarray(4, line).toString(),
        headers: {
          'Content-Security-Policy':
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'none'; form-action 'self'; base-uri 'none'; object-src 'none'; worker-src 'none'",
          'Cache-Control': 'no-store',
        },
      })
    } catch {
      await route.abort().catch(() => {})
    } finally {
      this.pending--
      this.lastResponse = Date.now()
    }
  }

  private async launch(cwd: string, revision: string) {
    const { signal } = this.controller
    const archive = await archiveGitTree(cwd, revision, signal).catch(() => {
      throw new HttpError(
        422,
        'The saved Git archive must be available locally and fit within 16 MiB.',
      )
    })
    const image = process.env.DOVO_CHECKPOINT_APP_IMAGE || 'node:26.13.1-trixie-slim'
    try {
      await this.docker([
        'run',
        '--name',
        this.name,
        '--pull=never',
        '--rm',
        '--detach',
        '--init',
        '--log-driver=none',
        '--network=none',
        '--read-only',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--user=node',
        '--memory=512m',
        '--cpus=1',
        '--pids-limit=64',
        '--tmpfs',
        '/work:rw,mode=1777,size=64m',
        '--workdir=/work',
        '--env',
        'PORT=3000',
        '--entrypoint',
        'sleep',
        image,
        String(lifetimeSeconds),
      ])
      await this.docker(['exec', '-i', this.name, 'tar', '--no-same-owner', '-xf', '-'], archive)
    } catch {
      throw new HttpError(
        503,
        'Check local Docker, the checkpoint app image and the saved archive.',
      )
    }
    const exists = (file: string) =>
      this.docker(['exec', this.name, 'test', '-f', file]).then(
        () => true,
        () => false,
      )
    if (await exists('dovo-preview.mjs')) {
      await this.docker(['exec', '-d', this.name, 'node', 'dovo-preview.mjs'])
    } else {
      const root = (await exists('dist/index.html'))
        ? 'dist'
        : (await exists('index.html'))
          ? '.'
          : undefined
      if (!root) throw new HttpError(422, 'Save dovo-preview.mjs, dist/index.html or index.html.')
      await this.docker(['exec', '-d', this.name, 'node', '-e', staticServer, root])
    }
    try {
      const { chromium } = await import('playwright')
      signal.throwIfAborted()
      this.browser = await chromium.launch({
        executablePath: process.env.DOVO_BROWSER_EXECUTABLE || chromium.executablePath(),
        chromiumSandbox: true,
        headless: true,
        timeout: 10000,
        args: [
          '--host-resolver-rules=MAP * ~NOTFOUND',
          '--proxy-server=http://unreachable.invalid:9',
          '--proxy-bypass-list=<-loopback>',
          '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        ],
      })
    } catch {
      throw new HttpError(
        503,
        'The runtime needs a locally installed, sandboxed Chromium for app previews.',
      )
    }
    signal.throwIfAborted()
    const context = await this.browser.newContext({
      viewport,
      acceptDownloads: false,
      serviceWorkers: 'block',
    })
    const page = await context.newPage()
    context.on('page', (popup) => {
      void popup.close().catch(() => {})
    })
    await context.routeWebSocket('**/*', (ws) => ws.close())
    await context.route('**/*', (route) => this.serve(route).catch(() => {}))
    page.setDefaultTimeout(5000)
    const deadline = Date.now() + 10000
    do {
      signal.throwIfAborted()
      const response = await page
        .goto(origin, { waitUntil: 'domcontentloaded', timeout: 4000 })
        .catch(() => undefined)
      if (response) {
        if (!response.ok())
          throw new HttpError(422, 'The preview home page returned HTTP ' + response.status() + '.')
        return page
      }
      await delay(200, undefined, { signal })
    } while (Date.now() < deadline)
    throw new HttpError(
      422,
      'Start an HTTP app on port 3000 from dovo-preview.mjs within ten seconds.',
    )
  }

  async frame(request: CheckpointAppRequest): Promise<CheckpointAppFrame> {
    const page = await this.ready
    if (this.active) throw new HttpError(409, 'This preview is busy. Refresh the view.')
    this.active = true
    try {
      let audit: CheckpointAppFrame['audit']
      if (request.action === 'interact') {
        if (request.sequence !== this.sequence)
          throw new HttpError(409, 'This preview changed. Refresh before interacting.')
        this.sequence++
        if (request.input.kind === 'audit') audit = await auditViewports(page)
        else await interact(page, request.input)
      }
      const deadline = Date.now() + 2000
      do {
        await delay(80, undefined, { signal: this.controller.signal })
      } while ((this.pending || Date.now() - this.lastResponse < 75) && Date.now() < deadline)
      const image = await page.screenshot({ type: 'jpeg', quality: 82, timeout: 4000 })
      return {
        sessionId: this.sessionId,
        expiresAt: this.expiresAt,
        sequence: this.sequence,
        audit,
        ...viewport,
        title: (await page.title()).slice(0, 150),
        image: image.toString('base64'),
      }
    } finally {
      this.active = false
    }
  }

  close() {
    this.closing ??= this.dispose()
    return this.closing
  }

  private async dispose() {
    this.controller.abort()
    clearTimeout(this.timer)
    await this.ready.catch(() => {})
    await Promise.all([
      this.browser?.close().catch(() => {}),
      exec('docker', [dockerHost, 'rm', '-f', this.name], { timeout: 5000 }).catch(() => {}),
    ])
    this.release()
  }
}

async function interact(page: Page, input: CheckpointAppInput) {
  switch (input.kind) {
    case 'click':
      return page.mouse.click(
        Math.min(viewport.width - 1, input.x * viewport.width),
        Math.min(viewport.height - 1, input.y * viewport.height),
      )
    case 'text':
      return page.keyboard.insertText(input.text)
    case 'key':
      return page.keyboard.press(input.key)
    case 'scroll':
      return page.mouse.wheel(0, input.direction === 'down' ? 400 : -400)
  }
}

export class CheckpointApps {
  private sessions = new Map<string, CheckpointApp>()
  private closed = false

  session(selection: Selection) {
    const app = this.sessions.get(keyOf(selection))
    return app ? { sessionId: app.sessionId, expiresAt: app.expiresAt } : undefined
  }

  async handle(request: CheckpointAppRequest, cwd?: string) {
    const key = keyOf(request)
    let app = this.sessions.get(key)
    if (request.action === 'stop') {
      if (app?.sessionId === request.sessionId) await app.close()
      return { stopped: true }
    }
    if (this.closed) throw new HttpError(503, 'Runtime is shutting down.')
    if (request.action === 'start' && !app && cwd) {
      if (this.sessions.size >= 2)
        throw new HttpError(409, 'Two previews are running. Stop one or wait for it to expire.')
      app = new CheckpointApp(cwd, request.revision, () => this.sessions.delete(key))
      this.sessions.set(key, app)
    }
    if (!app || ('sessionId' in request && app.sessionId !== request.sessionId))
      throw new HttpError(409, 'This preview ended. Reopen checkpoint review.')
    try {
      return await app.frame(request)
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) throw error
      await app.close()
      if (error instanceof HttpError) throw error
      throw new HttpError(
        422,
        'The app preview stopped. Check the saved server and restart the preview.',
      )
    }
  }

  async close() {
    this.closed = true
    await this.stopAll()
  }

  async stopAll() {
    await Promise.all([...this.sessions.values()].map((app) => app.close()))
  }
}
