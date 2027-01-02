import { browserPinVault, browserGroupVault } from '../packages/protocol/dist/browser-transfer.js'
import { build } from 'esbuild'
import { chromium } from './browser/harness.mjs'
import { runBrowserLanes } from './ci/browser-shards.mjs'
import { fileURLToPath } from 'node:url'
import { availableParallelism } from 'node:os'
import { readFileSync, readdirSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
const root = fileURLToPath(new URL('../', import.meta.url))
const viewer = `<html><body><script>
let tab='',url='',back=true,favicon;
function state(){window.parent.postMessage({channel:'dovo-browser',type:'state',url,title:'Page '+tab,favicon,back,forward:false,loading:false,editable:false},'*')}
window.addEventListener('message',event=>{const m=event.data;
if(m.type==='connect'){const ticket=JSON.parse(new URL(m.url).searchParams.get('ticket'));tab=ticket.tabId;url=ticket.url;window.parent.postMessage({channel:'dovo-browser',type:'connection',online:true},'*');state()}
if(m.type==='certificate')document.body.dataset.certificateOpened='true';
if(m.type==='fixture-favicon'){favicon=m.favicon;state()}
if(m.type==='snapshot')window.parent.postMessage({channel:'dovo-browser',type:'snapshot',id:m.id,image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='},'*');
if(m.type==='input'){window.parent.postMessage({channel:'fixture',input:{...m.input,tabId:tab}},'*');if(m.input.type==='navigate')url=m.input.url;state()}
if(m.type==='viewport')window.parent.postMessage({channel:'fixture',viewport:m},'*');
if(m.type==='visibility')window.parent.postMessage({channel:'fixture',visibility:m.visible},'*');
});</script></body></html>`
const built = await build({
  stdin: {
    contents: `import {readArticle} from '../../apps/desktop/electron/browser-reader';window.readArticle=readArticle;import {createRoot} from 'react-dom/client';import {nativeBrowserOcclusion} from './src/browser/native-browser-layout';window.nativeBrowserOcclusion=nativeBrowserOcclusion;import {BrowserPane,restoredSharedBrowserTabs,sharedBrowserWindowId} from './src/browser/browser-pane.tsx';window.browserWorkspaceTabs={restored:restoredSharedBrowserTabs,windowId:sharedBrowserWindowId};import BrowserView from './src/browser/browser-view.tsx';import {selectedBrowserText} from '@dovo/protocol';window.selectedBrowserText=selectedBrowserText;import {browserAddressSuggestions} from './src/browser/browser-address-input';window.addressSuggestions=browserAddressSuggestions;import {useCallback,useState} from 'react';
// Mirrors the unified workspace: an owner holds the authoritative tab list for a pane that may be hidden.
import UnifiedWorkspace from './src/unified/workspace-view';
function ControlledBrowser(){
  const [tabs,setTabs]=useState(()=>window.browserWorkspaceTabs.restored(window.fixtureControlledWindowId));
  window.controlledTabs=tabs;window.setControlledTabs=setTabs;
  const onSetTabs=useCallback(action=>{window.ownerWrites=(window.ownerWrites||0)+1;setTabs(previous=>typeof action==='function'?action(previous??[]):action)},[]);
  // Like the unified workspace, the pane stays mounted and laid out; visible:false alone hides it.
  return <div className="flex min-h-0 flex-1 flex-col"><BrowserPane taskId="studio:browser" shared workspaceControl={{...window.fixtureWorkspaceControl,tabs,onSetTabs,visible:!window.fixtureBackground}}/></div>
}import {TooltipProvider,SidebarHeaderLayout,HeaderFallback,HeaderMainSlot} from '@dovo/studio-ui';import {TitleBar} from '../studio-shell/src/title-bar';import {ActivityBar} from '../studio-shell/src/activity-bar';import {CommandPalette} from '../studio-shell/src/command-palette';
function Fixture(){
  const [collapsed,setCollapsed]=useState(false);window.collapseBrowserSidebar=setCollapsed;
  const [paletteOpen,setPaletteOpen]=useState(false);window.openFixturePalette=()=>setPaletteOpen(true);
  const content=window.fixtureThreadSidebar ? <BrowserPane taskId="target" openLink={window.fixtureOpenLink}/> : window.fixtureUnified ? <UnifiedWorkspace/> : window.fixtureControlled ? <ControlledBrowser/> : window.fixtureNavigatedAway ? <p>Studio threads</p> : window.fixtureGate ? <BrowserView navigationKey="fixture-gate"/> : <BrowserPane taskId="studio:browser" shared openLink={window.fixtureOpenLink} workspaceControl={window.fixtureWorkspaceControl}/>;
  const palette=window.fixturePalette&&<><span className="studio-main sr-only" tabIndex={-1}/><CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} commands={[...window.studioCommands.values()]}/></>;
  if(!window.fixtureHeader)return <>{window.fixtureActivityBar&&<ActivityBar views={[{id:'browser',title:'Browser',icon:'browser'}]} activeId="browser" onSelect={()=>{}} onDetachBrowser={()=>window.studioCommands.get('browser.detach')?.run()}/>} {content}{palette}</>;
  const titleProps={platform:'darwin',online:1,devices:1,onDevices:()=>{},onSearch:()=>{}};
  return <SidebarHeaderLayout collapsed={collapsed} onCollapsedChange={setCollapsed} brand={<TitleBar sidebar {...titleProps}/>}><div className="studio" data-platform="darwin"><HeaderFallback>{window.fixtureDetached?<header className="studio-titlebar" data-platform="darwin"><span className="studio-titlebar-brand">Browser</span><HeaderMainSlot/></header>:<TitleBar {...titleProps} section="Browser"/>}</HeaderFallback><div className="flex min-h-0 flex-1 flex-col">{content}</div></div></SidebarHeaderLayout>
}
window.renderBrowser=()=>root.render(<TooltipProvider><Fixture/></TooltipProvider>);const root=createRoot(document.getElementById('app'));window.renderBrowser();`,
    resolveDir: root + 'packages/extension-tasks',
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  conditions: ['development'],
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'fixture',
      setup(builder) {
        // Keep UnifiedWorkspace, BrowserPane and Effect state real. Isolate unrelated thread,
        // terminal and composer surfaces so this checks the actual controlled-tab integration.
        const unifiedBoundaries = {
          '@dovo/extension-scm/projects': 'export const ProjectsMenu=()=>null;',
          '../list/thread-display-options': 'export const ThreadDisplayOptions=()=>null;',
          '../detail/mini-player': 'export const MiniPlayerHost=()=>null;',
          '../bots/bot-strip': 'export const BotStrip=()=>null;',
          '../view': 'export default function Thread(){return <div>Thread surface</div>}',
          '../list/task-row-actions':
            'export const useTaskActionStore=()=>({});export const taskActionClient=()=>({patch:async()=>{}})',
          '../detail/workspace-tools-frame':
            'export const WorkspaceToolsFrame=({children,visible=true})=><div hidden={!visible}>{children(null)}</div>',
          '../terminal/terminal-workspace': `import {useWorkspace} from '@dovo/studio-core';export const useWorkspaceComputers=()=>[...useWorkspace().runtimes];export const NewWorkspaceTerminal=()=>null;export const WorkspaceTerminalSurface=()=>null;export const terminalContext=()=>''`,
          './workspace-input':
            'export const WorkspaceInput=()=> <textarea aria-label="Workspace draft"/>',
          './workspace-resource-menu':
            "export const workspaceMenuClass='';export const workspaceMenuItemClass=''",
          './workspace-rows':
            'export const WorkspacePageRow=({title,onSelect})=><button onClick={onSelect}>{title}</button>;export const WorkspaceThreadRow=WorkspacePageRow;export const WorkspaceTerminalRow=WorkspacePageRow',
        }
        builder.onResolve({ filter: /.*/ }, ({ path, importer }) =>
          importer.endsWith('/unified/workspace-view.tsx') && path in unifiedBoundaries
            ? { path, namespace: 'fixture-unified-boundary' }
            : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'fixture-unified-boundary' }, ({ path }) => ({
          contents: unifiedBoundaries[path],
          loader: 'tsx',
          resolveDir: root + 'packages/extension-tasks',
        }))
        builder.onResolve({ filter: /^\.\.\/detail\/task-conversation$/ }, () => ({
          path: 'conversation',
          namespace: 'fixture-conversation',
        }))
        builder.onLoad({ filter: /.*/, namespace: 'fixture-conversation' }, () => ({
          loader: 'tsx',
          resolveDir: root + 'packages/extension-tasks',
          contents: `import {useEffect} from 'react';import {useWorkspace} from '@dovo/studio-core';import {useComposerDraft} from './src/chat/composer/use-composer-draft';export function TaskConversation({task,composerInsert,onComposerInsertApplied}){const store=useWorkspace();const draft=useComposerDraft(task);useEffect(()=>{if(composerInsert){window.agentDraft=composerInsert.text;onComposerInsertApplied()}},[composerInsert]);return <div data-testid="tab-conversation" data-runtime={store.activeRuntimeId}>{task.title}<textarea aria-label="Thread draft" defaultValue={task.draft} onChange={event=>draft.update(event.target.value)}/>{draft.error&&<p role="alert">{draft.error}</p>}</div>}`,
        }))

        builder.onResolve(
          { filter: /^@dovo\/studio-core(\/state)?$|^\.\/workspace\/context$/ },
          ({ path }) => ({
            ...(path.endsWith('/state')
              ? { path: root + 'packages/studio-core/src/runtime/application-state.ts' }
              : { path: '@dovo/studio-core', namespace: 'fixture' }),
          }),
        )
        builder.onResolve(
          { filter: /^\.\/(device-list|physical-controls|screenshot-attachment)$/ },
          ({ path }) => ({
            path,
            namespace: 'fixture',
          }),
        )
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
          loader: 'js',
          resolveDir: root + 'packages/extension-tasks',
          contents:
            path === './screenshot-attachment'
              ? 'export const useScreenshotAttachment=()=>({editor:null,error:"",busy:false,attach:async()=>{}});'
              : path === './device-list'
                ? 'export const DeviceList=()=>null;'
                : path === './physical-controls'
                  ? 'export const PhysicalControls=()=>null;'
                  : `
import {createContext,createElement,useContext,useState,useSyncExternalStore} from 'react';
import {resolveSettingsTarget,decode,browserCommandSchema} from '@dovo/protocol';
import {Effect} from 'effect';
export * from '@dovo/protocol';
export * from '${root}packages/studio-core/src/shortcuts.ts';
export * from '${root}packages/studio-core/src/skins.ts';
export {ConfirmationContext,useConfirmation} from '${root}packages/studio-core/src/confirmation.tsx';
export {ToastContext,useToast} from '${root}packages/studio-core/src/toast.tsx';
export {useSecretReferenceCheck} from '${root}packages/studio-core/src/use-secret-reference-check';
export {composerRecoveryKey,createComposerRecovery,composerCaretRecoveryKey} from '${root}packages/studio-core/src/workspace/composer-recovery.ts';
export {updateTask,createTask} from '${root}packages/studio-core/src/workspace/actions.ts';
export {studioSyntaxTheme} from '${root}packages/studio-core/src/themes.ts';
export {DiscoveryCache} from '${root}packages/client-runtime/src/index.ts';
export {browserModelCatalogCache} from '${root}packages/studio-core/src/workspace/model-catalog-cache.ts';
export {useSettingsDraft,useConfirmSettingsNavigation,useOptionalSettingsTarget} from '${root}packages/studio-core/src/settings-target.tsx';
export const useCachedTask=task=>({task,loaded:true,error:""});export const formatDateTime=()=>"";export const providers=[];export const useResolvedTheme=()=> 'dark';export const reducedMotion=()=>false;
export const remoteBrowserHtml=${JSON.stringify(viewer)};
const profileCatalogs={runtime:[{id:'default',name:'LAN Default'},{id:'remote-work',name:'LAN Work'},{id:'remote-personal',name:'LAN Personal'}],mac:[{id:'default',name:'Remote Default'},{id:'remote-work',name:'Remote Work'},{id:'remote-personal',name:'Remote Personal'}]};
window.browserInputs=[];window.browserViewports=[];window.remoteVisibility=[];window.addEventListener('message',event=>{if(event.data?.channel==='fixture'){if(event.data.input)window.browserInputs.push(event.data.input);if(event.data.viewport)window.browserViewports.push(event.data.viewport);if(event.data.visibility!==undefined)window.remoteVisibility.push(event.data.visibility)}});
const remoteTicket=body=>({ok:true,ticket:JSON.stringify({tabId:body.tabId,url:body.url||'about:blank'}),tabId:body.tabId,profileId:body.profileId});
window.calls=[]; const request=async(path,body)=>{window.calls.push({path,body});if(path.endsWith('/profiles/read'))return {profiles:profileCatalogs.runtime};return remoteTicket(body)};
const workspaceFocusListeners=new Set();window.focusBrowserWorkspace=()=>{for(const listener of workspaceFocusListeners)listener()};const onBrowserWorkspaceFocus=listener=>{workspaceFocusListeners.add(listener);return ()=>workspaceFocusListeners.delete(listener)};window.contextListeners=new Set();window.contextAction=action=>{for(const listener of window.contextListeners)listener(action)};const nativePages=new Map();window.setNativePage=(key,state)=>nativePages.set(key,state);window.openedLinks=[];window.openedTabLinks=[];window.createdTabs=[];window.closedTabs=[];window.lostTabs=[];window.movedTabs=[];window.detachedTabs=[];window.faviconUpdates=[];const sitePermissions=new Map();const siteRequests=new Map();window.setSiteRequests=(profile,origin,permissions)=>siteRequests.set(profile+':'+origin,permissions);const browser=async(command)=>{if(command.action==='hide')decode(browserCommandSchema,command);if(command.action==='remote-media-sources')decode(browserCommandSchema,command);window.calls.push(command);if(command.action==='find'){decode(browserCommandSchema,command);try{if(command.regex)new RegExp(command.text);return {find:{active:command.text?1:0,total:command.text?3:0}}}catch(error){return {find:{active:0,total:0,error:error.message}}}}if(command.action==='stop-find'){decode(browserCommandSchema,command);return;}if(command.action==='browser-windows')return {windows:[{id:2,title:'Other browser window'}]};if(command.action==='move-tab'){decode(browserCommandSchema,command);if(window.failWindowMove)throw Error('Destination closed');window.transferredTab=command;if(command.tab.pinned&&command.targetWindowId===undefined)window.detachedTabs.push(command.key);return {url:'',back:false,forward:false,detachedTabs:[...window.detachedTabs]};}if(command.action==='site-certificate'){decode(browserCommandSchema,command);return {certificate:nativePages.get(command.key).certificate??{origin:new URL(nativePages.get(command.key).url).origin,protocol:'TLS 1.3',cipher:'AES_128_GCM',chain:[{subject:'CN=Bank test',issuer:'CN=Test CA',serialNumber:'B9',fingerprint256:'AB:CD',validTo:'2030-09-01T00:00:00.000Z'}]}}}if(command.action.includes('site-permission')||command.action==='clear-site-data'){decode(browserCommandSchema,command);const page=nativePages.get(command.key);const origin=new URL(page.url).origin;const key=page.profileId+':'+origin;const permissions=sitePermissions.get(key)||{notifications:'ask',microphone:'ask',camera:'ask','automatic-pip':'block','screen-wake-lock':'allow','clipboard-sanitized-write':'allow'};if(command.action==='set-site-permission')permissions[command.permission]=command.setting;if(command.action==='request-site-permission')permissions[command.permission]='allow';sitePermissions.set(key,permissions);return {sitePermissions:{origin,permissions:{...permissions},requested:siteRequests.get(key)||[]}};}if(command.action==='zoom'){decode(browserCommandSchema,command);window.fixtureZoom=command.direction==='reset'?1:command.direction==='in'?1.25:0.8;return {url:'',back:false,forward:false,zoomFactor:window.fixtureZoom};}if(command.action==='print'||command.action==='save-pdf'){decode(browserCommandSchema,command);return;}if(command.action==='browser-resources'){decode(browserCommandSchema,command);return {resources:[...nativePages.keys()].map(key=>({key,pid:129,workingSetKiB:10240,cpu:1.2}))}}
if(command.action==='extension-keyword'){window.keyword=decode(browserCommandSchema,command);return}
if(command.action==='web-apps'){
decode(browserCommandSchema,command)
if(window.cancelWebApp && command.operation.endsWith('-system'))return {webApps:window.apps||[],webAppCanceled:true}
if(command.operation==='install')window.apps=[{url:command.app.url,name:command.app.name}]
if(command.operation==='install-system')window.apps=[command.app]
if(command.operation==='remove'||command.operation==='uninstall-system')window.apps=[]
if(command.operation==='launch')window.launched=command.app
return {webApps:window.apps||[],candidate:command.operation==='inspect'?{name:'Sample',url:'http://localhost:3000/home',manifestId:'http://localhost:3000/app'}:undefined}
}
if(command.action==='fill-payment'){decode(browserCommandSchema,command);return {filledFields:command.fields.length}}
if(command.action==='fill-contact'){window.contact=decode(browserCommandSchema,command);return {filledFields:command.fields.length}}
if(command.action==='open-chrome'){window.chromeMode=decode(browserCommandSchema,command).mode;return}
if(command.action==='browser-reader'){decode(browserCommandSchema,command);return {url:nativePages.get(command.key).url,title:'Dovo guide',article:'Article body from the local page.'}}
if(command.action==='start-error-tracking'||command.action==='clear-error-tracking'){decode(browserCommandSchema,command);window.trackedErrors=command.action==='start-error-tracking'?3:undefined;return {trackedErrors:window.trackedErrors}}
if(command.action==='replay-browser'){decode(browserCommandSchema,command);return {url:command.origin,image:window.comparisonImage,health:{errors:0,warnings:0,failedRequests:0,httpErrors:[],chromium:'fixture',width:2,height:1}}}
if(command.action==='browser-investigation'){decode(browserCommandSchema,command);return {url:nativePages.get(command.key).url,image:window.comparisonImage||'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',health:{timeline:window.trackedErrors?[{second:4,errors:1,failedRequests:2,httpErrors:0}]:undefined,errors:2,warnings:3,failedRequests:1,httpErrors:[{status:404,count:2}],chromium:'156',width:980,height:600}}}
if(command.action==='downloads'){
decode(browserCommandSchema,command);
if(command.operation==='require-scan'||command.operation==='disable-scan')window.requireScan=command.operation==='require-scan';
if(command.operation==='scan')Object.assign(window.fixtureDownloads.find(item=>item.id===command.id),{danger:'content',malwareScan:{status:'infected',scanner:'clamav',checkedAt:new Date().toISOString()}});
return {url:'',back:false,forward:false,requireDownloadScan:!!window.requireScan,downloads:window.fixtureDownloads||[]};}if(command.action==='keep-awake'){decode(browserCommandSchema,command);return;}if(command.action==='show')nativePages.set(command.key,{profileId:command.profileId,url:command.url,title:'',back:false,forward:false});if(command.action==='tab-activity'){if(window.holdTabActivity)await new Promise(resolve=>window.finishTabActivity=resolve);return {url:'',back:false,forward:false,protectedKeys:window.protectedKeys||[]};}if(command.action==='set-audio-muted'){decode(browserCommandSchema,command);const state=window.tabActivityStates?.find(item=>item.key===command.key);if(state)state.muted=command.muted;return {url:'',back:false,forward:false,tabStates:structuredClone(window.tabActivityStates||[])}};if(command.action==='status'){const focusedTabKey=window.focusedTabKey;if(command.tabCount!==undefined)window.focusedTabKey=undefined;return {...nativePages.get(command.key),trackedErrors:window.trackedErrors,tabStates:structuredClone(window.tabActivityStates||[]),focusedTabKey,openedLinks:window.openedLinks.splice(0),openedTabLinks:window.openedTabLinks.splice(0),createdTabs:window.createdTabs.splice(0),closedTabs:window.closedTabs.splice(0),lostTabs:window.lostTabs.splice(0),movedTabs:window.movedTabs.splice(0),detachedTabs:[...window.detachedTabs],faviconUpdates:window.faviconUpdates.splice(0)}};if(command.action==='hide'){window.lastHideHadFrame=!!document.querySelector('img[aria-hidden][src^="data:image/png"]');}if(command.action==='screenshot'){if(window.holdCapture)await new Promise(resolve=>window.finishCapture=resolve);return {image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='};}if(command.action==='selection')return {url:'http://localhost:3000/',title:'Source page',selection:window.fixtureSelection,back:false,forward:false};};
const browserExtensions=async command=>{(window.extensionCalls??=[]).push(command);return {extensions:[],capabilities:{unpackedFolders:true,nativeMessaging:true,chromeWebStore:true,remoteRuntimes:false}}};
window.fixtureSelection='Keep  spaces\\nSecond line';
const profile={id:'runtime',name:'LAN runtime',connection:{address:'http://runtime.local',token:'paired-device-token-at-least-20-characters'}};
const task={id:'target',title:'Destination thread',repositoryId:'repo',agentId:'',status:'draft',draft:'Existing draft',createdAt:'2026-10-25T00:00:00Z',messages:[],files:[],example:false};
const snapshot={runtimeHost:'LAN runtime',terminals:[],workspace:{tasks:[task],repositories:[{id:'repo',name:'Project'}],agents:[]}};
const otherProfile={id:'mac',name:'Mac Studio',connection:{address:'http://mac.local',token:'paired-mac-token-at-least-20-characters'}};
const otherSnapshot={...snapshot,browserIdleCloseSupported:window.fixtureIdleClose||undefined,workspace:{...snapshot.workspace,tasks:[{...task,id:'remote-target',title:'Mac thread',draft:'Remote draft'}]}};
const sources=[{profile,name:profile.name,scope:'runtime',connected:true,snapshot},{profile:otherProfile,name:otherProfile.name,scope:'mac',connected:true,snapshot:otherSnapshot}];
export const useRuntimeSources=()=>sources;
const workspace={localRuntimeId:profile.id,activeRuntimeId:profile.id,connection:profile.connection,request,connected:true,snapshot,workspace:snapshot.workspace,runtimes:sources,runtimeRegistry:{profiles:[profile,otherProfile]},
switchRuntime:async id=>{const owner=sources.find(entry=>entry.profile.id===id);workspace.activeRuntimeId=id;workspace.connection=owner.profile.connection;workspace.snapshot=owner.snapshot;workspace.workspace=owner.snapshot.workspace;window.renderBrowser()},
readRuntime:async(owner,path,body)=>{window.calls.push({owner:owner.id,path,body});if(path==='/api/previews/browser/find')return body.text?{active:body.index===0?1:2,total:2,limited:false}:{active:0,total:0,limited:false};if(path.endsWith('/profiles/read'))return {profiles:profileCatalogs[owner.id]??[]};if(path.endsWith('/profiles/save')){profileCatalogs[owner.id]=body.profiles;return {profiles:body.profiles}};if(path.endsWith('/activity'))return {active:!!window.activeMedia?.includes(body.tabId)};if(path.endsWith('/close')&&body.whenIdle)return await new Promise(resolve=>(window.idleCloseReplies??={})[body.tabId]=resolve);if(path==='/api/workspace'){if(window.conflict)return {outcome:'reconciled',reason:'Draft changed elsewhere',recoveryId:'11223344-1122-4122-8122-112233445566'};otherSnapshot.workspace.tasks[0].draft=body.changes.draft.after;return {outcome:'applied'}};return remoteTicket(body)},
setWorkspace:update=>{workspace.workspace=typeof update==='function'?update(workspace.workspace):update;workspace.snapshot.workspace=workspace.workspace;window.savedDraft=workspace.workspace.tasks[0].draft;window.renderBrowser()},flush:async()=>{if(window.hangFlush)await new Promise(()=>{});},refreshRuntime:async()=>{},};
window.fixtureStore=workspace;window.remoteDraft=()=>otherSnapshot.workspace.tasks[0].draft;
const WorkspaceContext=createContext(null);
export const useWorkspace=()=>useContext(WorkspaceContext)||workspace;
export const useWorkspaceSelector=(select)=>select(useWorkspace());
export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));
export const WorkspaceScope=({profile,children})=>{
  const source=sources.find(entry=>entry.profile.id===profile.id&&entry.profile.connection.address===profile.connection.address&&entry.profile.connection.token===profile.connection.token);
  if(!source)return null;
  return createElement(WorkspaceContext.Provider,{value:{...workspace,activeRuntimeId:source.profile.id,connection:source.profile.connection,snapshot:source.snapshot,workspace:source.snapshot.workspace,connected:source.connected,request:(path,body)=>workspace.readRuntime(source.profile,path,body),setWorkspace:()=>{throw Error('Cannot edit a read-only runtime scope')}}},children);
};
export const useSettingsTarget=()=>{
  const [target,setTarget]=useState({environmentId:'',projectId:''});
  return {target,setTarget,sources,...resolveSettingsTarget(sources,target,workspace.activeRuntimeId)};
};
const frameListeners=new Map();window.frameSubscriptions=()=>[...frameListeners.keys()];window.emitBrowserFrame=(key,image)=>{for(const listener of frameListeners.get(key)||[])listener({key,url:nativePages.get(key)?.url||'',image})};const browserFrames=(key,listener)=>{const listeners=frameListeners.get(key)||new Set();listeners.add(listener);frameListeners.set(key,listeners);return ()=>{listeners.delete(listener);if(!listeners.size)frameListeners.delete(key)}};
window.studioCommands=new Map();const registerCommand=command=>{window.studioCommands.set(command.id,command);return ()=>window.studioCommands.delete(command.id)};
const HostContext=createContext(null);export const StudioHostProvider=({api,children})=>createElement(HostContext.Provider,{value:api},children);
export const useStudioHost=()=>useContext(HostContext)||({registerCommand,browser,browserFrames,browserExtensions,onBrowserWorkspaceFocus,onBrowserContextAction:listener=>{window.contextListeners.add(listener);return ()=>window.contextListeners.delete(listener)},browserPageOnly:!!window.fixturePageOnly,browserWindowId:window.fixtureThreadWindow||window.testMainDraft||window.fixtureGate||(window.fixtureHeader&&!window.fixtureDetached)?undefined:'main',threadWindow:!!window.fixtureThreadWindow,navigate:(target,options)=>{window.calls.push({navigate:target,options});if(window.unmountOnDetach&&target.viewId==='tasks'){window.fixtureNavigatedAway=true;window.renderBrowser()}},openBrowserWindow:async()=>{window.calls.push({openBrowserWindow:true})},openThread:target=>window.calls.push({openThread:target})});
const preferenceListeners=new Set();let appPreferences={shortcutOverrides:{},pinnedCommandIds:[],savedFilterViews:[],hiddenNavSections:[],navSectionOrder:[],browserWorkspaceEnabled:false,browserMutedOrigins:[],browserProfiles:[{id:'default',name:'Local Default'},{id:'local-work',name:'Local Work'}],browserProfileByThread:{},browserAgentAccess:{},browserAutoSettleMinutes:0,browserCloseSettledMinutes:0};window.setCleanup=change=>{appPreferences={...appPreferences,...change};for(const listener of preferenceListeners)listener()};
window.setExperimental=enabled=>{appPreferences={...appPreferences,browserWorkspaceEnabled:enabled};for(const listener of preferenceListeners)listener()};
export const useAppPreferences=()=>useSyncExternalStore(listener=>{preferenceListeners.add(listener);return ()=>preferenceListeners.delete(listener)},()=>appPreferences);
export {useRemoteBrowserProfiles} from '${root}packages/studio-core/src/browser-profiles.ts';
export const defaultAppPreferences={browserSidebarWidth:224,toolsSidebarWidth:440};export const readAppPreferences=()=>({...appPreferences,browserViewport:'fill',browserSidebarWidth:224,toolsSidebarWidth:440});
window.preferences=[];export const updateAppPreferences=change=>{window.preferences.push(change);appPreferences={...appPreferences,...change};for(const listener of preferenceListeners)listener()};const polls=new Set();window.pollBrowser=async()=>{for(const poll of [...polls])await Effect.runPromise(poll)};export const startPolling=poll=>{polls.add(poll);return {refresh:()=>{void Effect.runPromise(poll)},stop:async()=>{polls.delete(poll)}}};
`,
        }))
      },
    },
  ],
})

async function captureBrowserSidebar(browser) {
  const preview = await browser.newPage({
    viewport: { width: 1200, height: 760 },
    reducedMotion: 'reduce',
  })
  await preview.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html class="dark"><body style="margin:0"><div id="app" style="height:760px"></div></body></html>',
    }),
  )
  await preview.goto('http://localhost/')
  await preview.evaluate(() => {
    const icon = (color, path) =>
      'data:image/svg+xml;base64,' +
      btoa(
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="' +
          color +
          '"/><path d="' +
          path +
          '" fill="none" stroke="white" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>',
      )
    const pages = [
      ['Mail', '#3b79b8', 'M5 7h14v10H5z M5 7l7 6 7-6'],
      ['Design', '#7257bf', 'M7 5h5v14H7z M12 5h5v5h-5 M12 10h5v5h-5'],
      ['Code', '#303b4a', 'M9 7l-5 5 5 5 M15 7l5 5-5 5'],
      ['Calendar', '#b35e52', 'M5 7h14v12H5z M8 5v4 M16 5v4 M5 11h14'],
      ['Notes', '#af8d3a', 'M7 5h10v14H7z M10 9h4 M10 12h4 M10 15h3'],
      ['Issues', '#4a569d', 'M7 6l11 11 M5 10l9 9 M11 5l8 8'],
      ['Project start · Dovo', '#277caa', 'M6 7h9v7H6z M10 14v3h8v-6h-3'],
      ['Browser sidebar review', '#7257bf', 'M5 6h14v12H5z M9 6v12 M12 10h4 M12 14h3'],
      ['React documentation', '#357a8a', 'M5 8l14 8 M5 16l14-8 M12 4v16'],
      ['Local development', '#3c7a66', 'M5 6h14v12H5z M8 10l3 2-3 2 M13 15h3'],
      ['Team notes', '#af8d3a', 'M7 5h10v14H7z M10 9h4 M10 12h4 M10 15h3'],
      ['Read later', '#487f9f', 'M7 5h10v15l-5-4-5 4z'],
      ['Release notes', '#4d755e', 'M5 6h14v12H5z M8 10h8 M8 14h5'],
    ]
    const tabs = pages.map(([title, color, path], index) => ({
      id: 'design-' + index,
      title,
      url: 'https://example.test/' + index,
      kind: 'web',
      profileId: 'default',
      pinned: index < 6,
      favicon: icon(color, path),
      ...(index === 11 ? { snoozedUntil: Date.now() + 86400000 } : {}),
      ...(index === 12 ? { settledAt: Date.now() } : {}),
    }))
    localStorage.setItem(
      'dovo.shared-browser-tabs.v1',
      JSON.stringify({ tabs, active: 'design-6' }),
    )
  })
  for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
    file.endsWith('.css'),
  ))
    await preview.addStyleTag({
      content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
    })
  await preview.addScriptTag({ content: built.outputFiles[0].text })
  // Neutralize the native-frame fixture for design screenshots.
  await preview.addStyleTag({
    content: 'img[aria-hidden][src^="data:image/png"] { filter: grayscale(1) brightness(0.12); }',
  })
  const sidebar = preview.getByRole('complementary', { name: 'Recent browser tabs' })
  await sidebar.locator('[data-browser-tab-id="design-6"]').waitFor()
  assert.equal(
    await preview.getByRole('tablist', { name: 'Browser tabs', exact: true }).count(),
    0,
    'Standalone Browser keeps its tabs in the sidebar',
  )
  const resize = preview.getByRole('separator', { name: 'Resize Browser tabs' })
  await resize.focus()
  await resize.press('ArrowRight')
  await resize.press('ArrowRight')
  await preview.mouse.click(1000, 700)
  mkdirSync(root + 'work/browser-sidebar', { recursive: true })
  await sidebar.screenshot({ path: root + 'work/browser-sidebar/tabs.png' })
  await sidebar.getByRole('button', { name: /^Mail Local/ }).click()
  await preview.mouse.move(1000, 700)
  await sidebar.screenshot({ path: root + 'work/browser-sidebar/pinned-selected.png' })
  await sidebar.locator('[data-section="snoozed"] > summary').click()
  await sidebar.locator('[data-section="settled"] > summary').click()
  await preview.mouse.move(1000, 700)
  await sidebar.screenshot({ path: root + 'work/browser-sidebar/groups.png' })
  assert.equal(await sidebar.getByRole('button', { name: 'History', exact: true }).count(), 0)
  await preview.getByRole('button', { name: 'Browser options', exact: true }).click()
  const settings = preview.getByRole('dialog', { name: 'Browser settings', exact: true })
  await settings.screenshot({ path: root + 'work/browser-sidebar/settings.png' })
  await settings.getByRole('button', { name: 'History', exact: true }).click()
  const history = preview.getByRole('dialog', { name: 'History', exact: true })
  await history.waitFor()
  assert.equal(await settings.count(), 0, 'Opening History closes Browser settings')
  assert.equal(
    await history.evaluate((node) => node.contains(document.activeElement)),
    true,
    'Focus moves from Browser settings into History',
  )
  await history.screenshot({ path: root + 'work/browser-sidebar/history.png' })
  await preview.keyboard.press('Escape')
  await resize.focus()
  for (let step = 0; step < 6; step++) await resize.press('ArrowLeft')
  await preview.mouse.click(1000, 700)
  await sidebar.screenshot({ path: root + 'work/browser-sidebar/narrow.png' })

  const addressBar = preview
    .locator('form')
    .filter({ has: preview.getByLabel('Preview URL', { exact: true }) })
  for (const name of ['New browser tab', 'New browser tab options']) {
    assert.equal(await addressBar.getByRole('button', { name, exact: true }).count(), 0)
    assert.equal(
      await sidebar
        .getByRole('button', { name, exact: true })
        .evaluate((button) => getComputedStyle(button).borderTopWidth),
      '0px',
      `${name} is borderless`,
    )
  }

  const previousTab = await sidebar
    .locator('[data-browser-tab-id][data-active]')
    .getAttribute('data-browser-tab-id')
  await sidebar.getByRole('button', { name: 'New browser tab', exact: true }).click()
  assert.equal(await preview.getByRole('menu').count(), 0, 'New opens an inline starter directly')
  const starter = preview.getByRole('combobox', { name: 'New browser address', exact: true })
  await starter.waitFor()
  assert.equal(await starter.evaluate((node) => node === document.activeElement), true)
  const draftTab = await sidebar
    .locator('[data-browser-tab-id][data-active]')
    .getAttribute('data-browser-tab-id')
  await starter.fill('http://localhost:4000/retained')
  assert.equal(
    await preview.getByLabel('Preview URL', { exact: true }).inputValue(),
    'http://localhost:4000/retained',
  )
  await sidebar.locator(`[data-browser-tab-id="${previousTab}"] .studio-browser-tab-select`).click()
  await sidebar.locator(`[data-browser-tab-id="${draftTab}"] .studio-browser-tab-select`).click()
  assert.equal(
    await starter.inputValue(),
    'http://localhost:4000/retained',
    'Switching tabs preserves a browser draft',
  )
  const suggestion = preview
    .getByRole('listbox', { name: 'Address suggestions' })
    .getByRole('option', { selected: true })
  await starter.fill('localhost:4000/retained')
  await suggestion.waitFor()
  assert.equal(
    await suggestion.evaluate((node) => {
      const box = node.getBoundingClientRect()
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      return node.contains(hit)
    }),
    true,
    'The central address suggestions remain visible outside the composer',
  )
  await starter.press('Enter')
  await preview.waitForFunction((id) => {
    const state = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
    return state.tabs.find((tab) => tab.id === id)?.url === 'http://localhost:4000/retained'
  }, draftTab)
  await sidebar.getByRole('button', { name: 'New browser tab options', exact: true }).click()
  await preview.mouse.move(1000, 700)
  await preview.screenshot({
    path: root + 'work/browser-sidebar/new-tab-menu.png',
    clip: { x: 0, y: 0, width: 450, height: 500 },
  })
  await preview.close()
}

const browser = await chromium.launch({ headless: true })
const addressCases = [
  ['Tab', 'click', undefined],
  ['Bookmark', 'click', undefined],
  ['History', 'click', undefined],
  ['Bookmark', 'keyboard', undefined],
  ['Bookmark', 'click', 'Control'],
  ['History', 'click', 'Meta'],
  ['Bookmark', 'keyboard', 'Control'],
  ['History', 'keyboard', 'Meta'],
  ['Address', 'click', undefined],
  ['Address', 'keyboard', 'Control'],
  ['Search', 'keyboard', undefined],
  ['Search', 'keyboard', 'Meta'],
  ['AddressSearch', 'click', undefined],
]
async function checkAddressSelection(source, method, modifier) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  try {
    await page.route('http://localhost/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<html class="dark"><body><div id="app" style="height:800px"></div></body></html>',
      }),
    )
    await page.goto('http://localhost/')
    await page.evaluate((source) => {
      const current = {
        id: 'current',
        url: 'http://current.test/',
        title: 'Current',
        kind: 'web',
        profileId: 'default',
        runtimeId: 'runtime',
      }
      const target = {
        id: 'target',
        url: 'http://destination.test/',
        title: 'Destination',
        kind: 'remote',
        profileId: 'remote-work',
        runtimeId: 'mac',
      }
      localStorage.setItem(
        'dovo.shared-browser-tabs.v1',
        JSON.stringify({
          active: current.id,
          tabs: source === 'Tab' ? [current, target] : [current],
        }),
      )
      localStorage.setItem(
        'dovo.shared-browser-library.v1',
        JSON.stringify({
          bookmarks: source === 'Bookmark' ? [target] : [],
          visits: source === 'History' ? [target] : [],
        }),
      )
    }, source)
    await page.addScriptTag({ content: built.outputFiles[0].text })
    const input = page.getByLabel('Preview URL', { exact: true })
    await input.focus()
    const query = source === 'Search' ? 'what is node.js' : 'destination.test'
    const targetURL =
      source === 'Search' || source === 'AddressSearch'
        ? 'https://www.google.com/search?q=' + encodeURIComponent(query)
        : 'http://destination.test/'
    await input.fill(query)
    const option =
      source === 'Address' || source === 'Search'
        ? page.getByRole('listbox').getByRole('option', { selected: true })
        : source === 'AddressSearch'
          ? page.getByRole('option').filter({ hasText: 'Search Google for' })
          : page.getByRole('option', { name: /^Destination http/ })
    await option.waitFor()
    const before = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')),
    )
    if (method === 'click') await option.click({ modifiers: modifier ? [modifier] : [] })
    else {
      if (source !== 'Address' && source !== 'Search') await input.press('ArrowDown')
      await input.press(modifier ? modifier + '+Enter' : 'Enter')
    }
    await page
      .waitForFunction(
        ({ count, modifier, targetURL }) => {
          const state = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
          const tab = state.tabs.find((tab) => tab.id === state.active)
          return state.tabs.length === count + (modifier ? 1 : 0) && tab.url === targetURL
        },
        { count: before.tabs.length, modifier, targetURL },
        { timeout: 5000 },
      )
      .catch(async (error) => {
        console.log(await page.evaluate(() => localStorage.getItem('dovo.shared-browser-tabs.v1')))
        throw error
      })
    const after = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')),
    )
    const active = after.tabs.find((tab) => tab.id === after.active)
    assert.equal(
      after.active === before.active,
      !modifier,
      `${source} ${method} ${modifier || 'plain'} selection destination`,
    )
    assert.equal(active.kind, 'web', 'Address selection keeps current browser kind')
    assert.equal(active.profileId, 'default', 'Address selection keeps current browser profile')
    assert.equal(active.runtimeId, 'runtime', 'Address selection keeps current browser runtime')
    if (modifier) {
      const original = before.tabs.find((tab) => tab.id === before.active)
      const retained = after.tabs.find((tab) => tab.id === before.active)
      for (const key of ['url', 'title', 'kind', 'profileId', 'runtimeId'])
        assert.equal(retained[key], original[key], `Modifier selection preserves original ${key}`)
    }
  } finally {
    await page.close()
  }
}
async function checkUnifiedBrowserControl() {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  try {
    await page.route('http://localhost/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<div id="app" style="height:800px"></div>',
      }),
    )
    await page.goto('http://localhost/unified-browser')
    await page.evaluate(() => {
      localStorage.setItem(
        'dovo.shared-browser-tabs.v1',
        JSON.stringify({
          active: 'existing',
          tabs: [
            {
              id: 'existing',
              url: 'http://lan.local:3000/',
              title: 'Existing page',
              kind: 'web',
              runtimeId: 'runtime',
              profileId: 'default',
            },
          ],
        }),
      )
      window.controlSelections = []
      window.fixtureWorkspaceControl = {
        newTabRequest: 'first',
        onActivityChange: (states) => {
          window.controlActivity = states
          window.activityReports = (window.activityReports ?? 0) + 1
        },
        onSelect: (id) => window.controlSelections.push(id),
        onTabsChange: (tabs, active) => {
          window.controlTabs = tabs
          window.controlActive = active
        },
      }
    })
    await page.addScriptTag({ content: built.outputFiles[0].text })
    await page.waitForFunction(
      () =>
        window.controlSelections.length === 1 &&
        window.controlTabs.some((tab) => tab.id === window.controlSelections[0]) &&
        window.controlActive === window.controlSelections[0],
    )
    assert.equal(
      await page.getByRole('complementary', { name: 'Recent browser tabs' }).count(),
      0,
      'Mixed workspace supplies the page list',
    )
    await page.evaluate(() => window.renderBrowser())
    assert.equal(
      await page.evaluate(() => window.controlSelections.length),
      1,
      'A render does not repeat the new-page request',
    )
    await page.evaluate(() => {
      window.fixtureWorkspaceControl.newTabRequest = 'second'
      window.renderBrowser()
    })
    await page.waitForFunction(
      () =>
        window.controlSelections.length === 2 &&
        window.controlActive === window.controlSelections[1],
    )
    await page.evaluate(() => {
      window.fixtureWorkspaceControl.focusTabId = 'existing'
      window.renderBrowser()
    })
    await page.waitForFunction(() => window.controlActive === 'existing')
    assert.equal(
      await page.evaluate(() => window.controlSelections.length),
      2,
      'External page focus does not echo a selection back to the parent',
    )
    await page.evaluate(async () => {
      window.tabActivityStates = [
        {
          key: 'studio:browser:main:existing',
          url: 'http://lan.local:3000/',
          title: 'Existing page',
          audible: true,
        },
      ]
      await window.pollBrowser()
    })
    await page.waitForFunction(() => window.controlActivity?.existing?.audible === true)
    const activityReports = await page.evaluate(() => window.activityReports)
    await page.evaluate(async () => {
      window.tabActivityStates = window.tabActivityStates.map((state) => ({ ...state }))
      await window.pollBrowser()
    })
    assert.equal(
      await page.evaluate(() => window.activityReports),
      activityReports,
      'Unchanged native polls do not rerender the unified workspace',
    )
    await page.evaluate(() => {
      window.fixtureWorkspaceControl.lifecycleRequest = {
        requestId: 'unified-mute',
        tabId: 'existing',
        action: 'toggle-mute',
      }
      window.renderBrowser()
    })
    await page.waitForFunction(() => window.controlActivity?.existing?.muted === true)
    assert.equal(
      await page.evaluate(() => window.controlActive),
      'existing',
      'Unified mute preserves the active tab',
    )
    assert.equal(
      await page.evaluate(() => window.controlSelections.length),
      2,
      'Unified mute does not select a tab',
    )
  } finally {
    await page.close()
  }
}
async function checkRealUnifiedBrowserIntegration() {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  try {
    await page.route('http://localhost/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<div id="app" style="height:800px"></div>',
      }),
    )
    await page.goto('http://localhost/real-unified-browser')
    await page.evaluate(() => {
      window.fixtureUnified = true
      window.fixtureHeader = true
      localStorage.setItem(
        'dovo.shared-browser-tabs.v1',
        JSON.stringify({
          active: 'existing',
          tabs: [
            {
              id: 'existing',
              url: 'http://lan.local:3000/',
              title: 'Existing page',
              kind: 'web',
              runtimeId: 'previous-computer',
              profileId: 'default',
            },
          ],
        }),
      )
    })
    await page.addScriptTag({ content: built.outputFiles[0].text })
    await page.evaluate(() => window.setCleanup({ unifiedWorkspaceEnabled: true }))
    assert.deepEqual(
      await page.evaluate(() => {
        const slot = document.createElement('div')
        slot.style.cssText =
          'position:fixed;left:100px;top:100px;width:300px;height:200px;z-index:99990;'
        const tip = document.createElement('div')
        tip.className = 'studio-tooltip studio-icon-tooltip'
        tip.style.cssText =
          'position:fixed;left:120px;top:110px;width:160px;height:30px;z-index:99999;pointer-events:none;'
        tip.textContent = 'Reload page'
        document.body.append(slot, tip)
        const visible = window.nativeBrowserOcclusion(slot, slot.getBoundingClientRect())
        tip.hidden = true
        const hidden = window.nativeBrowserOcclusion(slot, slot.getBoundingClientRect())
        tip.remove()
        slot.remove()
        return { visible, hidden: hidden ?? null }
      }),
      { visible: 'tooltip', hidden: null },
      'Noninteractive tooltips must still cover the native webview',
    )
    const workspace = page.getByRole('region', { name: 'Unified workspace' })
    await workspace.waitFor()
    await page.waitForFunction(
      () =>
        JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs[0].runtimeId ===
        'runtime',
    )
    await workspace.getByRole('button', { name: 'Existing page', exact: true }).first().click()
    await page.waitForFunction(() =>
      window.calls.some((call) => call.action === 'show' && call.tabId === 'existing'),
    )
    await workspace.getByRole('button', { name: 'New item', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Browser page', exact: true }).click()
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.length === 2,
    )
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    assert.equal(
      await workspace
        .getByRole('combobox', { name: 'New browser address', exact: true })
        .evaluate((input) => input === document.activeElement),
      true,
      'New browser tabs in Unified focus the starter input',
    )
    await workspace.getByRole('button', { name: 'Workspace home', exact: true }).click()
    await workspace.getByRole('button', { name: 'Existing page', exact: true }).first().click()
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).active === 'existing',
    )
    // React's passive effects and external-store subscriptions must settle after selection.
    const syncCount = () =>
      page.evaluate(() => window.calls.filter((call) => call.action === 'sync-tabs').length)
    const before = await syncCount()
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    assert.equal(
      await syncCount(),
      before,
      'Controlled tabs stop publishing once selection has settled',
    )
    // The pane picks a neighbor for a closed page. Unified must show Home, not open that neighbor.
    await workspace.getByRole('region', { name: 'Page: Existing page', exact: true }).waitFor()
    await page.keyboard.press('Control+w')
    await page.waitForFunction(
      () =>
        !JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.some(
          (tab) => tab.id === 'existing',
        ),
    )
    await page.waitForFunction(
      () => JSON.parse(sessionStorage.getItem('dovo.unified-workspace.v1')).active === '',
    )
    assert.equal(
      await workspace
        .getByRole('button', { name: 'Workspace home', exact: true })
        .getAttribute('aria-current'),
      'page',
      'Closing the open page returns to Home',
    )
    assert.deepEqual(
      errors,
      [],
      'Real UnifiedWorkspace + BrowserPane renders without update-depth failures',
    )
  } finally {
    await page.close()
  }
}
async function openControlledBrowser(seed, flags = {}) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app" style="height:800px"></div>' }),
  )
  await page.goto('http://localhost/controlled-browser')
  await page.evaluate(
    ({ seed, flags }) => {
      Object.assign(window, flags)
      if (seed) localStorage.setItem('dovo.shared-browser-tabs.v1', JSON.stringify(seed))
      window.fixtureControlled = true
      window.controlSelections = []
      window.controlErrors = []
      window.handledRequests = []
      window.fixtureWorkspaceControl = {
        onSelect: (id) => {
          window.controlSelections.push(id)
          window.onControlSelection?.(id)
        },
        onError: (message) => window.controlErrors.push(message),
        onLifecycleHandled: (id) => window.handledRequests.push(id),
        onTabsChange: (tabs, active) => {
          window.controlActive = active
        },
      }
    },
    { seed, flags },
  )
  await page.addScriptTag({ content: built.outputFiles[0].text })
  return { page, errors }
}
async function checkControlledBrowserTabs() {
  // Without saved tabs the owner starts empty; the pane hands its own list over once.
  {
    const { page, errors } = await openControlledBrowser()
    try {
      await page.waitForFunction(() => window.controlledTabs?.length === 1)
      assert.ok(
        await page.evaluate(() => window.ownerWrites >= 1),
        'Pane hydrates the owner through onSetTabs',
      )
      await page.waitForFunction(
        () =>
          JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1') ?? 'null')?.tabs[0]?.id ===
          window.controlledTabs[0].id,
      )
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
  const privateProfile = 'private-0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e'
  const tab = (id, extra = {}) => ({
    id,
    url: `http://lan.local:3000/${id}`,
    title: `Page ${id}`,
    kind: 'web',
    runtimeId: 'runtime',
    profileId: 'default',
    ...extra,
  })
  const closedTab = tab('closed-one')
  const { page, errors } = await openControlledBrowser({
    active: 'alpha',
    tabs: [tab('alpha'), tab('beta')],
    closed: [closedTab],
  })
  const saved = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')))
  try {
    await page.waitForFunction(() => window.controlActive === 'alpha')
    assert.deepEqual(
      await page.evaluate(() => window.controlledTabs.map((tab) => tab.id)),
      ['alpha', 'beta'],
      'Owner restores the same saved tabs the pane would',
    )
    // Owner-side lifecycle edits reach the visible pane without changing its selection.
    const home = page.getByRole('button', { name: 'Return to tab home' })
    assert.equal(await home.count(), 0)
    await page.evaluate(() =>
      window.setControlledTabs((tabs) =>
        tabs.map((tab) =>
          tab.id === 'alpha'
            ? { ...tab, pinned: true, homeUrl: tab.url }
            : { ...tab, settledAt: Date.now() },
        ),
      ),
    )
    await home.waitFor({ state: 'visible' })
    await page.waitForFunction(() => {
      const sync = window.calls.findLast((call) => call.action === 'sync-tabs')
      return (
        sync?.tabs.find((entry) => entry.tab.id === 'alpha')?.tab.pinned === true &&
        sync.tabs.find((entry) => entry.tab.id === 'beta')?.tab.settledAt !== undefined
      )
    })
    await page.waitForFunction(() => {
      const state = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
      return state.tabs[0].pinned === true && state.tabs[1].settledAt !== undefined
    })
    assert.deepEqual(
      await page.evaluate(() => [window.controlSelections, window.controlActive]),
      [[], 'alpha'],
      'Owner lifecycle edits never steal focus',
    )
    // Pane-side edits are written to the owner, not to a private pane copy.
    const address = page.getByLabel('Preview URL', { exact: true })
    const writesBefore = await page.evaluate(() => window.ownerWrites ?? 0)
    await address.fill('http://lan.local:3000/alpha-next')
    await address.press('Enter')
    await page.waitForFunction(
      () =>
        window.controlledTabs.find((tab) => tab.id === 'alpha')?.url ===
        'http://lan.local:3000/alpha-next',
    )
    assert.ok(
      (await page.evaluate(() => window.ownerWrites)) > writesBefore,
      'Pane writes through onSetTabs',
    )

    // A hidden pane stays mounted and persists the owner's changes itself.
    await page.evaluate(() => {
      window.fixtureBackground = true
      window.renderBrowser()
    })
    await page.getByLabel('Preview URL', { exact: true }).waitFor({ state: 'detached' })
    const snoozedUntil = await page.evaluate((privateProfile) => {
      const until = Date.now() + 3600000
      window.setControlledTabs((tabs) => [
        ...tabs.map((tab) =>
          tab.id === 'beta' ? { ...tab, settledAt: undefined, snoozedUntil: until } : tab,
        ),
        {
          id: 'secret',
          url: 'http://lan.local:3000/secret',
          title: 'Private page',
          kind: 'web',
          runtimeId: 'runtime',
          profileId: privateProfile,
          pinned: true,
        },
      ])
      return until
    }, privateProfile)
    await page.waitForFunction(
      (until) =>
        JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
          (tab) => tab.id === 'beta',
        )?.snoozedUntil === until,
      snoozedUntil,
    )
    let state = await saved()
    assert.deepEqual(
      state.tabs.map((tab) => tab.id),
      ['alpha', 'beta'],
      'Private pages are never stored',
    )
    assert.equal(state.tabs[1].settledAt, undefined, 'Snoozing clears the saved settle time')
    assert.equal(state.active, 'alpha', 'Hidden saves keep the pane selection')
    assert.deepEqual(
      state.closed.map((tab) => tab.id),
      ['closed-one'],
      'Hidden saves keep recently closed pages',
    )
    assert.ok(!JSON.stringify(state).includes(privateProfile), 'No private data reaches storage')
    await page.waitForFunction(() => {
      const sync = window.calls.findLast((call) => call.action === 'sync-tabs')
      return sync?.persisted === true && sync.tabs.length === 3
    })
    assert.deepEqual(
      await page.evaluate(() => window.browserWorkspaceTabs.restored().map((tab) => tab.id)),
      ['alpha', 'beta', 'secret'],
      'The in-session copy keeps private pages for this renderer only',
    )
    assert.deepEqual(
      await page.evaluate(() => [window.controlSelections, window.controlActive]),
      [[], 'alpha'],
      'Hidden owner changes do not change selection',
    )
    // With only private pages left, stale saved pages are replaced by the empty fallback.
    await page.evaluate(() =>
      window.setControlledTabs((tabs) => tabs.filter((tab) => tab.id === 'secret')),
    )
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs[0].id === 'empty',
    )
    state = await saved()
    assert.deepEqual(
      state.tabs.map((tab) => [tab.id, tab.url, tab.profileId]),
      [['empty', '', 'default']],
      'A private-only list saves the empty fallback',
    )
    assert.equal(state.active, 'empty')
    assert.ok(
      !JSON.stringify(state).includes(privateProfile),
      'The fallback stores no private browsing data',
    )
    // Owners resolve the same storage window as the pane; pop-outs get a stable session UUID.
    const windows = await page.evaluate(() => {
      const { windowId } = window.browserWorkspaceTabs
      const popout = windowId({ threadWindow: true })
      return {
        popout,
        stable: windowId({ threadWindow: true }) === popout,
        explicit: windowId({ browserWindowId: 'explicit', threadWindow: true }),
        main: windowId({}),
      }
    })
    assert.match(windows.popout, /^[0-9a-f-]{36}$/i, 'Pop-out windows get a session UUID')
    assert.ok(windows.stable, 'Pop-out window identity is stable for the renderer')
    assert.equal(windows.explicit, 'explicit', 'An explicit browser window ID wins')
    assert.equal(windows.main, undefined, 'The main window keeps the main storage key')
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
async function checkBackgroundBrowserService() {
  const old = Date.now() - 3600000
  const tab = (id, extra = {}) => ({
    id,
    url: `http://lan.local:3000/${id}`,
    title: `Page ${id}`,
    kind: 'web',
    runtimeId: 'runtime',
    profileId: 'default',
    ...extra,
  })
  const { page, errors } = await openControlledBrowser(
    { active: 'alpha', tabs: [tab('alpha'), tab('beta'), tab('gamma', { lastActiveAt: old })] },
    { fixtureBackground: false },
  )
  const tabOf = (id) =>
    page.evaluate((id) => window.controlledTabs.find((tab) => tab.id === id), id)
  const request = (change) =>
    page.evaluate((change) => {
      const requestId = crypto.randomUUID()
      window.fixtureWorkspaceControl.lifecycleRequest = { requestId, ...change }
      window.renderBrowser()
      return requestId
    }, change)
  const handled = (requestId) =>
    page.waitForFunction((id) => window.handledRequests.includes(id), requestId)
  const control = (change) =>
    page.evaluate((change) => {
      Object.assign(window, change)
      window.renderBrowser()
    }, change)
  const nativeShown = (id) =>
    page.evaluate(
      (key) => window.calls.some((call) => call.key === key && call.action === 'show'),
      `studio:browser:main:${id}`,
    )
  try {
    await page.waitForFunction(() => window.controlActive === 'alpha')
    await page.waitForFunction(() =>
      window.calls.some(
        (call) => call.action === 'show' && call.key === 'studio:browser:main:alpha',
      ),
    )
    assert.ok(
      await page.evaluate(() => window.studioCommands.has('browser.detach')),
      'A visible pane registers its commands',
    )
    // A visible pane shows its own errors; the owner only hears about hidden failures.
    await handled(await request({ tabId: 'beta', action: 'snooze', until: Date.now() - 1000 }))
    await page.getByText('Choose a future time for this tab.').waitFor()
    assert.deepEqual(await page.evaluate(() => window.controlErrors), [])
    // Unknown pages are acknowledged without changing anything.
    await handled(await request({ tabId: 'missing', action: 'settle' }))
    // A visible selected page settles through the pane's own path: the next page is selected.
    await handled(await request({ tabId: 'alpha', action: 'settle' }))
    await page.waitForFunction(() => window.controlActive === 'beta')
    assert.ok((await tabOf('alpha')).settledAt > 0, 'Settle request stores settle time')
    assert.deepEqual(
      await page.evaluate(() => window.controlSelections),
      ['beta'],
      'A visible pane moves the owner to the next active page',
    )
    // Choosing the settled page again wakes it.
    await page.evaluate(() => {
      window.fixtureWorkspaceControl.focusTabId = 'alpha'
      window.renderBrowser()
    })
    await page.waitForFunction(() => window.controlActive === 'alpha')
    assert.equal((await tabOf('alpha')).settledAt, undefined, 'Selecting a settled page wakes it')
    // A selected page settled by metadata alone also wakes when chosen again.
    await page.evaluate(() => {
      window.fixtureWorkspaceControl.focusTabId = undefined
      window.renderBrowser()
      window.setControlledTabs((tabs) =>
        tabs.map((tab) => (tab.id === 'alpha' ? { ...tab, settledAt: Date.now() } : tab)),
      )
    })
    await page.waitForFunction(
      () => window.controlledTabs.find((tab) => tab.id === 'alpha').settledAt > 0,
    )
    await page.evaluate(() => {
      window.fixtureWorkspaceControl.focusTabId = 'alpha'
      window.renderBrowser()
    })
    await page.waitForFunction(
      () => window.controlledTabs.find((tab) => tab.id === 'alpha').settledAt === undefined,
    )
    assert.equal(await page.evaluate(() => window.controlActive), 'alpha')

    // Background: mounted but not visible. Presentation is released; services keep running.
    const selections = (await page.evaluate(() => window.controlSelections)).length
    await page.evaluate(() => {
      window.fixtureWorkspaceControl.focusTabId = undefined
    })
    await control({ fixtureBackground: true })
    await page.waitForFunction(() => {
      const last = window.calls.findLast(
        (call) => call.key === 'studio:browser:main:alpha' && /^(show|hide)$/.test(call.action),
      )
      return last?.action === 'hide'
    })
    assert.equal(
      await page.getByLabel('Preview URL', { exact: true }).count(),
      0,
      'A background pane releases the shared header',
    )
    assert.equal(
      await page.evaluate(() => window.studioCommands.has('browser.detach')),
      false,
      'A background pane releases its commands',
    )
    const tabCount = await page.evaluate(() => window.controlledTabs.length)
    await page.keyboard.press('Control+t')
    await page.waitForTimeout(200)
    assert.equal(
      await page.evaluate(() => window.controlledTabs.length),
      tabCount,
      'A background pane ignores browser shortcuts',
    )
    // Find and native menu actions belong to the visible workspace item, not the background pane.
    const findClaimed = await page.evaluate(() => {
      const outside = document.createElement('button')
      document.body.append(outside)
      const event = new KeyboardEvent('keydown', {
        key: 'f',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      })
      outside.dispatchEvent(event)
      outside.remove()
      return event.defaultPrevented
    })
    assert.equal(findClaimed, false, 'A background pane leaves Ctrl+F to the visible item')
    await page.evaluate(() =>
      window.contextAction({ action: 'find', key: 'studio:browser:main:alpha' }),
    )
    await page.waitForTimeout(200)
    assert.equal(
      await page.getByPlaceholder('Find on page').count(),
      0,
      'A background pane ignores native find actions',
    )
    // Automatic settling and native sync continue while the pane is not shown.
    const syncsBefore = await page.evaluate(
      () => window.calls.filter((call) => call.action === 'sync-tabs').length,
    )
    await page.evaluate(() => window.setCleanup({ browserAutoSettleMinutes: 30 }))
    await page.waitForFunction(
      () => window.controlledTabs.find((tab) => tab.id === 'gamma').settledAt > 0,
    )
    await page.waitForFunction((before) => {
      const syncs = window.calls.filter((call) => call.action === 'sync-tabs')
      return (
        syncs.length > before &&
        syncs.at(-1).tabs.find((entry) => entry.tab.id === 'gamma')?.tab.settledAt > 0
      )
    }, syncsBefore)
    await page.waitForFunction(
      () =>
        JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
          (tab) => tab.id === 'gamma',
        )?.settledAt > 0,
    )
    // Hidden failures reach the owner, every time, even with an identical message.
    for (let attempt = 0; attempt < 2; attempt++)
      await handled(await request({ tabId: 'beta', action: 'snooze', until: Date.now() - 1000 }))
    assert.deepEqual(
      await page.evaluate(() => window.controlErrors),
      ['Choose a future time for this tab.', 'Choose a future time for this tab.'],
      'Hidden lifecycle errors are reported to the owner',
    )
    // Lifecycle and native focus changes in the background never pull the owner to the browser.
    await request({ tabId: 'alpha', action: 'snooze', until: Date.now() + 3600000 })
    await page.waitForFunction(() => window.controlActive === 'beta')
    assert.ok((await tabOf('alpha')).snoozedUntil > Date.now(), 'Hidden snooze is stored')
    await page.evaluate(() => {
      window.focusedTabKey = 'studio:browser:main:gamma'
    })
    await page.evaluate(() => window.pollBrowser())
    await page.waitForFunction(() => window.controlActive === 'gamma')
    assert.equal(
      (await page.evaluate(() => window.controlSelections)).length,
      selections,
      'Background lifecycle and native focus changes do not steal focus',
    )
    assert.equal(await nativeShown('gamma'), false, 'A background page is never shown')
    await request({ tabId: 'alpha', action: 'wake' })
    await page.waitForFunction(
      () => window.controlledTabs.find((tab) => tab.id === 'alpha').snoozedUntil === undefined,
    )
    await request({ tabId: 'beta', action: 'pin' })
    await page.waitForFunction(
      () => window.controlledTabs.find((tab) => tab.id === 'beta').pinned === true,
    )
    // Revealing the pane restores presentation for the page it followed.
    await control({ fixtureBackground: false })
    await page.getByLabel('Preview URL', { exact: true }).waitFor({ state: 'visible' })
    await page.waitForFunction(() =>
      window.calls.some(
        (call) => call.action === 'show' && call.key === 'studio:browser:main:gamma',
      ),
    )
    assert.ok(await page.evaluate(() => window.studioCommands.has('browser.detach')))
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
async function checkBackgroundRemoteBrowser() {
  const { page, errors } = await openControlledBrowser({
    active: 'remote-one',
    tabs: [
      {
        id: 'remote-one',
        url: 'http://lan.local:3000/remote',
        title: 'Remote page',
        kind: 'remote',
        runtimeId: 'mac',
        profileId: 'default',
      },
      {
        id: 'origin-local',
        url: 'http://lan.local:3000/origin',
        title: 'Origin tab',
        kind: 'remote',
        runtimeId: 'runtime',
        profileId: 'default',
      },
    ],
  })
  const visibility = () => page.evaluate(() => window.remoteVisibility.at(-1))
  try {
    await page.waitForFunction(() => window.remoteVisibility.at(-1) === true)
    await page.waitForFunction(
      () => window.controlledTabs.find((tab) => tab.id === 'origin-local')?.kind === 'web',
    )
    await page.evaluate(() => {
      window.fixtureBackground = true
      window.renderBrowser()
    })
    await page.waitForFunction(() => window.remoteVisibility.at(-1) === false)
    assert.equal(await visibility(), false, 'A background pane pauses the remote stream')
    // Lifecycle work still runs against the paused remote page.
    await page.evaluate(() => {
      window.fixtureWorkspaceControl.lifecycleRequest = {
        requestId: 'remote-pin',
        tabId: 'remote-one',
        action: 'pin',
      }
      window.renderBrowser()
    })
    await page.waitForFunction(() => window.controlledTabs[0].pinned === true)
    assert.equal(await visibility(), false, 'Lifecycle work does not resume the stream')
    await page.evaluate(() => {
      window.fixtureBackground = false
      window.renderBrowser()
    })
    await page.waitForFunction(() => window.remoteVisibility.at(-1) === true)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
async function checkAwakeDefaultsAndDetaching() {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  try {
    await page.route('http://localhost/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<html class="dark"><body><div id="app" style="height:800px"></div></body></html>',
      }),
    )
    await page.goto('http://localhost/awake-defaults')
    await page.evaluate(() => {
      const base = { kind: 'web', profileId: 'default', runtimeId: 'runtime' }
      localStorage.setItem(
        'dovo.shared-browser-tabs.v1',
        JSON.stringify({
          active: 'other',
          tabs: [
            {
              ...base,
              id: 'teams',
              title: 'Teams',
              url: 'https://teams.microsoft.com/v2/',
              pinned: true,
            },
            { ...base, id: 'outlook', title: 'Outlook', url: 'https://outlook.office.com/mail/' },
            { ...base, id: 'gmail', title: 'Gmail', url: 'https://mail.google.com/mail/u/0/' },
            { ...base, id: 'other', title: 'Other app', url: 'http://localhost/other' },
          ],
        }),
      )
    })
    const load = async () => {
      await page.evaluate(() => {
        window.testMainDraft = true
      })
      for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
        file.endsWith('.css'),
      ))
        await page.addStyleTag({
          content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
        })
      await page.addScriptTag({ content: built.outputFiles[0].text })
    }
    await load()
    const row = (id) => page.locator('[data-browser-tab-id="' + id + '"]')
    for (const id of ['teams', 'outlook', 'gmail'])
      await row(id).getByLabel('Kept awake', { exact: true }).waitFor()
    assert.equal(await row('other').getByLabel('Kept awake', { exact: true }).count(), 0)
    await row('teams').click({ button: 'right' })
    const awake = page.getByRole('menuitemcheckbox', { name: 'Keep awake', exact: true })
    assert.equal(await awake.getAttribute('aria-checked'), 'true')
    await awake.click()
    await page.waitForFunction(() =>
      window.calls.some(
        (c) => c.action === 'keep-awake' && c.key.endsWith(':teams') && c.enabled === false,
      ),
    )
    await page.reload()
    await load()
    await row('teams').waitFor()
    assert.equal(
      await row('teams').getByLabel('Kept awake', { exact: true }).count(),
      0,
      'Opt-out survives reload',
    )
    await row('gmail').getByLabel('Kept awake', { exact: true }).waitFor()
    await row('outlook').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Settle tab', exact: true }).click()
    await page.waitForFunction(() =>
      window.calls.some((c) => c.action === 'sleep' && c.key.endsWith(':outlook')),
    )
    await row('gmail').getByRole('button').first().click()
    await page
      .getByRole('complementary', { name: 'Recent browser tabs' })
      .getByRole('button', { name: 'New browser tab options', exact: true })
      .click()
    assert.equal(
      await page.getByRole('menuitem', { name: 'Detach browser', exact: true }).count(),
      0,
    )
    await page.keyboard.press('Escape')
    await page.evaluate(() => {
      window.fixtureActivityBar = true
      window.unmountOnDetach = true
      window.renderBrowser()
    })
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('button', { name: 'Browser', exact: true })
      .click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Detach browser', exact: true }).click()
    await page.getByText('Studio threads', { exact: true }).waitFor()
    await page.waitForFunction(() => window.calls.some((c) => c.action === 'detach-tabs'))
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.length === 1,
    )
    const detached = await page.evaluate(() =>
      window.calls.findLast((c) => c.action === 'detach-tabs'),
    )
    assert.ok(
      await page.evaluate(() => window.calls.some((c) => c.navigate?.viewId === 'tasks')),
      'Detaching returns the main window to Threads',
    )
    assert.equal(detached.tabs.length, 4)
    assert.equal(detached.activeId, 'gmail')
    assert.equal(detached.tabs.find((item) => item.tab.id === 'teams').tab.pinned, true)
    assert.equal(detached.tabs.find((item) => item.tab.id === 'teams').tab.keepAwake, false)
    assert.ok(detached.tabs.find((item) => item.tab.id === 'outlook').tab.settledAt)
    await page.evaluate(() => {
      const detach = window.calls.findIndex((c) => c.action === 'detach-tabs')
      const navigate = window.calls.findIndex(
        (c, index) => index > detach && c.navigate?.viewId === 'tasks',
      )
      window.sourceSavedBeforeNavigation = window.calls
        .slice(detach + 1, navigate)
        .some(
          (c) => c.action === 'sync-tabs' && c.persisted && c.tabs.every((item) => !item.tab.url),
        )
      window.fixtureNavigatedAway = false
      window.unmountOnDetach = false
      window.renderBrowser()
    })
    assert.equal(
      await page.evaluate(() => window.sourceSavedBeforeNavigation),
      true,
      'Source sync completes before Browser unmounts',
    )
    await page.getByRole('complementary', { name: 'Recent browser tabs' }).waitFor()
    assert.equal(await row('teams').count(), 0, 'Remounting does not resurrect detached tabs')
    await page.evaluate(() => {
      const detached = window.calls.findLast((c) => c.action === 'detach-tabs')
      window.movedTabs.push(...detached.tabs)
      window.focusedTabKey = detached.tabs.find((item) => item.tab.id === detached.activeId).key
      // The fixture has no interval timer: only the native handoff signal can adopt these tabs.
      window.focusBrowserWorkspace()
    })
    await page.waitForFunction(() => {
      const state = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
      return state.tabs.length === 4 && state.active === 'gmail'
    })
    const returned = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')),
    )
    assert.deepEqual(
      returned.tabs.map((tab) => tab.id),
      detached.tabs.map((item) => item.tab.id),
      'Return replaces the empty placeholder and preserves order',
    )
    assert.equal(returned.tabs.find((tab) => tab.id === 'teams').pinned, true)
    assert.equal(returned.tabs.find((tab) => tab.id === 'teams').keepAwake, false)
    assert.ok(returned.tabs.find((tab) => tab.id === 'outlook').settledAt)
    await page.waitForFunction(() => {
      const sync = window.calls.findLast((call) => call.action === 'sync-tabs')
      return sync?.persisted === true && sync.tabs.length === 4
    })
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
async function checkThreadBrowserProfiles() {
  const page = await browser.newPage({ viewport: { width: 500, height: 850 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  try {
    await page.route('http://localhost/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<html class="dark"><body><div id="app" style="height:850px"></div></body></html>',
      }),
    )
    await page.goto('http://localhost/')
    await page.evaluate(() => {
      window.fixtureThreadSidebar = true
    })
    for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
      file.endsWith('.css'),
    )) {
      await page.addStyleTag({
        content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
      })
    }
    await page.addScriptTag({ content: built.outputFiles[0].text })
    const profiles = page.getByRole('combobox', { name: 'Switch browser profile', exact: true })
    await profiles.click()
    await page.getByRole('option', { name: /Local Work/ }).click()
    await page
      .getByLabel('Preview URL', { exact: true })
      .fill('http://localhost:3000/thread-profile')
    await page.getByRole('button', { name: 'Go to address', exact: true }).click()
    await page.waitForFunction(() =>
      window.calls.some((call) => call.action === 'show' && call.profileId === 'local-work'),
    )
    const normal = await page.evaluate(() =>
      window.calls.findLast((call) => call.action === 'show'),
    )
    assert.match(normal.key, /target:/)
    await page.getByRole('button', { name: 'Extensions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Manage extensions', exact: true }).click()
    await page.getByRole('dialog', { name: 'Browser extensions', exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.extensionCalls.at(-1).profileId), 'local-work')
    await page.keyboard.press('Escape')
    await page
      .getByRole('button', { name: 'Website permissions and site data', exact: true })
      .click()
    await page.waitForFunction(
      (key) => window.calls.some((call) => call.action === 'site-permissions' && call.key === key),
      normal.key,
    )
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Browser options', exact: true }).click()
    await page.getByRole('button', { name: 'New browser tab options', exact: true }).click()
    await page.getByRole('menuitem', { name: 'New private tab', exact: true }).click()
    await page
      .getByLabel('Preview URL', { exact: true })
      .fill('http://localhost:3000/thread-private')
    await page.getByRole('button', { name: 'Go to address', exact: true }).click()
    await page.waitForFunction(() =>
      window.calls.some((call) => call.action === 'show' && call.url.includes('thread-private')),
    )
    const privateShow = await page.evaluate(() =>
      window.calls.findLast(
        (call) => call.action === 'show' && call.url.includes('thread-private'),
      ),
    )
    assert.match(privateShow.profileId, /^private-/)
    assert.equal(await profiles.isDisabled(), true)
    assert.equal(await page.getByRole('button', { name: 'Extensions', exact: true }).count(), 0)
    assert.equal(
      await page.evaluate(() => Object.values(localStorage).join('').includes('thread-private')),
      false,
    )
    await page.getByRole('button', { name: /Close tab.*thread-private/ }).click()
    await page.waitForFunction(
      (key) => window.calls.some((call) => call.action === 'close' && call.key === key),
      privateShow.key,
    )
    assert.match((await profiles.getAttribute('title')) ?? '', /Local Work/)
    await page.getByRole('button', { name: 'Extensions', exact: true }).waitFor()
    // A localhost link belongs to the remote thread. Its computer has its own profile catalog.
    await page.evaluate(async () => {
      window.setCleanup({
        browserProfiles: [
          { id: 'default', name: 'Local Default' },
          { id: 'local-work', name: 'Local Work', linkDomains: ['localhost'] },
        ],
      })
      window.fixtureOpenLink = {
        id: 'thread-loopback',
        url: 'http://localhost:5173/demo',
        runtimeId: 'mac',
      }
      await window.fixtureStore.switchRuntime('mac')
    })
    await page.getByText(/Thread preview · Local address on Mac Studio/).waitFor({ timeout: 5000 })
    const threadOpen = await page.evaluate(() =>
      window.calls.findLast(
        (c) =>
          c.path === '/api/previews/browser/open' && c.body.url === 'http://localhost:5173/demo',
      ),
    )
    assert.equal(threadOpen?.body.profileId, 'default')
    assert.deepEqual(errors, [])
    console.log(
      'Thread sidebar shares browser containers, extension controls, site permissions and private tabs.',
    )
  } finally {
    await page.close()
  }
}
async function checkPreviewCleanupReselection() {
  const source = {
    id: 'opener',
    url: 'http://lan.local:3000/source',
    title: 'Source',
    kind: 'web',
    profileId: 'default',
  }
  const { page, errors } = await openControlledBrowser({ tabs: [source], active: source.id })
  page.setDefaultTimeout(6000)
  try {
    await page.waitForFunction(() => window.calls.some((call) => call.action === 'show'))
    await page.evaluate(async () => {
      const openerKey = window.calls.find((call) => call.action === 'show').key
      window.holdTabActivity = true
      window.createdTabs.push(
        ...['retained-preview', 'discarded-preview', 'foreground-preview'].map((key) => ({
          key,
          url: 'http://lan.local:3000/' + key,
          profileId: 'default',
          active: true,
          openerKey,
        })),
      )
      await window.pollBrowser()
    })
    await page.waitForFunction(() => window.finishTabActivity)
    const retainedId = await page.evaluate(
      () => window.controlledTabs.find((tab) => tab.url.endsWith('/retained-preview')).id,
    )
    await page.evaluate(async (id) => {
      window.onControlSelection = (selected) => {
        if (selected !== id) return
        window.holdTabActivity = false
        window.finishTabActivity()
      }
      window.focusedTabKey = 'retained-preview'
      await window.pollBrowser()
    }, retainedId)
    await page.waitForFunction(() =>
      window.calls.some((call) => call.action === 'close' && call.key === 'discarded-preview'),
    )
    assert.equal(
      await page.evaluate(() =>
        window.calls.some((call) => call.action === 'close' && call.key === 'retained-preview'),
      ),
      false,
      'A stale activity response must never send Close for the reselected preview',
    )
    assert.equal(await page.evaluate(() => window.controlActive), retainedId)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
async function checkRemotePreviewCleanup() {
  const source = { id: 'source', url: '', title: '', kind: 'web', profileId: 'default' }
  const { page, errors } = await openControlledBrowser(
    { tabs: [source], active: source.id },
    {
      fixtureIdleClose: true,
    },
  )
  try {
    await page.waitForFunction(() => window.controlledTabs?.length === 1)
    await page.evaluate(() => {
      const previews = ['playing-preview', 'idle-preview', 'reselected-preview'].map((id) => ({
        id,
        url: 'http://mac.local/' + id,
        title: id,
        kind: 'remote',
        runtimeId: 'mac',
        profileId: 'default',
        previewOf: 'source',
      }))
      window.setControlledTabs((tabs) => [...tabs, ...previews])
    })
    await page.waitForFunction(() =>
      ['playing-preview', 'idle-preview', 'reselected-preview'].every(
        (id) => window.idleCloseReplies?.[id],
      ),
    )
    assert.equal(await page.evaluate(() => window.controlledTabs.length), 4)
    assert.deepEqual(
      await page.evaluate(() =>
        window.calls.filter(
          (entry) => entry.path?.endsWith('/activity') && entry.body.tabId.endsWith('-preview'),
        ),
      ),
      [],
    )
    await page.evaluate(() => {
      window.fixtureWorkspaceControl.focusTabId = 'reselected-preview'
      window.renderBrowser()
    })
    await page.getByRole('status').filter({ hasText: 'Opening tab…' }).waitFor()
    assert.equal(
      await page.evaluate(
        () =>
          window.calls.filter((entry) => entry.path?.endsWith('/close') && entry.body.whenIdle)
            .length,
      ),
      3,
    )
    assert.equal(
      await page.locator('iframe').count(),
      0,
      'The selected viewer attaches after the old close finishes',
    )
    await page.evaluate(() => {
      window.idleCloseReplies['playing-preview']({ ok: true, kept: true })
      window.idleCloseReplies['idle-preview']({ ok: true })
      window.idleCloseReplies['reselected-preview']({ ok: true })
    })
    await page.waitForFunction(() => {
      const playing = window.controlledTabs.find((tab) => tab.id === 'playing-preview')
      return (
        playing &&
        !playing.previewOf &&
        window.controlledTabs.some((tab) => tab.id === 'reselected-preview' && !tab.previewOf) &&
        !window.controlledTabs.some((tab) => tab.id === 'idle-preview')
      )
    })
    await page.locator('iframe').waitFor()
    assert.equal(await page.evaluate(() => window.controlActive), 'reselected-preview')

    await page.evaluate(() => {
      window.setControlledTabs((tabs) => [
        ...tabs,
        ...['settled-idle', 'settled-playing', 'settled-reselected'].map((id) => ({
          id,
          url: 'http://mac.local/' + id,
          title: id,
          kind: 'remote',
          runtimeId: 'mac',
          profileId: 'default',
          visitedAt: Date.now() - 180000,
          settledAt: Date.now() - 180000,
        })),
      ])
    })
    await page.waitForFunction(() =>
      window.controlledTabs.some((tab) => tab.id === 'settled-reselected'),
    )
    await page.evaluate(() => window.setCleanup({ browserCloseSettledMinutes: 1 }))
    await page.waitForFunction(
      () =>
        window.calls.filter(
          (entry) => entry.path?.endsWith('/close') && entry.body.tabId.startsWith('settled-'),
        ).length >= 3,
    )
    assert.deepEqual(
      await page.evaluate(() =>
        window.calls
          .filter(
            (entry) => entry.path?.endsWith('/close') && entry.body.tabId.startsWith('settled-'),
          )
          .map((entry) => [entry.body.tabId, entry.body.whenIdle]),
      ),
      [
        ['settled-idle', true],
        ['settled-playing', true],
        ['settled-reselected', true],
      ],
    )
    await page.evaluate(() => {
      if (!window.controlledTabs.some((tab) => tab.id === 'settled-idle'))
        throw Error('Settled tab disappeared before its close reply')
      window.fixtureWorkspaceControl.focusTabId = 'settled-reselected'
      window.renderBrowser()
    })
    await page.getByRole('status').filter({ hasText: 'Opening tab…' }).waitFor()
    await page.evaluate(() => {
      window.idleCloseReplies['settled-playing']({ ok: true, kept: true })
      window.idleCloseReplies['settled-idle']({ ok: true })
      window.idleCloseReplies['settled-reselected']({ ok: true })
    })
    await page.waitForFunction(
      () =>
        window.controlActive === 'settled-reselected' &&
        window.controlledTabs.some((tab) => tab.id === 'settled-playing') &&
        window.controlledTabs.some((tab) => tab.id === 'settled-reselected' && !tab.settledAt) &&
        !window.controlledTabs.some((tab) => tab.id === 'settled-idle'),
    )
    await page.waitForFunction(() =>
      window.calls.some(
        (entry) => entry.path?.endsWith('/open') && entry.body.tabId === 'settled-reselected',
      ),
    )
    await page.locator('iframe[title="Host browser"]').filter({ visible: true }).first().waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
async function checkLoopbackForwards() {
  const local = {
    id: 'local',
    kind: 'web',
    profileId: 'default',
    title: 'Local',
    url: 'http://localhost:5173/',
    runtimeId: 'runtime',
  }
  const remote = {
    id: 'mac-tab',
    kind: 'remote',
    profileId: 'default',
    title: 'Remote',
    url: 'http://localhost:5173/demo?q=one#anchor',
    runtimeId: 'mac',
  }
  const { page, errors } = await openControlledBrowser({ active: remote.id, tabs: [remote, local] })
  try {
    page.setDefaultTimeout(7500)
    await page.getByText('Local address on Mac Studio', { exact: true }).waitFor()
    const start = page.getByRole('button', { name: 'Forward :5173 locally' })
    await page.evaluate(() => {
      window.forwards = []
      window.dovoCopyText = async (text) => {
        window.copiedLocal = text
      }
      window.dovo = {
        listPortForwards: async () => window.forwards,
        startPortForward: async ({ token, address, ...params }) => {
          window.selectedComputer = [
            address,
            token,
            params.runtimeId,
            params.remoteHost,
            params.remotePort,
          ]
          const entry = {
            ...params,
            localPort: 48512,
            status: 'listening',
            activeConnections: 0,
            id: 'listener',
          }
          window.forwards.push(entry)
          return entry
        },
        stopPortForward: async (id) => {
          window.forwards = window.forwards.filter((entry) => entry.id !== id)
          return true
        },
      }
      window.renderBrowser()
    })
    assert.equal(await start.count(), 0, 'Older runtimes have no forwarding control')
    await page.evaluate(() => {
      const mac = window.fixtureStore.runtimes.find((item) => item.profile.id === 'mac')
      mac.snapshot.previewTunnelSupported = true
      mac.snapshot.previewTunnelLocalhostSupported = true
      window.renderBrowser()
    })
    await start.click()
    assert.deepEqual(await page.evaluate(() => window.selectedComputer), [
      'http://mac.local',
      'paired-mac-token-at-least-20-characters',
      'mac',
      'localhost',
      5173,
    ])
    await page.getByText('Listening locally · remote untested').first().waitFor()
    const attempt = async (outcome) =>
      page.evaluate((outcome) => {
        window.forwards[0].lastAttempt = { outcome, at: new Date().toISOString() }
      }, outcome)
    await attempt('no-response')
    await page
      .getByText(/No remote response/)
      .first()
      .waitFor()
    await attempt('responded')
    await page
      .getByText(/Remote replied/)
      .first()
      .waitFor()
    const copy = page.getByRole('button', { name: 'Copy local URL on port 48512' })
    await copy.click()
    assert.equal(
      await page.evaluate(() => window.copiedLocal),
      'http://127.0.0.1:48512/demo?q=one#anchor',
    )
    const navigate = async (url) => {
      await page.evaluate((url) => {
        const frame = document.querySelector('iframe[title="Host browser"]')
        frame.contentWindow.postMessage({ type: 'input', input: { type: 'navigate', url } }, '*')
      }, url)
    }
    await navigate('http://127.0.0.2:5173/')
    await copy.waitFor({ state: 'detached' })
    assert.equal(await start.count(), 0)
    await navigate('http://[::1]:5174/')
    await page.getByRole('button', { name: 'Forward :5174 locally' }).waitFor()
    await navigate(remote.url)
    await copy.waitFor()
    await page.getByRole('button', { name: 'Stop forwarding', exact: true }).click()
    await start.waitFor()
    assert.deepEqual(await page.evaluate(() => window.forwards), [])
    await page.evaluate(() => {
      const mac = window.fixtureStore.runtimes.find((item) => item.profile.id === 'mac')
      delete mac.snapshot.previewTunnelLocalhostSupported
      window.renderBrowser()
    })
    await start.click()
    await copy.waitFor()
    assert.equal(await page.evaluate(() => window.selectedComputer[3]), '127.0.0.1')
    await navigate('https://example.test/')
    await copy.waitFor({ state: 'detached' })
    await page.getByLabel('Browser options', { exact: true }).click()
    await page.getByRole('button', { name: 'Stop forward on port 48512' }).click()
    assert.deepEqual(await page.evaluate(() => window.forwards), [])
    assert.deepEqual(errors, [])
    console.log(
      'Remote owner, loopback addressing, copied URL, navigation, stop and old-runtime fallback passed.',
    )
  } finally {
    await page.close()
  }
}
const errors = []
async function checkBrowserPane() {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(10000)
  await page.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html class="dark"><body style="margin:0"><div id="app" style="height:800px"></div></body></html>',
    }),
  )
  await page.goto('http://localhost/')
  const loadStyles = async () => {
    for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
      file.endsWith('.css'),
    ))
      await page.addStyleTag({
        content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
      })
  }
  await loadStyles()
  await page.addScriptTag({ content: built.outputFiles[0].text })
  // Direct BrowserPane coverage deliberately bypasses the experimental BrowserView gate.
  await page.getByLabel('Preview URL', { exact: true }).waitFor()
  await page.getByText(/Browser workspace · This device/).waitFor({ state: 'hidden' })
  const recent = page.getByRole('complementary', { name: 'Recent browser tabs' })
  const preview = page.getByRole('region', { name: 'Link preview', exact: true })
  if (!(await recent.isVisible())) throw new Error('Missing vertical tab list')
  const url = page.getByLabel('Preview URL', { exact: true })
  await url.fill('http://localhost:3000')
  await url.press('Enter')
  await page.getByText(/^Local address on /).waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.calls.some((call) => call.action === 'show'))
  if (
    (await page.evaluate(() => window.calls.find((call) => call.action === 'show'))).url !==
    'http://localhost:3000/'
  )
    throw new Error('Local tab rewrote localhost to runtime')
  const initialTabId = await page.evaluate(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).active,
  )
  assert.equal(
    await page.evaluate(() => window.calls.find((call) => call.action === 'show').key),
    `studio:browser:main:${initialTabId}`,
    'Native session key includes its window and tab',
  )
  const nativeAction = (action) =>
    page.waitForFunction(
      (action) =>
        window.calls.filter((call) => ['show', 'hide'].includes(call.action)).at(-1)?.action ===
        action,
      action,
    )
  assert.deepEqual(
    await page.evaluate(() => {
      const tab = {
        id: 'one',
        url: 'https://example.test',
        title: 'Example',
        profileId: 'default',
        kind: 'web',
      }
      const privateTab = {
        ...tab,
        id: 'secret',
        profileId: 'private-00000000-0000-4000-8000-000000000009',
        url: 'https://secret.test',
      }
      const other = { ...tab, id: 'other-profile', profileId: 'work' }
      const saved = { ...tab, id: 'saved', url: 'https://saved.test' }
      return {
        normal: window
          .addressSuggestions('', [tab, privateTab, other], [tab, saved], [saved], 'default')
          .map((s) => [s.tab.id, s.source]),
        private: window
          .addressSuggestions(
            '',
            [tab, privateTab],
            [saved],
            [saved],
            'private-00000000-0000-4000-8000-000000000009',
          )
          .map((s) => s.tab.id),
        search: window.addressSuggestions('saved', [], [saved], [], 'default').map((s) => s.source),
      }
    }),
    {
      normal: [
        ['one', 'Tab'],
        ['other-profile', 'Tab'],
        ['saved', 'Bookmark'],
      ],
      private: ['secret'],
      search: ['Bookmark'],
    },
  )
  // Native page utilities remain reachable from chrome and keyboard.
  await page.keyboard.press('Control+=')
  await page.waitForFunction(() =>
    window.calls.some((call) => call.action === 'zoom' && call.direction === 'in'),
  )
  await page.keyboard.press('Control+0')
  await page.keyboard.press('Control+p')
  await page.waitForFunction(() => window.calls.some((call) => call.action === 'print'))
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  assert.equal(
    await page.getByRole('button', { name: 'Reset zoom', exact: true }).innerText(),
    '125%',
  )
  await page.getByText('Tab & page actions', { exact: true }).click()
  await page.getByRole('button', { name: 'Save as PDF…', exact: true }).click()
  await page.waitForFunction(() => window.calls.some((call) => call.action === 'save-pdf'))
  await page.getByText('Tab & page actions', { exact: true }).click()
  mkdirSync(root + 'work/browser-page-tools', { recursive: true })
  await page
    .getByRole('dialog', { name: 'Browser settings', exact: true })
    .evaluate((node) => (node.scrollTop = 0))
  // The fixture uses a red native frame to detect occlusion; keep design captures neutral.
  const captureStyle = await page.addStyleTag({
    content: 'img[aria-hidden][src^="data:image/png"] { filter: grayscale(1) brightness(0.12); }',
  })
  await page.screenshot({ path: root + 'work/browser-page-tools/browser-settings.png' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.waitForFunction(
      () => document.querySelector('.studio-browser-toolbar')?.dataset.compact === 'true',
    )
    const addressWidth = (await url.boundingBox()).width
    assert.ok(
      addressWidth >= 100,
      `The address stays readable at ${width}px (${addressWidth}px available)`,
    )
    assert.ok(await recent.isVisible(), 'The tab list remains reachable')
    const settings = page.getByRole('dialog', { name: 'Browser settings', exact: true })
    const toolbar = page.getByRole('form', { name: 'Browser navigation', exact: true })
    assert.ok((await toolbar.boundingBox()).height <= 60, 'Browser navigation fits in one row')
    for (const name of ['Back', 'Reload', 'Browser options'])
      assert.ok(await toolbar.getByRole('button', { name, exact: true }).isVisible())
    await settings.getByRole('combobox', { name: 'Profile for this tab' }).waitFor()
    await settings.getByRole('button', { name: 'Downloads', exact: true }).waitFor()
    await page.waitForFunction(() => {
      const rect = document
        .querySelector('[aria-label="Browser settings"]')
        ?.getBoundingClientRect()
      return rect && rect.x >= 0 && rect.right <= innerWidth
    })
    const bounds = await settings.boundingBox()
    assert.ok(
      bounds && bounds.x >= 0 && bounds.x + bounds.width <= width,
      'Browser settings fit narrow windows',
    )
    assert.equal(
      await settings.evaluate((node) => node.scrollWidth > node.clientWidth),
      false,
      'Browser settings have no horizontal overflow',
    )
    await settings.getByRole('button', { name: 'Print…', exact: true }).scrollIntoViewIfNeeded()
    await settings.evaluate((node) => (node.scrollTop = 0))
    await page.screenshot({
      path: root + 'work/browser-page-tools/browser-settings-' + width + '.png',
    })
    if (width === 320) {
      await settings.getByRole('button', { name: 'Downloads', exact: true }).click()
      const downloads = page.getByRole('dialog', { name: 'Downloads', exact: true })
      await downloads.waitFor()
      await downloads.getByRole('button', { name: 'Close', exact: true }).click()
      await downloads.waitFor({ state: 'hidden' })
    }
  }
  await page.setViewportSize({ width: 1200, height: 800 })
  await captureStyle.evaluate((node) => node.remove())
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    window.fixtureDownloads = [
      {
        id: 1,
        url: 'https://example.test/file.zip',
        filename: '/Downloads/file.zip',
        state: 'in_progress',
        paused: false,
        canResume: true,
        bytesReceived: 1024,
        totalBytes: 4096,
        exists: false,
      },
      {
        id: 2,
        url: 'https://example.test/done.pdf',
        filename: '/Downloads/done.pdf',
        state: 'complete',
        paused: false,
        canResume: false,
        bytesReceived: 4096,
        totalBytes: 4096,
        exists: true,
      },
      {
        id: 3,
        url: 'https://example.test/failed.zip',
        filename: '/Downloads/failed.zip',
        state: 'interrupted',
        paused: false,
        canResume: false,
        bytesReceived: 0,
        totalBytes: 4096,
        exists: false,
      },
    ]
  })
  await page.getByRole('button', { name: 'Downloads', exact: true }).click()
  const downloadsDialog = page.getByRole('dialog', { name: 'Downloads', exact: true })
  await downloadsDialog.waitFor()
  await page.evaluate(() => window.pollBrowser())
  await downloadsDialog.getByText('file.zip', { exact: true }).waitFor()
  await page.screenshot({ path: root + 'work/browser-page-tools/downloads.png' })
  for (const name of [
    'Pause',
    'Cancel',
    'Open',
    'Show in folder',
    'Retry',
    'Open Downloads folder',
  ]) {
    await downloadsDialog.getByRole('button', { name, exact: true }).click()
    const operation = {
      Pause: 'pause',
      Cancel: 'cancel',
      Open: 'open',
      'Show in folder': 'reveal',
      Retry: 'retry',
      'Open Downloads folder': 'folder',
    }[name]
    await page.waitForFunction(
      (operation) =>
        window.calls.some((call) => call.action === 'downloads' && call.operation === operation),
      operation,
    )
  }
  const requireScan = downloadsDialog.getByRole('checkbox', { name: /Require a local scan/ })
  await requireScan.check()
  await page.waitForFunction(() => window.requireScan === true)
  await downloadsDialog.getByRole('button', { name: 'Scan file' }).click()
  await downloadsDialog.getByText(/Threat detected. Opening blocked/).waitFor()
  assert.equal(await downloadsDialog.getByRole('button', { name: 'Open', exact: true }).count(), 0)
  await requireScan.uncheck()
  await page.waitForFunction(() => window.requireScan === false)
  await page.keyboard.press('Escape')
  await url.focus()
  await url.fill('localhost')
  const suggestions = page.getByRole('listbox', { name: 'Address suggestions' })
  await suggestions.waitFor()
  assert.ok(
    await suggestions.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + 10))
    }),
    'Address suggestions must receive pointer input above the browser page',
  )
  await nativeAction('hide')
  await page.setViewportSize({ width: 480, height: 800 })
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Address suggestions"]').getBoundingClientRect().width >
      150,
  )
  const suggestionBounds = await suggestions.boundingBox()
  assert.ok(
    suggestionBounds.x >= 0 && suggestionBounds.x + suggestionBounds.width <= 480,
    'Address suggestions fit a narrow browser',
  )
  await page.screenshot({ path: root + 'work/browser-page-tools/address-suggestions.png' })
  await page.setViewportSize({ width: 1200, height: 800 })
  await page.keyboard.press('ArrowDown')
  assert.equal(await suggestions.getByRole('option', { selected: true }).count(), 1)
  const tabCountBeforeSuggestion = await page.evaluate(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.length,
  )
  await page.keyboard.press('Enter')
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.length,
    ),
    tabCountBeforeSuggestion,
    'Choosing an address navigates without duplicating the tab',
  )
  await url.focus()
  await url.fill('no-such-suggestion-xyz')
  await suggestions
    .getByRole('option', { selected: true })
    .filter({ hasText: 'Search with Google' })
    .waitFor()
  await url.fill('example.com/my notes')
  await suggestions
    .getByRole('option', { selected: true })
    .filter({ hasText: 'Go to website' })
    .waitFor()
  await suggestions
    .getByRole('option')
    .filter({ hasText: 'https://example.com/my%20notes' })
    .waitFor()
  await suggestions.getByRole('option').filter({ hasText: 'Search Google for' }).click()
  await page.waitForFunction(() =>
    window.calls.some(
      (call) =>
        call.action === 'show' &&
        call.url === 'https://www.google.com/search?q=example.com%2Fmy%20notes',
    ),
  )
  await url.fill('http://localhost:3000/')
  await url.press('Enter')
  await page.keyboard.press('Escape')
  await url.blur()
  // The find bar owns keyboard focus without hiding/replacing the native page.
  await page.keyboard.press('Control+f')
  const findField = page.getByRole('textbox', { name: 'Find on page', exact: true })
  await findField.waitFor()
  await findField.fill('world')
  await page
    .getByRole('search', { name: 'Find on page' })
    .getByRole('status')
    .filter({ hasText: '1/3' })
    .waitFor()
  mkdirSync(root + 'work/browser-page-tools', { recursive: true })
  await page.screenshot({ path: root + 'work/browser-page-tools/find.png' })
  await page.setViewportSize({ width: 390, height: 800 })
  assert.equal(
    await page
      .getByRole('search', { name: 'Find on page' })
      .evaluate((node) => node.scrollWidth <= node.clientWidth),
    true,
    'Find controls wrap without horizontal overflow',
  )
  await page.screenshot({ path: root + 'work/browser-page-tools/find-narrow.png' })
  await page.setViewportSize({ width: 1200, height: 800 })
  await page.getByRole('button', { name: 'Use regular expression', exact: true }).click()
  await page.getByRole('button', { name: 'Match case', exact: true }).click()
  await findField.fill('world|page')
  await findField.press('Enter')
  await page.waitForFunction(() =>
    window.calls.some(
      (c) =>
        c.action === 'find' &&
        c.text === 'world|page' &&
        c.regex &&
        c.matchCase &&
        c.direction === 'next',
    ),
  )
  await findField.press('Shift+Enter')
  await page.waitForFunction(() =>
    window.calls.some((c) => c.action === 'find' && c.direction === 'previous'),
  )
  await findField.fill('[')
  await page
    .getByRole('alert')
    .filter({ hasText: /regular expression/ })
    .waitFor()
  await findField.fill('world')
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="Find on page"] [role="alert"]'),
  )
  await page.keyboard.press('Control+f')
  assert.equal(
    await findField.evaluate(
      (node) =>
        document.activeElement === node &&
        node.selectionStart === 0 &&
        node.selectionEnd === node.value.length,
    ),
    true,
  )
  await page.keyboard.press('Escape')
  await findField.waitFor({ state: 'detached' })
  await page.waitForFunction(() => window.calls.some((c) => c.action === 'stop-find' && c.focus))
  await page.evaluate(
    (key) => window.contextAction({ key, action: 'find', text: '', url: '', title: '' }),
    `studio:browser:main:${initialTabId}`,
  )
  await findField.waitFor()
  await page.evaluate(
    (key) => window.contextAction({ key, action: 'close-find', text: '', url: '', title: '' }),
    `studio:browser:main:${initialTabId}`,
  )
  await findField.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await page.getByRole('button', { name: 'Find on page', exact: true }).click()
  await findField.waitFor()
  assert.equal(await findField.evaluate((node) => document.activeElement === node), true)
  await page.getByRole('button', { name: 'Close find', exact: true }).click()
  await findField.waitFor({ state: 'detached' })
  await nativeAction('show')
  assert.equal(
    await page.getByRole('button', { name: 'Picture-in-Picture', exact: true }).count(),
    0,
  )
  const localRow = recent.getByRole('button', { name: /localhost:3000/ }).first()
  await localRow.click({ button: 'right' })
  await page.getByRole('menuitemcheckbox', { name: 'Keep awake', exact: true }).click()
  await page.waitForFunction(() => window.calls.some((c) => c.action === 'keep-awake' && c.enabled))
  assert.equal(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
          (t) => t.id === JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).active,
        ).keepAwake,
    ),
    true,
  )
  await localRow.click({ button: 'right' })
  assert.equal(
    await page
      .getByRole('menuitemcheckbox', { name: 'Keep awake', exact: true })
      .getAttribute('aria-checked'),
    'true',
  )
  await page.getByRole('menuitemcheckbox', { name: 'Keep awake', exact: true }).click()
  await page.waitForFunction(
    () => window.calls.findLast((c) => c.action === 'keep-awake')?.enabled === false,
  )
  await page.mouse.move(1190, 790)
  await nativeAction('show')
  await page.evaluate(async () => {
    window.createdTabs.push({
      key: 'notification-other-tab',
      url: 'http://localhost:3000/notify',
      profileId: 'local-work',
      active: false,
    })
    window.focusedTabKey = 'notification-other-tab'
    await window.pollBrowser()
  })
  await recent.getByRole('button', { name: /^localhost:3000\/notify Local/ }).waitFor()
  assert.equal(
    await recent
      .getByRole('button', { name: /^localhost:3000\/notify Local/ })
      .getAttribute('aria-current'),
    'page',
  )
  await page.evaluate(async () => {
    window.closedTabs.push('notification-other-tab')
    await window.pollBrowser()
  })
  // External/Studio link requests choose the matching local profile before creating a page.
  await page.evaluate(() => {
    window.setCleanup({
      browserProfiles: [
        { id: 'default', name: 'Local Default' },
        { id: 'local-work', name: 'Local Work', linkDomains: ['teams.microsoft.com'] },
      ],
    })
    window.fixtureOpenLink = { id: 'routed-studio-link', url: 'https://teams.microsoft.com/call' }
    window.renderBrowser()
  })
  await page.waitForFunction(() =>
    window.calls.some(
      (c) =>
        c.action === 'show' &&
        c.url === 'https://teams.microsoft.com/call' &&
        c.profileId === 'local-work',
    ),
  )
  await page.evaluate(async () => {
    window.closedTabs.push(
      window.calls.findLast(
        (c) => c.action === 'show' && c.url === 'https://teams.microsoft.com/call',
      ).key,
    )
    await window.pollBrowser()
    window.fixtureOpenLink = undefined
    window.renderBrowser()
  })
  await nativeAction('show')
  // Overlay controls use the live native page. They must not request an image.
  const capturesBefore = await page.evaluate(
    () => window.calls.filter((c) => c.action === 'screenshot').length,
  )
  await page.getByRole('button', { name: 'Extensions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Manage extensions', exact: true }).waitFor()
  await nativeAction('hide')
  assert.equal(await page.locator('img[aria-hidden]').count(), 0)
  assert.equal(
    await page.evaluate(() => window.calls.filter((c) => c.action === 'screenshot').length),
    capturesBefore,
  )
  assert.equal(await page.evaluate(() => window.frameSubscriptions().length), 0)
  await page.getByRole('menuitem', { name: 'Manage extensions', exact: true }).click()
  const extensionsDialog = page.getByRole('dialog', { name: 'Browser extensions' })
  await extensionsDialog.waitFor()
  await nativeAction('hide')
  await extensionsDialog.getByRole('button', { name: 'Close', exact: true }).click()
  await nativeAction('show')
  await recent.getByRole('button', { name: 'New browser tab options', exact: true }).click()
  await page.getByRole('menuitem', { name: 'New browser window', exact: true }).click()
  await page.waitForFunction(
    () => window.calls.filter((call) => call.openBrowserWindow).length === 1,
  )
  assert.equal(
    await page.evaluate(() => window.calls.filter((call) => call.openBrowserWindow).length),
    1,
    'New window bridge called exactly once',
  )
  await page.getByRole('menu').waitFor({ state: 'hidden' })
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  // Exercise the production DOM extractor, rather than a fixture implementation.
  const extracted = await page.evaluate(() => {
    const fixture = document.createElement('section')
    document.activeElement?.blur()
    fixture.style.whiteSpace = 'pre-wrap'
    fixture.innerHTML = '<p></p><textarea></textarea><input type="password">'
    document.body.append(fixture)
    const paragraph = fixture.querySelector('p')
    const textarea = fixture.querySelector('textarea')
    const password = fixture.querySelector('input')
    const literal = '  Literal <tag> & spaces\nSecond line  '
    paragraph.textContent = literal
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
    const documentText = window.selectedBrowserText()
    getSelection().removeAllRanges()
    textarea.value = literal
    textarea.focus()
    textarea.setSelectionRange(2, literal.length - 2)
    const textareaText = window.selectedBrowserText()
    password.value = 'private-password'
    password.focus()
    password.select()
    const passwordText = window.selectedBrowserText()
    textarea.value = 'x'.repeat(32001)
    textarea.focus()
    textarea.select()
    const textareaBound = window.selectedBrowserText()
    textarea.blur()
    paragraph.textContent = 'y'.repeat(32001)
    range.selectNodeContents(paragraph)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
    const documentBound = window.selectedBrowserText()
    getSelection().removeAllRanges()
    fixture.remove()
    return { documentText, textareaText, passwordText, textareaBound, documentBound, literal }
  })
  assert.equal(extracted.documentText, extracted.literal, 'Document selection must remain literal')
  assert.equal(extracted.textareaText, extracted.literal.slice(2, -2), 'Textarea selection range')
  assert.equal(extracted.textareaBound, 'x'.repeat(32000), 'Textarea selection bound')
  assert.equal(extracted.documentBound, 'y'.repeat(32000), 'Document selection bound')
  assert.equal(
    await page.getByRole('button', { name: 'Copy selection', exact: true }).count(),
    0,
    'Page actions stay out of the toolbar',
  )
  const pageAction = async (name) => {
    const settings = page.getByRole('dialog', { name: 'Browser settings', exact: true })
    if (!(await settings.isVisible()))
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
    const more = settings.locator('details.studio-browser-more-actions')
    if ((await more.getAttribute('open')) === null) await more.locator(':scope > summary').click()
    await settings.getByRole('button', { name, exact: true }).click()
  }
  const showMenu = async () => {
    const menu = page.getByRole('dialog', { name: 'Browser settings', exact: true })
    if (!(await menu.isVisible()))
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
    return menu
  }
  for (const [name, mode] of [
    ['Open as Chrome app window', 'app'],
    ['Open in separate Chrome profile', 'browser'],
  ]) {
    await (await showMenu()).getByRole('button', { name, exact: true }).click()
    await page.waitForFunction((mode) => window.chromeMode === mode, mode)
    await page
      .getByRole('dialog', { name: 'Browser settings', exact: true })
      .waitFor({ state: 'hidden' })
  }
  const openContact = async () => {
    await (await showMenu()).getByRole('button', { name: 'Fill contact details' }).click()
    return page.getByRole('dialog', { name: 'Fill contact details' })
  }
  assert.equal(
    await (await showMenu()).getByRole('button', { name: 'Fill payment details once' }).count(),
    0,
  )
  await page.keyboard.press('Escape')
  await url.fill('!docs browser tests')
  await url.press('Enter')
  await page.waitForFunction(
    () => window.keyword?.keyword === 'docs' && window.keyword.text === 'browser tests',
  )
  await url.fill('https://checkout.example.test/')
  await url.press('Enter')
  await page.waitForFunction(() =>
    window.calls.some(
      (call) => call.action === 'show' && call.url === 'https://checkout.example.test/',
    ),
  )
  await page.keyboard.press('Escape')
  await url.blur()
  await showMenu()
  await page.getByRole('button', { name: 'Fill payment details once' }).click()
  const payment = page.getByRole('dialog', { name: 'Fill payment details' })
  await payment.getByLabel('Name on card').fill('Browser fixture')
  await payment.getByRole('button', { name: 'Fill visible fields once' }).click()
  await payment.getByText(/Filled 1 visible field/).waitFor()
  assert.equal(await payment.getByLabel('Name on card').inputValue(), '')
  await page.keyboard.press('Escape')
  await url.fill('http://localhost:3000/')
  await url.press('Enter')
  await url.blur()
  await (await showMenu()).getByRole('button', { name: 'Web apps', exact: true }).click()
  const apps = page.getByRole('dialog', { name: 'Web apps', exact: true })
  const appAction = (name) => apps.getByRole('button', { name, exact: true }).click()
  await appAction('Check this site')
  await appAction('Install in Dovo')
  await appAction('Launch')
  assert.equal(await page.evaluate(() => window.launched.url), 'http://localhost:3000/home')
  await appAction('Remove')
  await apps.getByText('App removed. Chrome data was kept.').waitFor()
  await appAction('Check this site')
  await appAction('Install on computer')
  await apps.getByText('Installed. Open the app from your computer’s app launcher.').waitFor()
  await page.evaluate(() => {
    window.cancelWebApp = true
  })
  await appAction('Check this site')
  await appAction('Install on computer')
  await apps.getByText('Installation canceled.').waitFor()
  await appAction('Uninstall from computer')
  await apps.getByText('Uninstall canceled.').waitFor()
  await page.evaluate(() => {
    window.cancelWebApp = false
  })
  await appAction('Uninstall from computer')
  await apps.getByText('Uninstalled from this computer.').waitFor()
  await page.keyboard.press('Escape')
  const contact = await openContact()
  await contact.getByLabel('Email').fill('contact@example.test')
  assert.equal(await page.evaluate(() => window.contact), undefined)
  await contact.getByRole('button', { name: 'Fill visible fields' }).click()
  await contact.getByText(/Fields filled: 1/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.contact.fields), [
    { field: 'email', value: 'contact@example.test' },
  ])
  await contact.getByRole('button', { name: 'Done' }).click()
  await openContact()
  assert.equal(await contact.getByLabel('Email').inputValue(), 'contact@example.test')
  await contact.getByRole('button', { name: 'Clear card' }).click()
  assert.equal(await contact.getByLabel('Email').inputValue(), '')
  await contact.getByRole('button', { name: 'Done' }).click()
  await (await showMenu()).getByRole('button', { name: 'Browser task manager' }).click()
  const resources = page.getByRole('dialog', { name: 'Browser task manager' })
  await resources.getByText('PID 129 · 10.0 MB · 1.2% CPU', { exact: true }).first().waitFor()
  await page.keyboard.press('Escape')
  await (await showMenu()).getByRole('button', { name: 'Organize tabs' }).click()
  const organizer = page.getByRole('dialog', { name: 'Organize tabs' })
  await organizer.getByLabel('Tab group name').fill('Review')
  await organizer.getByRole('button', { name: 'green group' }).click()
  await organizer.getByRole('button', { name: 'Group selected (1)' }).click()
  const group = page.locator('[data-browser-tab-group="Review"]')
  await group.getByRole('button', { name: 'Collapse tab group Review' }).click()
  assert.equal(
    await group
      .getByRole('button', { name: 'Expand tab group Review' })
      .getAttribute('aria-expanded'),
    'false',
  )
  await group.getByRole('button', { name: 'Expand tab group Review' }).click()
  assert.equal(
    await group
      .getByRole('button', { name: 'Collapse tab group Review' })
      .getAttribute('aria-expanded'),
    'true',
  )
  await (await showMenu()).getByRole('button', { name: 'Organize tabs' }).click()
  await organizer.getByRole('button', { name: 'Ungroup' }).click()
  await group.waitFor({ state: 'detached' })
  await pageAction('Reader mode')
  const reader = page.getByRole('dialog', { name: 'Reader mode' })
  await reader.getByText('Article body from the local page.').waitFor()
  await reader.getByRole('button', { name: 'Larger text' }).click()
  const articleDownload = page.waitForEvent('download')
  await reader.getByRole('button', { name: 'Export .md' }).click()
  assert.match(
    readFileSync(await (await articleDownload).path(), 'utf8'),
    /Article body from the local page/,
  )
  await reader.getByRole('textbox', { name: 'Translation language' }).fill('Dutch')
  await reader.getByRole('button', { name: 'Translate…' }).click()
  await page.getByText(/Translate the following article into Dutch/).waitFor()
  await page.keyboard.press('Escape')
  const tracker = await showMenu()
  await tracker.getByRole('button', { name: 'Track page errors' }).click()
  await tracker.getByText(/3 errors tracked/).waitFor()
  await page.keyboard.press('Escape')
  await tracker.waitFor({ state: 'hidden' })
  const setImage = async (color) => {
    await page.evaluate((color) => {
      const canvas = document.createElement('canvas')
      canvas.width = 2
      canvas.height = 1
      const context = canvas.getContext('2d')
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      window.comparisonImage = canvas.toDataURL()
    }, color)
  }
  const takeSnapshot = async (color) => {
    await setImage(color)
    await pageAction('Investigate page…')
  }
  await takeSnapshot('red')
  const investigation = page.getByRole('dialog', { name: 'Add selection to a thread' })
  await investigation.getByText(/HTTP errors: 404 × 2/).waitFor()
  await investigation.getByText(/4s · 1 console · 2 network · 0 HTTP/).waitFor()
  await investigation.getByRole('button', { name: 'Save for comparison' }).click()
  await page.keyboard.press('Escape')
  await takeSnapshot('red')
  await investigation.getByRole('button', { name: 'Compare pixels' }).click()
  await investigation.getByText(/0 of 2 pixels changed/).waitFor()
  await page.keyboard.press('Escape')
  await takeSnapshot('blue')
  await investigation.getByRole('button', { name: 'Compare pixels' }).click()
  await investigation.getByText(/1 of 2 pixels changed/).waitFor()
  await investigation.getByRole('button', { name: 'Add comparison count to draft' }).click()
  await investigation.locator('blockquote').filter({ hasText: '1 of 2 pixels changed' }).waitFor()
  await investigation.getByRole('button', { name: 'Forget saved screenshot' }).click()
  await investigation.getByRole('button', { name: 'Save for comparison' }).waitFor()
  const imageData = await page.evaluate(() => window.comparisonImage)
  await investigation.getByLabel('Comparison screenshot').setInputFiles({
    name: 'second-device.png',
    mimeType: 'image/png',
    buffer: Buffer.from(imageData.split(',')[1], 'base64'),
  })
  await investigation.getByRole('button', { name: 'Compare pixels' }).click()
  await investigation
    .getByText(/0 of 2 pixels changed since the capture of an imported screenshot/)
    .waitFor()
  await investigation.getByRole('button', { name: 'Forget saved screenshot' }).click()
  await investigation.getByRole('button', { name: 'Remove screenshot' }).click()
  assert.equal(await investigation.getByRole('img').count(), 0)
  await page.keyboard.press('Escape')
  await pageAction('Replay and monitor…')
  const replay = page.getByRole('dialog', { name: 'Replay and monitor' })
  const replayAction = (name) => replay.getByRole('button', { name, exact: true }).click()
  await replayAction('Save check')
  await replay.getByRole('textbox').first().fill('/other')
  await replayAction('Load check')
  assert.notEqual(await replay.getByRole('textbox').first().inputValue(), '/other')
  await replayAction('Replay now')
  await replay.getByText(/Baseline captured/).waitFor()
  await setImage('red')
  await page.evaluate(() => {
    const schedule = window.setInterval.bind(window)
    const clear = window.clearInterval.bind(window)
    window.setInterval = (callback, ms, ...args) => {
      if (ms !== 300000) return schedule(callback, ms, ...args)
      window.advanceMonitor = callback
      return -1001
    }
    window.clearInterval = (id) => {
      if (id === -1001) delete window.advanceMonitor
      else clear(id)
    }
    window.restoreIntervals = () => {
      window.setInterval = schedule
      window.clearInterval = clear
    }
  })
  await replayAction('Every 5 min')
  await page.waitForFunction(() => !!window.advanceMonitor)
  await page.evaluate(() => window.advanceMonitor())
  await replay.getByText(/1 of 2 pixels changed/).waitFor()
  await replayAction('Stop monitoring')
  await page.waitForFunction(() => !window.advanceMonitor)
  await page.evaluate(() => window.restoreIntervals())
  await replayAction('Delete saved check')
  await replayAction('Review investigation draft')
  await investigation.locator('blockquote').filter({ hasText: '1 of 2 pixels changed' }).waitFor()
  await page.keyboard.press('Escape')
  await (await showMenu()).getByRole('button', { name: 'Stop and clear error timeline' }).click()
  await tracker.getByRole('button', { name: 'Track page errors' }).waitFor()
  await page.keyboard.press('Escape')
  await tracker.waitFor({ state: 'hidden' })
  await pageAction('Copy selection')
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    'Keep  spaces\nSecond line',
    'Clipboard must contain exact selection without source markup',
  )
  // A pending workspace sync must not block opening an unsent local draft.
  await page.evaluate(() => (window.hangFlush = window.testMainDraft = true))
  // Selection actions remain available from options and preserve an existing composer draft.
  await pageAction('Add selection to thread…')
  await page.getByRole('button', { name: 'Destination thread', exact: false }).click()
  await page.waitForFunction(() => window.savedDraft?.includes('> Keep  spaces'))
  if (
    !(await page.evaluate(() =>
      window.savedDraft.startsWith('Existing draft\n\nSource page\nhttp://localhost:3000/'),
    ))
  )
    throw new Error('Existing draft/source lost')
  if ((await page.evaluate(() => window.calls.filter((call) => call.openThread).length)) !== 1)
    throw new Error('Thread was not opened once')
  await page.evaluate(() => (window.hangFlush = window.testMainDraft = false))
  await page.evaluate(() => {
    window.testMainDraft = true
    window.contextAction({
      key: window.calls.find((call) => call.action === 'show').key,
      action: 'selection',
      text: 'Context selected text',
      url: 'https://example.com/source',
      title: 'Context page',
    })
  })
  // Native context-menu selection follows the same unsent draft flow.
  await page.getByRole('dialog', { name: 'Add selection to a thread' }).waitFor()
  await page.getByRole('combobox', { name: 'Project for new draft thread' }).click()
  await page.getByRole('option').first().click()
  await page.getByRole('button', { name: 'Create draft thread', exact: true }).click()
  await page.waitForFunction(() =>
    window.fixtureStore.workspace.tasks.some((task) => task.title === 'Context page'),
  )
  const created = await page.evaluate(() =>
    window.fixtureStore.workspace.tasks.find((task) => task.title === 'Context page'),
  )
  assert.deepEqual(created.messages, [])
  assert.equal(created.status, 'draft')
  assert.equal(created.draft.includes('> Context selected text'), true)
  assert.equal(
    await page.evaluate(() =>
      window.calls.some((call) => /send|start|queue/.test(call.path || '')),
    ),
    false,
    'Selection never sends a prompt',
  )
  await page.evaluate(() => (window.testMainDraft = false))
  await page.evaluate(() => (window.fixtureSelection = ''))
  await pageAction('Add selection to thread…')
  if (
    !(await page
      .getByRole('alert')
      .filter({ hasText: 'Select text on the page first.' })
      .isVisible())
  )
    throw new Error('Missing empty-selection feedback')
  // Each remote tab belongs to its chosen computer, independent of the active runtime.
  await recent.getByRole('button', { name: 'New browser tab options', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Mac Studio', exact: true }).click()
  await page.waitForFunction(() =>
    window.calls.some((call) => call.owner === 'mac' && call.path === '/api/previews/browser/open'),
  )
  const opened = await page.evaluate(() =>
    window.calls.find((call) => call.owner === 'mac' && call.path === '/api/previews/browser/open'),
  )
  if (opened.body.taskId !== 'studio:browser') throw new Error('Remote tab borrowed a thread')
  const remoteTab = recent.locator('button[aria-current="page"]')
  assert.match(await remoteTab.getAttribute('aria-label'), /Remote · Mac Studio/)
  assert.equal(
    await remoteTab.locator('[data-runtime-icon]').count(),
    1,
    'Tabs identify their owning computer',
  )
  // The viewer reports the opened address; navigate explicitly instead of inventing a page.
  await url.fill('http://localhost:3000/remote-page')
  await url.press('Enter')
  await page.waitForFunction(() =>
    window.browserInputs.some(
      (input) => input.type === 'navigate' && input.url === 'http://localhost:3000/remote-page',
    ),
  )
  await page.getByText('Local address on Mac Studio', { exact: true }).waitFor()
  const searchRemoteMenu = await showMenu()
  assert.equal(await searchRemoteMenu.getByRole('button', { name: 'Find on page' }).count(), 0)
  await page.evaluate(() => {
    window.fixtureStore.runtimes.find((r) => r.profile.id === 'mac').snapshot.browserFindSupported =
      true
    window.renderBrowser()
  })
  await searchRemoteMenu.getByRole('button', { name: 'Find on page' }).click()
  await findField.fill('a+b')
  const searchRemoteBar = page.getByRole('search', { name: 'Find on page' })
  await searchRemoteBar.getByText('1/2').waitFor()
  await searchRemoteBar.getByRole('button', { name: 'Next match' }).click()
  await searchRemoteBar.getByText('2/2').waitFor()
  await searchRemoteBar.getByRole('button', { name: 'Close find' }).click()
  await page.waitForFunction(
    () => window.calls.findLast((c) => c.path?.endsWith('/browser/find'))?.body.text === '',
  )
  assert.equal(
    await page.evaluate(
      () => window.calls.findLast((c) => c.path?.endsWith('/browser/find')).owner,
    ),
    'mac',
  )
  await page.getByRole('button', { name: 'Website certificate', exact: true }).click()
  const remoteCertificate = page
    .locator('iframe[title="Host browser"]')
    .filter({ visible: true })
    .contentFrame()
    .locator('body[data-certificate-opened="true"]')
  await remoteCertificate.waitFor({ state: 'attached' })
  await remoteCertificate.evaluate((body) => delete body.dataset.certificateOpened)
  await page.evaluate(() => window.studioCommands.get('browser.site-information').run())
  await remoteCertificate.waitFor({ state: 'attached' })

  await page.getByRole('button', { name: 'Back', exact: true }).waitFor()
  const opensBeforeReselect = await page.evaluate(
    () => window.calls.filter((call) => call.path === '/api/previews/browser/open').length,
  )
  await remoteTab.click()
  assert.equal(await url.isEnabled(), true, 'Reselecting the current tab preserves address entry')
  assert.equal(
    await page.getByRole('button', { name: 'Keyboard', exact: true }).isEnabled(),
    true,
    'Reselecting the current tab preserves keyboard controls',
  )
  assert.equal(
    await page.getByRole('button', { name: 'Back', exact: true }).isEnabled(),
    true,
    'Reselecting the current tab preserves navigation history',
  )
  assert.equal(
    await page.evaluate(
      () => window.calls.filter((call) => call.path === '/api/previews/browser/open').length,
    ),
    opensBeforeReselect,
    'Reselecting the current tab does not reopen its session',
  )
  await page.getByRole('combobox', { name: 'Switch browser profile' }).click()
  await page.getByRole('option', { name: /Remote Work/ }).click()
  await page.waitForFunction(() =>
    window.calls.some(
      (call) =>
        call.owner === 'mac' &&
        call.path === '/api/previews/browser/open' &&
        call.body.profileId === 'remote-work',
    ),
  )
  // A remote child retains its owner/profile and the same viewer when promoted.
  const parentFrame = page.locator('iframe[title="Host browser"]').filter({ visible: true })
  await parentFrame
    .contentFrame()
    .locator('body')
    .evaluate(() =>
      window.parent.postMessage(
        {
          channel: 'dovo-browser',
          type: 'state',
          url: 'http://localhost:3000/remote-page',
          title: 'Remote source',
          back: true,
          forward: false,
          loading: false,
          editable: false,
          createdTabs: [
            {
              id: '00000000-0000-4000-8000-000000000999',
              url: 'http://localhost:3000/remote-preview',
            },
          ],
        },
        '*',
      ),
    )
  await preview.getByRole('button', { name: 'Open in new tab', exact: true }).waitFor()
  assert.equal(await preview.getByText(/^Link preview\s*·/).count(), 0)
  await page.locator('[data-browser-preview-background] img').waitFor()
  const remoteOpenerAddress = await page
    .locator('[data-browser-preview-background]')
    .getAttribute('title')
  assert.equal(
    await url.inputValue(),
    remoteOpenerAddress,
    'Remote previews retain the opener address',
  )
  assert.equal(
    await preview.getByLabel('Link preview URL', { exact: true }).inputValue(),
    'http://localhost:3000/remote-preview',
  )
  await preview
    .getByLabel('Link preview URL', { exact: true })
    .fill('http://localhost:3000/remote-preview-edit')
  await preview.getByLabel('Link preview URL', { exact: true }).press('Enter')
  await page.waitForFunction(() =>
    window.browserInputs.some(
      (input) =>
        input.type === 'navigate' &&
        input.tabId === '00000000-0000-4000-8000-000000000999' &&
        input.url === 'http://localhost:3000/remote-preview-edit',
    ),
  )
  assert.equal(
    await url.inputValue(),
    remoteOpenerAddress,
    'Editing the remote preview must not change the opener address',
  )
  await page.evaluate(() => {
    window.fixturePageOnly = true
    window.setCleanup({ browserLinkOpening: 'tab' })
    window.renderBrowser()
  })
  await preview
    .locator('iframe[title="Host browser"]')
    .filter({ visible: true })
    .contentFrame()
    .locator('body')
    .evaluate(() =>
      window.parent.postMessage(
        {
          channel: 'dovo-browser',
          type: 'state',
          url: 'http://localhost:3000/remote-preview-edit',
          title: 'Remote preview',
          back: true,
          forward: false,
          loading: false,
          editable: false,
          createdTabs: [
            {
              id: '00000000-0000-4000-8000-000000000998',
              url: 'http://localhost:3000/other-window',
            },
          ],
        },
        '*',
      ),
    )
  const remoteChooser = page.getByRole('dialog', {
    name: 'Open link in another window',
    exact: true,
  })
  assert.equal(await remoteChooser.count(), 0, 'Remote links also preview before choosing a window')
  await preview.getByRole('button', { name: 'Open in another window', exact: true }).click()
  await remoteChooser.getByRole('button', { name: 'Main window', exact: true }).click()
  await remoteChooser.waitFor({ state: 'detached' })
  const remoteTransfer = await page.evaluate(() =>
    window.calls.findLast((command) => command.action === 'move-tab'),
  )
  assert.equal(remoteTransfer.targetMain, true)
  assert.equal(remoteTransfer.tab.runtimeId, 'mac')
  assert.equal(remoteTransfer.tab.profileId, 'remote-work')
  assert.equal(remoteTransfer.tab.id, '00000000-0000-4000-8000-000000000998')
  assert.equal(
    await preview.getByLabel('Link preview URL', { exact: true }).inputValue(),
    'http://localhost:3000/remote-preview-edit',
    'The active preview stays open',
  )
  await page.evaluate(() => {
    window.fixturePageOnly = false
    window.setCleanup({ browserLinkOpening: undefined })
    window.renderBrowser()
  })
  const remotePreviewFrame = preview
    .locator('iframe[title="Host browser"]')
    .filter({ visible: true })
  await remotePreviewFrame.waitFor()
  await remotePreviewFrame.evaluate((frame) => (frame.dataset.previewIdentity = 'retained-viewer'))
  const remoteOpens = await page.evaluate(
    () => window.calls.filter((call) => call.path === '/api/previews/browser/open').length,
  )
  await preview.getByRole('button', { name: 'Open in new tab', exact: true }).click()
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.some(
      (tab) =>
        tab.id === '00000000-0000-4000-8000-000000000999' &&
        tab.runtimeId === 'mac' &&
        tab.profileId === 'remote-work',
    ),
  )
  assert.equal(
    await page.locator('iframe[data-preview-identity="retained-viewer"]').count(),
    1,
    'Promotion retains remote iframe identity',
  )
  assert.equal(
    await page.evaluate(
      () => window.calls.filter((call) => call.path === '/api/previews/browser/open').length,
    ),
    remoteOpens,
    'Promotion does not reconnect remote page',
  )
  await page.keyboard.press('Control+w')
  await page.waitForFunction(() =>
    window.calls.some(
      (call) =>
        call.owner === 'mac' &&
        call.path === '/api/previews/browser/close' &&
        call.body.tabId === '00000000-0000-4000-8000-000000000999' &&
        call.body.profileId === 'remote-work',
    ),
  )
  const beforeSwitch = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')),
  )
  await page.evaluate(() => {
    window.fixtureStore.activeRuntimeId = 'mac'
    window.fixtureStore.connection = window.fixtureStore.runtimes[1].profile.connection
    window.renderBrowser()
  })
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  assert.match(
    await page.getByRole('combobox', { name: 'Profile for this tab' }).innerText(),
    /Remote Work/,
  )
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  assert.deepEqual(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.map(
        ({ id, runtimeId, profileId }) => ({ id, runtimeId, profileId }),
      ),
    ),
    beforeSwitch.tabs.map(({ id, runtimeId, profileId }) => ({ id, runtimeId, profileId })),
    'Active runtime switch must preserve tab ownership and profiles',
  )
  // Switch back, then reopen this profile while a different runtime is active.
  await page.evaluate(() => {
    window.fixtureStore.activeRuntimeId = 'runtime'
    window.fixtureStore.connection = window.fixtureStore.runtimes[0].profile.connection
    window.renderBrowser()
  })
  const switchCallIndex = await page.evaluate(() => window.calls.length)
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await page.getByRole('combobox', { name: 'Profile for this tab' }).click()
  await page.getByRole('option', { name: /Remote Personal/ }).click()
  await page.waitForFunction(
    (index) =>
      window.calls
        .slice(index)
        .some(
          (call) =>
            call.owner === 'mac' &&
            call.path === '/api/previews/browser/open' &&
            call.body.profileId === 'remote-personal',
        ),
    switchCallIndex,
  )
  await page.getByRole('combobox', { name: 'Profile for this tab' }).click()
  await page.getByRole('option', { name: /Remote Work/ }).click()
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await page.waitForFunction(
    (index) =>
      window.calls
        .slice(index)
        .some(
          (call) =>
            call.owner === 'mac' &&
            call.path === '/api/previews/browser/open' &&
            call.body.profileId === 'remote-work',
        ),
    switchCallIndex,
  )
  assert.equal(
    await page.evaluate(
      (index) =>
        window.calls
          .slice(index)
          .filter((call) => call.path === '/api/previews/browser/open')
          .every((call) => call.owner === 'mac'),
      switchCallIndex,
    ),
    true,
    'Profile reopen must use the tab owner',
  )
  const rows = recent.locator('button[aria-current]')
  if (
    !(await rows
      .first()
      .getAttribute('aria-label')
      .then((text) => text.includes('Remote')))
  )
    throw new Error('Most recent tab not first')
  mkdirSync(root + 'work/shared-browser', { recursive: true })
  await page.screenshot({ path: root + 'work/shared-browser/desktop.png' })
  await page.setViewportSize({ width: 380, height: 800 })
  await page.waitForFunction(
    () => document.querySelector('.studio-browser-toolbar')?.dataset.compact === 'true',
  )
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
    throw new Error(
      'Shared browser overflows phone width: ' +
        JSON.stringify(
          await page.evaluate(() =>
            [...document.querySelectorAll('body *')]
              .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
              .map((el) => ({
                tag: el.tagName,
                cls: el.className,
                right: el.getBoundingClientRect().right,
              }))
              .slice(0, 12),
          ),
        ),
    )
  await page.screenshot({ path: root + 'work/shared-browser/narrow.png' })
  await page.setViewportSize({ width: 1200, height: 800 })
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')),
  )
  if (
    saved.tabs.length !== 2 ||
    !saved.tabs.some((tab) => tab.runtimeId === 'mac' && tab.profileId === 'remote-work')
  )
    throw new Error('Tab owner/profile not saved')
  const rowOrder = await recent
    .locator('button[aria-current], button[title]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('title')))
  const local = recent.getByRole('button', { name: /localhost:3000/ }).first()
  await local.click()
  assert.equal(
    (await recent.locator('button[aria-current]').innerText()).includes('localhost:3000'),
    true,
  )
  assert.equal(
    (await recent.locator('button[aria-current]').first().innerText()).includes('localhost:3000'),
    true,
  )
  assert.deepEqual(
    await recent
      .locator('button[aria-current], button[title]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('title'))),
    rowOrder,
    'Activity sorting preserves order on selection',
  )
  await page.reload()
  await loadStyles()
  await page.addScriptTag({ content: built.outputFiles[0].text })
  // Restoring inactive remote tabs must not launch them.
  if (
    await page.evaluate(
      () => window.calls.filter((call) => call.path === '/api/previews/browser/open').length,
    )
  )
    throw new Error('Inactive restored remote tabs launched eagerly')
  await page.waitForFunction(() => window.calls.some((call) => call.action === 'show'))
  if (
    await page.evaluate(() =>
      window.calls.some((call) => call.path === '/api/previews/browser/open'),
    )
  )
    throw new Error('Inactive remote tab launched after restored local session became ready')
  if ((await recent.locator('button[aria-current]').count()) !== 1)
    throw new Error('Restored active tab missing')
  // Daily browsing: saved remote pages must retain their source, even on another active runtime.
  const persisted = () =>
    page.evaluate(() => ({
      ...JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')),
      ...JSON.parse(localStorage.getItem('dovo.shared-browser-library.v1')),
    }))
  const selected = async () => {
    const state = await persisted()
    return state.tabs.find((tab) => tab.id === state.active)
  }
  await recent.getByRole('button', { name: /Remote.*Remote Work/ }).click()
  const source = await selected()
  await page.keyboard.press('Control+d')
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-library.v1')).bookmarks.length === 1,
  )
  await page.keyboard.press('Control+w')
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.length === 1,
  )
  await recent.getByRole('button', { name: 'Bookmarks', exact: true }).click()
  const library = page.getByRole('dialog', { name: 'Bookmarks', exact: true })
  await library.getByRole('textbox', { name: 'Search bookmarks' }).fill('no-such-page-unique')
  assert.equal(await library.getByText('No matching pages.', { exact: true }).count(), 1)
  assert.equal(await library.getByRole('region', { name: 'History', exact: true }).count(), 0)
  await library.getByRole('textbox', { name: 'Search bookmarks' }).fill('Mac Studio')
  const bookmarks = library.getByRole('region', { name: 'Bookmarks', exact: true })
  assert.equal(
    await bookmarks.getByRole('button').count(),
    3,
    'Bookmark, move and removal controls remain searchable by source',
  )
  await bookmarks.getByRole('button').first().click()
  await library.waitFor({ state: 'hidden' })
  await url.click()
  let restoredSource = await selected()
  for (const key of ['url', 'kind', 'runtimeId', 'profileId'])
    assert.equal(restoredSource[key], source[key], 'Bookmark source ' + key)
  await page.keyboard.press('Control+w')
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.length === 1,
  )
  await page.keyboard.press('Control+Shift+t')
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.length === 2,
  )
  restoredSource = await selected()
  for (const key of ['url', 'kind', 'runtimeId', 'profileId'])
    assert.equal(restoredSource[key], source[key], 'Reopened source ' + key)
  await url.click()
  await page.keyboard.press('Control+t')
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.length === 3,
  )
  const newSourceTab = await selected()
  assert.equal(newSourceTab.runtimeId, 'mac')
  assert.equal(newSourceTab.profileId, 'remote-work')
  await page.keyboard.press('Control+w')
  await recent
    .getByRole('button', { name: /Local.*Local Default/ })
    .first()
    .click()
  await page.keyboard.press('Control+l')
  assert.equal(await url.evaluate((element) => document.activeElement === element), true)
  await page.keyboard.type('react hooks')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() =>
    window.calls.some(
      (call) =>
        call.action === 'show' && call.url === 'https://www.google.com/search?q=react%20hooks',
    ),
  )
  for (const [search, expected] of [
    [{ engine: 'duckduckgo' }, 'https://duckduckgo.com/?q=caf%C3%A9%20%26%20tabs'],
    [
      { engine: 'custom', url: 'http://search.lan/find?q=%s' },
      'http://search.lan/find?q=caf%C3%A9%20%26%20tabs',
    ],
  ]) {
    await page.evaluate(
      (search) =>
        window.setCleanup({
          browserProfiles: [
            { id: 'default', name: 'Local Default', search },
            { id: 'local-work', name: 'Local Work' },
          ],
        }),
      search,
    )
    await url.fill('café & tabs')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      (expected) => window.calls.some((call) => call.action === 'show' && call.url === expected),
      expected,
    )
  }
  await page.evaluate(() =>
    window.setCleanup({
      browserProfiles: [
        { id: 'default', name: 'Local Default' },
        { id: 'local-work', name: 'Local Work' },
      ],
    }),
  )
  await page.keyboard.press('Control+r')
  await page.waitForFunction(() => window.calls.some((call) => call.action === 'reload'))
  // A menu raises the real UI; it never subscribes to image frames or paints a replacement.
  const capturesBeforeMenu = await page.evaluate(
    () => window.calls.filter((c) => c.action === 'screenshot').length,
  )
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await nativeAction('hide')
  assert.equal(await page.locator('img[aria-hidden]').count(), 0)
  assert.equal(await page.evaluate(() => window.frameSubscriptions().length), 0)
  assert.equal(
    await page.evaluate(() => window.calls.filter((c) => c.action === 'screenshot').length),
    capturesBeforeMenu,
  )
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await nativeAction('show')
  // Profile replacement must preserve the current committed address, including redirects.
  await page.evaluate(async () => {
    const show = window.calls.findLast((call) => call.action === 'show')
    window.setNativePage(show.key, {
      profileId: show.profileId,
      url: 'https://example.com/redirected?keep=1',
      title: 'Redirected',
      back: false,
      forward: false,
    })
    await window.pollBrowser()
  })
  // Simulate the native status queue consumed by production BrowserPane.
  await page.getByRole('combobox', { name: 'Switch browser profile' }).click()
  await page.getByRole('option', { name: /Local Work/ }).click()
  await page.waitForFunction(() =>
    window.calls.some((call) => call.action === 'show' && call.profileId === 'local-work'),
  )
  assert.equal(
    await page.evaluate(() => window.calls.findLast((call) => call.action === 'show').url),
    'https://example.com/redirected?keep=1',
    'Changing profiles loads the current redirected URL',
  )
  const sourceBeforeOpen = await selected()
  const originalAddressBar = await url.elementHandle()
  const addressBarBounds = await url.boundingBox()
  assert.equal(
    await page
      .locator(`[data-browser-tab-id="${sourceBeforeOpen.id}"] .studio-browser-tab-profile`)
      .textContent(),
    'example.com·Local Work',
    'Regular tabs show the site and a readable name for a nondefault profile',
  )
  await page.evaluate(async () => {
    window.openedLinks.push('http://localhost:3000/new-window')
    await window.pollBrowser()
  })
  await preview.getByRole('button', { name: 'Open in new tab', exact: true }).waitFor()
  const background = page.locator('[data-browser-preview-background]')
  await page.waitForFunction(() =>
    window.calls.some((call) => call.action === 'show' && call.background),
  )
  assert.equal(await background.locator('img').count(), 0, 'The opener uses its native view')
  assert.equal(await page.evaluate(() => window.frameSubscriptions().length), 0)
  assert.equal(
    await page.evaluate(() => window.calls.filter((call) => call.action === 'screenshot').length),
    capturesBeforeMenu,
    'Opening a link preview never captures the native opener',
  )
  assert.equal(await background.getAttribute('title'), sourceBeforeOpen.url)
  assert.equal(await page.getByRole('form', { name: 'Browser navigation', exact: true }).count(), 1)
  const previewUrl = preview.getByLabel('Link preview URL', { exact: true })
  assert.equal(await previewUrl.count(), 1)
  assert.equal(
    await url.evaluate((input, original) => input === original, originalAddressBar),
    true,
    'Opening a preview retains the original address input',
  )
  const previewAddressBounds = await url.boundingBox()
  assert.equal(previewAddressBounds.x, addressBarBounds.x)
  assert.equal(
    previewAddressBounds.y,
    addressBarBounds.y,
    'The address bar stays in its original position',
  )
  assert.equal(
    await url.inputValue(),
    sourceBeforeOpen.url,
    'The normal toolbar keeps the opener address',
  )
  await page.waitForFunction(() =>
    document.querySelector('[aria-label="Link preview URL"]').value.includes('/new-window'),
  )
  const viewport = page.locator('[data-browser-viewport]')
  const assertContained = async () => {
    const area = await viewport.boundingBox()
    const box = await preview.boundingBox()
    assert(box.x >= area.x + 7 && box.y >= area.y + 7, 'Preview stays inside the browser page area')
    assert(box.x + box.width <= area.x + area.width - 7, 'Preview never covers the tab sidebar')
    assert(
      box.y + box.height <= area.y + area.height - 7,
      'Preview stays above the browser bottom edge',
    )
  }
  const area = await viewport.boundingBox()
  const centered = await preview.boundingBox()
  assert(
    centered.width >= area.width * 0.8 && centered.height >= area.height * 0.8,
    'Link preview uses most of the browser page area',
  )
  assert(
    Math.abs(centered.x + centered.width / 2 - area.x - area.width / 2) <= 1,
    'Link preview is horizontally centered within the browser',
  )
  assert(
    Math.abs(centered.y + centered.height / 2 - area.y - area.height / 2) <= 1,
    'Link preview is vertically centered within the browser',
  )
  await assertContained()

  // Resizing the pane without resizing the window also updates the preview bounds.
  await page.locator('#app').evaluate((app) =>
    Object.assign(app.style, {
      width: '1000px',
      height: '600px',
      marginLeft: '70px',
      marginTop: '40px',
    }),
  )
  await page.waitForFunction(() => {
    const area = document.querySelector('[data-browser-viewport]').getBoundingClientRect()
    const box = document.querySelector('[aria-label="Link preview"]').getBoundingClientRect()
    return (
      Math.abs(box.x + box.width / 2 - area.x - area.width / 2) <= 1 &&
      Math.abs(box.y + box.height / 2 - area.y - area.height / 2) <= 1 &&
      box.height < area.height
    )
  })
  await assertContained()
  await preview.getByRole('button', { name: 'Expand preview', exact: true }).click()
  await assertContained()
  const beforeContract = await page.evaluate(
    () =>
      window.calls.filter((c) => c.action === 'show' && c.url.endsWith('/new-window')).at(-1)?.key,
  )
  await preview.getByRole('button', { name: 'Contract preview', exact: true }).click()
  assert.equal(
    await page.evaluate(
      () =>
        window.calls.filter((c) => c.action === 'show' && c.url.endsWith('/new-window')).at(-1)
          ?.key,
    ),
    beforeContract,
    'Contract preserves the live page identity',
  )
  await preview.getByRole('button', { name: 'Expand preview', exact: true }).waitFor()
  const move = preview.getByRole('button', { name: 'Move Link preview', exact: true })
  await move.focus()
  for (let step = 0; step < 25; step++) await move.press('Shift+ArrowLeft')
  for (let step = 0; step < 25; step++) await move.press('Shift+ArrowUp')
  await assertContained()
  const resize = preview.getByRole('button', { name: 'Resize Link preview', exact: true })
  await resize.focus()
  for (let step = 0; step < 25; step++) await resize.press('Shift+ArrowRight')
  for (let step = 0; step < 25; step++) await resize.press('Shift+ArrowDown')
  await assertContained()
  await page.locator('#app').evaluate((app) => {
    app.style.cssText = 'height:700px'
  })
  await page.setViewportSize({ width: 380, height: 700 })
  await page.waitForFunction(() => {
    const area = document.querySelector('[data-browser-viewport]').getBoundingClientRect()
    const box = document.querySelector('[aria-label="Link preview"]').getBoundingClientRect()
    return box.x >= area.x + 7 && box.right <= area.right - 7 && box.bottom <= area.bottom - 7
  })
  await assertContained()
  await page.setViewportSize({ width: 1200, height: 800 })
  await page.locator('#app').evaluate((app) => {
    app.style.cssText = 'height:800px'
  })
  assert.equal(
    (await persisted()).tabs.some((tab) => tab.url.endsWith('/new-window')),
    false,
    'Previews are not saved as tabs',
  )
  assert.equal(
    (await selected()).id,
    sourceBeforeOpen.id,
    'Saved selection stays on source until promotion',
  )
  await page.waitForFunction(() =>
    window.calls.some((call) => call.action === 'show' && call.url.endsWith('/new-window')),
  )
  const previewKey = await page.evaluate(
    () =>
      window.calls
        .filter((call) => call.action === 'show' && call.url.endsWith('/new-window'))
        .at(-1)?.key,
  )
  await preview.getByRole('button', { name: 'Open in new tab', exact: true }).click()
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.some(
      (tab) => tab.url === 'http://localhost:3000/new-window',
    ),
  )
  assert.notEqual(
    (await selected()).id,
    sourceBeforeOpen.id,
    'Promoted preview becomes the active tab',
  )
  const openedPageTab = (await persisted()).tabs.find(
    (tab) => tab.url === 'http://localhost:3000/new-window',
  )
  assert.equal(openedPageTab.profileId, 'local-work', 'Native opened link retains source profile')
  assert.equal(openedPageTab.kind, 'web')
  assert.equal(
    await page.evaluate(
      (key) => window.calls.some((call) => call.action === 'close' && call.key === key),
      previewKey,
    ),
    false,
    'Promotion keeps the existing native page',
  )
  await background.waitFor({ state: 'detached' })
  await recent.getByRole('button', { name: /^localhost:3000\/new-window Local/ }).click()
  // Clicking the opener dismisses the expanded preview and keeps its original native page.
  const openerKey = await page.evaluate(
    () => window.calls.filter((c) => c.action === 'show').at(-1).key,
  )
  await page.evaluate(async () => {
    window.createdTabs.push({
      key: 'outside-dismiss-preview',
      url: 'http://localhost:3000/outside-dismiss',
      profileId: 'local-work',
      openerKey: window.calls.filter((c) => c.action === 'show').at(-1).key,
    })
    await window.pollBrowser()
  })
  await preview.getByRole('button', { name: 'Expand preview', exact: true }).click()
  const openerBox = await page
    .getByRole('button', { name: 'Return to opener', exact: true })
    .boundingBox()
  await page.mouse.click(openerBox.x + openerBox.width / 2, openerBox.y + 4)
  await preview.waitFor({ state: 'hidden' })
  await page.waitForFunction(() =>
    window.calls.some((c) => c.action === 'close' && c.key === 'outside-dismiss-preview'),
  )
  await page.waitForFunction(
    (key) => window.calls.filter((c) => c.action === 'show').at(-1).key === key,
    openerKey,
  )
  assert.equal(
    await page.evaluate(
      (key) => window.calls.some((c) => c.action === 'close' && c.key === key),
      openerKey,
    ),
    false,
    'Dismissing leaves the opener alive',
  )

  // Explicit native link and image actions override the preview preference.
  const sourceBeforeBackground = await selected()
  await page.evaluate(async (source) => {
    window.createdTabs.push({
      key: 'native-background-tab',
      url: 'http://localhost:3000/background-link',
      profileId: 'local-work',
      active: false,
      openerKey: source,
      openAsTab: true,
    })
    await window.pollBrowser()
  }, openerKey)
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1') ?? '{}').tabs?.some((tab) =>
      tab.url.endsWith('/background-link'),
    ),
  )
  assert.equal((await selected()).id, sourceBeforeBackground.id)
  assert.equal(await preview.isVisible(), false)
  assert.equal(
    (await persisted()).tabs.find((tab) => tab.url.endsWith('/background-link')).profileId,
    'local-work',
  )
  await page.evaluate(async () => {
    window.openedTabLinks.push({
      url: 'http://localhost:3000/context-image',
      profileId: 'local-work',
    })
    await window.pollBrowser()
  })
  await page.waitForFunction(() =>
    window.calls.some(
      (call) => call.action === 'show' && call.url === 'http://localhost:3000/context-image',
    ),
  )
  assert.equal(await preview.isVisible(), false)
  const contextImage = await selected()
  const contextImageKey = await page.evaluate(async () => {
    const key = window.calls.findLast((call) => call.action === 'show').key
    window.lostTabs.push(key)
    await window.pollBrowser()
    return key
  })
  await page.getByText('This page stopped unexpectedly. Reload to try again.').waitFor()
  assert.equal((await selected()).id, contextImage.id)
  assert.equal((await selected()).url, contextImage.url)
  await page.getByRole('button', { name: 'Reload', exact: true }).last().click()
  await page.waitForFunction((key) => {
    const calls = window.calls.filter((call) => call.key === key)
    return (
      calls.at(-1)?.action === 'show' && calls.filter((call) => call.action === 'show').length > 1
    )
  }, contextImageKey)
  await recent.getByRole('button', { name: /^localhost:3000\/new-window Local/ }).click()
  assert.equal(
    (await persisted()).tabs.some((tab) => tab.url.endsWith('/context-image')),
    true,
  )

  const splitMenu = await showMenu()
  await splitMenu.getByText('Split view', { exact: true }).click()
  await splitMenu
    .getByRole('button', { name: 'Split with http://localhost:3000/context-image', exact: true })
    .click()
  const checkSplit = async (suffix) =>
    page.waitForFunction((path) => {
      const current = window.calls.findLast((c) => c.action === 'show')
      const left = current?.background
      return (
        current?.url.endsWith(path) &&
        left?.split &&
        left.key !== current.key &&
        left.bounds.width > 0 &&
        left.bounds.x + left.bounds.width <= current.bounds.x
      )
    }, suffix)
  await checkSplit('/context-image')
  await page.getByRole('button', { name: 'Control left / Swap' }).click()
  await checkSplit('/new-window')
  await page.evaluate(async () => {
    const { background } = window.calls.findLast((c) => c.action === 'show')
    window.tabActivityStates = [
      {
        key: background.key,
        url: 'http://localhost:3000/context-image#section',
        title: 'Left page',
      },
    ]
    await window.pollBrowser()
  })
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.some(
      (tab) => tab.title === 'Left page' && tab.url.endsWith('/context-image#section'),
    ),
  )
  await page.evaluate(() => {
    window.tabActivityStates = []
  })
  await page.getByRole('button', { name: 'Exit split' }).click()
  await page.waitForFunction(() => !window.calls.findLast((c) => c.action === 'show')?.background)
  assert.equal((await selected()).url, 'http://localhost:3000/new-window')
  // Ordinary links still preview the original Chromium child. Nested close returns to
  // its opener and promotion retains the exact key and profile.
  await page.evaluate(async () => {
    const source = window.calls.filter((call) => call.action === 'show').at(-1)
    window.createdTabs.push({
      key: 'native-link-preview',
      url: 'http://localhost:3000/cmd-link',
      profileId: 'local-work',
      active: true,
      openerKey: source.key,
    })
    await window.pollBrowser()
  })
  await preview.getByRole('button', { name: 'Open in new tab', exact: true }).waitFor()
  await page.waitForFunction(() =>
    window.calls.some((call) => call.action === 'show' && call.key === 'native-link-preview'),
  )
  const originalBackground = await page
    .locator('[data-browser-preview-background]')
    .getAttribute('title')
  await page.screenshot({ path: root + 'work/shared-browser/link-preview.png' })
  assert.equal(
    (await persisted()).tabs.some((tab) => tab.url.endsWith('/cmd-link')),
    false,
  )
  await page.evaluate(async () => {
    window.createdTabs.push({
      key: 'native-nested-preview',
      url: 'http://localhost:3000/nested-link',
      profileId: 'local-work',
      active: true,
      openerKey: 'native-link-preview',
    })
    await window.pollBrowser()
  })
  await page.waitForFunction(() =>
    window.calls.some((call) => call.action === 'show' && call.key === 'native-nested-preview'),
  )
  assert.equal(
    await page.locator('[data-browser-preview-background]').getAttribute('title'),
    originalBackground,
    'Nested previews retain the original source',
  )
  await preview.getByRole('button', { name: 'Close preview', exact: true }).click()
  await page.waitForFunction(() =>
    window.calls.some((call) => call.action === 'close' && call.key === 'native-nested-preview'),
  )
  await page.waitForFunction(
    () =>
      window.calls.filter((call) => call.action === 'show').at(-1)?.key === 'native-link-preview',
  )
  await preview.getByRole('button', { name: 'Open in new tab', exact: true }).click()
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.some((tab) =>
      tab.url.endsWith('/cmd-link'),
    ),
  )
  assert.equal(
    await page.evaluate(() =>
      window.calls.some((call) => call.action === 'close' && call.key === 'native-link-preview'),
    ),
    false,
  )
  await page.evaluate(async () => {
    window.createdTabs.push({
      key: 'native-deferred-preview',
      url: '',
      profileId: 'local-work',
      openerKey: 'native-link-preview',
    })
    await window.pollBrowser()
  })
  await preview.getByRole('button', { name: 'Open in new tab', exact: true }).waitFor()
  await page.evaluate(async () => {
    window.setNativePage('native-deferred-preview', {
      url: 'http://localhost:3000/deferred-preview',
      title: 'Deferred',
      back: false,
      forward: false,
    })
    await window.pollBrowser()
  })
  await page.waitForFunction(() =>
    window.calls.some(
      (call) =>
        call.action === 'show' &&
        call.key === 'native-deferred-preview' &&
        call.url.endsWith('/deferred-preview'),
    ),
  )
  await previewUrl.fill('http://localhost:3000/edited-preview')
  await previewUrl.press('Enter')
  await page.waitForFunction(() =>
    window.calls.some(
      (call) =>
        call.action === 'show' &&
        call.key === 'native-deferred-preview' &&
        call.url === 'http://localhost:3000/edited-preview',
    ),
  )
  assert(await preview.isVisible(), 'The preview address bar navigates the existing preview')
  assert.notEqual(
    await url.inputValue(),
    await previewUrl.inputValue(),
    'The opener address stays separate',
  )
  await preview.getByRole('button', { name: 'Close preview', exact: true }).click()
  await preview.waitFor({ state: 'hidden' })
  const retainedOpenerKey = await page.evaluate(
    () => window.calls.filter((call) => call.action === 'show').at(-1).key,
  )
  const openerDraft = 'http://localhost:3000/opener-draft'
  await url.fill(openerDraft)
  await page.evaluate(async (openerKey) => {
    window.createdTabs.push({
      key: 'toolbar-return-preview',
      url: 'http://localhost:3000/toolbar-return',
      profileId: 'local-work',
      openerKey,
    })
    await window.pollBrowser()
  }, retainedOpenerKey)
  await previewUrl.waitFor({ state: 'visible' })
  assert.equal(await url.inputValue(), openerDraft, 'Opening a preview keeps the opener draft')
  await preview.getByRole('button', { name: 'Close preview', exact: true }).click()
  await preview.waitFor({ state: 'hidden' })
  // Let a real page-status update run after close; it must not erase the restored draft.
  await page.evaluate(async () => {
    await window.pollBrowser()
  })
  assert.equal(await url.inputValue(), openerDraft, 'Closing and polling preserve the opener draft')
  await page.evaluate(async (openerKey) => {
    window.createdTabs.push({
      key: 'toolbar-focus-preview',
      url: 'http://localhost:3000/toolbar-focus',
      profileId: 'local-work',
      openerKey,
    })
    await window.pollBrowser()
  }, retainedOpenerKey)
  await previewUrl.waitFor({ state: 'visible' })
  await previewUrl.focus()
  await url.focus()
  await preview.waitFor({ state: 'hidden' })
  assert.equal(await url.inputValue(), openerDraft, 'Returning through the toolbar keeps the draft')
  await url.press('Enter')
  await page.waitForFunction(
    (key) =>
      window.calls.some(
        (call) =>
          call.action === 'show' &&
          call.key === key &&
          call.url === 'http://localhost:3000/opener-draft',
      ),
    retainedOpenerKey,
  )
  assert.equal(
    await page.evaluate(() =>
      window.calls.some(
        (call) =>
          call.action === 'show' &&
          ['toolbar-return-preview', 'toolbar-focus-preview'].includes(call.key) &&
          call.url === 'http://localhost:3000/opener-draft',
      ),
    ),
    false,
    'The opener toolbar must never navigate the preview',
  )
  await page.evaluate(async (openerKey) => {
    window.createdTabs.push({
      key: 'toolbar-reload-preview',
      url: 'http://localhost:3000/toolbar-reload',
      profileId: 'local-work',
      openerKey,
    })
    await window.pollBrowser()
  }, retainedOpenerKey)
  await previewUrl.waitFor({ state: 'visible' })
  const reloadsBeforeReturn = await page.evaluate(
    () => window.calls.filter((call) => call.action === 'reload').length,
  )
  await page
    .getByRole('form', { name: 'Browser navigation', exact: true })
    .getByRole('button', { name: 'Reload', exact: true })
    .click()
  await preview.waitFor({ state: 'hidden' })
  await page.waitForFunction(
    ({ key, previous }) => {
      const reloads = window.calls.filter((call) => call.action === 'reload')
      return reloads.length > previous && reloads.at(-1).key === key
    },
    { key: retainedOpenerKey, previous: reloadsBeforeReturn },
  )
  // Extension-created pages retain native identity/profile instead of opening a second view.
  await page.evaluate(async () => {
    window.createdTabs.push({
      key: 'native-extension-tab',
      active: false,
      url: 'http://localhost:3000/extension-opened',
      profileId: 'default',
    })
    await window.pollBrowser()
  })
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.some((tab) =>
      tab.url.endsWith('/extension-opened'),
    ),
  )
  assert.equal(
    (await persisted()).tabs.find((tab) => tab.url.endsWith('/extension-opened')).profileId,
    'default',
  )
  assert.equal(
    await page.evaluate(() =>
      window.calls.some((call) => call.action === 'show' && call.key === 'native-extension-tab'),
    ),
    false,
    'A background extension tab keeps the current page selected',
  )
  await recent.getByRole('button', { name: /^localhost:3000\/extension-opened Local/ }).click()
  await page.waitForFunction(() =>
    window.calls.some(
      (call) =>
        call.action === 'show' &&
        call.key === 'native-extension-tab' &&
        call.profileId === 'default',
    ),
  )
  await page.evaluate(async () => {
    window.createdTabs.push({
      key: 'native-extension-options',
      active: true,
      url: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/options.html',
      profileId: 'local-work',
    })
    await window.pollBrowser()
  })
  const optionsTab = recent.getByRole('button', { name: /chrome-extension:.*options.html Local/ })
  await optionsTab.waitFor()
  assert.equal(
    (await persisted()).tabs.some((tab) => tab.url.startsWith('chrome-extension:')),
    false,
    'Extension pages are session-only',
  )
  // A foreground extension page opens as a normal tab, including when link previews are enabled.
  await page.waitForFunction(() =>
    window.calls.some(
      (call) =>
        call.action === 'show' &&
        call.key === 'native-extension-options' &&
        call.profileId === 'local-work',
    ),
  )
  assert.equal(await preview.isVisible(), false, 'The extension setup page is a full tab')
  await page.evaluate(async () => {
    window.closedTabs.push('native-extension-options')
    await window.pollBrowser()
  })
  await optionsTab.waitFor({ state: 'hidden' })
  await page.evaluate(async () => {
    window.createdTabs.push(
      {
        key: 'native-extension-origin',
        active: true,
        url: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        profileId: 'local-work',
      },
      {
        key: 'native-extension-closed-early',
        active: false,
        url: 'https://example.test/closed-early',
        profileId: 'local-work',
      },
    )
    window.closedTabs.push('native-extension-closed-early')
    await window.pollBrowser()
  })
  assert.equal(
    await page.evaluate(() =>
      window.calls.some(
        (call) => call.action === 'close' && call.key === 'native-extension-origin',
      ),
    ),
    false,
    'A valid extension origin must open even when it has no slash after the extension ID',
  )
  await page.waitForFunction(() =>
    window.calls.some((call) => call.action === 'show' && call.key === 'native-extension-origin'),
  )
  assert.equal(
    (await persisted()).tabs.some((tab) => tab.url === 'https://example.test/closed-early'),
    false,
  )
  await page.evaluate(async () => {
    window.closedTabs.push('native-extension-origin')
    await window.pollBrowser()
  })
  await recent.getByRole('button', { name: /^localhost:3000\/extension-opened Local/ }).click()
  await page.evaluate(async () => {
    window.closedTabs.push('native-extension-tab')
    await window.pollBrowser()
  })
  await page.waitForFunction(
    () =>
      !JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.some((tab) =>
        tab.url.endsWith('/extension-opened'),
      ),
  )
  await recent.getByRole('button', { name: /^localhost:3000\/new-window Local/ }).click()
  await pageAction('Add page to thread…')
  await page.getByRole('button', { name: 'Destination thread', exact: false }).click()
  await page.waitForFunction(() => window.savedDraft?.includes('http://localhost:3000/new-window'))
  assert.equal(await page.evaluate(() => window.savedDraft.startsWith('Existing draft')), true)
  const beforeLibraryReload = await persisted()
  await page.reload()
  await loadStyles()
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(() => window.calls.some((call) => call.action === 'show'))
  const afterLibraryReload = await persisted()
  assert.deepEqual(afterLibraryReload.bookmarks, beforeLibraryReload.bookmarks, 'Bookmarks persist')
  assert.deepEqual(afterLibraryReload.closed, beforeLibraryReload.closed, 'Closed tabs persist')
  assert.equal(
    afterLibraryReload.visits.some((tab) => tab.url.includes('google.com/search')),
    true,
    'Search history persists',
  )
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await page.getByRole('button', { name: 'History', exact: true }).click()
  const historyDialog = page.getByRole('dialog', { name: 'History', exact: true })
  assert.equal(await historyDialog.getByRole('region', { name: 'Bookmarks' }).count(), 0)
  await page.evaluate(() => {
    const key = 'dovo.shared-browser-library.v1'
    const state = JSON.parse(localStorage.getItem(key))
    state.visits.push(
      { ...state.visits[0], url: 'https://old.test/', visitedAt: 1 },
      { ...state.visits[0], url: 'https://recent.test/', visitedAt: Date.now() },
    )
    localStorage.setItem(key, JSON.stringify(state))
    window.dispatchEvent(new StorageEvent('storage', { key }))
  })
  await historyDialog.getByLabel('History time range').click()
  await page.getByRole('option', { name: 'Last 24 hours', exact: true }).click()
  await historyDialog.getByRole('button', { name: 'Clear history', exact: true }).click()
  await historyDialog.getByText('History cleared.', { exact: true }).waitFor()
  assert.equal(
    await page.evaluate(() =>
      window.calls.some((call) => call.action === 'clear-history' && call.since > 0),
    ),
    true,
    'Clear history also clears extension-visible visits on the desktop',
  )
  const remainingVisits = (await persisted()).visits
  assert.ok(remainingVisits.some((tab) => tab.url === 'https://old.test/'))
  assert.ok(!remainingVisits.some((tab) => tab.url === 'https://recent.test/'))
  await historyDialog.getByLabel('History time range').click()
  await page.getByRole('option', { name: 'All time', exact: true }).click()
  await historyDialog.getByRole('button', { name: 'Clear history', exact: true }).click()
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-library.v1')).visits.length === 0,
  )
  await page.keyboard.press('Escape')
  await recent.getByRole('button', { name: 'Bookmarks', exact: true }).click()
  await library.getByRole('button', { name: /Remove bookmark/ }).click()
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-library.v1')).bookmarks.length === 0,
  )
  await page.setViewportSize({ width: 380, height: 800 })
  await page.screenshot({ path: root + 'work/shared-browser/narrow-library.png' })
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
    'Narrow library document overflow',
  )
  await page.setViewportSize({ width: 1200, height: 800 })
  const closedSource = (await persisted()).closed[0]
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await historyDialog.getByRole('button', { name: 'Reopen last closed tab', exact: true }).click()
  const libraryReopened = await selected()
  for (const key of ['url', 'kind', 'runtimeId', 'profileId'])
    assert.equal(libraryReopened[key], closedSource[key], 'Library reopen source ' + key)
  await pageAction('Pin tab')
  await page
    .getByRole('dialog', { name: 'Browser settings', exact: true })
    .waitFor({ state: 'hidden' })
  const pinnedSource = await selected()
  assert.equal(pinnedSource.pinned, true)
  assert.equal(pinnedSource.homeUrl, pinnedSource.url, 'Pinning captures the current address')
  const pinnedTile = recent
    .getByLabel('Pinned browser tabs')
    .getByRole('button', { name: /Local|Remote/ })
    .first()
  await pinnedTile.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit home URL', exact: true }).click()
  const homeDialog = page.getByRole('dialog', { name: 'Edit pinned tab home' })
  await homeDialog.getByLabel('Home URL', { exact: true }).fill('http://vpn.local/pinned-home')
  await homeDialog.getByRole('button', { name: 'Save home', exact: true }).click()
  await homeDialog.waitFor({ state: 'hidden' })
  assert.equal((await selected()).homeUrl, 'http://vpn.local/pinned-home')
  const homeIdentity = (await selected()).id
  await page.getByRole('button', { name: 'Return to tab home', exact: true }).click()
  await page.waitForFunction(() => {
    const state = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
    return state.tabs.find((tab) => tab.id === state.active)?.url === 'http://vpn.local/pinned-home'
  })
  assert.equal((await selected()).id, homeIdentity, 'Going home preserves the tab and profile')
  await page.screenshot({ path: root + 'work/shared-browser/pinned-home.png' })
  const pinnedCount = (await persisted()).tabs.length
  await page.keyboard.press('Control+w')
  assert.equal((await persisted()).tabs.length, pinnedCount, 'Pinned tabs resist accidental close')
  await pageAction('Unpin tab')
  await page
    .getByRole('dialog', { name: 'Browser settings', exact: true })
    .waitFor({ state: 'hidden' })
  await recent.getByRole('button', { name: /^localhost:3000\/new-window Local/ }).click()
  const beforePrivate = (await persisted()).tabs.length
  await recent.getByRole('button', { name: 'New browser tab options', exact: true }).click()
  await page.getByRole('menuitem', { name: 'New private tab', exact: true }).click()
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(
    await page
      .getByRole('combobox', { name: 'New browser address', exact: true })
      .evaluate((input) => input === document.activeElement),
    true,
    'Creating a private tab keeps focus in the starter after the menu closes',
  )
  await page.getByLabel('Preview URL', { exact: true }).fill('http://localhost:3000/private-secret')
  await page.getByRole('button', { name: 'Go to address', exact: true }).click()
  await page.waitForFunction(() =>
    window.calls.some(
      (call) => call.action === 'show' && call.url === 'http://localhost:3000/private-secret',
    ),
  )
  assert.equal(
    await page.getByRole('combobox', { name: 'Switch browser profile' }).isDisabled(),
    true,
  )
  const privateShow = await page.evaluate(() =>
    window.calls.findLast(
      (call) => call.action === 'show' && call.url === 'http://localhost:3000/private-secret',
    ),
  )
  assert.match(privateShow.profileId, /^private-/)
  assert.equal((await persisted()).tabs.length, beforePrivate, 'Private tabs are not saved')
  assert.equal(
    await page.getByRole('button', { name: 'Bookmark page', exact: true }).isDisabled(),
    true,
  )
  assert.equal(await page.getByRole('button', { name: 'Extensions', exact: true }).count(), 0)
  assert.equal(
    await page.evaluate(() => Object.values(localStorage).join('').includes('private-secret')),
    false,
    'Private URL never reaches saved tabs or history',
  )
  await page.keyboard.press('Control+w')
  await page.waitForFunction(
    (key) => window.calls.some((call) => call.action === 'close' && call.key === key),
    privateShow.key,
  )
  // Repeated link batches retain one active preview and close the unused native pages.
  await recent.getByRole('button', { name: /^localhost:3000\/new-window Local/ }).click()
  await page.waitForFunction(() =>
    window.calls.some(
      (call) => call.action === 'show' && call.url === 'http://localhost:3000/new-window',
    ),
  )
  const floodSource = await selected()
  const tabsBeforeFlood = (await persisted()).tabs
  await page.evaluate(async () => {
    window.openedLinks.push(
      ...Array.from({ length: 80 }, (_, index) => `http://localhost:3000/flood-a-${index}`),
    )
    await window.pollBrowser()
  })
  await preview.getByRole('button', { name: 'Open in new tab', exact: true }).waitFor()
  await page.waitForFunction(
    () => window.calls.filter((call) => call.action === 'close').length >= 79,
  )
  const flooded = await persisted()
  assert.equal(flooded.active, floodSource.id, 'Saved selection retains the source tab')
  assert.equal(
    flooded.tabs.length,
    tabsBeforeFlood.length,
    'Preview batches do not fill saved tabs',
  )
  await page.evaluate(async () => {
    window.openedLinks.push('http://localhost:3000/flood-b-last')
    await window.pollBrowser()
  })
  await page.waitForFunction(() =>
    window.calls.some((call) => call.action === 'show' && call.url.endsWith('/flood-b-last')),
  )
  await preview.getByRole('button', { name: 'Close preview', exact: true }).click()
  await preview.getByRole('button', { name: 'Close preview', exact: true }).waitFor()
  await preview.getByRole('button', { name: 'Close preview', exact: true }).click()
  await preview.waitFor({ state: 'hidden' })
  assert.equal((await persisted()).tabs.length, tabsBeforeFlood.length)
  assert.equal((await selected()).id, floodSource.id)
  // A call started inside a temporary preview becomes a normal tab when browsing elsewhere.
  const beforeCallLabel = await recent
    .locator('button[aria-current="page"]')
    .getAttribute('aria-label')
  await page.evaluate(async () => {
    window.createdTabs.push({
      key: 'live-call-preview',
      url: 'http://localhost:3000/live-call',
      profileId: 'default',
      active: true,
      openerKey: 'studio:browser:main:local',
    })
    await window.pollBrowser()
    window.protectedKeys = ['live-call-preview']
  })
  await preview.waitFor({ state: 'visible' })
  await recent.getByRole('button', { name: beforeCallLabel, exact: true }).click()
  await recent.getByRole('button', { name: /^localhost:3000\/live-call Local/ }).waitFor()
  assert.equal(
    await page.evaluate(() =>
      window.calls.some((call) => call.action === 'close' && call.key === 'live-call-preview'),
    ),
    false,
    'Opening another page must not dispose a preview hosting an active call',
  )
  await recent.getByRole('button', { name: /^localhost:3000\/live-call Local/ }).click()
  assert.equal(
    (await selected()).previewOf,
    undefined,
    'Active calls are promoted out of temporary previews',
  )
  await page.keyboard.press('Control+w')
  await recent.getByRole('button', { name: beforeCallLabel, exact: true }).click()
  await page.evaluate(() => {
    window.protectedKeys = []
  })
  // Links can skip the overlay and stay as regular tabs without a second navigation.
  const directOpenerLabel = await recent
    .locator('button[aria-current="page"]')
    .getAttribute('aria-label')
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await page.getByRole('combobox', { name: 'Open links in', exact: true }).click()
  await page.getByRole('option', { name: 'New tab', exact: true }).click()
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await page.evaluate(async () => {
    window.createdTabs.push({
      key: 'direct-tab',
      url: 'http://localhost:3000/direct-tab',
      profileId: 'default',
      active: true,
      openerKey: 'studio:browser:main:local',
    })
    await window.pollBrowser()
  })
  await recent.getByRole('button', { name: /^localhost:3000\/direct-tab Local/ }).waitFor()
  assert.equal(await preview.count(), 0, 'New-tab mode skips the floating preview')
  assert.equal((await selected()).previewOf, undefined)
  await page.keyboard.press('Control+w')
  await recent.getByRole('button', { name: directOpenerLabel, exact: true }).click()
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await page.getByRole('combobox', { name: 'Open links in', exact: true }).click()
  await page.getByRole('option', { name: 'Link preview', exact: true }).click()
  await page.getByRole('button', { name: 'Browser options', exact: true }).click()
  await page.evaluate(() => (window.fixtureSelection = 'Remote selection'))
  await pageAction('Add selection to thread…')
  await page.evaluate(() => (window.conflict = true))
  await page.getByRole('button', { name: 'Mac thread', exact: false }).click()
  if (!(await page.getByRole('alert').filter({ hasText: 'Draft changed elsewhere' }).isVisible()))
    throw new Error('Draft conflict was hidden')
  await page.evaluate(() => (window.conflict = false))
  await page.getByRole('button', { name: 'Mac thread', exact: false }).click()
  await page.waitForFunction(() => window.remoteDraft().includes('> Remote selection'))
  if (!(await page.evaluate(() => window.remoteDraft().startsWith('Remote draft\n\n'))))
    throw new Error('Remote draft replaced')
  await page
    .getByRole('dialog', { name: 'Add selection to a thread', exact: true })
    .waitFor({ state: 'hidden' })
  assert.equal(
    await page.evaluate(
      () => window.calls.filter((call) => call.openThread?.threadId === 'remote-target').length,
    ),
    1,
    'Applied remote save opens the thread once',
  )
  assert.equal(extracted.passwordText, '', 'Password selection must be excluded')
}
async function checkFeatureGate() {
  // Exercise the real BrowserView gate in a fresh browser context, with reactive preferences.
  const gatePage = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  gatePage.on('pageerror', (error) => errors.push(error.message))
  await gatePage.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html class="dark"><body style="margin:0"><div id="app" style="height:800px"></div></body></html>',
    }),
  )
  await gatePage.goto('http://localhost/gate')
  for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
    file.endsWith('.css'),
  ))
    await gatePage.addStyleTag({
      content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
    })
  await gatePage.evaluate(() => {
    window.fixtureGate = true
  })
  await gatePage.addScriptTag({ content: built.outputFiles[0].text })
  const gateHeading = gatePage.getByRole('heading', {
    name: 'Experimental Browser is off',
    exact: true,
  })
  await gateHeading.waitFor({ state: 'visible' })
  assert.equal(
    await gatePage.getByRole('complementary', { name: 'Recent browser tabs' }).count(),
    0,
    'Default-off BrowserView mounts no pane',
  )
  assert.equal(
    await gatePage.evaluate(() => window.calls.length),
    0,
    'Default-off BrowserView makes no host calls',
  )
  await gatePage.getByRole('button', { name: 'Open settings', exact: true }).click()
  assert.deepEqual(
    await gatePage.evaluate(() => window.calls.find((call) => call.navigate).navigate),
    { viewId: 'general' },
  )
  await gatePage.evaluate(() => window.setExperimental(true))
  await gatePage
    .getByRole('complementary', { name: 'Recent browser tabs' })
    .waitFor({ state: 'visible' })
  assert.equal(await gateHeading.count(), 0, 'Enabling preference mounts BrowserPane')
  const gateUrl = gatePage.getByLabel('Preview URL', { exact: true })
  await gateUrl.fill('http://localhost:3000/gated-page')
  await gateUrl.press('Enter')
  await gatePage.waitForFunction(() => window.calls.some((call) => call.action === 'show'))
  const gateNativeKey = await gatePage.evaluate(
    () => window.calls.find((call) => call.action === 'show').key,
  )
  const gateCallIndex = await gatePage.evaluate(() => window.calls.length)
  await gatePage.evaluate(() => window.setExperimental(false))
  await gateHeading.waitFor({ state: 'visible' })
  assert.equal(
    await gatePage.getByRole('complementary', { name: 'Recent browser tabs' }).count(),
    0,
    'Disabling preference unmounts BrowserPane',
  )
  await gatePage.waitForFunction(
    ({ index, key }) =>
      window.calls.slice(index).some((call) => call.action === 'hide' && call.key === key),
    { index: gateCallIndex, key: gateNativeKey },
  )
  await gatePage.close()
}
async function checkThreadWindow() {
  // A pop-out thread without an explicit browser window ID receives its own session UUID.
  const threadPage = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  threadPage.on('pageerror', (error) => errors.push(error.message))
  await threadPage.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html><body><div id="app" style="height:800px"></div></body></html>',
    }),
  )
  await threadPage.goto('http://localhost/thread')
  const mainSeed = JSON.stringify({
    active: 'main-tab',
    tabs: [
      {
        id: 'main-tab',
        kind: 'web',
        url: 'http://localhost:3000/main-only',
        title: 'Main only',
        profileId: 'default',
      },
    ],
    closed: [],
  })
  await threadPage.evaluate((seed) => {
    localStorage.setItem('dovo.shared-browser-tabs.v1', seed)
    window.fixtureThreadWindow = true
  }, mainSeed)
  await threadPage.addScriptTag({ content: built.outputFiles[0].text })
  const threadUrl = threadPage.getByLabel('Preview URL', { exact: true })
  await threadUrl.waitFor({ state: 'visible' })
  assert.equal(await threadUrl.inputValue(), '', 'Pop-out does not restore main tabs')
  await threadUrl.fill('http://localhost:3000/thread-only')
  await threadUrl.press('Enter')
  await threadPage.waitForFunction(() => window.calls.some((call) => call.action === 'show'))
  const threadNativeKey = await threadPage.evaluate(
    () => window.calls.find((call) => call.action === 'show').key,
  )
  assert.match(
    threadNativeKey,
    /^studio:browser:[0-9a-f-]{36}:[0-9a-f-]{36}$/i,
    'Pop-out native key uses session UUID',
  )
  const sessionKeys = await threadPage.evaluate(() =>
    Object.keys(sessionStorage).filter((key) =>
      key.startsWith('dovo.shared-browser-tabs.v1.window.'),
    ),
  )
  assert.equal(sessionKeys.length, 1, 'Pop-out tabs saved in separate session storage')
  const sessionId = sessionKeys[0].split('.window.')[1]
  assert.equal(
    threadNativeKey.split(':')[2],
    sessionId,
    'Native session and storage share window identity',
  )
  assert.equal(
    await threadPage.evaluate(() => localStorage.getItem('dovo.shared-browser-tabs.v1')),
    mainSeed,
    'Pop-out leaves main tabs untouched',
  )
  assert.equal(
    await threadPage.evaluate(
      (key) => JSON.parse(sessionStorage.getItem(key)).tabs[0].url,
      sessionKeys[0],
    ),
    'http://localhost:3000/thread-only',
  )
  await threadPage.close()
}
async function checkSavedPages() {
  // Saved entries must resolve and search profile names on their own computer,
  // even when those profiles share IDs with the active tab's computer.
  const libraryPage = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  libraryPage.on('pageerror', (error) => errors.push(error.message))
  await libraryPage.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html class="dark"><body><div id="app" style="height:800px"></div></body></html>',
    }),
  )
  await libraryPage.goto('http://localhost/library')
  for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
    file.endsWith('.css'),
  ))
    await libraryPage.addStyleTag({
      content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
    })
  await libraryPage.evaluate(() => {
    const local = {
      id: 'active-local',
      url: '',
      title: '',
      kind: 'web',
      profileId: 'default',
    }
    const lan = {
      id: 'lan-saved',
      url: 'http://localhost:3000/lan',
      title: 'LAN saved page',
      kind: 'remote',
      runtimeId: 'runtime',
      profileId: 'remote-work',
    }
    const mac = {
      id: 'mac-saved',
      url: 'http://localhost:3000/mac',
      title: 'Mac saved page',
      kind: 'remote',
      runtimeId: 'mac',
      profileId: 'remote-work',
    }
    const unpaired = {
      id: 'unpaired-saved',
      url: 'http://localhost:3000/unpaired',
      title: 'Unpaired saved page',
      kind: 'remote',
      runtimeId: 'removed',
      profileId: 'remote-work',
    }
    localStorage.setItem(
      'dovo.shared-browser-tabs.v1',
      JSON.stringify({
        tabs: [local, { ...mac, id: 'mac-pin', pinned: true, homeUrl: 'https://home.example/' }],
        active: local.id,
        closed: [lan, mac, unpaired],
      }),
    )
    localStorage.setItem(
      'dovo.shared-browser-library.v1',
      JSON.stringify({
        bookmarks: [lan, mac, unpaired],
        visits: [lan, mac, unpaired],
      }),
    )
  })
  await libraryPage.addScriptTag({ content: built.outputFiles[0].text })
  assert.equal(
    await libraryPage.evaluate(() => {
      const article = document.createElement('article')
      article.innerHTML =
        '<h1>Guide</h1><p>Visible <b>words</b></p><nav><p>Menu</p></nav><form><p>Form</p></form><p>Notes<textarea>draft</textarea></p><p hidden>Hidden</p><p style="opacity:0">Hidden</p><p contenteditable>Draft</p><p><span aria-hidden="true">Hidden</span></p>'
      document.body.prepend(article)
      const result = window.readArticle()
      article.remove()
      return result
    }),
    'Guide\n\nVisible words',
  )
  await libraryPage.evaluate(() => {
    Object.assign(window.fixtureStore.snapshot, {
      browserTransferSupported: true,
      browserBookmarkSyncSupported: true,
      browserPinnedTabsSyncSupported: true,
      runtimeId: 'fixture-runtime',
    })
    window.fixtureStore.request = async (path, body) => {
      if (path === '/api/browser/transfer/check') {
        window.checked = (window.checked || 0) + 1
        return window.copy ? { version: window.copy.version, expires: window.copy.expires } : null
      }
      if (path !== '/api/browser/transfer') throw Error('Unexpected request')
      window.lastTransfer = JSON.stringify(body)
      if (body.action === 'remove') window.copy = null
      if (body.action === 'save') {
        const data = new TextEncoder().encode(body.box.nonce + body.box.ciphertext)
        const digest = await crypto.subtle.digest('SHA-256', data)
        const version = Array.from(new Uint8Array(digest), (n) =>
          n.toString(16).padStart(2, '0'),
        ).join('')
        window.copy = { box: body.box, version, expires: Date.now() + 7 * 86400000 }
      }
      return window.copy ?? null
    }
  })
  for (const view of ['Bookmarks', 'History']) {
    if (view === 'History')
      await libraryPage.getByRole('button', { name: 'Browser options', exact: true }).click()
    await libraryPage.getByRole('button', { name: view, exact: true }).click()
    const sourceLibrary = libraryPage.getByRole('dialog', { name: view, exact: true })
    const sourceSearch = sourceLibrary.getByRole('textbox', {
      name: `Search ${view.toLowerCase()}`,
    })
    const sectionNames = view === 'Bookmarks' ? ['Bookmarks'] : ['History', 'Recently closed']
    for (const sectionName of sectionNames) {
      const section = sourceLibrary.getByRole('region', { name: sectionName, exact: true })
      assert.match(
        await section.getByRole('button', { name: /^LAN saved page/ }).innerText(),
        /LAN Work/,
      )
      assert.match(
        await section.getByRole('button', { name: /^Mac saved page/ }).innerText(),
        /Remote Work/,
      )
      assert.match(
        await section.getByRole('button', { name: /^Unpaired saved page/ }).innerText(),
        /Unavailable profile/,
      )
      assert.equal(
        await section
          .getByText(`No ${sectionName.toLowerCase()} yet.`, { exact: true })
          .isVisible(),
        false,
      )
    }
    for (const profileName of ['LAN Work', 'Remote Work']) {
      await sourceSearch.fill(profileName)
      for (const sectionName of sectionNames) {
        const section = sourceLibrary.getByRole('region', { name: sectionName, exact: true })
        const entry = section
          .locator('button[type="button"]')
          .filter({ hasText: 'saved page' })
          .first()
        assert.match(await entry.innerText(), new RegExp(profileName))
        assert.equal(
          await section.getByRole('button', { name: /^(LAN|Mac|Unpaired) saved page/ }).count(),
          1,
        )
        assert.equal(
          await section.getByText('No matching pages.', { exact: true }).isVisible(),
          false,
        )
      }
    }
    await sourceSearch.fill('no-profile-with-this-name')
    const emptySections = sourceLibrary.getByText('No matching pages.', { exact: true })
    assert.equal(await emptySections.count(), sectionNames.length)
    for (const message of await emptySections.all()) assert.equal(await message.isVisible(), true)
    await libraryPage.keyboard.press('Escape')
  }
  await libraryPage.getByRole('button', { name: 'Bookmarks', exact: true }).click()
  const manager = libraryPage.getByRole('dialog', { name: 'Bookmarks' })
  await manager.getByText(/Manage bookmarks/).click()
  const html =
    '<DL><p><DT><H3>Projects</H3><DL><p><DT><H3>Dovo</H3><DL><p><DT><A HREF="http://vpn.test/app">A &amp; B</A><DT><A HREF="javascript:void(0)">bad</A><DT><A HREF="https://user:pass@example.org/">credentials</A></DL></DL></DL>'
  for (const count of [1, 0]) {
    await manager
      .locator('input[type=file]')
      .setInputFiles({ name: 'bookmarks.html', mimeType: 'text/html', buffer: Buffer.from(html) })
    await manager.getByText(/1 web link · 2 unsupported/).waitFor()
    await manager.getByRole('button', { name: 'Save bookmarks' }).click()
    await manager.getByText(count === 1 ? 'Added 1 bookmark.' : 'Added 0 bookmarks.').waitFor()
  }
  await manager.getByRole('textbox', { name: 'Search bookmarks' }).fill('Projects/Dovo')
  await manager.getByRole('button', { name: /^A & B/ }).waitFor()
  const exported = libraryPage.waitForEvent('download')
  await manager.getByRole('button', { name: 'Export HTML' }).click()
  const contents = readFileSync(await (await exported).path(), 'utf8')
  assert.match(contents, /<H3>Projects<\/H3>/)
  assert.match(contents, /<H3>Dovo<\/H3>/)
  assert.match(contents, /A &amp; B/)
  assert.doesNotMatch(contents, /javascript:|credentials|saved page/)
  await manager.getByRole('button', { name: 'Edit bookmark A & B', exact: true }).click()
  await manager.getByRole('textbox', { name: 'Bookmark folder' }).fill('Reading list')
  await manager.getByRole('button', { name: 'Save', exact: true }).click()
  await manager.getByRole('textbox', { name: 'Search bookmarks' }).fill('Reading list')
  await manager.getByRole('button', { name: /^A & B/ }).waitFor()
  const checkTransfer = async () => {
    await manager.getByLabel('Browser transfer passphrase').fill('browser fixture passphrase')
    await manager.getByRole('button', { name: 'Check transfer' }).click()
  }
  await checkTransfer()
  await manager.getByRole('button', { name: 'Send 1 bookmark' }).click()
  await manager.getByText('Encrypted copy saved.').waitFor()
  assert.doesNotMatch(
    await libraryPage.evaluate(() => window.lastTransfer),
    /vpn.test|Reading list|passphrase/,
  )
  await manager.getByRole('button', { name: 'Lock', exact: true }).click()
  await checkTransfer()
  await manager.getByRole('button', { name: 'Review for import' }).click()
  await manager.getByText(/Reading list .* A & B · vpn.test/).waitFor()
  await manager.getByRole('button', { name: 'Lock', exact: true }).click()
  assert.equal(await manager.getByRole('button', { name: 'Save bookmarks' }).count(), 0)
  await checkTransfer()
  await manager.getByRole('button', { name: 'Review for import' }).click()
  for (const status of ['Opened 1 background tab.', 'All pages are already open.']) {
    await manager.getByRole('button', { name: 'Open as tabs' }).click()
    await manager.getByText(status, { exact: true }).waitFor()
    await manager.getByRole('button', { name: 'Review for import' }).click()
  }
  await libraryPage.waitForFunction(() => {
    const state = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
    return (
      state.active === 'active-local' &&
      state.tabs.filter(
        (tab) =>
          tab.url === 'http://vpn.test/app' && tab.kind === 'web' && tab.profileId === 'default',
      ).length === 1
    )
  })
  await manager.getByRole('button', { name: 'Remove transfer' }).click()
  await manager.getByText('No saved copy for this passphrase.').waitFor()
  assert.equal(await manager.getByRole('button', { name: 'Save bookmarks' }).count(), 0)
  await manager.getByText('Encrypted bookmark sync', { exact: true }).click()
  await manager.getByLabel('Bookmark sync passphrase').fill('browser fixture passphrase')
  await manager.getByRole('button', { name: 'Start bookmark sync' }).click()
  await manager.getByText(/Bookmarks synced/).waitFor()
  const initialCopy = await libraryPage.evaluate(() => window.copy)
  assert.doesNotMatch(JSON.stringify(initialCopy), /vpn.test|Reading list|passphrase/)
  const resync = async () => {
    const checked = await libraryPage.evaluate(() => window.checked)
    await manager.getByRole('button', { name: 'Sync now' }).click()
    await libraryPage.waitForFunction((count) => window.checked > count, checked)
    await manager.getByText(/Bookmarks synced/).waitFor()
  }
  await libraryPage.evaluate(() => {
    window.fixtureStore.connected = false
    window.renderBrowser()
  })
  await manager.getByText(/Offline. Local changes stay/).waitFor()
  await libraryPage.evaluate(() => {
    window.fixtureStore.connected = true
    window.renderBrowser()
  })
  await manager.getByText(/Bookmarks synced/).waitFor()
  await resync()
  assert.deepEqual(await libraryPage.evaluate(() => window.copy), initialCopy)
  await manager.getByRole('button', { name: 'Remove bookmark A & B', exact: true }).click()
  await manager.getByRole('button', { name: /^A & B/ }).waitFor({ state: 'hidden' })
  await resync()
  await manager.getByText('Deleted bookmarks (1)').click()
  await manager.getByRole('button', { name: 'Restore A & B' }).click()
  await manager.getByRole('button', { name: /^A & B/ }).waitFor()
  await resync()
  await manager.getByRole('button', { name: 'Remove synced copy' }).click()
  await manager.getByRole('button', { name: 'Start bookmark sync' }).waitFor()
  assert.equal(await libraryPage.evaluate(() => window.copy), null)
  await manager.getByLabel('Bookmark sync passphrase').fill('browser fixture passphrase')
  await manager.getByRole('button', { name: 'Start bookmark sync' }).click()
  await manager.getByText(/Bookmarks synced/).waitFor()
  await libraryPage.evaluate(() => {
    window.copy = null
  })
  await manager.getByRole('button', { name: 'Sync now' }).click()
  await manager.getByText(/encrypted copy was removed or expired/).waitFor()
  assert.equal(await libraryPage.evaluate(() => window.copy), null)
  const groupsKey = await browserGroupVault('browser fixture passphrase', 'fixture-runtime')
  const box = groupsKey.seal({
    links: [{ url: 'https://group.test/', title: 'purple', folder: 'Planning' }],
    removed: [],
  })
  await libraryPage.evaluate(
    (box) => window.fixtureStore.request('/api/browser/transfer', { action: 'save', box }),
    box,
  )
  await manager.getByText('Encrypted tab group sync', { exact: true }).click()
  await manager.getByLabel('Tab group sync passphrase').fill('browser fixture passphrase')
  await manager.getByRole('button', { name: 'Start tab group sync' }).click()
  await manager.getByText(/Groups synced/).waitFor()
  await libraryPage.waitForFunction(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.some(
      (tab) =>
        tab.url === 'https://group.test/' &&
        tab.groupName === 'Planning' &&
        tab.groupColor === 'purple',
    ),
  )
  await manager.getByRole('button', { name: 'Remove synced groups' }).click()
  await manager.getByRole('button', { name: 'Start tab group sync' }).waitFor()
  await manager.getByText('Share pinned tabs', { exact: true }).click()
  await manager.getByLabel('Pinned tabs passphrase').fill('browser fixture passphrase')
  await manager.getByRole('button', { name: 'Sync pinned tabs' }).click()
  await manager.getByText('Shared pins updated · 0').waitFor()
  await manager.getByRole('button', { name: /^Add · .*remote-work/ }).click()
  await manager.getByText('Shared pins updated · 1').waitFor()
  const keyForPins = await browserPinVault('browser fixture passphrase', 'fixture-runtime')
  const sharedPins = await libraryPage.evaluate(() => window.copy)
  assert.deepEqual(keyForPins.open(sharedPins), { urls: ['https://home.example/'], removed: [] })
  assert.doesNotMatch(
    await libraryPage.evaluate(() => window.lastTransfer),
    /home.example|passphrase|remote-work/,
  )
  await libraryPage.waitForFunction(() => {
    const state = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
    return (
      state.active === 'active-local' &&
      state.tabs.some(
        (tab) => tab.kind === 'web' && tab.pinned && tab.homeUrl === 'https://home.example/',
      )
    )
  })
  await manager.getByRole('button', { name: 'Update pins now' }).click()
  await manager.getByText('Shared pins updated · 1').waitFor()
  await libraryPage.evaluate(
    (box) => window.fixtureStore.request('/api/browser/transfer', { action: 'save', box }),
    keyForPins.seal({ urls: [], removed: [] }),
  )
  await manager.getByRole('button', { name: 'Update pins now' }).click()
  await manager.getByText('Shared pins updated · 0').waitFor()
  await libraryPage.waitForFunction(() => {
    const { tabs } = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
    return (
      !tabs.some((tab) => tab.pinned) &&
      tabs.filter((tab) => tab.url === 'https://home.example/').length === 1 &&
      tabs.some((tab) => tab.id === 'mac-pin' && tab.url === 'http://localhost:3000/mac')
    )
  })
  await manager.getByRole('button', { name: 'Remove shared pins' }).click()
  await manager.getByText(/Shared pins removed/).waitFor()
  assert.equal(await libraryPage.evaluate(() => window.copy), null)
  const downloadBackup = libraryPage.waitForEvent('download')
  await manager.getByRole('button', { name: 'Export Dovo backup' }).click()
  const backup = await downloadBackup
  await manager.getByLabel('Bookmark or browser export file').setInputFiles(await backup.path())
  await manager.getByRole('button', { name: 'Import selected' }).waitFor()
  if (process.argv.includes('--chrome-export')) {
    const { exportFixtureTabs } = await import('./check-chrome-tab-export.mjs')
    await manager.getByRole('button', { name: 'Cancel', exact: true }).click()
    await manager
      .getByLabel('Bookmark or browser export file')
      .setInputFiles(await exportFixtureTabs())
    await manager.getByText('Open tabs: 2 tabs · 1 pinned · 1 grouped').waitFor()
    await manager.getByRole('button', { name: 'Import selected' }).click()
    await libraryPage.waitForFunction(() => {
      const { tabs } = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
      return (
        tabs.some((t) => t.url === 'https://migration.test/pin' && t.pinned) &&
        tabs.some(
          (t) =>
            t.url === 'https://migration.test/group' &&
            t.groupName === 'Release checks' &&
            t.groupColor === 'green',
        )
      )
    })
    console.log('Chrome export → Dovo import preserved the pin, group and color.')
  }
  await libraryPage.close()
}
async function checkTabLifecycle() {
  // Exercise manual categories and the real sweep with a controlled clock.
  const lifecycle = await browser.newPage({
    viewport: { width: 1200, height: 800 },
    timezoneId: 'Europe/Amsterdam',
  })
  lifecycle.on('pageerror', (error) => errors.push(error.message))
  await lifecycle.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app" style="height:800px"></div>' }),
  )
  await lifecycle.goto('http://localhost/lifecycle')
  await lifecycle.clock.install({ time: new Date('2026-10-26T12:00:00Z') })
  await lifecycle.evaluate(() => {
    const base = {
      kind: 'web',
      profileId: 'default',
      url: 'http://localhost/current',
      title: 'Current',
      visitedAt: Date.now() - 600000,
      lastActiveAt: Date.now() - 600000,
    }
    localStorage.setItem(
      'dovo.shared-browser-tabs.v1',
      JSON.stringify({
        active: 'current',
        closed: [],
        tabs: [
          { ...base, id: 'current' },
          { ...base, id: 'unused', title: 'Unused', url: 'http://localhost/unused' },
          { ...base, id: 'pinned', title: 'Pinned', pinned: true },
          { ...base, id: 'media', title: 'Media' },
          {
            ...base,
            id: 'remote-media',
            title: 'Remote media '.repeat(50),
            url: 'http://remote.local/' + 'x'.repeat(9000),
            kind: 'remote',
            runtimeId: 'mac',
          },
        ],
      }),
    )
    window.protectedKeys = ['studio:browser:main:media']
    window.activeMedia = ['remote-media']
  })
  await lifecycle.addScriptTag({ content: built.outputFiles[0].text })
  await lifecycle.waitForFunction(
    () =>
      window.calls.some(
        (c) =>
          c.action === 'remote-media-sources' && c.sources.some((s) => s.tabId === 'remote-media'),
      ) || !!document.querySelector('[role="alert"]'),
  )
  assert.deepEqual(
    await lifecycle.getByRole('alert').allTextContents(),
    [],
    'Remote sharing metadata passes native validation',
  )
  const remoteSharingSource = await lifecycle.evaluate(() =>
    window.calls
      .filter((c) => c.action === 'remote-media-sources')
      .at(-1)
      .sources.find((s) => s.tabId === 'remote-media'),
  )
  assert.equal(
    remoteSharingSource.title,
    'Remote media '.repeat(50).slice(0, 200),
    'Long page titles must fit the native sharing boundary',
  )
  assert.equal(
    remoteSharingSource.url,
    ('http://remote.local/' + 'x'.repeat(9000)).slice(0, 8192),
    'Descriptive URLs fit the command without changing the shared tab',
  )
  assert.equal(remoteSharingSource.profileId, 'default')
  assert.equal(remoteSharingSource.connection.address, 'http://mac.local')
  const lifecycleState = () =>
    lifecycle.evaluate(() => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')))
  assert.equal(
    (await lifecycleState()).tabs.find((t) => t.id === 'remote-media').title,
    'Remote media '.repeat(50),
    'Only sharing labels are shortened',
  )
  assert.equal(
    (await lifecycleState()).tabs.find((t) => t.id === 'remote-media').url,
    'http://remote.local/' + 'x'.repeat(9000),
  )
  await lifecycle.getByRole('button', { name: 'Current', exact: false }).first().waitFor()
  await lifecycle.clock.fastForward(120000)
  assert.equal(
    (await lifecycleState()).tabs.some((t) => t.settledAt),
    false,
    'Timers default off',
  )
  await lifecycle.evaluate(() =>
    window.setCleanup({ browserAutoSettleMinutes: 1, browserCloseSettledMinutes: 2 }),
  )
  await lifecycle.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
        (t) => t.id === 'unused',
      )?.settledAt,
  )
  assert.deepEqual(
    (await lifecycleState()).tabs.filter((t) => t.settledAt).map((t) => t.id),
    ['unused'],
  )
  await lifecycle.clock.fastForward(120000)
  await lifecycle.waitForFunction(
    () =>
      !JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.some(
        (t) => t.id === 'unused',
      ),
  )
  assert.equal(
    (await lifecycleState()).closed[0].id,
    'unused',
    'Auto-closed tabs remain recoverable',
  )
  assert.deepEqual(
    (await lifecycleState()).tabs.map((t) => t.id),
    ['current', 'pinned', 'media', 'remote-media'],
  )
  await lifecycle.evaluate(() =>
    window.setCleanup({ browserAutoSettleMinutes: 0, browserCloseSettledMinutes: 0 }),
  )
  for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
    file.endsWith('.css'),
  ))
    await lifecycle.addStyleTag({
      content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
    })
  const lifecycleMenu = () =>
    lifecycle.getByRole('button', { name: 'Browser options', exact: true })
  await lifecycleMenu().click()
  await lifecycle.getByText('Tab & page actions', { exact: true }).click()
  await lifecycle.getByRole('button', { name: 'Settle tab', exact: true }).click()
  await lifecycle.keyboard.press('Escape')
  await lifecycle.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
        (t) => t.id === 'current',
      )?.settledAt,
  )
  await lifecycle.emulateMedia({ reducedMotion: 'reduce' })
  const settledSection = lifecycle.locator('[data-section="settled"]')
  const settledSummary = settledSection.locator(':scope > summary')
  assert.match(await settledSummary.innerText(), /^Settled\s+1$/i)
  assert.equal(
    await lifecycle.locator('[data-section="snoozed"]').count(),
    0,
    'Empty Snoozed section is hidden',
  )
  const tabChevron = async (open) => {
    await lifecycle.waitForFunction(
      ({ element, open }) => {
        const icon = element.querySelector('.studio-list-section-chevron')
        if (!icon) return false
        const matrix = new DOMMatrixReadOnly(getComputedStyle(icon).transform)
        return (
          Math.abs(matrix.a - (open ? 1 : 0)) < 0.001 &&
          Math.abs(matrix.b - (open ? 0 : -1)) < 0.001
        )
      },
      { element: await settledSummary.elementHandle(), open },
    )
  }
  await tabChevron(false)
  await settledSummary.focus()
  await lifecycle.keyboard.press('Enter')
  await tabChevron(true)
  await lifecycle.keyboard.press('Space')
  await tabChevron(false)
  await settledSummary.click()
  await tabChevron(true)
  await lifecycle
    .getByRole('button', { name: /Current/ })
    .first()
    .click()
  await lifecycle.waitForFunction(() => {
    const s = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
    return s.active === 'current' && !s.tabs.find((t) => t.id === 'current').settledAt
  })
  await settledSection.waitFor({ state: 'detached' })
  await lifecycleMenu().click()
  await lifecycle.getByText('Tab & page actions', { exact: true }).click()
  await lifecycle.locator('summary').filter({ hasText: 'Snooze tab' }).click()
  await lifecycle.getByRole('button', { name: 'Snooze for 1 hour', exact: true }).click()
  await lifecycle.keyboard.press('Escape')
  await lifecycle.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
        (t) => t.id === 'current',
      )?.snoozedUntil,
  )
  const snoozedSection = lifecycle.locator('[data-section="snoozed"]')
  await snoozedSection.waitFor()
  assert.match(await snoozedSection.locator(':scope > summary').innerText(), /^Snoozed\s+1$/i)
  await lifecycle.clock.fastForward(3600000)
  await lifecycle.waitForFunction(
    () =>
      !JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
        (t) => t.id === 'current',
      )?.snoozedUntil,
  )
  await snoozedSection.waitFor({ state: 'detached' })
  const activeBeforePicker = (await lifecycleState()).active
  const customWake = await lifecycle.evaluate(() => {
    const date = new Date(Date.now() + 7200000)
    date.setSeconds(0, 0)
    return {
      value: new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16),
      timestamp: date.getTime(),
    }
  })
  const openSnoozePicker = async () => {
    await lifecycle.locator('[data-browser-tab-id="current"]').click({ button: 'right' })
    await lifecycle.getByRole('menuitem', { name: 'Choose date and time…', exact: true }).click()
    await lifecycle.getByRole('dialog', { name: /^Snooze / }).waitFor()
  }
  await openSnoozePicker()
  const picker = lifecycle.getByRole('dialog', { name: /^Snooze / })
  await picker.getByLabel('Wake date and time').fill('2000-01-01T12:00')
  await picker.getByRole('button', { name: 'Snooze', exact: true }).click()
  await picker.getByRole('alert').waitFor()
  assert.equal(
    (await lifecycleState()).tabs.find((tab) => tab.id === 'current').snoozedUntil,
    undefined,
  )
  await picker.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(
    (await lifecycleState()).active,
    activeBeforePicker,
    'Cancelling keeps the selected page',
  )
  await openSnoozePicker()
  await picker.getByLabel('Wake date and time').fill(customWake.value)
  await picker.getByRole('button', { name: 'Snooze', exact: true }).click()
  await picker.waitFor({ state: 'detached' })
  assert.equal(
    (await lifecycleState()).tabs.find((tab) => tab.id === 'current').snoozedUntil,
    customWake.timestamp,
    'Custom snooze uses the chosen local date and time for the menu target',
  )
  assert.equal(
    (await lifecycleState()).active,
    activeBeforePicker,
    'Snoozing a background tab keeps the selected page',
  )
  await lifecycle.close()
}
async function checkCustomization() {
  const custom = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  custom.on('pageerror', (error) => errors.push(error.message))
  await custom.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app" style="height:900px"></div>' }),
  )
  await custom.goto('http://localhost/customization')
  for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
    file.endsWith('.css'),
  ))
    await custom.addStyleTag({
      content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
    })
  await custom.addScriptTag({ content: built.outputFiles[0].text })
  await custom.getByRole('button', { name: 'Thread for this tab', exact: true }).click()
  await custom.getByRole('button', { name: /Destination thread/ }).click()
  await custom.getByTestId('tab-conversation').waitFor()
  assert.equal(await custom.getByTestId('tab-conversation').getAttribute('data-runtime'), 'runtime')
  await custom.getByRole('button', { name: 'Change thread', exact: true }).click()
  assert.equal(
    await custom.getByRole('button', { name: /Mac thread/ }).count(),
    0,
    'Local tab only offers local threads',
  )
  await custom.getByRole('button', { name: /Destination thread/ }).click()
  assert.equal(await custom.getByTestId('tab-conversation').getAttribute('data-runtime'), 'runtime')
  await custom.getByRole('button', { name: 'Close tab thread panel' }).click()
  await custom.getByLabel('Preview URL', { exact: true }).fill('http://example.test/page')
  await custom.getByLabel('Preview URL', { exact: true }).press('Enter')
  await custom.getByRole('button', { name: 'Customize website', exact: true }).click()
  await custom.getByRole('textbox', { name: 'Website JavaScript' }).fill('if (')
  await custom.getByRole('button', { name: 'Save and reload', exact: true }).click()
  await custom.getByRole('alert').filter({ hasText: 'JavaScript:' }).waitFor()
  await custom.getByRole('textbox', { name: 'Website JavaScript' }).fill('')
  await custom.getByRole('textbox', { name: 'Website CSS' }).fill('body { color: red; }')
  await custom.getByRole('button', { name: 'Save and reload' }).click()
  await custom.waitForFunction(() =>
    window.preferences.some((change) =>
      change.browserProfiles?.some((profile) => profile.websites?.length),
    ),
  )
  const savedRules = await custom.evaluate(() => window.preferences.at(-1).browserProfiles)
  assert.deepEqual(savedRules.find((profile) => profile.id === 'default').websites, [
    { origin: 'http://example.test', enabled: true, css: 'body { color: red; }', script: '' },
  ])
  assert.equal(savedRules.find((profile) => profile.id === 'local-work').websites, undefined)
  await custom.getByRole('button', { name: 'Customize website', exact: true }).click()
  await custom.getByRole('button', { name: 'Customize with agent…', exact: true }).click()
  await custom.waitForFunction(() => window.agentDraft?.includes('dovo-website-customization'))
  assert.match(await custom.evaluate(() => window.agentDraft), /http:\/\/example.test/)
  const savedThreadTabs = await custom.evaluate(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')),
  )
  assert.deepEqual(savedThreadTabs.tabs.find((tab) => tab.id === savedThreadTabs.active).thread, {
    id: 'target',
    runtimeId: 'runtime',
  })
  await custom.evaluate(() => {
    const site = {
      origin: 'http://example.test',
      enabled: true,
      css: 'body { color: blue; }',
      script: '',
    }
    window.fixtureStore.runtimes[0].snapshot.workspace.tasks[0].messages.push({
      role: 'assistant',
      text: '```dovo-website-customization\n' + JSON.stringify(site) + '\n```',
    })
    window.renderBrowser()
  })
  await custom.getByRole('button', { name: 'Review website changes', exact: true }).click()
  assert.equal(
    await custom.getByRole('textbox', { name: 'Website CSS' }).inputValue(),
    'body { color: blue; }',
  )
  await custom.keyboard.press('Escape')
  await custom.setViewportSize({ width: 390, height: 844 })
  const threadBounds = await custom
    .getByRole('complementary', { name: 'Browser tab thread', exact: true })
    .boundingBox()
  assert.ok(threadBounds.x >= 0 && threadBounds.width <= 390, 'Thread panel fits a narrow window')
  await custom.screenshot({ path: root + 'work/shared-browser-thread-panel.png' })
  await custom.close()
}
async function checkThreadOwnership() {
  // A restored association cannot expose another computer's read-only editor.
  const ownership = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  ownership.on('pageerror', (error) => errors.push(error.message))
  await ownership.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html class="dark"><body style="margin:0"><div id="app" style="height:900px"></div></body></html>',
    }),
  )
  await ownership.goto('http://localhost/thread-ownership')
  for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
    file.endsWith('.css'),
  ))
    await ownership.addStyleTag({
      content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
    })
  await ownership.evaluate(() =>
    localStorage.setItem(
      'dovo.shared-browser-tabs.v1',
      JSON.stringify({
        active: 'owner-local',
        tabs: [
          {
            id: 'owner-local',
            kind: 'web',
            runtimeId: 'mac',
            profileId: 'default',
            url: 'http://local.test/',
            title: 'Owner local',
            thread: { id: 'remote-target', runtimeId: 'mac' },
          },
          {
            id: 'owner-remote',
            kind: 'remote',
            runtimeId: 'mac',
            profileId: 'remote-work',
            url: 'http://remote.test/',
            title: 'Owner remote',
            thread: { id: 'target', runtimeId: 'runtime' },
          },
        ],
      }),
    ),
  )
  await ownership.addScriptTag({ content: built.outputFiles[0].text })
  await ownership
    .getByText(
      'Choose a thread on this tab’s computer. The saved thread belongs to another computer.',
      { exact: true },
    )
    .waitFor()
  assert.equal(await ownership.getByRole('button', { name: /Mac thread/ }).count(), 0)
  await ownership.getByRole('button', { name: /Destination thread/ }).click()
  await ownership.getByRole('textbox', { name: 'Thread draft' }).fill('Local browser draft')
  await ownership.waitForFunction(
    () => window.fixtureStore.workspace.tasks[0].draft === 'Local browser draft',
  )
  await ownership.getByRole('button', { name: 'Close tab thread panel' }).click()
  await ownership.getByRole('button', { name: 'Thread for this tab', exact: true }).click()
  assert.equal(
    await ownership.getByRole('textbox', { name: 'Thread draft' }).inputValue(),
    'Local browser draft',
  )
  await ownership
    .getByRole('complementary', { name: 'Recent browser tabs' })
    .getByRole('button', { name: /Owner remote/ })
    .first()
    .click()
  await ownership.getByRole('button', { name: 'Use Mac Studio', exact: true }).click()
  await ownership.getByRole('button', { name: /Mac thread/ }).waitFor()
  assert.equal(await ownership.getByRole('button', { name: /Destination thread/ }).count(), 0)
  await ownership.getByRole('button', { name: /Mac thread/ }).click()
  assert.equal(await ownership.getByTestId('tab-conversation').getAttribute('data-runtime'), 'mac')
  await ownership.getByRole('textbox', { name: 'Thread draft' }).fill('Remote browser draft')
  await ownership.getByRole('button', { name: 'Close tab thread panel' }).click()
  await ownership.getByRole('button', { name: 'Thread for this tab', exact: true }).click()
  assert.equal(
    await ownership.getByRole('textbox', { name: 'Thread draft' }).inputValue(),
    'Remote browser draft',
    'Composer cleanup persists to the activated owner',
  )
  const ownedTabs = await ownership.evaluate(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')),
  )
  assert.equal(
    ownedTabs.tabs.find((tab) => tab.id === 'owner-local').runtimeId,
    'runtime',
    'Native tab identity follows its local computer',
  )
  assert.deepEqual(ownedTabs.tabs.find((tab) => tab.id === 'owner-remote').thread, {
    id: 'remote-target',
    runtimeId: 'mac',
  })
  assert.equal(ownedTabs.tabs.find((tab) => tab.id === 'owner-remote').profileId, 'remote-work')
  assert.equal(
    await ownership.evaluate(
      () => window.fixtureStore.runtimes[0].snapshot.workspace.tasks[0].draft,
    ),
    'Local browser draft',
    'Remote editing preserves the local draft',
  )
  await ownership.evaluate(() => {
    window.fixtureStore.setWorkspace((workspace) => ({
      ...workspace,
      repositories: [
        ...workspace.repositories,
        { id: 'mac-scratch', kind: 'scratch', name: 'General', path: '/tmp' },
      ],
    }))
  })
  await ownership.getByRole('button', { name: 'Change thread', exact: true }).click()
  const project = ownership.getByLabel('Project for tab thread')
  assert.equal((await project.innerText()).trim(), 'No Project')
  await ownership.screenshot({ path: root + 'work/browser-no-project-picker.png' })
  await ownership.getByRole('button', { name: 'Create thread for tab', exact: true }).click()
  await ownership.waitForFunction(() => {
    const task = window.fixtureStore.workspace.tasks[0]
    const state = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
    const tab = state.tabs.find((entry) => entry.id === 'owner-remote')
    return (
      task.repositoryId === 'mac-scratch' &&
      tab.thread?.id === task.id &&
      tab.thread.runtimeId === 'mac'
    )
  })
  await ownership.screenshot({ path: root + 'work/browser-no-project-thread.png' })
  const ownerFrame = ownership.locator('iframe').first().contentFrame().locator('body')
  const shortcut = (frame, key, shift = false) =>
    frame.evaluate(
      (_, { key, shift }) =>
        window.parent.postMessage({ channel: 'dovo-browser', type: 'shortcut', key, shift }, '*'),
      { key, shift },
    )
  await shortcut(ownerFrame, 't')
  await ownership.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.length === 3,
  )
  const shortcutTab = await ownership.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
    return state.tabs.find((tab) => tab.id === state.active)
  })
  assert.equal(shortcutTab.runtimeId, 'mac', 'Viewer new-tab shortcut keeps its computer')
  assert.equal(shortcutTab.profileId, 'remote-work', 'Viewer new-tab shortcut keeps its profile')
  await shortcut(ownerFrame, 'w')
  await ownership.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(
    await ownership.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.length,
    ),
    3,
    'Inactive viewers cannot close the selected tab',
  )
  await shortcut(ownership.locator('iframe').last().contentFrame().locator('body'), 'w')
  await ownership.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.length === 2,
  )
  await ownership.close()
}
async function checkSidebarAndSiteControls() {
  // Exercise the compact sidebar and site controls with the production components.
  const controlsPage = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  controlsPage.on('pageerror', (error) => errors.push(error.message))
  await controlsPage.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html class="dark"><body style="margin:0"><div id="app" style="height:800px"></div></body></html>',
    }),
  )
  await controlsPage.goto('http://localhost/')
  await controlsPage.evaluate(() => {
    window.fixturePalette = true
    const tabs = Array.from({ length: 5 }, (_, index) => ({
      id: 'compact-' + index,
      title: 'Website ' + index,
      url: 'https://example.test/' + index,
      kind: 'web',
      profileId: index === 1 ? 'local-work' : 'default',
      pinned: index < 4,
      keepAwake: index < 3,
      favicon:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
    }))
    localStorage.setItem(
      'dovo.shared-browser-tabs.v1',
      JSON.stringify({ tabs, active: 'compact-4' }),
    )
  })
  for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
    file.endsWith('.css'),
  ))
    await controlsPage.addStyleTag({
      content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
    })
  await controlsPage.addScriptTag({ content: built.outputFiles[0].text })
  const compactSidebar = controlsPage.getByRole('complementary', { name: 'Recent browser tabs' })
  const pins = compactSidebar
    .getByLabel('Pinned browser tabs')
    .getByRole('button', { name: / Local ·/ })
  await pins.nth(3).waitFor()
  await controlsPage.evaluate(async () => {
    window.setNativePage('studio:browser:main:compact-4', {
      profileId: 'default',
      url: 'https://example.test/4',
      title: 'Website 4',
      back: false,
      forward: false,
    })
    await window.pollBrowser()
  })
  assert.equal(
    await pins.first().locator('img').count(),
    1,
    'Restored pins retain cached favicons while native icons are loading',
  )
  assert.equal(
    await compactSidebar
      .getByRole('button', { name: /^Website 4 Local/ })
      .locator('img')
      .count(),
    1,
  )
  await controlsPage.evaluate(async () => {
    window.faviconUpdates.push({
      key: 'studio:browser:main:compact-2',
      url: 'https://example.test/2',
      favicon: null,
    })
    await window.pollBrowser()
  })
  await controlsPage.waitForFunction(
    () =>
      !JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
        (tab) => tab.id === 'compact-2',
      ).favicon,
  )
  const pinBounds = await Promise.all([0, 1, 2, 3].map((index) => pins.nth(index).boundingBox()))
  assert.equal(pinBounds[0].y, pinBounds[1].y)
  assert.equal(pinBounds[1].y, pinBounds[2].y)
  assert.ok(
    pinBounds[3].y > pinBounds[0].y,
    'Three compact cards share a row at this sidebar width',
  )
  assert.equal(
    await pins.first().getByText('Website 0', { exact: true }).count(),
    1,
    'Pinned tabs show their visible title under the icon tile',
  )
  assert.ok((await pins.first().getAttribute('title')).startsWith('Website 0\n'))
  assert.equal(
    await compactSidebar.getByRole('button', { name: /^Return .* to home$/ }).count(),
    0,
    'Home stays in the URL bar, not the pinned-tab panel',
  )
  assert.equal(
    await pins.locator('.studio-browser-tab-profile').count(),
    0,
    'Compact pins keep device and profile identity in their accessible name and tooltip',
  )
  assert.match(await pins.first().getAttribute('aria-label'), /This computer · Local Default/)
  assert.match(await pins.nth(1).getAttribute('title'), /This computer · Local Work/)
  assert.equal(
    await compactSidebar
      .locator('[data-browser-tab-id="compact-4"] .studio-browser-tab-profile')
      .textContent(),
    'example.test',
    'Default regular tabs show the site without repeating the local computer name',
  )
  await controlsPage.evaluate(() =>
    window.setCleanup({
      browserProfiles: [
        { id: 'default', name: 'Local Default', emoji: '💼' },
        { id: 'local-work', name: 'Local Work', emoji: '🏠' },
      ],
    }),
  )
  assert.equal(
    await pins.locator('.studio-browser-tab-profile').count(),
    0,
    'Profile emoji updates do not add a badge row to compact pins',
  )
  const pinnedGeometry = () =>
    compactSidebar.locator('[data-browser-tab-id][data-pinned]').evaluateAll((tiles) =>
      tiles.map((tile) => {
        const { x, y, width, height } = tile.getBoundingClientRect()
        const favicon = tile.querySelector('.studio-browser-tab-favicon').getBoundingClientRect()
        return { x, y, width, height, faviconX: favicon.x, faviconY: favicon.y }
      }),
    )
  const idlePinGeometry = await pinnedGeometry()
  assert.ok(
    idlePinGeometry.every(
      (tile) => Math.abs(tile.height - idlePinGeometry[0].height) < 1 && tile.height >= 64,
    ),
    'Pinned tiles keep a consistent stacked height',
  )
  const idleAwakeDot = await pins.first().getByLabel('Kept awake').boundingBox()
  const idleFaviconBounds = await pins.first().locator('.studio-browser-tab-favicon').boundingBox()
  assert.ok(
    idleAwakeDot &&
      idleAwakeDot.x >= idleFaviconBounds.x + idleFaviconBounds.width / 2 &&
      idleAwakeDot.y <= idleFaviconBounds.y + idleFaviconBounds.height / 2,
    'The awake dot sits in the top-right corner of an idle pinned tile',
  )
  await controlsPage.evaluate(async () => {
    window.tabActivityStates = [
      {
        key: 'studio:browser:main:compact-0',
        url: 'https://example.test/0',
        title: 'Website 0',
        badge: 7,
        audible: true,
        muted: false,
        camera: true,
        microphone: true,
        screenSharing: true,
      },
      {
        key: 'studio:browser:main:compact-4',
        url: 'https://example.test/4',
        title: 'Website 4',
        agent: true,
        audible: true,
        muted: false,
        camera: true,
        microphone: true,
        screenSharing: true,
      },
    ]
    await window.pollBrowser()
  })
  await pins.first().getByLabel('7 unread', { exact: true }).waitFor()
  const firstTile = compactSidebar.locator('[data-browser-tab-id="compact-0"]')
  await firstTile.getByRole('img', { name: 'Camera on in Website 0', exact: true }).waitFor()
  await firstTile.getByRole('img', { name: 'Microphone on in Website 0', exact: true }).waitFor()
  await firstTile.getByRole('img', { name: 'Screen sharing in Website 0', exact: true }).waitFor()
  await compactSidebar
    .locator('[data-browser-tab-id="compact-4"]')
    .getByRole('img', { name: 'An agent is connected to Website 4', exact: true })
    .waitFor()
  assert.deepEqual(
    await pinnedGeometry(),
    idlePinGeometry,
    'Media activity does not resize pins, move favicons, or shift adjacent rows',
  )
  assert.equal(await compactSidebar.locator('[aria-label*="available to agents"]').count(), 0)
  const faviconBounds = await pins.first().locator('img').boundingBox()
  const faviconWellBounds = await pins.first().locator('.studio-browser-tab-favicon').boundingBox()
  const pinCenter = await pins.first().boundingBox()
  assert.equal(faviconBounds.width, 20, 'Pinned tiles keep a compact favicon inside the icon well')
  assert.ok(
    Math.abs(faviconBounds.x + faviconBounds.width / 2 - (pinCenter.x + pinCenter.width / 2)) < 1 &&
      Math.abs(
        faviconBounds.y +
          faviconBounds.height / 2 -
          (faviconWellBounds.y + faviconWellBounds.height / 2),
      ) < 1,
    'The pinned favicon stays centered horizontally in the tile and vertically inside its icon well',
  )
  const selectedBeforeMute = await controlsPage.evaluate(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).active,
  )
  await firstTile.getByRole('button', { name: 'Mute tab Website 0', exact: true }).click()
  await firstTile.getByRole('button', { name: 'Unmute tab Website 0', exact: true }).waitFor()
  assert.equal(
    await controlsPage.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).active,
    ),
    selectedBeforeMute,
    'Mute never selects the sounding tab',
  )
  await firstTile.getByRole('button', { name: 'Unmute tab Website 0', exact: true }).click()
  await firstTile.getByRole('button', { name: 'Mute tab Website 0', exact: true }).waitFor()
  const tileBounds = await firstTile.boundingBox()
  const activityBounds = await firstTile.getByLabel('Tab activity', { exact: true }).boundingBox()
  assert.ok(
    activityBounds.width <= tileBounds.width - 6 && activityBounds.height <= 26,
    'Pinned activity wraps within the tile',
  )
  for (const icon of await firstTile.locator('.studio-browser-tab-activity svg').all()) {
    const bounds = await icon.boundingBox()
    assert.equal(bounds.width, 8, 'Pinned activity icons stay small enough for narrow cards')
    assert.equal(bounds.height, 8)
    assert.ok(
      bounds.x >= activityBounds.x &&
        bounds.y >= activityBounds.y &&
        bounds.x + bounds.width <= activityBounds.x + activityBounds.width &&
        bounds.y + bounds.height <= activityBounds.y + activityBounds.height,
      'Each activity icon fits inside its control panel',
    )
  }
  assert.ok(
    activityBounds.y <= tileBounds.y + 4 &&
      activityBounds.y + activityBounds.height <= faviconWellBounds.y + faviconWellBounds.height,
    'Pinned activity stays in the top-right corner above the tile title',
  )
  assert.ok(
    activityBounds.x >= tileBounds.x &&
      activityBounds.x + activityBounds.width <= tileBounds.x + tileBounds.width,
    'All activity controls fit inside a pinned tile',
  )
  const regularTab = compactSidebar.locator('[data-browser-tab-id="compact-4"]')
  const regularTitle = await regularTab.locator('.studio-browser-tab-title').boundingBox()
  const regularIdentity = await regularTab.locator('.studio-browser-tab-profile').boundingBox()
  const type = await regularTab.evaluate((row) => {
    const title = getComputedStyle(row.querySelector('.studio-browser-tab-title'))
    const site = getComputedStyle(row.querySelector('.studio-browser-tab-profile'))
    const style = getComputedStyle(row)
    return {
      title: parseFloat(title.fontSize),
      site: parseFloat(site.fontSize),
      titleWeight: Number(title.fontWeight),
      siteWeight: Number(site.fontWeight),
      padding: style.paddingBlockStart,
      spacing: style.marginBottom,
    }
  })
  assert.ok(type.title > type.site && type.titleWeight > type.siteWeight)
  assert.equal(type.padding, '4px')
  assert.equal(type.spacing, '0px')
  const regularFavicon = await regularTab.locator('.studio-browser-tab-favicon').boundingBox()
  assert.ok(
    regularIdentity.y >= regularTitle.y + regularTitle.height &&
      Math.abs(regularIdentity.x - regularTitle.x) < 1,
    'Regular tab identity badges sit below and align with the title',
  )
  assert.equal(regularFavicon.width, 24, 'Regular tabs retain their compact favicon size')
  assert.equal(
    await regularTab.locator('.studio-browser-tab-source .studio-browser-tab-profile').count(),
    0,
    'Regular tabs keep identity beside the title',
  )
  const regularActivity = await regularTab.getByLabel('Tab activity', { exact: true }).boundingBox()
  assert.ok(
    regularActivity.x >= regularIdentity.x + regularIdentity.width &&
      Math.abs(
        regularActivity.y +
          regularActivity.height / 2 -
          (regularIdentity.y + regularIdentity.height / 2),
      ) < 1,
    'Regular tab activity shares one row with the identity badges below the title',
  )
  assert.equal(
    await regularTab.locator('button button').count(),
    0,
    'Mute remains a separate control',
  )
  await firstTile.getByRole('img', { name: 'Camera on in Website 0', exact: true }).click()
  await controlsPage.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).active === 'compact-0',
  )
  await regularTab.getByRole('img', { name: 'Microphone on in Website 4', exact: true }).click()
  await controlsPage.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).active === 'compact-4',
  )
  await firstTile.click({ position: { x: 3, y: 3 } })
  await controlsPage.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).active === 'compact-0',
  )
  await regularTab.hover()
  await regularTab.getByRole('button', { name: 'Settle tab Website 4', exact: true }).click()
  assert.equal(
    await controlsPage.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).active,
    ),
    'compact-0',
    'Settle never selects another tab',
  )
  // Restore the selection used by the remaining page-permission checks.
  await compactSidebar.locator('[data-section="settled"] > summary').click()
  await regularTab.locator('[data-browser-tab-select]').dispatchEvent('click')
  await pins.first().hover()
  await compactSidebar.screenshot({ path: root + 'work/shared-browser/pinned-tabs-refined.png' })
  assert.equal(
    await pins.first().getByLabel('Kept awake').isVisible(),
    false,
    'The awake dot yields to the activity pill while media indicators are visible',
  )
  const separator = controlsPage.getByRole('separator', { name: 'Resize Browser tabs' })
  await separator.focus()
  await separator.press('ArrowRight')
  await separator.press('ArrowRight')
  await controlsPage.waitForFunction(() => window.preferences.at(-1)?.browserSidebarWidth === 244)
  assert.equal(Math.round((await compactSidebar.boundingBox()).width), 244)
  await compactSidebar.screenshot({ path: root + 'work/shared-browser/pinned-tabs-wide.png' })
  for (let step = 0; step < 6; step++) await separator.press('ArrowLeft')
  await controlsPage.waitForFunction(() => window.preferences.at(-1)?.browserSidebarWidth === 184)
  const narrowPins = await Promise.all([0, 1, 2, 3].map((index) => pins.nth(index).boundingBox()))
  assert.equal(narrowPins[0].y, narrowPins[1].y)
  assert.ok(narrowPins[2].y > narrowPins[0].y, 'Narrow sidebars wrap after two stacked pin tiles')
  assert.equal(narrowPins[2].y, narrowPins[3].y)
  const narrowActiveGeometry = await pinnedGeometry()
  assert.ok(
    narrowActiveGeometry.every((tile) => tile.width >= 48),
    'The card border fits inside the minimum pin width',
  )
  const narrowMic = await firstTile.locator('[data-browser-activity="microphone"]').boundingBox()
  await controlsPage.evaluate(async () => {
    window.savedActivityStates = window.tabActivityStates
    window.tabActivityStates = window.tabActivityStates.map((state) => ({
      ...state,
      audible: false,
      muted: false,
      camera: false,
      screenSharing: false,
      agent: false,
    }))
    await window.pollBrowser()
  })
  await firstTile
    .getByRole('button', { name: 'Mute tab Website 0', exact: true })
    .waitFor({ state: 'hidden' })
  assert.deepEqual(
    await pinnedGeometry(),
    narrowActiveGeometry,
    'Partial activity keeps narrow pins stable',
  )
  const remainingActivity = await firstTile
    .getByLabel('Tab activity', { exact: true })
    .boundingBox()
  assert.ok(
    remainingActivity.width < activityBounds.width,
    'Activity only uses space for visible signals',
  )
  const remainingMic = await firstTile.locator('[data-browser-activity="microphone"]').boundingBox()
  assert.ok(remainingMic.x >= narrowMic.x, 'Remaining activity flows toward the right edge')
  await controlsPage.evaluate(async () => {
    window.tabActivityStates = []
    await window.pollBrowser()
  })
  await firstTile.getByLabel('Tab activity', { exact: true }).waitFor({ state: 'hidden' })
  assert.deepEqual(
    await pinnedGeometry(),
    narrowActiveGeometry,
    'Idle narrow pins retain their space',
  )
  await controlsPage.evaluate(async () => {
    window.tabActivityStates = window.savedActivityStates
    await window.pollBrowser()
  })
  await firstTile.getByRole('button', { name: 'Mute tab Website 0', exact: true }).waitFor()
  await compactSidebar.screenshot({ path: root + 'work/shared-browser/pinned-tabs-narrow.png' })
  await controlsPage.evaluate(async () => {
    window.tabActivityStates = []
    window.setNativePage('studio:browser:main:compact-4', {
      profileId: 'default',
      url: 'https://example.test/4',
      title: 'Website 4',
      back: false,
      forward: false,
    })
    await window.pollBrowser()
  })
  await firstTile.getByLabel('Tab activity', { exact: true }).waitFor({ state: 'detached' })
  await compactSidebar
    .getByRole('img', { name: /An agent is connected/ })
    .waitFor({ state: 'detached' })
  assert.equal(
    await pins.first().getByLabel('7 unread', { exact: true }).count(),
    0,
    'Resolved activity clears its pill and device indicators',
  )
  for (let step = 0; step < 6; step++) await separator.press('ArrowRight')
  await controlsPage.waitForFunction(() => window.preferences.at(-1)?.browserSidebarWidth === 244)
  const currentRow = compactSidebar.getByRole('button', { name: /^Website 4 Local/ })
  const close = compactSidebar.getByRole('button', {
    name: 'Close tab Website 4',
    exact: true,
    includeHidden: true,
  })
  await controlsPage.mouse.move(1000, 750)
  assert.equal(
    await close.evaluate((button) => getComputedStyle(button.parentElement).display),
    'none',
  )
  const titleActionPadding = () =>
    currentRow
      .locator('.studio-browser-tab-title')
      .evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingRight))
  const idlePadding = await titleActionPadding()
  const idleTitleBox = await currentRow.locator('.studio-browser-tab-title').boundingBox()
  assert.equal(idlePadding, 0, 'Idle tab titles use the full row width')
  await currentRow.focus()
  await close.waitFor({ state: 'visible' })
  await controlsPage.keyboard.press('Tab')
  assert.equal(
    await regularTab.locator('.studio-browser-tab-actions :focus').count(),
    1,
    'Keyboard focus reveals actions and can reach them',
  )
  await currentRow.hover()
  await close.waitFor({ state: 'visible' })
  assert.equal(await titleActionPadding(), idlePadding, 'Visible actions keep the title in place')
  assert.deepEqual(
    await currentRow.locator('.studio-browser-tab-title').boundingBox(),
    idleTitleBox,
    'Hover overlay keeps the title stationary',
  )
  assert.equal(
    await close.evaluate((button) => getComputedStyle(button.parentElement).opacity),
    '1',
  )
  await compactSidebar.getByRole('button', { name: 'Settle tab Website 4', exact: true }).waitFor()
  const permissionList = controlsPage.getByLabel('Website permissions', { exact: true })
  const inspectFromPalette = async () => {
    await controlsPage.evaluate(() => window.openFixturePalette())
    const search = controlsPage.getByRole('combobox', { name: 'Search commands' })
    await search.fill('TLS certificate')
    await search.press('Enter')
    await permissionList.waitFor()
    await permissionList.getByRole('button', { name: 'View certificate' }).waitFor()
    // Check focus after the command palette has finished closing.
    await controlsPage.waitForFunction(
      () => !document.querySelector('[data-slot="dialog-content"][data-closed]'),
    )
    await controlsPage.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    assert.ok(
      await permissionList.evaluate((panel) => panel.contains(document.activeElement)),
      'The palette leaves keyboard focus inside website information',
    )
  }
  await controlsPage.setViewportSize({ width: 440, height: 800 })
  await controlsPage.locator('.studio-browser-toolbar[data-compact="true"]').first().waitFor()
  await inspectFromPalette()
  await controlsPage.keyboard.press('Escape')
  await permissionList.waitFor({ state: 'hidden' })
  await controlsPage.keyboard.press('Escape')
  await controlsPage.setViewportSize({ width: 1200, height: 800 })
  await controlsPage.locator('.studio-browser-toolbar[data-compact="false"]').first().waitFor()
  await inspectFromPalette()
  await controlsPage.getByRole('combobox', { name: 'Automatic PiP permission' }).waitFor()
  await controlsPage.getByRole('combobox', { name: 'Notifications permission' }).waitFor()
  assert.equal(
    await permissionList.getByRole('combobox').count(),
    2,
    'A site without requests shows Notifications and Automatic PiP',
  )
  await permissionList.getByRole('button', { name: 'View certificate' }).click()
  const chain = permissionList.getByRole('region', { name: 'Certificate chain' })
  await chain.getByText('CN=Bank test').waitFor()
  await chain.getByText('AB:CD').waitFor()
  await chain.getByText('TLS 1.3 · AES_128_GCM').waitFor()
  await controlsPage.screenshot({ path: root + 'work/shared-browser/website-certificate.png' })
  await permissionList.getByRole('button', { name: 'Hide certificate' }).click()
  await permissionList.getByRole('button', { name: 'View certificate' }).click()
  await chain.waitFor()
  await controlsPage.evaluate(async () => {
    window.setNativePage('studio:browser:main:compact-4', {
      profileId: 'default',
      url: 'https://example.test/4',
      title: 'Website 4',
      back: false,
      forward: false,
      documentRevision: 2,
      certificate: {
        origin: 'https://example.test',
        protocol: 'TLS 1.3',
        chain: [],
        leaf: { subject: 'bank.example.test', issuer: 'Test issuer' },
      },
    })
    await window.pollBrowser()
  })
  await chain.waitFor({ state: 'hidden' })
  await permissionList.getByRole('button', { name: 'View certificate' }).click()
  await chain.getByText('bank.example.test', { exact: true }).waitFor()
  await chain.getByText('Chromium did not provide the certificate chain for this page.').waitFor()
  assert.equal(await chain.getByText('SHA-256 fingerprint').count(), 0)
  await permissionList.getByRole('button', { name: 'Hide certificate' }).click()
  await permissionList.locator('[aria-busy="false"]').waitFor()
  await controlsPage.getByRole('combobox', { name: 'Notifications permission' }).click()
  await controlsPage.getByRole('option', { name: 'Block', exact: true }).click()
  await controlsPage.waitForFunction(() =>
    window.calls.some(
      (command) =>
        command.action === 'set-site-permission' &&
        command.origin === 'https://example.test' &&
        command.permission === 'notifications' &&
        command.setting === 'block',
    ),
  )
  await controlsPage.getByRole('combobox', { name: 'Notifications permission' }).click()
  await controlsPage.getByRole('option', { name: 'Ask every time', exact: true }).click()
  await permissionList.locator('[aria-busy="false"]').waitFor()
  await permissionList.getByRole('heading').click()
  await controlsPage.mouse.move(1150, 700)
  const permissionCaptureStyle = await controlsPage.addStyleTag({
    content: 'img[aria-hidden][src^="data:image/png"] { filter: grayscale(1) brightness(0.12); }',
  })
  await controlsPage.screenshot({ path: root + 'work/shared-browser/site-permissions-fresh.png' })
  await controlsPage.keyboard.press('Escape')
  await controlsPage.evaluate(() =>
    window.setSiteRequests('default', 'https://example.test', [
      'notifications',
      'microphone',
      'camera',
      'idle-detection',
      'clipboard-read',
    ]),
  )
  await controlsPage.getByRole('button', { name: 'Website permissions and site data' }).click()
  await controlsPage.getByRole('combobox', { name: 'Microphone permission' }).waitFor()
  assert.equal(await permissionList.getByRole('combobox').count(), 6)
  assert.equal(
    await controlsPage.getByRole('combobox', { name: 'USB devices permission' }).count(),
    0,
  )
  await permissionList.locator('[aria-busy="false"]').waitFor()
  await permissionList.getByRole('heading').click()
  await controlsPage.mouse.move(1150, 700)
  await controlsPage.screenshot({
    path: root + 'work/shared-browser/site-permissions-requested.png',
  })
  await permissionCaptureStyle.evaluate((node) => node.remove())
  await controlsPage.getByRole('combobox', { name: 'Microphone permission' }).click()
  await controlsPage.getByRole('option', { name: 'Allow', exact: true }).click()
  await controlsPage.waitForFunction(() =>
    window.calls.some(
      (command) =>
        command.action === 'set-site-permission' &&
        command.origin === 'https://example.test' &&
        command.permission === 'microphone' &&
        command.setting === 'allow',
    ),
  )
  await controlsPage.getByRole('combobox', { name: 'Camera permission' }).click()
  await controlsPage.getByRole('option', { name: 'Block', exact: true }).click()
  await controlsPage.getByRole('combobox', { name: 'Device presence permission' }).click()
  await controlsPage.getByRole('option', { name: 'Allow', exact: true }).click()
  await controlsPage.waitForFunction(() =>
    window.calls.some(
      (command) =>
        command.action === 'set-site-permission' &&
        command.permission === 'idle-detection' &&
        command.setting === 'allow',
    ),
  )
  await controlsPage.getByRole('combobox', { name: 'Automatic PiP permission' }).click()
  await controlsPage.getByRole('option', { name: 'Allow', exact: true }).click()
  await controlsPage.getByRole('combobox', { name: 'Read clipboard permission' }).click()
  await controlsPage.getByRole('option', { name: 'Block', exact: true }).click()
  await controlsPage.getByRole('button', { name: 'Request notifications permission' }).click()
  await controlsPage.waitForFunction(() =>
    window.calls.some(
      (command) =>
        command.action === 'request-site-permission' && command.permission === 'notifications',
    ),
  )
  await controlsPage.getByRole('button', { name: 'Website permissions and site data' }).click()
  assert.equal(
    (
      await controlsPage.getByRole('combobox', { name: 'Device presence permission' }).innerText()
    ).trim(),
    'Allow',
  )
  assert.equal(
    (await controlsPage.getByRole('combobox', { name: 'Camera permission' }).innerText()).trim(),
    'Block',
  )
  assert.equal(
    (
      await controlsPage.getByRole('combobox', { name: 'Automatic PiP permission' }).innerText()
    ).trim(),
    'Allow',
  )
  assert.equal(
    (
      await controlsPage.getByRole('combobox', { name: 'Read clipboard permission' }).innerText()
    ).trim(),
    'Block',
  )
  await controlsPage.getByRole('button', { name: 'Cookies and site data…' }).click()
  assert.equal(
    await controlsPage.evaluate(() =>
      window.calls.some((command) => command.action === 'clear-site-data'),
    ),
    false,
  )
  await controlsPage.getByRole('button', { name: 'Clear site data', exact: true }).click()
  await controlsPage.waitForFunction(() =>
    window.calls.some(
      (command) =>
        command.action === 'clear-site-data' && command.origin === 'https://example.test',
    ),
  )
  await controlsPage.screenshot({ path: root + 'work/shared-browser/compact-site-controls.png' })
  await controlsPage.keyboard.press('Escape')
  await pins.first().click({ button: 'right' })
  await controlsPage.getByRole('menuitem', { name: 'Unpin tab', exact: true }).click()
  await controlsPage.waitForFunction(
    () =>
      !JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
        (tab) => tab.id === 'compact-0',
      ).pinned,
  )
  await compactSidebar.getByRole('button', { name: /^Website 0 Local/ }).click({ button: 'right' })
  await controlsPage.getByRole('menuitem', { name: 'Move to new window', exact: true }).click()
  await controlsPage.waitForFunction(() => window.transferredTab?.tab.id === 'compact-0')
  const transferred = await controlsPage.evaluate(() => window.transferredTab)
  assert.equal(transferred.targetWindowId, undefined)
  assert.equal(
    await controlsPage.evaluate(() =>
      window.calls.some(
        (command) => command.action === 'close' && command.key === window.transferredTab.key,
      ),
    ),
    false,
    'Moving retains the native page',
  )
  await compactSidebar.getByRole('button', { name: /^Website 2 Local/ }).click({ button: 'right' })
  await controlsPage.getByRole('menuitem', { name: 'Detach without sidebars', exact: true }).click()
  await controlsPage.waitForFunction(() => window.transferredTab?.tab.id === 'compact-2')
  assert.equal(await controlsPage.evaluate(() => window.transferredTab.tab.pinned), true)
  assert.equal(
    await controlsPage.evaluate(
      () => window.calls.findLast((command) => command.action === 'move-tab').pageOnly,
    ),
    true,
  )
  assert.equal(await controlsPage.evaluate(() => window.transferredTab.targetWindowId), undefined)
  await controlsPage.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
        (tab) => tab.id === 'compact-2',
      )?.detached === window.transferredTab.key,
  )
  await controlsPage.evaluate(() => {
    window.fixturePageOnly = true
    window.setCleanup({ browserLinkOpening: 'tab' })
    window.renderBrowser()
  })
  await controlsPage.getByLabel('Preview URL', { exact: true }).waitFor()
  assert.equal(await controlsPage.getByLabel('Recent browser tabs', { exact: true }).count(), 0)
  for (const name of ['New browser tab', 'New browser tab options'])
    assert.equal(
      await controlsPage.getByRole('button', { name, exact: true }).count(),
      0,
      'Page-only windows have no new-tab controls',
    )
  assert.equal(
    await controlsPage.getByRole('button', { name: 'Thread for this tab', exact: true }).count(),
    0,
  )
  assert.equal(
    await controlsPage.getByRole('button', { name: 'Customize website', exact: true }).count(),
    0,
  )
  const opener = await controlsPage.getByLabel('Preview URL', { exact: true }).inputValue()
  const originalPinTransfer = await controlsPage.evaluate(() => window.transferredTab)
  for (const [destination, expected] of [
    ['Main window', { targetMain: true }],
    ['New window', { pageOnly: true }],
    ['Other browser window', { targetWindowId: 2 }],
  ]) {
    const windowTransfers = await controlsPage.evaluate(
      () => window.calls.filter((command) => command.action === 'move-tab').length,
    )
    await controlsPage.evaluate(async () => {
      window.createdTabs.push({
        key: 'compact-blank-link',
        url: 'https://example.test/new-window',
        profileId: 'default',
        active: true,
        openerKey: 'compact-source',
      })
      await window.pollBrowser()
    })
    const chooser = controlsPage.getByRole('dialog', {
      name: 'Open link in another window',
      exact: true,
    })
    const linkPreview = controlsPage.getByRole('region', { name: 'Link preview', exact: true })
    await linkPreview.waitFor()
    assert.equal(await chooser.count(), 0, 'Show the link preview before choosing a window')
    assert.equal(
      await linkPreview.getByLabel('Link preview URL', { exact: true }).inputValue(),
      'https://example.test/new-window',
    )
    await linkPreview.getByRole('button', { name: 'Open in another window', exact: true }).click()
    await chooser.waitFor()
    assert.equal(
      await controlsPage.evaluate(
        () => window.calls.filter((command) => command.action === 'move-tab').length,
      ),
      windowTransfers,
      'No move before choosing a destination',
    )
    if (destination === 'New window') {
      await controlsPage.evaluate(() => {
        window.fixtureNavigatedAway = true
        window.renderBrowser()
      })
      await chooser.waitFor({ state: 'detached' })
      await controlsPage.evaluate(() => {
        window.fixtureNavigatedAway = false
        window.renderBrowser()
      })
      await chooser.waitFor()
    }
    await chooser.getByRole('button', { name: destination, exact: true }).click()
    await controlsPage.waitForFunction(
      (before) => window.calls.filter((command) => command.action === 'move-tab').length > before,
      windowTransfers,
    )
    await chooser.waitFor({ state: 'detached' })
    const blankTransfer = await controlsPage.evaluate(() =>
      window.calls.findLast((command) => command.action === 'move-tab'),
    )
    for (const [key, value] of Object.entries(expected)) assert.equal(blankTransfer[key], value)
    assert.equal(blankTransfer.key, 'compact-blank-link')
    assert.equal(blankTransfer.tab.url, 'https://example.test/new-window')
    assert.equal(blankTransfer.tab.previewOf, undefined)
    await controlsPage
      .getByRole('status')
      .filter({ hasText: 'Link opened in another window' })
      .waitFor()
    assert.equal(
      await controlsPage.getByLabel('Preview URL', { exact: true }).inputValue(),
      opener,
      'New-window links keep the opener address',
    )
    await controlsPage.getByRole('button', { name: 'Dismiss new window notice' }).click()
  }
  await controlsPage.evaluate(async () => {
    window.createdTabs.push({
      key: 'compact-cancel-link',
      url: 'https://example.test/cancel-window',
      profileId: 'default',
      active: true,
    })
    await window.pollBrowser()
  })
  await controlsPage
    .getByRole('region', { name: 'Link preview', exact: true })
    .getByRole('button', { name: 'Open in another window', exact: true })
    .click()
  await controlsPage
    .getByRole('dialog', { name: 'Open link in another window', exact: true })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click()
  assert.equal(
    await controlsPage.evaluate(() =>
      window.calls.some(
        (command) => command.action === 'close' && command.key === 'compact-cancel-link',
      ),
    ),
    false,
    'Cancelling the window choice keeps the preview and its page state',
  )
  await controlsPage
    .getByRole('region', { name: 'Link preview', exact: true })
    .getByRole('button', { name: 'Close preview', exact: true })
    .click()
  assert.equal(await controlsPage.getByLabel('Preview URL', { exact: true }).inputValue(), opener)
  await controlsPage.evaluate(async () => {
    window.failWindowMove = true
    window.createdTabs.push({
      key: 'compact-failed-link',
      url: 'https://example.test/retry-window',
      profileId: 'default',
      active: true,
    })
    await window.pollBrowser()
  })
  const retryChooser = controlsPage.getByRole('dialog', {
    name: 'Open link in another window',
    exact: true,
  })
  await controlsPage
    .getByRole('region', { name: 'Link preview', exact: true })
    .getByRole('button', { name: 'Open in another window', exact: true })
    .click()
  await retryChooser.getByRole('button', { name: 'Other browser window', exact: true }).click()
  await retryChooser.getByRole('alert').filter({ hasText: 'Destination closed' }).waitFor()
  assert.equal(await controlsPage.getByLabel('Preview URL', { exact: true }).inputValue(), opener)
  assert.equal(
    await controlsPage.evaluate(() =>
      window.calls.some(
        (command) => command.action === 'close' && command.key === 'compact-failed-link',
      ),
    ),
    false,
  )
  await controlsPage.evaluate(() => (window.failWindowMove = false))
  await retryChooser.getByRole('button', { name: 'Main window', exact: true }).click()
  await retryChooser.waitFor({ state: 'detached' })
  await controlsPage.evaluate((original) => (window.transferredTab = original), originalPinTransfer)
  await controlsPage.evaluate(() => {
    window.fixturePageOnly = false
    window.setCleanup({ browserLinkOpening: undefined })
    window.renderBrowser()
  })
  const detachedPin = compactSidebar.locator('[data-browser-tab-id="compact-2"]')
  assert.equal(await detachedPin.getAttribute('data-detached'), 'true')
  const beforeFocus = await controlsPage.evaluate(() => window.calls.length)
  await detachedPin.getByRole('button', { name: /Open in detached window/ }).click()
  await controlsPage.waitForFunction(() =>
    window.calls.some(
      (command) =>
        command.action === 'focus-detached-browser' && command.key === window.transferredTab.key,
    ),
  )
  assert.equal(
    await controlsPage.evaluate(
      (start) =>
        window.calls
          .slice(start)
          .some(
            (command) => command.action === 'show' && command.key === window.transferredTab.key,
          ),
      beforeFocus,
    ),
    false,
    'A detached shortcut focuses the live window without creating another page',
  )
  assert.equal(
    await controlsPage.evaluate(() =>
      window.calls
        .findLast((command) => command.action === 'sync-tabs')
        .tabs.some((item) => item.tab.id === 'compact-2'),
    ),
    false,
    'The source does not claim ownership of the detached page',
  )
  const pinOrder = await compactSidebar
    .locator('[data-pinned]')
    .evaluateAll((rows) => rows.map((row) => row.dataset.browserTabId))
  const returningPin = await controlsPage.evaluate(() => window.transferredTab)
  await controlsPage.evaluate(async (transferred) => {
    window.detachedTabs = window.detachedTabs.filter((key) => key !== transferred.key)
    window.movedTabs.push({
      key: transferred.key,
      tab: { ...transferred.tab, title: 'Returned pinned page', url: 'http://lan.local/returned' },
    })
    await window.pollBrowser()
  }, returningPin)
  await controlsPage.waitForFunction(
    () =>
      !JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
        (tab) => tab.id === 'compact-2',
      )?.detached,
  )
  assert.deepEqual(
    await compactSidebar
      .locator('[data-pinned]')
      .evaluateAll((rows) => rows.map((row) => row.dataset.browserTabId)),
    pinOrder,
    'Returning replaces the shortcut without changing pinned order',
  )
  assert.equal(
    await compactSidebar.locator('[data-browser-tab-id="compact-2"]').getAttribute('data-detached'),
    null,
  )
  await compactSidebar.getByRole('button', { name: /^Website 1 Local/ }).click({ button: 'right' })
  await controlsPage.getByRole('menuitem', { name: 'Move to another window', exact: false }).hover()
  await controlsPage.getByRole('menuitem', { name: 'Other browser window', exact: true }).click()
  await controlsPage.waitForFunction(() => window.transferredTab?.targetWindowId === 2)
  await currentRow.click({ button: 'right' })
  await controlsPage.getByRole('menuitem', { name: 'Settle tab', exact: true }).click()
  await controlsPage.waitForFunction(
    () =>
      !!JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
        (tab) => tab.id === 'compact-4',
      ).settledAt,
  )
  // An empty destination consumes its move inbox and adopts the same native key.
  await controlsPage.evaluate(async (transferred) => {
    window.movedTabs.push({ key: transferred.key, tab: transferred.tab })
    window.createdTabs.push({
      key: 'concurrent-extension',
      url: 'https://example.test/extension',
      profileId: 'work',
      active: false,
    })
    window.closedTabs.push(transferred.key.replace('compact-0', 'compact-4'))
    await window.pollBrowser()
  }, transferred)
  await controlsPage.waitForFunction(
    (key) => window.calls.some((command) => command.action === 'show' && command.key === key),
    transferred.key,
  )
  assert.equal(
    await compactSidebar
      .getByRole('button', { name: /^Website 0 Local/ })
      .getAttribute('aria-current'),
    'page',
  )
  await compactSidebar.getByRole('button', { name: /^example.test\/extension Local/ }).waitFor()
  assert.equal(
    await compactSidebar.getByRole('button', { name: /^Website 4 Local/ }).count(),
    0,
    'Moves must not drop simultaneous extension creation or closure events',
  )
  await compactSidebar.getByRole('button', { name: 'New browser tab options', exact: true }).click()
  await controlsPage.getByRole('menuitem', { name: 'Mac Studio', exact: true }).click()
  await controlsPage
    .getByLabel('Preview URL', { exact: true })
    .fill('http://localhost:3000/remote-icon')
  await controlsPage.getByLabel('Preview URL', { exact: true }).press('Enter')
  await controlsPage.getByRole('button', { name: /^Page .*Remote · Mac Studio/ }).waitFor()
  const icon = await compactSidebar
    .getByLabel('Pinned browser tabs')
    .locator('img')
    .first()
    .getAttribute('src')
  await controlsPage.evaluate((favicon) => {
    document
      .querySelector('iframe')
      .contentWindow.postMessage({ type: 'fixture-favicon', favicon }, '*')
  }, icon)
  const remoteIconRow = compactSidebar.getByRole('button', { name: /^Page .*Remote · Mac Studio/ })
  await remoteIconRow.locator('img').waitFor()
  assert.equal(await remoteIconRow.locator('img').getAttribute('src'), icon)
  await controlsPage.evaluate(() =>
    document
      .querySelector('iframe')
      .contentWindow.postMessage({ type: 'fixture-favicon', favicon: null }, '*'),
  )
  await controlsPage.waitForFunction(
    () =>
      !JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
        (tab) => tab.kind === 'remote',
      ).favicon,
  )
  assert.equal(
    await remoteIconRow.locator('img').count(),
    0,
    'A definitive missing icon clears the remote favicon',
  )
  await firstTile.locator('[data-browser-tab-select]').click()
  await remoteIconRow.locator('..').hover()
  await remoteIconRow
    .locator('..')
    .getByRole('button', { name: /^Close tab / })
    .click()
  assert.equal(
    await controlsPage.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).active,
    ),
    'compact-0',
    'Close never selects another tab',
  )
  await compactSidebar.locator('[data-browser-tab-id="compact-2"]').click({ button: 'right' })
  await controlsPage.getByRole('menuitem', { name: 'Detach to new window', exact: true }).click()
  await controlsPage.waitForFunction(
    () =>
      !!JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.find(
        (tab) => tab.id === 'compact-2',
      )?.detached,
  )
  const localIds = await controlsPage.evaluate(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
      .tabs.filter((tab) => !tab.detached)
      .map((tab) => tab.id),
  )
  for (const id of localIds) {
    const row = compactSidebar.locator(`[data-browser-tab-id="${id}"]`)
    if ((await row.getAttribute('data-pinned')) !== null) {
      await row.click({ button: 'right' })
      await controlsPage.getByRole('menuitem', { name: 'Unpin tab', exact: true }).click()
    }
    await row.click({ button: 'right' })
    await controlsPage.getByRole('menuitem', { name: 'Close tab', exact: true }).click()
  }
  await controlsPage.waitForFunction(() => {
    const saved = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
    return (
      saved.tabs.length === 2 && saved.tabs.some((tab) => !tab.detached && tab.id === saved.active)
    )
  })
  // Native page closure must also leave a usable source page beside the shortcut.
  await controlsPage.evaluate(async () => {
    const local = window.calls.findLast((command) => command.action === 'sync-tabs').tabs[0]
    window.closedTabs.push(local.key)
    window.closedFallbackId = local.tab.id
    await window.pollBrowser()
  })
  await controlsPage.waitForFunction(() => {
    const saved = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
    return (
      saved.tabs.length === 2 &&
      saved.tabs.some(
        (tab) => !tab.detached && tab.id === saved.active && tab.id !== window.closedFallbackId,
      )
    )
  })
  await controlsPage.evaluate(() => {
    window.fixtureActivityBar = true
    window.renderBrowser()
  })
  await controlsPage
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Browser', exact: true })
    .click({ button: 'right' })
  await controlsPage.getByRole('menuitem', { name: 'Detach browser', exact: true }).click()
  await controlsPage.waitForFunction(() => {
    const saved = JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1'))
    const detached = window.calls.findLast((command) => command.action === 'detach-tabs')
    return (
      detached &&
      detached.tabs.every((item) => !item.tab.detached) &&
      saved.tabs.length === 2 &&
      saved.tabs.some((tab) => tab.detached) &&
      saved.tabs.some((tab) => !tab.detached && tab.id === saved.active)
    )
  })
  await controlsPage.close()
}
async function checkTabOrder() {
  const orderPage = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  orderPage.on('pageerror', (error) => errors.push(error.message))
  await orderPage.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app" style="height:800px"></div>' }),
  )
  const loadOrderPage = async () => {
    await orderPage.goto('http://localhost/tab-order')
    for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
      file.endsWith('.css'),
    ))
      await orderPage.addStyleTag({
        content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
      })
    await orderPage.addScriptTag({ content: built.outputFiles[0].text })
  }
  await orderPage.goto('http://localhost/tab-order')
  await orderPage.evaluate(() => {
    const base = {
      kind: 'web',
      profileId: 'default',
      url: 'http://localhost/order',
      runtimeId: 'runtime',
    }
    localStorage.setItem(
      'dovo.shared-browser-tabs.v1',
      JSON.stringify({
        active: 'normal-a',
        tabs: [
          { ...base, id: 'pin-a', title: 'Pin A', pinned: true, visitedAt: 1 },
          { ...base, id: 'pin-b', title: 'Pin B', pinned: true, visitedAt: 50 },
          { ...base, id: 'normal-a', title: 'Normal A', visitedAt: 100 },
          { ...base, id: 'normal-b', title: 'Normal B', visitedAt: 20 },
          { ...base, id: 'normal-c', title: 'Normal C', visitedAt: 30 },
        ],
      }),
    )
  })
  await loadOrderPage()
  const row = (id) => orderPage.locator(`[data-browser-tab-id="${id}"]`)
  const visibleOrder = () =>
    orderPage
      .locator('[data-browser-tab-id]')
      .evaluateAll((rows) => rows.map((row) => row.dataset.browserTabId))
  await row('pin-a').waitFor()
  assert.deepEqual((await visibleOrder()).slice(0, 2), ['pin-a', 'pin-b'], 'Pins ignore activity')
  assert.equal(await row('pin-a').getAttribute('draggable'), 'true')
  assert.equal(await row('normal-b').getAttribute('draggable'), 'false')
  await row('pin-b').dragTo(row('pin-a'), { targetPosition: { x: 4, y: 20 } })
  await orderPage.waitForFunction(
    () => document.querySelector('[data-browser-tab-id]')?.dataset.browserTabId === 'pin-b',
  )
  await row('pin-a').getByRole('button').first().click()
  assert.deepEqual(
    (await visibleOrder()).slice(0, 2),
    ['pin-b', 'pin-a'],
    'Selecting a pin must not reorder it',
  )
  await orderPage.getByRole('button', { name: 'Browser options', exact: true }).click()
  await orderPage.getByRole('switch', { name: 'Order tabs by activity' }).uncheck()
  await orderPage.keyboard.press('Escape')
  assert.equal(await row('normal-b').getAttribute('draggable'), 'true')
  await row('normal-c').dragTo(row('normal-a'), { targetPosition: { x: 30, y: 3 } })
  assert.deepEqual(await visibleOrder(), ['pin-b', 'pin-a', 'normal-c', 'normal-a', 'normal-b'])
  await row('normal-a').getByRole('button').first().click()
  assert.deepEqual(
    await visibleOrder(),
    ['pin-b', 'pin-a', 'normal-c', 'normal-a', 'normal-b'],
    'Selecting a normal tab preserves manual order',
  )
  await row('normal-b').getByRole('button').first().focus()
  await orderPage.keyboard.press('Alt+ArrowUp')
  assert.deepEqual(await visibleOrder(), ['pin-b', 'pin-a', 'normal-c', 'normal-b', 'normal-a'])
  const savedOrder = await orderPage.evaluate(() =>
    JSON.parse(localStorage.getItem('dovo.shared-browser-tabs.v1')).tabs.map((tab) => tab.id),
  )
  await orderPage.getByRole('button', { name: 'Browser options', exact: true }).click()
  await orderPage.getByRole('switch', { name: 'Order tabs by activity' }).check()
  await orderPage.keyboard.press('Escape')
  await row('normal-b').getByRole('button').first().click()
  assert.equal((await visibleOrder())[2], 'normal-a', 'Activity mode ignores selection')
  await orderPage.getByLabel('Preview URL', { exact: true }).fill('http://navigation.lan/new')
  await orderPage.keyboard.press('Enter')
  await orderPage.waitForFunction(
    () =>
      document.querySelectorAll('[data-browser-tab-id]')[2]?.dataset.browserTabId === 'normal-b',
  )
  assert.equal((await visibleOrder())[2], 'normal-b', 'Activity mode follows navigation')
  await orderPage.getByRole('button', { name: 'Browser options', exact: true }).click()
  await orderPage.getByRole('switch', { name: 'Order tabs by activity' }).uncheck()
  await orderPage.keyboard.press('Escape')
  assert.deepEqual(await visibleOrder(), savedOrder, 'Returning to manual mode restores its order')
  await loadOrderPage()
  // The harness preference store is recreated on reload; the production preference reload is unit-tested.
  await orderPage.evaluate(() => window.setCleanup({ browserSortByActivity: false }))
  assert.deepEqual(await visibleOrder(), savedOrder, 'Manual order survives reload')
  const lastShownKey = await orderPage.evaluate(
    () => window.calls.findLast((call) => call.action === 'show').key,
  )
  const nextTab = (await row('normal-c').getByRole('button').first().getAttribute('aria-current'))
    ? 'normal-b'
    : 'normal-c'
  await row(nextTab).getByRole('button').first().click()
  await orderPage.waitForFunction(
    (key) =>
      window.calls.some((call) => call.action === 'hide' && call.key === key && !call.occluded),
    lastShownKey,
  )
  await orderPage.getByRole('button', { name: 'Browser options', exact: true }).click()
  await orderPage.waitForFunction(
    () => window.calls.findLast((call) => call.action === 'hide')?.occluded === true,
  )
  await orderPage.keyboard.press('Escape')
  await orderPage.waitForFunction(
    () =>
      window.calls.findLast((call) => ['show', 'hide'].includes(call.action))?.action === 'show',
  )
  const beforeViewport = await orderPage.evaluate(() => window.calls.length)
  await orderPage.getByRole('button', { name: 'Browser options', exact: true }).click()
  await orderPage.getByRole('combobox', { name: 'Viewport', exact: true }).click()
  await orderPage.getByRole('option', { name: /Phone/ }).click()
  await orderPage
    .getByRole('combobox', { name: 'Viewport', exact: true })
    .waitFor({ state: 'hidden' })
  // Closing the popover restores trigger focus. Dismiss its tooltip before checking the page.
  await orderPage.keyboard.press('Escape')
  await orderPage.waitForFunction(
    (start) => window.calls.slice(start).some((call) => call.action === 'show' && call.viewport),
    beforeViewport,
  )
  assert.equal(
    await orderPage.evaluate(
      (start) => window.calls.slice(start).some((call) => call.action === 'hide' && !call.occluded),
      beforeViewport,
    ),
    false,
    'Viewport reconfiguration must not leave the page',
  )
  const portraitShow = await orderPage.evaluate(() =>
    window.calls.findLast((call) => call.action === 'show'),
  )
  const portrait = portraitShow.viewport
  assert.deepEqual(
    portraitShow.safeAreaInsets,
    { top: 59, right: 0, bottom: 34, left: 0 },
    'Phone viewport preset applies portrait safe-area insets by default',
  )
  await orderPage.getByRole('button', { name: 'Browser options', exact: true }).click()
  await orderPage.getByRole('button', { name: 'Rotate', exact: true }).click()
  await orderPage.waitForFunction(({ width, height }) => {
    const last = window.calls.findLast((call) => call.action === 'show')
    return last?.viewport?.width === height && last?.viewport?.height === width
  }, portrait)
  assert.deepEqual(
    await orderPage.evaluate(
      () => window.calls.findLast((call) => call.action === 'show').safeAreaInsets,
    ),
    { top: 0, right: 59, bottom: 21, left: 59 },
    'Rotated Phone viewport preset switches to landscape safe-area insets',
  )
  await orderPage.getByRole('button', { name: 'Browser options', exact: true }).click()
  await orderPage.getByRole('switch', { name: 'Simulate device safe area', exact: true }).click()
  await orderPage.keyboard.press('Escape')
  await orderPage.waitForFunction(() => {
    const last = window.calls.findLast((call) => call.action === 'show')
    return (
      last?.safeAreaInsets?.top === 0 &&
      last?.safeAreaInsets?.right === 0 &&
      last?.safeAreaInsets?.bottom === 0 &&
      last?.safeAreaInsets?.left === 0
    )
  })
  await orderPage.getByRole('button', { name: 'Browser options', exact: true }).click()
  await orderPage.getByRole('switch', { name: 'Simulate device safe area', exact: true }).click()
  await orderPage.getByRole('combobox', { name: 'Viewport', exact: true }).click()
  await orderPage.getByRole('option', { name: 'Fit window', exact: true }).click()
  await orderPage.keyboard.press('Escape')
  await orderPage.waitForFunction(() => {
    const last = window.calls.findLast((call) => ['show', 'hide'].includes(call.action))
    return last?.action === 'show' && !last.viewport && !last.safeAreaInsets
  })
  const beforeLeave = await orderPage.evaluate(() => window.calls.length)
  await orderPage.evaluate(() => {
    window.fixtureNavigatedAway = true
    window.renderBrowser()
  })
  await orderPage.waitForFunction(
    (start) => window.calls.slice(start).some((call) => call.action === 'hide' && !call.occluded),
    beforeLeave,
  )
  await orderPage.close()
}
async function checkHeader() {
  for (const detached of [false, true]) {
    const headerPage = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    headerPage.on('pageerror', (error) => errors.push(error.message))
    await headerPage.route('http://browser-header.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<html class="dark"><body style="margin:0"><div id="app"></div></body></html>',
      }),
    )
    await headerPage.goto('http://browser-header.test/')
    for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
      file.endsWith('.css'),
    ))
      await headerPage.addStyleTag({
        content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
      })
    await headerPage.evaluate((detached) => {
      window.fixtureHeader = true
      window.fixtureDetached = detached
      if (detached) {
        const url = 'http://header.lan/home'
        localStorage.setItem(
          'dovo.shared-browser-tabs.v1',
          JSON.stringify({
            active: 'pinned',
            tabs: [
              {
                id: 'pinned',
                kind: 'web',
                profileId: 'default',
                url,
                title: 'Pinned',
                pinned: true,
                homeUrl: url,
              },
            ],
          }),
        )
      }
    }, detached)
    await headerPage.addScriptTag({ content: built.outputFiles[0].text })
    for (const collapsed of [false, true, false]) {
      await headerPage.evaluate((collapsed) => window.collapseBrowserSidebar(collapsed), collapsed)
      await headerPage.waitForFunction(
        ({ detached, collapsed }) =>
          document.querySelector('.studio-header-layout')?.dataset.inlineHeader ===
          String(!detached && !collapsed),
        { detached, collapsed },
      )
      for (const width of [1600, 1280, 1100, 1024]) {
        await headerPage.setViewportSize({ width, height: 800 })
        await headerPage.waitForFunction(
          () => document.querySelector('.studio-header-layout')?.dataset.compact === 'false',
        )
        const toolbar = headerPage.getByRole('form', { name: 'Browser navigation' })
        await toolbar.waitFor()
        await headerPage.waitForFunction(
          () =>
            document.querySelector('[aria-label="Browser navigation"]').getBoundingClientRect().y <
            10,
        )
        assert.equal(
          await toolbar.count(),
          1,
          'One live toolbar across header and sidebar handoffs',
        )
        assert.deepEqual(
          await toolbar.locator(':scope > .studio-browser-address').evaluate((address) => {
            const controls = []
            for (
              let item = address.previousElementSibling;
              item;
              item = item.previousElementSibling
            )
              controls.unshift(item.getAttribute('aria-label'))
            return controls
          }),
          detached ? ['Return to tab home', 'Back', 'Forward'] : ['Back', 'Forward'],
          'Page navigation controls sit next to the address field',
        )
        const address = headerPage.getByRole('combobox', { name: 'Preview URL', exact: true })
        const box = await address.boundingBox()
        assert.ok(
          box.width >= 48,
          'Address remains editable in the desktop header: ' +
            JSON.stringify({ width, collapsed, detached, box }),
        )
        const geometry = await toolbar.evaluate((form) => ({
          height: form.getBoundingClientRect().height,
          right: form.getBoundingClientRect().right,
          overflow: document.documentElement.scrollWidth > innerWidth,
          headerRadius: getComputedStyle(form.querySelector('.studio-pane-shoulder'))
            .borderTopLeftRadius,
          paneRadius: getComputedStyle(document.querySelector('[data-browser-viewport]'))
            .borderTopLeftRadius,
        }))
        assert.equal(geometry.height, 52, 'Toolbar shares the application header height')
        assert.equal(geometry.headerRadius, geometry.paneRadius, 'Browser corners match the pane')
        assert.ok(
          geometry.right <= width + 1 && !geometry.overflow,
          'Header stays within the window',
        )
        await address.fill('http://header.lan/test')
        await address.press('Enter')
        await headerPage.waitForFunction(() =>
          window.calls.some(
            (call) => call.action === 'show' && call.url === 'http://header.lan/test',
          ),
        )
        const viewport = headerPage.locator('[data-browser-viewport]')
        assert.equal(await viewport.evaluate((node) => getComputedStyle(node).margin), '0px')
        const profile = toolbar.getByRole('combobox', { name: 'Switch browser profile' })
        if (await profile.isVisible()) {
          const insets = await profile.evaluate((select) => {
            const badge = select.getBoundingClientRect()
            const address = select.closest('.studio-browser-address').getBoundingClientRect()
            return [
              badge.top - address.top,
              address.right - badge.right,
              address.bottom - badge.bottom,
            ]
          })
          assert.ok(
            insets.every((inset) => Math.abs(inset - 3) < 1),
            'Profile fits the pill corner: ' + JSON.stringify(insets),
          )
        }
      }
    }
    await headerPage.setViewportSize({ width: 1280, height: 800 })
    await headerPage.screenshot({
      path: '/tmp/dovo-browser-header-' + (detached ? 'detached' : 'main') + '.png',
    })
    await headerPage.close()
  }
}
async function checkBrowserOverviewSections() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.on('pageerror', (error) => errors.push(`browser-overview-sections: ${error.message}`))
  await page.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html class="dark"><body style="margin:0"><div id="app" style="height:800px;display:flex;flex-direction:column"></div></body></html>',
    }),
  )
  await page.goto('http://localhost/')
  await page.evaluate(() => {
    const now = Date.now()
    const tabs = [
      {
        id: 'sec-pinned',
        title: 'Pinned Docs',
        url: 'http://192.168.1.7:3000/pinned',
        kind: 'web',
        profileId: 'default',
        pinned: true,
        visitedAt: now,
      },
      {
        id: 'sec-local',
        title: 'Local Dev',
        url: 'http://localhost:3000/app',
        kind: 'web',
        profileId: 'default',
        visitedAt: now - 1000,
      },
      {
        id: 'sec-remote',
        title: 'Mac Preview',
        url: 'http://mac.local:4000/preview',
        kind: 'remote',
        runtimeId: 'mac',
        profileId: 'default',
        visitedAt: now - 2000,
      },
      {
        id: 'sec-thread',
        title: 'Destination thread',
        url: 'http://localhost:3000/thread',
        kind: 'web',
        profileId: 'default',
        thread: { id: 'target', runtimeId: 'runtime' },
        visitedAt: now - 3000,
      },
      {
        id: 'sec-snoozed',
        title: 'Snoozed Doc',
        url: 'http://localhost:3000/snoozed',
        kind: 'web',
        profileId: 'default',
        snoozedUntil: now + 86_400_000,
        visitedAt: now - 5000,
      },
      {
        id: 'sec-settled',
        title: 'Settled Notes',
        url: 'http://localhost:3000/settled',
        kind: 'web',
        profileId: 'default',
        settledAt: now - 6000,
        visitedAt: now - 6000,
      },
    ]
    localStorage.setItem(
      'dovo.shared-browser-tabs.v1',
      JSON.stringify({ active: 'sec-local', tabs }),
    )
  })
  const assets = root + 'apps/desktop/dist/assets/'
  for (const file of readdirSync(assets).filter((entry) => entry.endsWith('.css')))
    await page.addStyleTag({ content: readFileSync(assets + file, 'utf8') })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.evaluate(() => window.setExperimental(true))

  const sidebar = page.locator('.studio-browser-sidebar')
  await sidebar.locator('[aria-label="Pinned browser tabs"]').waitFor()
  await page.getByRole('button', { name: 'New browser tab options', exact: true }).click()
  await page.getByRole('menuitem', { name: 'New private tab', exact: true }).click()
  await sidebar.locator('[data-section="local"] > summary').waitFor()
  await sidebar.locator('[data-section="remote"] > summary').waitFor()
  await sidebar.locator('[data-section="thread"] > summary').waitFor()
  await sidebar.locator('[data-section="private"] > summary').waitFor()
  await sidebar.locator('[data-section="snoozed"] > summary').waitFor()
  await sidebar.locator('[data-section="settled"] > summary').waitFor()
  assert.equal(
    await sidebar.locator('[data-pinned="tile"]').count(),
    1,
    'Pinned tab renders as a tile at top by default',
  )

  // Open Organize sections dialog and test pinAllOnTop off -> pinned tab renders as a row inside Local.
  await sidebar.getByRole('button', { name: 'Organize sections', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Organize sections', exact: true })
  await dialog.waitFor()
  await dialog.getByRole('checkbox', { name: 'Keep pinned items on top', exact: true }).click()
  assert.equal(
    await sidebar.locator('[aria-label="Pinned browser tabs"]').count(),
    0,
    'Pinned tile grid hides when Keep pinned items on top is off',
  )
  assert.equal(
    await sidebar.locator('[data-section="local"] [data-pinned="row"]').count(),
    1,
    'Pinned tab renders as a labelled row inside its matching section',
  )
  await dialog.getByRole('checkbox', { name: 'Keep pinned items on top', exact: true }).click()
  await sidebar.locator('[aria-label="Pinned browser tabs"]').waitFor()

  // Switch preset to By status, add a custom Remote Focus section, disable Tabs to verify Other fallback.
  await dialog.getByRole('button', { name: 'By status', exact: true }).click()
  await sidebar.locator('[data-section="active"] > summary').waitFor()
  assert.equal(await sidebar.locator('[data-section="local"]').count(), 0)
  await dialog.getByRole('button', { name: 'Add custom section', exact: true }).click()
  await dialog.getByLabel('New section name', { exact: true }).fill('Remote Focus')
  await dialog.getByRole('checkbox', { name: 'New section name: Local', exact: true }).click()
  await dialog.getByRole('checkbox', { name: 'New section name: Thread tabs', exact: true }).click()
  await dialog.getByRole('checkbox', { name: 'New section name: Private', exact: true }).click()
  await dialog.getByRole('button', { name: 'Add section', exact: true }).click()
  await dialog.getByRole('checkbox', { name: 'Show Tabs', exact: true }).click()
  await sidebar.locator('[data-section="other"] > summary').waitFor()
  await sidebar.getByText('Remote Focus', { exact: true }).waitFor()
  await sidebar.getByText('Mac Preview', { exact: true }).waitFor()
  await sidebar.getByText('Local Dev', { exact: true }).waitFor()

  // Reset to defaults restores By type preset cleanly.
  await dialog.getByRole('button', { name: 'Reset to defaults', exact: true }).click()
  await sidebar.locator('[data-section="local"] > summary').waitFor()
  await sidebar.locator('[data-section="remote"] > summary').waitFor()
  assert.equal(await sidebar.getByText('Remote Focus', { exact: true }).count(), 0)
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  await page.close()
}

const scenarios = {
  'browser-pane': checkBrowserPane,
  'browser-overview-sections': checkBrowserOverviewSections,
  'sidebar-and-site-controls': checkSidebarAndSiteControls,
  'loopback-forwards': checkLoopbackForwards,
  'tab-order': checkTabOrder,
  header: checkHeader,
  'saved-pages': checkSavedPages,
  'controlled-browser-tabs': checkControlledBrowserTabs,
  'awake-defaults-and-detaching': checkAwakeDefaultsAndDetaching,
  'thread-ownership': checkThreadOwnership,
  'browser-sidebar': () => captureBrowserSidebar(browser),
  'thread-browser-profiles': checkThreadBrowserProfiles,
  'tab-lifecycle': checkTabLifecycle,
  customization: checkCustomization,
  'background-browser-service': checkBackgroundBrowserService,
  'unified-integration': checkRealUnifiedBrowserIntegration,
  'preview-cleanup-reselection': checkPreviewCleanupReselection,
  'remote-preview-cleanup': checkRemotePreviewCleanup,
  'background-remote-browser': checkBackgroundRemoteBrowser,
  'unified-browser-control': checkUnifiedBrowserControl,
  'feature-gate': checkFeatureGate,
  'thread-window': checkThreadWindow,
  ...Object.fromEntries(
    addressCases.map(([source, method, modifier]) => [
      `address-${source}-${method}-${modifier ?? 'plain'}`.toLowerCase(),
      () => checkAddressSelection(source, method, modifier),
    ]),
  ),
}
const requested = process.argv.slice(2)
const selected = Object.keys(scenarios).filter(
  (name) => requested.length === 0 || requested.some((prefix) => name.startsWith(prefix)),
)
const failed = []
try {
  if (selected.length === 0)
    throw new Error(`No such scenario. Choose from: ${Object.keys(scenarios).join(', ')}`)
  const lanes = Math.max(2, Math.min(6, Math.floor(availableParallelism() / 2)))
  await runBrowserLanes(selected, lanes, async (name) => {
    try {
      await scenarios[name]()
    } catch (error) {
      failed.push(name)
      console.error(`Failed scenario: ${name}\n`, error)
    }
  })
  if (errors.length) throw new Error(errors.join('\n'))
  if (failed.length)
    throw new Error(
      `Rerun only what failed: node scripts/check-shared-browser-browser.mjs ${failed.join(' ')}`,
    )
  console.log(
    'Shared browser page utilities (zoom, downloads, print/PDF and private-safe address suggestions), local/remote ownership and profiles, saved pages, private/pinned tabs, temporary link previews, native/remote promotion without page replacement, nested/deferred navigation, bounded cleanup, shortcuts, drafts, feature gate and pop-out isolation passed.',
  )
} finally {
  await browser.close()
}
