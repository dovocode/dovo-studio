import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from '../../../../scripts/browser/harness.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const pagePath = 'http://192.168.1.20:3000/docs/start?tab=1'

/** Stands in for the remote viewer. Tests send it page states and read the input it receives. */
const viewer = `<script>
const send=(message)=>parent.postMessage({channel:'dovo-browser',...message},'*')
const page={type:'state',url:'http://localhost:3000/app',title:'Remote app',back:false,forward:false,loading:false,editable:false}
addEventListener('message',({data})=>{
  if(data.type==='connect'){send({type:'connection',online:true});send(page)}
  if(data.type==='input')parent.postMessage({channel:'fixture',input:data.input},'*')
  if(data.type==='fixture-state')send({...page,...data.state})
  if(data.type==='fixture-offline')send({type:'connection',online:false})
})
</script>`

const studioCore = `
import {createContext,useContext} from 'react'
import {resolveSettingsTarget} from '@dovo/protocol'
export * from '@dovo/protocol'
export {ConfirmationContext,useConfirmation} from '${root}packages/studio-core/src/confirmation.tsx'
export {ToastContext,useToast} from '${root}packages/studio-core/src/toast.tsx'
export {updateTask,createTask} from '${root}packages/studio-core/src/workspace/actions.ts'
export {studioSyntaxTheme} from '${root}packages/studio-core/src/themes.ts'
export {DiscoveryCache} from '${root}packages/client-runtime/src/index.ts'
export {browserModelCatalogCache} from '${root}packages/studio-core/src/workspace/model-catalog-cache.ts'
export {useSettingsDraft,useConfirmSettingsNavigation,useOptionalSettingsTarget} from '${root}packages/studio-core/src/settings-target.tsx'
export {useSecretReferenceCheck} from '${root}packages/studio-core/src/use-secret-reference-check'
export {startPolling} from '${root}packages/durable-connections/src/polling.ts'
export {reducedMotion} from '${root}packages/studio-core/src/preferences.ts'
export const providers=[]
export const useResolvedTheme=()=>'dark'
export const remoteBrowserHtml=${JSON.stringify(viewer)}
const profile={id:'runtime',name:'LAN runtime',connection:{address:'http://runtime.local',token:'paired-device'}}
const snapshot={workspace:{tasks:[],repositories:[]},...window.runtimeCapabilities}
const sources=[{profile,name:profile.name,scope:'runtime',connected:true,snapshot}]
export const useRuntimeSources=()=>sources
const request=async(path,body)=>({ok:true,ticket:'ticket',tabId:body.tabId,profileId:body.profileId})
const workspace={activeRuntimeId:profile.id,runtimeRegistry:{activeId:profile.id,profiles:[profile]},workspace:snapshot.workspace,connection:profile.connection,request,connected:true,snapshot,runtimes:sources}
const WorkspaceContext=createContext(workspace)
export const useWorkspace=()=>useContext(WorkspaceContext)
export const useWorkspaceSelector=(select)=>select(useWorkspace())
export const sameWorkspaceFields=(a,b)=>Object.keys(b).every(key=>Object.is(a[key],b[key]))
export const defaultAppPreferences={toolsSidebarWidth:420}
export const WorkspaceScope=({children})=>children
export const useSettingsTarget=()=>({target:{},setTarget(){},sources,...resolveSettingsTarget(sources,{environmentId:'',projectId:''},profile.id)})
export const useStudioHost=()=>({browser:window.nativeBrowser})
export const useAppPreferences=()=>({browserProfiles:[{id:'default',name:'Default'}],browserProfileByThread:{},browserAgentAccess:{}})
export const useRemoteBrowserProfiles=()=>({profiles:[{id:'default',name:'Default'}],error:'',loading:false})
export const readAppPreferences=()=>({browserViewport:'fill'})
export const updateAppPreferences=()=>{}
`

/** Panels these tests never open. Their imports would pull the whole chat into the bundle. */
const unusedPanels = {
  './browser-thread-panel': 'export const BrowserThreadPanel=()=>null',
  '../detail/resizable-sidebar': 'export const ResizableSidebar=()=>null',
  './device-list': 'export const DeviceList=()=>null',
  './physical-controls': 'export const PhysicalControls=()=>null',
  './screenshot-attachment':
    'export const useScreenshotAttachment=()=>({editor:null,error:"",busy:false,attach:async()=>{}})',
}

const entry = `
import {createRoot} from 'react-dom/client'
import {TooltipProvider} from '@dovo/studio-ui'
import {BrowserPane} from './src/browser/browser-pane'
import {BrowserTabRow} from './src/browser/browser-tab-row'
window.inputs=[]
addEventListener('message',({data})=>{if(data?.channel==='fixture')window.inputs.push(data.input)})
const root=createRoot(document.getElementById('app'))
window.renderPane=()=>root.render(<TooltipProvider delayDuration={0}><BrowserPane taskId="task"/></TooltipProvider>)
const noop=()=>{}
window.renderRow=(tab,state)=>root.render(<TooltipProvider delayDuration={0}><BrowserTabRow tab={tab} state={state} active={false} busy={false} windows={[]} onSelect={noop} onPin={noop} onSettle={noop} onSnooze={noop} onClose={noop} onMenuOpen={noop} onError={noop}/></TooltipProvider>)
window.renderPinnedGrid=(tabs,activeId)=>root.render(<TooltipProvider delayDuration={0}><div className="studio-browser-sidebar" style={{width:'100%'}}><div className="studio-browser-pin-card"><div className="studio-browser-pin-grid">{tabs.map(({tab,state})=><BrowserTabRow key={tab.id} tab={tab} state={state} active={tab.id===activeId} busy={false} windows={[]} onSelect={noop} onPin={noop} onSettle={noop} onSnooze={noop} onClose={noop} onMenuOpen={noop} onError={noop}/>)}</div></div></div></TooltipProvider>)
`

const styles = readdirSync(`${root}apps/desktop/dist/assets`)
  .filter((file) => file.endsWith('.css'))
  .map((file) => readFileSync(`${root}apps/desktop/dist/assets/${file}`, 'utf8'))

let script
let browser
before(async () => {
  const bundle = await build({
    stdin: { contents: entry, resolveDir: `${root}packages/extension-tasks`, loader: 'tsx' },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    conditions: ['development'],
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'fixture',
        setup(builder) {
          builder.onResolve({ filter: /^@dovo\/studio-core$|^\.\/workspace\/context$/ }, () => ({
            path: 'studio-core',
            namespace: 'fixture',
          }))
          builder.onResolve({ filter: /^\.{1,2}\// }, ({ path, importer }) =>
            importer.includes('/extension-tasks/src/browser/') && path in unusedPanels
              ? { path, namespace: 'fixture' }
              : undefined,
          )
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
            loader: 'js',
            resolveDir: `${root}packages/extension-tasks`,
            contents: unusedPanels[path] ?? studioCore,
          }))
        },
      },
    ],
  })
  script = bundle.outputFiles[0].text
  browser = await chromium.launch()
})
after(() => browser?.close())

async function openFixture(
  t,
  { width = 1000, capabilities = {}, native = false, ...options } = {},
) {
  const page = await browser.newPage({ viewport: { width, height: 600 }, ...options })
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html class="dark"><body style="margin:0"><div id="app" style="height:600px"></div></body></html>',
    }),
  )
  await page.goto('http://localhost/')
  for (const content of styles) await page.addStyleTag({ content })
  await page.evaluate(
    ({ capabilities, native }) => {
      window.runtimeCapabilities = capabilities
      const requestFrame = window.requestAnimationFrame.bind(window)
      window.frames_ = 0
      window.requestAnimationFrame = (callback) => {
        window.frames_ += 1
        return requestFrame(callback)
      }
      if (!native) return
      window.commands = []
      window.nativePage = { url: '', back: false, forward: false, loading: false, loadProgress: 1 }
      window.nativeBrowser = async (command) => {
        window.commands.push(command)
        if (command.action === 'show') {
          // Like Electron, keep reporting the open page until the requested one arrives.
          if (!window.nativePage.loading) window.nativePage.url = command.url
        }
        if (command.action === 'reload' || command.action === 'hard-reload')
          Object.assign(window.nativePage, { loading: true, loadProgress: 0.15 })
        if (command.action === 'stop')
          Object.assign(window.nativePage, { loading: false, loadProgress: 1 })
        return ['status', 'reload', 'hard-reload', 'stop'].includes(command.action)
          ? { ...window.nativePage }
          : undefined
      }
    },
    { capabilities, native },
  )
  await page.addScriptTag({ content: script })
  return page
}

const address = (page) => page.getByRole('textbox', { name: 'Preview URL' })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const actions = (page, ...names) =>
  page.evaluate(
    (names) => window.commands.map(({ action }) => action).filter((name) => names.includes(name)),
    names,
  )
async function openNativePage(t, options) {
  const page = await openFixture(t, { ...options, native: true })
  await page.evaluate(() => window.renderPane())
  await address(page).fill(pagePath)
  await address(page).press('Enter')
  await page.waitForFunction(() => window.commands.some(({ action }) => action === 'show'))
  await button(page, 'Reload').waitFor()
  return page
}
async function openRemotePage(t, options) {
  const page = await openFixture(t, options)
  await page.evaluate(() => window.renderPane())
  await address(page).fill('http://localhost:3000/app')
  await address(page).press('Enter')
  await page.frameLocator('iframe').locator('body').waitFor({ state: 'attached' })
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Preview URL"]')?.value === 'http://localhost:3000/app',
  )
  return page
}
/** Distance between the first letter of the resting address and that of the focused field. */
const addressShift = (page) =>
  page.evaluate(() => {
    const input = document.querySelector('[aria-label="Preview URL"]')
    const resting = document.createRange()
    resting.selectNodeContents(document.querySelector('[data-readable-address]'))
    const start =
      input.getBoundingClientRect().left + parseFloat(getComputedStyle(input).paddingLeft)
    return Math.abs(resting.getBoundingClientRect().left - start)
  })
const sendRemote = (page, message) =>
  page.evaluate(
    (message) => document.querySelector('iframe').contentWindow.postMessage(message, '*'),
    message,
  )
const sendState = (page, state) => sendRemote(page, { type: 'fixture-state', state })

await describe('browser liveliness', { concurrency: 4 }, () => {
  void test('a native page swaps Reload for Stop at once, and back when stopped', async (t) => {
    const page = await openNativePage(t)
    const toolbar = page.getByRole('form', { name: 'Browser navigation' })
    const height = (await toolbar.boundingBox()).height
    const reloadBox = await button(page, 'Reload').boundingBox()

    await button(page, 'Reload').click()
    const stop = button(page, 'Stop loading')
    await stop.waitFor()
    assert.deepEqual(await stop.boundingBox(), reloadBox, 'Stop takes the place of Reload')
    assert.equal(await stop.getAttribute('title'), 'Stop loading')
    await page.waitForFunction(
      () =>
        Number(document.querySelector('[data-browser-load-progress] rect').getAttribute('width')) >
        0.1,
    )
    assert.equal((await toolbar.boundingBox()).height, height, 'The bar adds no height')
    const bar = await page.locator('[data-browser-load-progress]').boundingBox()
    const box = await toolbar.boundingBox()
    assert.equal(bar.height, 2)
    assert.equal(bar.width, box.width, 'The bar spans the toolbar')

    await stop.click()
    await button(page, 'Reload').waitFor()
    assert.deepEqual(await actions(page, 'reload', 'stop'), ['reload', 'stop'])
  })

  void test('a double click on Reload does not stop the page it reloads', async (t) => {
    const page = await openNativePage(t)
    await button(page, 'Reload').dblclick()
    await button(page, 'Stop loading').waitFor()
    assert.deepEqual(await actions(page, 'reload', 'stop'), ['reload'])
  })

  void test('Shift+click on Reload skips the cache', async (t) => {
    const page = await openNativePage(t)
    await button(page, 'Reload').hover()
    await page.getByText('Reload (Shift+click for hard reload)').first().waitFor()
    await button(page, 'Reload').click({ modifiers: ['Shift'] })
    await button(page, 'Stop loading').waitFor()
    assert.deepEqual(await actions(page, 'reload', 'hard-reload'), ['hard-reload'])
  })

  void test('stopping a new address returns to the open page, and the address loads again', async (t) => {
    const page = await openNativePage(t)
    await page.evaluate(() =>
      Object.assign(window.nativePage, { loading: true, loadProgress: 0.15 }),
    )
    const next = 'http://192.168.1.20:3000/slow'
    await address(page).fill(next)
    await address(page).press('Enter')
    await button(page, 'Stop loading').click()
    await page.waitForFunction(
      (url) => document.querySelector('[aria-label="Preview URL"]').value === url,
      pagePath,
    )
    const shows = () =>
      page.evaluate(
        (url) =>
          window.commands.filter((item) => item.action === 'show' && item.url === url).length,
        next,
      )
    const before = await shows()
    await address(page).fill(next)
    await address(page).press('Enter')
    await page.waitForFunction(
      ({ url, before }) =>
        window.commands.filter((item) => item.action === 'show' && item.url === url).length >
        before,
      { url: next, before },
    )
    assert.deepEqual(await actions(page, 'reload'), [], 'It must not reload the previous page')
  })

  void test('the bar uses no frames while idle and finishes after a load', async (t) => {
    const page = await openNativePage(t)
    // A running animation asks for about 24 frames in 400ms. A status poll may ask for one or two.
    const idleFrames = 6
    const framesDuring = async (ms) => {
      const start = await page.evaluate(() => window.frames_)
      await page.waitForTimeout(ms)
      return (await page.evaluate(() => window.frames_)) - start
    }
    await page.waitForTimeout(300)
    assert.ok((await framesDuring(400)) < idleFrames, 'The bar rests')
    await button(page, 'Reload').click()
    // An open tooltip follows its button on every frame.
    await page.mouse.move(500, 400)
    assert.ok((await framesDuring(400)) > idleFrames, 'The bar moves while the page loads')
    await page.evaluate(() => Object.assign(window.nativePage, { loading: false, loadProgress: 1 }))
    await button(page, 'Reload').waitFor()
    await page.waitForFunction(
      () =>
        document.querySelector('[data-browser-load-progress] rect').getAttribute('width') === '0',
    )
    assert.ok((await framesDuring(400)) < idleFrames, 'The bar rests')
  })

  void test('a load does not make the native page re-measure on every frame', async (t) => {
    const page = await openNativePage(t)
    await page.waitForTimeout(300)
    await page.evaluate(() => {
      window.measured = 0
      const measure = Element.prototype.getBoundingClientRect
      Element.prototype.getBoundingClientRect = function () {
        window.measured += 1
        return measure.call(this)
      }
    })
    await button(page, 'Reload').click()
    await page.mouse.move(500, 400)
    await page.waitForTimeout(300)
    const start = await page.evaluate(() => [window.frames_, window.measured])
    await page.waitForTimeout(600)
    const end = await page.evaluate(() => [window.frames_, window.measured])
    assert.ok(end[0] - start[0] > 10)
    assert.ok(end[1] - start[1] < end[0] - start[0], `${end[1] - start[1]} measurements`)
  })

  void test('a remote page stops only where its computer supports it', async (t) => {
    const current = await openRemotePage(t, { capabilities: { browserLivelinessSupported: true } })
    await sendState(current, { loading: true, loadProgress: 0.55 })
    await button(current, 'Stop loading').click()
    await current.waitForFunction(() => window.inputs.some(({ type }) => type === 'stop'))

    const older = await openRemotePage(t)
    await sendState(older, { loading: true })
    await older.locator('button[aria-label="Reload"][aria-busy="true"]').waitFor()
    assert.equal(await button(older, 'Stop loading').count(), 0)
    await older.waitForFunction(
      () =>
        Number(document.querySelector('[data-browser-load-progress] rect').getAttribute('width')) >
        0.05,
    )
    await button(older, 'Reload').click()
    await older.waitForFunction(() => window.inputs.some(({ type }) => type === 'reload'))
    assert.equal(
      await older.evaluate(() => window.inputs.some(({ type }) => type === 'stop')),
      false,
    )
  })

  void test('a lost connection ends the load it was reporting', async (t) => {
    const page = await openRemotePage(t, { capabilities: { browserLivelinessSupported: true } })
    await sendState(page, { loading: true, loadProgress: 0.55 })
    await button(page, 'Stop loading').waitFor()
    await sendRemote(page, { type: 'fixture-offline' })
    await button(page, 'Reconnect').waitFor()
    assert.equal(await page.getByRole('progressbar', { name: 'Page loading' }).count(), 0)
  })

  void test('the toolbar keeps its limits at 380px while an agent loads a page', async (t) => {
    const state = { loading: true, loadProgress: 0.55, agentActiveAt: Date.now() }
    const capabilities = { browserLivelinessSupported: true }
    const narrow = await openRemotePage(t, { width: 380, capabilities })
    await sendState(narrow, state)
    await button(narrow, 'Stop loading').waitFor()
    assert.ok(
      (await narrow.getByRole('form', { name: 'Browser navigation' }).boundingBox()).height <= 60,
    )
    assert.ok((await address(narrow).boundingBox()).width >= 160)
    assert.equal(await narrow.locator('[data-browser-agent-active]').count(), 0)
    assert.ok((await addressShift(narrow)) < 1, 'Focus does not move the address')

    const wide = await openRemotePage(t, { capabilities })
    await sendState(wide, state)
    await wide.getByRole('img', { name: 'An agent is using this page' }).waitFor()
    assert.ok((await addressShift(wide)) < 1, 'Focus does not move the address')
  })

  void test('a resting address reads clearly while the field keeps the exact URL', async (t) => {
    const page = await openNativePage(t)
    const readable = page.locator('[data-readable-address]')
    const color = () => address(page).evaluate((input) => getComputedStyle(input).color)
    await readable.waitFor()
    assert.equal(await readable.innerText(), pagePath, 'HTTP stays visible for a LAN address')
    assert.equal(await address(page).inputValue(), pagePath)
    assert.equal(await color(), 'rgba(0, 0, 0, 0)')

    await address(page).click()
    assert.equal(await readable.isVisible(), false)
    assert.notEqual(await color(), 'rgba(0, 0, 0, 0)')
    assert.deepEqual(
      await address(page).evaluate((input) => [input.selectionStart, input.selectionEnd]),
      [0, pagePath.length],
    )
  })

  void test('Copy URL appears on hover, copies the exact URL and confirms it', async (t) => {
    const page = await openNativePage(t)
    await page.evaluate(() => {
      window.dovoCopyText = async (text) => {
        window.copied = text
      }
    })
    const copy = button(page, 'Copy URL')
    const opacity = () =>
      copy.evaluate((element) => {
        let value = 1
        for (let node = element; node && node !== document.body; node = node.parentElement)
          value *= Number(getComputedStyle(node).opacity)
        return String(value)
      })
    await page.mouse.move(500, 500)
    assert.equal(await opacity(), '0')
    const width = (await address(page).boundingBox()).width
    await address(page).hover()
    assert.equal(await opacity(), '1')
    assert.equal(
      (await address(page).boundingBox()).width,
      width,
      'It takes no width from the input',
    )
    await copy.click()
    await button(page, 'URL copied').waitFor()
    assert.equal(await page.evaluate(() => window.copied), pagePath)
    await copy.waitFor()

    await address(page).fill('search words')
    await address(page).blur()
    assert.equal(await copy.count(), 0, 'A search is not a URL to copy')
  })

  void test('Escape returns the page address and leaves the field', async (t) => {
    const page = await openNativePage(t)
    await address(page).fill('http://192.168.1.20:3000/typo')
    await address(page).press('Escape')
    if (await address(page).evaluate((input) => input === document.activeElement))
      await address(page).press('Escape')
    assert.equal(await address(page).inputValue(), pagePath)
    assert.equal(await address(page).evaluate((input) => input === document.activeElement), false)
  })

  void test('a loading tab keeps its size and respects reduced motion', async (t) => {
    const tab = { id: 'tab', url: pagePath, title: 'LAN app', kind: 'web', profileId: 'default' }
    const state = { key: 'tab', url: pagePath, title: 'LAN app', audible: true, muted: false }
    for (const reducedMotion of ['no-preference', 'reduce']) {
      const page = await openFixture(t, { width: 300, reducedMotion })
      const render = (loading) =>
        page.evaluate(({ tab, state }) => window.renderRow(tab, state), {
          tab,
          state: { ...state, agent: true, loading },
        })
      const row = page.locator('[data-browser-tab-id="tab"]')
      await render(false)
      const size = await row.boundingBox()
      await render(true)
      const ring = page.locator('[data-browser-tab-loading]')
      await ring.waitFor()
      assert.deepEqual(await row.boundingBox(), size)
      const animation = (locator) =>
        locator.evaluate((node) => getComputedStyle(node).animationName)
      const agent = page.locator('[data-browser-activity="agent"] svg')
      const moves = reducedMotion === 'no-preference'
      assert.equal((await animation(ring)) !== 'none', moves)
      assert.equal((await animation(agent)) !== 'none', moves)
    }
  })

  void test('pinned browser tabs render side by side as stacked icon-over-label tiles matching unified mode', async (t) => {
    const tabs = [
      {
        tab: {
          id: 'pin-a',
          url: 'http://192.168.1.20:3000/docs',
          title: 'Docs',
          kind: 'web',
          profileId: 'default',
          pinned: true,
        },
        state: {
          key: 'pin-a',
          url: 'http://192.168.1.20:3000/docs',
          title: 'Docs',
          loading: false,
        },
      },
      {
        tab: {
          id: 'pin-b',
          url: 'http://192.168.1.20:3000/mail',
          title: 'Mail',
          kind: 'web',
          profileId: 'default',
          pinned: true,
        },
        state: undefined,
      },
    ]
    for (const width of [200, 320]) {
      const page = await openFixture(t, { width })
      await page.evaluate(({ tabs }) => window.renderPinnedGrid(tabs, 'pin-a'), { tabs })
      const first = page.locator('[data-browser-tab-id="pin-a"]')
      const second = page.locator('[data-browser-tab-id="pin-b"]')
      await first.waitFor()
      assert.equal(await first.getAttribute('data-pinned'), 'tile')
      assert.equal(await second.getAttribute('data-pinned'), 'tile')
      const [boxA, boxB] = await Promise.all([first.boundingBox(), second.boundingBox()])
      assert.ok(boxA && boxB)
      assert.ok(Math.abs(boxA.y - boxB.y) < 2, `pinned tiles stay side by side at ${width}px`)
      assert.ok(boxB.x > boxA.x, `second pinned tile sits to the right at ${width}px`)

      const favicon = first.locator('.studio-browser-tab-favicon')
      const title = first.locator('.studio-browser-tab-title')
      const live = first.locator('.studio-row-live')
      assert.equal(await title.innerText(), 'Docs')
      assert.equal(await live.count(), 1)
      const [favBox, titleBox] = await Promise.all([favicon.boundingBox(), title.boundingBox()])
      assert.ok(favBox && titleBox)
      assert.ok(
        Math.abs(favBox.width - 36) <= 1 && Math.abs(favBox.height - 36) <= 1,
        '36x36 icon well',
      )
      assert.ok(titleBox.y >= favBox.y + favBox.height, 'title sits beneath the icon well')
    }
  })
})
