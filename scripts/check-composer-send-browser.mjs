import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { chromium } from './browser/harness.mjs'
const assets = fileURLToPath(new URL('../apps/desktop/dist/assets/', import.meta.url))
const catalogMock = `
  const catalog={models:[
    {id:'fast-model',name:'Fast model',reasoning:[{id:'low',name:'Low'}]},
    {id:'large-model',name:'Large model',reasoning:[{id:'high',name:'High'}],serviceTiers:[{id:'priority',name:'Fast'}]},
  ],reasoning:[]};
  export const useHarnessCatalog=()=>({modelName:'',catalog,liveCatalog:catalog});
`
const mocks = {
  './harness-catalog': catalogMock,
  './use-harness-availability': `export const useHarnessAvailability=()=>({claudeAutoLimits:new Map(),available:new Set(['harness:codex']),loading:false,sandboxNotes:[],refresh:()=>{}});`,
  './agent-avatar': `export const AgentAvatar=()=>null;`,
  './harness-icon': `export const HarnessIcon=()=>null;`,
  '@dovo/studio-core': `export * from '../studio-core/src/skins';export {applyQueueOrderOverlay} from '../studio-core/src/composer-queue';export {buildComposerPillModel,formatComposerPillElapsed,resolveComposerPillOpen} from '../studio-core/src/composer-activity-pill';export {imageEditorDocument,parseImageEditorResult} from '../client-runtime/src/index';export {useQuestionRecovery} from '../studio-core/src/workspace/question-recovery';export {useSecretReferenceCheck} from '../studio-core/src/use-secret-reference-check';export {ToastContext,useToast} from '../studio-core/src/toast';export {composerRecoveryKey,createComposerRecovery,composerCaretRecoveryKey,recoverStartupComposer} from '../studio-core/src/workspace/composer-recovery';export {clientScopeKey} from '../client-runtime/src/effects/request-scope';export const useConfirmation=()=>async options=>window.confirmationResponse?.(options)??true;import {createContext,useContext} from 'react';export * from '@dovo/protocol';export {providers} from '../studio-core/src/providers';const Context=createContext(null);export const WorkspaceHarness=Context.Provider;export const useWorkspace=()=>useContext(Context);
export const useStudioHost=()=>({navigate:target=>window.navigations.push(target),taskNavigationGuard:()=>{const selected=window.selectedThread;return ()=>window.selectedThread===selected}});
export const updateTask=(workspace,id,update)=>({...workspace,tasks:workspace.tasks.map(task=>task.id===id?update(task):task)});export const resolveTaskAgent=()=>({id:'agent',name:'Agent',provider:'codex',model:'model',permission:'ask',instructions:'',args:[],endpoint:''});export const useResolvedTheme=()=> 'dark'; export {studioSyntaxTheme} from '../studio-core/src/themes'; const preferences={showPlanButton:true,showSendOptions:true,followUp:'queue',confirmStop:false};window.setComposerPreferences=value=>Object.assign(preferences,value);export const useAppPreferences=()=>preferences;export const readAppPreferences=()=>preferences;export const updateAppPreferences=value=>Object.assign(preferences,value);export const useWorkspaceSelector=select=>select(useContext(Context));export const sameWorkspaceFields=(a,b)=>Object.keys(b).every(key=>Object.is(a[key],b[key]));`,
  '@dovo/studio-core/state': `export {useState as useApplicationState} from 'react';`,
  '@dovo/studio-ui': `export {QuestionForm} from '../studio-ui/src/question-form';export {Menu,MenuTrigger,MenuContent,MenuItem,MenuSeparator,MenuLabel} from '../studio-ui/src/components/ui/menu';export {BotAvatar} from '../studio-ui/src/bot-avatar';export {Dialog,DialogContent,DialogTitle,DialogDescription,DialogFooter,DialogHeader} from '../studio-ui/src/components/ui/dialog';export {Checkbox} from '../studio-ui/src/components/ui/checkbox';export {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '../studio-ui/src/components/ui/select';export {Textarea} from '../studio-ui/src/components/ui/textarea';export {Input} from '../studio-ui/src/components/ui/input';export {SearchField} from '../studio-ui/src/search-field';export {ComposerSettingsControls} from '../studio-ui/src/composer-settings-controls';export * as Popover from '../studio-ui/src/components/ui/popover';export {ChoicePicker} from '../studio-ui/src/choice-picker';export const useHarnessCatalog=()=>{const catalog={models:[{id:'fast-model',name:'Fast model'},{id:'large-model',name:'Large model'}],reasoning:[{id:'low',name:'Low'},{id:'high',name:'High'}]};return {catalog,liveCatalog:catalog}};export const useHarnessAvailability=()=>({claudeAutoLimits:new Map(),available:new Set(['harness:codex']),loaded:true,loading:false,error:'',sandboxNotes:[],refresh:()=>{}});export * as DropdownMenu from '../studio-ui/src/components/ui/dropdown-menu';export {permissionPolicyUIIssue} from '../studio-ui/src/permission-policy-fields';export {Queue,QueueSectionTrigger,QueueList,QueueItem,QueueItemIndicator,QueueItemContent} from '../studio-ui/src/components/ai-elements/queue.tsx';import React from 'react';export const cn=(...values)=>values.filter(Boolean).join(' ');export const Button=({children,size,variant,...props})=><button {...props}>{children}</button>;export const ErrorBoundary=({children})=>children;export const IconButton=({label,children,...props})=><Button aria-label={label} {...props}>{children}</Button>;export {ComposerSurface,ComposerSubmit} from '../studio-ui/src/composer-surface';export const Tooltip=({children})=><>{children}</>;export const TooltipTrigger=({children})=>children;export const TooltipContent=()=>null;`,
  './use-attachments': `export const useAttachments=task=>({submissionFiles:task.draftAttachments??[],failedUploads:[],canSubmitWhileUploading:false,waitForUploads:async()=>{},prepare:async()=>{},files:task.draftAttachments??[],previews:[],uploading:[],busy:false,error:'',...window.attachmentState,upload:files=>{window.dropped.push(files.map(file=>({name:file.name,size:file.size})))},remove:()=>{}});`,
  './composer-editor': `import {useState,useSyncExternalStore} from 'react';export const ComposerEditor=({controller,submitBusy,submittedText,disabled,taskId,input})=>{const[mount]=useState(()=>++window.editorMounts);const text=useSyncExternalStore(controller.subscribe,()=>controller.text);return <textarea ref={input} data-task-id={taskId} data-editor-mount={mount} aria-label="Message" value={submitBusy&&text.trim()===submittedText?'':text} readOnly={submitBusy} disabled={disabled} onChange={event=>controller.update(event.target.value)}/>};`,
}
for (const [path, name] of [
  ['../../dialogs/harness-dialog', 'HarnessDialog'],
  ['./attachment-picker', 'AttachmentPicker'],
  ['./message-attachments', 'MessageAttachments'],
  ['./composer-command-dialog', 'ComposerCommandDialog'],
  ['../../dialogs/saved-prompts-dialog', 'SavedPromptsDialog'],
  ['../thread/context-meter', 'ContextMeter'],
  ['./composer-harness-controls', 'ComposerHarnessControls'],
  ['./composer-workspace', 'ComposerWorkspace'],
])
  mocks[path] = `export const ${name}=()=>null;`
mocks['../../dialogs/saved-prompts-dialog'] =
  `export const SavedPromptsDialog=()=>null;export const expandSavedPromptTemplate=body=>body;export const suggestSavedPromptName=body=>body.slice(0,40);`
mocks['./composer-harness-controls'] =
  `export const ComposerHarnessControls=({renderControls})=>renderControls?.({model:null,access:null});`
mocks['./composer-workspace'] =
  `export const ComposerWorkspace=({children})=><div>{children}</div>;`
const forkNavigationOnly = process.argv.includes('--fork-navigation-only')
const draftIdentityOnly = process.argv.includes('--draft-identity-only')
const queueTemplatesOnly = process.argv.includes('--queue-templates-only')
const built = await build({
  stdin: {
    contents: `
import {createRoot} from 'react-dom/client';import {useState,useCallback} from 'react';import {WorkspaceHarness} from '@dovo/studio-core';import {Composer} from './src/chat/composer/composer.tsx';import {ComposerActivity} from './src/chat/composer/composer-activity.tsx';import {RunControls} from './src/chat/actions/run-controls.tsx';import {pendingMessageQueue,visiblePendingMessages,RuntimeRequestError} from '@dovo/protocol';import {formatCodeReference} from './src/detail/code-reference';
const connection={address:'http://runtime',token:'token'};
const initial={id:'task',title:'Task',repositoryId:'repo',agentId:'agent',status:'draft',messages:[],turns:[],queue:[],draft:'',files:[],example:false};
window.editorMounts=0;window.dropped=[];window.requests=[];window.navigations=[];window.pending=null;window.fail=false;window.response=null;window.asides=[];window.sideResponse=null;
const request=async(path,input)=>{window.requests.push({path,input});if(path==='/api/tasks/queue-templates/list')return {templates:[{id:'template',name:'Bugfix',steps:['Reproduce the problem']}]};if(path==='/api/tasks/cancel'&&window.stopFailure)throw Error(window.stopFailure);if(path==='/api/tasks/checklist/clear'){if(window.failClear)throw Error('Clear failed');if(JSON.stringify(window.current.nativeTodos)!==JSON.stringify(input.expectedItems))throw Error('The checklist changed');const finish=()=>{window.setTask(task=>({...task,nativeTodos:undefined}));return {ok:true}};return window.holdClear?new Promise(resolve=>{window.finishClear=()=>resolve(finish())}):finish()};if(path==='/api/tasks/side-thread/create'){if(window.failSideSave)throw Error('Side save failed');return new Promise((resolve,reject)=>{window.sideSaved=()=>resolve({id:'side-'+input.childId});window.sideLost=()=>reject(Error('Side chat response lost'))})};if(path==='/api/tasks/projects/select'){if(window.failAuto)throw Error('Scope needs a project choice');const selected={...window.current,repositoryId:'selected-project',autoProject:undefined,linkedCheckouts:[{id:'linked',repositoryId:'api',execution:'worktree',access:'read-only'}]};return window.holdProject?new Promise(resolve=>{window.finishProject=()=>resolve(selected)}):selected};if(path==='/api/tasks/title')return new Promise(resolve=>{window.finishTitle=()=>resolve({title:'Generated title'})});if(path==='/api/tasks/queue'&&input.action==='duplicate'&&window.failDuplicate)throw Error('Duplicate failed');if(path==='/api/tasks/queue'&&['pause-message','resume-message'].includes(input.action)){window.setTask(task=>({...task,queue:task.queue.map(message=>message.id===input.messageId?{...message,paused:input.action==='pause-message'}:message)}));return {ok:true}};if(path==='/api/tasks/queue'&&input.action==='move'){if(window.failMove)throw Error('Move rejected');window.setTask(task=>{const queue=task.queue.filter(message=>message.id!==input.messageId);const message=task.queue.find(message=>message.id===input.messageId);const index=input.beforeMessageId===null?queue.length:queue.findIndex(message=>message.id===input.beforeMessageId);queue.splice(index,0,message);return {...task,queue}});return {ok:true}};if(path==='/api/tasks/message'||path==='/api/tasks/steer'||path==='/api/tasks/start-fork')return new Promise((resolve,reject)=>{window.response=()=>window.rejectResume?reject(new RuntimeRequestError({kind:'response',status:409,mutationRejected:true,message:'The stopped child changed.'})):window.fail?reject(new Error('Network failure')):resolve(path==='/api/tasks/start-fork'?{id:input.forkId}:{ok:true})});return {ok:true}};
function App(){const[full,setFull]=useState(false);window.setFull=setFull;const[connected,setConnected]=useState(true);window.setConnected=setConnected;const[inputs,setInputs]=useState({questions:[],approvals:[]});window.setInputs=setInputs;const[insertion,setInsertion]=useState(null);const[mount,setMount]=useState(0);window.addReference=(id,text)=>setInsertion({taskId:'task',id,text});window.remount=()=>setMount(value=>value+1);window.pendingInsertion=insertion;window.reference=formatCodeReference('src/example.ts',1,1,'const answer = 42;','new');const[pendingQueue,setPendingQueue]=useState([]);window.setPendingQueue=setPendingQueue;const[workspace,setWorkspace]=useState({tasks:[initial],repositories:window.queueTemplateFixture?[{id:'repo',name:'Project'}]:[],agents:[],skills:[],mcpServers:[]});const onPending=useCallback(pending=>{window.pending=pending},[]);window.current=workspace.tasks[0];window.setTask=update=>setWorkspace(old=>({...old,tasks:[update(old.tasks[0])]}));const value={workspace,setWorkspace,request,connected,runtimes:[],activeRuntimeId:'runtime',connection,flush:async()=>{},snapshot:{workspace,...inputs,queueSendNowSupported:window.sendNowSupported,runs:[],draftSyncSendSupported:window.guardedDraft||undefined,messageDraftIdentitySupported:window.guardedDraft||undefined,queuedTurnSettingsSupported:true,persistentTurnModelsSupported:true,fullTurnSettingsSupported:full,permissionPolicySupported:true,promptQueueStagingSupported:window.resumeScenario||undefined,stoppedChildResumeSupported:window.childResumeSupported||undefined,...window.composerSnapshotCapabilities}};return <WorkspaceHarness value={value}><><RunControls task={workspace.tasks[0]} mode="non-approvals"/><Composer key={mount} composerInsert={insertion?.taskId===workspace.tasks[0].id?insertion:null} onComposerInsertApplied={()=>setInsertion(null)} task={workspace.tasks[0]} onAside={id=>window.asides.push(id??null)} onPending={onPending} queuedMessages={<ComposerActivity task={{...workspace.tasks[0],queue:pendingMessageQueue(workspace.tasks[0],pendingQueue)}} pending={visiblePendingMessages(workspace.tasks[0],pendingQueue)}/>}/></></WorkspaceHarness>};createRoot(document.getElementById('app')).render(<App/>);
`,
    resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
    loader: 'tsx',
  },
  plugins: [
    {
      name: 'composer-environment',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'composer-environment' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'composer-environment' }, ({ path }) => ({
          contents: mocks[path],
          resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
          loader: 'tsx',
        }))
      },
    },
  ],
  nodePaths: [fileURLToPath(new URL('../packages/studio-ui/node_modules', import.meta.url))],
  bundle: true,
  ...(forkNavigationOnly || draftIdentityOnly || queueTemplatesOnly
    ? {
        conditions: ['development'],
        alias: {
          '@dovo/web-ui': fileURLToPath(new URL('../packages/web-ui/src', import.meta.url)),
        },
      }
    : {}),
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({ headless: true })
try {
  if (!forkNavigationOnly && !draftIdentityOnly) await checkQueueTemplates()
  if (!draftIdentityOnly && !queueTemplatesOnly) await checkLateForkSelection()
  if (!forkNavigationOnly && !queueTemplatesOnly) {
    await checkDraftIdentity()
    await checkSentDraftRecovery()
  }
  if (!forkNavigationOnly && !draftIdentityOnly && !queueTemplatesOnly) {
    await checkComposerSend()
    await checkStoppedChildResume()
  }
} finally {
  await browser.close()
}

async function openComposerPage(withStyles, queueTemplatesSupported) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('https://dovo.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await page.goto('https://dovo.test/')
  await page.addStyleTag({
    content: withStyles
      ? readdirSync(assets)
          .filter((file) => file.endsWith('.css'))
          .map((file) => readFileSync(assets + file, 'utf8'))
          .join('\n')
      : // Without the app styles the picker would grow past the window.
        '[data-model-picker]{max-height:calc(100vh - 24px);overflow-y:auto}',
  })
  if (queueTemplatesSupported !== undefined)
    await page.evaluate((supported) => {
      window.queueTemplateFixture = true
      window.composerSnapshotCapabilities = supported ? { queueTemplatesSupported: true } : {}
    }, queueTemplatesSupported)
  await page.addScriptTag({ content: built.outputFiles[0].text })
  return { page, errors }
}

async function checkQueueTemplates() {
  for (const supported of [false, true]) {
    const { page, errors } = await openComposerPage(false, supported)
    const draft = page.getByRole('textbox', { name: 'Message', exact: true })
    const menu = page.getByRole('button', { name: 'More composer actions' })
    const templates = page.getByRole('button', { name: 'Queue templates', exact: true })
    await draft.fill('Keep this draft')
    assert.equal(await templates.count(), 0)
    await menu.click()
    if (supported) {
      await page.evaluate(() => window.setConnected(false))
      await page.waitForFunction(() =>
        [...document.querySelectorAll('button')].some(
          (button) => button.textContent === 'Queue templates' && button.disabled,
        ),
      )
      await page.evaluate(() => window.setConnected(true))
      await templates.click()
      await page.getByRole('dialog').getByText('Reproduce the problem').waitFor()
      assert.equal(
        await page
          .locator('button[aria-label="More composer actions"]')
          .getAttribute('aria-expanded'),
        'false',
      )
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await page.waitForFunction(
        () => document.activeElement?.getAttribute('aria-label') === 'More composer actions',
      )
      assert.equal(await draft.inputValue(), 'Keep this draft')
    } else {
      assert.equal(await templates.count(), 0)
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Queue templates open from composer actions and preserve the draft after reconnect.')
}

async function checkLateForkSelection() {
  const { page, errors } = await openComposerPage(false)
  page.setDefaultTimeout(8_000)
  const input = page.getByRole('textbox', { name: 'Message' })
  await input.waitFor()
  await page.evaluate(() => {
    window.selectedThread = 'task'
    window.setTask((task) => ({
      ...task,
      status: 'running',
      draftAttachments: [{ id: 'submitted-file', name: 'notes.txt', mime: 'text/plain', size: 1 }],
    }))
  })
  await input.fill('Continue in a new fork')
  await page.getByRole('button', { name: 'More message actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Fork', exact: true }).click()
  await page.waitForFunction(() => typeof window.response === 'function')
  const request = await page.evaluate(() => window.requests.at(-1))
  assert.equal(request.path, '/api/tasks/start-fork')
  assert.equal(request.input.id, 'task')
  assert.equal(request.input.text, 'Continue in a new fork')
  assert.deepEqual(request.input.attachmentIds, ['submitted-file'])
  await page.evaluate(() => {
    window.selectedThread = 'another-thread'
    window.response()
  })
  await page.waitForFunction(
    () => document.querySelector('textarea').closest('form').getAttribute('aria-busy') !== 'true',
  )
  assert.equal(await input.inputValue(), '', 'The accepted fork clears the submitted draft')
  assert.deepEqual(await page.evaluate(() => window.current.draftAttachments), [])
  assert.deepEqual(
    await page.evaluate(() => window.navigations),
    [],
    'A late composer fork must not replace the new selection',
  )
  assert.deepEqual(errors, [])
  await page.close()
  console.log('Late composer fork preserves selection and clears the submitted draft and files.')
}

async function checkDraftIdentity() {
  const { page, errors } = await openComposerPage(false)
  const input = page.getByRole('textbox', { name: 'Message' })
  await input.waitFor()
  for (const guarded of [false, true]) {
    await page.evaluate((guarded) => {
      window.response = undefined
      window.guardedDraft = guarded
      window.setTask((task) => ({
        ...task,
        draft: 'Inspect the files',
        draftAttachments: [{ id: 'first', name: 'a.txt', mime: 'text/plain', size: 1 }],
      }))
    }, guarded)
    await page.waitForFunction(
      () => document.querySelector('textarea').value === 'Inspect the files',
    )
    await page.locator('button[type=submit]').click()
    await page.waitForFunction(() => typeof window.response === 'function')
    const request = await page.evaluate(() => window.requests.at(-1))
    assert.equal(request.path, '/api/tasks/message')
    assert.deepEqual(request.input.attachmentIds, ['first'])
    assert.equal(typeof request.input.draftIdentity, guarded ? 'string' : 'undefined')
    assert.equal(typeof request.input.draftSyncVersion, guarded ? 'string' : 'undefined')
    await page.evaluate((guarded) => {
      if (guarded)
        window.setTask((task) => ({
          ...task,
          draftAttachments: [
            ...task.draftAttachments,
            { id: 'second', name: 'b.txt', mime: 'text/plain', size: 1 },
          ],
        }))
      window.response()
    }, guarded)
    await page.waitForFunction(
      () => document.querySelector('textarea').closest('form').getAttribute('aria-busy') !== 'true',
    )
    assert.equal(await input.inputValue(), guarded ? 'Inspect the files' : '')
    if (guarded)
      assert.deepEqual(
        await page.evaluate(() => window.current.draftAttachments.map((file) => file.name)),
        ['a.txt', 'b.txt'],
      )
  }
  assert.deepEqual(errors, [])
  await page.close()
  console.log(
    'Composer preserves the newer same-text draft on current runtimes and sends to older runtimes.',
  )
}

async function checkSentDraftRecovery() {
  for (const snapshotFirst of [false, true]) {
    const { page, errors } = await openComposerPage(false)
    page.setDefaultTimeout(8_000)
    const input = page.getByRole('textbox', { name: 'Message' })
    const savedDraft = page.getByText('Saved local draft', { exact: true })
    const remount = async () => {
      const mount = await input.getAttribute('data-editor-mount')
      await page.evaluate(() => window.remount())
      await page.waitForFunction(
        (previous) => document.querySelector('textarea').dataset.editorMount !== previous,
        mount,
      )
    }
    await input.waitFor()
    await page.evaluate(() => {
      window.guardedDraft = true
      window.setTask((task) => ({ ...task, status: 'completed' }))
    })
    await input.fill('Send the weekly summary')
    await page.locator('button[type=submit]').click()
    await page.waitForFunction(() => typeof window.response === 'function')
    const publishMessage = () =>
      page.evaluate(() => {
        const { message } = window.pending
        window.setTask((task) => ({
          ...task,
          status: 'running',
          draft: '',
          messages: [...task.messages, message],
        }))
      })
    if (snapshotFirst) {
      await publishMessage()
      await page.waitForFunction(() => document.querySelector('textarea').value === '')
    }
    await page.evaluate(() => window.response())
    await page.waitForFunction(
      () => document.querySelector('textarea').closest('form').getAttribute('aria-busy') !== 'true',
    )
    if (!snapshotFirst) await publishMessage()
    await page.waitForFunction(() => window.current.messages.length === 1)
    await remount()
    assert.equal(await input.inputValue(), '')
    assert.equal(await savedDraft.count(), 0)
    assert.equal(
      await page.evaluate(() =>
        Object.keys(localStorage).some(
          (key) =>
            key.startsWith('dovo.composer-recovery') &&
            localStorage.getItem(key).includes('Send the weekly summary'),
        ),
      ),
      false,
      'An admitted message retires the submitted recovery text',
    )
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((key) => key.startsWith('dovo.composer-recovery'))
      localStorage.setItem(
        key,
        JSON.stringify({ id: 'old-sync', text: null, backup: window.current.messages[0].text }),
      )
    })
    await remount()
    assert.equal(await savedDraft.count(), 0, 'The transcript already contains this older backup')
    await page.evaluate(() =>
      window.setTask((task) => ({ ...task, queue: task.messages, messages: [] })),
    )
    await page.waitForFunction(() => window.current.queue.length === 1)
    assert.equal(await savedDraft.count(), 0, 'The queue already contains this older backup')
    await page.evaluate(() => window.setTask((task) => ({ ...task, queue: [] })))
    await savedDraft.waitFor()
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Sending retires the saved draft in either snapshot order, including after remount.')
}

async function checkStoppedChildResume() {
  const { page, errors } = await openComposerPage(false)
  const input = page.getByRole('textbox', { name: 'Message' })
  await input.waitFor()
  await page.evaluate(() => {
    window.resumeScenario = true
    window.setTask((task) => ({
      ...task,
      status: 'cancelled',
      queuePaused: true,
      queue: [{ id: 'held', text: 'Held prompt', paused: true }],
      delegation: { parentTaskId: 'parent', completion: 'disposed', resultVersion: 'stop-1' },
    }))
  })
  await input.fill('Resume with this prompt')
  await page.locator('button[type=submit]').click()
  await page.getByText('Update the thread computer to resume a stopped child.').waitFor()
  assert.equal(await input.inputValue(), 'Resume with this prompt')
  assert.equal(await page.evaluate(() => window.requests.length), 0)
  await page.evaluate(() => {
    window.childResumeSupported = true
    window.setTask((task) => ({ ...task }))
  })
  await page.getByRole('button', { name: 'Resume child with message', exact: true }).click()
  await page.waitForFunction(() => typeof window.response === 'function')
  const request = await page.evaluate(() => window.requests.at(-1))
  assert.equal(request.path, '/api/tasks/message')
  assert.equal(request.input.resumeStoppedChild, 'stop-1')
  assert.equal(request.input.text, 'Resume with this prompt')
  assert.equal(await page.evaluate(() => window.current.queue[0].paused), true)
  await page.evaluate(() => {
    window.rejectResume = true
    window.response()
    window.response = null
    window.setTask((task) => ({
      ...task,
      delegation: { ...task.delegation, resultVersion: 'stop-2' },
    }))
  })
  await page.getByText(/The stopped child changed/).waitFor()
  assert.equal(await input.inputValue(), 'Resume with this prompt')
  await page.getByRole('button', { name: 'Resume child with message', exact: true }).click()
  await page.waitForFunction(() => typeof window.response === 'function')
  const retry = await page.evaluate(() => window.requests.at(-1))
  assert.equal(retry.input.resumeStoppedChild, 'stop-2')
  assert.notEqual(retry.input.messageId, request.input.messageId)
  await page.evaluate(() => {
    window.rejectResume = false
    window.response()
  })
  await page.waitForFunction(() => document.querySelector('textarea').value === '')
  assert.deepEqual(errors, [])
  await page.close()
  console.log(
    'Composer resumes a stopped child with a new prompt and retains drafts on older runtimes.',
  )
}

async function checkComposerSend() {
  const { page, errors } = await openComposerPage(true)
  const input = page.getByRole('textbox', { name: 'Message' })
  const dropFiles = async () =>
    page.evaluate(() => {
      const transfer = new DataTransfer()
      transfer.items.add(new File(['hello'], 'note.txt', { type: 'text/plain' }))
      transfer.items.add(new File(['image'], 'photo.png', { type: 'image/png' }))
      const input = document.querySelector('textarea')
      input.dispatchEvent(
        new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }),
      )
    })
  const remount = async () => {
    const previous = await input.getAttribute('data-editor-mount')
    await page.evaluate(() => window.remount())
    await page.waitForFunction(
      (previous) => document.querySelector('textarea')?.dataset.editorMount !== previous,
      previous,
    )
  }
  // The real Composer creates a pending message before the upload boundary completes.
  for (const failUpload of [true, false]) {
    await page.evaluate(() => {
      window.pending = null
      window.requests = []
      window.response = null
      const wait = new Promise((resolve, reject) => {
        window.finishUpload = resolve
        window.failUpload = reject
      })
      window.attachmentState = {
        busy: true,
        canSubmitWhileUploading: true,
        submissionFiles: [{ id: 'upload', name: 'note.txt', mime: 'text/plain', size: 5 }],
        waitForUploads: () => wait,
      }
      window.setTask((task) => ({ ...task, status: 'draft', messages: [], queue: [], draft: '' }))
    })
    await input.fill('Send after this upload')
    await page.locator('button[type=submit]').click()
    await page.waitForFunction(() => window.pending?.message.text === 'Send after this upload')
    assert.equal(
      await page.evaluate(() =>
        window.requests.some((request) => request.path === '/api/tasks/message'),
      ),
      false,
    )
    assert.equal(await page.evaluate(() => window.pending.message.attachments[0].id), 'upload')
    if (failUpload) {
      await page.evaluate(() => window.failUpload(new Error('Upload connection lost')))
      await page.waitForFunction(() => window.pending?.state === 'failed')
      await page.waitForFunction(
        () => document.querySelector('textarea').value === 'Send after this upload',
      )
      assert.equal(await input.inputValue(), 'Send after this upload')
      assert.equal(
        await page.evaluate(() =>
          window.requests.some((request) => request.path === '/api/tasks/message'),
        ),
        false,
      )
    } else {
      await page.evaluate(() => window.finishUpload())
      await page.waitForFunction(() => typeof window.response === 'function')
      assert.deepEqual(
        await page.evaluate(
          () =>
            window.requests.find((request) => request.path === '/api/tasks/message').input
              .attachmentIds,
        ),
        ['upload'],
      )
      await page.evaluate(() => window.response())
      await page.waitForFunction(() => document.querySelector('textarea').value === '')
    }
    await page.evaluate(() => {
      window.attachmentState = undefined
      window.pending = null
      window.requests = []
      window.response = null
      window.setTask((task) => ({ ...task, draft: '' }))
    })
    await remount()
  }
  await page.evaluate(() => {
    window.setComposerPreferences({ confirmStop: true })
    window.confirmationResponse = (options) =>
      new Promise((resolve) => {
        window.pendingConfirmation = { options, resolve }
      })
    window.setTask((task) => ({ ...task, status: 'running', activeRunId: 'run-one' }))
  })
  const stop = page.getByRole('button', { name: 'Stop', exact: true })
  await stop.click()
  await page.waitForFunction(() => !!window.pendingConfirmation)
  await page.evaluate(() => window.pendingConfirmation.resolve(false))
  await stop.waitFor({ state: 'visible' })
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Stop"]').disabled)
  assert.equal(
    await page.evaluate(() => window.requests.filter((r) => r.path === '/api/tasks/cancel').length),
    0,
  )
  await stop.click()
  await page.evaluate(() => window.setTask((task) => ({ ...task, activeRunId: 'run-two' })))
  await page.waitForFunction(() => window.current.activeRunId === 'run-two')
  await page.evaluate(() => window.pendingConfirmation.resolve(true))
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Stop"]').disabled)
  assert.equal(
    await page.evaluate(() => window.requests.filter((r) => r.path === '/api/tasks/cancel').length),
    0,
  )
  await stop.click()
  await page.evaluate(() => window.pendingConfirmation.resolve(true))
  await page.waitForFunction(() => window.requests.some((r) => r.path === '/api/tasks/cancel'))
  assert.deepEqual(
    await page.evaluate(() => window.requests.find((r) => r.path === '/api/tasks/cancel').input),
    { id: 'task', runId: 'run-two' },
  )
  await page.evaluate(() => {
    window.setComposerPreferences({ confirmStop: false })
    window.stopFailure = 'Stop confirmation timed out'
    window.setTask((task) => ({ ...task, activeRunId: 'run-three' }))
  })
  await stop.click()
  const stopError = page.getByText('Stop confirmation timed out', { exact: false })
  await stopError.waitFor()
  await page.evaluate(() => window.setTask((task) => ({ ...task, status: 'cancelled' })))
  await stop.waitFor({ state: 'hidden' })
  assert.equal(await stopError.isVisible(), true, 'The provider still owns the run')
  await page.evaluate(() => window.setTask((task) => ({ ...task, activeRunId: undefined })))
  await stopError.waitFor({ state: 'hidden' })
  await page.evaluate(() => {
    window.setComposerPreferences({ confirmStop: false })
    delete window.confirmationResponse
    window.requests = []
    window.setTask((task) => ({ ...task, status: 'draft', activeRunId: undefined }))
  })
  await page.evaluate(() => window.setTask((task) => ({ ...task, autoProject: true })))
  await input.fill('Update dashboard using API')
  await page.evaluate(() => {
    window.failAuto = true
  })
  await page.locator('button[type=submit]').click()
  await page.getByText('Error: Scope needs a project choice', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), 'Update dashboard using API')
  assert.equal(
    await page.evaluate(() =>
      window.requests.some((request) => request.path === '/api/tasks/message'),
    ),
    false,
  )
  await page.evaluate(() => {
    window.failAuto = false
    window.holdProject = true
    window.requests = []
  })
  await page.locator('button[type=submit]').click()
  await page.waitForFunction(() => typeof window.finishProject === 'function')
  await input.fill('Follow-up typed while selecting the project')
  await page.evaluate(() => {
    window.holdProject = false
    window.finishProject()
  })
  await page.waitForFunction(() => window.response !== null)
  assert.equal(
    await page.evaluate(() => window.requests.at(-1).input.text),
    'Update dashboard using API',
  )
  assert.deepEqual(await page.evaluate(() => window.requests.map((request) => request.path)), [
    '/api/tasks/projects/select',
    '/api/tasks/message',
  ])
  await page.waitForFunction(() => window.current.repositoryId === 'selected-project')
  assert.equal(await page.evaluate(() => window.current.repositoryId), 'selected-project')
  assert.equal(await page.evaluate(() => window.current.linkedCheckouts[0].repositoryId), 'api')
  await page.evaluate(() => {
    window.response()
    window.response = null
  })
  await page.waitForFunction(
    () => document.querySelector('textarea').closest('form').getAttribute('aria-busy') !== 'true',
  )
  await page.waitForFunction(() => typeof window.finishTitle === 'function')
  assert.equal(await input.inputValue(), 'Follow-up typed while selecting the project')
  await input.fill('')
  await page.waitForFunction(() => window.current.draft === '')
  // A later browser handoff may intentionally insert the same text as a previous send.
  await page.evaluate(() =>
    window.setTask((task) => ({ ...task, draft: 'Update dashboard using API' })),
  )
  await page.waitForFunction(
    () => document.querySelector('textarea')?.value === 'Update dashboard using API',
  )
  await input.fill('Typing while title is pending')
  assert.equal(await input.inputValue(), 'Typing while title is pending')
  await page.evaluate(() => window.finishTitle())
  await page.evaluate(() => {
    window.setTask((task) => ({
      ...task,
      repositoryId: 'repo',
      autoProject: undefined,
      linkedCheckouts: [],
      draft: '',
    }))
    window.requests = []
    window.pending = null
  })
  // Diff/file references are consumed at the source; a new composer must never replay them.
  await input.fill('Review this change')
  await page.evaluate(() => window.addReference('reference-1', window.reference))
  await page.waitForFunction(
    () =>
      window.pendingInsertion === null &&
      document.querySelector('textarea')?.value.includes(window.reference),
  )
  const referencedDraft = 'Review this change\n\n' + (await page.evaluate(() => window.reference))
  assert.equal(await input.inputValue(), referencedDraft)
  await remount()
  await page.waitForFunction(() => document.querySelector('textarea')?.value.startsWith('Review'))
  assert.equal(await input.inputValue(), referencedDraft, 'Remount replayed a code reference')
  await input.fill('')
  await remount()
  assert.equal(await input.inputValue(), '', 'A deleted reference reappeared')
  for (let index = 0; index < 3; index++) {
    await input.fill('Fresh draft ' + index)
    await remount()
    assert.equal(
      await input.inputValue(),
      'Fresh draft ' + index,
      'Immediate remount lost recent typing',
    )
    await input.fill('')
    await remount()
    assert.equal(await input.inputValue(), '', 'Immediate remount restored deleted text')
  }
  // Explicitly selecting the same lines again is still a new insertion.
  await page.evaluate(() => window.addReference('reference-2', window.reference))
  await page.waitForFunction(
    () =>
      window.pendingInsertion === null &&
      document.querySelector('textarea')?.value.includes(window.reference),
  )
  assert.equal(await input.inputValue(), await page.evaluate(() => window.reference))
  await page.locator('button[type=submit]').click()
  await page.waitForFunction(() => window.response !== null)
  await page.evaluate(() => {
    window.response()
    window.response = null
  })
  await page.waitForFunction(
    () => document.querySelector('textarea').closest('form').getAttribute('aria-busy') !== 'true',
  )
  await remount()
  assert.equal(await input.inputValue(), '', 'A sent reference reappeared')
  // Keep the remaining send scenarios independent of the reference regression.
  await page.evaluate(() => {
    window.setTask((task) => ({ ...task, messages: [], queue: [], draft: '' }))
    window.requests = []
    window.pending = null
  })
  await input.fill('Keep this draft')
  await dropFiles()
  await page.getByRole('status').filter({ hasText: 'Drop files to attach' }).waitFor()
  await page.evaluate(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['hello'], 'note.txt', { type: 'text/plain' }))
    transfer.items.add(new File(['image'], 'photo.png', { type: 'image/png' }))
    document
      .querySelector('textarea')
      .dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }),
      )
  })
  if (
    JSON.stringify(await page.evaluate(() => window.dropped)) !==
    JSON.stringify([
      [
        { name: 'note.txt', size: 5 },
        { name: 'photo.png', size: 5 },
      ],
    ])
  )
    throw new Error('Dropped files did not reach attachment upload')
  if ((await input.inputValue()) !== 'Keep this draft') throw new Error('Drop changed draft text')
  await page
    .getByRole('status')
    .filter({ hasText: 'Drop files to attach' })
    .waitFor({ state: 'detached' })
  const paste = (files, text = '', html = '') =>
    page.evaluate(
      ({ files, text, html }) => {
        const clipboardData = new DataTransfer()
        for (const { name, type } of files)
          clipboardData.items.add(new File(['content'], name, { type }))
        if (text) clipboardData.setData('text/plain', text)
        if (html) clipboardData.setData('text/html', html)
        const event = new ClipboardEvent('paste', {
          clipboardData,
          bubbles: true,
          cancelable: true,
        })
        document.querySelector('textarea').dispatchEvent(event)
        return { prevented: event.defaultPrevented, uploads: window.dropped.length }
      },
      { files, text, html },
    )
  const rtf = [{ name: 'clipboard.rtf', type: 'text/rtf' }]
  assert.deepEqual(await paste(rtf, 'Copied rich text'), { prevented: false, uploads: 1 })
  assert.equal(await input.inputValue(), 'Keep this draft', 'Paste handling changed the draft')
  assert.deepEqual(await paste(rtf), { prevented: true, uploads: 2 })
  const image = [{ name: 'clipboard.png', type: 'image/png' }]
  assert.deepEqual(await paste(image, 'Copied from Word', '<p>Copied from Word</p>'), {
    prevented: false,
    uploads: 2,
  })
  assert.deepEqual(
    await paste(image, 'Text beside an image', '<img src="data:image/png,preview">'),
    {
      prevented: false,
      uploads: 2,
    },
  )
  assert.deepEqual(
    await paste(
      image,
      'https://fixture.test/image.png',
      '<img src="https://fixture.test/image.png">',
    ),
    { prevented: true, uploads: 3 },
  )
  assert.deepEqual(await paste(image, 'clipboard.png'), { prevented: true, uploads: 4 })
  await page.evaluate(() => window.setConnected(false))
  await page.waitForFunction(() => document.querySelector('button[type=submit]').disabled)
  assert.deepEqual(await paste(rtf, 'Offline rich text'), { prevented: false, uploads: 4 })
  assert.deepEqual(await paste(image, 'Offline image fallback'), {
    prevented: false,
    uploads: 4,
  })
  await page.evaluate(() => window.setConnected(true))
  await page.waitForFunction(() => !document.querySelector('button[type=submit]').disabled)
  await input.fill('')
  const submit = async (text, button = 'Send') => {
    await input.fill(text)
    if (button !== 'Send') {
      await page.getByRole('button', { name: 'More message actions', exact: true }).click()
      await page.getByRole('menuitem', { name: button, exact: button === 'Fork' }).click()
    } else await page.locator('button[type=submit]').click()
    await page
      .waitForFunction(() => window.response !== null, undefined, { timeout: 5000 })
      .catch(async (error) => {
        throw new Error(
          JSON.stringify(
            await page.evaluate(() => ({
              requests: window.requests,
              pending: window.pending,
              text: document.body.textContent,
            })),
          ) +
            ' ' +
            error.message,
        )
      })
  }
  const respond = async (fail = false) => {
    await page.evaluate((fail) => {
      window.fail = fail
      window.response()
      window.response = null
    }, fail)
    await page.waitForFunction(
      () => document.querySelector('textarea').closest('form').getAttribute('aria-busy') !== 'true',
    )
  }
  const acknowledge = async (destination) => {
    await page.evaluate(
      (destination) =>
        window.setTask((task) => ({
          ...task,
          [destination]: [...task[destination], window.pending.message],
        })),
      destination,
    )
    await page.waitForFunction(() => window.pending === null)
  }
  await submit('First message')
  if ((await page.evaluate(() => window.pending.destination)) !== 'thread')
    throw new Error('First message was queued')
  await respond()
  await acknowledge('messages')
  const editorBeforeTurnSettings = await input.elementHandle()
  await page.evaluate(() => window.setTask((task) => ({ ...task, status: 'running' })))
  await page.getByRole('button', { name: 'Choose agent and model', exact: true }).waitFor()
  assert(
    await input.evaluate((element, original) => element === original, editorBeforeTurnSettings),
    'Switching from thread settings to turn settings remounted the editor',
  )
  await submit('Later message')
  if ((await page.evaluate(() => window.pending.destination)) !== 'queue')
    throw new Error('Running follow-up was not queued')
  await respond()
  await acknowledge('queue')
  await page.evaluate(() => window.setTask((task) => ({ ...task, queue: [] })))
  await page.waitForFunction(() => window.pending === null)
  await submit('Steering message', 'Steer agent')
  if ((await page.evaluate(() => window.pending.destination)) !== 'thread')
    throw new Error('Steering was queued')
  await acknowledge('messages')
  await respond(true)
  await submit('Retry this')
  const failedId = await page.evaluate(() => window.pending.message.id)
  await respond(true)
  await page.waitForFunction(() => window.pending?.state === 'failed')
  if ((await input.inputValue()) !== 'Retry this') throw new Error('Failure lost the draft')
  await page.locator('button[type=submit]').click()
  await page.waitForFunction(() => window.response !== null)
  if ((await page.evaluate(() => window.pending.message.id)) !== failedId)
    throw new Error('Retry changed message identity')
  await acknowledge('queue')
  await respond()
  const requests = await page.evaluate(() =>
    window.requests.filter((request) => /tasks\/(message|steer)$/.test(request.path)),
  )
  if (
    requests.map((request) => request.path).join(',') !==
    '/api/tasks/message,/api/tasks/message,/api/tasks/steer,/api/tasks/message,/api/tasks/message'
  )
    throw new Error(JSON.stringify(requests))
  // The queued choice survives a failed send; only its draft override clears after acknowledgement.
  assert.equal(await page.getByText('Next turn', { exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Next turn model and reasoning' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Configure thread permissions' }).count(), 0)
  await page.getByRole('button', { name: 'Choose agent and model', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: 'Custom configurations' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Agent configuration' }).count(), 0)
  await page.locator('[role=option][data-value=large-model]').click()
  await page.getByRole('radio', { name: 'High', exact: true }).click()
  assert.equal(await page.evaluate(() => window.current.harness ?? null), null)
  await submit('Use a larger model')
  const selectedId = await page.evaluate(() => window.pending.message.id)
  const selectedSettings = { provider: 'codex', model: 'large-model', reasoning: 'high' }
  assert.equal(
    await page
      .getByText('Model and reasoning stay selected for following turns.', { exact: true })
      .count(),
    0,
  )
  assert.deepEqual(
    await page.evaluate(() => window.requests.at(-1).input.turnSettings),
    selectedSettings,
  )
  assert.deepEqual(await page.evaluate(() => window.pending.message.turnSettings), selectedSettings)
  await respond(true)
  await page.locator('button[type=submit]').click()
  await page.waitForFunction(() => window.response !== null)
  assert.equal(await page.evaluate(() => window.pending.message.id), selectedId)
  assert.deepEqual(
    await page.evaluate(() => window.requests.at(-1).input.turnSettings),
    selectedSettings,
  )
  await acknowledge('queue')
  await respond()
  await page
    .getByRole('button', { name: 'Use thread defaults', exact: true })
    .waitFor({ state: 'detached' })
  assert.match(
    await page.getByRole('button', { name: 'Choose agent and model', exact: true }).innerText(),
    /large/i,
    'The composer keeps showing the queued model after its draft override clears',
  )
  assert.equal(
    await page.getByRole('button', { name: 'Choose agent and model', exact: true }).isEnabled(),
    true,
  )
  const expandActivity = page.getByRole('button', {
    name: 'Expand composer activity',
    exact: true,
  })
  const ensureActivityExpanded = async () => {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    if (await expandActivity.count()) await expandActivity.click()
  }
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      queue: [{ id: 'queued-message', role: 'user', text: 'Original queued input' }],
    })),
  )
  await ensureActivityExpanded()
  await page.locator('li[aria-label^="Queued message 1 of"]').hover()
  await page.getByRole('button', { name: 'Edit queued message 1', exact: true }).click()
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Edited queued input')
  await page.getByRole('button', { name: 'Choose agent and model', exact: true }).click()
  await page.locator('[role=option][data-value=fast-model]').click()
  await page.getByRole('radio', { name: 'Low', exact: true }).click()
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page
    .getByRole('button', { name: 'Cancel edit', exact: true })
    .waitFor({ state: 'detached' })
  const edit = await page.evaluate(() => window.requests.at(-1))
  if (
    edit.path !== '/api/tasks/queue' ||
    edit.input.id !== 'task' ||
    edit.input.messageId !== 'queued-message' ||
    edit.input.text !== 'Edited queued input' ||
    edit.input.expectedText !== 'Original queued input'
  )
    throw new Error('Queue editing corrupted the task or message identity: ' + JSON.stringify(edit))
  assert.deepEqual(edit.input.turnSettings, {
    provider: 'codex',
    model: 'fast-model',
    reasoning: 'low',
  })
  assert.equal(edit.input.expectedTurnSettings, null)
  // Duplicate leaves the composer alone. Durable journal retry identity is covered in protocol tests; this fixture mocks requests before that layer.
  const triggerDuplicate = async () => {
    await ensureActivityExpanded()
    const more = page.getByRole('button', {
      name: 'More actions for queued message 1',
      exact: true,
    })
    await more.focus()
    await more.click()
    await page.getByRole('menuitem', { name: 'Duplicate queued message 1', exact: true }).click()
  }
  const draftBeforeDuplicate = await input.inputValue()
  await page.evaluate(() => {
    window.failDuplicate = true
  })
  await triggerDuplicate()
  await page.getByRole('alert').filter({ hasText: 'Duplicate failed' }).waitFor()
  const duplicateId = await page.evaluate(() => window.requests.at(-1).input.duplicateMessageId)
  assert.ok(duplicateId)
  await page.evaluate(() => {
    window.failDuplicate = false
  })
  await triggerDuplicate()
  await page.waitForFunction(() => !document.querySelector('[role="alert"]'))
  const retriedCandidateId = await page.evaluate(
    () => window.requests.at(-1).input.duplicateMessageId,
  )
  assert.ok(retriedCandidateId)
  assert.notEqual(retriedCandidateId, duplicateId)
  await triggerDuplicate()
  await page.waitForFunction(
    (id) => window.requests.at(-1).input.duplicateMessageId !== id,
    retriedCandidateId,
  )
  assert.equal(await input.inputValue(), draftBeforeDuplicate)

  // Exercise native desktop drag events through the real queue/composer boundary.
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      queue: [
        { id: 'first', role: 'user', text: 'First queued request' },
        { id: 'second', role: 'user', text: 'Second queued request' },
        { id: 'third', role: 'user', text: 'Third queued request' },
        { id: 'fourth', role: 'user', text: 'Fourth queued request' },
      ],
    })),
  )
  const queued = page.locator('[aria-label="Queued follow-ups"]')
  const drag = async (from, to, edge) => {
    const target = queued.locator('li').nth(to - 1)
    const bounds = await target.boundingBox()
    await page
      .getByRole('button', { name: `Drag queued message ${from} to reorder`, exact: true })
      .dragTo(target, { targetPosition: { x: 20, y: edge === 'before' ? 2 : bounds.height - 2 } })
  }
  const queueOrder = () =>
    page.evaluate(() => window.current.queue.map((message) => message.id).join(','))
  const moves = () =>
    page.evaluate(() =>
      window.requests.filter(
        (request) => request.path === '/api/tasks/queue' && request.input.action === 'move',
      ),
    )
  await drag(3, 1, 'before')
  if ((await queueOrder()) !== 'third,first,second,fourth')
    throw Error('Dragging to the first position failed')
  await drag(1, 4, 'after')
  if ((await queueOrder()) !== 'first,second,fourth,third')
    throw Error('Dragging to the end failed')
  await drag(4, 1, 'after')
  if ((await queueOrder()) !== 'first,third,second,fourth')
    throw Error('Dragging to a middle position failed')
  const moveRequests = await moves()
  if (
    moveRequests.length !== 3 ||
    moveRequests[0].input.beforeMessageId !== 'first' ||
    moveRequests[1].input.beforeMessageId !== null ||
    moveRequests[2].input.beforeMessageId !== 'second'
  )
    throw Error(
      'Drag sorting did not use one atomic request per drop: ' + JSON.stringify(moveRequests),
    )
  await drag(2, 1, 'after')
  if ((await moves()).length !== 3) throw Error('Dropping in the same position sent a mutation')
  await page.evaluate(() => {
    window.failMove = true
  })
  await drag(3, 1, 'before')
  await page.getByRole('alert').filter({ hasText: 'Move rejected' }).waitFor()
  if ((await queueOrder()) !== 'first,third,second,fourth')
    throw Error('Failed move changed the visible queue')
  await page.evaluate(() => {
    window.failMove = false
  })
  await page
    .getByRole('button', { name: 'Drag queued message 1 to reorder', exact: true })
    .dragTo(input)
  if ((await moves()).length !== 4) throw Error('Canceled drag sent a mutation')
  assert.equal(await page.getByRole('button', { name: 'Pause queue', exact: true }).count(), 1)
  const openMore2 = async () => {
    const more = queued.getByRole('button', {
      name: 'More actions for queued message 2',
      exact: true,
    })
    await more.focus()
    await more.click()
  }
  await page.evaluate(() => {
    window.sendNowSupported = true
    window.setTask((task) => ({ ...task, status: 'running', activeRunId: 'test-turn' }))
  })
  await ensureActivityExpanded()
  await openMore2()
  await page.getByRole('menuitem', { name: 'Send queued message 2 immediately' }).click()
  await page.waitForFunction(() => window.requests.at(-1)?.input?.action === 'send-now')
  assert.equal(await page.evaluate(() => window.requests.at(-1).input.messageId), 'third')
  assert.equal(await page.evaluate(() => window.requests.at(-1).input.runId), 'test-turn')
  await openMore2()
  assert.equal(await page.getByRole('menuitem', { name: /Move queued message 2/ }).count(), 2)
  await page.getByRole('menuitem', { name: 'Pause queued message 2', exact: true }).click()
  await page.waitForFunction(() => window.current.queue[1].paused === true)
  assert.equal(
    await queued.getByRole('img', { name: 'Waiting behind paused message 2', exact: true }).count(),
    2,
  )
  assert.equal(await page.evaluate(() => window.current.queue[1].paused), true)
  assert.equal(await page.evaluate(() => window.current.queue[0].paused ?? false), false)
  await openMore2()
  await page.getByRole('menuitem', { name: 'Resume queued message 2', exact: true }).click()
  await page.waitForFunction(() => !window.current.queue[1].paused)
  await openMore2()
  await page.getByRole('menuitem', { name: 'Pause queued message 2', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await queued.getByRole('img', { name: /Waiting behind paused message/ }).count(), 0)
  const keyboardHandle = queued.getByRole('button', {
    name: 'Drag queued message 3 to reorder',
    exact: true,
  })
  await keyboardHandle.focus()
  await page.keyboard.press('ArrowUp')
  await page.waitForFunction(
    () => window.current.queue.map((item) => item.id).join(',') === 'first,second,third,fourth',
  )

  await page.evaluate(() => window.setTask((task) => ({ ...task, queue: [] })))
  await input.fill('Keep the chosen model')
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      draftTurnSettings: { provider: 'codex', model: 'fast-model', reasoning: 'low' },
    })),
  )
  await page.getByRole('button', { name: 'More message actions', exact: true }).click()
  assert.equal(await page.getByRole('menuitem', { name: 'Fork', exact: true }).isDisabled(), true)
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.setTask((task) => ({ ...task, draftTurnSettings: null })))
  await submit('Fork continuation', 'Fork')
  const forkId = await page.evaluate(() => window.requests.at(-1).input.forkId)
  await respond(true)
  if ((await input.inputValue()) !== 'Fork continuation')
    throw new Error('Fork failure lost the draft')
  await submit('Fork continuation', 'Fork')
  if ((await page.evaluate(() => window.requests.at(-1).input.forkId)) !== forkId)
    throw new Error('Fork retry changed identity')
  await respond()
  await page.waitForFunction(() => window.navigations.length === 1)
  if ((await input.inputValue()) !== '') throw new Error('Accepted fork did not clear composer')
  const forkRequest = await page.evaluate(() => window.requests.at(-1))
  if (
    forkRequest.path !== '/api/tasks/start-fork' ||
    forkRequest.input.id !== 'task' ||
    forkRequest.input.text !== 'Fork continuation'
  )
    throw new Error('Incorrect fork request')
  if ((await page.evaluate(() => window.navigations[0].entityId)) !== forkId)
    throw new Error('Fork did not open the new thread')
  await page.evaluate(() => {
    window.setTask((task) => ({
      ...task,
      queue: [{ id: 'server-queued', role: 'user', text: 'Accepted queue item', createdAt: '' }],
    }))
    window.setPendingQueue([
      {
        taskId: 'task',
        state: 'saved',
        destination: 'queue',
        message: { id: 'saved-queued', role: 'user', text: 'Saved queue item' },
      },
      {
        taskId: 'task',
        state: 'sending',
        destination: 'queue',
        message: { id: 'sending-queued', role: 'user', text: 'Sending queue item' },
      },
    ])
  })
  await ensureActivityExpanded()
  await page.getByText('Saved queue item', { exact: true }).waitFor()
  await page.getByText('Sending queue item', { exact: true }).waitFor()
  for (const index of [2, 3]) {
    for (const name of [
      `Drag queued message ${index} to reorder`,
      `Edit queued message ${index}`,
      `Steer with queued message ${index}`,
      `Cancel queued message ${index} and return it to the composer`,
      `More actions for queued message ${index}`,
    ])
      if (!(await page.getByRole('button', { name, exact: true }).isDisabled()))
        throw new Error('Unconfirmed queue item exposed an authoritative action: ' + name)
  }
  assert.equal(
    await page
      .getByRole('button', { name: 'Drag queued message 1 to reorder', exact: true })
      .isDisabled(),
    true,
  )
  if (await page.getByRole('button', { name: 'Edit queued message 1', exact: true }).isDisabled())
    throw new Error('Accepted queue item lost its actions')
  await page.evaluate(() => {
    window.setTask((task) => ({ ...task, status: 'review', archived: true, queue: [] }))
    window.setPendingQueue([])
  })
  await input.fill('Reopen on send')
  if (!(await page.evaluate(() => window.current.archived)))
    throw new Error('Typing reopened the settled thread')
  await submit('Reopen on send')
  const reopeningId = await page.evaluate(() => window.pending.message.id)
  await respond(true)
  if (
    !(await page.evaluate(() => window.current.archived)) ||
    (await input.inputValue()) !== 'Reopen on send'
  )
    throw new Error('Rejected send changed settlement or lost draft')
  await page.locator('button[type=submit]').click()
  await page.waitForFunction(() => window.response !== null)
  if ((await page.evaluate(() => window.pending.message.id)) !== reopeningId)
    throw new Error('Reopening retry changed identity')
  await respond()
  // The runtime snapshot owns the transition; the composer must not issue a reopen PATCH.
  await page.evaluate(() => window.setTask((task) => ({ ...task, archived: false })))
  await acknowledge('queue')
  if (
    await page.evaluate(() =>
      window.requests.some(
        (request) => request.path === '/api/workspace' && request.input.changes?.archived,
      ),
    )
  )
    throw new Error('Composer reopened before message acceptance')
  const mainRequestsBeforeAside = await page.evaluate(
    () =>
      window.requests.filter((request) =>
        ['/api/tasks/message', '/api/tasks/steer', '/api/tasks/start-fork'].includes(request.path),
      ).length,
  )
  // Ask on side turns the current draft into a draft agent side chat, leaving attachments. It
  // never runs the child or the main composer.
  await page.evaluate(() => {
    window.setTask((task) => ({
      ...task,
      archived: false,
      draftAttachments: [{ id: 'keep', name: 'keep.txt', type: 'text/plain' }],
    }))
  })
  await input.fill('Explain this worktree')
  assert.equal(
    await page.getByRole('button', { name: 'Ask a side question (⌘/Ctrl+;)', exact: true }).count(),
    0,
  )
  const askSide = () =>
    page.evaluate(() =>
      window.dispatchEvent(
        new CustomEvent('dovo:ask-side-question', { detail: 'task', cancelable: true }),
      ),
    )
  const creates = () =>
    page.evaluate(() =>
      window.requests.filter((request) => request.path === '/api/tasks/side-thread/create'),
    )
  await askSide()
  await page.waitForFunction(() => typeof window.sideSaved === 'function')
  if ((await input.inputValue()) !== 'Explain this worktree')
    throw Error('Side chat draft cleared before the side chat was created')
  // An uncertain response is retried with the same child id, so it cannot create two side chats.
  await page.evaluate(() => {
    window.sideLost()
    window.sideSaved = null
  })
  await page.getByText('Side chat response lost', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), 'Explain this worktree')
  await askSide()
  await page.waitForFunction(() => typeof window.sideSaved === 'function')
  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent('dovo:ask-side-question', { detail: 'task', cancelable: true }),
    )
    window.sideSaved()
    window.sideSaved = null
  })
  await page.waitForFunction(() => window.asides.length > 0)
  if ((await input.inputValue()) !== '') throw Error('Side chat did not consume the main draft')
  const [lost, created] = await creates()
  if (
    !created ||
    created.input.id !== 'task' ||
    created.input.objective !== 'Explain this worktree' ||
    !created.input.childId ||
    created.input.childId !== lost.input.childId
  )
    throw Error('Side chat retry went to the wrong destination or changed its child id')
  assert.equal((await creates()).length, 2, 'Duplicate side chat creation')
  assert.equal(await page.evaluate(() => window.asides.at(-1)), `side-${created.input.childId}`)
  if (
    !(await page.evaluate(() => window.current.draftAttachments.some((file) => file.id === 'keep')))
  )
    throw Error('Side chat consumed attachments')
  if (
    await page.evaluate(() =>
      window.requests.some((request) => request.path.startsWith('/api/tasks/side-chat/')),
    )
  )
    throw Error('Ask on side used the legacy read-only side chat')
  // Saving a side chat must not clear an edit made away from and back to the same text.
  await input.fill('Keep this new edit')
  await askSide()
  await page.waitForFunction(() => typeof window.sideSaved === 'function')
  await input.fill('An intervening edit')
  await input.fill('Keep this new edit')
  await page.evaluate(() => {
    window.sideSaved()
    window.sideSaved = null
  })
  await page.waitForFunction(() => window.asides.length > 1)
  assert.equal(await input.inputValue(), 'Keep this new edit')
  const [, , second] = await creates()
  if (second.input.childId === created.input.childId)
    throw Error('A new side chat reused the previous child id')
  const saves = (await creates()).length
  await input.fill('')
  await askSide()
  if ((await page.evaluate(() => window.asides.at(-1))) !== null)
    throw Error('Empty composer did not open side chats')
  if ((await creates()).length !== saves) throw Error('Empty composer created a side chat')
  await input.fill('Keep after side save failure')
  await page.evaluate(() => {
    window.failSideSave = true
  })
  await askSide()
  await page.getByText('Side save failed', { exact: true }).waitFor()
  if (
    (await page.evaluate(
      () =>
        window.requests.filter((request) =>
          ['/api/tasks/message', '/api/tasks/steer', '/api/tasks/start-fork'].includes(
            request.path,
          ),
        ).length,
    )) !== mainRequestsBeforeAside
  )
    throw Error('Side-chat controls also submitted the main composer')
  if ((await input.inputValue()) !== 'Keep after side save failure')
    throw Error('Failed side save lost main draft')
  await page.evaluate(() =>
    window.setTask((task) => ({ ...task, archived: true, archivedAt: '2026-10-15T00:00:00Z' })),
  )
  await page.waitForFunction(() => document.querySelector('textarea').disabled)
  if (!(await page.locator('button[type=submit]').isDisabled()))
    throw new Error('Archived thread can send without restoration')
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      archived: false,
      archivedAt: undefined,
      queue: [{ id: 'tabbed', role: 'user', text: 'Keep this queued edit' }],
      nativeTodos: [
        { text: 'Verify the composer', status: 'in-progress' },
        { text: 'Done step', status: 'completed' },
      ],
    })),
  )
  const queueAnnouncement = page.locator('[aria-label="Composer activity"] [role="status"]')
  assert.equal(await queueAnnouncement.textContent(), '1 queued message')
  assert.equal(await queueAnnouncement.getAttribute('aria-live'), 'polite')
  assert.equal(await queueAnnouncement.getAttribute('aria-atomic'), 'true')
  await ensureActivityExpanded()
  const queueTab = page.getByRole('tab', { name: /Queue/ })
  const checklistTab = page.getByRole('tab', { name: /Checklist/ })
  await queueTab.waitFor()
  await queueTab.click()
  await page
    .getByRole('listitem', { name: 'Queued message 1 of 1, not sent', exact: true })
    .waitFor()
  assert.equal(await queueTab.textContent(), 'Queue1')
  assert.equal(await checklistTab.textContent(), 'Checklist1/2')
  await page.evaluate(() =>
    window.setTask((task) => ({ ...task, queuePaused: true, status: 'completed' })),
  )
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Composer activity"] [role="status"]')?.textContent ===
      '1 queued message, 1 paused',
  )
  assert.equal(await queueAnnouncement.textContent(), '1 queued message, 1 paused')
  await ensureActivityExpanded()
  await queueTab.waitFor()
  await checklistTab.waitFor()
  assert.equal(await queueTab.locator('svg').count(), 1)
  assert.equal(await checklistTab.locator('svg').count(), 1)
  await page.evaluate(() =>
    window.setTask((task) => ({ ...task, queuePaused: false, status: 'running' })),
  )
  await ensureActivityExpanded()
  await queueTab.click()
  await page.locator('li[aria-label^="Queued message 1 of"]').hover()
  await page.getByRole('button', { name: 'Edit queued message 1', exact: true }).click()
  const queuedEdit = page.getByRole('textbox', { name: 'Message', exact: true })
  await queuedEdit.fill('Unsaved queue edit')
  await ensureActivityExpanded()
  await checklistTab.click()
  await page.getByRole('list', { name: 'Checklist items' }).waitFor()
  assert.equal(await queuedEdit.isVisible(), true)
  assert.equal(await checklistTab.getAttribute('aria-selected'), 'true')
  await queueTab.click()
  assert.equal(await queueTab.getAttribute('aria-selected'), 'true')
  assert.equal(await queuedEdit.inputValue(), 'Unsaved queue edit')
  await page.evaluate(() =>
    window.setInputs({
      questions: [{ id: 'foreign', taskId: 'other', prompt: {} }],
      approvals: [],
    }),
  )
  assert.equal(await queuedEdit.isVisible(), true)
  await page.evaluate(() =>
    window.setInputs({
      questions: [{ id: 'question', taskId: 'task', prompt: { blocking: false } }],
      approvals: [],
    }),
  )
  await page.getByRole('button', { name: 'Collapse composer activity', exact: true }).waitFor()
  assert.equal(await queuedEdit.isVisible(), true)
  await queueTab.click()
  assert.equal(await queuedEdit.inputValue(), 'Unsaved queue edit')
  await page.evaluate(() =>
    window.setInputs({
      questions: [{ id: 'question', taskId: 'task', prompt: { blocking: false } }],
      approvals: [],
    }),
  )
  assert.equal(await queuedEdit.isVisible(), true)
  await page.evaluate(() =>
    window.setInputs({
      questions: [{ id: 'question', taskId: 'task', prompt: { blocking: false } }],
      approvals: [{ id: 'approval', taskId: 'task', title: 'Run tests', detail: '{}' }],
    }),
  )
  await page.getByRole('button', { name: 'Collapse composer activity', exact: true }).waitFor()
  assert.equal(await queuedEdit.inputValue(), 'Unsaved queue edit')
  await page.evaluate(() => window.setInputs({ questions: [], approvals: [] }))
  assert.equal(await queuedEdit.isVisible(), true)
  await page.evaluate(() => window.setTask((task) => ({ ...task, queue: [] })))
  await ensureActivityExpanded()
  if (await checklistTab.count()) await checklistTab.click()
  await page.getByRole('list', { name: 'Checklist items' }).waitFor()
  assert.equal(await queuedEdit.inputValue(), 'Unsaved queue edit')
  await page
    .getByText('This message already started or was removed. Your edit is kept in the composer.', {
      exact: true,
    })
    .waitFor()
  await page.getByRole('button', { name: 'Cancel edit', exact: true }).click()
  await ensureActivityExpanded()
  if (await checklistTab.count()) await checklistTab.click()
  await page.getByRole('list', { name: 'Checklist items' }).waitFor()
  const clear = page.getByRole('button', { name: 'Clear checklist', exact: true })
  const confirmClear = page.getByRole('button', { name: 'Confirm clear checklist', exact: true })
  const clearRequests = () =>
    page.evaluate(() =>
      window.requests.filter((request) => request.path === '/api/tasks/checklist/clear'),
    )
  await clear.click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal((await clearRequests()).length, 0)
  await page.evaluate(() => window.setConnected(false))
  await page.getByRole('button', { name: 'Clear checklist', exact: true, disabled: true }).waitFor()
  assert.equal(await clear.isDisabled(), true)
  await page.evaluate(() => {
    window.setConnected(true)
    window.failClear = true
  })
  await clear.click()
  await confirmClear.click()
  await page.getByRole('alert').filter({ hasText: 'Clear failed' }).waitFor()
  assert.equal(await page.getByRole('list', { name: 'Checklist items' }).isVisible(), true)
  await page.evaluate(() => {
    window.failClear = false
  })
  await clear.click()
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      nativeTodos: [...task.nativeTodos, { text: 'Added during confirmation', status: 'pending' }],
    })),
  )
  await confirmClear.click()
  await page.getByRole('alert').filter({ hasText: 'The checklist changed' }).waitFor()
  await page.getByText('Added during confirmation', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.holdClear = true
  })
  await clear.click()
  const draftBeforeClear = await input.inputValue()
  await confirmClear.click()
  await page.getByRole('button', { name: 'Clearing…', exact: true }).waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'Clearing…', exact: true }).isDisabled(),
    true,
  )
  await page.evaluate(() => window.finishClear())
  await page.getByRole('list', { name: 'Checklist items' }).waitFor({ state: 'detached' })
  assert.equal(await input.inputValue(), draftBeforeClear)
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      queue: [{ id: 'keep-queue', role: 'user', text: 'Preserve queued message' }],
      nativeTodos: [{ text: 'Clear this step', status: 'pending' }],
    })),
  )
  await ensureActivityExpanded()
  await page.getByRole('tab', { name: /Queue/ }).click()
  await page.locator('li[aria-label^="Queued message 1 of"]').hover()
  await page.getByRole('button', { name: 'Edit queued message 1', exact: true }).click()
  await queuedEdit.fill('Keep edit after clearing checklist')
  await ensureActivityExpanded()
  await page.getByRole('tab', { name: /Checklist/ }).click()
  await clear.click()
  await confirmClear.click()
  await page.evaluate(() => window.finishClear())
  await queuedEdit.waitFor()
  assert.equal(await queuedEdit.inputValue(), 'Keep edit after clearing checklist')
  assert.equal(await page.getByRole('button', { name: 'Clear checklist', exact: true }).count(), 0)
  assert.equal(await page.evaluate(() => window.current.queue[0].text), 'Preserve queued message')

  await page.getByRole('button', { name: 'Cancel edit', exact: true }).click()
  await input.fill('Preserve my draft')
  await page.evaluate(() => window.setFull(true))
  await ensureActivityExpanded()
  await page.locator('li[aria-label^="Queued message 1 of"]').hover()
  await page.getByRole('button', { name: 'Edit queued message 1', exact: true }).click()
  await input.fill('Use the full composer')
  await page.getByRole('button', { name: 'Choose agent and model', exact: true }).click()
  await page.getByRole('button', { name: 'Custom configurations', exact: true }).waitFor()
  await page.locator('[role=option][data-value=large-model]').click()
  await page.getByRole('radio', { name: 'High', exact: true }).click()
  await page.getByRole('radio', { name: /Fast/, exact: false }).click()
  await page.getByRole('button', { name: 'Configure thread permissions', exact: true }).click()
  await page.locator('[role=menuitemradio][data-value=full-access]').click()
  assert.equal(await input.inputValue(), 'Use the full composer')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page
    .getByRole('button', { name: 'Cancel edit', exact: true })
    .waitFor({ state: 'detached' })
  const fullEdit = await page.evaluate(() => window.requests.at(-1).input)
  assert.equal(fullEdit.turnSettings.harness.permission, 'full-access')
  assert.equal(fullEdit.turnSettings.harness.serviceTier, 'priority')
  assert.equal(fullEdit.turnSettings.harness.reasoning, 'high')
  assert.equal(fullEdit.expectedText, 'Preserve queued message')
  assert.equal(await input.inputValue(), 'Preserve my draft')
  assert.equal(await page.evaluate(() => window.current.harness ?? null), null)
  // Multiple approval requests require focus on the intended card and use button payloads.
  await page.evaluate(() =>
    window.setInputs({
      questions: [],
      approvals: [
        { id: 'approve-one', taskId: 'task', title: 'Apply changes', detail: 'First' },
        { id: 'approve-two', taskId: 'task', title: 'Run command', detail: 'Second' },
      ],
    }),
  )
  await page.locator('[data-approval-id="approve-two"]').waitFor()
  const approvalsBefore = await page.evaluate(
    () => window.requests.filter((item) => item.path === '/api/approvals').length,
  )
  await input.focus()
  await page.keyboard.press('y')
  await page.locator('body').evaluate((body) => {
    body.tabIndex = -1
    body.focus()
  })
  await page.keyboard.press('n')
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((item) => item.path === '/api/approvals').length,
    ),
    approvalsBefore,
  )
  await page.locator('[data-approval-id="approve-two"]').focus()
  await page.keyboard.press('y')
  await page.waitForFunction(
    (count) =>
      window.requests.filter((item) => item.path === '/api/approvals').length === count + 1,
    approvalsBefore,
  )
  assert.deepEqual(await page.evaluate(() => window.requests.at(-1).input), {
    id: 'approve-two',
    allow: true,
    decision: 'approve',
  })
  await page.locator('[data-approval-id="approve-one"]').focus()
  await page.keyboard.press('n')
  await page.waitForFunction(
    (count) =>
      window.requests.filter((item) => item.path === '/api/approvals').length === count + 2,
    approvalsBefore,
  )
  assert.deepEqual(await page.evaluate(() => window.requests.at(-1).input), {
    id: 'approve-one',
    allow: false,
    decision: 'deny',
  })
  // Requests never take focus or consume keys from an empty composer.
  const savedDraft = await input.inputValue()
  await input.fill('')
  await input.press('Enter')
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((item) => item.path === '/api/approvals').length,
    ),
    approvalsBefore + 2,
  )
  await page.evaluate(() =>
    window.setInputs({
      questions: [],
      approvals: [{ id: 'empty-enter', taskId: 'task', title: 'Approve with Enter', detail: '' }],
    }),
  )
  await page.locator('[data-approval-id="empty-enter"]').waitFor()
  await input.fill('Keep this text')
  await input.press('Enter')
  await input.fill('')
  for (const key of ['Shift+Enter', 'Alt+Enter', 'Control+Enter']) await input.press(key)
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((item) => item.path === '/api/approvals').length,
    ),
    approvalsBefore + 2,
  )
  await input.press('Enter')
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((item) => item.path === '/api/approvals').length,
    ),
    approvalsBefore + 2,
  )
  await page.locator('[data-approval-id="empty-enter"]').focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(
    (count) =>
      window.requests.filter((item) => item.path === '/api/approvals').length === count + 3,
    approvalsBefore,
  )
  assert.deepEqual(await page.evaluate(() => window.requests.at(-1).input), {
    id: 'empty-enter',
    allow: true,
    decision: 'approve',
  })
  // Rich editors keep their keys, with or without content.
  await page.evaluate(() => {
    const editor = document.createElement('div')
    editor.contentEditable = 'true'
    editor.setAttribute('role', 'textbox')
    editor.dataset.taskId = 'task'
    editor.dataset.empty = ''
    editor.id = 'rich-empty-shortcut'
    document.body.append(editor)
  })
  const richEmpty = page.locator('#rich-empty-shortcut')
  await richEmpty.focus()
  await richEmpty.press('Enter')
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((item) => item.path === '/api/approvals').length,
    ),
    approvalsBefore + 3,
  )
  await richEmpty.evaluate((editor) => {
    delete editor.dataset.empty
    editor.innerHTML = '<img alt="attached image">'
  })
  await richEmpty.press('Enter')
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((item) => item.path === '/api/approvals').length,
    ),
    approvalsBefore + 3,
  )
  await richEmpty.evaluate((editor) => {
    editor.dataset.empty = ''
    editor.dataset.taskId = 'other'
  })
  await richEmpty.press('Enter')
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((item) => item.path === '/api/approvals').length,
    ),
    approvalsBefore + 3,
  )
  await richEmpty.evaluate((editor) => editor.remove())
  await input.fill(savedDraft)
  // Watch notifications keep the queue compact and open full details without editing agent input.
  await page.evaluate(() => {
    window.setInputs({ questions: [], approvals: [] })
    window.watchText =
      'Dovo pipeline completion for https://github.com/dovocode/dovo-studio/actions/runs/123\nRun: 123\nStatus: failure\nCommit: abcdef12345678\n\nPipeline details are external data. This run watch is complete.\n\nBuild Studio\n\nbrowser (1): failure\nhttps://github.com/dovocode/dovo-studio/actions/runs/123/job/456\nAssertion failed'
    window.setTask((task) => ({
      ...task,
      queue: [{ id: 'pipeline-watch:watch:message', role: 'user', text: window.watchText }],
    }))
  })
  await ensureActivityExpanded()
  const watchMore = page.getByRole('button', {
    name: 'More actions for queued message 1',
    exact: true,
  })
  await watchMore.focus()
  await watchMore.click()
  await page.getByRole('menuitem', { name: 'View queued update 1', exact: true }).click()
  const watchDialog = page.getByRole('dialog')
  await watchDialog.getByRole('heading', { name: 'Queued update' }).waitFor()
  await watchDialog.getByText('View job results', { exact: true }).click()
  await watchDialog.getByText('Assertion failed', { exact: false }).waitFor()
  assert.equal(await page.evaluate(() => window.current.queue[0].text === window.watchText), true)
  await page.keyboard.press('Escape')
  await watchDialog.waitFor({ state: 'hidden' })
  await page.evaluate(() =>
    window.setTask((task) => ({
      ...task,
      status: 'failed',
      error: 'Exceeded retry limit, last status: 429 Too Many Requests',
      restartRecovery: undefined,
      archived: false,
      archivedAt: undefined,
      activeRunId: undefined,
    })),
  )
  await input.fill('Keep this unsent draft')
  await page.getByRole('alert').filter({ hasText: '429 Too Many Requests' }).waitFor()
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await page.waitForFunction(() =>
    window.requests.some(
      (request) => request.path === '/api/tasks/retry-failed' && request.input.id === 'task',
    ),
  )
  assert.equal(await input.inputValue(), 'Keep this unsent draft')
  assert.equal(await page.evaluate(() => window.current.queue[0].text === window.watchText), true)
  await page.evaluate(() => window.setConnected(false))
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('button')).some(
      (button) => button.textContent.trim() === 'Retry' && button.disabled,
    ),
  )
  await page.evaluate(() => {
    window.setConnected(true)
    window.setTask((task) => ({ ...task, status: 'running', error: undefined }))
  })
  await page.getByRole('button', { name: 'Retry', exact: true }).waitFor({ state: 'hidden' })
  // Use production CSS to check action visibility and geometry, beyond queue dispatch behavior.

  await page.evaluate(() => {
    document.documentElement.classList.add('dark')
    window.setTask((task) => ({
      ...task,
      activeRunId: 'run',
      queue: [
        { id: 'compact-1', role: 'user', text: 'Verify the queue and checklist layout' },
        { id: 'compact-2', role: 'user', text: 'Keep Steer in the same place on hover' },
      ],
      nativeTodos: [
        { text: 'Match the reference card', status: 'completed' },
        { text: 'Verify hover controls', status: 'in-progress' },
        { text: 'Ship the update', status: 'pending' },
      ],
    }))
  })
  const screenshotPath = process.env.DOVO_COMPOSER_SCREENSHOTS
  if (screenshotPath) mkdirSync(screenshotPath, { recursive: true })
  await ensureActivityExpanded()
  await page.getByRole('tab', { name: /Queue/ }).click()
  for (const [width, panelWidth] of [[900], [480], [320], [900, 320]]) {
    await page.setViewportSize({ width, height: 800 })
    await queued.evaluate((element, panelWidth) => {
      element.style.width = panelWidth ? `${panelWidth}px` : ''
      element.style.maxWidth = panelWidth ? '100%' : ''
    }, panelWidth)
    await input.focus()
    await page.mouse.move(width - 1, 799)
    const row = queued.getByRole('listitem').first()
    const steer = row.getByRole('button', { name: 'Steer with queued message 1', exact: true })
    const edit = row.getByRole('button', { name: 'Edit queued message 1', exact: true })
    await page.waitForFunction(
      () => getComputedStyle(document.querySelector('[data-queue-actions]')).opacity === '0',
    )
    const preview = await row.locator('[data-queue-preview]').last().boundingBox()
    assert.ok(preview.width > 40, 'Hidden queue controls consumed the message preview')
    const remove = row.getByRole('button', { name: 'Remove queued message 1', exact: true })
    assert.equal(await remove.evaluate((el) => el.checkVisibility({ opacityProperty: true })), true)
    const removeBefore = await remove.boundingBox()
    const before = await steer.boundingBox()
    assert.equal(await steer.evaluate((el) => getComputedStyle(el).opacity), '1')
    await row.hover()
    await page.waitForFunction(
      () => getComputedStyle(document.querySelector('[data-queue-actions]')).opacity === '1',
    )
    assert.deepEqual(await steer.boundingBox(), before, 'Steer moved when queue actions appeared')
    assert.deepEqual(await remove.boundingBox(), removeBefore)
    await remove.click({ trial: true })
    const rowBounds = await row.boundingBox()
    assert.ok(
      before.x + before.width <= rowBounds.x + rowBounds.width,
      'Steer overflowed the queue row',
    )
    await page.mouse.move(width - 1, 799)
    await edit.focus()
    await page.waitForFunction(
      () => getComputedStyle(document.querySelector('[data-queue-actions]')).opacity === '1',
    )
    assert.deepEqual(
      await steer.boundingBox(),
      before,
      'Steer moved when queue actions received keyboard focus',
    )
    await input.focus()
    await page.mouse.move(width - 1, 799)
    await page.waitForFunction(
      () => getComputedStyle(document.querySelector('[data-queue-actions]')).opacity === '0',
    )
    if (screenshotPath)
      await page.screenshot({ path: screenshotPath + '/desktop-queue-' + width + '.png' })
  }
  await queued.evaluate((element) => {
    element.style.width = ''
    element.style.maxWidth = ''
  })
  await page.getByRole('tab', { name: /Checklist/ }).click()
  if (screenshotPath) await page.screenshot({ path: screenshotPath + '/desktop-checklist.png' })
  await page.getByRole('tab', { name: /Queue/ }).click()
  await queued.getByRole('listitem').first().hover()
  await page.locator('li[aria-label^="Queued message 1 of"]').hover()
  await page.getByRole('button', { name: 'Edit queued message 1', exact: true }).click()
  assert.equal(await input.inputValue(), 'Verify the queue and checklist layout')
  await page.getByRole('button', { name: 'Cancel edit', exact: true }).click()
  await page.evaluate(() => {
    localStorage.clear()
    window.setTask((task) => ({
      ...task,
      status: 'draft',
      activeRunId: undefined,
      messages: [],
      queue: [],
      draft: '',
      draftAttachments: [],
      draftTurnSettings: undefined,
    }))
    window.pending = null
    window.requests = []
  })
  await remount()
  // A snapshot from another client can change the draft while upload preparation waits.
  await page.evaluate(() => {
    window.attachmentState = {
      canSubmitWhileUploading: true,
      waitForUploads: () => new Promise((resolve) => (window.finishUpload = resolve)),
    }
    window.setTask((task) => ({ ...task, draft: '' }))
  })
  await input.fill('Before upload preparation')
  await page.waitForFunction(() => window.current.draft === 'Before upload preparation')
  await page.locator('button[type=submit]').click()
  await page.waitForFunction(() => typeof window.finishUpload === 'function')
  await page.evaluate(() =>
    window.setTask((task) => ({ ...task, draft: 'New draft from another client' })),
  )
  await page.waitForFunction(() => window.current.draft === 'New draft from another client')
  await page.evaluate(() => window.finishUpload())
  await page.waitForFunction(() => window.pending?.state === 'failed')
  assert.equal(await input.inputValue(), 'New draft from another client')
  assert.equal(
    await page.evaluate(() =>
      window.requests.some((request) => request.path === '/api/tasks/message'),
    ),
    false,
  )
  if (errors.length) throw new Error(errors.join('\n'))
  console.log(
    'Desktop single-use code references across remount/delete/send, send, queue, steer, response-before-snapshot, snapshot-before-response, failed-send draft recovery, stable retry IDs and queued-message removal and in-place queue editing, desktop drag sorting, fork dispatch, draft agent side chats with stable retry ids, hover/focus queue actions, readable previews and fixed Steer geometry at 320/480/900px passed.',
  )
}
