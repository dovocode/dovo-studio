import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { designTokens } from '../packages/design/dist/tokens.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const screenshots = process.env.DOVO_COMPOSER_SCREENSHOTS
if (screenshots) mkdirSync(screenshots, { recursive: true })
const assets = process.env.DOVO_BROWSER_ASSETS ?? root + 'apps/desktop/dist/assets'
const css = readdirSync(assets)
  .filter((file) => file.endsWith('.css'))
  .map((file) => readFileSync(assets + '/' + file, 'utf8'))
  .join('\n')
const mocks = {
  '@dovo/studio-core': `
    export * from '../studio-core/src/index';
    export {useWorkspace} from '../studio-core/src/workspace/context';
    export {useTaskWaiting} from '../studio-core/src/use-task-waiting';
    export const useStudioHost=()=>({navigate:()=>{}});
    export const useResolvedTheme=()=> 'dark';
    const preferences={showSendOptions:true,threadInfoSections:{},sendWith:'enter',themePalette:'dovo',codeTheme:'app',importedCodeThemes:[],markdownComposerPreview:false,followUp:'queue',confirmStop:false,dictationEnabled:true,showContextUsage:true,minimalComposer:true,showSkillsInSlashMenu:true};
    window.setFollowUp=value=>{preferences.followUp=value};
    window.setContextVisible=value=>{preferences.showContextUsage=value};
    window.setSendOptions=value=>{preferences.showSendOptions=value};
    window.setMinimalComposer=value=>{preferences.minimalComposer=value};
    window.setSourceToggle=value=>{preferences.showMarkdownSourceToggle=value};
    window.setRichText=value=>{preferences.richTextComposer=value};
    export const useAppPreferences=()=>preferences;
    export const readAppPreferences=()=>preferences;
  `,
  '@dovo/studio-core/state': `export {useState as useApplicationState} from 'react';`,
  '@dovo/extension-scm/project-transfer': 'export const ProjectTransferDialog=()=>null;',
  '@dovo/extension-scm/repository-dialog': `export const RepositoryDialog=()=>null;`,
  './use-attachments': `export const useAttachments=()=>({submissionFiles:[],failedUploads:[],canSubmitWhileUploading:false,waitForUploads:async()=>{},files:[],previews:[],uploading:[],busy:false,error:'',upload:async()=>{},remove:()=>{}});`,
  './task-activity': `import {useState} from 'react';const tools=[];export const useTaskActivity=()=>{const [error,setError]=useState('');window.setActivityError=setError;return {tools,error}};export {TaskActivity} from '../extension-tasks/src/chat/thread/task-activity';`,
}
// Keep the production conversation/composer shell; unrelated review surfaces are boundaries.
mocks['../chat/thread-sharing'] =
  'export const ThreadSharing=()=>null;export const InlineThreadSuggestions=()=>null;'
mocks['../chat/thread/use-task-viewed'] = 'export const useTaskViewed=()=>({error:null});'
for (const [path, name] of [
  ['../chat/thread/task-questions', 'TaskQuestions'],
  ['../chat/actions/run-controls', 'RunControls'],
  ['../chat/thread/preparation-progress', 'PreparationProgress'],
  ['../chat/thread/review-comments-tray', 'ReviewCommentsTray'],
  ['../chat/thread/plan-approval', 'PlanApproval'],
  ['../chat/thread/review-findings', 'ReviewFindings'],
  ['../review/code-review-card', 'CodeReviewCard'],
  ['../dialogs/task-pull-link-dialog', 'TaskPullLinkDialog'],
])
  mocks[path] = `export const ${name}=()=>null;`
const built = await build({
  stdin: {
    contents: `
      import {useCallback,useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {WorkspaceValueProvider,defaultTaskHarness} from '@dovo/studio-core';
      import {TooltipProvider,TaskDefaultSettings,Popover,IconButton} from '@dovo/studio-ui';
      import {Info} from 'lucide-react';
      import {TaskProjectPanelRoot,ThreadInfoPanel,ThreadInfoSettingsSlot} from '../extension-tasks/src/detail/thread-info-panel';
      import {StartupDraft} from '../extension-tasks/src/task-creation/startup-draft';
      import {TaskConversation} from '../extension-tasks/src/detail/task-conversation';
      import {ComposerActivity} from '../extension-tasks/src/chat/composer/composer-activity';
      import {ActivityBar} from '../studio-shell/src/activity-bar';
      const repositories=[
        {id:'scratch',kind:'scratch',name:'Thread folder',path:'/private/thread',branch:''},
        {id:'git',name:'dovo-studio',path:'/repo',branch:'main',gitIdentity:'github.com/dovo/studio'},
        {id:'folder',kind:'folder',name:'Design notes',path:'/notes',branch:''}
      ];
      const harness={...defaultTaskHarness('codex'),model:'gpt-6.1-sol',reasoning:'xhigh',permission:'full-access'};
      const defaults={scopedSettings:{environment:{taskDefaults:{harness}},shared:[{key:'project:github.com/dovo/studio',updatedAt:1,changeId:'fixture',value:{taskDefaults:{defaultServerId:'linux'}}}]},harness};
      const profile={id:'mac',name:'MacBook',nameIsCustom:true,connection:{address:'http://runtime.test',token:'fixture-token'}};
      const remoteProfile={...profile,id:'linux',name:'Linux workstation'};
      window.requests=[];window.asides=[];window.backgroundStarts=[];
      window.dovo={dictation:{status:async()=>({engine:true,model:true,downloading:false,downloaded:0}),install:async()=>{},start:async()=>{},feed:async()=>{},finish:async()=>'',subscribe:()=>()=>{},cancel:async()=>{}}};
      function Thread({task,workspaceControls,temporary,onSelectRemote,onStartBackground,launch}){
        const [open,setOpen]=useState(false);
        return <TaskProjectPanelRoot open={open} onOpenChange={setOpen}><header className="flex h-12 shrink-0 items-center border-b px-4 text-sm"><span className="flex-1">{temporary?'New thread':task.title}</span>{!temporary&&<IconButton label="Thread info" aria-expanded={open} onClick={()=>setOpen(value=>!value)} className="size-7"><Info className="size-4"/></IconButton>}</header><div data-project-panel-frame className="relative flex min-h-0 flex-1"><ThreadInfoPanel><ThreadInfoSettingsSlot visible/></ThreadInfoPanel><div className="flex min-h-0 min-w-0 flex-1 flex-col"><TaskConversation launch={launch} onStartBackground={onStartBackground?task=>{window.backgroundStarts.push(task.id);onStartBackground(task)}:undefined} task={task} workspaceControls={workspaceControls} temporary={temporary} onSelectRemote={onSelectRemote} visible onReview={()=>{}} onAside={chatId=>window.asides.push(chatId??null)}/></div></div></TaskProjectPanelRoot>;
      }
      function App(){
        const [workspace,setWorkspace]=useState({repositories,agents:[],tasks:[],automations:[]});
        const [rail,setRail]=useState(false);window.setRail=setRail;const [indicators,setIndicators]=useState({});window.setIndicators=setIndicators;
        const [activeView,setActiveView]=useState('tasks');window.setActiveView=setActiveView;
        const views=[['tasks','Threads','tasks'],['browser','Browser','browser'],['artifacts','Artifacts','artifacts'],['issues','Issues','issues'],['jira','Jira','jira'],['pulls','Pull requests','pulls'],['jobs','Automations','jobs']].map(([id,title,icon])=>({id,title,icon})).concat([{id:'settings',title:'Settings',icon:'runtime',navigationGroup:'settings'}]);
        const [id,setId]=useState(null);
        // Like the Threads view, keep StartupDraft mounted while it owns the selected draft.
        const [startupId,setStartupId]=useState(null);const [draftVersion,setDraftVersion]=useState(0);
        const reportStartup=useCallback(task=>setStartupId(task?.id??null),[]);
        const [pending,setPending]=useState(null);
        const [multiple,setMultiple]=useState(false);window.setMultiple=setMultiple;const [scopeEnabled,setScopeEnabled]=useState(false);window.setScopeEnabled=setScopeEnabled;
        const [activity,setActivity]=useState(false);window.setActivity=setActivity;const [activityPaused,setActivityPaused]=useState(true);window.setActivityPaused=setActivityPaused;
        const [queueStaging,setQueueStaging]=useState(false);window.setQueueStaging=setQueueStaging;
        const [settings,setSettings]=useState(false);window.showSettings=()=>setSettings(true);window.hideSettings=()=>setSettings(false);
        const task=workspace.tasks.find(task=>task.id===id);
        window.task=task;window.reset=()=>{setDraftVersion(version=>version+1);setStartupId(null);setId(null);setPending(null);setWorkspace({repositories,agents:[],tasks:[],automations:[]})};
        window.setTask=update=>setWorkspace(w=>({...w,tasks:w.tasks.map(t=>t.id===id?{...t,...update}:t)}));
        const request=async(path,input)=>{
          window.requests.push({path,input});
          if(path==='/api/agents/settings/read')return {value:{taskDefaults:{defaultServerId:'linux'}},inherited:{taskDefaults:{}},projectKey:'project:github.com/dovo/studio'};
          if(path==='/api/agents/models/cached')return null;
          if(path==='/api/agents/models')return {models:[{id:'gpt-6.1-sol',name:'GPT-6.1-Sol',isDefault:true,defaultReasoning:'xhigh',reasoning:[{id:'xhigh',name:'Extra High'}]}],reasoning:[]};
          if(path==='/api/agents/availability')return [{id:'harness:codex',available:true}];
          if(path==='/api/scm/branches')return {current:'main',branches:[{name:'main',ref:'refs/heads/main'}]};
          if(path==='/api/tasks/title')return {title:'Unify the composers'};
          if(path==='/api/tasks/projects/select')return {...workspace.tasks.find(task=>task.id===input.id),repositoryId:'git',autoProject:false};
          if(path==='/api/tasks/side-thread/create')return {id:'side-fixture'};
          if(path==='/api/tasks/message'||path==='/api/tasks/steer'){
            setWorkspace(w=>({...w,tasks:w.tasks.map(t=>t.id===input.id?{...t,status:'running',messages:[{id:input.messageId,role:'user',text:input.text,createdAt:new Date().toISOString()}]}:t)}));
            return {ok:true};
          }
          throw Error('Unexpected request '+path);
        };
        const value={workspace,setWorkspace,snapshot:{workspace,defaults,promptQueueStagingSupported:queueStaging,autoProjectSelectionEnabled:scopeEnabled,questions:[],acpInstallations:[]},connected:true,activeRuntimeId:'mac',connection:profile.connection,runtimeRegistry:{profiles:multiple?[profile,remoteProfile]:[profile]},runtimes:[{profile,snapshot:{workspace,defaults,acpInstallations:[],runtimeHost:'MacBook'},connected:true},...(multiple?[{profile:remoteProfile,snapshot:{workspace:{...workspace,repositories:[{id:'remote-scratch',kind:'scratch',name:'Thread folder',path:'/private/remote',branch:''},{id:'remote-git',name:'dovo-studio',path:'/home/dominic/projects/dovo-studio',branch:'main',gitIdentity:'github.com/dovo/studio'},{id:'remote-notes',kind:'folder',name:'Project notes',path:'/home/dominic/notes',branch:''}]},defaults,acpInstallations:[],runtimeHost:'Linux workstation'},connected:true}]:[])],request,flush:async()=>{},switchRuntime:async()=>new Promise((_resolve,reject)=>{window.cancelSwitch=()=>reject(new Error('Transfer fixture failed'))})};
        const renderThread=(task,workspaceControls,temporary,onSelectRemote,onStartBackground,launch)=><Thread launch={launch} task={task} workspaceControls={workspaceControls} temporary={temporary} onSelectRemote={onSelectRemote} onStartBackground={onStartBackground??(window.testBackground?()=>{}:undefined)}/>;
        return <WorkspaceValueProvider value={value}>{activity?<ComposerActivity task={{id:'activity',title:'Activity preview',repositoryId:'git',agentId:'agent',status:activityPaused?'review':'running',messages:[],queuePaused:activityPaused,queue:[{id:'preview',role:'user',text:'Follow up'}],nativeTodos:[{text:'Verify work',status:'in-progress'}]}}/>:settings?<section className="mx-auto max-w-3xl space-y-6 px-6 py-8"><h1 className="text-xl font-semibold">Task defaults</h1><p className="text-sm text-muted-foreground">Project: dovo-studio · All computers</p><TaskDefaultSettings inline repository={repositories[1]} scope="project"/></section>:<main style={{height:'100dvh'}} className="flex min-h-0 flex-row bg-background text-foreground">{rail&&<ActivityBar indicators={indicators} views={views} activeId={activeView} onSelect={setActiveView} onCheckUpdates={()=>{}}/>}<section className="flex min-h-0 min-w-0 flex-1 flex-col" data-saved={!!task}>{task&&task.id!==startupId?renderThread(task):<StartupDraft key={draftVersion} onDraftChange={reportStartup} renderThread={renderThread} onProject={()=>{}} onCommit={task=>setId(task.id)}/>}</section></main>}</WorkspaceValueProvider>
      }
      createRoot(document.getElementById('app')).render(<TooltipProvider><App/></TooltipProvider>);
    `,
    resolveDir: root + 'packages/studio-ui/',
    loader: 'tsx',
  },
  plugins: [
    {
      name: 'layout-environment',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'layout-environment' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'layout-environment' }, ({ path }) => ({
          contents: mocks[path],
          resolveDir: root + 'packages/studio-ui/',
          loader: 'tsx',
        }))
      },
    },
  ],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  loader: { '.css': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ deviceScaleFactor: 2 })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error(error)
  })
  await page.route('http://layout.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html class="dark" data-chat-width="focused"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="app"></div></body></html>',
    }),
  )
  await page.goto('http://layout.test/')
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const geometry = () =>
    page.evaluate(() => {
      const hero = document.querySelector('.startup-heading').getBoundingClientRect()
      const composer = document.querySelector('.studio-composer').getBoundingClientRect()
      return {
        heroX: hero.x + hero.width / 2,
        heroY: hero.y + hero.height / 2,
        composerY: composer.y,
        composerHeight: composer.height,
        overflow: document.documentElement.scrollWidth > innerWidth,
      }
    })
  const infoButton = page.getByRole('button', { name: 'Thread info', exact: true })
  const openInfo = async () => {
    await settleComposer()
    const composerBefore = await page.locator('.studio-composer').boundingBox()
    if ((await infoButton.getAttribute('aria-expanded')) !== 'true') await infoButton.click()
    const panel = page.getByRole('complementary', { name: 'Thread info', exact: true })
    await panel.waitFor()
    await settleComposer()
    assert.deepEqual(
      await page.locator('.studio-composer').boundingBox(),
      composerBefore,
      'Opening Info preserves composer geometry',
    )
    const bounds = await panel.boundingBox()
    assert.ok(
      bounds.y + bounds.height <= composerBefore.y - 11,
      'The floating Info panel leaves space above the composer',
    )
  }
  const closeInfo = async () => {
    if ((await infoButton.count()) && (await infoButton.getAttribute('aria-expanded')) === 'true')
      await infoButton.click()
  }
  const settleComposer = () =>
    page.waitForFunction(
      () =>
        !document
          .querySelector('.task-composer')
          .getAnimations({ subtree: true })
          .some(
            (a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity,
          ),
    )
  const checkIconAction = async (name, title) => {
    const button = page.getByRole('button', { name, exact: true })
    await button.waitFor()
    assert.equal((await button.textContent()).trim(), '', name + ' has no visible label')
    assert.equal(await button.getAttribute('aria-label'), name)
    assert.match(await button.getAttribute('title'), title, name + ' keeps its hover name')
    const bounds = await button.boundingBox()
    assert.ok(Math.abs(bounds.width - 32) < 0.1, name + ' retains its 32px pointer target')
    assert.ok(Math.abs(bounds.height - 32) < 0.1, name + ' retains its 32px pointer target')
    assert.equal(await button.locator('svg').count(), 1, name + ' keeps its action icon')
    if (await button.isEnabled()) {
      await button.hover()
      await button.focus()
      assert.equal(await button.evaluate((element) => element === document.activeElement), true)
    }
  }
  const checkIdle = async (screenshot, running = false) => {
    const input = page.getByRole('textbox', { name: 'Message thread', exact: true })
    await page
      .locator('header')
      .first()
      .click({ position: { x: 20, y: 20 } })
    await page.locator('.studio-composer[data-idle]').waitFor()
    if (running)
      await page
        .locator('.task-composer [data-composer-agent-controls="hidden"]')
        .waitFor({ state: 'attached' })
    await settleComposer()
    const surface = await page.locator('.studio-composer').boundingBox()
    const agentControls = await page
      .locator('.task-composer [data-composer-agent-controls]')
      .boundingBox()
    const below = await page.locator('.task-composer [data-composer-below]').boundingBox()
    const editor = await input.boundingBox()
    const add = await page.getByRole('button', { name: 'Attach files', exact: true }).boundingBox()
    const actions = await page.locator('[data-composer-actions]').boundingBox()
    assert.ok(
      surface.height <= 50,
      'Empty, unfocused rounded composer stays a single row: ' + JSON.stringify({ surface, below }),
    )
    if (running) {
      assert.ok(
        agentControls && agentControls.height <= 1,
        'Idle active-thread composer hides model and access row: ' + JSON.stringify(agentControls),
      )
    } else {
      assert.ok(
        below && below.y >= surface.y + surface.height - 1,
        'Model and access stay beneath the rounded composer: ' + JSON.stringify({ surface, below }),
      )
    }
    assert.ok(
      editor.width > 70,
      'The idle input leaves room for its placeholder: ' + JSON.stringify({ surface, editor }),
    )
    assert.ok(editor.x >= add.x + add.width, 'The placeholder follows the plus control')
    assert.ok(Math.abs(editor.y + editor.height / 2 - (add.y + add.height / 2)) < 2)
    assert.ok(Math.abs(editor.y + editor.height / 2 - (actions.y + actions.height / 2)) < 2)
    const idleFont = await input.evaluate((element) => getComputedStyle(element).fontSize)
    assert.ok(parseFloat(idleFont) <= 14, 'The compact layout keeps the existing small text')
    const checkTextAlignment = async () => {
      const alignment = await input.evaluate((element) => {
        const host = element.closest('[data-composer-input]') ?? element
        const box = host.getBoundingClientRect()
        const style = getComputedStyle(element)
        return {
          lineHeight: parseFloat(style.lineHeight),
          textCenter:
            element.getBoundingClientRect().y +
            parseFloat(style.paddingTop) +
            parseFloat(style.borderTopWidth) +
            parseFloat(style.lineHeight) / 2,
          hostCenter: box.y + box.height / 2,
        }
      })
      assert.equal(alignment.lineHeight, 20, 'Plain and rich editors use the same text baseline')
      assert.ok(
        Math.abs(alignment.textCenter - alignment.hostCenter) < 1,
        'The first line stays vertically centered: ' + JSON.stringify(alignment),
      )
    }
    await checkTextAlignment()
    if (screenshots && screenshot) await page.screenshot({ path: screenshots + '/' + screenshot })
    if (running) {
      await input.focus()
      await page.locator('.task-composer [data-composer-agent-controls="shown"]').waitFor()
      await settleComposer()
      assert.equal((await page.locator('.studio-composer').boundingBox()).height, surface.height)
      const shownBelow = await page.locator('.task-composer [data-composer-below]').boundingBox()
      assert.ok(
        shownBelow && shownBelow.height > 10,
        'Focusing active-thread composer reveals model and access row',
      )
      await input.evaluate((element) => element.blur())
      await page
        .locator('.task-composer [data-composer-agent-controls="hidden"]')
        .waitFor({ state: 'attached' })
      await settleComposer()
      assert.equal((await page.locator('.studio-composer').boundingBox()).height, surface.height)
      return
    }
    const motion = await input.evaluate((element) => {
      element.focus()
      return new Promise((resolve) =>
        requestAnimationFrame(() => {
          const surface = element.closest('.studio-composer')
          const animations = surface
            .getAnimations({ subtree: true })
            .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
          animations.forEach((animation) => {
            animation.pause()
            animation.currentTime = 0
          })
          const firstEditorHeight = element.getBoundingClientRect().height
          const firstHeight = surface.getBoundingClientRect().height
          animations.forEach((animation) => {
            animation.currentTime = 140
          })
          const middleHeight = surface.getBoundingClientRect().height
          animations.forEach((animation) => {
            animation.currentTime = 280
          })
          const finalHeight = surface.getBoundingClientRect().height
          animations.forEach((animation) => animation.finish())
          resolve({
            firstEditorHeight,
            firstHeight,
            middleHeight,
            finalHeight,
            clipped: getComputedStyle(surface).overflow === 'clip',
            height: surface.getBoundingClientRect().height,
            animations: animations.length,
          })
        }),
      )
    })
    assert.ok(motion.animations > 0, 'Focusing smoothly animates the compact layout')
    assert.ok(
      Math.abs(motion.firstEditorHeight - editor.height) < 1,
      'The input does not jump to its expanded height on the first frame',
    )
    assert.ok(
      motion.firstHeight < motion.middleHeight && motion.middleHeight < motion.finalHeight,
      'The surface grows continuously through the transition',
    )
    assert.ok(motion.clipped, 'Moving controls stay clipped inside the resizing surface')
    await settleComposer()
    assert.equal(await input.evaluate((element) => getComputedStyle(element).fontSize), idleFont)
    await checkTextAlignment()
    assert.ok((await page.locator('.studio-composer').boundingBox()).height > surface.height + 16)
    const reversal = await input.evaluate(async (element) => {
      const surface = element.closest('.studio-composer')
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
      element.blur()
      await frame()
      await frame()
      const before = surface.getBoundingClientRect().height
      element.focus()
      await frame()
      const animations = surface
        .getAnimations({ subtree: true })
        .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
      animations.forEach((animation) => {
        animation.pause()
        animation.currentTime = 0
      })
      const after = surface.getBoundingClientRect().height
      animations.forEach((animation) => animation.finish())
      return { before, after }
    })
    assert.ok(
      Math.abs(reversal.after - reversal.before) < 3,
      'Refocusing during collapse continues from the current height instead of jumping: ' +
        JSON.stringify(reversal),
    )
    await settleComposer()
  }
  const checkFullComposer = async () => {
    const input = page.getByRole('textbox', { name: 'Message thread', exact: true })
    await input.evaluate((element) => element.blur())
    await settleComposer()
    const compact = await page.locator('.studio-composer').boundingBox()
    await page.evaluate(() => {
      window.setMinimalComposer(false)
      window.setTask({})
    })
    await page.locator('.studio-composer:not([data-idle])').waitFor()
    await settleComposer()
    assert.equal(await page.locator('.studio-composer').getAttribute('data-idle'), null)
    const expanded = await page.locator('.studio-composer').boundingBox()
    assert.ok(
      expanded.height > compact.height + 16,
      'Full mode expands an empty unfocused composer',
    )
    await input.focus()
    await input.fill('Keep the full composer')
    await input.fill('')
    await input.evaluate((element) => element.blur())
    await settleComposer()
    assert.equal(
      (await page.locator('.studio-composer').boundingBox()).height,
      expanded.height,
      'Full mode stays expanded after clearing and blurring',
    )
    await page.evaluate(() => {
      window.setMinimalComposer(true)
      window.setTask({})
    })
    await page.locator('.studio-composer[data-idle]').waitFor()
    await settleComposer()
    assert.equal(
      (await page.locator('.studio-composer').boundingBox()).height,
      compact.height,
      'Re-enabling minimal restores the single row',
    )
    await input.focus()
    await settleComposer()
  }
  // The composer machine selector and header share transfer state, including recovery.
  await page.evaluate(() => window.setMultiple(true))
  await page.getByRole('button', { name: 'Thread server', exact: true }).click()
  await page.getByRole('button', { name: 'Linux workstation', exact: true }).click()
  await page.waitForFunction(() => typeof window.cancelSwitch === 'function')
  assert.equal(
    await page
      .locator('.task-composer [data-composer-above]')
      .getByRole('button', { name: 'Thread project', exact: true })
      .isDisabled(),
    true,
  )
  assert.equal(
    await page
      .locator('.task-composer [data-composer-above]')
      .getByRole('button', { name: 'Start without a project', exact: true })
      .isDisabled(),
    true,
  )
  assert.equal(
    await page.getByRole('textbox', { name: 'Message thread', exact: true }).isDisabled(),
    true,
  )
  await page.evaluate(() => window.cancelSwitch())
  await page.getByRole('alert').filter({ hasText: 'Transfer fixture failed' }).waitFor()
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="Message thread"]').disabled,
  )
  assert.equal(
    await page
      .locator('.task-composer [data-composer-above]')
      .getByRole('button', { name: 'Thread project', exact: true })
      .isDisabled(),
    false,
  )
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Thread server', exact: true }).click()
  await page.keyboard.press('Escape')
  await closeInfo()
  await page.evaluate(() => window.setMultiple(false))
  for (const device of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
    { name: 'small-mobile', width: 320, height: 700 },
    { name: 'short-window', width: 900, height: 520 },
  ]) {
    await page.setViewportSize(device)
    for (const project of ['No project', 'dovo-studio', 'Design notes']) {
      await page.evaluate(() => {
        window.setScopeEnabled(false)
        window.reset()
      })
      await page.locator('[data-saved="false"]').waitFor()
      assert.equal(
        await page.getByRole('button', { name: 'Start in Scope', exact: true }).count(),
        0,
      )
      await page.evaluate(() => window.setScopeEnabled(true))
      if (project !== 'No project') {
        await page
          .locator('.task-composer [data-composer-above]')
          .getByRole('button', { name: 'Thread project', exact: true })
          .click()
        await page.getByRole('button', { name: project, exact: true }).click()
      }
      await page.waitForFunction(() =>
        document
          .querySelector('[aria-label="Choose agent and model"]')
          .textContent.includes('6.1 Sol'),
      )
      await checkIdle(project === 'No project' ? device.name + '-idle-start.png' : undefined)
      if (project === 'No project') await checkFullComposer()
      if (screenshots && device.name === 'desktop' && project === 'No project')
        await page.screenshot({ path: screenshots + '/desktop-empty.png' })
      assert.equal(await page.locator('.task-composer [data-composer-workspace]').count(), 1)
      const workspaceBar = page.getByRole('group', { name: 'Project and checkout', exact: true })
      const projectBounds = await workspaceBar
        .getByRole('button', { name: 'Thread project', exact: true })
        .boundingBox()
      assert.ok(projectBounds)
      const scopeBounds = await workspaceBar
        .getByRole('button', { name: 'Start in Scope', exact: true })
        .boundingBox()
      assert.ok(scopeBounds)
      const noProjectBounds = await workspaceBar
        .getByRole('button', { name: 'Start without a project', exact: true })
        .boundingBox()
      assert.ok(noProjectBounds)
      const composerBox = await page.locator('.studio-composer').boundingBox()
      assert.ok(
        projectBounds.y + projectBounds.height <= composerBox.y + 1,
        'Project selector sits above the rounded composer on Start Thread',
      )
      assert.equal(
        await workspaceBar.getByRole('button', { name: 'Thread project', exact: true }).count(),
        1,
      )
      const setupToggle = page
        .locator('[data-composer-above]')
        .getByRole('button', { name: 'Thread info', exact: true })
      assert.equal(await setupToggle.count(), 0)
      assert.equal(
        await page.getByRole('complementary', { name: 'Thread info', exact: true }).count(),
        0,
      )
      const modelGroup = page.getByRole('group', { name: 'Model and reasoning', exact: true })
      assert.equal(
        await modelGroup
          .getByRole('button', { name: 'Choose agent and model', exact: true })
          .count(),
        1,
      )
      assert.equal(
        await modelGroup.getByRole('button', { name: 'Reasoning and speed', exact: true }).count(),
        0,
      )
      const belowBar = page.locator('.task-composer [data-composer-below]')
      assert.equal(
        await belowBar
          .getByRole('button', { name: 'Configure thread permissions', exact: true })
          .count(),
        1,
      )
      const belowBounds = await belowBar.boundingBox()
      assert.ok(
        belowBounds.y >= composerBox.y + composerBox.height - 1,
        'Model and access bar sits beneath the rounded composer',
      )
      assert.equal(
        await workspaceBar
          .getByRole('button', { name: 'Configure thread permissions', exact: true })
          .count(),
        0,
      )
      await page.getByRole('textbox', { name: 'Message thread' }).focus()
      await settleComposer()
      const before = await geometry()
      // The reference layout must apply through StartupDraft's production conversation path.
      assert.equal(await page.locator('[data-task-conversation][data-startup-draft]').count(), 1)
      const surface = await page.locator('.studio-composer').boundingBox()
      if (device.name === 'desktop') assert.ok(surface.width >= 600 && surface.width <= 768)
      const add = await page
        .getByRole('button', { name: 'Attach files', exact: true })
        .boundingBox()
      const model = await page
        .getByRole('button', { name: 'Choose agent and model', exact: true })
        .boundingBox()
      const mic = await page
        .getByRole('button', { name: 'Dictate message', exact: true })
        .boundingBox()
      const send = await page
        .getByRole('button', { name: 'Send to agent', exact: true })
        .boundingBox()
      assert.ok(add.x >= surface.x && add.x + add.width < mic.x)
      assert.ok(model.x >= surface.x && model.x + model.width <= surface.x + surface.width)
      assert.ok(model.y >= add.y + add.height - 2)
      assert.ok(mic.x + mic.width <= send.x)
      assert.ok(send.x + send.width <= surface.x + surface.width)
      assert.ok(Math.abs(add.y + add.height / 2 - (send.y + send.height / 2)) < 1)
      assert.equal(await page.getByRole('navigation', { name: 'Start with a prompt' }).count(), 0)
      const input = page.getByRole('textbox', { name: 'Message thread' })
      assert.equal(await input.getAttribute('placeholder'), 'Ask anything, build or fix...')
      const emptyEditor = await input.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        textX: el.getBoundingClientRect().x + parseFloat(getComputedStyle(el).paddingLeft),
      }))
      const addIcon = await page
        .getByRole('button', { name: 'Attach files', exact: true })
        .locator('svg')
        .boundingBox()
      assert.ok(emptyEditor.height <= 65, 'Empty composers stay compact')
      assert.ok(
        Math.abs(emptyEditor.textX - addIcon.x) < 2,
        'Placeholder aligns with the plus icon',
      )
      if (device.name === 'desktop' && project === 'No project') {
        await input.focus()
        await input.pressSequentially('Make both composers uniform.', {
          delay: 1,
        })
      } else await input.fill('Make both composers uniform.')
      await page.locator('[data-saved="true"]').waitFor()
      await page.getByRole('heading', { name: 'What would you like to work on?' }).waitFor()
      const after = await geometry()
      assert.equal(
        await page.getByRole('region', { name: 'Environment and access', exact: true }).count(),
        0,
      )
      for (const key of ['heroX', 'heroY', 'composerY', 'composerHeight'])
        assert(
          Math.abs(before[key] - after[key]) < 2,
          project + ' ' + device.name + ' moved ' + key + ': ' + JSON.stringify({ before, after }),
        )
      assert.equal(after.overflow, false)
      assert(after.heroY > 48)
      assert(after.composerY > after.heroY)
      assert(after.composerY + after.composerHeight < device.height - 40)
      assert.equal(await input.inputValue(), 'Make both composers uniform.')
      assert(await input.evaluate((element) => document.activeElement === element))
      assert.equal(
        await page.getByRole('button', { name: 'Working directory', exact: true }).count(),
        project === 'dovo-studio' ? 1 : 0,
      )
      if (screenshots && project === 'dovo-studio' && device.name !== 'small-mobile')
        await page.screenshot({ path: screenshots + '/' + device.name + '-before-task.png' })
      await page.locator('.studio-composer button[type="submit"]').click()
      await page
        .waitForFunction(() => window.task?.status === 'running')
        .catch(async (cause) => {
          throw new Error(
            JSON.stringify({
              errors,
              state: await page.evaluate(() => ({
                task: window.task,
                requests: window.requests,
                text: document.body.textContent,
              })),
            }) +
              '\n' +
              cause.message,
          )
        })
      await page.getByRole('button', { name: 'Stop', exact: true }).waitFor()

      const stop = page.getByRole('button', { name: 'Stop', exact: true })
      const stopStyle = await stop.evaluate((button) => {
        const style = getComputedStyle(button)
        return {
          type: button.type,
          width: style.width,
          height: style.height,
          radius: style.borderRadius,
          accent: style.getPropertyValue('--primary').trim(),
          error: style.getPropertyValue('--destructive').trim(),
          shadow: style.boxShadow,
          gradient: style.backgroundImage,
          icon: !!button.querySelector('.lucide-square'),
        }
      })
      assert.equal(stopStyle.type, 'button', 'Stop must not submit the message form')
      await checkIconAction('Stop', /^Stop the agent and pause queued messages$/)
      assert.equal(stopStyle.width, '32px')
      assert.equal(stopStyle.height, '32px')
      assert.ok(parseFloat(stopStyle.radius) >= 16, 'Stop shares Send circular shape')
      assert.equal(stopStyle.accent, stopStyle.error, 'Stop uses the destructive accent')
      assert.equal(stopStyle.shadow, 'none', 'Activity glow lives on the ring')
      assert.equal(stopStyle.gradient, 'none', 'Stop uses a quiet, solid surface')
      assert.equal(stopStyle.icon, true)
      if (device.name === 'desktop' && project === 'dovo-studio') {
        await settleComposer()
        const glow = (pseudo = '::before') =>
          stop.evaluate((button, pseudo) => {
            const style = getComputedStyle(button, pseudo)
            return {
              display: style.display,
              animation: style.animationName,
              transform: style.transform,
              filter: style.filter,
              mask: style.maskImage,
              background: style.backgroundImage,
            }
          }, pseudo)
        for (const pseudo of ['::before', '::after'])
          assert.equal(
            (await glow(pseudo)).animation,
            'studio-stop-glow',
            'Stop ring rotates while work runs',
          )
        const initialRing = (await glow('::after')).transform
        await page.waitForFunction(
          (initial) =>
            getComputedStyle(document.querySelector('[data-composer-stop]'), '::after')
              .transform !== initial,
          initialRing,
        )
        await page.evaluate(() => {
          document.documentElement.dataset.motion = 'reduce'
        })
        for (const pseudo of ['::before', '::after'])
          assert.equal((await glow(pseudo)).display, 'none', 'Reduced motion hides rotating layers')
        await page.evaluate(() => {
          delete document.documentElement.dataset.motion
        })
        assert.equal(
          await page
            .locator('.studio-composer')
            .evaluate((element) => getComputedStyle(element).borderBottomLeftRadius),
          `${designTokens.radius.composer}px`,
          'Composer uses the shared frame radius',
        )
        for (const selector of ['[data-composer-stop]', '[data-composer-stop] svg'])
          assert.equal(
            await page.locator(selector).evaluate((node) => getComputedStyle(node).transform),
            'none',
            'Button and stop icon remain still',
          )
        if (screenshots)
          await page.screenshot({
            path: screenshots + '/desktop-stop.png',
            animations: 'disabled',
          })
        await page.evaluate(() => {
          document.documentElement.dataset.themeGlow = '0'
          document.documentElement.dataset.themeGradients = 'false'
        })
        await page.waitForFunction(
          () =>
            getComputedStyle(document.querySelector('[data-composer-stop]')).boxShadow === 'none',
        )
        assert.equal((await glow()).display, 'none', 'Disabled glow hides the halo')
        assert.equal(
          await stop.evaluate((button) => getComputedStyle(button).backgroundImage),
          'none',
        )
        await page.evaluate(() => {
          delete document.documentElement.dataset.themeGlow
          delete document.documentElement.dataset.themeGradients
          document.documentElement.dataset.theme = 'light'
          document.documentElement.classList.remove('dark')
        })
        await settleComposer()
        assert.equal((await glow()).animation, 'studio-stop-glow', 'Light Stop ring also rotates')
        if (screenshots)
          await page.screenshot({
            path: screenshots + '/desktop-stop-light.png',
            animations: 'disabled',
          })

        const contrast = await stop.evaluate((button) => {
          const style = getComputedStyle(button)
          const surface = getComputedStyle(button.closest('form')).backgroundColor
          const context = document.createElement('canvas').getContext('2d')
          const luminance = (color) => {
            context.clearRect(0, 0, 1, 1)
            context.fillStyle = surface
            context.fillRect(0, 0, 1, 1)
            context.fillStyle = color
            context.fillRect(0, 0, 1, 1)
            const channels = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((value) => {
              const channel = value / 255
              return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
            })
            return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
          }
          const icon = luminance(getComputedStyle(button.querySelector('.lucide-square')).color),
            background = luminance(style.backgroundColor)
          return (Math.max(icon, background) + 0.05) / (Math.min(icon, background) + 0.05)
        })
        assert.ok(contrast >= 3, 'Light Stop icon has at least 3:1 contrast: ' + contrast)
        assert.equal(
          await stop.evaluate((button) => getComputedStyle(button).backgroundImage),
          'none',
        )
        await page.evaluate(() => {
          document.documentElement.dataset.theme = 'dark'
          document.documentElement.classList.add('dark')
        })
      }
      assert.equal(
        await page.getByRole('heading', { name: 'What would you like to work on?' }).count(),
        0,
      )
      assert.equal(
        await page.getByRole('button', { name: 'Thread project', exact: true }).count(),
        0,
      )
      assert.equal(
        await page.getByRole('button', { name: 'Thread server', exact: true }).count(),
        0,
      )
      assert.equal(
        await page.getByRole('button', { name: 'Working directory', exact: true }).count(),
        0,
      )
      assert.equal(await page.getByLabel(/^Working directory:/).count(), 0)
      assert.equal(
        await page.getByRole('button', { name: 'Scope checkout', exact: true }).count(),
        0,
      )
      assert.equal(await page.locator('.task-composer [data-composer-workspace]').count(), 0)
      const threadComposerBox = await page.locator('.studio-composer').boundingBox()
      const threadBelowBox = await page
        .locator('.task-composer [data-composer-below]')
        .boundingBox()
      assert.ok(
        threadBelowBox && threadBelowBox.y >= threadComposerBox.y + threadComposerBox.height - 1,
        'Active thread keeps model and access beneath the rounded composer',
      )
      assert.equal(
        await page
          .locator('.task-composer [data-composer-below]')
          .getByRole('button', { name: 'Choose agent and model', exact: true })
          .count(),
        1,
      )
      assert.equal(
        await page
          .locator('.task-composer [data-composer-below]')
          .getByRole('button', { name: 'Configure thread permissions', exact: true })
          .count(),
        1,
      )
      await page
        .locator('header')
        .first()
        .click({ position: { x: 20, y: 20 } })
      await page
        .locator('.task-composer [data-composer-agent-controls="hidden"]')
        .waitFor({ state: 'attached' })
      await openInfo()
      assert.equal(
        await page
          .locator('.task-info-settings')
          .getByRole('button', { name: 'Configure thread permissions', exact: true })
          .count(),
        0,
      )
      if (project === 'dovo-studio')
        assert.equal(
          await page.getByRole('button', { name: 'Checkout branch', exact: true }).count(),
          0,
        )
      if (screenshots && device.name === 'desktop' && project === 'dovo-studio')
        await page.screenshot({ path: screenshots + '/desktop-info-menu.png' })
      const settingsNode = await page.locator('.task-info-settings').elementHandle()
      await closeInfo()
      assert.equal(await settingsNode.evaluate((node) => node.checkVisibility()), false)
      await openInfo()
      assert.equal(
        await settingsNode.evaluate((node) => node.isConnected),
        true,
        'Info controls keep their existing DOM/state after reopening',
      )
      await closeInfo()
      assert.equal(await input.inputValue(), '')
      await checkIdle(
        project === 'dovo-studio' ? device.name + '-idle-thread.png' : undefined,
        true,
      )
      if (project === 'dovo-studio') {
        // The rich text editor takes the textarea's place in the single idle row.
        await page.evaluate(() => {
          window.setRichText(true)
          window.setTask({})
        })
        await page
          .locator('.studio-composer [contenteditable][aria-label="Message thread"]')
          .waitFor()
        await checkIdle(device.name + '-idle-thread-rich.png', true)
        await page.evaluate(() => {
          window.setRichText(false)
          window.setTask({})
        })
        await page.locator('.studio-composer textarea[aria-label="Message thread"]').waitFor()
        await checkFullComposer()
      }
      const startedSurface = await page.locator('.studio-composer').boundingBox()
      assert.ok(
        device.height - startedSurface.y - startedSurface.height >= 16,
        'Started composers leave space above the bottom edge',
      )
      await input.fill('A longer message\n'.repeat(8))
      await input.evaluate((element) => element.blur())
      await settleComposer()
      const expandedSurface = await page.locator('.studio-composer').boundingBox()
      assert.ok(
        expandedSurface.height > startedSurface.height + 50,
        'Composers grow with multiline content',
      )
      await input.fill('')
      await settleComposer()
      assert.equal(
        (await page.locator('.studio-composer').boundingBox()).height,
        startedSurface.height,
        'Clearing a message restores the compact height',
      )
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      )
      if (screenshots && project === 'dovo-studio' && device.name !== 'small-mobile')
        await page.screenshot({ path: screenshots + '/' + device.name + '-task-started.png' })
    }
  }
  // /sidechat uses the real command menu and never submits a main-thread message.
  const input = page.getByRole('textbox', { name: 'Message thread' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page
    .locator('header')
    .first()
    .click({ position: { x: 20, y: 20 } })
  await settleComposer()
  await input.focus()
  assert.equal(
    await page.locator('.studio-composer').evaluate((element) => element.getAnimations().length),
    0,
    'Reduced motion skips the layout animation',
  )
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page
    .locator('header')
    .first()
    .click({ position: { x: 20, y: 20 } })
  await settleComposer()
  assert.equal(
    await page.locator('.composer-mode-toggle').count(),
    0,
    'Markdown source toolbar toggle is hidden by default',
  )
  await page.getByRole('button', { name: 'More composer actions', exact: true }).click()
  await page.getByRole('button', { name: 'Markdown source', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Stashed drafts', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await input.focus()
  await settleComposer()
  await page.evaluate(() => {
    window.setSourceToggle(true)
    window.setTask({})
  })
  await page.locator('.composer-mode-toggle').waitFor()
  await page.evaluate(() => {
    window.setSourceToggle(false)
    window.setTask({})
  })
  await page.locator('.composer-mode-toggle').waitFor({ state: 'detached' })
  const mainCount = await page.evaluate(
    () => window.requests.filter((r) => r.path === '/api/tasks/message').length,
  )
  assert.equal(
    await page.getByRole('button', { name: 'Ask a side question (⌘/Ctrl+;)' }).count(),
    0,
  )
  await input.fill('/sidechat')
  await page.getByRole('option', { name: '/sidechat', exact: false }).waitFor()
  await input.press('Enter')
  await page.waitForFunction(() => window.asides.at(-1) === null)
  assert.equal(await input.inputValue(), '')
  // The command restores focus/caret in the next frame; finish it before entering a new draft.
  await input.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
  await input.fill('Explain this code\n/sidechat')
  await page.getByRole('option', { name: '/sidechat', exact: false }).waitFor()
  await input.press('Enter')
  await page.waitForFunction(() =>
    window.requests.some((r) => r.path === '/api/tasks/side-thread/create'),
  )
  const sideAsk = await page.evaluate(() =>
    window.requests.findLast((r) => r.path === '/api/tasks/side-thread/create'),
  )
  assert.equal(sideAsk.input.objective.trim(), 'Explain this code')
  assert.equal(sideAsk.input.objective.includes('/sidechat'), false)
  assert.equal(await input.inputValue(), '')
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((r) => r.path === '/api/tasks/message').length,
    ),
    mainCount,
  )
  // Queue and checklist attach above the rounded input, inset at both sides.
  await page.evaluate(() =>
    window.setTask({
      repositoryId: 'git',
      status: 'running',
      draft: '',
      contextUsage: { used: 190000, limit: 200000, updatedAt: new Date().toISOString() },
      queue: [
        {
          id: 'queued-layout',
          role: 'user',
          text:
            'Review the remaining files and verify the changes. '.repeat(8) +
            '\nCheck the second paragraph too',
          turnSettings: { model: 'review-model' },
          createdAt: new Date().toISOString(),
        },
      ],
    }),
  )
  // Opening the queue from the activity pill while the composer is idle keeps model/access hidden.
  await page
    .locator('header')
    .first()
    .click({ position: { x: 20, y: 20 } })
  await page
    .locator('.task-composer [data-composer-agent-controls="hidden"]')
    .waitFor({ state: 'attached' })
  if (await page.getByRole('button', { name: 'Collapse composer activity', exact: true }).count())
    await page.getByRole('button', { name: 'Collapse composer activity', exact: true }).click()
  await page.getByRole('button', { name: 'Expand composer activity', exact: true }).click()
  await page.getByRole('button', { name: 'Collapse composer activity', exact: true }).waitFor()
  await settleComposer()
  const queueOpenControls = await page
    .locator('.task-composer [data-composer-agent-controls]')
    .boundingBox()
  assert.equal(
    await page
      .locator('.task-composer [data-composer-agent-controls]')
      .getAttribute('data-composer-agent-controls'),
    'hidden',
    'Opening the queue does not reveal the model bar while the composer is idle',
  )
  assert.ok(
    queueOpenControls && queueOpenControls.height <= 1,
    'Hidden model bar stays collapsed when opening the queue: ' + JSON.stringify(queueOpenControls),
  )
  await page.getByRole('button', { name: 'Collapse composer activity', exact: true }).click()
  await page.getByRole('button', { name: 'Expand composer activity', exact: true }).waitFor()
  await input.focus()
  await page.locator('.task-composer [data-composer-agent-controls="shown"]').waitFor()
  await page.getByRole('button', { name: 'Expand composer activity', exact: true }).click()
  await page.getByRole('button', { name: 'Collapse composer activity', exact: true }).waitFor()
  await page
    .locator('.task-composer [data-composer-agent-controls="hidden"]')
    .waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Collapse composer activity', exact: true }).click()
  await page.getByRole('button', { name: 'Expand composer activity', exact: true }).waitFor()
  await input.fill('Continue the review')
  await settleComposer()
  await page.getByRole('meter', { name: 'Agent context used' }).waitFor()
  await page.evaluate(() => {
    window.setContextVisible(false)
    window.setTask({ title: 'Hidden context' })
  })
  await page.getByRole('meter', { name: 'Agent context used' }).waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('button', { name: 'Compact context', exact: true }).count(), 1)
  await page.evaluate(() => {
    window.setContextVisible(true)
    window.setTask({ title: 'Visible context' })
  })
  await page.getByRole('meter', { name: 'Agent context used' }).waitFor()
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const compact = await page
      .getByRole('button', { name: 'Compact context', exact: true })
      .boundingBox()
    if (await page.getByRole('button', { name: 'Collapse composer activity', exact: true }).count())
      await page.getByRole('button', { name: 'Collapse composer activity', exact: true }).click()
    const queue = await page
      .getByRole('button', { name: 'Expand composer activity', exact: true })
      .boundingBox()
    const queueStrip = await page
      .getByRole('region', { name: 'Composer activity', exact: true })
      .boundingBox()
    const composer = await page.locator('.studio-composer').boundingBox()
    const alignment = await page.locator('[role="log"]').evaluate((log) => {
      const content = log.querySelector('.max-w-\\[var\\(--chat-max\\)\\]')
      if (!content) throw Error('Missing conversation content')
      const bounds = content.getBoundingClientRect()
      const style = getComputedStyle(content)
      const viewport = log.getBoundingClientRect()
      return {
        textCenter:
          (bounds.left +
            parseFloat(style.paddingLeft) +
            bounds.right -
            parseFloat(style.paddingRight)) /
          2,
        viewportCenter: (viewport.left + viewport.right) / 2,
      }
    })
    assert.ok(
      Math.abs(alignment.textCenter - alignment.viewportCenter) < 1,
      JSON.stringify(alignment),
    )
    assert.ok(compact.y + compact.height <= queue.y)
    assert.ok(queue.height <= 32, JSON.stringify(queue))
    assert.ok(
      queueStrip.width <= composer.width &&
        Math.abs(queueStrip.x + queueStrip.width / 2 - (composer.x + composer.width / 2)) < 2,
      JSON.stringify({ queueStrip, composer }),
    )
    assert.ok(
      queueStrip.y + queueStrip.height <= composer.y &&
        composer.y - (queueStrip.y + queueStrip.height) <= 12,
      JSON.stringify({ queueStrip, composer }),
    )
    await page.locator('.studio-composer-activity').waitFor()
    const attachment = await page.locator('.studio-composer').evaluate((element) => {
      const style = getComputedStyle(element)
      const activity = document.querySelector('.studio-composer-activity')
      return {
        outside: !element.contains(activity),
        inputRadius: parseFloat(style.borderTopLeftRadius),
        inputBorder: parseFloat(style.borderTopWidth),
        activityBottomBorder: parseFloat(getComputedStyle(activity).borderBottomWidth),
        activityRadius: parseFloat(getComputedStyle(activity).borderTopLeftRadius),
      }
    })
    assert.ok(
      attachment.outside &&
        attachment.inputRadius >= 20 &&
        attachment.inputBorder === 1 &&
        attachment.activityBottomBorder === 0 &&
        attachment.activityRadius > 0 &&
        attachment.activityRadius < attachment.inputRadius,
      'The activity panel sits outside the input border and attaches above its rounded corners: ' +
        JSON.stringify(attachment),
    )
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    )
    await page.getByRole('button', { name: 'Expand composer activity', exact: true }).click()
    const queuedRow = page.locator('[aria-label="Queued follow-ups"] li').first()
    const rowBounds = await queuedRow.boundingBox()
    // Heading, rows and status line share one icon column and one button column.
    const columns = await page.locator('.studio-composer-activity').evaluate((card) => {
      const centre = (node) => {
        const { x, width } = node.getBoundingClientRect()
        return Math.round(x + width / 2)
      }
      const heading = card.querySelector('[aria-label="Queued follow-ups"] > div')
      const row = card.querySelector('[aria-label="Queued follow-ups"] li')
      const face = card.querySelector('.studio-composer-activity-face')
      return {
        icons: [heading, row, face].map((line) =>
          centre(line.querySelector('svg, .studio-composer-pill-spark, :scope > span')),
        ),
        buttons: [heading, face].map((line) => centre([...line.querySelectorAll('svg')].at(-1))),
        steer: centre(row.querySelector('[aria-label^="Steer with queued message"] svg')),
      }
    })
    assert.equal(new Set(columns.icons).size, 1, JSON.stringify(columns))
    assert.equal(new Set([...columns.buttons, columns.steer]).size, 1, JSON.stringify(columns))
    // Narrow panels reserve a second line for actions without squeezing the preview.
    const secondaryActions = await queuedRow.locator('[data-queue-actions]').boundingBox()
    const steerControl = await queuedRow
      .getByRole('button', { name: 'Steer with queued message 1' })
      .boundingBox()
    const actionsBelow = secondaryActions.y >= steerControl.y + steerControl.height
    const extraLineHeight = actionsBelow ? secondaryActions.height + 8 : 0
    assert.ok(rowBounds.height <= 56 + extraLineHeight, JSON.stringify(rowBounds))
    assert.equal(await queuedRow.getByText('You', { exact: true }).count(), 0)
    const preview = queuedRow.locator('[data-queue-preview]').first()
    const ownPreviewBounds = await preview.boundingBox()
    assert.ok(ownPreviewBounds.width >= 80, JSON.stringify(ownPreviewBounds))
    const summary = queuedRow.locator('[data-queue-summary]')
    const summaryBounds = await summary.boundingBox()
    assert.ok(
      Math.abs(
        summaryBounds.y + summaryBounds.height / 2 - steerControl.y - steerControl.height / 2,
      ) < 1,
      'Own queued text and its settings stay vertically centered beside Steer',
    )
    assert.match(await summary.innerText(), / · /, 'Each queued row names its turn settings')
    if (actionsBelow) assert.ok(ownPreviewBounds.y + ownPreviewBounds.height <= secondaryActions.y)
    assert.equal(
      await preview.evaluate((element) => getComputedStyle(element).whiteSpace),
      'nowrap',
    )
    assert.ok(await preview.evaluate((element) => element.scrollWidth > element.clientWidth))
    for (const source of [
      {
        kind: 'thread',
        runtimeId: 'linux',
        threadId: 'reviewer',
        title: 'A long review thread name '.repeat(10),
        computerName: 'Linux workstation',
      },
      {
        kind: 'automation',
        automationId: 'daily-review',
        runId: 'run-1',
        title: 'A long automation name '.repeat(10),
      },
      { kind: 'pipeline', url: 'https://github.com/dovocode/dovo-studio/actions/runs/1' },
    ]) {
      await page.evaluate(
        (source) =>
          window.setTask({ queue: window.task.queue.map((item) => ({ ...item, source })) }),
        source,
      )
      const sourceControl = queuedRow.getByRole(source.kind === 'pipeline' ? 'link' : 'button', {
        name:
          source.kind === 'thread'
            ? `Open source thread: ${source.title} · ${source.computerName}`
            : source.kind === 'automation'
              ? `Open source: Automation · ${source.title}`
              : 'Open source: Pipeline watch',
        exact: true,
      })
      await sourceControl.waitFor()
      const bounds = await queuedRow.boundingBox()
      const sourceBounds = await sourceControl.boundingBox()
      const previewBounds = await preview.boundingBox()
      assert.ok(
        bounds.height <= 64 + extraLineHeight,
        JSON.stringify({ source: source.kind, bounds }),
      )
      assert.ok(sourceBounds.y + sourceBounds.height <= previewBounds.y + 1)
      assert.equal(
        await sourceControl.evaluate((element) => getComputedStyle(element).whiteSpace),
        'nowrap',
      )
      const steerBounds = await queuedRow
        .getByRole('button', { name: 'Steer with queued message 1' })
        .boundingBox()
      assert.ok(previewBounds.x + previewBounds.width <= steerBounds.x)
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      )
    }
    await page.evaluate(() =>
      window.setTask({ queue: window.task.queue.map(({ source: _source, ...item }) => item) }),
    )
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    )
    if (screenshots) await page.screenshot({ path: screenshots + '/queue-row-' + width + '.png' })
    await page.getByRole('button', { name: 'Collapse composer activity', exact: true }).click()
    assert.equal(await page.getByRole('button', { name: 'Fork', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Steer agent', exact: true }).count(), 0)
    await page
      .locator('.task-composer')
      .getByRole('button', { name: 'More message actions', exact: true })
      .click()
    await page.getByRole('menuitem', { name: 'Steer now, ahead of 1 queued message' }).waitFor()
    await page.getByRole('menuitem', { name: 'Fork', exact: true }).waitFor()
    if (screenshots) await page.screenshot({ path: screenshots + '/queue-split-' + width + '.png' })
    await page.keyboard.press('Escape')
  }
  // Preferring Steer does not let an ordinary send pass a message that already waits.
  await page.evaluate(() => {
    window.setFollowUp('steer')
    window.setTask({})
  })
  await page.getByRole('button', { name: 'Queue follow-up', exact: true }).waitFor()
  await page.evaluate(() => window.setTask({ queue: [] }))
  await page.getByRole('button', { name: 'Steer agent', exact: true }).waitFor()
  await page
    .locator('.task-composer')
    .getByRole('button', { name: 'More message actions', exact: true })
    .click()
  await page.getByRole('menuitem', { name: 'Queue follow-up' }).waitFor()
  assert.equal(await page.getByRole('menuitem', { name: 'Steer agent' }).count(), 0)
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    window.setSendOptions(false)
    window.setTask({})
  })
  await page
    .locator('.task-composer')
    .getByRole('button', { name: 'More message actions', exact: true })
    .waitFor({ state: 'hidden' })
  // Alt previews and submits the alternative for either saved default, without
  // changing the preference or inverting Alt+Enter a second time.
  const followUpInput = page.getByRole('textbox', { name: 'Message thread', exact: true })
  for (const defaultMode of ['queue', 'steer']) {
    await page.evaluate((mode) => {
      window.setFollowUp(mode)
      window.setTask({ status: 'running', activeRunId: 'alt-follow-up-run' })
    }, defaultMode)
    await followUpInput.fill('Keep this draft while choosing an action')
    const defaultLabel = defaultMode === 'steer' ? 'Steer agent' : 'Queue follow-up'
    const alternateLabel = defaultMode === 'steer' ? 'Queue follow-up' : 'Steer agent'
    await page.getByRole('button', { name: defaultLabel, exact: true }).waitFor()
    await checkIconAction(defaultLabel, new RegExp('^' + defaultLabel + ' \\(Enter\\)$'))
    await page.keyboard.down('Alt')
    const alternateButton = page.getByRole('button', { name: alternateLabel, exact: true })
    await alternateButton.waitFor()
    await checkIconAction(alternateLabel, /\(Alt\+Enter\)$/)
    assert.equal(await followUpInput.inputValue(), 'Keep this draft while choosing an action')
    await page.keyboard.up('Alt')
    await page.getByRole('button', { name: defaultLabel, exact: true }).waitFor()
    // Losing focus without receiving keyup must not leave the alternate action stuck.
    await page.keyboard.down('Alt')
    await alternateButton.waitFor()
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await page.getByRole('button', { name: defaultLabel, exact: true }).waitFor()
    await page.keyboard.up('Alt')
    // Ctrl+Alt (including AltGr) retains the default action.
    await page.keyboard.down('Control')
    await page.keyboard.down('Alt')
    await page.getByRole('button', { name: defaultLabel, exact: true }).waitFor()
    await page.keyboard.up('Alt')
    await page.keyboard.up('Control')
    for (const activation of ['click', 'enter']) {
      await followUpInput.fill(`Alternate ${defaultMode} via ${activation}`)
      const before = await page.evaluate(() => window.requests.length)
      await page.keyboard.down('Alt')
      await alternateButton.waitFor()
      if (activation === 'click') await alternateButton.click()
      else await followUpInput.press('Enter')
      await page.keyboard.up('Alt')
      await page.waitForFunction(
        (before) =>
          window.requests
            .slice(before)
            .some((request) => /\/tasks\/(message|steer)$/.test(request.path)),
        before,
      )
      const sent = await page.evaluate(
        (before) =>
          window.requests
            .slice(before)
            .filter((request) => /\/tasks\/(message|steer)$/.test(request.path)),
        before,
      )
      assert.equal(sent.length, 1, 'One submission per action')
      assert.equal(
        sent[0].path,
        defaultMode === 'steer' ? '/api/tasks/message' : '/api/tasks/steer',
      )
      assert.equal(sent[0].input.runId, defaultMode === 'queue' ? 'alt-follow-up-run' : undefined)
      await page.waitForFunction(() => document.querySelector('textarea')?.value === '')
    }
    await followUpInput.fill('Default restored')
    await page.getByRole('button', { name: defaultLabel, exact: true }).waitFor()
    await page.keyboard.down('Alt')
    await alternateButton.waitFor()
    await page.evaluate(() => window.setTask({ status: 'review', activeRunId: undefined }))
    await page.getByRole('button', { name: 'Send to agent', exact: true }).waitFor()
    await page.keyboard.up('Alt')
  }
  await page.evaluate(() => {
    window.setQueueStaging(true)
    window.setTask({
      status: 'review',
      queuePaused: true,
      queue: [{ id: 'stage-icon', role: 'user', text: 'Paused follow-up', paused: true }],
    })
  })
  await followUpInput.fill('Add this message without starting the queue')
  await checkIconAction('Add to queue', /^Add to queue \(Enter\)$/)
  assert.equal(
    await page.getByRole('button', { name: 'Add to queue', exact: true }).isDisabled(),
    false,
  )
  await followUpInput.fill('')
  await checkIconAction('Add to queue', /^Add to queue \(Enter\)$/)
  assert.equal(
    await page.getByRole('button', { name: 'Add to queue', exact: true }).isDisabled(),
    true,
  )
  await page.evaluate(() => {
    window.setQueueStaging(false)
    window.setFollowUp('queue')
    window.setTask({ queue: [], queuePaused: undefined, contextUsage: undefined })
  })
  // A transcript with unloaded history must keep its loading/error path, not show a new-task hero.
  await page.evaluate(() =>
    window.setTask({ status: 'draft', messages: [], historyBefore: 'earlier' }),
  )
  assert.equal(
    await page.getByRole('heading', { name: 'What would you like to work on?' }).count(),
    0,
  )
  assert.equal(await page.getByRole('button', { name: 'Thread project', exact: true }).count(), 0)
  if (screenshots) {
    for (const device of [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844 },
    ]) {
      await page.setViewportSize(device)
      await page.evaluate(() => {
        window.reset()
        window.setMultiple(false)
      })
      await page.locator('[data-saved="false"]').waitFor()
      await page.getByRole('group', { name: 'Project scope', exact: true }).waitFor()
      await page.screenshot({
        path: screenshots + '/' + device.name + '-single-server-projects.png',
      })
      await page.evaluate(() => window.setMultiple(true))
      await page.screenshot({
        path: screenshots + '/' + device.name + '-all-projects.png',
      })
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      )
      const searchBox = page.getByRole('searchbox', { name: 'Search projects' })
      if (await searchBox.count()) {
        await searchBox.fill('notes')
        assert.equal(
          await page
            .locator('.task-composer [data-composer-above]')
            .getByRole('button', { name: 'Thread project', exact: true })
            .isVisible(),
          true,
        )
        await page.screenshot({ path: screenshots + '/' + device.name + '-searched-projects.png' })
        await searchBox.fill('')
      }
      await page.getByRole('button', { name: 'Thread server', exact: true }).click()
      await page.getByRole('dialog', { name: 'Choose a server' }).waitFor()
      await page.screenshot({ path: screenshots + '/' + device.name + '-server-choice.png' })
      await page.keyboard.press('Escape')
      await closeInfo()
    }
  }
  if (screenshots) {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.evaluate(() => window.showSettings())
    await page.getByRole('button', { name: 'Preferred computer', exact: true }).waitFor()
    await page.waitForFunction(() =>
      document
        .querySelector('[aria-label="Preferred computer"]')
        ?.textContent.includes('Linux workstation'),
    )
    await page.screenshot({ path: screenshots + '/desktop-project-default-server.png' })
  }
  if (screenshots) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => {
      window.hideSettings()
      window.reset()
      window.setRail(true)
      window.setMultiple(false)
      window.setScopeEnabled(false)
    })
    await page.getByRole('button', { name: 'Thread project', exact: true }).click()
    await page.getByRole('button', { name: 'dovo-studio', exact: true }).click()
    await page.getByRole('group', { name: 'Project and checkout', exact: true }).waitFor()
    const rail = page.getByRole('navigation', { name: 'Main navigation', exact: true })
    const tasks = rail.getByRole('button', { name: 'Threads', exact: true })
    const railBox = await rail.boundingBox()
    assert.ok(railBox, 'Activity bar renders with bounds')
    assert.equal(await tasks.getAttribute('aria-current'), 'page')
    await rail.getByRole('button', { name: 'Browser', exact: true }).click()
    assert.equal(
      await rail.getByRole('button', { name: 'Browser', exact: true }).getAttribute('aria-current'),
      'page',
    )
    await tasks.click()
    await page.waitForFunction(() =>
      document
        .querySelector('[aria-label="Choose agent and model"]')
        ?.textContent.includes('6.1 Sol'),
    )
    await page.screenshot({ path: screenshots + '/sidebar-startup.png', scale: 'css' })
    const draft = page.getByRole('textbox', { name: 'Message thread', exact: true })
    await draft.fill('Refine the project start experience')
    await page.locator('[data-saved="true"]').waitFor()
    await page.screenshot({ path: screenshots + '/sidebar-startup-ready.png', scale: 'css' })
    await page.getByRole('button', { name: 'Send to agent', exact: true }).click()
    await page.getByRole('button', { name: 'Stop', exact: true }).waitFor()
    await page.evaluate(() => window.setTask({ status: 'review' }))
    await page.getByRole('button', { name: 'Send to agent', exact: true }).waitFor()
    await page.evaluate(() => document.activeElement?.blur())
    await page
      .locator('.task-composer [data-composer-agent-controls="hidden"]')
      .waitFor({ state: 'attached' })
    await settleComposer()
    await page.screenshot({ path: screenshots + '/sidebar-default-composer.png', scale: 'css' })
    await openInfo()
    await page.screenshot({ path: screenshots + '/sidebar-project-info.png', scale: 'css' })
    await closeInfo()
    await rail.screenshot({ path: screenshots + '/sidebar-detail.png', scale: 'css' })
    await page.evaluate(() => window.setRail(false))
  }
  await page.evaluate(() => {
    window.setRail(true)
    window.setIndicators({ tasks: 'attention', browser: 'unread', jobs: 'attention' })
  })
  const notificationRail = page.getByRole('navigation', { name: 'Main navigation', exact: true })
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await notificationRail
      .getByRole('status', { name: 'Threads: Needs input', exact: true })
      .waitFor()
    assert.equal(
      await notificationRail
        .getByRole('button', { name: 'Browser', exact: true })
        .getAttribute('aria-description'),
      'Unread notifications',
    )
    const dots = await notificationRail
      .locator('.studio-navigation-notification')
      .evaluateAll((elements) =>
        elements.map((element) => {
          const dot = element.getBoundingClientRect(),
            button = element.closest('button').getBoundingClientRect()
          return {
            visible: dot.width > 0 && dot.height > 0,
            inside:
              dot.left >= button.left &&
              dot.right <= button.right &&
              dot.top >= button.top &&
              dot.bottom <= button.bottom,
          }
        }),
      )
    assert.equal(dots.length, 3)
    assert.ok(
      dots.every((dot) => dot.visible && dot.inside),
      JSON.stringify(dots),
    )
  }
  await page.evaluate(() => window.setIndicators({}))
  await notificationRail.locator('.studio-navigation-notification').waitFor({ state: 'detached' })
  await page.evaluate(() => window.setRail(false))
  // Keep counts, status indicators and collapse reachable in the narrow pill.
  await page.evaluate(() => window.setActivity(true))
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    for (const fontSize of [16, 20]) {
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = size + 'px'
      }, fontSize)
      const expand = page.getByRole('button', { name: 'Expand composer activity', exact: true })
      const collapse = page.getByRole('button', { name: 'Collapse composer activity', exact: true })
      if (await expand.count()) await expand.click()
      const checklist = page.getByRole('tab', { name: /Checklist/ })
      const queue = page.getByRole('tab', { name: /Queue/ })
      await queue.waitFor()
      for (const control of [checklist, queue, collapse]) {
        const box = await control.boundingBox()
        assert.ok(
          box.width > 0 && box.x >= 0 && box.x + box.width <= width,
          JSON.stringify({ width, fontSize, box }),
        )
      }
      const header = page.getByRole('tablist', { name: 'Composer activity', exact: true })
      const geometry = () =>
        header.locator('button').evaluateAll((nodes) =>
          nodes.map((node) => {
            const { x, y, width, height } = node.getBoundingClientRect()
            return { x, y, width, height }
          }),
        )
      const pausedGeometry = await geometry()
      await page.evaluate(() => window.setActivityPaused(false))
      await expand.waitFor()
      await expand.click()
      await page.getByRole('tab', { name: /Working/ }).waitFor()
      for (const control of [
        page.getByRole('tab', { name: /Working/ }),
        checklist,
        queue,
        collapse,
      ]) {
        const box = await control.boundingBox()
        assert.ok(
          box.width > 0 && box.x >= 0 && box.x + box.width <= width,
          JSON.stringify({ width, fontSize, box }),
        )
      }
      await page.evaluate(() => window.setActivityPaused(true))
      await expand.waitFor()
      await expand.click()
      await queue.waitFor()
      assert.deepEqual(
        await geometry(),
        pausedGeometry,
        'Pause and unfinished indicators keep the activity tabs steady',
      )
      await collapse.click()
      await expand.waitFor()
      assert.equal(await expand.getAttribute('aria-expanded'), 'false')
      const collapsedBox = await expand.boundingBox()
      assert.ok(
        collapsedBox.width > 0 &&
          collapsedBox.x >= 0 &&
          collapsedBox.x + collapsedBox.width <= width,
        JSON.stringify({ width, fontSize, collapsedBox }),
      )
      if (screenshots)
        await page.screenshot({
          path: screenshots + '/activity-' + width + '-' + fontSize + '.png',
        })
      await expand.click()
      await collapse.waitFor()
    }
  }
  // Light mode, extra composer actions, and errors in an otherwise empty saved draft.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => {
    window.setActivity(false)
    window.hideSettings()
    window.reset()
    document.documentElement.style.fontSize = '16px'
    document.documentElement.classList.remove('dark')
    document.documentElement.dataset.theme = 'light'
  })
  if (screenshots) await page.screenshot({ path: screenshots + '/desktop-empty-light.png' })
  // Starters reach the production conversation path, fill the composer, then leave without moving it.
  const shelf = page.locator('[aria-label="Starter prompts"]')
  await shelf.getByRole('button', { name: /Map codebase/ }).focus()
  await page.keyboard.press('ArrowDown')
  assert.match(await page.evaluate(() => document.activeElement.textContent), /Review changes/)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-label="Message thread"]')
      .value.includes('Review uncommitted changes for bugs or regressions'),
  )
  await page.locator('[aria-label="Starter prompts"][inert]').waitFor({ state: 'attached' })
  await page.getByRole('textbox', { name: 'Message thread', exact: true }).fill('')
  await page
    .locator('[aria-label="Starter prompts"]:not([inert])')
    .getByRole('button', { name: /Map codebase/ })
    .waitFor()
  await page.evaluate(() => window.reset())
  await page.getByRole('button', { name: 'More composer actions', exact: true }).click()
  await page.getByRole('button', { name: 'Stashed drafts', exact: true }).click()
  await page.getByRole('dialog', { name: 'Stashed drafts', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  const addMenu = page.getByRole('button', { name: 'More composer actions', exact: true })
  if ((await addMenu.getAttribute('aria-expanded')) !== 'true') await addMenu.click()
  assert.equal(await page.getByRole('navigation', { name: 'Start with a prompt' }).count(), 0)
  await page.keyboard.press('Escape')
  const sentBefore = await page.evaluate(
    () => window.requests.filter((r) => r.path === '/api/tasks/message').length,
  )
  const draftInput = page.getByRole('textbox', { name: 'Message thread', exact: true })
  await draftInput.fill('Help me build ')
  await page.locator('[data-saved="true"]').waitFor()
  assert(await draftInput.evaluate((node) => document.activeElement === node))
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((r) => r.path === '/api/tasks/message').length,
    ),
    sentBefore,
  )
  await page.evaluate(() => {
    window.testBackground = true
    window.setTask({})
  })
  const foreground = page.getByRole('button', { name: 'Send to agent', exact: true })
  const background = page.getByRole('button', { name: 'Start in background', exact: true })
  await page.keyboard.down('Alt')
  await background.waitFor()
  assert.equal(
    await background.locator('svg').evaluate((icon) => getComputedStyle(icon).rotate),
    '45deg',
  )
  assert.match(await background.getAttribute('title'), /Alt\+Enter/)
  await page.keyboard.up('Alt')
  await foreground.waitFor()
  assert.equal(
    await foreground.locator('svg').evaluate((icon) => getComputedStyle(icon).rotate),
    'none',
  )
  await page.keyboard.down('Control')
  await page.keyboard.down('Alt')
  await foreground.waitFor()
  await page.keyboard.up('Alt')
  await page.keyboard.up('Control')
  await page.keyboard.down('Alt')
  await background.waitFor()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await foreground.waitFor()
  await page.keyboard.up('Alt')
  await page.keyboard.down('Alt')
  await background.waitFor()
  await background.click()
  await page.keyboard.up('Alt')
  await page.waitForFunction(() => window.backgroundStarts.length === 1)
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((request) => request.path === '/api/tasks/message').length,
    ),
    sentBefore + 1,
  )
  await page.evaluate(() => window.setActivityError('Activity fixture unavailable'))
  await page.getByRole('alert').filter({ hasText: 'Activity fixture unavailable' }).waitFor()
  assert.equal(await page.locator('[data-thread-start]').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Composer layout: project/no-project/folder drafts stay centered on commit at desktop, phone and 320px; send, checkout locking, history and overflow checks passed.',
  )
} finally {
  await browser.close()
}
