import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const ui = root + '/packages/studio-ui/src'
const mobile = root + '/apps/mobile/src'
const built = await bundleBrowser(
  {
    stdin: {
      loader: 'tsx',
      resolveDir: root,
      contents: `import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {useCallback,useEffect,useState} from 'react';
import {Effect} from 'effect';
import {decode,forgePipelineDetailSchema} from '@dovo/protocol';
import {usePipelineSections} from '${mobile}/scm/work/use-pipeline-sections.ts';
import {usePipelineSections as useDesktopPipelineSections} from '${root}/packages/extension-scm/src/work/use-pipeline-sections.ts';
import {PipelineRunInfo,PipelineJobs} from '${mobile}/scm/pulls/detail/pipeline-details.tsx';
import {PipelineSectionStatus} from '${mobile}/scm/work/pipeline-section-status.tsx';
import {PipelineLinkDialog} from '${root}/packages/studio-shell/src/pipeline-link-dialog.tsx';
import {WorkContent} from '${root}/packages/extension-scm/src/work/content.tsx';
import {usePullPipelineRuns,PullPipelineRunsContent} from '${root}/packages/extension-scm/src/pulls/detail/pipeline-runs.tsx';
const run={id:'run-1',number:'1',title:'PR build',url:'https://github.com/team/project/actions/runs/1',status:'failure',attempt:1,sha:'a'.repeat(40),ref:'feature',workflow:'Build',updatedAt:'2026-10-14',createdAt:'2026-10-14',actor:'Dominic'};
const job={id:'job-1',name:'Build job',status:'success',startedAt:'2026-10-14T10:00:00Z',completedAt:'2026-10-14T10:02:14Z',url:run.url+'/job/1',steps:[{id:'step-1',number:1,name:'Compile source',status:'success'},{id:'step-skip',number:2,name:'Optional upload',status:'skipped'},{id:'step-running',number:3,name:'Run tests',status:'in_progress'},{id:'step-queued',number:4,name:'Await publish',status:'queued'},{id:'step-unknown',number:5,name:'Provider step',status:'custom'}]};
window.blocked=[];window.failed=[];window.releases={};window.run=run;window.release=section=>{window.blocked=window.blocked.filter(s=>s!==section);for(const done of window.releases[section]??[])done();window.releases[section]=[]};
window.reads=[];window.store={connected:true,snapshot:{githubPipelineComparisonSupported:true},activeRuntimeId:'owner',runtimes:[],connection:{address:'http://owner.local'},workspace:{repositories:[{id:'repo',name:'Project',forge:{connectionId:'account-1',repository:'team/project'}}]},request:async(path,input)=>{
window.reads.push({path,input});
if(path==='/api/scm/source/identity')return {readerIdentity:'fixture-account',destination:'fixture-destination'};
const section=input.section??(path.endsWith('/options')?'options':'other');
if(window.blocked.includes(section))await new Promise(resolve=>(window.releases[section]??=[]).push(resolve));
if(window.failed.includes(section))throw new Error(section+' temporarily unavailable');
if(path.endsWith('/options'))return {provider:'github',pipelines:true,issues:false,pipelineActions:[],pipelineDefinitions:[]};
if(path.endsWith('/pipelines/list')&&input.sha!==run.sha)return {items:[{...run,id:'unrelated',title:'Another commit build',sha:'b'.repeat(40)}]};
if(path.endsWith('/pipelines/list'))return window.listPages?(input.cursor?{items:[{...run,id:'older-run',number:'0',title:'Older PR build'}]}:{items:[run],next:'older'}):{items:[run]};
if(path.endsWith('/pipelines/compare')){const before={...run,id:'successful-run',number:'0',attempt:2,url:'https://github.com/team/project/actions/runs/20'};const failing={...job,id:'windows',name:'Test (windows)',status:'failure',url:run.url+'/job/9',steps:[{id:'test',number:4,name:'Windows tests',status:'failure'}]};const passing={...failing,id:'old-windows',status:'success',url:before.url+'/job/10',steps:[{...failing.steps[0],status:'success'}]};return {current:{run,jobs:[job,failing]},baseline:{run:before,jobs:[job,passing]}}}
if(path.endsWith('/pipelines/detail')){const nextRun={...run};if(window.driftUpdatedAt&&input.section==='jobs'){window.driftCount=(window.driftCount??0)+1;nextRun.updatedAt='2026-10-14T10:00:'+String(window.driftCount).padStart(2,'0')+'Z';}return {run:nextRun,stale:window.staleBackground&&!input.refresh?true:undefined,jobs:input.section==='jobs'?(input.cursor?[{...job,id:'job-2',name:'Publish job',status:'failure',steps:[{id:'step-2',number:1,name:'Upload artifact',status:'failure'}]}]:[job]):[],next:input.section==='jobs'&&!input.cursor?'2':undefined,graph:input.section==='graph'?[{id:'build',name:'Build job',needs:[],jobIds:[]},{id:'publish',name:'Publish job',needs:['build'],jobIds:[]}]:undefined};}
throw new Error('Unexpected request '+path);
}};
const saved=window.saved=new Map();window.store.readCache={read:async(key,schema)=>{if(window.cacheFailure==='read')throw new Error('Offline storage unavailable');const row=saved.get(key);return row?{...row,value:decode(schema,row.value)}:null},write:async(key,value)=>{if(window.cacheFailure==='write')throw new Error('Offline storage full');saved.set(key,{value:structuredClone(value),cachedAt:'2026-10-14'})},remove:async key=>{if(window.cacheFailure==='remove')throw new Error('Offline storage locked');saved.delete(key)}};
const cache=window.store.readCache;for(const method of ['read','write','remove'])cache[method+'Effect']=(...args)=>Effect.tryPromise({try:()=>cache[method](...args),catch:error=>error});
const profile={id:'owner',name:'Owner',connection:window.store.connection};window.store.runtimes=[{profile,connected:true}];
window.store.readRuntime=async(_profile,path,input,schema)=>decode(schema,await window.store.request(path,input));
window.store.readRuntimeEffect=(...args)=>Effect.tryPromise({try:()=>window.store.readRuntime(...args),catch:error=>error});
window.store.runtimeReadCache=()=>cache;
function Mobile(){const[overview,setOverview]=useState(window.mobileOverview),[revision,setRevision]=useState(0);const load=useCallback(async(section,cursor,refresh,revision)=>decode(forgePipelineDetailSchema,await window.store.request('/api/scm/work/pipelines/detail',{section,cursor,refresh,revision})),[]);const useSections=window.desktopHook?useDesktopPipelineSections:usePipelineSections;const sections=useSections({overview,enabled:window.active&&window.store.connected,readCache:window.store.readCache,cacheKey:'mobile-run',refreshToken:revision,load,refreshOverview:()=>setOverview({run:{...run},jobs:[]})});window.invalidateSections=()=>setRevision(value=>value+1);window.mobileSections=sections;return <div aria-label="Mobile pipeline" style={{display:'flex',flexDirection:'column',gap:20,padding:16,maxWidth:600,margin:'auto'}}><PipelineRunInfo run={overview.run}/><PipelineSectionStatus label="Jobs" state={sections.jobs} connected={window.store.connected}/><PipelineSectionStatus label="Workflow" state={sections.graph} connected={window.store.connected}/><PipelineJobs jobs={sections.detail.jobs} graph={sections.detail.graph} hasMore={!!sections.detail.next} ready={sections.jobs.ready} onOpen={()=>{}}/>{sections.detail.next&&<button onClick={sections.jobs.more}>More jobs</button>}</div>}
function Pulls(){const state=usePullPipelineRuns({repositoryId:"repo",sha:"a".repeat(40),active:window.active});window.pullRuns=state;return <PullPipelineRunsContent state={state} sha={"a".repeat(40)} active={window.active}/>};
function Preview(){return <WorkContent mode="pipelines" repositoryId="repo" repositoryName="Project" preview collectionHeader={null} initialSelected={run.id} connected={window.store.connected} request={window.store.request}/>};
function Dialog(){return <PipelineLinkDialog target={{kind:'pipeline',runtimeId:'owner',repositoryId:'repo',itemId:run.id,label:run.title,url:run.url}} View={Preview} onClose={()=>{window.dialog=false;window.mount()}} onDetails={()=>{window.details=true;window.dialog=false;window.mount()}} onExternal={async url=>{window.external=url}}/>};
const app=createRoot(document.getElementById('app'));window.active=true;window.mount=()=>flushSync(()=>app.render(window.empty?<p>Unmounted</p>:window.dialog?<Dialog/>:window.mobile?<Mobile key={window.mobileKey??0}/>:<div hidden={!window.active}><Pulls/></div>));window.mount();`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    platform: 'browser',
    alias: {
      react: root + '/packages/studio-ui/node_modules/react',
      'react-dom': root + '/packages/studio-ui/node_modules/react-dom',
      '@dovo/protocol': root + '/packages/protocol/src/index.ts',
      '@dovo/client-runtime': root + '/packages/client-runtime/src/index.ts',
    },
    nodePaths: [root + '/packages/studio-ui/node_modules'],
  },
  [
    {
      path: '@dovo/studio-core',
      contents: `export * from '@dovo/protocol';export {startPolling} from '${root}/packages/client-runtime/src/effects/polling.ts';export {appendUniqueRows,RequestScope} from '${root}/packages/client-runtime/src/effects/request-scope.ts';export {useRepositorySources} from '${root}/packages/studio-core/src/workspace/repository-sources.ts';export const useWorkspace=()=>window.store;export const useStudioHost=()=>({});export const formatDateTime=(x,options)=>new Intl.DateTimeFormat('en',{...options}).format(new Date(x));`,
    },
    {
      path: './provider',
      importer: root + '/packages/studio-core/src/workspace/repository-sources.ts',
      contents: `export {useWorkspace} from '@dovo/studio-core';`,
    },
    {
      path: 'react-native',
      contents: `const flat=s=>{const value=Object.assign({},...(Array.isArray(s)?s.flat(Infinity):[s]));if(typeof value.lineHeight==='number')value.lineHeight=value.lineHeight+'px';return value};export const View=({children,style,accessibilityLabel})=><div aria-label={accessibilityLabel} style={{display:'flex',flexDirection:'column',flexShrink:0,...flat(style)}}>{children}</div>;export const ScrollView=({children,contentContainerStyle,horizontal})=><div style={{overflowX:'auto'}}><div style={{display:'flex',flexDirection:horizontal?'row':'column',width:horizontal?'max-content':undefined,...flat(contentContainerStyle)}}>{children}</div></div>;export const Text=({children,style,accessibilityRole})=><span role={accessibilityRole==='alert'?'alert':undefined} style={flat(style)}>{children}</span>;export const Pressable=({children,onPress,style,accessibilityLabel,accessibilityState})=><button aria-label={accessibilityLabel} aria-expanded={accessibilityState?.expanded} onClick={onPress} style={{textAlign:'left',...flat(typeof style==='function'?style({pressed:false}):style)}}>{children}</button>;const listeners=new Set();export const AppState=window.nativeState={currentState:'active',addEventListener:(_event,listener)=>{listeners.add(listener);return {remove:()=>listeners.delete(listener)}},change:value=>{window.nativeState.currentState=value;for(const listener of listeners)listener(value)}};`,
    },
    ...['../../runtime/state/application-state', '../../../runtime/state/application-state'].map(
      (path) => ({
        path,
        importer: mobile + '/scm/',
        contents: `export {useState as useApplicationState} from 'react';`,
      }),
    ),
    {
      path: '../../../shell/navigation',
      importer: mobile + '/scm/pulls/',
      contents: `export const useNavigation=()=>({focused:window.active});`,
    },
    ...['../../ui/theme', '../../../ui/theme'].map((path) => ({
      path,
      importer: mobile + '/scm/',
      contents: `export const useTheme=()=>({colors:{text:'#e9e9ef',surface:'#1c1c23',elevated:'#25252e',background:'#141419',muted:'#aaaab7',border:'#393943',accent:'#ad9cfa',error:'#ff7e97',success:'#8ad5b0',warning:'#e7c681'},styles:{text:{color:'#e9e9ef',fontSize:16,lineHeight:'22px'},muted:{color:'#aaaab7',fontSize:13,lineHeight:'18px'},title:{color:'#e9e9ef',fontWeight:700},error:{color:'#ff7e97',fontSize:13},row:{display:'flex',flexDirection:'row',alignItems:'center',gap:6,flexWrap:'wrap'},card:{border:'1px solid #393943',borderRadius:12,padding:12,background:'#1c1c23',gap:8}}});`,
    })),
    ...['../../ui/content/text', '../../../ui/content/text'].map((path) => ({
      path,
      importer: mobile + '/scm/',
      contents: `export {Text} from 'react-native';`,
    })),
    {
      path: '../../../ui/controls/action',
      importer: mobile + '/scm/',
      contents: `export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;`,
    },
    {
      path: '../../../ui/controls/icon',
      importer: mobile + '/scm/pulls/',
      contents: `export const Icon=()=>null;`,
    },
    {
      path: '@dovo/studio-core/state',
      contents: `export {useState as useApplicationState} from 'react';`,
    },
    {
      path: '@dovo/studio-ui',
      contents:
        ['button', 'input', 'dialog']
          .map((name) => `export * from '${ui}/components/ui/${name}.tsx';`)
          .join('') +
        `export {ErrorBoundary} from '${ui}/components/error-boundary.tsx';export {PageHeader} from '${ui}/page-header.tsx';export {ChoicePicker} from '${ui}/choice-picker.tsx';export {SearchField} from '${ui}/search-field.tsx';export * as DropdownMenu from '${ui}/components/ui/dropdown-menu';`,
    },
    {
      path: './work-form',
      importer: root + '/packages/extension-scm/src/work/content.tsx',
      contents: 'export const WorkForm=()=>null;',
    },
    {
      path: './issue-detail',
      importer: root + '/packages/extension-scm/src/work/content.tsx',
      contents: 'export const IssueDetail=()=>null;',
    },
    {
      path: './work-task-links',
      importer: root + '/packages/extension-scm/src/work/pipeline-detail.tsx',
      contents: 'export const WorkTaskLinks=()=>null;',
    },
  ],
)

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.clock.install()
  await page.setContent(
    '<html class="dark"><body style="font-family:system-ui"><div id="app" style="max-width:1100px;margin:24px auto"></div></body></html>',
  )
  const assets = root + '/apps/desktop/dist/assets'
  for (const file of (await readdir(assets)).filter((file) => file.endsWith('.css')))
    await page.addStyleTag({ content: await readFile(assets + '/' + file, 'utf8') })
  const screenshots = '/tmp/dovo-pipelines'
  await mkdir(screenshots, { recursive: true })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.evaluate(() => {
    window.blocked = ['jobs', 'graph', 'options']
  })
  await page.getByRole('button').filter({ hasText: 'PR build' }).click()
  assert.equal(
    await page.evaluate(() => window.pullRuns.fresh),
    true,
    'Live pipeline data is current',
  )
  await page.getByRole('heading', { name: 'PR build', exact: true }).waitFor()
  await page.getByText('Loading jobs…', { exact: true }).waitFor()
  assert.equal(await page.locator('[aria-label="Pipeline jobs"]').count(), 0)
  await page.evaluate(() => {
    window.failed = ['jobs']
    window.release('jobs')
  })
  await page.getByText('Jobs: jobs temporarily unavailable', { exact: true }).waitFor()
  assert.equal(await page.getByRole('heading', { name: 'PR build', exact: true }).count(), 1)
  await page.evaluate(() => {
    window.failed = []
    window.release('graph')
    window.release('options')
  })
  await page.getByRole('button', { name: 'Refresh jobs', exact: true }).click()
  const job = page.getByRole('button').filter({ hasText: 'Build job' }).last()
  await job.click()
  await page.getByText('Compile source', { exact: true }).waitFor()
  const desktopProgress = page
    .getByRole('group', { name: 'Build job step progress', exact: true })
    .first()
  assert.equal(await desktopProgress.getByRole('img').count(), 5)
  await desktopProgress.getByText('2/5 steps complete', { exact: true }).waitFor()
  for (const name of [
    'Compile source: Passed',
    'Optional upload: Skipped',
    'Run tests: Running',
    'Await publish: Queued',
    'Provider step: Custom',
  ])
    await desktopProgress.getByRole('img', { name, exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Back to pipelines' }).count(), 0)
  await page.getByRole('button', { name: 'Back to runs', exact: true }).waitFor()
  assert.equal(await page.locator('.studio-page-header[data-embedded=true]').count(), 1)
  assert.equal(await page.locator('[data-window-edge]').count(), 0)

  await page.evaluate(() => {
    window.active = false
    window.mount()
  })
  // Commit the inactive render and effect cleanup before advancing polling timers.
  assert.equal(await job.isVisible(), false, 'Checks must be hidden before advancing the clock')
  const readsWhileHidden = await page.evaluate(() => window.reads.length)
  await page.clock.runFor(31000)
  assert.equal(
    await page.evaluate(() => window.reads.length),
    readsWhileHidden,
    'hidden Checks kept polling',
  )
  await page.evaluate(() => {
    window.active = true
    window.mount()
  })
  await page.getByText('Compile source', { exact: true }).waitFor()
  assert.equal(
    await job.getAttribute('aria-expanded'),
    'true',
    'returning to Checks reset job expansion',
  )
  const listReads = await page.evaluate(
    () => window.reads.filter((read) => read.path.endsWith('/pipelines/list')).length,
  )
  await page.clock.runFor(31010)
  await page.waitForFunction(
    (before) =>
      window.reads.filter((read) => read.path.endsWith('/pipelines/list')).length > before,
    listReads,
  )
  assert.equal(await job.getAttribute('aria-expanded'), 'true', 'summary polling reset job context')
  await page.evaluate(() => {
    window.store.request = window.store.request.bind(null)
    window.mount()
  })
  await page.getByText('Compile source', { exact: true }).waitFor()
  assert.equal(
    await job.getAttribute('aria-expanded'),
    'true',
    'request identity change reset the preview',
  )
  await page.getByRole('button', { name: 'More jobs', exact: true }).click()
  await page.getByText('Upload artifact', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'View first failed job', exact: true }).click()
  await page.waitForFunction(() => document.activeElement?.id === 'pipeline-job-job-2')
  await page.getByRole('button', { name: 'Compare with last success', exact: true }).click()
  const comparison = page.getByRole('region', { name: 'Compare with last success' })
  await comparison.getByRole('link', { name: 'Run 0 · Attempt 2' }).waitFor()
  const failure = comparison.getByRole('listitem').first()
  assert.match(await failure.innerText(), /Test \(windows\)/)
  assert.deepEqual(
    await failure
      .getByRole('link', { name: 'Windows tests' })
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href'))),
    [
      'https://github.com/team/project/actions/runs/1/job/9#step:4:1',
      'https://github.com/team/project/actions/runs/20/job/10#step:4:1',
    ],
  )
  await comparison.getByRole('button', { name: 'Close comparison' }).click()
  await page.screenshot({ path: screenshots + '/desktop-dark.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
    'Narrow pipeline overflowed',
  )
  await page.screenshot({ path: screenshots + '/desktop-narrow.png', fullPage: true })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await page.screenshot({ path: screenshots + '/desktop-light.png', fullPage: true })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  // Remount entirely offline: overview and both loaded pages survive on the device.
  await page.evaluate(() => {
    window.empty = true
    window.mount()
  })
  await page.getByText('Unmounted', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.empty = false
    window.store.connected = false
    window.mount()
  })
  await page.getByText('Upload artifact', { exact: true }).waitFor()
  assert.equal(
    await page.evaluate(() => window.pullRuns.fresh),
    false,
    'Cached runs cannot establish current CI status',
  )
  assert.equal(await page.getByRole('heading', { name: 'PR build', exact: true }).count(), 1)
  assert.equal(
    await page.evaluate(
      () =>
        window.reads.filter((r) => r.path.endsWith('/pipelines/list') && r.input.refresh).length,
    ),
    0,
    'Automatic summary polling forced provider reads',
  )
  // A new attempt hides old jobs while its own sections are loading.
  await page.evaluate(() => {
    window.blocked = ['jobs']
    window.store.connected = true
    window.run.attempt = 2
    window.mount()
  })
  await page.getByText('Run 1 · Attempt 2', { exact: true }).waitFor()
  await page.getByText('Loading jobs…', { exact: true }).waitFor()
  assert.equal(await page.getByText('Compile source', { exact: true }).count(), 0)
  await page.evaluate(() => window.release('jobs'))
  const rerunJob = page.getByRole('button').filter({ hasText: 'Build job' }).last()
  await rerunJob.waitFor()
  if ((await rerunJob.getAttribute('aria-expanded')) !== 'true') await rerunJob.click()
  await page.getByText('Compile source', { exact: true }).waitFor()
  // Exercise the native hook and renderers with mocked platform primitives.
  await page.evaluate(() => {
    window.empty = true
    window.mount()
  })
  await page.getByText('Unmounted', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.empty = false
    window.mobile = true
    window.mobileOverview = { run: { ...window.run }, jobs: [] }
    window.blocked = ['graph']
    window.mount()
  })
  await page.getByRole('button', { name: 'Job Build job', exact: true }).click()
  await page.getByText('1. Compile source', { exact: true }).waitFor()
  const mobileProgress = page.getByLabel('Build job step progress', { exact: true }).first()
  await mobileProgress.getByText('2/5 steps complete', { exact: true }).waitFor()
  for (const name of [
    'Compile source: Passed',
    'Optional upload: Skipped',
    'Run tests: Running',
    'Await publish: Queued',
    'Provider step: Custom',
  ])
    await mobileProgress.getByLabel(name, { exact: true }).waitFor()
  await page.getByText('Loading workflow…', { exact: true }).waitFor()
  assert.equal(
    await page.getByLabel('Pipeline graph', { exact: true }).count(),
    0,
    'Mobile should not duplicate the flat job list before a structured graph arrives',
  )
  await page.evaluate(() => window.release('graph'))
  await page.getByRole('button', { name: 'More jobs', exact: true }).click()
  await page.getByText('1. Upload artifact', { exact: true }).waitFor()
  const failedHeading = page.getByText('Failed jobs', { exact: true })
  const graph = page.getByLabel('Pipeline graph', { exact: true })
  assert.ok(
    (await failedHeading.boundingBox()).y < (await graph.boundingBox()).y,
    'Mobile should show failed jobs before the workflow graph',
  )
  await page.getByRole('button', { name: 'View job Build job', exact: true }).click()
  assert.equal(
    await page.getByRole('button', { name: 'Job Build job', exact: true }).count(),
    1,
    'Native graph selection duplicated the job',
  )
  await page.screenshot({ path: screenshots + '/mobile-dark.png', fullPage: true })
  await page.evaluate(() => window.nativeState.change('background'))
  const backgroundReads = await page.evaluate(() => window.reads.length)
  await page.clock.runFor(31000)
  assert.equal(
    await page.evaluate(() => window.reads.length),
    backgroundReads,
    'Native pipeline polled in background',
  )
  await page.evaluate(() => {
    window.empty = true
    window.mount()
  })
  await page.getByText('Unmounted', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.empty = false
    window.store.connected = false
    window.mount()
  })
  await page.getByText('1. Upload artifact', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.store.connected = true
    window.failed = ['jobs']
    window.nativeState.change('active')
    window.mount()
  })
  await page.getByText('Jobs: jobs temporarily unavailable', { exact: true }).waitFor()
  assert.equal(
    await page.getByText('1. Upload artifact', { exact: true }).count(),
    1,
    'Native refresh failure discarded cached jobs',
  )
  await page.evaluate(() => {
    window.failed = []
  })
  await page.getByRole('button', { name: 'Refresh jobs', exact: true }).click()
  await page
    .getByText('Jobs: jobs temporarily unavailable', { exact: true })
    .waitFor({ state: 'detached' })
  // Local cache failures must never prevent a live jobs or graph read, including retries.
  for (const desktopHook of [true, false]) {
    await page.evaluate((desktopHook) => {
      window.desktopHook = desktopHook
      window.mobileKey = (window.mobileKey ?? 0) + 1
      window.cacheFailure = 'read'
      window.mount()
    }, desktopHook)
    await page.waitForFunction(
      () => window.mobileSections.jobs.ready && window.mobileSections.graph.ready,
    )
    await page.getByRole('button', { name: 'Job Build job', exact: true }).waitFor()
    await page
      .getByText('Jobs: Saved jobs could not be read from this device.', { exact: true })
      .waitFor()
    await page.evaluate(() => {
      window.cacheFailure = 'remove'
      window.invalidateSections()
    })
    await page.waitForFunction(
      () => window.mobileSections.jobs.ready && !window.mobileSections.jobs.busy,
    )
    await page
      .getByText('Jobs: Saved jobs could not be cleared. Live data is still available.', {
        exact: true,
      })
      .waitFor()
    await page.evaluate(() => {
      window.cacheFailure = 'write'
    })
    await page.getByRole('button', { name: 'Refresh jobs', exact: true }).click()
    await page
      .getByText('Jobs: Jobs loaded, but could not be saved for offline use.', { exact: true })
      .waitFor()
    assert.equal(await page.evaluate(() => window.mobileSections.jobs.detail.stale ?? false), false)
    await page.evaluate(() => {
      window.cacheFailure = undefined
    })
    await page.getByRole('button', { name: 'Refresh jobs', exact: true }).click()
    await page.waitForFunction(
      () =>
        window.mobileSections.jobs.ready &&
        !window.mobileSections.jobs.busy &&
        !window.mobileSections.jobs.error,
    )
  }
  const paged = await browser.newPage()
  paged.setDefaultTimeout(10000)
  paged.on('pageerror', (error) => errors.push(error.message))
  await paged.clock.install()
  await paged.setContent('<div id="app"></div>')
  await paged.addScriptTag({ content: 'window.listPages=true' })
  await paged.addScriptTag({ content: built.outputFiles[0].text })
  await paged.getByRole('button', { name: 'Check older runs', exact: true }).click()
  await paged.getByText('Older PR build', { exact: true }).waitFor()
  const optionsBefore = await paged.evaluate(
    () => window.reads.filter((read) => read.path.endsWith('/options')).length,
  )
  assert.equal(optionsBefore, 1, 'Pipeline capabilities load once for the project')
  const pagesBefore = await paged.evaluate(
    () => window.reads.filter((read) => read.path.endsWith('/pipelines/list')).length,
  )
  await paged.clock.runFor(31010)
  await paged.waitForFunction(
    (before) =>
      window.reads.filter((read) => read.path.endsWith('/pipelines/list')).length > before,
    pagesBefore,
  )
  const refreshFinished = () =>
    !Array.from(document.querySelectorAll('button')).find((button) =>
      button.textContent.includes('Refresh runs'),
    )?.disabled
  await paged.waitForFunction(refreshFinished)
  await paged.getByText('Older PR build', { exact: true }).waitFor()
  assert.equal(
    await paged.getByRole('button', { name: 'Check older runs', exact: true }).count(),
    0,
  )
  assert.equal(
    await paged.evaluate(
      () => window.reads.filter((read) => read.path.endsWith('/options')).length,
    ),
    optionsBefore,
    'Summary polling and pagination reuse pipeline capabilities',
  )
  await paged.getByRole('button', { name: 'Refresh runs', exact: true }).click()
  await paged.waitForFunction(refreshFinished)
  await paged.getByText('Older PR build', { exact: true }).waitFor()
  assert.equal(
    await paged.evaluate(
      () => window.reads.filter((read) => read.path.endsWith('/options')).length,
    ),
    optionsBefore + 1,
    'Explicit refresh revalidates pipeline capabilities',
  )
  await paged.evaluate(() => (window.run.status = 'in_progress'))
  await paged.getByRole('button', { name: 'Refresh runs', exact: true }).click()
  await paged.waitForFunction(refreshFinished)
  // The next completed polling cycle selects the running interval.
  await paged.clock.runFor(31010)
  const runningReads = await paged.evaluate(
    () => window.reads.filter((read) => read.path.endsWith('/pipelines/list')).length,
  )
  await paged.clock.runFor(10010)
  assert.ok(
    await paged.evaluate(
      (before) =>
        window.reads.filter((read) => read.path.endsWith('/pipelines/list')).length > before,
      runningReads,
    ),
    'Running pipelines keep the fast cadence',
  )
  await paged.evaluate(() => {
    window.empty = true
    window.mount()
  })
  await paged.getByText('Unmounted', { exact: true }).waitFor()
  await paged.evaluate(() => {
    window.empty = false
    window.mount()
  })
  await paged.waitForFunction(refreshFinished)
  await paged.getByText('Older PR build', { exact: true }).waitFor()
  assert.equal(
    await paged.evaluate(() =>
      window.reads
        .filter((read) => read.path.endsWith('/pipelines/list'))
        .every((read) => read.input.sha === 'a'.repeat(40)),
    ),
    true,
    'Every page and refresh stays scoped to the PR head',
  )
  assert.equal(
    await paged.evaluate(() =>
      window.reads
        .filter((read) => !read.path.endsWith('/pipelines/list'))
        .every((read) => read.input.sha === undefined),
    ),
    true,
    'Commit filters are only sent to pipeline lists',
  )
  await paged.close()
  await page.evaluate(() => {
    window.reads.length = 0
    window.dialog = true
    window.mobile = false
    window.mount()
  })
  await page.setViewportSize({ width: 1280, height: 1000 })
  const dialog = page.getByRole('dialog', { name: 'Pipeline preview', exact: true })
  await dialog.getByRole('heading', { name: 'PR build', exact: true }).waitFor()
  await dialog
    .getByRole('group', { name: 'Build job step progress', exact: true })
    .first()
    .waitFor()
  // Initial preview load deduplicates identity checks and fetches each section once.
  const initialDialogReads = await page.evaluate(() => ({
    identity: window.reads.filter((r) => r.path === '/api/scm/source/identity').length,
    options: window.reads.filter((r) => r.path.endsWith('/options')).length,
    overview: window.reads.filter(
      (r) => r.path.endsWith('/pipelines/detail') && r.input.section === 'overview',
    ).length,
    jobs: window.reads.filter(
      (r) => r.path.endsWith('/pipelines/detail') && r.input.section === 'jobs',
    ).length,
    graph: window.reads.filter(
      (r) => r.path.endsWith('/pipelines/detail') && r.input.section === 'graph',
    ).length,
  }))
  assert.ok(
    initialDialogReads.identity <= 1,
    `Duplicate identity reads: ${initialDialogReads.identity}`,
  )
  assert.equal(initialDialogReads.options, 1, 'Preview should fetch options once')
  assert.equal(initialDialogReads.overview, 1, 'Preview should fetch overview once')
  assert.equal(initialDialogReads.jobs, 1, 'Preview should fetch jobs once')
  assert.equal(initialDialogReads.graph, 1, 'Preview should fetch graph once')

  // Background poll returning stale cached data must not flash stale banners or re-poll clean workflow graph.
  await page.evaluate(() => {
    window.staleBackground = true
  })
  await page.clock.runFor(31010)
  await page.waitForFunction(
    (before) =>
      window.reads.filter((r) => r.path.endsWith('/pipelines/detail') && r.input.section === 'jobs')
        .length > before,
    initialDialogReads.jobs,
  )
  const afterStalePoll = await page.evaluate(() => ({
    graph: window.reads.filter(
      (r) => r.path.endsWith('/pipelines/detail') && r.input.section === 'graph',
    ).length,
    options: window.reads.filter((r) => r.path.endsWith('/options')).length,
  }))
  assert.equal(
    afterStalePoll.graph,
    initialDialogReads.graph,
    'Clean workflow graph should not re-poll on background ticks',
  )
  assert.equal(
    afterStalePoll.options,
    initialDialogReads.options,
    'Non-Jira work options should not re-poll every 30s',
  )
  assert.equal(
    await dialog.getByText(/showing cached data/i).count(),
    0,
    'Background stale poll should not downgrade a fresh preview',
  )

  // Attempt-less active run with advancing updatedAt must not spin overview in an infinite loop.
  await page.evaluate(() => {
    window.staleBackground = false
    window.run.attempt = undefined
    window.driftUpdatedAt = true
    window.driftCount = 0
  })
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.waitForFunction(() => window.driftCount >= 1)
  const overviewAfterFirstDrift = await page.evaluate(
    () =>
      window.reads.filter(
        (r) => r.path.endsWith('/pipelines/detail') && r.input.section === 'overview',
      ).length,
  )
  await page.clock.runFor(5000)
  const overviewAfterShortWait = await page.evaluate(
    () =>
      window.reads.filter(
        (r) => r.path.endsWith('/pipelines/detail') && r.input.section === 'overview',
      ).length,
  )
  assert.ok(
    overviewAfterShortWait - overviewAfterFirstDrift <= 1,
    `Attempt-less updatedAt drift spun overview reads (${overviewAfterFirstDrift} -> ${overviewAfterShortWait})`,
  )
  await page.evaluate(() => {
    window.driftUpdatedAt = false
    window.run.attempt = 2
  })
  await page.screenshot({ path: screenshots + '/dialog-dark.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(
    await dialog.evaluate((element) => element.getBoundingClientRect().right <= innerWidth),
    true,
    'Dialog exceeds narrow viewport',
  )
  await page.screenshot({ path: screenshots + '/dialog-narrow.png', fullPage: true })
  await dialog.getByRole('link', { name: 'Open URL', exact: true }).click()
  assert.equal(
    await page.evaluate(() => window.external),
    'https://github.com/team/project/actions/runs/1',
  )
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log(
    'Pipelines: independent overview/jobs/graph/options, retry, rerun isolation, pagination/offline cache, active-only desktop/native polling, retained context, graph selection and narrow layouts passed. Screenshots: /tmp/dovo-pipelines (native primitives mocked).',
  )
} finally {
  await browser.close()
}
