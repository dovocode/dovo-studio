import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from '../../../scripts/browser/harness.mjs'
import { desktopBindings } from '../src/renderer-bindings.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const built = await bundleBrowser(
  {
    stdin: {
      loader: 'tsx',
      resolveDir: root,
      contents: `
import {createRoot} from 'react-dom/client'
import {useState} from 'react'
import {Effect} from 'effect'
import {StudioHostProvider, updateAppPreferences, WorkspaceValueProvider} from '@dovo/studio-core'
import {TooltipProvider} from '@dovo/studio-ui'
import {shouldNotify} from './apps/desktop/electron/desktop-notifications'
import General from './packages/studio-shell/src/app-settings/general'
import Notifications from './packages/studio-shell/src/app-settings/notifications'
import {useTaskNotifications} from './packages/studio-shell/src/task-notifications'
import {LauncherLibrary} from './packages/studio-shell/src/launcher-library'
import {ProjectDirectoryTree} from './packages/extension-tasks/src/detail/project-directory-tree'
document.hasFocus=()=>false
window.events=[]
window.Notification=class {
  static permission='granted'
  constructor(title){window.events.push(title)}
  close(){}
}
window.dovo={
  updateTray:async (...status)=>{window.tray=status},
  fileMenu:async (...args)=>{window.menu=args},
  shouldNotify:(kind,skip)=>shouldNotify(kind,skip,false),
  notifyApproval:async ({title})=>{window.events.push(title);return true},
}
updateAppPreferences({notifyDone:true,notifyInput:true})
const studio={files:async()=>[{id:'opaque',name:'report.pdf'}],file:async(id,action)=>id+' '+action}
const requestEffect=()=>Effect.succeed({root:'/project',entries:[{path:'report.pdf',kind:'file'}]})
const connection={address:'http://localhost:8787'}
function App(){
 const [state,update]=useState({status:'running',local:true})
 window.update=update
 const tasks=['a','b','c','d'].map((id,i)=>({id,title:id,status:i===0?state.status:i===1&&state.asks?'failed':'running'}))
 const snapshot={workspace:{tasks,automations:[]},runs:[],approvals:state.asks?[{id:'p',taskId:'c'}]:[],questions:state.asks?[{id:'q',taskId:'d'}]:[]}
 const runtimes=[{connected:true,profile:{id:'local',connection},snapshot}]
 const workspace={runtimes,requestEffect,connected:true,connection,localRuntimeId:'local',activeRuntimeId:state.local?'local':'remote'}
 return <StudioHostProvider api={{appInfo:{version:'0.0.9',channel:'dev'},navigate(){}}}><WorkspaceValueProvider value={workspace}><Content /></WorkspaceValueProvider></StudioHostProvider>
}
function Content(){
 useTaskNotifications(()=>{})
 return <TooltipProvider><General/><Notifications/><ProjectDirectoryTree active taskId="a" changed={new Map()}/><LauncherLibrary studio={studio} mode="files"/></TooltipProvider>
}
createRoot(document.getElementById('app')).render(<App/>)`,
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    format: 'iife',
    conditions: ['development'],
    define: { 'process.env.NODE_ENV': '"production"' },
    nodePaths: [root + 'apps/desktop/node_modules'],
    plugins: [
      {
        name: 'desktop-bindings',
        setup(builder) {
          builder.onResolve({ filter: /^\/src\/desktop-/ }, ({ path }) => ({
            path: root + 'apps/desktop' + path + (path.endsWith('settings') ? '.tsx' : '.ts'),
          }))
          builder.onLoad(
            {
              filter:
                /\/(notifications|task-notifications|launcher-library|project-directory-tree)\.tsx?$/,
            },
            async ({ path }) => {
              const contents = desktopBindings(
                await readFile(path, 'utf8'),
                path.replaceAll('\\', '/'),
              )
              if (contents) return { contents, loader: path.endsWith('x') ? 'tsx' : 'ts' }
            },
          )
        },
      },
    ],
  },
  [
    {
      path: '@dovo/studio-core',
      contents: `export * from './packages/studio-core/src/preferences'; export * from './packages/studio-core/src/host-context'; export const formatDateTime=()=>'21:30'; export {responses} from '@dovo/protocol';export * from './packages/studio-core/src/workspace/selector';export {useWorkspace} from './packages/studio-core/src/workspace/context'`,
    },
    {
      path: '@dovo/studio-core/state',
      contents: "export {useState as useApplicationState} from 'react'",
    },
    {
      path: '@dovo/studio-ui',
      contents: `
    export * from './packages/studio-ui/src/settings-layout'
    export * from './packages/studio-ui/src/components/ui/badge'
    export * from './packages/studio-ui/src/components/ui/tooltip'
    export * from './packages/studio-ui/src/components/ui/button'
    export * from './packages/studio-ui/src/components/ui/input'
    export * from './packages/studio-ui/src/components/ui/select'
    export * from './packages/studio-ui/src/components/icon-button'
    export * from './packages/studio-ui/src/file-tree'`,
    },
  ],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 760 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('http://studio.test/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await page.goto('http://studio.test/')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const tray = page.getByRole('switch', { name: 'Keep running in system tray when closing window' })
  const filter = page.getByRole('switch', { name: 'Skip routine finished turns' })
  await tray.check()
  await filter.check()
  await page.waitForFunction(() => window.tray?.[0] && window.tray[1] === 4)
  await page.evaluate(() => window.update({ status: 'done', local: true, asks: true }))
  await page.waitForFunction(() => window.tray[2] === 2 && window.events.length >= 3)
  assert.deepEqual(await page.evaluate(() => window.events), [
    'Task failed',
    'Needs your approval',
    'Needs your input',
  ])
  const file = page.getByRole('button', { name: 'report.pdf' })
  await file.click({ button: 'right' })
  assert.deepEqual(await page.evaluate(() => window.menu), [
    'http://localhost:8787',
    '/project/report.pdf',
  ])
  await page.evaluate(() => {
    window.menu = null
    window.update({ status: 'running', local: false })
  })
  await page.waitForFunction(() => window.tray[1] === 4)
  await file.click({ button: 'right' })
  assert.equal(await page.evaluate(() => window.menu), null)
  await filter.uncheck()
  await page.evaluate(() => window.update({ status: 'done', local: false }))
  await page.waitForFunction(() => window.events.at(-1) === 'Task finished')
  await tray.uncheck()
  await page.waitForFunction(() => window.tray[0] === false)
  await page.getByLabel('File name').fill('report')
  await page.getByRole('button', { name: 'Find files' }).click()
  await page.getByRole('button', { name: 'Copy file', exact: true }).click()
  await page.getByText('opaque copy').waitFor()
  assert.deepEqual(errors, [])
  console.log('Desktop tray, notification filtering and local file actions passed.')
} finally {
  await browser.close()
}
