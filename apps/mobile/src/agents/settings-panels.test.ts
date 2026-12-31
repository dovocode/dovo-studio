import { fileURLToPath } from 'node:url'
import { defaultTaskHarness, modelPreferenceKey, type Automation } from '@dovo/protocol'
import { build } from 'esbuild'
import { chromium, type Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { newAutomationNode, withLinearNodes } from '../jobs/linear-flow'

const mobile = fileURLToPath(new URL('../', import.meta.url))

type Reply = { value: unknown } | { error: string }
type Call = { path: string; body: Record<string, unknown> }
type Fixture = { panel: string; props?: object; snapshot?: object; replies: Record<string, Reply> }

const adapters = `
import React,{useState} from 'react';
import {Effect} from 'effect';
window.calls=[];
const css=style=>{const {flex,...rest}=Object.assign({},...[style].flat(Infinity).filter(Boolean));return {display:'flex',flexDirection:'column',gap:rest.gap}};
export const View=({children,style})=><div style={css(style)}>{children}</div>;
export const ScrollView=View,Surface=View,SettingsGroup=View;
export const Text=({children,accessibilityRole})=><div role={accessibilityRole}>{children}</div>;
export const Pressable=({children,onPress,testID})=><button aria-label={testID} onClick={onPress}>{children}</button>;
export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;
export const IconButton=Action,SettingsAction=Action;
export const Field=({label,value,onChangeText,editable=true})=><label>{label}<input aria-label={label} value={value} disabled={!editable} onChange={event=>onChangeText(event.target.value)}/></label>;
export const SettingsField=Field,SettingsSearchField=Field;
export const SettingsChoice=({label,value,items,onChange,disabled})=><label>{label}<select aria-label={label} value={value} disabled={disabled} onChange={event=>onChange(event.target.value)}>{items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>;
export const Switch=()=>null,Icon=()=>null,SettingSource=()=>null,DraftStorageNotice=()=>null,TerminalSession=()=>null,LinkedCheckoutEditor=()=>null,ModelSettings=()=>null,AcpSessionsSheet=()=>null;
export const Sheet=({title,busy,onClose,children})=><section role="dialog" aria-label={title} aria-busy={!!busy}><button onClick={onClose}>Close {title}</button>{children}</section>;
export const SettingsSheet=Sheet;
export const useTheme=()=>({colors:{},styles:{}});
export const useSettingsTheme=useTheme;
export const StyleSheet={hairlineWidth:1};
export const useWindowDimensions=()=>({width:390,height:844,scale:2,fontScale:1});
export const Linking={openURL:async()=>{}};
export const AccessibilityInfo={announceForAccessibility:()=>{}};
export const copyText=async()=>'copied';
export const Alert={alert:(title,message,buttons)=>buttons.at(-1).onPress()};
export const useNavigation=()=>({focused:true});
export const useOpenAppLink=()=>async()=>{};
export const useApplicationState=useState;
export const useSettingsDraft=()=>{};
export const SettingsSaveBar=({saveLabel,onSave,disabled})=><button disabled={disabled} onClick={onSave}>{saveLabel}</button>;
export const useMobilePreferences=()=>({mcpRegistrySource:'smithery'});
export const updateMobilePreferences=()=>{};
export const useDryRunScenarios=()=>({scenarios:[]});
export const DryRun=()=>null;
export const RoutineOptions=()=>null;
let uuid=0;export const randomUUID=()=>'id-'+(++uuid);
export const runClientEffect=effect=>Effect.runPromise(effect);
export const createDetailDrafts=()=>null,computerDraftKey=()=>'',detailDraftStorage=null;
export const useDetailDraft=(_store,_key,initial)=>{const [draft,setDraft]=useState(initial);return {draft,setField:(key,value)=>setDraft(current=>({...current,[key]:value}))}};
const request=async(path,body)=>{window.calls.push({path,body:JSON.parse(JSON.stringify(body))});const key=path+':'+(body.action??body.server);const find=()=>window.fixture.replies[key]??window.fixture.replies[path];while(!find())await new Promise(done=>setTimeout(done,20));if(find().error)throw new Error(find().error);return find().value};
let call=(...input)=>request(...input);
window.changeConnection=()=>{call=(...input)=>request(...input);window.show()};
const callEffect=(path,body)=>Effect.tryPromise({try:()=>call(path,body),catch:error=>error});
const profile={id:'mac',name:'Mac',connection:{}};
export const useRuntime=()=>({connected:true,call,callEffect,readEffect:callEffect,snapshot:window.fixture.snapshot??{},profile,activeId:'mac',overviews:[]});
export const useSelectedRuntime=(_provider,select)=>select(useRuntime());
`
const entry = `
import {createRoot} from 'react-dom/client';
import {AcpRegistry} from './agents/acp-registry';
import {TitleSettings} from './agents/title-settings';
import {AutomationEditor} from './jobs/automation-editor';
import {RestoreDefinition} from './jobs/restore-definition';
import {McpOAuthSection} from './resources/mcp-oauth';
import {HookSettings} from './resources/hook-settings';
import {CatalogPicker} from './resources/catalog-picker';
import {useModelPreferences} from './agents/use-model-preferences';
const Favorites=({agent})=><div role="status">{useModelPreferences().favoriteIds(agent).join()}</div>;
const panels={Favorites,AcpRegistry,TitleSettings,AutomationEditor,RestoreDefinition,McpOAuthSection,HookSettings,CatalogPicker};
const nothing=()=>{};
let root;
window.show=()=>{const Panel=panels[window.fixture.panel];root??=createRoot(document.getElementById('app'));root.render(<Panel onClose={nothing} onChange={nothing} onSelect={nothing} origin={nothing} {...window.fixture.props}/>)};
`
const replaced =
  /\/(?:ui|shell|screens|terminal|tasks\/detail|runtime\/(?:connection|preferences))\/|\/runtime\/state\/(?:application-state|detail-draft)|\/(?:model-settings|dry-run|routine-options|acp-sessions-sheet)$|^(?:react-native|expo-crypto|@dovo\/client-runtime)$/

let browser: Awaited<ReturnType<typeof chromium.launch>>
let bundle = ''

beforeAll(async () => {
  const built = await build({
    stdin: { contents: entry, resolveDir: mobile, loader: 'tsx' },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'settings-panel-adapters',
        setup(b) {
          b.onResolve({ filter: replaced }, ({ path, importer }) =>
            path.endsWith('/use-action') || !importer.startsWith(mobile)
              ? undefined
              : { path: 'adapters', namespace: 'fixture' },
          )
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: adapters,
            loader: 'tsx',
            resolveDir: mobile,
          }))
        },
      },
    ],
  })
  bundle = built.outputFiles[0].text
  browser = await chromium.launch({ headless: true })
}, 30000)

afterAll(async () => {
  await browser?.close()
})

async function show(fixture: Fixture, check: (page: Page) => Promise<void>) {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  try {
    await page.route('http://panels.test/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
    )
    await page.goto('http://panels.test/')
    await page.addScriptTag({ content: bundle })
    await page.evaluate((value) => {
      const target = window as unknown as { fixture: unknown; show: () => void }
      target.fixture = value
      target.show()
    }, fixture)
    await check(page)
    expect(errors).toEqual([])
  } finally {
    await page.close()
  }
}
const calls = (page: Page, path: string) =>
  page.evaluate(
    (wanted) =>
      (window as unknown as { calls: Call[] }).calls.filter((call) => call.path === wanted),
    path,
  )
const reply = (page: Page, path: string, value: Reply) =>
  page.evaluate(
    ([key, next]) => {
      ;(window as unknown as { fixture: Fixture }).fixture.replies[key as string] = next as Reply
    },
    [path, value] as const,
  )
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true })

const installation = {
  id: 'gemini',
  registryId: 'gemini',
  name: 'Gemini',
  version: '1.0.0',
  distribution: 'npx',
  installedAt: '2026-12-01T00:00:00.000Z',
}
const catalogAgent = {
  id: 'gemini',
  name: 'Gemini',
  version: '1.0.0',
  description: 'Agent',
  distribution: 'npx',
  available: true,
}
const agent = {
  ...defaultTaskHarness('acp'),
  id: 'title',
  name: 'Title generator',
  acpInstallationId: 'gemini',
}
const registry = (installations: object[]) => ({
  '/api/agents/acp/registry': { value: { version: '1', agents: [catalogAgent], installations } },
  '/api/agents/acp/list': { value: { installations } },
})

it('shows ACP load and install errors while the registry is collapsed', async () => {
  await show(
    {
      panel: 'AcpRegistry',
      props: { agent },
      replies: {
        ...registry([installation]),
        '/api/agents/acp/registry': { error: 'Registry is unreachable' },
        '/api/agents/acp/inspect': { value: { authMethods: [], canLogout: false } },
        '/api/agents/acp/install': { error: 'No space left' },
      },
    },
    async (page) => {
      await page.getByRole('alert').getByText('Registry is unreachable').waitFor()
      await button(page, 'Check installation / update').click()
      await page.getByRole('alert').getByText('No space left').waitFor()
      expect(await button(page, 'Hide registry').count()).toBe(0)
    },
  )
})

it('checks an ACP connection with the environment and executable that threads use', async () => {
  const launch = { env: { API_KEY: 'key' }, executablePath: '/opt/gemini' }
  await show(
    {
      panel: 'AcpRegistry',
      props: { agent: { ...agent, ...launch } },
      replies: {
        ...registry([installation]),
        '/api/agents/acp/inspect': { value: { authMethods: [], canLogout: false } },
      },
    },
    async (page) => {
      await button(page, 'Check connection').click()
      await expect
        .poll(async () => (await calls(page, '/api/agents/models')).map((call) => call.body))
        .toEqual([
          expect.objectContaining({ ...launch, provider: 'acp', acpInstallationId: 'gemini' }),
        ])
    },
  )
})

it('lists the favorites of an ACP installation only for that installation', async () => {
  const favorite = { favorite: true, disabled: false }
  const snapshot = {
    acpInstallations: [installation],
    defaults: {
      modelPreferences: {
        [modelPreferenceKey('acp', 'installed-model', 'gemini')]: favorite,
        [modelPreferenceKey('acp', 'vendor:custom-model')]: favorite,
      },
    },
  }
  for (const [props, expected] of [
    [{ agent }, 'installed-model'],
    [{ agent: { ...agent, acpInstallationId: undefined } }, 'vendor:custom-model'],
  ] as const)
    await show({ panel: 'Favorites', props, snapshot, replies: {} }, async (page) => {
      const favorites = page.getByRole('status')
      await favorites.waitFor()
      expect(await favorites.textContent()).toBe(expected)
    })
})

it('clears a failed ACP sign-in check after a later check succeeds', async () => {
  const waiting = {
    authMethods: [],
    canLogout: false,
    authentication: { status: 'waiting', urls: [], output: '' },
  }
  await show(
    {
      panel: 'AcpRegistry',
      props: { agent },
      replies: { ...registry([installation]), '/api/agents/acp/inspect': { value: waiting } },
    },
    async (page) => {
      await page.getByText('Waiting for sign-in…').waitFor()
      await reply(page, '/api/agents/acp/inspect', { error: 'Connection lost' })
      const error = page.getByText('Connection lost', { exact: true })
      await error.waitFor()
      await reply(page, '/api/agents/acp/inspect', { value: waiting })
      await expect.poll(() => error.count(), { timeout: 4000 }).toBe(0)
    },
  )
})

it('restores the key of the chosen title API after the key was turned off', async () => {
  await show(
    {
      panel: 'TitleSettings',
      snapshot: { textGeneratorsSupported: true, workspace: { agents: [], repositories: [] } },
      replies: {
        '/api/agents/title-settings/read': { value: { agentId: '', model: '', reasoning: '' } },
      },
    },
    async (page) => {
      await field(page, 'Generate text with').selectOption('anthropic')
      await field(page, 'API key').selectOption('none')
      await field(page, 'API key').selectOption('reference')
      await button(page, 'Save title settings').click()
      const [save] = await calls(page, '/api/agents/title-settings/save')
      expect(save.body.after).toMatchObject({
        generator: { apiKey: { provider: 'environment', reference: 'ANTHROPIC_API_KEY' } },
      })
    },
  )
})

const defaults = { repositoryId: 'project', agentId: '', timezone: 'UTC' }
const step = (id: string, label: string) => {
  const node = newAutomationNode(id, 'task', defaults)
  return { ...node, data: { ...node.data, label, objective: `Do ${label}` } }
}
const flow: Automation = withLinearNodes(
  { id: 'flow', name: 'Review', enabled: false, nodes: [], edges: [] },
  [newAutomationNode('trigger', 'trigger', defaults), step('one', 'Build'), step('two', 'Test')],
)
const workspace = {
  agents: [],
  tasks: [],
  automations: [flow],
  repositories: [{ id: 'project', name: 'App', path: '/app', branch: 'main' }],
}

it('shows the instructions of the first step in a new automation', async () => {
  await show({ panel: 'AutomationEditor', snapshot: { workspace }, replies: {} }, async (page) => {
    await field(page, 'Instructions').fill('Review the repository')
    expect(await field(page, 'Instructions').inputValue()).toBe('Review the repository')
  })
})

it('offers step results from the edited automation instead of the saved one', async () => {
  await show(
    {
      panel: 'AutomationEditor',
      props: { flow },
      snapshot: { workspace, automationStepInputsSupported: true },
      replies: {},
    },
    async (page) => {
      await field(page, 'Step name').fill('Compile')
      await button(page, 'Edit step 2').click()
      await field(page, 'Use result from Compile').selectOption('yes')
      expect(await field(page, 'Use result from Build').count()).toBe(0)
    },
  )
})

it('shows why a run definition could not be restored', async () => {
  await show(
    {
      panel: 'RestoreDefinition',
      props: { runId: 'run', automationId: 'flow' },
      snapshot: { workspace, automationRestoreSupported: true },
      replies: { '/api/jobs/definition': { error: 'The run has no saved definition' } },
    },
    async (page) => {
      await button(page, 'Restore definition from this run').click()
      const alert = page.getByRole('alert')
      await alert.waitFor()
      expect(await alert.textContent()).toBe('The run has no saved definition')
    },
  )
})

it('offers Retry instead of Connect when the MCP sign-in status cannot be read', async () => {
  const server = { name: 'docs', transport: 'http', url: 'https://mcp.test', oauth: {} }
  const status = '/api/agents/mcp/oauth:status'
  await show(
    {
      panel: 'McpOAuthSection',
      props: { server, disabled: false },
      snapshot: { mcpOAuthSupported: true },
      replies: { [status]: { error: 'Request timed out' } },
    },
    async (page) => {
      await page.getByText('Request timed out').waitFor()
      expect(await button(page, 'Connect').count()).toBe(0)
      await reply(page, status, { value: { statuses: [{ ...server, state: 'connected' }] } })
      await button(page, 'Retry').click()
      await button(page, 'Reconnect').waitFor()
      expect(await page.getByText('Request timed out').count()).toBe(0)
    },
  )
})

it('does not show the dry run of one hook in the editor of another', async () => {
  const hook = (name: string) => ({
    name,
    enabled: true,
    event: 'after-turn',
    command: 'pnpm test',
    timeoutSeconds: 120,
  })
  await show(
    {
      panel: 'HookSettings',
      props: { hooks: [hook('lint'), hook('types')], inherited: [], disabled: false },
      replies: {
        '/api/agents/hooks/test': { value: { ok: true, sampleTarget: 'Edit', output: 'clean' } },
      },
    },
    async (page) => {
      await button(page, 'Edit hook lint').click()
      await button(page, 'Dry run').click()
      const result = page.getByText('Passed (Edit): clean')
      await result.waitFor()
      await button(page, 'Close Edit hook · lint').click()
      await button(page, 'Edit hook types').click()
      await page.getByRole('dialog', { name: 'Edit hook · types' }).waitFor()
      expect(await result.count()).toBe(0)
    },
  )
})

it('unlocks the catalog when the connection changes while the details of a server load', async () => {
  const entry = {
    name: 'docs',
    description: 'Docs server',
    url: 'https://registry.test/docs',
    provider: 'smithery',
    providerId: 'docs',
    variants: [],
  }
  const catalog = '/api/agents/catalogs/mcp'
  const result = { value: { entries: [entry], source: 'smithery' } }
  await show(
    {
      panel: 'CatalogPicker',
      props: { kind: 'mcp', scope: 'Project' },
      replies: { [`${catalog}:undefined`]: result },
    },
    async (page) => {
      await button(page, 'View docs').click()
      await page.getByText('Loading configuration…').waitFor()
      expect(await button(page, 'Search results').isDisabled()).toBe(true)
      await page.evaluate(() =>
        (window as unknown as { changeConnection: () => void }).changeConnection(),
      )
      await expect.poll(async () => (await calls(page, catalog)).length).toBe(3)
      await reply(page, `${catalog}:docs`, result)
      await page.getByText('Loading configuration…').waitFor({ state: 'detached' })
      expect(await button(page, 'Search results').isEnabled()).toBe(true)
    },
  )
})
