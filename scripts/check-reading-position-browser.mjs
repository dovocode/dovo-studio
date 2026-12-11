import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const mocks = {
  '@dovo/studio-core': 'export const reducedMotion=()=>true;',
  '@dovo/studio-core/state': "export {useState as useApplicationState} from 'react';",
  '@dovo/protocol': `export * from '${root}packages/protocol/src/conversation/reading-position.ts';`,
}
const built = await build({
  stdin: {
    contents: `import {createRoot} from 'react-dom/client';import {Activity,useState,useCallback} from 'react';import {Conversation,ConversationContent,ConversationHistory} from '${root}packages/studio-ui/src/components/ai-elements/conversation.tsx';
function Thread({scope,initialCount,idPrefix='row-'}){const[start,setStart]=useState(initialCount!==undefined?40-initialCount:scope.startsWith('a')?20:0);const[busy,setBusy]=useState(false);const[height,setHeight]=useState(0);const[active,setActive]=useState(true);window.showThread=setActive;window.grow=()=>setHeight(400);const load=useCallback(()=>{window.loads++;setBusy(true);setTimeout(()=>{setStart(0);setBusy(false)},window.delay??20)},[]);return <Conversation style={{height:500,display:active?'flex':'none',flexDirection:'column'}}><ConversationHistory active={active} positionKey={scope} hasEarlier={start>0} loadingEarlier={busy} onLoadEarlier={start>0&&!busy?load:undefined}><ConversationContent data-content style={{display:'flex',flexDirection:'column',padding:0}}>{busy&&<span>Loading earlier</span>}{Array.from({length:40-start},(_,i)=>start+i).map(i=><section data-conversation-anchor id={scope+'-'+idPrefix+i} key={i} style={{height:100+i*3,flexShrink:0}}>Row {i}</section>)}<div style={{height,flexShrink:0}}/></ConversationContent></ConversationHistory></Conversation>}
function App(){const[view,setView]=useState({scope:'a-token1',instance:0,initialCount:undefined,idPrefix:'row-',activityMode:null});window.openThread=(scope,opts={})=>setView(current=>({scope,instance:current.instance+1,initialCount:opts.initialCount,idPrefix:opts.idPrefix??'row-',activityMode:opts.activityMode??null}));if(view.activityMode){return <Activity mode={view.activityMode}><div style={{height:500,display:'flex',flexDirection:'column'}}><Thread scope={view.scope}/></div></Activity>;}return <Thread key={view.scope+':'+view.instance} scope={view.scope} initialCount={view.initialCount} idPrefix={view.idPrefix}/>};window.loads=0;createRoot(document.getElementById('app')).render(<App/>);`,
    resolveDir: root + 'packages/studio-ui',
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  nodePaths: [root + 'packages/studio-ui/node_modules'],
  plugins: [
    {
      name: 'boundaries',
      setup(b) {
        b.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'mock' } : undefined,
        )
        b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: root + 'packages/studio-ui',
        }))
      },
    },
  ],
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent(
    '<style>*{box-sizing:border-box}body{margin:0}.flex{display:flex}.flex-col{flex-direction:column}.flex-1{flex:1}.overflow-y-hidden{overflow-y:hidden}.min-h-0{min-height:0}</style><div id="app"></div>',
  )
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const scroller = page.locator('[role=log] > div')
  await page.waitForFunction(() => {
    const e = document.querySelector('[role=log] > div')
    return e && e.scrollHeight - e.clientHeight - e.scrollTop < 3
  })
  // User scrolls to a row in the current page, then loads older messages and keeps reading.
  await scroller.dispatchEvent('wheel')
  await scroller.evaluate((e) => {
    e.scrollTop = 0
    e.dispatchEvent(new Event('scroll'))
  })
  await page.waitForSelector('#a-token1-row-10')
  await scroller.evaluate((e) => {
    const row = document.getElementById('a-token1-row-10')
    e.scrollTop += row.getBoundingClientRect().top - e.getBoundingClientRect().top + 27
    e.dispatchEvent(new Event('scroll'))
  })
  await page.waitForFunction(
    () => Math.abs(document.getElementById('a-token1-row-10').getBoundingClientRect().top + 27) < 2,
  )
  // Capture runs on an animation frame; navigation cleanup also records synchronously.
  await page.evaluate(() => window.openThread('b-token1'))
  await page.waitForSelector('#b-token1-row-10')
  await page.waitForFunction(() => {
    const e = document.querySelector('[role=log] > div')
    return e.scrollHeight - e.clientHeight - e.scrollTop < 3
  })
  await page.evaluate(() => window.openThread('a-token1'))
  await page.waitForSelector('#a-token1-row-10')
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('[data-content]')).visibility === 'visible',
  )
  assert.ok(
    Math.abs(
      (await page.locator('#a-token1-row-10').evaluate((e) => e.getBoundingClientRect().top)) + 27,
    ) < 3,
    'restores a stable anchor after fetching missing history',
  )
  assert.ok((await page.evaluate(() => window.loads)) >= 2)
  const before = await scroller.evaluate((e) => e.scrollTop)
  await page.evaluate(() => window.grow())
  await page.waitForFunction(
    () => document.querySelector('[data-content]').lastElementChild.clientHeight === 400,
  )
  assert.equal(
    await scroller.evaluate((e) => e.scrollTop),
    before,
    'streaming below a reader preserves the reading position',
  )
  await page.evaluate(() => window.showThread(false))
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('[role=log]')).display === 'none',
  )
  await page.evaluate(() => window.showThread(true))
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('[data-content]')).visibility === 'visible',
  )
  assert.ok(
    Math.abs(
      (await page.locator('#a-token1-row-10').evaluate((e) => e.getBoundingClientRect().top)) + 27,
    ) < 3,
    'reopening a mounted hidden thread restores the reader',
  )
  // Identical thread IDs on a different credential cannot retrieve the previous position.
  await page.evaluate(() => window.openThread('a-token2'))
  await page.waitForSelector('#a-token2-row-39')
  await page.waitForFunction(() => {
    const e = document.querySelector('[role=log] > div')
    return e.scrollHeight - e.clientHeight - e.scrollTop < 3
  })
  // A gesture while an old anchor's history is loading cancels the pending restore.
  await page.evaluate(() => {
    window.delay = 300
    window.openThread('a-token1')
  })
  await page.waitForFunction(() =>
    document.querySelector('[data-content]')?.textContent.includes('Loading earlier'),
  )
  await scroller.dispatchEvent('wheel')
  await scroller.evaluate((e) => {
    e.scrollTop = 100
    e.dispatchEvent(new Event('scroll'))
  })
  await page.waitForSelector('#a-token1-row-10')
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('[data-content]')).visibility === 'visible',
  )
  assert.ok(
    Math.abs(
      (await page.locator('#a-token1-row-10').evaluate((e) => e.getBoundingClientRect().top)) + 27,
    ) > 30,
    'a new gesture wins over the remembered anchor',
  )
  // Stray upward trackpad momentum while a reopened thread is still hidden cannot leave it at top.
  await page.evaluate(() => {
    window.delay = 20
    const origRAF = window.requestAnimationFrame.bind(window)
    const queue = []
    let hold = true
    window.requestAnimationFrame = (cb) => {
      if (hold) {
        queue.push(cb)
        return queue.length
      }
      return origRAF(cb)
    }
    window.releaseReopenFrames = () => {
      hold = false
      window.requestAnimationFrame = origRAF
      for (const cb of queue.splice(0)) origRAF(cb)
    }
    window.openThread('wheel-reopen')
  })
  await page.waitForSelector('#wheel-reopen-row-39', { state: 'attached' })
  await page.evaluate(() => {
    const el = document.querySelector('[role=log] > div')
    el.scrollTop = 0
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }))
    window.releaseReopenFrames()
  })
  await page.waitForFunction(() => {
    const e = document.querySelector('[role=log] > div')
    const c = document.querySelector('[data-content]')
    return (
      e &&
      c &&
      getComputedStyle(c).visibility === 'visible' &&
      e.scrollHeight - e.clientHeight - e.scrollTop < 3
    )
  })
  // Following a short thread that expands >80px right before unmount cannot poison readingPositions with scrollOffset 0.
  await page.evaluate(() => window.openThread('short-grow', { initialCount: 1 }))
  await page.waitForSelector('#short-grow-row-39')
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('[data-content]')).visibility === 'visible',
  )
  await page.evaluate(() => {
    const content = document.querySelector('[data-content]')
    const spacer = document.createElement('div')
    spacer.style.height = '1200px'
    spacer.style.flexShrink = '0'
    content.append(spacer)
    window.openThread('b-token1')
  })
  await page.waitForSelector('#b-token1-row-39')
  await page.evaluate(() => window.openThread('short-grow', { initialCount: 40 }))
  await page.waitForSelector('#short-grow-row-39')
  await page.waitForFunction(() => {
    const e = document.querySelector('[role=log] > div')
    const c = document.querySelector('[data-content]')
    return (
      e &&
      c &&
      getComputedStyle(c).visibility === 'visible' &&
      e.scrollHeight - e.clientHeight - e.scrollTop < 3
    )
  })
  // A saved anchor that no longer exists after paging earlier history returns to latest instead of top.
  await page.evaluate(() => window.openThread('a-regroup', { initialCount: 20, idPrefix: 'old-' }))
  await page.waitForSelector('#a-regroup-old-39')
  await page.waitForFunction(() => {
    const e = document.querySelector('[role=log] > div')
    const c = document.querySelector('[data-content]')
    return (
      e &&
      c &&
      getComputedStyle(c).visibility === 'visible' &&
      e.scrollHeight - e.clientHeight - e.scrollTop < 3
    )
  })
  await page.waitForTimeout(40)
  await scroller.dispatchEvent('wheel', { deltaY: -40 })
  await scroller.evaluate((e) => {
    e.scrollTop = 900
    e.dispatchEvent(new Event('scroll'))
  })
  await page.waitForTimeout(50)
  await page.evaluate(() => window.openThread('b-token1'))
  await page.waitForSelector('#b-token1-row-39')
  await page.evaluate(() => window.openThread('a-regroup', { initialCount: 20, idPrefix: 'new-' }))
  await page.waitForSelector('#a-regroup-new-0')
  await page.waitForFunction(() => {
    const e = document.querySelector('[role=log] > div')
    const c = document.querySelector('[data-content]')
    return (
      e &&
      c &&
      getComputedStyle(c).visibility === 'visible' &&
      e.scrollHeight - e.clientHeight - e.scrollTop < 3
    )
  })
  // React <Activity> hide/show preserves a scrolled-up reading position without jumping to bottom.
  await page.evaluate(() => window.openThread('activity-tab', { activityMode: 'visible' }))
  await page.waitForSelector('#activity-tab-row-39')
  await page.waitForFunction(() => {
    const e = document.querySelector('[role=log] > div')
    const c = document.querySelector('[data-content]')
    return (
      e &&
      c &&
      getComputedStyle(c).visibility === 'visible' &&
      e.scrollHeight - e.clientHeight - e.scrollTop < 3
    )
  })
  await page.waitForTimeout(40)
  await scroller.dispatchEvent('wheel', { deltaY: -40 })
  await scroller.evaluate((e) => {
    e.scrollTop = 1800
    e.dispatchEvent(new Event('scroll'))
  })
  await page.waitForTimeout(80)
  await page.evaluate(() => window.openThread('activity-tab', { activityMode: 'hidden' }))
  await page.waitForTimeout(50)
  await page.evaluate(() => window.openThread('activity-tab', { activityMode: 'visible' }))
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('[data-content]')).visibility === 'visible',
  )
  assert.ok(
    Math.abs((await scroller.evaluate((e) => e.scrollTop)) - 1800) < 5,
    'Activity reopen preserves an intentionally scrolled reading position',
  )
  assert.deepEqual(errors, [])
  console.log(
    'Reading-position browser checks passed: missing history, measured anchor, streaming, credential isolation, interruption, reopen wheel, short growth, regrouped anchor and Activity tab restore.',
  )
} finally {
  await browser.close()
}
