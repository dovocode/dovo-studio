import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'

const mocks = {
  '@dovo/studio-core': `export {applyQueueOrderOverlay} from '../studio-core/src/composer-queue';import {createContext,useContext} from 'react'; export const Context=createContext(null); export const useWorkspace=()=>useContext(Context);export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k])); export const responses={ok:{},queueAction:{}};`,
  '@dovo/studio-core/state': `export {useState as useApplicationState} from 'react';`,
  '@dovo/studio-ui': `import React,{createContext,useContext,useState} from 'react'; const MenuCtx=createContext({open:false,setOpen:()=>{}}); export const DropdownMenu={Root:({children})=>{const[open,setOpen]=useState(false);return <MenuCtx.Provider value={{open,setOpen}}>{children}</MenuCtx.Provider>},Trigger:({children})=>{const{open,setOpen}=useContext(MenuCtx);return React.cloneElement(children,{onClick:()=>setOpen(!open)})}}; export const MenuContent=({children})=>{const{open,setOpen}=useContext(MenuCtx);if(!open)return null;return <div role="menu" onKeyDown={e=>{if(e.key==='Escape')setOpen(false)}}>{children}</div>}; export const MenuItem=({children,disabled,onSelect,...props})=>{const{setOpen}=useContext(MenuCtx);return <button type="button" role="menuitem" aria-disabled={disabled?'true':undefined} disabled={disabled} onClick={()=>{if(disabled)return;setOpen(false);onSelect?.()}} {...props}>{children}</button>}; export const MenuSeparator=()=><hr/>; export const HarnessIcon=({provider})=><span data-harness-icon={provider} aria-hidden="true"/>; export const Queue=({children,embedded})=>embedded?<div>{children}</div>:<details>{children}</details>; export const QueueSectionTrigger=({children})=><summary>{children}</summary>; export const QueueList=({children,...props})=><ol {...props}>{children}</ol>; export const QueueItem=({children,...props})=><li {...props}>{children}</li>; export const QueueItemContent=({children,...props})=><span {...props}>{children}</span>; export const IconButton=({label,children,...props})=><button aria-label={label} {...props}>{children}</button>; export const Button=({children,...props})=><button {...props}>{children}</button>; export const Dialog=()=>null; export const DialogContent=()=>null; export const DialogTitle=()=>null; export const Tooltip=({children})=><>{children}</>; export const TooltipTrigger=({children})=>children; export const TooltipContent=()=>null;`,
  './watch-message': `export const WatchMessageCard=()=>null;`,
  './message-source': `export const MessageSource=()=>null;`,
  '../composer/queue-edit': `export const useQueueEdit=()=>({begin:message=>{window.edited=message.id}});`,
}
const built = await build({
  stdin: {
    contents: `import React,{useState} from 'react'; import {createRoot} from 'react-dom/client'; import {Context} from '@dovo/studio-core'; import {MessageQueue} from './src/chat/thread/message-queue';
const initial=['one','two','three'].map(id=>({id,role:'user',text:id}));
function App(){const [queue,setQueue]=useState(initial); const [embedded,setEmbedded]=useState(true); const [pending,setPending]=useState([]); const [queuePaused,setQueuePaused]=useState(false); const [draftPlan,setDraftPlan]=useState(false); const [planSupported,setPlanSupported]=useState(true); window.setDraftPlan=setDraftPlan; window.setPlanSupported=setPlanSupported; window.setQueuePaused=setQueuePaused; window.setPending=setPending; window.setEmbedded=setEmbedded; window.setQueue=setQueue; const [run,setRun]=useState('running');window.setRun=setRun;const task={id:'task',status:run?'running':'review',activeRunId:run,queue,queuePaused,draftPlan,messages:[]}; const displayed={...task,queue:[...queue,...pending.map(item=>item.message)]}; const request=(path,input)=>{window.calls.push(input); return new Promise((resolve,reject)=>{window.accept=(result={ok:true})=>resolve(result);window.reject=()=>reject(Error('Rejected'))})}; return <Context.Provider value={{workspace:{agents:[],tasks:[task]},connected:true,request,snapshot:{queueSendNowSupported:window.sendNowSupported,promptQueueStagingSupported:true,queueRestorePlanSupported:planSupported||undefined}}}><MessageQueue task={displayed} pending={pending} embedded={embedded}/></Context.Provider>}; window.calls=[]; createRoot(document.getElementById('app')).render(<App/>);`,
    resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
    loader: 'tsx',
  },
  plugins: [
    {
      name: 'mocks',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'mocks' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'mocks' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
        }))
      },
    },
  ],
  nodePaths: [fileURLToPath(new URL('../packages/studio-ui/node_modules', import.meta.url))],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  await page.route('https://dovo.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await page.goto('https://dovo.test/')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const rows = () => page.locator('li').allTextContents()
  const clickQueueMenu = async (index, label) => {
    await page.getByRole('button', { name: `More actions for queued message ${index}` }).click()
    await page.getByRole('menuitem', { name: label }).click()
  }
  const queueMenuDisabled = async (index, label) => {
    const trigger = page.getByRole('button', { name: `More actions for queued message ${index}` })
    await trigger.click()
    const item = page.getByRole('menuitem', { name: label })
    const disabled = (await item.getAttribute('aria-disabled')) === 'true'
    await trigger.click()
    return disabled
  }
  await clickQueueMenu(3, 'Move queued message 3 earlier')
  assert.deepEqual(
    (await rows()).map((text) => text.trim().slice(-3)),
    ['one', 'ree', 'two'],
  )
  assert.deepEqual(await page.evaluate(() => window.calls[0].expectedMessageIds), [
    'one',
    'two',
    'three',
  ])
  assert.equal(await page.getByRole('status').textContent(), 'Waiting for confirmation…')
  assert.equal(
    await page.getByRole('button', { name: 'Pause queue', exact: true }).isDisabled(),
    true,
  )
  await page.evaluate(() => window.reject())
  await page.getByRole('alert').waitFor()
  assert.deepEqual(
    (await rows()).map((text) => text.trim().slice(-3)),
    ['one', 'two', 'ree'],
  )
  await clickQueueMenu(3, 'Move queued message 3 earlier')
  await page.evaluate(() => window.accept({ ok: true, queueMessageIds: ['one', 'three', 'two'] }))
  assert.equal(
    await page.getByRole('button', { name: 'Pause queue', exact: true }).isDisabled(),
    true,
  )
  await page.evaluate(() => window.setQueue((queue) => [queue[0], queue[2], queue[1]]))
  await page.getByText('Waiting for confirmation…').waitFor({ state: 'detached' })
  await clickQueueMenu(1, 'Duplicate queued message 1')
  await page.evaluate(() =>
    window.accept({
      ok: true,
      queueMessageIds: ['one', 'three', 'two', 'actual-copy'],
      duplicateMessageId: 'actual-copy',
    }),
  )
  await page.evaluate(() =>
    window.setQueue((queue) => [...queue, { id: 'actual-copy', role: 'user', text: 'copy' }]),
  )
  await page.getByText('Message duplicated').waitFor()
  assert.match(await page.locator('li').last().getAttribute('class'), /ring-primary/)
  await page.evaluate(() =>
    window.setQueue((queue) =>
      queue.map((item, index) => (index === 0 ? { ...item, steering: true } : item)),
    ),
  )
  assert.equal(await queueMenuDisabled(3, 'Move queued message 3 earlier'), true)
  await page.evaluate(() =>
    window.setQueue((queue) => queue.map((item) => ({ ...item, steering: false }))),
  )
  const firstRow = page.locator('li').first()
  await page.getByRole('button', { name: 'Drag queued message 3 to reorder' }).dragTo(firstRow, {
    targetPosition: { x: 5, y: 1 },
  })
  assert.equal((await rows())[0].trim().endsWith('two'), true)
  await page.evaluate(() => window.setQueue((queue) => queue.slice(1)))
  assert.equal((await rows())[0].trim().endsWith('three'), true)
  assert.equal(
    await page.getByRole('button', { name: 'Pause queue', exact: true }).isDisabled(),
    true,
  )
  await page.evaluate(() => window.reject())
  await page.getByRole('alert').waitFor()
  await clickQueueMenu(2, 'Move queued message 2 earlier')
  await page.evaluate(() =>
    window.accept({ ok: true, queueMessageIds: ['two', 'three', 'actual-copy'] }),
  )
  await page.getByRole('button', { name: 'Stop waiting' }).click()
  assert.equal(
    await page.getByRole('button', { name: 'Pause queue', exact: true }).isEnabled(),
    true,
  )
  assert.equal(await queueMenuDisabled(2, 'Move queued message 2 earlier'), true)
  await page.getByText('Queue update not yet confirmed; reordering is unavailable.').waitFor()
  await page.evaluate(() => window.setQueue((queue) => [queue[1], queue[0], ...queue.slice(2)]))
  await page
    .getByText('Queue update not yet confirmed; reordering is unavailable.')
    .waitFor({ state: 'detached' })
  await clickQueueMenu(1, 'Duplicate queued message 1')
  await page.evaluate(() =>
    window.accept({
      ok: true,
      recovered: true,
      duplicateMessageId: 'actual-copy',
      queueMessageIds: window.calls.at(-1).expectedMessageIds,
    }),
  )
  await page.getByText('Waiting for confirmation…').waitFor({ state: 'detached' })
  assert.equal(
    await page.getByRole('button', { name: 'Pause queue', exact: true }).isEnabled(),
    true,
  )
  assert.match(await page.locator('li').last().getAttribute('class'), /ring-primary/)
  await clickQueueMenu(2, 'Move queued message 2 earlier')
  await page.evaluate(() =>
    window.accept({ ok: true, recovered: true, queueMessageIds: ['outdated'] }),
  )
  await page.getByText('Waiting for confirmation…').waitFor({ state: 'detached' })
  assert.equal(await queueMenuDisabled(2, 'Move queued message 2 earlier'), false)
  await clickQueueMenu(2, 'Move queued message 2 earlier')
  await page.evaluate(() =>
    window.accept({ ok: true, queueMessageIds: ['two', 'three', 'actual-copy'] }),
  )
  await page.getByText('Waiting for confirmation…').waitFor({ state: 'detached' })
  assert.equal(await queueMenuDisabled(2, 'Move queued message 2 earlier'), false)
  await clickQueueMenu(1, 'Duplicate queued message 1')
  await page.evaluate(() => window.accept({ ok: true }))
  await page.getByText('Waiting for confirmation…').waitFor({ state: 'detached' })
  assert.equal(await queueMenuDisabled(1, 'Duplicate queued message 1'), false)
  // A running host can consume the head before publishing the moved order.
  // Any newer authoritative order releases the acknowledged handoff.
  await clickQueueMenu(2, 'Move queued message 2 earlier')
  await page.evaluate(() =>
    window.accept({ ok: true, queueMessageIds: ['three', 'two', 'actual-copy'] }),
  )
  await page.getByText('Waiting for confirmation…').waitFor()
  await page.evaluate(() => window.setQueue((queue) => queue.slice(1)))
  await page.getByText('Waiting for confirmation…').waitFor({ state: 'detached' })
  assert.equal(await queueMenuDisabled(2, 'Move queued message 2 earlier'), false)
  // Restore the fixture for the header controls below.
  await page.evaluate(() =>
    window.setQueue([
      { id: 'two', role: 'user', text: 'two' },
      { id: 'three', role: 'user', text: 'three' },
      { id: 'actual-copy', role: 'user', text: 'copy' },
    ]),
  )
  await page.evaluate(() => window.setEmbedded(false))
  assert.equal(
    await page.locator('details').evaluate((details) => details.firstElementChild.tagName),
    'SUMMARY',
  )
  assert.equal(await page.locator('details').evaluate((details) => details.open), false)
  assert.equal(
    await page.getByRole('button', { name: 'Pause queue', exact: true }).isVisible(),
    true,
  )
  await page.evaluate(() =>
    window.setQueue((queue) =>
      queue.map((item, index) => (index === 0 ? { ...item, paused: true } : item)),
    ),
  )
  await page.getByRole('button', { name: 'Resume first prompt' }).click()
  assert.deepEqual(
    await page.evaluate(() => ({
      action: window.calls.at(-1).action,
      messageId: window.calls.at(-1).messageId,
    })),
    { action: 'resume-message', messageId: 'two' },
  )
  await page.evaluate(() => window.accept())
  await page.evaluate(() => {
    window.setQueue((queue) => queue.map((item) => ({ ...item, paused: false })))
    window.setQueuePaused(true)
    window.setPending([
      {
        taskId: 'task',
        destination: 'queue',
        state: 'sending',
        message: { id: 'pending', role: 'user', text: 'Pending' },
      },
    ])
  })
  assert.equal(
    await page.getByRole('button', { name: 'Run queue', exact: true }).isDisabled(),
    true,
  )
  assert.match(
    await page.getByRole('button', { name: 'Run queue', exact: true }).getAttribute('title'),
    /confirmed/,
  )
  await page.evaluate(() => window.setQueuePaused(false))
  assert.equal(
    await page.getByRole('button', { name: 'Pause queue', exact: true }).isEnabled(),
    true,
  )
  await page.evaluate(() =>
    window.setQueue((queue) =>
      queue.map((item, index) => (index === 0 ? { ...item, paused: true } : item)),
    ),
  )
  assert.equal(await page.getByRole('button', { name: 'Resume first prompt' }).isDisabled(), true)
  await page.evaluate(() => {
    window.setQueue([])
    window.setQueuePaused(true)
  })
  assert.equal(
    await page.getByRole('button', { name: 'Run queue', exact: true }).isDisabled(),
    true,
  )
  await page.evaluate(() => window.setPending([]))
  await page.reload()
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.getByRole('button', { name: 'Remove queued message 1', exact: true }).click()
  assert.equal(await page.evaluate(() => window.calls[0].action), 'remove')
  assert.equal(await page.evaluate(() => window.calls[0].messageId), 'one')
  await page.evaluate(() => window.reject())
  await page.getByRole('alert').waitFor()
  assert.equal(await page.getByText('one', { exact: true }).isVisible(), true)
  // Return to composer reports the Plan values on screen, so the runtime can refuse a restore
  // after another client changed Plan.
  await page.evaluate(() => {
    window.setDraftPlan(true)
    window.setQueue((queue) =>
      queue.map((item) => (item.id === 'two' ? { ...item, plan: true } : item)),
    )
  })
  const restore = (index) =>
    page
      .getByRole('button', {
        name: `Cancel queued message ${index} and return it to the composer`,
      })
      .click()
  await restore(1)
  // Compare the JSON body that the request sends.
  assert.deepEqual(await page.evaluate(() => JSON.parse(JSON.stringify(window.calls.at(-1)))), {
    id: 'task',
    action: 'restore',
    messageId: 'one',
    expectedPlan: false,
    expectedDraftPlan: true,
  })
  await page.evaluate(() => window.reject())
  await page.getByRole('alert').waitFor()
  await restore(2)
  assert.deepEqual(
    await page.evaluate(() => {
      const { expectedPlan, expectedDraftPlan } = window.calls.at(-1)
      return { expectedPlan, expectedDraftPlan }
    }),
    { expectedPlan: true, expectedDraftPlan: true },
  )
  await page.evaluate(() => window.reject())
  await page.getByRole('alert').waitFor()
  // An older runtime rejects unknown fields, so the request stays bare there.
  await page.evaluate(() => window.setPlanSupported(false))
  await restore(1)
  const bare = await page.evaluate(() => window.calls.at(-1))
  assert.equal(bare.action, 'restore')
  assert.equal('expectedPlan' in bare || 'expectedDraftPlan' in bare, false)
  await page.evaluate(() => window.reject())
  await page.getByRole('alert').waitFor()
  assert.equal(await queueMenuDisabled(1, 'Steer with message 1'), false)
  await page.evaluate(() => {
    window.sendNowSupported = true
    window.setPlanSupported(true)
    window.setQueuePaused(true)
    window.setRun(undefined)
  })
  const menu = page.getByRole('button', { name: 'More actions for queued message 2' })
  await menu.click()
  assert.deepEqual(
    (await page.getByRole('menuitem').allTextContents()).map((text) => text.trim()),
    [
      'Move earlier',
      'Move later',
      'Resume',
      'Edit',
      'Duplicate',
      'Send immediately',
      'Remove',
      'Return to composer',
    ],
  )
  await page.getByRole('menuitem', { name: 'Edit queued message 2' }).click()
  assert.equal(await page.evaluate(() => window.edited), 'two')
  for (const [label, action] of [
    ['Return message 2 to composer', 'restore'],
    ['Remove queued message 2', 'remove'],
    ['Send queued message 2 immediately', 'send-now'],
  ]) {
    await clickQueueMenu(2, label)
    const call = await page.evaluate(() => window.calls.at(-1))
    assert.equal(call.messageId, 'two')
    assert.equal(call.action, action)
    if (action === 'send-now') {
      assert.equal(call.runId, undefined)
      assert.match(call.expectedVersion, /^[a-f0-9]{64}$/)
    }
    await page.evaluate(() => window.accept())
  }
  await page.evaluate(() => window.setRun('current'))
  assert.equal(await queueMenuDisabled(2, 'Send queued message 2 immediately'), true)
  await clickQueueMenu(1, 'Send queued message 1 immediately')
  assert.equal(await page.evaluate(() => window.calls.at(-1).runId), 'current')
  await page.evaluate(() => window.accept())
  await page.evaluate(() => {
    window.setPending([])
    window.setQueue([
      {
        id: 'quoted',
        role: 'user',
        text: 'Try these as well\n\n[Reply to assistant message "53b0088a-2c8e-42ce-a3af-11c351563075". Use conversation_read with this messageId for more context.]\n> refund with the parent field pointing at the original payment.',
        turnSettings: {
          provider: 'acp',
          model: 'gemini-4-neon',
          reasoning: 'xhigh',
          harness: {
            provider: 'acp',
            endpoint: 'agy',
            args: ['acp'],
            model: 'gemini-4-neon',
            reasoning: 'xhigh',
            instructions: '',
            permission: 'full-access',
          },
        },
      },
    ])
  })
  await page.getByText('4 Neon · Extra', { exact: true }).waitFor()
  const quotedRow = await page.locator('li').first().textContent()
  assert.ok(quotedRow.includes('Try these as well'), 'queued quote row keeps user text')
  assert.ok(!quotedRow.includes('conversation_read'), 'queued quote row hides reply boilerplate')
  assert.ok(quotedRow.includes('4 Neon · Extra'), 'queued row shows harness model pill')
  assert.equal(
    await page.locator('li [data-harness-icon="antigravity"]').count(),
    1,
    'queued row renders Antigravity harness icon pill',
  )
  console.log('Desktop queue handoff and immediate send checks passed')
} finally {
  await browser.close()
}
