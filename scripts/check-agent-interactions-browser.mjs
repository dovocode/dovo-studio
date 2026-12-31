import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite-plus'
import tailwindcss from '@tailwindcss/vite'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const react = createRequire(`${root}/packages/studio-ui/package.json`)
const browser = await chromium.launch({ headless: true })
const cssServer = await createServer({
  configFile: false,
  root,
  plugins: [tailwindcss()],
  server: { middlewareMode: true },
  logLevel: 'error',
})
let css
try {
  css = (await cssServer.transformRequest('/packages/studio-ui/src/styles.css?direct')).code
} finally {
  await cssServer.close()
}
const native = `
const css=style=>Object.assign({},...(Array.isArray(style)?style:[style]).flat().filter(Boolean));
export const View=({children,style,accessibilityLabel,ref,role,accessible,'aria-label':ariaLabel})=><div ref={ref} role={role} tabIndex={accessible?-1:undefined} style={css(style)} aria-label={ariaLabel??accessibilityLabel}>{children}</div>;
export const ScrollView=({children,style,contentContainerStyle,accessibilityLabel,ref})=><div ref={ref} style={{...css(style),overflowY:'auto',flexShrink:1}} aria-label={accessibilityLabel}><div style={css(contentContainerStyle)}>{children}</div></div>;
export const Platform={OS:'ios'};
export const StyleSheet={create:s=>s,flatten:css,hairlineWidth:1};
export const PanResponder={create:()=>({panHandlers:{}})};
export const FlatList=({data=[],renderItem,ListEmptyComponent})=><div>{data.length?data.map((item,i)=><div key={i}>{renderItem({item,index:i})}</div>):ListEmptyComponent}</div>;
export const SectionList=({sections=[],renderItem,renderSectionHeader})=><div>{sections.map((section,si)=><div key={si}>{renderSectionHeader?.({section})}{(section.data??[]).map((item,i)=><div key={i}>{renderItem({item,index:i,section})}</div>)}</div>)}</div>;
export const AppState={currentState:'active',addEventListener:(type,listener)=>{(window.appStateListeners??=new Set()).add(listener);return {remove:()=>window.appStateListeners.delete(listener)}}};
export const AccessibilityInfo={setAccessibilityFocus:node=>node?.focus?.()};
export const findNodeHandle=node=>node;
export const Pressable=({children,onPress,disabled,style,accessibilityRole,accessibilityLabel,accessibilityState})=><button style={css(style)} role={accessibilityRole} aria-label={accessibilityLabel} aria-expanded={accessibilityState?.expanded} aria-checked={accessibilityState?.checked} disabled={disabled} onClick={onPress}>{children}</button>;
export const Keyboard={dismiss:()=>{}};export const useWindowDimensions=()=>({width:390,height:844,scale:2,fontScale:1});
export const Text=({children,style,accessibilityRole,numberOfLines})=><span role={accessibilityRole} style={{...css(style),...(numberOfLines===1?{overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'}:{})}}>{children}</span>;
export const Icon=()=>null;
export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;
export const Field=({label,value,onChangeText,editable,inputRef,error,secureTextEntry})=><><input ref={inputRef} type={secureTextEntry?'password':'text'} aria-label={label} aria-invalid={!!error} value={value} disabled={!editable} onChange={event=>onChangeText(event.target.value)}/>{error&&<span role="alert">{error}</span>}</>;
export const useTheme=()=>({styles:{card:{padding:12,border:'1px solid #555',borderRadius:8},text:{},muted:{},row:{display:'flex'},error:{color:'red'}},colors:{muted:'#aaa',accent:'#6af',success:'green',surface:'#222',border:'#555'}});
`
try {
  for (const mobile of [false, true]) {
    const mocks = {
      '@dovo/studio-core': `export {useSecretReferenceCheck} from '${root}/packages/studio-core/src/use-secret-reference-check';export const useWorkspace=()=>({});export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));`,
      '../runtime/connection/provider':
        'export const useRuntime=()=>({});export const useRuntimeSelector=(select)=>select(useRuntime());export const sameRuntimeFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));',
      '@dovo/studio-core/state': "export {useState as useApplicationState} from 'react';",
      ...(mobile
        ? {}
        : {
            '../../runtime/state/application-state':
              "export {useState as useApplicationState} from 'react';",
          }),
      expo: `export const requireOptionalNativeModule=()=>({configure:async()=>{},getDraft:async()=>window.notificationDraft??null,clearDraft:async()=>{(window.clearedDrafts??=[]).push('unconditional');window.notificationDraft=null},clearDraftIfRevision:async(runtime,id,revision)=>{(window.clearedDrafts??=[]).push(revision);if(window.notificationDraft?.revision===revision)window.notificationDraft=null}});`,
      'react-native': native,
      '../ui/content/text': native,
      '../ui/controls/action': native,
      '../../ui/content/text': native,
      '../../../ui/content/text': native,
      '../../ui/controls/action': native,
      '../../ui/controls/field': native,
      '../screens/settings-controls': `${native}
        export const SettingsField=Field;
        export const SettingsChoice=({label,value,items,onChange,disabled})=><select aria-label={label} value={value} disabled={disabled} onChange={event=>onChange(event.target.value)}>{items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select>;
      `,
      '../../../ui/controls/icon': native,
      '../../ui/theme': native,
      '../../../ui/theme': native,
    }
    const built = await build({
      stdin: {
        resolveDir: root,
        loader: 'tsx',
        contents: `
import {useState,useSyncExternalStore} from 'react';import {RegistryProvider} from '@effect/atom-react';import {createRoot} from 'react-dom/client';import {decode,questionPromptSchema,nativeTodos,createQuestionRecovery,configureSharingRandom} from '@dovo/protocol';
import {QuestionForm} from '${root}/${mobile ? 'apps/mobile/src/tasks/composer' : 'packages/studio-ui/src'}/question-form';
import {NativeTodos} from '${root}/${mobile ? 'apps/mobile/src/tasks/conversation/components' : 'packages/extension-tasks/src/chat/thread'}/native-todos';
const persisted=new Map();const recovery=createQuestionRecovery({getAllKeys:()=>[...persisted.keys()],getItem:key=>persisted.get(key)??null,setItem:(key,value)=>{persisted.set(key,value)}});window.recovery=recovery;window.persisted=persisted;void recovery.load('fixture');
${mobile ? "const platformCrypto=globalThis.crypto;configureSharingRandom(bytes=>platformCrypto.getRandomValues(bytes));Object.defineProperty(globalThis,'crypto',{value:undefined,configurable:true});" : ''}
const prompt=decode(questionPromptSchema,{title:'Choose a direction',blocking:false,questions:[{id:'choice',header:'Approach',question:'Which approach?',options:[{value:'small',label:'Small change',description:'Keep it focused'},{value:'large',label:'Larger change'}],custom:true},{id:'checks',header:'Checks',question:'Which checks?',multiple:true,custom:false,options:[{value:'types',label:'Typecheck'},{value:'browser',label:'Browser'}]}]});
const secretPrompt=decode(questionPromptSchema,{title:'Connect the service',questions:[{id:'token',header:'Token',question:'Which API token?',options:[],custom:true,secret:true},{id:'note',header:'Note',question:'Anything else?',options:[],custom:true,required:false}]});
function App(){useSyncExternalStore(recovery.subscribe,()=>recovery.version('fixture'));const[status,setStatus]=useState('running');window.taskStatus=setStatus;const[connected,setConnected]=useState(true),[request,setRequest]=useState({id:'question',taskId:'general',prompt,createdAt:''}),[items,setItems]=useState(Array.from({length:100},(_,i)=>({id:'step-'+i,text:'Step '+(i+1),status:i===0?'completed':i===1?'in-progress':'pending'})));window.nativeChecklist=(provider,payload,name)=>setItems(nativeTodos(name,payload,provider,[],'root'));window.connect=setConnected;window.items=setItems;window.reset=()=>setRequest({id:'question-'+Date.now(),taskId:'general',prompt,createdAt:''});window.secret=()=>setRequest({id:'secret-'+Date.now(),taskId:'general',prompt:secretPrompt,createdAt:''});return <div style={{display:'flex',flexDirection:'column',height:'100vh',minHeight:0}}><div style={{flex:'1 1 auto',minHeight:0,overflow:'auto'}}>Conversation content</div><div style={{flexShrink:0}}><NativeTodos task={{id:'general',status,nativeTodos:items}}/>{request&&<QuestionForm ${mobile ? `runtimeId="host" savedDrafts={recovery.entries('fixture').find(entry=>entry.request.id===request.id)?.drafts} onDraftsChange={drafts=>recovery.update('fixture',request,drafts)}` : ''} key={request.id} request={request} connected={connected} onAnswer={async answers=>{window.submissions.push(answers);if(window.fail)throw Error('Connection failed');if(window.holdAnswer)await new Promise(resolve=>window.releaseAnswer=resolve);setRequest(null)}}/>}<textarea aria-label="Message thread" defaultValue="Retained draft" style={{height:40,width:'100%'}}/></div></div>};window.submissions=[];window.fail=false;createRoot(document.getElementById('app')).render(<RegistryProvider><App/></RegistryProvider>);`,
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      conditions: ['development'],
      define: { 'process.env.NODE_ENV': '"development"' },
      alias: {
        react: react.resolve('react'),
        'react-dom': `${root}/packages/studio-ui/node_modules/react-dom`,
        'react/jsx-runtime': react.resolve('react/jsx-runtime'),
        '@dovo/protocol': `${root}/packages/protocol/src/index.ts`,
      },
      nodePaths: [`${root}/apps/mobile/node_modules`],
      plugins: [
        {
          name: 'native-adapters',
          setup(builder) {
            builder.onResolve({ filter: /.*/ }, ({ path }) =>
              Object.hasOwn(mocks, path) ? { path, namespace: 'fixture' } : undefined,
            )
            builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
              contents: mocks[path],
              loader: 'tsx',
              resolveDir: `${root}/packages/studio-ui`,
            }))
          },
        },
      ],
    })
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1080, height: 800 },
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.setContent(
      '<html class="dark"><head></head><body style="margin:0"><div id="app"></div></body></html>',
    )
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ content: built.outputFiles[0].text })
    await page.getByText('Choose a direction', { exact: true }).waitFor()
    const nestedQuestionScrollers = await page.evaluate(() => {
      const form =
        document.querySelector('form') ??
        document.querySelector('[aria-label="Choose a direction"]')?.closest('div')
      if (!form) return 0
      const scrollables = [form, ...form.querySelectorAll('*')].filter((el) => {
        const style = getComputedStyle(el)
        return style.overflowY === 'auto' || style.overflowY === 'scroll'
      })
      return scrollables.filter((el) =>
        scrollables.some((ancestor) => ancestor !== el && ancestor.contains(el)),
      ).length
    })
    assert.equal(
      nestedQuestionScrollers,
      0,
      `${mobile ? 'Mobile' : 'Desktop'} QuestionForm must not nest vertical scroll containers`,
    )
    const summary = page.getByRole('button', { name: /Checklist/ })
    await summary.click()
    const checklist = page.getByLabel('Checklist items')
    assert.equal(
      await checklist.evaluate((el) => el.clientHeight <= 192 && el.scrollHeight > el.clientHeight),
      true,
    )
    await checklist.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    if (!mobile) {
      const frames = await checklist.evaluate(async (el) => {
        const sizes = []
        for (let i = 0; i < 60; i++) {
          await new Promise(requestAnimationFrame)
          sizes.push([el.clientWidth, el.scrollWidth, el.scrollHeight, el.scrollTop])
        }
        return sizes
      })
      assert.equal(
        new Set(frames.map((frame) => JSON.stringify(frame))).size,
        1,
        'Animated checklist keeps scrollbar geometry and position stable',
      )
      assert.equal(frames[0][0], frames[0][1], 'Checklist has no horizontal overflow')
    }
    assert.equal(
      await page.getByRole('textbox', { name: 'Message thread' }).inputValue(),
      'Retained draft',
    )
    assert.equal(
      await page.getByRole('button', { name: 'Send answers', exact: true }).isVisible(),
      true,
    )
    await page.getByRole('button', { name: 'Send answers', exact: true }).click()
    await page.getByRole('alert').waitFor()
    assert.equal(await page.evaluate(() => window.submissions.length), 0)
    if (mobile) {
      // Explicit submit marks the invalid question and moves focus to it, not the footer.
      const approach = page.getByRole('textbox', { name: 'Answer: Approach', exact: true })
      await page.waitForFunction(
        () => document.activeElement?.getAttribute('aria-label') === 'Answer: Approach',
      )
      assert.equal(await approach.getAttribute('aria-invalid'), 'true')
      assert.equal(await page.getByRole('alert').textContent(), 'Answer Approach')
      assert.equal(
        await page.getByRole('radiogroup', { name: 'Approach. Which approach?' }).count(),
        1,
      )
      assert.equal(await page.getByRole('group', { name: 'Checks. Which checks?' }).count(), 1)
    } else {
      // Number keys belong to the question that holds focus, and its options show the hint.
      const largeChange = page.getByRole('button', { name: /Larger change/ })
      const browserCheck = page.getByRole('button', { name: /^Browser/ })
      await page.getByRole('button', { name: /^Typecheck/ }).focus()
      await page.keyboard.press('2')
      assert.equal(await browserCheck.getAttribute('aria-pressed'), 'true')
      assert.equal(await largeChange.getAttribute('aria-pressed'), 'false')
      assert.equal(await page.locator('[data-question-id="checks"] kbd').count(), 2)
      assert.equal(await page.locator('[data-question-id="choice"] kbd').count(), 0)
      await page.keyboard.press('2')
      assert.equal(await browserCheck.getAttribute('aria-pressed'), 'false')
      await page.getByRole('button', { name: /Small change/ }).focus()
      assert.equal(await page.locator('[data-question-id="choice"] kbd').count(), 2)
    }
    const choice = mobile
      ? page.getByRole('radio', { name: 'Small change. Keep it focused', exact: true })
      : page.getByRole('button', { name: /Small change/ })
    await choice.click()
    const checks = (label) =>
      mobile
        ? page.getByRole('checkbox', { name: label, exact: true })
        : page.getByRole('button', { name: label, exact: true })
    await checks('Typecheck').click()
    await checks('Browser').click()
    await page.evaluate(() => window.connect(false))
    await page
      .getByText('Offline. You can keep editing. Reconnect to send.', { exact: true })
      .waitFor()
    assert.equal(
      await page.getByRole('button', { name: 'Send answers', exact: true }).isDisabled(),
      true,
    )
    // Offline text stays editable. Sending waits for the connection.
    await page.getByRole('textbox', { name: 'Answer: Approach', exact: true }).fill('Offline edit')
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => window.submissions.length), 0)
    await page.evaluate(() => {
      window.connect(true)
      window.fail = true
    })
    await page.getByRole('button', { name: 'Send answers', exact: true }).click()
    await page.getByText('Error: Connection failed', { exact: true }).waitFor()
    await page.evaluate(() => {
      window.fail = false
    })
    await page
      .getByRole('textbox', { name: 'Answer: Approach', exact: true })
      .fill('Custom direction')
    await page.getByRole('button', { name: 'Send answers', exact: true }).click()
    await page.getByText('Choose a direction', { exact: true }).waitFor({ state: 'hidden' })
    assert.deepEqual(await page.evaluate(() => window.submissions.at(-1)), {
      choice: ['Custom direction'],
      checks: ['types', 'browser'],
    })
    assert.equal(
      await page.getByRole('textbox', { name: 'Message thread' }).inputValue(),
      'Retained draft',
    )
    if (mobile) {
      await page.evaluate(() => {
        window.notificationDraft = {
          fieldId: 'choice',
          value: 'Retained notification answer',
          revision: 'before-answer',
        }
        window.clearedDrafts = []
        window.holdAnswer = true
        window.reset()
      })
      await page
        .getByText('Your notification answer was not confirmed. Review it and send again.')
        .waitFor()
      assert.equal(
        await page.getByRole('textbox', { name: 'Answer: Approach', exact: true }).inputValue(),
        'Retained notification answer',
      )
      await page.getByRole('checkbox', { name: 'Typecheck', exact: true }).click()
      await page.getByRole('button', { name: 'Send answers', exact: true }).click()
      await page.waitForFunction(() => Boolean(window.releaseAnswer))
      await page.evaluate(() => {
        window.notificationDraft = { ...window.notificationDraft, revision: 'after-answer' }
        window.holdAnswer = false
        window.releaseAnswer()
      })
      await page.waitForFunction(() => window.clearedDrafts.length === 1)
      assert.deepEqual(await page.evaluate(() => window.clearedDrafts), ['before-answer'])
      assert.equal(await page.evaluate(() => window.notificationDraft?.revision), 'after-answer')
      await page.getByText('Choose a direction', { exact: true }).waitFor({ state: 'hidden' })
      await page.evaluate(() => window.reset())
      await page
        .getByText('Your notification answer was not confirmed. Review it and send again.')
        .waitFor()
    } else await page.evaluate(() => window.reset())
    await page.getByRole('button', { name: 'Decline', exact: true }).click()
    await page.getByText('Choose a direction', { exact: true }).waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.submissions.at(-1)), null)
    if (mobile) {
      await page.waitForFunction(() => window.notificationDraft === null)
      assert.deepEqual(await page.evaluate(() => window.clearedDrafts), [
        'before-answer',
        'after-answer',
      ])
      // A provider-marked secret is cleared when the app leaves the foreground. Other text stays.
      await page.evaluate(() => window.secret())
      const token = page.getByLabel('Answer: Token', { exact: true })
      const note = page.getByLabel('Answer: Note', { exact: true })
      await token.fill('dummy-secret-value')
      await note.fill('Ordinary note')
      await page.evaluate(() =>
        window.appStateListeners.forEach((listener) => listener('inactive')),
      )
      await page.waitForFunction(
        () => document.querySelector('[aria-label="Answer: Token"]')?.value === '',
      )
      assert.equal(await note.inputValue(), 'Ordinary note')
      // Persistent draft storage never held the secret.
      assert.equal(
        await page
          .evaluate(() => JSON.stringify([...window.persisted.values()]))
          .then((text) => text.includes('dummy-secret-value')),
        false,
      )
      await page.getByRole('button', { name: 'Decline', exact: true }).click()
      await page.getByText('Connect the service', { exact: true }).waitFor({ state: 'hidden' })
    }
    await page.evaluate(() => window.items([{ text: 'Finished', status: 'completed' }]))
    await page.getByText(/Checklist.*1 of 1 done/).waitFor()
    assert.equal(await page.getByText('Finished', { exact: true }).count(), 1)
    for (const [provider, name, payload] of [
      [
        'opencode',
        'todo.updated',
        {
          properties: {
            sessionID: 'root',
            todos: [{ content: 'OpenCode native step', status: 'in_progress' }],
          },
        },
      ],
      [
        'acp',
        'plan',
        {
          sessionId: 'root',
          update: {
            sessionUpdate: 'plan',
            entries: [{ content: 'ACP native step', status: 'in_progress', priority: 'medium' }],
          },
        },
      ],
      [
        'vibe',
        'vibe/effect',
        {
          entry: {
            sessionId: 'root',
            type: 'effect',
            detail: { kind: 'todo' },
            state: {
              status: 'completed',
              output: {
                todos: [{ id: 'one', content: 'Vibe native step', status: 'in_progress' }],
              },
            },
          },
        },
      ],
    ]) {
      await page.evaluate(
        ({ provider, name, payload }) => window.nativeChecklist(provider, payload, name),
        { provider, name, payload },
      )
      await page
        .getByText(
          payload.properties?.todos[0]?.content ??
            payload.update?.entries[0]?.content ??
            'Vibe native step',
          { exact: true },
        )
        .waitFor()
      await page.getByText(/Checklist.*0 of 1 done/).waitFor()
    }
    await page.evaluate(() => window.taskStatus('done'))
    await page.getByText(/Checklist.*Unfinished/).waitFor()
    await page.getByText(/Work stopped with 1 item left/).waitFor()
    assert.equal(await page.locator('.animate-spin').count(), 0)
    await page.evaluate(() => window.taskStatus('running'))
    await page.getByText(/Work stopped/).waitFor({ state: 'hidden' })
    await page.evaluate(() => window.taskStatus('failed'))
    await page.getByText(/Checklist.*Unfinished/).waitFor()
    await page.evaluate(() => window.items([{ text: 'Done', status: 'completed' }]))
    await page.getByText(/Checklist.*1 of 1 done/).waitFor()
    await page.getByText(/Checklist.*Unfinished/).waitFor({ state: 'hidden' })
    await page.evaluate(() => window.items([]))
    await summary.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
    console.log(
      `${mobile ? 'Mobile (browser adapters)' : 'Desktop'}: questions, custom/multiple answers, ${mobile ? 'validation focus, secret clearing' : 'focused number keys'}, retry, offline editing, decline, retained draft, shared checklist updates and bounded scrolling passed.`,
    )
    await page.close()
  }
} finally {
  await browser.close()
}
