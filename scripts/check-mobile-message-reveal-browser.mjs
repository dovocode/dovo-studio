import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const view = root + 'apps/mobile/src/tasks/conversation/view.tsx'
const imports = [
  ...(await readFile(view, 'utf8')).matchAll(/import\s*{([^}]+)}\s*from\s*'([^']+)'/gs),
]
const special = {
  './state/provider': `export const useConversationSelector=select=>select(window.conversation);export const usePendingConversationMessage=()=>null;export const useConversationPresentation=()=>null;`,
  '../../runtime/preferences/app-preferences': `export const useCarMode=()=>false;export const useMobilePreferences=()=>({});export const formatTime=()=>'';`,
  '../../runtime/state/application-state': `export {useState as useApplicationState} from 'react';`,
  '../../ui/theme': `export const useTheme=()=>({colors:{},styles:{},reduceMotion:true});`,
  '../../runtime/connection/provider': `export const useRuntime=()=>window.runtime;export const useRuntimeSelector=select=>select(window.runtime);export const sameRuntimeFields=()=>true;`,
  '../../ui/controls/pill': `export const Pill=({label,onPress,testID})=><button data-testid={testID} onClick={onPress}>{label}</button>;`,
  '../../ui/content/text': `export const Text=({children,accessibilityRole})=><span role={accessibilityRole}>{children}</span>;`,
  '../../notifications/viewport-view': `import {createContext} from 'react';export const NotificationViewportContext=createContext(null);`,
}
const stubs = imports
  .filter(
    ([, , path]) =>
      path.startsWith('.') &&
      ![
        './message-reveal',
        './state/scroll',
        '../../notifications/viewport',
        '../../ui/layout/chrome-insets',
        '../../ui/layout/clear-scroll-edge',
        '../../ui/layout/scroll',
      ].includes(path),
  )
  .map(([, names, path]) => ({
    path,
    importer: view,
    contents:
      special[path] ??
      names
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name && !name.startsWith('type '))
        .map((name) => `export const ${name.split(/\s+as\s+/)[0].trim()}=()=>null;`)
        .join('\n'),
  }))
stubs.push({
  path: '../../../runtime/connection/provider',
  importer: root + 'apps/mobile/src/tasks/conversation/state/use-conversation-history.ts',
  contents: `export const useRuntime=()=>window.runtime;export const useRuntimeSelector=select=>select(window.runtime);export const sameRuntimeFields=()=>true;`,
})
stubs.push({
  path: '@assistant-ui/react-native',
  contents: `import {useMemo} from 'react';const Box=({children})=><div>{children}</div>;export const ThreadPrimitive={Root:Box,Unstable_MessageById:({messageId})=><div>{messageId}</div>};export const MessagePrimitive={};export const useAuiState=()=>null;export const unstable_useThreadMessageIds=()=>useMemo(()=>window.conversation.task.messages.map(message=>message.id),[window.conversation.task.messages]);`,
})
stubs.push({
  path: 'react-native',
  contents: `
import {useImperativeHandle,useRef,useLayoutEffect} from 'react';export const AppState={currentState:'active',addEventListener:()=>({remove(){}})};
export function View({children,ref,onLayout,style}){useImperativeHandle(ref,()=>({measureInWindow:callback=>callback(0,0,390,700)}),[]);useLayoutEffect(()=>{onLayout?.({nativeEvent:{layout:{height:700}}})},[]);return <div data-height={style?.height}>{children}</div>}
export const ScrollView=View;export const Pressable=({children,onPress})=><button onClick={onPress}>{children}</button>;export const ActivityIndicator=()=>null;
export function FlatList({data,renderItem,ref,ListFooterComponent,ListHeaderComponent,onLayout,onScroll,onScrollBeginDrag,onMomentumScrollBegin,onScrollEndDrag,onMomentumScrollEnd,onViewableItemsChanged,maintainVisibleContentPosition,contentContainerStyle,contentInsetAdjustmentBehavior,automaticallyAdjustsScrollIndicatorInsets,scrollIndicatorInsets}){window.listInsets={content:Object.assign({},...contentContainerStyle.filter(Boolean)).paddingBottom,adjustment:contentInsetAdjustmentBehavior,automaticIndicators:automaticallyAdjustsScrollIndicatorInsets,indicators:scrollIndicatorInsets};window.listAnchor=maintainVisibleContentPosition;window.scrollUp=(y=500)=>{onViewableItemsChanged?.({viewableItems:data.map(item=>({item,isViewable:true}))});onScrollBeginDrag?.();onScroll?.({nativeEvent:{contentOffset:{y}}});onScrollEndDrag?.({nativeEvent:{contentOffset:{y},velocity:{y:0}}})};window.flickUp=(y=220,target=900)=>{onScrollBeginDrag?.();onScroll?.({nativeEvent:{contentOffset:{y}}});onScrollEndDrag?.({nativeEvent:{contentOffset:{y},velocity:{y:2.4},targetContentOffset:{y:target}}});onMomentumScrollBegin?.()};window.settleFlick=(y=900)=>{onMomentumScrollEnd?.({nativeEvent:{contentOffset:{y}}})};window.flickDownToBottom=(start=240,target=0)=>{onScrollBeginDrag?.();onScroll?.({nativeEvent:{contentOffset:{y:start}}});onScrollEndDrag?.({nativeEvent:{contentOffset:{y:start},velocity:{y:-1.8},targetContentOffset:{y:target}}})};window.nativeDrift=y=>onScroll?.({nativeEvent:{contentOffset:{y}}});useImperativeHandle(ref,()=>({scrollToIndex:({index})=>window.scrolled.push(data[index]),scrollToOffset:({offset})=>window.offsets.push(offset)}),[data]);useLayoutEffect(()=>{onLayout?.({nativeEvent:{layout:{height:700}}})},[]);return <div>{ListHeaderComponent}{data.map(item=><div key={item}>{renderItem({item})}</div>)}{ListFooterComponent}</div>}
`,
})
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';import {Conversation} from './apps/mobile/src/tasks/conversation/view';import {useConversationHistory} from './apps/mobile/src/tasks/conversation/state/use-conversation-history';import {requestMessageReveal} from './apps/mobile/src/tasks/conversation/message-reveal';import {ChromeInsetsContext} from './apps/mobile/src/ui/layout/chrome-insets';
window.scrolled=[];window.offsets=[];window.pages=[];window.freezeEvents=[];
const connections={a:{address:'http://a.lan',token:'first'},b:{address:'http://b.lan',token:'second'}};
const initialLive={id:'child',status:'review',messages:[{id:'m6',role:'assistant',text:'new'}],turns:[],historyBefore:'m6',historyRevision:1};
function App(){const[live,setLive]=useState(initialLive),[owner,setOwner]=useState('a'),[connected,setConnected]=useState(true),[failure,setFailure]=useState(false),[open,setOpen]=useState(true),[chrome,setChrome]=useState({top:0,bottom:0}),[bookmarks,setBookmarks]=useState();window.setLive=setLive;window.setChrome=setChrome;window.setBookmarks=setBookmarks;window.setOwner=setOwner;window.setConnected=setConnected;window.setFailure=setFailure;window.setOpen=setOpen;window.seek=(id,host=owner)=>requestMessageReveal(connections[host],'child',id);window.runtime={profile:{connection:connections[owner]},connection:connections[owner],connected,activeId:owner,snapshot:{workspace:{repositories:[]}},readCache:null,read:async(_,{before})=>{window.pages.push(owner+':'+before);if(failure)throw new Error('Page unavailable');const end=Number(before.slice(1));const start=Math.max(0,end-2);return {messages:Array.from({length:end-start},(_,i)=>({id:'m'+(start+i),role:'assistant',text:'old'})),turns:[],before:start?'m'+start:undefined,historyRevision:1}}};const history=useConversationHistory(live,true);window.conversation={history:bookmarks?{...history,bookmarks}:history,task:history.task,legacyEvents:[],visible:true,followRequest:0,recentReady:true,onRecentLayout:()=>{},setScrollFrozen:frozen=>window.freezeEvents.push(frozen)};return open?<ChromeInsetsContext.Provider value={chrome}><Conversation bottomInset={132}/></ChromeInsetsContext.Provider>:null}createRoot(document.getElementById('app')).render(<App/>);`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: root + 'apps/mobile/node_modules/react',
      'react-dom': root + 'packages/studio-ui/node_modules/react-dom',
    },
  },
  stubs,
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(5000)
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(() => window.seek)
  // An inverted list flips its insets: the floating header covers its content bottom, the composer its top.
  const listInsets = () => page.evaluate(() => window.listInsets)
  assert.deepEqual(await listInsets(), {
    content: 12,
    adjustment: 'never',
    automaticIndicators: false,
    indicators: { top: 132, bottom: 0, right: 1 },
  })
  await page.evaluate(() => window.setChrome({ top: 97, bottom: 34 }))
  await page.waitForFunction(() => window.listInsets.content === 109)
  assert.deepEqual((await listInsets()).indicators, { top: 132, bottom: 97, right: 1 })
  await page.evaluate(() => window.setBookmarks(['m6']))
  await page.waitForFunction(() => window.listInsets.content === 12)
  assert.equal(
    await page.locator('[data-height="97"]').count(),
    1,
    'Pinned bookmarks start below the floating header, which leaves the list clear of it',
  )
  await page.evaluate(() => {
    window.setBookmarks(undefined)
    window.setChrome({ top: 0, bottom: 0 })
  })
  await page.waitForFunction(() => window.listInsets.content === 12)
  // Following starts at the bottom without MVCP anchoring on index 0 so new messages/header growth never push up.
  assert.equal(await page.evaluate(() => window.listAnchor), undefined)
  // Keep MVCP off and freeze live stream commits during an active flick/momentum coast so
  // Fabric never stops iOS deceleration, then arm MVCP before unfreezing buffered tokens.
  await page.evaluate(() => {
    window.freezeEvents = []
    window.flickUp(220, 900)
  })
  await page.getByTestId('Latest message').waitFor()
  assert.equal(await page.evaluate(() => window.listAnchor), undefined)
  assert.equal(await page.evaluate(() => window.freezeEvents.at(-1)), true)
  await page.evaluate(() => window.settleFlick(900))
  assert.deepEqual(await page.evaluate(() => window.listAnchor), { minIndexForVisible: 1 })
  assert.equal(
    await page.evaluate(() => window.freezeEvents.at(-1)),
    true,
    'Buffered stream commits stay frozen on the commit that arms MVCP',
  )
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(
    await page.evaluate(() => window.freezeEvents.at(-1)),
    false,
    'Buffered stream commits unfreeze after MVCP has mounted',
  )
  // A pending message sitting ahead of an actively streaming turn skips both live cells.
  await page.evaluate(() =>
    window.setLive((current) => ({
      ...current,
      status: 'running',
      messages: [
        { id: 'm6', role: 'assistant', text: 'streaming' },
        { id: 'm7', role: 'user', text: 'pending' },
      ],
      turns: [{ id: 't1', assistantId: 'm6', status: 'running' }],
    })),
  )
  await page.waitForFunction(() => window.listAnchor?.minIndexForVisible === 2)
  await page.evaluate(() =>
    window.setLive((current) => ({
      ...current,
      status: 'review',
      messages: [{ id: 'm6', role: 'assistant', text: 'new' }],
      turns: [],
    })),
  )
  await page.waitForFunction(() => window.listAnchor?.minIndexForVisible === 1)
  // Flicking back down to the bottom restores auto-scroll even if the 150ms fallback fires before coast ends.
  await page.evaluate(() => window.flickDownToBottom(240, 0))
  await page.waitForFunction(() => window.listAnchor?.minIndexForVisible === 1)
  await page.evaluate(() => {
    window.offsets = []
    window.nativeDrift(20)
    window.settleFlick(0)
  })
  assert.equal(await page.getByTestId('Latest message').count(), 0)
  assert.equal(await page.evaluate(() => window.listAnchor), undefined)
  // Pressing Latest message after scrolling up restores anchored auto-scroll through immediate native drift.
  await page.evaluate(() => window.scrollUp(520))
  await page.getByTestId('Latest message').waitFor()
  assert.deepEqual(await page.evaluate(() => window.listAnchor), { minIndexForVisible: 1 })
  await page.evaluate(() => {
    window.offsets = []
  })
  await page.getByTestId('Latest message').click()
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(await page.getByTestId('Latest message').count(), 0)
  assert.equal(await page.evaluate(() => window.listAnchor), undefined)
  assert.equal(await page.evaluate(() => window.freezeEvents.at(-1)), false)
  assert.deepEqual(await page.evaluate(() => window.offsets), [0])
  await page.evaluate(() => {
    window.offsets = []
    window.nativeDrift(280)
  })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.deepEqual(
    await page.evaluate(() => window.offsets),
    [0],
    'Pressing Latest message keeps auto-scroll pinned through immediate post-jump native drift',
  )
  // Reopening a thread after scrolling up starts back at the bottom rather than restoring a stale mid-thread anchor.
  await page.evaluate(() => window.scrollUp(520))
  await page.getByTestId('Latest message').waitFor()
  assert.deepEqual(await page.evaluate(() => window.listAnchor), { minIndexForVisible: 1 })
  await page.evaluate(() => {
    window.scrolled = []
    window.offsets = []
    window.setOpen(false)
  })
  await page.evaluate(() => window.setOpen(true))
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(await page.getByTestId('Latest message').count(), 0)
  assert.deepEqual(await page.evaluate(() => window.scrolled), [])
  assert.equal(await page.evaluate(() => window.listAnchor), undefined)
  assert.equal(await page.evaluate(() => window.offsets.at(-1)), 0)
  // Non-interactive native drift during reopen snaps back to offset 0.
  await page.evaluate(() => {
    window.offsets = []
    window.nativeDrift(320)
  })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.deepEqual(await page.evaluate(() => window.offsets), [0])
  await page.evaluate(() => window.seek('m0'))
  await page.waitForFunction(() => window.scrolled.includes('m0'))
  assert.deepEqual(await page.evaluate(() => window.pages), ['a:m6', 'a:m4', 'a:m2'])
  // Reopening normally after a search reveal starts back at the bottom.
  await page.evaluate(() => {
    window.scrolled = []
    window.offsets = []
    window.setOpen(false)
  })
  await page.evaluate(() => window.setOpen(true))
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(await page.getByTestId('Latest message').count(), 0)
  assert.deepEqual(await page.evaluate(() => window.scrolled), [])
  assert.equal(await page.evaluate(() => window.offsets.at(-1)), 0)
  await page.evaluate(() => {
    window.scrolled = []
    window.seek('m3', 'b')
  })
  await page.waitForTimeout(50)
  assert.deepEqual(
    await page.evaluate(() => window.scrolled),
    [],
    'A target from another computer must not move this thread',
  )
  await page.evaluate(() => window.setOwner('b'))
  await page.waitForFunction(() => window.scrolled.includes('m3'))
  await page.evaluate(() => {
    window.setOwner('a')
    window.setFailure(true)
    window.scrolled = []
  })
  await page.evaluate(() => window.seek('m0'))
  await page.getByRole('alert').filter({ hasText: 'Page unavailable' }).waitFor()
  assert.equal(await page.evaluate(() => window.scrolled.includes('m0')), false)
  await page.evaluate(() => {
    window.setFailure(false)
  })
  await page.evaluate(() => window.seek('m0'))
  await page.waitForFunction(() => window.scrolled.includes('m0'))
  await page.evaluate(() => window.seek('missing'))
  await page
    .getByRole('alert')
    .filter({ hasText: 'This message is no longer available.' })
    .waitFor()
  await page.evaluate(() => {
    window.setConnected(false)
    window.seek('offline-message')
  })
  await page.getByRole('alert').filter({ hasText: 'Reconnect this computer' }).waitFor()
  assert.deepEqual(errors, [])
  await page.close()
} finally {
  await browser.close()
}
console.log(
  'Mobile conversation seeks exact messages across older pages, waits for the owning computer, and reports missing/offline targets. React Native primitives and transport are mocked.',
)
