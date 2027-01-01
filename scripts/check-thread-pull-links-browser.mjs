import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const literalMessage =
  'Dovo PR feedback for https://github.com/foreign/project/pull/42/files#note.\nHead: abc123\n\nreview by Dominic (CHANGES_REQUESTED)\nKeep  two spaces, a\ttab, punctuation & <tags>, and **literal Markdown**.\n\n  Indented final line.\n'
const localUrl = 'http://localhost:5173/docs?q=one#anchor'
const environment = `export const reducedMotion=()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches;
import {createContext,useContext} from 'react';
export * from '@dovo/protocol';
export {useTurnAnnouncements} from '${root}/packages/studio-core/src/use-turn-announcements.ts';
export {createTask} from '${root}/packages/studio-core/src/workspace/actions.ts';
export {clientScopeKey} from '${root}/packages/client-runtime/src/effects/request-scope.ts';
export const updateTask=(w,id,change)=>({...w,tasks:w.tasks.map(task=>task.id===id?change(task):task)});export const Context=createContext(null);export const useWorkspaceSelector=select=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(b).every(key=>Object.is(a[key],b[key]));export const useWorkspace=()=>useContext(Context);
export {studioSyntaxTheme} from '${root}/packages/studio-core/src/themes.ts';export const useAppPreferences=()=>({themePalette:'dovo',turnAnnouncements:'off',codeTheme:'app',importedCodeThemes:[],shortcutOverrides:{}});export const matchesApplicationShortcut=()=>false;export const useResolvedTheme=()=> 'dark';
export const useRuntimeSelector=select=>select(useRuntime());export const sameRuntimeFields=(a,b)=>Object.keys(b).every(key=>Object.is(a[key],b[key]));export const useRuntime=useWorkspace;export const useAppendConversationTemplate=()=>text=>window.quotes.push(text);export const useConversationSelector=select=>{const value=useWorkspace();return select({task:value.workspace.tasks[0],actions:{threadScope:JSON.stringify([value.connection.address,value.connection.token,value.workspace.tasks[0].id])}})};
export const useStudioHost=()=>({...useWorkspace().host,openExternalLink:async url=>{window.external.push(url)},openBrowserLink:async url=>{window.browsers.push(url)},openPullLink:url=>{window.opened.push(url);return true}});
`
const fixture = `
import {createRoot} from 'react-dom/client';import {useState} from 'react';
import {TooltipProvider} from '${root}/packages/studio-ui/src/components/ui/tooltip';import {Effect} from 'effect';import {addTaskPullLinks} from '@dovo/protocol';import {Context} from '@dovo/studio-core';
window.writes=[];window.copied=[];window.opened=[];window.external=[];window.browsers=[];window.alerts=[];window.previewCalls=[];window.quotes=[];window.fail=false;
const url='https://github.com/foreign/project/pull/42/files#note';
const initial={id:'thread',title:'Thread',repositoryId:'original-project',status:'draft',messages:[{id:'m',role:'assistant',text:url}],files:[],draft:'',example:false};
function App(){CHOOSER_STATE const[task,setTask]=useState(initial),[connected,setConnected]=useState(true),[runtime,setRuntime]=useState('http://runtime.local'),[manage,setManage]=useState(false);window.setTask=setTask;window.connect=setConnected;window.runtime=setRuntime;
const request=async(path,input)=>{window.writes.push({path,input,runtime});if(path==='/api/tasks/message/bookmark'){setTask(task=>({...task,messages:task.messages.map(message=>message.id===input.messageId?{...message,bookmarked:input.bookmarked}:message)}));return {ok:true}};if(path==='/api/scm/pulls/detail')return {pull:{number:input.number,title:'Resolved project PR',url:'https://github.com/original/project/pull/'+input.number,repositoryUrl:'https://github.com/original/project',provider:'github'}};if(window.fail)throw new Error('Link failed');setTask(current=>addTaskPullLinks(current,input.pulls));return {ok:true}};
const readRuntime=async(profile,path,input)=>{window.previewCalls.push({computer:profile.id,path,input});if(path.endsWith('/open'))return {tabId:input.tabId};if(path.endsWith('/ticket'))return {ticket:'preview-ticket'};return {ok:true};};
const value={readRuntime,host:CHOOSER_HOST,activeRuntimeId:runtime,workspace:{tasks:[task],repositories:[]},activeId:runtime,overviews:[{profile:{id:runtime,name:'Computer',connection:{address:runtime,token:'paired'}},connected,snapshot:{localBrowserPreviewSupported:connected,workspace:{repositories:[]}}}],snapshot:{workspace:{tasks:[task]}},call:request,connected,connection:{address:runtime,token:'paired'},profile:{connection:{address:runtime,token:'paired'}},request,callEffect:(...args)=>Effect.tryPromise({try:()=>request(...args),catch:error=>error})};
return <Context.Provider value={value}>CHOOSER_DIALOG CONTENT</Context.Provider>};createRoot(document.getElementById('app')).render(<TooltipProvider><App/></TooltipProvider>);
`
async function bundle(mobile) {
  const mocks = {
    // The real mobile pipeline preview is covered by check-mobile-integration-continuity-browser.
    '../../scm/work/pipeline-preview': `export default function PipelinePreview(){throw new Error('Unexpected pipeline preview in the thread PR link fixture')}`,
    '../../task-creation/task-empty-state': `export const TaskEmptyState=()=>null;`,
    // Native syntax rendering is covered by check-mobile-review-browser.
    './code-block': 'export const CodeBlock=({content})=><pre>{content}</pre>;',
    // File previews are exercised by check-chat-files-browser; this suite verifies PR links.
    './rich-file': `export const RichFile=()=>null;export const TemplateCard=()=>null;`,
    './server-image': `export const ServerImage=()=>null;`,
    '@dovo/studio-core': environment,
    '@dovo/studio-core/state': `export {useState as useApplicationState} from 'react';`,
    '@dovo/client-runtime': `import {TooltipProvider} from '${root}/packages/studio-ui/src/components/ui/tooltip';import {Effect} from 'effect';export const runClientEffect=Effect.runPromise;`,
    './task-activity': `export const useTaskActivity=()=>({tools:[],error:''});export const TaskActivity=()=>null;`,
    './turn-label': `export const TurnLabel=()=>null;`,
    './deferred-turn': `export const DeferredTurn=({children})=>children();`,
    './chat-message': `import {MessageResponse} from '${root}/packages/studio-ui/src/components/ai-elements/message.tsx';export const ChatMessage=({message})=><div id={'message-thread-'+message.id}><p>Message context text</p><MessageResponse>{'[Thread PR]('+message.text+')'}</MessageResponse><div data-empty>Conversation space</div></div>;`,
    '../../runtime/connection/provider': `export {useRuntime,useRuntimeSelector,sameRuntimeFields} from '@dovo/studio-core';`,
    '../../../runtime/connection/provider': `export {useRuntime,useRuntimeSelector,sameRuntimeFields} from '@dovo/studio-core';`,
    '../state/provider': `export {useConversationSelector,useAppendConversationTemplate} from '@dovo/studio-core';`,
    '../layout/sheet': `import {useImperativeHandle} from 'react';export const useSheetNavigation=()=>navigate=>navigate();export const Sheet=({title,children,onClose,busy,ref})=>{useImperativeHandle(ref,()=>({dismiss:after=>{onClose();after?.()}}));return <section role="dialog"><h2>{title}</h2>{children}<button disabled={busy} onClick={onClose}>Close</button></section>};`,
    '../layout/safe-modal': `export const SafeModal=({visible,children})=>visible?children:null;`,
    '../controls/action': `export const Action=({label,disabled,onPress})=><button disabled={disabled} onClick={onPress}>{label}</button>;`,
    '../../tasks/preview/thread-link-preview': `import {useEffect,useState} from 'react';export function ThreadLinkPreview({page,prepare,onClose}){const [socket,setSocket]=useState('');useEffect(()=>{const abort=new AbortController();void prepare(abort.signal).then(ticket=>ticket()).then(setSocket);return()=>abort.abort()},[]);return <section role="dialog" aria-label="Local preview"><output>{page}</output><output>{socket}</output><button onClick={onClose}>Close preview</button></section>}`,
    'expo-clipboard': `export const setStringAsync=async value=>window.copied.push(value);`,
    'expo-router': `export const usePathname=()=>'/thread';export const router={push:href=>window.opened.push(href.params.navigationUrl??href.params.url??href.params.repositoryId)};`,
    'react-native-webview': `export default ()=>null;`,
    '../../runtime/preferences/app-preferences': `export const useCarMode=()=>false;export const carZoom=1.5;`,
    '../../../runtime/state/application-state': `export {useState as useApplicationState} from 'react';`,
    '../../runtime/state/application-state': `export {useState as useApplicationState} from 'react';`,
    '../controls/icon-button': `export const IconButton=({label,onPress})=><button aria-label={label} onClick={onPress}/>;`,
    '../../../ui/controls/action': `export const Action=({label,disabled,onPress})=><button disabled={disabled} onClick={onPress}>{label}</button>;`,
    '../../../ui/layout/sheet': `import {useImperativeHandle} from 'react';export const Sheet=({title,children,onClose,busy,ref})=>{useImperativeHandle(ref,()=>({dismiss:after=>{onClose();after?.()}}));return <section role="dialog"><h2>{title}</h2>{children}<button disabled={busy} onClick={onClose}>Close</button></section>};`,
    '../../../ui/content/text': `export {Text} from 'react-native';`,
    './text': `export {Text} from 'react-native';`,
    '../../../ui/theme': `export const styles={};export const colors={};export const useTheme=()=>({styles,colors,mode:'dark'});`,
    '../theme': `export const styles={chatText:{}};export const colors={};export const useTheme=()=>({styles,colors,mode:'dark'});`,
    './mermaid-diagram': `export const MermaidDiagram=()=>null;`,
    'react-native-svg': `const Svg=({children})=>children??null;export default Svg;export const SvgXml=()=>null;export const Circle=()=>null;export const Path=()=>null;export const Polygon=()=>null;export const Polyline=()=>null;`,
    './task-visualization': `export const TaskVisualization=()=>null;`,
    'react-native': `export const StyleSheet={create:s=>s,flatten:s=>Object.assign({},...(Array.isArray(s)?s:[s]).flat().filter(Boolean))};export const useWindowDimensions=()=>({width:390,height:844});export const Pressable=({children,onPress,accessibilityLabel})=><button aria-label={accessibilityLabel} onClick={onPress}>{children}</button>;export const View=({children})=><div>{children}</div>;export const ScrollView=({children})=><div>{children}</div>;export const Text=({children,onPress,onLongPress})=>onPress?<a href="#" onClick={e=>{e.preventDefault();onPress()}} onContextMenu={e=>{e.preventDefault();onLongPress?.()}}>{children}</a>:<span>{children}</span>;export const Keyboard={dismiss:()=>{}};export const Linking={openURL:async url=>window.external.push(url)};export const Platform={OS:'ios'};export const Alert={alert:(...args)=>window.alerts.push(args)};export const AppState={currentState:'active',addEventListener:()=>({remove:()=>{}})};`,
    'react-native-enriched-markdown': `export const EnrichedMarkdownText=({markdown,onLinkPress,onLinkLongPress,contextMenuItems})=>{const url=markdown.match(/\\]\\(<([^>]+)>\\)/)?.[1]??markdown;return <><a href={url} onClick={e=>{e.preventDefault();onLinkPress({url})}} onContextMenu={e=>{e.preventDefault();onLinkLongPress?.({url})}}>{markdown.includes('&#')?url:'Thread PR'}</a>{contextMenuItems?.map(item=><button key={item.text} onClick={()=>item.onPress({text:'Selected line',selection:{start:0,end:13}})}>{item.text}</button>)}</>};`,
  }
  const ui = `${root}/packages/studio-ui/src/components`
  if (!mobile)
    mocks['@dovo/studio-ui'] =
      `export * as ContextMenu from '${root}/packages/studio-ui/src/components/ui/context-menu';export {Button} from '${ui}/ui/button.tsx';export {Checkbox} from '${ui}/ui/checkbox.tsx';export {Input} from '${ui}/ui/input.tsx';export {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '${ui}/ui/select.tsx';export {IconButton} from '${ui}/icon-button.tsx';export {Dialog,DialogContent,DialogTitle,DialogDescription,DialogHeader,DialogFooter} from '${ui}/ui/dialog.tsx';export * as Popover from '${ui}/ui/popover.tsx';export const ErrorBoundary=({children})=>children;export const SearchField=({value,onChange,placeholder,label,...rest})=><input aria-label={label??placeholder??'Search'} placeholder={placeholder} value={value??''} onChange={e=>onChange?.(e.target.value)} {...rest}/>;export {Tooltip,TooltipTrigger,TooltipContent} from '${ui}/ui/tooltip.tsx';export {FormField} from '${ui}/form-field.tsx';export {Textarea} from '${ui}/ui/textarea.tsx';export {permissionPolicyUIIssue} from '${root}/packages/studio-ui/src/permission-policy-fields.tsx';export const HarnessFields=({value,onChange})=><label>Harness model<input value={value.model} onChange={event=>onChange({...value,model:event.target.value})}/></label>;export const Conversation=({children,...props})=><div {...props}>{children}</div>;export const ConversationContent=({children})=><div>{children}</div>;export const ConversationHistory=ConversationContent;export const useConversationHistory=()=>({ready:true,scrollRef:{current:null},isAtBottom:true});export const ConversationRail=()=>null;export const ConversationScrollButton=()=>null;`
  const renderedFixture = fixture
    .replace(
      'CHOOSER_STATE',
      mobile
        ? ''
        : `const chooser=useLinkChooser({origin:()=>({runtimeId:runtime}),targets:(url,origin)=>resolveLinkTargets(url,value.overviews,origin),details:target=>window.opened.push(target.navigationUrl??target.url),browser:url=>window.browsers.push(url),external:url=>window.external.push(url),onError:error=>window.alerts.push(String(error))});`,
    )
    .replace(
      'CHOOSER_HOST',
      mobile ? '{}' : '{openLink:chooser.openLink,getLinkActions:chooser.getLinkActions}',
    )
    .replace('CHOOSER_DIALOG', mobile ? '<LinkBrowser/>' : '{chooser.dialog}')
  const entry = mobile
    ? `import {LinkBrowser} from '${root}/apps/mobile/src/ui/content/open-link.tsx';import {ThreadMarkdown} from '${root}/apps/mobile/src/tasks/conversation/components/thread-markdown.tsx';${renderedFixture.replace('CONTENT', `<><ThreadMarkdown text={url} variant="chat" quoteMessageId="reply"/><div data-local-preview><ThreadMarkdown text={${JSON.stringify(localUrl)}} variant="chat"/></div><div data-literal><ThreadMarkdown text={${JSON.stringify(literalMessage)}} plainText/></div><div data-user-local><ThreadMarkdown text={${JSON.stringify(`Preview ${localUrl}.`)}} plainText/></div></>`)}`
    : `import {resolveLinkTargets} from '@dovo/studio-core/links';import {useLinkChooser} from '${root}/packages/studio-shell/src/link-chooser.tsx';import {TaskPullLinkDialog} from '${root}/packages/extension-tasks/src/dialogs/task-pull-link-dialog.tsx';import {ChatThread} from '${root}/packages/extension-tasks/src/chat/thread/chat-thread.tsx';${renderedFixture.replace('CONTENT', '<><ChatThread task={task} onPullLink={url=>{window.opened.push(url);return true}} onManagePulls={()=>setManage(true)}/>{manage&&<TaskPullLinkDialog task={task} onClose={()=>setManage(false)}/>}</>')}`
  const result = await build({
    stdin: { contents: entry, resolveDir: root, loader: 'tsx' },
    alias: {
      react: `${root}/packages/studio-ui/node_modules/react`,
      'react-dom': `${root}/packages/studio-ui/node_modules/react-dom`,
      '@dovo/protocol': `${root}/packages/protocol/src/index.ts`,
    },
    nodePaths: [`${root}/packages/studio-ui/node_modules`],
    plugins: [
      {
        name: 'boundaries',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path }) =>
            Object.hasOwn(mocks, path) ? { path, namespace: 'mock' } : undefined,
          )
          builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
            contents: mocks[path],
            loader: 'tsx',
            resolveDir: `${root}/packages/studio-ui`,
          }))
        },
      },
    ],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  return result.outputFiles[0].text
}
const browser = await chromium.launch()
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    const popups = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('popup', (popup) => popups.push(popup.url()))
    await page.setContent('<div id="app"></div>')
    await page.addScriptTag({ content: await bundle(mobile) })
    const link = page
      .getByRole('link', { name: 'Thread PR', exact: true })
      .and(page.locator(':not([data-local-preview] *)'))
    if (mobile) {
      const localhost = page.locator('[data-local-preview]').getByRole('link')
      await localhost.click()
      const preview = page.getByRole('dialog', { name: 'Local preview' })
      await preview.getByText('ws://runtime.local/ws/local-preview?ticket=preview-ticket').waitFor()
      const [open, ticket] = await page.evaluate(() => window.previewCalls)
      assert.equal(open.computer, 'http://runtime.local')
      assert.deepEqual(open.input, { taskId: 'thread', url: localUrl, tabId: open.input.tabId })
      assert.deepEqual(ticket.input, {
        taskId: 'thread',
        tabId: open.input.tabId,
        origin: 'http://localhost:5173',
      })
      await preview.getByRole('button', { name: 'Close preview' }).click()
      await page.waitForFunction(() => window.previewCalls.length === 3)
      assert.deepEqual(await page.evaluate(() => window.previewCalls[2].input), {
        taskId: 'thread',
        tabId: open.input.tabId,
      })
      await page.evaluate(() => window.connect(false))
      await localhost.click()
      await page.getByRole('dialog').getByRole('heading', { name: 'Open link' }).waitFor()
      assert.equal(await page.evaluate(() => window.previewCalls.length), 3)
      await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
      await page.evaluate(() => window.connect(true))
      const userLocalhost = page.locator('[data-user-local]')
      assert.equal(await userLocalhost.textContent(), `Preview ${localUrl}.`)
      await userLocalhost.getByRole('link', { name: localUrl, exact: true }).click()
      await preview.getByText('ws://runtime.local/ws/local-preview?ticket=preview-ticket').waitFor()
      assert.equal(await page.evaluate(() => window.previewCalls[3].input.url), localUrl)
      await preview.getByRole('button', { name: 'Close preview' }).click()
      await page.waitForFunction(() => window.previewCalls.length === 6)
      await page.getByRole('button', { name: 'Add quote to draft', exact: true }).click()
      const quotes = await page.evaluate(() => window.quotes)
      assert.equal(quotes.length, 1)
      assert.match(quotes[0], /Reply to assistant message "reply"/)
      assert.ok(quotes[0].includes('> Selected line'))
      assert.equal(
        await page
          .locator('[data-local-preview]')
          .getByRole('button', { name: 'Add quote to draft' })
          .count(),
        0,
      )
      await page.locator('[data-literal]').waitFor()
      assert.equal(
        await page.locator('[data-literal]').textContent(),
        literalMessage,
        'User messages must preserve every space, newline and punctuation mark around PR links',
      )
    }
    if (!mobile) {
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async (text) => {
              window.copied.push(text)
            },
          },
        })
      })
      // The first interaction is a right-click, before any link has been activated.
      await link.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Copy link', exact: true }).click()
      assert.deepEqual(await page.evaluate(() => window.copied), [
        'https://github.com/foreign/project/pull/42/files#note',
      ])
      const prose = page.getByText('Message context text', { exact: true })
      await prose.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Copy message', exact: true }).click()
      assert.equal(
        await page.evaluate(() => window.copied.at(-1)),
        'https://github.com/foreign/project/pull/42/files#note',
      )
      await prose.evaluate((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        window.getSelection().removeAllRanges()
        window.getSelection().addRange(range)
      })
      await prose.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Copy selected text', exact: true }).click()
      assert.equal(await page.evaluate(() => window.copied.at(-1)), 'Message context text')
      await page.evaluate(() => window.getSelection().removeAllRanges())
      await page.locator('[data-empty]').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Find in thread', exact: true }).click()
      await page.getByRole('searchbox', { name: 'Search this thread' }).waitFor()
      await page.getByRole('button', { name: 'Close thread search' }).click()
      await prose.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Bookmark reply', exact: true }).click()
      await page.waitForFunction(() => window.writes.length === 1)
      const bookmark = await page.evaluate(() => window.writes[0])
      assert.equal(bookmark.path, '/api/tasks/message/bookmark')
      assert.deepEqual(bookmark.input, { id: 'thread', messageId: 'm', bookmarked: true })
      await prose.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Remove bookmark', exact: true }).waitFor()
      await page.getByRole('menuitem', { name: 'Copy conversation', exact: true }).click()
      assert.ok(
        (await page.evaluate(() => window.copied.at(-1))).includes(
          'https://github.com/foreign/project/pull/42/files#note',
        ),
      )
      await page.evaluate(() => {
        window.writes = []
      })
    }
    await link.click()
    await page.getByRole('dialog').waitFor()
    assert.equal(await page.getByRole('dialog').count(), 1)
    await page.getByRole('button', { name: 'Open PR details', exact: true }).click()
    await page.waitForFunction(() => window.opened.length === 1)
    assert.equal(await page.getByRole('dialog').count(), 0)
    await page.evaluate(() => {
      window.opened = []
    })
    if (!mobile) {
      // Exercise the real Markdown renderer: its default link-safety buttons
      // used to bypass ChatThread and open an additional Electron chooser.
      await link.click()
      await page.getByRole('button', { name: 'Open in Dovo browser', exact: true }).click()
      await page.waitForFunction(() => window.browsers.length === 1)
      assert.equal(await page.getByRole('dialog').count(), 0)
      assert.deepEqual(await page.evaluate(() => window.browsers), [
        'https://github.com/foreign/project/pull/42/files#note',
      ])
      await link.click()
      await page.getByRole('button', { name: 'Open in external browser', exact: true }).click()
      await page.waitForFunction(() => window.external.length === 1)
      assert.equal(await page.getByRole('dialog').count(), 0)
      assert.deepEqual(await page.evaluate(() => window.external), [
        'https://github.com/foreign/project/pull/42/files#note',
      ])
      await page.evaluate(() => {
        window.external = []
      })
      await link.click()
      await page.getByRole('button', { name: 'Close', exact: true }).click()
      assert.equal(await page.getByRole('dialog').count(), 0)
      assert.deepEqual(await page.evaluate(() => window.external), [])
      assert.deepEqual(await page.evaluate(() => window.opened), [])
      assert.equal(await page.evaluate(() => window.browsers.length), 1)
    }
    await link.click({ button: 'right' })
    if (!mobile)
      await page.getByRole('menuitem', { name: 'Link to this thread', exact: true }).click()
    await page.getByRole('dialog').waitFor()
    assert.equal(await page.evaluate(() => window.writes.length), 0)
    await page.getByRole('button', { name: 'Link to this thread', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    const write = await page.evaluate(() => window.writes[0])
    assert.equal(write.path, '/api/scm/pulls/link-thread')
    assert.equal(write.input.id, 'thread')
    assert.equal(write.input.pulls[0].url, 'https://github.com/foreign/project/pull/42')
    assert.equal(await page.evaluate(() => window.writes.length), 1)
    await link.click({ button: 'right' })
    if (mobile) {
      assert.ok(
        await page.getByRole('button', { name: 'Already linked to this thread' }).isDisabled(),
      )
      await page.getByRole('button', { name: 'Open PR details', exact: true }).click()
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
    } else {
      assert.ok(
        await page.getByRole('menuitem', { name: 'Already linked to this thread' }).isDisabled(),
      )
      await page.getByRole('menuitem', { name: 'Open PR details', exact: true }).click()
    }
    assert.deepEqual(await page.evaluate(() => window.opened), [
      'https://github.com/foreign/project/pull/42/files#note',
    ])
    await page.evaluate(() => {
      window.setTask((task) => ({ ...task, linkedPullRequests: [] }))
      window.connect(false)
    })
    await link.click({ button: 'right' })
    if (!mobile)
      await page.getByRole('menuitem', { name: 'Link to this thread', exact: true }).click()
    assert.ok(
      await page.getByRole('button', { name: 'Link to this thread', exact: true }).isDisabled(),
    )
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await page.evaluate(() => {
      window.connect(true)
      window.setTask((task) => ({ ...task, archivedAt: 'now' }))
    })
    await link.click({ button: 'right' })
    if (!mobile)
      await page.getByRole('menuitem', { name: 'Link to this thread', exact: true }).click()
    assert.ok(
      await page.getByRole('button', { name: 'Link to this thread', exact: true }).isDisabled(),
    )
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await page.evaluate(() => {
      window.setTask((task) => ({ ...task, archivedAt: undefined }))
      window.fail = true
    })
    await link.click({ button: 'right' })
    if (!mobile)
      await page.getByRole('menuitem', { name: 'Link to this thread', exact: true }).click()
    await page.getByRole('button', { name: 'Link to this thread', exact: true }).click()
    await page.getByText(/Link failed/, { exact: false }).waitFor()
    await page.evaluate(() => {
      window.fail = false
    })
    await page.getByRole('button', { name: 'Link to this thread', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await link.click({ button: 'right' })
    await page.evaluate(() => window.runtime('http://other-runtime.local'))
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    if (mobile) {
      await page.getByRole('link', { name: /https:\/\/github.com/ }).click({ button: 'right' })
      await page.getByRole('dialog').waitFor()
      assert.ok(
        await page.getByRole('button', { name: 'Already linked to this thread' }).isDisabled(),
      )
    }
    if (!mobile) {
      await page.evaluate(() => {
        window.copied = []
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: async (url) => window.copied.push(url) },
          configurable: true,
        })
        window.setTask((task) => ({
          ...task,
          messages: [
            {
              id: 'ordinary',
              role: 'assistant',
              text: 'http://runtime.local/docs?tab=one#section',
            },
          ],
        }))
      })
      await page.keyboard.press('Escape')
      await page.locator('#app').dispatchEvent('contextmenu')
      assert.equal(await page.getByRole('menu').count(), 0)
      const ordinary = page.getByRole('link', { name: 'Thread PR', exact: true })
      await ordinary.click()
      await page.getByRole('dialog').waitFor()
      assert.equal(await page.getByRole('dialog').count(), 1)
      assert.equal(await page.getByRole('button', { name: 'Open PR details' }).count(), 0)
      await page.getByRole('button', { name: 'Close', exact: true }).click()
      await ordinary.click({ button: 'right' })
      assert.equal(await page.getByRole('menuitem', { name: 'Open PR details' }).count(), 0)
      await page.getByRole('menuitem', { name: 'Copy link', exact: true }).click()
      assert.deepEqual(await page.evaluate(() => window.copied), [
        'http://runtime.local/docs?tab=one#section',
      ])
      await ordinary.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Open in external browser', exact: true }).click()
      assert.deepEqual(await page.evaluate(() => window.external), [
        'http://runtime.local/docs?tab=one#section',
      ])
      await page.evaluate(() => {
        navigator.clipboard.writeText = async () => {
          throw new Error('Clipboard denied')
        }
        document.execCommand = (command) => {
          if (command !== 'copy') throw new Error('Unexpected editing command')
          window.copied.push(document.activeElement.value)
          return true
        }
      })
      await ordinary.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Copy link', exact: true }).click()
      await page.waitForFunction(() => window.copied.length === 2)
      assert.deepEqual(await page.evaluate(() => window.copied), [
        'http://runtime.local/docs?tab=one#section',
        'http://runtime.local/docs?tab=one#section',
      ])
      assert.equal(await page.getByRole('alert').count(), 0)
      await page.evaluate(() => {
        document.execCommand = () => false
      })
      await ordinary.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Copy link', exact: true }).click()
      await page.getByRole('alert').filter({ hasText: 'Could not copy.' }).waitFor()
    }
    if (!mobile) {
      await page.evaluate(() => {
        window.setTask((task) => ({ ...task, repositoryId: '', linkedPullRequests: [] }))
      })
      await page.locator('[data-empty]').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Manage linked pull requests', exact: true }).click()
      const reference = page.getByRole('textbox', { name: 'Pull request number or URL' })
      await reference.fill('https://github.com/outside/another-project/pull/99/files#note')
      const count = await page.evaluate(() => window.writes.length)
      await page.getByRole('button', { name: 'Link PR', exact: true }).click()
      await page.waitForFunction(
        () => document.querySelector('input[aria-label="Pull request number or URL"]').value === '',
      )
      const calls = await page.evaluate((count) => window.writes.slice(count), count)
      assert.equal(calls.length, 1)
      assert.equal(calls[0].path, '/api/scm/pulls/link-thread')
      assert.equal(
        calls[0].input.pulls[0].url,
        'https://github.com/outside/another-project/pull/99',
      )
      await reference.fill('https://github.com/outside/another-project/pull/99')
      await page.getByRole('button', { name: 'Link PR', exact: true }).click()
      await page.getByText('This PR is already linked.', { exact: true }).waitFor()
      await reference.fill('#12')
      await page.getByRole('button', { name: 'Link PR', exact: true }).click()
      await page
        .getByText('Use a full PR URL when this thread has no project.', { exact: true })
        .waitFor()
      await page.evaluate(() =>
        window.setTask((task) => ({ ...task, repositoryId: 'original-project' })),
      )
      await page.getByRole('button', { name: 'Link PR', exact: true }).click()
      await page.waitForFunction(
        () => document.querySelector('input[aria-label="Pull request number or URL"]').value === '',
      )
      const latest = await page.evaluate(() => window.writes.slice(-2))
      assert.equal(latest[0].path, '/api/scm/pulls/detail')
      assert.equal(latest[0].input.repositoryId, 'original-project')
      assert.equal(latest[1].input.pulls[0].title, 'Resolved project PR')
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(popups, [])
    await page.close()
  }
  console.log(
    'Thread PR links, paired localhost preview with offline fallback and cleanup, and mobile selection citations passed.',
  )
} finally {
  await browser.close()
}
