import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'
const mocks = {
  '../../task-creation/task-empty-state': `export const TaskEmptyState=()=>null;`,
  './pull-link-actions': `export const PullLinkActions=()=>null;`,
  '../actions/suggest-routine': `export const SuggestRoutine=()=>null;`,
  '@dovo/studio-core': `export {useTurnAnnouncements} from '../studio-core/src/use-turn-announcements';export const reducedMotion=()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches;export * from '@dovo/protocol';export const responses={ok:{},terminal:{}};export {createTask} from '../studio-core/src/workspace/actions';export {composerRecoveryKey} from '../studio-core/src/workspace/composer-recovery';export {clientScopeKey} from '../client-runtime/src/effects/request-scope'; const store={workspace:{tasks:[],repositories:[]},connected:true,request:async()=>({ok:true})}; export const useWorkspaceSelector=select=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(b).every(key=>Object.is(a[key],b[key]));export const useWorkspace=()=>({...store,connected:window.fixtureConnected!==false}); export const useStudioHost=()=>({}); export const useToast=()=>({notify:()=>''}); export const useConfirmation=()=>async()=>true; export const formatDateTime=()=>'';export const useAppPreferences=()=>({responseStreaming:'tokens',themePalette:'dovo',turnAnnouncements:'off',shortcutOverrides:{}});export const matchesApplicationShortcut=()=>false;export const useResolvedTheme=()=> 'dark';export const completedStreamingText=text=>text;`,
  '@dovo/studio-ui': `export const ErrorBoundary=({children})=>children;export {Tooltip,TooltipContent,TooltipTrigger} from '../studio-ui/src/components/ui/tooltip';export * from '../studio-ui/src/components/ui/select';export * as Popover from '../studio-ui/src/components/ui/popover';export {SearchField} from '../studio-ui/src/search-field';export {Checkbox} from '../studio-ui/src/components/ui/checkbox';export {cn} from '../studio-ui/src/lib/utils';export {Dialog,DialogContent,DialogTitle,DialogHeader,DialogDescription,DialogFooter} from '../studio-ui/src/components/ui/dialog';export {FormField} from '../studio-ui/src/components/form-field';export {Textarea} from '../studio-ui/src/components/ui/textarea';export {Input} from '../studio-ui/src/components/ui/input';export {permissionPolicyUIIssue} from '../studio-ui/src/permission-policy-fields';export const HarnessFields=({value,onChange})=><label>Harness model<input value={value.model} onChange={event=>onChange({...value,model:event.target.value})}/></label>;export {FileTypeIcon} from '../studio-ui/src/file-tree';export {RepositoryOpenItems} from '../studio-ui/src/repository-open-items';export * as DropdownMenu from '../studio-ui/src/components/ui/dropdown-menu';export {MenuContent,MenuItem,MenuLabel,MenuSeparator} from '../studio-ui/src/components/ui/menu';import React from 'react';export * as ContextMenu from '../studio-ui/src/components/ui/context-menu';export const Conversation=({children,...props})=><div {...props}>{children}</div>;export const ConversationContent=Conversation;export const ConversationHistory=Conversation;export const useConversationHistory=()=>({ready:true,scrollRef:{current:null},isAtBottom:true});export const Message=({children,id})=><div id={id}>{children}</div>;export const MessageContent=Conversation;export const MessageAction=({label,tooltip,children,ref,...props})=><button ref={ref} aria-label={label??tooltip} {...props}>{children}</button>;export const MessageResponse=({children})=>{window.markdownRenders++;return <p>{children}</p>};export const ConversationRail=()=>null;export const ConversationScrollButton=()=>null;export const Button=({children,size,variant,...props})=><button {...props}>{children}</button>;export const IconButton=({label,...props})=><Button aria-label={label} {...props}/>;`,
  './deferred-turn': `export const DeferredTurn=({children})=>children();`,
  './task-activity': `import {useSyncExternalStore} from 'react';import {createRecentTools} from '@dovo/protocol';const project=createRecentTools();const listeners=new Set();let tools=[];window.updateTools=next=>{tools=project(next);for(const listener of listeners)listener()};const subscribe=listener=>{listeners.add(listener);return()=>listeners.delete(listener)};export const useTaskActivity=()=>({tools:useSyncExternalStore(subscribe,()=>tools),error:''});export const TaskActivity=({working})=>working?<p role='status'>Working</p>:null;`,
}
for (const path of [
  './turn-checkpoint',
  '../composer/message-attachments',
  './message-copy',
  '../actions/run-in-terminal',
  '../actions/fork-turn',
  '../actions/fork-message',
  '../actions/retry-turn',
  './turn-label',
]) {
  const name = {
    './turn-checkpoint': 'TurnCheckpoint',
    '../composer/message-attachments': 'MessageAttachments',
    './message-copy': 'MessageCopy',
    '../actions/run-in-terminal': 'RunInTerminal',
    '../actions/fork-turn': 'ForkTurn',
    '../actions/fork-message': 'ForkMessage',
    '../actions/retry-turn': 'RetryTurn',
    './turn-label': 'TurnLabel',
  }[path]
  mocks[path] = `export const ${name}=()=>null;`
}
const built = await build({
  stdin: {
    contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';import {ChatThread} from './src/chat/thread/chat-thread.tsx';
window.markdownRenders=0;window.timelineCalls=0;window.turnIndexBuilds=0;
const messages=Array.from({length:500},(_,index)=>({id:String(index),role:index%2?'assistant':'user',text:'Message '+index}));
const turns=messages.filter(m=>m.role==='assistant').map((m,index)=>({id:'turn-'+index,assistantId:m.id,status:index===249?'running':'completed',startedAt:'2026-10-02T12:00:00Z',finishedAt:index===249?undefined:'2026-10-02T12:00:01Z'}));
function App(){const [reveal,setReveal]=useState();window.reveal=id=>setReveal('message-thread-'+id);const [task,setTask]=useState({id:'thread',status:'running',messages,turns});window.setFeedbackConnected=connected=>{window.fixtureConnected=connected;setTask(old=>({...old}))};window.feedbackCase=mode=>setTask(old=>({...old,status:mode==='done'?'completed':'running',turns:mode==='assistant'?turns:[]}));window.stream=()=>setTask(old=>({...old,messages:old.messages.map((message,index)=>index===499?{...message,text:message.text+'x'}:message)}));window.complete=()=>setTask(old=>({...old,status:'completed',turns:old.turns.map(turn=>turn.status==='running'?{...turn,status:'completed'}:turn)}));return <><button id="search-opener" onClick={()=>window.dispatchEvent(new CustomEvent('dovo:search-thread',{detail:'thread'}))}>Find in thread</button><textarea data-task-id="thread" aria-label="Message"/><ChatThread task={task} revealMessage={reveal} onRevealHandled={()=>setReveal(undefined)}/></>;}
createRoot(document.getElementById('app')).render(<App/>);
`,
    resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
    loader: 'tsx',
  },
  plugins: [
    {
      name: 'thread-environment',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'thread-environment' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'thread-environment' }, ({ path }) => ({
          contents: mocks[path],
          resolveDir: fileURLToPath(new URL('../packages/studio-ui/', import.meta.url)),
          loader: 'tsx',
        }))
        builder.onLoad({ filter: /conversation\/timeline\.ts$/ }, async ({ path }) => ({
          contents: (await readFile(path, 'utf8'))
            .replace('  const boundaries =', '  window.timelineCalls++;\n  const boundaries =')
            .replace(
              '  const result = new Map<string, TaskTurn>()',
              '  window.turnIndexBuilds++;\n  const result = new Map<string, TaskTurn>()',
            ),
          loader: 'ts',
        }))
      },
    },
  ],
  bundle: true,
  alias: {
    '@dovo/protocol': fileURLToPath(new URL('../packages/protocol/src/index.ts', import.meta.url)),
  },
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(() => document.getElementById('message-thread-499'))
  await page.evaluate(() => {
    window.events = Array.from({ length: 250 }, (_, index) => ({
      id: 'tool-' + index,
      scope: 'thread',
      kind: 'tool',
      summary: 'Command',
      time: '2026-10-02T12:00:00Z',
      payload: JSON.stringify({
        turnId: 'turn-' + index,
        toolId: 'tool-' + index,
        status: index === 249 ? 'running' : 'completed',
        event: { item: { command: 'echo ' + index } },
      }),
    }))
    window.updateTools(window.events)
  })
  await page.waitForFunction(() => window.timelineCalls === 500)
  const baseline = await page.evaluate(() => ({
    timelines: window.timelineCalls,
    markdown: window.markdownRenders,
    turnIndexBuilds: window.turnIndexBuilds,
  }))
  const start = performance.now()
  for (let index = 1; index <= 20; index++) {
    await page.evaluate(() => window.stream())
    await page.waitForFunction(
      (index) =>
        document
          .getElementById('message-thread-499')
          .textContent.includes('Message 499' + 'x'.repeat(index)),
      index,
    )
  }
  const streamed = await page.evaluate(() => ({
    timelines: window.timelineCalls,
    markdown: window.markdownRenders,
    turnIndexBuilds: window.turnIndexBuilds,
  }))
  console.log(
    JSON.stringify({
      baseline,
      streamed,
      extraTimelines: streamed.timelines - baseline.timelines,
      extraMarkdown: streamed.markdown - baseline.markdown,
      extraTurnIndexBuilds: streamed.turnIndexBuilds - baseline.turnIndexBuilds,
      elapsedMs: Math.round(performance.now() - start),
    }),
  )
  if (
    process.env.DOVO_PROFILE_ONLY !== '1' &&
    (streamed.timelines - baseline.timelines > 20 || streamed.markdown - baseline.markdown > 20)
  )
    throw new Error('Streaming rerendered settled thread history')
  if (
    process.env.DOVO_PROFILE_ONLY !== '1' &&
    streamed.turnIndexBuilds !== baseline.turnIndexBuilds
  )
    throw new Error('Streaming rebuilt turn ownership for unchanged history')
  const toolsBaseline = await page.evaluate(() => window.timelineCalls)
  for (let index = 1; index <= 20; index++) {
    await page.evaluate(
      (index) =>
        window.updateTools(
          window.events.map((event, at) =>
            at === 249
              ? {
                  ...event,
                  payload: JSON.stringify({
                    turnId: 'turn-249',
                    toolId: 'tool-249',
                    status: 'running',
                    event: { item: { command: 'echo latest-' + index } },
                  }),
                }
              : event,
          ),
        ),
      index,
    )
    await page.waitForFunction(
      (expected) => window.timelineCalls === expected,
      toolsBaseline + index,
    )
  }
  console.log('20 tool updates rebuilt only the active message timeline.')
  await page.evaluate(() => window.complete())
  await page.waitForFunction(() =>
    document.getElementById('message-thread-499').textContent.includes('Message 499'),
  )
  const search = page.getByRole('searchbox', { name: 'Search this thread' })
  for (const close of ['escape', 'button']) {
    await page.getByRole('button', { name: 'Find in thread', exact: true }).click()
    await search.waitFor()
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-label') === 'Search this thread',
    )
    if (close === 'escape') await search.press('Escape')
    else await page.getByRole('button', { name: 'Close thread search' }).click()
    await search.waitFor({ state: 'detached' })
    if ((await page.evaluate(() => document.activeElement?.id)) !== 'search-opener')
      throw Error('Search did not restore opener focus')
  }
  await page.getByRole('button', { name: 'Find in thread', exact: true }).click()
  await search.waitFor()
  await page.evaluate(() => document.getElementById('search-opener').remove())
  await search.press('Escape')
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('data-task-id') === 'thread',
  )
  await page.evaluate(() => {
    window.jumps = []
    Element.prototype.scrollIntoView = function () {
      window.jumps.push(this.id || this.closest?.('[id^="message-"]')?.id || '')
    }
    window.dispatchEvent(new CustomEvent('dovo:search-thread', { detail: 'thread' }))
  })
  await page.getByRole('searchbox', { name: 'Search this thread' }).fill('Message 3')
  await page.waitForFunction(() => window.jumps.includes('message-thread-3'))
  await page.evaluate(() => window.reveal('477'))
  await page.waitForFunction(() =>
    document.getElementById('message-thread-477')?.classList.contains('studio-search-hit'),
  )
  await page.getByRole('searchbox', { name: 'Search this thread' }).waitFor({ state: 'detached' })
  await page.waitForFunction(
    () => !document.getElementById('message-thread-477')?.classList.contains('studio-search-hit'),
  )
  if (await page.evaluate(() => window.jumps.at(-1) !== 'message-thread-477'))
    throw new Error('Global search jumped back to the previous in-thread match')
  console.log('Explicit message reveals override in-thread search without jumping back.')
  await page.evaluate(() => {
    window.updateTools([])
    window.feedbackCase('waiting')
  })
  await page.getByRole('status').filter({ hasText: 'Working' }).waitFor()
  await page.evaluate(() => window.feedbackCase('assistant'))
  await page.getByRole('status').filter({ hasText: 'Working' }).waitFor({ state: 'detached' })
  if ((await page.getByText('Working', { exact: true }).count()) !== 1)
    throw new Error('The running assistant must own the single Working indicator.')
  await page.evaluate(() => window.feedbackCase('waiting'))
  await page.getByRole('status').filter({ hasText: 'Working' }).waitFor()
  await page.evaluate(() => window.setFeedbackConnected(false))
  await page.getByRole('status').filter({ hasText: 'Working' }).waitFor({ state: 'detached' })
  await page.evaluate(() => window.setFeedbackConnected(true))
  await page.getByRole('status').filter({ hasText: 'Working' }).waitFor()
  await page.evaluate(() => window.feedbackCase('done'))
  await page.getByText('Working', { exact: true }).waitFor({ state: 'detached' })
  console.log(
    'Working feedback covers missing current turns, hands off to the assistant, and clears on completion.',
  )
  if (errors.length) throw new Error(errors.join('\n'))
} finally {
  await browser.close()
}
// The checks above isolate rendering cost; this one runs the real bounded turn window.
await import('./browser/thread-window.mjs')
