import { compiledThemes } from '../packages/design/dist/index.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, extname, resolve, sep } from 'node:path'
import { chromium } from 'playwright'

const requireFromDesignSystem = createRequire(
  new URL('../apps/design-system/package.json', import.meta.url),
)
const axeSource = await readFile(
  requireFromDesignSystem.resolve('axe-core', {
    paths: [dirname(requireFromDesignSystem.resolve('@storybook/addon-a11y/package.json'))],
  }),
  'utf8',
)

const output = new URL('../apps/site/out/', import.meta.url).pathname
const mime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
}
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url ?? '/', 'http://localhost').pathname
  const file = resolve(output, `.${pathname}`, pathname.endsWith('/') ? 'index.html' : '')
  if (!file.startsWith(resolve(output) + sep)) {
    response.writeHead(403).end()
    return
  }
  try {
    const body = await readFile(file)
    response
      .writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' })
      .end(body)
  } catch {
    response.writeHead(404).end()
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
assert.ok(address && typeof address === 'object')
const origin = `http://127.0.0.1:${address.port}`
const browser = await chromium.launch({
  headless: true,
  args: [
    // Large full-page captures exceed SwiftShader's compositor surface limit; keep WebGL on it.
    '--disable-gpu-compositing',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
  ],
})
const release = (tag, date, extra = {}) => ({
  tag_name: tag,
  html_url: `https://github.com/dovocode/dovo-studio/releases/tag/${tag}`,
  published_at: date,
  draft: false,
  prerelease: true,
  ...extra,
})
try {
  const page = await browser.newPage()
  const errors = []
  let homeCssBytes = 0
  let recordingHomeCss = false
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', async (response) => {
    if (!recordingHomeCss) return
    if (response.url().endsWith('.css')) {
      const body = await response.body().catch(() => null)
      if (body) homeCssBytes += body.byteLength
    }
  })
  await page.route('https://api.github.com/repos/dovocode/dovo-studio/releases?*', (route) =>
    route.fulfill({
      json: [
        release('v0.0.9-nightly.1', '2026-10-01T00:00:00Z'),
        release('v0.0.9-nightly.2', '2026-10-02T00:00:00Z'),
        release('v0.0.9-nightly.3', '2026-10-03T00:00:00Z', { draft: true }),
        release('v0.0.9-nightly.4', '2026-10-04T00:00:00Z', { html_url: 'https://example.com' }),
        release('v0.0.9', '2026-10-05T00:00:00Z', { prerelease: false }),
        null,
      ],
    }),
  )
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  for (const width of [320, 375, 640, 768, 1440]) {
    const height = width === 640 ? 360 : 900
    await page.setViewportSize({ width, height })
    for (const route of ['/', '/download/', '/docs/', '/privacy/']) {
      await page.goto(origin + route)
      await page.getByRole('heading', { level: 1 }).waitFor()
      if (route !== '/privacy/') {
        const command = await page.locator('#server .command-panel pre').textContent()
        assert.match(command, /--channel stable --host 0\.0\.0\.0/)
        execFileSync('bash', ['-n', '-c', command])
      }
      if (route === '/download/' || route === '/docs/') {
        const homebrew = page.locator('#homebrew')
        for (const pre of await homebrew.locator('pre').all()) {
          const commands = await pre.textContent()
          assert.match(
            commands,
            /brew tap dovocode\/studio https:\/\/github.com\/dovocode\/dovo-studio/,
          )
          execFileSync('bash', ['-n', '-c', commands])
        }
        assert.match(
          await homebrew.getByLabel('Desktop app Homebrew commands', { exact: true }).textContent(),
          /brew install --cask dovocode\/studio\/dovo-studio$/,
        )
        assert.equal(
          (await page
            .getByRole('link', { name: /custom Connect.*artifact store.*instructions/i })
            .count()) +
            (await page
              .getByRole('link', { name: /Custom Connect.*artifact store setup commands/ })
              .count()),
          1,
        )
      }
      const bodyBg = await page.evaluate(() => {
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = getComputedStyle(document.body).backgroundColor
        ctx.fillRect(0, 0, 1, 1)
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
        return [r, g, b]
      })
      const expectedHex = compiledThemes.dovo.dark.hex.background
      const expectedRgb = [
        parseInt(expectedHex.slice(1, 3), 16),
        parseInt(expectedHex.slice(3, 5), 16),
        parseInt(expectedHex.slice(5, 7), 16),
      ]
      for (let i = 0; i < 3; i++) {
        assert.ok(
          Math.abs(bodyBg[i] - expectedRgb[i]) <= 2,
          `Expected body background channel ${i} near ${expectedRgb[i]}, got ${bodyBg[i]}`,
        )
      }
      if (route === '/' || route === '/download/') {
        const mobile = page.getByRole('region', { name: 'Mobile availability' })
        assert.equal(await mobile.getByText('Work in progress', { exact: true }).isVisible(), true)
        assert.equal(await mobile.getByText('Coming soon', { exact: true }).isVisible(), true)
      }

      assert.equal(
        await page.locator('link[rel="canonical"]').getAttribute('href'),
        'https://dovo.studio' + route,
      )
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        true,
        `${route} overflows at ${width}x${height}`,
      )
      if (width === 320 || width === 375) {
        const headerOverlap = await page.evaluate(() => {
          const brand = document.querySelector('.site-header .brand')?.getBoundingClientRect()
          const nav = document.querySelector('.site-header nav')?.getBoundingClientRect()
          if (!brand || !nav) return null
          const sameRow = Math.abs(brand.top - nav.top) < Math.min(brand.height, nav.height)
          if (sameRow && nav.left < brand.right + 6) {
            return { brandRight: Math.round(brand.right), navLeft: Math.round(nav.left) }
          }
          return null
        })
        assert.equal(
          headerOverlap,
          null,
          `${route} header brand and nav collide at ${width}px: ${JSON.stringify(headerOverlap)}`,
        )
        const clippedToolbarButtons = await page.evaluate(() =>
          Array.from(document.querySelectorAll('.command-panel')).flatMap((panel) => {
            const pr = panel.getBoundingClientRect()
            return Array.from(panel.querySelectorAll('.command-toolbar button'))
              .filter((btn) => {
                const br = btn.getBoundingClientRect()
                return br.width > 0 && (br.right > pr.right + 1 || br.left < pr.left - 1)
              })
              .map((btn) => ({
                text: btn.textContent?.trim() ?? '',
                btnRight: Math.round(btn.getBoundingClientRect().right),
                panelRight: Math.round(pr.right),
              }))
          }),
        )
        assert.deepEqual(
          clippedToolbarButtons,
          [],
          `${route} clips command toolbar buttons at ${width}px`,
        )
      }
      if (width === 1440) {
        const undersizedLinks = await page.evaluate(() => {
          const selectors = 'header a, footer a, .docs-nav a, .text-link, .hero-explore'
          return Array.from(document.querySelectorAll(selectors))
            .filter((el) => {
              const rect = el.getBoundingClientRect()
              return rect.width > 0 && rect.height > 0 && rect.height < 24
            })
            .map((el) => ({
              text: el.textContent?.trim() ?? '',
              height: Math.round(el.getBoundingClientRect().height * 10) / 10,
            }))
        })
        assert.deepEqual(undersizedLinks, [], `${route} has standalone links under 24px tall`)
      }
    }
  }
  await page.goto(origin + '/')
  await page.getByRole('link', { name: 'Get Dovo Studio' }).click()
  await page.getByRole('button', { name: /Nightly Try/ }).click()
  assert.match(
    await page.getByLabel('Desktop app Homebrew commands', { exact: true }).textContent(),
    /brew install --cask dovocode\/studio\/dovo-studio-nightly$/,
  )
  assert.match(
    await page.getByLabel('Server only Homebrew commands', { exact: true }).textContent(),
    /dovo-server-nightly service install --host 0\.0\.0\.0\ndovo-server-nightly pair$/,
  )
  const latest = page.getByRole('link', { name: /Latest nightly: 0.0.9-nightly.2/ })
  await latest.waitFor()
  assert.equal(
    await latest.getAttribute('href'),
    'https://github.com/dovocode/dovo-studio/releases/tag/v0.0.9-nightly.2',
  )
  assert.equal(
    await page.getByRole('link', { name: /View Windows nightlies/ }).getAttribute('href'),
    await latest.getAttribute('href'),
  )
  await page.getByRole('button', { name: /Stable Recommended/ }).click()
  assert.equal(
    await page.getByRole('link', { name: /View macOS downloads/ }).getAttribute('href'),
    'https://github.com/dovocode/dovo-studio/releases/latest',
  )
  await page.unroute('https://api.github.com/repos/dovocode/dovo-studio/releases?*')
  await page.route('https://api.github.com/repos/dovocode/dovo-studio/releases?*', (route) =>
    route.fulfill({
      json: [
        release('v0.0.9-nightly.1', '2026-10-01T00:00:00Z', {
          assets: [{ name: 'nightly-mac.yml' }, { name: 'nightly.yml' }],
        }),
        release('v0.0.9-nightly.2', '2026-10-02T00:00:00Z', {
          assets: [{ name: 'nightly-mac.yml' }, { name: 'nightly-linux.yml' }],
        }),
      ],
    }),
  )
  await page.reload()
  await page.getByRole('button', { name: /Nightly Try/ }).click()
  await page.getByRole('link', { name: /Latest nightly: 0.0.9-nightly.2/ }).waitFor()
  assert.equal(
    await page.getByRole('link', { name: /View macOS nightlies/ }).getAttribute('href'),
    'https://github.com/dovocode/dovo-studio/releases/tag/v0.0.9-nightly.2',
  )
  assert.equal(
    await page.getByRole('link', { name: /View Windows nightlies/ }).getAttribute('href'),
    'https://github.com/dovocode/dovo-studio/releases/tag/v0.0.9-nightly.1',
  )
  await page.unroute('https://api.github.com/repos/dovocode/dovo-studio/releases?*')
  await page.route('https://api.github.com/repos/dovocode/dovo-studio/releases?*', (route) =>
    route.fulfill({ status: 403, json: { message: 'API rate limit exceeded' } }),
  )
  await page.reload()
  await page.getByRole('button', { name: /Nightly Try/ }).click()
  await page.getByText('The latest nightly could not be loaded.', { exact: false }).waitFor()
  assert.equal(
    await page.getByRole('link', { name: /View Linux nightlies/ }).getAttribute('href'),
    'https://github.com/dovocode/dovo-studio/releases?q=nightly&expanded=true',
  )
  await page.goto(origin + '/docs/')
  const homebrew = page.locator('#homebrew')
  await homebrew.getByRole('button', { name: 'Nightly', exact: true }).click()
  const brewCommand = await homebrew
    .getByLabel('Server only Homebrew commands', { exact: true })
    .textContent()
  assert.match(brewCommand, /brew install dovocode\/studio\/dovo-server-nightly/)
  execFileSync('bash', ['-n', '-c', brewCommand])
  await homebrew.getByRole('button', { name: 'Copy server only Homebrew commands' }).click()
  await homebrew
    .getByRole('button', { name: 'Copy server only Homebrew commands' })
    .getByText('Copied')
    .waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), brewCommand)
  await page.getByRole('link', { name: 'Custom Connect & artifact store', exact: true }).click()
  await page.getByRole('heading', { name: 'Your Connect. Your artifact store.' }).waitFor()
  assert.match(
    await page.locator('#custom-services').textContent(),
    /Choose your services in Settings/,
  )
  await page.getByRole('button', { name: 'Nightly server', exact: true }).click()
  const nightlyCommand = await page.locator('#server .command-panel pre').textContent()
  execFileSync('bash', ['-n', '-c', nightlyCommand])
  assert.match(nightlyCommand, /--channel nightly --host 0\.0\.0\.0/)
  assert.match(nightlyCommand, /dovo-server-nightly" pair/)
  await page.getByRole('button', { name: 'Copy command', exact: true }).click()
  await page.getByRole('button', { name: 'Copied', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), nightlyCommand)
  await page.getByRole('button', { name: 'Stable server', exact: true }).click()
  const stableCommand = await page.locator('#server .command-panel pre').textContent()
  assert.match(stableCommand, /dovo-server" pair/)
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw Error('Clipboard unavailable')
        },
      },
    }),
  )
  await page.getByRole('button', { name: 'Copy command', exact: true }).click()
  await page.getByRole('status').getByText('Clipboard unavailable.', { exact: false }).waitFor()
  await homebrew.getByRole('button', { name: 'Copy desktop app Homebrew commands' }).click()
  await homebrew.getByRole('status').getByText('Clipboard unavailable.', { exact: false }).waitFor()
  assert.equal((await page.request.get(origin + '/robots.txt')).status(), 200)
  assert.match(
    await (await page.request.get(origin + '/sitemap.xml')).text(),
    /https:\/\/dovo.studio\/docs\//,
  )
  assert.deepEqual(errors, [])
  homeCssBytes = 0
  recordingHomeCss = true
  await page.goto(origin + '/')
  recordingHomeCss = false
  assert.ok(
    homeCssBytes > 0 && homeCssBytes < 120 * 1024,
    `Expected site CSS under 120 KB, got ${homeCssBytes} bytes`,
  )
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('.product-screenshot img')).every(
      (image) => image.complete && image.naturalWidth > 0,
    ),
  )
  assert.equal(await page.locator('.product-screenshot img').count(), 3)
  const screenshotLabels = await page
    .locator('.product-screenshot a')
    .evaluateAll((links) => links.map((link) => link.getAttribute('aria-label')))
  assert.equal(
    new Set(screenshotLabels).size,
    screenshotLabels.length,
    `Expected unique screenshot link labels, got ${JSON.stringify(screenshotLabels)}`,
  )
  await page.getByRole('button', { name: 'Automations', exact: false }).click()
  await page.getByRole('heading', { name: 'Make your good workflows repeatable.' }).waitFor()
  assert.equal(
    await page.locator('.product-tour img').getAttribute('src'),
    '/screenshots/automations.png',
  )
  await page.getByRole('button', { name: 'Code & review', exact: false }).click()
  await page.getByRole('heading', { name: 'Stay in the loop. All the way to ship.' }).waitFor()
  assert.equal(
    await page.locator('.product-tour img').getAttribute('src'),
    '/screenshots/review.png',
  )
  await page.getByRole('button', { name: 'Agent workspace', exact: false }).click()
  await page.getByText('Do I need a Dovo account?', { exact: true }).click()
  assert.equal(await page.locator('.faq details[open]').count(), 1)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.reload()
  await page.waitForFunction(() => document.querySelectorAll('.reveal').length > 0)
  assert.equal(
    await page
      .locator('.hero-stage')
      .evaluate((element) => getComputedStyle(element, '::before').animationName),
    'ambient-drift',
  )
  await page.locator('.ownership').scrollIntoViewIfNeeded()
  await page.waitForFunction(() =>
    document.querySelector('.ownership')?.classList.contains('is-visible'),
  )
  const fleet = page.getByRole('region', { name: 'Start small. Think in fleets.' })
  await fleet.scrollIntoViewIfNeeded()
  await page.waitForFunction(
    () => document.querySelector('.fleet')?.getAttribute('data-running') === 'true',
  )
  await page.waitForFunction(() =>
    document.querySelector('.fleet-event')?.textContent?.includes('Build the API'),
  )
  await fleet.getByRole('button', { name: 'Pause animation', exact: true }).click()
  assert.equal(await fleet.getAttribute('data-running'), 'false')
  const pausedEvent = await fleet.locator('.fleet-event').textContent()
  // Pausing stops the loop after an in-flight stage transition finishes. Wait for
  // the canvas to settle, including on software WebGL, before asserting it stays idle.
  const pausedFrames = await fleet.locator('.fleet-webgl canvas').evaluate(
    (element) =>
      new Promise((resolve, reject) => {
        let idle
        const observer = new MutationObserver(() => settle())
        const deadline = setTimeout(() => {
          observer.disconnect()
          clearTimeout(idle)
          reject(new Error('Paused fleet canvas did not settle within five seconds'))
        }, 5000)
        const settle = () => {
          clearTimeout(idle)
          idle = setTimeout(() => {
            observer.disconnect()
            clearTimeout(deadline)
            resolve(element.getAttribute('data-frames'))
          }, 1100)
        }
        observer.observe(element, { attributes: true, attributeFilter: ['data-frames'] })
        settle()
      }),
  )
  await page.waitForTimeout(1100)
  assert.equal(await fleet.locator('.fleet-event').textContent(), pausedEvent)
  assert.equal(await fleet.locator('.fleet-webgl canvas').getAttribute('data-frames'), pausedFrames)
  await fleet.getByRole('button', { name: '02 Parallel threads' }).click()
  assert.equal(await fleet.locator('.fleet-agent').count(), 4)
  assert.equal(await fleet.locator('.fleet-scale > strong').textContent(), '4')
  await fleet.getByRole('button', { name: '03 Threads + subagents' }).click()
  assert.equal(await fleet.locator('.fleet-subagents.expanded').count(), 4)
  assert.equal(await fleet.locator('.fleet-child').count(), 12)
  assert.equal(await fleet.locator('.fleet-scale > strong').textContent(), '16')
  await fleet.getByRole('button', { name: /04 Connected runtimes/ }).click()
  assert.equal(await fleet.getAttribute('data-stage'), '3')
  assert.equal(
    await fleet.getByText('Available · Experimental Studio Tools', { exact: true }).isVisible(),
    true,
  )
  assert.equal(
    await fleet
      .getByRole('button', { name: /04 Connected runtimes/ })
      .getByText('Soon', { exact: true })
      .count(),
    0,
  )
  assert.equal(
    await fleet.getByRole('link', { name: 'Set up connected runtimes' }).getAttribute('href'),
    'https://github.com/dovocode/dovo-studio/blob/main/docs/studio-tools.md',
  )
  assert.equal(await fleet.getByText('Lead agent', { exact: true }).count(), 1)
  assert.equal(
    await fleet.locator('.fleet-runtime-header').filter({ hasText: 'Build server' }).count(),
    1,
  )
  assert.equal(await fleet.locator('.fleet-exchange').count(), 6)
  assert.equal(await fleet.locator('.fleet-runtime').count(), 4)
  assert.equal(await fleet.locator('.fleet-agent').count(), 16)
  assert.equal(await fleet.locator('.fleet-child').count(), 48)
  assert.equal(await fleet.locator('.fleet-scale > strong').textContent(), '64')
  assert.equal(await fleet.locator('.fleet-stages button').count(), 4)
  assert.equal(await fleet.getByRole('button', { name: /05 Do/ }).count(), 0)
  await page.waitForFunction(
    () => document.querySelector('.fleet-webgl canvas')?.getAttribute('data-stage') === '3',
  )
  const runtimeLinks = Number(await fleet.locator('.fleet-webgl canvas').getAttribute('data-links'))
  assert.ok(runtimeLinks > 0, 'Expected WebGL links on connected runtimes stage')
  await fleet.getByRole('button', { name: 'Play animation', exact: true }).click()
  await fleet.getByRole('button', { name: 'Pause animation', exact: true }).waitFor()
  await page.waitForFunction(
    () => Number(document.querySelector('.fleet-webgl canvas')?.getAttribute('data-frames')) > 2,
  )
  assert.equal(await fleet.getAttribute('data-webgl'), 'true')
  assert.equal(await fleet.locator('.fleet-webgl canvas').getAttribute('data-agents'), '64')
  await page.waitForFunction(() =>
    document.querySelector('.fleet-event')?.textContent?.includes('You review what ships'),
  )
  const finalFrames = Number(await fleet.locator('.fleet-webgl canvas').getAttribute('data-frames'))
  await page.waitForTimeout(1300)
  assert.equal(await fleet.getAttribute('data-stage'), '3')
  assert.equal(await fleet.getAttribute('data-running'), 'true')
  assert.ok(
    Number(await fleet.locator('.fleet-webgl canvas').getAttribute('data-frames')) > finalFrames,
  )
  await fleet.getByRole('button', { name: 'Pause animation', exact: true }).click()
  assert.equal(await fleet.getAttribute('data-running'), 'false')
  await fleet.getByRole('button', { name: 'Replay from start', exact: true }).click()
  assert.equal(await fleet.getAttribute('data-stage'), '0')
  await page.locator('.hero').scrollIntoViewIfNeeded()
  await page.waitForFunction(
    () => document.querySelector('.fleet')?.getAttribute('data-running') === 'false',
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  assert.equal(await page.locator('.reveal').count(), 0)
  await page.locator('.fleet').scrollIntoViewIfNeeded()
  assert.equal(await page.locator('.fleet').getAttribute('data-running'), 'false')
  assert.equal(await page.getByRole('button', { name: 'Pause animation' }).count(), 0)
  await page.getByRole('button', { name: /04 Connected runtimes/ }).click()
  assert.equal(await page.locator('.fleet').getAttribute('data-stage'), '3')
  for (const width of [320, 375, 768, 1000, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    assert.equal(await page.locator('.fleet-agent').count(), 16)
    assert.equal(await page.locator('.fleet-child').count(), 48)
    assert.equal(await page.locator('.fleet-mobile-flow').isVisible(), false)
    assert.equal(await page.locator('.fleet-webgl').isVisible(), true)
    if (width <= 800) {
      assert.equal(await page.locator('.mobile-fleet-node').count(), 64)
      assert.ok(
        await page
          .locator('.fleet-mobile-flow')
          .evaluate((element) => element.getBoundingClientRect().height < 520),
      )
      assert.equal(await page.locator('.fleet-diagram').isVisible(), false)
    }
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      true,
      `Expanded fleet overflows at ${width}px`,
    )
    assert.equal(
      await page
        .locator('.fleet-canvas')
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
      true,
    )
  }
  await page.locator('.fleet').screenshot({ path: '/tmp/dovo-fleet-desktop.png' })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: '/tmp/dovo-site-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.screenshot({ path: '/tmp/dovo-site-mobile.png', fullPage: true })
  for (const [stage, count] of [1, 4, 16, 64].entries()) {
    await page.locator('.fleet-stages button').nth(stage).click()
    assert.equal(await page.locator('.mobile-fleet-node').count(), count)
    assert.equal(
      await page.locator('.fleet-mobile-flow').getAttribute('data-agents'),
      String(count),
    )
    assert.ok(
      await page
        .locator('.fleet-mobile-flow')
        .evaluate((element) => element.getBoundingClientRect().height < 520),
    )
  }
  await page.waitForFunction(
    () => document.querySelector('.fleet-webgl canvas')?.getAttribute('data-agents') === '64',
  )
  await page.locator('.fleet-webgl').screenshot({ path: '/tmp/dovo-fleet-webgl-mobile.png' })
  await page.locator('.fleet-webgl canvas').evaluate((canvas) => {
    const gl = canvas.getContext('webgl')
    const extension = gl?.getExtension('WEBGL_lose_context')
    if (!extension) throw new Error('WebGL context loss extension unavailable')
    extension.loseContext()
    setTimeout(() => extension.restoreContext(), 800)
  })
  await page.waitForFunction(
    () => document.querySelector('.fleet')?.getAttribute('data-webgl') === 'false',
  )
  assert.equal(await page.locator('.fleet-mobile-flow').isVisible(), true)
  await page.waitForFunction(
    () => document.querySelector('.fleet')?.getAttribute('data-webgl') === 'true',
  )
  await page.waitForFunction(
    () => document.querySelector('.fleet-webgl canvas')?.getAttribute('data-agents') === '64',
  )

  const fallback = await browser.newPage({ viewport: { width: 375, height: 812 } })
  await fallback.addInitScript(() => {
    const original = Reflect.get(HTMLCanvasElement.prototype, 'getContext')
    if (typeof original !== 'function') throw new Error('Canvas getContext is unavailable')
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === 'webgl' ? null : Reflect.apply(original, this, [type, ...args])
    }
  })
  await fallback.emulateMedia({ reducedMotion: 'reduce' })
  await fallback.goto(origin + '/')
  await fallback.getByRole('button', { name: /04 Connected runtimes/ }).click()
  assert.equal(await fallback.locator('.fleet').getAttribute('data-webgl'), 'false')
  assert.equal(await fallback.locator('.fleet-mobile-flow').isVisible(), true)
  assert.equal(await fallback.locator('.mobile-fleet-node').count(), 64)
  await fallback.close()
  await page.locator('.fleet').screenshot({ path: '/tmp/dovo-fleet-mobile.png' })
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
  )
  assert.equal(
    await page
      .locator('.fleet-canvas')
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
    true,
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const scheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce', forcedColors: 'none' })
    for (const route of ['/', '/download/', '/docs/', '/privacy/']) {
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto(origin + route)
      await page.getByRole('heading', { level: 1 }).waitFor()
      if (scheme === 'light') {
        await page.evaluate(() => {
          document.documentElement.dataset.theme = 'light'
          document.documentElement.dataset.polarity = 'light'
        })
      }
      await page.evaluate(axeSource)
      const axeViolations = await page.evaluate(async () => {
        const result = await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
        })
        return result.violations.map((item) => ({
          id: item.id,
          impact: item.impact,
          nodes: item.nodes.map((node) => ({ html: node.html, summary: node.failureSummary })),
        }))
      })
      assert.deepEqual(axeViolations, [], `${route} (${scheme}) failed axe-core WCAG 2.1 AA checks`)
    }
  }
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce', forcedColors: 'active' })
  await page.goto(origin + '/download/')
  await page.getByRole('heading', { level: 1 }).waitFor()
  const forcedChannelDiff = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('.release-channels button'))
    const pressed = buttons.find((b) => b.getAttribute('aria-pressed') === 'true')
    const unpressed = buttons.find((b) => b.getAttribute('aria-pressed') === 'false')
    if (!pressed || !unpressed) return null
    const ps = getComputedStyle(pressed)
    const us = getComputedStyle(unpressed)
    return {
      pressedHasCheck: (pressed.textContent ?? '').includes('✓'),
      unpressedHasCheck: (unpressed.textContent ?? '').includes('✓'),
      borderDiff:
        ps.borderTopWidth !== us.borderTopWidth || ps.borderTopColor !== us.borderTopColor,
      underlineDiff: ps.textDecorationLine !== us.textDecorationLine,
    }
  })
  assert.ok(
    forcedChannelDiff?.pressedHasCheck &&
      !forcedChannelDiff.unpressedHasCheck &&
      (forcedChannelDiff.borderDiff || forcedChannelDiff.underlineDiff),
    `Expected non-color selected channel indicator in forced colors, got ${JSON.stringify(forcedChannelDiff)}`,
  )
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce', forcedColors: 'none' })
  console.log(
    'Dovo site: production routes, canonical URLs, responsive layouts, navigation, stable/nightly selection, published release filtering, API failure fallback, actual screenshots, WebGL rendering/pause/context recovery/fallback and fleet playback/stages/reduced motion, copyable stable/nightly Linux and Homebrew setup, and custom service instructions passed.',
  )
} finally {
  await browser.close()
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  )
}
