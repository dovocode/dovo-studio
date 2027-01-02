import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import {
  DESKTOP_WEBVIEW_USER_AGENT,
  MAX_FIND_MATCHES,
  buildFindInPageScript,
  parseBrowserFindMessage,
} from './browser-page-tools'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const mobile = `${root}apps/mobile/src/`

let browser: Awaited<ReturnType<typeof chromium.launch>>
let bundleText = ''

const screenAdapters = `
import React,{createContext,useContext,useSyncExternalStore,useImperativeHandle,useRef,forwardRef} from 'react';
window.calls=[];window.copied=null;window.shareError=null;window.platformOs=window.platformOs||'ios';
export const storage={getItem:async k=>localStorage.getItem(k),setItem:async(k,v)=>{localStorage.setItem(k,v)},removeItem:async k=>localStorage.removeItem(k)};
export default storage;
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY='unlocked', getItemAsync=k=>storage.getItem(k), setItemAsync=(k,v)=>storage.setItem(k,v),deleteItemAsync=k=>storage.removeItem(k);
export const setStringAsync=async text=>{window.copied=text};export const copyText=async text=>{window.copied=text;return 'copied'};export const readClipboardText=async()=>window.copied??'';
let uuid=0;export const randomUUID=()=> '00000000-0000-4000-8000-'+String(++uuid).padStart(12,'0');
const clean=s=>Object.assign({},...([s].flat(Infinity).filter(Boolean)));
const css=s=>{const v=clean(s);if(v.paddingHorizontal){v.paddingLeft=v.paddingRight=v.paddingHorizontal;delete v.paddingHorizontal}if(v.paddingVertical){v.paddingTop=v.paddingBottom=v.paddingVertical;delete v.paddingVertical}return v};
export const View=({children,style,pointerEvents,testID,onLayout})=><div data-testid={testID} style={{display:'flex',flexDirection:'column',pointerEvents,...css(style)}}>{children}</div>;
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
export const Sheet=forwardRef(({title,children,onClose},ref)=>{useImperativeHandle(ref,()=>({dismiss:cb=>{window.calls.push({dismissedSheet:title});onClose();cb?.()}}));return <section role="dialog" aria-label={title}><h2>{title}</h2><button aria-label="Dismiss sheet" onClick={onClose}>Done</button>{children}</section>});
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
const overviews=[{profile:profiles[0],connected:true,snapshot:{browserLivelinessSupported:window.fixtureLiveliness,workspace:{tasks:[]}}}];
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
export const WebView=forwardRef(({source,contentMode,userAgent,onMessage,onLoad,onNavigationStateChange,onScroll,onLoadStart,onLoadProgress},ref)=>{
  const frame=useRef();
  window.scrollPage=y=>onScroll({nativeEvent:{contentOffset:{y},contentSize:{height:2000},layoutMeasurement:{height:600}}});
  window.loadPage=progress=>progress===0?onLoadStart():onLoadProgress({nativeEvent:{progress}});
  useImperativeHandle(ref,()=>({stopLoading:()=>window.calls.push({stop:true}),reload:()=>window.calls.push({reload:true}),goBack:()=>{},goForward:()=>{},injectJavaScript:code=>frame.current.contentWindow.eval(code)}));
  return <iframe title={source.html?'Remote page':'Device page'} ref={frame} data-url={source.uri||''} data-content-mode={contentMode||''} data-user-agent={userAgent||''} onLoad={()=>{
    const w=frame.current.contentWindow;
    w.ReactNativeWebView={postMessage:data=>onMessage({nativeEvent:{data}})};
    if(!source.html){
      onNavigationStateChange?.({url:source.uri,title:'Fixture Page',canGoBack:false,canGoForward:false});
      onLoad?.();
    } else {
      const emit=m=>w.ReactNativeWebView.postMessage(JSON.stringify({channel:'dovo-browser',...m}));
      window.remoteLoad=()=>emit({type:'state',url:'http://localhost:4000/remote',title:'Remote Fixture',back:false,forward:false,loading:true,loadProgress:0.4,agentActiveAt:Date.now(),audible:true,editable:false});
      w.addEventListener('message',e=>{
        if(e.data?.type==='input')window.calls.push({remoteInput:e.data.input.type});
        if(e.data?.type==='connect'){
          emit({type:'connection',online:true});
          emit({type:'state',sessionId:'00000000-0000-4000-8000-000000000001',url:'http://localhost:4000/remote',title:'Remote Fixture',back:false,forward:false,loading:false,editable:false});
        }
      });
      emit({type:'ready'});
    }
  }} srcDoc={source.html?'Remote viewer':'<title>Fixture Page</title><p>Alpha beta ALPHA</p><p>Another alpha match</p><p style="display:none">alpha hidden</p><script>const alpha = 1;</script>'}/>;
});
export const Surface=View;
export const Icon=()=>null;
export const SectionFilterEditor=()=>null;
export const IconButton=({label,disabled,onPress,size=44})=><button type="button" aria-label={label} disabled={disabled} onClick={onPress} style={{width:size,height:size,flexShrink:0,overflow:'hidden',padding:0,fontSize:10}}>{label}</button>;
export const TextInput=({accessibilityLabel,placeholder,value,onChangeText,onSubmitEditing,onFocus,onBlur,style,ref,testID})=><input ref={ref} data-testid={testID} aria-label={accessibilityLabel} placeholder={placeholder} value={value} onChange={e=>onChangeText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')onSubmitEditing?.()}} onFocus={onFocus} onBlur={onBlur} style={css(style)}/>;
export const Keyboard={dismiss:()=>{},addListener:()=>({remove(){}})};
export const KeyboardAvoidingView=View;
export const Platform={get OS(){return window.platformOs||'ios'}};
export const useWindowDimensions=()=>({width:390,height:844});
export const Share={share:async(content,options)=>{window.calls.push({share:{content,options}});if(window.shareError)throw new Error(window.shareError);return {action:'sharedAction'}}};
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
const nativeListeners=new Map(),nativeTabs=new Map(),nativeProfiles=new Set(['device']);let nativeEnabled=false;let nativeInstance=0;
const emit=(name,event)=>{for(const f of nativeListeners.get(name)||[])f(event)};
window.nativeLoad=tabId=>emit('onTabUpdated',{...nativeTabs.get(tabId),loadState:'loading',progress:0.3,scrollEventsSupported:true});
window.nativeScroll=(tabId,y,stale)=>emit('onTabScrolled',{tabId,instanceId:stale?'old':nativeTabs.get(tabId).instanceId,scrollY:y,contentHeight:2000,viewportHeight:600,velocityY:0});
const nativeStatus=()=>({enabled:nativeEnabled,browsingAvailable:true,websiteTabCaptureAvailable:false,websiteTabCaptureUnavailableReason:'No public arbitrary-tab capture API.',systemVersion:'mock',maxTabs:100,profiles:[...nativeProfiles].map(profileId=>({profileId,dataStoreIdentifier:profileId})),tabs:[...nativeTabs.values()]});
const nativeModule={
  addListener:(name,f)=>{const listeners=nativeListeners.get(name)||new Set();nativeListeners.set(name,listeners);listeners.add(f);return {remove:()=>listeners.delete(f)}},
  setEnabled:async enabled=>{nativeEnabled=enabled;if(!enabled)nativeTabs.clear();return nativeStatus()},
  getStatus:async()=>nativeStatus(),
  getActiveMediaTabIds:async()=>[],
  setWebsiteCustomizationScripts:async()=>{},
  ensureProfile:async profileId=>{nativeProfiles.add(profileId);return {profileId,dataStoreIdentifier:profileId}},
  openTab:async options=>{const page={...options,instanceId:'instance-'+(++nativeInstance),openerTabId:null,url:options.url||'about:blank',title:'Native Page',loadState:'loaded',progress:1,canGoBack:false,canGoForward:false,secure:false,error:null};nativeTabs.set(page.tabId,page);emit('onTabCreated',{...page,reason:'api'});return page},
  activateTab:async()=>{},
  closeTab:async tabId=>{const tab=nativeTabs.get(tabId);nativeTabs.delete(tabId);if(tab)emit('onTabClosed',{...tab,reason:'api'})},
  navigate:async(tabId,url)=>{const tab={...nativeTabs.get(tabId),url,title:'Native Page'};nativeTabs.set(tabId,tab);emit('onTabUpdated',tab)},
  reload:async()=>{},goBack:async()=>{},goForward:async()=>{},getSelection:async()=>({text:'',truncated:false}),
  stopLoading:async tabId=>{window.calls.push({stopTab:tabId});emit('onTabUpdated',nativeTabs.get(tabId))},
};
if(window.fixturePageTools){
 nativeModule.showFindNavigator=async tabId=>window.calls.push({findTab:tabId})
 nativeModule.setDesktopSite=async (tabId,desktop)=>window.calls.push({tabId,desktop})
}
export const requireOptionalNativeModule=()=>window.fixtureNative?nativeModule:null;
export const requireNativeView=()=>({tabId})=><div data-native-tab={tabId}>Native view</div>;
export const useApplicationState=React.useState;
export const runClientEffect=effect=>Effect.runPromise(effect);
import {Effect} from 'effect';
`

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
        name: 'mobile-parity-adapters',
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
            contents: screenAdapters,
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

describe('mobile browser parity DOM and screen verification', () => {
  type BrowserFixture = {
    loadPage: (progress: number) => void
    scrollPage: (offset: number) => void
    nativeLoad: (tab: string) => void
    nativeScroll: (tab: string, offset: number, stale?: boolean) => void
    remoteLoad: () => void
    calls: Array<{ stop?: boolean; stopTab?: string; remoteInput?: string }>
  }
  async function openBrowser(options: { fixtureNative?: boolean; fixtureLiveliness?: boolean }) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.route('http://mobile.parity/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
    )
    await page.goto('http://mobile.parity/')
    await page.clock.install()
    await page.evaluate((settings) => {
      Object.assign(window, settings)
    }, options)
    await page.addScriptTag({ content: bundleText })
    return page
  }

  it('folds a scrolling WebView, keeps drafts expanded and stops a load once', async () => {
    const page = await openBrowser({})
    try {
      const field = page.getByLabel('Search or enter address', { exact: true })
      const pill = page.getByRole('button', { name: 'Show browser controls' })
      const scroll = (offset: number) =>
        page.evaluate((y) => (window as unknown as BrowserFixture).scrollPage(y), offset)
      await field.fill('http://100.64.0.2:3000/docs')
      await field.press('Enter')
      await page.locator('iframe').waitFor()
      await page.evaluate(() => {
        const fixture = window as unknown as BrowserFixture
        fixture.loadPage(0)
        fixture.loadPage(0.35)
      })
      await page.getByTestId('Browser load progress').waitFor()
      await scroll(0)
      await scroll(55)
      await pill.waitFor()
      expect(await pill.textContent()).toBe('http://100.64.0.2:3000')
      await pill.click()
      await page.getByRole('button', { name: 'Stop loading' }).click()
      await page.evaluate(() => (window as unknown as BrowserFixture).loadPage(0.9))
      await page.getByRole('button', { name: 'Reload', exact: true }).waitFor()
      await page.getByTestId('Browser load progress').waitFor({ state: 'detached' })
      expect(
        await page.evaluate(() =>
          (window as unknown as BrowserFixture).calls.filter((call) => call.stop),
        ),
      ).toHaveLength(1)
      await field.fill('unsubmitted')
      await scroll(140)
      expect(await field.inputValue()).toBe('unsubmitted')
      await field.blur()
      await scroll(150)
      await scroll(200)
      await pill.waitFor()
      expect(await pill.textContent()).toBe('http://100.64.0.2:3000')
      await scroll(0)
      expect(await field.inputValue()).toBe('unsubmitted')
    } finally {
      await page.close()
    }
  }, 15000)

  it('accepts scroll only from the current native instance and targets Stop at that tab', async () => {
    const page = await openBrowser({ fixtureNative: true })
    try {
      const id = await page.locator('[data-native-tab]').getAttribute('data-native-tab')
      if (!id) throw new Error('Expected a native tab')
      await page.getByLabel('Search or enter address').fill('http://studio.lan/docs')
      await page.getByRole('button', { name: 'Go', exact: true }).click()
      await page.evaluate((id) => (window as unknown as BrowserFixture).nativeLoad(id), id)
      const stop = page.getByRole('button', { name: 'Stop loading' })
      await stop.waitFor()
      await page.evaluate((id) => {
        const fixture = window as unknown as BrowserFixture
        fixture.nativeScroll(id, 0)
        fixture.nativeScroll(id, 120, true)
      }, id)
      expect(await stop.isVisible()).toBe(true)
      await page.evaluate((id) => (window as unknown as BrowserFixture).nativeScroll(id, 40), id)
      await page.getByRole('button', { name: 'Show browser controls' }).click()
      await stop.click()
      await page.getByRole('button', { name: 'Reload', exact: true }).waitFor()
      expect(
        await page.evaluate(() =>
          (window as unknown as BrowserFixture).calls.filter((call) => call.stopTab),
        ),
      ).toEqual([{ stopTab: id }])
    } finally {
      await page.close()
    }
  }, 15000)

  it.each([undefined, true])(
    'gates remote Stop and expires tab activity with support %s',
    async (supported) => {
      const page = await openBrowser({ fixtureLiveliness: supported })
      try {
        await page.getByRole('button', { name: 'Tabs (1)', exact: true }).click()
        await page.getByLabel('Computer for new tab').selectOption('lan')
        await page.getByRole('button', { name: 'New tab', exact: true }).click()
        await page.getByRole('button', { name: 'Reload', exact: true }).waitFor()
        await page.evaluate(() => (window as unknown as BrowserFixture).remoteLoad())
        await page.getByText('Agent browsing', { exact: true }).waitFor()
        await page
          .getByRole('button', { name: supported ? 'Stop loading' : 'Reload', exact: true })
          .click()
        expect(
          await page.evaluate(() =>
            (window as unknown as BrowserFixture).calls.flatMap((call) => call.remoteInput ?? []),
          ),
        ).toEqual([supported ? 'stop' : 'reload'])
        await page.getByRole('button', { name: 'Tabs (2)', exact: true }).click()
        const tabs = page.getByRole('dialog', { name: 'Browser tabs' })
        await tabs.getByTestId('Browser load progress').waitFor()
        await tabs.getByText('Agent browsing').waitFor()
        await page.clock.fastForward(5100)
        await tabs.getByText('Playing audio').waitFor()
        expect(await page.getByText('Agent browsing').count()).toBe(0)
      } finally {
        await page.close()
      }
    },
    15000,
  )

  it('runs find-in-page accurately with CSS.highlights and <mark> fallback, ignores hidden nodes, handles Unicode and metacharacters, and restores DOM on clear', async () => {
    const page = await browser.newPage()
    try {
      await page.setContent(`
        <main>
          <p id="p1">Find [foo].* and FIND again.</p>
          <p id="p2">İstanbul has İ and foo.</p>
          <p style="display:none">hidden foo</p>
          <div hidden>attr hidden foo</div>
          <script>const foo = "ignored";</script>
          <style>.foo { color: red; }</style>
        </main>
      `)
      await page.evaluate(() => {
        ;(window as unknown as { messages: string[]; ReactNativeWebView: unknown }).messages = []
        ;(
          window as unknown as { ReactNativeWebView: { postMessage: (d: string) => void } }
        ).ReactNativeWebView = {
          postMessage: (data: string) => {
            ;(window as unknown as { messages: string[] }).messages.push(data)
          },
        }
      })

      const runCmd = async (
        cmd: Parameters<typeof buildFindInPageScript>[0],
      ): Promise<ReturnType<typeof parseBrowserFindMessage>> => {
        await page.evaluate(buildFindInPageScript(cmd))
        const last = await page.evaluate(() => {
          const list = (window as unknown as { messages: string[] }).messages
          return list[list.length - 1] ?? ''
        })
        return parseBrowserFindMessage(last, cmd.token)
      }

      // CSS.highlights path: regex metacharacters matched literally
      expect(await runCmd({ action: 'find', query: '[foo].*', token: 't1' })).toEqual({
        channel: 'dovo-browser-find',
        token: 't1',
        active: 1,
        total: 1,
        truncated: false,
      })
      expect(await page.evaluate(() => CSS.highlights.has('dovo-find'))).toBe(true)

      // Case-insensitive search ignoring hidden elements + script/style
      expect(await runCmd({ action: 'find', query: 'foo', token: 't2' })).toEqual({
        channel: 'dovo-browser-find',
        token: 't2',
        active: 1,
        total: 2,
        truncated: false,
      })
      expect(await runCmd({ action: 'step', direction: 'next', token: 't3' })).toEqual({
        channel: 'dovo-browser-find',
        token: 't3',
        active: 2,
        total: 2,
        truncated: false,
      })
      // Wrap around forward & backward
      expect(await runCmd({ action: 'step', direction: 'next', token: 't4' })).toEqual({
        channel: 'dovo-browser-find',
        token: 't4',
        active: 1,
        total: 2,
        truncated: false,
      })
      expect(await runCmd({ action: 'step', direction: 'previous', token: 't5' })).toEqual({
        channel: 'dovo-browser-find',
        token: 't5',
        active: 2,
        total: 2,
        truncated: false,
      })

      // Turkish İ (length-changing toLowerCase) must not throw
      expect(await runCmd({ action: 'find', query: 'i̇stanbul', token: 't6' })).toMatchObject({
        active: 1,
        total: 1,
      })

      // Clear removes CSS highlights and style tag
      expect(await runCmd({ action: 'clear', token: 't7' })).toEqual({
        channel: 'dovo-browser-find',
        token: 't7',
        active: 0,
        total: 0,
        truncated: false,
      })
      expect(await page.evaluate(() => CSS.highlights.has('dovo-find'))).toBe(false)
      expect(await page.evaluate(() => document.getElementById('__dovo_find_style__'))).toBeNull()

      // Fallback <mark> path when CSS.highlights is unavailable
      const beforeHtml = await page.locator('main').innerHTML()
      await page.evaluate(() => {
        Object.defineProperty(window, 'Highlight', { value: undefined, configurable: true })
      })
      expect(await runCmd({ action: 'find', query: 'foo', token: 'm1' })).toEqual({
        channel: 'dovo-browser-find',
        token: 'm1',
        active: 1,
        total: 2,
        truncated: false,
      })
      expect(await page.locator('mark[data-dovo-find="active"]').count()).toBe(1)
      expect(await page.locator('mark[data-dovo-find="match"]').count()).toBe(1)
      expect(await runCmd({ action: 'step', direction: 'next', token: 'm2' })).toEqual({
        channel: 'dovo-browser-find',
        token: 'm2',
        active: 2,
        total: 2,
        truncated: false,
      })
      expect(await runCmd({ action: 'clear', token: 'm3' })).toEqual({
        channel: 'dovo-browser-find',
        token: 'm3',
        active: 0,
        total: 0,
        truncated: false,
      })
      expect(await page.locator('mark[data-dovo-find]').count()).toBe(0)
      expect(await page.locator('main').innerHTML()).toBe(beforeHtml)

      // Match cap truncation
      await page.setContent(`<p>${'x '.repeat(MAX_FIND_MATCHES + 25)}</p>`)
      expect(await runCmd({ action: 'find', query: 'x', token: 'cap' })).toEqual({
        channel: 'dovo-browser-find',
        token: 'cap',
        active: 1,
        total: MAX_FIND_MATCHES,
        truncated: true,
      })
    } finally {
      await page.close()
    }
  }, 20000)

  it('exercises WebView share, find in page, reversible desktop site (iOS and Android), native iOS fallback, private tabs, and remote tabs', async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))
    try {
      await page.route('http://mobile.parity/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
      )

      // 1. Local WebView (iOS fallback mode)
      await page.goto('http://mobile.parity/')
      await page.evaluate(() => {
        ;(window as unknown as { platformOs: string; fixtureNative: boolean }).platformOs = 'ios'
        ;(window as unknown as { fixtureNative: boolean }).fixtureNative = false
      })
      await page.addScriptTag({ content: bundleText })

      const address = page.getByLabel('Search or enter address', { exact: true })
      await address.waitFor()
      expect(await address.getAttribute('placeholder')).toBe('Search or enter address')
      expect(await page.getByText('Search or enter address', { exact: true }).count()).toBe(0)
      await address.fill('http://192.168.1.7:3000/dev')
      await page.getByRole('button', { name: 'Go', exact: true }).click()
      await page.locator('iframe').waitFor()
      expect(await page.locator('iframe').getAttribute('data-content-mode')).toBe('recommended')

      // Share page from Browser options: dismisses sheet first and shares exact HTTP URL
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page.getByRole('button', { name: 'Share page', exact: true }).click()
      await page.waitForFunction(() =>
        (window as unknown as { calls: Array<{ share?: unknown }> }).calls.some((c) => c.share),
      )
      const shareCalls = await page.evaluate(
        () => (window as unknown as { calls: Array<Record<string, unknown>> }).calls,
      )
      const dismissIdx = shareCalls.findIndex((c) => c.dismissedSheet === 'Browser options')
      const shareIdx = shareCalls.findIndex((c) => 'share' in c)
      expect(dismissIdx).toBeGreaterThanOrEqual(0)
      expect(shareIdx).toBeGreaterThan(dismissIdx)
      expect(shareCalls[shareIdx]?.share).toEqual({
        content: { url: 'http://192.168.1.7:3000/dev', title: 'Fixture Page' },
        options: { subject: 'Fixture Page' },
      })

      // Share failure safe fallback copies URL to clipboard and shows notice
      await page.evaluate(() => {
        ;(window as unknown as { shareError: string }).shareError = 'Share sheet blocked'
      })
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page.getByRole('button', { name: 'Share page', exact: true }).click()
      await page.getByText('Share sheet unavailable. Page address copied instead.').waitFor()
      expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(
        'http://192.168.1.7:3000/dev',
      )
      await page.evaluate(() => {
        ;(window as unknown as { shareError: string | null }).shareError = null
      })

      // Find in page on WebView: live match count, next/prev wrap, clear on close
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page.getByRole('button', { name: 'Find in page', exact: true }).click()
      const findInput = page.getByTestId('Find in page input')
      await findInput.fill('alpha')
      await page.getByTestId('Find in page count').getByText('1 / 3').waitFor()
      await page.getByRole('button', { name: 'Next match', exact: true }).click()
      await page.getByTestId('Find in page count').getByText('2 / 3').waitFor()
      await page.getByRole('button', { name: 'Next match', exact: true }).click()
      await page.getByTestId('Find in page count').getByText('3 / 3').waitFor()
      await page.getByRole('button', { name: 'Next match', exact: true }).click()
      await page.getByTestId('Find in page count').getByText('1 / 3').waitFor()
      await page.getByRole('button', { name: 'Previous match', exact: true }).click()
      await page.getByTestId('Find in page count').getByText('3 / 3').waitFor()
      await page.getByRole('button', { name: 'Close find in page', exact: true }).click()
      await findInput.waitFor({ state: 'detached' })
      expect(
        await page.locator('iframe').evaluate((frame) => {
          const win = (frame as HTMLIFrameElement).contentWindow as
            | (Window & { CSS?: { highlights?: { has: (name: string) => boolean } } })
            | null
          return win?.CSS?.highlights?.has('dovo-find') ?? false
        }),
      ).toBe(false)

      // Reload keeps the open page when the address bar has text that was never submitted
      const reloads = () =>
        page.evaluate(
          () =>
            (window as unknown as { calls: { reload?: boolean }[] }).calls.filter(
              (call) => call.reload,
            ).length,
        )
      expect(await reloads()).toBe(0)
      await address.fill('foo')
      await address.blur()
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page
        .getByRole('dialog', { name: 'Browser options' })
        .getByRole('button', { name: 'Reload', exact: true })
        .click()
      await expect.poll(reloads).toBe(1)
      expect(await page.locator('iframe').getAttribute('data-url')).toBe(
        'http://192.168.1.7:3000/dev',
      )

      // Reversible Desktop site on iOS WebView (contentMode: desktop <-> recommended)
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page.getByRole('button', { name: 'Request desktop site', exact: true }).click()
      await page.getByText('Switched to desktop site.').waitFor()
      expect(await page.locator('iframe').getAttribute('data-content-mode')).toBe('desktop')
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page.getByText('Desktop site is active for this tab.').waitFor()
      await page.getByRole('button', { name: 'Use mobile site', exact: true }).click()
      await page.getByText('Switched to mobile site.').waitFor()
      expect(await page.locator('iframe').getAttribute('data-content-mode')).toBe('recommended')

      // 2. Android WebView Desktop site (userAgent <-> undefined)
      await page.evaluate(() => {
        ;(window as unknown as { platformOs: string }).platformOs = 'android'
      })
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page.getByRole('button', { name: 'Request desktop site', exact: true }).click()
      expect(await page.locator('iframe').getAttribute('data-user-agent')).toBe(
        DESKTOP_WEBVIEW_USER_AGENT,
      )
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      await page.getByRole('button', { name: 'Use mobile site', exact: true }).click()
      expect(await page.locator('iframe').getAttribute('data-user-agent')).toBe('')

      // 3. Remote tab: Share works, Find in page shows honest disabled fallback
      await page.getByRole('button', { name: 'Tabs (1)', exact: true }).click()
      await page.getByLabel('Computer for new tab').selectOption('lan')
      await page.getByRole('button', { name: 'New tab', exact: true }).click()
      await page.waitForFunction(() => {
        const saved = JSON.parse(localStorage.getItem('dovo.mobile-browser.v1') || '{}')
        return saved.tabs?.some(
          (tab: { url: string }) => tab.url === 'http://localhost:4000/remote',
        )
      })
      await page.getByRole('button', { name: 'Page actions', exact: true }).click()
      expect(
        await page.getByRole('button', { name: 'Find in page', exact: true }).isDisabled(),
      ).toBe(true)
      await page
        .getByText('Find needs an open web page and a connected computer with page search support.')
        .waitFor()
      await page.getByRole('button', { name: 'Share page', exact: true }).click()
      await page.waitForFunction(() =>
        (
          window as unknown as { calls: Array<{ share?: { content?: { message?: string } } }> }
        ).calls.some((c) => c.share?.content?.message === 'http://localhost:4000/remote'),
      )

      // 4. Native iOS WebKit path (including private tab): Share works, Find/Desktop show honest fallback
      await page.reload()
      await page.evaluate(() => {
        localStorage.clear()
        ;(window as unknown as { platformOs: string; fixtureNative: boolean }).platformOs = 'ios'
        ;(window as unknown as { fixtureNative: boolean }).fixtureNative = true
      })
      await page.addScriptTag({ content: bundleText })
      await page.locator('[data-native-tab]').waitFor()
      await page.getByRole('button', { name: 'Tabs (1)', exact: true }).click()
      await page.getByRole('button', { name: 'New private tab', exact: true }).click()
      await page
        .getByLabel('Search or enter address', { exact: true })
        .fill('https://private.example/secret')
      await page.getByRole('button', { name: 'Go', exact: true }).click()
      await page.getByRole('button', { name: 'Browser options', exact: true }).click()
      expect(
        await page.getByRole('button', { name: 'Find in page', exact: true }).isDisabled(),
      ).toBe(true)
      expect(
        await page.getByRole('button', { name: 'Request desktop site', exact: true }).isDisabled(),
      ).toBe(true)
      await page
        .getByText('Find in page is not available in the native iOS WebKit browser yet.')
        .waitFor()
      await page
        .getByText('Desktop site is not available in the native iOS WebKit browser yet.')
        .waitFor()
      await page.getByRole('button', { name: 'Share page', exact: true }).click()
      await page.waitForFunction(() =>
        (
          window as unknown as { calls: Array<{ share?: { content?: { url?: string } } }> }
        ).calls.some((c) => c.share?.content?.url === 'https://private.example/secret'),
      )
      // Private tab must remain excluded from persisted storage
      const persisted = await page.evaluate(
        () => localStorage.getItem('dovo.mobile-browser.v1') || '',
      )
      expect(persisted).not.toContain('private.example')
      await page.reload()
      await page.evaluate(() => {
        localStorage.clear()
        Object.assign(window, { platformOs: 'ios', fixtureNative: true, fixturePageTools: true })
      })
      await page.addScriptTag({ content: bundleText })
      await page.locator('[data-native-tab]').waitFor()
      await page.getByLabel('Search or enter address', { exact: true }).fill('http://lan.test/docs')
      await page.getByRole('button', { name: 'Go', exact: true }).click()
      for (const action of ['Find in page', 'Request desktop site', 'Use mobile site']) {
        await page.getByRole('button', { name: 'Browser options', exact: true }).click()
        await page.getByRole('button', { name: action, exact: true }).click()
      }
      const actions = await page.evaluate(
        () => (window as unknown as { calls: { findTab?: string; desktop?: boolean }[] }).calls,
      )
      expect(actions.some((item) => item.findTab)).toBe(true)
      expect(actions.flatMap((item) => (item.desktop === undefined ? [] : [item.desktop]))).toEqual(
        [true, false],
      )
      expect(errors).toEqual([])
    } finally {
      await page.close()
    }
  }, 30000)
})
