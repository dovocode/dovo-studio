import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite-plus'
import tailwindcss from '@tailwindcss/vite'
import { chromium } from './browser/harness.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const mocks = {
  '@dovo/studio-core/state': `export {useState as useApplicationState} from 'react';`,
  '@dovo/studio-core': `export * from '@dovo/protocol';export const readAppPreferences=()=>({savedFilterViews:[]});export const useAppPreferences=readAppPreferences;export const updateAppPreferences=()=>true;export const useStudioHost=()=>({navigate:()=>{}});export {useLinearIssues,useLinearIssueActions} from '${root}packages/studio-core/src/scm/use-linear-issues';export const useWorkspace=()=>({activeRuntimeId:'a',runtimes:window.linearSources??[],request:async()=>({}),readRuntime:window.readLinear});export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));export const WorkspaceRuntimeScope=({runtimeId,children})=><section data-owner={runtimeId}>{children}</section>;export const repositorySourceKey=(a,b)=>JSON.stringify([a,b]);export const formatDateTime=v=>v;`,
  '@dovo/studio-ui': `import {useState} from 'react';export {EmptyState} from '${root}packages/studio-ui/src/components/empty-state';export * from '${root}packages/studio-ui/src/components/ui/select';export {Textarea} from '${root}packages/studio-ui/src/components/ui/textarea';export const PageHeader=({title,children})=><header><h1>{title}</h1>{children}</header>;export const SidebarHeader=()=>null;export const useLeftSidebar=()=>[true,()=>{}];export const useSidebarKeyboard=()=>({searchRef:{current:null},onKeyDown:()=>{}});export const useCompactLayout=()=>false;export const Button=({children,size,variant,...props})=><button {...props}>{children}</button>;export const Dialog=({children,onOpenChange})=><div><button onClick={()=>onOpenChange(false)}>Close Linear preview</button>{children}</div>;export const DialogContent=({children})=><div role="dialog">{children}</div>;export const DialogTitle=({children})=><h2>{children}</h2>;export const Input=props=><input {...props}/>;export const ChoicePicker=({children,onValueChange,...props})=><select {...props} onChange={e=>onValueChange(e.target.value)}>{children}</select>;export const Badge=({children,...props})=><span {...props}>{children}</span>;`,
  './work-sources': `export {workRemoteKey,matchesWorkSource} from '${root}packages/extension-scm/src/work/work-source-identity';export const jiraSourceKey=(a,b)=>JSON.stringify([a,'jira',b]);export const useIssueSources=()=>window.sources;`,
  './use-work-sources': `export const useWorkSources=()=>({sources:window.sources,pages:[{source:window.sources[0],reader:window.reader,items:[window.issue],options:{provider:'github',issues:true,pipelineActions:[]}}],busy:false,refresh:()=>{},more:async()=>{}});`,
  './jira-toolbar': `export const JiraToolbar=()=>null;`,
  './jira-issue-list': `export const jiraIssueRowKey=(source,id)=>JSON.stringify([source.key,id]);export const JiraIssueList=()=>null;`,
  './pipeline-state': `export const PipelineState=()=>null;`,
  './content': `export const WorkContent=({initialSelected,repositoryName,onBack})=><div><h2>{repositoryName} · {initialSelected}</h2><button onClick={onBack}>Back to issues</button></div>;`,
  './work-form': `import {useState} from 'react';export const WorkForm=({onClose,repositoryId})=>{const[text,setText]=useState('');return <section role="dialog"><p>Creating on {repositoryId}</p><textarea aria-label="Issue draft" value={text} onChange={e=>setText(e.target.value)}/><button onClick={onClose}>Close form</button></section>};`,
  '../connections/jira-binding': `export const JiraSourcesDialog=()=>null;`,
  '../connections/source-picker': `export const SourcePicker=()=>null;`,
}
const built = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: root,
    contents: `import {createRoot} from 'react-dom/client';import Issues from '${root}packages/extension-scm/src/work/work-view';
const profile=id=>({id,connection:{address:'http://'+id,token:id}});
window.sources=['a','b'].map(id=>({key:JSON.stringify([id,id+'-repo']),scope:id,name:'Project',runtimeId:id,runtimeName:id.toUpperCase(),profile:profile(id),connected:true,repository:{id:id+'-repo',path:'/repo',name:'Project',gitIdentity:'github.com/team/project'},input:{repositoryId:id+'-repo'}}));window.reader=window.sources[0];window.issue={id:'7',title:'Fix issue',state:'open',assignees:[],labels:[],author:'Author',url:'https://github.com/team/project/issues/7',updatedAt:''};
const root=createRoot(document.getElementById('app'));window.render=()=>root.render(<Issues key={window.mount??0} entityId={window.target}/>);window.render();`,
  },
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  alias: {
    react: root + 'packages/studio-ui/node_modules/react',
    '@dovo/protocol': root + 'packages/protocol/src/index.ts',
  },
  nodePaths: [root + 'packages/studio-ui/node_modules'],
  plugins: [
    {
      name: 'boundaries',
      setup(b) {
        b.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'fixture' } : undefined,
        )
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: root + 'packages/studio-ui',
        }))
      },
    },
  ],
})
const server = await createServer({
  configFile: false,
  root,
  plugins: [tailwindcss()],
  server: { middlewareMode: true, watch: null },
  logLevel: 'error',
})
let css
try {
  css = (await server.transformRequest('/packages/studio-ui/src/styles.css?direct')).code
} finally {
  await server.close()
}
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setContent('<div id="app"></div>')
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  assert.equal(await page.getByRole('button', { name: 'Linear', exact: true }).count(), 0)
  await page.evaluate(() => {
    window.linearSources = [
      {
        profile: { id: 'a', name: 'Computer A', connection: { address: 'http://a', token: 'a' } },
        connected: true,
        snapshot: {
          linearIssuesSupported: true,
          linearIssueActionsSupported: true,
          linearKeySource: 'saved',
          workspace: { repositories: [] },
        },
      },
    ]
    window.linearReads = []
    const open = { id: 'open', name: 'Open' }
    const review = { id: 'review', name: 'In review' }
    const details = {
      sourceVersion: 'fixture-version',
      state: open,
      states: [open, review],
      comments: [],
    }
    window.readLinear = async (profile, path, input) => {
      window.linearReads.push({
        profile: profile.id,
        path,
        input: JSON.parse(JSON.stringify(input)),
      })
      if (path.endsWith('/actions/read')) return structuredClone(details)
      if (path.endsWith('/action')) {
        if (input.action === 'set-status') details.state = review
        if (input.action === 'comment') {
          if (!window.commentFailed) {
            window.commentFailed = true
            throw new Error('Connection interrupted')
          }
          details.comments.push({ id: input.commentId, author: 'Dominic', body: input.body })
        }
        return structuredClone(details)
      }
      return {
        items: [
          {
            id: 'linear-id',
            identifier: 'DOV-42',
            title: 'Fix the timer',
            status: details.state.name,
            url: 'https://linear.app/dovo/issue/DOV-42',
            description: 'Show seconds while working.',
          },
        ],
      }
    }
    window.render()
  })
  const connections = page.getByRole('button', { name: 'Connections', exact: true })
  await connections.waitFor()
  assert.equal(await connections.locator('svg.lucide-plug').count(), 1)
  assert.equal(await page.getByRole('button', { name: 'Sources', exact: true }).count(), 0)
  assert.equal(
    await page
      .getByRole('button', { name: 'Filters', exact: true })
      .locator('svg.lucide-sliders-horizontal')
      .count(),
    1,
    'Connection management and list filters have distinct controls',
  )
  await page.getByRole('button', { name: 'Linear', exact: true }).click()
  const linear = page.getByRole('dialog').filter({ hasText: 'Linear issues' })
  await linear.getByText('DOV-42 · Open', { exact: true }).click()
  await linear.getByText('Show seconds while working.').waitFor()
  await linear.getByRole('textbox', { name: 'Search Linear issues' }).fill('DOV-42')
  await linear.getByRole('button', { name: 'Search', exact: true }).click()
  await page.waitForFunction(() =>
    window.linearReads.some((read) => read.input.search === 'DOV-42'),
  )
  await linear.getByText('DOV-42 · Open', { exact: true }).click()
  assert.equal(
    await linear.getByRole('link', { name: 'Open in Linear' }).getAttribute('href'),
    'https://linear.app/dovo/issue/DOV-42',
  )
  const status = linear.getByRole('combobox', { name: 'Status', exact: true })
  await status.click()
  await page.getByRole('option', { name: 'In review', exact: true }).click()
  await linear.getByRole('button', { name: 'Save status', exact: true }).click()
  await linear.getByText('DOV-42 · In review', { exact: true }).waitFor()
  const comment = linear.getByRole('textbox', { name: 'Comment', exact: true })
  await comment.fill('Ready to review.')
  const post = linear.getByRole('button', { name: 'Post comment', exact: true })
  await post.click()
  await linear.getByRole('alert').filter({ hasText: 'Connection interrupted' }).waitFor()
  assert.equal(await comment.inputValue(), 'Ready to review.')
  await post.click()
  await linear.getByText('Ready to review.', { exact: true }).waitFor()
  assert.equal(await comment.inputValue(), '')
  const requests = await page.evaluate(() =>
    window.linearReads.filter(({ path }) => path.endsWith('/action')),
  )
  assert.equal(requests[0].profile, 'a')
  assert.deepEqual(requests[0].input, {
    issueId: 'linear-id',
    sourceVersion: 'fixture-version',
    action: 'set-status',
    expectedStateId: 'open',
    stateId: 'review',
  })
  assert.equal(requests[1].input.commentId, requests[2].input.commentId)
  await page.getByRole('button', { name: 'Close Linear preview' }).click()
  await page.evaluate(() => {
    window.linearSources = []
    window.render()
  })
  const issueState = page
    .getByRole('button', { name: /Fix issue/ })
    .locator('.studio-collection-status')
  await issueState.getByText('Open', { exact: true }).waitFor()
  const issueStates = page.getByRole('group', { name: 'Issue states', exact: true })
  assert.deepEqual(await issueStates.getByRole('button').allTextContents(), [
    'All states',
    'Open',
    'Closed',
  ])
  const openColor = await issueState.evaluate((node) => getComputedStyle(node).color)
  assert.equal(await issueState.locator('svg.lucide-circle-dot[aria-hidden="true"]').count(), 1)
  await page.evaluate(() => {
    window.issue.state = 'closed'
    window.render()
  })
  await issueState.getByText('Closed', { exact: true }).waitFor()
  assert.deepEqual(
    await issueStates.getByRole('button').allTextContents(),
    ['All states', 'Open', 'Closed'],
    'Issue state filters retain order when loaded rows change',
  )
  assert.equal(await issueState.locator('svg.lucide-circle-check[aria-hidden="true"]').count(), 1)
  assert.notEqual(
    await issueState.evaluate((node) => getComputedStyle(node).color),
    openColor,
    'Closed issues use a distinct semantic color',
  )
  await page.evaluate(() => {
    window.issue.state = 'open'
    window.render()
  })
  await issueState.getByText('Open', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'New issue', exact: true }).click()
  await page.getByRole('textbox', { name: 'Issue draft' }).fill('Keep offline issue draft')
  await page.evaluate(() => {
    window.sources[0].connected = false
    window.reader = window.sources[1]
    window.render()
  })
  assert.equal(
    await page.getByRole('textbox', { name: 'Issue draft' }).inputValue(),
    'Keep offline issue draft',
  )
  assert.equal(await page.getByRole('dialog').locator('[data-owner]').count(), 0)
  assert.equal(
    await page.locator('[data-owner="a"] [role="dialog"]').count(),
    1,
    'Create owner remains pinned through handoff',
  )
  await page.getByRole('button', { name: 'Close form', exact: true }).click()
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page
    .getByRole('combobox', { name: 'Issue source', exact: true })
    .selectOption(JSON.stringify(['a', 'a-repo']))
  await page.evaluate(() => {
    window.target = JSON.stringify({
      runtimeId: 'a',
      repositoryId: 'a-repo',
      id: '7',
      url: window.issue.url,
    })
    window.render()
  })
  await page.getByRole('heading', { name: 'Project · A · 7', exact: true }).waitFor()
  assert.equal(
    await page.locator('[data-owner="a"] h2').count(),
    1,
    'Deep links resolve raw owners even when another reader is selected',
  )
  await page.getByRole('button', { name: 'Back to issues', exact: true }).click()
  await page.evaluate(() => {
    window.target = undefined
    window.mount = 1
    window.render()
  })
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  assert.equal(
    await page.getByRole('combobox', { name: 'Issue source', exact: true }).inputValue(),
    JSON.stringify(['a', 'a-repo']),
    'Filter survives remount',
  )
  await page.getByRole('button', { name: /Fix issue/ }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Work navigation: owner-qualified deep links, retained source filters and pinned create draft during reader handoff passed.',
  )
} finally {
  await browser.close()
}
