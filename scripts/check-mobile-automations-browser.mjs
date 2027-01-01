import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const importer = root + 'apps/mobile/src/screens/jobs.tsx'
const controls = `
export const View=({children})=><div>{children}</div>;
export const Keyboard={dismiss:()=>{}};
export const Switch=({accessibilityLabel,value,onValueChange})=><input type="checkbox" role="switch" aria-label={accessibilityLabel} checked={value} onChange={(event)=>onValueChange(event.target.checked)}/>;
export const FlatList=({data,renderItem,ListHeaderComponent,ListEmptyComponent,refreshing,onRefresh})=><section aria-busy={refreshing}>{ListHeaderComponent}<button onClick={onRefresh}>Refresh</button>{data.map((item,index)=><div key={item.key}>{renderItem({item,index})}</div>)}{!data.length&&ListEmptyComponent}</section>;
export const Text=({children,accessibilityRole})=><span role={accessibilityRole}>{children}</span>;
export const SettingsPage=View;
export const useSettingsTheme=()=>({styles:{},colors:{}});
export const SettingsSearchField=({label,value,onChangeText})=><input aria-label={label} value={value} onChange={e=>onChangeText(e.target.value)}/>;
export const ScreenHeader=({title})=><h1>{title}</h1>;
export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;
export const Icon=()=>null;
export const chipRow={};
export const Chip=({label,selected=false,onPress})=><button aria-pressed={selected} onClick={onPress}>{label}</button>;
export const AutomationRow=({flow,state,onOpenRun})=><div>{flow.name}{state.needsAttention&&<button onClick={()=>onOpenRun(state.latest.id)}>View run</button>}</div>;
export const AutomationEditor=()=>null;
export const EmptyState=({title,description,action})=><section><h2>{title}</h2><p>{description}</p>{action}</section>;
export const CreationTarget=()=>null;
`
const mocks = [
  {
    path: '../runtime/connection/provider',
    importer,
    contents: 'export const useRuntime=()=>window.runtime;',
  },
  {
    path: '../runtime/state/application-state',
    importer,
    contents: "export {useState as useApplicationState} from 'react';",
  },
  {
    path: '../shell/navigation',
    importer,
    contents: 'export const useNavigation=()=>({focused:true});',
  },
  {
    path: '../ui/layout/use-list-scroll',
    importer,
    contents: 'export const useListScroll=()=>({retainPosition:()=>{}});',
  },
  { path: 'expo-router', contents: 'export const router={push:href=>{window.navigated=href}};' },
  ...[
    'react-native',
    '../ui/content/empty-state',
    '../ui/content/text',
    './settings-theme',
    './settings-controls',
    '../ui/layout/screen-header',
    '../ui/controls/action',
    '../ui/controls/chip',
    '../jobs/automation-row',
    '../jobs/automation-editor',
    '../runtime/connection/creation-target',
  ].map((path) => ({ path, ...(path === 'react-native' ? {} : { importer }), contents: controls })),
]
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';import {flushSync} from 'react-dom';
import JobsScreen from './apps/mobile/src/screens/jobs';
const source={profile:{id:'owner',name:'Mac Studio',nameIsCustom:true,connection:{address:'http://mac-studio.lan:8787',token:'token'}},connected:true,error:'',snapshot:{runs:[],questions:[],approvals:[],workspace:{automations:[{id:'job',name:'Saved automation'}]}}};
window.mode='reject';window.calls=0;
function App(){const[overviews,setOverviews]=useState([source]);window.publish=entries=>flushSync(()=>setOverviews(entries));window.source=source;window.runtime={overviews,refreshAll:async()=>{window.calls++;if(window.mode==='reject')throw Error('Connection interrupted');setOverviews([{...source,error:window.mode==='stored'?'Mac Studio refresh failed':''}])}};return <JobsScreen/>}
createRoot(document.getElementById('app')).render(<App/>);`,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      'react-dom': root + 'packages/studio-ui/node_modules/react-dom',
    },
  },
  mocks,
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error(error.stack)
  })
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Connection interrupted' }).waitFor()
  assert.equal(await page.locator('section').getAttribute('aria-busy'), 'false')
  assert.equal(await page.getByText('Saved automation', { exact: true }).count(), 1)
  const attention = page.getByRole('button', { name: 'Needs attention', exact: true })
  assert.equal(await attention.getAttribute('aria-pressed'), 'false')
  await attention.press('Space')
  assert.equal(await attention.getAttribute('aria-pressed'), 'true')
  await page.getByRole('heading', { name: 'No matching automations.' }).waitFor()
  await page.evaluate(() => {
    const source = window.source
    window.publish([
      {
        ...source,
        snapshot: {
          ...source.snapshot,
          runs: [
            {
              id: 'failed-run',
              automationId: 'job',
              status: 'failed',
              createdAt: '2026-11-01T00:00:00Z',
              completedNodes: [],
            },
          ],
        },
      },
    ])
  })
  await page.getByRole('button', { name: 'View run', exact: true }).click()
  assert.equal(await page.evaluate(() => window.navigated.params.runId), 'failed-run')
  await attention.click()
  assert.equal(await attention.getAttribute('aria-pressed'), 'false')
  await page.evaluate(() => (window.mode = 'stored'))
  await page.getByRole('button', { name: 'Retry loading automations', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Mac Studio refresh failed' }).waitFor()
  assert.equal(await page.getByText('Saved automation', { exact: true }).count(), 1)
  await page.evaluate(() => (window.mode = 'success'))
  await page.getByRole('button', { name: 'Retry loading automations', exact: true }).click()
  await page.getByRole('alert').waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.calls), 3)
  await page.evaluate(() =>
    window.publish([{ ...window.source, connected: false, snapshot: null }]),
  )
  await page.getByText('Loading automations…', { exact: true }).waitFor()
  assert.equal(await page.getByRole('heading', { name: 'Create an automation' }).count(), 0)
  await page.evaluate(() =>
    window.publish([
      { ...window.source, connected: false, snapshot: null, error: 'Computer unavailable' },
    ]),
  )
  await page.getByRole('heading', { name: 'Automations unavailable' }).waitFor()
  await page.getByRole('alert').filter({ hasText: 'Mac Studio · Offline' }).waitFor()
  assert.equal(await page.getByText('Showing saved automations', { exact: false }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Connect a computer' }).count(), 0)
  await page.evaluate(() => window.publish([]))
  await page.getByRole('heading', { name: 'Connect a computer' }).waitFor()
  await page.getByRole('button', { name: 'Connect a computer' }).click()
  assert.equal(await page.evaluate(() => window.navigated.pathname), '/settings/devices')
  await page.evaluate(() =>
    window.publish([{ ...window.source, snapshot: { workspace: { automations: [] } } }]),
  )
  await page.getByRole('heading', { name: 'Create an automation' }).waitFor()
  await page.getByRole('button', { name: 'New automation' }).waitFor()
  await page.evaluate(() => window.publish([window.source]))
  const search = page.getByRole('textbox', { name: 'Search automations' })
  await search.fill('Missing')
  await page.getByRole('heading', { name: 'No matching automations.' }).waitFor()
  await page.getByRole('button', { name: 'Clear search' }).click()
  await page.getByText('Saved automation', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Mobile automations retain cached results, show rejected and stored refresh failures, retry cleanly and explain offline empty state.',
  )
} finally {
  await browser.close()
}

// Exercise the production editors' schedule fields and the mobile compare-and-set save payload.
const editorImporter = root + 'apps/mobile/src/jobs/automation-editor.tsx'
const stepFieldsImporter = root + 'apps/mobile/src/jobs/step-fields.tsx'
const inspectorImporter = root + 'packages/extension-jobs/src/node-inspector.tsx'
const editorControls = `
export const View=({children})=><div>{children}</div>;
export const Text=({children,accessibilityRole})=><span role={accessibilityRole}>{children}</span>;
export const Pressable=({children,onPress})=><button onClick={onPress}>{children}</button>;
export const StyleSheet={create:styles=>styles};
export const SettingsSheet=({children})=><section>{children}</section>;
export const SettingsField=({label,value,onChangeText,editable,placeholder})=><label>{label}<input aria-label={label} value={value} disabled={editable===false} placeholder={placeholder} onChange={e=>onChangeText(e.target.value)}/></label>;
export const SettingsChoice=({label,value,items,onChange,disabled})=><label>{label}<select aria-label={label} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}>{items.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>;
export const SettingsAction=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;
export const Icon=()=>null;export const IconButton=()=>null;
export const useSettingsTheme=()=>({styles:{},colors:{}});export const useTheme=useSettingsTheme;
`
const editorBundle = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';
import {Effect} from 'effect';import {defaultTaskHarness} from './packages/protocol/src/index';
import {AutomationEditor} from './apps/mobile/src/jobs/automation-editor';
import {NodeInspector} from './packages/extension-jobs/src/node-inspector';
const data={kind:'trigger',label:'Reminder',trigger:'manual',schedule:'0 9 * * *',timezone:'Europe/Amsterdam',objective:'Remind me to check the deployment',agentId:'',repositoryId:'repo'};
const trigger={id:'trigger',type:'automation',position:{x:0,y:0},data};
const task={...trigger,id:'task',data:{...data,kind:'task',harness:defaultTaskHarness('codex')}};
const flow={id:'reminder',name:'Deployment reminder',enabled:false,nodes:[trigger,task],edges:[{id:'edge',source:'trigger',target:'task'}]};
const workspace={agents:[],tasks:[],automations:[flow],repositories:[{id:'repo',name:'App',path:'/app',branch:'main'}]};
function App(){const[creating,create]=useState(false);window.newAutomation=()=>create(true);const[node,setNode]=useState(trigger);const[supported,setSupported]=useState(false);window.supportResults=setSupported;window.selectTask=()=>setNode(task);window.runtime={connected:true,snapshot:{workspace,automationConcurrencySupported:supported||undefined,automationReviewPromptSupported:supported||undefined,automationStepResultsSupported:supported||undefined,automationStepPoolsSupported:supported||undefined,mcpEventTriggersSupported:supported||undefined},callEffect:(path,body)=>Effect.sync(()=>{window.saved={path,body};return {revision:1}})};return <><div data-testid="desktop-editor"><NodeInspector node={node} flow={{...flow,nodes:flow.nodes.map(item=>item.id===node.id?node:item)}} workspace={workspace} onChange={data=>{window.desktopData=data;setNode({...node,data})}} onDelete={()=>{}}/></div><div data-testid="mobile-editor"><AutomationEditor key={String(creating)} flow={creating?undefined:flow} onClose={()=>{window.editorClosed=true}}/></div></>}
createRoot(document.getElementById('app')).render(<App/>);`,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      'react-dom': root + 'packages/studio-ui/node_modules/react-dom',
    },
  },
  [
    // Monitoring controls have their own real-component checks in check-bot-learning-browser.
    {
      path: './routine-options',
      importer: editorImporter,
      contents: 'export const RoutineOptions=()=>null;',
    },
    // Dry-run controls have their own real-component check in check-automation-dry-run-browser.
    { path: './dry-run', importer: editorImporter, contents: 'export const DryRun=()=>null;' },
    {
      path: '@dovo/studio-core',
      importer: root + 'packages/extension-jobs/src/',
      contents:
        'export const useWorkspace=()=>window.runtime;export const useWorkspaceSelector=(select)=>select(window.runtime);export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));export const formatDateTime=String;',
    },
    {
      path: '@dovo/studio-ui',
      importer: inspectorImporter,
      contents: `
export const FormField=({label,children})=><label>{label}{children}</label>;
export const Input=props=><input {...props}/>;export const Textarea=props=><textarea {...props}/>;
export const Checkbox=({checked,onCheckedChange,...props})=><input type="checkbox" checked={checked===true} onChange={e=>onCheckedChange?.(e.target.checked)} {...props}/>;
export const Button=({children,...props})=><button {...props}>{children}</button>;
export const ChoicePicker=({children,onValueChange,...props})=><select {...props} onChange={e=>onValueChange(e.target.value)}>{children}</select>;
export const HarnessFields=()=>null;export const LinkedCheckoutEditor=()=>null;`,
    },
    {
      path: '../runtime/connection/provider',
      importer: root + 'apps/mobile/src/jobs/',
      contents: 'export const useRuntime=()=>window.runtime;',
    },
    {
      path: '../runtime/state/application-state',
      importer: editorImporter,
      contents: "export {useState as useApplicationState} from 'react';",
    },
    {
      path: '../shell/navigation',
      importer: editorImporter,
      contents: 'export const useNavigation=()=>({focused:true});',
    },
    {
      path: '../runtime/state/native-effect',
      importer: editorImporter,
      contents: "import {Effect} from 'effect';export const mobileWorkflow=Effect.gen;",
    },
    {
      path: '../ui/controls/use-action',
      importer: editorImporter,
      contents:
        "import {Effect} from 'effect';export const useAction=()=>({busy:false,error:'',act:fn=>Effect.runPromise(fn())});",
    },
    { path: 'expo-crypto', contents: 'let id=0;export const randomUUID=()=>String(++id);' },
    ...[
      'react-native',
      '../ui/content/text',
      '../screens/settings-theme',
      '../screens/settings-controls',
      '../ui/controls/icon',
      '../ui/controls/icon-button',
    ].map((path) => ({
      path,
      ...(path === 'react-native' ? {} : { importer: editorImporter }),
      contents: editorControls,
    })),
    ...['../ui/content/text', '../screens/settings-controls', '../ui/theme'].map((path) => ({
      path,
      importer: stepFieldsImporter,
      contents: editorControls,
    })),
    {
      path: '../tasks/detail/linked-projects',
      importer: stepFieldsImporter,
      contents: 'export const LinkedCheckoutEditor=()=>null;',
    },
    {
      path: '../agents/model-settings',
      importer: stepFieldsImporter,
      contents: 'export const ModelSettings=()=>null;',
    },
  ],
)
const editorBrowser = await chromium.launch()
try {
  const page = await editorBrowser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const pageError = new Promise((_, reject) => page.once('pageerror', reject))
  const checkEditors = async () => {
    await page.setContent('<div id="app"></div>')
    await page.addScriptTag({ content: editorBundle.outputFiles[0].text })
    const desktop = page.getByTestId('desktop-editor'),
      mobile = page.getByTestId('mobile-editor')
    await desktop.getByLabel('Trigger', { exact: true }).selectOption('once')
    await desktop.getByLabel('Run at', { exact: true }).fill('2026-10-28T09:30')
    assert.deepEqual(
      await page.evaluate(() => ({
        trigger: window.desktopData.trigger,
        runAt: window.desktopData.runAt,
        timezone: window.desktopData.timezone,
      })),
      { trigger: 'once', runAt: '2026-10-28T09:30', timezone: 'Europe/Amsterdam' },
    )
    assert.equal(await desktop.locator('option[value="mcp-event"]').count(), 0)
    await page.evaluate(() => window.supportResults(true))
    await desktop.getByLabel('Trigger', { exact: true }).selectOption('mcp-event')
    await desktop.getByLabel('MCP server', { exact: true }).fill('fixture')
    await desktop.getByLabel('Event name', { exact: true }).fill('incident.created')
    assert.deepEqual(await page.evaluate(() => window.desktopData.mcpEvent), {
      server: 'fixture',
      name: 'incident.created',
      argumentsJson: '{}',
    })
    await page.evaluate(() => window.supportResults(false))
    await page.evaluate(() => window.selectTask())
    const desktopSchema = desktop.getByLabel('Result schema (optional)', { exact: true })
    const mobileSchema = mobile.getByLabel('Result schema (optional)', { exact: true })
    await desktopSchema.waitFor()
    await mobileSchema.waitFor()
    assert.equal(await desktopSchema.isDisabled(), true)
    assert.equal(await mobileSchema.isDisabled(), true)
    const poolName = 'Shared step pool (optional)'
    assert.equal(await page.getByLabel(poolName, { exact: true }).count(), 0)
    await page.evaluate(() => window.supportResults(true))
    await page.evaluate(() => window.supportResults(false))
    assert.equal(await mobile.locator('option[value="mcp-event"]').count(), 0)
    await page.evaluate(() => window.supportResults(true))
    await mobile.getByLabel('Trigger', { exact: true }).selectOption('mcp-event')
    await mobile.getByLabel('MCP server', { exact: true }).fill('fixture')
    await mobile.getByLabel('Event name', { exact: true }).fill('incident.created')
    await mobile.getByLabel('Event arguments (JSON)', { exact: true }).fill('{"team":"infra"}')
    await mobile.getByRole('button', { name: 'Save automation', exact: true }).click()
    await mobile
      .getByRole('alert')
      .filter({ hasText: 'MCP event triggers need one Bot for all task steps.' })
      .waitFor()
    assert.equal(await page.evaluate(() => window.saved), undefined)
    const schema = '{"type":"integer"}'
    await desktopSchema.fill(schema)
    assert.equal(await page.evaluate(() => window.desktopData.resultSchema), schema)
    await desktopSchema.clear()
    assert.equal(await page.evaluate(() => window.desktopData.resultSchema), undefined)
    await desktop.getByLabel(poolName, { exact: true }).fill('builders')
    await desktop.getByLabel('Concurrent steps', { exact: true }).fill('2')
    assert.deepEqual(await page.evaluate(() => window.desktopData.stepPool), {
      name: 'builders',
      limit: 2,
    })
    await desktop.getByLabel(poolName, { exact: true }).clear()
    assert.equal(await page.evaluate(() => window.desktopData.stepPool), undefined)
    await mobile.getByLabel(poolName, { exact: true }).fill('builders')
    await mobileSchema.fill(schema)
    await mobile.getByLabel('Trigger', { exact: true }).selectOption('once')
    await mobile.getByLabel('Run at', { exact: true }).fill('2026-02-30 09:30')
    await mobile.getByRole('button', { name: 'Save automation', exact: true }).click()
    await mobile
      .getByRole('alert')
      .filter({ hasText: 'Enter a valid date, time and time zone.' })
      .waitFor()
    assert.equal(await page.evaluate(() => window.saved), undefined)
    await mobile.getByLabel('Run at', { exact: true }).fill('2026-10-28 09:30')
    await mobile.getByRole('button', { name: 'Save automation', exact: true }).click()
    await page.waitForFunction(() => window.editorClosed)
    const saved = await page.evaluate(() => window.saved)
    assert.equal(saved.path, '/api/workspace')
    assert.equal(saved.body.id, 'reminder')
    assert.equal(saved.body.changes.nodes.before[0].data.trigger, 'manual')
    assert.equal(saved.body.changes.nodes.after[0].data.trigger, 'once')
    assert.equal(saved.body.changes.nodes.after[0].data.runAt, '2026-10-28T09:30')
    assert.equal(saved.body.changes.nodes.after[0].data.timezone, 'Europe/Amsterdam')
    assert.equal(saved.body.changes.nodes.after[1].data.resultSchema, schema)
    assert.deepEqual(saved.body.changes.nodes.after[1].data.stepPool, {
      name: 'builders',
      limit: 1,
    })
    await page.evaluate(() => {
      window.newAutomation()
      window.supportResults(false)
    })
    await mobile.getByLabel('Automation name', { exact: true }).waitFor()
    assert.equal(await mobile.getByLabel('Start from').count(), 0)
    await page.evaluate(() => window.supportResults(true))
    await mobile.getByLabel('Choose a Git project').selectOption('repo')
    await mobile.getByLabel('Start from').selectOption('overnight-investigation')
    await mobile.getByRole('button', { name: 'Save automation', exact: true }).click()
    await page.waitForFunction(() => window.saved?.body?.create)
    const created = await page.evaluate(() => window.saved.body.create)
    assert.equal(created.enabled, false)
    assert.equal(created.policy.minutes, 30)
    assert.equal(created.nodes[0].data.schedule, '0 2 * * *')
    assert.equal(created.nodes[1].data.execution, 'worktree')
    assert.equal(created.nodes[2].data.kind, 'review')
    assert.deepEqual(errors, [])
  }
  await Promise.race([checkEditors(), pageError])
  console.log(
    'Desktop and mobile editors preserve schedule settings, validate dates and gate editable result schemas by runtime capability.',
  )
} finally {
  await editorBrowser.close()
}
