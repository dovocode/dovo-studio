import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const workspace = root + 'apps/mobile/src/workspace/'
const mobile = root + 'apps/mobile/src/'
const terminal = mobile + 'terminal/'
const stubs = [
  // The editor flow is covered in check-mobile-workspace-overview-browser.mjs.
  {
    path: './row-layout-settings',
    importer: workspace,
    contents: 'export const WorkspaceRowLayoutSheet=()=>null;',
  },
  {
    path: './unified-sections-sheet',
    importer: workspace,
    contents: 'export const UnifiedSectionsSheet=()=>null;',
  },
  // Real Bot strip and creation controls are covered by check-mobile-task-list-rendering-browser.mjs.
  { path: '../bots/bot-strip', importer: workspace, contents: 'export const BotStrip=()=>null;' },
  { path: '../bots/bot-create', importer: workspace, contents: 'export const CreateBot=()=>null;' },
  {
    path: '../browser/native-browser',
    importer: workspace,
    contents:
      'export const DovoWebKitBrowserView=()=>null;export const useNativeBrowser=()=>({status:{browsingAvailable:false}});',
  },
  {
    path: '../runtime/preferences/app-preferences',
    importer: workspace,
    contents: `export const useWorkspaceRowLayout=()=>undefined;export const setMobileThreadSectionCollapsed=()=>{};export const updateMobilePreferences=()=>{};export const useMobilePreferences=()=>({threadSectionOrder:[],collapsedThreadSections:[],threadDensity:'compact',browserWorkspaceEnabled:true,terminalWorkspaceEnabled:true,browserProfiles:[{id:'default',name:'Default'},{id:'work',name:'Work'}]});`,
  },
  {
    path: 'react-native',
    contents: `
import {forwardRef,useImperativeHandle} from 'react';export const FlatList=forwardRef(({data,renderItem,keyExtractor},ref)=>{useImperativeHandle(ref,()=>({scrollToOffset(){}}));return <main>{data.map((item,index)=><div key={keyExtractor(item)}>{renderItem({item,index})}</div>)}</main>});export const Image=()=>null;export const Keyboard={dismiss(){}};
export const View=({children})=><div>{children}</div>;
export const ScrollView=View;
export const SectionList=({sections=[],renderItem,renderSectionHeader})=><div>{sections.map((section,si)=><div key={si}>{renderSectionHeader?.({section})}{(section.data??[]).map((item,i)=><div key={i}>{renderItem({item,index:i,section})}</div>)}</div>)}</div>;
export const KeyboardAvoidingView=View;
export const Platform={OS:'web'};
export const useWindowDimensions=()=>({width:390,height:844,fontScale:1});
export const Alert={alert(){}};
export const TextInput=({accessibilityLabel,value,onChangeText,editable,placeholder,maxLength,onFocus,onBlur})=><textarea aria-label={accessibilityLabel} value={value} onChange={e=>onChangeText(e.target.value)} disabled={editable===false} placeholder={placeholder} maxLength={maxLength} onFocus={onFocus} onBlur={onBlur}/>;
export const Pressable=({children,onPress,disabled,accessibilityLabel,accessibilityRole,accessibilityState})=><button role={accessibilityRole==='radio'?'radio':undefined} aria-label={accessibilityLabel} aria-checked={accessibilityRole==='radio'?accessibilityState?.checked:undefined} aria-expanded={accessibilityState?.expanded} disabled={disabled} onClick={onPress}>{typeof children==='function'?children({pressed:false}):children}</button>;
export const Text=({children,accessibilityRole})=><span role={accessibilityRole}>{children}</span>;
export const StyleSheet={create:s=>s,flatten:s=>Array.isArray(s)?Object.assign({},...s.flat(Infinity)):s??{},hairlineWidth:1};
export const PanResponder={create:()=>({panHandlers:{}})};
export const Linking={openURL:async()=>{}};`,
  },
  { path: 'expo-crypto', contents: 'let id=0;export const randomUUID=()=>`workspace-${++id}`;' },
  {
    path: 'expo-router',
    contents: `export const router={push:target=>window.routes.push(target),navigate:target=>window.routes.push(target),replace:target=>window.routes.push(target),back:()=>window.routes.push('back')};`,
  },
  {
    path: '@react-native-async-storage/async-storage',
    contents: `export default {getItem:async key=>window.storage[key]??null,setItem:async(key,value)=>{window.storage[key]=value},removeItem:async key=>{delete window.storage[key]}};`,
  },
  {
    path: '../runtime/connection/provider',
    importer: workspace,
    contents: `import {useSyncExternalStore} from 'react';export const RuntimeScope=({children})=>children;export function useRuntime(){useSyncExternalStore(window.subscribe,()=>window.version);return {ready:window.runtimeReady??true,activeId:'a',profiles:window.owners.map(owner=>owner.profile),overviews:window.owners,readRuntime:window.request,refreshRuntime:window.refresh}};`,
  },
  {
    path: '../shell/navigation',
    importer: workspace,
    contents: 'export const useNavigation=()=>({focused:window.focused});',
  },
  {
    path: '../ui/theme',
    importer: workspace,
    contents: 'export const useTheme=()=>({styles:{},colors:{}});',
  },
  {
    path: '../../ui/theme',
    importer: mobile + 'tasks/creation/',
    contents: 'export const useTheme=()=>({colors:{},styles:{}});',
  },
  {
    path: '../ui/layout/surface',
    importer: workspace,
    contents: 'export const Surface=({children})=><div>{children}</div>;',
  },
  {
    path: '../ui/layout/screen-header',
    importer: workspace,
    contents:
      'export const ScreenHeader=({title,subtitle})=><header><h1>{title}</h1><p>{subtitle}</p></header>;',
  },
  {
    path: '../ui/layout/sheet',
    importer: workspace,
    contents:
      'export const Sheet=({children,title,onClose})=><section role="dialog" aria-label={title}>{children}<button onClick={onClose}>Close options</button></section>;',
  },
  {
    path: '../ui/controls/choice',
    importer: workspace,
    contents: `export const Choice=({label,value,items,onChange,disabled})=><select aria-label={label} value={value} onChange={e=>onChange(e.target.value)} disabled={disabled}>{items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select>;export const SegmentedChoice=({label,value,items,onChange,role='tab',disabled})=><div role={role==='tab'?'tablist':'radiogroup'} aria-label={label}>{items.map(item=>{const selected=item.id===value;return <button key={item.id} role={role} aria-label={item.accessibilityLabel??item.name} aria-selected={role==='tab'?selected:undefined} aria-checked={role==='radio'?selected:undefined} disabled={disabled||item.disabled} onClick={()=>{if(!selected)onChange(item.id)}}>{item.name}</button>})}</div>;`,
  },
  {
    path: '../ui/controls/icon',
    importer: workspace,
    contents: 'export const Icon=()=>null;',
  },
  {
    path: '../ui/controls/action',
    importer: workspace,
    contents:
      'export const Action=({label,onPress,disabled})=><button onClick={onPress} disabled={disabled}>{label}</button>;',
  },
  {
    path: '../ui/controls/icon-button',
    importer: workspace,
    contents:
      'export const IconButton=({label,onPress,disabled})=><button aria-label={label} onClick={onPress} disabled={disabled}>{label}</button>;',
  },
  {
    path: '../ui/controls/switch',
    importer: workspace,
    contents:
      'export const Switch=({accessibilityLabel,accessibilityHint,value,onValueChange,disabled})=><input type="checkbox" aria-label={accessibilityLabel} aria-description={accessibilityHint} checked={value} onChange={e=>onValueChange(e.target.checked)} disabled={disabled}/>;',
  },
  {
    path: '../ui/content/text',
    importer: workspace,
    contents:
      'export const Text=({children,accessibilityRole})=><p role={accessibilityRole}>{children}</p>;',
  },
  {
    path: '../../ui/content/text',
    importer: mobile + 'tasks/creation/',
    contents: 'export const Text=({children})=><span>{children}</span>;',
  },
  {
    path: '../../ui/controls/icon',
    importer: mobile + 'tasks/creation/',
    contents: 'export const Icon=()=>null;',
  },
  {
    path: '../../ui/controls/switch',
    importer: mobile + 'tasks/creation/',
    contents:
      'export const Switch=({accessibilityLabel,accessibilityHint,value,onValueChange,disabled})=><input type="checkbox" aria-label={accessibilityLabel} aria-description={accessibilityHint} checked={value} onChange={e=>onValueChange(e.target.checked)} disabled={disabled}/>;',
  },
  {
    path: '../../ui/layout/sheet',
    importer: mobile + 'tasks/creation/',
    contents:
      'export const Sheet=({children,title,onClose})=><section role="dialog" aria-label={title}>{children}<button onClick={onClose}>Close options</button></section>;',
  },
  {
    path: './folder-picker',
    importer: mobile + 'tasks/creation/',
    contents: 'export const FolderPicker=()=>null;export const ProjectMark=()=>null;',
  },
  {
    path: '../../agents/access-mode-list',
    importer: mobile + 'tasks/creation/',
    contents: 'export const AccessModeList=()=>null;',
  },
  {
    path: '../../agents/permission-policy-controls',
    importer: mobile + 'tasks/creation/',
    contents:
      'export const PermissionPolicyControls=()=>null;export const permissionPolicyUIIssue=()=>undefined;',
  },
  {
    path: '../../agents/use-harness-availability',
    importer: mobile + 'tasks/creation/',
    contents:
      'export const useHarnessAvailability=()=>({available:new Set(["codex"]),claudeAutoLimits:new Map(),loading:false,sandboxNotes:[],error:""});',
  },
  {
    path: './thread-starter-model',
    importer: workspace,
    contents: `export const ThreadStarterModel=({onChange})=><button onClick={()=>onChange({agentId:'',harness:{provider:'claude',model:'chosen',permission:'ask',args:[],env:{},instructions:'',endpoint:'',reasoning:''},harnessCustomized:true})}>Choose test model</button>;`,
  },
]

const runtimeStub = stubs.find((stub) => stub.path === '../runtime/connection/provider')
const navigationStub = stubs.find((stub) => stub.path === '../shell/navigation')
for (const stub of [runtimeStub, navigationStub]) stubs.push({ ...stub, importer: terminal })
const profileHook = mobile + 'browser/use-browser-tab-profiles.ts'
stubs.push(
  { ...runtimeStub, path: '../runtime/connection/context', importer: profileHook },
  {
    ...stubs.find((stub) => stub.path === '../runtime/preferences/app-preferences'),
    importer: profileHook,
  },
)
for (const [path, contents] of [
  ['../runtime/state/app-active', 'export const useForegroundInterval=()=>{};'],
  ['../shell/more-actions', 'export const useMoreActions=()=>[];'],
  ['../widgets/agent-widgets-panel', 'export const AgentWidgetsPanel=()=>null;'],
  ['./standalone-row', 'export const StandaloneRow=({item})=><p>{item.title}</p>;'],
  ['./resource-actions', 'export const ResourceActions=()=>null;'],
  // Search, the filters action and the project filter are covered in
  // check-mobile-workspace-overview-browser.mjs.
  ['../ui/controls/field', 'export const SearchField=()=>null;'],
  ['../tasks/list/project-thread-filter', 'export const ProjectThreadFilter=()=>null;'],
  ['../tasks/list/task-list-row', 'export const TaskListRow=()=>null;'],
  // The unified pill row and cards are covered in check-mobile-workspace-overview-browser.mjs.
  [
    './mobile-work-home',
    'export const MobileWorkHome=()=>null;export const WorkHomePill=()=>null;',
  ],
  ['./activity-inbox-sheet', 'export const MobileActivityInboxSheet=()=>null;'],
])
  stubs.push({ path, importer: workspace, contents })
for (const [path, contents] of [
  [
    '../workspace/resource-actions',
    'export const ResourceActions=()=>null;export const useTerminalActions=()=>({disabled:true});',
  ],
  [
    '../ui/content/empty-state',
    'export const EmptyState=({title,description})=><section><h2>{title}</h2><p>{description}</p></section>;',
  ],
  ['./terminal-session', 'export const TerminalSession=()=>null;'],
  ['../ui/controls/field', 'export const Field=()=>null;'],
])
  stubs.push({ path, importer: terminal, contents })
stubs.push({
  ...stubs.find((stub) => stub.path === '../ui/content/empty-state'),
  importer: workspace,
})
for (const path of ['../../ui/theme', '../../ui/content/text', '../../ui/controls/icon'])
  stubs.push({
    ...stubs.find((stub) => stub.path === path),
    importer: mobile + 'tasks/list/list-section',
  })
for (const path of [
  '../ui/theme',
  '../ui/content/text',
  '../ui/controls/action',
  '../ui/layout/sheet',
  '../ui/layout/screen-header',
])
  stubs.push({
    ...stubs.find((stub) => stub.path === path && stub.importer === workspace),
    importer: terminal,
  })
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';
import {BrowserWorkspaceProvider,useBrowserWorkspace} from './apps/mobile/src/browser/browser-workspace';
import {WorkspaceStarter} from './apps/mobile/src/workspace/workspace-starter';
import {WorkspaceOverview} from './apps/mobile/src/workspace/workspace-overview';
import {WorkspaceTerminalScreen} from './apps/mobile/src/terminal/workspace-terminal-screen';
import {WorkspaceViewProvider} from './apps/mobile/src/workspace/workspace-view';
import {decode,snapshotSchema} from '@dovo/protocol';
window.emptySnapshot=decode(snapshotSchema,{revision:1,owner:false,approvals:[],terminals:[],runs:[],devices:[],pendingDevices:[],workspace:{version:1,runtimeAddress:'',automations:[],repositories:[],agents:[],tasks:[]}});
window.storage={};window.routes=[];window.requests=[];window.focused=true;window.version=0;const listeners=new Set();window.subscribe=fn=>{listeners.add(fn);return()=>listeners.delete(fn)};
const owner=id=>({profile:{id,name:id,connection:{address:'http://'+id+'.lan',token:'private-'+id}},connected:true,snapshot:{terminalRecoverySupported:true,...(id==='b'?{terminalLiveRecoverySupported:true,terminalChildrenSupported:true,terminals:[{id:'parent-b',taskId:'studio:terminals',title:'Build worker',exited:false}]}:{}),workspaceTerminalRequestIdSupported:true,workspace:{repositories:[{id:'general-'+id,name:'General',kind:'scratch',path:'/scratch',branch:''},{id:'project',name:'Project '+id,path:'/project',branch:'main'}],agents:[],tasks:[{id:'existing-'+id,title:'Existing '+id}]}}});window.owners=[owner('a'),owner('b')];
window.publish=()=>{window.version++;listeners.forEach(fn=>fn())};
window.addTerminal=()=>{window.owners=window.owners.map((owner,index)=>index?owner:{...owner,snapshot:{...owner.snapshot,terminals:[{id:'created-terminal',taskId:'studio:terminals',title:'Created shell',exited:false}]}});window.publish()};
window.refresh=async()=>{if(window.refreshPublishes){window.addTerminal();await new Promise(resolve=>window.finishRefresh=resolve)}if(window.failRefresh){window.failRefresh=false;throw Error('Refresh unavailable')}};
window.paths=[];window.request=async(profile,path,input,schema,method,options)=>{window.paths.push(path);window.requests.push({owner:profile.id,path,input:JSON.parse(JSON.stringify(input)),defer:!!options?.defer});
if(path==='/api/previews/browser/profiles/read')return {profiles:[{id:'default',name:'Default'},{id:'work',name:'Work'}]};
if(path==='/api/terminals/shells')return {shells:[{id:'default',label:'Default '+profile.id,path:'/bin/zsh',args:[]},{id:'bash',label:'Bash '+profile.id,path:'/bin/bash',args:[]}]};
if(path==='/api/scm/branches')return {current:'main',branches:[{name:'main',ref:'refs/heads/main'}]};
if(path==='/api/scm/worktrees/choices')return {worktrees:[{path:'/worktree-'+profile.id,branch:'branch-'+profile.id}]};
if(path==='/api/terminals/workspace'){if(window.failLaunch){window.failLaunch=false;throw Error('Lost terminal response')}return {id:'created-terminal',taskId:'studio:terminals',title:'Shell',exited:false}};
if(path==='/api/workspace')return {revision:1,outcome:'applied'};
if(path==='/api/tasks/message'){if(window.holdMessage)await new Promise(resolve=>window.finishMessage=resolve);if(window.failMessage){window.failMessage=false;throw Error('Lost message response')}return {ok:true}};
throw Error('Unexpected endpoint '+path)};
function App(){const[key,setKey]=useState(0);const[screen,setScreen]=useState('starter');window.showScreen=setScreen;window.reset=()=>{window.requests=[];window.routes=[];window.focused=true;setKey(k=>k+1)};const browser=useBrowserWorkspace();window.tabs=browser.state.tabs;return <><WorkspaceViewProvider>{screen==='overview'?<WorkspaceOverview/>:screen==='terminal'?<WorkspaceTerminalScreen runtimeId="a" terminalId="created-terminal"/>:<WorkspaceStarter key={key} initialMode="thread"/>}</WorkspaceViewProvider><output aria-label="Saved tabs" data-starter={key}>{browser.state.tabs.length}</output></>};
createRoot(document.getElementById('app')).render(<BrowserWorkspaceProvider><App/></BrowserWorkspaceProvider>);`,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      '@dovo/protocol': root + 'packages/protocol/src/index.ts',
    },
    nodePaths: [root + 'packages/studio-ui/node_modules'],
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  stubs,
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error(error.message)
  })
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const request = page.getByRole('textbox', { name: 'Workspace request', exact: true })
  const destination = (name) => page.getByRole('tab', { name, exact: true })
  // The new starter must be mounted before the next step, or it would act on the old one.
  const reset = async () => {
    const previous = await page.locator('output').getAttribute('data-starter')
    await page.evaluate(() => window.reset())
    await page.waitForFunction(
      (previous) =>
        document.querySelector('output')?.dataset.starter !== previous &&
        document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === 'Thread' &&
        document.querySelector('textarea')?.value === '',
      previous,
    )
  }
  // Thread is the default. One address only offers Browser, and typing never switches.
  const hint = (host) => page.getByRole('button', { name: `Open ${host} in Browser`, exact: true })
  const anyHint = page.getByRole('button', { name: /^Open .+ in Browser$/ })
  assert.equal(await destination('Thread').getAttribute('aria-selected'), 'true')
  for (const [text, host] of [
    ['http://app.lan:3000', 'app.lan:3000'],
    ['https://example.com/docs?page=2', 'example.com'],
    ['localhost:5173', 'localhost:5173'],
    ['  192.168.1.20:8080/status ', '192.168.1.20:8080'],
  ]) {
    await request.fill(text)
    await hint(host).waitFor()
    assert.equal(await destination('Thread').getAttribute('aria-selected'), 'true')
    await page.getByRole('button', { name: 'Start thread', exact: true }).waitFor()
  }
  for (const text of [
    'README.md',
    'example.com',
    'fix http://app.lan:3000 login',
    'http://user:secret@app.lan:3000',
    '300.1.1.1',
    'pnpm dev',
  ]) {
    await request.fill(text)
    await page.getByRole('button', { name: 'Start thread', exact: true }).waitFor()
    assert.equal(await anyHint.count(), 0, `No Browser hint for ${text}`)
  }
  // The hint switches the destination and keeps the text. Plain HTTP stays HTTP.
  await request.fill('http://app.lan:3000')
  await hint('app.lan:3000').click()
  assert.equal(await destination('Browser').getAttribute('aria-selected'), 'true')
  assert.equal(await request.inputValue(), 'http://app.lan:3000')
  assert.equal(await anyHint.count(), 0)
  await page.getByRole('button', { name: 'Open browser', exact: true }).click()
  await page.waitForFunction(() => window.routes.includes('/browser'))
  assert.equal(await page.evaluate(() => window.tabs.at(-1).url), 'http://app.lan:3000/')
  assert.deepEqual(await page.evaluate(() => window.requests), [])

  // Switching the destination keeps the typed text.
  await reset()
  await request.fill('echo keep me')
  await destination('Terminal').click()
  assert.equal(
    await page.getByRole('textbox', { name: 'Terminal command', exact: true }).inputValue(),
    'echo keep me',
  )
  await destination('Thread').click()
  assert.equal(await request.inputValue(), 'echo keep me')

  await reset()
  await destination('Terminal').click()
  await page.getByRole('button', { name: 'Terminal options', exact: true }).click()
  await page.getByRole('button', { name: 'Computer', exact: true }).click()
  await page.getByRole('radio', { name: 'b', exact: true }).click()
  const recoverySwitch = page.getByRole('checkbox', { name: 'Remember terminal session' })
  assert.match(
    await recoverySwitch.getAttribute('aria-description'),
    /running commands alive when the Dovo runtime restarts/,
  )
  await page.getByLabel('Parent terminal', { exact: true }).selectOption('parent-b')
  await page.getByRole('button', { name: 'Close options', exact: true }).click()
  await page.getByLabel('Shell', { exact: true }).selectOption('bash')
  await page.getByRole('button', { name: 'Open terminal', exact: true }).click()
  await page.waitForFunction(() => window.routes.length)
  let created = await page.evaluate(() =>
    window.requests.find((r) => r.path === '/api/terminals/workspace'),
  )
  assert.equal(created.owner, 'b')
  assert.equal(created.input.repositoryId, undefined)
  assert.equal(created.input.shellId, 'bash')
  assert.equal(created.input.parentTerminalId, 'parent-b')
  assert.equal(created.input.rememberSession, true)

  await reset()
  await destination('Terminal').click()
  await page.getByRole('button', { name: 'Terminal options', exact: true }).click()
  await page.getByRole('button', { name: 'Project', exact: true }).click()
  await page.getByRole('radio', { name: 'Project a', exact: true }).click()
  assert.match(await recoverySwitch.getAttribute('aria-description'), /Other running commands stop/)
  await page.evaluate(() => {
    window.owners[0].snapshot.terminalRecoverySupported = false
    window.publish()
  })
  await page
    .getByText('Update this computer to enable persistent terminal recovery.', { exact: true })
    .waitFor()
  assert.equal(await recoverySwitch.isDisabled(), true)
  await page.evaluate(() => {
    window.owners[0].snapshot.terminalRecoverySupported = true
    window.publish()
  })
  await page.getByLabel('Checkout', { exact: true }).selectOption('existing')
  await page.getByLabel('Worktree', { exact: true }).selectOption('/worktree-a')
  await page.getByRole('button', { name: 'Close options', exact: true }).click()
  await page
    .getByRole('textbox', { name: 'Terminal command', exact: true })
    .fill('  codex resume  ')
  await page.evaluate(() => {
    window.failLaunch = true
    window.failRefresh = true
  })
  await page.getByRole('button', { name: 'Run command', exact: true }).click()
  await page.getByText('Error: Lost terminal response').waitFor()
  await page.getByRole('button', { name: 'Run command', exact: true }).click()
  await page.getByText('Error: Refresh unavailable').waitFor()
  await page.getByRole('button', { name: 'Run command', exact: true }).click()
  await page.waitForFunction(() => window.routes.length)
  const launches = await page.evaluate(() =>
    window.requests.filter((r) => r.path === '/api/terminals/workspace'),
  )
  assert.equal(launches.length, 2)
  assert.ok(launches[0].input.requestId)
  assert.equal(launches[1].input.requestId, launches[0].input.requestId)
  assert.equal(launches[0].input.command, '  codex resume  ')
  assert.equal(launches[0].input.execution, 'worktree')
  assert.equal(launches[0].input.existingWorktreePath, '/worktree-a')

  await reset()
  await page.getByRole('button', { name: 'Choose test model' }).click()
  await request.fill('Build the feature')
  await page.evaluate(() => {
    window.failMessage = true
  })
  await page.getByRole('button', { name: 'Start thread', exact: true }).click()
  await page.getByText('Thread saved.', { exact: false }).waitFor()
  await page.getByRole('button', { name: 'Start thread', exact: true }).click()
  await page.waitForFunction(() => window.routes.length)
  const messages = await page.evaluate(() =>
    window.requests.filter((r) => r.path === '/api/tasks/message'),
  )
  assert.equal(messages.length, 2)
  assert.equal(messages[0].input.id, messages[1].input.id)
  assert.equal(messages[0].input.messageId, messages[1].input.messageId)
  const tasks = await page.evaluate(() =>
    window.requests.filter((r) => r.path === '/api/workspace'),
  )
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].input.create.harness.model, 'chosen')

  // Runtimes with thread starts admit one durable command and navigate without a creation request.
  await reset()
  await page.evaluate(() => {
    window.owners[0].snapshot.threadStartSupported = true
    window.publish()
  })
  await page.getByRole('button', { name: 'Choose test model' }).click()
  await request.fill('Start in one request')
  await page.evaluate(() => {
    window.failMessage = true
  })
  await page.getByRole('button', { name: 'Start thread', exact: true }).click()
  await page.getByText('Lost message response', { exact: false }).waitFor()
  assert.equal(await page.getByText('Thread saved.', { exact: false }).count(), 0)
  await page.getByRole('button', { name: 'Start thread', exact: true }).click()
  await page.waitForFunction(() => window.routes.length)
  const starts = await page.evaluate(() => window.requests)
  assert.deepEqual(
    starts.map((r) => [r.path, r.defer]),
    [
      ['/api/tasks/message', true],
      ['/api/tasks/message', true],
    ],
  )
  assert.equal(starts[0].input.messageId, starts[1].input.messageId)
  assert.deepEqual(starts[0].input.createTask, starts[1].input.createTask)
  assert.equal(starts[0].input.createTask.id, starts[0].input.id)
  assert.equal(starts[0].input.createTask.harness.model, 'chosen')
  assert.equal(starts[0].input.createTask.title, 'Start in one request')
  assert.equal(starts[0].input.createTask.draft, '')
  assert.equal(starts[0].input.text, 'Start in one request')
  await page.evaluate(() => {
    delete window.owners[0].snapshot.threadStartSupported
    window.publish()
  })

  await reset()
  await page.getByRole('button', { name: 'Workspace options', exact: true }).click()
  await page.getByLabel('Thread destination', { exact: true }).selectOption('existing-a')
  await page.getByRole('button', { name: 'Close options', exact: true }).click()
  await request.fill('Continue this')
  await page.getByRole('button', { name: 'Send to thread', exact: true }).click()
  await page.waitForFunction(() => window.routes.length)
  assert.equal(
    await page.evaluate(() => window.requests.some((r) => r.path === '/api/workspace')),
    false,
  )
  assert.equal(
    await page.evaluate(
      () => window.requests.find((r) => r.path === '/api/tasks/message').input.id,
    ),
    'existing-a',
  )

  await reset()
  for (let i = 0; i < 8; i++)
    for (const mode of ['Terminal', 'Browser', 'Thread']) await destination(mode).click()

  // A thread starts on the chosen computer and project in one submit.
  await reset()
  await page.getByRole('button', { name: 'Workspace options', exact: true }).click()
  await page.getByRole('button', { name: 'Computer', exact: true }).click()
  await page.getByRole('radio', { name: 'b', exact: true }).click()
  await page.getByRole('button', { name: 'Project', exact: true }).click()
  await page.getByRole('radio', { name: 'Project b', exact: true }).click()
  await page.getByRole('button', { name: 'Close options', exact: true }).click()
  await request.fill('Fix the app on b')
  await page.getByRole('button', { name: 'Start thread', exact: true }).click()
  await page.waitForFunction(() => window.routes.length)
  const remoteThread = await page.evaluate(() =>
    window.requests.find((r) => r.path === '/api/workspace'),
  )
  assert.equal(remoteThread.owner, 'b')
  assert.equal(remoteThread.input.create.repositoryId, 'project')
  assert.equal(remoteThread.input.create.title, 'Fix the app on b')

  // Browser opens the one address in a sentence on the chosen computer and profile.
  await reset()
  await destination('Browser').click()
  await page.getByRole('button', { name: 'Workspace options', exact: true }).click()
  await page.getByLabel('Browser computer', { exact: true }).selectOption('b')
  await page.getByLabel('Browser profile', { exact: true }).selectOption('work')
  await page.getByRole('button', { name: 'Close options', exact: true }).click()
  await request.fill('open http://app.lan:3000/?lol=1 in Work on b')
  await page.getByRole('button', { name: 'Open browser', exact: true }).click()
  await page.waitForFunction(() => window.routes.length)
  const tab = await page.evaluate(() => window.tabs.at(-1))
  assert.equal(tab.kind, 'remote')
  assert.equal(tab.runtimeId, 'b')
  assert.equal(tab.profileId, 'work')
  assert.equal(tab.url, 'http://app.lan:3000/?lol=1')

  // Route learning must not change draft/model or in-flight submission ownership.
  await reset()
  await request.fill('Keep the selected model through route learning')
  await page.getByRole('button', { name: 'Choose test model', exact: true }).click()
  await page.evaluate(() => {
    window.holdMessage = true
    window.owners = window.owners.map((owner) => ({
      ...owner,
      snapshot: { ...owner.snapshot, threadStartSupported: true },
    }))
    window.publish()
  })
  await page.getByRole('button', { name: 'Start thread', exact: true }).click()
  await page.waitForFunction(() => !!window.finishMessage)
  await page.evaluate(() => {
    window.owners = window.owners.map((owner) => ({
      ...owner,
      profile: {
        ...owner.profile,
        connection: { ...owner.profile.connection, alternateAddresses: ['http://100.64.0.1:8787'] },
      },
    }))
    window.publish()
  })
  await page.evaluate(() => window.finishMessage())
  await page.waitForFunction(() => window.routes.length === 1)
  const sent = await page.evaluate(() =>
    window.requests.filter((request) => request.path === '/api/tasks/message'),
  )
  assert.equal(sent.length, 1)
  assert.equal(sent[0].input.createTask.harness.model, 'chosen')

  // Use the real overview and starter. Its own first terminal must not cancel navigation.
  await page.evaluate(() => {
    window.owners = [window.owners[0]].map((owner) => ({
      ...owner,
      connected: true,
      error: null,
      snapshot: window.emptySnapshot,
    }))
    window.requests = []
    window.routes = []
    window.showScreen('overview')
    window.publish()
  })
  const command = page.getByRole('textbox', { name: 'Terminal command', exact: true })
  await command.fill('echo keep this command')
  await page.evaluate(() => window.addTerminal())
  assert.equal(await command.inputValue(), 'echo keep this command')
  await page.evaluate(() => {
    window.owners = window.owners.map((owner) => ({
      ...owner,
      snapshot: { ...owner.snapshot, terminals: [] },
    }))
    window.publish()
    window.refreshPublishes = true
  })
  await page.getByRole('button', { name: 'Run command', exact: true }).click()
  await page.waitForFunction(() => !!window.finishRefresh)
  assert.equal(await command.count(), 1)
  await page.evaluate(() => window.finishRefresh())
  await page.waitForFunction(() => window.routes.length === 1)
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((request) => request.path === '/api/terminals/workspace').length,
    ),
    1,
  )

  await page.evaluate(() => {
    window.showScreen('terminal')
    window.addTerminal()
    Object.assign(window.owners[0].snapshot.terminals[0], {
      activity: { state: 'idle' },
      childActivities: [
        {
          id: 'checks/build',
          activity: { state: 'blocked', kind: 'permission', message: 'Write files?' },
        },
        {
          id: 'checks/test',
          activity: { state: 'blocked', kind: 'question', message: 'Which branch?' },
        },
      ],
    })
    window.owners[0].snapshot.terminals.push({
      id: 'child-a',
      taskId: 'studio:terminals',
      title: 'Check build',
      parentTerminalId: 'created-terminal',
      exited: false,
      activity: { state: 'blocked', kind: 'permission' },
    })
    window.publish()
  })
  await page.getByText('checks/build needs permission · Write files?', { exact: true }).waitFor()
  await page.getByText('checks/test has a question · Which branch?', { exact: true }).waitFor()

  await page.getByRole('button', { name: 'Child: Check build needs permission' }).click()
  assert.equal(await page.evaluate(() => window.routes.at(-1)?.params?.terminalId), 'child-a')

  // Missing is a fact only after an online snapshot confirms absence.
  await page.evaluate(() => {
    window.showScreen('terminal')
    window.owners = window.owners.map((owner) => ({
      ...owner,
      connected: false,
      error: null,
      snapshot: null,
    }))
    window.publish()
  })
  await page.getByRole('heading', { name: 'Loading terminal…', exact: true }).waitFor()
  await page.evaluate(() => {
    window.owners = window.owners.map((owner) => ({ ...owner, connected: true }))
    window.publish()
  })
  await page.getByRole('heading', { name: 'Loading terminal…', exact: true }).waitFor()
  await page.evaluate(() => {
    window.owners = window.owners.map((owner) => ({ ...owner, snapshot: window.emptySnapshot }))
    window.publish()
  })
  await page.getByText('This standalone terminal may have been closed.', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.owners = window.owners.map((owner) => ({
      ...owner,
      connected: false,
      error: 'Unauthorized',
      unauthorized: true,
    }))
    window.publish()
  })
  await page
    .getByText('This computer rejected its saved pairing. Pair it again in Computers.', {
      exact: true,
    })
    .waitFor()
  await page.evaluate(() => {
    window.runtimeReady = false
    window.owners = []
    window.publish()
  })
  await page.getByText('Loading computer…', { exact: true }).waitFor()
  await page.getByRole('heading', { name: 'Loading terminal…', exact: true }).waitFor()
  await page.evaluate(() => {
    window.runtimeReady = true
    window.publish()
  })
  await page.getByText('This computer is no longer paired.', { exact: true }).waitFor()
  assert.equal(
    await page.evaluate(() => window.paths.includes('/api/tasks/workspace/route')),
    false,
    'The starter never asks a computer to choose the destination',
  )
  assert.deepEqual(errors, [])
  console.log(
    'Mobile workspace: one-step Thread default, destination tabs, Browser address hint, HTTP pages, remote shells, home/worktrees, recovery settings, safe retries and thread continuation checks pass. Native controls use browser adapters.',
  )
} finally {
  await browser.close()
}
