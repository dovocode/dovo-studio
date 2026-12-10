import { expect, it, vi } from 'vite-plus/test'
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { RemoteBrowsers } from './browser.js'

const html = `<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="theme-color" content="#1e3a8a">
    <style>
      #probe {
        padding-top: env(safe-area-inset-top);
        padding-right: env(safe-area-inset-right);
        padding-bottom: env(safe-area-inset-bottom);
        padding-left: env(safe-area-inset-left);
        margin-top: env(safe-area-max-inset-top);
        margin-bottom: env(safe-area-max-inset-bottom);
      }
    </style>
  </head>
  <body><div id="probe">safe area</div></body>
</html>`

it('applies safe-area inset overrides on resize, reapplies across cross-origin navigation, and resets to zero', async () => {
  const serverA = createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(html)
  })
  const serverB = createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(html)
  })
  await new Promise<void>((resolve) => serverA.listen(0, '127.0.0.1', resolve))
  await new Promise<void>((resolve) => serverB.listen(0, '127.0.0.1', resolve))
  const addressA = serverA.address()
  const addressB = serverB.address()
  if (!addressA || typeof addressA === 'string' || !addressB || typeof addressB === 'string') {
    throw new Error('Missing HTTP fixture ports')
  }
  const urlA = `http://127.0.0.1:${addressA.port}/`
  const urlB = `http://127.0.0.1:${addressB.port}/`

  // Some test hosts disallow user namespaces. Keep the override inside the fixture.
  const launch = chromium.launch.bind(chromium)
  const launchSpy = vi
    .spyOn(chromium, 'launch')
    .mockImplementation((options) => launch({ ...options, chromiumSandbox: false }))
  const browsers = new RemoteBrowsers()
  Object.defineProperty(browsers, 'executable', {
    value: async () => ({ chromium, executablePath: chromium.executablePath() }),
  })
  try {
    await browsers.open('safe-area-task', 'safe-area-task', 'default', urlA)
    const pending = browsers['sessions'].get('safe-area-task')
    if (!pending) throw new Error('Missing remote browser session')
    const session = await pending

    const readInsets = () =>
      session.page.evaluate(() => {
        const style = getComputedStyle(document.getElementById('probe')!)
        return {
          top: style.paddingTop,
          right: style.paddingRight,
          bottom: style.paddingBottom,
          left: style.paddingLeft,
          topMax: style.marginTop,
          bottomMax: style.marginBottom,
        }
      })

    expect(await readInsets()).toEqual({
      top: '0px',
      right: '0px',
      bottom: '0px',
      left: '0px',
      topMax: '0px',
      bottomMax: '0px',
    })

    await browsers.input('safe-area-task', {
      type: 'resize',
      width: 390,
      height: 844,
      safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
    })
    expect(await readInsets()).toEqual({
      top: '59px',
      right: '0px',
      bottom: '34px',
      left: '0px',
      topMax: '59px',
      bottomMax: '34px',
    })

    // Cross-origin navigation swaps the RenderFrameHost; the runtime must re-apply active insets.
    await browsers.input('safe-area-task', { type: 'navigate', url: urlB })
    await session.page.waitForURL(urlB)
    await expect.poll(readInsets, { timeout: 5000 }).toEqual({
      top: '59px',
      right: '0px',
      bottom: '34px',
      left: '0px',
      topMax: '59px',
      bottomMax: '34px',
    })

    // Rotate to landscape safe-area insets.
    await browsers.input('safe-area-task', {
      type: 'resize',
      width: 844,
      height: 390,
      safeAreaInsets: { top: 0, right: 59, bottom: 21, left: 59 },
    })
    expect(await readInsets()).toEqual({
      top: '0px',
      right: '59px',
      bottom: '21px',
      left: '59px',
      topMax: '0px',
      bottomMax: '21px',
    })

    // Switching back to desktop/fill clears overrides back to 0px.
    await browsers.input('safe-area-task', {
      type: 'resize',
      width: 1280,
      height: 800,
      safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
    })
    expect(await readInsets()).toEqual({
      top: '0px',
      right: '0px',
      bottom: '0px',
      left: '0px',
      topMax: '0px',
      bottomMax: '0px',
    })
    await expect.poll(() => session.state.themeColor, { timeout: 5000 }).toBe('#1e3a8a')
  } finally {
    launchSpy.mockRestore()
    await browsers.dispose()
    await Promise.all([
      new Promise<void>((resolve, reject) =>
        serverA.close((error) => (error ? reject(error) : resolve())),
      ),
      new Promise<void>((resolve, reject) =>
        serverB.close((error) => (error ? reject(error) : resolve())),
      ),
    ])
  }
}, 30000)
