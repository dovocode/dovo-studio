import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const archiveFixture = `
const date=second=>'2026-10-02T12:00:0'+second+'.000Z';
const reasoning=(scope,label,second)=>({id:label,scope,time:date(second),kind:'reasoning',summary:'Reasoning',payload:JSON.stringify({turnId:'turn',toolId:label,status:'completed',reasoning:{text:label}})});
window.activityReads=0;
const readActivity=(_path,{scope})=>Effect.sync(()=>{
  window.activityReads++;
  const saved=reasoning(scope,'Saved conversation reasoning',1);
  return {events:window.archiveStage==='fresh'?[saved,reasoning(scope,'Fresh conversation reasoning',3)]:[saved]};
});
function ArchiveFixture(){
  const [stage,setStage]=useState('before');
  window.setArchiveStage=stage=>{window.archiveStage=stage;setStage(stage)};
  const task={id:stage==='archive'?'archive':'bot',status:stage==='fresh'?'running':'review',
    bot:stage==='before'||stage==='archive'?undefined:{conversationArchivedAt:date(2)}};
  return <ActivityScenario task={task} />;
}
`
const built = await build({
  stdin: {
    contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';
import {Effect} from 'effect';
import {ApplicationStateProvider} from '@dovo/studio-core/state';
import {WorkspaceValueProvider} from '../studio-core/src/workspace/selector';
import {updateAppPreferences} from '@dovo/studio-core';
import {TaskActivity,useTaskActivity} from './src/chat/thread/task-activity.tsx';import {recentTools,compactActivityEvents} from '@dovo/protocol';
${archiveFixture}
function ActivityScenario({task}){const {tools,error}=useTaskActivity(task.id,task.status==='running',task.bot?.conversationArchivedAt);return <TaskActivity tools={tools} error={error}/>;}
const payload=JSON.stringify({event:{item:{type:'command_execution',command:'echo command-visible',aggregatedOutput:'OUTPUT-ONLY-WHEN-ENABLED'}}});
const tools=[{id:'command',summary:'Command',status:'completed',time:'2026-10-02T12:00:00Z',payload}];
const museTool=(id,tool,args,extra={})=>({id,summary:tool,status:'completed',time:'2026-10-02T12:00:00Z',payload:JSON.stringify({event:{item:{kind:'toolCall',tool,args:JSON.stringify(args),...extra}}})});
const museTools=[
 museTool('muse-bash','bash',{command:'pnpm test',description:'Run tests'},{visibleOutput:'ok'}),
 museTool('muse-read','read_file',{path:'src/app.ts',limit:120},{visibleOutput:['Read text file src/app.ts.','1|one','2|two'].join(String.fromCharCode(10))}),
 museTool('muse-edit','edit_file',{path:'src/app.ts',find:'a',replace:'b'},{patchSummary:{added:1,files:1,removed:1},visibleOutput:['edited','changed lines: line 3','--- original','+++ updated','@@ -1 +1 @@','-a','+b'].join(String.fromCharCode(10))}),
 museTool('muse-search','search',{pattern:'needle',paths:['src']},{visibleOutput:''}),
];
updateAppPreferences({toolActivity:'expanded',showToolDetails:false});
window.setDetails=enabled=>updateAppPreferences({showToolDetails:enabled});
window.hideWork=()=>updateAppPreferences({toolActivity:'hidden'});function App(){const[working,setWorking]=useState(false);window.workingCase=mode=>{updateAppPreferences({toolActivity:mode==='hidden'?'hidden':'collapsed',showToolDetails:false});setFailed(false);setSource(mode==='tool'||mode==='hidden'?tools.map(tool=>({...tool,status:'running'})):[]);setWorking(mode!=='done')};const[failed,setFailed]=useState(false);const[source,setSource]=useState(tools);window.renderPatch=item=>{updateAppPreferences({toolActivity:'expanded',showToolDetails:false});setSource([{id:'patch',summary:'Codex patch',status:'completed',time:'2026-10-02T12:00:00Z',payload:JSON.stringify({event:{item}})}])};window.museCase=()=>{updateAppPreferences({toolActivity:'expanded',showToolDetails:false});setFailed(false);setSource(museTools)};window.discoveryCase=()=>{updateAppPreferences({toolActivity:'expanded',showToolDetails:true});setFailed(false);setSource(recentTools([{id:'search-start',time:'2026-10-02T12:00:00Z',kind:'tool',scope:'task',summary:'ToolSearch',payload:JSON.stringify({turnId:'turn',toolId:'search',status:'running',event:{message:{content:[{type:'server_tool_use',id:'search',name:'ToolSearch',input:{query:'browser profiles'}}]}}})},{id:'search-result',time:'2026-10-02T12:00:01Z',kind:'tool',scope:'task',summary:'Tool result',payload:JSON.stringify({turnId:'turn',toolId:'search',status:'completed',event:{message:{content:[{type:'tool_search_tool_result',tool_use_id:'search',content:{type:'tool_search_tool_search_result',tool_references:[{type:'tool_reference',tool_name:'mcp__dovo_task__studio_browsers'}]}}]}}})}]))};window.interruptTool=()=>{updateAppPreferences({toolActivity:'hidden'});setFailed(false);setSource(tools.map(tool=>({...tool,status:'interrupted'})))};window.failTool=()=>setFailed(true);window.terminalCase=()=>{updateAppPreferences({toolActivity:'expanded',showToolDetails:false});setFailed(false);const command='pnpm dev -- --host 0.0.0.0';const base={kind:'tool',scope:'task',time:'2026-10-02T12:00:00Z',summary:'Terminal command'};setSource(recentTools(compactActivityEvents([{...base,id:'terminal',payload:JSON.stringify({turnId:'turn',toolId:'terminal:1',status:'completed',terminalCommand:true,presentation:{kind:'command',title:command,input:command,output:'Started in terminal.'}})},{...base,id:'native',summary:'terminal_run',payload:JSON.stringify({turnId:'turn',toolId:'native',status:'completed',event:{item:{tool:'terminal_run',arguments:{command}}}})}])))};return <TaskActivity working={working} tools={failed?source.map(tool=>({...tool,status:'failed'})):source}/>};createRoot(document.getElementById('app')).render(<ApplicationStateProvider><App/></ApplicationStateProvider>);
const archiveRoot=createRoot(document.getElementById('archive'));
window.renderArchiveActivity=()=>{
  updateAppPreferences({toolActivity:'expanded',showToolDetails:true});
  archiveRoot.render(<ApplicationStateProvider><WorkspaceValueProvider value={{connected:true,connection:null,requestEffect:readActivity}}><ArchiveFixture/></WorkspaceValueProvider></ApplicationStateProvider>);
};`,
    resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
    loader: 'tsx',
  },
  conditions: ['development'],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  loader: { '.css': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"' },
})
const root = fileURLToPath(new URL('../', import.meta.url))
const mobile = root + 'apps/mobile/src/'
const controls = `
export const View=({children})=><div>{children}</div>;
export const Text=({children})=><span>{children}</span>;
export const Pressable=({children,onPress,disabled,accessibilityLabel})=><button disabled={disabled} aria-label={accessibilityLabel} onClick={onPress}>{children}</button>;
export const ActivityIndicator=()=>null,Icon=()=>null;
export const AppState={currentState:'active',addEventListener:()=>({remove(){}})};
export const useTheme=()=>({colors:{muted:'#777',text:'#222'},styles:{muted:{},error:{}}});
`
const mobileBuilt = await bundleBrowser(
  {
    stdin: {
      resolveDir: root + 'apps/mobile',
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';import {Effect} from 'effect';
import {ToolActivityRow} from './src/tasks/conversation/components/tool-activity-row';import {recentTools} from '@dovo/protocol';
import {TaskActivity} from './src/tasks/conversation/components/activity';
import {useToolActivity} from './src/tasks/conversation/state/use-tool-activity';
${archiveFixture}
window.readActivity=readActivity;
function ActivityScenario({task}){const activity=useToolActivity(task.id,true,task.status==='running',task.bot?.conversationArchivedAt);return <TaskActivity task={task} {...activity}/>;}
const archiveRoot=createRoot(document.getElementById('archive'));
window.renderArchiveActivity=()=>archiveRoot.render(<ArchiveFixture/>);
const root=createRoot(document.getElementById('app'));
window.renderDiscovery=(failed=false)=>{
 const content=failed?{type:'tool_search_tool_result_error',error_code:'unavailable'}:{type:'tool_search_tool_search_result',tool_references:[{type:'tool_reference',tool_name:'mcp__dovo_task__studio_browsers'}]};
 const events=[{id:'start',time:'2026-10-02T12:00:00Z',kind:'tool',scope:'task',summary:'ToolSearch',payload:JSON.stringify({turnId:'turn',toolId:'search',status:'running',event:{message:{content:[{type:'server_tool_use',id:'search',name:'ToolSearch',input:{query:'browser profiles'}}]}}})},{id:'end',time:'2026-10-02T12:00:01Z',kind:'tool',scope:'task',summary:'Tool result',payload:JSON.stringify({turnId:'turn',toolId:'search',status:'completed',event:{message:{content:[{type:'tool_search_tool_result',tool_use_id:'search',content}]}}})}];
 root.render(<ToolActivityRow event={recentTools(events)[0]}/>);
};window.renderPatch=item=>root.render(<ToolActivityRow key='patch' event={{id:'patch',summary:'Codex patch',status:'completed',time:'2026-10-02T12:00:00Z',payload:JSON.stringify({event:{item}})}}/>);window.renderDiscovery();`,
    },
    conditions: ['development'],
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      'react-dom': root + 'packages/studio-ui/node_modules/react-dom',
    },
  },
  [
    // This leaf-row fixture supplies an active owning screen; provider and native
    // foreground lifecycle coverage lives in the conversation/preview suites.
    {
      path: '../state/provider',
      importer: mobile + 'tasks/conversation/components/',
      contents: 'export const useConversationSelector=select=>select({visible:true});',
    },
    {
      path: '../../preview/use-preview-active',
      importer: mobile + 'tasks/conversation/components/',
      contents: 'export const usePreviewActive=()=>true;',
    },
    ...[
      'react-native',
      '../../../ui/content/text',
      '../../../ui/controls/icon',
      '../../../ui/theme',
    ].map((path) => ({
      path,
      importer: mobile + 'tasks/conversation/components/',
      contents: controls,
    })),
    ...['react-native', '../theme', './text'].map((path) => ({
      path,
      importer: mobile + 'ui/content/',
      contents: controls,
    })),
    {
      path: 'react-native',
      importer: mobile + 'tasks/conversation/state/',
      contents: controls,
    },
    {
      path: '../../../runtime/connection/provider',
      importer: mobile + 'tasks/conversation/state/',
      contents:
        'export const useRuntime=()=>({readEffect:window.readActivity,connected:true,connection:null});',
    },
    {
      path: '../../../shell/navigation',
      importer: mobile + 'tasks/conversation/state/',
      contents: 'export const useNavigation=()=>({focused:true});',
    },
    {
      path: '../../../runtime/preferences/app-preferences',
      importer: mobile + 'tasks/conversation/',
      contents:
        "export const useMobilePreferences=()=>({showToolDetails:true,toolActivity:'expanded'});",
    },
    {
      path: '../../../runtime/state/application-state',
      importer: mobile + 'tasks/conversation/',
      contents: "export {useState as useApplicationState} from 'react';",
    },
    {
      path: './thread-markdown',
      importer: mobile + 'tasks/conversation/components/',
      contents: 'export const ThreadMarkdown=({text})=><div>{text}</div>;',
    },
    {
      path: './tool-result-images',
      importer: mobile + 'tasks/conversation/components/',
      contents: 'export const ToolResultImages=()=>null;',
    },
    {
      path: '../../../ui/content/mcp-app',
      importer: mobile + 'tasks/conversation/components/',
      contents: 'export const McpAppView=()=>null;',
    },
    {
      path: '../../../ui/content/artifacts',
      importer: mobile + 'tasks/conversation/components/',
      contents: 'export const ArtifactCard=()=>null;',
    },
  ],
)
const codexPatch = {
  type: 'fileChange',
  changes: [
    { path: 'new.ts', kind: { type: 'add' }, diff: '@@ -0,0 +1 @@\n+added file' },
    { path: 'update.ts', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-old line\n+new line' },
    { path: 'remove.ts', kind: { type: 'delete' }, diff: '@@ -1 +0,0 @@\n-removed file' },
  ],
}
const browser = await chromium.launch({ headless: true })
const markup = '<div id="app"></div><div id="archive"></div>'
const checkArchive = async (page) => {
  await page.evaluate(() => window.renderArchiveActivity())
  const activity = page.locator('#archive')
  const previous = activity.getByText('Saved conversation reasoning', { exact: true })
  await previous.waitFor()
  const reads = await page.evaluate(() => window.activityReads)
  await page.evaluate(() => window.setArchiveStage('archived'))
  await page.waitForFunction((count) => window.activityReads > count, reads)
  await previous.waitFor({ state: 'detached' })
  await page.evaluate(() => window.setArchiveStage('fresh'))
  await activity.getByText('Fresh conversation reasoning', { exact: true }).waitFor()
  if (await previous.count()) throw new Error('A stale activity read restored archived reasoning.')
  await page.evaluate(() => window.setArchiveStage('archive'))
  await previous.waitFor()
}
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('https://dovo.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: markup }),
  )
  await page.goto('https://dovo.test/')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.locator('details.group\\/action > summary').click()
  await page.getByText('echo command-visible', { exact: true }).last().waitFor()
  const absent = async () => {
    if ((await page.locator('body').textContent()).includes('OUTPUT-ONLY-WHEN-ENABLED'))
      throw new Error('Disabled tool output must not be mounted, even in closed raw details.')
    if (await page.getByText('Raw event', { exact: false }).count())
      throw new Error('Raw event details must not be mounted by default.')
  }
  await absent()
  await page.evaluate(() => window.setDetails(true))
  await page.getByText('OUTPUT-ONLY-WHEN-ENABLED', { exact: true }).waitFor()
  await page.getByText('Raw event', { exact: false }).waitFor()
  await page.evaluate(() => window.setDetails(false))
  await page.waitForFunction(() => !document.body.textContent.includes('OUTPUT-ONLY-WHEN-ENABLED'))
  await absent()
  await page.getByText('echo command-visible', { exact: true }).last().waitFor()
  await page.evaluate(() => window.hideWork())
  await page.getByRole('region', { name: 'Thread tool activity' }).waitFor({ state: 'hidden' })
  await page.evaluate(() => window.failTool())
  await page.getByText(/1 failed/).waitFor()
  await page.evaluate(() => window.interruptTool())
  await page.getByText(/1 interrupted/).waitFor()
  await page.evaluate(() => window.terminalCase())
  const terminalCard = page.locator('details.group\\/action')
  await terminalCard.getByText('pnpm dev -- --host 0.0.0.0', { exact: true }).first().waitFor()
  if ((await terminalCard.count()) !== 1)
    throw new Error('Agent terminal commands must render once, using the Bash command card.')
  await terminalCard.locator('summary').click()
  await terminalCard.locator('pre').filter({ hasText: 'pnpm dev -- --host 0.0.0.0' }).waitFor()
  await page.evaluate(() => window.museCase())
  const text = () => page.locator('body').textContent()
  await page.getByText('Read app.ts', { exact: true }).waitFor()
  for (const expected of [
    'Run tests',
    'src/app.ts · lines 1–2',
    'Edit app.ts',
    'src/app.ts · +1 −1',
    'Search needle',
    '@@ -1 +1 @@',
    '-a',
    '+b',
  ])
    if (!(await text()).includes(expected))
      throw new Error(`Muse tool context missing: ${expected}`)
  const editRows = page.locator('details.group\\/action').filter({ hasText: 'Edit app.ts' })
  await editRows.locator('summary').click()
  await editRows.getByText('+b', { exact: true }).waitFor()
  if ((await editRows.locator('[data-diff="added"]').count()) !== 1)
    throw new Error('Diff additions must carry the added marker rendered green in the app.')
  if ((await editRows.locator('[data-diff="removed"]').count()) !== 1)
    throw new Error('Diff removals must carry the removed marker rendered red in the app.')
  await page.evaluate((patch) => window.renderPatch(patch), codexPatch)
  await page.getByText('Codex patch', { exact: true }).click()
  const toolDiff = page.getByRole('region', { name: 'Tool diff' })
  await toolDiff.focus()
  for (const line of ['+added file', '+new line', '-removed file'])
    await toolDiff.getByText(line, { exact: true }).waitFor()
  await page.evaluate(() => window.discoveryCase())
  const discovery = page.locator('details.group\\/action')
  await discovery.getByText('Find tools browser profiles', { exact: true }).waitFor()
  await discovery.locator(':scope > summary').click()
  await discovery.getByText('mcp__dovo_task__studio_browsers', { exact: true }).waitFor()
  await page.evaluate(() => window.workingCase('waiting'))
  await page.getByRole('status').filter({ hasText: 'Working' }).waitFor()
  await page.evaluate(() => window.workingCase('tool'))
  await page.getByRole('region', { name: 'Thread tool activity' }).waitFor()
  await page.getByRole('status').waitFor({ state: 'detached' })
  await page.evaluate(() => window.workingCase('hidden'))
  await page.getByRole('status').filter({ hasText: 'Working' }).waitFor()
  await page.getByRole('region', { name: 'Thread tool activity' }).waitFor({ state: 'detached' })
  await absent()
  await page.evaluate(() => window.workingCase('done'))
  await page.getByRole('status').waitFor({ state: 'detached' })
  await checkArchive(page)
  if (errors.length) throw new Error(errors.join('\n'))
  const mobilePage = await browser.newPage()
  const mobileErrors = []
  mobilePage.setDefaultTimeout(5000)
  mobilePage.on('pageerror', (error) => mobileErrors.push(error.message))
  await mobilePage.setContent(markup)
  await mobilePage.addScriptTag({ content: mobileBuilt.outputFiles[0].text })
  await mobilePage.getByRole('button', { name: 'Find tools browser profiles', exact: true }).click()
  await mobilePage.getByText('mcp__dovo_task__studio_browsers', { exact: true }).waitFor()
  await mobilePage.evaluate(() => window.renderDiscovery(true))
  await mobilePage
    .getByRole('button', { name: 'Find tools browser profiles · Failed', exact: true })
    .waitFor()
  await mobilePage.getByText('Tool search failed: unavailable', { exact: true }).waitFor()
  await mobilePage.evaluate((patch) => window.renderPatch(patch), codexPatch)
  await mobilePage.getByRole('button', { name: 'Codex patch', exact: true }).click()
  for (const line of ['+added file', '+new line', '-removed file'])
    await mobilePage.getByText(line, { exact: true }).waitFor()
  await checkArchive(mobilePage)
  if (mobileErrors.length) throw new Error(mobileErrors.join('\n'))
  console.log('Tool details, discovery and Bot archive activity pass on desktop and mobile.')
} finally {
  await browser.close()
}
