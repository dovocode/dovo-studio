import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const state = `import {useState,useRef} from 'react';export function useApplicationState(initial){const [value,set]=useState(initial);const ref=useRef(value);ref.current=value;return [value,set,ref]}`
const controls = `
import {useImperativeHandle,useLayoutEffect} from 'react';
export const EmptyState=({title,description,action})=><div>{title}{description}{action}</div>;export const SidebarHeader=()=>null;export const HeaderContent=({children})=>children;
export const Conversation=({children,...props})=><div role="log" {...props}>{children}</div>;export const ConversationContent=({children,...props})=><div {...props}>{children}</div>;export const ConversationScrollButton=()=>null;
export const Message=({children,from})=><div data-native-role={from}>{children}</div>;export const MessageContent=({children})=><div>{children}</div>;
export const Button=({children,onClick,disabled,...props})=><button disabled={disabled} onClick={onClick} {...props}>{children}</button>;
export const Toggle=({label,checked,onChange})=><button role="switch" aria-label={label} aria-checked={checked} onClick={()=>onChange(!checked)}/>;
export const Switch=({accessibilityLabel,value,onValueChange})=><Toggle label={accessibilityLabel} checked={value} onChange={onValueChange}/>;
export const Input=props=><input {...props}/>;export const TextInput=({value,onChangeText,placeholder,...props})=><input value={value} placeholder={placeholder} onChange={e=>onChangeText?.(e.target.value)} {...props}/>;
export const triggerNotificationHaptic=()=>{};export const speakText=()=>{};export const stopSpeaking=()=>{};
export const Field=({label,value,editable,onChangeText})=><label>{label}<input aria-label={label} value={value} disabled={editable===false} onChange={event=>onChangeText(event.target.value)}/></label>;
export const ChoicePicker=({children,value,onValueChange,...props})=><select value={value} onChange={e=>onValueChange(e.target.value)} {...props}>{children}</select>;
export const cn=(...values)=>values.filter(Boolean).join(' ');
export {pullRequestIconTone,PullRequestIcon} from '${root}/packages/studio-ui/src/pull-request-icon.tsx';export const AgentAvatar=()=>null;export const ProjectIcon=()=>null;export const useModelLabel=()=>'';
export const MessageResponse=({children})=><div>{children}</div>;
export const Tooltip=({children})=><>{children}</>;export const TooltipTrigger=Tooltip;export const TooltipContent=()=>null;
export const SettingsPage=({title,description,children})=><section><h1>{title}</h1><p>{description}</p>{children}</section>;
export const PageHeader=({title})=><h1>{title}</h1>;
export const BotAvatar=()=>null;export const ContextMenu={Root:Tooltip,Trigger:Tooltip,Content:Tooltip,Label:({children})=><span>{children}</span>,Item:Tooltip,Sub:Tooltip,SubTrigger:Tooltip,Portal:Tooltip,SubContent:Tooltip};export const DropdownMenu=ContextMenu;
export const Text=({children,accessibilityLabel})=><span aria-label={accessibilityLabel}>{children}</span>;
export const Platform={OS:'ios'};export const AppState={currentState:'active',addEventListener:()=>({remove:()=>{}})};
export const CodeWell=({children})=><div>{children}</div>;export const CodeText=({children})=><code>{children}</code>;
export const Keyboard={dismiss:()=>{}};export const Linking={openURL:async()=>{}};
export const View=({children,accessibilityLabel,ref,onLayout})=>{useImperativeHandle(ref,()=>({measureLayout:(_parent,done)=>done(0,0,20,20),scrollTo:()=>{},scrollToEnd:()=>{}}));useLayoutEffect(()=>{onLayout?.({nativeEvent:{layout:{height:44}}})},[onLayout]);return <div aria-label={accessibilityLabel}>{children}</div>};
export const ScrollView=View;export const AppScrollView=ScrollView;export const Surface=View;export const StyleSheet={create:s=>s,flatten:s=>Array.isArray(s)?Object.assign({},...s.flat(Infinity)):s??{},hairlineWidth:1};export const PanResponder={create:()=>({panHandlers:{}})};export const HORIZONTAL_SCROLL_BASE_STYLE={};export const Image=()=>null;export const useWindowDimensions=()=>({width:390,height:844,fontScale:1,scale:3});
export const Pressable=({children,onPress,onLongPress,disabled,accessibilityLabel,accessibilityState,testID})=><button data-testid={testID} aria-label={accessibilityLabel} aria-expanded={accessibilityState?.expanded} disabled={disabled} onClick={onPress} onContextMenu={e=>{e.preventDefault();onLongPress?.()}}>{typeof children==='function'?children({pressed:false}):children}</button>;
export const FlatList=({data,renderItem,ListHeaderComponent,ListEmptyComponent,ListFooterComponent})=><div>{ListHeaderComponent}{data.length?data.map((item,i)=><div key={i}>{renderItem({item})}</div>):ListEmptyComponent}{ListFooterComponent}</div>;export const AppFlatList=FlatList;export const SectionList=({sections=[],renderItem,renderSectionHeader,ListHeaderComponent,ListEmptyComponent,ListFooterComponent})=><div>{ListHeaderComponent}{sections.length?sections.map((section,si)=><div key={si}>{renderSectionHeader?.({section})}{(section.data??[]).map((item,i)=><div key={i}>{renderItem({item,index:i,section})}</div>)}</div>):ListEmptyComponent}{ListFooterComponent}</div>;export const AppSectionList=SectionList;
export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;
export const SectionFilterEditor=()=>null;
export const Pill=({label,onPress,testID})=><button data-testid={testID} onClick={onPress}>{label}</button>;
export const SearchField=({label,value,onChangeText,trailingAction})=><><input aria-label={label} value={value} onChange={e=>onChangeText(e.target.value)}/>{trailingAction&&<button aria-label={trailingAction.label} aria-pressed={!!trailingAction.selected} onClick={trailingAction.onPress}>{trailingAction.label}</button>}</>;
export const SettingsAction=Action;export const SettingsSearchField=SearchField;export const SettingsChoice=({label,value,items,onChange})=><label>{label}<select aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>{items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>;export const Choice=SettingsChoice;
export const HeaderBackButton=({label='Back',onPress})=><button aria-label={label} onClick={onPress}>{label}</button>;
export const ScreenHeader=({title,leading,titleContent,buttons=[]})=><header>{leading}<h1>{title}</h1>{titleContent}{buttons.map(button=><button key={button.label} disabled={button.disabled} onClick={button.onPress}>{button.label}</button>)}</header>;
export const headerSearchWidth=(width)=>width;export const Icon=()=>null;export const RuntimeIcon=()=>null;export const IconButton=({label,onPress})=><button onClick={onPress}>{label}</button>;
export function Sheet({title,children,onClose,ref}){useImperativeHandle(ref,()=>({dismiss:after=>{onClose?.();after?.()}}));return <div role="dialog" aria-label={title}>{children}</div>};export const colors={};export const styles={};export const useTheme=()=>({styles,colors,mode:'dark'});export const Alert={alert:(title,description,actions)=>{if(actions?.some(a=>a.text==='Stop all subagents')&&(window.confirmationResponse?.({title,description})??true)) actions.find(a=>a.text==='Stop all subagents').onPress()}};export const AccessibilityInfo={announceForAccessibility:()=>{}};
`
const fixture = `
const base={repositoryId:'repo',agentId:'',status:'running',createdAt:'2026-10-03T12:00:00Z',draft:'',files:[],messages:[],example:false};
const record=(id,name,status='working',source='dovo')=>({id,taskId:source==='dovo'?id:undefined,source:source==='dovo'?'dovo':undefined,name,provider:'codex',status,activity:status==='working'?'Inspecting tests':'Saved result',startedAt:'2026-10-03T12:00:00Z',updatedAt:'2026-10-03T12:01:00Z'});
const parent={...base,id:'parent',title:'Main thread',subagents:[record('child','Live child'),record('done','Ended child','completed'),{...record('native','Native worker','working','native'),provider:'claude'}]};
parent.threadWatches=[{runtimeId:'studio',threadId:'remote-child',computerName:'Mac Studio',relation:'spawned',delegated:true,status:'watching',offline:false,snapshot:{title:'Configure Play testing',requestedModel:'configured-remote-model',executedModel:'executed-remote-model',phase:'running',revision:'one',attention:[],watches:{pipelines:1,pullRequests:1,failures:0}}}];parent.threadWatches.push({runtimeId:'mac',threadId:'dory',computerName:'Mac Studio',relation:'linked',status:'watching',offline:false,snapshot:{title:'Dory',phase:'completed',revision:'one',attention:[],watches:{pipelines:0,pullRequests:0,failures:0}}});parent.watchCounts={pipelines:1,pullRequests:1,failures:2};
const child={...base,id:'child',title:'Independent child title',delegation:{parentTaskId:'parent',parentRunId:'run',key:'child'},subagents:[record('nested','Nested child'),record('nested-native','Nested native','working','native')]};
const nested={...base,activeRunId:'nested-run',id:'nested',title:'Independent nested title',delegation:{parentTaskId:'child',parentRunId:'child-run',key:'nested'}};
const done={...base,id:'done',title:'Independent ended title',status:'done',delegation:{parentTaskId:'parent',parentRunId:'run',key:'done'}};
const second={...base,id:'second',title:'Another main thread'};
window.workspace={repositories:[{id:'repo',name:'Project',path:'/project',branch:'main'}],tasks:[parent,child,nested,done,second],agents:[]};
const snapshot={workspace:window.workspace,questions:[],approvals:[],terminals:[],runs:[],devices:[],pendingDevices:[],revision:1};
const profile={id:'linux',name:'Linux',connection:{address:'http://linux.local:51464',token:'test-token'}};
window.source={runtimeId:'linux',address:profile.connection.address,name:'Linux',workspace:window.workspace,snapshot,online:true};
window.overview={profile,snapshot,connected:true,lastSeen:null,error:null,pulls:null,pullError:null};
window.opened=[];window.routes=[];window.switches=[];window.orders=[];window.requests=[];
window.request=async(path,input)=>{window.requests.push({path,input});if(path==='/api/tasks/acknowledge-subagent-failure'){window.publishTasks(window.workspace.tasks.map(task=>task.id===input.id?{...task,acknowledgedSubagentFailures:[...(task.acknowledgedSubagentFailures??[]),input.key]}:task));window.renderAgents();return {ok:true}};if(path==='/api/tasks/native-thread'){if(window.nativeReadError){window.nativeReadError=false;throw new Error('Native thread unavailable')}return input.before?{entries:[{id:'older',role:'user',text:'Earlier native prompt'}]}:{before:'prompt',entries:[{id:'prompt',role:'user',text:'Native prompt'},{id:'tool',role:'tool',label:'Read',text:'Native tool output'},{id:'reply',role:'assistant',text:'Native final answer'}]}};return {ok:true}};
window.host={openThread:target=>window.routes.push(target),navigate:target=>window.routes.push(target)};
window.store={request:window.request,call:window.request,callEffect:(path,input)=>Effect.promise(()=>window.request(path,input)),workspace:window.workspace,snapshot,connected:true,activeRuntimeId:'mac',activeId:'mac',runtimeRegistry:{profiles:[profile]},profiles:[profile],overviews:[window.overview],runtimes:[window.overview],profile,ready:true,refreshAll:async()=>{},refreshRuntimes:async()=>{},selectRuntimeEffect:id=>Effect.sync(()=>window.switches.push(id))};
window.publishTasks=tasks=>{window.workspace={...window.workspace,tasks};const next={...window.store.snapshot,workspace:window.workspace};window.source={...window.source,workspace:window.workspace,snapshot:next};window.overview={...window.overview,snapshot:next};window.store={...window.store,workspace:window.workspace,snapshot:next,overviews:[window.overview],runtimes:[window.overview]};};
window.preferences={threadDensity:'comfortable',taskSort:'newest',taskGrouping:'none',hideFinishedSubagents:true,collapsedThreadSections:[]};
window.preferenceListeners=new Set();window.subscribePreferences=listener=>{window.preferenceListeners.add(listener);return ()=>window.preferenceListeners.delete(listener)};
window.updatePreferences=changes=>{const next={...window.preferences,...changes};if(changes.threadSectionOrder&&!changes.threadOverviewSections)next.threadOverviewSections=undefined;window.preferences=next;window.preferenceListeners.forEach(listener=>listener())};
`

async function bundle(contents) {
  const mocks = {
    './bot-create-dialog': 'export const BotCreateDialog=()=>null;',
    './race/model-race-dialog': 'export const ModelRaceDialog=()=>null;',
    '../bots/bot-create': 'export const CreateBot=()=>null;',
    '@dovo/studio-ui/workspace-row-layout': 'export const WorkspaceRowLayoutSettings=()=>null;',
    '../workspace/row-layout-settings': 'export const WorkspaceRowLayoutSheet=()=>null;',
    './section-order-dialog': 'export const SectionOrderDialog=()=>null;',
    '@dovo/studio-core': `export * from '${root}/packages/studio-core/src/needs-you.ts';export {applyQueueOrderOverlay} from '${root}/packages/studio-core/src/composer-queue.ts';export {ToastContext,useToast} from '${root}/packages/studio-core/src/toast.tsx';export {clientScopeKey} from '../client-runtime/src/effects/request-scope';export const createTask=()=>({});export const resolveTaskDefaults=()=>({});export const useConfirmation=()=>async options=>window.confirmationResponse?.(options)??true;export const reducedMotion=()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches;import {useSyncExternalStore} from 'react';export * from '@dovo/protocol';export const providers={codex:{short:'Codex',name:'Codex'}};export const useWorkspace=()=>window.store;export const useWorkspaceSelector=select=>select(window.store);export const sameWorkspaceFields=()=>false;export const useStudioHost=()=>window.host;export const useAppPreferences=()=>useSyncExternalStore(window.subscribePreferences,()=>window.preferences);export const updateAppPreferences=changes=>window.updatePreferences(changes);export const readAppPreferences=()=>window.preferences;export const useRuntimeSources=()=>[window.overview];export const formatDateTime=x=>String(x);`,
    '@dovo/studio-core/state': state,
    '@dovo/studio-ui':
      controls +
      `export const Dialog=({open,children})=>open?<div>{children}</div>:null;export const DialogContent=({children})=><div>{children}</div>;export const DialogHeader=DialogContent;export const DialogFooter=DialogContent;export const DialogTitle=({children})=><h2>{children}</h2>;export const DialogDescription=({children})=><p>{children}</p>;export * as Popover from '${root}/packages/studio-ui/src/components/ui/popover';export {Checkbox} from '${root}/packages/studio-ui/src/components/ui/checkbox.tsx';export {Menu,MenuTrigger,MenuContent,MenuItem,MenuSeparator,MenuLabel} from '${root}/packages/studio-ui/src/components/ui/menu.tsx';export const StudioToastProvider=({children})=>children;export const useSidebarKeyboard=()=>({searchRef:{current:null},onKeyDown:()=>{}});export {WorkspaceRowContent} from '${root}/packages/studio-ui/src/workspace-row-content.tsx';export const Textarea=props=><textarea {...props}/>;export const Select=({children})=><div>{children}</div>;export const SelectTrigger=Select;export const SelectContent=Select;export const SelectItem=({children})=><div>{children}</div>;export const SelectValue=()=>null;export const useHarnessAvailability=()=>({available:new Set(['harness:codex']),loaded:true,loading:false,error:'',claudeAutoLimits:new Map(),sandboxNotes:[],refresh:()=>{}});export const useHarnessCatalog=()=>({catalog:null,loading:false,error:'',refresh:()=>{}});`,
    '@dovo/extension-scm/project-transfer': 'export const ProjectTransferDialog=()=>null;',
    '@dovo/extension-scm/projects': 'export const ProjectsMenu=()=>null;',
    'react-native': controls,
    'react-native-gesture-handler': controls,
    'lucide-react-native': 'export * from "lucide-react";',
    expo: 'export const requireOptionalNativeModule=()=>null;export const requireNativeModule=()=>null;',
    'expo-secure-store':
      'export const WHEN_UNLOCKED_THIS_DEVICE_ONLY=2;export const getItemAsync=async()=>null;export const setItemAsync=async()=>{};export const deleteItemAsync=async()=>{};',
    'expo-router': 'export const router={push:target=>window.routes.push(target)};',
    './quick-open': 'export const openQuickOpen=()=>{};',
    './use-task-search': 'export const useTaskSearch=()=>({keys:new Set(),failures:[]});',
    '../detail/task-context-menu':
      'export const TaskContextMenu=({children,selectionMenu})=><div>{children}{selectionMenu}</div>;',
    '../detail/task-lifecycle-actions': 'export const TaskLifecycleActions=()=>null;',
    '../detail/copy-thread-studio-id': 'export const useCopyThreadStudioId=()=>undefined;',
    './task-swipe-actions':
      'export const TaskSwipeActions=({children})=><div data-swipe="true">{children}</div>;',
    './device-label': 'export const DeviceLabel=()=>null;',
    '../../ui/content/markdown': 'export const Markdown=({text})=><span>{text}</span>;',
    '../../agents/harness-icon': 'export const HarnessIcon=()=>null;',
    '../../agents/use-model-catalog':
      'export const useCachedModelCatalog=()=>({modelName:"",catalog:null});export const useModelCatalog=()=>({catalog:null,loading:false,error:""});',
    '../../runtime/state/app-active':
      'export const useForegroundInterval=()=>{};export const useAppActive=()=>true;export const useScreenActive=()=>true;',
    '../runtime/state/app-active':
      'export const useForegroundInterval=()=>{};export const useAppActive=()=>true;export const useScreenActive=()=>true;',
  }
  const output = await build({
    stdin: { contents, loader: 'tsx', resolveDir: root },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: root + '/packages/studio-ui/node_modules/react',
      'react-dom': root + '/packages/studio-ui/node_modules/react-dom',
      '@dovo/protocol/secure-input': root + '/packages/protocol/src/secure-input.ts',
      '@dovo/protocol': root + '/packages/protocol/src/index.ts',
    },
    nodePaths: [root + '/packages/studio-ui/node_modules'],
    plugins: [
      {
        name: 'boundary-mocks',
        setup(b) {
          b.onResolve({ filter: /.*/ }, ({ path, importer }) => {
            if (mocks[path]) return { path, namespace: 'mock' }
            if (/ui\/content\/pull-request-icon$/.test(path))
              return { path: root + '/apps/mobile/src/ui/content/pull-request-icon.tsx' }
            if (/content-column$|chrome-insets$|clear-scroll-edge$|status-bar-fade$/.test(path))
              return
            if (path === '../theme' && importer.endsWith('/ui/content/pull-request-icon.tsx'))
              return { path: 'controls', namespace: 'mock' }
            if (/runtime\/state\/application-state$/.test(path))
              return { path: 'state', namespace: 'mock' }
            if (/runtime\/connection\/(?:provider|context)$/.test(path))
              return { path: 'runtime', namespace: 'mock' }
            if (/shell\/navigation$/.test(path)) return { path: 'navigation', namespace: 'mock' }
            if (/runtime\/preferences\/app-preferences$/.test(path))
              return { path: 'preferences', namespace: 'mock' }
            if (/runtime\/state\/native-effect$/.test(path))
              return { path: 'workflow', namespace: 'mock' }
            if (/use-task-lifecycle$/.test(path)) return { path: 'lifecycle', namespace: 'mock' }
            if (/task-list-view$/.test(path)) return { path: 'list-state', namespace: 'mock' }
            if (/ui\/controls\/use-action$/.test(path)) return { path: 'action', namespace: 'mock' }
            if (/use-list-scroll$/.test(path)) return { path: 'scroll', namespace: 'mock' }
            if (
              /fleet-overview$|project-thread-filter$|lifecycle-actions$|activity-inbox-sheet$|mobile-work-home$|mobile-quick-unlock-sheet$/.test(
                path,
              )
            )
              return { path: 'empty', namespace: 'mock' }
            if (/settings-controls$/.test(path)) return { path: 'controls', namespace: 'mock' }
            if (/ui\//.test(path) && path.startsWith('.'))
              return { path: 'controls', namespace: 'mock' }
          })
          b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
            loader: 'tsx',
            resolveDir: root + '/packages/studio-ui',
            contents:
              mocks[path] ??
              {
                state,
                runtime:
                  'export const useRuntime=()=>window.store;export const useRuntimeSelector=(select)=>select(useRuntime());export const sameRuntimeFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));',
                navigation:
                  'export const useNavigation=()=>({focused:true,navigate:(view,entityId,runtimeId)=>window.routes.push({view,entityId,runtimeId})});',
                preferences:
                  'import {useSyncExternalStore} from "react";export const useCarMode=()=>false;export const useWorkspaceRowLayout=()=>undefined;export const useThreadSwipePrimary=()=>"archive";export const useThreadSwipeSecondary=()=>"pin";export const formatTime=(date,options)=>date.toLocaleString(undefined,options);export const useMobilePreferences=()=>useSyncExternalStore(window.subscribePreferences,()=>window.preferences);export const updateMobilePreferences=changes=>window.updatePreferences(changes);export const setMobileThreadSectionCollapsed=(section,value)=>{const collapsed=new Set(window.preferences.collapsedThreadSections);if(value)collapsed.add(section);else collapsed.delete(section);window.updatePreferences({collapsedThreadSections:[...collapsed]})};',
                workflow:
                  'import {Effect} from "effect";export const mobileWorkflow=Effect.gen;export const nativeEffect=fn=>Effect.tryPromise(fn);',
                lifecycle:
                  'export const useTaskLifecycle=()=>({unread:false,error:"",enabled:true,busy:false});export const chooseSnoozeDuration=()=>{};',
                'list-state':
                  'import {useState,useRef} from "react";export const useTaskListView=()=>{const [view,setView]=useState(window.listView??{search:"",source:"all",project:"",sort:"newest"});return {view,setView,scrollOffset:useRef(0),messageResultFocus:useRef("")}};',
                action:
                  'import {Effect} from "effect";export const useAction=()=>({busy:false,error:"",act:fn=>Effect.runPromise(fn())});',
                scroll: 'export const useListScroll=()=>({retainPosition:()=>{}});',
                empty:
                  'export const FleetOverview=()=>null;export const ProjectThreadFilter=()=>null;export const LifecycleActions=()=>null;export const MobileActivityInboxSheet=()=>null;export const MobileWorkHome=()=>null;export const MobileQuickUnlockSheet=()=>null;',
                controls,
              }[path],
          }))
        },
      },
    ],
  })
  return output.outputFiles[0].text
}

const browser = await chromium.launch()
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(8000)
    await page.setContent('<div id="app"></div>')
    const app = mobile
      ? `import TasksScreen from '${root}/apps/mobile/src/screens/tasks.tsx';import {TaskListUndoProvider} from '${root}/apps/mobile/src/tasks/list/task-list-undo.tsx';import {TaskAgents} from '${root}/apps/mobile/src/tasks/detail/task-agents.tsx';import {NativeAgentThread} from '${root}/apps/mobile/src/tasks/detail/native-agent-thread.tsx';window.renderList=archived=>render(<TaskListUndoProvider><TasksScreen key={window.listEpoch??0} archived={archived}/></TaskListUndoProvider>);`
      : `import {TaskList} from '${root}/packages/extension-tasks/src/list/task-list.tsx';import {TaskAgents} from '${root}/packages/extension-tasks/src/detail/task-agents.tsx';import {NativeAgentThread} from '${root}/packages/extension-tasks/src/detail/native-agent-thread.tsx';import Archived from '${root}/packages/extension-tasks/src/list/archived-view.tsx';window.renderList=archived=>render(archived?<Archived/>:<TaskList projectId={window.projectId??""} onProjectChange={()=>{}} selectedId={JSON.stringify(['linux','nested'])} onSelect={entry=>window.opened.push({id:entry.task.id,runtimeId:entry.source.runtimeId})} onCreate={()=>{}} onCreateNoProject={()=>{}} onDeselect={()=>{}} onOrderChange={entries=>window.orders.push(entries.map(e=>e.task.id))} sources={[window.source,...(window.extraSources??[])]} activeRuntimeId="mac" busy={false} error=""/>);`
    await page.addScriptTag({
      content: await bundle(
        `import {useState} from 'react';import {createRoot} from 'react-dom/client';import {Effect} from 'effect';${app}${fixture}const root=createRoot(document.getElementById('app'));const render=node=>root.render(node);function Agents(){const [thread,setThread]=useState();return <><div data-agent-sidebar hidden={!!thread}><TaskAgents task={window.workspace.tasks[0]} onOpenThread={setThread}/></div>{thread&&<NativeAgentThread taskId={thread.taskId} agent={thread.agent} onClose={()=>setThread(undefined)}/>}</>}window.renderAgents=()=>render(<Agents/>);window.renderList(false);`,
      ),
    })
    await page.getByText('Main thread', { exact: true }).waitFor()
    const initialActive = [
      'Independent child title',
      'Independent nested title',
      'Configure Play testing',
    ]
    const initialHidden = ['Dory', 'Independent ended title', 'Native worker', 'Nested native']
    const assertActiveOverview = async (
      expectedActive,
      expectedHidden,
      { scrollable = false } = {},
    ) => {
      assert.equal(await page.getByRole('button', { name: /^Subthreads for/ }).count(), 0)
      assert.equal(await page.getByRole('button', { name: /^Finished threads for/ }).count(), 0)
      assert.equal(
        await page.getByRole('button', { name: /^Open child thread/ }).count(),
        expectedActive.length,
      )
      for (const title of expectedActive) {
        assert.equal(
          await page
            .getByRole('button', { name: `Open child thread ${title}`, exact: true })
            .count(),
          1,
          `Expected active nested subagent "${title}" in overview`,
        )
      }
      for (const title of expectedHidden) {
        assert.equal(
          await page.getByText(title, { exact: true }).count(),
          0,
          `Expected inactive or linked subagent "${title}" to stay hidden in overview`,
        )
      }
      if (scrollable) {
        await page.getByText(`${expectedActive.length} active`, { exact: true }).waitFor()
        if (!mobile) {
          const list = page.locator('[data-active-subagents-list]').first()
          assert.equal(await list.getAttribute('data-scrollable'), 'true')
          const metrics = await list.evaluate((element) => ({
            overflowY: getComputedStyle(element).overflowY,
            maxHeight: getComputedStyle(element).maxHeight,
            scrollHeight: element.scrollHeight,
            clientHeight: element.clientHeight,
          }))
          assert.equal(metrics.overflowY, 'auto')
          assert.equal(metrics.maxHeight, '118px')
          assert.ok(
            metrics.scrollHeight > metrics.clientHeight,
            `Expected scrollable active subagent list (${metrics.scrollHeight} > ${metrics.clientHeight})`,
          )
        }
      } else {
        assert.equal(await page.getByText(/^\d+ active$/).count(), 0)
        if (!mobile) {
          assert.equal(
            await page.locator('[data-active-subagents-list][data-scrollable="true"]').count(),
            0,
          )
        }
      }
    }
    await assertActiveOverview(initialActive, initialHidden, { scrollable: false })
    // Verify >4 active nested subagents render in a 4-row scrollable cap while failed/done stay hidden.
    await page.evaluate(() => {
      const original = window.workspace.tasks
      window.savedInitialTasks = original
      const base = {
        ...original[0],
        subagents: [],
        threadWatches: [],
        delegation: undefined,
      }
      window.publishTasks([
        ...original,
        {
          ...base,
          id: 'extra-active-1',
          title: 'Extra active worker 1',
          status: 'running',
          delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'extra-1' },
        },
        {
          ...base,
          id: 'extra-active-2',
          title: 'Extra active worker 2',
          status: 'running',
          delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'extra-2' },
        },
        {
          ...base,
          id: 'extra-failed',
          title: 'Extra failed worker',
          status: 'failed',
          delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'extra-failed' },
        },
      ])
      window.renderList(false)
    })
    await assertActiveOverview(
      [...initialActive, 'Extra active worker 1', 'Extra active worker 2'],
      [...initialHidden, 'Extra failed worker'],
      { scrollable: true },
    )
    await page.evaluate(() => {
      window.publishTasks(window.savedInitialTasks)
      delete window.savedInitialTasks
      window.renderList(false)
    })
    await assertActiveOverview(initialActive, initialHidden, { scrollable: false })
    await page
      .getByRole('button', { name: 'Open child thread Configure Play testing', exact: true })
      .click()
    assert.equal(
      await page.evaluate(
        () => window.routes.at(-1)?.params?.taskId ?? window.routes.at(-1)?.threadId,
      ),
      'remote-child',
    )
    if (!mobile) {
      assert.equal(await page.evaluate(() => window.opened.length), 0)
    }
    await page.evaluate(() => {
      window.routes = []
    })
    if (!mobile) {
      const parentRow = page
        .locator('.studio-thread-row')
        .filter({ has: page.getByText('Main thread', { exact: true }) })
      const indicator = parentRow.locator('[data-subthread-label="Subthreads for Main thread, 7"]')
      await indicator.getByText('7', { exact: true }).waitFor()
      assert.match(
        await parentRow.locator('.studio-thread-card').getAttribute('aria-description'),
        /Subthreads for Main thread, 7/,
      )
      assert.equal(await indicator.locator('button').count(), 0)
      const secondRow = page
        .locator('.studio-thread-row')
        .filter({ hasText: 'Another main thread' })
      assert.equal(await secondRow.locator('[data-subthread-label^="Subthreads for"]').count(), 0)
    }
    const search = page.getByRole('textbox', { name: 'Search threads', exact: true })
    for (const title of ['Independent nested title', 'Independent ended title']) {
      await search.fill(title)
      await page.getByText('Another main thread', { exact: true }).waitFor({ state: 'detached' })
      await page.getByText('Main thread', { exact: true }).waitFor()
      await assertActiveOverview(initialActive, initialHidden, { scrollable: false })
      await page.keyboard.down('Alt')
      await assertActiveOverview(initialActive, initialHidden, { scrollable: false })
      await page.keyboard.up('Alt')
    }
    await search.fill('')
    await page.getByText('Another main thread', { exact: true }).waitFor()
    if (mobile) {
      const row = page.getByRole('button', { name: /Project, Main thread/ })
      const menu = page.getByRole('dialog', { name: 'Main thread', exact: true })
      const selectionCount = page.getByText('1 selected', { exact: true })
      await row.click({ button: 'right' })
      await menu.waitFor()
      assert.equal(await selectionCount.count(), 0)
      await menu.getByRole('button', { name: 'Select', exact: true }).click()
      await selectionCount.waitFor()
      await assertActiveOverview(initialActive, initialHidden, { scrollable: false })
      assert.equal(
        await page
          .getByRole('button', { name: 'Open child thread Configure Play testing', exact: true })
          .isDisabled(),
        true,
      )
      assert.deepEqual(await page.evaluate(() => window.routes), [])
      await row.click({ button: 'right' })
      await menu.getByRole('button', { name: 'Deselect task', exact: true }).click()
      await selectionCount.waitFor({ state: 'detached' })
      assert.equal(await page.locator('[data-swipe="true"]').count(), 2)
    } else {
      await page.waitForFunction(
        () => window.orders.at(-1)?.toSorted().join(',') === 'parent,second',
      )
      await page
        .getByRole('button')
        .filter({ has: page.getByText('Main thread', { exact: true }) })
        .click({ modifiers: ['Meta'] })
      assert.equal(await page.evaluate(() => window.opened.length), 0)
      assert.equal(await page.getByText('2 threads selected', { exact: true }).count(), 0)
      await page
        .getByRole('button')
        .filter({ has: page.getByText('Another main thread', { exact: true }) })
        .click({ modifiers: ['Meta'] })
      await page.getByText('2 threads selected', { exact: true }).first().waitFor()
      await page
        .getByRole('button')
        .filter({ has: page.getByText('Main thread', { exact: true }) })
        .click({ modifiers: ['Meta'] })
      await page.getByText('1 thread selected', { exact: true }).first().waitFor()
    }
    assert.equal(await page.locator('button button').count(), 0)
    await page.evaluate(() => {
      window.publishTasks(
        window.workspace.tasks.map((task) =>
          task.id === 'parent'
            ? {
                ...task,
                status: 'done',
                threadWatches: task.threadWatches.filter((watch) => watch.relation !== 'linked'),
                subagents: task.subagents.map((agent) =>
                  agent.id === 'child' ? { ...agent, status: 'completed' } : agent,
                ),
              }
            : task.id === 'child'
              ? { ...task, status: 'done' }
              : task,
        ),
      )
      window.renderList(false)
    })
    await assertActiveOverview(
      ['Independent child title', 'Independent nested title', 'Configure Play testing'],
      ['Dory', 'Independent ended title', 'Native worker', 'Nested native'],
      { scrollable: false },
    )
    await page.evaluate(() => window.renderAgents())
    await page
      .getByRole('button', { name: 'Open child thread Configure Play testing', exact: true })
      .getByText(/executed-remote-model/)
      .first()
      .waitFor()
    await page.getByRole('button', { name: 'Open child thread Configure Play testing' }).click()
    assert.equal(
      await page.evaluate(
        () => window.routes.at(-1).params?.taskId ?? window.routes.at(-1).threadId,
      ),
      'remote-child',
    )
    await page.evaluate(() => {
      window.confirmationResponse = (options) => {
        window.stopWarning = options.description
        return false
      }
    })
    await page.getByRole('button', { name: 'Stop all subagents', exact: true }).click()
    assert.match(await page.evaluate(() => window.stopWarning), /clears pending subagent messages/)
    assert.equal(await page.evaluate(() => window.requests.length), 0)
    await page.evaluate(() => {
      delete window.confirmationResponse
    })
    await page.getByRole('button', { name: 'Stop all subagents', exact: true }).click()
    await page.waitForFunction(() => window.requests.length === 1)
    const groupStop = await page.evaluate(() => window.requests[0])
    assert.equal(groupStop.path, '/api/tasks/stop-agents')
    assert.equal(groupStop.input.id, 'parent')
    assert.ok(
      JSON.parse(groupStop.input.runToken).some(
        ([id, run]) => id === 'nested' && run === 'nested-run',
      ),
    )
    await page.getByText('Independent nested title', { exact: true }).click()
    await page.getByRole('button', { name: 'Stop child', exact: true }).click()
    await page.waitForFunction(() => window.requests.length === 2)
    assert.deepEqual(await page.evaluate(() => window.requests[1]), {
      path: '/api/tasks/cancel',
      input: { id: 'nested', runId: 'nested-run' },
    })
    await page.getByText('Independent nested title', { exact: true }).click()
    const hideFinished = page.getByRole('switch', { name: 'Hide finished', exact: true })
    await hideFinished.waitFor()
    assert.equal(await hideFinished.getAttribute('aria-checked'), 'true')
    assert.equal(await page.getByText('Independent ended title', { exact: true }).count(), 0)
    assert.equal(await page.getByText('Independent child title', { exact: true }).count(), 0)
    await page.getByText(/2 hidden/).waitFor()
    await hideFinished.click()
    await page.getByText('Independent ended title', { exact: true }).waitFor()
    await page.getByText('Independent nested title', { exact: true }).waitFor()
    assert.equal(await page.getByText('Last seen working', { exact: true }).count(), 2)
    await page.getByText('Independent ended title', { exact: true }).click()
    await page
      .getByRole('button', { name: 'Open child thread · codex', exact: true })
      .last()
      .click()
    assert.equal(await page.locator('button button').count(), 0)
    assert.equal(await page.evaluate(() => window.routes.at(-1).entityId), 'done')
    await page.getByText('Native worker', { exact: true }).click()
    await page
      .getByRole('button', { name: 'View native thread · claude', exact: true })
      .first()
      .click()
    await page.getByText('Native final answer', { exact: true }).waitFor()
    if (!mobile) await page.getByText('Read', { exact: true }).click()
    await page.getByText('Native tool output', { exact: true }).waitFor()
    const nativeRead = await page.evaluate(() => window.requests.at(-1))
    assert.equal(nativeRead.path, '/api/tasks/native-thread')
    assert.equal(nativeRead.input.taskId, 'parent')
    assert.equal(nativeRead.input.id, 'native')
    assert.equal(nativeRead.input.provider, 'claude')
    await page.getByRole('button', { name: 'Load older messages', exact: true }).click()
    await page.getByText('Earlier native prompt', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.requests.at(-1).input.before), 'prompt')
    await page.evaluate(() => {
      window.store = { ...window.store, connected: false }
      window.renderAgents()
    })
    await page.getByText('Reconnect to load this native thread.', { exact: true }).waitFor()
    assert.equal(
      await page.getByRole('button', { name: 'Refresh thread', exact: true }).isDisabled(),
      true,
    )
    await page.evaluate(() => {
      window.store = { ...window.store, connected: true }
      window.renderAgents()
    })
    await page.waitForFunction(
      () =>
        window.requests.filter((request) => request.path === '/api/tasks/native-thread').length ===
        3,
    )
    assert.equal(await page.getByText('Earlier native prompt', { exact: true }).count(), 1)
    await page.evaluate(() => {
      window.nativeReadError = true
    })
    await page.getByRole('button', { name: 'Refresh thread', exact: true }).click()
    await page.getByText('Native thread unavailable', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Refresh thread', exact: true }).click()
    await page
      .getByText('Native thread unavailable', { exact: true })
      .waitFor({ state: 'detached' })
    await page.getByText('Earlier native prompt', { exact: true }).waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Back to agents', exact: true }).click()
    await page.getByText('Nested native', { exact: true }).click()
    await page
      .getByRole('button', { name: 'View native thread · codex', exact: true })
      .last()
      .click()
    await page.getByText('Native final answer', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.requests.at(-1).input.taskId), 'child')
    assert.equal(await page.evaluate(() => window.requests.at(-1).input.id), 'nested-native')
    await page.getByRole('button', { name: 'Back to agents', exact: true }).click()
    await page.evaluate(() => {
      window.publishTasks(
        window.workspace.tasks.map((task) =>
          task.id === 'parent'
            ? {
                ...task,
                subagents: [
                  ...task.subagents,
                  {
                    ...task.subagents[0],
                    id: 'failed',
                    taskId: undefined,
                    source: undefined,
                    name: 'Failed worker',
                    status: 'failed',
                  },
                  {
                    ...task.subagents[0],
                    id: 'stopped',
                    taskId: undefined,
                    source: undefined,
                    name: 'Stopped worker',
                    status: 'stopped',
                  },
                  {
                    ...task.subagents[0],
                    id: 'unknown',
                    taskId: undefined,
                    source: undefined,
                    name: 'Unknown worker',
                    status: 'unknown',
                  },
                  {
                    ...task.subagents[0],
                    id: 'timestamp',
                    taskId: undefined,
                    source: undefined,
                    name: 'Finished timestamp',
                    status: 'working',
                    finishedAt: '2026-10-03T12:02:00Z',
                  },
                ],
              }
            : task,
        ),
      )
      window.renderAgents()
    })
    await page.getByText('Failed worker', { exact: true }).waitFor()
    await page.getByText('Stopped worker', { exact: true }).waitFor()
    await hideFinished.click()
    for (const name of [
      'Independent ended title',
      'Independent child title',
      'Stopped worker',
      'Finished timestamp',
    ]) {
      await page.getByText(name, { exact: true }).waitFor({ state: 'detached' })
    }
    await page.getByText('Failed worker', { exact: true }).waitFor()
    await page.getByText(/4 hidden/).waitFor()
    await page.getByText('Failed worker', { exact: true }).click()
    await page.getByRole('button', { name: 'Acknowledge failure', exact: true }).click()
    await page.getByText('Failed worker', { exact: true }).waitFor({ state: 'detached' })
    assert.equal(
      await page.evaluate(() => window.requests.at(-1).path),
      '/api/tasks/acknowledge-subagent-failure',
    )
    await page.getByText('Unknown worker', { exact: true }).waitFor()
    await page.getByText('Independent nested title', { exact: true }).waitFor()
    await page.getByText(/5 hidden/).waitFor()
    await page.evaluate(() => {
      window.store = { ...window.store, connected: false }
      window.renderAgents()
    })
    await page
      .getByText(/Offline · saved state/)
      .first()
      .waitFor()
    await page.getByText('Unknown worker', { exact: true }).waitFor()
    await page.getByText('Independent nested title', { exact: true }).waitFor()
    await page.evaluate(() => {
      window.publishTasks(
        window.workspace.tasks.map((task) => ({
          ...task,
          status: 'done',
          threadWatches: task.threadWatches?.map((watch) => ({
            ...watch,
            snapshot: { ...watch.snapshot, phase: 'completed', status: 'done' },
          })),
          subagents: task.subagents?.map((agent) => ({
            ...agent,
            status: 'completed',
            finishedAt: '2026-10-03T12:02:00Z',
          })),
        })),
      )
      window.renderAgents()
    })
    await page.getByText(/All subagents have finished/).waitFor()
    await page.getByText(/10 hidden/).waitFor()
    await page.evaluate(() => window.renderList(false))
    await page.getByText('Main thread', { exact: true }).waitFor()
    await page.evaluate(() => window.renderAgents())
    assert.equal(await hideFinished.getAttribute('aria-checked'), 'true')
    await hideFinished.click()
    await page.getByText('Independent ended title', { exact: true }).waitFor()
    await page.evaluate(() => window.renderList(false))
    await page.getByText('Main thread', { exact: true }).waitFor()
    await page.evaluate(() => window.renderAgents())
    await page.getByText('Independent ended title', { exact: true }).waitFor()
    assert.equal(await hideFinished.getAttribute('aria-checked'), 'false')
    await page.evaluate(() => {
      window.publishTasks(
        window.workspace.tasks.map((task) => ({ ...task, archivedAt: '2026-10-03T12:02:00Z' })),
      )
      window.renderList(true)
    })
    await page.getByText('Main thread', { exact: true }).waitFor()
    assert.equal(await page.getByText('Independent child title', { exact: true }).count(), 0)
    assert.equal(await page.getByText('Independent ended title', { exact: true }).count(), 0)
    // A General coordinator with only targeted children must not show an empty Agents panel.
    await page.evaluate(() => {
      const parent = window.workspace.tasks.find((task) => task.id === 'parent')
      window.workspace = {
        ...window.workspace,
        repositories: [
          ...window.workspace.repositories,
          {
            id: 'general',
            name: 'Scratch directory',
            kind: 'scratch',
            path: '/general',
            branch: 'main',
          },
        ],
      }
      window.store = { ...window.store, connected: true }
      window.publishTasks([
        {
          ...parent,
          repositoryId: 'general',
          archivedAt: undefined,
          subagents: [],
          threadWatches: parent.threadWatches.map((watch) => ({
            ...watch,
            offline: false,
            snapshot: {
              ...watch.snapshot,
              projectName: 'Beta project',
              phase: 'needs-input',
              status: 'running',
            },
          })),
        },
      ])
      window.renderList(false)
    })
    await page.getByText('Main thread', { exact: true }).waitFor()
    await assertActiveOverview(
      ['Configure Play testing'],
      ['Dory', 'Independent child title', 'Independent ended title'],
      { scrollable: false },
    )
    await page.getByText('No Project', { exact: true }).first().waitFor()
    assert.equal(
      await page.getByText(/\d+ (pipeline watch|PR watch|failed checks\/runs)/).count(),
      0,
    )
    await page.evaluate(() => window.renderAgents())
    await page.getByRole('button', { name: 'Open child thread Configure Play testing' }).click()
    assert.equal(await page.getByText(/No subagents yet/).count(), 0)
    await page.getByText(/1 total/).waitFor()
    await page.getByRole('button', { name: 'Stop all subagents', exact: true }).waitFor()
    assert.equal(
      await page.evaluate(
        () => window.routes.at(-1).params?.parentTaskId ?? window.routes.at(-1).parent.threadId,
      ),
      'parent',
    )
    // Background-only grandchildren keep their own attention under a failed owner.
    await page.evaluate(() => {
      window.publishTasks(
        window.workspace.tasks.map((task) => ({
          ...task,
          threadWatches: task.threadWatches.map((watch) => ({
            ...watch,
            snapshot: {
              ...watch.snapshot,
              runtimeId: 'studio-identity',
              status: 'failed',
              failureVersion: 'failure-1',
              phase: 'needs-input',
              threads: [
                {
                  runtimeId: 'studio-identity',
                  threadId: watch.threadId,
                  title: watch.snapshot.title,
                  status: 'failed',
                  phase: 'completed',
                  revision: 'one',
                  attention: [],
                  watches: { pipelines: 0, pullRequests: 0, failures: 0 },
                },
                {
                  runtimeId: 'studio-identity',
                  threadId: 'grandchild',
                  title: 'Remote approval',
                  parent: { runtimeId: 'studio-identity', threadId: watch.threadId },
                  phase: 'needs-input',
                  revision: 'two',
                  attention: ['approval'],
                  watches: { pipelines: 0, pullRequests: 0, failures: 0 },
                },
              ],
            },
          })),
        })),
      )
      window.renderAgents()
    })
    await page.getByRole('button', { name: 'Open child thread Remote approval' }).click()
    assert.equal(
      await page.evaluate(
        () => window.routes.at(-1).params?.parentTaskId ?? window.routes.at(-1).parent.threadId,
      ),
      'remote-child',
    )
    if (!mobile)
      assert.equal(
        await page.evaluate(() => window.routes.at(-1).parent.runtimeIdentity),
        'studio-identity',
      )
    await hideFinished.click()
    await page
      .getByText(/1 failed/)
      .first()
      .waitFor()
    await page
      .getByText(/1 needs input/)
      .first()
      .waitFor()
    await page.getByRole('button', { name: 'Acknowledge failure', exact: true }).click()
    await page
      .getByRole('button', { name: 'Acknowledge failure', exact: true })
      .waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Open child thread Remote approval' }).waitFor()
    await page.evaluate(() => {
      window.publishTasks(
        window.workspace.tasks.map((task) => ({
          ...task,
          threadWatches: task.threadWatches.map((watch) => ({
            ...watch,
            snapshot: {
              ...watch.snapshot,
              phase: 'completed',
              threads: watch.snapshot.threads.map((fact) => ({
                ...fact,
                phase: 'completed',
                attention: [],
              })),
            },
          })),
        })),
      )
      window.renderAgents()
    })
    await page.getByText(/All subagents have finished/).waitFor()
    await page.evaluate(() => {
      window.publishTasks(
        window.workspace.tasks.map((task) => ({
          ...task,
          threadWatches: task.threadWatches.map((watch) => ({
            ...watch,
            snapshot: { ...watch.snapshot, failureVersion: 'failure-2' },
          })),
        })),
      )
      window.renderAgents()
    })
    await page.getByRole('button', { name: 'Open child thread Configure Play testing' }).waitFor()
    await page.getByRole('button', { name: 'Acknowledge failure', exact: true }).waitFor()
    await page.evaluate(() => {
      const base = {
        ...window.workspace.tasks[0],
        delegation: undefined,
        threadWatches: [],
        archived: false,
        archivedAt: undefined,
        pinned: false,
        snoozedUntil: undefined,
        subagents: [],
        status: 'completed',
        waitingForFeedback: false,
      }
      window.publishTasks([
        { ...base, id: 'active-order', title: 'Active order' },
        { ...base, id: 'working-order', title: 'Working order', status: 'running' },
        { ...base, id: 'waiting-order', title: 'Waiting order', waitingForFeedback: true },
      ])
      window.store = { ...window.store, connected: true }
      window.updatePreferences({
        taskGrouping: 'status',
        workingSection: true,
        threadSectionOrder: ['pinned', 'active', 'working', 'waiting', 'snoozed', 'settled'],
      })
      window.renderList(false)
    })
    await page.getByText('Active order', { exact: true }).waitFor()
    if (mobile) {
      await page.getByRole('button', { name: 'Filters', exact: true }).click()
      await page.getByRole('button', { name: 'Organize sections', exact: true }).click()
      await page.getByRole('button', { name: 'Move Waiting up', exact: true }).click()
      await page.getByRole('button', { name: 'Move Waiting up', exact: true }).click()
      assert.deepEqual(
        await page
          .getByRole('button', { name: /^(Waiting|Open|Working), \d+ tasks$/ })
          .allTextContents()
          .then((values) => values.map((value) => value.replace(/\d+$/, '').trim())),
        ['Waiting', 'Open', 'Working'],
      )
      const waitingHeader = page.getByRole('button', { name: 'Waiting, 1 tasks', exact: true })
      await waitingHeader.click()
      await page.getByText('Waiting order', { exact: true }).waitFor({ state: 'hidden' })
      await waitingHeader.click()
      await page.getByText('Waiting order', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Reset to defaults', exact: true }).click()
      assert.deepEqual(await page.evaluate(() => window.preferences.threadSectionOrder), [
        'pinned',
        'active',
        'working',
        'waiting',
        'snoozed',
        'settled',
      ])
      // Verify Mobile Thread Overview custom sections, Captains separation, Keep pinned items on top, and presets.
      await page.evaluate(() => {
        const base = {
          ...window.workspace.tasks[0],
          status: 'done',
          delegation: undefined,
          subagents: [],
          threadWatches: [],
          archived: false,
          archivedAt: undefined,
          pinned: false,
          snoozedUntil: undefined,
          waitingForFeedback: false,
        }
        window.publishTasks([
          {
            ...base,
            id: 'mob-pin-cap',
            title: 'Pinned Captain',
            pinned: true,
            captain: { enabled: true, revision: '1', updatedAt: '2026-11-04T00:00:00Z' },
          },
          {
            ...base,
            id: 'mob-cap',
            title: 'Release Captain',
            captain: { enabled: true, revision: '1', updatedAt: '2026-11-04T00:00:00Z' },
          },
          { ...base, id: 'mob-open', title: 'Normal thread' },
        ])
        window.renderList(false)
      })
      await page.getByRole('button', { name: 'Directors, 1 tasks', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Pinned, 1 tasks', exact: true }).waitFor()
      await page.getByRole('switch', { name: 'Keep pinned items on top', exact: true }).click()
      assert.equal(
        await page.getByRole('button', { name: 'Pinned, 1 tasks', exact: true }).count(),
        0,
      )
      await page.getByRole('button', { name: 'Directors, 2 tasks', exact: true }).waitFor()
      await page.getByRole('switch', { name: 'Keep pinned items on top', exact: true }).click()
      await page.getByRole('button', { name: 'Pinned, 1 tasks', exact: true }).waitFor()
      await page.getByRole('button', { name: 'By status', exact: true }).click()
      assert.equal(
        await page.getByRole('button', { name: 'Directors, 1 tasks', exact: true }).count(),
        0,
      )
      await page.getByRole('button', { name: 'Open, 2 tasks', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Reset to defaults', exact: true }).click()
      await page.getByRole('button', { name: 'Directors, 1 tasks', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Add section', exact: true }).click()
      await page.getByLabel('New section name', { exact: true }).fill('Lead Captains')
      await page.getByRole('button', { name: 'New section name: Threads', exact: true }).click()
      await page.getByRole('button', { name: 'New section name: Directors', exact: true }).click()
      await page.getByRole('button', { name: 'Add section', exact: true }).click()
      for (let i = 0; i < 6; i++) {
        await page.getByRole('button', { name: 'Move Lead Captains up', exact: true }).click()
      }
      await page.getByRole('button', { name: 'Lead Captains, 1 tasks', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Reset to defaults', exact: true }).click()
      await page.getByRole('button', { name: 'Directors, 1 tasks', exact: true }).waitFor()
      await page.evaluate(() => {
        const base = {
          ...window.workspace.tasks[0],
          status: 'done',
          delegation: undefined,
          subagents: [],
          threadWatches: [],
          archived: false,
          archivedAt: undefined,
          pinned: false,
          snoozedUntil: undefined,
          waitingForFeedback: false,
          captain: undefined,
        }
        window.publishTasks([
          { ...base, id: 'active-order', title: 'Active order' },
          { ...base, id: 'working-order', title: 'Working order', status: 'running' },
          { ...base, id: 'waiting-order', title: 'Waiting order', waitingForFeedback: true },
        ])
        window.renderList(false)
      })
    } else {
      await page.evaluate(() =>
        window.updatePreferences({
          threadSectionOrder: ['waiting', 'active', 'working', 'pinned', 'snoozed', 'settled'],
        }),
      )
      assert.deepEqual(
        await page
          .locator('summary')
          .allTextContents()
          .then((values) => values.map((value) => value.replace(/\d+$/, '').trim())),
        ['Waiting', 'Open', 'Working'],
      )
    }
    for (const taskGrouping of ['status', 'none']) {
      await page.evaluate(
        (taskGrouping) =>
          window.updatePreferences({
            taskGrouping,
            threadSectionOrder: ['waiting', 'active', 'working', 'pinned', 'snoozed', 'settled'],
          }),
        taskGrouping,
      )
      const activeHeader = mobile
        ? page.getByRole('button', { name: 'Open, 1 tasks', exact: true })
        : page.locator('summary').filter({ hasText: 'Open' })
      await page.getByText('Active order', { exact: true }).waitFor()
      await activeHeader.click()
      await page.getByText('Active order', { exact: true }).waitFor({ state: 'hidden' })
      if (mobile) assert.equal(await activeHeader.getAttribute('aria-expanded'), 'false')
      else await page.waitForFunction(() => !window.orders.at(-1).includes('active-order'))
      await page.evaluate(() =>
        window.updatePreferences({
          threadSectionOrder: ['active', 'working', 'waiting', 'pinned', 'snoozed', 'settled'],
        }),
      )
      await activeHeader.waitFor()
      if (mobile)
        assert.equal(
          await activeHeader.getAttribute('aria-expanded'),
          'false',
          'Reordering Open to the top preserves its collapsed state',
        )
      else
        assert.equal(
          await activeHeader.evaluate((element) => element.parentElement.open),
          false,
          'Reordering Open to the top preserves its collapsed state',
        )
      await page.getByText('Active order', { exact: true }).waitFor({ state: 'hidden' })
      await page.getByText('Working order', { exact: true }).waitFor()
      await page.getByText('Waiting order', { exact: true }).waitFor()
      await activeHeader.click()
      await page.getByText('Active order', { exact: true }).waitFor()
      assert.equal(await activeHeader.count(), 0, 'Expanded Open at the top has no collapse header')
      if (!mobile) await page.waitForFunction(() => window.orders.at(-1).includes('active-order'))
      await page.evaluate(() =>
        window.updatePreferences({
          threadSectionOrder: ['waiting', 'active', 'working', 'pinned', 'snoozed', 'settled'],
        }),
      )
      await activeHeader.waitFor()
      await activeHeader.click()
      await page.getByText('Active order', { exact: true }).waitFor({ state: 'hidden' })

      assert.equal(
        await (
          mobile
            ? page.getByRole('button', { name: 'Waiting, 1 tasks', exact: true })
            : page.locator('summary').filter({ hasText: 'Waiting' })
        ).isVisible(),
        true,
      )
      await activeHeader.click()
      await page.getByText('Active order', { exact: true }).waitFor()
      if (mobile) assert.equal(await activeHeader.getAttribute('aria-expanded'), 'true')
    }
    // Pinning outranks inherited child input and snoozed/waiting state; unpinned input follows.
    await page.evaluate(() => {
      const base = {
        ...window.workspace.tasks[0],
        status: 'review',
        delegation: undefined,
        subagents: [],
        threadWatches: [],
        archived: false,
        archivedAt: undefined,
        pinned: false,
        snoozedUntil: undefined,
        waitingForFeedback: false,
      }
      window.publishTasks([
        {
          ...base,
          id: 'attention-parent',
          title: 'Parent needs a reply',
          pinned: true,
          waitingForFeedback: true,
          snoozedUntil: new Date(Date.now() + 3600000).toISOString(),
        },
        {
          ...base,
          id: 'attention-child',
          title: 'Child needs a reply',
          status: 'running',
          delegation: { parentTaskId: 'attention-parent', parentRunId: 'run', key: 'child' },
        },
        { ...base, id: 'waiting-parent', title: 'Parent awaits worker', waitingForFeedback: true },
        {
          ...base,
          id: 'working-child',
          title: 'Background worker',
          status: 'running',
          delegation: { parentTaskId: 'waiting-parent', parentRunId: 'run', key: 'worker' },
        },
        { ...base, id: 'normal-pin', title: 'Ordinary pinned thread', pinned: true },
        { ...base, id: 'normal-open', title: 'Ordinary open thread' },
        { ...base, id: 'attention-open', title: 'Unpinned needs a reply' },
      ])
      window.store.snapshot.questions = [
        {
          id: 'input',
          taskId: 'attention-child',
          prompt: { title: 'Build', questions: [{ question: 'Which build?' }] },
        },
        {
          id: 'unpin-input',
          taskId: 'attention-open',
          prompt: { title: 'Build', questions: [{ question: 'Which build?' }] },
        },
      ]
      window.updatePreferences({
        collapsedThreadSections: [],
        threadSectionOrder: ['settled', 'snoozed', 'waiting', 'working', 'active', 'pinned'],
      })
      window.renderList(false)
    })
    for (const taskGrouping of ['status', 'none', 'project']) {
      await page.evaluate(
        (taskGrouping) => window.updatePreferences({ taskGrouping }),
        taskGrouping,
      )
      await page.getByText('Parent needs a reply', { exact: true }).waitFor()
      assert.equal(await page.getByText('Parent needs a reply', { exact: true }).count(), 1)
      const headers = mobile
        ? await page
            .getByRole('button', {
              name: /^(Needs you|Waiting|Pinned|Open|Project|Working|Snoozed), \d+ tasks$/,
            })
            .allTextContents()
        : await page.locator('summary').allTextContents()
      assert.match(headers[0], /^Pinned/)
      assert.match(headers[1], mobile ? /^Needs you/ : /^Needs input/)
      if (!mobile) {
        const attention = page
          .locator('details')
          .filter({ has: page.locator('summary').filter({ hasText: 'Needs input' }) })
        assert.equal(
          await attention.getByText('Unpinned needs a reply', { exact: true }).count(),
          1,
        )
        const pinned = page
          .locator('details')
          .filter({ has: page.locator('summary').filter({ hasText: 'Pinned' }) })
        assert.equal(await pinned.getByText('Parent needs a reply', { exact: true }).count(), 1)
        assert.equal(await attention.getByText('Parent needs a reply', { exact: true }).count(), 0)
        const waiting = page
          .locator('details')
          .filter({ has: page.locator('summary').filter({ hasText: 'Waiting' }) })
        assert.equal(await waiting.getByText('Parent awaits worker', { exact: true }).count(), 1)
      }
    }
    const attentionHeader = mobile
      ? page.getByRole('button', { name: 'Needs you, 1 tasks', exact: true })
      : page.locator('summary').filter({ hasText: 'Needs input' })
    await attentionHeader.click()
    await page.getByText('Unpinned needs a reply', { exact: true }).waitFor({ state: 'hidden' })
    await page.getByText('Parent needs a reply', { exact: true }).waitFor()
    await attentionHeader.click()
    await page.getByText('Unpinned needs a reply', { exact: true }).waitFor()
    await page.evaluate(() => {
      window.store.snapshot.questions = []
      window.renderList(false)
    })
    // A successful remote owner must not hide its failed provider-native worker.
    await page.evaluate(() => {
      const base = {
        ...window.workspace.tasks[0],
        id: 'parent',
        title: 'Native coordinator',
        status: 'review',
        subagents: [],
        archived: false,
        archivedAt: undefined,
        waitingForFeedback: false,
        acknowledgedSubagentFailures: [],
      }
      window.publishTasks([
        {
          ...base,
          threadWatches: [
            {
              runtimeId: 'studio',
              threadId: 'native-owner',
              computerName: 'Mac Studio',
              relation: 'spawned',
              status: 'watching',
              offline: false,
              snapshot: {
                runtimeId: 'studio-identity',
                title: 'Successful remote owner',
                status: 'review',
                phase: 'completed',
                revision: 'native-one',
                attention: [],
                watches: { pipelines: 0, pullRequests: 0, failures: 0 },
                nativeAgentOverflow: {
                  total: 1,
                  working: 0,
                  failed: 1,
                  failureKey: 'c'.repeat(64),
                },
                nativeAgents: [
                  {
                    key: 'a'.repeat(64),
                    name: 'Remote native failure',
                    status: 'failed',
                    working: false,
                  },
                ],
              },
            },
          ],
        },
      ])
      window.updatePreferences({ hideFinishedSubagents: true })
      window.renderAgents()
    })
    await page.getByRole('button', { name: 'Open child thread Successful remote owner' }).waitFor()
    await page
      .getByRole('button', { name: 'Open child thread Remote native failure', exact: true })
      .waitFor()
    await page.getByRole('button', { name: 'Acknowledge failure', exact: true }).click()
    // Acknowledging the detailed rows must leave overflow failures visible and navigable.
    await page
      .getByRole('button', {
        name: 'Open 1 additional agents in Successful remote owner',
        exact: true,
      })
      .waitFor()
    await page.getByText(/^[· ]*1 additional failures$/).waitFor()
    await page
      .getByRole('button', {
        name: 'Acknowledge 1 additional failures in Successful remote owner',
        exact: true,
      })
      .click()
    await page
      .getByRole('button', { name: 'Open child thread Successful remote owner' })
      .waitFor({ state: 'detached' })
    await page.evaluate(() => {
      window.publishTasks(
        window.workspace.tasks.map((task) => ({
          ...task,
          threadWatches: task.threadWatches.map((watch) => ({
            ...watch,
            snapshot: {
              ...watch.snapshot,
              nativeAgents: watch.snapshot.nativeAgents.map((agent) => ({
                ...agent,
                key: 'b'.repeat(64),
              })),
            },
          })),
        })),
      )
      window.renderAgents()
    })
    await page.getByRole('button', { name: 'Acknowledge failure', exact: true }).waitFor()
    assert.equal(await page.locator('button button').count(), 0)

    // Scoped computer/project filters retain parent context even without peer task data.
    await page.evaluate(() => {
      const profile = {
        id: 'studio-local',
        name: 'Mac Studio',
        connection: {
          address: 'http://studio.lan:51464',
          token: 'paired-token',
          runtimeId: 'studio-identity',
        },
      }
      const workspace = {
        ...window.workspace,
        tasks: [],
        repositories: [{ id: 'peer-repo', name: 'Peer project', path: '/peer', branch: 'main' }],
      }
      const snapshot = { ...window.store.snapshot, runtimeId: 'studio-identity', workspace }
      const overview = {
        profile,
        snapshot,
        connected: true,
        lastSeen: null,
        error: null,
        pulls: null,
        pullError: null,
      }
      const base = {
        ...window.workspace.tasks[0],
        id: 'parent',
        title: 'Out of scope coordinator',
        status: 'running',
        subagents: [],
        archived: false,
        archivedAt: undefined,
        waitingForFeedback: false,
      }
      window.publishTasks([
        {
          ...base,
          threadWatches: [
            {
              runtimeId: 'foreign-profile',
              threadId: 'background-child',
              computerName: 'Mac Studio',
              relation: 'spawned',
              status: 'watching',
              offline: false,
              snapshot: {
                runtimeId: 'studio-identity',
                title: 'Scoped background child',
                repositoryId: 'peer-repo',
                projectName: 'Peer project',
                phase: 'running',
                revision: 'scope',
                attention: [],
                watches: { pipelines: 0, pullRequests: 0, failures: 0 },
              },
            },
          ],
        },
      ])
      window.extraSources = [
        { runtimeId: profile.id, name: 'Mac Studio', online: true, snapshot, workspace },
      ]
      window.store = {
        ...window.store,
        profiles: [...window.store.profiles, profile],
        overviews: [window.overview, overview],
        runtimes: [window.overview, overview],
      }
      window.projectId = JSON.stringify([profile.id, 'peer-repo'])
      window.listView = {
        search: '',
        source: profile.id,
        project: window.projectId,
        sort: 'newest',
      }
      window.listEpoch = 1
      window.renderList(false)
    })
    await page.getByText('Out of scope coordinator', { exact: true }).waitFor()
    const scopedChild = page.getByRole('button', {
      name: 'Open child thread Scoped background child',
    })
    assert.equal(await scopedChild.count(), 1)
    if (!mobile) {
      await page
        .locator('select[aria-label="Filter threads by computer"]')
        .selectOption(JSON.stringify('studio-local'))
      await page.getByText('Out of scope coordinator', { exact: true }).waitFor()
      assert.equal(await scopedChild.count(), 1)
    }
    if (!mobile) {
      await page.evaluate(() => {
        const base = window.workspace.tasks[0]
        window.updatePreferences({ hideFinishedSubagents: false })
        window.publishTasks([
          {
            ...base,
            id: 'parent',
            title: 'Parent',
            activeRunId: undefined,
            status: 'review',
            threadWatches: [],
            subagents: [
              {
                id: 'solo',
                taskId: 'solo',
                name: 'Solo worker',
                provider: 'codex',
                source: 'dovo',
                status: 'completed',
              },
            ],
          },
          {
            ...base,
            id: 'solo',
            title: 'Solo worker',
            activeRunId: undefined,
            status: 'review',
            threadWatches: [],
            subagents: [],
            delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'solo' },
          },
          {
            ...base,
            id: 'sibling',
            title: 'Sibling',
            activeRunId: undefined,
            status: 'review',
            threadWatches: [],
            subagents: [],
          },
        ])
        const original = window.store.request
        window.store.request = async (path, input) => {
          if (path !== '/api/workspace') return original(path, input)
          window.requests.push({ path, input })
          if (window.failComplete) throw Error('Could not complete child')
          window.publishTasks(
            window.workspace.tasks.map((task) =>
              task.id === input.id
                ? {
                    ...task,
                    ...Object.fromEntries(
                      Object.entries(input.changes).map(([key, value]) => [key, value.after]),
                    ),
                  }
                : task,
            ),
          )
          window.renderAgents()
          return { ok: true }
        }
        window.renderAgents()
      })
      await page.locator('summary').filter({ hasText: 'Solo worker' }).click()
      await page.getByRole('button', { name: 'Mark completed', exact: true }).click()
      await page.getByRole('button', { name: 'Reopen child', exact: true }).waitFor()
      assert.deepEqual(
        await page.evaluate(() => window.workspace.tasks.map((task) => [task.id, !!task.archived])),
        [
          ['parent', false],
          ['solo', true],
          ['sibling', false],
        ],
      )
      await page.getByRole('button', { name: 'Reopen child', exact: true }).click()
      await page.getByRole('button', { name: 'Mark completed', exact: true }).waitFor()
      await page.evaluate(() => {
        window.failComplete = true
      })
      await page.getByRole('button', { name: 'Mark completed', exact: true }).click()
      await page.getByRole('alert').filter({ hasText: 'Could not complete child' }).waitFor()
      assert.equal(
        await page.evaluate(
          () => !!window.workspace.tasks.find((task) => task.id === 'solo').archived,
        ),
        false,
      )
    }
    await page.evaluate(() => {
      window.connected = true
      const parent = window.workspace.tasks[0]
      window.publishTasks([
        {
          ...parent,
          status: 'running',
          threadWatches: [],
          subagents: [
            {
              id: 'copilot-native',
              provider: 'copilot',
              name: 'Copilot native',
              status: 'working',
              sessionLive: true,
              canStopIndividual: false,
              startedAt: '2026-10-03T12:00:00Z',
              updatedAt: '2026-10-03T12:00:00Z',
            },
          ],
        },
      ])
      window.renderAgents()
    })
    await page.getByText('Copilot native', { exact: true }).click()
    assert.equal(
      await page.getByRole('button', { name: 'Stop child', exact: true }).count(),
      0,
      'Copilot must not advertise unsupported individual cancellation',
    )
    await page.getByRole('button', { name: 'View native thread · copilot', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Stop all subagents', exact: true }).click()
    await page.waitForFunction(() => window.requests.at(-1)?.path === '/api/tasks/stop-agents')
    assert.equal(await page.evaluate(() => window.requests.at(-1).input.childId), undefined)
    await page.evaluate(() => {
      window.store = { ...window.store, connected: true }
      const base = window.workspace.tasks[0]
      window.publishTasks([
        {
          ...base,
          id: 'workflow-parent',
          title: 'Workflow parent',
          subagents: [],
          threadWatches: [],
          workflows: [
            {
              id: 'mixed',
              name: 'Mixed-agent review',
              description: 'Inspect, then verify.',
              phases: [
                { id: 'inspect', title: 'Inspect code' },
                { id: 'verify', title: 'Verify changes' },
              ],
              members: [
                { id: 'codex-review', taskId: 'codex-review', phaseId: 'inspect' },
                { id: 'claude-tests', taskId: 'claude-tests', phaseId: 'verify' },
              ],
            },
          ],
        },
        {
          ...base,
          id: 'codex-review',
          title: 'Codex review',
          harness: { provider: 'codex' },
          workflows: [],
          subagents: [],
          threadWatches: [],
          status: 'review',
          delegation: { parentTaskId: 'workflow-parent', parentRunId: 'round', key: 'review' },
        },
        {
          ...base,
          id: 'claude-tests',
          title: 'Claude verification',
          harness: { provider: 'claude' },
          workflows: [],
          subagents: [],
          threadWatches: [],
          status: 'draft',
          delegation: { parentTaskId: 'workflow-parent', parentRunId: 'round', key: 'tests' },
        },
      ])
      window.renderAgents()
    })
    const workflows = page.locator('[aria-label="Workflows"]')
    await workflows.getByText('Mixed-agent review', { exact: true }).waitFor()
    await workflows.getByText(/Inspect code$/).waitFor()
    await workflows.getByText(/Verify changes$/).waitFor()
    await workflows.getByText('claude · Queued', { exact: true }).waitFor()
    await workflows.getByRole('button', { name: /Codex review/ }).click()
    assert.equal(
      await page.evaluate(() => window.routes.at(-1).entityId ?? window.routes.at(-1).threadId),
      'codex-review',
    )
    await page.evaluate(() => {
      window.publishTasks(
        window.workspace.tasks.map((task) =>
          task.id === 'claude-tests'
            ? { ...task, status: 'failed', error: 'Verification failed' }
            : task,
        ),
      )
      window.renderAgents()
    })
    await workflows.getByText('claude · Failed', { exact: true }).waitFor()
    await workflows.getByText('Verification failed', { exact: true }).waitFor()
    // Workflow history stays visible when the finished-agent filter is on.
    await hideFinished.click()
    await workflows.getByText(/^Codex review/).waitFor()
    await workflows.getByText(/^Claude verification/).waitFor()
    await page.evaluate(() => {
      const parent = window.workspace.tasks[0]
      window.publishTasks([
        {
          ...parent,
          workflows: [],
          subagents: [
            {
              id: 'native-workflow',
              provider: 'claude',
              name: 'Native workflow',
              status: 'working',
              sessionLive: true,
              startedAt: '2026-11-13T00:00:00Z',
              updatedAt: '2026-11-13T00:00:00Z',
              workflow: {
                id: 'native-plan',
                name: 'Native phase review',
                phases: [{ id: 'inspect', title: 'Native inspect' }],
                members: [{ id: 'native-member', phaseId: 'inspect' }],
              },
            },
            {
              id: 'native-member',
              workflowId: 'native-plan',
              provider: 'claude',
              name: 'Workflow member',
              status: 'unknown',
              queued: true,
              canStopIndividual: false,
              sessionLive: true,
              startedAt: '2026-11-13T00:00:00Z',
              updatedAt: '2026-11-13T00:00:00Z',
            },
          ],
        },
      ])
      window.renderAgents()
    })
    await workflows.getByText('Native phase review', { exact: true }).waitFor()
    await workflows.getByText('claude · Queued', { exact: true }).waitFor()
    await workflows.getByRole('button', { name: /Workflow member/ }).click()
    await page.getByText('Native final answer', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.requests.at(-1).input.id), 'native-member')
    assert.deepEqual(errors, [])
    console.log(
      `${mobile ? 'Mobile' : 'Desktop'}: grouping, stop controls, native thread viewing and paging, finished-agent filtering, offline visibility and navigation passed.`,
    )
    await page.close()
  }
} finally {
  await browser.close()
}
