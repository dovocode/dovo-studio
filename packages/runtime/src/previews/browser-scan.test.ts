import { expect, it, vi } from 'vite-plus/test'
import { chromium, type Browser } from 'playwright'
import { createServer } from 'node:http'
import { decode, STUDIO_BROWSER_SCOPE, type BrowserProfile } from '@dovo/protocol'
import { RemoteBrowsers } from './browser'
import { agentBrowserResultSchema } from './agent-browser'

function managedBrowser(profiles?: () => BrowserProfile[]) {
  // Some test hosts disallow user namespaces. Keep the override inside the fixture.
  const launch = chromium.launch.bind(chromium)
  let browser: Browser | undefined
  const spy = vi.spyOn(chromium, 'launch').mockImplementation(async (options) => {
    browser = await launch({ ...options, chromiumSandbox: false })
    return browser
  })
  const browsers = new RemoteBrowsers(undefined, profiles)
  Object.defineProperty(browsers, 'executable', {
    value: async () => ({ chromium, executablePath: chromium.executablePath() }),
  })
  return {
    browsers,
    get browser() {
      return browser
    },
    async dispose() {
      try {
        await browsers.dispose()
      } finally {
        spy.mockRestore()
      }
    },
  }
}

it('keeps a remote preview if a viewer attaches while automatic close checks playback', async () => {
  const fixture = managedBrowser()
  const { browsers } = fixture
  let resolveActivity!: (playing: boolean) => void
  const activity = new Promise<boolean>((resolve) => {
    resolveActivity = resolve
  })
  let notifyProbe!: () => void
  const probe = new Promise<void>((resolve) => {
    notifyProbe = resolve
  })
  vi.spyOn(browsers, 'activeMedia').mockImplementationOnce(() => {
    notifyProbe()
    return activity
  })
  try {
    await browsers.open('watched-preview', STUDIO_BROWSER_SCOPE)
    const page = fixture.browser?.contexts()[0]?.pages()[0]
    if (!page) throw new Error('Missing browser session')
    const closing = browsers.close('watched-preview', 'requested', true)
    expect(
      await Promise.race([probe.then(() => 'checking playback'), closing.then(() => 'closed')]),
    ).toBe('checking playback')
    const viewer = () => {}
    const detach = await browsers.attach('watched-preview', viewer)
    try {
      resolveActivity(false)
      expect(await closing).toBe(false)
      expect(page.isClosed()).toBe(false)
      await browsers.visibility('watched-preview', viewer, false)
      expect(await browsers.close('watched-preview', 'requested', true)).toBe(true)
      expect(page.isClosed()).toBe(true)
    } finally {
      detach()
    }
  } finally {
    resolveActivity(false)
    await fixture.dispose()
  }
}, 30000)

it.each(['main document', 'embedded frame'] as const)(
  'keeps a preview playing in the %s and still allows explicit close',
  async (media) => {
    const fixture = managedBrowser()
    const { browsers } = fixture
    try {
      await browsers.open('playing-preview', STUDIO_BROWSER_SCOPE)
      const page = fixture.browser?.contexts()[0]?.pages()[0]
      if (!page) throw new Error('Missing browser session')
      expect(await browsers.activeMedia('playing-preview')).toBe(false)
      if (media === 'embedded frame')
        await page.evaluate(() => {
          const frame = document.createElement('iframe')
          frame.srcdoc = '<html><body></body></html>'
          document.body.append(frame)
        })
      const body = (media === 'embedded frame' ? page.frameLocator('iframe') : page).locator('body')
      await body.evaluate(async (element) => {
        const canvas = document.createElement('canvas')
        const video = document.createElement('video')
        video.muted = true
        video.srcObject = canvas.captureStream(2)
        element.append(canvas, video)
        canvas.getContext('2d')?.fillRect(0, 0, 10, 10)
        await video.play()
      })
      expect(await browsers.activeMedia('playing-preview')).toBe(true)
      await browsers.close('playing-preview', 'requested', true)
      expect(page.isClosed()).toBe(false)
      await browsers.close('playing-preview')
      expect(page.isClosed()).toBe(true)

      await browsers.open('idle-preview', STUDIO_BROWSER_SCOPE)
      const idle = fixture.browser?.contexts()[0]?.pages()[0]
      if (!idle) throw new Error('Missing idle browser session')
      await browsers.close('idle-preview', 'requested', true)
      expect(idle.isClosed()).toBe(true)
    } finally {
      await fixture.dispose()
    }
  },
  30000,
)

it('defers automatic preview cleanup while an agent is using the page', async () => {
  const fixture = managedBrowser()
  const { browsers } = fixture
  let finishTitle!: (value: string) => void
  const title = new Promise<string>((resolve) => {
    finishTitle = resolve
  })
  let notifyTitle!: () => void
  const started = new Promise<void>((resolve) => {
    notifyTitle = resolve
  })
  try {
    await browsers.open('agent-preview', STUDIO_BROWSER_SCOPE)
    const page = fixture.browser?.contexts()[0]?.pages()[0]
    if (!page) throw new Error('Missing browser session')
    vi.spyOn(page, 'title').mockImplementationOnce(() => {
      notifyTitle()
      return title
    })
    const command = browsers.agentCommand(
      'worker',
      { action: 'snapshot' },
      () => {},
      'agent-preview',
    )
    void command.catch(() => {})
    try {
      await started
      expect(await browsers.close('agent-preview', 'requested', true)).toBe(false)
      expect(page.isClosed()).toBe(false)
    } finally {
      finishTitle('Agent preview')
    }
    expect(await command).toMatchObject({ ok: true, title: 'Agent preview' })
    expect(await browsers.close('agent-preview', 'requested', true)).toBe(true)
    expect(page.isClosed()).toBe(true)
  } finally {
    finishTitle('Agent preview')
    await fixture.dispose()
  }
}, 30000)

it('applies profile time zones to current and new tabs and reports failed downloads through the agent schema', async () => {
  let profiles: BrowserProfile[] = [{ id: 'work', name: 'Work', timezone: 'Pacific/Auckland' }]
  const fixture = managedBrowser(() => profiles)
  const { browsers } = fixture
  const server = createServer((request, response) => {
    if (request.url === '/download') {
      response.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="report.bin"',
        'Content-Length': '10000000',
      })
      response.write(Buffer.alloc(1024))
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/html' }).end('<a href="/download">Download</a>')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture port')
  const url = `http://127.0.0.1:${address.port}/`
  try {
    await browsers.open('zone-one', STUDIO_BROWSER_SCOPE, 'work', url)
    const first = fixture.browser?.contexts()[0]?.pages()[0]
    if (!first) throw new Error('Missing browser session')
    const zone = () => first.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(await zone()).toBe('Pacific/Auckland')
    profiles = [{ id: 'work', name: 'Work', timezone: 'America/New_York' }]
    await browsers.refreshProfiles()
    expect(await zone()).toBe('America/New_York')
    await browsers.open('zone-two', STUDIO_BROWSER_SCOPE, 'work', url)
    const second = fixture.browser
      ?.contexts()[0]
      ?.pages()
      .find((page) => page !== first)
    expect(await second?.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(
      'America/New_York',
    )
    profiles = [{ id: 'work', name: 'Work' }]
    await browsers.refreshProfiles()
    expect(await zone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
    const downloading = first.waitForEvent('download')
    await first.locator('a').click()
    await (await downloading).cancel()
    await vi.waitFor(async () => {
      const result = decode(
        agentBrowserResultSchema,
        await browsers.agentCommand('worker', { action: 'snapshot' }, () => {}, 'zone-one'),
      )
      expect(result.downloadErrors).toHaveLength(1)
    })
    const observed = decode(
      agentBrowserResultSchema,
      await browsers.agentCommand('worker', { action: 'snapshot' }, () => {}, 'zone-one'),
    )
    expect(observed.downloadErrors?.[0]?.message).toContain('Could not download report.bin')
    expect(observed.timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
  } finally {
    await fixture.dispose()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}, 30000)
