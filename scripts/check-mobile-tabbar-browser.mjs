import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const theme = `export const useTheme=()=>({colors:{surface:'#141419'},styles:{},highContrast:!!window.fixture.highContrast,reduceTransparency:!!window.fixture.reduceTransparency});`
const workbench = root + 'apps/mobile/src/shell/workbench.tsx'
// Use Expo Router's real route-tree builder: menu screens must remain reachable
// outside the native tab navigator even though they have no tab trigger.
const mobileRequire = createRequire(root + 'apps/mobile/package.json')
const { getRoutes } = mobileRequire('expo-router/build/getRoutesCore')
const { getValidInitialRouteName } = mobileRequire('expo-router/build/routeNode')
const appRoot = root + 'apps/mobile/src/app/'
const routeContext = () => ({ default: () => null })
routeContext.keys = () =>
  readdirSync(appRoot, { recursive: true })
    .filter((path) => path.endsWith('.tsx'))
    .map((path) => './' + path)
const routeTree = getRoutes(routeContext, { ignoreEntryPoints: true, importMode: 'lazy' })
const tabs = routeTree.children.find((route) => route.route === '(tabs)')
const more = routeTree.children.find((route) => route.route === '(more)')
assert.ok(tabs && more, 'Tabs and menu destinations must be sibling stacks')
assert.ok(tabs.children.some((route) => route.route === '(tasks)'))
for (const name of ['settings', 'issues', 'artifacts'])
  assert.ok(
    more.children.some((route) => route.route === name),
    `${name} remains reachable outside tabs`,
  )

const stubs = [
  {
    path: './quick-open',
    importer: root + 'apps/mobile/src/shell/',
    contents:
      'export const openQuickOpen=target=>{window.launcherTarget=target};export const QuickOpenSheet=()=>null;',
  },
  {
    path: 'expo-linking',
    contents: `
export const getLinkingURL=()=>null, getInitialURL=async()=>null, clearInitialURL=()=>{};
export const addEventListener=(_name,listener)=>{window.receiveLink=listener;return {remove(){delete window.receiveLink}}};`,
  },
  {
    path: '../tasks/composer/dictation-provider',
    importer: workbench,
    contents: 'export const MobileDictationProvider=({children})=>children;',
  },
  {
    path: '../keyboard/keyboard-bridge',
    importer: workbench,
    contents: 'export const useKeyboardBridge=()=>{};',
  },
  {
    path: '../ui/security/biometric-lock',
    importer: workbench,
    contents: 'export const BiometricLockGate=()=>null;',
  },
  {
    path: '../tasks/creation/share-inbox-sheet',
    importer: workbench,
    contents: 'export const ShareInboxSheet=()=>null;',
  },
  {
    path: '../ui/content/open-link',
    importer: workbench,
    contents: `import {useNavigation} from './apps/mobile/src/shell/navigation';export function LinkBrowser(){const navigation=useNavigation();window.linkNavigation=navigation;return <output aria-label="Link navigation host">{String(navigation.focused)}</output>}`,
  },
  {
    path: '../runtime/preferences/storage-notice',
    importer: workbench,
    contents:
      'export const PreferenceStorageNotice=()=>window.fixture.notice?<div role="alert">Saved settings need a retry</div>:null;',
  },
  {
    path: 'react-native',
    contents: `
export const Platform={get OS(){return window.fixture?.platform??'ios'},Version:'26.0'};
export const View=({children,style,accessibilityLabel})=><div aria-label={accessibilityLabel} style={style}>{children}</div>;export const Modal=({children})=><div role="dialog">{children}</div>;export const Pressable=({children,onPress,accessibilityLabel,accessibilityState})=><button aria-label={accessibilityLabel} aria-pressed={accessibilityState?.selected} onClick={onPress}>{children}</button>;
export const KeyboardAvoidingView=({children,enabled})=><div data-keyboard-avoidance={String(enabled)}>{children}</div>;export const ActivityIndicator=()=>null;
export const AppState={currentState:'active',addEventListener:(name,callback)=>{window.appStateListener=callback;return {remove(){delete window.appStateListener}}}};
window.setAppState=state=>{AppState.currentState=state;window.appStateListener?.(state)};
export const Keyboard={dismiss(){},metrics:()=>window.keyboardMetrics,addListener:(name,callback)=>{window.keyboardListeners[name]=event=>{if(name==='keyboardDidShow')window.keyboardMetrics=event.endCoordinates;if(name==='keyboardDidHide')window.keyboardMetrics=undefined;callback(event)};return {remove(){delete window.keyboardListeners[name]}}}};`,
  },
  {
    path: 'expo-router',
    contents: `
export const router={...Object.fromEntries(['push','replace','navigate','dismissTo','back'].map(method=>[method,(...args)=>window.routes.push({method,args})])),canGoBack:()=>!!window.fixture.canGoBack};
function Stack(){const Scene=window.WorkbenchScene;const Tabs=window.WorkbenchTabs;const Detail=window.WorkbenchDetailRoute;return window.fixture.detail?<Detail tab="tasks" bottomInset={window.fixture.bottomInset}><input aria-label="Retained draft" defaultValue="Keep this text"/></Detail>:window.fixture.sidebar?<Scene tab="tasks" sidebar/>:window.fixture.path.startsWith('/settings')?<Scene tab="settings"/>:<Tabs/>}Stack.Screen=()=>null;export {Stack};
export const usePathname=()=>window.fixture.path;export const useGlobalSearchParams=()=>({});export const useIsFocused=()=>true;`,
  },
  {
    path: 'expo',
    contents: `export const requireOptionalNativeModule=()=>({});export const requireNativeView=()=>({children,...props})=>{window.hardwareCommands=props;return <div>{children}</div>};`,
  },
  {
    path: 'expo-router/unstable-native-tabs',
    contents: `
import {Children} from 'react';
function NativeTabs({children,hidden,unstable_nativeProps,backgroundColor,blurEffect,disableTransparentOnScrollEdge}){const Scene=window.WorkbenchScene;return <><nav hidden={hidden} data-fill={backgroundColor} data-blur={blurEffect} data-solid-edge={disableTransparentOnScrollEdge} data-prominent={unstable_nativeProps?.ios?.prominentScreenKey}>{Children.toArray(children).filter(child=>!child.props.hidden).map(({props})=>{if(props.name==='compose')window.compose=props;return <button key={props.name} data-testid={props.testID} data-role={props.role} aria-label={props.accessibilityLabel??props.testID} disabled={props.disabled} onClick={()=>{props.listeners?.tabPress?.({data:{isPrevented:props.unstable_nativeProps?.preventNativeSelection??false}});if(!props.unstable_nativeProps?.preventNativeSelection)window.nativeSelections.push(props.name)}}>{props.testID}</button>})}</nav><Scene tab={window.fixture.path.startsWith('/settings')?'settings':'pulls'}/></>}
NativeTabs.Trigger=Object.assign(()=>null,{Icon:()=>null,Label:()=>null});export {NativeTabs};`,
  },
  {
    path: 'react-native-safe-area-context',
    contents:
      'export const SafeAreaProvider=({children})=><div data-route-safe-area>{children}</div>;export const SafeAreaView=({children,edges})=><div data-safe-edges={JSON.stringify(edges)}>{children}</div>;export const useSafeAreaInsets=()=>({top:97,bottom:83,right:0,left:0});',
  },
  {
    path: 'react-native-screens/experimental',
    contents:
      'export const SafeAreaView=({children,edges})=><div data-native-safe-area={JSON.stringify(edges)}>{children}</div>;',
  },
  {
    path: '../runtime/state/application-state',
    importer: workbench,
    contents: "export {useState as useApplicationState} from 'react';",
  },
  {
    path: '../runtime/preferences/app-preferences',
    importer: workbench,
    contents: `export const preferencesReady={then:resolve=>window.fixture.holdPreferences?window.preferenceWaiters.push(resolve):Promise.resolve().then(resolve)};export const readMobilePreferences=()=>{window.launchReads=(window.launchReads??0)+1;return {launchTab:window.fixture.launchTab??'tasks',carMode:window.fixture.car}};export const useMobilePreferenceStorage=()=>({error:window.fixture.notice?'Could not save':''});export const useCarMode=()=>window.fixture.car;export const useMobilePreferences=()=>({ready:true,browserWorkspaceEnabled:!!window.fixture.browser,terminalWorkspaceEnabled:!!window.fixture.terminal,unifiedWorkspaceEnabled:true,unifiedWorkspaceActive:true});`,
  },
  {
    path: '../runtime/connection/provider',
    importer: workbench,
    contents: 'export const useRuntime=()=>window.fixture.runtime;',
  },
  {
    path: '../runtime/connection/connection-status',
    importer: workbench,
    contents:
      'export const FloatingPills=({children})=><div>{children}</div>;export const ConnectionPill=()=>null;',
  },
  {
    path: './shortcuts',
    importer: workbench,
    contents: 'export const useShortcuts=()=>({input:null});',
  },
  {
    path: './extensions',
    importer: workbench,
    contents: `import {useNavigation} from '${root}apps/mobile/src/shell/navigation.tsx';import {useChromeInsets} from '${root}apps/mobile/src/ui/layout/chrome-insets.ts';const Scene=()=>{const navigation=useNavigation();return <div data-chrome={JSON.stringify(useChromeInsets())}><span>Collection content</span><button onClick={()=>navigation.navigate('tasks','thread','b')}>Open sidebar thread</button></div>};export const createMobileExtensions=()=>({host:{dispose(){}},view:async()=>Scene});`,
  },
  {
    path: '../tasks/creation/new-task',
    importer: workbench,
    contents: 'export const NewTask=()=>null;',
  },
  {
    path: '../runtime/connection/creation-target',
    importer: workbench,
    contents: 'export const CreationTarget=()=>null;',
  },
  {
    path: '../tasks/list/task-list-view',
    importer: workbench,
    contents: 'export const TaskListViewProvider=({children})=>children;',
  },
  {
    path: '../ui/controls/icon-assets',
    importer: workbench,
    contents: 'export const iconAssets={};',
  },
  {
    path: '../ui/controls/icon-button',
    importer: workbench,
    contents:
      'export const IconButton=({label,onPress,disabled})=><button aria-label={label} disabled={disabled} onClick={onPress}>{label}</button>;',
  },
  {
    path: '../ui/content/text',
    importer: root + 'apps/mobile/src/shell/',
    contents: 'export const Text=({children})=><span>{children}</span>;',
  },
  {
    path: '../ui/theme',
    importer: root + 'apps/mobile/src/shell/',
    contents: theme,
  },
  { path: '../theme', importer: root + 'apps/mobile/src/ui/layout/', contents: theme },
]
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';
import {Workbench,WorkbenchScene,WorkbenchTabs,WorkbenchDetailRoute} from './apps/mobile/src/shell/workbench.tsx';
import {unstable_settings} from './apps/mobile/src/app/(tabs)/_layout.tsx';window.tabSettings=unstable_settings;
window.preferenceWaiters=[];
window.WorkbenchScene=WorkbenchScene;window.WorkbenchTabs=WorkbenchTabs;window.WorkbenchDetailRoute=WorkbenchDetailRoute;window.routes=[];window.nativeSelections=[];window.keyboardListeners={};
window.fixture={path:'/pulls',platform:'ios',car:false,runtime:{ready:true,activeId:'a',profiles:[{id:'a'}],overviews:[{profile:{id:'a'},connected:true,snapshot:{artifactsEnabled:true}}]}};
function App(){const [version,setVersion]=useState(0);window.updateFixture=changes=>{window.fixture={...window.fixture,...changes};setVersion(v=>v+1)};return <Workbench key={window.fixture.platform+':'+(window.fixture.mount??0)}/>}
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
  stubs,
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const settings = await page.evaluate(() => window.tabSettings)
  const configuredContext = (key) => ({
    ...routeContext(key),
    ...(key === './(tabs)/_layout.tsx' ? { unstable_settings: settings } : {}),
  })
  configuredContext.keys = routeContext.keys
  const configuredTree = getRoutes(configuredContext, {
    ignoreEntryPoints: true,
    importMode: 'lazy',
  })
  assert.equal(
    getValidInitialRouteName(configuredTree.children.find((route) => route.route === '(tabs)')),
    '(tasks)',
    'Native tabs must start on the thread list instead of the compose redirect',
  )
  await page.getByText('Collection content', { exact: true }).waitFor()
  const navigation = page.getByRole('navigation')
  const tabBar = () =>
    navigation.evaluate(({ dataset: { fill, blur, solidEdge } }) => ({ fill, blur, solidEdge }))
  assert.deepEqual(
    await tabBar(),
    { fill: undefined, blur: undefined, solidEdge: 'false' },
    'UIKit draws the Liquid Glass tab bar',
  )
  assert.equal(
    await page.getByLabel('Link navigation host').textContent(),
    'true',
    'Global link previews have the active tab navigation host',
  )
  const nativeInsets = () =>
    page
      .locator('[data-native-safe-area]')
      .evaluateAll((nodes) => nodes.map((node) => JSON.parse(node.dataset.nativeSafeArea)))
  const chrome = () =>
    page.locator('[data-chrome]').evaluate((node) => JSON.parse(node.dataset.chrome))
  const routeEdges = () =>
    page
      .locator('[data-safe-edges]')
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.safeEdges))
  const underBars = [{ left: true, right: true, bottom: false }, { bottom: false }]
  assert.deepEqual(await nativeInsets(), underBars, 'Collections run under the floating bars')
  assert.deepEqual(await routeEdges(), ['[]', '[]'])
  assert.deepEqual(await chrome(), { top: 97, bottom: 83 })
  await page.evaluate(() => window.updateFixture({ notice: true }))
  const notice = page.getByRole('alert')
  assert.equal(
    await notice.evaluate((node) => node.parentElement.style.paddingTop),
    '97px',
    'Storage recovery notices stay below the floating header',
  )
  assert.deepEqual(await chrome(), { top: 0, bottom: 83 }, 'The notice already clears the header')
  await page.evaluate(() => window.updateFixture({ notice: false }))
  // Both accessibility settings keep solid bars, with all content laid out between them.
  for (const setting of ['highContrast', 'reduceTransparency']) {
    await page.evaluate((setting) => window.updateFixture({ [setting]: true }), setting)
    assert.deepEqual(await tabBar(), { fill: '#141419', blur: 'none', solidEdge: 'true' })
    assert.deepEqual(await nativeInsets(), [
      { left: true, right: true, bottom: false },
      { bottom: true },
    ])
    assert.deepEqual(await routeEdges(), ['[]', '["top"]'])
    assert.deepEqual(await chrome(), { top: 0, bottom: 0 })
    await page.evaluate((setting) => window.updateFixture({ [setting]: false }), setting)
  }
  assert.deepEqual(await chrome(), { top: 97, bottom: 83 })
  const plus = page.getByRole('button', { name: 'New thread', exact: true })
  assert.equal(await page.locator('nav').getAttribute('data-prominent'), 'compose')
  assert.equal(await plus.getAttribute('data-role'), 'search')
  // Expo maps Trigger.role to systemItem. RNScreens now needs its separate native
  // role to create UISearchTab, plus automatic activation for detachment on iOS 27.
  assert.deepEqual(
    await page.evaluate(() => window.compose.unstable_nativeProps.ios),
    { role: 'search', automaticallyActivatesSearch: true },
    'The plus uses the detached native action rather than a regular collection tab',
  )
  assert.equal(await page.locator('nav button').count(), 3)
  assert.equal(await page.getByTestId('Tab Browser').count(), 0)
  assert.equal(await page.getByTestId('Tab Terminal').count(), 0)
  await page.evaluate(() => window.updateFixture({ browser: true, terminal: true }))
  await page.getByTestId('Tab Browser').waitFor()
  await page.getByTestId('Tab Terminal').waitFor()
  assert.equal(await page.locator('nav button').count(), 5)
  await page.getByTestId('Tab Browser').click()
  await page.getByTestId('Tab Terminal').click()
  assert.deepEqual(await page.evaluate(() => window.nativeSelections), ['browser', 'terminal'])
  await page.evaluate(() => window.updateFixture({ path: '/terminal' }))
  await plus.click()
  await page.evaluate(() =>
    window.hardwareCommands.onCommand({ nativeEvent: { command: 'newThread' } }),
  )
  assert.deepEqual(
    await page.evaluate(() => window.routes.splice(0)),
    Array.from({ length: 2 }, () => ({ method: 'push', args: ['/new', { withAnchor: true }] })),
  )
  await page.evaluate(() => {
    window.nativeSelections = []
    window.updateFixture({ path: '/pulls', car: true })
  })
  await page.getByTestId('Tab Browser').waitFor({ state: 'detached' })
  await page.getByTestId('Tab Terminal').waitFor({ state: 'detached' })
  await page.evaluate(() => window.updateFixture({ car: false, browser: false, terminal: false }))

  assert.equal(await page.locator('nav button[data-testid="Tab More"]').count(), 0)
  await plus.click()
  assert.deepEqual(await page.evaluate(() => window.routes), [
    { method: 'push', args: ['/new', { withAnchor: true }] },
  ])
  assert.deepEqual(await page.evaluate(() => window.nativeSelections), [])
  assert.equal(await page.evaluate(() => window.fixture.path), '/pulls')
  assert.ok(
    (await page.evaluate(() => window.hardwareCommands.enabledCommands)).includes('newThread'),
  )
  await page.evaluate(() =>
    window.hardwareCommands.onCommand({ nativeEvent: { command: 'newThread' } }),
  )
  assert.equal(await page.evaluate(() => window.routes.length), 2)
  await page.evaluate(() => window.routes.pop())
  await page.evaluate(() => window.updateFixture({ path: '/settings' }))
  await page.locator('nav').waitFor({ state: 'detached' })
  assert.equal(await page.locator('nav').count(), 0, 'Settings opens outside the tab bar')
  await page.getByText('Collection content', { exact: true }).waitFor()
  assert.deepEqual(
    await nativeInsets(),
    underBars,
    'Menu destinations outside tabs run under the header and home indicator too',
  )
  await page.evaluate(() => window.updateFixture({ path: '/pulls' }))
  await plus.click()
  assert.equal(await page.evaluate(() => window.routes.length), 2)
  await page.evaluate(() => window.updateFixture({ car: false }))
  await page.evaluate(() =>
    window.updateFixture({
      runtime: {
        ...window.fixture.runtime,
        overviews: [{ profile: { id: 'a' }, connected: false }],
      },
    }),
  )
  await page.waitForFunction(() => document.querySelector('[aria-label="New thread"]').disabled)
  await page.evaluate(() => window.compose.listeners.tabPress({ data: { isPrevented: true } }))
  assert.equal(await page.evaluate(() => window.routes.length), 2)
  assert.ok(
    !(await page.evaluate(() => window.hardwareCommands.enabledCommands)).includes('newThread'),
  )
  await page.evaluate(() =>
    window.keyboardListeners.keyboardDidShow({ endCoordinates: { height: 300, screenY: 500 } }),
  )
  await plus.waitFor({ state: 'hidden' })
  assert.deepEqual(
    await nativeInsets(),
    [{ left: true, right: true, bottom: false }, { bottom: false }],
    'Keyboard avoidance owns the collection bottom while the keyboard is visible',
  )
  await page.evaluate(() => window.keyboardListeners.keyboardDidHide())
  await plus.waitFor({ state: 'visible' })
  const keyboardEnabled = () =>
    page.locator('[data-keyboard-avoidance]').getAttribute('data-keyboard-avoidance')
  // The empty shortcut input can report screenY=0. RN's padding calculation would
  // otherwise use the whole viewport as keyboard height and hide the navigator.
  await page.evaluate(() =>
    window.keyboardListeners.keyboardWillShow({ endCoordinates: { height: 0, screenY: 0 } }),
  )
  assert.equal(await keyboardEnabled(), 'false')
  await plus.waitFor({ state: 'visible' })
  await page.evaluate(() =>
    window.keyboardListeners.keyboardWillShow({ endCoordinates: { height: 300, screenY: 500 } }),
  )
  await plus.waitFor({ state: 'hidden' })
  assert.equal(await keyboardEnabled(), 'true')
  await page.evaluate(() => window.setAppState('background'))
  await plus.waitFor({ state: 'visible' })
  assert.equal(await keyboardEnabled(), 'false')
  await page.evaluate(() => {
    window.keyboardListeners.keyboardDidShow({ endCoordinates: { height: 300, screenY: 500 } })
    window.setAppState('active')
  })
  await page.waitForFunction(
    () => document.querySelector('[data-keyboard-avoidance]').dataset.keyboardAvoidance === 'true',
  )
  assert.equal(
    await keyboardEnabled(),
    'true',
    'Resume restores avoidance when the keyboard appeared before activation',
  )
  await page.evaluate(() =>
    window.keyboardListeners.keyboardDidShow({ endCoordinates: { height: 0, screenY: 0 } }),
  )
  assert.equal(await keyboardEnabled(), 'false')
  await plus.waitFor({ state: 'visible' })
  await page.evaluate(() =>
    window.updateFixture({
      platform: 'android',
      runtime: {
        ...window.fixture.runtime,
        overviews: [
          { profile: { id: 'a' }, connected: true, snapshot: { artifactsEnabled: true } },
        ],
      },
    }),
  )
  await page.getByText('Collection content', { exact: true }).waitFor()
  assert.equal(await page.locator('nav button').count(), 2, 'Android keeps Tasks and PRs')
  assert.equal(await page.locator('nav').getByRole('button', { name: 'New thread' }).count(), 0)
  await page.evaluate(() => window.updateFixture({ terminal: true, path: '/terminal' }))
  await page.getByTestId('Tab Terminal').waitFor()
  await plus.click()
  assert.equal(await page.evaluate(() => window.routes.length), 3)
  assert.deepEqual(await page.evaluate(() => window.routes.at(-1)), {
    method: 'push',
    args: ['/new', { withAnchor: true }],
  })
  await page.evaluate(() => window.updateFixture({ sidebar: true, path: '/thread/a/old' }))
  await page.waitForFunction(
    () =>
      JSON.parse(document.querySelector('[data-native-safe-area]').dataset.nativeSafeArea).top ===
      false,
  )
  assert.deepEqual(await chrome(), { top: 0, bottom: 0 })
  assert.deepEqual(
    await nativeInsets(),
    [{ top: false, left: true, right: true, bottom: false }, { bottom: false }],
    'The expanded sidebar keeps the top inset already applied by its pane',
  )
  await page.getByRole('button', { name: 'Open sidebar thread', exact: true }).click()
  assert.equal(await page.evaluate(() => window.routes.at(-1).method), 'replace')
  assert.deepEqual(await page.evaluate(() => window.routes.at(-1).args[0].params), {
    runtimeId: 'b',
    taskId: 'thread',
  })
  await page.evaluate(() => window.updateFixture({ path: '/' }))
  await page.getByRole('button', { name: 'Open sidebar thread', exact: true }).click()
  assert.equal(await page.evaluate(() => window.routes.at(-1).method), 'navigate')
  await page.evaluate(() => window.updateFixture({ platform: 'ios' }))
  await page.waitForFunction(
    () => JSON.parse(document.querySelector('[data-chrome]')?.dataset.chrome ?? '{}').bottom,
  )
  assert.deepEqual(
    await chrome(),
    { top: 0, bottom: 83 },
    'An iPad sidebar is already below the status bar but still runs under the tab bar',
  )
  // Ordinary launches stay on the list. Explicit launch preferences and deep links retain routing.
  let mount = 0
  for (const scenario of [
    { path: '/', launchTab: 'tasks', car: false, expected: [] },
    {
      path: '/',
      launchTab: 'pulls',
      car: false,
      expected: [{ method: 'replace', args: ['/pulls'] }],
    },
    {
      path: '/',
      launchTab: 'issues',
      car: false,
      expected: [{ method: 'replace', args: ['/issues'] }],
    },
    {
      path: '/',
      launchTab: 'jobs',
      car: false,
      expected: [{ method: 'replace', args: ['/settings/automations'] }],
    },
    { path: '/', launchTab: 'pulls', car: true, expected: [] },
    { path: '/thread/a/old', launchTab: 'pulls', car: false, expected: [] },
  ]) {
    const reads = await page.evaluate(() => window.launchReads)
    await page.evaluate(
      ({ scenario, mount }) => {
        window.routes = []
        window.updateFixture({ ...scenario, platform: 'ios', sidebar: false, mount })
      },
      { scenario, mount: ++mount },
    )
    await page.waitForFunction((reads) => window.launchReads > reads, reads)
    assert.deepEqual(await page.evaluate(() => window.routes), scenario.expected)
  }
  // Neither a notification route nor a Quick AI link should lose to delayed preferences.
  for (const routed of [true, false]) {
    const reads = await page.evaluate(() => window.launchReads)
    await page.evaluate((mount) => {
      window.routes = []
      window.updateFixture({
        path: '/',
        launchTab: 'pulls',
        car: false,
        platform: 'ios',
        sidebar: false,
        holdPreferences: true,
        mount,
      })
    }, ++mount)
    await page.waitForFunction(() => window.preferenceWaiters.length)
    await page.evaluate((routed) => {
      if (routed) window.updateFixture({ path: '/thread/a/question' })
      else window.receiveLink({ url: 'dovo://quick-ai?question=Review+draft' })
    }, routed)
    if (!routed)
      assert.deepEqual(await page.evaluate(() => window.launcherTarget), {
        mode: 'ai',
        question: 'Review draft',
      })
    await page.evaluate(() => {
      window.fixture.holdPreferences = false
      window.preferenceWaiters.splice(0).forEach((resolve) => resolve())
    })
    await page.waitForFunction((reads) => window.launchReads > reads, reads)
    assert.deepEqual(await page.evaluate(() => window.routes), [])
  }
  await page.evaluate(() => window.updateFixture({ detail: true, bottomInset: 'fixed' }))
  const draft = page.getByRole('textbox', { name: 'Retained draft' })
  await draft.fill('Unsaved draft')
  assert.equal(await draft.locator('xpath=ancestor::*[@data-route-safe-area]').count(), 1)
  assert.deepEqual(await nativeInsets(), [{ left: true, right: true, bottom: true }])
  await page.evaluate(() => window.updateFixture({ bottomInset: 'scroll', highContrast: true }))
  assert.deepEqual(await nativeInsets(), [{ left: true, right: true, bottom: true }])
  await page.evaluate(() => window.updateFixture({ highContrast: false }))
  assert.deepEqual(await nativeInsets(), [{ left: true, right: true, bottom: false }])
  await page.evaluate(() => window.updateFixture({ bottomInset: undefined }))
  assert.deepEqual(
    await nativeInsets(),
    [{ left: true, right: true, bottom: false }],
    'Composer and preview routes own their bottom inset, including when the header hides',
  )
  assert.equal(
    await draft.inputValue(),
    'Unsaved draft',
    'Inset and accessibility changes preserve the editor',
  )
  await page.evaluate(() => {
    window.keyboardListeners.keyboardWillShow({ endCoordinates: { height: 300, screenY: 500 } })
    window.setAppState('inactive')
    window.setAppState('background')
  })
  await page.waitForFunction(
    () => document.querySelector('[data-keyboard-avoidance]').dataset.keyboardAvoidance === 'false',
  )
  await page.evaluate(() => {
    window.setAppState('active')
    window.keyboardListeners.keyboardWillShow({ endCoordinates: { height: 0, screenY: 0 } })
  })
  assert.equal(await keyboardEnabled(), 'false')
  assert.equal(
    await draft.inputValue(),
    'Unsaved draft',
    'Sleep and wake must keep the open composer mounted',
  )
  assert.deepEqual(errors, [])
  console.log(
    'Mobile New thread: trailing native action, preserved tab, offline guard, keyboard hiding, no More tab and Android floating action, Liquid Glass insets and solid accessibility bars pass. Native controls use browser adapters.',
  )
} finally {
  await browser.close()
}
