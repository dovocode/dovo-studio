import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const workspace = root + 'apps/mobile/src/workspace/'
const profileHook = root + 'apps/mobile/src/browser/use-browser-tab-profiles.ts'
const controls = `
import {forwardRef,useImperativeHandle} from 'react';
const styled=()=>window.previewModes||window.rowDragLayout||window.styledLayout;const css=style=>{if(!styled())return;const value=Array.isArray(style)?Object.assign({},...style):style??{};const {paddingHorizontal,paddingVertical,...rest}=value;return {...rest,paddingLeft:paddingHorizontal,paddingRight:paddingHorizontal,paddingTop:paddingVertical,paddingBottom:paddingVertical}};
const layoutRef=onLayout=>onLayout?node=>{if(!node)return;const rect=node.getBoundingClientRect();const parent=node.parentElement.getBoundingClientRect();onLayout({nativeEvent:{layout:{x:rect.left-parent.left,y:rect.top-parent.top,width:rect.width,height:rect.height}}})}:undefined;
export const View=({children,testID,style,onLayout,accessibilityElementsHidden})=><div ref={layoutRef(onLayout)} data-testid={testID} aria-hidden={accessibilityElementsHidden} style={styled()?{display:'flex',position:'relative',flexDirection:'column',boxSizing:'border-box',...css(style)}:undefined}>{children}</div>;
export const Surface=View;export const ScrollView=({children,testID,style,contentContainerStyle,onLayout,accessibilityLabel})=><div ref={layoutRef(onLayout)} data-testid={testID} aria-label={accessibilityLabel} style={styled()?{display:'flex',position:'relative',flexDirection:'column',boxSizing:'border-box',...css(style),...css(contentContainerStyle)}:undefined}>{children}</div>;export const Image=()=>null;
export const Text=({children,accessibilityRole,style})=><span role={accessibilityRole} style={styled()?{...css(style),fontSize:(style?.fontSize??13)*(window.fontScale??1),lineHeight:((style?.lineHeight??18)*(window.fontScale??1))+'px',overflowWrap:'anywhere'}:undefined}>{children}</span>;
export const Pressable=({children,onPress,onLongPress,accessibilityRole,accessibilityLabel,accessibilityState,testID,style,onLayout})=><button ref={layoutRef(onLayout)} data-testid={testID} role={accessibilityRole==='tab'?'tab':undefined} aria-label={accessibilityLabel} aria-expanded={accessibilityState?.expanded} {...{[accessibilityRole==='tab'?'aria-selected':'aria-pressed']:accessibilityState?.selected}} style={styled()?{display:'flex',position:'relative',flexDirection:'column',border:0,boxSizing:'border-box',font:'inherit',...css(typeof style==='function'?style({pressed:false}):style)}:undefined} onClick={onPress} onContextMenu={event=>{event.preventDefault();onLongPress?.()}}>{children}</button>;
export const FlatList=forwardRef(({data,renderItem,keyExtractor,ListHeaderComponent,ListEmptyComponent},ref)=>{useImperativeHandle(ref,()=>({scrollToOffset(){}}));return <main>{ListHeaderComponent}{data.length?data.map((item,index)=><div key={keyExtractor(item)}>{renderItem({item,index})}</div>):ListEmptyComponent}</main>});
export const Alert={alert:(title,message)=>window.alerts.push({title,message})};
export const Share={share:async()=>{throw Error('Unexpected share fallback')}};
export const Platform={OS:'ios'};
export const useWindowDimensions=()=>({width:390,height:844,fontScale:1});
export const StyleSheet={create:s=>s,flatten:s=>s,hairlineWidth:1};
export const Linking={openURL:async()=>{}};
export const AccessibilityInfo={announceForAccessibility:message=>{window.clipboardAnnouncement=message}};
export const Icon=({name,size,color})=><i data-icon={name} style={window.previewModes?{width:size,height:size,flexShrink:0,background:color,borderRadius:4}:undefined}/>;
export const ScreenHeader=({title,titleContent,buttons})=><header><h1>{title}</h1>{titleContent}<nav aria-label="Header actions">{buttons.map(button=><button key={button.label} data-overflow={!!button.overflow} disabled={button.disabled} onClick={button.onPress}>{button.label}</button>)}</nav></header>;
export const SearchField=({label,value,onChangeText,trailingAction})=><><input aria-label={label} value={value} onChange={event=>onChangeText(event.target.value)}/>{trailingAction&&<button aria-label={trailingAction.label} aria-pressed={!!trailingAction.selected} onClick={trailingAction.onPress}>{trailingAction.label}</button>}</>;
export const Field=({label,value,onChangeText,placeholder})=><label>{label}<input aria-label={label} placeholder={placeholder} value={value} onChange={event=>onChangeText(event.target.value)}/></label>;
export const Choice=({label,value,items,onChange})=><select aria-label={label} value={value} onChange={event=>onChange(event.target.value)}>{items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select>;
export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;
export const Sheet=forwardRef(({title,children,onClose,headerAction,scrollViewProps,wrapScrollView},ref)=>{useImperativeHandle(ref,()=>({dismiss:after=>{onClose();after?.()}}));return <section role="dialog" aria-label={title}>{headerAction&&<button aria-label={headerAction.label} disabled={headerAction.disabled} onClick={headerAction.onPress}>{headerAction.label}</button>}{wrapScrollView?wrapScrollView(<View onLayout={scrollViewProps.onLayout}>{children}</View>):children}<button onClick={onClose}>Close sheet</button></section>});
export const useTheme=()=>({styles:{},colors:window.previewModes?{text:'#f0f0f4',muted:'#a1a1aa',accent:'#91c5eb',selection:'#25313d'}:{}});
`
const dragGestures = `
import {useLayoutEffect} from 'react';
window.rowDragGestures=new Map();
export const GestureHandlerRootView=({children})=>children;
export const Gesture={Native:()=>({}),Pan:()=>{const pan={};for(const key of ['maxPointers','minDistance','activateAfterLongPress','blocksExternalGesture','runOnJS'])pan[key]=()=>pan;for(const key of ['onStart','onUpdate','onFinalize'])pan[key]=fn=>{pan[key+'.callback']=fn;return pan};return pan}};
export const GestureDetector=({gesture,children})=>{
  const label=children.props.accessibilityLabel;
  useLayoutEffect(()=>{
    if(!label)return;
    window.rowDragGestures.set(label,gesture);
    return ()=>window.rowDragGestures.delete(label);
  },[label,gesture]);
  return children;
};
`
const stubs = [
  // Real Bot strip and creation controls are covered by check-mobile-task-list-rendering-browser.mjs.
  {
    path: '../bots/bot-strip',
    importer: workspace,
    contents:
      'export const BotStrip=({entries,onCreate})=><div data-testid="Bot strip" data-bots={entries.length} data-create={!!onCreate}/>;',
  },
  // The picker lists the real project groups. Its own sheets are covered by the Threads checks.
  {
    path: '../tasks/list/project-thread-filter',
    importer: workspace,
    contents: `import {useSyncExternalStore} from 'react';import {projectFilterState} from '${root}apps/mobile/src/tasks/list/project-filter-state';
      export const ProjectThreadFilter=({value,onChange})=>{useSyncExternalStore(window.subscribe,()=>window.version);return <select aria-label="Project" value={value} onChange={event=>onChange(event.target.value)}><option value="">All projects</option>{projectFilterState(window.runtime.overviews,'').groups.map(group=><option key={group.key} value={group.key}>{group.name}</option>)}</select>};`,
  },
  {
    path: '../widgets/agent-widgets-panel',
    importer: workspace,
    contents: 'export const AgentWidgetsPanel=()=>null;',
  },
  { path: '../bots/bot-create', importer: workspace, contents: 'export const CreateBot=()=>null;' },
  { path: 'react-native', contents: controls },
  { path: 'react-native-gesture-handler', contents: controls + dragGestures },
  {
    path: 'expo',
    contents: `export const requireOptionalNativeModule=name=>name==='ExpoClipboard'
      ? {setStringAsync:async text=>{window.clipboardText=text;return true}}
      : undefined;`,
  },
  { path: 'expo-crypto', contents: 'let id=0;export const randomUUID=()=>`page-${++id}`;' },
  {
    path: 'expo-router',
    contents:
      'export const router={push:href=>window.routes.push(href),navigate:href=>window.routes.push(href)};',
  },
  {
    path: '@react-native-async-storage/async-storage',
    contents: 'export default {getItem:async()=>null,setItem:async()=>{},removeItem:async()=>{}};',
  },
  {
    path: '../runtime/connection/context',
    importer: workspace + 'row-layout-settings.tsx',
    contents: `import {useSyncExternalStore} from 'react';export function useRuntime(){useSyncExternalStore(window.subscribe,()=>window.version);return window.runtime}`,
  },
  {
    path: '../runtime/connection/context',
    importer: profileHook,
    contents: `import {useSyncExternalStore} from 'react';export function useRuntime(){useSyncExternalStore(window.subscribe,()=>window.version);return window.runtime}`,
  },
  {
    path: '../runtime/connection/provider',
    importer: workspace,
    contents: `import {useSyncExternalStore} from 'react';export function useRuntime(){useSyncExternalStore(window.subscribe,()=>window.version);return window.runtime}`,
  },
  {
    path: '../runtime/preferences/app-preferences',
    importer: workspace,
    contents: `import {useSyncExternalStore} from 'react';import {normalizeWorkspaceRowLayout} from '@dovo/protocol';export function useMobilePreferences(){useSyncExternalStore(window.subscribe,()=>window.version);return window.preferences};export const readMobilePreferences=()=>window.preferences;export const formatTime=(date,options)=>date.toLocaleTimeString([],options);export const useWorkspaceRowLayout=kind=>{const saved=useMobilePreferences().workspaceRowLayouts[kind];return saved&&normalizeWorkspaceRowLayout(kind,saved)};export const updateMobilePreferences=changes=>{Object.assign(window.preferences,changes);window.publish()};export const setMobileThreadSectionCollapsed=(id,closed)=>{window.preferences.collapsedThreadSections=closed?[...window.preferences.collapsedThreadSections,id]:window.preferences.collapsedThreadSections.filter(value=>value!==id);window.publish()};`,
  },
  {
    path: '../runtime/preferences/app-preferences',
    importer: profileHook,
    contents: `import {useSyncExternalStore} from 'react';import {normalizeWorkspaceRowLayout} from '@dovo/protocol';export function useMobilePreferences(){useSyncExternalStore(window.subscribe,()=>window.version);return window.preferences};export const readMobilePreferences=()=>window.preferences;export const formatTime=(date,options)=>date.toLocaleTimeString([],options);export const useWorkspaceRowLayout=kind=>{const saved=useMobilePreferences().workspaceRowLayouts[kind];return saved&&normalizeWorkspaceRowLayout(kind,saved)};export const updateMobilePreferences=changes=>{Object.assign(window.preferences,changes);window.publish()};export const setMobileThreadSectionCollapsed=(id,closed)=>{window.preferences.collapsedThreadSections=closed?[...window.preferences.collapsedThreadSections,id]:window.preferences.collapsedThreadSections.filter(value=>value!==id);window.publish()};`,
  },
  {
    path: '../screens/settings-controls',
    importer: workspace,
    contents: controls + `export {Action as SettingsAction,Choice as SettingsChoice};`,
  },
  {
    path: '../screens/settings-theme',
    importer: workspace,
    contents: controls + `export {Sheet as SettingsSheet,useTheme as useSettingsTheme};`,
  },
  {
    path: '../screens/settings-group',
    importer: workspace,
    contents:
      'export const SettingsRow=({title,disabled,onPress})=><button disabled={disabled} onClick={onPress}>{title}</button>;export const SettingsSwitchRow=({label,value,onValueChange})=><label><input type="checkbox" checked={value} onChange={event=>onValueChange(event.target.checked)}/>{label}</label>;',
  },
  {
    path: '../runtime/state/app-active',
    importer: workspace,
    contents: 'export const useForegroundInterval=()=>{};',
  },
  {
    path: '../shell/navigation',
    importer: workspace,
    contents: 'export const useNavigation=()=>window.navigation;',
  },
  {
    path: '../shell/more-actions',
    importer: workspace,
    contents: 'export const useMoreActions=()=>[];',
  },
  {
    path: './workspace-starter',
    importer: workspace,
    contents: 'export const WorkspaceStarter=()=> <p>Workspace starter</p>;',
  },
  // The inbox itself is covered by check-mobile-activity-inbox-browser.mjs.
  {
    path: './activity-inbox-sheet',
    importer: workspace,
    contents:
      'export const MobileActivityInboxSheet=({onClose})=><section role="dialog" aria-label="Inbox"><button onClick={onClose}>Close inbox</button></section>;',
  },
  {
    path: '../tasks/list/task-list-row',
    importer: workspace,
    contents: `export const TaskListRow=({row,thread,commands,showTypeIndicator,density})=><button
        data-children={thread?.children.map(child=>child.title).join(",")}
        data-testid={\`Workspace thread \${row.task.title}\`}
        data-type-indicator={showTypeIndicator} data-density={density}
        onClick={()=>commands.open(row.key)}
        onContextMenu={event=>{event.preventDefault();commands.details(row.key)}}>{row.task.title}</button>;`,
  },
  {
    path: '../tasks/list/task-swipe-actions',
    importer: workspace,
    contents:
      'export const TaskSwipeActions=({children,enabled,primary})=><div>{children}<button disabled={!enabled} onClick={primary.run}>{primary.label} swipe</button></div>;',
  },
  {
    path: '../tasks/detail/use-task-lifecycle',
    importer: workspace,
    contents:
      'export const useTaskLifecycle=()=>({enabled:true,busy:false});export const chooseSnoozeDuration=(_title,choose)=>choose(new Date(Date.now()+3600000).toISOString());',
  },
]
for (const path of [
  '../ui/content/text',
  '../ui/controls/icon',
  '../ui/controls/field',
  '../ui/controls/choice',
  '../ui/controls/action',
  '../ui/layout/sheet',
  '../ui/layout/screen-header',
  '../ui/theme',
])
  stubs.push({ path, importer: workspace, contents: controls })
for (const [importer, paths] of [
  [
    'tasks/list/list-section',
    ['../../ui/theme', '../../ui/content/text', '../../ui/controls/icon'],
  ],
  ['ui/content/empty-state', ['../theme', './text', '../controls/icon']],
  [
    'ui/controls/section-filter-editor',
    ['../content/text', '../theme', './action', './choice', './field', './icon'],
  ],
])
  for (const path of paths)
    stubs.push({ path, importer: root + 'apps/mobile/src/' + importer, contents: controls })

const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';
import {decode,snapshotSchema,runtimeProfile,taskSchema} from '@dovo/protocol';
import {WorkspaceOverview} from './apps/mobile/src/workspace/workspace-overview';
import {WorkspaceViewProvider} from './apps/mobile/src/workspace/workspace-view';
import {WorkspaceRowLayoutSettings} from './apps/mobile/src/workspace/row-layout-settings';
import {BrowserWorkspaceProvider,useBrowserWorkspace} from './apps/mobile/src/browser/browser-workspace';
window.version=0;const listeners=new Set();window.subscribe=fn=>{listeners.add(fn);return()=>listeners.delete(fn)};window.publish=()=>{window.version++;listeners.forEach(fn=>fn())};
window.preferences={ready:true,workspaceRowLayouts:{},browserProfiles:[{id:'device',name:'Device',emoji:'🧪'}],threadDensity:'compact',threadSectionOrder:['pinned','active','working','waiting','snoozed','settled'],collapsedThreadSections:[],unifiedWorkspaceEnabled:true,terminalWorkspaceEnabled:true,browserWorkspaceEnabled:true};
window.routes=[];window.navigations=[];window.alerts=[];window.updates=[];window.navigation={focused:true,navigate:(...args)=>window.navigations.push(args)};
const task=decode(taskSchema,{id:'same',title:'Thread A',repositoryId:'repo',agentId:'',status:'done',createdAt:'2026-11-04T00:00:00Z',messages:[],files:[],draft:'',example:false,pinned:true});
const profile=runtimeProfile({address:'http://mac.lan',token:'device-token-private-at-least-32-characters'},'Mac');
const snapshot=decode(snapshotSchema,{revision:1,owner:false,botsSupported:true,workspace:{version:1,runtimeAddress:'',repositories:[{id:'repo',name:'Project',path:'/project',branch:'main'}],agents:[],automations:[],tasks:[task]},questions:[],approvals:[],terminals:[{id:'same',taskId:'studio:terminals',title:'Shell A',exited:false,repositoryId:'repo',directory:'/project/shell',pinned:true},{id:'thread-pty',taskId:'same',title:'Thread PTY',exited:false}],runs:[],devices:[],pendingDevices:[]});
window.updateOwner=change=>{const[owner]=window.runtime.overviews;window.runtime.overviews=[{...owner,snapshot:change(owner.snapshot)}];window.publish()};
window.runtime={profiles:[profile],overviews:[{profile,snapshot,connected:true,lastSeen:null,error:null,pulls:null,pullError:null}],refreshAll:async()=>{},refreshRuntime:async()=>window.publish(),readRuntime:async(_profile,path,input)=>{if(path==='/api/previews/browser/profiles/read')return {profiles:[{id:'default',name:'Work',emoji:'🚀'}]};window.updates.push({owner:_profile.id,path,input});if(path==='/api/approvals'||path==='/api/tasks/cancel')return {ok:true};if(path==='/api/workspace')return {revision:2};if(path==='/api/terminals/update'){const index=snapshot.terminals.findIndex(item=>item.id===input.id);snapshot.terminals[index]={...snapshot.terminals[index],...(input.pinned!==undefined?{pinned:input.pinned}:{}),...(input.settled!==undefined?{settledAt:input.settled?new Date().toISOString():undefined}:{})};window.runtime.overviews=[{...window.runtime.overviews[0],snapshot:{...snapshot}}];window.publish();return snapshot.terminals[index]}throw Error(path)}};
function App(){const[show,setShow]=useState(true);const[settings,setSettings]=useState(false);const[unified,setUnified]=useState(true);window.setUnified=setUnified;window.mountOverview=setShow;window.mountRowSettings=setSettings;const browser=useBrowserWorkspace();window.setPages=tabs=>browser.change(state=>({...state,tabs,active:tabs[0]?.id??state.active}));window.pages=browser.state.tabs;return <>{show&&<WorkspaceOverview unified={unified}/>}{settings&&<WorkspaceRowLayoutSettings/>}</>};
createRoot(document.getElementById('app')).render(<WorkspaceViewProvider><BrowserWorkspaceProvider><App/></BrowserWorkspaceProvider></WorkspaceViewProvider>);
`,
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
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.getByTestId('Workspace thread Thread A').waitFor()
  await page.evaluate(() =>
    window.setPages([
      {
        id: 'same',
        kind: 'local',
        profileId: 'device',
        url: 'http://app.lan',
        title: 'Page A',
        visitedAt: Date.now(),
        pinned: true,
      },
    ]),
  )
  const resourceOrder = await page
    .getByTestId(/^Workspace (?:browser|thread|terminal) /)
    .evaluateAll((items) => items.map((item) => item.dataset.testid))
  assert.deepEqual(resourceOrder, [
    'Workspace browser Page A',
    'Workspace thread Thread A',
    'Workspace terminal Shell A',
  ])
  assert.equal(
    await page.getByTestId('Workspace thread Thread A').getAttribute('data-type-indicator'),
    'true',
  )
  assert.equal(
    await page.getByTestId('Workspace thread Thread A').getAttribute('data-density'),
    'compact',
  )
  assert.equal(await page.getByText('Thread PTY', { exact: true }).count(), 0)
  assert.equal(await page.getByText('Workspace starter', { exact: true }).count(), 0)
  const type = (name) => page.getByRole('tab', { name, exact: true })
  assert.deepEqual(await page.getByTestId('Workspace type').getByRole('tab').allInnerTexts(), [
    'All',
    'Threads',
    'Pages',
    'Terminals',
  ])
  assert.equal(await type('All').getAttribute('aria-selected'), 'true')
  await page.getByRole('button', { name: 'Pinned, 3 items', exact: true }).waitFor()
  // Pinned browser pages sit in a side-by-side stacked strip like Bots; pinned terminals keep swipe actions.
  await page.getByTestId('Pinned pages strip').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Settle swipe', exact: true }).count(), 1)
  // Verify two pinned pages render side by side with icon stacked above label.
  await page.evaluate(() => {
    window.styledLayout = true
    window.setPages([
      {
        id: 'same',
        kind: 'local',
        profileId: 'device',
        url: 'http://app.lan',
        title: 'Page A',
        visitedAt: 1_700_000_002_000,
        pinned: true,
      },
      {
        id: 'second-pin',
        kind: 'local',
        profileId: 'device',
        url: 'http://docs.lan',
        title: 'Page B',
        visitedAt: 1_700_000_001_000,
        pinned: true,
      },
    ])
  })
  await page.getByTestId('Workspace browser Page B').waitFor()
  const mobilePinnedGeometry = await page
    .getByTestId('Pinned pages strip')
    .locator('[data-testid^="Workspace browser "]')
    .evaluateAll((tiles) =>
      tiles.map((tile) => {
        const card = tile.getBoundingClientRect()
        const icon = tile.firstElementChild.getBoundingClientRect()
        const label = tile.lastElementChild.getBoundingClientRect()
        return {
          x: card.x,
          y: card.y,
          stacked: icon.bottom <= label.top + 1,
        }
      }),
    )
  assert.equal(mobilePinnedGeometry.length, 2)
  assert.ok(
    Math.abs(mobilePinnedGeometry[0].y - mobilePinnedGeometry[1].y) < 2 &&
      mobilePinnedGeometry[1].x > mobilePinnedGeometry[0].x,
    `Mobile pinned pages sit side by side: ${JSON.stringify(mobilePinnedGeometry)}`,
  )
  assert.ok(
    mobilePinnedGeometry.every((tile) => tile.stacked),
    `Mobile pinned pages stack icon above label: ${JSON.stringify(mobilePinnedGeometry)}`,
  )
  await page.evaluate(() => {
    window.styledLayout = false
    window.setPages([window.pages[0]])
  })
  await page.getByTestId('Workspace browser Page B').waitFor({ state: 'detached' })
  // The badge tells the types apart while the list mixes them.
  for (const kind of ['browser', 'terminal'])
    assert.equal(await page.getByTestId(`Workspace type badge ${kind}`).count(), 1)
  // Filters sit in the search field. Without Bots, New Bot moves to the header menu. The menu also
  // keeps the inbox reachable while no live work shows the Inbox pill.
  const headerActions = page.getByRole('navigation', { name: 'Header actions' }).getByRole('button')
  const filtersButton = page.getByRole('button', { name: 'Workspace filters', exact: true })
  const botStrip = page.getByTestId('Bot strip')
  assert.deepEqual(
    await headerActions.evaluateAll((buttons) =>
      buttons.map((button) => [button.textContent, button.dataset.overflow, button.disabled]),
    ),
    [
      ['Start something', 'false', false],
      ['Activity Inbox', 'true', false],
      ['New Bot', 'true', false],
      ['Customize sections', 'true', false],
      ['Customize workspace rows', 'true', false],
    ],
  )
  assert.equal(await botStrip.getAttribute('data-create'), 'false')
  assert.equal(await filtersButton.getAttribute('aria-pressed'), 'false')
  // A type shows only while its own workspace is on. One type needs no switch.
  await page.evaluate(() => {
    window.preferences.browserWorkspaceEnabled = false
    window.publish()
  })
  assert.deepEqual(await page.getByTestId('Workspace type').getByRole('tab').allInnerTexts(), [
    'All',
    'Threads',
    'Terminals',
  ])
  assert.equal(await page.getByTestId('Workspace browser Page A').count(), 0)
  await page.evaluate(() => {
    window.preferences.terminalWorkspaceEnabled = false
    window.publish()
  })
  assert.equal(await page.getByTestId('Workspace type').count(), 0)
  assert.equal(await page.getByTestId('Workspace terminal Shell A').count(), 0)
  await page.getByTestId('Workspace thread Thread A').waitFor()
  await page.evaluate(() => {
    window.preferences.browserWorkspaceEnabled = true
    window.preferences.terminalWorkspaceEnabled = true
    window.publish()
  })
  await page.getByTestId('Workspace browser Page A').waitFor()
  const originalPages = await page.evaluate(() => window.pages)
  await page.evaluate(() => {
    window.setPages([
      {
        ...window.pages[0],
        id: 'row-layout-page',
        title: 'Documentation',
        url: 'http://app.lan/docs/start',
        pinned: false,
      },
      {
        ...window.pages[0],
        id: 'private-layout-page',
        title: 'Private page',
        url: 'http://app.lan/private',
        pinned: false,
        profileId: 'private-00000000-0000-4000-8000-000000000001',
      },
      {
        ...window.pages[0],
        id: 'temporary-layout-page',
        title: 'Temporary page',
        url: 'http://app.lan/temporary',
        pinned: false,
        previewOf: 'row-layout-page',
      },
      {
        id: 'remote-layout-page',
        kind: 'remote',
        title: 'Remote status page',
        url: 'http://remote.lan/status',
        runtimeId: window.runtime.profiles[0].id,
        profileId: 'default',
        visitedAt: 0,
      },
    ])
  })
  await page.evaluate(() => {
    window.rowDragLayout = true
  })
  await page.getByRole('button', { name: 'Customize workspace rows', exact: true }).click()
  const rowEditor = page.getByRole('dialog', { name: 'Customize workspace rows' })
  const rowType = rowEditor.getByRole('combobox', { name: 'Row type' })
  const position = rowEditor.getByRole('combobox', { name: 'Field position' })
  assert.equal(await rowType.inputValue(), 'thread')
  await rowEditor.getByText('Thread A', { exact: true }).waitFor()
  await rowType.selectOption('website')
  await rowEditor.getByText('Remote status page', { exact: true }).waitFor()
  assert.equal(await rowEditor.getByText('Private page', { exact: true }).count(), 0)
  assert.equal(await rowEditor.getByText('Temporary page', { exact: true }).count(), 0)
  await rowEditor.getByRole('button', { name: 'Browser profile', exact: true }).click()
  await rowEditor.getByRole('checkbox', { name: 'Icon only' }).check()
  await rowEditor
    .getByTestId('Workspace row field profile')
    .getByText('🧪', { exact: true })
    .waitFor()
  await rowEditor
    .getByTestId('Workspace row field profile')
    .getByText('🚀', { exact: true })
    .waitFor()
  await rowEditor.getByRole('button', { name: 'Linked thread', exact: true }).click()
  await position.selectOption('bottom')
  assert.equal(await rowEditor.getByTestId('Workspace row field thread').count(), 0)
  // The adapter delivers native pan callbacks with real chip and line rectangles.
  // The editor owns hit testing and writing the resulting preference.
  const dragField = async (name, to, success = true) => {
    const source = rowEditor.getByRole('button', { name, exact: true })
    const from = await source.boundingBox()
    const target = to && (await to.boundingBox())
    await page.evaluate(
      ({ name, from, target, success }) => {
        const gesture = window.rowDragGestures?.get(name)
        if (!gesture) throw new Error('Field does not have a drag gesture: ' + name)
        const x = from.width / 2
        const y = from.height / 2
        gesture['onStart.callback']({ x, y, absoluteX: from.x + x, absoluteY: from.y + y })
        gesture['onUpdate.callback']({
          absoluteX: target ? target.x + 2 : -100,
          absoluteY: target ? target.y + target.height / 2 : -100,
        })
        gesture['onFinalize.callback']({}, success)
      },
      { name, from, target, success },
    )
  }
  const editLine = (name) =>
    rowEditor
      .locator('span')
      .and(rowEditor.getByText(name, { exact: true }))
      .locator('..')
  await dragField('Title', editLine('Hidden'))
  await dragField('Full URL', editLine('Middle'), false)
  await dragField('Full URL', null)
  assert.equal(await editLine('Top').getByRole('button', { name: 'Title', exact: true }).count(), 1)
  assert.equal(
    await editLine('Hidden').getByRole('button', { name: 'Full URL', exact: true }).count(),
    1,
  )
  await dragField('Full URL', editLine('Middle'))
  await rowEditor
    .getByTestId('Workspace row line middle')
    .getByText('http://app.lan/docs/start', { exact: true })
    .waitFor()
  await rowEditor.getByRole('button', { name: 'One environment', exact: true }).click()
  await rowEditor.getByText('https://docs.example.com/start', { exact: true }).waitFor()
  await rowEditor
    .getByTestId('Workspace row field thread')
    .getByText('Review the onboarding flow', { exact: true })
    .waitFor()
  await rowEditor.getByRole('button', { name: 'Close sheet', exact: true }).click()
  await page.evaluate(() => window.setUnified(false))
  await page.getByRole('heading', { name: 'Terminals', exact: true }).waitFor()
  assert.equal(await page.getByTestId('Workspace type').count(), 0)
  assert.equal(await page.getByTestId('mobile-work-home').count(), 0)
  assert.equal(await page.getByRole('tab').count(), 0)
  await page.getByRole('button', { name: 'Customize workspace rows', exact: true }).click()
  assert.equal(await rowType.inputValue(), 'terminal')
  await rowEditor.getByRole('button', { name: 'Working directory', exact: true }).click()
  await position.selectOption('top')
  await dragField(
    'Working directory',
    rowEditor.getByRole('button', { name: 'Status', exact: true }),
  )
  await rowEditor.getByRole('combobox', { name: 'Row height' }).selectOption('uniform')
  await rowEditor.getByText('/project/shell', { exact: true }).waitFor()
  await rowEditor.getByRole('button', { name: 'Close sheet', exact: true }).click()
  await page.evaluate(() => window.setUnified(true))
  const profileField = (title) =>
    page.getByTestId(`Workspace browser ${title}`).getByTestId('Workspace row field profile')
  await profileField('Documentation').getByText('🧪', { exact: true }).waitFor()
  await profileField('Remote status page').getByText('🚀', { exact: true }).waitFor()
  assert.equal(await profileField('Remote status page').innerText(), '🚀')
  await page
    .getByTestId('Workspace browser Documentation')
    .getByTestId('Workspace row line middle')
    .getByText('http://app.lan/docs/start')
    .waitFor()
  const terminalItem = page.getByTestId('Workspace terminal Shell A')
  const terminalRow = terminalItem.getByTestId('Workspace row line top')
  await terminalRow.getByText('/project/shell', { exact: true }).waitFor()
  await terminalItem.getByTestId('Workspace row field icon').waitFor()
  assert.deepEqual(
    await terminalRow
      .getByTestId(/^Workspace row field /)
      .evaluateAll((fields) => fields.map((field) => field.dataset.testid)),
    ['Workspace row field title', 'Workspace row field directory', 'Workspace row field status'],
  )
  const leadingIconBox = await terminalItem.getByTestId('Workspace row field icon').boundingBox()
  const bottomLineBox = await terminalItem.getByTestId('Workspace row line bottom').boundingBox()
  assert.ok(
    leadingIconBox && bottomLineBox && bottomLineBox.x >= leadingIconBox.x + leadingIconBox.width,
    `Leading icon should stay in its own left column beside multi-line content: ${JSON.stringify({ leadingIconBox, bottomLineBox })}`,
  )
  await page.evaluate((pages) => {
    window.mountRowSettings(false)
    window.rowDragLayout = false
    window.preferences.workspaceRowLayouts = {}
    window.publish()
    window.setPages(pages)
  }, originalPages)
  await page.getByTestId('Workspace thread Thread A').click()
  assert.equal(await page.evaluate(() => window.navigations[0][1]), 'same')
  await page.getByTestId('Workspace thread Thread A').click({ button: 'right' })
  const threadActions = page.getByRole('dialog', { name: 'Thread A', exact: true })
  const copyStudioId = threadActions.getByRole('button', { name: 'Copy Studio ID (for agents)' })
  await threadActions.waitFor()
  assert.equal(await copyStudioId.count(), 0)
  await page.evaluate(() => {
    const owner = window.runtime.overviews[0]
    window.runtime.overviews = [
      { ...owner, snapshot: { ...owner.snapshot, runtimeId: 'mac-identity' } },
    ]
    window.publish()
  })
  await copyStudioId.click()
  await page.waitForFunction(() => window.clipboardText === 'studio:mac-identity:thread:same')
  assert.equal(await page.evaluate(() => window.clipboardAnnouncement), 'Studio ID copied.')
  await threadActions.getByRole('button', { name: 'Close sheet', exact: true }).click()

  await page.getByRole('button', { name: 'Workspace filters', exact: true }).click()
  const filters = page.getByRole('dialog', { name: 'Workspace filters' })
  assert.deepEqual(
    await filters.getByRole('combobox').evaluateAll((items) => items.map((item) => item.ariaLabel)),
    ['Project', 'Computer', 'Row density'],
  )
  await page.getByRole('button', { name: 'Close sheet', exact: true }).click()

  // A project lists its threads and terminals. Pages and other projects stay out.
  const rowIds = () =>
    page
      .getByTestId(/^Workspace (?:browser|thread|terminal) /)
      .evaluateAll((items) => items.map((item) => item.dataset.testid))
  const workHome = page.getByTestId('mobile-work-home')
  const closeSheet = page.getByRole('button', { name: 'Close sheet', exact: true })
  const projectChoice = filters.getByLabel('Project', { exact: true })
  const sortedRowIds = async () => (await rowIds()).sort((a, b) => a.localeCompare(b))
  await page.evaluate(() => {
    window.projectOverviews = window.runtime.overviews
  })
  await page.evaluate(() =>
    window.updateOwner((snapshot) => {
      const [thread] = snapshot.workspace.tasks
      const shell = (id, title, repositoryId) => ({
        id,
        taskId: 'studio:terminals',
        title,
        exited: false,
        repositoryId,
      })
      return {
        ...snapshot,
        workspace: {
          ...snapshot.workspace,
          repositories: [
            ...snapshot.workspace.repositories,
            { id: 'other', name: 'Other', path: '/other', branch: 'main' },
          ],
          tasks: [
            thread,
            {
              ...thread,
              id: 'other-thread',
              title: 'Other thread',
              repositoryId: 'other',
              pinned: false,
            },
          ],
        },
        terminals: [
          ...snapshot.terminals,
          shell('other-shell', 'Other shell', 'other'),
          shell('home-shell', 'Home shell'),
        ],
      }
    }),
  )
  await page.getByTestId('Workspace terminal Home shell').waitFor()
  const everyRow = [
    'Workspace browser Page A',
    'Workspace terminal Home shell',
    'Workspace terminal Other shell',
    'Workspace terminal Shell A',
    'Workspace thread Other thread',
    'Workspace thread Thread A',
  ]
  assert.deepEqual(await sortedRowIds(), everyRow)
  await filtersButton.click()
  await projectChoice.selectOption({ label: 'Project' })
  await closeSheet.click()
  assert.deepEqual(await rowIds(), ['Workspace thread Thread A', 'Workspace terminal Shell A'])
  assert.equal(await filtersButton.getAttribute('aria-pressed'), 'true')
  // The saved project waits while its computer has no project list and applies when it returns.
  await page.evaluate(() => {
    window.connectedOverviews = window.runtime.overviews
    window.runtime.overviews = window.runtime.overviews.map((owner) => ({
      ...owner,
      connected: false,
      snapshot: null,
    }))
    window.publish()
  })
  await page.getByTestId('Workspace browser Page A').waitFor()
  assert.equal(await filtersButton.getAttribute('aria-pressed'), 'true')
  await page.evaluate(() => {
    window.runtime.overviews = window.connectedOverviews
    window.publish()
  })
  await page.getByTestId('Workspace thread Thread A').waitFor()
  assert.deepEqual(await rowIds(), ['Workspace thread Thread A', 'Workspace terminal Shell A'])
  await filtersButton.click()
  await filters.getByRole('button', { name: 'Reset filters', exact: true }).click()
  assert.equal(await projectChoice.inputValue(), '')
  await closeSheet.click()
  assert.equal(await filtersButton.getAttribute('aria-pressed'), 'false')
  assert.deepEqual(await sortedRowIds(), everyRow)

  // A pinned thread that waits for the user keeps its place and gets the needs-input marker.
  const pinnedMarker = page
    .getByTestId('Workspace thread Thread A')
    .locator('xpath=..')
    .getByTestId('Needs input marker')
  assert.equal(await pinnedMarker.count(), 0)
  await page.evaluate(() =>
    window.updateOwner((snapshot) => {
      const [thread, other] = snapshot.workspace.tasks
      return {
        ...snapshot,
        workspace: {
          ...snapshot.workspace,
          tasks: [{ ...thread, status: 'running', updatedAt: '2026-11-05T00:00:00Z' }, other],
        },
        approvals: [
          { id: 'pinned-approval', taskId: 'same', title: 'Run command', detail: 'pnpm lint' },
        ],
      }
    }),
  )
  await pinnedMarker.waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Pinned, 3 items', exact: true }).waitFor()
  // The types fill the first row. Live work collapses into a single compact line below them that
  // opens the Overview management sheet instead of stacking inline cards on the list.
  const overviewBar = workHome.getByTestId('Live work overview')
  await overviewBar.waitFor()
  assert.equal(await overviewBar.getAttribute('aria-label'), '1 needs you · 1 working')
  assert.equal(await workHome.getByRole('button', { name: 'Approve', exact: true }).count(), 0)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => {
    window.styledLayout = true
    window.publish()
  })
  const typeRow = await page.getByTestId('Workspace type').boundingBox()
  const tabBoxes = []
  for (const tab of await page.getByTestId('Workspace type').getByRole('tab').all())
    tabBoxes.push(await tab.boundingBox())
  const barBox = await overviewBar.boundingBox()
  const near = (a, b) => Math.abs(a - b) <= 0.5
  assert.equal(tabBoxes.length, 4)
  assert.ok(
    tabBoxes.every((box) => near(box.width, tabBoxes[0].width) && box.height >= 44) &&
      near(tabBoxes[0].x, typeRow.x) &&
      near(tabBoxes[3].x + tabBoxes[3].width, typeRow.x + typeRow.width) &&
      typeRow.x + typeRow.width <= 390,
    `Four type tabs share one 390pt row: ${JSON.stringify({ typeRow, tabBoxes })}`,
  )
  assert.ok(
    barBox.height >= 44 &&
      barBox.height <= 54 &&
      barBox.y >= tabBoxes[0].y + tabBoxes[0].height &&
      near(barBox.x, typeRow.x) &&
      near(barBox.x + barBox.width, typeRow.x + typeRow.width),
    `Overview line stays compact on one full-width row: ${JSON.stringify({ typeRow, barBox })}`,
  )
  await page.evaluate(() => {
    window.styledLayout = false
    window.publish()
  })
  // Opening the compact line presents the Overview sheet without duplicating an approval thread in
  // the Working section under the All tab.
  await overviewBar.click()
  const overviewSheet = page.getByRole('dialog', { name: 'Overview', exact: true })
  const pinnedApprove = overviewSheet.getByRole('button', { name: 'Approve', exact: true })
  const sheetTitle = (title) => overviewSheet.getByText(title, { exact: true })
  await pinnedApprove.waitFor()
  assert.equal(await sheetTitle('Thread A').count(), 1)
  await page.evaluate(() =>
    window.updateOwner((snapshot) => ({
      ...snapshot,
      workspace: {
        ...snapshot.workspace,
        tasks: snapshot.workspace.tasks.map((task) =>
          task.id === 'other-thread' ? { ...task, status: 'running' } : task,
        ),
      },
    })),
  )
  await sheetTitle('Other thread').waitFor()
  assert.equal(await sheetTitle('Thread A').count(), 1)
  // Switching to the Working tab inside the sheet lists every active thread, including Thread A.
  await overviewSheet.getByRole('tab', { name: /working$/ }).click()
  await pinnedApprove.waitFor({ state: 'detached' })
  assert.equal(await sheetTitle('Thread A').count(), 1)
  assert.equal(await sheetTitle('Other thread').count(), 1)
  await overviewSheet.getByRole('tab', { name: 'All', exact: true }).click()
  await pinnedApprove.waitFor()
  await overviewSheet.getByRole('button', { name: 'Close sheet', exact: true }).click()
  await overviewSheet.waitFor({ state: 'detached' })

  // With a Bot, the strip offers New Bot and the header menu does not.
  await page.evaluate(() =>
    window.updateOwner((snapshot) => ({
      ...snapshot,
      workspace: {
        ...snapshot.workspace,
        tasks: [
          ...snapshot.workspace.tasks,
          {
            ...snapshot.workspace.tasks[1],
            id: 'helper',
            title: 'Helper bot',
            status: 'done',
            bot: { role: 'Helper', state: 'active' },
          },
        ],
      },
    })),
  )
  await page.waitForFunction(
    () => document.querySelector('[data-testid="Bot strip"]')?.dataset.create === 'true',
  )
  assert.equal(await botStrip.getAttribute('data-bots'), '1')
  assert.equal(await headerActions.filter({ hasText: 'New Bot' }).count(), 0)
  assert.equal(await page.getByTestId('Workspace thread Helper bot').count(), 0)
  // A search that matches only a Bot still says that no row matches.
  await page.getByLabel('Search workspace').fill('Helper bot')
  await page.getByText('No matching items', { exact: true }).waitFor()
  assert.equal(await botStrip.getAttribute('data-bots'), '1')
  assert.equal(await filtersButton.getAttribute('aria-pressed'), 'false')
  await page.getByLabel('Search workspace').fill('')
  await page.getByTestId('Workspace thread Thread A').waitFor()
  // Bots alone are not an empty list.
  await page.evaluate(() => {
    window.preferences.browserWorkspaceEnabled = false
  })
  await page.evaluate(() =>
    window.updateOwner((snapshot) => ({
      ...snapshot,
      workspace: {
        ...snapshot.workspace,
        tasks: snapshot.workspace.tasks.filter((task) => task.bot),
      },
      terminals: [],
      approvals: [],
    })),
  )
  await page.getByTestId('Workspace thread Thread A').waitFor({ state: 'detached' })
  assert.deepEqual(await rowIds(), [])
  assert.equal(await botStrip.getAttribute('data-bots'), '1')
  assert.equal(await page.getByText('No matching items', { exact: true }).count(), 0)
  assert.equal(await page.getByText('Workspace starter', { exact: true }).count(), 0)
  await page.evaluate(() => {
    window.preferences.browserWorkspaceEnabled = true
    window.runtime.overviews = window.projectOverviews
    window.publish()
  })
  await page.getByTestId('Workspace browser Page A').waitFor()
  await page.getByRole('button', { name: 'Pinned, 3 items', exact: true }).waitFor()
  assert.equal(await headerActions.filter({ hasText: 'New Bot' }).count(), 1)

  await type('Terminals').click()
  assert.equal(await type('Terminals').getAttribute('aria-selected'), 'true')
  assert.equal(await type('All').getAttribute('aria-selected'), 'false')
  assert.equal(await page.getByTestId('Workspace thread Thread A').count(), 0)
  assert.equal(await page.getByTestId('Workspace browser Page A').count(), 0)
  await page.getByTestId('Workspace terminal Shell A').waitFor()
  // One type needs no badge, and a type or a search does not light the filters.
  assert.equal(await page.getByTestId('Workspace type badge terminal').count(), 0)
  assert.equal(await filtersButton.getAttribute('aria-pressed'), 'false')
  await type('Pages').click()
  await page.getByTestId('Workspace browser Page A').waitFor()
  assert.equal(await page.getByTestId('Workspace terminal Shell A').count(), 0)
  assert.equal(await page.getByTestId('Workspace type badge browser').count(), 0)
  await type('Terminals').click()
  await page.getByLabel('Search workspace').fill('Shell')
  await page.evaluate(() => window.mountOverview(false))
  await page.locator('h1').waitFor({ state: 'detached' })
  await page.evaluate(() => window.mountOverview(true))
  await page.getByTestId('Workspace terminal Shell A').waitFor()
  assert.equal(await page.getByLabel('Search workspace').inputValue(), 'Shell')
  assert.equal(await page.getByTestId('Workspace thread Thread A').count(), 0)

  await page.getByRole('button', { name: 'Actions for Shell A', exact: true }).click()
  await page.getByRole('button', { name: 'Unpin', exact: true }).click()
  await page.waitForFunction(() => window.updates.some((update) => update.input.pinned === false))
  await page.getByRole('button', { name: 'Settle swipe', exact: true }).click()
  await page.waitForFunction(() => window.updates.some((update) => update.input.settled === true))
  assert.equal(
    await page.evaluate(() =>
      window.updates.every((update) => update.owner === window.runtime.profiles[0].id),
    ),
    true,
  )
  await page.getByRole('button', { name: 'Restore swipe', exact: true }).click()
  await page.waitForFunction(() => window.updates.some((update) => update.input.settled === false))

  await page.getByLabel('Search workspace').fill('Nothing matches')
  await page.getByText('No matching items', { exact: true }).waitFor()
  assert.equal(await page.getByText('Workspace starter', { exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click()
  await page.getByTestId('Workspace browser Page A').waitFor()
  await page.getByRole('button', { name: 'Workspace filters', exact: true }).click()
  await page.getByLabel('Computer', { exact: true }).selectOption('device')
  await page.getByRole('button', { name: 'Close sheet', exact: true }).click()
  assert.equal(await filtersButton.getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByTestId('Workspace terminal Shell A').count(), 0)
  await page.getByTestId('Workspace browser Page A').click({ button: 'right' })
  await page.getByRole('button', { name: 'Settle', exact: true }).click()
  await page.waitForFunction(
    () => !!window.pages.find((page) => page.title === 'Page A')?.settledAt,
  )
  await page.getByRole('button', { name: 'Workspace filters', exact: true }).click()
  await page.getByLabel('Computer', { exact: true }).selectOption('all')
  await page.getByRole('button', { name: 'Close sheet', exact: true }).click()
  await page.evaluate(() => {
    const owner = window.runtime.overviews[0]
    const parent = { ...owner.snapshot.workspace.tasks[0], pinned: false }
    const child = {
      ...parent,
      id: 'worker',
      title: 'Delegated worker',
      delegation: { parentTaskId: parent.id, parentRunId: 'run', key: 'worker' },
    }
    const nested = {
      ...parent,
      id: 'nested',
      title: 'Nested worker',
      delegation: { parentTaskId: child.id, parentRunId: 'run', key: 'nested' },
    }
    const remote = {
      ...parent,
      id: 'remote-worker',
      title: 'Remote worker',
      spawnParent: { runtimeId: 'mac-identity', threadId: parent.id },
    }
    const remoteProfile = { ...owner.profile, id: 'remote-profile', name: 'Remote' }
    window.runtime.profiles = [owner.profile, remoteProfile]
    window.runtime.overviews = [
      {
        ...owner,
        snapshot: {
          ...owner.snapshot,
          runtimeId: 'mac-identity',
          workspace: { ...owner.snapshot.workspace, tasks: [parent, child, nested] },
          questions: [
            { taskId: 'nested', prompt: { title: '', questions: [{ question: 'Which one?' }] } },
          ],
        },
      },
      {
        ...owner,
        profile: remoteProfile,
        snapshot: {
          ...owner.snapshot,
          runtimeId: 'remote-identity',
          workspace: { ...owner.snapshot.workspace, tasks: [remote] },
          terminals: [],
        },
      },
    ]
    window.publish()
  })
  const parentRow = page.getByTestId('Workspace thread Thread A')
  await parentRow.waitFor()
  await page.getByRole('button', { name: 'Needs you, 1 items', exact: true }).waitFor()
  assert.equal(await parentRow.getAttribute('data-children'), 'Remote worker,Delegated worker')
  for (const title of ['Delegated worker', 'Nested worker', 'Remote worker'])
    assert.equal(
      await page.getByTestId('Workspace thread ' + title).count(),
      0,
      'Child stays under its parent',
    )

  // Four buckets in a fixed order. Each one lists its sections in order.
  await page.evaluate(() => {
    window.subagentOverviews = window.runtime.overviews
    const [owner, remote] = window.runtime.overviews
    const [parent] = owner.snapshot.workspace.tasks
    const thread = (id, title, changes) => ({ ...parent, id, title, ...changes })
    window.runtime.overviews = [
      {
        ...owner,
        snapshot: {
          ...owner.snapshot,
          workspace: {
            ...owner.snapshot.workspace,
            tasks: [
              ...owner.snapshot.workspace.tasks,
              thread('waiting', 'Waiting thread', { waitingForFeedback: true }),
              thread('working', 'Working thread', { status: 'running' }),
              thread('snoozed', 'Snoozed thread', { snoozedUntil: '2999-01-01T00:00:00.000Z' }),
            ],
          },
          terminals: [
            ...owner.snapshot.terminals,
            {
              id: 'pinned-shell',
              taskId: 'studio:terminals',
              title: 'Pinned shell',
              exited: false,
              pinned: true,
            },
          ],
          approvals: [
            { id: 'approval-1', taskId: 'same', title: 'Run command', detail: 'pnpm test' },
          ],
        },
      },
      remote,
    ]
    window.publish()
  })
  const buckets = () =>
    page
      .getByRole('button', { name: /, \d+ items$/ })
      .evaluateAll((items) => items.map((item) => item.ariaLabel))
  await page.getByTestId('Workspace terminal Pinned shell').waitFor()
  assert.deepEqual(await buckets(), [
    'Pinned, 1 items',
    'Needs you, 2 items',
    'Threads, 1 items',
    'Terminals, 1 items',
    'Snoozed & Settled, 2 items',
  ])
  assert.deepEqual(await rowIds(), [
    'Workspace terminal Pinned shell',
    'Workspace thread Thread A',
    'Workspace thread Waiting thread',
    'Workspace thread Working thread',
    'Workspace terminal Shell A',
    'Workspace thread Snoozed thread',
    'Workspace browser Page A',
  ])
  // The last bucket collapses under the saved Settled key, so the default list hides it.
  const later = page.getByRole('button', { name: 'Snoozed & Settled, 2 items', exact: true })
  await later.click()
  assert.deepEqual(await page.evaluate(() => window.preferences.collapsedThreadSections), [
    'settled',
  ])
  assert.equal(await later.getAttribute('aria-expanded'), 'false')
  assert.deepEqual((await rowIds()).slice(-2), [
    'Workspace thread Working thread',
    'Workspace terminal Shell A',
  ])
  await later.click()
  await page.getByTestId('Workspace browser Page A').waitFor()
  await page.evaluate(() => {
    window.preferences.collapsedThreadSections = ['snoozed', 'settled']
    window.publish()
  })
  assert.equal(await page.getByTestId('Workspace thread Snoozed thread').count(), 0)
  assert.equal(await page.getByTestId('Workspace browser Page A').count(), 0)
  await page.evaluate(() => {
    window.preferences.collapsedThreadSections = []
    window.publish()
  })
  await page.getByTestId('Workspace browser Page A').waitFor()

  // Compact single-line overview opens a sheet to filter the list or manage waiting/working items.
  await overviewBar.waitFor()
  assert.equal(await workHome.getByRole('button', { name: 'Approve', exact: true }).count(), 0)
  assert.equal(await workHome.getByTestId('Workspace type').count(), 1)
  await overviewBar.click()
  await overviewSheet.waitFor()
  await overviewSheet.getByRole('button', { name: 'Filter threads', exact: true }).first().click()
  await overviewSheet.waitFor({ state: 'detached' })
  assert.equal(await overviewBar.getAttribute('aria-pressed'), 'true')
  assert.equal(await type('All').getAttribute('aria-selected'), 'false')
  assert.deepEqual(await rowIds(), ['Workspace thread Thread A', 'Workspace thread Waiting thread'])
  // Searching lists every match again and hides the live overview until the search is cleared.
  await page.getByLabel('Search workspace').fill('Shell')
  await overviewBar.waitFor({ state: 'detached' })
  assert.deepEqual(await rowIds(), [
    'Workspace terminal Pinned shell',
    'Workspace terminal Shell A',
  ])
  assert.equal(await workHome.getByTestId('Workspace type').count(), 1)
  await page.getByLabel('Search workspace').fill('')
  await overviewBar.waitFor()
  assert.equal(await overviewBar.getAttribute('aria-pressed'), 'false')
  assert.equal(await type('All').getAttribute('aria-selected'), 'true')
  // Pages and Terminals have no thread work, so only the types stay in the row.
  await overviewBar.click()
  await overviewSheet.getByRole('button', { name: 'Filter threads', exact: true }).first().click()
  for (const name of ['Terminals', 'Pages']) {
    await type(name).click()
    assert.equal(await type(name).getAttribute('aria-selected'), 'true')
    assert.equal(await overviewBar.count(), 0)
  }
  assert.deepEqual(await rowIds(), ['Workspace browser Page A'])
  await type('Threads').click()
  await overviewBar.waitFor()
  assert.equal(await overviewBar.getAttribute('aria-pressed'), 'false')
  assert.equal(
    await page.getByTestId('Workspace thread Thread A').getAttribute('data-type-indicator'),
    'false',
  )
  assert.equal(await page.getByTestId('Workspace terminal Shell A').count(), 0)
  await type('All').click()
  await page.getByTestId('Workspace terminal Shell A').waitFor()
  // One tap inside the Overview sheet answers approvals, settles/snoozes waiting threads, and opens Inbox.
  await overviewBar.click()
  await overviewSheet.getByRole('button', { name: 'Approve', exact: true }).click()
  await page.waitForFunction(() =>
    window.updates.some((update) => update.path === '/api/approvals'),
  )
  assert.deepEqual(
    await page.evaluate(() => window.updates.find((update) => update.path === '/api/approvals')),
    {
      owner: await page.evaluate(() => window.runtime.profiles[0].id),
      path: '/api/approvals',
      input: { id: 'approval-1', allow: true, decision: 'approve' },
    },
  )
  await overviewSheet.getByRole('button', { name: 'Settle', exact: true }).click()
  await page.waitForFunction(() =>
    window.updates.some(
      (update) =>
        update.path === '/api/workspace' && update.input.changes?.archived?.after === true,
    ),
  )
  await overviewSheet.getByRole('button', { name: 'Snooze', exact: true }).click()
  await page.waitForFunction(() =>
    window.updates.some(
      (update) =>
        update.path === '/api/workspace' &&
        typeof update.input.changes?.snoozedUntil?.after === 'string',
    ),
  )
  await overviewSheet.getByRole('button', { name: 'Inbox', exact: true }).click()
  await overviewSheet.waitFor({ state: 'detached' })
  await page.getByRole('dialog', { name: 'Inbox' }).waitFor()
  await page.getByRole('button', { name: 'Close inbox', exact: true }).click()
  await page.evaluate(() => {
    window.runtime.overviews = window.subagentOverviews
    window.publish()
  })
  await page.getByRole('button', { name: 'Needs you, 1 items', exact: true }).waitFor()
  await page.getByLabel('Search workspace').fill('Nested worker')
  await parentRow.waitFor()
  await page.getByLabel('Search workspace').fill('')
  await page.getByRole('button', { name: 'Workspace filters', exact: true }).click()
  await page.getByLabel('Computer', { exact: true }).selectOption('remote-profile')
  await page.getByRole('button', { name: 'Close sheet', exact: true }).click()
  await parentRow.waitFor()
  assert.equal(
    await page.getByTestId('Workspace thread Remote worker').count(),
    0,
    'Computer filters keep subagents under the parent',
  )
  assert.equal(await parentRow.getAttribute('data-children'), 'Remote worker,Delegated worker')
  await page.evaluate(() => {
    window.runtime.overviews = window.runtime.overviews.map((owner) => ({
      ...owner,
      snapshot: {
        ...owner.snapshot,
        workspace: {
          ...owner.snapshot.workspace,
          tasks: owner.snapshot.workspace.tasks.map((task) =>
            task.title === 'Thread A' ? { ...task, archivedAt: '2026-11-09T09:00:00Z' } : task,
          ),
        },
      },
    }))
    window.publish()
  })
  await parentRow.waitFor()
  assert.equal(await parentRow.getAttribute('data-children'), 'Remote worker,Delegated worker')
  assert.equal(await page.getByTestId('Workspace thread Remote worker').count(), 0)

  // Verify Unified custom sections, Directors separation, and Keep pinned items on top on mobile.
  await page.getByRole('button', { name: 'Workspace filters', exact: true }).click()
  await page.getByRole('button', { name: 'Reset filters', exact: true }).click()
  await page.getByRole('button', { name: 'Close sheet', exact: true }).click()
  await page.evaluate(() => {
    const [owner] = window.runtime.overviews
    const baseTask = {
      id: 'base',
      title: 'Regular thread',
      repositoryId: 'repo',
      agentId: '',
      status: 'done',
      createdAt: '2026-11-04T00:00:00Z',
      messages: [],
      files: [],
      draft: '',
      example: false,
      pinned: false,
    }
    window.runtime.overviews = [
      {
        ...owner,
        snapshot: {
          ...owner.snapshot,
          approvals: [],
          questions: [],
          workspace: {
            ...owner.snapshot.workspace,
            tasks: [
              {
                ...baseTask,
                id: 'mobile-director',
                title: 'Release Director',
                captain: { enabled: true, revision: '1', updatedAt: '2026-11-04T00:00:00Z' },
              },
              { ...baseTask, id: 'mobile-thread', title: 'Normal thread' },
              { ...baseTask, id: 'mobile-pinned-thread', title: 'Pinned thread', pinned: true },
            ],
          },
          terminals: [
            {
              id: 'mobile-shell',
              taskId: 'studio:terminals',
              title: 'Dev shell',
              exited: false,
              repositoryId: 'repo',
              directory: '/project',
            },
          ],
        },
      },
    ]
    window.preferences.browserWorkspaceEnabled = true
    window.preferences.terminalWorkspaceEnabled = true
    window.preferences.collapsedThreadSections = []
    window.preferences.unifiedWorkspaceSections = undefined
    window.setPages([
      {
        id: 'mobile-pinned-page',
        kind: 'local',
        profileId: 'device',
        url: 'http://docs.lan',
        title: 'Pinned Docs',
        visitedAt: Date.now(),
        pinned: true,
      },
      {
        id: 'mobile-open-page',
        kind: 'local',
        profileId: 'device',
        url: 'http://app.lan',
        title: 'Open App',
        visitedAt: Date.now() - 1000,
        pinned: false,
      },
    ])
    window.publish()
  })
  await page.getByRole('button', { name: 'Directors, 1 items', exact: true }).waitFor()
  assert.deepEqual(await buckets(), [
    'Pinned, 2 items',
    'Directors, 1 items',
    'Threads, 1 items',
    'Browser, 1 items',
    'Terminals, 1 items',
  ])

  await page.getByRole('button', { name: 'Customize sections', exact: true }).click()
  const sectionsSheet = page.getByRole('dialog', {
    name: 'Customize workspace sections',
    exact: true,
  })
  await sectionsSheet.waitFor()
  // Turn off Keep pinned items on top so pinned items move into their own sections.
  await sectionsSheet
    .getByRole('checkbox', { name: 'Keep pinned items on top', exact: true })
    .uncheck()
  await sectionsSheet.getByRole('button', { name: 'Close sheet', exact: true }).click()
  assert.deepEqual(await buckets(), [
    'Directors, 1 items',
    'Threads, 2 items',
    'Browser, 2 items',
    'Terminals, 1 items',
  ])
  await page.getByTestId('Pinned pages strip').waitFor()
  assert.deepEqual((await rowIds()).slice(0, 4), [
    'Workspace thread Release Director',
    'Workspace thread Pinned thread',
    'Workspace thread Normal thread',
    'Workspace browser Pinned Docs',
  ])

  // Re-enable Keep pinned items on top and add a custom Dev tools section combining Browser + Terminals.
  await page.getByRole('button', { name: 'Customize sections', exact: true }).click()
  await sectionsSheet
    .getByRole('checkbox', { name: 'Keep pinned items on top', exact: true })
    .check()
  await sectionsSheet.getByRole('button', { name: 'Add custom section', exact: true }).click()
  await sectionsSheet.getByLabel('New section name', { exact: true }).fill('Dev tools')
  await sectionsSheet
    .getByRole('button', { name: 'New section name: Threads', exact: true })
    .click()
  await sectionsSheet
    .getByRole('button', { name: 'New section name: Browser', exact: true })
    .click()
  await sectionsSheet
    .getByRole('button', { name: 'New section name: Terminals', exact: true })
    .click()
  await sectionsSheet.getByRole('button', { name: 'Add section', exact: true }).click()
  await sectionsSheet.getByRole('button', { name: 'Move Dev tools up', exact: true }).click()
  await sectionsSheet.getByRole('button', { name: 'Move Dev tools up', exact: true }).click()
  await sectionsSheet.getByRole('button', { name: 'Close sheet', exact: true }).click()
  assert.deepEqual(await buckets(), [
    'Pinned, 2 items',
    'Directors, 1 items',
    'Threads, 1 items',
    'Dev tools, 2 items',
  ])

  // Switch to By status preset and then Reset to defaults.
  await page.getByRole('button', { name: 'Customize sections', exact: true }).click()
  await sectionsSheet.getByRole('button', { name: 'By status', exact: true }).click()
  await sectionsSheet.getByRole('button', { name: 'Close sheet', exact: true }).click()
  assert.deepEqual(await buckets(), ['Pinned, 2 items', 'Open, 4 items'])
  await page.getByRole('button', { name: 'Customize sections', exact: true }).click()
  await sectionsSheet.getByRole('button', { name: 'Reset to defaults', exact: true }).click()
  await sectionsSheet.getByRole('button', { name: 'Close sheet', exact: true }).click()
  assert.deepEqual(await buckets(), [
    'Pinned, 2 items',
    'Directors, 1 items',
    'Threads, 1 items',
    'Browser, 1 items',
    'Terminals, 1 items',
  ])

  assert.deepEqual(errors, [])
  assert.deepEqual(await page.evaluate(() => window.alerts), [])
  console.log(
    'Mobile mixed overview: two pill rows, four buckets, live work cards without a repeated banner, pinned page rows, type badges, search-field filters, project scope with reset, Bot strip and header New Bot, thread rows, Studio ID copying, retained filters, computer scope, lifecycle actions and a clean Terminals tab passed.',
  )
} finally {
  await browser.close()
}
