import { startRuntime } from '../packages/runtime/dist/index.js'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, readFile, writeFile, symlink, copyFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { cpus, release, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { _electron as electron } from 'playwright'

// This test writes a synthetic clipboard. Require a disposable Xvfb session.
if (process.platform !== 'linux' || !process.env.XAUTHORITY?.includes('xvfb-run'))
  throw Error('Use xvfb-run with openbox')
const desktop = resolve('apps/desktop')
const require = createRequire(join(desktop, 'package.json'))

const benchmarkMode = process.env.DOVO_PALETTE_BENCHMARK === '1'
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function parseIntEnv(name, fallback, min) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const parsed = Number(raw)
  assert.ok(
    Number.isInteger(parsed) && parsed >= min,
    `${name} must be an integer >= ${min} (got ${raw})`,
  )
  return parsed
}

function round(value, digits = 2) {
  return Number(value.toFixed(digits))
}

function summarize(values, digits = 2) {
  assert.ok(values.length > 0, 'Expected at least one measurement sample')
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  const p95Index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1))
  const mean = sorted.reduce((sum, item) => sum + item, 0) / sorted.length
  return {
    count: sorted.length,
    min: round(sorted[0], digits),
    median: round(median, digits),
    p95: round(sorted[p95Index], digits),
    max: round(sorted[sorted.length - 1], digits),
    mean: round(mean, digits),
  }
}

async function readProcStatTicks(pid) {
  try {
    const raw = await readFile(`/proc/${pid}/stat`, 'utf8')
    const closeParen = raw.lastIndexOf(')')
    if (closeParen < 0) return null
    const fields = raw
      .slice(closeParen + 2)
      .trim()
      .split(/\s+/)
    const utime = Number(fields[11])
    const stime = Number(fields[12])
    if (!Number.isFinite(utime) || !Number.isFinite(stime)) return null
    return utime + stime
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ESRCH') return null
    throw error
  }
}

async function readProcMemoryMiB(pid) {
  try {
    const raw = await readFile(`/proc/${pid}/smaps_rollup`, 'utf8')
    const pssMatch = raw.match(/^Pss:\s+(\d+)/m)
    const rssMatch = raw.match(/^Rss:\s+(\d+)/m)
    return {
      pssMiB: pssMatch ? Number(pssMatch[1]) / 1024 : 0,
      rssMiB: rssMatch ? Number(rssMatch[1]) / 1024 : 0,
    }
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ESRCH') return null
    throw error
  }
}

async function readElectronSnapshot(app) {
  const metrics = await app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => ({
      pid: metric.pid,
      type: metric.type,
      workingSetMiB: metric.memory.workingSetSize / 1024,
    })),
  )
  const unique = new Map()
  for (const item of metrics) unique.set(item.pid, item)
  const processes = await Promise.all(
    [...unique.values()].map(async (item) => {
      const [cpuTicks, memory] = await Promise.all([
        readProcStatTicks(item.pid),
        readProcMemoryMiB(item.pid),
      ])
      if (cpuTicks === null || memory === null) return null
      return {
        pid: item.pid,
        type: item.type,
        cpuTicks,
        pssMiB: memory.pssMiB,
        rssMiB: memory.rssMiB,
        workingSetMiB: item.workingSetMiB,
      }
    }),
  )
  return processes.filter(Boolean)
}

async function sampleIdleResources(app, { clkTck, settleMs, windowMs, samples }) {
  await delay(settleMs)
  let previous = await readElectronSnapshot(app)
  let previousAt = performance.now()
  const windows = []
  for (let i = 0; i < samples; i++) {
    await delay(windowMs)
    const current = await readElectronSnapshot(app)
    const currentAt = performance.now()
    const wallMs = currentAt - previousAt
    const prevByPid = new Map(previous.map((proc) => [proc.pid, proc]))
    let cpuPercent = 0
    let pssMiB = 0
    let rssMiB = 0
    const byType = {}
    for (const proc of current) {
      const prev = prevByPid.get(proc.pid)
      const deltaTicks = prev ? Math.max(0, proc.cpuTicks - prev.cpuTicks) : proc.cpuTicks
      const procCpuPercent = (deltaTicks / clkTck / (wallMs / 1000)) * 100
      cpuPercent += procCpuPercent
      pssMiB += proc.pssMiB
      rssMiB += proc.rssMiB
      const bucket = (byType[proc.type] ??= { cpuPercent: 0, pssMiB: 0, rssMiB: 0, count: 0 })
      bucket.cpuPercent += procCpuPercent
      bucket.pssMiB += proc.pssMiB
      bucket.rssMiB += proc.rssMiB
      bucket.count += 1
    }
    windows.push({
      wallMs: round(wallMs, 2),
      cpuPercent: round(cpuPercent, 3),
      pssMiB: round(pssMiB, 2),
      rssMiB: round(rssMiB, 2),
      processCount: current.length,
      byType: Object.fromEntries(
        Object.entries(byType).map(([type, stats]) => [
          type,
          {
            count: stats.count,
            cpuPercent: round(stats.cpuPercent, 3),
            pssMiB: round(stats.pssMiB, 2),
            rssMiB: round(stats.rssMiB, 2),
          },
        ]),
      ),
    })
    previous = current
    previousAt = currentAt
  }
  const allTypes = [...new Set(windows.flatMap((w) => Object.keys(w.byType)))].sort()
  const byTypeSummary = Object.fromEntries(
    allTypes.map((type) => [
      type,
      {
        cpuPercent: summarize(
          windows.map((w) => w.byType[type]?.cpuPercent ?? 0),
          3,
        ),
        pssMiB: summarize(
          windows.map((w) => w.byType[type]?.pssMiB ?? 0),
          2,
        ),
      },
    ]),
  )
  return {
    settleMs,
    windowMs,
    samples: windows.length,
    processCount: summarize(
      windows.map((w) => w.processCount),
      0,
    ),
    cpuPercent: summarize(
      windows.map((w) => w.cpuPercent),
      3,
    ),
    pssMiB: summarize(
      windows.map((w) => w.pssMiB),
      2,
    ),
    rssMiB: summarize(
      windows.map((w) => w.rssMiB),
      2,
    ),
    byType: byTypeSummary,
    windows,
  }
}

async function runBenchmark() {
  const warmupRuns = parseIntEnv('DOVO_PALETTE_BENCHMARK_WARMUP', 3, 0)
  const measuredRuns = parseIntEnv('DOVO_PALETTE_BENCHMARK_RUNS', 15, 1)
  const idleWindowMs = parseIntEnv('DOVO_PALETTE_BENCHMARK_IDLE_MS', 1000, 250)
  const idleSamples = parseIntEnv('DOVO_PALETTE_BENCHMARK_IDLE_SAMPLES', 5, 1)
  const outputPath = process.env.DOVO_PALETTE_BENCHMARK_OUTPUT || ''
  const clkTck = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim()) || 100

  const dir = await mkdtemp(join(tmpdir(), 'dovo-palette-bench-'))
  const entry = join(dir, 'main.cjs')
  const renderer = join(dir, 'index.html')
  let app
  try {
    await mkdir(join(dir, 'applications'))
    const fixtureApps = [
      ...Array.from({ length: 59 }, (_, i) => {
        const label = String(i + 1).padStart(2, '0')
        return {
          file: `bench-app-${label}.desktop`,
          name: `Synthetic App ${label}`,
        }
      }),
      { file: 'bench-calendar.desktop', name: 'Benchmark Calendar' },
    ]
    await Promise.all(
      fixtureApps.map((item) =>
        writeFile(
          join(dir, 'applications', item.file),
          `[Desktop Entry]\nType=Application\nName=${item.name}\nExec=/usr/bin/true\n`,
        ),
      ),
    )
    await writeFile(renderer, '<title>Launcher benchmark host</title>')
    await symlink(join(desktop, 'dist/assets'), join(dir, 'assets'))
    await build({
      stdin: {
        resolveDir: desktop,
        loader: 'ts',
        contents: `
import {app,BrowserWindow,ipcMain} from 'electron'
import {registerTaskLauncher} from './electron/task-launcher'
app.setPath('userData',${JSON.stringify(dir)})
const path=${JSON.stringify(renderer)}
const preload=${JSON.stringify(join(desktop, 'dist-electron/preload.mjs'))}
ipcMain.on('app:info',e=>{e.returnValue={platform:'linux'}})
ipcMain.on('app:settings-read',e=>{e.returnValue={value:null}})
ipcMain.on('app:settings-write',e=>{e.returnValue={}})
const launcher=registerTaskLauncher(path,preload)
app.on('will-quit',()=>launcher.dispose())
app.whenReady().then(async()=>{
const host=new BrowserWindow({webPreferences:{preload,sandbox:true,contextIsolation:true}})
await host.loadFile(path)
})
`,
      },
      bundle: true,
      platform: 'node',
      conditions: ['development'],
      external: ['electron'],
      outfile: entry,
    })

    app = await electron.launch({
      executablePath: require('electron'),
      args: ['--password-store=basic', entry],
      env: { ...process.env, XDG_DATA_HOME: dir, XDG_DATA_DIRS: dir, WAYLAND_DISPLAY: '' },
    })

    const pageErrors = []
    const host = await app.firstWindow()
    host.on('pageerror', (error) => pageErrors.push(`host: ${error.message}`))
    await host.waitForURL(/index.html$/, { timeout: 10000 })
    await host.waitForFunction(() => window.dovo?.taskLauncher, null, { timeout: 5000 })
    await copyFile(join(desktop, 'dist/index.html'), renderer)

    const studioEntries = [
      ...Array.from({ length: 39 }, (_, i) => {
        const label = String(i + 1).padStart(2, '0')
        return {
          id: `bench-studio-${label}`,
          title: `Synthetic thread ${label}`,
          detail: `Workspace · Fixture ${label}`,
          category: 'Thread',
        }
      }),
      {
        id: 'bench-studio-payments',
        title: 'Studio Bench Target · Payments checkout',
        detail: 'Payments · Checkout · open',
        category: 'Thread',
      },
    ]

    await host.evaluate(async (entries) => {
      const bridge = window.dovo.taskLauncher
      await bridge.sync({ version: 1, activeId: null, profiles: [] })
      bridge.studio.onQuery(({ mode, text, key }) => {
        if (mode !== 'search') return
        const q = text.trim().toLowerCase()
        if (!q) return void bridge.studio.publish(key, [])
        const matched = entries.filter(
          (entry) =>
            entry.title.toLowerCase().includes(q) || entry.detail.toLowerCase().includes(q),
        )
        void bridge.studio.publish(key, matched)
      })
    }, studioEntries)

    const popupPromise = app.waitForEvent('window', { timeout: 10000 })
    popupPromise.catch(() => {})
    await host.evaluate(() => window.dovo.taskLauncher.showPalette('search'))
    const page = await popupPromise
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => pageErrors.push(`popup: ${error.message}`))
    await page.getByLabel('Search palette', { exact: true }).waitFor()

    const benchmarkCommands = [
      {
        id: randomUUID(),
        kind: 'snippet',
        name: 'Greeting',
        value: 'Hello from benchmark fixture',
        shortcut: '',
      },
      ...Array.from({ length: 11 }, (_, i) => {
        const label = String(i + 1).padStart(2, '0')
        return {
          id: randomUUID(),
          kind: i % 3 === 0 ? 'prompt' : i % 3 === 1 ? 'ai' : 'link',
          name: `Fixture command ${label}`,
          value: i % 3 === 2 ? `https://example.test/cmd/${label}` : `Benchmark command ${label}`,
          shortcut: '',
        }
      }),
    ]

    const savedState = await page.evaluate(
      (commands) =>
        window.dovo.taskLauncher.palette({
          action: 'save',
          settings: {
            shortcut: 'CommandOrControl+Alt+K',
            historyShortcut: '',
            capture: false,
            days: 7,
            excluded: ['1password', 'bitwarden'],
            hidden: [],
            commands,
            appKeys: [],
          },
        }),
      benchmarkCommands,
    )
    assert.equal(savedState.apps.length, fixtureApps.length)
    assert.equal(savedState.settings.capture, false)

    const waitPopupHidden = async () => {
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().includes('task-launcher'),
        )
        if (!win || !win.isVisible()) return
        return new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Popup remained visible')), 5000)
          win.once('hide', () => {
            clearTimeout(timeout)
            resolve()
          })
        })
      })
    }

    const waitPopupShownAndFocused = () =>
      app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().includes('task-launcher'),
        )
        if (!win) throw new Error('Popup window not found')
        if (win.isVisible() && win.isFocused()) return
        return new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            cleanup()
            reject(
              new Error(
                `Popup did not become visible and focused (visible=${win.isVisible()}, focused=${win.isFocused()})`,
              ),
            )
          }, 10000)
          const check = () => {
            if (!win.isVisible() || !win.isFocused()) return
            cleanup()
            resolve()
          }
          const cleanup = () => {
            clearTimeout(timeout)
            win.off('show', check)
            win.off('focus', check)
          }
          win.on('show', check)
          win.on('focus', check)
          check()
        })
      })

    const dismissPopup = async (markForWarmLaunch = false) => {
      if (markForWarmLaunch) {
        const search = page.getByLabel('Search palette', { exact: true })
        if (await search.isVisible().catch(() => false)) {
          await search.fill('__warm_reset__')
          await page.waitForFunction(
            () => {
              const input = document.querySelector('input[aria-label="Search palette"]')
              const title = document
                .querySelector('div.group.bg-accent span.font-medium')
                ?.textContent?.trim()
              return input?.value === '__warm_reset__' && title !== 'Agent center'
            },
            null,
            { polling: 25, timeout: 5000 },
          )
        }
      }
      await page.evaluate(() => window.dovo.taskLauncher.dismiss())
      await waitPopupHidden()
    }

    const armWarmLaunchWaiter = async (expectedLabel) => {
      await page.evaluate((label) => {
        window.__benchWarmReady = new Promise((resolve, reject) => {
          let opened = false
          let settled = false
          const timeout = setTimeout(() => {
            cleanup()
            reject(new Error(`Warm launch timed out waiting for "${label}" (opened=${opened})`))
          }, 10000)
          const isReady = () => {
            if (!opened) return false
            const input = document.querySelector('input[aria-label="Search palette"]')
            if (!input || input.value !== '' || document.activeElement !== input) return false
            if (input.getBoundingClientRect().height <= 0) return false
            const activeRow = document.querySelector('div.group.bg-accent')
            if (!activeRow || activeRow.getBoundingClientRect().height <= 0) return false
            const title = activeRow.querySelector('span.font-medium')?.textContent?.trim()
            return title === label
          }
          const check = () => {
            if (settled || !isReady()) return
            settled = true
            requestAnimationFrame(() => {
              cleanup()
              resolve()
            })
          }
          const unsubscribe = window.dovo.taskLauncher.subscribe(() => {
            opened = true
            check()
          })
          const observer = new MutationObserver(check)
          const cleanup = () => {
            clearTimeout(timeout)
            unsubscribe()
            observer.disconnect()
            window.removeEventListener('focus', check)
            document.removeEventListener('focusin', check)
          }
          observer.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
          })
          window.addEventListener('focus', check)
          document.addEventListener('focusin', check)
        })
      }, expectedLabel)
    }

    const measureWarmLaunch = async () => {
      await host.bringToFront()
      await delay(80)
      await armWarmLaunchWaiter('Agent center')
      const shownAndFocused = waitPopupShownAndFocused()
      const ready = page.evaluate(() => window.__benchWarmReady)
      const start = performance.now()
      await Promise.all([
        host.evaluate(() => window.dovo.taskLauncher.showPalette('search')),
        shownAndFocused,
        ready,
      ])
      const elapsedMs = performance.now() - start
      return elapsedMs
    }

    // Complete initial cold session and dismiss before warm-launch trials.
    await dismissPopup(true)

    const warmLaunchSamples = []
    for (let i = 0; i < warmupRuns + measuredRuns; i++) {
      const elapsedMs = await measureWarmLaunch()
      if (i >= warmupRuns) warmLaunchSamples.push(round(elapsedMs, 2))
      await dismissPopup(true)
    }

    // Reopen once for typing-search benchmark.
    await measureWarmLaunch()

    const searchCases = [
      { id: 'appPrefix', query: 'benchmark cal', expectedTitle: 'Benchmark Calendar' },
      { id: 'fuzzyCommand', query: 'grtg', expectedTitle: 'Greeting' },
      { id: 'calculator', query: '2 + 3 * 4', expectedTitle: '14' },
      {
        id: 'studioIpc',
        query: 'payments checkout',
        expectedTitle: 'Studio Bench Target · Payments checkout',
      },
    ]

    const armSearchResultWaiter = async (query, expectedTitle) => {
      await page.evaluate(
        ({ query, expectedTitle }) => {
          window.__benchSearchReady = new Promise((resolve, reject) => {
            let settled = false
            const timeout = setTimeout(() => {
              cleanup()
              reject(
                new Error(
                  `Search "${query}" timed out waiting for active result "${expectedTitle}"`,
                ),
              )
            }, 10000)
            const isReady = () => {
              const input = document.querySelector('input[aria-label="Search palette"]')
              if (!input || input.value !== query) return false
              const activeRow = document.querySelector('div.group.bg-accent')
              if (!activeRow || activeRow.getBoundingClientRect().height <= 0) return false
              const title = activeRow.querySelector('span.font-medium')?.textContent?.trim()
              return title === expectedTitle
            }
            const check = () => {
              if (settled || !isReady()) return
              settled = true
              requestAnimationFrame(() => {
                cleanup()
                resolve()
              })
            }
            const observer = new MutationObserver(check)
            const input = document.querySelector('input[aria-label="Search palette"]')
            const cleanup = () => {
              clearTimeout(timeout)
              observer.disconnect()
              input?.removeEventListener('input', check)
            }
            observer.observe(document.body, {
              childList: true,
              subtree: true,
              characterData: true,
              attributes: true,
            })
            input?.addEventListener('input', check)
            check()
          })
        },
        { query, expectedTitle },
      )
    }

    const clearSearchInput = async () => {
      await page.keyboard.press('Control+a')
      await page.keyboard.press('Backspace')
      await page.waitForFunction(
        () => {
          const input = document.querySelector('input[aria-label="Search palette"]')
          if (!input || input.value !== '' || document.activeElement !== input) return false
          const activeRow = document.querySelector('div.group.bg-accent')
          const title = activeRow?.querySelector('span.font-medium')?.textContent?.trim()
          return title === 'Agent center'
        },
        null,
        { timeout: 5000 },
      )
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())))
    }

    const searchByCase = Object.fromEntries(
      searchCases.map((item) => [item.id, { totalMs: [], settleAfterLastKeyMs: [] }]),
    )
    const allSearchTotalMs = []
    const allSearchSettleMs = []

    for (let i = 0; i < warmupRuns + measuredRuns; i++) {
      for (const item of searchCases) {
        await clearSearchInput()
        await armSearchResultWaiter(item.query, item.expectedTitle)
        const ready = page.evaluate(() => window.__benchSearchReady)
        const start = performance.now()
        await page.keyboard.type(item.query, { delay: 0 })
        const typedAt = performance.now()
        await ready
        const doneAt = performance.now()
        const totalMs = round(doneAt - start, 2)
        const settleMs = round(Math.max(0, doneAt - typedAt), 2)
        if (i >= warmupRuns) {
          searchByCase[item.id].totalMs.push(totalMs)
          searchByCase[item.id].settleAfterLastKeyMs.push(settleMs)
          allSearchTotalMs.push(totalMs)
          allSearchSettleMs.push(settleMs)
        }
      }
    }

    await clearSearchInput()
    const idleOpen = await sampleIdleResources(app, {
      clkTck,
      settleMs: 1000,
      windowMs: idleWindowMs,
      samples: idleSamples,
    })

    await dismissPopup()
    await host.bringToFront()
    const idleHidden = await sampleIdleResources(app, {
      clkTck,
      settleMs: 1500,
      windowMs: idleWindowMs,
      samples: idleSamples,
    })

    assert.deepEqual(pageErrors, [], `Unexpected renderer errors: ${pageErrors.join('; ')}`)
    assert.ok(idleHidden.pssMiB.median > 0, 'Expected positive idle PSS memory measurement')
    assert.ok(idleOpen.pssMiB.median > 0, 'Expected positive open idle PSS memory measurement')

    const report = {
      metadata: {
        timestamp: new Date().toISOString(),
        platform: process.platform,
        kernel: release(),
        cpu: cpus()[0]?.model ?? 'unknown',
        logicalCpus: cpus().length,
        node: process.version,
        electron: await app.evaluate(() => process.versions.electron),
        chromium: await app.evaluate(() => process.versions.chrome),
        warmupRuns,
        measuredRuns,
        idleWindowMs,
        idleSamples,
        fixtureApps: fixtureApps.length,
        fixtureCommands: benchmarkCommands.length,
        fixtureStudioEntries: studioEntries.length,
        clipboardCapture: false,
        liveAccounts: false,
      },
      warmLaunchMs: {
        ...summarize(warmLaunchSamples, 2),
        samples: warmLaunchSamples,
      },
      searchTypingMs: {
        aggregate: {
          totalMs: summarize(allSearchTotalMs, 2),
          settleAfterLastKeyMs: summarize(allSearchSettleMs, 2),
        },
        cases: Object.fromEntries(
          searchCases.map((item) => [
            item.id,
            {
              query: item.query,
              expectedTitle: item.expectedTitle,
              totalMs: summarize(searchByCase[item.id].totalMs, 2),
              settleAfterLastKeyMs: summarize(searchByCase[item.id].settleAfterLastKeyMs, 2),
              samples: searchByCase[item.id].totalMs,
            },
          ]),
        ),
      },
      idle: {
        hidden: idleHidden,
        open: idleOpen,
      },
    }

    if (outputPath) await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n')

    console.log('Desktop Palette Electron Benchmark (isolated Xvfb, no live accounts/clipboard)')
    console.log(
      `Warm launch (n=${report.warmLaunchMs.count}): median=${report.warmLaunchMs.median}ms p95=${report.warmLaunchMs.p95}ms (min=${report.warmLaunchMs.min}ms max=${report.warmLaunchMs.max}ms)`,
    )
    console.log(
      `Typing search aggregate (n=${report.searchTypingMs.aggregate.totalMs.count}): median=${report.searchTypingMs.aggregate.totalMs.median}ms p95=${report.searchTypingMs.aggregate.totalMs.p95}ms | post-last-key median=${report.searchTypingMs.aggregate.settleAfterLastKeyMs.median}ms p95=${report.searchTypingMs.aggregate.settleAfterLastKeyMs.p95}ms`,
    )
    for (const item of searchCases) {
      const entry = report.searchTypingMs.cases[item.id]
      console.log(
        `  - ${item.id} ("${item.query}" -> "${item.expectedTitle}"): median=${entry.totalMs.median}ms p95=${entry.totalMs.p95}ms (post-key median=${entry.settleAfterLastKeyMs.median}ms p95=${entry.settleAfterLastKeyMs.p95}ms)`,
      )
    }
    console.log(
      `Idle hidden (${idleSamples}x${idleWindowMs}ms): cpu median=${idleHidden.cpuPercent.median}% p95=${idleHidden.cpuPercent.p95}% | PSS median=${idleHidden.pssMiB.median}MiB p95=${idleHidden.pssMiB.p95}MiB | RSS median=${idleHidden.rssMiB.median}MiB p95=${idleHidden.rssMiB.p95}MiB`,
    )
    console.log(
      `Idle open (${idleSamples}x${idleWindowMs}ms): cpu median=${idleOpen.cpuPercent.median}% p95=${idleOpen.cpuPercent.p95}% | PSS median=${idleOpen.pssMiB.median}MiB p95=${idleOpen.pssMiB.p95}MiB | RSS median=${idleOpen.rssMiB.median}MiB p95=${idleOpen.rssMiB.p95}MiB`,
    )
    console.log('PALETTE_BENCHMARK_JSON=' + JSON.stringify(report))
  } finally {
    await app?.close()
    await rm(dir, { recursive: true, force: true })
  }
}

if (benchmarkMode) {
  await runBenchmark()
} else {
  await runFunctionalCheck()
}

async function runFunctionalCheck() {
  const dir = await mkdtemp(join(tmpdir(), 'dovo-palette-'))
  const entry = join(dir, 'main.cjs')
  const renderer = join(dir, 'index.html')
  let app
  const runtime = await startRuntime({
    databasePath: ':memory:',
    port: 0,
    ownerToken: randomUUID(),
  })
  const token = randomUUID()
  const address = 'http://127.0.0.1:' + runtime.port
  runtime.services.devices.add('Palette fixture', token)
  const worktrees = []
  const allowFinish = Promise.withResolvers()
  const calls = []
  const usedModels = []
  runtime.services.store.update((workspace) => ({
    ...workspace,
    repositories: [{ id: 'project', name: 'Agent fixture', path: dir, branch: '', kind: 'folder' }],
    tasks: [
      {
        id: 'agent-task',
        repositoryId: 'project',
        agentId: 'second',
        status: 'failed',
        title: 'Review checkout',
        createdAt: new Date().toISOString(),
        messages: [{ id: 'secret', role: 'assistant', text: 'Exclude this chat content' }],
        files: [],
        draft: 'Private draft',
        example: false,
      },
    ],
    agents: [
      {
        id: 'second',
        name: 'Compare',
        provider: 'codex',
        model: 'fixture-deep',
        reasoning: 'high',
        instructions: 'Do not inherit me',
        permission: 'full-access',
        endpoint: 'fixture-codex',
      },
    ],
  }))
  const snapshot = await (
    await fetch(address + '/api/snapshot', { headers: { authorization: 'Bearer ' + token } })
  ).json()
  assert.equal(snapshot.encryptedClipboardSupported, true)
  const runtimeId = snapshot.runtimeId
  async function waitForAgent(event, message) {
    let timer
    try {
      await Promise.race([
        event.promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(message)), 10000)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  const starting = Promise.withResolvers()
  const stopped = Promise.withResolvers()
  runtime.services.titles.save({
    harness: { provider: 'codex', endpoint: '' },
    model: 'fixture-fast',
  })
  runtime.services.agents.get = async () => ({
    run: async (input) => {
      if (input.prompt.includes('Implement one solution in this worktree.')) {
        assert.ok(input.cwd.startsWith(join(dir, 'worktrees') + '/'))
        const index = worktrees.length
        worktrees.push(input.cwd)
        await allowFinish.promise
        await writeFile(
          join(input.cwd, 'payment.js'),
          index === 0 ? 'module.exports=42' : 'module.exports=41',
        )
        input.onText('All tests passed')
        return
      }
      assert.equal(input.tools, 'none')
      const body = JSON.parse(input.prompt)
      assert.equal(input.agent.permission, 'read-only')
      assert.ok(!input.agent.instructions.includes('Do not inherit me'))
      usedModels.push(input.agent.model)
      calls.push(body)
      if (body.question.startsWith('Find records related')) {
        input.onText('[1]')
        return
      }
      if (body.question === 'Wait for stop') {
        starting.resolve()
        await new Promise((resolve) =>
          input.signal.addEventListener('abort', resolve, { once: true }),
        )
        stopped.resolve()
        return
      }
      input.onText('Fixture answer ' + calls.length)
    },
  })
  try {
    await mkdir(join(dir, 'documents'))
    await writeFile(join(dir, 'documents/quarterly-plan.md'), 'Reviewed file preview')
    await mkdir(join(dir, 'applications'))
    await writeFile(
      join(dir, 'applications/fixture.desktop'),
      '[Desktop Entry]\nType=Application\nName=Palette fixture\nExec=/usr/bin/xmessage PaletteFixture\n',
    )
    // The host supplies a controlled catalog. Load the real Studio bundle only in the popup.
    await writeFile(renderer, '<title>Launcher host fixture</title>')
    await symlink(join(desktop, 'dist/assets'), join(dir, 'assets'))
    await build({
      stdin: {
        resolveDir: desktop,
        loader: 'ts',
        contents: `
import {app,BrowserWindow,ipcMain,clipboard} from 'electron'
import {registerTaskLauncher} from './electron/task-launcher'
app.setPath('userData',${JSON.stringify(dir)})
const path=${JSON.stringify(renderer)}
const preload=${JSON.stringify(join(desktop, 'dist-electron/preload.mjs'))}
ipcMain.on('app:info',e=>{e.returnValue={platform:'linux'}})
ipcMain.on('app:settings-read',e=>{e.returnValue={value:null}})
ipcMain.on('app:settings-write',e=>{e.returnValue={}})
ipcMain.handle('clipboard:read-text',()=>clipboard.readText())
ipcMain.handle('clipboard:write-text',(_event,text)=>clipboard.writeText(text))
import {configureLauncherFilesPrivacy} from './electron/launcher-files'
configureLauncherFilesPrivacy({allowedRoots:[${JSON.stringify(join(dir, 'documents'))}]})
const launcher=registerTaskLauncher(path,preload,{
  capture:()=>[{target:{runtimeId:'fixture',taskId:'agent-task',title:'Review checkout'},bounds:{x:0,y:0,width:900,height:640}}],
  restore:async(target,bounds)=>{globalThis.restored={target,bounds}},
  dispose:()=>{}
})
app.on('will-quit',()=>launcher.dispose())
app.whenReady().then(async()=>{
const host=new BrowserWindow({webPreferences:{preload,sandbox:true,contextIsolation:true}})
await host.loadFile(path)
})
`,
      },
      bundle: true,
      platform: 'node',
      conditions: ['development'],
      external: ['electron'],
      outfile: entry,
    })
    app = await electron.launch({
      executablePath: require('electron'),
      args: ['--password-store=basic', entry],
      env: { ...process.env, XDG_DATA_HOME: dir, XDG_DATA_DIRS: dir, WAYLAND_DISPLAY: '' },
    })
    app.process().stderr.on('data', (data) => {
      if (data.toString().includes('task-launcher') || data.toString().includes('conversion'))
        console.log(data.toString().slice(-800))
    })
    const host = await app.firstWindow()
    await host.waitForURL(/index.html$/, { timeout: 10000 })
    await host.waitForFunction(() => window.dovo?.taskLauncher, null, { timeout: 5000 })
    await copyFile(join(desktop, 'dist/index.html'), renderer)
    const popup = app.waitForEvent('window', { timeout: 10000 })
    popup.catch(() => {})
    await host.evaluate(() => window.dovo.taskLauncher.showPalette('settings'))
    const page = await popup
    page.setDefaultTimeout(10000)
    page.on('pageerror', (err) => console.error(err.message))
    const button = (name) => page.getByRole('button', { name, exact: true })
    const field = (name) => page.getByLabel(name, { exact: true })
    await field('Command palette').press('Control+Alt+k')
    await field('Clipboard history').press('Control+Alt+h')
    await field('Quick AI').press('Control+Alt+i')
    await field('Quick AI with selection').press('Control+Alt+s')
    await button('Add AI command').click()
    await field('Command name').fill('Review patch')
    await field('Command value').fill('Review {branch} for {project}.')
    await button('Done').click()
    await button('Add AI command').click()
    await field('Command name').fill('Shorten my copy')
    await field('Command value').fill('Make this shorter.')
    await field('Follow-up instructions').fill('Explain the changes.')
    await field('Answer contains').fill('fixture answer')
    await field('Command shortcut').press('Control+Alt+u')
    await button('Done').click()
    await button('Add link').click()
    await field('Command name').fill('Review board')
    await field('Command value').fill('https://example.test/board')
    await button('Done').click()
    await button('Add link').click()
    await field('Command name').fill('Search issues')
    await field('Command value').fill('http://example.test/search?q={query}')
    await field('Command shortcut').press('Control+Alt+j')
    await button('Done').click()
    await button('Add snippet').click()
    await field('Command name').fill('Greeting')
    await field('Command value').fill('Hello from the launcher')
    await field('Command shortcut').press('Control+Alt+y')
    await button('Done').click()
    await button('Add prompt').click()
    await field('Command name').fill('Review release')
    await field('Command value').fill('Check the last change')
    await button('Done').click()
    await button('Save settings').click()
    await field('Search palette').waitFor()
    const show = async (key) => {
      await host.bringToFront()
      execFileSync('xdotool', ['key', '--clearmodifiers', key])
      await page.waitForFunction(() => document.hasFocus())
    }
    await page.screenshot({ path: 'work/system-palette.png' })
    await button('Close palette').click()
    await show('ctrl+alt+k')
    await field('Search palette').fill('2 + 3 * 4')
    await page.getByText('14', { exact: true }).waitFor()
    await field('Search palette').press('Enter')
    assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), '14')
    await app.evaluate(() => {
      const request = globalThis.fetch
      globalThis.rateRequests = []
      globalThis.fetch = (url, options) => {
        if (url.origin !== 'https://api.frankfurter.dev') return request(url, options)
        globalThis.rateRequests.push(url.href)
        return Promise.resolve(
          Response.json([{ base: 'EUR', quote: 'USD', rate: 1.2, date: '2025-01-03' }]),
        )
      }
    })
    await show('ctrl+alt+k')
    await field('Search palette').fill('125 EUR to USD')
    await page.getByText('Convert 125 EUR to USD', { exact: true }).waitFor()
    assert.deepEqual(await app.evaluate(() => globalThis.rateRequests), [])
    await field('Search palette').press('Enter')
    await page.getByText(/ECB .*2025-01-03/).waitFor()
    assert.deepEqual(await app.evaluate(() => globalThis.rateRequests), [
      'https://api.frankfurter.dev/v2/rates?base=EUR&quotes=USD&providers=ecb',
    ])
    await field('Search palette').press('Enter')
    assert.match(await app.evaluate(({ clipboard }) => clipboard.readText()), /150[.,]00/)
    await show('ctrl+alt+k')
    await field('Search palette').fill('grtg')
    await page.getByText('Greeting', { exact: true }).waitFor()
    await button('Close palette').click()
    await show('ctrl+alt+j')
    await field('Search term').fill('hello & hello')
    await field('Search term').press('Escape')
    await field('Search palette').waitFor()
    await button('Close palette').click()
    await host.bringToFront()
    execFileSync('xdotool', ['key', '--clearmodifiers', 'ctrl+alt+y'])
    assert.equal(
      await app.evaluate(({ clipboard }) => clipboard.readText()),
      'Hello from the launcher',
    )
    await show('ctrl+alt+k')
    await field('Search palette').fill('manage applications')
    await field('Search palette').press('Enter')
    await button('Hide Palette fixture').click()
    await button('Show Palette fixture').waitFor()
    await button('Back').click()
    await field('Search palette').fill('Palette fixture')
    assert.equal(await page.getByText('Application', { exact: true }).count(), 0)
    await field('Search palette').fill('manage applications')
    await field('Search palette').press('Enter')
    await button('Show Palette fixture').click()
    await button('Hide Palette fixture').waitFor()
    await button('Back').click()
    await field('Search palette').fill('Palette fixture')
    await page.getByText('Application', { exact: true }).waitFor()
    await field('Search palette').press('Enter')
    execFileSync('xdotool', ['search', '--sync', '--name', 'xmessage'], { timeout: 5000 })
    await show('ctrl+alt+h')
    await page.getByText(/Clipboard history is off/).waitFor()
    await button('Palette settings').click()
    await page.getByText('Remember copied text').click()
    await button('Save settings').click()
    await field('Search palette').waitFor()
    await host.evaluate(
      async (connection) => {
        const bridge = window.dovo.taskLauncher
        const id = 'fixture'
        await bridge.sync({
          version: 1,
          activeId: id,
          profiles: [{ id, name: 'Paired test computer', connection }],
        })
        await bridge.syncTargets([{ id, runtimeId: connection.runtimeId }])
      },
      { token, address, runtimeId },
    )
    await button('Close palette').click()
    await show('ctrl+alt+k')
    await field('Search palette').fill('Thread layouts')
    await field('Search palette').press('Enter')
    await field('Layout name').fill('Checkout desk')
    await button('Save layout').click()
    await button('Restore').click()
    await page.getByText(/Restored 1 thread window/).waitFor()
    assert.equal(await app.evaluate(() => globalThis.restored.target.taskId), 'agent-task')
    await button('Remove').click()
    await button('Confirm remove').click()
    await button('Restore').waitFor({ state: 'detached' })
    await button('Back').click()
    await field('Search palette').fill('Find files on this desktop')
    await field('Search palette').press('Enter')
    await field('File name').fill('quarterly-plan')
    await button('Find files').click()
    await button('Preview').click()
    await page.getByText(/Reviewed file preview/).waitFor()
    await button('Back').click()
    await button('Back').click()
    await button('Palette settings').click()
    await button('Shorten my copy').click()
    await button('Command computer').click()
    await page.getByRole('option', { name: 'Paired test computer' }).click()
    await button('Command model').click()
    await page.getByRole('option', { name: /fixture-deep/ }).click()
    await button('Done').click()
    await button('Save settings').click()
    console.log(
      'File search and preview, layout save, restore and delete, preferred model selection passed.',
    )
    const toggleLearning = async () => {
      await button('Palette settings').click()
      await page.getByText('Learn my frequent commands on this desktop', { exact: true }).click()
      await page.getByText('Use context from the previous window', { exact: true }).click()
      await button('Save settings').click()
      await field('Search palette').waitFor()
    }
    await toggleLearning()
    await button('Close palette').click()
    for (let i = 0; i < 2; i++) {
      await show('ctrl+alt+k')
      await page.getByText('Quick AI', { exact: true }).first().click()
      await page.getByRole('button', { name: /^Use Electron/i }).click()
      assert.match(await field('Attached text').inputValue(), /Launcher host fixture/)
      assert.equal(calls.length, 0)
      await button('Close palette').click()
    }
    await show('ctrl+alt+k')
    await page.getByText('Often used from this app', { exact: true }).waitFor()
    await toggleLearning()
    assert.equal(await page.getByText(/Often used|Frequently used/).count(), 0)
    console.log('Currency request, reviewed window context and reversible suggestions passed.')
    await field('Search palette').fill('Review patch')
    await field('Search palette').press('Enter')
    await field('Value for branch').fill('experiment')
    assert.ok(await button('Review in Quick AI').isDisabled())
    await field('Value for project').fill('Studio')
    await button('Review in Quick AI').click()
    assert.equal(await field('Ask Quick AI').inputValue(), 'Review experiment for Studio.')
    await button('Close palette').click()
    await host.evaluate(() => {
      const bridge = window.dovo.taskLauncher.studio
      const entries = ['First', 'Second'].map((id) => ({
        id,
        title: 'Routing test ' + id,
        detail: 'Fixture',
        category: 'Studio',
      }))
      bridge.onQuery(({ text, key, mode }) => {
        if (mode === 'related')
          return void bridge.publish(key, [
            {
              id: 'private-url',
              runtimeId: 'fixture',
              taskId: 'agent-task',
              category: 'Pipeline',
              title: 'Checkout failed',
              detail: 'Store · Payment · failed',
            },
            {
              id: 'excluded',
              runtimeId: 'fixture',
              taskId: 'private',
              category: 'Issue',
              title: 'Secret payroll',
              detail: 'Confidential',
            },
            {
              id: 'other',
              runtimeId: 'other',
              taskId: 'other',
              category: 'Issue',
              title: 'Another computer',
              detail: 'Excluded',
            },
          ])
        if (mode === 'agents')
          return void bridge.publish(key, [
            {
              id: 'task-row',
              taskId: 'agent-task',
              runtimeId: 'fixture',
              title: 'Review checkout',
              detail: 'Paired test computer',
              category: 'Thread',
            },
          ])
        if (text !== 'Routing test') return
        window.reorder = () => bridge.publish(key, [entries[1]])
        void bridge.publish(key, entries)
      })
      bridge.onRun((id) => {
        window.routed = id
      })
    })
    await show('ctrl+alt+k')
    await field('Search palette').fill('Routing test')
    await page.getByText('Routing test First', { exact: true }).waitFor()
    await field('Search palette').press('ArrowDown')
    assert.match(await page.locator('div.group.bg-accent').innerText(), /Routing test Second/)
    await host.evaluate(() => window.reorder())
    await page.getByText('Routing test First', { exact: true }).waitFor({ state: 'hidden' })
    assert.match(await page.locator('div.group.bg-accent').innerText(), /Routing test Second/)
    await field('Search palette').press('Enter')
    await host.waitForFunction(() => window.routed === 'Second', null, { timeout: 5000 })
    await show('ctrl+alt+k')
    await field('Search palette').fill('Agent center')
    await field('Search palette').press('Enter')
    await page.getByText('Review checkout', { exact: true }).click()
    await button('Ask about this thread').click()
    assert.equal(
      await field('Attached text').inputValue(),
      'Thread: Review checkout\nStatus: failed\nProject: Agent fixture',
    )
    assert.equal(calls.length, 0)
    await button('Close palette').click()
    const setText = (text) => app.evaluate(({ clipboard }, text) => clipboard.writeText(text), text)
    await setText('Xvfb sample A')
    await show('ctrl+alt+h')
    await page.getByText('Xvfb sample A', { exact: true }).waitFor()
    await button('Ask about this copy').click()
    await field('Attached text').waitFor()
    assert.equal(await field('Attached text').inputValue(), 'Xvfb sample A')
    assert.equal(calls.length, 0)
    await button('Summarize').click()
    await button('Ask').click()
    await page.getByText('Fixture answer 1').waitFor()
    assert.equal(calls[0].context, 'Xvfb sample A')
    await field('Ask Quick AI').fill('More detail')
    await field('Ask Quick AI').press('Enter')
    await page.getByText('Fixture answer 2').waitFor()
    assert.equal(calls[1].history[0].answer, 'Fixture answer 1')
    await button('AI model').click()
    await page.getByRole('option', { name: /fixture-deep/ }).click()
    await field('Ask Quick AI').press('Control+r')
    await page.getByText('Fixture answer 3').waitFor()
    assert.deepEqual(calls[2], calls[1])
    assert.deepEqual(usedModels, ['fixture-fast', 'fixture-fast', 'fixture-deep'])
    await button('Previous answer').click()
    await page.getByText('Fixture answer 2').waitFor()
    await button('Next answer').click()
    await page.getByText('Fixture answer 3').waitFor()
    await page.screenshot({ path: 'work/quick-ai-answer.png' })
    await button('Close palette').click()
    await show('ctrl+alt+h')
    await page.getByText('Share new copies across computers').click()
    const passphrase = randomUUID()
    await field('Sync passphrase').fill(passphrase)
    await button('Unlock').press('Enter')
    await page.getByText(/Connected · Paired test computer/).waitFor()
    await setText('Xvfb sample B')
    await page.getByText('Xvfb sample B', { exact: true }).waitFor()
    const stored = () => runtime.services.db.prepare('select * from encrypted_clipboard').all()
    assert.equal(stored().length, 1)
    assert.ok(!JSON.stringify(stored()).includes('Xvfb'))
    await button('Stop sync').press('Enter')
    await page.getByText('Xvfb sample B', { exact: true }).waitFor({ state: 'hidden' })
    await field('Sync passphrase').fill(passphrase)
    await button('Unlock').press('Enter')
    await page.getByText('Xvfb sample B', { exact: true }).waitFor()
    await field('Search palette').press('ArrowDown')
    await field('Search palette').press('Enter')
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('task-launcher'),
      )
      if (win?.isVisible())
        return new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Popup remained visible')), 3500)
          win.once('hide', () => {
            clearTimeout(timeout)
            resolve()
          })
        })
    })
    assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), 'Xvfb sample A')
    await show('ctrl+alt+h')
    await button('Palette settings').click()
    await page.getByText('Share only selected copies', { exact: true }).click()
    await button('Save settings').click()
    await field('Search palette').waitFor()
    await button('Close palette').click()
    await setText('Xvfb sample C')
    await show('ctrl+alt+h')
    await page.getByText('Xvfb sample C', { exact: true }).waitFor()
    assert.equal(stored().length, 1)
    await field('Select copy').first().click()
    await button('Share selected').click()
    assert.equal(stored().length, 1)
    await button('Confirm encrypted share').click()
    await page.getByText('Xvfb sample C', { exact: true }).nth(1).waitFor()
    assert.equal(stored().length, 2)
    assert.ok(!JSON.stringify(stored()).includes('Xvfb'))
    await button('Clear history').click()
    await button('Confirm clear local and shared copies').click()
    await page.getByText('No matching items').waitFor()
    assert.equal(stored().length, 0)
    await button('Close palette').click()
    await show('ctrl+alt+k')
    await field('Search palette').fill('Review release')
    await field('Search palette').press('Enter')
    await page.getByText('Start a thread', { exact: true }).waitFor()
    await page.waitForFunction(() =>
      [...document.querySelectorAll('textarea')].some((i) => i.value === 'Check the last change'),
    )
    await show('ctrl+alt+u')
    await field('Ask Quick AI').waitFor()
    assert.equal(await field('Ask Quick AI').inputValue(), 'Make this shorter.')
    assert.equal(calls.length, 3)
    await button('Close palette').click()
    await show('ctrl+alt+i')
    await field('Ask Quick AI').waitFor()
    await page.screenshot({ path: 'work/quick-ai-home.png' })
    await button('Clear chats').click()
    await button('Back').click()
    await button('Pin Quick AI').click()
    await button('Unpin Quick AI').waitFor()
    await field('Search palette').fill('How does a hash work?')
    await field('Search palette').press('Tab')
    await field('Ask Quick AI').waitFor()
    assert.equal(await field('Ask Quick AI').inputValue(), 'How does a hash work?')
    assert.equal(calls.length, 3)
    await button('Ask').click()
    await page.getByText('Fixture answer 4').waitFor()
    assert.deepEqual(calls[3], { question: 'How does a hash work?', history: [] })
    await button('Copy answer').click()
    await button('Copied').waitFor()
    assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), 'Fixture answer 4')
    await button('Continue in thread').click()
    await page.waitForFunction(() =>
      [...document.querySelectorAll('textarea')].some(
        (i) => i.value.includes('Fixture answer 4') && i.value.includes('Check the last change'),
      ),
    )
    await show('ctrl+alt+i')
    const ask = field('Ask Quick AI')
    await ask.fill('Wait for stop')
    await button('Ask').click()
    await waitForAgent(starting, 'Request did not start')
    await button('Stop').click()
    await waitForAgent(stopped, 'Request did not stop')
    assert.equal(await ask.inputValue(), 'Wait for stop')
    await ask.fill('X'.repeat(16001))
    await ask.press('Enter')
    await page.getByText(/Use up to 16,000/).waitFor()
    assert.equal(calls.length, 5)
    await button('Back').click()
    await button('Palette settings').click()
    await page.getByText('Send search text immediately with Tab').click()
    await button('Save settings').click()
    const search = field('Search palette')
    await search.fill('A rather long piece of writing')
    await search.press('Control+k')
    await field('Filter actions').fill('Shorten my copy')
    await field('Filter actions').press('Enter')
    assert.equal(await ask.inputValue(), 'Make this shorter.')
    assert.equal(await field('Attached text').inputValue(), 'A rather long piece of writing')
    await button('Back').click()
    await field('Filter actions').press('Escape')
    assert.equal(await search.inputValue(), 'A rather long piece of writing')
    assert.equal(calls.length, 5)
    await button('Text actions').click()
    await field('Filter actions').fill('Search issues')
    await field('Filter actions').press('Enter')
    assert.equal(await field('Search term').inputValue(), 'A rather long piece of writing')
    await field('Search term').press('Escape')
    await field('Filter actions').press('Escape')
    await search.fill('Send this once')
    await search.press('Tab')
    await page.getByText('Fixture answer 6').waitFor()
    assert.deepEqual(calls[5], { question: 'Send this once', history: [] })
    await ask.press('Control+n')
    await page.getByRole('button', { name: /Send this once/ }).click()
    await page.getByText('Fixture answer 6').waitFor()
    await button('Back').click()
    await show('ctrl+alt+i')
    await button('Screenshot').click()
    await page.getByAltText('Image preview').waitFor()
    await button('Cancel').click()
    await button('Close palette').click()
    await app.evaluate(({ clipboard }) => clipboard.selection.writeText('Selection for review'))
    await show('ctrl+alt+s')
    assert.equal(await field('Attached text').inputValue(), 'Selection for review')
    await button('Compare fixes').click()
    await page.getByText('Add a Git project to compare implementations.').waitFor()
    await button('Back').click()
    assert.equal(await field('Attached text').inputValue(), 'Selection for review')
    await button('Close palette').click()
    await show('ctrl+alt+i')
    const image = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 700
      canvas.height = 140
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, 700, 140)
      ctx.fillStyle = 'black'
      ctx.font = 'bold 60px sans-serif'
      ctx.fillText('DOVO QUICK AI', 30, 95)
      return canvas.toDataURL().split(',')[1]
    })
    await app.evaluate(
      ({ clipboard, ClipboardItem }, image) =>
        clipboard.write([
          new ClipboardItem({
            'image/png': new Blob([Buffer.from(image, 'base64')], { type: 'image/png' }),
          }),
        ]),
      image,
    )
    await button('Clipboard image').click()
    await page.getByAltText('Image preview').waitFor()
    await page.getByRole('checkbox', { name: /Save this region/ }).click()
    await button('Extract text').click()
    assert.match(await field('Attached text').inputValue({ timeout: 45000 }), /DOVO/i)
    assert.equal(calls.length, 6)
    await button('Close palette').click()
    await show('ctrl+alt+k')
    await search.fill('Saved clips')
    await search.press('Enter')
    await field('Filter saved clips').fill('DOVO')
    await page.getByRole('button', { name: /Clipboard image/ }).click()
    await page.getByAltText('Clipboard image').waitFor()
    await button('Back').click()
    await button('Remove').click()
    await button('Confirm remove').click()
    await page.getByText('Clipboard image', { exact: true }).waitFor({ state: 'detached' })
    await field('Add text file').setInputFiles({
      name: 'fixture.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('test document contents'),
    })
    await page.getByRole('button', { name: /fixture.md/ }).click()
    await button('Review in Quick AI').click()
    assert.equal(await field('Attached text').inputValue(), 'test document contents')
    assert.equal(calls.length, 6)
    await button('Close palette').click()
    console.log(
      'Calculator, template, X11 selection, clipboard OCR, saved clips and review passed.',
    )
    await setText('Fixture answer 4')
    await show('ctrl+alt+k')
    const delayed = Promise.withResolvers()
    await page.route(
      '**/api/desktop/quick-ai',
      async (route) => {
        await delayed.promise
        await route.continue()
      },
      { times: 1 },
    )
    await search.fill('Review first')
    await search.press('Tab')
    await button('Attach clipboard').click()
    await field('Attached text').waitFor()
    delayed.resolve()
    await page.waitForFunction(() =>
      [...document.querySelectorAll('button')].some(
        (b) => b.textContent.trim() === 'Ask' && !b.disabled,
      ),
    )
    assert.equal(await field('Attached text').inputValue(), 'Fixture answer 4')
    assert.equal(calls.length, 6)
    await button('Back').click()
    await search.fill('Reproduce the problem')
    await search.press('Control+Shift+Enter')
    const delegate = page.getByRole('checkbox', { name: 'Delegate in a new Git worktree' })
    const chooseProject = page.getByText('Choose a Git project to delegate in a new worktree.')
    await chooseProject.waitFor()
    assert.ok(await delegate.isChecked())
    await delegate.click()
    await chooseProject.waitFor({ state: 'detached' })
    await delegate.click()
    await chooseProject.waitFor()
    assert.equal(runtime.services.store.get().tasks.length, snapshot.workspace.tasks.length)
    await show('ctrl+alt+k')
    await page.route('**/api/snapshot?scope=overview', async (route) => {
      if (route.request().method() !== 'GET') return route.continue()
      const response = await route.fetch({
        headers: { ...route.request().headers(), 'if-none-match': '' },
      })
      assert.equal(response.status(), 200)
      const json = await response.json()
      delete json.quickAiSupported
      await route.fulfill({
        response,
        json,
        headers: { ...response.headers(), etag: '"fixture-old-runtime"' },
      })
    })
    await search.fill('Keep this on an older computer')
    await search.press('Tab')
    await page.getByText(/Update this computer to use Quick AI/).waitFor()
    await button('Continue in thread').click()
    await page.waitForFunction(() =>
      [...document.querySelectorAll('textarea')].some(
        (i) =>
          i.value.includes('Keep this on an older computer') &&
          i.value.includes('Check the last change'),
      ),
    )
    assert.equal(calls.length, 6)
    assert.equal(runtime.services.store.get().tasks.length, snapshot.workspace.tasks.length)
    await page.unroute('**/api/snapshot?scope=overview')
    await show('ctrl+alt+k')
    await search.fill('duplicate charge')
    await page.getByText('Find related work', { exact: true }).click()
    assert.equal(await field('Describe related work').inputValue(), 'duplicate charge')
    await field('Include Secret payroll').click()
    assert.equal(await page.getByText(/Another computer/).count(), 0)
    assert.equal(calls.length, 6)
    await page.screenshot({ path: 'work/launcher-review.png' })
    await button('Search with AI').click()
    await button('Show all labels').waitFor()
    assert.equal(calls[6].context, '[1,"Pipeline","Checkout failed","Store · Payment · failed"]')
    assert.equal(calls[6].history.length, 0)
    assert.equal(await page.getByText(/Secret payroll/).count(), 0)
    assert.equal(worktrees.length, 0)
    if (process.env.DOVO_CHECKPOINT_APPS === '1' && process.env.DOVO_OFFLINE_NODE_TRIAGE === '1') {
      const repo = join(dir, 'fixture-repo')
      await mkdir(repo)
      const git = (...args) => execFileSync('git', args, { cwd: repo })
      git('init', '-b', 'main')
      await writeFile(join(repo, 'payment.js'), 'module.exports=0')
      await writeFile(
        join(repo, 'payment.test.js'),
        "require('node:test')('payment',()=>require('node:assert').equal(require('./payment'),42))",
      )
      await writeFile(
        join(repo, 'index.html'),
        '<title>Checkout demo</title><button style="position:fixed;inset:0" onclick="document.title=123">Pay</button>',
      )
      git('add', '.')
      git(
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=test@example.test',
        'commit',
        '-m',
        'Initial',
      )
      runtime.services.preferences.save({
        enableArtifacts: true,
        worktreesRoot: join(dir, 'worktrees'),
      })
      runtime.services.store.update((w) => ({
        ...w,
        repositories: [
          ...w.repositories,
          { id: 'race-project', path: repo, branch: 'main', name: 'Payments' },
        ],
      }))
      await button('Compare fixes').click()
      const objective = await field('Shared objective').inputValue()
      assert.match(objective, /Checkout failed/)
      assert.doesNotMatch(objective, /payroll|private-url/)
      assert.ok(await button('Start both agents').isDisabled())
      await page.getByRole('checkbox', { name: /Run offline Node tests automatically/ }).click()
      const consent = page.getByRole('checkbox', { name: /Run both saved agents/ })
      await consent.click()
      await field('Shared objective').fill(objective + ' Check the totals.')
      assert.ok(await button('Start both agents').isDisabled())
      await consent.click()
      await button('Start both agents').click()
      await button('Back to comparisons').waitFor()
      await page.evaluate(() => window.dovo.taskLauncher.dismiss())
      allowFinish.resolve()
      await show('ctrl+alt+k')
      await search.fill('Compare two agents')
      await search.press('Enter')
      await page.getByRole('button', { name: /Reopen A · Compare/ }).click()
      await page.getByText('Checkout demo', { exact: true }).nth(1).waitFor({ timeout: 60000 })
      assert.equal(new Set(worktrees).size, 2)
      assert.equal(await readFile(join(repo, 'payment.js'), 'utf8'), 'module.exports=0')
      await button('Compare Node tests').click()

      await page.getByText(/Only this version passed/).waitFor({ timeout: 145000 })
      await page.screenshot({ path: 'work/launcher-comparison.png' })
      await button('Audit').first().click()
      await page.getByText(/1280px · 0px overflow/).waitFor()
      await page
        .getByRole('button', { name: /^Interact with / })
        .first()
        .click()
      await page.getByText('123', { exact: true }).waitFor()
      assert.equal(await page.getByText('Checkout demo', { exact: true }).count(), 1)
      await button('Stop').first().click()
      await button('Stop').first().click()
      await button('Reopen').nth(1).waitFor()
      console.log('Two agent worktrees, Docker previews and independent regression checks passed.')
      await page.evaluate(() => window.dovo.taskLauncher.dismiss())
      await show('ctrl+alt+k')
      await search.fill('Project evidence')
      await search.press('Enter')
      await button('Last 24 hours on this computer').click()
      await page.getByText(/recent failed runs/).waitFor()
      await button('Review impact and team').click()
      await button('Close impact review').waitFor()
      await field('Project search').fill('payment')
      await button('Search locally').click()
      await page.getByRole('checkbox').first().click()
      await page.screenshot({ path: 'work/launcher-evidence.png' })
      await button('Review in Quick AI').click()
      assert.match(await field('Attached text').inputValue(), /payment/i)
      assert.equal(calls.length, 7)
      await button('Close palette').click()
    }
    await show('ctrl+alt+u')
    await field('Ask Quick AI').press('Enter')
    await button('Review follow-up').click()
    assert.equal(await field('Ask Quick AI').inputValue(), 'Explain the changes.')
    assert.equal(await field('Attached text').inputValue(), 'Fixture answer 8')
    assert.equal(calls.length, 8)
    assert.equal(usedModels.at(-1), 'fixture-deep')
    console.log('Reviewed search sent only the checked label. Conditional follow-up stayed unsent.')
    console.log(
      'Quick AI keyboard, clipboard, regeneration, shortcuts, pinning and unsent handoff passed.',
    )
    console.log(
      'Native launcher opened from another window, hid/restored and launched an app, restored encrypted clipboard history, cleared it and prepared the saved prompt.',
    )
  } catch (error) {
    console.error(error)
    for (const page of app?.windows() ?? [])
      if (page.url().includes('task-launcher')) {
        console.log(
          await page.evaluate(() => ({
            hidden: document.hidden,
            focus: document.hasFocus(),
            width: window.innerWidth,
            height: window.innerHeight,
          })),
        )
        console.log(
          await app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().map((w) => [
              w.isVisible(),
              w.isFocused(),
              w.isMinimized(),
              w.getBounds(),
            ]),
          ),
        )
        console.log((await page.locator('body').innerText()).slice(0, 600))
        await page.screenshot({ path: 'work/palette-debug.png', timeout: 1600 }).catch(() => {})
      }
    throw error
  } finally {
    allowFinish.resolve()
    await app?.close()
    await runtime.close()
    await rm(dir, { recursive: true, force: true })
  }
}
