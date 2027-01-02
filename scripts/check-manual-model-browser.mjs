import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const resolveDir = new URL('../packages/studio-ui/', import.meta.url).pathname
const mocks = {
  './dialogs/task-search-dialog':
    'export const TaskSearchDialog=()=>null,collectLocalStartupDraftEntries=()=>[];',
  './bot-create-dialog': 'export const BotCreateDialog=()=>null;',
  './race/model-race-dialog': 'export const ModelRaceDialog=()=>null;',
  // Bot settings are covered by check-bots-browser; retain normal-thread model coverage here.
  './bots/bot-settings': 'export const BotSettings=()=>null;',
  './detail/side-thread-changes': 'export const ReviewSideThreadChangesButton=()=>null;',
  '../../detail/side-thread-changes': 'export const ReviewSideThreadChangesButton=()=>null;',
  // Sharing controls have a separate browser suite; this fixture covers model selection.
  '../chat/thread-sharing':
    'export const ThreadSharing=()=>null;export const InlineThreadSuggestions=()=>null;',
  '@dovo/protocol': `export * from '../protocol/src/index';export const watchRuntimeTask=()=>()=>{};`,
  '@dovo/studio-core/state': `export * from '../studio-core/src/runtime/application-state';`,
  '@dovo/studio-core': `export * from '../studio-core/src/skins';export * from '../studio-core/src/shortcuts';export const reducedMotion=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;export {clientScopeKey} from '../client-runtime/src/effects/request-scope';export const useConfirmation=()=>async options=>window.confirmationResponse?.(options)??true;
    export {composerRecoveryKey,createComposerRecovery,composerCaretRecoveryKey,recoverStartupComposer} from '../studio-core/src/workspace/composer-recovery';
    export {DiscoveryCache} from '../client-runtime/src/effects/discovery-cache';
    export {browserModelCatalogCache} from '../studio-core/src/workspace/model-catalog-cache';
    export * from '@dovo/protocol';export {providers} from '../studio-core/src/providers';
    export {createTask,updateTask} from '../studio-core/src/workspace/actions';
    export {TemporaryTaskWorkspace} from '../studio-core/src/workspace/temporary-task';
    export {WorkspaceContext,useWorkspace} from '../studio-core/src/workspace/context';
    export {WorkspaceValueProvider,useWorkspaceSelector,sameWorkspaceFields} from '../studio-core/src/workspace/selector';
    export {useCachedTask} from '../studio-core/src/workspace/use-cached-task';
    export {useTaskWaiting} from '../studio-core/src/use-task-waiting';
    export * from '../studio-core/src/needs-you';
    export {applyQueueOrderOverlay} from '../studio-core/src/composer-queue';
    export {ToastContext,useToast} from '../studio-core/src/toast';
    export {useCodexSessionImport} from '../studio-core/src/use-codex-session-import';
    export const WorkspaceScope=({children})=>children;
    export const useStudioHost=()=>window.host;
    export const readAppPreferences=()=>({shortcutOverrides:{},savedFilterViews:[],taskSort:'priority',taskGrouping:'status',workingSection:true,collapsedThreadSections:['working','waiting','snoozed','settled'],threadInfoSections:{},projectPanelOpen:false,followUp:'queue'});
    export const useAppPreferences=readAppPreferences;
    export const updateAppPreferences=()=>{};
    export const useResolvedTheme=()=> 'dark';
    export {studioSyntaxTheme} from '../studio-core/src/themes';

    export {imageEditorDocument,parseImageEditorResult} from '../client-runtime/src/images/image-editor';
    export {startPolling} from '../client-runtime/src/effects/polling';
    export const useRemoteBrowserProfiles=()=>({profiles:[],busy:false,error:'',save:async()=>{},apply:async()=>{},refresh:async()=>{}});
    export const defaultAppPreferences={};
    export const formatDateTime=value=>value;
  `,
  '../../dialogs/harness-dialog': 'export const HarnessDialog=()=>null;',
  '@dovo/studio-ui': `export const ErrorBoundary=({children})=>children;export {BotAvatar} from '../studio-ui/src/bot-avatar';
export {EmptyState} from '../studio-ui/src/components/empty-state';
export {Card} from '@dovo/web-ui/card';
export {ConversationHistory,useConversationHistory,Conversation,ConversationContent,ConversationScrollButton} from '../studio-ui/src/components/ai-elements/conversation';
export {permissionPolicyUIIssue} from './src/permission-policy-fields';
export const SidebarHeader=()=>null;
export const useSidebarKeyboard=()=>({searchRef:{current:null},onKeyDown:()=>{}});
export {PullRequestIcon,pullRequestIconTone} from '${new URL('../packages/studio-ui/src/pull-request-icon.tsx', import.meta.url).pathname}';
import {useState as useSidebarState} from 'react';export const useLeftSidebar=initial=>useSidebarState(initial);export const useNavigationSidebar=()=>null;export const HeaderContent=({children})=>children;

    export {FileTypeIcon} from '../studio-ui/src/file-tree';
    export {ComposerSettingsControls} from '../studio-ui/src/composer-settings-controls';
    export {useHarnessCatalog} from '../studio-ui/src/harness-catalog';
    export const cn=(...values)=>values.filter(Boolean).join(' ');
    export const useCompactLayout=()=>false;
    const Box=({children})=><div>{children}</div>;
    export const ResizablePanel=Box,ResizablePanelGroup=Box,ResizableHandle=()=>null;
    export const Dialog=({open,children})=>open?<div>{children}</div>:null;
    export {WorkspaceRowContent} from './src/workspace-row-content';
    export const DialogContent=Box,DialogTitle=Box,DialogDescription=Box,DialogHeader=Box,DialogFooter=Box,ComposerWorkspaceBar=Box,MessageResponse=Box;
    export const ModelSettings=()=>null;
    export const ProjectIcon=()=>null;
    export const Badge=({children,...props})=><span {...props}>{children}</span>;
    export {SearchField} from '../studio-ui/src/search-field';export {Button} from '../studio-ui/src/components/ui/button';
    export {Checkbox} from '../studio-ui/src/components/ui/checkbox';
    export const Toggle=({label,checked,onChange})=><button role="switch" aria-label={label} aria-checked={checked} onClick={()=>onChange(!checked)}/>;
    export {Menu,MenuTrigger,MenuContent,MenuItem,MenuSeparator,MenuLabel} from '../studio-ui/src/components/ui/menu';
    export const StudioToastProvider=({children})=>children;
    export {Select,SelectContent,SelectGroup,SelectItem,SelectLabel,SelectTrigger,SelectValue} from '../studio-ui/src/components/ui/select';
    export const IconButton=({children,label,onClick})=><button aria-label={label} onClick={onClick}>{children}</button>;
    export const Input=props=><input {...props}/>;
    export {FormField} from '../studio-ui/src/components/form-field';
    export const Textarea=props=><textarea {...props}/>;
    export const Tooltip=({children})=><>{children}</>;export const TooltipTrigger=({children})=>children;export const TooltipContent=()=>null;
    export const ChoicePicker=({children,onValueChange,...props})=><select {...props} onChange={event=>onValueChange(event.target.value)}>{children}</select>;
    export {ComposerSurface,ComposerSubmit,ComposerTextarea} from '../studio-ui/src/composer-surface';
    export const ContextMenu={Root:Box,Trigger:Box,Content:Box,Label:Box,Sub:Box,SubTrigger:Box,Portal:Box,SubContent:Box,Item:Box};
    export * as DropdownMenu from '../studio-ui/src/components/ui/dropdown-menu';
    export * as Popover from '../studio-ui/src/components/ui/popover';
    export const useHarnessAvailability=()=>({available:new Set(['harness:codex']),loaded:true,loading:false,error:'',claudeAutoLimits:new Map(),sandboxNotes:[],refresh:()=>{}});
  `,
  './use-attachments': `export const useAttachments=task=>({submissionFiles:task.draftAttachments??[],failedUploads:[],canSubmitWhileUploading:false,waitForUploads:async()=>{},files:task.draftAttachments??[],previews:[],uploading:[],busy:false,error:'',upload:()=>{},remove:()=>{}});`,
  './task-row': `export const TaskRow=({task,selected,onSelect})=><button data-row-id={task.id} aria-current={selected?'true':undefined} onClick={onSelect}>{task.title} · {task.status}</button>;`,
  '../detail/task-context-menu':
    'export const TaskContextMenu=({children})=><div>{children}</div>;',
  './detail/resizable-sidebar':
    'export const ResizableSidebar=({children,className,label})=><div data-sidebar={label} className={className}>{children}</div>;',
  './detail/task-project-panel': 'export const TaskProjectPanel=()=>null;',
  './detail/task-header': `export const TaskHeader=({task,toolsControl})=><header data-thread-header={task.id}>{task.title}{toolsControl}</header>;`,
  './detail/task-tools': `export const TaskTools=({onTools})=><button onClick={onTools}>Toggle tools</button>;`,
  '../chat/thread/chat-thread': `export const ChatThread=({task})=><div data-chat-id={task.id}>{task.messages.map(message=><p key={message.id}>{message.text}</p>)}</div>;`,
  '../chat/artifact-open-context': 'export const ArtifactOpenContext=({children})=>children;',
  '../chat/thread/use-task-viewed': 'export const useTaskViewed=()=>({error:null});',
}
for (const [path, names] of [
  ['@dovo/extension-scm/pull-detail', ['PullDetail']],
  ['@dovo/extension-scm/projects', ['ProjectsMenu']],
  ['./detail/task-agents', ['TaskAgents']],
  ['./detail/native-agent-thread', ['NativeAgentThread']],
  ['./detail/linked-projects', ['LinkedProjects']],
  ['./chat/artifacts', ['ThreadArtifacts']],
  ['./browser/browser-pane', ['BrowserPane', 'DevicesPane']],
  ['./detail/mini-player', ['MiniPlayerHost']],
  ['../detail/mini-player', ['MiniPlayerHost']],
  ['./review/review-pane', ['ReviewPane']],
  ['./detail/task-files', ['TaskFiles']],
  ['./terminal/terminal-dock', ['TerminalDock']],
  ['@dovo/extension-runtime/remote-desktop-viewer', ['RemoteDesktopViewer']],
  ['./task-creation/project-selection-dialog', ['ProjectSelectionDialog']],
  ['./chat/thread/side-question', ['SideQuestion']],
  ['../chat/composer/composer-activity', ['ComposerActivity']],
  ['../chat/thread/task-questions', ['TaskQuestions']],
  ['../directors/director-requests', ['DirectorRequests']],
  ['../chat/actions/run-controls', ['RunControls']],
  ['../chat/thread/preparation-progress', ['PreparationProgress']],
  ['../chat/thread/review-comments-tray', ['ReviewCommentsTray']],
  ['../chat/thread/plan-approval', ['PlanApproval']],
  ['../chat/thread/native-todos', ['NativeTodos']],
  ['../chat/thread/review-findings', ['ReviewFindings']],
  ['../review/code-review-card', ['CodeReviewCard']],
  ['../dialogs/task-pull-link-dialog', ['TaskPullLinkDialog']],
  ['./attachment-picker', ['AttachmentPicker']],
  ['./message-attachments', ['MessageAttachments']],
  ['./composer-command-dialog', ['ComposerCommandDialog']],
  ['../../dialogs/saved-prompts-dialog', ['SavedPromptsDialog']],
  ['../thread/context-meter', ['ContextMeter']],
  ['@dovo/extension-scm/project-transfer', ['ProjectTransferDialog']],
  ['@dovo/extension-scm/repository-dialog', ['RepositoryDialog']],
  ['../bots/bot-settings', ['BotSettings']],
  ['../race/model-race-dialog', ['ModelRaceDialog']],
  ['./task-agents', ['TaskAgents']],
  ['./native-agent-thread', ['NativeAgentThread']],
  ['./linked-projects', ['LinkedProjects']],
  ['../chat/artifacts', ['ThreadArtifacts']],
  ['../browser/browser-pane', ['BrowserPane', 'DevicesPane']],
  ['../review/review-pane', ['ReviewPane']],
  ['./task-files', ['TaskFiles']],
  ['../terminal/terminal-dock', ['TerminalDock']],
  ['../dialogs/task-search-dialog', ['TaskSearchDialog', 'collectLocalStartupDraftEntries']],
  ['../task-creation/project-selection-dialog', ['ProjectSelectionDialog']],
  ['./task-project-panel', ['TaskProjectPanel']],
  ['../chat/thread/side-question', ['SideQuestion']],
  ['./side-thread-changes', ['ReviewSideThreadChangesButton']],
])
  mocks[path] = names.map((name) => `export const ${name}=()=>null;`).join('\n')
mocks['../../dialogs/saved-prompts-dialog'] =
  'export const SavedPromptsDialog=()=>null;export const expandSavedPromptTemplate=text=>text;export const suggestSavedPromptName=text=>text.trim().slice(0,32);'
for (const path of ['./composer-workspace', '../chat/composer/composer-workspace'])
  mocks[path] =
    `import {ComposerProject} from '../extension-tasks/src/chat/composer/composer-project';export const ComposerWorkspace=props=>props.layout==='details-card'||props.layout==='runtime'?null:<ComposerProject {...props} onMoving={props.onMachineMoving}/>;`

const built = await build({
  stdin: {
    contents: `
      import {useState} from 'react';import {useApplicationState,ApplicationStateProvider} from '@dovo/studio-core/state';import {createRoot} from 'react-dom/client';
      import {WorkspaceValueProvider,createTask} from '@dovo/studio-core';
      import TasksView from '../extension-tasks/src/view';
      import {TaskLauncherForm} from '../studio-shell/src/task-launcher';
      window.requests=[];window.navigations=[];window.commands=new Map();
      window.host={navigate:target=>{window.navigations.push(target);window.setEntity(target.entityId)},registerCommand:command=>{window.commands.set(command.id,command.run);return ()=>window.commands.delete(command.id)}};
      const other=createTask({title:'Existing',objective:'',agentId:'',repositoryId:'scratch'});
      function App(){
        const [entity,setEntity]=useState(),[revision,setRevision]=useState(0),[experimental,setExperimental]=useState(true);window.setExperimental=setExperimental;
        const [workspace,setWorkspace]=useApplicationState({tasks:[other],agents:[],skills:[],mcpServers:[],repositories:[{id:'scratch',kind:'scratch',name:'No project',path:'/scratch',branch:''},{id:'project',name:'Project with Sonnet default',path:'/project',branch:'main',taskDefaults:{harness:{provider:'claude',model:'sonnet',permission:'full-access',endpoint:'',instructions:''}}}]});
        window.setEntity=setEntity;window.saved=workspace.tasks;window.setWorkspace=setWorkspace;
        const snapshot={autoProjectSelectionEnabled:!!window.autoProjects,smartModelSelectionEnabled:experimental,workspace,questions:[],approvals:[],acpInstallations:[],permissionPolicySupported:true,defaults:{harness:{provider:window.defaultProvider,model:'default',permission:'full-access',endpoint:'',instructions:''}},detailTaskIds:revision?workspace.tasks.map(task=>task.id):[]};
        window.hydrate=()=>setRevision(value=>value+1);
        const request=async(path,input)=>{
          if(path==='/api/tasks/waiting')return {dependencies:window.watchedItems??[]};
          window.requests.push({path,input});
          if(path==='/api/agents/availability')return [{id:'harness:codex',available:true},{id:'harness:claude',available:true}];
          if(path==='/api/agents/models/cached')return null;
          if(path==='/api/agents/models')return {models:[{id:'default',name:'Default (recommended)',isDefault:true},{id:'opus',name:'Opus 5.5'},{id:'sonnet',name:'Sonnet 5.5'}],reasoning:[]};
          if(path==='/api/tasks/title')return {title:'New thread'};
          if(path==='/api/workspace'){setWorkspace(current=>({...current,tasks:[input.create,...current.tasks]}));return {revision:1};}
          if(path==='/api/tasks/message')return new Promise(resolve=>{window.finishSend=()=>{setWorkspace(current=>({...current,tasks:current.tasks.map(task=>task.id===input.id?{...task,status:'running',draft:'',providerLock:'claude',messages:[{id:input.messageId,role:'user',text:input.text}]}:task)}));resolve({ok:true})}});
          return {ok:true};
        };
        const readRuntime=async(_profile,path,input)=>path.startsWith('/api/snapshot')?snapshot:request(path,input);
        return <WorkspaceValueProvider value={{workspace,setWorkspace,snapshot,activeRuntimeId:window.invalidRuntime?'removed':'mac',runtimes:[],runtimeRegistry:{profiles:[{id:'mac',name:'This computer',connection:{address:'http://runtime',token:'token'}}]},readRuntime,connected:true,connection:{address:'http://runtime',token:'token'},request,flush:async()=>{},readCache:{read:async()=>null},refreshRuntimes:async()=>{}}}>{window.launcher?<TaskLauncherForm bridge={{subscribe:()=>()=>{},dismiss:async()=>{}}}/>:<TasksView entityId={entity}/>}</WorkspaceValueProvider>
      }
      createRoot(document.getElementById('app')).render(<ApplicationStateProvider><App/></ApplicationStateProvider>);
    `,
    resolveDir,
    loader: 'tsx',
  },
  plugins: [
    {
      name: 'startup-focus-environment',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'mock' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir,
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
const browser = await chromium.launch({ headless: true })
try {
  for (const fixture of [
    { defaultProvider: 'claude', selectBeforeTyping: true },
    { defaultProvider: 'claude', selectBeforeTyping: false },
    { defaultProvider: 'codex', selectBeforeTyping: true },
    { defaultProvider: 'claude', selectBeforeTyping: true, selectProject: true },
    { defaultProvider: 'claude', selectBeforeTyping: true, selectProject: true, launcher: true },
    {
      defaultProvider: 'claude',
      selectBeforeTyping: true,
      selectProject: true,
      launcher: true,
      autoProjects: true,
    },
    { defaultProvider: 'claude', selectBeforeTyping: true, launcher: true, invalidRuntime: true },
  ]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (error) => {
      errors.push(error.message)
      console.error(error.message)
    })
    await page.route('http://manual-model.test/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
    )
    await page.goto('http://manual-model.test')
    const assets = new URL('../apps/desktop/dist/assets/', import.meta.url)
    for (const file of (await readdir(assets)).filter((file) => file.endsWith('.css')))
      await page.addStyleTag({ content: await readFile(new URL(file, assets), 'utf8') })
    await page.evaluate((fixture) => {
      window.defaultProvider = fixture.defaultProvider
      window.launcher = fixture.launcher
      window.autoProjects = fixture.autoProjects
      window.invalidRuntime = fixture.invalidRuntime
    }, fixture)
    await page.addScriptTag({ content: built.outputFiles[0].text })
    const editor = page.getByLabel(fixture.launcher ? 'Thread prompt' : 'Message thread', {
      exact: true,
    })
    if (fixture.autoProjects) {
      const projects = page.getByRole('combobox', { name: 'Project', exact: true })
      await page.waitForFunction(() =>
        document
          .querySelector('[role="combobox"][aria-label="Project"]')
          ?.textContent?.includes('Scope'),
      )
      await page
        .getByRole('button', { name: 'Choose agent and model' })
        .filter({ hasText: 'Inherit' })
        .waitFor()
      await projects.click()
      await page.getByRole('option', { name: 'No Project', exact: true }).click()
      assert.notEqual((await projects.innerText()).trim(), 'Scope')
      await projects.click()
      await page.getByRole('option', { name: 'Scope', exact: true }).click()
      await projects.click()
      await page.getByRole('option', { name: 'Project with Sonnet default', exact: true }).click()
      assert.notEqual((await projects.innerText()).trim(), 'Scope')
    }
    if (!fixture.selectBeforeTyping) await editor.fill('Use my chosen Claude model')
    if (fixture.launcher)
      assert.equal(await page.getByRole('combobox', { name: 'Server', exact: true }).count(), 0)
    await page.evaluate(() => window.setExperimental(false))
    await page.getByRole('button', { name: 'Choose agent and model' }).click()
    await page.getByRole('button', { name: 'Inherit', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Tune', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Maestro', exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Inherit', exact: true }).click()
    await page.getByRole('button', { name: 'Close model picker', exact: true }).click()
    await page
      .getByRole('button', { name: 'Choose agent and model' })
      .filter({ hasText: 'Inherit' })
      .waitFor()
    await page.evaluate(() => window.setExperimental(true))
    for (const mode of ['Inherit', 'Tune', 'Maestro']) {
      await page.getByRole('button', { name: 'Choose agent and model' }).click()
      const icon = { Inherit: 'layers', Tune: 'sliders-horizontal', Maestro: 'wand-sparkles' }[mode]
      const option = page.getByRole('button', { name: mode, exact: true })
      assert.equal(await option.locator('svg.lucide-' + icon).count(), 1)
      if (mode === 'Maestro' && !fixture.launcher && fixture.selectBeforeTyping)
        await page.screenshot({ path: '/tmp/dovo-mode-picker-icons.png' })
      await option.click()
      assert.equal(
        await page.locator('[data-model-picker]').count(),
        1,
        'Selecting a mode dismissed the model picker',
      )
      await page.getByRole('button', { name: 'Close model picker', exact: true }).click()
      assert.equal(
        await page
          .getByRole('button', { name: 'Choose agent and model' })
          .locator('svg.lucide-' + icon)
          .count(),
        1,
      )
      await page
        .getByRole('button', { name: 'Choose agent and model' })
        .filter({ hasText: mode })
        .waitFor()
      await page.getByRole('button', { name: 'Choose agent and model' }).click()
      const selectedMode = page.getByRole('button', { name: mode, exact: true })
      assert.equal(await selectedMode.getAttribute('aria-pressed'), 'true')
      assert.notEqual(
        await selectedMode.evaluate((element) => getComputedStyle(element).backgroundColor),
        'rgba(0, 0, 0, 0)',
      )
      const unselectedMode = page.getByRole('button', {
        name: mode === 'Inherit' ? 'Tune' : 'Inherit',
        exact: true,
      })
      assert.equal(await unselectedMode.getAttribute('aria-pressed'), 'false')
      assert.notEqual(
        await selectedMode.evaluate((element) => getComputedStyle(element).backgroundColor),
        await unselectedMode.evaluate((element) => getComputedStyle(element).backgroundColor),
        'The selected mode has a distinct surface',
      )
      await page.keyboard.press('Escape')
      if (mode === 'Tune' || mode === 'Maestro') {
        const difficulty = page.getByRole('button', { name: 'Choose agent and model', exact: true })
        assert.match(await difficulty.textContent(), mode === 'Tune' ? /Auto/ : /High/)
        await difficulty.click()
        await page.getByRole('radio', { name: 'High', exact: true }).click()
        assert.match(await difficulty.textContent(), /High/)
        await page.keyboard.press('Escape')
        assert.match(
          await page.getByRole('button', { name: 'Choose agent and model' }).textContent(),
          new RegExp(mode),
        )
      } else {
        assert.equal(await page.getByRole('button', { name: 'Difficulty', exact: true }).count(), 0)
      }
    }
    await page.getByRole('button', { name: 'Choose agent and model' }).click()
    if (fixture.defaultProvider !== 'claude')
      await page.getByRole('button', { name: 'Claude models', exact: true }).click()
    await page.getByRole('option', { name: /Opus 5.5/ }).click()
    const picker = page.getByRole('button', { name: 'Choose agent and model' })
    await page.waitForFunction(() =>
      document
        .querySelector('button[aria-label="Choose agent and model"]')
        .textContent.includes('Opus 5.5'),
    )
    await page.keyboard.press('Escape')
    if (fixture.selectBeforeTyping) await editor.fill('Use my chosen Claude model')
    if (!fixture.launcher) await page.waitForFunction(() => window.saved.length === 2)
    if (fixture.selectProject) {
      if (fixture.launcher) {
        await page.getByRole('combobox', { name: 'Project', exact: true }).click()
        await page.getByRole('option', { name: 'Project with Sonnet default', exact: true }).click()
      } else {
        await page
          .locator('[data-composer-above]')
          .getByRole('button', { name: 'Thread project' })
          .click()
        await page.getByRole('button', { name: 'Project with Sonnet default' }).click()
        await page.waitForFunction(() =>
          window.saved.some((task) => task.repositoryId === 'project'),
        )
      }
      assert.match(await picker.textContent(), /Opus 5.5/)
    }
    if (fixture.launcher)
      await page.getByRole('button', { name: 'Start thread', exact: true }).click()
    else await editor.press('Enter')
    await page.waitForFunction(() => typeof window.finishSend === 'function')
    assert.equal(
      await page.evaluate(() => window.saved.find((task) => task.harness)?.harness?.model),
      'opus',
    )
    await page.evaluate(() => window.finishSend())
    await page.waitForFunction(() => window.saved.some((task) => task.status === 'running'))
    if (!fixture.launcher) assert.match(await picker.textContent(), /Opus 5.5/)
    assert.equal(
      await page.evaluate(
        () => window.saved.find((task) => task.status === 'running')?.harness?.model,
      ),
      'opus',
    )
    if (!fixture.launcher && fixture.defaultProvider === 'codex') {
      await page.getByRole('button', { name: 'Toggle tools', exact: true }).click()
      const sidebar = page.locator('[data-sidebar="tools sidebar"]')
      await sidebar.waitFor({ state: 'visible' })
      await page.evaluate(() => {
        window.watchedItems = Array.from({ length: 20 }, (_, i) => ({
          kind: 'pipeline',
          repositoryId: 'project',
          target: String(i),
          label: 'Pipeline run ' + i,
          project: 'Project',
          url: 'https://github.com/team/project/actions/runs/' + i,
          status: 'running',
        }))
      })
      await page.evaluate(() =>
        window.setEntity(window.saved.find((task) => task.title === 'Existing').id),
      )
      await page.locator('[data-thread-header]').filter({ hasText: 'Existing' }).waitFor()
      const threadId = await page.evaluate(() => {
        const task = window.saved.find((task) => task.harness)
        window.setEntity(task.id)
        return task.id
      })
      await page.waitForFunction(
        (id) => document.querySelector('[data-thread-header]')?.dataset.threadHeader === id,
        threadId,
      )
      assert.equal(
        await page.getByRole('region', { name: 'Related items and watchers' }).count(),
        0,
        'Watchers belong in Thread info, without a duplicate bar above the chat',
      )
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(
    'Actual desktop Claude picker and quick launcher keep Opus 5.5 through project selection and the first send, whether selected before/after typing or after switching from Codex.',
  )
} finally {
  await browser.close()
}
