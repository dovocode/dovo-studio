import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const controls = `
export const View=({children})=><div>{children}</div>
export const ScrollView=View
export const Dialog=({open,onOpenChange,children})=>open?<div role="dialog"><button onClick={()=>onOpenChange(false)}>Close</button>{children}</div>:null
export const DialogContent=View,DialogTitle=View,DialogDescription=View
export const Sheet=({title,children,onClose})=><Dialog open onOpenChange={onClose}>{title}{children}</Dialog>
export const Text=({children})=><span>{children}</span>
export const Button=({children,onClick,disabled})=><button onClick={onClick} disabled={disabled}>{children}</button>
export const Pressable=({children,onPress,disabled})=><button onClick={onPress} disabled={disabled}>{children}</button>
export const useTheme=()=>({styles:{muted:{}}})`
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
 import {useState} from 'react'
 import {createRoot} from 'react-dom/client'
 import {useTaskEvidence} from '@dovo/studio-core/task-evidence'
 import {TaskEvidence as Desktop} from './packages/extension-tasks/src/chat/thread/task-evidence'
 import {TaskEvidence as Mobile} from './apps/mobile/src/tasks/detail/task-evidence'
 const connection={address:'http://localhost:3001',token:'fixture'}
 window.runtime={connection,connected:true,snapshot:{taskEvidenceSupported:true}}
 function App(){
   const [connected,setConnected]=useState(true)
   window.connect=value=>{window.runtime.connected=value;setConnected(value)}
   const [taskId,switchThread]=useState('worker')
   window.switchThread=switchThread
   const history=useTaskEvidence(connection,taskId,'1',connected,false)
   const [action,register]=useState(null)
   const [menu,toggle]=useState(false)
   return <>
    <button onClick={()=>toggle(!menu)}>More</button>
    {menu&&action&&<button onClick={()=>{toggle(false);window.mobile?action.onPress():action.open()}}>{action.label}</button>}
    {window.mobile?<Mobile ref={register} taskId={taskId} version="1"/>:connected&&<Desktop ref={register} history={history}/>}
   </>
 }
 createRoot(document.getElementById('app')).render(<App/>)
 `,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      'react-dom': root + 'packages/studio-ui/node_modules/react-dom',
      '@dovo/protocol': root + 'packages/protocol/src/index.ts',
      '@dovo/studio-core/task-evidence': root + 'packages/studio-core/src/use-task-evidence.ts',
    },
    nodePaths: [root + 'packages/studio-ui/node_modules'],
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    { path: '@dovo/studio-ui', contents: controls },
    {
      path: '@dovo/studio-core/interface-language',
      contents: 'export const useInterfaceText=()=>text=>text;',
    },
    { path: 'react-native', contents: controls },
    { importer: root + 'apps/mobile/src/', path: '../../ui/layout/sheet', contents: controls },
    { importer: root + 'apps/mobile/src/', path: '../../ui/content/text', contents: controls },
    { importer: root + 'apps/mobile/src/', path: '../../ui/theme', contents: controls },
    {
      importer: root + 'apps/mobile/src/',
      path: '../../runtime/connection/provider',
      contents: 'export const useRuntime=()=>window.runtime;',
    },
  ],
)
const browser = await chromium.launch()
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({ viewport: { width: mobile ? 390 : 1100, height: 840 } })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    await page.setContent('<div id="app"></div>')
    await page.evaluate((mobile) => {
      window.mobile = mobile
      let reviewed = false
      window.writes = []
      window.fetch = async (url, options) => {
        const path = new URL(url).pathname
        if (path === '/api/tasks/receipt-review') {
          const input = JSON.parse(options.body)
          window.writes.push(input)
          reviewed = input.reviewed
          return Response.json({ ok: true })
        }
        if (path !== '/api/tasks/evidence') throw new Error('Unexpected request')
        const limit = Number(new URL(url).searchParams.get('limit'))
        if (limit !== 50 && limit !== 100) throw new Error('Unexpected history limit')
        const more = limit === 50
        return Response.json({
          taskId: 'worker',
          hasMore: more,
          unresolved: reviewed ? 0 : 1,
          connectors: [],
          events: [],
          priorFailures: [],
          checks: [
            {
              revision: 'abc1234',
              command: 'pnpm test',
              status: 'failed',
              verifiedAt: '2026-01-01',
            },
          ],
          receipts: more
            ? []
            : [
                {
                  taskId: 'worker',
                  actionId: 'one',
                  server: 'tracker',
                  tool: 'create',
                  status: 'outcome_unknown',
                  createdAt: '2026-01-01',
                  updatedAt: '2026-01-01',
                },
              ],
          reviewed: reviewed ? ['one'] : [],
        })
      }
    }, mobile)
    await page.addScriptTag({ content: built.outputFiles[0].text })
    const button = (name) => page.getByRole('button', { name })
    await button('More').waitFor()
    assert.equal(await button('Checks and actions').count(), 0, 'No inline evidence button')
    await button('More').click()
    await button('Checks and actions').click()
    const dialog = page.getByRole('dialog')
    await page.getByText('pnpm test', { exact: false }).waitFor()
    await dialog.getByText('Checks and actions · 1 need review').waitFor()
    assert.equal(await button('Mark reviewed').count(), 0)
    await button('Load more').click()
    await button('Mark reviewed').click()
    await button('Undo review').waitFor()
    assert.equal(await dialog.getByText('Checks and actions · 1 need review').count(), 0)
    await button('Undo review').click()
    await button('Mark reviewed').waitFor()
    assert.deepEqual(
      await page.evaluate(() => window.writes),
      [true, false].map((reviewed) => ({ reviewed, taskId: 'worker', actionId: 'one' })),
    )
    await button('Close').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await button('Checks and actions').count(), 0)
    await button('More').click()
    await button('Checks and actions').click()
    await button('Load more').waitFor()
    await page.evaluate(() => window.connect(false))
    await dialog.waitFor({ state: 'hidden' })
    await button('More').click()
    assert.equal(await button('Checks and actions').count(), 0)
    await page.evaluate(() => window.connect(true))
    await button('Checks and actions').waitFor()
    assert.equal(await dialog.count(), 0, 'Reconnecting does not reopen the history')
    await button('Checks and actions').click()
    await button('Load more').waitFor()
    await page.evaluate(() => window.switchThread('other'))
    await dialog.waitFor({ state: 'hidden' })
    await page.evaluate(() => window.switchThread('worker'))
    await button('More').click()
    await button('Checks and actions').waitFor()
    assert.equal(await dialog.count(), 0, 'Returning to a thread does not reopen the history')
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(
    'Checked desktop and mobile history expansion, receipt review and undo with fixture transport and controls.',
  )
} finally {
  await browser.close()
}
