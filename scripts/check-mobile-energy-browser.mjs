import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from './browser/harness.mjs'
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const mocks = {
  '../shell/navigation': `export const useNavigation=()=>({focused:true});`,
  '@dovo/protocol': `export * from '${root}/packages/protocol/src/index.ts';import {aggregateRuntimeTasks as aggregate,liveTaskProps as props} from '${root}/packages/protocol/src/index.ts';export const aggregateRuntimeTasks=(...args)=>{window.widgetProjections=(window.widgetProjections??0)+1;return aggregate(...args)};export const liveTaskProps=(...args)=>{window.activityProjections=(window.activityProjections??0)+1;return props(...args)};`,
  'react-native': `import React from 'react';const listeners=new Set();export const AppState={currentState:'active',addEventListener:(_,listener)=>{listeners.add(listener);return {remove:()=>listeners.delete(listener)}}};window.setAppState=state=>{AppState.currentState=state;for(const listener of listeners)listener(state)};export const Platform={OS:'ios'};export const Linking={addEventListener:()=>({remove(){}}),getInitialURL:async()=>null,openURL:async()=>{}};export const View=({children,onLayout})=>{React.useEffect(()=>onLayout?.({nativeEvent:{layout:{width:100}}}),[]);return <div>{children}</div>};
export const KeyboardAvoidingView=View;
export const Text=({children})=><span>{children}</span>;
export const ActivityIndicator=()=>{React.useEffect(()=>{window.animationStarts++;return()=>{window.animationStops++}},[]);return null};
export const StyleSheet={create:styles=>styles,hairlineWidth:1};
class Value{setValue(){} interpolate(){return 0}}
export const Easing={linear:value=>value,cubic(value){if(this!==Easing)throw Error('Unbound easing');return value},ease(value){if(this!==Easing)throw Error('Unbound easing');return value},out(fn){fn(0);return fn},inOut(fn){fn(0);return fn}};
export const Animated={Value,View,timing(value,options){let running=false;return {start(){if(!running){running=true;window.animationStarts++}},stop(){if(running){running=false;window.animationStops++}}}},loop:animation=>animation};`,
  '../runtime/connection/account-provider': `export const useMobileAccount=()=>({directory:null,client:{}});`,
  'expo-constants': `export default {expoConfig:{extra:{pushEnvironment:'sandbox'}}};`,
  expo: `export const requireOptionalNativeModule=()=>({});export const requireNativeModule=()=>({});export class NativeModule {}export class UnavailabilityError extends Error {}export class CodedError extends Error {}export const PermissionStatus={GRANTED:'granted',DENIED:'denied',UNDETERMINED:'undetermined'};export const uuid={v4:()=>crypto.randomUUID()};export const Platform={OS:'ios'};export const isRunningInExpoGo=()=>false;`,
  '../shell/launch-url': 'export const followLaunchUrl=()=>()=>{};',
  '../runtime/connection/provider': `import {useRef} from 'react';export const useRuntime=()=>window.runtime;export const useRuntimeSelector=(select,equals)=>{const current=select(window.runtime);const last=useRef(current);if(!equals(last.current,current))last.current=current;return last.current};`,
  '../runtime/state/application-state': `import {useState,useRef} from 'react';export const useApplicationState=initial=>{const [value,setValue]=useState(initial);const ref=useRef(value);ref.current=value;return [value,setValue,ref]};`,
  '../ui/content/text': `export const Text=({children})=><span>{children}</span>;`,
  '../ui/theme': `export const useTheme=()=>({styles:{},colors:{surface:"#222"}});`,
  '../../../ui/theme': `const colors={};export const useTheme=()=>({colors,reduceMotion:window.reduceMotion??false});`,
  '../../../ui/content/text': `export {Text} from 'react-native';`,
  '../../../ui/controls/icon': `export const Icon=()=>null;`,
  '../../../ui/controls/action': `export const Action=()=>null;`,
  './tasks-widget': `export default {updateSnapshot:props=>window.writes.push(structuredClone(props))};`,
  './launcher-widget': `window.launcherWrites=[];export default {updateSnapshot:props=>window.launcherWrites.push(structuredClone(props))};`,
  'react-native-webview': `import {forwardRef,useImperativeHandle,useEffect} from 'react';export const WebView=forwardRef((props,ref)=>{useImperativeHandle(ref,()=>({injectJavaScript:code=>window.commands.push(code)}));useEffect(()=>props.onMessage({nativeEvent:{data:JSON.stringify({type:'ready'})}}),[]);return null});`,
  '@react-native-async-storage/async-storage': `export default {getItem:async()=>"true",setItem:async()=>{}};`,
  './controller': `import {Effect} from 'effect';export const createActivityController=()=>Effect.sync(()=>{window.controllers++;return {sync:()=>Effect.sync(()=>window.activitySyncs++),dispose:async()=>{window.activityDisposals++}}});`,
  '@dovo/client-runtime': `import {startPolling as poll} from '${root}/packages/client-runtime/src/index.ts';export {clientTaskScope,isPermanentTerminalError,runClientEffect} from '${root}/packages/client-runtime/src/index.ts';export const startPolling=(work,options)=>{window.pollers++;const worker=poll(work,options);return {wake:worker.wake,refresh:worker.refresh,stop:async()=>{window.pollStops++;await worker.stop()}}};export const startReconnecting=(run,onError)=>{const controller=new AbortController();window.starts++;void run(controller.signal,()=>{}).catch(onError);return {stop:async()=>{window.stops++;controller.abort()}}};`,
}
const built = await build({
  stdin: {
    contents: `import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';import {TaskWidgetProvider} from '${root}/apps/mobile/src/widgets/provider.tsx';import {updateMobilePreferences} from '${root}/apps/mobile/src/runtime/preferences/app-preferences.ts';import {LiveActivityProvider,useLiveActivities} from '${root}/apps/mobile/src/live-activities/provider.tsx';import {TerminalSession} from '${root}/apps/mobile/src/terminal/terminal-session.tsx';import {useForegroundInterval} from '${root}/apps/mobile/src/runtime/state/app-active.ts';import {PreparationProgress} from '${root}/apps/mobile/src/tasks/conversation/components/preparation-progress.tsx';import {decode,snapshotSchema,taskSchema,runtimeProfile} from '@dovo/protocol';window.animationStarts=0;window.animationStops=0;window.controllers=0;window.activitySyncs=0;window.activityDisposals=0;window.pollers=0;window.pollStops=0;window.writes=[];window.commands=[];window.starts=0;window.stops=0;window.ticks=0;window.tickets=0;const task=decode(taskSchema,{id:'task',title:'Build',repositoryId:'',agentId:'',status:'running',createdAt:new Date().toISOString(),messages:[],files:[],draft:'',example:false});const profile=runtimeProfile({address:'http://computer.local:51464',token:'device-token-123456789'});window.runtime={ready:true,connected:true,connection:profile.connection,call:async()=>{window.tickets++;return {ticket:'test'}},overviews:[{profile,connected:true,lastSeen:null,error:null,pulls:null,pullError:null,snapshot:decode(snapshotSchema,{revision:1,owner:false,workspace:{version:1,runtimeAddress:'',repositories:[],agents:[],tasks:[task,{...task,id:'older-thread',title:'Older task',createdAt:'2020-01-01T00:00:00Z',updatedAt:'2030-01-01T00:00:00Z'}],automations:[]},approvals:[],questions:[],terminals:[],runs:[],devices:[],pendingDevices:[]})}]};function Clock(){window.setActivities=useLiveActivities().setEnabled;window.setWidgets=value=>updateMobilePreferences({widgetUpdates:value});useForegroundInterval(()=>window.ticks++,50);return null}const node=createRoot(document.getElementById('app'));const render=()=>flushSync(()=>node.render(<LiveActivityProvider><TaskWidgetProvider><Clock/><PreparationProgress preparation={{progress:window.preparationProgress??0.1,startedAt:new Date().toISOString(),steps:window.preparationSteps??[{id:'worktree',label:'worktree',state:'active'}],failed:window.preparationFailed??false}}/><TerminalSession id="terminal"/></TaskWidgetProvider></LiveActivityProvider>));window.changeTitle=title=>{const old=window.runtime.overviews[0];const snapshot=old.snapshot;window.runtime={...window.runtime,overviews:[{...old,snapshot:{...snapshot,workspace:{...snapshot.workspace,tasks:snapshot.workspace.tasks.map((task,index)=>index===0?{...task,title}:task)}}}]}};window.renderUpdates=render;window.unmount=()=>flushSync(()=>node.unmount());render();`,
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
  nodePaths: [root + '/packages/studio-ui/node_modules'],
  plugins: [
    {
      name: 'native-mocks',
      setup(b) {
        b.onResolve({ filter: /.*/ }, ({ path }) =>
          mocks[path] ? { path, namespace: 'mock' } : undefined,
        )
        b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: root + '/apps/mobile',
        }))
      },
    },
  ],
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error(error.stack)
  })
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(
    () => window.writes?.length === 1 && window.tickets === 1 && window.activitySyncs > 0,
  )
  await page.waitForFunction(() => window.animationStarts - window.animationStops === 1)
  assert.equal(
    await page.evaluate(() => window.writes[0].items[0].title),
    'Build',
    'widget order follows creation time within priority, not streaming updatedAt',
  )
  const starts = await page.evaluate(() => window.animationStarts)
  assert.equal(await page.evaluate(() => window.launcherWrites[0].online), 1)
  await page.evaluate(() => {
    window.preparationProgress = 0.5
    window.renderUpdates()
  })
  await page.waitForTimeout(350)
  assert.equal(await page.evaluate(() => window.animationStarts), starts)
  assert.equal(await page.evaluate(() => window.animationStarts - window.animationStops), 1)
  const initialSyncs = await page.evaluate(() => window.activitySyncs)
  const projections = await page.evaluate(() => ({
    widget: window.widgetProjections,
    activity: window.activityProjections,
  }))
  // Assistant streaming changes the overview object, but not widget or activity content.
  await page.evaluate(() => {
    for (let i = 0; i < 20; i++) {
      const old = window.runtime.overviews[0]
      const snapshot = old.snapshot
      const tasks = snapshot.workspace.tasks.map((task, index) =>
        index === 0 ? { ...task, draft: 'stream ' + i, updatedAt: new Date().toISOString() } : task,
      )
      window.runtime = {
        ...window.runtime,
        overviews: [
          { ...old, snapshot: { ...snapshot, workspace: { ...snapshot.workspace, tasks } } },
        ],
      }
      window.renderUpdates()
    }
  })
  await page.waitForTimeout(1200)
  assert.equal(await page.evaluate(() => window.writes.length), 1)
  assert.equal(await page.evaluate(() => window.activitySyncs), initialSyncs)
  assert.deepEqual(
    await page.evaluate(() => ({
      widget: window.widgetProjections,
      activity: window.activityProjections,
    })),
    projections,
    'streaming does not repeat task-wide widget or activity projections',
  )
  // Inactive pauses UI timers; a permission prompt must preserve the terminal.
  await page.evaluate(() => window.setAppState('inactive'))
  await page.waitForTimeout(100)
  assert.equal(await page.evaluate(() => window.animationStarts - window.animationStops), 0)
  const ticks = await page.evaluate(() => window.ticks)
  const syncs = await page.evaluate(() => window.activitySyncs)
  assert.equal(await page.evaluate(() => window.pollStops), 1)
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => window.ticks), ticks)
  assert.equal(await page.evaluate(() => window.activitySyncs), syncs)
  assert.equal(await page.evaluate(() => window.stops), 0)
  await page.evaluate(() => window.setAppState('active'))
  await page.waitForFunction((old) => window.ticks > old, ticks)
  assert.equal(await page.evaluate(() => window.tickets), 1)
  assert.equal(await page.evaluate(() => window.controllers), 1)
  assert.equal(await page.evaluate(() => window.pollers), 2)
  // A true background closes the terminal and suppresses native widget writes.
  await page.evaluate(() => window.setAppState('background'))
  await page.waitForFunction(() => window.stops === 1)
  await page.evaluate(() => {
    window.changeTitle('Needs attention')
    window.renderUpdates()
  })
  await page.waitForTimeout(1200)
  assert.equal(await page.evaluate(() => window.writes.length), 1)
  await page.evaluate(() => window.setAppState('active'))
  await page.waitForFunction(() => window.writes.length === 2 && window.tickets === 2)
  assert.equal(await page.evaluate(() => window.writes.at(-1).items[0].title), 'Needs attention')
  assert.equal(
    await page.evaluate(() => window.commands.some((code) => code.includes('disconnectTerminal'))),
    true,
  )
  // Rapid status changes coalesce to the newest visible snapshot.
  await page.evaluate(() => {
    window.changeTitle('A')
    window.renderUpdates()
    window.changeTitle('B')
    window.renderUpdates()
  })
  await page.waitForFunction(() => window.writes.length === 3)
  assert.equal(await page.evaluate(() => window.writes.at(-1).items[0].title), 'B')
  // Disabled native surfaces own no recurring work, even as task status keeps changing.
  await page.evaluate(() => {
    window.setActivities(false)
    window.setWidgets(false)
  })
  await page.waitForFunction(() => window.pollStops === 3)
  await page.waitForTimeout(350)
  const disabledSyncs = await page.evaluate(() => window.activitySyncs)
  await page.evaluate(() => {
    for (let i = 0; i < 20; i++) {
      window.changeTitle('Disabled ' + i)
      window.renderUpdates()
    }
  })
  await page.waitForTimeout(1200)
  assert.equal(await page.evaluate(() => window.activitySyncs), disabledSyncs)
  assert.equal(await page.evaluate(() => window.pollers), 3)
  assert.equal(await page.evaluate(() => window.writes.length), 3)
  assert.equal(await page.evaluate(() => window.launcherWrites.length), 3)
  await page.evaluate(() => {
    window.setActivities(true)
    window.setWidgets(true)
  })
  await page.waitForFunction(() => window.pollers === 4 && window.writes.length === 4)
  assert.equal(await page.evaluate(() => window.writes.at(-1).items[0].title), 'Disabled 19')
  await page.evaluate(() => {
    window.reduceMotion = true
    window.renderUpdates()
  })
  await page.waitForFunction(() => window.animationStarts === window.animationStops)
  await page.evaluate(() => {
    window.reduceMotion = false
    window.renderUpdates()
  })
  await page.waitForFunction(() => window.animationStarts - window.animationStops === 1)
  // Selector motion follows real active stages and never survives failure or backgrounding.
  for (const [id, name] of [
    ['worktree', 'Creating worktree'],
    ['restore', 'Restoring worktree'],
    ['fetch', 'Fetching latest changes'],
    ['pull', 'Fetching pull request'],
    ['setup', 'Setting up the project'],
    ['models', 'Discovering models'],
    ['agent', 'Starting the agent'],
    ['tune', 'Tune'],
    ['scope-context', 'Scope'],
    ['scope', 'Scope'],
    ['maestro', 'Maestro'],
  ]) {
    await page.evaluate((id) => {
      window.preparationSteps = [{ id, label: id, state: 'active' }]
      window.renderUpdates()
    }, id)
    await page
      .getByText(['Scope', 'Tune', 'Maestro'].includes(name) ? `${name} is working` : name, {
        exact: true,
      })
      .waitFor()
    await page.waitForFunction(() => window.animationStarts - window.animationStops === 1)
  }
  await page.evaluate(() => {
    window.setAppState('background')
  })
  await page.waitForFunction(() => window.animationStarts === window.animationStops)
  await page.evaluate(() => {
    window.setAppState('active')
  })
  await page.waitForFunction(() => window.animationStarts - window.animationStops === 1)
  await page.evaluate(() => {
    window.reduceMotion = true
    window.renderUpdates()
  })
  await page.waitForFunction(() => window.animationStarts === window.animationStops)
  await page.getByText('Maestro is working', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.reduceMotion = false
    window.preparationFailed = true
    window.preparationSteps = [
      { id: 'maestro', label: 'Maestro is choosing a model', state: 'failed' },
    ]
    window.renderUpdates()
  })
  await page.getByText('Maestro stopped', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.animationStarts - window.animationStops), 0)
  await page.evaluate(() => window.unmount())
  assert.equal(await page.evaluate(() => window.animationStarts - window.animationStops), 0)
  await page.waitForFunction(() => window.activityDisposals === 1)
  assert.equal(await page.evaluate(() => window.controllers), 1)
  assert.equal(await page.evaluate(() => window.pollStops), 5)
  assert.equal(await page.evaluate(() => window.stops), 3)
  assert.deepEqual(errors, [])
  console.log(
    'Mobile energy: unchanged streams produce no widget writes; background timers, animations and terminals stop; foreground resumes promptly; disabling widgets and activities stops their work and re-enabling restores the latest state.',
  )
} finally {
  await browser.close()
}
