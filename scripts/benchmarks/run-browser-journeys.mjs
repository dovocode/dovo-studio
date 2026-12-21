import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { build } from 'esbuild'
import { chromium } from '../browser/harness.mjs'
import { evaluateJourneyAgainstRatchet, percentile } from './perf-gate.mjs'

const repoRoot = fileURLToPath(new URL('../..', import.meta.url))
const ratchet = JSON.parse(
  readFileSync(join(repoRoot, 'scripts/benchmarks/perf-ratchet.json'), 'utf8'),
)

async function buildJourneyBundle() {
  const bundle = await build({
    stdin: {
      contents: `
        import { useRef, useState } from 'react'
        import { flushSync } from 'react-dom'
        import { createRoot } from 'react-dom/client'
        import { BrowserAddressInput } from './src/browser/browser-address-input'

        const tabs = Array.from({ length: 24 }, (_, idx) => ({
          id: 'tab-' + idx,
          title: 'Workspace Tab ' + idx,
          url: idx === 0 ? 'https://github.com/dovo/studio' : 'https://docs.example.test/section/' + idx,
          profileId: 'default',
          kind: 'web',
          visitedAt: 1000 - idx,
        }))
        const bookmarks = Array.from({ length: 50 }, (_, idx) => ({
          id: 'bm-' + idx,
          title: 'Bookmark ' + idx,
          url: 'https://reference.example.test/doc/' + idx,
          profileId: 'default',
          kind: 'web',
          visitedAt: 500 - idx,
        }))
        const visits = Array.from({ length: 200 }, (_, idx) => ({
          id: 'visit-' + idx,
          title: 'Visited Page ' + idx,
          url: idx % 5 === 0 ? 'https://github.com/dovo/studio/pull/' + idx : 'https://site-' + idx + '.example.test/page',
          profileId: 'default',
          kind: 'web',
          visitedAt: 2000 - idx,
        }))

        window.__perf = { renders: 0, ipcCalls: 0 }

        function JourneyHarness() {
          window.__perf.renders += 1
          const [value, setValue] = useState('')
          const [activeId, setActiveId] = useState(tabs[0].id)
          const [peekOpen, setPeekOpen] = useState(false)
          const [paneWidth, setPaneWidth] = useState(520)
          const inputRef = useRef(null)

          window.__switchTab = (id) => {
            window.__perf.ipcCalls += 1
            flushSync(() => setActiveId(id))
          }
          window.__setPeek = (open) => {
            window.__perf.ipcCalls += 1
            flushSync(() => setPeekOpen(open))
          }
          window.__resizePane = (w) => {
            window.__perf.ipcCalls += 1
            flushSync(() => setPaneWidth(w))
          }
          window.__resetValue = () => flushSync(() => setValue(''))

          return (
            <div style={{ width: paneWidth, position: 'relative' }}>
              <BrowserAddressInput
                value={value}
                onChange={setValue}
                inputRef={inputRef}
                disabled={false}
                shared
                tabs={tabs}
                bookmarks={bookmarks}
                visits={visits}
                profileId="default"
                onEditing={() => {}}
                onChoose={() => {}}
                onNavigate={() => {}}
              />
              <div role="tablist">
                {tabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    data-tab={tab.id}
                    aria-selected={tab.id === activeId}
                    onClick={() => window.__switchTab(tab.id)}
                  >
                    {tab.title}
                  </button>
                ))}
              </div>
              {peekOpen && (
                <div data-testid="peek-overlay" style={{ position: 'fixed', inset: 24 }}>
                  Peek Preview
                </div>
              )}
            </div>
          )
        }

        createRoot(document.getElementById('root')).render(<JourneyHarness />)
      `,
      resolveDir: join(repoRoot, 'packages/extension-tasks'),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    conditions: ['development'],
    alias: {
      '@dovo/studio-ui': join(repoRoot, 'packages/web-ui/src/input.tsx'),
    },
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  return bundle.outputFiles[0].text
}

async function run() {
  const script = await buildJourneyBundle()
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await page.setContent('<div id="root"></div>')
    await page.addScriptTag({ type: 'module', content: script })
    const input = page.locator('input')
    await input.waitFor()

    // Warmup JIT & React fiber tree before recording samples
    await input.click()
    await page.keyboard.type('git')
    await page.evaluate(() => window.__resetValue())

    const results = {}

    // 1. omnibox-keystroke
    {
      const samples = []
      let maxRenders = 0
      let maxIpc = 0
      const keys = ['g', 'i', 't', 'h', 'u', 'b', '.', 'c', 'o', 'm']
      for (let i = 0; i < keys.length; i++) {
        await page.evaluate(() => {
          window.__perf.renders = 0
          window.__perf.ipcCalls = 0
        })
        const duration = await page.evaluate(
          (ch) =>
            new Promise((resolve) => {
              requestAnimationFrame(() => {
                const el = document.querySelector('input')
                const start = performance.now()
                const setter = Object.getOwnPropertyDescriptor(
                  HTMLInputElement.prototype,
                  'value',
                ).set
                setter.call(el, el.value + ch)
                el.dispatchEvent(new Event('input', { bubbles: true }))
                document.body.getBoundingClientRect()
                resolve(performance.now() - start)
              })
            }),
          keys[i],
        )
        const counters = await page.evaluate(() => ({ ...window.__perf }))
        samples.push(duration)
        maxRenders = Math.max(maxRenders, counters.renders)
        maxIpc = Math.max(maxIpc, counters.ipcCalls)
      }
      const p95Ms = Number(percentile(samples, 95).toFixed(2))
      results['omnibox-keystroke'] = {
        samples: samples.length,
        p95Ms,
        renderCount: maxRenders,
        ipcCalls: maxIpc,
        gate: evaluateJourneyAgainstRatchet(
          'omnibox-keystroke',
          { renderCount: maxRenders, ipcCalls: maxIpc, p95Ms },
          ratchet,
        ),
      }
    }

    // 2. tab-switch
    {
      const samples = []
      let maxRenders = 0
      let maxIpc = 0
      for (let i = 1; i <= 10; i++) {
        await page.evaluate(() => {
          window.__perf.renders = 0
          window.__perf.ipcCalls = 0
        })
        const duration = await page.evaluate(
          (id) =>
            new Promise((resolve) => {
              requestAnimationFrame(() => {
                const start = performance.now()
                window.__switchTab(id)
                document.body.getBoundingClientRect()
                resolve(performance.now() - start)
              })
            }),
          `tab-${i}`,
        )
        const counters = await page.evaluate(() => ({ ...window.__perf }))
        samples.push(duration)
        maxRenders = Math.max(maxRenders, counters.renders)
        maxIpc = Math.max(maxIpc, counters.ipcCalls)
      }
      const p95Ms = Number(percentile(samples, 95).toFixed(2))
      results['tab-switch'] = {
        samples: samples.length,
        p95Ms,
        renderCount: maxRenders,
        ipcCalls: maxIpc,
        gate: evaluateJourneyAgainstRatchet(
          'tab-switch',
          { renderCount: maxRenders, ipcCalls: maxIpc, p95Ms },
          ratchet,
        ),
      }
    }

    // 3. peek-open-dismiss
    {
      const samples = []
      let maxRenders = 0
      let maxIpc = 0
      for (let i = 0; i < 8; i++) {
        await page.evaluate(() => {
          window.__perf.renders = 0
          window.__perf.ipcCalls = 0
        })
        const duration = await page.evaluate(
          () =>
            new Promise((resolve) => {
              requestAnimationFrame(() => {
                const start = performance.now()
                window.__setPeek(true)
                document.body.getBoundingClientRect()
                window.__setPeek(false)
                document.body.getBoundingClientRect()
                resolve(performance.now() - start)
              })
            }),
        )
        const counters = await page.evaluate(() => ({ ...window.__perf }))
        samples.push(duration)
        maxRenders = Math.max(maxRenders, counters.renders)
        maxIpc = Math.max(maxIpc, counters.ipcCalls)
      }
      const p95Ms = Number(percentile(samples, 95).toFixed(2))
      results['peek-open-dismiss'] = {
        samples: samples.length,
        p95Ms,
        renderCount: maxRenders,
        ipcCalls: maxIpc,
        gate: evaluateJourneyAgainstRatchet(
          'peek-open-dismiss',
          { renderCount: maxRenders, ipcCalls: maxIpc, p95Ms },
          ratchet,
        ),
      }
    }

    // 4. pane-drag-resize
    {
      const samples = []
      let maxRenders = 0
      let maxIpc = 0
      for (let i = 0; i < 10; i++) {
        await page.evaluate(() => {
          window.__perf.renders = 0
          window.__perf.ipcCalls = 0
        })
        const duration = await page.evaluate(
          (w) =>
            new Promise((resolve) => {
              requestAnimationFrame(() => {
                const start = performance.now()
                window.__resizePane(w)
                document.body.getBoundingClientRect()
                resolve(performance.now() - start)
              })
            }),
          520 + i * 24,
        )
        const counters = await page.evaluate(() => ({ ...window.__perf }))
        samples.push(duration)
        maxRenders = Math.max(maxRenders, counters.renders)
        maxIpc = Math.max(maxIpc, counters.ipcCalls)
      }
      const p95Ms = Number(percentile(samples, 95).toFixed(2))
      results['pane-drag-resize'] = {
        samples: samples.length,
        p95Ms,
        renderCount: maxRenders,
        ipcCalls: maxIpc,
        gate: evaluateJourneyAgainstRatchet(
          'pane-drag-resize',
          { renderCount: maxRenders, ipcCalls: maxIpc, p95Ms },
          ratchet,
        ),
      }
    }

    console.log(JSON.stringify(results, null, 2))
    const failed = Object.entries(results).filter(([, entry]) => !entry.gate.ok)
    if (failed.length > 0 && !process.argv.includes('--no-fail')) {
      console.error(
        `Perf ratchet failures: ${failed.map(([name, entry]) => `${name}: ${entry.gate.failures.join('; ')}`).join(' | ')}`,
      )
      process.exit(1)
    }
  } finally {
    await browser.close()
  }
}

await run()
