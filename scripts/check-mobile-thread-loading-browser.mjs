import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const mobile = `${root}/apps/mobile`
const detail = `${mobile}/src/tasks/detail/task-detail.tsx`

// Runs the real thread screen, draft storage and composer field. The composer around the field and
// the message list are stand-ins, because this check follows who mounts and unmounts them.
const mocks = {
  'react-native': `
    const Box=({children,testID})=><div data-testid={testID}>{children}</div>;
    export const View=Box,ScrollView=Box,ActivityIndicator=()=><i role="progressbar"/>;
    export const Platform={OS:'ios',select:value=>value.ios};
    export const Keyboard={dismiss(){}},Alert={alert(){}},AccessibilityInfo={announceForAccessibility(){}};
    export const BackHandler={addEventListener:()=>({remove(){}})};
    export const AppState={currentState:'active',addEventListener:()=>({remove(){}})};
    export const useWindowDimensions=()=>({width:390,height:844,fontScale:1});
    export const StyleSheet={create:value=>value,hairlineWidth:1};`,
  'react-native-reanimated': `
    const transition={duration:()=>transition,easing:()=>transition,reduceMotion:()=>transition};
    export const Easing={bezier:()=>undefined},LinearTransition=transition,ReduceMotion={System:'system'};
    export default {View:({children})=><div>{children}</div>};`,
  'react-native-svg': `export default function Svg({children,width,height,viewBox,fill}){return <svg width={width} height={height} viewBox={viewBox} fill={fill}>{children}</svg>};export const Defs=props=><defs {...props}/>;export const LinearGradient=props=><linearGradient {...props}/>;export const Path=props=><path {...props}/>;export const Rect=props=><rect {...props}/>;export const Stop=props=><stop {...props}/>;`,
  '@react-native-async-storage/async-storage': `export default {getItem:async key=>localStorage.getItem(key),setItem:async(key,value)=>localStorage.setItem(key,value),removeItem:async key=>localStorage.removeItem(key)};`,
  'expo-crypto': `export const randomUUID=()=>crypto.randomUUID();`,
  'expo-router': `export const router={push(){}};`,
  'runtime/connection/provider': `
    import {createContext,useContext} from 'react';
    export const Runtime=createContext(null);
    export const useRuntime=()=>useContext(Runtime);
    export const useRuntimeSelector=select=>select(useRuntime());
    export const sameRuntimeFields=(a,b)=>Object.keys(b).every(key=>Object.is(a[key],b[key]));
    export const RuntimeScope=({children})=>children;`,
  'runtime/connection/selector': `
    import {useRef} from 'react';import {useRuntime} from 'runtime/connection/provider';
    export const useSelectedRuntime=(_provider,select)=>select(useRuntime());
    export const useRuntimeLiveRef=()=>{const ref=useRef();ref.current=useRuntime();return ref};`,
  'runtime/state/application-state': `export {useState as useApplicationState} from 'react';`,
  'runtime/state/app-active': `export const useAppActive=()=>true;`,
  'runtime/state/detail-drafts': `export const createDetailDrafts=()=>({read:()=>undefined});export const computerDraftKey=()=>'draft';export const useDetailDraft=(_store,_key,initial)=>({draft:initial(),setField(){},persistence:{}});`,
  'runtime/preferences/app-preferences': `export const useCarMode=()=>false;`,
  'shell/navigation': `import {createContext} from 'react';const value={focused:true,navigate(){}};export const NavigationContext=createContext(value);export const useNavigation=()=>value;`,
  'shell/task-panes': `export const useTaskPanes=()=>({detailWidth:0});`,
  'ui/theme': `export const useTheme=()=>({colors:{},styles:{chatText:{}},reduceMotion:true});`,
  'ui/content/text': `export const Text=({children,accessibilityRole})=><p role={accessibilityRole}>{children}</p>;`,
  'ui/controls/action': `export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;`,
  'ui/controls/use-action': `import {useState} from 'react';export const useAction=()=>{const [error,setError]=useState('');return {busy:false,error,act:work=>void Promise.resolve().then(work).catch(cause=>setError(cause.message))}};`,
  'ui/controls/field': `
    import {useRef,useImperativeHandle,useEffect} from 'react';
    export function Field({value,defaultValue,inputRef,onChangeText,onSelectionChange,editable,label}){
      const input=useRef();
      useEffect(()=>{window.mounts++;return()=>{window.unmounts++}},[]);
      useImperativeHandle(inputRef,()=>({focus:()=>input.current.focus(),clear:()=>{input.current.value=''},setNativeProps:props=>{if(props.text!==input.current.value)input.current.value=props.text}}),[]);
      return <textarea ref={input} aria-label={label} value={value} defaultValue={defaultValue} disabled={!editable} onChange={event=>onChangeText(event.target.value)} onSelect={event=>onSelectionChange({nativeEvent:{selection:{start:event.target.selectionStart,end:event.target.selectionEnd}}})}/>;
    }`,
  'ui/layout/screen-header': `import {createContext} from 'react';export const InlineScreenHeaderContext=createContext(null);export const HeaderBackButton=({label='Back',onPress})=><button onClick={onPress}>{label}</button>;export const ScreenHeader=({buttons,titleContent,titleMenuDisabled})=><header data-menu-disabled={String(!!titleMenuDisabled)}>{titleContent}{buttons.map(button=><button key={button.label} disabled={button.disabled}>{button.label}</button>)}</header>;`,
  'ui/layout/chrome-insets': `import {createContext,useContext} from 'react';export const ChromeInsetsContext=createContext({top:96,bottom:34});export const useChromeInsets=()=>useContext(ChromeInsetsContext);`,
  'tasks/detail/use-task-viewed': `export const useTaskViewed=(_task,visible)=>{window.viewed=visible;return {}};`,
  'tasks/detail/use-task-lifecycle': `export const useTaskLifecycle=()=>({enabled:true,readStateEnabled:true,actions:[]});export const chooseSnoozeDuration=()=>{};`,
  'tasks/conversation/state/provider': `
    import {createContext,useContext} from 'react';
    const Loaded=createContext(true);export const useLoaded=()=>useContext(Loaded);
    export const ConversationProvider=({historyLoaded,children})=><Loaded.Provider value={historyLoaded}>{children}</Loaded.Provider>;`,
  'tasks/conversation/view': `import {useRuntime} from 'runtime/connection/provider';export const Conversation=()=><ol>{useRuntime().snapshot.workspace.tasks[0].messages.map(message=><li key={message.id}>{message.text}</li>)}</ol>;`,
  'tasks/composer/composer': `
    import {useCallback,useState} from 'react';
    import {ComposerField} from '${mobile}/src/tasks/composer/composer-field.tsx';
    import {useDraft} from '${mobile}/src/tasks/draft/use-draft.ts';
    import {useLoaded} from 'tasks/conversation/state/provider';
    export function Composer({renderAbove}){
      const draft=useDraft('thread','');
      const [caret,setCaret]=useState(0);
      const type=useCallback(text=>draft.update(text,'keyboard'),[draft.update]);
      const select=useCallback(value=>setCaret(value.end),[]);
      return <div>{renderAbove(null,null,120)}<div data-caret={caret}>
        <ComposerField key={draft.key} value={draft.text} revision={String(draft.revision)} onChangeText={type} onSelectionChange={select} editable={draft.ready} showOptions trailingControlCount={1} placeholder="Message"/>
        <button disabled={!useLoaded()||!draft.text}>Send</button>
      </div></div>;
    }`,
}
const source = await readFile(detail, 'utf8')
/** Everything else on the thread screen renders nothing. */
function emptyModule(path) {
  const names = [...source.matchAll(/import (?:type )?\{([^}]*)\} from '([^']+)'/g)]
    .filter((match) => match[2] === path)
    .flatMap((match) => match[1].split(','))
    .map((name) => name.trim())
    .filter((name) => name && !name.startsWith('type '))
    .map((name) => name.split(' as ')[0])
  return [...new Set(names)]
    .map((name) => `export const ${name}=${/^use[A-Z]/.test(name) ? '()=>undefined' : '()=>null'};`)
    .join('')
}
const kept = [
  'thread-header-harness',
  'content-column',
  'task-row-status',
  'runtime/state/native-effect',
]
const built = await build({
  stdin: {
    resolveDir: mobile,
    loader: 'tsx',
    contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';
import {Runtime} from 'runtime/connection/provider';
import {TaskDetail} from '${detail}';
window.mounts=0;window.unmounts=0;
const summary={id:'thread',title:'Fix the build',repositoryId:'repo',agentId:'agent',status:'review',createdAt:'2026-01-01T00:00:00.000Z',messages:[],files:[],draft:'',example:false,forkedFrom:{id:'source',title:'Source'}};
const history={...summary,messages:[{id:'m1',role:'user',text:'Why does it fail?'},{id:'m2',role:'assistant',text:'A type error.'}]};
const connection={address:'http://192.168.1.20:51464',token:'token'};
const profile={id:'mac',name:'Mac',connection};
const cache={closed:false,read:()=>window.failCache?Promise.reject(new Error('Storage unavailable')):Promise.resolve(null)};
const noop=()=>{};
function App(){
  const [loaded,setLoaded]=useState(false);const [connected,setConnected]=useState(true);
  window.deliver=()=>setLoaded(true);window.setConnected=setConnected;
  const task=loaded?history:summary;
  const snapshot={runtimeId:'mac-runtime',runtimeHost:'Mac',detailTaskIds:loaded?['thread']:[],runs:[],questions:[],approvals:[],workspace:{tasks:[task],agents:[],repositories:[{id:'repo',name:'Repo',path:'/repo',branch:'main'}]}};
  const runtime={activeId:'mac',profile,profiles:[profile],overviews:[{profile,connected,snapshot}],connection,connected,snapshot,readCache:cache,refresh:async()=>{window.refreshes=(window.refreshes??0)+1},callEffect:noop,legacyDraftRuntimeId:null};
  return <Runtime.Provider value={runtime}><TaskDetail task={task} onBack={noop} onOpenForkSource={noop}/></Runtime.Provider>;
}
createRoot(document.getElementById('app')).render(<App/>);`,
  },
  bundle: true,
  write: false,
  jsx: 'automatic',
  format: 'iife',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
  alias: {
    react: `${mobile}/node_modules/react`,
    '@dovo/protocol': `${root}/packages/protocol/src/index.ts`,
    '@dovo/client-runtime': `${root}/packages/client-runtime/src/index.ts`,
  },
  nodePaths: [`${mobile}/node_modules`, `${root}/node_modules`],
  plugins: [
    {
      name: 'thread-screen',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path, importer }) => {
          if (Object.hasOwn(mocks, path)) return { path, namespace: 'mock' }
          if (!path.startsWith('.')) return
          const target = fileURLToPath(new URL(path, `file://${importer}`))
          const local = target.replace(`${mobile}/src/`, '')
          if (Object.hasOwn(mocks, local)) return { path: local, namespace: 'mock' }
          if (importer === detail && !kept.some((name) => target.endsWith(name)))
            return { path, namespace: 'empty' }
        })
        builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: mobile,
        }))
        builder.onLoad({ filter: /.*/, namespace: 'empty' }, ({ path }) => ({
          contents: emptyModule(path),
          loader: 'tsx',
        }))
      },
    },
  ],
})

const browser = await chromium.launch()
try {
  const open = async (setup) => {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('http://thread.test/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
    )
    await page.goto('http://thread.test')
    if (setup) await page.evaluate(setup)
    await page.addScriptTag({ content: built.outputFiles[0].text })
    return { page, errors, input: page.getByRole('textbox', { name: 'Message' }) }
  }

  const { page, errors, input } = await open()
  await page.getByText('Loading conversation…').first().waitFor()
  await input.click()
  await input.pressSequentially('Try the older compiler')
  await input.evaluate((node) => node.setSelectionRange(4, 7))
  await input.evaluate((node) => (window.composer = node))
  assert.equal(await page.getByRole('button', { name: 'Send' }).isDisabled(), true)
  assert.equal(await page.getByRole('button', { name: 'Terminal' }).isDisabled(), true)
  assert.equal(
    await page.getByRole('button', { name: 'Forked from Source' }).isDisabled(),
    false,
    'The source of a fork stays reachable while the thread loads',
  )
  assert.equal(await page.evaluate(() => window.viewed), false, 'Unseen messages stay unread')

  await page.evaluate(() => window.deliver())
  await page.getByText('A type error.').waitFor()
  assert.equal(await page.getByText('Loading conversation…').count(), 0)
  assert.deepEqual(
    await input.evaluate((node) => ({
      same: node === window.composer,
      focused: node === document.activeElement,
      text: node.value,
      selection: [node.selectionStart, node.selectionEnd],
      mounts: window.mounts,
      unmounts: window.unmounts,
    })),
    {
      same: true,
      focused: true,
      text: 'Try the older compiler',
      selection: [4, 7],
      mounts: 1,
      unmounts: 0,
    },
    'One composer keeps its draft, selection and focus when the history arrives',
  )
  assert.equal(await page.getByRole('button', { name: 'Send' }).isDisabled(), false)
  assert.equal(await page.getByRole('button', { name: 'Terminal' }).isDisabled(), false)
  assert.equal(await page.evaluate(() => window.viewed), true)
  assert.deepEqual(errors, [])

  const failed = await open(() => {
    window.failCache = true
  })
  await failed.page.evaluate(() => window.setConnected(false))
  await failed.page.getByRole('alert').getByText('Storage unavailable').waitFor()
  await failed.input.fill('Kept offline')
  await failed.page.getByRole('button', { name: 'Reconnect' }).click()
  await failed.page.waitForFunction(() => window.refreshes === 1)
  await failed.page.evaluate(() => {
    window.setConnected(true)
    window.deliver()
  })
  await failed.page.getByText('A type error.').waitFor()
  assert.equal(await failed.input.inputValue(), 'Kept offline')
  assert.equal(await failed.page.evaluate(() => window.mounts), 1)
  assert.deepEqual(failed.errors, [])
  console.log(
    'Mobile thread loading: one composer keeps its draft, selection and focus while history loads, fails and recovers.',
  )
} finally {
  await browser.close()
}
