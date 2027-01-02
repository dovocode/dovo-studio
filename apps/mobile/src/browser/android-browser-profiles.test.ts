import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import {
  canRemoveLocalProfile,
  isValidLocalProfileId,
  localProfileCopy,
  mergeLocalProfileIds,
  resolveLocalBrowserProfileCapability,
} from './browser-profiles-support'
import { DESKTOP_WEBVIEW_USER_AGENT } from './browser-page-tools'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const mobile = `${root}apps/mobile/src/`

describe('local browser profile capability and helpers', () => {
  it('resolves Android multi-profile supported, Android fallback, iOS native, and starting states', () => {
    const androidSupported = resolveLocalBrowserProfileCapability({
      status: {
        enabled: true,
        browsingAvailable: true,
        engine: 'android-webview',
        privateProfilesAvailable: false,
        browsingUnavailableReason: null,
        websiteTabCaptureAvailable: false,
        websiteTabCaptureUnavailableReason: 'Unavailable on Android WebView',
        systemVersion: 'Android 15 (API 35)',
        maxTabs: 100,
        profiles: [{ profileId: 'work', dataStoreIdentifier: 'uuid-1' }],
        tabs: [],
      },
      platform: 'android',
      hasNativeModule: true,
      hasNativeView: true,
    })
    expect(androidSupported.mode).toBe('native-multi-profile')
    expect(androidSupported.engine).toBe('android-webview')
    expect(androidSupported.supportsSeparateProfiles).toBe(true)
    expect(androidSupported.supportsPrivateProfiles).toBe(false)
    expect(androidSupported.engineSummary).toBe(localProfileCopy.engineSummaryAndroid)
    expect(androidSupported.privateUnavailableNote).toBe(localProfileCopy.privateUnavailableAndroid)
    expect(androidSupported.describeLocalTab('work')).toBe('This device · work profile')

    const androidFallback = resolveLocalBrowserProfileCapability({
      status: {
        enabled: false,
        browsingAvailable: false,
        engine: 'android-webview',
        privateProfilesAvailable: false,
        browsingUnavailableReason: 'Custom WebView update required.',
        websiteTabCaptureAvailable: false,
        websiteTabCaptureUnavailableReason: 'Unavailable on Android WebView',
        systemVersion: 'Android 10 (API 29)',
        maxTabs: 0,
        profiles: [],
        tabs: [],
      },
      platform: 'android',
      hasNativeModule: true,
      hasNativeView: true,
    })
    expect(androidFallback.mode).toBe('fallback-shared-session')
    expect(androidFallback.engine).toBe('fallback-webview')
    expect(androidFallback.supportsSeparateProfiles).toBe(false)
    expect(androidFallback.supportsPrivateProfiles).toBe(false)
    expect(androidFallback.fallbackSummary).toBe('Custom WebView update required.')
    expect(androidFallback.blockedProfileMessage('work')).toBe(
      localProfileCopy.blockedProfileAndroid('work'),
    )
    expect(androidFallback.describeLocalTab('device')).toBe('This device · shared device session')
    expect(androidFallback.describeLocalTab('work')).toBe(
      'This device · work profile (native required)',
    )

    const iosLegacyStatus = resolveLocalBrowserProfileCapability({
      status: {
        enabled: true,
        browsingAvailable: true,
        websiteTabCaptureAvailable: false,
        websiteTabCaptureUnavailableReason: 'Unavailable on iOS',
        systemVersion: '18.2',
        maxTabs: 100,
        profiles: [],
        tabs: [],
      },
      platform: 'ios',
      hasNativeModule: true,
      hasNativeView: true,
    })
    expect(iosLegacyStatus.mode).toBe('native-multi-profile')
    expect(iosLegacyStatus.engine).toBe('ios-webkit')
    expect(iosLegacyStatus.supportsPrivateProfiles).toBe(true)
    expect(iosLegacyStatus.privateUnavailableNote).toBeNull()

    const starting = resolveLocalBrowserProfileCapability({
      status: null,
      platform: 'android',
      hasNativeModule: true,
      hasNativeView: true,
    })
    expect(starting.mode).toBe('starting')
    expect(starting.supportsSeparateProfiles).toBe(false)
  })

  it('validates profile IDs, merges unique non-private profiles, and guards default removal', () => {
    expect(isValidLocalProfileId('work_1-test')).toBe(true)
    expect(isValidLocalProfileId('')).toBe(false)
    expect(isValidLocalProfileId('bad space')).toBe(false)
    expect(isValidLocalProfileId('a'.repeat(65))).toBe(false)

    expect(canRemoveLocalProfile('device')).toBe(false)
    expect(canRemoveLocalProfile('private-11111111-1111-4111-8111-111111111111')).toBe(false)
    expect(canRemoveLocalProfile('work')).toBe(true)

    expect(
      mergeLocalProfileIds({
        localProfiles: ['device', 'work'],
        savedProfileIds: ['personal', 'private-11111111-1111-4111-8111-111111111111'],
        activeProfileId: 'work',
        nativeProfileIds: ['client_a', 'invalid id'],
      }),
    ).toEqual([
      { id: 'device', name: 'device' },
      { id: 'work', name: 'work' },
      { id: 'personal', name: 'personal' },
      { id: 'client_a', name: 'client_a' },
    ])
  })
})

const androidScreenAdapters = `
import React,{createContext,useContext,useSyncExternalStore,useImperativeHandle,useRef,forwardRef} from 'react';
import {Effect} from 'effect';
window.calls=[];window.nativeOps=[];window.copied=null;window.platformOs='android';
export const storage={getItem:async k=>localStorage.getItem(k),setItem:async(k,v)=>{localStorage.setItem(k,v)},removeItem:async k=>localStorage.removeItem(k)};
export default storage;
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY='unlocked',getItemAsync=k=>storage.getItem(k),setItemAsync=(k,v)=>storage.setItem(k,v),deleteItemAsync=k=>storage.removeItem(k);
export const setStringAsync=async text=>{window.copied=text};export const copyText=async text=>{window.copied=text;return 'copied'};export const readClipboardText=async()=>window.copied??'';
let uuid=0;export const randomUUID=()=> '00000000-0000-4000-8000-'+String(++uuid).padStart(12,'0');
const clean=s=>Object.assign({},...([s].flat(Infinity).filter(Boolean)));
const css=s=>{const v=clean(s);if(v.paddingHorizontal){v.paddingLeft=v.paddingRight=v.paddingHorizontal;delete v.paddingHorizontal}if(v.paddingVertical){v.paddingTop=v.paddingBottom=v.paddingVertical;delete v.paddingVertical}return v};
export const View=({children,style,pointerEvents,testID})=><div data-testid={testID} style={{display:'flex',flexDirection:'column',pointerEvents,...css(style)}}>{children}</div>;
export const useSafeAreaInsets=()=>({top:0,bottom:0,left:0,right:0});
export const SafeAreaView=({children,style,pointerEvents})=><View style={style} pointerEvents={pointerEvents}>{children}</View>;
export const Switch=({accessibilityLabel,value,onValueChange})=><input aria-label={accessibilityLabel} type="checkbox" checked={value} onChange={event=>onValueChange(event.target.checked)}/>;
export const ScrollView=({children,style,contentContainerStyle})=><div style={{...css(style),overflow:'auto'}}><div style={{display:'flex',...css(contentContainerStyle)}}>{children}</div></div>;
export const AppScrollView=ScrollView;
export const AppFlatList=({data=[],renderItem,ListHeaderComponent,ListEmptyComponent,style,contentContainerStyle})=><div style={{...css(style),overflow:'auto'}}><div style={{display:'flex',flexDirection:'column',...css(contentContainerStyle)}}>{typeof ListHeaderComponent==='function'?<ListHeaderComponent/>:ListHeaderComponent}{data.length?data.map((item,index)=><React.Fragment key={index}>{renderItem({item,index})}</React.Fragment>):(typeof ListEmptyComponent==='function'?<ListEmptyComponent/>:ListEmptyComponent)}</div></div>;
export const Pressable=({children,onPress,accessibilityLabel,accessibilityRole,disabled})=><button role={accessibilityRole} aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>{children}</button>;
export const Text=({children,style,accessibilityRole,testID})=><div role={accessibilityRole} data-testid={testID} style={css(style)}>{children}</div>;
export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;
export const Choice=({label,value,items,onChange,disabled})=><label>{label}<select aria-label={label} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}>{items.map(i=><option key={i.id} value={i.id} disabled={i.disabled}>{i.name}</option>)}</select></label>;
export const Field=({label,value,onChangeText,onSubmitEditing})=><label>{label}<input aria-label={label} value={value} onChange={e=>onChangeText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')onSubmitEditing?.()}}/></label>;
export const SearchField=Field;
export const Sheet=forwardRef(({title,children,onClose},ref)=>{useImperativeHandle(ref,()=>({dismiss:cb=>{onClose();cb?.()}}));return <section role="dialog" aria-label={title}><h2>{title}</h2><button aria-label="Dismiss sheet" onClick={onClose}>Done</button>{children}</section>});
export const ScreenHeader=({title,onBack})=><header><h1>{title}</h1>{onBack&&<button onClick={onBack}>Back</button>}</header>;
export const useTheme=()=>({mode:'dark',colors:{border:'#455063',surface:'#172235',text:'#eef2ff',muted:'#b8c4d8',accent:'#9cf',error:'#ff9999'},styles:{screen:{height:'100vh',display:'flex',flexDirection:'column'},content:{padding:12},muted:{color:'#b8c4d8'},error:{color:'#ff9999'},title:{fontWeight:'bold'}}});
export const router={push:()=>{},navigate:()=>{}};
let prefs={ready:true,timeFormat:'auto',workspaceRowLayouts:{},browserProfiles:[{id:'default',name:'Default'},{id:'device',name:'Device'}],browserSearchBangs:[],browserWorkspaceEnabled:true,browserAutoSettleMinutes:0,browserCloseSettledMinutes:0};
const listeners=new Set();
export const updateMobilePreferences=change=>{prefs={...prefs,...change};listeners.forEach(f=>f())};
export const useMobilePreferences=()=>useSyncExternalStore(f=>{listeners.add(f);return ()=>listeners.delete(f)},()=>prefs);
export const readMobilePreferences=()=>prefs;
export const formatTime=(date,options)=>date.toLocaleTimeString([],options);
export const useWorkspaceRowLayout=()=>undefined;
const profiles=[{id:'lan',name:'LAN computer',connection:{address:'http://lan.fixture',token:'paired'}}];
const scope=createContext('lan');
export const RuntimeScope=({runtimeId,children})=><scope.Provider value={runtimeId}>{children}</scope.Provider>;
const overviews=[{profile:profiles[0],connected:true,snapshot:{workspace:{tasks:[]}}}];
const readRuntime=async(owner,path,body)=>{window.calls.push({owner:owner.id,path,body});if(path.endsWith('profiles/read'))return {profiles:[{id:'default',name:'Default'}]};return {ok:true,ticket:'fixture-ticket',tabId:body.tabId,profileId:body.profileId}};
export const useRuntime=()=>{const id=useContext(scope);const overview=overviews.find(entry=>entry.profile.id===id);return {activeId:id,profile:overview?.profile,connected:overview?.connected??false,snapshot:overview?.snapshot,connection:overview?.profile.connection,profiles,overviews,readRuntime,refreshRuntime:async()=>{},readEffect:(path,body)=>Effect.tryPromise(()=>readRuntime(profiles[0],path,body))}};
export const useRuntimeSelector=select=>select(useRuntime());
export const sameRuntimeFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));
export const useNavigation=()=>({navigate:()=>{}});
export const useSoftwareKeyboard=()=>false;
export const WorkspaceRowLayoutSheet=()=>null;
export const WorkspaceRowContent=()=>null;
export const websiteRowValues=()=>({});
export const DateTimePicker=()=>null;
export const usePreviewActive=()=>true;
export const WebView=forwardRef(({source,userAgent,onMessage,onLoad,onNavigationStateChange},ref)=>{
  const frame=useRef();
  useImperativeHandle(ref,()=>({reload:()=>window.calls.push({reload:true}),goBack:()=>{},goForward:()=>{},injectJavaScript:code=>frame.current.contentWindow.eval(code)}));
  return <iframe title={source.html?'Remote page':'Device page'} ref={frame} data-url={source.uri||''} data-user-agent={userAgent||''} onLoad={()=>{
    const w=frame.current.contentWindow;
    w.ReactNativeWebView={postMessage:data=>onMessage({nativeEvent:{data}})};
    if(!source.html){
      onNavigationStateChange?.({url:source.uri,title:'Fallback Page',canGoBack:false,canGoForward:false});
      onLoad?.();
    }
  }} srcDoc={source.html?'Remote viewer':'<title>Fallback Page</title><p>Android fallback hello</p>'}/>;
});
export const Surface=View;
export const Icon=()=>null;
export const SectionFilterEditor=()=>null;
export const IconButton=Action;
export const TextInput=({accessibilityLabel,placeholder,value,onChangeText,onSubmitEditing,onFocus,onBlur,style,ref,testID})=><input ref={ref} data-testid={testID} aria-label={accessibilityLabel} placeholder={placeholder} value={value} onChange={e=>onChangeText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')onSubmitEditing?.()}} onFocus={onFocus} onBlur={onBlur} style={css(style)}/>;
export const Keyboard={dismiss:()=>{},addListener:()=>({remove(){}})};
export const KeyboardAvoidingView=View;
export const Platform={get OS(){return window.platformOs||'android'}};
export const useWindowDimensions=()=>({width:412,height:915});
export const Share={share:async(content,options)=>{window.calls.push({share:{content,options}});return {action:'sharedAction'}}};
export const StyleSheet={hairlineWidth:1};
export const AppState={currentState:'active',addEventListener:()=>({remove(){}})};
export const BackHandler={addEventListener:()=>({remove(){}})};
export const Alert={alert:()=>{}};
export const Image=({source,style})=><img src={source?.uri||''} alt="" style={css(style)}/>;
export const Linking={openURL:async()=>{},canOpenURL:async()=>true};
export const useWebViewRecovery=()=>({generation:0,failed:false,retry:()=>{},reset:()=>{},handleProcessGone:()=>{},webViewProps:{}});
export const useOpenAppLink=()=>{};
export const remoteBrowserHtml='fixture';
export const deviceHostMessage=message=>message;
export const useScreenshotAttachment=()=>{};
export const triggerNotificationHaptic=()=>{};
export const triggerSelectionHaptic=()=>{};
const nativeListeners=new Map(),nativeTabs=new Map(),nativeProfiles=new Set(['device']);let nativeEnabled=false;let nativeInstance=0;let findIndex=0;
const emit=(name,event)=>{for(const f of nativeListeners.get(name)||[])f(event)};
const multiProfileSupported=()=>window.androidMultiProfileSupported!==false;
const nativeStatus=()=>({
  enabled:nativeEnabled && multiProfileSupported(),
  browsingAvailable:multiProfileSupported(),
  engine:'android-webview',
  privateProfilesAvailable:false,
  browsingUnavailableReason:multiProfileSupported()?null:'Android System WebView on this device does not support MULTI_PROFILE.',
  websiteTabCaptureAvailable:false,
  websiteTabCaptureUnavailableReason:'Android WebView has no public API for sharing an arbitrary browser tab and its audio.',
  systemVersion:'Android 15 (API 35)',
  maxTabs:multiProfileSupported()?100:0,
  profiles:multiProfileSupported()?[...nativeProfiles].map(profileId=>({profileId,dataStoreIdentifier:'uuid-'+profileId})):[],
  tabs:multiProfileSupported()?[...nativeTabs.values()]:[],
});
const androidNativeModule={
  addListener:(name,f)=>{const set=nativeListeners.get(name)||new Set();nativeListeners.set(name,set);set.add(f);return {remove:()=>set.delete(f)}},
  setEnabled:async enabled=>{
    window.nativeOps.push({op:'setEnabled',enabled});
    if(enabled && !multiProfileSupported()) throw new Error('ERR_UNSUPPORTED');
    nativeEnabled=enabled;
    if(!enabled) nativeTabs.clear();
    return nativeStatus();
  },
  getStatus:async()=>nativeStatus(),
  getActiveMediaTabIds:async()=>[],
  setWebsiteCustomizationScripts:async()=>{},
  ensureProfile:async profileId=>{
    window.nativeOps.push({op:'ensureProfile',profileId});
    if(profileId.startsWith('private-')) throw new Error('ERR_UNSUPPORTED');
    nativeProfiles.add(profileId);
    return {profileId,dataStoreIdentifier:'uuid-'+profileId};
  },
  removeProfile:async profileId=>{
    window.nativeOps.push({op:'removeProfile',profileId});
    for(const [tabId,tab] of [...nativeTabs.entries()]){
      if(tab.profileId===profileId){
        nativeTabs.delete(tabId);
        emit('onTabClosed',{...tab,reason:'profileRemoved'});
      }
    }
    nativeProfiles.delete(profileId);
  },
  openTab:async options=>{
    window.nativeOps.push({op:'openTab',tabId:options.tabId,profileId:options.profileId,url:options.url,desktopSite:!!options.desktopSite});
    const page={...options,instanceId:'android-inst-'+(++nativeInstance),openerTabId:null,url:options.url||'about:blank',title:'Android Profile Page',loadState:'loaded',progress:1,canGoBack:false,canGoForward:false,secure:false,error:null};
    nativeTabs.set(page.tabId,page);
    emit('onTabCreated',{...page,reason:'api'});
    return page;
  },
  activateTab:async tabId=>{window.nativeOps.push({op:'activateTab',tabId})},
  closeTab:async tabId=>{
    window.nativeOps.push({op:'closeTab',tabId});
    const tab=nativeTabs.get(tabId);
    nativeTabs.delete(tabId);
    if(tab) emit('onTabClosed',{...tab,reason:'api'});
  },
  navigate:async(tabId,url)=>{
    window.nativeOps.push({op:'navigate',tabId,url});
    const existing=nativeTabs.get(tabId);
    const updated={...existing,url,title:'Android Page ('+existing.profileId+')'};
    nativeTabs.set(tabId,updated);
    emit('onTabUpdated',updated);
  },
  reload:async tabId=>{window.nativeOps.push({op:'reload',tabId})},
  goBack:async()=>{},
  goForward:async()=>{},
  setDesktopSite:async(tabId,desktop)=>{window.nativeOps.push({op:'setDesktopSite',tabId,desktop})},
  findInPage:async(tabId,query)=>{
    window.nativeOps.push({op:'findInPage',tabId,query});
    findIndex=1;
    return query?{active:1,total:3}:{active:0,total:0};
  },
  stepFindInPage:async(tabId,direction)=>{
    window.nativeOps.push({op:'stepFindInPage',tabId,direction});
    findIndex=direction==='previous'?(findIndex===1?3:findIndex-1):(findIndex===3?1:findIndex+1);
    return {active:findIndex,total:3};
  },
  clearFindInPage:async tabId=>{
    window.nativeOps.push({op:'clearFindInPage',tabId});
    findIndex=0;
  },
  getSelection:async()=>({text:'',truncated:false}),
};
export const requireOptionalNativeModule=()=>androidNativeModule;
export const requireNativeView=()=>({tabId})=><div data-android-native-tab={tabId}>Android native WebView</div>;
export const useApplicationState=React.useState;
export const runClientEffect=effect=>Effect.runPromise(effect);
`

let browser: Awaited<ReturnType<typeof chromium.launch>>
let bundleText = ''

beforeAll(async () => {
  const built = await build({
    stdin: {
      contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserScreen} from './browser/browser-screen';import {NativeBrowserProvider} from './browser/native-browser';import {BrowserWorkspaceProvider} from './browser/browser-workspace';createRoot(document.getElementById('app')).render(<NativeBrowserProvider enabled><BrowserWorkspaceProvider><BrowserScreen/></BrowserWorkspaceProvider></NativeBrowserProvider>);`,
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
        name: 'android-profile-adapters',
        setup(b) {
          b.onResolve({ filter: /^\.\/browser-download$/ }, () => ({
            path: 'browser-download',
            namespace: 'noop-download',
          }))
          b.onResolve({ filter: /^react-native-gesture-handler$/ }, () => ({
            path: 'gestures',
            namespace: 'noop-download',
          }))
          b.onLoad({ filter: /.*/, namespace: 'noop-download' }, ({ path }) => ({
            contents:
              path === 'gestures'
                ? 'export const GestureDetector=({children})=>children;export const Gesture={Pan:()=>({onStart(){return this},onUpdate(){return this},onEnd(){return this}}),Tap:()=>({onEnd(){return this}})};'
                : 'export const shareBrowserDownload=async()=>{};export const listSavedBrowserDownloads=async()=>[];export const shareSavedBrowserDownload=async()=>{};',
            loader: 'tsx',
          }))
          b.onResolve({ filter: /.*/ }, (args) => {
            const p = args.path
            if (p.endsWith('/ui/layout/content-column')) return
            if (
              p === './use-preview-active' ||
              p === './screenshot-attachment' ||
              p === '../../screens/device-host-form' ||
              p === '@dovo/protocol/browser-viewer' ||
              p === 'expo' ||
              p === 'react-native' ||
              p.startsWith('react-native/') ||
              p === 'react-native-webview' ||
              p === 'react-native-safe-area-context' ||
              p === 'react-native-screens/experimental' ||
              p === 'expo-router' ||
              p === 'expo-clipboard' ||
              p === 'expo-secure-store' ||
              p === 'expo-crypto' ||
              p === '@react-native-async-storage/async-storage' ||
              p === '@dovo/client-runtime' ||
              /\/(?:ui\/|shell\/|workspace\/|runtime\/connection\/(?:provider|context)(?:$|\.)|runtime\/preferences\/app-preferences|runtime\/state\/application-state|tasks\/preview\/use-preview-active)/.test(
                p,
              )
            ) {
              return { path: 'adapters', namespace: 'fixture' }
            }
          })
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: androidScreenAdapters,
            loader: 'tsx',
            resolveDir: mobile,
          }))
          b.onLoad({ filter: /tasks\/detail\/task-detail\.tsx$/ }, () => ({
            loader: 'tsx',
            resolveDir: mobile,
            contents: 'export function TaskDetail(){return null}',
          }))
          b.onLoad({ filter: /tasks\/draft\/use-draft\.ts$/ }, (args) => ({
            contents: readFileSync(args.path, 'utf8').split('export function useDraft(')[0],
            loader: 'ts',
            resolveDir: `${mobile}tasks/draft`,
          }))
        },
      },
    ],
  })
  bundleText = built.outputFiles[0].text
  browser = await chromium.launch({ headless: true })
}, 30000)

afterAll(async () => {
  await browser?.close()
})

describe('Android persistent browser profiles end-to-end UI flow', () => {
  it('creates, switches, searches, toggles desktop mode, and removes separate persistent Android profiles while disabling unsupported local private tabs', async () => {
    const page = await browser.newPage({ viewport: { width: 412, height: 915 } })
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))
    try {
      await page.route('http://android.profiles/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
      )

      await page.goto('http://android.profiles/')
      await page.evaluate(() => {
        localStorage.clear()
        ;(
          window as unknown as { androidMultiProfileSupported: boolean }
        ).androidMultiProfileSupported = true
      })
      await page.addScriptTag({ content: bundleText })

      // Native Android WebView host renders after profile-bound tab opens
      await page.locator('[data-android-native-tab]').waitFor()

      // Navigate over HTTP LAN without upgrade
      const address = page.getByLabel('Search or enter address', { exact: true })
      await address.fill('http://192.168.1.50:3000/app')
      await page.getByRole('button', { name: 'Go', exact: true }).click()
      await page.waitForFunction(() =>
        (window as unknown as { nativeOps: Array<{ op: string; url?: string }> }).nativeOps.some(
          (entry) => entry.op === 'navigate' && entry.url === 'http://192.168.1.50:3000/app',
        ),
      )

      // Verify profile ensured & tab opened BEFORE navigate
      const initialOps = await page.evaluate(
        () =>
          (
            window as unknown as {
              nativeOps: Array<{ op: string; profileId?: string; url?: string }>
            }
          ).nativeOps,
      )
      const ensureDeviceIdx = initialOps.findIndex(
        (entry) => entry.op === 'ensureProfile' && entry.profileId === 'device',
      )
      const openDeviceIdx = initialOps.findIndex(
        (entry) => entry.op === 'openTab' && entry.profileId === 'device',
      )
      const navIdx = initialOps.findIndex(
        (entry) => entry.op === 'navigate' && entry.url === 'http://192.168.1.50:3000/app',
      )
      expect(ensureDeviceIdx).toBeGreaterThanOrEqual(0)
      expect(openDeviceIdx).toBeGreaterThan(ensureDeviceIdx)
      expect(navIdx).toBeGreaterThan(openDeviceIdx)

      // Open Browser options: verify Android multi-profile copy, create profile "work"
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page.getByText(localProfileCopy.engineSummaryAndroid).waitFor()
      await page.getByText(localProfileCopy.privateUnavailableAndroid).waitFor()
      await page.getByLabel('New local profile ID').fill('work')
      await page.getByRole('button', { name: 'Use new local profile', exact: true }).click()

      // Switching profile must close old tab and open new profile-bound WebView before navigation
      await page.waitForFunction(() =>
        (
          window as unknown as {
            nativeOps: Array<{ op: string; profileId?: string; url?: string }>
          }
        ).nativeOps.some(
          (entry) =>
            entry.op === 'openTab' &&
            entry.profileId === 'work' &&
            entry.url === 'http://192.168.1.50:3000/app',
        ),
      )
      const switchOps = await page.evaluate(
        () =>
          (window as unknown as { nativeOps: Array<{ op: string; profileId?: string }> }).nativeOps,
      )
      const ensureWorkIdx = switchOps.findIndex(
        (entry) => entry.op === 'ensureProfile' && entry.profileId === 'work',
      )
      const closeOldIdx = switchOps.findIndex(
        (entry, index) => index > ensureWorkIdx && entry.op === 'closeTab',
      )
      const openWorkIdx = switchOps.findIndex(
        (entry, index) =>
          index > closeOldIdx && entry.op === 'openTab' && entry.profileId === 'work',
      )
      expect(ensureWorkIdx).toBeGreaterThan(navIdx)
      expect(closeOldIdx).toBeGreaterThan(ensureWorkIdx)
      expect(openWorkIdx).toBeGreaterThan(closeOldIdx)

      // Verify persisted tab carries the new profileId
      const savedAfterSwitch = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('dovo.mobile-browser.v1') || '{}'),
      )
      expect(savedAfterSwitch.tabs[0].profileId).toBe('work')

      // Native Android Find in page + Desktop site both work on the profile-bound tab
      await page.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page.getByRole('button', { name: 'Find in page', exact: true }).click()
      const findInput = page.getByTestId('Find in page input')
      await findInput.fill('status')
      await page.getByTestId('Find in page count').getByText('1 / 3').waitFor()
      await page.getByRole('button', { name: 'Next match', exact: true }).click()
      await page.getByTestId('Find in page count').getByText('2 / 3').waitFor()
      await page.getByRole('button', { name: 'Close find in page', exact: true }).click()

      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page.getByRole('button', { name: 'Request desktop site', exact: true }).click()
      await page.waitForFunction(() =>
        (
          window as unknown as { nativeOps: Array<{ op: string; desktop?: boolean }> }
        ).nativeOps.some((entry) => entry.op === 'setDesktopSite' && entry.desktop === true),
      )

      // Tabs sheet: local private tab is disabled on Android; remote private tab remains enabled
      await page.getByRole('button', { name: 'Tabs (1)', exact: true }).click()
      expect(
        await page.getByRole('button', { name: 'New private tab', exact: true }).isDisabled(),
      ).toBe(true)
      await page.getByLabel('Computer for new tab').selectOption('lan')
      expect(
        await page.getByRole('button', { name: 'New private tab', exact: true }).isDisabled(),
      ).toBe(false)
      await page.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()

      // Remove custom profile "work" cleanly without leaking its URL into "device"
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page.getByRole('button', { name: 'Remove profile work', exact: true }).click()
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()
      expect(await page.getByRole('button', { name: 'Delete local profile data' }).count()).toBe(0)
      await page.getByRole('button', { name: 'Remove profile work', exact: true }).click()
      await page.getByRole('button', { name: 'Delete local profile data' }).click()
      await page.waitForFunction(() =>
        (
          window as unknown as { nativeOps: Array<{ op: string; profileId?: string }> }
        ).nativeOps.some((entry) => entry.op === 'removeProfile' && entry.profileId === 'work'),
      )
      await page.getByRole('button', { name: 'Dismiss sheet', exact: true }).click()
      await page.getByText(localProfileCopy.profileRemovedNotice('work')).waitFor()
      const savedAfterRemove = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('dovo.mobile-browser.v1') || '{}'),
      )
      expect(
        [
          ...savedAfterRemove.closed,
          ...savedAfterRemove.bookmarks,
          ...savedAfterRemove.history,
        ].some((item) => item.kind === 'local' && item.profileId === 'work'),
      ).toBe(false)
      expect(savedAfterRemove.tabs).toHaveLength(1)
      expect(savedAfterRemove.tabs[0].profileId).toBe('device')
      expect(savedAfterRemove.tabs[0].url).toBe('')
      expect(errors).toEqual([])
    } finally {
      await page.close()
    }
  }, 30000)

  it('falls back cleanly to shared WebView when Android MULTI_PROFILE is unsupported and protects named profile tabs', async () => {
    const page = await browser.newPage({ viewport: { width: 412, height: 915 } })
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))
    try {
      await page.route('http://android.fallback/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
      )

      // 1. Default device tab falls back to react-native-webview when MULTI_PROFILE is unsupported
      await page.goto('http://android.fallback/')
      await page.evaluate(() => {
        localStorage.clear()
        ;(
          window as unknown as { androidMultiProfileSupported: boolean }
        ).androidMultiProfileSupported = false
      })
      await page.addScriptTag({ content: bundleText })

      const address = page.getByLabel('Search or enter address', { exact: true })
      await address.waitFor()
      await address.fill('http://10.0.0.5:8080/lan')
      await page.getByRole('button', { name: 'Go', exact: true }).click()
      await page.locator('iframe[title="Device page"]').waitFor()
      expect(await page.locator('[data-android-native-tab]').count()).toBe(0)
      expect(await page.locator('iframe').getAttribute('data-url')).toBe('http://10.0.0.5:8080/lan')

      // Desktop site works on Android WebView fallback
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page
        .getByText('Android System WebView on this device does not support MULTI_PROFILE.')
        .waitFor()
      expect(await page.getByLabel('New local profile ID').count()).toBe(0)
      await page.getByRole('button', { name: 'Request desktop site', exact: true }).click()
      expect(await page.locator('iframe').getAttribute('data-user-agent')).toBe(
        DESKTOP_WEBVIEW_USER_AGENT,
      )

      // 2. Saved named profile tab is preserved and refuses to open in the shared device session
      await page.evaluate(() => {
        localStorage.setItem(
          'dovo.mobile-browser.v1',
          JSON.stringify({
            version: 1,
            active: 'saved-work-tab',
            tabs: [
              {
                id: 'saved-work-tab',
                kind: 'local',
                profileId: 'work',
                url: 'https://corp.example/dashboard',
                title: 'Corp Dashboard',
                visitedAt: 1000,
              },
            ],
            bookmarks: [],
            history: [],
            closed: [],
          }),
        )
      })
      await page.reload()
      await page.evaluate(() => {
        ;(
          window as unknown as { androidMultiProfileSupported: boolean }
        ).androidMultiProfileSupported = false
      })
      await page.addScriptTag({ content: bundleText })

      await page.getByText(localProfileCopy.blockedProfileAndroid('work')).waitFor()
      expect(await page.locator('iframe').count()).toBe(0)

      // Attempting to navigate a blocked named-profile tab fails honestly instead of leaking
      await page
        .getByLabel('Search or enter address', { exact: true })
        .fill('https://corp.example/next')
      await page.getByRole('button', { name: 'Go', exact: true }).click()
      await page.getByText(localProfileCopy.blockedNavigateAndroid).waitFor()
      expect(await page.locator('iframe').count()).toBe(0)
      expect(errors).toEqual([])
    } finally {
      await page.close()
    }
  }, 30000)
})
