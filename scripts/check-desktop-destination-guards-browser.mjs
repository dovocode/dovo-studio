import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const core = `export * from '@dovo/protocol';export * from '@dovo/client-runtime';export const useStudioHost=()=>({});export const useWorkspace=()=>window.store;export const readAppPreferences=()=>({mergeMethod:'auto',pullDraft:false,prePushVerifyEnabled:false,prePushVerifyCommands:{}});export const useAppPreferences=()=>readAppPreferences();export const updateAppPreferences=()=>{};`
const ui = `export * as DropdownMenu from '${root}packages/studio-ui/src/components/ui/dropdown-menu';export const Button=({children,size,variant,...props})=><button {...props}>{children}</button>;export const Input=props=><input {...props}/>;export const Textarea=props=><textarea {...props}/>;export const FormField=({label,children})=><label>{label}{children}</label>;export const ChoicePicker=({children,onValueChange,...props})=><select {...props} onChange={e=>onValueChange(e.target.value)}>{children}</select>;export const Checkbox=({checked,onCheckedChange,...props})=><input type="checkbox" checked={checked} onChange={e=>onCheckedChange(e.target.checked)} {...props}/>;export const Dialog=({children})=><section role="dialog">{children}</section>;export const DialogContent=({children})=><div>{children}</div>;export const DialogHeader=DialogContent;export const DialogTitle=({children})=><h2>{children}</h2>;export const DialogDescription=({children})=><p>{children}</p>;export const Disclosure=({title,children})=><details><summary>{title}</summary>{children}</details>;export const MessageResponse=({children})=><div>{children}</div>;`
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';import {decode,RuntimeRequestError} from '@dovo/protocol';
import {ApplicationStateProvider} from '@dovo/studio-core/state';
import {PullCommentComposer,PullActions} from '${root}packages/extension-scm/src/pulls/list/actions.tsx';
import {WorkForm} from '${root}packages/extension-scm/src/work/work-form.tsx';
import {CreatePull} from '${root}packages/extension-scm/src/pulls/list/create.tsx';
import {useVerifiedRead} from '${root}packages/extension-scm/src/connections/verified-read.ts';
import {Schema} from 'effect';
window.requests=[];window.completed=[];window.currentDestination='old-destination';window.currentReader='same-account';
window.pull={number:7,title:'PR',body:'Original description\\n\\n- [ ] Verify change\\n- [x] Verify change',base:'main',headSha:'same-sha',url:'https://github.com/team/project/pull/7',destination:'old-destination',provider:'github'};
window.options={destination:'old-destination',provider:'github',issues:true,issueTypes:['Issue'],issueStates:['open','closed'],labels:true,assignees:true,pipelines:true,pipelineActions:['run']};
window.issue={id:'7',title:'Original issue',body:'Original issue body',state:'open',revision:'same-revision',assignees:[],labels:[],destination:'old-destination',url:'https://github.com/team/project/issues/7'};
window.store={activeRuntimeId:'a',connection:{address:'http://a',token:'paired'},connected:true,runtimes:[{profile:{id:'a',name:'Build computer',nameIsCustom:true,connection:{address:'http://a',token:'paired'}}}],workspace:{repositories:[{id:'repo',name:'Project',branch:'feature',path:'/repo',gitIdentity:'github.com/team/project'}],jiraSources:[{id:'jira',name:'Team issues',site:'https://team.atlassian.net',project:'TEAM'}],tasks:[]},request:async(path,input,schema)=>{
 window.requests.push({path,input});
 if(path==='/api/scm/source/identity')return decode(schema,{readerIdentity:window.currentReader,destination:window.currentDestination});
 if(window.guardReads&&(input.expectedDestination!==window.currentDestination||input.expectedReaderIdentity!==window.currentReader))throw new RuntimeRequestError({kind:'response',status:409,message:'The read account or destination changed.'});
 if(path==='/api/scm/pulls/options/read')return decode(schema,{provider:'github',draft:true,destination:'old-destination'});
 if(path==='/api/scm/pulls/overview')return decode(schema,{pulls:[],page:1,hasMore:false});
 if(path==='/api/scm/work/pipelines/definitions')return decode(schema,{items:[{id:'build',name:'Build'},{id:'release',name:'Release'}]});
 if(window.acceptWork&&path.startsWith('/api/scm/work/'))return decode(schema,{message:'Accepted'});
 throw new RuntimeRequestError({kind:'response',status:409,message:'The displayed destination changed before dispatch.'});
}};
function ReadProbe(){const read=useVerifiedRead({repositoryId:'repo'});window.readVerified=()=>read('/api/scm/pulls/options/read',{repositoryId:'repo'},Schema.Unknown).then(()=>({ok:true}),error=>({error:error.message}));return <div>Read probe</div>}
const app=createRoot(document.getElementById('app'));window.render=(mode=window.mode)=>{window.mode=mode;app.render(<ApplicationStateProvider><div key={mode}>
 {mode==='empty'?null:mode==='read-probe'?<ReadProbe/>:mode==='comment'?<PullCommentComposer repositoryId="repo" detail={{pull:window.pull,destination:window.pull.destination,capabilities:{actions:['comment']}}} onDone={()=>window.completed.push('comment')}/>:
 mode==='edit-pr'?<PullActions repositoryId="repo" detail={{pull:window.pull,destination:window.pull.destination,capabilities:{actions:['edit'],reviewDecisions:[],mergeMethods:[]}}} headline={{label:'Ready to merge',tone:'positive'}} mergeStatus={{headSha:window.pull.headSha,signals:[],warnings:[],checks:{busy:false,ready:true,error:'',readConnected:true,refresh:()=>{}}}} onDone={()=>window.completed.push('edit')}/>:
 mode==='create-pr'?<CreatePull initialRepositoryId="repo" onClose={()=>window.completed.push('close')} onCreated={()=>window.completed.push('create')}/>:
 <WorkForm kind={mode.startsWith('pipeline')?'run':mode==='issue-comment'?'comment':mode.startsWith('create-')?'create':'edit'} repositoryId={mode==='create-jira'?undefined:'repo'} jiraSourceId={mode==='create-jira'?'jira':undefined} issue={mode==='edit-issue'||mode==='issue-comment'?window.issue:undefined} initialRef={mode==='pipeline-other-ref'?'release-branch':'main'} initialDefinition={mode==='pipeline-release'?'release':mode.startsWith('pipeline')?'build':undefined} options={mode==='create-jira'?{...window.options,provider:'jira'}:window.options} onClose={()=>window.completed.push('close')} onDone={()=>window.completed.push('work')}/>}
 </div></ApplicationStateProvider>)};
`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      '@dovo/protocol': root + 'packages/protocol/src/index.ts',
      '@dovo/client-runtime': root + 'packages/client-runtime/src/index.ts',
    },
    nodePaths: [root + 'packages/studio-ui/node_modules'],
  },
  [
    { path: '@dovo/studio-core', contents: core },
    { path: '@dovo/studio-ui', contents: ui },
    {
      path: '../detail/markdown-editor',
      importer: root + 'packages/extension-scm/src/pulls/list/',
      contents:
        'export const PullMarkdownEditor=({value,onChange,disabled})=><textarea aria-label="Markdown draft" disabled={disabled} value={value} onChange={e=>onChange(e.target.value)}/>;',
    },
  ],
)
const browser = await chromium.launch()
try {
  for (const mode of [
    'comment',
    'edit-pr',
    'edit-issue',
    'pipeline',
    'create-pr',
    'create-issue',
    'create-jira',
  ]) {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setContent('<div id="app"></div>')
    await page.addScriptTag({ content: built.outputFiles[0].text })
    await page.evaluate((mode) => window.render(mode), mode)
    const targetDescription =
      mode === 'pipeline'
        ? 'Run a pipeline for Project (github.com/team/project) using Build computer.'
        : mode === 'create-issue'
          ? 'Create an issue in Project (github.com/team/project) using Build computer.'
          : mode === 'create-jira'
            ? 'Create an issue in Team issues · TEAM (https://team.atlassian.net) using Build computer. Linking it to a Dovo project is optional.'
            : undefined
    if (targetDescription) await page.getByText(targetDescription, { exact: true }).waitFor()
    if (mode === 'edit-pr') {
      await page.getByRole('button', { name: 'PR actions', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Edit pull request', exact: true }).click()
    }
    const draft =
      mode === 'comment' || mode === 'edit-pr'
        ? page.getByRole('textbox', { name: 'Markdown draft' })
        : mode === 'pipeline'
          ? page.getByLabel('Inputs (optional JSON)')
          : mode === 'create-pr'
            ? page.getByRole('textbox', { name: 'New PR description' })
            : page.getByLabel('Description')
    if (mode === 'edit-pr') {
      const checks = page.getByRole('checkbox', { name: 'Verify change', exact: true })
      assert.equal(await checks.count(), 2)
      assert.equal(await checks.first().isChecked(), false)
      assert.equal(await checks.last().isChecked(), true)
      await checks.first().check()
      assert.equal(
        await draft.inputValue(),
        'Original description\n\n- [x] Verify change\n- [x] Verify change',
      )
      await checks.first().uncheck()
      assert.equal(
        await draft.inputValue(),
        'Original description\n\n- [ ] Verify change\n- [x] Verify change',
      )
      assert.equal(await page.evaluate(() => window.requests.length), 0)
    }
    if (mode === 'pipeline') {
      assert.equal(await draft.inputValue(), '{}')
      assert.equal(await page.getByLabel('Branch or ref', { exact: true }).inputValue(), 'main')
      await page
        .getByText('Starts with the selected run’s ref or the project branch when available.', {
          exact: false,
        })
        .waitFor()
      await page.getByText('{"input_name": "value"}', { exact: true }).waitFor()
      await page
        .getByText('to send no inputs. The pipeline validates required inputs.', { exact: false })
        .waitFor()
      await draft.fill('{"preserve":"pipeline draft"}')
    } else await draft.fill('Keep this draft through destination rejection')
    if (mode === 'edit-pr') {
      await draft.press('Escape')
      assert.equal(await draft.isVisible(), true)
      assert.equal(await draft.inputValue(), 'Keep this draft through destination rejection')
    }
    if (mode === 'create-pr') {
      await page.getByRole('textbox', { name: 'New PR title' }).fill('New guarded PR')
      await page.getByRole('textbox', { name: 'New PR base branch' }).fill('main')
    }
    if (mode === 'create-issue' || mode === 'create-jira')
      await page.getByLabel('Title', { exact: true }).fill('New guarded issue')
    await page.evaluate(() => {
      window.currentDestination = 'new-destination'
      window.pull = { ...window.pull, destination: 'new-destination' }
      window.issue = { ...window.issue, destination: 'new-destination' }
      window.options = { ...window.options, destination: 'new-destination' }
      window.store.workspace.repositories[0].name = 'Renamed project'
      window.store.workspace.jiraSources[0].name = 'Renamed source'
      window.store.runtimes[0].profile.name = 'Renamed computer'
      window.render()
    })
    if (targetDescription) await page.getByText(targetDescription, { exact: true }).waitFor()
    const names = {
      comment: 'Comment',
      'edit-pr': 'Save changes',
      'edit-issue': 'Save changes',
      pipeline: 'Run pipeline',
      'create-pr': 'Create PR',
      'create-issue': 'Create issue',
      'create-jira': 'Create issue',
    }
    await page.getByRole('button', { name: names[mode], exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Your draft is preserved' }).waitFor()
    const mutations = await page.evaluate(() =>
      window.requests.filter((r) =>
        [
          '/api/scm/pulls/action',
          '/api/scm/pulls/create',
          '/api/scm/work/issues/action',
          '/api/scm/work/issues/create',
          '/api/scm/work/pipelines/action',
        ].includes(r.path),
      ),
    )
    assert.equal(mutations.length, 1)
    assert.equal(mutations[0].input.expectedDestination, 'old-destination', mode)
    if (mode === 'pipeline') {
      assert.equal(mutations[0].input.ref, 'main')
      assert.deepEqual(mutations[0].input.inputs, { preserve: 'pipeline draft' })
    }
    assert.equal(
      await draft.inputValue(),
      mode === 'pipeline'
        ? '{"preserve":"pipeline draft"}'
        : 'Keep this draft through destination rejection',
    )
    assert.deepEqual(await page.evaluate(() => window.completed), [])
    const reads = await page.evaluate(() =>
      window.requests.filter(
        (r) =>
          r.path === '/api/scm/pulls/overview' ||
          r.path === '/api/scm/work/pipelines/definitions' ||
          r.path === '/api/scm/pulls/options/read',
      ),
    )
    assert.equal(
      reads.every((r) => r.input.expectedReaderIdentity === 'same-account'),
      true,
    )
    assert.deepEqual(errors, [])
    await page.close()
  }
  const page = await browser.newPage()
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.evaluate(() => {
    window.guardReads = true
    window.render('read-probe')
  })
  await page.getByText('Read probe').waitFor()
  assert.deepEqual(
    await page.evaluate(() => Promise.all([window.readVerified(), window.readVerified()])),
    [{ ok: true }, { ok: true }],
  )
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((r) => r.path === '/api/scm/source/identity').length,
    ),
    1,
  )
  await page.evaluate(() => {
    window.currentDestination = 'replacement-destination'
  })
  assert.match(
    (await page.evaluate(() => window.readVerified())).error,
    /account or destination changed/,
  )
  await page.evaluate(() => {
    window.currentDestination = 'old-destination'
    window.currentReader = 'another-account'
  })
  assert.match(
    (await page.evaluate(() => window.readVerified())).error,
    /account or destination changed/,
  )
  await page.evaluate(() => {
    const request = window.store.request
    window.store = { ...window.store, request: (...args) => request(...args) }
    window.render('read-probe')
  })
  await page.getByText('Read probe').waitFor()
  assert.match(
    (await page.evaluate(() => window.readVerified())).error,
    /account or destination changed/,
  )
  const reads = await page.evaluate(() =>
    window.requests.filter((r) => r.path === '/api/scm/pulls/options/read'),
  )
  assert.equal(reads.length, 5)
  assert.equal(
    reads.every(
      (r) =>
        r.input.expectedDestination === 'old-destination' &&
        r.input.expectedReaderIdentity === 'same-account',
    ),
    true,
  )
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((r) => r.path === '/api/scm/source/identity').length,
    ),
    1,
  )
  await page.close()
  const drafts = await browser.newPage()
  await drafts.route('http://drafts.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await drafts.goto('http://drafts.test')
  const render = (mode) => drafts.evaluate((mode) => window.render(mode), mode)
  await drafts.addScriptTag({ content: built.outputFiles[0].text })
  await render('pipeline')
  const inputs = drafts.getByLabel('Inputs (optional JSON)')
  const ref = drafts.getByLabel('Branch or ref')
  await ref.fill('feature/two')
  await inputs.fill('{"target":"staging"}')
  await render('pipeline-release')
  await drafts.getByLabel('Pipeline', { exact: true }).waitFor()
  assert.equal(await ref.inputValue(), 'main')
  assert.equal(await inputs.inputValue(), '{}')
  await render('pipeline-other-ref')
  await drafts.waitForFunction(
    () => document.querySelector('[aria-label="Branch or ref"]')?.value === 'release-branch',
  )
  assert.equal(await inputs.inputValue(), '{}')
  await drafts.evaluate(() => {
    window.acceptWork = true
  })
  await drafts.getByRole('button', { name: 'Run pipeline', exact: true }).click()
  await drafts.waitForFunction(() => window.completed.includes('work'))
  await render('pipeline')
  await drafts.waitForFunction(
    () => document.querySelector('[aria-label="Branch or ref"]')?.value === 'feature/two',
  )
  assert.equal(await inputs.inputValue(), '{"target":"staging"}')
  await render('issue-comment')
  const comment = drafts.getByRole('textbox', { name: 'Description' })
  await comment.fill('Recover this comment after reload')
  await drafts.reload()
  await drafts.addScriptTag({ content: built.outputFiles[0].text })
  await render('issue-comment')
  assert.equal(await comment.inputValue(), 'Recover this comment after reload')
  await render('empty')
  await drafts.evaluate(() => {
    window.issue = { ...window.issue, destination: 'other-account' }
    window.render('issue-comment')
  })
  await comment.waitFor()
  assert.equal(await comment.inputValue(), '')
  await drafts.close()
  console.log(
    'Real desktop forms retain displayed targets and drafts on 409. Concurrent verified reads share identity discovery and pin both account and destination across later reads.',
  )
} finally {
  await browser.close()
}
