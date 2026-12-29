import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from '../../../../../../scripts/browser/harness.mjs'

const root = fileURLToPath(new URL('../../../../../../', import.meta.url))
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';
import {useConversationHistory} from '${root}apps/mobile/src/tasks/conversation/state/use-conversation-history.ts';
const live={id:'thread',messages:[{id:'new'}],turns:[],historyBefore:'new',historyRevision:1};
const summary={...live,messages:[],turns:undefined,historyBefore:undefined};
function App(){const loading=!!window.loadingThread;const history=useConversationHistory(loading?summary:live,true,!loading);window.historyState=history;return <div>{history.task.messages.map(message=>message.id).join(',')}</div>}
const root=createRoot(document.getElementById('app'));root.render(<App/>);window.unmount=()=>root.unmount();
`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: root + 'apps/mobile/node_modules/react',
      '@dovo/protocol': root + 'packages/protocol/src/index.ts',
    },
    nodePaths: [root + 'apps/mobile/node_modules', root + 'node_modules'],
  },
  [
    {
      path: 'react-native',
      contents: `export const AppState={currentState:'active',addEventListener:()=>({remove(){}})};`,
    },
    {
      path: '../../../runtime/connection/provider',
      importer: root + 'apps/mobile/src/tasks/conversation/state/use-conversation-history.ts',
      contents: `
const profile={connection:{address:'http://localhost',token:'device'}};
const readCache={read:()=>new Promise((resolve,reject)=>{window.finishRestore=reject}),write:async()=>{window.writes++}};
const read=async(_path,input)=>{window.reads++;if(window.cursors){
  window.cursors.push(input.before)
  if(window.cursors.length===1)return new Promise(resolve=>{window.latePage=()=>resolve({messages:[{id:'late'}],turns:[],historyRevision:1})})
  return {messages:[{id:'old'},{id:'new'}],turns:[],historyRevision:1}
}return {messages:[{id:'old'}],turns:[],historyRevision:1}};
export const useRuntime=()=>({profile,connected:true,readCache,read});export const useRuntimeSelector=select=>select(useRuntime());export const sameRuntimeFields=(a,b)=>Object.keys(b).every(key=>Object.is(a[key],b[key]));
`,
    },
  ],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ body: '<div id="app"></div>', contentType: 'text/html' }),
  )
  await page.goto('http://localhost/')
  await page.evaluate(() => {
    window.reads = 0
    window.writes = 0
  })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(() => typeof window.finishRestore === 'function')
  assert.equal(await page.evaluate(() => window.reads), 0)
  await page.evaluate(() => window.finishRestore(new Error('storage unavailable')))
  await page.waitForFunction(() => window.reads === 1 && !window.historyState.busy)
  assert.deepEqual(await page.evaluate(() => window.historyState.task.messages.map((m) => m.id)), [
    'old',
    'new',
  ])
  assert.match(await page.evaluate(() => window.historyState.cacheError), /storage unavailable/)
  assert.equal(await page.evaluate(() => window.historyState.error), '')
  await page.evaluate(() => window.unmount())
  assert.equal(await page.evaluate(() => window.writes), 0)
  await page.setContent('<div id="app"></div>')
  await page.evaluate(() => {
    window.loadingThread = true
    window.historyState = undefined
  })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(() => window.historyState)
  await page.evaluate(() => window.unmount())
  assert.equal(
    await page.evaluate(() => window.writes),
    0,
    'A thread that still loads never replaces its cached conversation',
  )
  await page.setContent('<div id="app"></div>')
  await page.clock.install()
  await page.evaluate(() => {
    window.loadingThread = false
    window.cursors = []
    window.finishRestore = undefined
  })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(() => typeof window.finishRestore === 'function')
  await page.evaluate(() => window.finishRestore(new Error('cache unavailable')))
  await page.waitForFunction(() => window.cursors.length === 1)
  await page.clock.fastForward(15001)
  await page.waitForFunction(() => !!window.historyState.olderPageTimedOut, {}, { timeout: 2000 })
  assert.equal(await page.evaluate(() => window.historyState.lastConfirmedCursor), 'new')
  await page.evaluate(() => window.historyState.retryOlderPage())
  await page.waitForFunction(() => !window.historyState.busy && !window.historyState.hasMore)
  await page.evaluate(() => window.latePage())
  assert.deepEqual(await page.evaluate(() => window.cursors), ['new', 'new'])
  assert.deepEqual(await page.evaluate(() => window.historyState.task.messages.map((m) => m.id)), [
    'old',
    'new',
  ])
  await page.evaluate(() => window.unmount())
  console.log(
    'Mobile history: failed cache hydration preserves storage and permits live pagination.',
  )
} finally {
  await browser.close()
}
