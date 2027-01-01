import { build } from 'esbuild'
import { chromium } from 'playwright'
import { expect, it } from 'vite-plus/test'

it('keeps shell keys in the terminal until Shift+Escape releases keyboard focus', async () => {
  const bundle = await build({
    entryPoints: [new URL('./terminal.ts', import.meta.url).pathname],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'terminal',
    define: { 'import.meta.url': '"https://terminal.test/"' },
  })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.setContent('<main></main><button>Next</button>')
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.addScriptTag({
      content: `
      window.keys = []
      window.Worker = class {
        postMessage(message) { if (message.type === 'key') window.keys.push(message.key) }
      }
      const session = new terminal.BrowserTerminal({})
      session.open(document.querySelector('main'))
      session.focus()
    `,
    })
    const input = page.getByLabel('Terminal input')
    expect(await input.getAttribute('aria-keyshortcuts')).toBe('Shift+Escape')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Escape')
    expect(await input.evaluate((el) => el.matches(':focus'))).toBe(true)
    await page.keyboard.press('Shift+Escape')
    expect(await input.evaluate((el) => el.matches(':focus'))).toBe(false)
    expect(await page.evaluate(() => Reflect.get(window, 'keys'))).toEqual(['Tab', 'Escape'])
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    expect(await page.getByRole('button').evaluate((el) => el.matches(':focus'))).toBe(true)
  } finally {
    await browser.close()
  }
}, 15000)
