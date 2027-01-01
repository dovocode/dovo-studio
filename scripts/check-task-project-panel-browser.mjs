import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const resolveDir = root + 'packages/studio-ui/'
const mocks = {
  '../chat/thread-sharing':
    'export const ThreadSharing=({taskId})=><button data-share-task={taskId}>Share thread</button>;',
  // Snapshot previews have their own browser suite; this fixture exercises thread navigation.
  '../../detail/side-thread-changes': 'export const ReviewSideThreadChangesButton=()=>null;',
  '@dovo/studio-core/state': `import {useState,useRef} from 'react';export const useApplicationState=useState;`,
  '@dovo/studio-core': `const quietToast={notify:()=>'',dismiss:()=>{}};export const useToast=()=>quietToast;export * from '../studio-core/src/skins';export * from '../studio-core/src/shortcuts';export {clientScopeKey} from '../client-runtime/src/effects/request-scope';export const useConfirmation=()=>async options=>window.confirmationResponse?.(options)??true;
    export * from '@dovo/protocol';
    export {useTaskWaiting} from '../studio-core/src/use-task-waiting';
    export const updateTask=async()=>{};
    export const providers={};
    export const resolveTaskAgent=()=>undefined;
    export const acpHarnessName=()=>'';
    export const formatDateTime=value=>String(value);
    export const useWorkspace=()=>window.store;
    export const WorkspaceScope=({children})=>children;
    export const useWorkspaceSelector=select=>select(window.store);
    export const sameWorkspaceFields=()=>false;
    export const useStudioHost=()=>window.host;
    export const useAppPreferences=()=>window.preferences;
    export const readAppPreferences=()=>window.preferences;
    export const updateAppPreferences=changes=>{Object.assign(window.preferences,changes);window.render()};
    export const useRuntimeReleaseCheck=()=>({releases:[]});
    export const runtimeUpdate=()=>({available:false});
  `,
  '@dovo/studio-ui': `export {BotAvatar} from '../studio-ui/src/bot-avatar';

    export {Button} from './src/components/ui/button';
    export {Badge} from './src/components/ui/badge';
    export {Disclosure} from './src/disclosure';
    export {Tooltip,TooltipTrigger,TooltipContent} from './src/components/ui/tooltip';
    export {IconButton} from './src/components/icon-button';
    export * from './src/components/ui/dialog';
    export const HarnessFields = () => null;
    export {Input} from './src/components/ui/input';
    export {Checkbox} from './src/components/ui/checkbox';
    export {permissionPolicyUIIssue} from './src/permission-policy-fields';
    export {FormField} from './src/components/form-field';
    export {cn} from './src/lib/utils';
    export * as ContextMenu from '../studio-ui/src/components/ui/context-menu';
    export * as DropdownMenu from '../studio-ui/src/components/ui/dropdown-menu';
    import * as Menu from '../studio-ui/src/components/ui/dropdown-menu';
    export {ProjectIcon} from './src/project-icon';
    export {WorkspaceRowContent} from './src/workspace-row-content';
    export * from './src/sidebar-header';
    export * from './src/pull-request-icon';
    export * as Popover from '../studio-ui/src/components/ui/popover';
    export const MessageResponse=({children})=><div>{children}</div>;
    export {AgentAvatar} from './src/agent-avatar';
    export const useModelLabel=(_address,harness)=>harness?.model?window.modelLabels?.[harness.model]:undefined;
    export const FileTypeIcon=()=>null;
    export const Kbd=({children,...props})=><kbd {...props}>{children}</kbd>;
    export const TaskDefaultSettings=()=> <p>Project defaults</p>;
    export const RepositoryOpenItems=({onSelect,disabled,itemClass})=><Menu.Item className={itemClass} disabled={disabled} onSelect={()=>onSelect('zed','Zed')}>Open in Zed</Menu.Item>;
  `,
  '@dovo/extension-scm/project-transfer': 'export const ProjectTransferDialog=()=>null;',
  '@dovo/extension-scm/projects': 'export const ProjectSettings=()=> <p>Project defaults</p>;',
  '@dovo/extension-scm/repository-actions': `import {useState} from 'react';export function RepositoryActions({onReviewChange}){const [fixture,setFixture]=useState({dirty:true,long:false});window.setGitFixture=changes=>setFixture(previous=>({...previous,...changes}));return <div data-git-changes={fixture.dirty} style={{minHeight:fixture.long?1400:undefined}}><p>Advanced Git actions</p><button onClick={()=>onReviewChange(true)}>Review fixture file</button><button onClick={()=>onReviewChange(false)}>Back to staging fixture</button></div>}`,
  '../dialogs/task-pull-link-dialog': 'export const TaskPullLinkDialog=()=>null;',
  '../dialogs/task-templates-dialog': 'export const TaskTemplatesDialog=()=>null;',
  '../dialogs/saved-prompts-dialog': 'export const SavedPromptsDialog=()=>null;',
  '../dialogs/project-instructions-dialog': 'export const ProjectInstructionsDialog=()=>null;',
}
const built = await build({
  stdin: {
    resolveDir,
    loader: 'tsx',
    contents: `
    import {createRoot} from 'react-dom/client';
    import {useState,useRef} from 'react';
    import {SidebarHeaderLayout,SidebarHeader,HeaderFallback} from './src/sidebar-header';
    import {TooltipProvider} from './src/components/ui/tooltip';
    import {ActivityBar} from '../studio-shell/src/activity-bar';
    import {TitleBar} from '../studio-shell/src/title-bar';
    import {TaskRow} from '../extension-tasks/src/list/task-row';
    import {TaskHeader} from '../extension-tasks/src/detail/task-header';
    import {TaskProjectPanel} from '../extension-tasks/src/detail/task-project-panel';
    import {ThreadInfoPanel,TaskProjectPanelRoot} from '../extension-tasks/src/detail/thread-info-panel';
    import {Popover} from '@dovo/studio-ui';
    import {TaskTools} from '../extension-tasks/src/detail/task-tools';
    import {TaskLinkedPullPanel} from '../extension-tasks/src/detail/task-linked-pull-panel';
    window.gitState={branch:'fix/reconnection',dirty:true,ahead:0,behind:0,tracking:true,canPush:true};window.setGitState=state=>{window.gitState={branch:'fix/reconnection',...state};document.dispatchEvent(new Event('visibilitychange'))};window.preferences={shortcutOverrides:{},savedFilterViews:[],confirmDelete:true,confirmUnpin:false,threadInfoSections:{}};window.calls=[];window.clientOpens=[];window.host={repositoryOpener:{open:async input=>window.clientOpens.push(input)},appInfo:{version:'0.0.9',channel:'nightly'},navigate:target=>window.navigation=target,openExternalLink:url=>window.opened=url,openThread:target=>window.openedThread=target};
    const repo={id:'repo',name:'Project',path:'/project',branch:'main'};
    const root=createRoot(document.getElementById('app'));
    let initial={id:'thread',title:'Fix reconnection',repositoryId:'repo',agentId:'',status:'done',createdAt:'2026-10-14',messages:[],files:[{path:'connection.ts',before:'old connection\\nremove timeout\\n',after:'new connection\\nrestore session\\nhandle network switch\\n'}],draft:'',example:false,harness:{provider:'codex',model:'gpt-6.1-sol',reasoning:'medium',permission:'full-access',instructions:'',endpoint:''},execution:'worktree',checkoutBranch:'fix/reconnection',turns:[],linkedPullRequests:[{number:7,url:'https://github.com/test/project/pull/7',repositoryUrl:'https://github.com/test/project',title:'Fix iOS reconnection across Wi-Fi switches'},{number:9,url:'https://github.com/test/project/pull/9',repositoryUrl:'https://github.com/test/project',title:'Preserve the runtime session'}],pullStatus:{number:7,url:'https://github.com/test/project/pull/7',state:'open',checks:'passed',checkedAt:''}};
    window.lineage=[];
    function App(){
      const [task,setTask]=useState(initial),[panel,setPanel]=useState(false),[surface,setSurface]=useState('chat'),[hideSidebar,setHideSidebar]=useState(false),[toolsWidth,setToolsWidth]=useState(0),[bottomTerminal,setBottomTerminal]=useState(false);const lastTool=useRef('files');const selectSurface=next=>{window.surface=next;if(next!=='chat'&&next!=='terminal')lastTool.current=next;setSurface(next);setToolsWidth(next==='chat'?0:380)};window.generalProject=()=>{repo.kind='scratch';repo.name='No project';selectSurface('chat');setPanel(true)};window.hideSidebar=setHideSidebar;window.setToolsWidth=setToolsWidth;
      window.setLineage=enabled=>{
        window.lineage=enabled?[
          {...task,id:'child-review',title:'Review browser',spawnParent:{runtimeId:'runtime',threadId:task.id},subagents:[{id:'native-review',name:'Native reviewer',provider:'codex',status:'working',sessionLive:true,startedAt:new Date(Date.now()-2*3600000).toISOString()}]},
          {...task,id:'grandchild',title:'Check page menus',status:'draft',spawnParent:{runtimeId:'runtime',threadId:'child-review'}},
          {...task,id:'child-finished',title:'Deploy build',status:'done',spawnParent:{runtimeId:'runtime',threadId:task.id}},
        ]:[];
        setTask(task=>({...task,threadWatches:enabled?[{
          relation:'spawned',runtimeId:'remote',threadId:'child-review',computerName:'Remote computer',status:'watching',offline:false,
          snapshot:{runtimeId:'remote-identity',title:'Remote review',phase:'running',statusAt:new Date(Date.now()-14*3600000).toISOString(),revision:'one',attention:[],watches:{pipelines:0,pullRequests:0,failures:0}},
        }]:[]}));
      };
      window.setToolContent=(subagents,artifacts,watches=[])=>{window.savedArtifacts=artifacts;setTask(task=>({...task,subagents,threadWatches:watches,status:task.status==='done'?'draft':'done'}))};
      window.switchThread=()=>setTask(task=>({...task,id:task.id==='other-thread'?'thread':'other-thread',title:task.id==='other-thread'?'Fix reconnection':'Another thread'}));window.setPullState=(state,draft=false)=>setTask(task=>({...task,pullStatus:{...task.pullStatus,state,draft,checks:'failed'}}));
      window.setParent=spawnParent=>setTask(task=>({...task,spawnParent}));window.setContextUsage=contextUsage=>setTask(task=>({...task,contextUsage}));window.clearPulls=()=>setTask(task=>({...task,linkedPullRequests:[],pullRequest:undefined,pullStatus:undefined}));window.clearFiles=()=>setTask(task=>({...task,files:[]}));window.setProjectActions=actions=>{repo.actions=actions;setTask(task=>({...task}))};
      window.setHeaderHarness=provider=>setTask(task=>({...task,harnessHandoff:provider?{id:'handoff',provider,createdAt:'2026-10-14T10:00:00Z'}:undefined}));
      window.showBot=()=>setTask(task=>({...task,title:'Release Bot',bot:{role:'Release lead',state:'active'}}));
      window.setTaskHarness=(harness,labels={})=>{window.modelLabels=labels;setTask(task=>({...task,harness}))};
      const request=async(path,input)=>{
        window.calls.push({path,input});
        if(path==='/api/scm/open-location')return {path:'/remote/worktree',runtimeId:'remote',sshAddress:'ssh://dominic@runtime',kind:'folder'};
        if(path==='/api/artifacts/list')return {artifacts:window.savedArtifacts??[],links:[]};
        if(path==='/api/scm/action-state')return window.gitState;
        if(path==='/api/terminals/run')return {id:'project-action-terminal'};
        if(path==='/api/tasks/waiting')return {dependencies:window.stopped?[]:[{kind:'pipeline',repositoryId:'repo',target:'8',label:'Pipeline run 8',project:'Project',url:'https://github.com/test/project/actions/runs/8',status:'in_progress',checkedAt:''}],related:[{label:'PR #7',project:'Project',url:'https://github.com/test/project/pull/7'}]};
        if(path==='/api/workspace'){const updates=Object.fromEntries(Object.entries(input.changes).map(([key,change])=>[key,change.after??undefined]));setTask(t=>({...t,...updates}));return {revision:2,outcome:'applied'};}
        if(path==='/api/tasks/worktree-thread')return {id:'new-thread'};
        if(path==='/api/tasks/title')return {title:'New title'};
        return {ok:true};
      };
      const activeRequest=async(path,input,...rest)=>{if(path==='/api/tasks/waiting'&&input.unlink)window.stopped=true;return request(path,input,...rest)};
      window.store={workspace:{tasks:[task,...window.lineage],repositories:[repo],agents:[]},snapshot:{runtimeHost:'Dominic Mac',questions:[],approvals:[],terminals:[],threadBehaviorSupported:true},connection:{address:'http://runtime',token:'token'},activeRuntimeId:'runtime',runtimes:[],connected:true,request:activeRequest,
        runtimeRegistry:{profiles:[]},readRuntime:activeRequest,refreshRuntime:async()=>{},refreshRuntimes:async()=>{},previewTask:async(_,__,___,apply)=>apply(),setWorkspace:()=>{}};
      if(window.cards)return <div style={{width:320,padding:12,background:'var(--sidebar)'}}>{['Project','Mobile app','Runtime','Draft PR'].map((name,i)=><TaskRow key={name} task={{...task,id:name,turns:[{id:'completed',status:'completed',startedAt:'2026-10-14T08:00:00Z',finishedAt:'2026-10-14T08:01:00Z'}],lastViewedTurnId:i%2?'completed':undefined,pullStatus:{...task.pullStatus,state:['open','merged','closed','open'][i],draft:i===3},subagents:i===1?[{id:'native',name:'Native reviewer',provider:'claude',status:'working',sessionLive:true}]:[],title:['Fix reconnection across Wi-Fi switches','Keep sidebar state between restarts','Improve pipeline failure handling','Prepare new project layout'][i]}} selected={i===0} onSelect={()=>window.selectedRow=name} owner={{name:'Dominic Mac',online:true,agents:[],repositories:[{...repo,name}],acpInstallations:[]}} needsInput={false} terminals={0} editable={false} disabled={false}/>)}</div>;
      return <SidebarHeaderLayout collapsed={hideSidebar} onCollapsedChange={setHideSidebar} brand={<TitleBar sidebar platform={window.mobile ? undefined : 'darwin'} online={1} devices={1} onDevices={()=>{}} onSearch={()=>{}}/>}><div className="studio" data-platform={window.mobile ? undefined : 'darwin'}><HeaderFallback><TitleBar platform={window.mobile ? undefined : 'darwin'} section="Threads" online={1} devices={1} onDevices={()=>{}} onSearch={()=>{}}/></HeaderFallback><div style={{display:'flex',minHeight:0,flex:1}}><ActivityBar views={[{id:'tasks',title:'Threads',icon:'tasks'}]} activeId="tasks" onSelect={id=>window.navigation=id}/>{!window.mobile&&<><aside style={{width:300,flexShrink:0,background:'var(--sidebar)',display:hideSidebar?'none':undefined}}><SidebarHeader/></aside></>}<TaskProjectPanelRoot open={panel&&(!window.mobile||surface==='chat')} onOpenChange={setPanel}><div data-thread-content style={{minWidth:0,minHeight:0,flex:1,display:'flex',flexDirection:'column'}}><TaskHeader task={task} compact={window.mobile} surface={surface} onSurface={selectSurface} sidebarVisible={true} hasDiff={false} projectPanelOpen={panel} onProjectPanel={()=>{if(window.mobile)selectSurface('chat');setPanel(value=>!value)}} onCreate={()=>{}} onDeselect={()=>{}}/>
        <div data-thread-workspace style={{position:'relative',display:'flex',minHeight:0,flex:1,marginRight:window.mobile?0:56}}>
        <div data-project-panel-frame style={{position:'relative',minWidth:0,minHeight:0,flex:1}}>
          <ThreadInfoPanel title={task.title}>{panel&&<TaskProjectPanel task={task} onSurface={next=>{setPanel(false);selectSurface(next)}} onTerminal={()=>{}}/>}</ThreadInfoPanel>
        </div>
        {!window.mobile&&<aside data-tools-sidebar style={{width:toolsWidth,flexShrink:0}}/>}
        {!window.mobile&&<TaskTools task={task} artifactsEnabled surface={surface} onSelect={next=>selectSurface(next===surface?'chat':next)} hasDiff={task.files.length>0} hasLinkedPulls={!!task.linkedPullRequests?.length} onTools={()=>selectSurface(surface==='chat'?lastTool.current:'chat')} bottomTerminalOpen={bottomTerminal} onBottomTerminal={()=>setBottomTerminal(value=>!value)}/>}
        {surface==='linked-pulls'&&<TaskLinkedPullPanel task={task} onPullLink={url=>{window.selectedPull=url;return true}} onClose={()=>setSurface('chat')}/>}
        </div></div></TaskProjectPanelRoot></div></div></SidebarHeaderLayout>;
    }
    window.render=()=>root.render(<TooltipProvider><App/></TooltipProvider>);window.render();
  `,
  },
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  conditions: ['development'],
  define: { 'process.env.NODE_ENV': '"development"' },
  plugins: [
    {
      name: 'project-panel-fixture',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'fixture' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir,
        }))
      },
    },
  ],
})
const stylesheet = process.env.DOVO_BROWSER_STYLE_PATH
  ? await readFile(process.env.DOVO_BROWSER_STYLE_PATH, 'utf8')
  : (
      await Promise.all(
        (await readdir(root + 'apps/web/dist/client/assets'))
          .filter((name) => name.endsWith('.css'))
          .map((name) => readFile(root + 'apps/web/dist/client/assets/' + name, 'utf8')),
      )
    ).join('\n')
const browser = await chromium.launch({ headless: true })
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1200, height: 900 },
    })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (error) => {
      errors.push(error.message)
      console.error(error.message)
    })
    await page.setContent('<div id="app" class="studio"></div>')
    if (stylesheet)
      await page.addStyleTag({
        content:
          stylesheet +
          '#app{height:100dvh;background:var(--background);color:var(--foreground)} [aria-label="Thread pull requests"]{width:min(360px,100%);height:calc(100% - 48px);margin-left:auto} .studio-tools-navigation{position:absolute;right:-56px;top:0;bottom:0} @media(min-width:600px){[aria-label="Thread pull requests"]{margin-right:56px}}',
      })
    await page.evaluate((mobile) => {
      window.mobile = mobile
    }, mobile)
    await page.addScriptTag({ content: built.outputFiles[0].text })
    if (!mobile) {
      const tools = page.getByRole('navigation', { name: 'Thread tools' })
      await page.waitForFunction(() =>
        window.calls.some((call) => call.path === '/api/artifacts/list'),
      )
      assert.equal(await tools.getByRole('button', { name: 'Agents', exact: true }).count(), 0)
      assert.equal(await tools.getByRole('button', { name: 'Artifacts', exact: true }).count(), 0)
      await page.evaluate(() =>
        window.setToolContent(
          [{ id: 'native', name: 'Reviewer', provider: 'codex', status: 'completed' }],
          [{ id: 'saved' }],
        ),
      )
      await tools.getByRole('button', { name: 'Agents', exact: true }).waitFor()
      assert.equal(
        await tools
          .getByRole('button', { name: 'Agents', exact: true })
          .locator('[data-tool-count]')
          .textContent(),
        '1',
      )
      await tools.getByRole('button', { name: 'Artifacts', exact: true }).waitFor()
      await page.evaluate(() =>
        window.setToolContent(
          [],
          [],
          [{ relation: 'spawned', runtimeId: 'remote', threadId: 'child', status: 'watching' }],
        ),
      )
      await tools
        .getByRole('button', { name: 'Artifacts', exact: true })
        .waitFor({ state: 'detached' })
      assert.equal(await tools.getByRole('button', { name: 'Agents', exact: true }).count(), 1)
      await page.evaluate(() => window.setToolContent([], []))
      await tools
        .getByRole('button', { name: 'Agents', exact: true })
        .waitFor({ state: 'detached' })

      const files = tools.getByRole('button', { name: 'Files', exact: true })
      await files.click()
      assert.equal(await files.getAttribute('aria-pressed'), 'true')
      if (stylesheet) {
        await page.evaluate(() => {
          document.documentElement.dataset.theme = 'dark'
          document.documentElement.classList.add('dark')
        })
        const style = await files.evaluate(async (button) => {
          await Promise.all(
            button
              .getAnimations()
              .filter((animation) => animation instanceof CSSTransition)
              .map((animation) => animation.finished),
          )
          const style = getComputedStyle(button)
          const probe = document.createElement('span')
          probe.style.backgroundColor = 'var(--selection)'
          button.append(probe)
          const expectedFill = getComputedStyle(probe).backgroundColor
          probe.remove()
          return {
            radius: style.borderRadius,
            shadow: style.boxShadow,
            fill: style.backgroundColor,
            sheen: style.backgroundImage,
            expectedFill,
          }
        })
        assert.equal(style.radius, '10px')
        assert.equal(style.shadow, 'none', 'Selected tools have a flat fill')
        assert.equal(style.fill, style.expectedFill, 'Selected tools use the shared selection fill')
        assert.equal(style.sheen, 'none', 'Selected tools have a flat fill')
        assert.notEqual(
          await files.evaluate((button) => getComputedStyle(button, '::before').backgroundColor),
          'rgba(0, 0, 0, 0)',
        )
        assert.equal((await tools.boundingBox()).width, 44)
        const previews = await tools.getByRole('group', { name: 'Previews' }).boundingBox()
        const rail = await tools.boundingBox()
        assert.ok(
          rail.y + rail.height - previews.y - previews.height < 16,
          'Previews anchor to the rail footer',
        )
        await page.screenshot({ path: '/tmp/dovo-right-sidebar-dark.png', animations: 'disabled' })
        await page.evaluate(() => {
          document.documentElement.dataset.themeGlow = '0'
          document.documentElement.dataset.themeGradients = 'false'
        })
        await page.waitForFunction(
          () =>
            getComputedStyle(document.querySelector('[aria-label="Files"]')).backgroundImage ===
            'none',
        )
        assert.equal(
          await files.evaluate((button) => getComputedStyle(button).boxShadow),
          'none',
          'Selected tools stay flat with glow disabled',
        )
        await page.evaluate(() => {
          delete document.documentElement.dataset.themeGlow
          delete document.documentElement.dataset.themeGradients
          document.documentElement.classList.remove('dark')
          document.documentElement.dataset.theme = 'light'
        })
        await page.screenshot({ path: '/tmp/dovo-right-sidebar-light.png', animations: 'disabled' })
        await page.evaluate(() => {
          document.documentElement.classList.add('dark')
          document.documentElement.dataset.theme = 'dark'
        })
        // All conditional tools remain usable in a short desktop window.
        await page.evaluate(() =>
          window.setToolContent(
            [{ id: 'native', name: 'Reviewer', provider: 'codex', status: 'completed' }],
            [{ id: 'saved' }],
          ),
        )
        await tools.getByRole('button', { name: 'Artifacts', exact: true }).waitFor()
        await page.setViewportSize({ width: 1200, height: 320 })
        await tools.getByRole('button', { name: 'Devices', exact: true }).click()
        await files.click()
        assert.equal(await files.getAttribute('aria-pressed'), 'true')
        await page.setViewportSize({ width: 1200, height: 900 })
        await tools.evaluate((rail) => {
          rail.scrollTop = 0
        })
        await page.evaluate(() => window.setToolContent([], []))
        await tools
          .getByRole('button', { name: 'Artifacts', exact: true })
          .waitFor({ state: 'detached' })
      }
      await tools.getByRole('button', { name: 'Hide tools pane', exact: true }).click()
      await page.waitForFunction(() => window.surface === 'chat')
    }
    assert.equal(await page.locator('.studio-titlebar').count(), 1)
    if (!mobile) {
      const brand = await page.locator('.studio-titlebar').boundingBox()
      const detail = await page.locator('.studio-task-thread-header').boundingBox()
      assert.equal(brand.y, detail.y, 'Brand and thread controls share one top row')
      assert.equal(await page.locator('.studio-titlebar[data-sidebar-brand=true]').count(), 1)
    }
    assert.equal(
      await page.locator('.studio-titlebar-brand img, .studio-titlebar-brand svg').count(),
      0,
    )
    assert.equal(await page.locator('.studio-titlebar-name').textContent(), 'Dovo Studio')
    await page.locator('.studio-titlebar-brand').getByText('Nightly', { exact: true }).waitFor()
    if (stylesheet)
      await page.screenshot({
        path: `/tmp/dovo-shared-header-thread-${mobile ? 'compact' : 'desktop'}.png`,
      })
    const titleBar = page.locator('[data-thread-content] header:visible').first()
    const projectIcon = await titleBar.getByText('PR', { exact: true }).evaluate((el) => {
      const { width, height } = el.getBoundingClientRect()
      return { width, height, radius: parseFloat(getComputedStyle(el).borderRadius) }
    })
    assert.ok(
      projectIcon.width > 0 &&
        projectIcon.width === projectIcon.height &&
        projectIcon.radius >= projectIcon.width / 2,
      `Expected a round project icon in the title bar, got ${JSON.stringify(projectIcon)}`,
    )
    assert.ok(
      (
        await page
          .locator('[data-thread-content] header')
          .filter({ visible: true })
          .first()
          .innerText()
      ).includes('Project'),
    )
    // The visible desktop rail owns tool navigation; compact layouts retain the title menu.
    await page.getByRole('button', { name: 'Thread actions', exact: true }).first().click()
    const firstMenu = page.getByRole('menu').first()
    if (mobile) {
      assert.equal(
        await firstMenu
          .getByRole('menuitem', { name: 'Chat', exact: true })
          .getAttribute('aria-current'),
        'page',
      )
      for (const name of ['Files', 'Devices', 'Terminal', 'Side chats'])
        assert.equal(await firstMenu.getByRole('menuitem', { name, exact: true }).count(), 1)
      await firstMenu.getByRole('menuitem', { name: 'Devices', exact: true }).click()
      await page.waitForFunction(() => window.surface === 'devices')
      await page.getByRole('button', { name: 'Thread actions', exact: true }).first().click()
      await page
        .getByRole('menu')
        .first()
        .getByRole('menuitem', { name: 'Chat', exact: true })
        .click()
      await page.waitForFunction(() => window.surface === 'chat')
    } else {
      for (const name of ['Chat', 'Files', 'Devices', 'Terminal', 'Side chats'])
        assert.equal(await firstMenu.getByRole('menuitem', { name, exact: true }).count(), 0)
      await firstMenu.getByRole('menuitem', { name: 'Rename…', exact: true }).waitFor()
      await page.keyboard.press('Escape')
      const header = page.locator('.studio-task-thread-header')
      for (const name of ['Thread actions', 'Linked pull requests', 'Show thread info'])
        await header.getByRole('button', { name, exact: true }).waitFor()
      await page.evaluate(() => window.setHeaderHarness('codex'))
      const harness = header.getByRole('img', { name: 'Codex', exact: true })
      const computer = header.getByRole('img', { name: 'Dominic Mac', exact: true })
      assert.equal(await harness.innerText(), '')
      assert.equal(await computer.innerText(), '')
      await harness.hover()
      await page.getByRole('tooltip', { name: 'Codex', exact: true }).waitFor()
      await computer.focus()
      await page.getByRole('tooltip', { name: 'Dominic Mac', exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await page.evaluate(() => window.setHeaderHarness('claude'))
      await header.getByRole('img', { name: 'Claude Code', exact: true }).waitFor()
      await page.evaluate(() => window.setHeaderHarness(undefined))
      assert.equal(
        await header.locator('[data-thread-info-branch]').textContent(),
        'fix/reconnection',
      )
      // The activity pill above the composer shows the run state and its elapsed time.
      assert.doesNotMatch(await header.innerText(), /Working|\d+[smhd]\b/)
      assert.equal(await header.getByRole('button', { name: 'Show tools pane' }).count(), 0)
      assert.equal(await header.getByRole('button', { name: 'Show bottom terminal' }).count(), 0)
      const tools = page.getByRole('navigation', { name: 'Thread tools' })
      assert.equal(
        await tools
          .getByRole('button', { name: 'Linked PRs', exact: true })
          .locator('[data-tool-count]')
          .textContent(),
        '2',
      )
      assert.equal(
        await tools
          .getByRole('button', { name: 'Diff', exact: true })
          .locator('[data-tool-count]')
          .textContent(),
        '1',
      )
      await tools.getByRole('button', { name: 'Devices', exact: true }).click()
      await tools.getByRole('button', { name: 'Hide tools pane', exact: true }).click()
      await page.waitForFunction(() => window.surface === 'chat')
      await tools.getByRole('button', { name: 'Show tools pane', exact: true }).click()
      await page.waitForFunction(() => window.surface === 'devices')
      await tools.getByRole('button', { name: 'Hide tools pane', exact: true }).click()
      await tools.getByRole('button', { name: 'Show bottom terminal', exact: true }).click()
      assert.equal(
        await tools
          .getByRole('button', { name: 'Hide bottom terminal', exact: true })
          .getAttribute('aria-pressed'),
        'true',
      )
      await tools.getByRole('button', { name: 'Hide bottom terminal', exact: true }).click()
      await page.waitForFunction(() => window.surface === 'chat')
    }
    const chatWidth = (await page.locator('[data-thread-content]').boundingBox()).width
    await page.getByRole('button', { name: 'Show thread info', exact: true }).click()
    await page.getByRole('complementary', { name: 'Thread info', exact: true }).waitFor()
    const info = page.getByRole('complementary', { name: 'Thread info', exact: true })
    if (stylesheet) {
      const material = await info.evaluate((panel) => {
        const probe = document.createElement('span')
        probe.style.backgroundColor =
          'color-mix(in oklch, var(--surface-module-effective) 94%, var(--surface-l1-shell))'
        panel.append(probe)
        const expected = getComputedStyle(probe).backgroundColor
        probe.remove()
        const style = getComputedStyle(panel)
        return {
          fill: style.backgroundColor,
          filter: style.backdropFilter,
          border: parseFloat(style.borderTopWidth),
          headerBorder: parseFloat(
            getComputedStyle(panel.querySelector('header')).borderBottomWidth,
          ),
          expected,
        }
      })
      assert.equal(material.fill, material.expected, 'Thread info uses the elevated card surface')
      assert.ok(material.border > 0, 'Thread info has a card outer border')
      assert.ok(material.headerBorder > 0, 'Thread info header has a hairline divider')
      assert.equal(material.filter, 'none', 'Thread Info does not refract the thread behind it')
    }
    assert.equal(
      await info
        .getByRole('button', { name: 'More details', exact: true })
        .getAttribute('aria-expanded'),
      'false',
    )
    assert.equal(await info.getByRole('button', { name: 'Share thread', exact: true }).count(), 0)
    const agentRow = info.getByRole('button', { name: 'Agent & model', exact: true })
    await agentRow.waitFor()
    await agentRow.getByText('Codex', { exact: true }).waitFor()
    await agentRow.getByText('6.1 Sol', { exact: true }).waitFor()
    await agentRow.getByText('Medium', { exact: true }).waitFor()
    assert.equal(await agentRow.locator('svg[data-harness="codex"]').count(), 1)
    assert.equal(await agentRow.getAttribute('title'), 'Codex · 6.1 Sol · Medium')
    await page.evaluate(() =>
      window.setTaskHarness(
        {
          provider: 'acp',
          acpInstallationId: 'antigravity-acp',
          model: 'gemini-4-neon',
          reasoning: 'xhigh',
          permission: 'full-access',
          instructions: '',
          endpoint: '',
        },
        { 'gemini-4-neon': 'Gemini 4 Neon' },
      ),
    )
    await agentRow.getByText('Antigravity', { exact: true }).waitFor()
    await agentRow.getByText('4 Neon', { exact: true }).waitFor()
    await agentRow.getByText('Extra', { exact: true }).waitFor()
    assert.equal(await agentRow.getByText('Extra High').count(), 0)
    assert.equal(await agentRow.locator('svg[data-harness="antigravity"]').count(), 1)
    assert.equal(await agentRow.getAttribute('title'), 'Antigravity · 4 Neon · Extra')
    if (stylesheet && !mobile)
      await info.screenshot({ path: '/tmp/dovo-thread-info-antigravity-desktop.png' })
    await page.evaluate(() =>
      window.setTaskHarness({
        provider: 'codex',
        model: 'gpt-6.1-sol',
        reasoning: 'medium',
        permission: 'full-access',
        instructions: '',
        endpoint: '',
      }),
    )
    await agentRow.getByText('6.1 Sol', { exact: true }).waitFor()
    assert.equal(await info.locator('.studio-project-path').isVisible(), false)
    await page.evaluate(() =>
      window.setContextUsage({ used: 170000, limit: 200000, updatedAt: new Date().toISOString() }),
    )
    await info.getByText('85% used', { exact: true }).waitFor()
    assert.ok((await info.boundingBox()).height <= 340, 'Compact inspector must fit within 340px')
    if (!mobile) assert.equal((await info.boundingBox()).width, 352)
    if (stylesheet)
      await info.screenshot({
        path: `/tmp/dovo-thread-info-compact-${mobile ? 'narrow' : 'desktop'}.png`,
      })
    await page.evaluate(() => window.setLineage(true))
    const summaryLineage = info.getByRole('region', { name: 'Agent lineage', exact: true })
    await summaryLineage.getByText('Check page menus', { exact: true }).waitFor()
    await summaryLineage.getByText('Native reviewer', { exact: true }).waitFor()
    assert.equal(
      await summaryLineage.getByText('Fix reconnection', { exact: true }).count(),
      0,
      'Main thread must stay out of Agent lineage',
    )
    assert.equal(
      await summaryLineage.getByText('Deploy build', { exact: true }).count(),
      0,
      'Finished child threads must stay hidden by default',
    )
    const finishedToggle = summaryLineage.getByRole('button', { name: '1 finished', exact: true })
    assert.equal(await finishedToggle.getAttribute('aria-expanded'), 'false')
    await finishedToggle.click()
    await summaryLineage.getByText('Deploy build', { exact: true }).waitFor()
    const hideFinishedToggle = summaryLineage.getByRole('button', {
      name: 'Hide finished',
      exact: true,
    })
    assert.equal(await hideFinishedToggle.getAttribute('aria-expanded'), 'true')
    await page.getByRole('button', { name: 'Hide thread info', exact: true }).click()
    await page.getByRole('button', { name: 'Show thread info', exact: true }).click()
    assert.equal(
      await summaryLineage.getByText('Deploy build', { exact: true }).count(),
      0,
      'Reopening thread info must keep finished agents hidden',
    )
    assert.equal(
      await info
        .getByRole('button', { name: 'More details', exact: true })
        .getAttribute('aria-expanded'),
      'false',
    )
    const summaryChild = summaryLineage.getByRole('button', {
      name: 'Open child thread Review browser',
      exact: true,
    })
    assert.equal(await info.getByText('Review browser', { exact: true }).count(), 1)
    await summaryChild.click()
    assert.deepEqual(await page.evaluate(() => window.openedThread), {
      runtimeId: 'runtime',
      threadId: 'child-review',
      title: 'Review browser',
      parent: { runtimeId: 'runtime', threadId: 'thread', title: 'Fix reconnection' },
    })
    const remote = summaryLineage.getByRole('button', { name: 'Open child thread Remote review' })
    const remoteStatus = remote.locator('.studio-thread-status')
    assert.equal(await remoteStatus.innerText(), '14h')
    assert.equal(await remoteStatus.locator('span + svg').count(), 1)
    assert.match(await remote.getAttribute('aria-description'), /Running/)
    await remote.click()
    assert.deepEqual(await page.evaluate(() => window.openedThread), {
      runtimeId: 'remote-identity',
      runtimeIdentity: 'remote-identity',
      threadId: 'child-review',
      title: 'Remote review',
      parent: { runtimeId: 'runtime', threadId: 'thread', title: 'Fix reconnection' },
    })
    const nativeRow = summaryLineage.getByRole('button', {
      name: 'Open child thread Native reviewer',
    })
    assert.equal(await nativeRow.locator('.studio-thread-status').innerText(), '2h')
    await nativeRow.click()
    const native = await page.evaluate(() => window.openedThread)
    assert.match(native.nativeAgentKey, /^[a-f0-9]{64}$/)
    assert.deepEqual(native, {
      runtimeId: 'runtime',
      threadId: 'child-review',
      title: 'Native reviewer',
      nativeAgentKey: native.nativeAgentKey,
    })
    await page.evaluate(() => window.setLineage(false))
    await summaryLineage.waitFor({ state: 'hidden' })
    await info.getByRole('button', { name: 'More details', exact: true }).click()
    await info.getByRole('button', { name: 'Share thread', exact: true }).waitFor()
    await page.evaluate(() => window.setContextUsage(undefined))
    await info
      .getByRole('region', { name: 'Context usage', exact: true })
      .waitFor({ state: 'hidden' })
    assert.equal(await info.getByRole('region', { name: 'Context usage', exact: true }).count(), 0)
    await page.evaluate(() =>
      window.setContextUsage({ used: 170000, limit: 200000, updatedAt: new Date().toISOString() }),
    )
    await info.getByText('85% used', { exact: true }).waitFor()
    assert.equal(
      await info.getByRole('meter', { name: 'Agent context used' }).getAttribute('aria-valuenow'),
      '85',
    )
    const infoBounds = await info.boundingBox()
    await info.getByRole('button', { name: 'Customize thread info', exact: true }).click()
    const customization = page.getByRole('menu', { name: 'Customize thread info', exact: true })
    await customization.waitFor()
    const customizationBounds = await customization.boundingBox()
    assert.ok(infoBounds && customizationBounds)
    for (const dimension of ['x', 'y', 'width'])
      assert.ok(
        Math.abs(infoBounds[dimension] - customizationBounds[dimension]) <= 2,
        JSON.stringify({ dimension, infoBounds, customizationBounds, mobile }),
      )
    assert.ok(customizationBounds.height >= infoBounds.height - 1)
    assert.equal(await customization.getByRole('menuitemcheckbox').count(), 13)
    await page.getByRole('menuitem', { name: 'Move Context usage up', exact: true }).click()
    await page.waitForFunction(() => {
      const nodes = Array.from(document.querySelectorAll('[data-thread-info-section]')).map(
        (node) => node.dataset.threadInfoSection,
      )
      return nodes.indexOf('usage') < nodes.indexOf('lineage')
    })
    const reordered = await page
      .locator('[data-thread-info-section]')
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.threadInfoSection))
    assert.ok(reordered.indexOf('usage') < reordered.indexOf('lineage'))
    await page.getByRole('menuitem', { name: 'Move Context usage up', exact: true }).click()
    await page.waitForFunction(() => {
      const nodes = Array.from(document.querySelectorAll('[data-thread-info-section]')).map(
        (node) => node.dataset.threadInfoSection,
      )
      return nodes.indexOf('usage') < nodes.indexOf('activity')
    })
    const reorderedAgain = await page
      .locator('[data-thread-info-section]')
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.threadInfoSection))
    assert.ok(reorderedAgain.indexOf('usage') < reorderedAgain.indexOf('activity'))
    const contextChoice = page.getByRole('menuitemcheckbox', { name: 'Context usage', exact: true })
    await contextChoice.click()
    assert.equal(await contextChoice.getAttribute('aria-checked'), 'false')
    await page.keyboard.press('Escape')
    assert.equal(
      await info
        .getByRole('button', { name: 'Customize thread info', exact: true })
        .evaluate((button) => button === document.activeElement),
      true,
    )
    await info
      .getByRole('region', { name: 'Context usage', exact: true })
      .waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Hide thread info', exact: true }).click()
    await page.getByRole('button', { name: 'Show thread info', exact: true }).click()
    await page.getByRole('button', { name: 'More details', exact: true }).click()
    assert.equal(await info.getByRole('region', { name: 'Context usage', exact: true }).count(), 0)
    await info.getByRole('button', { name: 'Customize thread info', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Reset to default', exact: true }).click()
    await info.getByText('85% used', { exact: true }).waitFor()

    await info.getByRole('button', { name: 'Customize thread info', exact: true }).click()
    const sectionChoices = page.getByRole('menuitemcheckbox')
    for (let index = 0; index < (await sectionChoices.count()); index++)
      await sectionChoices.nth(index).click()
    await page.keyboard.press('Escape')
    assert.equal(
      await info.getByRole('button', { name: 'Customize thread info', exact: true }).isVisible(),
      true,
    )
    assert.equal(await info.getByRole('region', { name: 'Context usage', exact: true }).count(), 0)
    await info.getByRole('button', { name: 'Customize thread info', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Reset to default', exact: true }).click()
    const customizeTrigger = info.getByRole('button', {
      name: 'Customize thread info',
      exact: true,
    })
    await customizeTrigger.focus()
    await page.keyboard.press('Enter')
    await customization.waitFor()
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-label') === 'Done customizing thread info',
    )
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('role') === 'menuitemcheckbox',
    )
    await page.keyboard.press('Escape')
    await customization.waitFor({ state: 'hidden' })
    await customizeTrigger.click()
    await page.getByRole('menuitem', { name: 'Done customizing thread info', exact: true }).click()
    await customization.waitFor({ state: 'hidden' })
    await customizeTrigger.click()
    const threadBounds = await page.locator('[data-thread-content]').boundingBox()
    await page.mouse.click(threadBounds.x + 10, threadBounds.y + 2)
    await customization.waitFor({ state: 'hidden' })
    await info.waitFor()
    await page.evaluate(() => window.setLineage(true))
    const lineage = page.getByRole('region', { name: 'Agent lineage', exact: true })
    await lineage.getByText('Check page menus', { exact: true }).waitFor()
    await lineage.getByText('Native reviewer', { exact: true }).waitFor()
    await lineage.getByRole('button', { name: 'Open child thread Review browser' }).click()
    assert.equal(await page.evaluate(() => window.openedThread.threadId), 'child-review')
    await page.evaluate(() => window.setLineage(false))
    const popover = await page
      .getByRole('complementary', { name: 'Thread info', exact: true })
      .boundingBox()
    assert.ok(popover && popover.width <= 390 && popover.width > 0)
    assert.ok(popover.height <= 480 && popover.height > 0)
    // A short window must scroll inside the floating panel, without moving its header.
    await page.setViewportSize({ width: mobile ? 390 : 1200, height: 480 })
    const infoScroll = info.locator('.studio-thread-info-scroll')
    const headerBeforeScroll = await info.locator('header').boundingBox()
    await infoScroll.hover()
    await page.mouse.wheel(0, 1000)
    await page.waitForFunction(() => {
      const viewport = document.querySelector('.studio-thread-info-scroll')
      return viewport.scrollTop > 0
    })
    assert.deepEqual(await info.locator('header').boundingBox(), headerBeforeScroll)
    await infoScroll.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    assert.ok(
      await infoScroll.evaluate(
        (element) => element.scrollHeight - element.clientHeight - element.scrollTop <= 1,
      ),
      'All Thread Info content remains reachable within its own scroll area',
    )
    await infoScroll.evaluate((element) => {
      element.scrollTop = 0
    })
    await page.setViewportSize({ width: mobile ? 390 : 1200, height: mobile ? 844 : 900 })
    const workspace = await page.locator('[data-thread-workspace]').boundingBox()
    assert.ok(popover.y > workspace.y)
    assert.ok(popover.y + popover.height < workspace.y + workspace.height)
    assert.ok(popover.x + popover.width < workspace.x + workspace.width)
    assert.equal((await page.locator('[data-thread-content]').boundingBox()).width, chatWidth)
    if (!mobile) {
      const chat = await page.locator('[data-project-panel-frame]').boundingBox()
      assert.ok(
        popover.x > chat.x && popover.x + popover.width < chat.x + chat.width,
        'Info floats inside chat without adding a sidebar column',
      )
    }
    for (const width of mobile ? [320, 390] : [900, 760, 1200]) {
      await page.setViewportSize({ width, height: mobile ? 844 : 900 })
      const panelBounds = await info.boundingBox()
      const workspaceBounds = await page.locator('[data-thread-workspace]').boundingBox()
      assert.ok(panelBounds.x >= workspaceBounds.x - 1)
      assert.ok(panelBounds.x + panelBounds.width <= workspaceBounds.x + workspaceBounds.width + 1)
    }
    assert.equal(
      await page.getByRole('button', { name: 'Close project panel', exact: true }).count(),
      0,
    )
    await page.getByRole('button', { name: 'Hide thread info', exact: true }).click()
    await page
      .getByRole('region', { name: 'Thread info', exact: true })
      .waitFor({ state: 'hidden' })
    if (mobile) {
      // Escape must reach the panel even immediately after its trigger's tooltip closes.
      await page.mouse.move(0, 0)
      await page.getByRole('button', { name: 'Show thread info', exact: true }).hover()
      await page.getByRole('tooltip', { name: 'Show thread info', exact: true }).waitFor()
    }
    await page.getByRole('button', { name: 'Show thread info', exact: true }).click()
    await page.getByRole('button', { name: 'More details', exact: true }).click()
    await page.keyboard.press('Escape')
    await page
      .getByRole('region', { name: 'Thread info', exact: true })
      .waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Show thread info', exact: true }).click()
    await page.getByRole('button', { name: 'More details', exact: true }).click()
    assert.equal(
      await info.getByRole('button', { name: 'Close thread info', exact: true }).count(),
      0,
    )
    await page.getByRole('button', { name: 'Hide thread info', exact: true }).click()
    await page
      .getByRole('region', { name: 'Thread info', exact: true })
      .waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Show thread info', exact: true }).click()
    await page.getByRole('button', { name: 'More details', exact: true }).click()
    await page.locator('[data-thread-content]').click({ position: { x: 10, y: 100 } })
    await page.getByRole('region', { name: 'Thread info', exact: true }).waitFor()
    await page.evaluate(() => window.switchThread())
    await page.getByText('Another thread', { exact: true }).first().waitFor()
    await info.getByRole('button', { name: 'More details', exact: true }).waitFor()
    await page.getByRole('region', { name: 'Thread info', exact: true }).waitFor()
    await page.evaluate(() => window.switchThread())

    await page.getByRole('region', { name: 'Thread info', exact: true }).waitFor()
    await page.getByRole('heading', { name: 'Project', exact: true }).waitFor()
    assert.equal(await page.locator('.studio-project-path').getAttribute('title'), '/project')
    await page.getByText('Uncommitted changes · Synced', { exact: true }).waitFor()
    await info
      .locator('.studio-thread-primary-action')
      .getByText('Commit & push', { exact: true })
      .waitFor()
    await page.getByRole('button', { name: /^Review 1 changed file/ }).waitFor()
    await info.getByRole('button', { name: 'Project actions', exact: true }).click()
    const runActions = page.getByRole('group', { name: 'Run actions', exact: true })
    const projectSetup = page.getByRole('group', { name: 'Project setup', exact: true })
    await runActions.getByText('No actions for Project yet.', { exact: true }).waitFor()
    assert.equal(await projectSetup.getByRole('menuitem').count(), 5)
    await projectSetup.getByRole('menuitem', { name: 'Edit project actions…', exact: true }).click()
    await page.getByRole('dialog', { name: 'Project actions', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.evaluate(() =>
      window.setProjectActions([{ id: 'tests', name: 'Run tests', command: 'pnpm test' }]),
    )
    await info.getByRole('button', { name: 'Project actions', exact: true }).click()
    await runActions.getByRole('menuitem', { name: 'Run tests pnpm test', exact: true }).click()
    await page.waitForFunction(() =>
      window.calls.some(
        (call) =>
          call.path === '/api/terminals/run' &&
          call.input.taskId === 'thread' &&
          call.input.command === 'pnpm test',
      ),
    )
    await page.evaluate(() => window.setProjectActions([]))
    await page.getByRole('button', { name: 'Git actions', exact: true }).click()
    if (stylesheet) {
      const menu = page.getByRole('menu').filter({ hasText: 'Stage, commit & push…' })
      const advanced = menu.getByRole('menuitem', { name: 'Stage, commit & push…', exact: true })
      assert.equal(
        await menu.evaluate((element) => element.classList.contains('studio-menu-surface')),
        true,
      )
      await advanced.hover()
      assert.equal(
        await advanced.evaluate((element) => getComputedStyle(element).backgroundImage),
        'none',
        'Menu choices stay flat inside the menu',
      )
      const highlight = await advanced.evaluate((element) => {
        const probe = document.createElement('span')
        probe.style.backgroundColor = 'var(--studio-selected-fill)'
        element.append(probe)
        const expected = getComputedStyle(probe).backgroundColor
        probe.remove()
        return {
          focused: document.activeElement === element,
          fill: getComputedStyle(element).backgroundColor,
          expected,
        }
      })
      assert.equal(highlight.focused, true, 'The hovered menu choice receives focus')
      assert.equal(
        highlight.fill,
        highlight.expected,
        'The hovered menu choice keeps its highlight',
      )
      const material = await menu.evaluate((element) => {
        const probe = document.createElement('span')
        probe.style.boxShadow = 'var(--studio-surface-shadow)'
        element.append(probe)
        const expected = getComputedStyle(probe).boxShadow
        probe.remove()
        return { shadow: getComputedStyle(element).boxShadow, expected }
      })
      assert.equal(material.shadow, material.expected, 'Menus use only the neutral surface shadow')
      if (!mobile) await page.screenshot({ path: '/tmp/dovo-project-git-menu-effects.png' })
      await page.evaluate(() => {
        document.documentElement.dataset.themeGradients = 'false'
        document.documentElement.dataset.themeGlow = '0'
        document.documentElement.style.setProperty('--studio-glow-strength', '0')
      })
      assert.equal(
        await advanced.evaluate((element) => getComputedStyle(element).backgroundImage),
        'none',
      )
      assert.equal(
        await menu.evaluate((element) => getComputedStyle(element).boxShadow),
        material.expected,
        'Disabling glow keeps only the neutral surface shadow',
      )
      assert.equal(
        await menu.evaluate((element) =>
          getComputedStyle(element).getPropertyValue('--studio-glow-wide').trim(),
        ),
        '0 0 0 transparent',
      )
      if (!mobile) await page.screenshot({ path: '/tmp/dovo-project-git-menu-flat.png' })
      await page.evaluate(() => {
        delete document.documentElement.dataset.themeGradients
        delete document.documentElement.dataset.themeGlow
        document.documentElement.style.removeProperty('--studio-glow-strength')
      })
    }
    await page.getByRole('menuitem', { name: 'Stage, commit & push…', exact: true }).click()
    await page.getByRole('dialog', { name: 'Git & project actions', exact: true }).waitFor()
    const gitDialog = page.getByRole('dialog', { name: 'Git & project actions', exact: true })
    const stagingBounds = await gitDialog.boundingBox()
    const continuation = gitDialog.locator('[data-git-scroll-continuation]')
    const gitScroll = gitDialog.locator('[data-git-actions-scroll]')
    assert.equal(await continuation.count(), 0, 'Fitting content needs no continuation cue')
    await page.evaluate(() => window.setGitFixture({ long: true }))
    await continuation.waitFor()
    assert.equal(await continuation.innerText(), 'More Git & project actions below')
    assert.ok(
      await continuation.evaluate((element) => {
        const viewport = element.parentElement.querySelector('[data-git-actions-scroll]')
        const contentRight =
          viewport.getBoundingClientRect().right - (viewport.offsetWidth - viewport.clientWidth)
        return Math.abs(element.firstElementChild.getBoundingClientRect().right - contentRight) <= 1
      }),
      'The Git continuation divider shares the scroll body content edge',
    )
    assert.ok(
      (await continuation.boundingBox()).y >=
        (await gitScroll.boundingBox()).y + (await gitScroll.boundingBox()).height - 1,
      'The Git continuation occupies its own strip below the content viewport',
    )
    for (const scheme of ['light', 'dark']) {
      const colors = await continuation.evaluate((element, scheme) => {
        const html = document.documentElement
        const previousClass = html.className
        const previousTheme = html.dataset.theme
        try {
          html.classList.toggle('dark', scheme === 'dark')
          html.dataset.theme = scheme
          const dialog = element.closest('[role="dialog"]')
          return {
            cue: getComputedStyle(element.firstElementChild).backgroundColor,
            surface: getComputedStyle(dialog).backgroundColor,
          }
        } finally {
          html.className = previousClass
          if (previousTheme === undefined) delete html.dataset.theme
          else html.dataset.theme = previousTheme
        }
      }, scheme)
      assert.equal(
        colors.cue,
        'rgba(0, 0, 0, 0)',
        `${scheme} Git continuation uses the shared dialog surface without a second fill`,
      )
      assert.notEqual(colors.surface, 'rgba(0, 0, 0, 0)')
    }
    await gitScroll.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await continuation.waitFor({ state: 'detached' })
    await gitScroll.evaluate((element) => {
      element.scrollTop = 0
    })
    await continuation.waitFor()
    await page.evaluate(() => window.setGitFixture({ long: false, dirty: false }))
    await continuation.waitFor({ state: 'detached' })
    assert.ok(
      (await gitDialog.boundingBox()).height < stagingBounds.height,
      'Clean Git stays compact',
    )
    await page.evaluate(() => window.setGitFixture({ dirty: true }))
    assert.deepEqual(await gitDialog.boundingBox(), stagingBounds)
    await gitDialog.getByRole('button', { name: 'Review fixture file', exact: true }).click()
    const reviewBounds = await gitDialog.boundingBox()
    assert.equal(reviewBounds.height, stagingBounds.height, 'Review keeps the Git workspace height')
    if (!mobile) assert.ok(reviewBounds.width > stagingBounds.width + 300)
    await page.evaluate(() => window.setGitFixture({ long: true }))
    assert.equal(
      await continuation.count(),
      0,
      'Review uses its own scrolling without the staging cue',
    )
    await page.evaluate(() => window.setGitFixture({ long: false }))
    assert.ok(
      reviewBounds.x >= 0 && reviewBounds.x + reviewBounds.width <= page.viewportSize().width,
    )
    await gitDialog.getByRole('button', { name: 'Back to staging fixture', exact: true }).click()
    assert.deepEqual(await gitDialog.boundingBox(), stagingBounds)
    await page.keyboard.press('Escape')
    await page
      .getByRole('dialog', { name: 'Git & project actions', exact: true })
      .waitFor({ state: 'hidden' })
    await page.getByRole('complementary', { name: 'Thread info', exact: true }).waitFor()
    assert.equal(
      await page
        .locator('.studio-thread-info-content')
        .getByRole('region', { name: 'Related items and watchers' })
        .count(),
      1,
    )
    await page.getByRole('button', { name: /Watching/ }).waitFor()
    for (const [state, draft, tone] of [
      ['open', false, 'text-status-success'],
      ['merged', false, 'text-status-done'],
      ['closed', false, 'text-status-error'],
      ['open', true, 'text-muted-foreground'],
    ]) {
      await page.evaluate(([state, draft]) => window.setPullState(state, draft), [state, draft])
      await page
        .getByLabel('Linked pull requests', { exact: true })
        .locator('svg')
        .first()
        .waitFor()
      await page.waitForFunction(
        (tone) =>
          document
            .querySelector('[aria-label="Linked pull requests"] svg')
            ?.classList.contains(tone),
        tone,
      )
    }
    await page.evaluate(() => window.setPullState('open'))
    await page.getByRole('button', { name: /Watching/ }).click()
    await page.getByRole('link', { name: 'Project · PR #7', exact: true }).click()
    assert.equal(await page.evaluate(() => window.opened), 'https://github.com/test/project/pull/7')
    await page.getByRole('button', { name: /Open in…/ }).click()
    await page.getByRole('menuitem', { name: 'Open in Zed', exact: true }).click()
    await page.getByRole('button', { name: 'Open in Zed', exact: true }).waitFor()
    assert.equal(
      await page.evaluate(
        () => window.calls.find((call) => call.path === '/api/scm/open-location').input.taskId,
      ),
      'thread',
    )
    assert.equal(await page.evaluate(() => window.clientOpens.at(-1).target), 'zed')
    assert.equal(
      await page.evaluate(() => window.calls.some((call) => call.path === '/api/scm/open-folder')),
      false,
    )
    if (stylesheet) {
      await page.mouse.move(0, 0)
      await page.screenshot({
        path: `/tmp/dovo-project-panel-${mobile ? 'compact' : 'desktop'}.png`,
      })
      await page
        .locator('.studio-thread-info-content')
        .screenshot({ path: `/tmp/dovo-project-card-${mobile ? 'compact' : 'desktop'}.png` })
      assert.equal(
        await page
          .locator('.studio-thread-info-content')
          .evaluate((element) => getComputedStyle(element).borderRadius),
        '0px',
      )
      assert.equal(
        await page
          .locator('.studio-project-path')
          .evaluate((element) => getComputedStyle(element).fontSize),
        '11px',
      )
    }
    if (stylesheet) {
      const totals = await page.locator('.studio-project-diff').boundingBox()
      const card = await page.locator('.studio-project-diff').evaluate((node) => {
        const bounds = node.closest('.studio-thread-info-links').getBoundingClientRect()
        return { x: bounds.x, width: bounds.width }
      })
      assert.ok(totals && card && card.x + card.width - (totals.x + totals.width) <= 16)
    }
    const linkedRow = info.getByLabel('Linked pull requests', { exact: true })
    await linkedRow.getByRole('link', { name: /Open PR #7/ }).waitFor()
    await linkedRow
      .getByRole('button', { name: 'Open PR #9: Preserve the runtime session', exact: true })
      .waitFor()
    const linkedBox = await linkedRow.boundingBox()
    const editorBox = await page
      .getByRole('button', { name: 'Open in Zed', exact: true })
      .boundingBox()
    assert.ok(linkedBox && editorBox && linkedBox.y > editorBox.y)
    assert.equal(
      await linkedRow.locator('xpath=ancestor::section[@aria-label="Pull requests"]').count(),
      1,
    )
    assert.equal(await page.getByRole('button', { name: 'Show 1 more', exact: true }).count(), 0)
    await linkedRow
      .getByRole('button', { name: 'Open PR #9: Preserve the runtime session', exact: true })
      .click()
    assert.equal(await page.evaluate(() => window.opened), 'https://github.com/test/project/pull/9')
    await page.getByRole('button', { name: 'Stop watching Pipeline run 8', exact: true }).click()
    const stopDialog = page.getByRole('dialog', { name: 'Stop watching?', exact: true })
    await stopDialog.getByRole('button', { name: 'Stop watching', exact: true }).click()
    await page.waitForFunction(() => window.calls.some((call) => call.input.unlink))
    await page.getByRole('button', { name: 'Hide thread info', exact: true }).click()
    await page.getByRole('button', { name: 'Thread actions', exact: true }).first().click()
    const menuItems = await page.getByRole('menu').first().getByRole('menuitem').allTextContents()
    assert.ok(
      menuItems.findIndex((label) => label.includes('Rename')) <
        menuItems.findIndex((label) => label.includes('Advanced')),
    )
    assert.ok(
      menuItems.findIndex((label) => label === 'Pin') <
        menuItems.findIndex((label) => label.includes('New thread')),
    )
    assert.ok(menuItems.at(-1).includes('Delete thread'))
    if (stylesheet)
      await page.screenshot({ path: `/tmp/dovo-thread-menu-${mobile ? 'compact' : 'desktop'}.png` })
    await page.getByRole('menuitem', { name: 'Advanced', exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    await page.getByRole('menuitem', { name: 'Auto-settle & archive…', exact: true }).focus()
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Custom…', exact: true }).click()
    if (stylesheet)
      await page.screenshot({
        path: `/tmp/dovo-auto-archive-${mobile ? 'compact' : 'desktop'}.png`,
      })
    await page.getByRole('spinbutton', { name: 'Days in Settled', exact: true }).fill('12')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.waitForFunction(() =>
      window.calls.some((call) => call.input.changes?.archiveAfterSettledDays?.after === 12),
    )
    await page.getByRole('button', { name: 'Thread actions', exact: true }).first().click()
    await page.getByRole('menuitem', { name: 'Advanced', exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    await page.getByRole('menuitem', { name: 'Auto-settle & archive…', exact: true }).focus()
    await page.keyboard.press('Enter')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Never', exact: true })
      .first()
      .click()
    await page.waitForFunction(() =>
      window.calls.some(
        (call) => call.input.changes?.settleBehavior?.after?.settleMerged === false,
      ),
    )
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Thread actions', exact: true }).first().click()
    await page.getByRole('menuitem', { name: 'New thread', exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    await page
      .getByRole('menuitem', { name: 'New thread on fix/reconnection', exact: true })
      .click()
    await page.waitForFunction(() => window.navigation?.entityId === 'new-thread')
    await page.getByRole('button', { name: 'Show thread info', exact: true }).click()
    await page.getByRole('button', { name: 'More details', exact: true }).click()
    await page.getByRole('button', { name: /^Review 1 changed file/ }).click()
    assert.equal(await page.evaluate(() => window.surface), 'changes')
    await page
      .getByRole('region', { name: 'Thread info', exact: true })
      .waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Linked PRs', exact: true }).click()
    const pulls = page.getByRole('region', { name: 'Thread pull requests', exact: true })
    await pulls.waitFor()
    assert.equal(await pulls.getByRole('link').count(), 2)
    await pulls.getByRole('link', { name: /Preserve the runtime session/ }).click()
    assert.equal(
      await page.evaluate(() => window.selectedPull),
      'https://github.com/test/project/pull/9',
    )
    if (stylesheet) {
      await page.mouse.move(0, 0)
      await pulls.screenshot({
        path: `/tmp/dovo-linked-pr-panel-${mobile ? 'compact' : 'desktop'}.png`,
      })
    }
    await page.getByRole('button', { name: 'Close linked pull requests', exact: true }).click()
    assert.equal(await pulls.count(), 0)
    await page.getByRole('button', { name: 'Show thread info', exact: true }).click()
    await page.getByRole('button', { name: 'More details', exact: true }).click()
    await page.evaluate(() =>
      window.setGitState({ dirty: false, ahead: 0, behind: 0, tracking: true, canPush: true }),
    )
    await info
      .locator('.studio-thread-primary-action')
      .getByText('Open PR', { exact: true })
      .waitFor()
    await page.getByRole('button', { name: 'Hide thread info', exact: true }).click()
    await page.evaluate(() => window.clearPulls())
    await page.getByRole('button', { name: 'Linked PRs', exact: true }).waitFor({ state: 'hidden' })
    assert.equal(await page.getByRole('button', { name: 'Linked PRs', exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Show thread info', exact: true }).click()
    await page.getByRole('button', { name: 'More details', exact: true }).click()
    await page.evaluate(() =>
      window.setGitState({ dirty: false, ahead: 0, behind: 0, tracking: true, canPush: true }),
    )
    await info.getByText('Clean · Synced', { exact: true }).waitFor()
    await info.getByRole('button', { name: 'Git actions', exact: true }).waitFor()
    assert.equal(await info.getByText('No changes to commit', { exact: true }).count(), 0)
    await page.evaluate(() => window.clearFiles())
    await info.getByRole('button', { name: 'Changes', exact: true }).waitFor()
    assert.equal(await info.getByText('No changes', { exact: true }).count(), 0)
    assert.equal(
      await info.locator('.studio-thread-primary-action').count(),
      0,
      'Clean checkout has no disabled commit action',
    )
    await page.evaluate(() =>
      window.setGitState({ dirty: false, ahead: 2, behind: 0, tracking: true, canPush: true }),
    )
    await info
      .locator('.studio-thread-primary-action')
      .getByText('Push branch', { exact: true })
      .waitFor()
    await page.evaluate(() =>
      window.setGitState({ dirty: true, ahead: 0, behind: 0, tracking: true, canPush: true }),
    )
    await info
      .locator('.studio-thread-primary-action')
      .getByText('Commit & push', { exact: true })
      .waitFor()
    await info
      .locator('.studio-thread-info-actions')
      .getByRole('button', { name: 'Terminal', exact: true })
      .click()
    await page.waitForFunction(() => window.surface === 'terminal')
    await info.waitFor({ state: 'hidden' })
    if (!mobile) {
      const brandBeforeCollapse = await page.locator('.studio-titlebar-brand').boundingBox()
      await page.getByRole('button', { name: 'Threads', exact: true }).click()
      await page.locator('.studio-titlebar:not([data-sidebar-brand=true])').waitFor()
      const brandAfterCollapse = await page.locator('.studio-titlebar-brand').boundingBox()
      const toggle = await page.locator('.studio-sidebar-toggle[data-fallback]').boundingBox()
      assert.equal(toggle.x, brandBeforeCollapse.x, 'The toggle takes the leading titlebar slot')
      assert.ok(
        brandAfterCollapse.x >= toggle.x + toggle.width,
        'The brand moves clear of the toggle when the sidebar collapses',
      )
      assert.equal(brandBeforeCollapse.y, brandAfterCollapse.y)
      assert.equal(await page.locator('.studio-titlebar').count(), 1)
      const pageHeader = await page.locator('.studio-task-thread-header').boundingBox()
      assert.equal(
        pageHeader.y + pageHeader.height / 2,
        brandBeforeCollapse.y + brandBeforeCollapse.height / 2,
        'Right controls remain in the same row',
      )
      assert.equal(await page.locator('.studio-titlebar-name').textContent(), 'Dovo Studio')
      assert.equal(
        await page.getByRole('navigation', { name: 'Main navigation', exact: true }).isVisible(),
        true,
      )
      assert.equal(
        await page.getByRole('button', { name: 'Hide left sidebar', exact: true }).count(),
        0,
      )
      if (stylesheet) await page.screenshot({ path: '/tmp/dovo-header-thread-sidebar-hidden.png' })
      await page.getByRole('button', { name: 'Threads', exact: true }).click()
      await page.locator('.studio-titlebar[data-sidebar-brand=true]').waitFor()
    }
    // Parent navigation shares the existing header and retains both ends of long names.
    const parentTitle = 'Improve Dovo Studio’s Website Design and Add New Features'
    await page.evaluate(
      (title) =>
        window.setParent({
          runtimeId: 'parent-identity',
          threadId: 'parent-thread',
          title,
        }),
      parentTitle,
    )
    const breadcrumb = page
      .getByRole('navigation', { name: 'Thread breadcrumb', exact: true })
      .filter({ visible: true })
    const parent = breadcrumb.getByRole('button', {
      name: `Open parent thread ${parentTitle}`,
      exact: true,
    })
    await parent.click()
    assert.deepEqual(await page.evaluate(() => window.openedThread), {
      runtimeId: 'parent-identity',
      runtimeIdentity: 'parent-identity',
      threadId: 'parent-thread',
      title: parentTitle,
    })
    for (const width of mobile ? [390, 320, 390, 320] : [1200, 900, 1200, 900]) {
      await page.setViewportSize({ width, height: 900 })
      // Crossing the compact breakpoint reparents HeaderContent through a portal. Resolve
      // and measure the live header in one browser task so React cannot detach it between calls.
      const measured = await page.waitForFunction(() => {
        const element = [...document.querySelectorAll('nav[aria-label="Thread breadcrumb"]')].find(
          (node) => node.getBoundingClientRect().width > 0,
        )
        if (!element) return null
        const parent = element.querySelector('.studio-titlebar-parent')
        const start = parent.querySelector('.studio-titlebar-parent-start')
        const suffix = parent.querySelector('.studio-titlebar-parent-end')
        const rect = (node) => {
          const b = node.getBoundingClientRect()
          return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }
        }
        return {
          nav: rect(element),
          parent: rect(parent),
          current: rect(element.querySelector('[aria-current="page"]')),
          suffix: rect(suffix),
          truncated: start.scrollWidth > start.clientWidth,
          ellipsis: getComputedStyle(start).textOverflow,
          end: suffix.textContent,
        }
      })
      const bounds = await measured.jsonValue()
      await measured.dispose()
      assert.equal(bounds.truncated, true, JSON.stringify({ mobile, width, bounds }))
      assert.equal(bounds.ellipsis, 'ellipsis')
      assert.ok(bounds.end.endsWith('New Features'))
      assert.ok(bounds.parent.right <= bounds.nav.right)
      assert.ok(bounds.current.right <= bounds.nav.right + 1)
      assert.ok(bounds.current.left >= bounds.parent.right)
      const centerY = ({ top, bottom }) => (top + bottom) / 2
      assert.ok(Math.abs(centerY(bounds.current) - centerY(bounds.parent)) < 2)
      if (stylesheet) await page.screenshot({ path: `/tmp/dovo-thread-breadcrumb-${width}.png` })
    }
    await page.evaluate(() =>
      window.setParent({
        runtimeId: 'parent-identity',
        threadId: 'parent-thread',
        title: 'Parent',
      }),
    )
    await page
      .getByRole('button', { name: 'Open parent thread Parent', exact: true })
      .filter({ visible: true })
      .waitFor()
    assert.equal(await breadcrumb.locator('.studio-titlebar-parent').textContent(), 'Parent')
    assert.equal(
      await breadcrumb
        .locator('.studio-titlebar-parent')
        .evaluate((element) =>
          [...element.children].every((child) => child.scrollWidth <= child.clientWidth),
        ),
      true,
    )
    await page.evaluate(() => window.setParent(undefined))
    assert.equal(await breadcrumb.locator('.studio-titlebar-parent').count(), 0)
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1200, height: 900 })
    await page.evaluate(() => window.generalProject())
    const generalProject = page.getByRole('region', { name: 'Thread info', exact: true })
    await generalProject.getByRole('heading', { name: 'No Project', exact: true }).waitFor()
    assert.equal(await generalProject.locator('.studio-project-path').count(), 0)
    await generalProject.getByRole('button', { name: 'More details', exact: true }).click()
    await generalProject.getByRole('button', { name: 'Link projects', exact: true }).click()
    await page.waitForFunction(() => window.surface === 'projects')
    await generalProject.waitFor({ state: 'detached' })
    await page.evaluate(() => window.showBot())
    const botTitle = titleBar.getByRole('button', { name: 'Thread actions', exact: true })
    const botName = botTitle.getByText('Release Bot', { exact: true })
    await botName.waitFor()
    const avatar = await botTitle.locator('svg.lucide-bot').boundingBox()
    const name = await botName.boundingBox()
    assert.ok(avatar.y + avatar.height <= name.y)
    assert.ok(Math.abs(avatar.x + avatar.width / 2 - name.x - name.width / 2) < 1)
    if (mobile) {
      const bar = await titleBar.boundingBox()
      assert.ok(Math.abs(avatar.x + avatar.width / 2 - bar.x - bar.width / 2) < 1)
    }
    const star = botTitle.locator('svg.lucide-star')
    assert.equal(await star.count(), 0, 'Unpinned bots have no star')
    await botTitle.click()
    await page.getByRole('menuitem', { name: 'Pin', exact: true }).click()
    await star.waitFor()
    if (stylesheet)
      await titleBar.screenshot({
        path: `/tmp/dovo-bot-title-${mobile ? 'compact' : 'desktop'}.png`,
      })
    await botTitle.click()
    await page.getByRole('menuitem', { name: 'Unpin', exact: true }).click()
    await star.waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
    console.log(
      `${mobile ? 'Compact' : 'Desktop'} thread menu/project panel: custom archive period, settle override, editor, branch reuse, related links and watcher removal passed`,
    )
    await page.close()
  }
  if (stylesheet)
    for (const scheme of ['dark', 'light']) {
      const page = await browser.newPage({ viewport: { width: 340, height: 380 } })
      await page.clock.setFixedTime(new Date('2026-10-14T10:12:30Z'))
      await page.setContent('<div id="app" class="studio"></div>')
      await page.addStyleTag({ content: stylesheet + 'body{margin:0;background:var(--sidebar)}' })
      await page.evaluate((scheme) => {
        window.cards = true
        document.documentElement.dataset.theme = scheme
        document.documentElement.classList.toggle('dark', scheme === 'dark')
      }, scheme)
      await page.addScriptTag({ content: built.outputFiles[0].text })
      await page.locator('.studio-thread-card-context').first().waitFor()
      assert.equal(await page.locator('.studio-thread-card-context').count(), 4)
      for (const [project, label, tone] of [
        ['Project', 'Done', 'success'],
        ['Mobile app', 'Working', 'active'],
        ['Runtime', 'Done', 'success'],
        ['Draft PR', '', 'neutral'],
      ]) {
        const row = page.locator('.studio-thread-row').filter({
          has: page.getByText(project, { exact: true }),
        })
        const status = row.locator('.studio-thread-card-title .studio-thread-status')
        assert.equal(await status.count(), 1)
        const age = (await status.innerText()).trim()
        const statusLabel = await status.getAttribute('aria-label')
        if (label) assert.equal(statusLabel.split(' · ')[0], label)
        else assert.equal(statusLabel, `${age} ago`)
        if (label === 'Working') {
          assert.equal(age, '2h 12m')
          assert.equal(statusLabel, `Working · ${age}`)
        } else assert.match(age, /^\d+[mhd]$/)
        assert.equal(await status.locator('svg').count(), label ? 1 : 0)
        assert.equal(await status.getAttribute('data-tone'), tone)
      }
      assert.equal(await page.getByRole('button', { name: /^Subthreads for/ }).count(), 0)
      assert.equal(await page.getByText('Native reviewer', { exact: true }).count(), 0)
      await page.screenshot({ path: `/tmp/dovo-thread-cards-${scheme}.png` })
      assert.equal(await page.locator('button button').count(), 0)
      await page.close()
    }
} finally {
  await browser.close()
}
