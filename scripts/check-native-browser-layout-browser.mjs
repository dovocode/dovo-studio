import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const baseline = process.argv.includes('--baseline')
const built = await bundleBrowser(
  {
    stdin: {
      loader: 'ts',
      resolveDir: root,
      contents: `import {batchNativeBrowserHoles,nativeBrowserBounds,nativeBrowserOcclusion,observeNativeBrowserLayout,onNativeBrowserFrameLayout,updateNativeBrowserPreviewElement,nativeBrowserHole} from './packages/extension-tasks/src/browser/native-browser-layout';
window.makeHole=nativeBrowserHole;
window.batchHoles=batchNativeBrowserHoles;
window.onFrameLayout=onNativeBrowserFrameLayout;
window.updatePreviewElement=updateNativeBrowserPreviewElement;
window.observeLayout=observeNativeBrowserLayout;
window.start=()=>{
  const slot=document.getElementById('slot');
  let frame;
  window.scans=0;window.scanMs=0;window.occlusion=null;
  const update=()=>{frame=undefined;const start=performance.now();window.scans++;const rect=nativeBrowserBounds(slot);window.occlusion=rect?nativeBrowserOcclusion(slot,rect)??null:null;window.bounds=rect?.toJSON();window.scanMs+=performance.now()-start};
  const schedule=()=>{frame??=requestAnimationFrame(update)};
  ${baseline ? `const observer=new MutationObserver(schedule);observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden','style','class','role','aria-modal','data-state','data-preview-dragging','data-preview-overlay']});window.stop=()=>observer.disconnect();` : 'window.stop=observeNativeBrowserLayout(slot,schedule);'}
  schedule();
};`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
  },
  [],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent(
    '<style>body{margin:0}#pane{position:fixed;left:400px;top:40px;width:700px}#slot{height:500px}#messages{width:350px}</style><main id="messages"></main><section id="pane" data-native-browser-layout><header id="header">Browser</header><div id="slot"></div></section><div id="portal"></div>',
  )
  await page.evaluate(() => {
    document.getElementById('messages').innerHTML = Array.from(
      { length: 4000 },
      (_, i) => '<p>Thread message ' + i + '</p>',
    ).join('')
  })
  await page.evaluate(() =>
    document
      .getElementById('messages')
      .insertAdjacentHTML(
        'beforeend',
        '<details open><summary>Tool result</summary><p id="stream">Streaming</p></details>',
      ),
  )
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.evaluate(() => window.start())
  await page.waitForFunction(() => window.scans > 0)
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  const metrics = await page.evaluate(async () => {
    const before = window.scans,
      ms = window.scanMs
    for (let i = 0; i < 90; i++) {
      document.getElementById('stream').textContent = 'Streaming ' + i
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }
    return { scans: window.scans - before, scanMs: Math.round((window.scanMs - ms) * 100) / 100 }
  })
  console.log(
    JSON.stringify({
      fixture: '90 streaming updates beside a native browser, 4000 message nodes',
      baseline,
      ...metrics,
    }),
  )
  if (!baseline)
    assert.equal(
      metrics.scans,
      0,
      'Unrelated streaming must not trigger browser layout or document scans',
    )
  await page.evaluate(() => {
    const menu = document.createElement('div')
    menu.id = 'menu'
    menu.setAttribute('role', 'menu')
    menu.style.cssText = 'position:fixed;left:450px;top:90px;width:200px;height:100px;z-index:99'
    document.getElementById('portal').append(menu)
  })
  await page.waitForFunction(() => window.occlusion === 'overlay')
  await page.evaluate(() => (document.getElementById('menu').style.left = '10px'))
  await page.waitForFunction(() => window.occlusion === null)
  await page.evaluate(() => {
    const menu = document.getElementById('menu')
    menu.className = 'studio-tooltip'
    menu.style.cssText =
      'position:fixed;left:450px;top:90px;width:200px;height:40px;z-index:99;pointer-events:none'
    menu.removeAttribute('role')
  })
  await page.waitForFunction(() => window.occlusion === 'tooltip')
  await page.evaluate(() => {
    document.getElementById('menu').className = ''
    document.getElementById('menu').style.left = '10px'
  })
  await page.waitForFunction(() => window.occlusion === null)
  await page.evaluate(() => document.getElementById('menu').remove())
  const top = await page.evaluate(() => window.bounds.y)
  await page.evaluate(() => (document.getElementById('header').style.height = '100px'))
  await page.waitForFunction((top) => window.bounds.y > top, top)
  await page.evaluate(() => {
    const wrapper = document.createElement('div')
    wrapper.id = 'wrapper'
    wrapper.style.cssText = 'position:fixed;left:450px;top:90px;z-index:99'
    wrapper.innerHTML = '<div role="menu" style="width:200px;height:100px"></div>'
    document.getElementById('portal').append(wrapper)
  })
  await page.waitForFunction(() => window.occlusion === 'overlay')
  await page.evaluate(() => (document.getElementById('wrapper').style.left = '10px'))
  await page.waitForFunction(() => window.occlusion === null)
  const scans = await page.evaluate(() => window.scans)
  await page.evaluate(() => {
    window.stop()
    document.getElementById('pane').style.left = '420px'
  })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(
    await page.evaluate(() => window.scans),
    scans,
    'Released panes must stop observing layout',
  )
  await page.setContent(
    '<style>html,body{margin:0}#root{position:fixed;inset:0;background:red}#slot{position:absolute;left:100px;top:80px;width:500px;height:350px}#suggestions{position:fixed;left:150px;top:100px;width:200px;height:100px;background:white;z-index:9}</style><div id="root"><div id="slot"></div><div id="suggestions" role="listbox">Inline address suggestions</div></div>',
  )
  await page.evaluate(() => {
    const slot = document.getElementById('slot')
    window.hole = window.makeHole(slot)
    window.hole.update(slot.getBoundingClientRect())
  })
  assert.equal(
    await page.evaluate(() => document.elementFromPoint(400, 250).id),
    '',
    'Uncovered slot is transparent through the app root',
  )
  assert.equal(
    await page.evaluate(() => document.elementFromPoint(200, 150).id),
    'suggestions',
    'Inline address suggestions remain visible and receive clicks',
  )
  await page.evaluate(() => {
    window.second = window.makeHole(document.getElementById('slot'))
    window.second.update(new DOMRect(300, 200, 300, 230))
    window.hole.dispose()
  })
  assert.equal(
    await page.evaluate(() => document.elementFromPoint(400, 250).id),
    '',
    'Overlapping panes must preserve the remaining hole',
  )
  await page.evaluate(() => window.second.dispose())
  assert.equal(
    await page.evaluate(() => document.getElementById('root').style.clipPath),
    '',
    'Last pane restores the root',
  )
  await page.setContent(
    '<style>body{margin:0}#root{position:fixed;inset:0}#under{position:fixed;inset:0}#floating{position:fixed;left:297.1875px;top:111.796875px;width:829.59375px;height:632.390625px;background:red}#slot{width:100%;height:100%}</style><div id="root"><div id="under"></div></div><div id="floating" data-preview-overlay="true"><div id="slot"></div></div>',
  )
  await page.evaluate(() => {
    const slot = document.getElementById('slot')
    window.hole = window.makeHole(slot)
    window.hole.update(slot.getBoundingClientRect())
  })
  assert.equal(
    await page.evaluate(() =>
      window.hole.occlusion(document.getElementById('slot').getBoundingClientRect()),
    ),
    undefined,
    'A floating preview must not treat its own hole as another overlay',
  )
  await page.evaluate(() => window.hole.dispose())
  assert.equal(
    await page.evaluate(() => document.getElementById('floating').style.clipPath),
    '',
    'Fractional preview bounds must not leave a stale clip after cleanup',
  )
  await page.setContent(
    '<style>html,body{margin:0}#root{position:fixed;inset:0;background:red}[data-browser-viewport]{position:fixed;inset:0}#bg{position:absolute;inset:0}#drag{position:absolute;left:200px;top:120px;width:500px;height:360px;background:black;z-index:40}#slot{position:absolute;left:0;top:40px;right:0;bottom:0}#menu{position:fixed;left:220px;top:170px;width:120px;height:80px;background:white;z-index:99}</style><div id="root" data-native-browser-layout><div data-browser-viewport><button id="bg" data-browser-preview-background></button><section id="drag" data-preview-overlay="true" data-preview-dragging="true"><div id="slot"></div></section></div><div id="menu" role="menu">Overlay</div></div>',
  )
  const dragMetrics = await page.evaluate(async () => {
    const slot = document.getElementById('slot')
    const bg = document.getElementById('bg')
    const drag = document.getElementById('drag')
    const rootEl = document.getElementById('root')
    const childHole = window.makeHole(slot)
    const bgHole = window.makeHole(bg)
    let efp = 0
    let qsa = 0
    const origEfp = document.elementFromPoint.bind(document)
    document.elementFromPoint = (...args) => {
      efp++
      return origEfp(...args)
    }
    const origQsa = rootEl.querySelectorAll.bind(rootEl)
    rootEl.querySelectorAll = (...args) => {
      qsa++
      return origQsa(...args)
    }
    let occlusion
    window.batchHoles(() => {
      const childRect = slot.getBoundingClientRect()
      occlusion = childHole.occlusion(childRect)
      childHole.update(childRect)
      bgHole.update(bg.getBoundingClientRect())
    })
    document.elementFromPoint = origEfp
    rootEl.querySelectorAll = origQsa
    const slotPoint = document.elementFromPoint(450, 300)?.id ?? ''
    const menuPoint = document.elementFromPoint(260, 200)?.id ?? ''
    let directCalls = 0
    let observerCalls = 0
    const stopFrame = window.onFrameLayout(() => directCalls++)
    const stopObs = window.observeLayout(slot, () => observerCalls++)
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    observerCalls = 0
    window.updatePreviewElement(drag, () => {
      drag.style.left = '240px'
    })
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    stopFrame()
    stopObs()
    childHole.dispose()
    bgHole.dispose()
    return { occlusion, efp, qsa, slotPoint, menuPoint, directCalls, observerCalls }
  })
  assert.equal(
    dragMetrics.occlusion,
    'overlay',
    'Dragging preview immediately reports overlay occlusion',
  )
  assert.equal(dragMetrics.efp, 0, 'Batched drag layout performs zero elementFromPoint calls')
  assert.equal(
    dragMetrics.qsa,
    1,
    'Batched drag layout scans overlays only once across child and opener holes',
  )
  assert.equal(dragMetrics.slotPoint, '', 'Dragged slot remains transparent through the app root')
  assert.equal(dragMetrics.menuPoint, 'menu', 'Real overlays stay visible above the dragged slot')
  assert.equal(dragMetrics.directCalls, 1, 'Direct frame update notifies layout synchronously')
  assert.equal(
    dragMetrics.observerCalls,
    0,
    'Direct preview style update suppresses redundant MutationObserver frame',
  )
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
