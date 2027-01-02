import {
  browserGroupVault,
  browserBookmarkVault,
  browserPinVault,
} from '../packages/protocol/dist/browser-transfer.js'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'
import { passiveNativeGestures, chromium } from './browser/harness.mjs'
import { readFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
const root = fileURLToPath(new URL('../', import.meta.url))
const mobile = root + 'apps/mobile/src/'
// Adapt native rendering/IO only. Screen, route gate, state model and draft append/storage are production.
const adapters = `
import React,{createContext,useContext,useSyncExternalStore,useImperativeHandle,useRef,forwardRef} from 'react';
window.calls=[];window.viewerSessions=[];window.navigation=[];window.copied=null;window.failDraft=false;
export const storage={getItem:async k=>localStorage.getItem(k),setItem:async(k,v)=>{window.calls.push({storage:k});if(window.failDraft&&k.startsWith('dovo.draft.'))throw Error('disk full');localStorage.setItem(k,v)},removeItem:async k=>localStorage.removeItem(k)};
export default storage;
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY='unlocked', getItemAsync=k=>storage.getItem(k), setItemAsync=(k,v)=>storage.setItem(k,v),deleteItemAsync=k=>storage.removeItem(k);
export const setStringAsync=async text=>{window.copied=text};export const copyText=async text=>{window.copied=text;return 'copied'};export const readClipboardText=async()=>window.copied??'';let uuid=0;export const randomUUID=()=> '00000000-0000-4000-8000-'+String(++uuid).padStart(12,'0');
const clean=s=>Object.assign({},...([s].flat(Infinity).filter(Boolean)));const css=s=>{const v=clean(s);if(v.paddingHorizontal){v.paddingLeft=v.paddingRight=v.paddingHorizontal;delete v.paddingHorizontal}if(v.paddingVertical){v.paddingTop=v.paddingBottom=v.paddingVertical;delete v.paddingVertical}return v};
export const View=({children,style,pointerEvents,testID,onLayout,'data-safe-edges':safeEdges})=>{const ref=useRef(null);React.useLayoutEffect(()=>{if(!onLayout||!ref.current)return;const rect=ref.current.getBoundingClientRect();onLayout({nativeEvent:{layout:{x:rect.x,y:rect.y,width:rect.width,height:rect.height}}});},[onLayout]);return <div ref={ref} data-testid={testID} data-safe-edges={safeEdges} style={{display:'flex',flexDirection:'column',pointerEvents,...css(style)}}>{children}</div>};
export const useSafeAreaInsets=()=>({top:0,bottom:0,left:0,right:0});
export const SafeAreaView=({children,style,pointerEvents,edges})=><View style={style} pointerEvents={pointerEvents} data-safe-edges={edges?JSON.stringify(edges):undefined}>{children}</View>;
export const Switch=({accessibilityLabel,value,onValueChange})=><input aria-label={accessibilityLabel} type="checkbox" checked={value} onChange={event=>onValueChange(event.target.checked)}/>;
export const ScrollView=({children,style,contentContainerStyle})=><div style={{...css(style),overflow:'auto'}}><div style={{display:'flex',...css(contentContainerStyle)}}>{children}</div></div>;export const AppScrollView=ScrollView;export const FlatList=({data=[],renderItem,ListEmptyComponent})=><div>{data.length?data.map((item,i)=><div key={i}>{renderItem({item,index:i})}</div>):ListEmptyComponent}</div>;export const AppFlatList=FlatList;export const SectionList=({sections=[],renderItem,renderSectionHeader})=><div>{sections.map((section,si)=><div key={si}>{renderSectionHeader?.({section})}{(section.data??[]).map((item,i)=><div key={i}>{renderItem({item,index:i,section})}</div>)}</div>)}</div>;export const AppSectionList=SectionList;export const HORIZONTAL_SCROLL_BASE_STYLE={};
export const Pressable=({children,onPress,onLongPress,accessibilityLabel,accessibilityRole,accessibilityState})=><button role={accessibilityRole} aria-checked={accessibilityState?.checked} aria-expanded={accessibilityState?.expanded} aria-pressed={accessibilityState?.selected} aria-label={accessibilityLabel} onClick={onPress} onContextMenu={e=>{if(!onLongPress)return;e.preventDefault();onLongPress()}}>{children}</button>;
export const Text=({children,style,accessibilityRole})=><div role={accessibilityRole} style={css(style)}>{children}</div>;
export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;
export const Choice=({label,value,items,onChange,disabled})=><label>{label}<select aria-label={label} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}>{items.map(i=><option key={i.id} value={i.id} disabled={i.disabled}>{i.name}</option>)}</select></label>;
export const DateTimePicker=({value,onChange})=><input aria-label="Wake date and time" type="datetime-local" value={new Date(value.getTime()-value.getTimezoneOffset()*60000).toISOString().slice(0,16)} onChange={event=>onChange(new Date(event.target.value))}/>;
export const Field=({label,value,onChangeText,onSubmitEditing,onFocus,onBlur})=><label>{label}<input aria-label={label} value={value} onFocus={onFocus} onBlur={onBlur} onChange={e=>onChangeText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')onSubmitEditing?.()}}/></label>;export const SearchField=Field;
export const Sheet=forwardRef(({title,children,onClose},ref)=>{useImperativeHandle(ref,()=>({dismiss:cb=>{onClose();cb?.()}}));return <section role="dialog" aria-label={title} style={{position:'fixed',inset:'30px 8px',zIndex:20,background:'#172235',padding:16,overflow:'auto'}}><h2>{title}</h2><button aria-label="Dismiss sheet" onClick={onClose}>Done</button>{children}</section>});
export const SettingsRow=({title,disabled,onPress})=><button disabled={disabled} onClick={onPress}>{title}</button>;
export const ScreenHeader=({title,onBack})=><header><h1>{title}</h1>{onBack&&<button onClick={onBack}>Back</button>}</header>;
export const useTheme=()=>({mode:'dark',colors:{border:'#455063'},styles:{screen:{height:'100vh',display:'flex',flexDirection:'column'},content:{padding:12},muted:{color:'#b8c4d8'},error:{color:'#ff9999'},title:{fontWeight:'bold'}}});
export const router={push:path=>window.navigation.push(path),navigate:path=>window.navigation.push(path)};
let prefs={ready:true,timeFormat:'auto',workspaceRowLayouts:{},browserProfiles:[{id:'default',name:'Default'},{id:'device',name:'Device'}],browserWorkspaceEnabled:false,browserAutoSettleMinutes:0,browserCloseSettledMinutes:0};const listeners=new Set();window.setCleanup=change=>{prefs={...prefs,...change};listeners.forEach(f=>f())};export const updateMobilePreferences=change=>window.setCleanup(change);window.setExperimental=value=>window.setCleanup({browserWorkspaceEnabled:value});export const useMobilePreferences=()=>useSyncExternalStore(f=>{listeners.add(f);return ()=>listeners.delete(f)},()=>prefs);
export const readMobilePreferences=()=>prefs;export const formatTime=(date,options)=>date.toLocaleTimeString([],options);
export const useWorkspaceRowLayout=kind=>useMobilePreferences().workspaceRowLayouts?.[kind];
export const SettingsSheet=Sheet, useSettingsTheme=useTheme, SettingsAction=Action, SettingsChoice=Choice;
export const SectionFilterEditor=()=>null;
export const SettingsSwitchRow=({label,value,onValueChange})=><Switch accessibilityLabel={label} value={value} onValueChange={onValueChange}/>;

const profiles=[{id:'lan',name:'LAN computer'},{id:'mac',name:'Mac computer'}].map(profile=>({...profile,connection:{address:'http://'+profile.id+'.fixture',token:'paired'}}));
const scope=createContext('lan');export const RuntimeScope=({runtimeId,children})=><scope.Provider value={runtimeId}>{children}</scope.Provider>;
const overviews=profiles.map(profile=>({profile,connected:true,snapshot:{browserIdleCloseSupported:window.fixtureIdleClose&&window.fixtureLegacyBrowser!==profile.id||undefined,workspace:{tasks:[{id:'target',title:'Destination',messages:[],draft:'Server fallback'}]}}}));
window.enableRemoteFind=()=>{overviews[0].snapshot.browserFindSupported=true;window.setCleanup({})};window.enableTransfer=()=>{Object.assign(overviews[0].snapshot,{browserTransferSupported:true,browserBookmarkSyncSupported:true,browserPinnedTabsSyncSupported:true,runtimeId:'runtime-fixture'});window.setCleanup({})};
window.setBrowserIdleCloseSupport=(id,value)=>{overviews.find(entry=>entry.profile.id===id).snapshot.browserIdleCloseSupported=value};
window.setComputerOnline=(id,value)=>{overviews.find(entry=>entry.profile.id===id).connected=value;window.setCleanup({})};const refreshRuntime=async profile=>{window.calls.push({refreshComputer:profile.id});window.setComputerOnline(profile.id,true)};
const websiteProfilesByOwner={};const readRuntime=async(owner,path,body)=>{window.calls.push({owner:owner.id,path,body});if(path==='/api/previews/browser/find')return body.text?{active:body.index===0?1:2,total:2,limited:false}:{active:0,total:0,limited:false};if(path==='/api/browser/transfer/check')return window.exchangeTransfer({action:'check'});if(path==='/api/browser/transfer')return window.exchangeTransfer(body);if(path.endsWith('profiles/read')){if(window.holdProfileReads)await new Promise(resolve=>(window.profileResumes??=[]).push(resolve));return {profiles:websiteProfilesByOwner[owner.id]??[{id:'default',name:'Default'},{id:'work',name:'Work'}]}};if(path.endsWith('profiles/save')){websiteProfilesByOwner[owner.id]=body.profiles;return {profiles:body.profiles}};if(path.endsWith('/activity'))return {active:false};if(path.endsWith('/close')&&body.whenIdle)return await new Promise(resolve=>(window.idleCloseReplies??={})[body.tabId]=resolve);if(path.endsWith('selection'))return {text:'  remote exact\\ntext ',url:'http://localhost:4000',title:'Remote page'};return {ok:true,ticket:'fixture-ticket',tabId:body.tabId,profileId:body.profileId}};
export const useRuntime=()=>{const id=useContext(scope);const overview=overviews.find(entry=>entry.profile.id===id);return {activeId:id,profile:overview?.profile,connected:overview?.connected??false,snapshot:overview?.snapshot,connection:{address:'http://'+id+'.fixture',token:'paired'},profiles,overviews,readRuntime,refreshRuntime,readEffect:(path,body)=>Effect.tryPromise(()=>readRuntime(profiles.find(p=>p.id===id),path,body))}};export const useRuntimeSelector=(select)=>select(useRuntime());export const sameRuntimeFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));export const useNavigation=()=>({navigate:(...args)=>window.navigation.push(args)});let previewActive=true;const focusListeners=new Set();window.setPreviewActive=value=>{previewActive=value;focusListeners.forEach(f=>f())};export const usePreviewActive=()=>useSyncExternalStore(f=>{focusListeners.add(f);return ()=>focusListeners.delete(f)},()=>previewActive);
export const WebView=forwardRef(({source,onMessage,onError},ref)=>{const frame=useRef();const owner=useContext(scope);useImperativeHandle(ref,()=>({reload:()=>window.calls.push({reload:true}),goBack:()=>{},goForward:()=>{},injectJavaScript:code=>frame.current.contentWindow.eval(code)}));window.webError=()=>onError?.({nativeEvent:{description:'Fixture page failed'}});return <iframe title={source.html?'Remote page':'Device page'} ref={frame} data-url={source.uri} onLoad={()=>{const w=frame.current.contentWindow;w.ReactNativeWebView={postMessage:data=>onMessage({nativeEvent:{data}})};if(source.html){let url='about:blank';const emit=m=>w.ReactNativeWebView.postMessage(JSON.stringify({channel:'dovo-browser',...m}));const state=()=>emit({type:'state',sessionId:'00000000-0000-4000-8000-000000000001',url,title:'Remote page',back:false,forward:false,loading:false,editable:false});w.addEventListener('message',e=>{const m=e.data;if(m.type==='connect'){window.viewerSessions.push({owner,previousSessionId:m.previousSessionId});const call=window.calls.findLast(c=>c.owner===owner&&c.path?.endsWith('/open'));url=call?.body.url||'about:blank';emit({type:'connection',online:true});state()}if(m.type==='certificate')w.certificateOpened=true;if(m.type==='input'&&m.input.type==='navigate'){url=m.input.url;setTimeout(state,25)}});emit({type:'ready'})}}} srcDoc={source.html?'Remote viewer fixture':'<title>Local fixture</title><pre id="selection">  Keep  spaces\\nSecond line </pre>'}/>});
export const Surface=View;export const Icon=()=>null;export const IconButton=({label,disabled,onPress,size=44})=><button type="button" aria-label={label} disabled={disabled} onClick={onPress} style={{width:size,height:size,flexShrink:0,overflow:'hidden',padding:0,fontSize:10}}>{label}</button>;export const TextInput=({accessibilityLabel,value,onChangeText,onSubmitEditing,onFocus,onBlur,style,ref})=><input ref={ref} aria-label={accessibilityLabel} value={value} onChange={e=>onChangeText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')onSubmitEditing?.()}} onFocus={onFocus} onBlur={onBlur} style={css(style)}/>;export const Keyboard={dismiss:()=>{},addListener:()=>({remove(){}})};export const KeyboardAvoidingView=View;export const Platform={OS:'ios'};export const Linking={openURL:async url=>{window.calls.push({openURL:url})},canOpenURL:async()=>true};export const BackHandler={addEventListener:()=>({remove(){}})};export const Image=({source,style,accessibilityLabel})=><img alt={accessibilityLabel||''} src={typeof source==='object'&&source?source.uri||'' : ''} style={css(style)}/>;export const useWebViewRecovery=()=>({generation:0,failed:false,retry:()=>{},reset:()=>{},handleProcessGone:()=>{},webViewProps:{}});export const triggerNotificationHaptic=()=>{};export const triggerSelectionHaptic=()=>{};export const useWindowDimensions=()=>({width:innerWidth,height:innerHeight});export const Share={share:async value=>window.calls.push({share:value})};export const StyleSheet={hairlineWidth:1,create:s=>s,flatten:css};export const AppState={currentState:'active',addEventListener:()=>({remove(){}})};export const Alert={alert:(...args)=>{window.calls.push({alert:args});window.lastAlertButtons=Array.isArray(args[2])?args[2]:[]}};export const useOpenAppLink=()=>()=>{throw Error('Unexpected external navigation')};export const remoteBrowserHtml='fixture';export const deviceHostMessage=message=>message;export const useScreenshotAttachment=()=>{throw Error('Shared browser must not create screenshot attachment')};
window.nativeCalls=[];const nativeListeners=new Map(),nativeTabs=new Map(),nativeProfiles=new Set(['device']);let nativeEnabled=false;let nativeInstance=0;
const emit=(name,event)=>{for(const f of nativeListeners.get(name)||[])f(event)};window.nativeEmit=(name,page)=>{if(name==='onTabCreated')nativeTabs.set(page.tabId,page);if(name==='onTabClosed'&&nativeTabs.get(page.tabId)?.instanceId===page.instanceId)nativeTabs.delete(page.tabId);emit(name,page)};
window.updateNativeUrl=(tabId,url,canGoForward=false)=>{const tab={...nativeTabs.get(tabId),url,canGoForward,certificateDocumentId:url.startsWith('https:')?'document-'+(++nativeInstance):null};nativeTabs.set(tabId,tab);emit('onTabUpdated',tab)};
const nativeStatus=()=>({enabled:nativeEnabled,browsingAvailable:window.nativeBrowsing!==false,websiteTabCaptureAvailable:false,websiteTabCaptureUnavailableReason:'No public arbitrary-tab capture API.',systemVersion:'mock',maxTabs:100,profiles:[...nativeProfiles].map(profileId=>({profileId,dataStoreIdentifier:profileId})),tabs:[...nativeTabs.values()]});
const nativeModule={
addListener:(name,f)=>{const listeners=nativeListeners.get(name)||new Set();nativeListeners.set(name,listeners);listeners.add(f);return {remove:()=>listeners.delete(f)}},
setEnabled:async enabled=>{window.nativeCalls.push({enabled});nativeEnabled=enabled;if(!enabled)nativeTabs.clear();return nativeStatus()},getStatus:async()=>nativeStatus(),getActiveMediaTabIds:async()=>window.activeMedia||[],
getPageCertificate:async(tabId,documentId,origin)=>{window.nativeCalls.push({certificate:origin,documentId,tabId});return {origin, chain:[{subject:'Fixture leaf',issuer:'Fixture authority',serialNumber:'1234',fingerprint256:'AA:FF'},{subject:'Fixture authority',serialNumber:'56',fingerprint256:'AA:EE'}]}},
setWebsiteCustomizationScripts:async(profileId,scripts)=>window.nativeCalls.push({websiteProfile:profileId,websiteScripts:scripts}),
ensureProfile:async profileId=>{nativeProfiles.add(profileId);return {profileId,dataStoreIdentifier:profileId}},
openTab:async options=>{window.nativeCalls.push({open:options});if(nativeTabs.has(options.tabId)){const existing=nativeTabs.get(options.tabId);if(existing.profileId===options.profileId)return existing;throw Error('Native fixture profile conflict')};const page={...options,instanceId:'instance-'+(++nativeInstance),openerTabId:null,url:options.url||'about:blank',title:'Native page',loadState:'loaded',progress:1,canGoBack:false,canGoForward:false,secure:false,error:null};nativeTabs.set(page.tabId,page);emit('onTabCreated',{...page,reason:'api'});return page},
activateTab:async tabId=>{window.nativeCalls.push({activate:tabId})},
closeTab:async tabId=>{window.nativeCalls.push({closedTab:tabId});const tab=nativeTabs.get(tabId);nativeTabs.delete(tabId);if(tab)setTimeout(()=>emit('onTabClosed',{...tab,reason:'api'}),20)},
navigate:async(tabId,url)=>{if(window.nativeFail)throw Error('Native fixture navigation failed');const tab={...nativeTabs.get(tabId),url:window.nativeRedirect||url,title:'Native page'};nativeTabs.set(tabId,tab);emit('onTabUpdated',tab)},
reload:async tabId=>window.nativeCalls.push({reload:tabId}),goBack:async()=>{},goForward:async tabId=>window.nativeCalls.push({forward:tabId}),getSelection:async()=>({text:'  Native exact\\nselection ',truncated:false}),
};const certificateBridge=nativeModule.getPageCertificate;window.setCertificateBridge=enabled=>{nativeModule.getPageCertificate=enabled?certificateBridge:undefined};export const requireOptionalNativeModule=()=>window.fixtureNative?nativeModule:null;export const requireNativeView=()=>({tabId,bottomInset,darkChrome})=><div data-native-tab={tabId} data-bottom-inset={bottomInset} data-dark-chrome={String(darkChrome)}>Native view adapter</div>;
export const useApplicationState=React.useState;
export const runClientEffect=effect=>Effect.runPromise(effect);import {Effect} from 'effect';
`
const built = await build({
  stdin: {
    contents: `import React from 'react';import {createRoot} from 'react-dom/client';import Screen from './screens/browser';import {NativeBrowserProvider} from './browser/native-browser';import {BrowserWorkspaceProvider} from './browser/browser-workspace';import {useMobilePreferences} from './runtime/preferences/app-preferences';import {saveRuntimeDraft} from './tasks/draft/use-draft';window.saveRuntimeDraft=saveRuntimeDraft;function FixtureShell(){const prefs=useMobilePreferences();const [visible,setVisible]=React.useState(true);window.showBrowser=setVisible;return <NativeBrowserProvider enabled={prefs.browserWorkspaceEnabled}><BrowserWorkspaceProvider>{visible?<Screen/>:<div>Thread fixture</div>}</BrowserWorkspaceProvider></NativeBrowserProvider>}createRoot(document.getElementById('app')).render(<FixtureShell/>);`,
    resolveDir: mobile,
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'native-adapters',
      setup(b) {
        // Download transport and OS sharing are native boundaries, outside this fixture.
        b.onResolve({ filter: /^\.\/browser-download$/ }, ({ importer }) =>
          importer === mobile + 'tasks/preview/remote-browser.tsx'
            ? { path: 'browser-download', namespace: 'native-download-fixture' }
            : undefined,
        )
        b.onLoad({ filter: /.*/, namespace: 'native-download-fixture' }, () => ({
          contents: `export const shareBrowserDownload=async()=>{throw new Error('Unexpected native download in shared browser fixture')};export const listSavedBrowserDownloads=async()=>[];export const shareSavedBrowserDownload=async()=>{};`,
        }))
        b.onResolve({ filter: /^react-native-gesture-handler$/ }, () => ({
          path: 'gestures',
          namespace: 'fixture',
        }))
        b.onResolve({ filter: /.*/ }, (args) => {
          const p = args.path
          // Plain responsive layout constants remain production code, including mode navigation.
          if (p.endsWith('/ui/layout/content-column')) return
          if (
            p === './use-preview-active' ||
            p === './screenshot-attachment' ||
            /\/screens\/settings-(?:theme|controls|group)$/.test(p) ||
            p === '../../screens/device-host-form' ||
            p === '@dovo/protocol/browser-viewer' ||
            p === 'expo' ||
            p === 'react-native' ||
            p === 'react-native-webview' ||
            p === 'react-native-safe-area-context' ||
            p === 'react-native-screens/experimental' ||
            p === 'expo-router' ||
            p === 'expo-clipboard' ||
            p === 'expo-secure-store' ||
            p === 'expo-crypto' ||
            p === '@react-native-async-storage/async-storage' ||
            p === '@dovo/client-runtime' ||
            (!args.importer.includes('/packages/protocol/') &&
              /\/(?:ui\/|shell\/navigation|runtime\/connection\/(?:provider|context)(?:\.[jt]sx?)?$|runtime\/preferences\/app-preferences|runtime\/state\/application-state|tasks\/preview\/use-preview-active)/.test(
                p,
              ))
          )
            return { path: 'adapters', namespace: 'fixture' }
        })
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
          contents: path === 'gestures' ? passiveNativeGestures : adapters,
          loader: 'tsx',
          resolveDir: mobile,
        }))
        b.onLoad({ filter: /tasks\/detail\/task-detail\.tsx$/ }, () => ({
          loader: 'tsx',
          resolveDir: mobile,
          contents: `import {useRuntime} from '../runtime/connection/provider';export function TaskDetail({task,parentNavigation}){const runtime=useRuntime();return <div data-testid="tab-thread" data-task={task.id}>{parentNavigation}{task.title}</div>}`,
        }))
        b.onLoad({ filter: /tasks\/draft\/use-draft\.ts$/ }, (args) => ({
          contents: readFileSync(args.path, 'utf8').split('export function useDraft(')[0],
          loader: 'ts',
          resolveDir: mobile + 'tasks/draft',
        }))
      },
    },
  ],
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  await page.route('http://mobile.fixture/**', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<html><head><style>*{box-sizing:border-box}body{margin:0;background:#111827;color:#eef2ff;font:14px system-ui}button,input,select{font:inherit;color:inherit;background:#243247;border:1px solid #607089;border-radius:6px;padding:8px;max-width:100%}button{cursor:pointer}label{display:block}input,select{width:100%}iframe{width:100%;min-height:120px;background:white;border:0;flex:1}section{position:fixed;inset:30px 8px;background:#172235;padding:16px;overflow:auto;border:1px solid #607089;border-radius:12px}section button{margin:4px}h1{margin:8px;font-size:22px}</style></head><body><div id="app"></div></body></html>',
    }),
  )
  await page.goto('http://mobile.fixture/')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  page.setDefaultTimeout(7000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const openControl = async (name, target = page) => {
    const control = target.getByRole('button', { name, exact: true })
    if (!(await control.isVisible()))
      await target.getByRole('button', { name: 'Browser options', exact: true }).click()
    await control.click()
  }
  const state = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')))
  await page.getByText('Experimental Browser is off.').waitFor()
  // The shared store can persist tabs while the route is gated; no runtime or native browser starts.
  assert.deepEqual(await page.evaluate(() => window.calls.filter((call) => call.path)), [])
  assert.deepEqual(await page.evaluate(() => window.nativeCalls), [])
  assert.equal(await page.locator('iframe').count(), 0)
  await page.evaluate(() => window.setExperimental(true))
  await button('Tabs (1)').waitFor()
  await page.getByText(/Browser workspace · This device/).waitFor({ state: 'hidden' })
  const address = page.getByLabel('Search or enter address', { exact: true })
  await address.fill('http://192.168.1.7:3000/dev')
  await button('Go').click()
  await page.locator('iframe').waitFor()
  assert.equal(await page.locator('iframe').getAttribute('data-url'), 'http://192.168.1.7:3000/dev')
  await page
    .locator('iframe')
    .evaluate((frame) => (frame.contentWindow.retainedDraft = 'Unsubmitted form'))
  await page.evaluate(() => window.setPreviewActive(false))
  assert.equal(
    await page.locator('iframe').evaluate((frame) => frame.contentWindow.retainedDraft),
    'Unsubmitted form',
  )
  await page.evaluate(() => window.setPreviewActive(true))
  assert.equal(
    await page.locator('iframe').evaluate((frame) => frame.contentWindow.retainedDraft),
    'Unsubmitted form',
    'Backgrounding retains the live fallback page',
  )
  await button('Tabs (1)').click()
  const tabManager = page.getByRole('dialog', { name: 'Browser tabs', exact: true })
  await tabManager.getByRole('button', { name: 'Customize workspace rows', exact: true }).click()
  await tabManager.waitFor({ state: 'hidden' })
  const rowEditor = page.getByRole('dialog', { name: 'Customize workspace rows', exact: true })
  assert.equal(await rowEditor.getByRole('combobox', { name: 'Row type' }).inputValue(), 'website')
  await rowEditor.getByRole('button', { name: 'Full URL', exact: true }).click()
  await rowEditor.getByRole('combobox', { name: 'Field position' }).selectOption('middle')
  await rowEditor
    .getByTestId('Workspace row line middle')
    .getByText('http://192.168.1.7:3000/dev')
    .waitFor()
  await rowEditor.getByRole('button', { name: 'Reset to default', exact: true }).click()
  await rowEditor.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
  assert.equal(
    await page.locator('iframe').evaluate((frame) => frame.contentWindow.retainedDraft),
    'Unsubmitted form',
    'Editing row layouts keeps the current page mounted',
  )
  await openControl('Page actions')
  await button('Bookmark page').click()
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).bookmarks.length === 1,
  )
  await page.locator('iframe').evaluate((frame) => {
    const d = frame.contentDocument
    const range = d.createRange()
    range.selectNodeContents(d.getElementById('selection'))
    const s = frame.contentWindow.getSelection()
    s.removeAllRanges()
    s.addRange(range)
  })
  await button('Copy selection').click()
  await page.waitForFunction(() => window.copied !== null)
  assert.equal(await page.evaluate(() => window.copied), '  Keep  spaces\nSecond line ')
  await page.evaluate(() => window.saveRuntimeDraft('mac', 'target', 'Existing phone edits'))
  await button('Add selection to thread').click()
  await button('Destination · Mac computer').click()
  await page.waitForFunction(() => window.navigation.length === 1)
  assert.match(
    await page.evaluate(() => localStorage.getItem('dovo.draft.mac.target')),
    /^Existing phone edits[\s\S]*Keep  spaces\n> Second line/,
  )
  assert.equal(await page.evaluate(() => localStorage.getItem('dovo.draft.lan.target')), null)
  await openControl('Page actions')
  await button('Add page to thread').click()
  await page.evaluate(() => (window.failDraft = true))
  await button('Destination · LAN computer').click()
  await page.getByText(/quote may already be in the composer/).waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal(await page.evaluate(() => window.navigation.length), 1)
  assert.equal(
    await page.evaluate(
      () => window.calls.filter((c) => c.storage === 'dovo.draft.lan.target').length,
    ),
    1,
  )
  await page.evaluate(() => (window.failDraft = false))
  await page.evaluate(() => window.webError())
  await page.getByText('Fixture page failed').waitFor()
  await button('Reload page').click()
  await page.getByText('Fixture page failed').waitFor({ state: 'hidden' })
  assert.ok(await page.evaluate(() => window.calls.some((call) => call.reload === true)))
  await address.fill('useful browser search')
  await button('Go').click()
  assert.match((await state()).tabs[0].url, /google.com\/search\?q=useful/)
  await button('Browser options').click()
  await button('Site information').click()
  await page.getByText('This device browser does not expose website certificates.').waitFor()
  await button('Dismiss sheet').click()
  await button('Browser options').click()
  await page.getByLabel('Default search engine', { exact: true }).selectOption('duckduckgo')
  await button('Save search engine').click()
  await button('Save search engine').waitFor({ state: 'detached' })
  await button('Dismiss sheet').click()
  await address.fill('café & tabs')
  await button('Go').click()
  assert.equal((await state()).tabs[0].url, 'https://duckduckgo.com/?q=caf%C3%A9%20%26%20tabs')
  await button('Browser options').click()
  await page.getByLabel('Default search engine', { exact: true }).selectOption('custom')
  await page.getByLabel('Search URL', { exact: true }).fill('https://example.com/no-placeholder')
  assert.equal(await button('Save search engine').isDisabled(), true)
  await page.getByLabel('Search URL', { exact: true }).fill('http://search.lan/find?q=%s')
  await button('Save search engine').click()
  await button('Save search engine').waitFor({ state: 'detached' })
  await button('Dismiss sheet').click()
  await address.fill('a&b')
  await button('Go').click()
  assert.equal((await state()).tabs[0].url, 'http://search.lan/find?q=a%26b')
  await button('Tabs (1)').click()
  await page.getByLabel('Computer for new tab').selectOption('lan')
  await page.evaluate(() => (window.holdProfileReads = true))
  await button('New tab').click()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some(
      (button) => button.textContent === 'Keyboard' && !button.disabled,
    ),
  )
  await page.getByLabel('Preview URL', { exact: true }).fill('wait for my configured provider')
  await page.getByText(/Browser workspace · LAN computer/).waitFor({ state: 'hidden' })
  await button('Go to address').click()
  assert.match(
    await page.evaluate(() => window.calls.filter((call) => call.alert).at(-1).alert[1]),
    /profiles are still loading/,
  )
  assert.ok(!(await state()).tabs.some((tab) => tab.url.includes('wait%20for%20my')))
  await page.evaluate(() => {
    window.holdProfileReads = false
    for (const resume of window.profileResumes ?? []) resume()
  })
  await button('Browser options').click()
  await page.getByText('Computer · LAN computer', { exact: true }).waitFor()
  await page.getByLabel('Profile for this tab').selectOption('work')
  await page.getByLabel('Default search engine', { exact: true }).selectOption('kagi')
  await button('Save search engine').click()
  await button('Save search engine').waitFor({ state: 'detached' })
  assert.equal(
    await page.evaluate(
      () => window.calls.filter((call) => call.path?.endsWith('profiles/save')).at(-1).owner,
    ),
    'lan',
  )
  await page.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some(
      (button) => button.textContent === 'Keyboard' && !button.disabled,
    ),
  )
  await page.getByLabel('Preview URL', { exact: true }).fill('remote search')
  await button('Go to address').click()
  await page.waitForFunction(() => {
    const state = JSON.parse(localStorage.getItem('dovo.mobile-browser.v1'))
    return (
      state.tabs.find((tab) => tab.id === state.active).url ===
      'https://kagi.com/search?q=remote%20search'
    )
  })
  await page.getByLabel('Preview URL', { exact: true }).fill('http://localhost:4000')
  await button('Go to address').click()
  await page.waitForFunction(() => {
    const s = JSON.parse(localStorage.getItem('dovo.mobile-browser.v1'))
    const tab = s.tabs.find((t) => t.id === s.active)
    return tab.url === 'http://localhost:4000/' && tab.title === 'Remote page'
  })
  await page.getByText('Local address on LAN computer', { exact: true }).waitFor()
  await button('Page actions').click()
  assert.equal(await button('Find in page').isDisabled(), true)
  await page.evaluate(() => window.enableRemoteFind())
  await button('Find in page').click()
  await page.getByRole('textbox', { name: 'Find in page', exact: true }).fill('a+b')
  await page.getByText('1 / 2', { exact: true }).waitFor()
  await button('Next match').click()
  await page.getByText('2 / 2', { exact: true }).waitFor()
  await button('Close find in page').click()
  await page.waitForFunction(
    () => window.calls.findLast((c) => c.path?.endsWith('/browser/find'))?.body.text === '',
  )
  assert.equal(
    await page.evaluate(
      () => window.calls.findLast((c) => c.path?.endsWith('/browser/find')).owner,
    ),
    'lan',
  )
  await button('Site information').click()
  await page.waitForFunction(() => document.querySelector('iframe').contentWindow.certificateOpened)

  await page.evaluate(() => window.setComputerOnline('lan', false))
  await page.getByText('LAN computer · Offline', { exact: true }).waitFor()
  await button('Retry').click()
  await page.getByText('Local address on LAN computer', { exact: true }).waitFor()
  await page.waitForFunction(() => {
    const connected = window.viewerSessions.at(-1)
    return (
      connected?.owner === 'lan' &&
      connected.previousSessionId === '00000000-0000-4000-8000-000000000001'
    )
  })
  assert.ok(await page.evaluate(() => window.calls.some((call) => call.refreshComputer === 'lan')))
  const restoredTab = await state()
  assert.equal(
    restoredTab.tabs.find((tab) => tab.id === restoredTab.active).url,
    'http://localhost:4000/',
  )
  await page
    .locator('iframe')
    .evaluate((frame) => (frame.contentWindow.retainedViewer = 'Same viewer'))
  await page.evaluate(() => window.setPreviewActive(false))
  await page.evaluate(() => window.setPreviewActive(true))
  assert.equal(
    await page.locator('iframe').evaluate((frame) => frame.contentWindow.retainedViewer),
    'Same viewer',
    'Route focus changes retain the remote viewer while refreshing its ticket',
  )
  await openControl('Page actions')
  await button('Thread for this tab').click()
  assert.equal(
    await button('Destination · Mac computer').count(),
    0,
    'Remote tabs only link threads on their owner',
  )
  await button('Destination · LAN computer').click()
  await page.getByTestId('tab-thread').waitFor()
  await page.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
  await button('Tabs (2)').click()
  await page.getByLabel('Computer for new tab').selectOption('mac')
  await button('New tab').click()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some(
      (button) => button.textContent === 'Keyboard' && !button.disabled,
    ),
  )
  await page.getByLabel('Preview URL', { exact: true }).fill('http://localhost:5000')
  await button('Go to address').click()
  await page.waitForFunction(() => {
    const s = JSON.parse(localStorage.getItem('dovo.mobile-browser.v1'))
    const tab = s.tabs.find((t) => t.id === s.active)
    return tab.url === 'http://localhost:5000/' && tab.title === 'Remote page'
  })
  const remoteState = await state()
  assert.equal(remoteState.tabs.find((t) => t.id === remoteState.active).runtimeId, 'mac')
  await button('Tabs (3)').click()
  const tabsSheet = page.getByRole('dialog', { name: 'Browser tabs', exact: true })
  await tabsSheet.getByText('Local', { exact: true }).waitFor()
  await tabsSheet.getByText('Remote', { exact: true }).waitFor()
  const remoteOpen = page.getByRole('button', { name: 'Open Remote page', exact: true }).first()
  await remoteOpen.waitFor()
  await page.evaluate(() =>
    window.setCleanup({
      workspaceRowLayouts: {
        website: {
          lines: {
            top: ['title', 'status'],
            middle: ['url'],
            bottom: ['computer'],
            hidden: ['site'],
          },
          iconOnly: [],
          titleLines: 1,
          height: 'fit',
        },
      },
    }),
  )
  await remoteOpen
    .getByTestId('Workspace row line middle')
    .getByText('http://localhost:5000/', { exact: true })
    .waitFor()
  assert.equal(await remoteOpen.getByTestId('Workspace row field site').count(), 0)
  await page.evaluate(() => window.setCleanup({ workspaceRowLayouts: {} }))
  assert.equal(
    remoteState.tabs.toSorted((a, b) => b.visitedAt - a.visitedAt)[0].id,
    remoteState.active,
  )
  const lanTab = () =>
    page
      .getByRole('button', { name: 'Open Remote page', exact: true })
      .filter({ hasText: /· work$/ })
  await lanTab().click()
  assert.equal(
    (await state()).tabs.find((t) => t.kind === 'remote' && t.profileId === 'work').runtimeId,
    'lan',
  )
  assert.equal(
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('dovo.mobile-browser.v1'))
      return s.tabs.find((t) => t.id === s.active).profileId
    }),
    'work',
  )
  await button('Tabs (3)').click()
  await lanTab()
    .locator('..')
    .getByRole('button', { name: 'Close Remote page', exact: true })
    .click()
  await page.getByRole('button', { name: 'Dismiss sheet' }).click()
  await button('Browser options').click()
  await button('History').click()
  await button('Reopen last closed tab').click()
  assert.equal(
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('dovo.mobile-browser.v1'))
      return s.tabs.find((t) => t.id === s.active).profileId
    }),
    'work',
  )
  await openControl('Bookmarks')
  await page.getByLabel('Search browser pages').fill('192.168')
  assert.ok(await page.getByRole('button', { name: /Open http:\/\/192/ }).count())
  await page
    .getByRole('button', { name: /Open http:\/\/192/ })
    .first()
    .click()
  assert.equal(await page.locator('iframe').getAttribute('data-url'), 'http://192.168.1.7:3000/dev')
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).tabs.length === 4,
  )
  assert.equal((await state()).tabs.length, 4)
  assert.ok((await state()).history.length >= 3)
  assert.equal(
    await page.evaluate(() =>
      window.calls.some((c) => c.path?.includes('workspace') || c.path?.includes('send')),
    ),
    false,
  )
  const beforeReload = await state()
  await page.reload()
  await page.addScriptTag({ content: built.outputFiles[0].text })
  // The shared store can persist tabs while the route is gated; no runtime or native browser starts.
  assert.deepEqual(await page.evaluate(() => window.calls.filter((call) => call.path)), [])
  assert.deepEqual(await page.evaluate(() => window.nativeCalls), [])
  await page.evaluate(() => window.setExperimental(true))
  await button('Tabs (4)')
    .waitFor({ timeout: 5000 })
    .catch(async (e) => {
      console.error(await page.locator('body').innerText())
      throw e
    })
  assert.deepEqual((await state()).tabs, beforeReload.tabs)
  assert.equal(
    await page.evaluate(() => window.calls.filter((c) => c.path?.endsWith('/open')).length),
    0,
  )
  mkdirSync(root + 'work/mobile-shared-browser', { recursive: true })
  await page.screenshot({ path: root + 'work/mobile-shared-browser/narrow.png' })
  await openControl('Bookmarks')
  await page.screenshot({ path: root + 'work/mobile-shared-browser/narrow-library.png' })
  assert.equal(await button('Encrypted transfer').count(), 0)
  await button('Share pinned tabs').click()
  assert.equal(await button('Sync pinned tabs').count(), 0)
  await button('Share between profiles here').click()
  await button('Add · LAN computer · work').click()
  await button('Leave · LAN computer · work').click()
  await button('Stop sharing pins').click()
  await button('Hide pin settings').click()
  let copy = null
  await page.exposeFunction('exchangeTransfer', (body) => {
    if (body.action === 'check')
      return copy ? { version: copy.version, expires: copy.expires } : null
    if (body.action === 'save') {
      assert.equal(body.previous, copy?.version ?? null)
      assert.doesNotMatch(JSON.stringify(body), /192\.168|passphrase/)
      copy = {
        box: body.box,
        version: createHash('sha256')
          .update(body.box.nonce + body.box.ciphertext)
          .digest('hex'),
        expires: Date.now() + 60000,
      }
    }
    if (body.action === 'remove') {
      assert.equal(body.previous, copy.version)
      copy = null
    }
    return copy
  })
  await page.evaluate(() => window.enableTransfer())
  const unlockTransfer = async () => {
    await button('Encrypted transfer').click()
    await page.getByLabel('Browser transfer passphrase').fill('browser fixture passphrase')
    await button('Check transfer').click()
  }
  await unlockTransfer()
  await button('Send current page').click()
  const transferred = button('Open 192.168.1.7:3000 on this device')
  await transferred.waitFor()
  await button('Lock transfer').click()
  assert.equal(await transferred.count(), 0)
  await unlockTransfer()
  await transferred.click()
  await page.getByRole('button', { name: 'Dismiss sheet' }).waitFor({ state: 'hidden' })
  assert.equal((await state()).tabs.length, beforeReload.tabs.length)
  await openControl('Bookmarks')
  await unlockTransfer()
  await button('Remove transfer').click()
  await button('Send current page').waitFor()
  assert.equal(copy, null)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.getByRole('button', { name: 'Dismiss sheet' }).click()
  const pinKey = await browserPinVault('browser fixture passphrase', 'runtime-fixture')
  const pinBox = pinKey.seal({ urls: ['https://from-desktop.test/'], removed: [] })
  copy = {
    box: pinBox,
    version: createHash('sha256')
      .update(pinBox.nonce + pinBox.ciphertext)
      .digest('hex'),
    expires: Date.now() + 7 * 86400000,
  }
  await openControl('Bookmarks')
  await button('Share pinned tabs').click()
  await page.getByLabel('Pinned tabs passphrase').fill('browser fixture passphrase')
  await button('Sync pinned tabs').click()
  await page.getByText('Shared pins updated · 1').waitFor()
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).tabs.some(
      (tab) =>
        tab.pinned && tab.homeUrl === 'https://from-desktop.test/' && tab.profileId === 'device',
    ),
  )
  assert.equal((await state()).active, beforeReload.active)
  await button('Dismiss sheet').click()
  await button('Tabs (5)').click()
  await page.evaluate(() => window.setComputerOnline('lan', false))
  await button('Open from-desktop.test').click({ button: 'right' })
  await page.evaluate(() => {
    const unpin = (window.lastAlertButtons ?? []).find((item) => item.text === 'Unpin')
    if (!unpin?.onPress) throw new Error('Expected Unpin action in pinned tile alert')
    unpin.onPress()
  })
  await button('Share pinned tabs · On').click()
  await page.getByText(/Offline. Pins will sync/).waitFor()
  assert.deepEqual(pinKey.open(copy).urls, ['https://from-desktop.test/'])
  await page.evaluate(() => window.setComputerOnline('lan', true))
  await page.getByText('Shared pins updated · 0').waitFor()
  assert.deepEqual(pinKey.open(copy).urls, [])
  assert.equal((await state()).tabs.length, 5)
  await button('Stop sharing pins').click()
  await button('Sync pinned tabs').waitFor()
  await button('Dismiss sheet').click()
  const bookmarkKey = await browserBookmarkVault('browser fixture passphrase', 'runtime-fixture')
  const bookmarkBox = bookmarkKey.seal({
    links: [{ title: 'Desktop bookmark', url: 'https://from-desktop.test/', folder: 'Shared' }],
    removed: [],
  })
  copy = {
    box: bookmarkBox,
    version: createHash('sha256')
      .update(bookmarkBox.nonce + bookmarkBox.ciphertext)
      .digest('hex'),
    expires: Date.now() + 7 * 86400000,
  }
  await openControl('Bookmarks')
  await button('Encrypted bookmark sync').click()
  await page.getByLabel('Bookmark sync passphrase').fill('browser fixture passphrase')
  await button('Remember key on this device').click()
  await button('Start bookmark sync').click()
  await page.getByText(/Bookmarks synced/).waitFor()
  assert.ok(
    (await state()).bookmarks.some((b) => b.folder === 'Shared' && b.title === 'Desktop bookmark'),
  )
  assert.ok(bookmarkKey.open(copy).links.some((b) => b.url.includes('192.168')))
  assert.doesNotMatch(
    await page.evaluate(() => JSON.stringify(localStorage)),
    /browser fixture passphrase/,
  )
  await button('Dismiss sheet').click()
  await page.evaluate(() => window.setExperimental(false))
  await page.getByText('Experimental Browser is off.').waitFor()
  await page.evaluate(() => window.setExperimental(true))
  await openControl('Bookmarks')
  await button('Encrypted bookmark sync · On').click()
  await page.getByText(/Bookmarks synced/).waitFor()
  await button('Stop bookmark sync and forget key').click()
  await page.waitForFunction(
    () => !Object.keys(localStorage).some((k) => k.startsWith('dovo.bookmarks.')),
  )
  const groupsKey = await browserGroupVault('browser fixture passphrase', 'runtime-fixture')
  const shareGroup = (links) => {
    const box = groupsKey.seal({ links, removed: [] })
    copy = {
      box,
      version: createHash('sha256')
        .update(box.nonce + box.ciphertext)
        .digest('hex'),
      expires: Date.now() + 604800000,
    }
  }
  shareGroup([{ url: 'https://new-group.example/', folder: 'Travel', title: 'green' }])
  await button('Encrypted tab group sync').click()
  await page.getByLabel('Tab group sync passphrase').fill('browser fixture passphrase')
  await button('Start tab group sync').click()
  await page.getByText(/Groups synced/).waitFor()
  const grouped = async () =>
    (await state()).tabs.find((tab) => tab.url === 'https://new-group.example/')
  assert.equal((await grouped()).groupName, 'Travel')
  assert.equal((await grouped()).groupColor, 'green')
  shareGroup([])
  await button('Sync groups now').click()
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).tabs.some(
      (tab) => tab.url === 'https://new-group.example/' && !tab.groupName,
    ),
  )
  await button('Stop group sync and forget key').click()
  await button('Dismiss sheet').click()
  const callCount = await page.evaluate(() => window.calls.length)
  await page.evaluate(() => window.setExperimental(false))
  await page.getByText('Experimental Browser is off.').waitFor()
  assert.equal(await page.locator('iframe').count(), 0)
  assert.equal(await page.evaluate(() => window.calls.length), callCount)
  assert.deepEqual(errors, [])
  // Separate optional-native case: proves UI contracts only, never a real WebKit engine.
  const nativePage = await browser.newPage({ viewport: { width: 390, height: 844 } })
  nativePage.on('pageerror', (error) => errors.push(error.message))
  await nativePage.route('http://mobile.fixture/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html><body><div id="app"></div></body></html>',
    }),
  )
  await nativePage.goto('http://mobile.fixture/')
  await nativePage.evaluate(() => (window.fixtureNative = true))
  await nativePage.addScriptTag({ content: built.outputFiles[0].text })
  const nativeButton = (name) => nativePage.getByRole('button', { name, exact: true })
  await nativePage.getByText('Experimental Browser is off.').waitFor()
  assert.deepEqual(await nativePage.evaluate(() => window.nativeCalls), [])
  await nativePage.evaluate(() => window.setExperimental(true))
  await nativePage.locator('[data-native-tab]').waitFor()
  await nativeButton('Browser options').click()
  await nativePage.getByText('Engine limitations', { exact: true }).waitFor()
  await nativePage.getByText('No public arbitrary-tab capture API.', { exact: true }).waitFor()
  await nativePage.getByText(/Sharing another browser tab and its audio is unavailable/).waitFor()
  await nativePage.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
  assert.equal(await nativePage.getByText('Engine limitations', { exact: true }).count(), 0)
  const originalTab = await nativePage.locator('[data-native-tab]').getAttribute('data-native-tab')
  await nativePage.evaluate(
    (id) => window.updateNativeUrl(id, 'https://cert.example/'),
    originalTab,
  )
  await nativeButton('Browser options').click()
  await nativeButton('Site information').click()
  await nativePage.getByText('Fixture leaf', { exact: true }).waitFor()
  await nativePage.getByText('Fixture authority', { exact: true }).waitFor()
  assert.ok(
    await nativePage.evaluate(
      (id) =>
        window.nativeCalls.some(
          (call) =>
            call.certificate === 'https://cert.example' && call.tabId === id && call.documentId,
        ),
      originalTab,
    ),
  )
  await nativePage.evaluate(
    (id) => window.updateNativeUrl(id, 'https://cert.example/'),
    originalTab,
  )
  await nativePage.getByText('Fixture leaf', { exact: true }).waitFor({ state: 'detached' })
  await nativePage.evaluate(
    (id) => window.updateNativeUrl(id, 'http://localhost:3030/'),
    originalTab,
  )
  await nativeButton('Browser options').click()
  await nativeButton('Site information').click()
  await nativePage.getByText('This page uses HTTP and has no TLS certificate.').waitFor()
  await nativeButton('Dismiss sheet').click()
  await nativePage.evaluate((id) => {
    window.setCertificateBridge(false)
    window.updateNativeUrl(id, 'https://legacy.example/')
  }, originalTab)
  await nativeButton('Browser options').click()
  await nativeButton('Site information').click()
  await nativePage
    .getByText('Update Dovo Studio to inspect website certificates on this device.')
    .waitFor()
  await nativeButton('Dismiss sheet').click()
  await nativePage.evaluate(() => window.setCertificateBridge(true))
  await nativePage
    .getByLabel('Search or enter address', { exact: true })
    .fill('http://localhost:3000/native')
  await nativePage.evaluate(() => (window.nativeRedirect = 'http://localhost:3000/redirected'))
  const nativeAddress = nativePage.getByLabel('Search or enter address', { exact: true })
  await nativeAddress.press('Enter')
  await nativePage.waitForFunction(
    () =>
      document.querySelector('input[aria-label="Search or enter address"]').value ===
      'http://localhost:3000/redirected',
  )
  await nativePage.evaluate(() => {
    window.nativeRedirect = undefined
  })
  await nativeAddress.focus()
  await nativePage.evaluate(
    (tabId) => window.updateNativeUrl(tabId, 'http://localhost:3000/spa-route', true),
    originalTab,
  )
  assert.equal(await nativeAddress.inputValue(), 'http://localhost:3000/redirected')
  await nativeAddress.blur()
  assert.equal(
    await nativeAddress.inputValue(),
    'http://localhost:3000/spa-route',
    'Native address catches up after untouched focus',
  )
  assert.equal(await nativeButton('Forward').count(), 0)
  await nativeButton('Browser options').click()
  await nativeButton('Forward').click()
  assert.ok(
    await nativePage.evaluate(
      (tabId) => window.nativeCalls.some((call) => call.forward === tabId),
      originalTab,
    ),
  )
  await nativeAddress.fill('http://localhost:3000/native')
  await nativeAddress.press('Enter')
  const opensBeforeFocus = await nativePage.evaluate(
    () => window.nativeCalls.filter((c) => c.open).length,
  )
  await nativePage.evaluate(() => window.setPreviewActive(false))
  await nativePage.locator('[data-native-tab]').waitFor({ state: 'hidden' })
  await nativePage.evaluate(() => window.setPreviewActive(true))
  await nativePage.locator('[data-native-tab]').waitFor()
  const safeEdges = await nativePage
    .locator('[data-safe-edges]')
    .first()
    .getAttribute('data-safe-edges')
  assert.deepEqual(
    JSON.parse(safeEdges),
    { bottom: true, left: true, right: true },
    'Floating mobile browser bar respects bottom and landscape left/right safe-area edges',
  )
  const measuredBottomInset = Number(
    await nativePage.locator('[data-native-tab]').getAttribute('data-bottom-inset'),
  )
  assert.ok(
    measuredBottomInset > 0 && measuredBottomInset <= 180,
    `Native mobile browser receives measured floating bar inset, got ${measuredBottomInset}`,
  )
  assert.equal(
    await nativePage.evaluate(() => window.nativeCalls.filter((c) => c.open).length),
    opensBeforeFocus,
    'Native focus resumes the live page without reopening',
  )
  const openedBeforeThread = await nativePage.evaluate(
    () => window.nativeCalls.filter((c) => c.open).length,
  )
  await nativePage.getByRole('banner').getByRole('button', { name: 'Back', exact: true }).click()
  assert.deepEqual(await nativePage.evaluate(() => window.navigation.at(-1)), ['tasks'])
  await nativePage.evaluate(() => window.showBrowser(false))
  await nativePage.getByText('Thread fixture', { exact: true }).waitFor()
  assert.equal(await nativePage.locator('[data-native-tab]').count(), 0)
  assert.equal(
    await nativePage.evaluate(() => window.nativeCalls.some((c) => c.enabled === false)),
    false,
  )
  await nativePage.evaluate(() =>
    window.nativeEmit('onTabCreated', {
      tabId: 'worker-tab',
      instanceId: 'worker-instance',
      profileId: 'device',
      url: 'http://localhost:3000/worker',
      title: 'Worker tab',
      reason: 'windowOpen',
      openerTabId: null,
      loadState: 'loaded',
      progress: 1,
      canGoBack: false,
      canGoForward: false,
      secure: false,
      error: null,
    }),
  )
  await nativePage.evaluate(() => window.showBrowser(true))
  await nativePage.locator('[data-native-tab]').waitFor()
  await nativeButton('Tabs (2)').waitFor()
  await nativePage.evaluate(() =>
    window.nativeEmit('onTabUpdated', {
      tabId: 'worker-tab',
      instanceId: 'worker-instance',
      profileId: 'device',
      url: 'http://localhost:3000/worker',
      title: 'Failed background page',
      canGoBack: false,
      canGoForward: false,
      error: 'Background page failed',
    }),
  )
  await nativePage.waitForFunction(() =>
    JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).tabs.some(
      (tab) => tab.title === 'Failed background page',
    ),
  )
  assert.equal(await nativePage.getByText('Background page failed', { exact: true }).count(), 0)
  assert.equal(
    await nativePage.locator('[data-native-tab]').getAttribute('data-native-tab'),
    originalTab,
  )
  await nativePage.evaluate(() => window.showBrowser(false))
  await nativePage.getByText('Thread fixture', { exact: true }).waitFor()
  await nativePage.evaluate(() =>
    window.nativeEmit('onTabClosed', {
      tabId: 'worker-tab',
      instanceId: 'worker-instance',
      profileId: 'device',
    }),
  )
  await nativePage.evaluate(() => window.showBrowser(true))
  await nativeButton('Tabs (1)').waitFor()
  await nativePage.locator('[data-native-tab]').waitFor()
  assert.equal(
    await nativePage.evaluate(() => window.nativeCalls.filter((c) => c.open).length),
    openedBeforeThread,
  )
  assert.equal(await nativePage.getByLabel('New local profile ID').count(), 0)
  await nativeButton('Browser options').click()
  await nativePage.getByLabel('New local profile ID').fill('Work_1')
  await nativeButton('Use new local profile').click()
  await nativePage.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
  await nativePage.waitForFunction(() =>
    window.nativeCalls.some((c) => c.open?.profileId === 'Work_1'),
  )
  await nativePage.waitForFunction(() => {
    const s = JSON.parse(localStorage.getItem('dovo.mobile-browser.v1'))
    return s.tabs.length === 1 && s.tabs[0].profileId === 'Work_1'
  })
  await openControl('Page actions', nativePage)
  await nativeButton('Copy selection').click()
  await nativePage.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
  await nativePage.waitForFunction(() => window.copied !== null)
  assert.equal(await nativePage.evaluate(() => window.copied), '  Native exact\nselection ')
  await nativePage.evaluate(() =>
    window.nativeEmit('onTabCreated', {
      tabId: 'popup',
      instanceId: 'popup-instance',
      profileId: 'Work_1',
      url: 'http://localhost:3000/popup',
      title: 'Native popup',
      reason: 'targetBlank',
      openerTabId: null,
      loadState: 'loaded',
      progress: 1,
      canGoBack: false,
      canGoForward: false,
      secure: false,
      error: null,
    }),
  )
  await nativeButton('Tabs (2)').waitFor()
  assert.equal(
    await nativePage.locator('[data-native-tab]').getAttribute('data-native-tab'),
    originalTab,
  )
  await nativeButton('Tabs (2)').click()
  await nativePage.getByRole('button', { name: 'Open Native popup', exact: true }).click()
  await nativePage.locator('[data-native-tab="popup"]').waitFor()
  await nativeButton('Tabs (2)').click()
  await nativePage
    .getByRole('button', { name: 'Open Native page', exact: true })
    .filter({ hasText: 'localhost:3000 · Work_1' })
    .click()
  await nativePage.locator(`[data-native-tab="${originalTab}"]`).waitFor()
  assert.equal(
    await nativePage.evaluate(
      (id) => window.nativeCalls.filter((c) => c.open?.tabId === id).length,
      originalTab,
    ),
    2,
  )
  await nativePage.evaluate(() =>
    window.nativeEmit('onTabClosed', {
      tabId: 'popup',
      instanceId: 'popup-instance',
      profileId: 'Work_1',
    }),
  )
  await nativeButton('Tabs (1)').waitFor()
  // Target-blank links preview the existing native child. Keeping it must not reopen it.
  await nativePage.evaluate(
    (openerTabId) =>
      window.nativeEmit('onTabCreated', {
        tabId: 'link-preview',
        instanceId: 'link-instance',
        profileId: 'Work_1',
        openerTabId,
        url: 'http://localhost:3000/quick',
        title: 'Quick link',
        reason: 'targetBlank',
        loadState: 'loaded',
        progress: 1,
        canGoBack: false,
        canGoForward: false,
        secure: false,
        error: null,
      }),
    originalTab,
  )
  await nativeButton('Keep as tab').waitFor()
  await nativePage.locator('[data-native-tab="link-preview"]').waitFor()
  assert.equal(
    await nativePage.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).tabs.length,
    ),
    1,
  )
  const previewOpens = await nativePage.evaluate(
    () => window.nativeCalls.filter((call) => call.open?.tabId === 'link-preview').length,
  )
  await nativeButton('Keep as tab').click()
  await nativeButton('Tabs (2)').waitFor()
  assert.equal(
    await nativePage.locator('[data-native-tab]').getAttribute('data-native-tab'),
    'link-preview',
  )
  assert.equal(
    await nativePage.evaluate(
      () => window.nativeCalls.filter((call) => call.open?.tabId === 'link-preview').length,
    ),
    previewOpens,
  )
  await nativePage.evaluate(() =>
    window.nativeEmit('onTabClosed', {
      tabId: 'link-preview',
      instanceId: 'link-instance',
      profileId: 'Work_1',
      reason: 'page',
    }),
  )
  await nativeButton('Tabs (1)').waitFor()
  await nativePage.locator(`[data-native-tab="${originalTab}"]`).waitFor()
  const openPreview = async (id) => {
    await nativePage.evaluate(
      ({ id, openerTabId }) =>
        window.nativeEmit('onTabCreated', {
          tabId: id,
          instanceId: `${id}-instance`,
          profileId: 'Work_1',
          openerTabId,
          url: `http://localhost:3000/${id}`,
          title: id,
          reason: 'windowOpen',
          loadState: 'loaded',
          progress: 1,
          canGoBack: false,
          canGoForward: false,
          secure: false,
          error: null,
        }),
      { id, openerTabId: originalTab },
    )
    await nativeButton('Keep as tab').waitFor()
  }
  const returnToOpener = async () => {
    await nativeButton('Tabs (1)').click()
    await nativeButton('Open Native page').click()
    await nativePage.locator(`[data-native-tab="${originalTab}"]`).waitFor()
  }
  await openPreview('media-preview')
  await nativePage.evaluate(() => (window.activeMedia = ['media-preview']))
  await returnToOpener()
  await nativeButton('Tabs (2)').waitFor()
  assert.equal(
    await nativePage.evaluate(() =>
      window.nativeCalls.some((call) => call.closedTab === 'media-preview'),
    ),
    false,
    'Returning to the opener preserves the active preview',
  )
  await nativePage.evaluate(() => {
    window.activeMedia = []
    window.nativeEmit('onTabClosed', {
      tabId: 'media-preview',
      instanceId: 'media-preview-instance',
      profileId: 'Work_1',
      reason: 'page',
    })
  })
  await nativeButton('Tabs (1)').waitFor()
  await openPreview('idle-preview')
  await returnToOpener()
  await nativePage.waitForFunction(() =>
    window.nativeCalls.some((call) => call.closedTab === 'idle-preview'),
  )
  await nativeButton('Tabs (1)').waitFor()
  await nativePage.evaluate(
    (openerTabId) =>
      window.nativeEmit('onTabCreated', {
        tabId: 'dismiss-preview',
        instanceId: 'dismiss-instance',
        profileId: 'Work_1',
        openerTabId,
        url: 'http://localhost:3000/discard',
        title: 'Discard',
        reason: 'windowOpen',
        loadState: 'loaded',
        progress: 1,
        canGoBack: false,
        canGoForward: false,
        secure: false,
        error: null,
      }),
    originalTab,
  )
  await nativeButton('Return to Native page').click()
  await nativePage.locator(`[data-native-tab="${originalTab}"]`).waitFor()
  assert.equal(await nativeButton('Keep as tab').count(), 0)
  assert.equal(
    await nativePage.evaluate(() =>
      JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).closed.some(
        (tab) => tab.id === 'dismiss-preview',
      ),
    ),
    false,
  )
  await nativePage.evaluate(
    (id) =>
      window.nativeEmit('onTabClosed', {
        tabId: id,
        instanceId: 'stale-instance',
        profileId: 'Work_1',
        reason: 'api',
      }),
    originalTab,
  )
  await nativeButton('Browser options').click()
  await nativePage.getByLabel('Local profile for this tab').selectOption('Work_1')
  await nativePage.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
  assert.equal(
    await nativePage.locator('[data-native-tab]').getAttribute('data-native-tab'),
    originalTab,
  )
  await nativeButton('Tabs (1)').waitFor()
  const opensBeforeSettle = await nativePage.evaluate(
    (id) => window.nativeCalls.filter((c) => c.open?.tabId === id).length,
    originalTab,
  )
  await nativeButton('Browser options').click()
  await nativeButton('Settle tab').click()
  await nativeButton('Tabs (2)').click()
  await nativePage.getByLabel('Tab category').selectOption('settled')
  assert.equal(
    await nativePage.getByLabel('Tab category').locator('option[value="snoozed"]').count(),
    0,
    'No empty Snoozed category',
  )
  const settledId = await nativePage.evaluate(
    () =>
      JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).tabs.find((t) => t.settledAt).id,
  )
  assert.equal(settledId, originalTab)
  await nativePage
    .getByRole('button', { name: /^Open / })
    .first()
    .click()
  await nativePage.locator('[data-native-tab="' + originalTab + '"]').waitFor()
  await nativeButton('Browser options').click()
  await nativeButton('Snooze for 1 hour').click()
  await nativeButton('Tabs (2)').click()
  await nativePage.getByLabel('Tab category').selectOption('snoozed')
  await nativePage
    .getByRole('button', { name: /^Open / })
    .first()
    .click()
  await nativePage.locator('[data-native-tab="' + originalTab + '"]').waitFor()
  await nativeButton('Browser options').click()
  await nativeButton('Choose date and time…').click()
  const customSnoozeSheet = nativePage.getByRole('dialog', { name: /^Snooze / })
  await customSnoozeSheet.getByLabel('Wake date and time').fill('2000-01-01T10:00')
  await customSnoozeSheet.getByRole('button', { name: 'Snooze', exact: true }).click()
  await customSnoozeSheet.getByRole('alert').waitFor()
  await customSnoozeSheet.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(
    await nativePage.locator('[data-native-tab]').getAttribute('data-native-tab'),
    originalTab,
    'Cancel keeps the native page',
  )
  await nativeButton('Browser options').click()
  await nativeButton('Choose date and time…').click()
  await customSnoozeSheet.getByLabel('Wake date and time').fill('2099-11-10T09:30')
  await customSnoozeSheet.getByRole('button', { name: 'Snooze', exact: true }).click()
  await nativeButton('Tabs (2)').click()
  await nativePage.getByLabel('Tab category').selectOption('snoozed')
  assert.equal(
    await nativePage.evaluate(
      (id) =>
        JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).tabs.find((tab) => tab.id === id)
          .snoozedUntil,
      originalTab,
    ),
    await nativePage.evaluate(() => new Date('2099-11-10T09:30').getTime()),
  )
  await nativePage
    .getByRole('button', { name: /^Open / })
    .first()
    .click()
  await nativePage.locator('[data-native-tab="' + originalTab + '"]').waitFor()
  assert.equal(
    await nativePage.evaluate(
      (id) => window.nativeCalls.filter((c) => c.open?.tabId === id).length,
      originalTab,
    ),
    opensBeforeSettle,
    'Restore keeps original native page',
  )
  // Close the blank fallback so the existing single-tab checks remain meaningful.
  await nativeButton('Tabs (2)').click()
  await nativePage.getByLabel('Tab category').selectOption('active')
  await nativePage.getByRole('button', { name: 'Close tab', exact: true }).click()
  await nativePage.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
  await nativePage.evaluate(() => (window.nativeFail = true))
  await nativePage
    .getByLabel('Search or enter address', { exact: true })
    .fill('http://localhost:3000/fail')
  await nativeButton('Go').click()
  await nativePage.getByText('Native fixture navigation failed', { exact: true }).waitFor()
  assert.equal(await nativeButton('WebKit WebExtensions').count(), 0)
  await nativePage.evaluate(() => window.setExperimental(false))
  await nativePage.waitForFunction(() => window.nativeCalls.some((c) => c.enabled === false))
  assert.equal(await nativePage.locator('[data-native-tab]').count(), 0)
  assert.deepEqual(errors, [])
  // An older binary must not reopen a saved named profile in its shared cookie session.
  await nativePage.reload()
  await nativePage.evaluate(() => (window.fixtureNative = false))
  await nativePage.addScriptTag({ content: built.outputFiles[0].text })
  await nativePage.evaluate(() => window.setExperimental(true))
  await nativePage.getByText(/This tab requires its native WebKit profile/).waitFor()
  assert.equal(await nativePage.locator('iframe').count(), 0)
  // A registered but unsupported module must use the baseline without calling setEnabled(true).
  await nativePage.reload()
  await nativePage.evaluate(() => {
    localStorage.clear()
    window.fixtureNative = true
    window.nativeBrowsing = false
  })
  await nativePage.addScriptTag({ content: built.outputFiles[0].text })
  await nativePage.evaluate(() => window.setExperimental(true))
  await nativeButton('Browser options').click()
  await nativePage.getByText(/one shared device session/).waitFor()
  await nativePage.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
  await nativePage
    .getByLabel('Search or enter address', { exact: true })
    .fill('http://localhost:3000/legacy')
  await nativeButton('Go').click()
  await nativePage.locator('iframe').waitFor()
  assert.equal(await nativePage.locator('[data-native-tab]').count(), 0)
  assert.deepEqual(await nativePage.evaluate(() => window.nativeCalls), [])
  assert.deepEqual(errors, [])
  await nativePage.close()
  const cleanupPage = await browser.newPage({ viewport: { width: 390, height: 844 } })
  cleanupPage.on('pageerror', (error) => errors.push(error.message))
  await cleanupPage.route('http://mobile.fixture/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await cleanupPage.goto('http://mobile.fixture/cleanup')
  await cleanupPage.clock.install({ time: new Date('2026-10-26T12:00:00Z') })
  await cleanupPage.evaluate(() => {
    window.fixtureNative = true
    window.activeMedia = ['media']
    const base = {
      kind: 'local',
      profileId: 'device',
      url: 'http://localhost/',
      title: 'Page',
      visitedAt: Date.now() - 600000,
      lastActiveAt: Date.now() - 600000,
    }
    localStorage.setItem(
      'dovo.mobile-browser.v1',
      JSON.stringify({
        version: 1,
        active: 'current',
        bookmarks: [],
        history: [],
        closed: [],
        tabs: [
          { ...base, id: 'current' },
          { ...base, id: 'unused' },
          { ...base, id: 'pinned', pinned: true },
          { ...base, id: 'media' },
        ],
      }),
    )
  })
  await cleanupPage.addScriptTag({ content: built.outputFiles[0].text })
  await cleanupPage.evaluate(() => window.setExperimental(true))
  await cleanupPage.locator('[data-native-tab="current"]').waitFor()
  await cleanupPage.getByRole('button', { name: 'Browser options', exact: true }).click()
  await cleanupPage.getByRole('button', { name: 'Pin tab', exact: true }).click()
  await cleanupPage.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
  const opensBeforePageClose = await cleanupPage.evaluate(
    () => window.nativeCalls.filter((c) => c.open).length,
  )
  await cleanupPage.evaluate(() =>
    window.nativeEmit('onTabClosed', {
      tabId: 'current',
      profileId: 'device',
      instanceId: 'instance-1',
      reason: 'page',
    }),
  )
  await cleanupPage.waitForFunction(
    (count) => window.nativeCalls.filter((c) => c.open).length === count + 1,
    opensBeforePageClose,
  )
  await cleanupPage.locator('[data-native-tab="current"]').waitFor()
  await cleanupPage.getByRole('button', { name: 'Browser options', exact: true }).click()
  await cleanupPage.getByRole('button', { name: 'Unpin tab', exact: true }).click()
  await cleanupPage.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
  await cleanupPage.clock.fastForward(120000)
  assert.equal(
    await cleanupPage.evaluate(() =>
      JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).tabs.some((t) => t.settledAt),
    ),
    false,
  )
  await cleanupPage.evaluate(() =>
    window.setCleanup({ browserAutoSettleMinutes: 1, browserCloseSettledMinutes: 1 }),
  )
  await cleanupPage.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).tabs.find((t) => t.id === 'unused')
        ?.settledAt,
  )
  await cleanupPage.clock.fastForward(60000)
  await cleanupPage.waitForFunction(
    () =>
      !JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).tabs.some(
        (t) => t.id === 'unused',
      ),
  )
  const cleaned = await cleanupPage.evaluate(() =>
    JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')),
  )
  assert.deepEqual(
    cleaned.tabs.map((t) => t.id),
    ['current', 'pinned', 'media'],
  )
  assert.equal(cleaned.closed[0].id, 'unused')
  await openControl('Page actions', cleanupPage)
  await cleanupPage.getByRole('button', { name: 'Customize website', exact: true }).click()
  assert.equal(
    await cleanupPage.getByRole('button', { name: 'Customize with agent…', exact: true }).count(),
    0,
    'Device-local tabs cannot link to a computer-owned agent',
  )
  await cleanupPage.getByLabel('Website CSS', { exact: true }).fill('body { color: red; }')
  await cleanupPage.getByRole('button', { name: 'Save and reload', exact: true }).click()
  await cleanupPage.waitForFunction(() =>
    window.nativeCalls.some(
      (call) =>
        call.websiteProfile === 'device' &&
        call.websiteScripts.some((script) => script.includes('color: red')),
    ),
  )
  await openControl('Page actions', cleanupPage)
  await cleanupPage.getByRole('button', { name: 'Thread for this tab', exact: true }).click()
  await cleanupPage.getByText('Thread panels require a browser tab on a paired computer.').waitFor()
  assert.equal(
    await cleanupPage
      .getByRole('button', { name: 'Destination · Mac computer', exact: true })
      .count(),
    0,
  )
  await cleanupPage.close()

  const remoteCleanup = await browser.newPage({ viewport: { width: 390, height: 844 } })
  try {
    await remoteCleanup.clock.install()
    await remoteCleanup.route('http://mobile.fixture/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
    )
    await remoteCleanup.goto('http://mobile.fixture/remote-cleanup')
    await remoteCleanup.evaluate(() => {
      window.fixtureIdleClose = true
      window.fixtureLegacyBrowser = 'mac'
      localStorage.setItem(
        'dovo.mobile-browser.v1',
        JSON.stringify({
          version: 1,
          active: 'source',
          bookmarks: [],
          history: [],
          closed: [],
          tabs: [
            {
              id: 'source',
              kind: 'remote',
              runtimeId: 'lan',
              profileId: 'default',
              url: 'http://localhost:4000/',
              title: 'Source',
              visitedAt: Date.now(),
            },
            ...['settled-idle', 'settled-playing', 'settled-reselected', 'settled-legacy'].map(
              (id) => ({
                id,
                kind: 'remote',
                runtimeId: id === 'settled-legacy' ? 'mac' : 'lan',
                profileId: 'default',
                url: 'http://localhost:4000/' + id,
                title: id,
                visitedAt: Date.now() - 180000,
                settledAt: Date.now() - 180000,
              }),
            ),
          ],
        }),
      )
    })
    await remoteCleanup.addScriptTag({ content: built.outputFiles[0].text })
    await remoteCleanup.evaluate(() => window.setExperimental(true))
    await remoteCleanup.waitForFunction(() => window.viewerSessions.length > 0)
    await remoteCleanup.locator('iframe').evaluate((frame) => {
      const createdTabs = ['playing-preview', 'idle-preview', 'foreground-preview'].map((id) => ({
        id,
        url: 'http://localhost:4000/' + id,
      }))
      frame.contentWindow.ReactNativeWebView.postMessage(
        JSON.stringify({
          channel: 'dovo-browser',
          type: 'state',
          url: 'http://localhost:4000/',
          title: 'Source',
          back: false,
          forward: false,
          loading: false,
          editable: false,
          createdTabs,
        }),
      )
    })
    await remoteCleanup.waitForFunction(
      () =>
        window.idleCloseReplies?.['playing-preview'] && window.idleCloseReplies?.['idle-preview'],
    )
    assert.equal(
      await remoteCleanup.evaluate(
        () =>
          window.calls.filter((entry) => entry.path?.endsWith('/close') && entry.body.whenIdle)
            .length,
      ),
      2,
    )
    assert.deepEqual(
      await remoteCleanup.evaluate(() =>
        window.calls.filter(
          (entry) => entry.path?.endsWith('/activity') && entry.body.tabId.endsWith('-preview'),
        ),
      ),
      [],
    )
    await remoteCleanup.evaluate(() => {
      window.idleCloseReplies['playing-preview']({ ok: true, kept: true })
      window.idleCloseReplies['idle-preview']({ ok: true })
    })
    await remoteCleanup.waitForFunction(() => {
      const { tabs } = JSON.parse(localStorage.getItem('dovo.mobile-browser.v1'))
      return (
        tabs.some((tab) => tab.id === 'playing-preview' && !tab.previewOf) &&
        !tabs.some((tab) => tab.id === 'idle-preview')
      )
    })
    const remoteTabs = remoteCleanup.getByRole('button', { name: 'Tabs (6)', exact: true })
    await remoteTabs.waitFor()
    await remoteCleanup.evaluate(() => window.setCleanup({ browserCloseSettledMinutes: 1 }))
    await remoteCleanup.waitForFunction(() => {
      const closes = window.calls.filter(
        (entry) => entry.path?.endsWith('/close') && entry.body.tabId.startsWith('settled-'),
      )
      return closes.length >= 3
    })
    assert.deepEqual(
      await remoteCleanup.evaluate(() =>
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
    await remoteTabs.click()
    await remoteCleanup.getByLabel('Tab category').selectOption('settled')
    await remoteCleanup
      .getByRole('button', { name: 'Open settled-reselected', exact: true })
      .click()
    await remoteCleanup.getByText('Loading…', { exact: true }).waitFor()
    await remoteCleanup.evaluate(() => {
      const state = JSON.parse(localStorage.getItem('dovo.mobile-browser.v1'))
      if (!state.tabs.some((tab) => tab.id === 'settled-idle') || state.closed.length)
        throw Error('Tab disappeared before the host confirmed closure')
      window.idleCloseReplies['settled-playing']({ ok: true, kept: true })
      window.idleCloseReplies['settled-idle']({ ok: true })
      window.idleCloseReplies['settled-reselected']({ ok: true })
    })
    await remoteCleanup.waitForFunction(() => {
      const state = JSON.parse(localStorage.getItem('dovo.mobile-browser.v1'))
      return (
        state.closed.some((tab) => tab.id === 'settled-idle') &&
        !state.tabs.some((tab) => tab.id === 'settled-idle') &&
        state.tabs.some((tab) => tab.id === 'settled-playing') &&
        state.active === 'settled-reselected' &&
        state.tabs.some((tab) => tab.id === 'settled-reselected' && !tab.settledAt) &&
        state.tabs.some((tab) => tab.id === 'settled-legacy')
      )
    })
    await remoteCleanup.waitForFunction(() =>
      window.calls.some(
        (entry) => entry.path?.endsWith('/open') && entry.body.tabId === 'settled-reselected',
      ),
    )
    await remoteCleanup.evaluate(() => {
      window.setComputerOnline('mac', false)
      window.setBrowserIdleCloseSupport('mac', true)
      delete window.idleCloseReplies['settled-playing']
    })
    await remoteCleanup.clock.fastForward(30000)
    await remoteCleanup.waitForFunction(() => window.idleCloseReplies['settled-playing'])
    assert.equal(
      await remoteCleanup.evaluate(() =>
        window.calls.some((entry) => entry.body?.tabId === 'settled-legacy'),
      ),
      false,
    )
    await remoteCleanup.evaluate(() => {
      window.idleCloseReplies['settled-playing']({ ok: true, kept: true })
      delete window.idleCloseReplies['settled-playing']
      window.setComputerOnline('mac', true)
    })
    await remoteCleanup.clock.fastForward(30000)
    await remoteCleanup.waitForFunction(() => window.idleCloseReplies['settled-legacy'])
    await remoteCleanup.evaluate(() => {
      window.idleCloseReplies['settled-playing']({ ok: true, kept: true })
      window.idleCloseReplies['settled-legacy']({ ok: true })
    })
    await remoteCleanup.waitForFunction(() =>
      JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')).closed.some(
        (tab) => tab.id === 'settled-legacy',
      ),
    )
  } finally {
    await remoteCleanup.close()
  }

  // Named collapsible tab groups, reversible ungroup/undo, bookmark folders, history time range, and profile/private boundaries.
  const organizePage = await browser.newPage({ viewport: { width: 390, height: 844 } })
  organizePage.on('pageerror', (error) => errors.push(error.message))
  try {
    await organizePage.route('http://mobile.fixture/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
    )
    await organizePage.goto('http://mobile.fixture/organize')
    await organizePage.evaluate(() => {
      window.fixtureNative = true
      const now = Date.now()
      localStorage.setItem(
        'dovo.mobile-browser.v1',
        JSON.stringify({
          version: 1,
          active: 'local-b',
          tabs: [
            {
              id: 'local-a',
              kind: 'local',
              profileId: 'device',
              url: 'http://192.168.1.7:3000/docs',
              title: 'Docs A',
              visitedAt: now - 1000,
            },
            {
              id: 'local-dup',
              kind: 'local',
              profileId: 'device',
              url: 'http://192.168.1.7:3000/docs',
              title: 'Docs A duplicate',
              visitedAt: now - 2000,
            },
            {
              id: 'local-b',
              kind: 'local',
              profileId: 'device',
              url: 'http://192.168.1.7:3000/notes',
              title: 'Notes B',
              visitedAt: now - 3000,
            },
            {
              id: 'remote-work',
              kind: 'remote',
              runtimeId: 'lan',
              profileId: 'work',
              url: 'http://localhost:4000/api',
              title: 'LAN API',
              visitedAt: now - 4000,
            },
            {
              id: 'pinned-tab',
              kind: 'local',
              profileId: 'device',
              url: 'http://192.168.1.7:3000/pinned',
              title: 'Pinned Page',
              pinned: true,
              visitedAt: now - 5000,
            },
          ],
          bookmarks: [
            {
              id: 'bm-1',
              kind: 'local',
              profileId: 'device',
              url: 'http://192.168.1.7:3000/docs',
              title: 'Docs A',
              visitedAt: now - 5000,
            },
            {
              id: 'bm-2',
              kind: 'remote',
              runtimeId: 'lan',
              profileId: 'work',
              url: 'http://localhost:4000/api',
              title: 'LAN API',
              visitedAt: now - 6000,
            },
          ],
          history: [
            {
              id: 'hist-recent',
              kind: 'local',
              profileId: 'device',
              url: 'http://192.168.1.7:3000/recent',
              title: 'Recent Visit',
              visitedAt: now - 15 * 60_000,
            },
            {
              id: 'hist-day',
              kind: 'local',
              profileId: 'device',
              url: 'http://192.168.1.7:3000/day',
              title: 'Today Visit',
              visitedAt: now - 6 * 3600_000,
            },
            {
              id: 'hist-old',
              kind: 'local',
              profileId: 'device',
              url: 'http://192.168.1.7:3000/old',
              title: 'Old Visit',
              visitedAt: now - 10 * 86_400_000,
            },
            {
              id: 'hist-zero',
              kind: 'local',
              profileId: 'device',
              url: 'http://192.168.1.7:3000/zero',
              title: 'Legacy Visit',
              visitedAt: 0,
            },
          ],
          closed: [
            {
              id: 'closed-1',
              kind: 'local',
              profileId: 'device',
              url: 'http://192.168.1.7:3000/closed',
              title: 'Closed Page',
              visitedAt: now - 20_000,
            },
          ],
        }),
      )
    })
    await organizePage.addScriptTag({ content: built.outputFiles[0].text })
    await organizePage.evaluate(() => window.setExperimental(true))
    const orgButton = (name) => organizePage.getByRole('button', { name, exact: true })
    const orgState = () =>
      organizePage.evaluate(() => JSON.parse(localStorage.getItem('dovo.mobile-browser.v1')))
    await orgButton('Tabs (5)').waitFor()

    // Open a private tab and verify it stays excluded from Organize tabs and persistence.
    await orgButton('Tabs (5)').click()
    await orgButton('New private tab').click()
    await orgButton('Tabs (6)').waitFor()
    await orgButton('Tabs (6)').click()
    await orgButton('Organize tabs').click()
    const groupsDialog = organizePage.getByRole('dialog', { name: 'Organize tabs', exact: true })
    await groupsDialog.waitFor()
    assert.equal(await groupsDialog.getByRole('checkbox', { name: 'Pinned Page' }).count(), 0)
    assert.equal(await groupsDialog.getByRole('checkbox', { name: 'New tab' }).count(), 0)
    await groupsDialog.getByRole('button', { name: 'Select duplicates (1)', exact: true }).click()
    assert.equal(
      await groupsDialog
        .getByRole('checkbox', { name: 'Docs A duplicate', exact: true })
        .getAttribute('aria-checked'),
      'true',
    )
    await groupsDialog.getByRole('button', { name: 'Clear selection', exact: true }).click()
    await groupsDialog.getByRole('checkbox', { name: 'Docs A', exact: true }).click()
    await groupsDialog.getByRole('checkbox', { name: 'LAN API', exact: true }).click()
    await groupsDialog.getByLabel('Tab group name', { exact: true }).fill('Sprint')
    await groupsDialog.getByRole('button', { name: 'purple group', exact: true }).click()
    await groupsDialog.getByRole('button', { name: 'Group selected (2)', exact: true }).click()
    await groupsDialog.waitFor({ state: 'hidden' })

    const afterGroup = await orgState()
    assert.equal(afterGroup.tabs.find((t) => t.id === 'local-a').groupName, 'Sprint')
    assert.equal(afterGroup.tabs.find((t) => t.id === 'local-a').groupColor, 'purple')
    assert.equal(afterGroup.tabs.find((t) => t.id === 'remote-work').groupName, 'Sprint')
    assert.equal(afterGroup.tabs.find((t) => t.id === 'remote-work').runtimeId, 'lan')
    assert.equal(afterGroup.tabs.find((t) => t.id === 'remote-work').profileId, 'work')
    assert.equal(
      afterGroup.tabs.some((t) => t.profileId.startsWith('private-')),
      false,
    )

    // Collapse, expand, reversibly remove group, and undo removal.
    await orgButton('Tabs (6)').click()
    const tabsDialog = organizePage.getByRole('dialog', { name: 'Browser tabs', exact: true })
    const collapseSprint = tabsDialog
      .getByRole('button', {
        name: 'Collapse group Sprint',
        exact: true,
      })
      .first()
    assert.equal(await collapseSprint.getAttribute('aria-expanded'), 'true')
    await tabsDialog.getByRole('button', { name: 'Open Docs A', exact: true }).waitFor()
    await collapseSprint.click()
    const expandSprint = tabsDialog
      .getByRole('button', {
        name: 'Expand group Sprint',
        exact: true,
      })
      .first()
    assert.equal(await expandSprint.getAttribute('aria-expanded'), 'false')
    assert.equal(
      await tabsDialog.getByRole('button', { name: 'Open Docs A', exact: true }).count(),
      0,
    )
    await expandSprint.click()
    await tabsDialog.getByRole('button', { name: 'Open Docs A', exact: true }).waitFor()
    await tabsDialog.getByRole('button', { name: 'Ungroup Sprint', exact: true }).first().click()
    await tabsDialog.getByText('Removed group Sprint. Tabs stay open.', { exact: true }).waitFor()
    await tabsDialog.getByRole('button', { name: 'Open Docs A', exact: true }).waitFor()
    assert.equal((await orgState()).tabs.find((t) => t.id === 'local-a').groupName, undefined)
    await tabsDialog.getByRole('button', { name: 'Undo ungroup', exact: true }).click()
    await tabsDialog
      .getByRole('button', { name: 'Collapse group Sprint', exact: true })
      .first()
      .waitFor()
    assert.equal((await orgState()).tabs.find((t) => t.id === 'local-a').groupName, 'Sprint')

    // Mobile Browser Overview custom sections: default By type, pinAllOnTop, By status, custom section, fallback, reset.
    await tabsDialog.getByText('Pinned', { exact: true }).waitFor()
    await tabsDialog.getByText('Local', { exact: true }).waitFor()
    await tabsDialog.getByText('Remote', { exact: true }).waitFor()
    await tabsDialog.getByText('Private', { exact: true }).waitFor()
    await tabsDialog.getByRole('button', { name: 'Organize sections', exact: true }).click()
    const sectionsDialog = organizePage.getByRole('dialog', {
      name: 'Organize sections',
      exact: true,
    })
    await sectionsDialog.waitFor()
    await sectionsDialog
      .getByRole('checkbox', { name: 'Keep pinned items on top', exact: true })
      .click()
    await sectionsDialog.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
    await orgButton('Tabs (6)').click()
    assert.equal(await tabsDialog.getByText('Pinned', { exact: true }).count(), 0)
    await tabsDialog.getByRole('button', { name: 'Open Pinned Page', exact: true }).waitFor()
    await tabsDialog.getByRole('button', { name: 'Organize sections', exact: true }).click()
    await sectionsDialog.waitFor()
    await sectionsDialog
      .getByRole('checkbox', { name: 'Keep pinned items on top', exact: true })
      .click()
    await sectionsDialog.getByRole('button', { name: 'By status', exact: true }).click()
    await sectionsDialog.getByRole('button', { name: 'Add custom section', exact: true }).click()
    await sectionsDialog.getByLabel('New section name', { exact: true }).fill('Work Remote')
    await sectionsDialog
      .getByRole('button', { name: 'New section name: Local', exact: true })
      .click()
    await sectionsDialog
      .getByRole('button', { name: 'New section name: Thread tabs', exact: true })
      .click()
    await sectionsDialog
      .getByRole('button', { name: 'New section name: Private', exact: true })
      .click()
    await sectionsDialog.getByRole('button', { name: 'Add section', exact: true }).click()
    await sectionsDialog.getByRole('checkbox', { name: 'Show Tabs', exact: true }).click()
    await sectionsDialog.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
    await orgButton('Tabs (6)').click()
    await tabsDialog.getByText('Work Remote', { exact: true }).waitFor()
    await tabsDialog.getByText('Other', { exact: true }).waitFor()
    await tabsDialog.getByRole('button', { name: 'Open LAN API', exact: true }).waitFor()
    await tabsDialog.getByRole('button', { name: 'Open Docs A', exact: true }).waitFor()
    await tabsDialog.getByRole('button', { name: 'Organize sections', exact: true }).click()
    await sectionsDialog.waitFor()
    await sectionsDialog.getByRole('button', { name: 'Reset to defaults', exact: true }).click()
    await sectionsDialog.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
    await orgButton('Tabs (6)').click()
    await tabsDialog.getByText('Pinned', { exact: true }).waitFor()
    await tabsDialog.getByText('Local', { exact: true }).waitFor()
    await tabsDialog.getByText('Remote', { exact: true }).waitFor()
    assert.equal(await tabsDialog.getByText('Work Remote', { exact: true }).count(), 0)

    // Switch back to regular local-a tab for bookmark organization checks.
    await tabsDialog.getByRole('button', { name: 'Open Docs A', exact: true }).click()
    await tabsDialog.waitFor({ state: 'hidden' })

    // Bookmark folder organization & profile-scoped Save open tabs.
    await openControl('Bookmarks', organizePage)
    const bookmarksDialog = organizePage.getByRole('dialog', { name: 'Bookmarks', exact: true })
    await bookmarksDialog.getByRole('button', { name: 'Move bookmark Docs A', exact: true }).click()
    await bookmarksDialog.getByLabel('Bookmark folder', { exact: true }).fill('Projects/Dovo')
    await bookmarksDialog.getByRole('button', { name: 'Save', exact: true }).click()
    assert.equal(
      (await orgState()).bookmarks.find((b) => b.url === 'http://192.168.1.7:3000/docs').folder,
      'Projects/Dovo',
    )
    assert.equal(
      (await orgState()).bookmarks.find((b) => b.url === 'http://localhost:4000/api').folder,
      undefined,
    )
    await bookmarksDialog
      .getByLabel('Bookmark folder filter', { exact: true })
      .selectOption('Projects/Dovo')
    assert.equal(
      await bookmarksDialog.getByRole('button', { name: 'Open LAN API', exact: true }).count(),
      0,
    )
    await bookmarksDialog
      .getByLabel('Bookmark folder filter', { exact: true })
      .selectOption('__all__')
    // Move back to root reversibly.
    await bookmarksDialog.getByRole('button', { name: 'Move bookmark Docs A', exact: true }).click()
    await bookmarksDialog.getByLabel('Bookmark folder', { exact: true }).fill('')
    await bookmarksDialog.getByRole('button', { name: 'Save', exact: true }).click()
    assert.equal(
      (await orgState()).bookmarks.find((b) => b.url === 'http://192.168.1.7:3000/docs').folder,
      undefined,
    )
    // Save open tabs in local/device profile to a folder (excludes remote & private tabs).
    await bookmarksDialog.getByRole('button', { name: 'Save open tabs', exact: true }).click()
    await bookmarksDialog.getByLabel('Destination folder', { exact: true }).fill('Sprint/Links')
    await bookmarksDialog.getByRole('button', { name: 'Save bookmarks', exact: true }).click()
    await bookmarksDialog.getByText('Added 2 bookmarks.', { exact: true }).waitFor()
    const afterSaveTabs = await orgState()
    assert.equal(
      afterSaveTabs.bookmarks.find((b) => b.url === 'http://192.168.1.7:3000/notes').folder,
      'Sprint/Links',
    )
    assert.equal(
      afterSaveTabs.bookmarks.some((b) => b.profileId.startsWith('private-')),
      false,
    )
    await bookmarksDialog.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()

    // History clearing by time range preserves older visits, bookmarks, and recently closed tabs.
    await orgButton('Browser options').click()
    await orgButton('History').click()
    const historyDialog = organizePage.getByRole('dialog', { name: 'History', exact: true })
    await historyDialog.getByLabel('History time range', { exact: true }).selectOption('1')
    await historyDialog.getByRole('button', { name: 'Clear history', exact: true }).click()
    assert.deepEqual(
      (await orgState()).history.map((h) => h.id),
      ['hist-day', 'hist-old', 'hist-zero'],
    )
    await historyDialog.getByLabel('History time range', { exact: true }).selectOption('24')
    await historyDialog.getByRole('button', { name: 'Clear history', exact: true }).click()
    assert.deepEqual(
      (await orgState()).history.map((h) => h.id),
      ['hist-old', 'hist-zero'],
    )
    await historyDialog.getByLabel('History time range', { exact: true }).selectOption('0')
    await historyDialog.getByRole('button', { name: 'Clear history', exact: true }).click()
    const afterClearAll = await orgState()
    assert.deepEqual(afterClearAll.history, [])
    assert.equal(afterClearAll.bookmarks.length, 4)
    assert.equal(afterClearAll.closed.length, 1)
    assert.deepEqual(errors, [])
  } finally {
    await organizePage.close()
  }
  console.log(
    'Mobile shared Browser UI checks passed; screenshots: work/mobile-shared-browser/{narrow,narrow-library}.png. Native engines not exercised.',
  )
} finally {
  await browser.close()
}
