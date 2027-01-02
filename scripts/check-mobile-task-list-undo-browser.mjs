import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const mobile = root + 'apps/mobile/src/'
const native = `
export const Platform={OS:'ios'};
export const AppState={currentState:'active',addEventListener:()=>({remove(){}})};
export const View=({children,accessibilityLabel})=><div aria-label={accessibilityLabel}>{children}</div>;
export const Text=({children,accessibilityRole})=><span role={accessibilityRole}>{children}</span>;
export const Image=()=>null;
export const Keyboard={dismiss:()=>{}};
export const Linking={openURL:()=>{}};
export const useWindowDimensions=()=>({width:390,height:844,fontScale:1,scale:1});
export const Pressable=({children,onPress,onLongPress,disabled,accessibilityLabel,testID})=><button data-testid={testID} aria-label={accessibilityLabel} disabled={disabled} onClick={onPress} onContextMenu={event=>{event.preventDefault();onLongPress?.()}}>{children}</button>;
export const Alert={alert:(title,message)=>window.alerts.push({title,message})};
export const AccessibilityInfo={announceForAccessibility:message=>window.announcements.push(message)};
`
const controls = `
export const useTheme=()=>({colors:{text:'#fff',muted:'#aaa',accent:'#09f',success:'#0f0',done:'#a0f',warning:'#ff0',error:'#f00',elevated:'#222',border:'#555',surface:'#111'},styles:{muted:{},error:{}}});
export const Icon=()=>null;
export const Text=({children,accessibilityRole})=><span role={accessibilityRole}>{children}</span>;
`
const stubs = [
  { path: 'expo-router', contents: `export const router={push:()=>{}};` },
  ...['bots/bot-avatar.tsx', 'workspace/type-badge.tsx'].flatMap((file) =>
    ['../ui/controls/icon', '../ui/theme'].map((path) => ({
      path,
      importer: mobile + file,
      contents: controls,
    })),
  ),
  { path: 'react-native', contents: native },
  { path: 'react-native-gesture-handler', contents: native },
  {
    path: 'lucide-react-native',
    contents: `const Icon=()=>null;export {Icon as Pause,Icon as GitMerge,Icon as GitPullRequest,Icon as GitPullRequestClosed,Icon as GitPullRequestDraft,Icon as Archive,Icon as CircleCheck,Icon as CircleDashed,Icon as CircleStop,Icon as CircleX,Icon as AlarmClock,Icon as Hourglass,Icon as CloudOff,Icon as Compass,Icon as FilePenLine,Icon as GitBranch,Icon as GitFork,Icon as MessageCircleQuestion,Icon as MessageCircle,Icon as MessageCircleDashed,Icon as Pin,Icon as Network,Icon as Save,Icon as SquareTerminal};`,
  },
  {
    path: '../../agents/harness-icon',
    importer: mobile + 'tasks/list/task-list-row.tsx',
    contents: `export const HarnessIcon=()=>null;`,
  },
  {
    path: '../../agents/use-model-catalog',
    importer: mobile + 'tasks/list/task-list-row.tsx',
    contents: `export const useCachedModelCatalog=()=>({modelName:'',catalog:null});`,
  },
  {
    path: '../creation/harness-choices',
    importer: mobile + 'tasks/list/task-list-row.tsx',
    contents: `export const harnessNames={};`,
  },
  {
    path: '../../ui/controls/icon',
    importer: mobile + 'tasks/list/',
    contents: controls,
  },
  { path: '../../ui/content/text', importer: mobile + 'tasks/list/', contents: controls },
  {
    path: '../../ui/layout/sheet',
    importer: mobile + 'tasks/list/',
    contents: `import {useImperativeHandle} from 'react';export function Sheet({ref,title,onClose,children}){useImperativeHandle(ref,()=>({dismiss:after=>{onClose();after?.()}}));return <section role="dialog" aria-label={title}>{children}</section>};`,
  },
  {
    path: '../theme',
    importer: mobile + 'ui/content/pull-request-icon.tsx',
    contents: controls,
  },
  { path: '../theme', importer: mobile + 'ui/layout/solid-surface.tsx', contents: controls },
  {
    path: './device-label',
    importer: mobile + 'tasks/list/task-list-row.tsx',
    contents: `export const DeviceLabel=()=>null;`,
  },
  {
    path: '../detail/copy-thread-studio-id',
    importer: mobile + 'tasks/list/task-row-menu.tsx',
    contents: 'export const useCopyThreadStudioId=()=>undefined;',
  },
  {
    path: '../../ui/controls/action',
    importer: mobile + 'tasks/list/task-row-menu.tsx',
    contents:
      'export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;',
  },
  {
    path: './task-swipe-actions',
    importer: mobile + 'tasks/list/task-list-row.tsx',
    contents: `export const TaskSwipeActions=({children,enabled,primary,secondary})=><div>{children}<button disabled={!enabled||primary.disabled} onClick={primary.run}>Swipe {primary.label}</button>{secondary&&<button disabled={!enabled} onClick={secondary.run}>Swipe {secondary.label}</button>}</div>;`,
  },
  {
    path: '../detail/use-task-lifecycle',
    importer: mobile + 'tasks/list/',
    contents: `export const chooseSnoozeDuration=(_title,apply)=>apply(new Date(Date.now()+3600000).toISOString());export const useTaskLifecycle=task=>({busy:false,error:'',enabled:true,onCurrentRuntime:true,toggleSettled:()=>window.legacy('settle',task),snooze:until=>window.legacy('snooze',task,until)});`,
  },
  { path: '../../ui/theme', importer: mobile + 'tasks/list/', contents: controls },
  { path: '../ui/theme', importer: mobile + 'workspace/row-content.tsx', contents: controls },
  {
    path: '../ui/content/text',
    importer: mobile + 'workspace/row-content.tsx',
    contents: controls,
  },
  {
    path: '../../runtime/preferences/app-preferences',
    importer: mobile + 'tasks/list/task-list-row.tsx',
    contents: `export const useCarMode=()=>false;export const useWorkspaceRowLayout=()=>undefined;export const useThreadSwipePrimary=()=>'settle';export const useThreadSwipeSecondary=()=>'snooze';export const formatTime=(date,options)=>date.toLocaleTimeString([],options);`,
  },
  {
    path: '../../runtime/connection/context',
    importer: mobile + 'tasks/list/',
    contents: `export const useRuntime=()=>window.fixtureRuntime;export const useRuntimeLiveRef=value=>({current:value});`,
  },
  {
    path: '../../runtime/connection/provider',
    importer: mobile + 'tasks/list/',
    contents: `export const useRuntime=()=>window.fixtureRuntime;export const useRuntimeLiveRef=value=>({current:value});`,
  },
  {
    path: '../../ui/layout/scroll',
    importer: mobile + 'tasks/list/',
    contents: `export const AppScrollView=({children,testID})=><div data-testid={testID}>{children}</div>;`,
  },
  {
    path: './open-nested-thread',
    importer: mobile + 'tasks/list/',
    contents: `export const openNestedThread=()=>{};`,
  },
  {
    path: '../directors/move-to-director-sheet',
    importer: mobile + 'tasks/list/task-list-row.tsx',
    contents: `export const MoveToDirectorSheet=()=>null;`,
  },
]

const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import {runtimeProfile,decode,snapshotSchema} from '@dovo/protocol';
import {taskListProjection} from './apps/mobile/src/tasks/list/task-list-projection.ts';
import {TaskListRow} from './apps/mobile/src/tasks/list/task-list-row.tsx';
import {TaskListUndoProvider} from './apps/mobile/src/tasks/list/task-list-undo.tsx';
const profile=runtimeProfile({address:'http://owner.lan:8787',token:'owner-private-token-at-least-32-characters'},'Owner');
const other=runtimeProfile({address:'http://other.lan:8787',token:'other-private-token-at-least-32-characters'},'Other');
const task={id:'thread',title:'Fixture thread',repositoryId:'repo',agentId:'',status:'done',createdAt:'2026-09-23T00:00:00Z',messages:[],files:[],draft:'',example:false,snoozedUntil:'2026-09-24T00:00:00Z'};
const makeSnapshot=supported=>decode(snapshotSchema,{revision:1,owner:false,...(supported?{taskListUndoSupported:true}:{}),workspace:{version:1,runtimeAddress:'',repositories:[{id:'repo',name:'Project',path:'/project',branch:'main'}],agents:[],automations:[],tasks:[task]},questions:[],approvals:[],terminals:[],runs:[],devices:[],pendingDevices:[],acpInstallations:[]});
window.requests=[];window.alerts=[];window.announcements=[];window.legacyCalls=[];
window.legacy=(action,record,until)=>window.legacyCalls.push({action,id:record.id,until});
let ticket=0;
function App(){
  const [snapshot,setSnapshot]=useState(()=>makeSnapshot(true));
  const [visible,setVisible]=useState(true);
  window.reset=supported=>{window.requests=[];window.alerts=[];window.announcements=[];window.legacyCalls=[];window.failUndo=false;setSnapshot(makeSnapshot(supported));setVisible(true)};
  const overview={profile,snapshot,connected:true,lastSeen:null,error:null,pulls:null,pullError:null};
  window.fixtureRuntime={activeId:other.id,overviews:[overview],readRuntime:async(owner,path,input)=>{
    window.requests.push({owner:owner.id,path,input});
    if(input.action==='undo'){
      if(window.failUndo)throw new Error('This thread or a subthread changed; Undo was not applied.');
      setVisible(true);return {ok:true};
    }
    setVisible(false);return {ok:true,undo:'ticket-'+(++ticket)};
  },refreshRuntime:async()=>{}};
  const row=[...taskListProjection([overview],Date.now()).values()][0];
  const commands={open:()=>{},details:()=>{},select:()=>{}};
  return <TaskListUndoProvider>{visible&&<TaskListRow row={row.row} owner={row.owner} density="compact" now={Date.now()} testID="Thread row" disabled={false} commands={commands}/>}</TaskListUndoProvider>;
}
window.ownerId=profile.id;window.otherId=other.id;
createRoot(document.getElementById('app')).render(<App/>);
`,
    },
    conditions: ['development'],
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
    nodePaths: [
      root + 'packages/studio-core/node_modules',
      root + 'packages/studio-ui/node_modules',
    ],
  },
  stubs,
)

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app"></div>')
  await page.clock.install()
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.getByRole('button', { name: 'Swipe Settle' }).click()
  const undo = page.getByRole('button', { name: 'Undo settle' })
  await undo.waitFor()
  assert.equal(await page.getByTestId('Thread row').count(), 0, 'Notice survives the row unmount')
  await undo.click()
  await page.getByTestId('Thread row').waitFor()
  const requests = await page.evaluate(() => window.requests)
  assert.deepEqual(
    requests.map((entry) => entry.input.action),
    ['settle', 'undo'],
  )
  const ownerId = await page.evaluate(() => window.ownerId)
  assert.notEqual(ownerId, await page.evaluate(() => window.otherId))
  assert.ok(requests.every((entry) => entry.owner === ownerId))
  assert.ok(requests.every((entry) => entry.path === '/api/tasks/list-action'))
  assert.equal(requests[0].input.expectedSnoozedUntil, '2026-09-24T00:00:00Z')
  assert.deepEqual(await page.evaluate(() => window.announcements), [
    'Fixture thread settled. Undo available.',
  ])

  await page.getByRole('button', { name: 'Swipe Snooze' }).click()
  await page.getByRole('button', { name: 'Undo snooze' }).waitFor()
  assert.equal((await page.evaluate(() => window.requests.at(-1))).input.action, 'snooze')
  await page.getByRole('button', { name: 'Undo snooze' }).click()
  await page.getByTestId('Thread row').waitFor()

  const menuAction = async (name) => {
    await page.getByTestId('Thread row').dispatchEvent('contextmenu')
    await page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
  }
  await menuAction('Snooze')
  await page.getByRole('button', { name: 'Undo snooze' }).waitFor()
  await page.clock.fastForward(15_001)
  assert.equal(await page.getByRole('button', { name: 'Undo snooze' }).count(), 0)
  await page.evaluate(() => window.reset(true))
  await page.getByTestId('Thread row').waitFor()

  for (const action of ['settle', 'snooze']) {
    await menuAction(action === 'settle' ? 'Settle thread' : 'Snooze')
    await page.getByRole('button', { name: `Undo ${action}` }).waitFor()
    const beforeDismiss = await page.evaluate(() => window.requests.length)
    await page.getByRole('button', { name: 'Dismiss undo notification' }).click()
    assert.equal(await page.getByTestId('Task list undo').count(), 0)
    assert.equal(await page.getByTestId('Thread row').count(), 0)
    assert.equal(await page.evaluate(() => window.requests.length), beforeDismiss)
    await page.evaluate(() => window.reset(true))
    await page.getByTestId('Thread row').waitFor()
  }

  await menuAction('Settle thread')
  await page.getByRole('button', { name: 'Undo settle' }).waitFor()
  await page.evaluate(() => {
    window.failUndo = true
  })
  await page.getByRole('button', { name: 'Undo settle' }).click()
  await page
    .getByText(
      'Another edit updated this thread after the action. The newer change has been preserved.',
    )
    .waitFor()
  assert.equal(await page.getByRole('button', { name: 'Undo settle' }).count(), 0)
  await page.getByRole('button', { name: 'Dismiss undo notification' }).click()

  await page.evaluate(() => window.reset(false))
  await menuAction('Settle thread')
  await menuAction('Snooze')
  await page.getByRole('button', { name: 'Swipe Settle' }).click()
  await page.getByRole('button', { name: 'Swipe Snooze' }).click()
  const legacyCalls = await page.evaluate(() => window.legacyCalls)
  assert.deepEqual(
    legacyCalls.map(({ action, id }) => ({ action, id })),
    ['settle', 'snooze', 'settle', 'snooze'].map((action) => ({ action, id: 'thread' })),
  )
  const now = await page.evaluate(() => Date.now())
  for (const call of legacyCalls.filter(({ action }) => action === 'snooze')) {
    const remaining = Date.parse(call.until) - now
    assert.ok(remaining > 3_590_000 && remaining <= 3_600_000)
  }
  assert.deepEqual(await page.evaluate(() => window.requests), [])
  assert.equal(await page.getByTestId('Task list undo').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Mobile task-list Undo: swipe/menu actions, row unmount, owner, conflict and legacy fallback verified.',
  )
} finally {
  await browser.close()
}
