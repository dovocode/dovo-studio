import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const mocks = {
  'react-native-view-shot': `export const captureRef=async()=>"c2NyZWVu";`,
  './screenshot-attachment': `export const useScreenshotAttachment=()=>({editor:null,error:'',busy:false,attach:async()=>{}});`,
  'expo-router': 'export const router={push:path=>window.settingsRoute=path};',
  'react-native-screens/experimental': `export {View as SafeAreaView} from 'react-native';`,
  'react-native': `
    const flat=style=>Array.isArray(style)?Object.assign({},...style.map(flat)):style??{};
    const css=style=>{const value=flat(style);return {...value,paddingLeft:value.paddingHorizontal,paddingRight:value.paddingHorizontal,paddingTop:value.paddingVertical,paddingBottom:value.paddingVertical}};
    export const View=({children,testID,style})=><div data-testid={testID} style={{display:'flex',flexDirection:'column',flexShrink:0,boxSizing:'border-box',...css(style)}}>{children}</div>;
    export const StyleSheet={hairlineWidth:1,create:styles=>styles};
    export const useWindowDimensions=()=>({width:innerWidth,fontScale:window.fontScale??1});
    export const Pressable=({children,onPress,disabled,accessibilityLabel,style})=><button disabled={disabled} aria-label={accessibilityLabel} onClick={onPress} style={{display:'flex',flexDirection:'column',flexShrink:0,boxSizing:'border-box',border:0,padding:0,background:'transparent',textAlign:'left',...css(typeof style==='function'?style({pressed:false}):style)}}>{typeof children==='function'?children({pressed:false}):children}</button>;
    export const Image=View;export const Platform={OS:"web"};
    export const ScrollView=View;
    export const AppState={currentState:'active',addEventListener:()=>({remove(){}})};
    export const Keyboard={isVisible:()=>false,addListener:()=>({remove(){}})};
    export const Alert={alert:(title,message,actions)=>actions.find(action=>action.style==='destructive')?.onPress()};
  `,
  'expo-crypto': `export const randomUUID=()=> 'host-new';`,
  '../runtime/connection/provider': `export const useRuntime=()=>window.runtime;`,
  '../runtime/preferences/settings-target': `export const useSettingsDraft=()=>{};`,
  '../runtime/state/application-state': `export {useState as useApplicationState} from 'react';`,
  '../ui/content/text': `export const Text=({children,accessibilityRole,style})=><span role={accessibilityRole} style={{fontSize:17*(window.fontScale??1),...(Array.isArray(style)?Object.assign({},...style):style)}}>{children}</span>;`,
  '../ui/controls/icon': `export const Icon=()=>null;`,
  '../ui/theme': `export const useTheme=()=>({styles:{},colors:{}});`,
  '../ui/layout/surface': `export {View as Surface} from 'react-native';`,
  '../ui/layout/screen-header': `export const ScreenHeader=({title})=><h1>{title}</h1>;`,
  '../ui/controls/switch': `export const Switch=({value,onValueChange,disabled,accessibilityLabel})=><input aria-label={accessibilityLabel} type="checkbox" checked={value} disabled={disabled} onChange={e=>onValueChange(e.target.checked)}/>;`,
  './settings-theme': `export const useSettingsTheme=()=>({styles:{},colors:{surface:'#fff',border:'#ddd'}});export const SettingsPage=({children})=>children;export const SettingsSheet=({children,onClose})=><div>{children}<button onClick={onClose}>Close actions</button></div>;`,
  './settings-controls': `
    export const SettingsAction=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;
    export const SettingsField=({label,value,onChangeText,editable})=><label>{label}<input aria-label={label} value={value} disabled={!editable} onChange={e=>onChangeText(e.target.value)}/></label>;
    export const SettingsChoice=({label,value,items,onChange,disabled})=><label>{label}<select aria-label={label} disabled={disabled} value={value} onChange={e=>onChange(e.target.value)}>{items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>;
  `,
}

Object.assign(mocks, {
  '../../ui/controls/switch': mocks['../ui/controls/switch'],
  '../../runtime/connection/provider': mocks['../runtime/connection/provider'],
  '../../runtime/state/application-state': mocks['../runtime/state/application-state'],
  '../../shell/navigation': `export const useNavigation=()=>({focused:true});`,
  '../../ui/content/text': mocks['../ui/content/text'],
  '../../ui/controls/icon': mocks['../ui/controls/icon'],
  '../../ui/layout/surface': `export {View as Surface} from 'react-native';`,
  '../../screens/settings-theme': mocks['./settings-theme'],
  '../../screens/settings-controls': mocks['./settings-controls'],
  '../../ui/theme': `export const useTheme=()=>({styles:{},colors:{}});`,
  '../../ui/controls/action': mocks['./settings-controls'] + 'export const Action=SettingsAction;',
  '../../ui/controls/field': mocks['./settings-controls'] + 'export const Field=SettingsField;',
  '../../ui/controls/choice': mocks['./settings-controls'] + 'export const Choice=SettingsChoice;',
  '../../ui/controls/icon-button': `export const IconButton=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;`,
  '../../ui/controls/use-action': `import {useRef,useState} from 'react';import {Effect} from 'effect';export function useAction(){const [busy,setBusy]=useState(false),[error,setError]=useState('');const lock=useRef(false);return {busy,error,act:work=>{if(lock.current)return;lock.current=true;setBusy(true);setError('');Promise.resolve().then(work).then(result=>Effect.isEffect(result)?Effect.runPromise(result):result).catch(error=>setError(error.message)).finally(()=>{lock.current=false;setBusy(false)})}}}`,
  '../../runtime/state/native-effect': `import {Effect} from 'effect';export const mobileWorkflow=Effect.gen;export const nativeEffect=work=>Effect.tryPromise({try:()=>Promise.resolve(work()),catch:error=>error});`,
  '@dovo/client-runtime': `import {Effect} from 'effect';export const runClientEffect=Effect.runPromise;`,
  '../../ui/content/open-link': `export const openAppLink=async()=>{};export const useOpenAppLink=()=>openAppLink;`,
  'react-native-webview': `export const WebView=()=>null;`,
  './remote-browser': `export const RemoteBrowser=props=>{window.liveDeviceProps=props;return <div>Live device</div>};`,
  './physical-controls': `export const PhysicalControls=()=> <div>Physical iOS controls</div>;`,
  '../list/mobile-quick-unlock-sheet': `export const MobileQuickUnlockSheet=()=>null;`,
})

const result = await build({
  stdin: {
    contents: `
      import React from 'react';import {createRoot} from 'react-dom/client';
      import {DeviceHostSettings} from './src/screens/device-host-settings';
      import {DevicesPane} from './src/tasks/preview/browser-pane';
      import {Effect} from 'effect';
      import {decode,runtimeRequest} from '@dovo/protocol';
      const profile={id:'current',name:'Current runtime',connection:{address:'http://runtime-a:3000',token:'current-secret-123456789'}};
      const destination={id:'remote',name:'Mac mini',connection:{address:'http://mac-mini:3000',token:'destination-secret-123456789'}};
      let settings={hosts:[],revision:0};window.operations=[];window.failRead=false;window.deferTest=false;
      window.fetch=async(url,options)=>{
        new Request(url,options);
        if(window.failRead)return Response.json({error:'Cannot load hosts'},{status:500});
        return Response.json(settings);
      };
      const request=async(path,input,schema,method)=>{
        window.operations.push({path,input,method});
        if(path==='/api/previews/devices')return {devices:window.previewDevices,diagnostics:[],host:'runtime-a'};
        if(path==='/api/previews/action'||path==='/api/device-hosts/forward/stop')return {ok:true};
        if(path==='/api/device-hosts/install'){if(window.installFailure)throw new Error('Install failed destination-secret-123456789');return {ok:true}}
        if(path==='/api/device-hosts/forward')return {ok:true,id:'forward-1',url:'http://127.0.0.1:4000',expiresAt:new Date(Date.now()+600000).toISOString()};
        if(method==='GET')return runtimeRequest(profile.connection,profile.connection.address,path,input,schema,method);
        if(path.endsWith('/test')){if(window.testFailure)return {ok:false,checks:[{name:'Pairing',ok:false,message:'Pairing failed destination-secret-123456789'}]};if(window.deferTest)return new Promise(resolve=>window.finishTest=()=>resolve({ok:true,checks:[{name:'SSH',ok:true,message:'Ready'}]}));return {ok:true,checks:[{name:'SSH',ok:true,message:'Ready'},{name:'devices',ok:false,message:'No devices connected'}]}}
        if(input.revision!==settings.revision)throw new Error('Settings changed elsewhere');
        settings={...input,revision:settings.revision+1,hosts:input.hosts.map(({token,...host})=>({...host,hasToken:!!token || !!settings.hosts.find(saved=>saved.id===host.id)?.hasToken}))};
        return decode(schema,settings);
      };
      window.runtime={profile,profiles:[profile,destination],overviews:[profile,destination].map(entry=>({profile:entry,connected:true,snapshot:null})),connected:true,read:request,call:request};
      window.runtime.callEffect=(...args)=>Effect.tryPromise({try:()=>request(...args),catch:error=>error});
      window.previewDevices=[
        {id:'remote:host-ios:ios:uuid',hostId:'host-ios',hostName:'Mac devices',name:'iPhone simulator',platform:'ios',kind:'simulator',state:'booted',runtime:'ios'},
        {id:'remote:host-android:android:avd',hostId:'host-android',hostName:'Android host',name:'Pixel emulator',platform:'android',kind:'simulator',state:'stopped',runtime:'android'},
        {id:'remote:host-ios:physical-ios:phone',hostId:'host-ios',hostName:'Mac devices',name:'USB iPhone',platform:'ios',kind:'physical',state:'booted',runtime:'ios'},
        {id:'remote:host-android:physical-android:phone',hostId:'host-android',hostName:'Android host',name:'USB Pixel',platform:'android',kind:'physical',state:'booted',runtime:'android'},
      ];
      const root=createRoot(document.getElementById('app'));window.render=()=>root.render(window.screen==='previews'?<DevicesPane taskId='task-1' expanded={false} onExpand={()=>{}}/>:<DeviceHostSettings/>);
      window.setHub=enabled=>{settings.enabled=enabled};window.changeRemote=()=>{settings.hosts[0].name='Changed elsewhere';settings.revision++};window.render();
    `,
    resolveDir: root + 'apps/mobile/',
    loader: 'tsx',
  },
  plugins: [
    {
      name: 'native-mocks',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) => {
          if (Object.hasOwn(mocks, path)) return { path, namespace: 'mock' }
          if (path === '@dovo/protocol') return { path: root + 'packages/protocol/src/index.ts' }
        })
        builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: root + 'apps/mobile/',
        }))
      },
    },
  ],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error(error)
  })
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: result.outputFiles[0].text })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const setHubEnabled = async (enabled) => {
    const toggle = page.getByLabel('Enable Device Hub')
    if ((await toggle.isChecked()) !== enabled) await toggle.click()
    await page.waitForFunction((enabled) => {
      const toggle = document.querySelector('input[aria-label="Enable Device Hub"]')
      return toggle.checked === enabled && !toggle.disabled
    }, enabled)
  }
  await page.getByLabel('Enable Device Hub').waitFor()
  await page.setViewportSize({ width: 320, height: 740 })
  for (const fontScale of [1, 2]) {
    await page.evaluate((scale) => {
      window.fontScale = scale
      window.render()
    }, fontScale)
    await page.waitForFunction((scale) => {
      const row = document.querySelector('input[aria-label="Enable Device Hub"]').parentElement
      return getComputedStyle(row).flexDirection === (scale >= 1.5 ? 'column' : 'row')
    }, fontScale)
    const geometry = await page.getByLabel('Enable Device Hub').evaluate((toggle) => {
      const row = toggle.parentElement,
        label = row.querySelector('span')
      const bounds = row.getBoundingClientRect(),
        text = label.getBoundingClientRect()
      const control = toggle.getBoundingClientRect(),
        style = getComputedStyle(row)
      return {
        padding: style.paddingLeft,
        height: bounds.height,
        contained:
          text.left >= bounds.left + 16 &&
          text.right <= bounds.right - 16 &&
          control.left >= bounds.left + 16 &&
          control.right <= bounds.right - 16,
      }
    })
    assert.equal(geometry.padding, '16px')
    assert.ok(geometry.height >= 48)
    assert.ok(geometry.contained, `Device Hub contents escape row at ${fontScale}x text`)
  }
  await page.evaluate(() => {
    window.fontScale = 1
    window.render()
  })
  await page.setViewportSize({ width: 1280, height: 800 })
  assert.equal(await page.getByLabel('Enable Device Hub').isChecked(), false)
  assert.equal(await button('Add device host').count(), 0)
  await setHubEnabled(true)
  await button('Add device host').click()
  await page.getByLabel('Device host name').fill('Remote Mac')
  await page.getByLabel('Paired destination computer').selectOption('remote')
  await page.getByLabel('SSH host', { exact: true }).fill('mac-mini.local')
  await page.getByLabel('SSH user', { exact: true }).fill('dominic')
  assert.equal(await page.getByLabel('Allow agent access to device host').isChecked(), false)
  assert.equal(await button('Save device host').isDisabled(), true)
  await page.evaluate(() => {
    window.testFailure = true
  })
  await button('Test connection & readiness').click()
  await page.getByText('Pairing failed [redacted]', { exact: true }).waitFor()
  assert.equal(await button('Save device host').isDisabled(), true)
  await page.evaluate(() => {
    window.testFailure = false
  })
  await button('Test connection & readiness').click()
  await button('Save device host').waitFor({ state: 'visible' })
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('button')].find(
        (button) => button.textContent === 'Save device host',
      ).disabled,
  )
  await setHubEnabled(false)
  await page.getByLabel('Device host name').waitFor({ state: 'hidden' })
  await setHubEnabled(true)
  assert.equal(await page.getByLabel('Device host name').inputValue(), 'Remote Mac')
  assert.equal(await button('Save device host').isDisabled(), false)
  await page.getByLabel('SSH port').fill('2222')
  assert.equal(await button('Save device host').isDisabled(), true)
  await button('Test connection & readiness').click()
  await button('Save device host').click()
  await button('Remote Mac').waitFor()
  const saved = await page.evaluate(
    () =>
      window.operations
        .filter((op) => op.path === '/api/device-hosts' && op.method !== 'GET')
        .at(-1).input,
  )
  assert.equal(saved.enabled, true)
  assert.equal(saved.revision, 3)
  assert.equal(saved.hosts[0].token, 'destination-secret-123456789')
  assert.equal(saved.hosts[0].sshPort, 2222)
  assert.equal(saved.hosts[0].agentAccess, false)
  assert.equal((await page.locator('body').innerText()).includes('destination-secret'), false)
  await page.getByLabel('Default device host').selectOption('host-new')
  await page.waitForFunction(() =>
    window.operations.some((op) => op.input?.defaultHostId === 'host-new'),
  )
  await setHubEnabled(false)
  assert.equal(await button('Remote Mac').count(), 0)
  await setHubEnabled(true)
  await button('Remote Mac').waitFor()
  assert.equal(await page.getByLabel('Default device host').inputValue(), 'host-new')
  const toggled = await page.evaluate(
    () =>
      window.operations
        .filter((op) => op.path === '/api/device-hosts' && op.method !== 'GET')
        .at(-1).input,
  )
  assert.equal(toggled.hosts[0].name, 'Remote Mac')
  assert.equal(toggled.enabled, true)
  assert.equal(toggled.hosts[0].token, undefined)
  await button('Remote Mac').click()
  await page.getByLabel('Device host name').fill('My draft')
  await button('Test connection & readiness').click()
  await page.evaluate(() => window.changeRemote())
  await button('Save device host').click()
  await page.getByText('Device hosts changed elsewhere.', { exact: false }).waitFor()
  assert.equal(await page.getByLabel('Device host name').inputValue(), 'My draft')
  assert.equal(await button('Save device host').isDisabled(), true)
  // A late successful readiness result after disconnect must not enable save.
  await page.evaluate(() => {
    window.deferTest = true
  })
  await button('Test connection & readiness').click()
  assert.equal(await page.getByLabel('SSH host', { exact: true }).isDisabled(), true)
  await page.evaluate(() => {
    window.runtime.connected = false
    window.runtime.error = 'Timed out'
    window.render()
  })
  await page.getByText('This computer is offline.', { exact: false }).waitFor()
  await page.evaluate(() => window.finishTest())
  await page.evaluate(() => {
    window.runtime.connected = true
    window.runtime.error = null
    window.deferTest = false
    window.render()
  })
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('input')].find(
        (input) => input.getAttribute('aria-label') === 'SSH host',
      ).disabled,
  )
  assert.equal(await button('Save device host').isDisabled(), true)
  assert.equal(await page.getByLabel('Device host name').inputValue(), 'My draft')
  await button('Cancel editing').click()
  await button('Changed elsewhere').click()
  await button('Remove device host').click()
  await page.getByText('No remote device hosts yet.', { exact: false }).waitFor()
  const removed = await page.evaluate(
    () =>
      window.operations
        .filter((op) => op.path === '/api/device-hosts' && op.method !== 'GET')
        .at(-1).input,
  )
  assert.deepEqual(removed.hosts, [])
  assert.equal(removed.defaultHostId, undefined)
  await page.evaluate(() => {
    window.failRead = true
    window.runtime.connected = false
    window.runtime.error = 'Timed out'
    window.render()
  })
  await page.getByText('This computer is offline.', { exact: false }).waitFor()
  await page.evaluate(() => {
    window.runtime.connected = true
    window.runtime.error = null
    window.render()
  })
  await page.getByText('Cannot load hosts', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.failRead = false
  })
  await button('Retry device host settings').click()
  await button('Add device host').waitFor()
  await page.evaluate(() => {
    window.setHub(false)
    window.screen = 'previews'
    window.render()
  })
  await button('Enable in Device previews settings').waitFor()
  assert.equal(
    await page.evaluate(
      () => window.operations.filter((op) => op.path === '/api/previews/devices').length,
    ),
    0,
  )
  await button('Enable in Device previews settings').click()
  assert.equal(await page.evaluate(() => window.settingsRoute), '/settings/device-hosts')
  await page.evaluate(() => window.setHub(true))
  await button('Refresh devices').click()
  await page.waitForFunction(() =>
    window.operations.some((op) => op.path === '/api/previews/devices'),
  )
  const discovery = await page.evaluate(() =>
    window.operations.findIndex((op) => op.path === '/api/previews/devices'),
  )
  assert.equal(
    await page.evaluate((index) => window.operations[index - 1].path, discovery),
    '/api/device-hosts',
  )
  const ios = page.getByTestId('Simulator remote:host-ios:ios:uuid')
  const android = page.getByTestId('Simulator remote:host-android:android:avd')
  const phone = page.getByTestId('Simulator remote:host-android:physical-android:phone')
  await ios.waitFor()
  assert.match(await ios.innerText(), /Mac devices/)
  assert.match(await android.innerText(), /Android emulator/)
  assert.equal(await phone.getByRole('button', { name: 'Device controls' }).count(), 0)
  assert.equal(await phone.getByRole('button', { name: 'Start', exact: true }).count(), 0)
  await android.getByRole('button', { name: 'Start', exact: true }).click()
  await page.waitForFunction(() => window.operations.some((op) => op.input?.action === 'boot'))
  const boot = await page.evaluate(
    () => window.operations.find((op) => op.input?.action === 'boot').input,
  )
  assert.equal(boot.id, 'remote:host-android:android:avd')
  assert.equal(boot.hostId, 'host-android')
  await ios.getByRole('button', { name: 'Live preview', exact: true }).click()
  await page.getByText('Live device', { exact: true }).waitFor()
  const live = await page.evaluate(() => window.liveDeviceProps)
  assert.equal(live.deviceId, 'remote:host-ios:ios:uuid')
  assert.equal(live.devicePlatform, 'ios')
  await button('Back to devices').click()
  await ios.getByRole('button', { name: 'Install app / URL forwards', exact: true }).click()
  await page.getByLabel('Build artifact path in task checkout').fill('build/Simulator.app')
  await page.evaluate(() => {
    window.installFailure = true
  })
  await button('Install app on device').click()
  await page.getByText('Install failed [redacted]', { exact: true }).waitFor()
  assert.equal((await page.locator('body').innerText()).includes('destination-secret'), false)
  await page.evaluate(() => {
    window.installFailure = false
  })
  await button('Install app on device').click()
  await page.getByText('Installed on iPhone simulator.', { exact: true }).waitFor()
  const install = await page.evaluate(
    () => window.operations.find((op) => op.path === '/api/device-hosts/install').input,
  )
  assert.equal(install.id, 'remote:host-ios:ios:uuid')
  assert.equal(install.hostId, 'host-ios')
  assert.equal(install.artifactPath, 'build/Simulator.app')
  await page.getByLabel('Server port on current runtime').fill('3000')
  await page.getByLabel('Listening port on destination host').fill('4000')
  await button('Start URL forward').click()
  await button('Use forwarded preview URL').click()
  assert.equal(await page.getByLabel('Preview URL').inputValue(), 'http://127.0.0.1:4000')
  await ios.getByRole('button', { name: 'Open URL', exact: true }).click()
  await page.waitForFunction(() => window.operations.some((op) => op.input?.action === 'open'))
  const opened = await page.evaluate(
    () => window.operations.find((op) => op.input?.action === 'open').input,
  )
  assert.equal(opened.url, 'http://127.0.0.1:4000')
  assert.equal(opened.id, 'remote:host-ios:ios:uuid')
  await ios.getByRole('button', { name: 'Install app / URL forwards', exact: true }).click()
  await button('Stop URL forward').click()
  await button('Start URL forward').waitFor()
  const stop = await page.evaluate(
    () => window.operations.find((op) => op.path === '/api/device-hosts/forward/stop').input,
  )
  assert.deepEqual(stop, { taskId: 'task-1', id: 'forward-1' })
  await button('Close actions').click()
  await android.getByRole('button', { name: 'Install app / URL forwards', exact: true }).click()
  await button('Start URL forward').click()
  await button('Use forwarded preview URL').click()
  assert.equal(await page.getByLabel('Preview URL').inputValue(), 'http://10.0.2.2:4000/')
  await android.getByRole('button', { name: 'Install app / URL forwards', exact: true }).click()
  await button('Stop URL forward').click()
  await button('Close actions').click()

  await page.evaluate(() => {
    window.previewDevices.find(
      (device) => device.platform === 'android' && device.kind !== 'physical',
    ).state = 'booted'
  })
  await button('Refresh devices').click()
  await button('Stop all simulators and emulators').click()
  await page.waitForFunction(
    () => window.operations.filter((op) => op.input?.action === 'shutdown').length === 2,
  )
  assert.deepEqual(
    (
      await page.evaluate(() =>
        window.operations.filter((op) => op.input?.action === 'shutdown').map((op) => op.input.id),
      )
    ).sort(),
    ['remote:host-android:android:avd', 'remote:host-ios:ios:uuid'],
  )

  const refreshDevices = button('Refresh devices')
  await refreshDevices.waitFor()
  const discoveries = await page.evaluate(
    () => window.operations.filter((op) => op.path === '/api/previews/devices').length,
  )
  await page.evaluate(() => window.setHub(false))
  await refreshDevices.click()
  await button('Enable in Device previews settings').waitFor()
  assert.equal(await ios.count(), 0)
  assert.equal(
    await page.evaluate(
      () => window.operations.filter((op) => op.path === '/api/previews/devices').length,
    ),
    discoveries,
  )

  assert.deepEqual(errors, [])
  console.log(
    'Mobile device host UI: default-off hub, discovery gate, enable settings action, tested draft/config preservation, revision baseline, add/test/save, pairing secrecy, test invalidation, default, stale conflict, reconnect draft, removal, read retry, namespaced iOS/Android actions, live platform, install, error secrecy and URL forwards passed.',
  )
} finally {
  await browser.close()
}
