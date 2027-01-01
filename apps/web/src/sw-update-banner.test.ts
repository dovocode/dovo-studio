import { build } from 'esbuild'
import { chromium } from 'playwright'
import { describe, expect, it, vi } from 'vite-plus/test'
import { requestServiceWorkerActivation, shouldShowServiceWorkerUpdate } from './sw-update-banner'

describe('Service Worker update banner helpers', () => {
  it('shows the reload prompt only when an active controller and waiting worker exist and banner is not dismissed', () => {
    expect(
      shouldShowServiceWorkerUpdate({
        hasController: false,
        hasWaiting: true,
        dismissed: false,
      }),
    ).toBe(false)
    expect(
      shouldShowServiceWorkerUpdate({
        hasController: true,
        hasWaiting: false,
        dismissed: false,
      }),
    ).toBe(false)
    expect(
      shouldShowServiceWorkerUpdate({
        hasController: true,
        hasWaiting: true,
        dismissed: true,
      }),
    ).toBe(false)
    expect(
      shouldShowServiceWorkerUpdate({
        hasController: true,
        hasWaiting: true,
        dismissed: false,
      }),
    ).toBe(true)
  })

  it('posts SKIP_WAITING to the waiting worker and returns false when none is waiting', () => {
    expect(requestServiceWorkerActivation(null)).toBe(false)
    expect(requestServiceWorkerActivation({ waiting: null })).toBe(false)
    const postMessage = vi.fn<(message: unknown) => void>()
    const waiting = { postMessage } as unknown as ServiceWorker
    expect(requestServiceWorkerActivation({ waiting })).toBe(true)
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
  })
})

it('reloads only the consenting tab and cancels a pending reload if typing resumes', async () => {
  const bundle = await build({
    stdin: {
      resolveDir: new URL('.', import.meta.url).pathname,
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client'
        import { ServiceWorkerUpdateBanner } from './sw-update-banner'
        createRoot(document.querySelector('main')).render(<ServiceWorkerUpdateBanner />)
      `,
    },
    define: { __DOVO_RENDERER_BUILD__: JSON.stringify({ version: '1.0', commit: 'abc123' }) },
    jsx: 'automatic',
    bundle: true,
    write: false,
    plugins: [
      {
        name: 'button',
        setup(builder) {
          builder.onResolve({ filter: /^@dovo\/studio-ui$/ }, () => ({
            path: 'button',
            namespace: 'stub',
          }))
          builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: 'export const Button = "button"',
          }))
        },
      },
    ],
  })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(3000)
    await page.route('https://studio.test/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<textarea></textarea><main></main>',
      }),
    )
    await page.goto('https://studio.test/')
    await page.addScriptTag({
      content: `
      const registration = new EventTarget()
      const workers = new EventTarget()
      workers.register = async url => {
        window.registered = url
        return registration
      }
      workers.controller = {}
      Object.defineProperty(navigator, 'serviceWorker', { value: workers })
      window.activate = () => {
        workers.controller = registration.waiting
        registration.waiting = null
        workers.dispatchEvent(new Event('controllerchange'))
      }
      window.install = () => {
        registration.installing = Object.assign(new EventTarget(), {
          state: 'installed', postMessage: message => window.sent = message.type
        })
        registration.waiting = registration.installing
        registration.dispatchEvent(new Event('updatefound'))
        registration.installing.dispatchEvent(new Event('statechange'))
      }
      window.install()
    `,
    })
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    const draft = page.locator('textarea')
    const reload = page.getByText('Reload now')
    await draft.fill('draft')
    await page.getByText('Later').click()
    expect(await page.evaluate('registered')).toBe('/sw.js?v=abc123')
    await page.evaluate('activate()')
    expect(await draft.inputValue()).toBe('draft')
    await page.evaluate('install()')
    await reload.click()
    expect(await page.evaluate('sent')).toBe('SKIP_WAITING')
    await draft.fill('new words')
    await page.evaluate('activate()')
    expect(await draft.inputValue()).toBe('new words')
    await page.evaluate('install()')
    await reload.click()
    const navigation = page.waitForEvent('framenavigated')
    await page.evaluate('activate()')
    await navigation
    expect(
      await page.evaluate(() =>
        performance
          .getEntriesByType('navigation')
          .map((entry) => (entry as PerformanceNavigationTiming).type),
      ),
    ).toEqual(['reload'])
  } finally {
    await browser.close()
  }
}, 15000)
