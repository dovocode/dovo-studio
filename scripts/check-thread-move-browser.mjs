import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { addDesktopStyles, bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {useState} from 'react';import {createRoot} from 'react-dom/client';
import {ProjectTransferDialog} from './packages/extension-scm/src/connections/project-transfer';
import {ScheduledMoveNotice,SideConversationsElsewhere} from './packages/extension-tasks/src/detail/thread-move-notices';
const connection=id=>({address:'http://'+id+':5235',runtimeId:id,token:'paired-device-token-with-32-characters'});
const desktop={id:'desktop',name:'Desktop',connection:connection('machine-b')};
const laptop={id:'laptop',name:'Laptop',connection:connection('machine-c')};
const sides=[
 {kind:'side-chat',runtimeId:'machine-a',computerName:'Workstation',threadId:'near',title:'Check the parser',pendingQuestions:1,running:false,offline:false},
 {kind:'side-chat',runtimeId:'machine-c',computerName:'Laptop',threadId:'far',title:'Try another layout',pendingQuestions:0,running:false,offline:true},
];
window.calls=[];window.opened=[];
function App(){
 const [task,setTask]=useState({id:'thread',title:'Move me',repositoryId:'project',execution:'main',status:'running',messages:[],files:[]});
 const [moves,setMoves]=useState([]);const [open,setOpen]=useState(true);
 window.setTask=changes=>setTask(old=>({...old,...changes}));window.openDialog=()=>setOpen(true);
 const waitingFor=task.status==='running'?['The current turn to finish','1 open terminal to close']:[];
 const request=async(path,input)=>{window.calls.push({path,input});
  if(path.endsWith('/review'))return {waitingFor,sideConversations:sides,...(window.issue?{issue:window.issue}:{})};
  if(path.endsWith('/schedule')){setMoves([{id:input.id,taskId:'thread',targetId:input.targetId,targetName:'Desktop',createdAt:'2026-12-28T10:00:00.000Z',waitingFor}]);return {ok:true}}
  if(path.endsWith('/unschedule')){setMoves([]);return {ok:true}}
  if(path.endsWith('/targets'))return [{id:'machine-b',name:'Desktop',directSupported:true}];
  if(path.endsWith('/inspect'))return {files:3,bytes:1500,skippedLinks:0,ignoredFiles:[]};
  if(path.endsWith('/plan'))return {repositories:[],worktreesRoot:'/worktrees'};
  if(path.endsWith('/choices'))return {worktrees:[]};
  if(path==='/api/scm/worktrees/read')return {root:'/worktrees',worktrees:[]};
  return {ok:true}};
 const entry=(profile,connected)=>({profile,connected,error:connected?undefined:'Not reachable',snapshot:{runtimeId:profile.connection.runtimeId}});
 window.store={connected:true,request,read:request,call:request,activeRuntimeId:'machine-a',runtimeRegistry:{profiles:[desktop]},profiles:[desktop],runtimes:[entry(desktop,true),entry(laptop,false)],refresh:async()=>{},workspace:{tasks:[task],repositories:[]},snapshot:{runtimeId:'machine-a',workspace:{tasks:[task]},projectTransfersSupported:true,projectWorktreeTransfersSupported:true,threadHandoffsSupported:true,scheduledThreadMovesSupported:true,scheduledThreadMoves:moves,projectTransfers:[],terminals:[]}};
 return <div style={{padding:16}}>
  <ScheduledMoveNotice taskId="thread"/>
  {task.moved&&<SideConversationsElsewhere task={{...task,sideConversationsElsewhere:sides}}/>}
  {open&&<ProjectTransferDialog repository={{id:'project',name:'My project',path:'/project',branch:'main'}} sourceTask={task} continuation onClose={()=>setOpen(false)}/>}
 </div>}
createRoot(document.getElementById('app')).render(<App/>);`,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      'react-dom': root + 'packages/studio-ui/node_modules/react-dom',
    },
  },
  [
    {
      path: '@dovo/studio-core',
      contents: `export const useWorkspace=()=>window.store;export const useStudioHost=()=>({navigate:target=>window.opened.push(target),openThread:target=>window.opened.push(target)});`,
    },
    {
      path: '@dovo/studio-ui',
      contents: `export {Button} from './packages/studio-ui/src/components/ui/button';export {Checkbox} from './packages/studio-ui/src/components/ui/checkbox';export {Input} from './packages/studio-ui/src/components/ui/input';export {SearchField} from './packages/studio-ui/src/search-field';export {FormField} from './packages/studio-ui/src/components/form-field';export * from './packages/studio-ui/src/components/ui/dialog';export * from './packages/studio-ui/src/components/ui/select';`,
    },
    {
      path: '../workspace-selector',
      importer: root + 'packages/extension-tasks/src/detail/thread-move-notices',
      contents: `export const useSelectedWorkspace=select=>select(window.store);export const useWorkspaceLiveRef=()=>({current:window.store});`,
    },
  ],
)

mkdirSync(root + 'work', { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    viewport: { width: 760, height: 900 },
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<body><div id="app"></div></body>')
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await addDesktopStyles(page)
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const calls = (name) =>
    page.evaluate((name) => window.calls.filter((call) => call.path.endsWith(name)), name)

  const dialog = page.getByRole('dialog', { name: 'Continue on another computer' })
  const waiting = dialog.getByRole('list', { name: 'What this move waits for' })
  await waiting.getByText('1 open terminal to close').waitFor()
  const staying = dialog.getByRole('list', { name: 'Conversations that stay' })
  assert.match(await staying.innerText(), /Check the parser\s+.*Workstation.*1 pending question/)
  assert.match(await staying.innerText(), /Try another layout\s+.*Laptop.*offline now/)
  await page.screenshot({ path: root + 'work/thread-move-review.png' })

  const whenIdle = dialog.getByRole('button', { name: 'Move when idle', exact: true })
  assert.equal(await dialog.getByRole('button', { name: 'Move thread', exact: true }).count(), 0)
  await whenIdle.click()
  await dialog.getByText(/Scheduled to move to Desktop/).waitFor()
  assert.equal(await whenIdle.count(), 0)
  const [scheduled] = await calls('/schedule')
  assert.deepEqual(scheduled.input.handoff, { taskId: 'thread', stop: false })
  assert.deepEqual(await calls('/start'), [])
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })

  // The thread shows the move and can cancel it.
  await page.getByText(/Waiting for: The current turn to finish/).waitFor()
  await page.getByRole('button', { name: 'Cancel move', exact: true }).click()
  await page.getByText(/Moves to Desktop when/).waitFor({ state: 'hidden' })
  assert.deepEqual((await calls('/unschedule'))[0].input, { id: 'thread' })

  // An idle thread moves at once. A block from the runtime disables both ways.
  await page.evaluate(() => {
    window.setTask({ status: 'review' })
    window.openDialog()
  })
  const move = dialog.getByRole('button', { name: 'Move thread', exact: true })
  await move.waitFor()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some(
      (button) => button.textContent === 'Move thread' && !button.disabled,
    ),
  )
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    window.issue = 'Finish the automation that owns this thread first.'
    window.setTask({ status: 'review' })
    window.openDialog()
  })
  await dialog.getByRole('alert').filter({ hasText: 'Finish the automation' }).waitFor()
  assert.equal(await move.isDisabled(), true)
  await page.keyboard.press('Escape')

  // The moved thread keeps a link to each conversation and names the computer to reconnect.
  await page.evaluate(() => window.setTask({ moved: true }))
  await page.getByText(/2 side conversations stayed on another computer/).click()
  await page.getByText('Reconnect Laptop to open this.', { exact: true }).waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'Open Try another layout', exact: true }).isDisabled(),
    true,
  )
  await page.screenshot({ path: root + 'work/thread-move-side-conversations.png' })
  assert.deepEqual(errors, [])
  console.log(
    'Thread move: review, move when idle, cancel, runtime blocks and side conversation links pass. Screenshots: work/thread-move-*.png',
  )
} finally {
  await browser.close()
}
