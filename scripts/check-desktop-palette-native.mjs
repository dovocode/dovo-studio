import { startRuntime } from '../packages/runtime/dist/index.js'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile, symlink, copyFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { _electron as electron } from 'playwright'

// This test writes a synthetic clipboard. Require a disposable Xvfb session.
if (process.platform !== 'linux' || !process.env.XAUTHORITY?.includes('xvfb-run'))
  throw Error('Use xvfb-run with openbox')
const desktop = resolve('apps/desktop')
const require = createRequire(join(desktop, 'package.json'))
const dir = await mkdtemp(join(tmpdir(), 'dovo-palette-'))
const entry = join(dir, 'main.cjs')
const renderer = join(dir, 'index.html')
let app
const runtime = await startRuntime({ databasePath: ':memory:', port: 0, ownerToken: randomUUID() })
const token = randomUUID()
const address = 'http://127.0.0.1:' + runtime.port
runtime.services.devices.add('Palette fixture', token)
const snapshot = await (
  await fetch(address + '/api/snapshot', { headers: { authorization: 'Bearer ' + token } })
).json()
assert.equal(snapshot.encryptedClipboardSupported, true)
const runtimeId = snapshot.runtimeId
try {
  await mkdir(join(dir, 'applications'))
  await writeFile(
    join(dir, 'applications/fixture.desktop'),
    '[Desktop Entry]\nType=Application\nName=Palette fixture\nExec=/usr/bin/xmessage PaletteFixture\n',
  )
  await copyFile(join(desktop, 'dist/index.html'), renderer)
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
  await button('Add link').click()
  await field('Command name').fill('Review board')
  await field('Command value').fill('https://example.test/board')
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
  const setText = (text) => app.evaluate(({ clipboard }, text) => clipboard.writeText(text), text)
  await setText('Xvfb sample A')
  await show('ctrl+alt+h')
  await page.getByText('Xvfb sample A', { exact: true }).waitFor()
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
  console.log(
    'Native launcher opened from another window, hid/restored and launched an app, restored encrypted clipboard history, cleared it and prepared the saved prompt.',
  )
} catch (error) {
  console.error(error)
  for (const page of app?.windows() ?? [])
    if (page.url().includes('task-launcher')) {
      console.log((await page.locator('body').innerText()).slice(0, 600))
      await page.screenshot({ path: 'work/palette-debug.png', timeout: 1600 }).catch(() => {})
    }
  throw error
} finally {
  await app?.close()
  await runtime.close()
  await rm(dir, { recursive: true, force: true })
}
