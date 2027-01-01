import { fileURLToPath } from 'node:url'
import { readFile, readdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import {
  colorVisionColors,
  compiledThemes,
  highContrastStatusColors,
  semanticColors,
} from '../packages/design/dist/index.js'
import { chromium } from './browser/harness.mjs'
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const core = `export * from '${root}/packages/studio-core/src/shortcuts.ts';import {createContext,useContext} from 'react';
export {ConfirmationContext,useConfirmation} from '${root}/packages/studio-core/src/confirmation.tsx';
export * from '${root}/packages/studio-core/src/preferences.ts';
export {formatUsageHistoryCsv,formatUsageHistoryJson} from '${root}/packages/studio-core/src/usage-export-format.ts';
export {importCodeTheme,maxCodeThemeBytes} from '${root}/packages/studio-core/src/code-themes.ts';
export {browserModelCatalogCache} from '${root}/packages/studio-core/src/workspace/model-catalog-cache.ts';
export {SettingsTargetProvider,useSettingsTarget,useOptionalSettingsTarget,useSettingsDraft,useConfirmSettingsNavigation} from '${root}/packages/studio-core/src/settings-target.tsx';
export * from '@dovo/protocol';
export * from '${root}/packages/studio-core/src/themes.ts';
export * from '${root}/packages/studio-core/src/skins.ts';
export * from '${root}/packages/studio-core/src/accessibility.ts';
export * from '${root}/packages/studio-core/src/fonts.ts';
export {useRemoteBrowserProfiles} from '${root}/packages/studio-core/src/browser-profiles.ts';
export {providers} from '${root}/packages/studio-core/src/providers.ts';
export const defineStudioExtension=(manifest,views)=>({manifest,views});
export const formatDateTime=value=>new Date(value).toLocaleString();
export const useRuntimeSources=()=>window.sources;
export const taskSortOptions=[{id:'priority',name:'Priority'},{id:'activity',name:'Last activity'}];
export const useStudioHost=()=>({appInfo:{version:'0.0.7',channel:window.headerScreenshots?'nightly':'stable'},browser:()=>{},updates:window.updates,taskLauncher:{configure:async shortcut=>({})},navigate:target=>window.changeView(target.viewId)});
const Scope=createContext(null);export const useWorkspace=()=>useContext(Scope)||window.runtime;export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));
export const WorkspaceScope=({profile,children})=>{const source=window.sources.find(source=>source.profile.id===profile.id);return <Scope.Provider value={{...window.runtime,...source,snapshot:source.snapshot,workspace:source.snapshot.workspace}}>{children}</Scope.Provider>};`
const ui = `
export * as DropdownMenu from '${root}/packages/studio-ui/src/components/ui/dropdown-menu.tsx';
export * as Popover from '${root}/packages/studio-ui/src/components/ui/popover';
export {MenuContent,MenuItem,MenuSeparator} from '${root}/packages/studio-ui/src/components/ui/menu.tsx';
export {EmptyState} from '${root}/packages/studio-ui/src/components/empty-state.tsx';
export {IconButton} from '${root}/packages/studio-ui/src/components/icon-button.tsx';
export {cn} from '${root}/packages/studio-ui/src/lib/utils.ts';
export * from '${root}/packages/studio-ui/src/sidebar-header.tsx';
export * from '${root}/packages/studio-ui/src/components/ui/dialog.tsx';
export * from '${root}/packages/studio-ui/src/components/ui/tooltip.tsx';
export {Badge} from '${root}/packages/studio-ui/src/components/ui/badge.tsx';
export {Button} from '${root}/packages/studio-ui/src/components/ui/button.tsx';
export {Checkbox} from '${root}/packages/studio-ui/src/components/ui/checkbox.tsx';
export * from '${root}/packages/studio-ui/src/components/ui/select.tsx';
export {Input} from '${root}/packages/studio-ui/src/components/ui/input.tsx';
export {Textarea} from '${root}/packages/studio-ui/src/components/ui/textarea.tsx';
export {FormField} from '${root}/packages/studio-ui/src/components/form-field.tsx';
export {SecretReferenceCheck} from '${root}/packages/studio-ui/src/secret-reference-check.tsx';
export {AgentAvatar,agentIconChoices} from '${root}/packages/studio-ui/src/agent-avatar.tsx';
export {ChoicePicker} from '${root}/packages/studio-ui/src/choice-picker.tsx';
export {Disclosure} from '${root}/packages/studio-ui/src/disclosure.tsx';
export {SettingSource} from '${root}/packages/studio-ui/src/setting-source.tsx';
export {ModelSettings} from '${root}/packages/studio-ui/src/model-settings.tsx';
export {PermissionPolicyFields,permissionPolicyUIIssue} from '${root}/packages/studio-ui/src/permission-policy-fields.tsx';
export {HostSettingsPage} from '${root}/packages/studio-ui/src/host-settings-page.tsx';
export {SettingsScopePage} from '${root}/packages/studio-ui/src/settings-scope-page.tsx';
export {TaskDefaultSettings} from '${root}/packages/studio-ui/src/task-default-settings.tsx';
export {TaskBehaviorSettings} from '${root}/packages/studio-ui/src/task-behavior-settings.tsx';
export {useSidebarKeyboard} from '${root}/packages/studio-ui/src/use-sidebar-keyboard.ts';
export * from '${root}/packages/studio-ui/src/settings-layout.tsx';
export const Kbd=({children,...props})=><kbd {...props}>{children}</kbd>;
export const MessageResponse=({children})=><div>{children}</div>;`
const mocks = {
  '@dovo/studio-core':
    core +
    `export {useSecretReferenceCheck} from '${root}/packages/studio-core/src/use-secret-reference-check.ts';export {useTurnAnnouncements} from '${root}/packages/studio-core/src/use-turn-announcements.ts';`,
  './workspace/context': `export const useWorkspace=()=>window.runtime;`,
  './workspace/provider': `export const useWorkspace=()=>window.runtime;`,
  './workspace/runtime-sources': `export const useRuntimeSources=()=>window.sources;`,
  './runtime/application-state': `export {useState as useApplicationState} from 'react';`,
  '@dovo/studio-core/state': `export {useState as useApplicationState} from 'react';`,
  '@dovo/studio-ui': ui,
  './harness-updates': `export const HarnessUpdates=()=>null;`,
  './acp-registry': `export const AcpRegistry=()=>null;export const AcpRegistrySettings=()=>null;`,
  './provider-check': `export const ProviderCheck=()=>null;`,
  'pull-request-preferences': `export const PullRequestPreferences=()=>null;`,
}
const built = await build({
  stdin: {
    contents: `import {StudioConfirmationProvider} from '${root}/packages/studio-ui/src/confirmation-provider.tsx';import {useState} from 'react';import {createRoot} from 'react-dom/client';
import {builtInAgentPresets,defaultTaskHarness} from '@dovo/protocol';
import {SettingsTargetProvider,useConfirmSettingsNavigation,useDiffOptions,updateAppPreferences,readAppPreferences} from '@dovo/studio-core';
window.updateAppPreferences=updateAppPreferences;window.readPreferences=readAppPreferences;
import {AppInterfaceLanguage} from '${root}/packages/studio-shell/src/interface-language';
import {SettingsNav} from '${root}/packages/studio-shell/src/settings-nav.tsx';
import {SidebarHeaderLayout,HeaderFallback} from '${root}/packages/studio-ui/src/sidebar-header.tsx';
import {TitleBar} from '${root}/packages/studio-shell/src/title-bar.tsx';
import {TooltipProvider} from '@dovo/studio-ui';
import General from '${root}/packages/studio-shell/src/app-settings/general.tsx';
import TaskList from '${root}/packages/studio-shell/src/app-settings/task-list.tsx';
import {appSettingsExtension} from '${root}/packages/studio-shell/src/app-extension.ts';
import {agentsExtension} from '${root}/packages/extension-agents/src/index.ts';
import {runtimeExtension} from '${root}/packages/extension-runtime/src/index.ts';
import {scmExtension} from '${root}/packages/extension-scm/src/index.ts';
import {tasksExtension} from '${root}/packages/extension-tasks/src/index.ts';
import Conversation from '${root}/packages/studio-shell/src/app-settings/conversation.tsx';
import About from '${root}/packages/studio-shell/src/app-settings/about.tsx';
import Appearance from '${root}/packages/studio-shell/src/app-settings/appearance.tsx';
import {useAppearance} from '${root}/packages/studio-shell/src/appearance.ts';
import Notifications from '${root}/packages/studio-shell/src/app-settings/notifications.tsx';
import Shortcuts from '${root}/packages/studio-shell/src/app-settings/shortcuts.tsx';
import Browser from '${root}/packages/studio-shell/src/app-settings/browser.tsx';
import PullRequests from '${root}/packages/extension-runtime/src/pull-request-settings-view.tsx';
import Diffs from '${root}/packages/studio-shell/src/app-settings/diffs.tsx';
import Usage from '${root}/packages/studio-shell/src/app-settings/usage.tsx';
import Agents from '${root}/packages/extension-agents/src/view.tsx';
import TaskDefaults from '${root}/packages/extension-runtime/src/task-defaults-view.tsx';
import TaskBehavior from '${root}/packages/extension-runtime/src/task-behavior-view.tsx';
window.repo={id:'project',name:'Dovo',gitIdentity:'github.com/team/dovo',path:'/repo',branch:'main'};
const global={taskDefaults:{setupCommand:'pnpm install'},resources:{skills:[],mcpServers:[]},taskBehavior:{quotaResume:true}};
window.sources=[{profile:{id:'computer',name:'MacBook Pro',connection:{address:'http://computer.local',token:'test-token'}},name:'MacBook Pro',scope:'computer',connected:true,snapshot:{scopedAgentsSupported:true,taskBehaviorSupported:true,threadBehaviorSupported:true,defaults:{scopedSettings:{environment:{},shared:[{key:'global',updatedAt:1,changeId:'global',value:global}]}},workspace:{agents:[],tasks:[],planLimits:[],repositories:[window.repo]}}}];
window.documents={global};window.writes=[];
window.request=async(path,input)=>{
 if(path==='/api/previews/browser/profiles/read')return {profiles:[{id:'default',name:'Default'}]};
 if(path==='/api/previews/browser/profiles/save'){window.browserWrites=input.profiles;return {profiles:input.profiles}};
 if(path==='/api/usage/history/read')return {sourceId:'computer',records:[],notices:[]};
 if(path==='/api/usage/limits/read')return {accounts:[]};
 if(path==='/api/runtime/preferences/read'){if(window.policyRead==='hold')return new Promise(resolve=>window.resolvePolicyRead=resolve);if(window.policyRead==='fail')throw Error('Could not read computer policies');return {autoContinueAfterRestart:false,settleOnPullClose:false}};
 if(path==='/api/agents/models')return {models:[{id:'gpt-6.1-sol',name:'GPT-6.1',reasoning:['low','medium','high'].map(id=>({id,name:id}))},{id:'claude-sonnet-4-6',name:'Claude Sonnet 4.6',reasoning:['low','medium','high'].map(id=>({id,name:id}))}],reasoning:['low','medium','high'].map(id=>({id,name:id}))};
 const key=input.scope;
 const inherited={...(key==='global'?{}:window.documents.global),agents:builtInAgentPresets()};
 if(path.endsWith('/read'))return {value:window.documents[key]||{},inherited,projectKey:'project:github.com/team/dovo'};
 if(path.endsWith('/save')){window.documents[key]=input.after;window.writes.push(input);return {value:input.after,inherited}};
 throw Error(path);
};
window.runtime={...window.sources[0],runtimes:window.sources,request:window.request,activeRuntimeId:'computer',refreshRuntimes:async()=>{},refreshRuntime:async()=>{},readRuntime:(profile,path,input)=>window.request(path,input),runtimeReadCache:()=>({read:async()=>null,write:async()=>{}})};
window.updateState={status:'idle',channel:'stable'};window.updateCalls=[];window.updateListeners=new Set();window.publishUpdate=value=>{window.updateState=value;for(const fn of window.updateListeners)fn(value)};
window.updates={state:async()=>window.updateState,subscribe:fn=>{window.updateListeners.add(fn);return()=>window.updateListeners.delete(fn)},check:async()=>window.updateCalls.push('check'),install:async()=>window.updateCalls.push('install'),setChannel:async channel=>{window.updateCalls.push(channel);window.publishUpdate({...window.updateState,channel})}};
const localPages={appearance:Appearance,notifications:Notifications,shortcuts:Shortcuts,'browser-settings':Browser,'pull-request-monitoring-settings':PullRequests,diffs:Diffs,usage:Usage,'task-list-settings':TaskList};
const views=[appSettingsExtension,agentsExtension,runtimeExtension,scmExtension,tasksExtension].flatMap(extension=>extension.views).filter(view=>view.navigationGroup==='settings');
function Content(){useAppearance();window.diffOptions=useDiffOptions();const [view,setView]=useState('general');const Local=localPages[view];const confirm=useConfirmSettingsNavigation();window.changeView=async id=>{if(id===view)return true;if(!(await confirm()))return false;setView(id);return true};return <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground md:flex-row"><SettingsNav views={views} activeId={view} onSelect={window.changeView}/><main data-settings-content className="flex min-h-0 min-w-0 flex-1 flex-col">{view==='task-behavior'?<TaskBehavior/>:Local?<Local/>:view==='general'?<General/>:view==='conversation-settings'?<Conversation/>:view==='updates-settings'?<About/>:view==='agents'?<Agents/>:<TaskDefaults/>}</main></div>}
function App(){const [collapsed,setCollapsed]=useState(false);return <StudioConfirmationProvider><SettingsTargetProvider><TooltipProvider><SidebarHeaderLayout collapsed={collapsed} onCollapsedChange={setCollapsed} brand={<TitleBar sidebar platform={window.headerScreenshots ? 'darwin' : undefined} online={1} devices={1} onDevices={()=>{}} onSearch={()=>{}}/>}><div className="studio" data-platform={window.headerScreenshots ? 'darwin' : undefined}><HeaderFallback><TitleBar platform={window.headerScreenshots ? 'darwin' : undefined} section="Settings" online={1} devices={1} onDevices={()=>{}} onSearch={()=>{}}/></HeaderFallback><Content/></div></SidebarHeaderLayout></TooltipProvider></SettingsTargetProvider></StudioConfirmationProvider>}createRoot(document.getElementById('app')).render(<AppInterfaceLanguage><App/></AppInterfaceLanguage>);`,
    loader: 'tsx',
    resolveDir: root,
  },
  bundle: true,
  write: false,
  jsx: 'automatic',
  format: 'iife',
  platform: 'browser',
  alias: {
    react: root + '/packages/studio-ui/node_modules/react',
    '@dovo/protocol': root + '/packages/protocol/src/index.ts',
  },
  nodePaths: [root + '/packages/studio-ui/node_modules', root + '/node_modules'],
  plugins: [
    {
      name: 'mocks',
      setup(b) {
        // Read shipped navigation metadata without bundling every extension page into this fixture.
        b.onResolve({ filter: /.*/ }, ({ path, kind, importer }) => {
          if (
            kind === 'dynamic-import' &&
            /\/(studio-shell\/src\/app-extension|extension-(agents|runtime|scm|tasks)\/src\/index|extension-runtime\/src\/settings-views)\.ts$/.test(
              importer,
            )
          )
            return { path, external: true }
        })
        b.onResolve({ filter: /\?raw$/ }, ({ path, resolveDir }) => ({
          path: new URL(path.replace(/\?raw$/, ''), 'file://' + resolveDir + '/').pathname,
          namespace: 'raw',
        }))
        b.onLoad({ filter: /.*/, namespace: 'raw' }, async ({ path }) => ({
          contents: await readFile(path, 'utf8'),
          loader: 'text',
        }))
        b.onResolve({ filter: /^\.\/runtime-preferences$/ }, ({ importer }) =>
          importer.endsWith('/pull-request-settings-view.tsx')
            ? { path: 'pull-request-preferences', namespace: 'mock' }
            : undefined,
        )
        b.onResolve({ filter: /.*/ }, ({ path }) =>
          mocks[path] ? { path, namespace: 'mock' } : undefined,
        )
        b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: root + '/packages/studio-ui',
        }))
      },
    },
  ],
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('http://settings.local/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await page.goto('http://settings.local/')
  const assetDir = root + '/apps/web/dist/client/assets'
  const cssFiles = (await readdir(assetDir)).filter((file) => file.endsWith('.css'))
  for (const file of cssFiles)
    await page.addStyleTag({ content: await readFile(assetDir + '/' + file, 'utf8') })
  if (process.env.DOVO_BROWSER_STYLE_PATH)
    await page.addStyleTag({ content: await readFile(process.env.DOVO_BROWSER_STYLE_PATH, 'utf8') })
  await page.evaluate((value) => {
    window.headerScreenshots = value
  }, !!process.env.DOVO_HEADER_SCREENSHOTS)
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.getByRole('heading', { name: 'General', exact: true }).waitFor()
  const hideSidebar = page.getByRole('button', { name: 'Hide sidebar', exact: true })
  await hideSidebar.waitFor()
  const overlay = await hideSidebar.evaluate((button) => {
    const row = button.closest('.studio-sidebar-brand-row').getBoundingClientRect()
    const bounds = button.getBoundingClientRect()
    return {
      position: getComputedStyle(button).position,
      inset: row.right - bounds.right,
      width: bounds.width,
      top: bounds.top - row.top,
    }
  })
  assert.deepEqual(overlay, { position: 'absolute', inset: 10, width: 32, top: 10 })
  await hideSidebar.focus()
  await page.keyboard.press('Enter')
  const showSidebar = page.getByRole('button', { name: 'Show sidebar', exact: true })
  await showSidebar.waitFor()
  assert.equal(await showSidebar.getAttribute('aria-expanded'), 'false')
  assert.equal(await showSidebar.evaluate((button) => button === document.activeElement), true)
  await page.keyboard.press('Enter')
  await hideSidebar.waitFor()
  assert.equal(await hideSidebar.getAttribute('aria-expanded'), 'true')
  assert.equal(await hideSidebar.evaluate((button) => button === document.activeElement), true)
  await page.setViewportSize({ width: 390, height: 900 })
  await hideSidebar.waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1280, height: 900 })
  await hideSidebar.waitFor()
  assert.equal(
    await page.getByLabel('Settings inheritance').count(),
    0,
    'Device preferences have no inherited scope',
  )
  const screenshot = async (name) => {
    if (process.env.DOVO_SETTINGS_SCREENSHOTS) {
      await page.screenshot({ path: process.env.DOVO_SETTINGS_SCREENSHOTS + '/' + name + '.png' })
      await page.screenshot({
        path: process.env.DOVO_SETTINGS_SCREENSHOTS + '/' + name + '.jpg',
        type: 'jpeg',
        quality: 80,
      })
    }
  }
  const screenshotThemes = async (name) => {
    if (!process.env.DOVO_SETTINGS_SCREENSHOTS) return
    for (const mode of ['light', 'dark']) {
      await page.evaluate(async (mode) => {
        document.documentElement.dataset.theme = mode
        document.body.offsetHeight
        await Promise.allSettled(document.getAnimations().map((animation) => animation.finished))
      }, mode)
      await screenshot(`${name}-${mode}`)
    }
  }
  const assertIntroCue = async (cue) => {
    const bounds = await cue.evaluate((element) => {
      const column = element.closest('.studio-settings-content')
      const intro = column?.querySelector('.studio-settings-intro')
      const description = intro?.querySelector('p')
      if (!column || !intro || !description) return null
      const content = column.getBoundingClientRect()
      const copy = description.getBoundingClientRect()
      const target = (
        element.closest('.studio-settings-storage-line') ?? element
      ).getBoundingClientRect()
      return {
        inIntro: !!element.closest('.studio-settings-intro'),
        left: target.left - content.left,
        right: target.right - content.right,
        sameRow: Math.abs(target.top - copy.top) <= 12 && target.left >= copy.right - 1,
        wrappedBelow:
          Math.abs(target.left - content.left) <= 1 &&
          target.top - copy.bottom >= 0 &&
          target.top - copy.bottom <= 24,
      }
    })
    assert.ok(bounds?.inIntro, 'Scope and storage cues belong to the page intro')
    assert.ok(bounds.left >= -1 && bounds.right <= 1, 'Cue fits the page content column')
    assert.ok(
      bounds.sameRow || bounds.wrappedBelow,
      `Cue sits beside or directly below the page description: ${JSON.stringify(bounds)}`,
    )
  }
  const assertTargetToolbar = async () => {
    const target = page.getByLabel('Settings target', { exact: true })
    const bounds = await target.evaluate((element) => {
      const toolbar = element.closest('.studio-settings-toolbar')
      const column = element.closest('.studio-settings-content')
      if (!toolbar || !column) return null
      const content = column.getBoundingClientRect()
      const target = element.getBoundingClientRect()
      return {
        left: target.left - content.left,
        right: target.right - content.right,
        outsideIntro: !element.closest('.studio-settings-intro'),
        sticky: getComputedStyle(toolbar).position,
        scrollport: !!toolbar.closest('.studio-settings-scroll'),
      }
    })
    assert.ok(bounds, 'Target belongs to a dedicated Settings toolbar')
    assert.ok(Math.abs(bounds.left) <= 1 && bounds.right <= 1, 'Target fits the content gutter')
    assert.ok(bounds.outsideIntro && bounds.scrollport, 'Toolbar is inside the Settings scrollport')
    assert.equal(bounds.sticky, 'sticky')
  }
  await assertIntroCue(page.getByText('This device · saved automatically', { exact: true }))
  const headingScale = await page
    .getByRole('heading', { name: 'General', level: 1 })
    .evaluate((node) => {
      const style = getComputedStyle(node)
      return { size: style.fontSize, lineHeight: style.lineHeight, weight: style.fontWeight }
    })
  assert.deepEqual(headingScale, { size: '14px', lineHeight: '20px', weight: '600' })
  const contentColumn = page.locator('.studio-settings-content')
  for (const width of [720, 719]) {
    await contentColumn.evaluate((node, width) => {
      node.style.maxWidth = `${width}px`
    }, width)
    const row = await page
      .locator('.studio-setting-row')
      .first()
      .evaluate((node) => {
        const copy = node.querySelector('.studio-setting-copy').getBoundingClientRect()
        const control = node.querySelector('.studio-setting-control').getBoundingClientRect()
        const row = node.getBoundingClientRect()
        const style = getComputedStyle(node)
        return {
          columnWidth: node.closest('.studio-settings-content').getBoundingClientRect().width,
          rowWidth: row.width,
          insetLeft: parseFloat(style.paddingLeft),
          insetRight: parseFloat(style.paddingRight),
          controlWidth: control.width,
          copyRight: copy.right,
          copyBottom: copy.bottom,
          controlLeft: control.left,
          controlTop: control.top,
        }
      })
    assert.ok(Math.abs(row.columnWidth - width) <= 1, 'Probe measures the query container width')
    assert.ok(row.rowWidth <= width, 'The settings card stays inside its content column')
    assert.equal(row.insetLeft, 16, 'Labels keep the settings card inset')
    assert.equal(row.insetRight, 16, 'Controls keep the settings card inset')
    if (width === 720) {
      assert.equal(row.controlWidth, 240, 'Wide Settings rows use a fixed 240px control column')
      assert.ok(row.controlLeft >= row.copyRight, 'Wide controls sit beside their labels')
    } else {
      assert.equal(
        row.controlWidth,
        row.rowWidth - row.insetLeft - row.insetRight,
        'Controls fill the inset content area below 720px',
      )
      assert.ok(row.controlTop >= row.copyBottom, 'Narrow content stacks despite a wide viewport')
    }
  }
  await contentColumn.evaluate((node) => node.style.removeProperty('max-width'))
  if (process.env.DOVO_HEADER_SCREENSHOTS) {
    const brand = await page.locator('.studio-titlebar').boundingBox()
    const heading = await page.locator('.studio-page-header').first().boundingBox()
    assert.equal(brand.y, heading.y, 'Settings and sidebar branding share one row')
  }
  if (process.env.DOVO_HEADER_SCREENSHOTS)
    await page.screenshot({ path: '/tmp/dovo-shared-header-settings-desktop.png' })
  assert.equal(
    await page.locator('.studio-titlebar-brand img, .studio-titlebar-brand svg').count(),
    0,
  )
  // The brand, title and search stay in place while only the settings links scroll.
  await page.setViewportSize({ width: 1280, height: 420 })
  const navigation = page.getByRole('region', { name: 'Settings navigation', exact: true })
  const settingsSidebar = page.getByRole('navigation', { name: 'Settings sections', exact: true })
  const brandBefore = await page.locator('.studio-titlebar').boundingBox()
  const storageBefore = await page
    .getByText('This device · saved automatically', { exact: true })
    .boundingBox()
  assert.ok(
    storageBefore.y + storageBefore.height <= 420,
    'Storage explanation fits a short window',
  )
  const searchBefore = await page
    .getByRole('textbox', { name: 'Search settings', exact: true })
    .boundingBox()
  assert.equal(
    await settingsSidebar.getByRole('heading', { name: 'Settings', exact: true }).count(),
    0,
    'Expanded sidebar brand omits duplicate Settings heading',
  )
  const headerBefore = await page.locator('.studio-page-header').first().boundingBox()
  const moreSections = settingsSidebar.getByRole('button', {
    name: 'More sections',
    exact: true,
  })
  await moreSections.waitFor()
  await moreSections.click()
  assert.ok(await navigation.evaluate((element) => element.scrollTop > 0))
  assert.equal(
    await navigation.evaluate((element) => element === document.activeElement),
    true,
    'The continuation action leaves keyboard focus in the navigation',
  )
  await navigation.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await moreSections.waitFor({ state: 'detached' })
  assert.ok(
    await navigation.evaluate((element) => element.scrollTop > 0),
    'Settings links actually scroll',
  )
  assert.deepEqual(
    await page.locator('.studio-titlebar').boundingBox(),
    brandBefore,
    'Sidebar brand stays fixed',
  )
  assert.deepEqual(
    await page.getByRole('textbox', { name: 'Search settings', exact: true }).boundingBox(),
    searchBefore,
    'Settings search stays fixed',
  )
  assert.deepEqual(
    await page.locator('.studio-page-header').first().boundingBox(),
    headerBefore,
    'Settings page header stays fixed',
  )
  assert.deepEqual(
    await page.getByText('This device · saved automatically', { exact: true }).boundingBox(),
    storageBefore,
    'Storage explanation stays visible while settings links scroll',
  )
  await page.getByRole('textbox', { name: 'Search settings', exact: true }).fill('General')
  await settingsSidebar.getByRole('button', { name: 'General', exact: true }).waitFor()
  await moreSections.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Clear settings search', exact: true }).click()
  await navigation.evaluate((element) => {
    element.scrollTop = 0
  })
  await page.setViewportSize({ width: 1280, height: 900 })
  // Scope indicators stay available on unselected navigation entries and never navigate.
  const defaultScope = settingsSidebar.getByRole('button', {
    name: 'Settings scope for Thread defaults',
    exact: true,
  })
  await defaultScope.scrollIntoViewIfNeeded()
  assert.equal(await defaultScope.innerText(), '')
  await defaultScope.click()
  await page
    .getByRole('dialog')
    .getByText('Thread defaults · Computer & project', { exact: true })
    .waitFor()
  await page.getByRole('heading', { name: 'General', exact: true, level: 1 }).waitFor()
  await page
    .getByRole('dialog')
    .getByText('All projects · All computers', { exact: true })
    .waitFor()
  await page.keyboard.press('Escape')
  const deviceScope = settingsSidebar.getByRole('button', {
    name: 'Settings scope for General',
    exact: true,
  })
  await deviceScope.click()
  await page.getByRole('dialog').getByText('General · This device', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await screenshot('general-dark')
  await page.evaluate(async () => {
    document.documentElement.dataset.theme = 'light'
    document.body.offsetHeight
    await Promise.allSettled(document.getAnimations().map((animation) => animation.finished))
  })
  await screenshot('general-light')
  await page.evaluate(async () => {
    document.documentElement.dataset.theme = 'dark'
    document.body.offsetHeight
    await Promise.allSettled(document.getAnimations().map((animation) => animation.finished))
  })
  const choose = async (label, option) => {
    const select = page.getByRole('combobox', { name: label, exact: true })
    const picker = page.getByRole('button', { name: label, exact: true })
    await select.or(picker).waitFor({ state: 'visible' })
    if (await select.count()) {
      await select.click()
      await page.getByRole('option', { name: option, exact: true }).click()
    } else {
      await picker.click()
      await page.getByRole('dialog').getByRole('option', { name: option, exact: true }).click()
    }
  }
  const search = page.getByRole('textbox', {
    name: /^(Search settings|Instellingen doorzoeken)$/,
  })
  const agentsCategory = settingsSidebar.getByRole('heading', {
    name: 'Agents & tools',
    exact: true,
  })
  await agentsCategory.waitFor()
  assert.equal(
    await settingsSidebar.getByRole('button', { name: 'Agents & tools', exact: true }).count(),
    0,
    'Settings groups stay expanded without toggle state',
  )
  await settingsSidebar.getByRole('button', { name: 'Agents', exact: true }).waitFor()
  await search.fill('memory')
  await settingsSidebar.getByRole('button', { name: 'Memory', exact: true }).waitFor()
  await search.press('Escape')
  await settingsSidebar.getByRole('button', { name: 'Agents', exact: true }).waitFor()
  await page.evaluate(() => window.changeView('agents'))
  await settingsSidebar.getByRole('button', { name: 'Agents', exact: true }).waitFor()
  await page.evaluate(() => window.changeView('general'))
  for (const [category, titles] of [
    ['App', ['General', 'Appearance', 'Notifications', 'Browser']],
    ['Conversation & input', ['Conversation', 'Speech & dictation', 'Keyboard shortcuts']],
    [
      'Threads',
      [
        'Thread defaults',
        'Running threads',
        'Thread lifecycle',
        'Thread list & projects',
        'Artifacts',
        'Archived threads',
      ],
    ],
    ['Agents & tools', ['Agents', 'Studio Tools', 'Memory']],
    [
      'Git & reviews',
      ['Source control', 'Pull requests & pipelines', 'Review & diffs', 'Worktrees'],
    ],
    ['Computers', ['Devices & runtime', 'CLI commands & shell', 'Device previews']],
    ['Updates & diagnostics', ['Updates & about', 'Activity & message history']],
  ]) {
    const group = settingsSidebar
      .getByRole('heading', { name: category, exact: true })
      .locator('..')
    for (const title of titles) {
      assert.equal(await group.getByRole('button', { name: title, exact: true }).count(), 1)
    }
  }
  await search.fill('Agents & tools')
  await settingsSidebar.getByRole('button', { name: 'Studio Tools', exact: true }).waitFor()
  assert.equal(
    await settingsSidebar.getByRole('button', { name: 'General', exact: true }).count(),
    0,
  )
  await search.fill('no-such-setting')
  await settingsSidebar.getByRole('status').filter({ hasText: 'No settings match' }).waitFor()
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  // The catalogs must use the rendered thread labels: stale task labels used to navigate to
  // a page but never find or focus its corresponding control.
  for (const label of [
    'Global new thread shortcut',
    'Group running threads',
    'Default thread sort',
    'Confirm before archiving a thread',
    'Confirm before stopping a running thread',
    'Confirm before deleting a thread',
    'Confirm before unpinning a thread',
    'Follow-ups while a thread runs',
    'When a thread needs your input',
    'When a thread finishes',
    'Default agent for new threads',
    'Auto-resume limited threads',
    'Snooze limited threads',
    'Auto-settle merged threads',
    'Auto-settle closed threads',
    'Auto-settle inactive threads',
    'Auto-archive settled threads',
    'Continue threads after restarts',
  ]) {
    await search.fill(label)
    await search.press('Enter')
    await page.waitForFunction(
      (label) => document.activeElement?.dataset.settingLabel === label,
      label,
    )
    assert.equal(
      await page.locator('[data-search-highlight]').getAttribute('data-setting-label'),
      label,
    )
  }
  await search.press('Escape')
  // Search opens the exact control, including inside collapsed advanced groups.
  await search.fill('long lines')
  await search.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'Long lines')
  await page.keyboard.press('Enter')
  await page.locator('[data-search-highlight][data-setting-label="Long lines"]').waitFor()
  assert.equal(
    await page.evaluate(() => document.activeElement?.dataset.settingLabel),
    'Long lines',
  )
  await search.fill('preferred computer')
  await search.press('Enter')
  await settingsSidebar.getByRole('status').filter({ hasText: 'Choose a project first.' }).waitFor()
  await search.fill('submodules')
  await search.press('Enter')
  const advancedSetup = page.locator('details[data-setting-label="Advanced workspace setup"]')
  await page.locator('[data-search-highlight][data-setting-label="Submodules"]').waitFor()
  assert.equal(await advancedSetup.getAttribute('open'), '')
  const writesBeforeDiscard = await page.evaluate(() => window.writes.length)
  await choose('Working directory', 'New worktree')
  const actions = await page
    .getByRole('group', { name: 'Settings save actions', exact: true })
    .boundingBox()
  assert.ok(
    actions && actions.y >= 0 && actions.y + actions.height <= 901,
    'Save and Discard stay inside the visible settings area',
  )
  // Rejecting search navigation preserves the draft and never highlights another page.
  await search.fill('time format')
  await search.press('Enter')
  await page
    .getByRole('dialog', { name: 'Discard unsaved settings changes?', exact: true })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click()
  await page.getByRole('heading', { name: 'Thread defaults', level: 1, exact: true }).waitFor()
  assert.equal(
    await page.getByRole('combobox', { name: 'Working directory', exact: true }).innerText(),
    'New worktree',
  )
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  assert.equal(await page.evaluate(() => window.writes.length), writesBeforeDiscard)
  assert.equal(await page.getByRole('button', { name: 'Save changes', exact: true }).count(), 0)
  await search.press('Enter')
  await page.locator('[data-search-highlight][data-setting-label="Time format"]').waitFor()
  await page.getByRole('button', { name: 'Clear settings search', exact: true }).click()
  assert.equal(await page.locator('[data-search-highlight]').count(), 0)
  await page.setViewportSize({ width: 390, height: 844 })
  await search.fill('long lines')
  await settingsSidebar.getByRole('button', { name: 'Long lines', exact: true }).click()
  await page.locator('[data-search-highlight][data-setting-label="Long lines"]').waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await search.press('Escape')
  await page.setViewportSize({ width: 1280, height: 900 })
  await search.fill('confirmation')
  await search.press('Enter')
  await page
    .getByRole('heading', { name: 'Thread list & projects', exact: true, level: 1 })
    .waitFor()
  await search.press('Escape')
  await search.fill('composer')
  assert.equal(await page.getByRole('button', { name: 'General', exact: true }).count(), 0)
  await search.press('Enter')
  await page.getByRole('heading', { name: 'Conversation', exact: true, level: 1 }).waitFor()
  await page.getByRole('button', { name: 'Clear settings search', exact: true }).click()
  await page.getByRole('button', { name: 'General', exact: true }).click()
  assert.equal(await page.getByLabel('Inherited settings target').count(), 0)
  await settingsSidebar.getByRole('button', { name: 'Thread list & projects', exact: true }).click()
  await page
    .getByRole('heading', { name: 'Thread list & projects', exact: true, level: 1 })
    .waitFor()
  const customOrder = ['pinned', 'waiting', 'active', 'working', 'settled', 'snoozed']
  await page.evaluate(
    (order) =>
      window.updateAppPreferences({
        threadSectionOrder: order,
        collapsedThreadSections: ['waiting'],
        workingSection: false,
      }),
    customOrder,
  )
  for (const [label, value] of [
    ['No grouping', 'none'],
    ['Project', 'project'],
    ['Status', 'status'],
  ]) {
    await choose('Thread grouping', label)
    const saved = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('dovo.app-preferences.v1')),
    )
    assert.equal(saved.taskGrouping, value)
    assert.deepEqual(saved.threadSectionOrder, customOrder)
    assert.deepEqual(saved.collapsedThreadSections, ['waiting'])
    assert.equal(saved.workingSection, false)
  }
  await settingsSidebar.getByRole('button', { name: 'General', exact: true }).click()
  await settingsSidebar.getByRole('button', { name: 'Thread list & projects', exact: true }).click()
  assert.equal(
    await page.getByRole('combobox', { name: 'Thread grouping', exact: true }).innerText(),
    'Status',
  )
  await assertIntroCue(
    page
      .locator('.studio-settings-intro')
      .getByText('This device · saved automatically, except Snoozing (Save to apply)', {
        exact: true,
      }),
  )
  await page
    .getByText(/Use Save calendar shortcuts and Save snooze durations to apply edits/)
    .waitFor()
  await page
    .locator('section[data-setting-label="Snoozing"]')
    .getByText('Save to apply', { exact: true })
    .waitFor()
  const discardSettings = page.getByRole('dialog', {
    name: 'Discard unsaved settings changes?',
    exact: true,
  })
  await page.getByRole('textbox', { name: 'Snooze durations', exact: true }).fill('25m, 2h')
  await settingsSidebar.getByRole('button', { name: 'General', exact: true }).click()
  await discardSettings.waitFor()
  await discardSettings.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(
    await page.getByRole('textbox', { name: 'Snooze durations', exact: true }).inputValue(),
    '25m, 2h',
  )
  await settingsSidebar.getByRole('button', { name: 'General', exact: true }).click()
  await discardSettings.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await page.getByRole('heading', { name: 'General', level: 1, exact: true }).waitFor()
  await settingsSidebar.getByRole('button', { name: 'Thread list & projects', exact: true }).click()
  assert.notEqual(
    await page.getByRole('textbox', { name: 'Snooze durations', exact: true }).inputValue(),
    '25m, 2h',
  )
  await page.locator('input[aria-label="Morning time"]').fill('08:45')
  await settingsSidebar.getByRole('button', { name: 'General', exact: true }).click()
  await discardSettings.waitFor()
  await discardSettings.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await page.locator('input[aria-label="Morning time"]').inputValue(), '08:45')
  await page.locator('input[aria-label="Morning time"]').fill('08:30')
  await page.locator('input[aria-label="Evening time"]').fill('20:15')
  await choose('Next week starts on', 'Sunday')
  await page.getByRole('switch', { name: 'Later today', exact: true }).click()
  await page.getByRole('button', { name: 'Move Next week up', exact: true }).click()
  await page.getByRole('button', { name: 'Save calendar shortcuts', exact: true }).click()
  assert.deepEqual(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).taskSnoozeSchedule,
    ),
    {
      morningTime: '08:30',
      eveningTime: '20:15',
      weekStartsOn: 0,
      presets: ['tomorrow-morning', 'next-week', 'tomorrow-evening'],
    },
  )
  await page.getByRole('button', { name: 'Reset calendar shortcuts', exact: true }).click()
  assert.equal(await page.locator('input[aria-label="Morning time"]').inputValue(), '09:00')
  const snooze = page.getByRole('textbox', { name: 'Snooze durations', exact: true })
  await snooze.fill('15m, 90m, 2d')
  await page.getByRole('button', { name: 'Save snooze durations', exact: true }).click()
  assert.deepEqual(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).taskSnoozeMinutes,
    ),
    [15, 90, 2880],
  )
  await snooze.fill('1h, 60m')
  await page.getByRole('button', { name: 'Save snooze durations', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'different durations' }).waitFor()
  assert.deepEqual(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).taskSnoozeMinutes,
    ),
    [15, 90, 2880],
  )
  await page.getByRole('button', { name: 'Reset snooze durations', exact: true }).click()
  assert.deepEqual(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).taskSnoozeMinutes,
    ),
    [60, 240, 1440, 2880, 4320, 10080],
  )
  await choose('Project order', 'Last user message')
  await page.getByRole('textbox', { name: 'Add project starts in', exact: true }).fill('~/Code')
  await page.getByRole('switch', { name: 'Confirm before deleting a thread', exact: true }).click()
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).projectOrder,
    ),
    'user-message',
  )
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).addProjectStartsIn,
    ),
    '~/Code',
  )
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).confirmDelete,
    ),
    false,
  )
  await page.getByRole('button', { name: 'General', exact: true }).click()
  await settingsSidebar.getByRole('button', { name: 'Agents', exact: true }).click()
  await page.getByRole('heading', { name: 'Agents', exact: true, level: 1 }).waitFor()
  await page.getByLabel('Settings target', { exact: true }).waitFor()
  await assertTargetToolbar()
  await page.getByRole('button', { name: 'Settings inheritance details', exact: true }).waitFor()
  assert.equal(
    await settingsSidebar.getByLabel('Inherited settings target').count(),
    0,
    'Scope controls appear once in the content toolbar',
  )
  const profiles = page.getByRole('navigation', { name: 'Provider configurations' })
  await page.setViewportSize({ width: 900, height: 900 })
  await page.getByRole('button', { name: 'Agent profile', exact: true }).waitFor()
  assert.equal(
    await profiles.isVisible(),
    false,
    'Agent profiles use the compact picker below 48rem content',
  )
  await page.setViewportSize({ width: 1600, height: 900 })
  await profiles.getByRole('button', { name: /Claude Code/ }).waitFor()
  assert.deepEqual(
    await profiles
      .getByRole('button')
      .evaluateAll((buttons) =>
        buttons.map((button) => button.querySelector(':scope > span > span').textContent),
      ),
    [
      'Codex',
      'Claude Code',
      'Mistral Vibe',
      'OpenCode',
      'Cursor',
      'GitHub Copilot',
      'Hermes',
      'Grok Build',
      'Muse',
      'Antigravity',
    ],
    'Built-in agent profiles are present before setup',
  )
  assert.equal(await profiles.getByText('Default model', { exact: true }).count(), 0)
  assert.equal(
    await profiles
      .getByRole('button', { name: /Claude Code/ })
      .locator(':scope > span > span')
      .count(),
    2,
  )
  await profiles.getByRole('button', { name: /Mistral Vibe/ }).waitFor()
  await screenshot('agents-dark')
  await profiles.getByRole('button', { name: /Antigravity/ }).click()
  assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'Antigravity')
  await page.locator('summary').filter({ hasText: 'Connection & account' }).click()
  assert.equal(
    await page.getByLabel('Connection / executable', { exact: true }).inputValue(),
    'agy',
  )
  assert.equal(await page.getByLabel(/^Executable arguments \(one per line\)/).inputValue(), 'acp')
  await profiles.getByRole('button', { name: /Claude Code/ }).click()
  await page.getByLabel('Instructions', { exact: true }).fill('Always explain your changes.')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Claude Code saved' }).waitFor()
  assert.equal((await page.evaluate(() => window.writes.at(-1))).after.agents[0].id, 'dovo:claude')
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await page.locator('summary').filter({ hasText: 'Profile inheritance' }).click()
  await page.getByText(/Saving creates an override/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.writes.at(-1).after.agents), [])
  await page.getByRole('button', { name: 'Open thread defaults', exact: true }).click()
  await page.setViewportSize({ width: 1280, height: 900 })
  await settingsSidebar.getByRole('button', { name: 'Thread lifecycle', exact: true }).click()
  await page.getByRole('combobox', { name: 'Auto-resume limited threads', exact: true }).waitFor()
  await screenshot('task-defaults-dark')
  await choose('Auto-resume limited threads', 'Off')
  await choose('Auto-archive settled threads', 'On')
  await page
    .getByRole('textbox', { name: 'Days in Settled before archiving', exact: true })
    .fill('12')
  await page.setViewportSize({ width: 1280, height: 520 })
  const focusClearance = await page
    .getByRole('textbox', { name: 'Days in Settled before archiving', exact: true })
    .evaluate((input) => {
      input.blur()
      const viewport = input.closest('.studio-settings-scroll')
      const footer = viewport.querySelector('[data-settings-sticky-actions]')
      footer.scrollIntoView({ block: 'end' })
      viewport.scrollTop +=
        input.getBoundingClientRect().bottom - footer.getBoundingClientRect().top - 6
      const covered = input.getBoundingClientRect().bottom > footer.getBoundingClientRect().top
      input.focus({ preventScroll: true })
      return {
        covered,
        clear: input.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top,
        focused: document.activeElement === input,
      }
    })
  assert.deepEqual(
    focusClearance,
    { covered: true, clear: true, focused: true },
    'Keyboard focus scrolls clear of the page save bar',
  )
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Changes saved.' }).waitFor()
  let writes = await page.evaluate(() => window.writes)
  assert.equal(writes.at(-1).scope, 'global')
  assert.equal(writes.at(-1).after.taskBehavior.quotaResume, false)
  assert.equal(writes.at(-1).after.taskBehavior.autoArchiveSettled, true)
  assert.equal(writes.at(-1).after.taskBehavior.archiveAfterSettledDays, 12)
  assert.deepEqual(writes.at(-1).after.resources, { skills: [], mcpServers: [] })
  await choose('Settings project', 'Dovo')
  await page.getByRole('button', { name: 'Settings computer', exact: true }).waitFor()
  await choose('Settings computer', 'MacBook Pro')
  await page
    .getByLabel('Settings target', { exact: true })
    .getByText('MacBook Pro', { exact: true })
    .waitFor()
  await page
    .getByLabel('Settings target', { exact: true })
    .getByText('MacBook Pro', { exact: true })
    .waitFor()
  if (process.env.DOVO_SETTINGS_SCREENSHOTS)
    await page
      .getByRole('heading', { name: 'Thread lifecycle', exact: true, level: 1 })
      .evaluate((element) => {
        element.scrollIntoView({ block: 'start' })
      })
  await screenshotThemes('task-defaults-project-computer-desktop')
  await choose('Auto-resume limited threads', 'On')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Changes saved.' }).waitFor()
  writes = await page.evaluate(() => window.writes)
  assert.equal(writes.at(-1).scope, 'environment-project')
  assert.equal(writes.at(-1).repositoryId, 'project')
  await page
    .getByRole('button', { name: 'Use inherited auto-resume limited threads: Off', exact: true })
    .click()
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.waitForFunction(
    () => window.writes.at(-1).after.taskBehavior.quotaResume === undefined,
  )
  // Scoped values can arrive before the computer policies they fall back to. Unknown is not Off.
  await settingsSidebar.getByRole('button', { name: 'General', exact: true }).click()
  await page.evaluate(() => {
    window.policyRead = 'hold'
  })
  await settingsSidebar.getByRole('button', { name: 'Thread lifecycle', exact: true }).click()
  for (const label of [
    'Continue threads after restarts',
    'Auto-settle merged threads',
    'Auto-settle closed threads',
  ]) {
    const control = page.getByRole('combobox', { name: label, exact: true })
    await control.waitFor()
    assert.equal(await control.innerText(), 'Inherit')
    assert.equal(
      await control.evaluate(
        (element) => document.getElementById(element.getAttribute('aria-describedby'))?.textContent,
      ),
      'Checking MacBook Pro…',
    )
  }
  await page.evaluate(() => {
    window.policyRead = undefined
    window.resolvePolicyRead({ autoContinueAfterRestart: true, settleOnPullClose: false })
  })
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Continue threads after restarts"]')?.textContent ===
      'Inherit (On)',
  )
  assert.equal(
    await page
      .getByRole('combobox', { name: 'Auto-settle merged threads', exact: true })
      .innerText(),
    'Inherit (Off)',
  )
  await settingsSidebar.getByRole('button', { name: 'General', exact: true }).click()
  await page.evaluate(() => {
    window.policyRead = 'fail'
  })
  await settingsSidebar.getByRole('button', { name: 'Thread lifecycle', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Could not read computer policies' }).waitFor()
  for (const label of [
    'Continue threads after restarts',
    'Auto-settle merged threads',
    'Auto-settle closed threads',
  ]) {
    const control = page.getByRole('combobox', { name: label, exact: true })
    assert.equal(await control.innerText(), 'Inherit')
    assert.equal(
      await control.evaluate(
        (element) => document.getElementById(element.getAttribute('aria-describedby'))?.textContent,
      ),
      'Computer policy unavailable · MacBook Pro',
    )
  }
  assert.equal(
    await page
      .getByRole('combobox', { name: 'Auto-archive settled threads', exact: true })
      .innerText(),
    'Inherit (On)',
    'A known scoped value stays available when the unrelated computer policy read fails',
  )
  await page.evaluate(() => {
    window.policyRead = undefined
  })
  await settingsSidebar.getByRole('button', { name: 'Thread defaults', exact: true }).click()
  await choose('Working directory', 'New worktree')
  await choose('Settings computer', 'All computers')
  await page
    .getByRole('dialog', { name: 'Discard unsaved settings changes?', exact: true })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click()
  assert.equal(
    await page.getByRole('button', { name: 'Settings computer', exact: true }).innerText(),
    'MacBook Pro',
  )
  assert.equal(
    await page.getByRole('combobox', { name: 'Working directory', exact: true }).innerText(),
    'New worktree',
  )
  await page.getByRole('button', { name: 'Thread list & projects', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Discard unsaved settings changes?', exact: true })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click()
  await page.getByRole('heading', { name: 'Thread defaults', exact: true, level: 1 }).waitFor()
  assert.equal(
    await settingsSidebar
      .getByRole('button', { name: 'Thread defaults', exact: true })
      .getAttribute('aria-current'),
    'page',
  )
  await page
    .getByLabel('Settings target', { exact: true })
    .getByText('MacBook Pro', { exact: true })
    .waitFor()
  await page.getByRole('button', { name: 'Conversation', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Discard unsaved settings changes?', exact: true })
    .getByRole('button', { name: 'Discard changes', exact: true })
    .click()
  const minimalComposer = page.getByRole('switch', { name: 'Minimal composer', exact: true })
  assert.equal(await minimalComposer.getAttribute('aria-checked'), 'true')
  await minimalComposer.click()
  assert.equal(await minimalComposer.getAttribute('aria-checked'), 'false')
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).minimalComposer,
    ),
    false,
  )
  await minimalComposer.click()
  const sourceToggle = page.getByRole('switch', {
    name: 'Show Markdown source toggle',
    exact: true,
  })
  assert.equal(await sourceToggle.getAttribute('aria-checked'), 'false')
  await sourceToggle.click()
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).showMarkdownSourceToggle,
    ),
    true,
  )
  await sourceToggle.click()
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).showMarkdownSourceToggle,
    ),
    false,
  )
  await page.getByRole('switch', { name: 'Formatted composer preview', exact: true }).click()
  assert.equal(
    await page
      .getByRole('switch', { name: 'Formatted composer preview', exact: true })
      .getAttribute('aria-checked'),
    'true',
  )
  await choose('Response streaming', 'Finished paragraphs')
  const openLocal = async (title) => {
    await page.getByRole('button', { name: title, exact: true }).click()
    await page.getByRole('heading', { name: title, exact: true, level: 1 }).waitFor()
  }
  const preference = (key) =>
    page.evaluate((key) => JSON.parse(localStorage.getItem('dovo.app-preferences.v1'))[key], key)
  await openLocal('General')
  await choose('Global new thread shortcut', 'Disabled')
  assert.equal(await preference('taskLauncherShortcut'), '')
  await choose('Time format', '24-hour')
  assert.equal(await preference('timeFormat'), '24h')
  await openLocal('Appearance')
  await page.getByRole('tablist', { name: 'Appearance sections', exact: true }).waitFor()
  assert.equal(
    await page.getByRole('navigation', { name: 'Page sections', exact: true }).count(),
    0,
    'A page with its own tabs shows no second section row',
  )
  await page.getByText('Browse palettes', { exact: true }).click()
  const themeGroup = page.locator('.studio-settings-group[data-setting-label="Theme"]')
  const leftEdge = (text) =>
    themeGroup
      .getByText(text, { exact: true })
      .first()
      .evaluate((element) => element.getBoundingClientRect().left)
  assert.equal(
    await leftEdge('Each palette includes light and dark colors.'),
    await leftEdge('Color scheme'),
    'Card content that is not a row lines up with the rows',
  )
  await page.getByText('Browse palettes', { exact: true }).click()
  await choose('Status colors', 'GitHub colorblind')
  assert.equal(await preference('colorVision'), 'blue-orange')
  const assertColorNear = async (cssColor, expectedHex, label) => {
    const rgb = await page.evaluate((value) => {
      const canvas = document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = value
      ctx.fillRect(0, 0, 1, 1)
      return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
    }, cssColor)
    const exp = [
      parseInt(expectedHex.slice(1, 3), 16),
      parseInt(expectedHex.slice(3, 5), 16),
      parseInt(expectedHex.slice(5, 7), 16),
    ]
    for (let i = 0; i < 3; i++) {
      assert.ok(
        Math.abs(rgb[i] - exp[i]) <= 3,
        `${label} channel ${i}: expected ~${exp[i]} (${expectedHex}), got ${rgb[i]} (${cssColor})`,
      )
    }
  }
  const success = page.getByLabel('Status color preview').getByText('Finished', { exact: true })
  await assertColorNear(
    await success.evaluate((el) => getComputedStyle(el).color),
    colorVisionColors.dark.success,
    'blue-orange dark success',
  )
  await page.getByRole('switch', { name: 'Higher contrast', exact: true }).click()
  assert.equal(await preference('highContrast'), true)
  await assertColorNear(
    await success.evaluate((el) => getComputedStyle(el).color),
    highContrastStatusColors['blue-orange'].dark.success,
    'blue-orange high-contrast dark success',
  )
  await assertColorNear(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--border').trim(),
    ),
    compiledThemes.dovo.highContrastDark.hex.border,
    'high-contrast dark border',
  )
  assert.equal(await page.evaluate(() => window.diffOptions.options.diffIndicators), 'classic')
  assert.ok(
    (await page.evaluate(() => window.diffOptions.options.unsafeCSS)).includes(
      highContrastStatusColors['blue-orange'].dark.success,
    ),
  )
  await page.getByLabel('VS Code theme file', { exact: true }).setInputFiles({
    name: 'Accessibility light.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        name: 'Accessibility light',
        type: 'light',
        colors: { 'editor.background': '#ffffff', 'editor.foreground': '#111111' },
        tokenColors: [],
      }),
    ),
  })
  await page.waitForFunction(() => window.diffOptions.options.themeType === 'light')
  assert.ok(
    (await page.evaluate(() => window.diffOptions.options.unsafeCSS)).includes(
      highContrastStatusColors['blue-orange'].light.success,
    ),
  )
  assert.ok(
    (await page.evaluate(() => window.diffOptions.options.unsafeCSS)).includes(
      compiledThemes.dovo.highContrastLight.hex['muted-foreground'],
    ),
  )
  await page.getByRole('button', { name: 'Remove theme', exact: true }).click()
  await page.waitForFunction(() => window.diffOptions.options.themeType === 'dark')
  await choose('Color scheme', 'Light')
  await assertColorNear(
    await success.evaluate((el) => getComputedStyle(el).color),
    highContrastStatusColors['blue-orange'].light.success,
    'blue-orange high-contrast light success',
  )
  await assertColorNear(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--border').trim(),
    ),
    compiledThemes.dovo.highContrastLight.hex.border,
    'high-contrast light border',
  )
  await page.getByRole('switch', { name: 'Higher contrast', exact: true }).click()
  assert.equal(await preference('colorVision'), 'blue-orange')
  await assertColorNear(
    await success.evaluate((el) => getComputedStyle(el).color),
    colorVisionColors.light.success,
    'blue-orange light success',
  )
  await page.emulateMedia({ forcedColors: 'active' })
  await page.getByRole('combobox', { name: 'App font', exact: true }).focus()
  await page.keyboard.press('Tab')
  const codeFont = page.getByRole('combobox', { name: 'Code font', exact: true })
  assert.equal(await codeFont.evaluate((el) => document.activeElement === el), true)
  assert.equal(await codeFont.evaluate((el) => getComputedStyle(el).outlineStyle), 'solid')
  assert.equal(await codeFont.evaluate((el) => getComputedStyle(el).outlineWidth), '2px')
  await page.emulateMedia({ forcedColors: 'none' })
  await choose('Status colors', 'Normal')
  await choose('Color scheme', 'Dark')
  assert.equal(await preference('colorVision'), 'default')
  await assertColorNear(
    await success.evaluate((el) => getComputedStyle(el).color),
    semanticColors.dark.success,
    'default dark success',
  )
  await choose('Text size', 'Large')
  await choose('Chat width', 'Full width')
  await choose('Animations', 'Reduce')
  assert.equal(await preference('textSize'), 'large')
  assert.equal(await preference('chatWidth'), 'full')
  assert.equal(await preference('motion'), 'reduce')
  await choose('Text size', 'Default')
  await openLocal('Notifications')
  await page.evaluate(() => {
    const MockNotification = class {
      static permission = 'default'
      static requestPermission = () =>
        new Promise((resolve) => {
          window.resolvePermission = resolve
        })
    }
    Object.defineProperty(window, 'Notification', { configurable: true, value: MockNotification })
  })
  const inputNotice = page.getByRole('switch', {
    name: 'Notify when a thread needs your input',
    exact: true,
  })
  await inputNotice.click()
  await page
    .getByRole('status')
    .filter({ hasText: 'Waiting for notification permission' })
    .waitFor()
  assert.equal(await inputNotice.isDisabled(), true)
  await page.evaluate(() => window.resolvePermission('denied'))
  await page.getByRole('alert').filter({ hasText: 'Notifications are blocked' }).waitFor()
  assert.equal(await inputNotice.getAttribute('aria-checked'), 'false')
  await page.evaluate(() => {
    Notification.permission = 'granted'
  })
  await inputNotice.click()
  assert.equal(await preference('notifyInput'), true)
  await openLocal('Keyboard shortcuts')
  assert.equal(await page.getByRole('table').count(), 8)
  assert.equal(
    await page.getByRole('textbox', { name: 'Cycle tool activity views', exact: true }).count(),
    1,
  )
  await openLocal('Browser')
  await assertIntroCue(
    page.getByText('This device · preferences save automatically; profiles use Save', {
      exact: true,
    }),
  )
  await page
    .getByText(
      'Configure previews and browsing profiles. Remote profiles and logins stay on the selected computer.',
      { exact: true },
    )
    .waitFor()
  assert.equal(
    await page.getByText('This device · saved automatically', { exact: true }).count(),
    0,
  )
  assert.equal(
    await settingsSidebar.getByLabel('Settings storage').count(),
    0,
    'Mixed scope is explained once in page content',
  )
  assert.equal(await settingsSidebar.getByLabel('Inherited settings target').count(), 0)
  await choose('Default viewport', 'Phone')
  assert.equal(await preference('browserViewport'), 'phone')
  const localProfiles = page
    .getByRole('heading', { name: 'Local browser profiles', exact: true })
    .locator('xpath=ancestor::section[1]')
  await localProfiles.getByText('Save to apply', { exact: true }).waitFor()
  await localProfiles.getByRole('textbox', { name: 'New profile name' }).fill('Local work')
  await localProfiles.getByRole('button', { name: 'Add profile', exact: true }).click()
  await localProfiles.getByRole('textbox', { name: 'Name for Local work' }).waitFor()
  assert.equal((await preference('browserProfiles')).at(-1).name, 'Local work')
  const remoteProfiles = page
    .getByRole('heading', { name: 'Remote browser profiles', exact: true })
    .locator('xpath=ancestor::section[1]')
  await remoteProfiles.getByText('Save to apply', { exact: true }).waitFor()
  await remoteProfiles.getByRole('textbox', { name: 'New profile name' }).fill('Remote work')
  await remoteProfiles.getByRole('button', { name: 'Add profile', exact: true }).click()
  await remoteProfiles.getByRole('textbox', { name: 'Name for Remote work' }).waitFor()
  assert.equal(await page.evaluate(() => window.browserWrites.at(-1).name), 'Remote work')
  assert.equal((await preference('browserProfiles')).at(-1).name, 'Local work')
  await openLocal('Pull requests & pipelines')
  await page
    .getByText(
      'Creation defaults are saved on this device. Lifecycle and monitoring settings are saved on the selected computer.',
      { exact: true },
    )
    .waitFor()
  await page.getByText('Computer: MacBook Pro', { exact: true }).waitFor()
  const hostTarget = page.locator('.studio-settings-toolbar .studio-settings-target')
  const hostGeometry = await hostTarget.evaluate((node) => {
    const content = node.closest('.studio-settings-content').getBoundingClientRect()
    const target = node.getBoundingClientRect()
    const name = node
      .querySelector('[title^="Computer:"]')
      .closest('.studio-settings-storage-line')
      .getBoundingClientRect()
    return {
      left: target.left - content.left,
      nameLeft: name.left - content.left,
      border: getComputedStyle(node).borderBottomWidth,
    }
  })
  assert.ok(
    Math.abs(hostGeometry.left) <= 1 && Math.abs(hostGeometry.nameLeft) <= 1,
    'Computer target shares the page content gutter',
  )
  assert.equal(
    hostGeometry.border,
    '0px',
    'Computer target does not nest a second divider inside the toolbar',
  )
  const localPullDefaults = page
    .getByRole('heading', { name: 'Creating and merging · This device', exact: true })
    .locator('xpath=ancestor::section[1]')
  const localDefaultsBox = await localPullDefaults.boundingBox()
  const hostToolbarBox = await page.locator('.studio-settings-toolbar').boundingBox()
  assert.ok(
    localDefaultsBox.y + localDefaultsBox.height <= hostToolbarBox.y,
    'Device-local PR defaults precede the computer selector and its settings',
  )
  assert.equal(
    await localPullDefaults.evaluate((node) =>
      Boolean(
        node.compareDocumentPosition(document.querySelector('.studio-settings-toolbar')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ),
    true,
    'Reading order preserves the same device/computer ownership boundary',
  )

  assert.equal(
    await page.getByText('This device · saved automatically', { exact: true }).count(),
    0,
  )
  const writesBeforeLocalPullDefaults = await page.evaluate(() => window.writes.length)
  await choose('Merge method', 'Squash and merge')
  assert.equal(await preference('mergeMethod'), 'squash')
  assert.equal(await page.evaluate(() => window.writes.length), writesBeforeLocalPullDefaults)
  await openLocal('Review & diffs')
  await choose('Default diff layout', 'Split (side by side)')
  await choose('Changes within a line', 'Characters')
  assert.equal(await preference('diffLayout'), 'split')
  assert.equal(await preference('diffHighlight'), 'char')
  await openLocal('Usage & limits')
  assert.equal(
    await settingsSidebar.getByLabel('Settings storage').count(),
    0,
    'Usage does not repeat scope in the sidebar',
  )
  await choose('Period', 'Last 30 days')
  await page.getByRole('radio', { name: 'Limits', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'No account limits reported' }).waitFor()
  await screenshot('usage-limits-empty')
  await page.getByRole('button', { name: 'Updates & about', exact: true }).click()
  await page.getByRole('button', { name: 'Check for updates', exact: true }).click()
  await choose('Release channel', 'Nightly')
  assert.deepEqual(await page.evaluate(() => window.updateCalls), ['check', 'nightly'])
  await page.evaluate(() =>
    window.publishUpdate({ status: 'downloaded', channel: 'nightly', version: '0.0.8' }),
  )
  await page.getByRole('button', { name: 'Restart to update', exact: true }).click()
  assert.equal(await page.evaluate(() => window.updateCalls.at(-1)), 'install')
  await page.evaluate(() =>
    window.publishUpdate({
      status: 'error',
      channel: 'nightly',
      error: 'Update server unavailable',
    }),
  )
  await page.getByRole('alert').filter({ hasText: 'Update server unavailable' }).waitFor()
  await page.getByRole('button', { name: 'View notices', exact: true }).click()
  await page.getByRole('dialog').getByText('Open source notices', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  if (process.env.DOVO_SETTINGS_SCREENSHOTS) {
    for (const title of [
      'General',
      'Thread list & projects',
      'Appearance',
      'Conversation',
      'Notifications',
      'Keyboard shortcuts',
      'Browser',
      'Updates & about',
      'Pull requests & pipelines',
      'Review & diffs',
      'Usage & limits',
    ]) {
      await openLocal(title)
      await screenshot(title.toLowerCase().replaceAll(/[^a-z]+/g, '-') + '-desktop')
      if (title === 'Thread list & projects') await screenshotThemes('task-list-projects-desktop')
    }
  }
  // Keep the medium-width sidebar compact while allowing longer page and storage labels to wrap.
  await page.setViewportSize({ width: 900, height: 900 })
  await page.waitForFunction(() => {
    const sidebar = document.querySelector('nav[aria-label="Settings sections"]')
    return innerWidth === 900 && sidebar && getComputedStyle(sidebar).width === '240px'
  })
  assert.equal((await settingsSidebar.boundingBox()).width, 240)
  for (const title of [
    'Thread list & projects',
    'Pull requests & pipelines',
    'Agents',
    'Thread defaults',
  ]) {
    await openLocal(title)
    assert.deepEqual(
      await navigation
        .getByRole('button')
        .evaluateAll((buttons) =>
          buttons
            .filter((button) => button.scrollWidth > button.clientWidth)
            .map((button) => button.getAttribute('aria-label')),
        ),
      [],
      `${title}: navigation labels fit the 240px sidebar`,
    )
    await page.waitForFunction(() => {
      const region = document.querySelector('[aria-label="Settings navigation"]')
      const selected = region?.querySelector('[aria-current="page"]')
      if (!region || !selected) return false
      const visible = region.getBoundingClientRect()
      const row = selected.getBoundingClientRect()
      return row.top >= visible.top && row.bottom <= visible.bottom
    })
    assert.ok(
      (await navigation.getByRole('button', { name: title, exact: true }).boundingBox()).height <=
        90,
      `${title}: selected label stays compact`,
    )
    if (['Pull requests & pipelines', 'Thread defaults'].includes(title))
      await screenshotThemes(
        title === 'Thread defaults' ? 'scope-sidebar-208px' : 'mixed-storage-sidebar-208px',
      )
  }
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
    'Settings should fit a narrow viewport',
  )
  await page.getByRole('combobox', { name: 'Settings section', exact: true }).click()
  const sectionChoices = page.getByRole('listbox')
  for (const [category, title] of [
    ['App', 'General'],
    ['Threads', 'Thread defaults'],
    ['Agents & tools', 'Agents'],
    ['Git & reviews', 'Source control'],
    ['Computers', 'Devices & runtime'],
    ['Threads', 'Archived threads'],
    ['Conversation & input', 'Conversation'],
    ['Updates & diagnostics', 'Updates & about'],
  ]) {
    assert.equal(
      await sectionChoices
        .getByRole('group', { name: category, exact: true })
        .getByRole('option', { name: title, exact: true })
        .count(),
      1,
      `${title} keeps its category in the narrow chooser`,
    )
  }
  await page.keyboard.press('Home')
  await page.waitForFunction(
    () =>
      document.activeElement?.getAttribute('role') === 'option' &&
      document.activeElement.textContent === 'General',
  )
  await screenshotThemes('settings-section-groups-narrow')
  await page.keyboard.press('Enter')
  await page.getByRole('heading', { name: 'General', exact: true, level: 1 }).waitFor()
  for (const title of [
    'General',
    'Thread list & projects',
    'Appearance',
    'Conversation',
    'Notifications',
    'Keyboard shortcuts',
    'Browser',
    'Updates & about',
    'Pull requests & pipelines',
    'Review & diffs',
    'Usage & limits',
  ]) {
    await choose('Settings section', title)
    await page.getByRole('heading', { name: title, exact: true, level: 1 }).waitFor()
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      `${title} fits a narrow viewport`,
    )
    if (title === 'General')
      await assertIntroCue(page.getByText('This device · saved automatically', { exact: true }))
    if (title === 'Thread list & projects')
      await assertIntroCue(
        page
          .locator('.studio-settings-intro')
          .getByText('This device · saved automatically, except Snoozing (Save to apply)', {
            exact: true,
          }),
      )
    if (title === 'Browser')
      await assertIntroCue(
        page.getByText('This device · preferences save automatically; profiles use Save', {
          exact: true,
        }),
      )
    await screenshot(title.toLowerCase().replaceAll(/[^a-z]+/g, '-') + '-narrow')
    if (['General', 'Thread list & projects'].includes(title))
      await screenshotThemes(title.toLowerCase().replaceAll(/[^a-z]+/g, '-') + '-narrow')
  }
  await choose('Settings section', 'Agents')
  await page.getByRole('button', { name: 'Agent profile', exact: true }).waitFor()
  await assertTargetToolbar()
  await page.getByLabel('Name', { exact: true }).waitFor()
  await screenshot('agents-narrow')
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
    'Agent editor fits a narrow viewport',
  )
  await choose('Agent profile', 'Claude Code · Inherited')
  await page.getByLabel('Name', { exact: true }).waitFor()
  await choose('Settings section', 'Thread defaults')
  await page.waitForFunction(
    () => !document.querySelector('[role="combobox"][aria-label="Working directory"]').disabled,
  )
  await screenshotThemes('task-defaults-project-computer-narrow')
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
    'Thread defaults fit a narrow viewport',
  )
  await choose('Settings section', 'General')
  if (process.env.DOVO_GENERAL_SCREENSHOT)
    await page.screenshot({ path: process.env.DOVO_GENERAL_SCREENSHOT, fullPage: true })
  const speechLanguage = await page.evaluate(() => window.readPreferences().dictationLanguage)
  await choose('Interface language', 'Nederlands')
  await page.getByRole('heading', { name: 'Algemeen', exact: true, level: 1 }).waitFor()
  assert.equal(await page.locator('html').getAttribute('lang'), 'nl-NL')
  assert.equal(
    await page.evaluate(() => window.readPreferences().dictationLanguage),
    speechLanguage,
  )
  assert.equal(await page.evaluate(() => window.readPreferences().interfaceLanguage), 'nl-NL')
  await page.setViewportSize({ width: 1200, height: 840 })
  for (const query of ['Interface language', 'Interfacetaal']) {
    await search.fill(query)
    await settingsSidebar.getByRole('button', { name: 'Interfacetaal', exact: true }).waitFor()
    await search.press('Enter')
    const field = page.locator('[data-search-highlight][data-setting-label="Interfacetaal"]')
    await field.waitFor()
    assert.equal(await field.evaluate((row) => row === document.activeElement), true)
  }
  await search.fill('Kleurenschema')
  await settingsSidebar.getByRole('button', { name: 'Kleurenschema', exact: true }).waitFor()
  await search.press('Enter')
  await page.locator('[data-search-highlight][data-setting-label="Kleurenschema"]').waitFor()
  await page.evaluate(() => window.changeView('general'))
  await choose('Interfacetaal', 'English (US)')
  await page.getByRole('heading', { name: 'General', exact: true, level: 1 }).waitFor()
  await search.fill('Screen reader turn updates')
  await search.press('Enter')
  await page
    .locator('[data-search-highlight][data-setting-label="Screen reader turn updates"]')
    .waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Settings: permanently expanded navigation, shared page frames, category/control search, storage labels, all app pages, persisted preferences, notification permissions, local/remote profiles, update states, scoped agents/lifecycle, navigation and narrow layouts passed.',
  )
} finally {
  await browser.close()
}
