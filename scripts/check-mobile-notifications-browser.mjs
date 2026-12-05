import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'
const require = createRequire(new URL('../packages/studio-ui/package.json', import.meta.url))
const mocks = {
  'react-native': `export const Alert={alert:()=>{}};export const Platform={OS:'ios'};export const AppState={currentState:'active',addEventListener:(_,fn)=>{window.foreground=()=>fn('active');return{remove(){}}}};`,
  expo: `export const requireOptionalNativeModule=name=>name==='DovoQuestionNotifications'?{configure:async json=>{window.answerConfigs??=[];window.answerConfigs.push(JSON.parse(json));if(window.answerConfigFails)throw Error('Storage failed')},getDraft:async()=>null,clearDraft:async()=>{}}:{};`,
  'expo-constants': `export default {expoConfig:{extra:{pushEnvironment:'sandbox'}}};`,
  'expo-router': `export const router={push:target=>window.routes.push(target)};export const useRootNavigationState=()=>({key:'root'});`,
  '@react-native-async-storage/async-storage': `const saved=new Map([['dovo.push-notifications.enabled','true']]);export default {getItem:async key=>saved.get(key)??null,setItem:async(key,value)=>{saved.set(key,value)}};`,
  '../runtime/connection/account-provider': `import {createContext,useContext} from 'react';export const AccountContext=createContext(null);export const useMobileAccount=()=>useContext(AccountContext);`,
  'expo-notifications': `export const setNotificationCategoryAsync=async()=>{};export const setNotificationHandler=handler=>{window.notificationHandler=handler};export const getLastNotificationResponse=()=>null;export const clearLastNotificationResponse=()=>{};export const addNotificationResponseReceivedListener=fn=>{window.notification=fn;return{remove(){}}};export const getPermissionsAsync=async()=>({granted:window.permitted});export const requestPermissionsAsync=getPermissionsAsync;export const getDevicePushTokenAsync=async()=>({data:'native-token'});export const addPushTokenListener=fn=>{window.rotate=token=>fn({data:token});return{remove(){}}};`,
  '../runtime/connection/provider': `import {createContext,useContext} from 'react';export const Context=createContext(null);export const useRuntime=()=>useContext(Context);export const useRuntimeSelector=(select)=>select(useRuntime());export const sameRuntimeFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));`,
  '../runtime/state/application-state': `import {useState,useRef} from 'react';export function useApplicationState(initial){const[value,set]=useState(initial);const ref=useRef(value);return[value,next=>{ref.current=next;set(next)},ref]};`,
}
const result = await build({
  stdin: {
    contents: `import {registerInAppNotification} from './src/notifications/in-app-delivery';window.registerBanner=registerInAppNotification;import {useState} from 'react';import{createRoot}from'react-dom/client';import{PushNotificationProvider,usePushNotifications}from'./src/notifications/provider.tsx';import{Context}from'../runtime/connection/provider';import{AccountContext}from'../runtime/connection/account-provider';window.requests=[];window.finishes=[];window.routes=[];window.permitted=true;window.grants=[];window.allowed=[];function Controls(){const state=usePushNotifications();window.toggle=state.setEnabled;window.serverToggle=state.setServerEnabled;window.state=state;return null};function App(){const[credential,setCredential]=useState('first');window.credential=setCredential;const[signedIn,setSignedIn]=useState(false);window.signin=setSignedIn;const[other,setOther]=useState(false);window.other=setOther;const[connected,setConnected]=useState(true);window.connected=setConnected;const account={directory:signedIn?{user:{id:'person'}}:null,client:{origin:'https://connect.dovo.studio',subscribePush:async registration=>{window.grants.push(registration);return{token:'g'.repeat(43)}},retainPush:async ids=>{window.allowed.push(ids)}}};const profile={id:'host',name:'Host',connection:{address:'http://host',token:credential}};const runtime={ready:true,profiles:[profile,...(other?[{...profile,id:'other'}]:[])],overviews:[{profile,connected},...(other?[{profile:{...profile,id:'other'},connected:true}]:[])],readRuntime:async(profile,path,input)=>new Promise(resolve=>{window.requests.push({credential:profile.connection.token,path,input});window.finishes.push(resolve)})};return<Context.Provider value={runtime}><AccountContext.Provider value={account}><PushNotificationProvider><Controls/></PushNotificationProvider></AccountContext.Provider></Context.Provider>};createRoot(document.getElementById('app')).render(<App/>);`,
    resolveDir: fileURLToPath(new URL('../apps/mobile/', import.meta.url)),
    loader: 'tsx',
  },
  alias: {
    react: dirname(require.resolve('react/package.json')),
    'react-dom': dirname(require.resolve('react-dom/package.json')),
  },
  plugins: [
    {
      name: 'native-environment',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'native-environment' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'native-environment' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: fileURLToPath(new URL('../packages/studio-ui/', import.meta.url)),
        }))
      },
    },
  ],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app"></div>')
  await page.evaluate(() => {
    const original = window.setInterval
    window.setInterval = (fn, delay) => {
      window.poll = fn
      return original(fn, delay)
    }
  })
  await page.addScriptTag({ content: result.outputFiles[0].text })
  const requests = (count) =>
    page.waitForFunction((count) => window.requests.length === count, count)
  const finish = (index) =>
    page.evaluate(
      (index) =>
        window.finishes[index]({ ok: true, configured: true, registered: true, error: null }),
      index,
    )
  await requests(1)
  const delivery = await page.evaluate(async () => {
    const notification = {
      request: {
        content: {
          data: {
            kind: 'input',
            runtimeId: 'host',
            taskId: 'thread',
            inputId: 'review',
            inputType: 'approval',
          },
        },
      },
    }
    const handler = window.notificationHandler
    const fallback = await handler.handleNotification(notification)
    let deliveries = 0
    const remove = window.registerBanner(() => {
      deliveries++
      return true
    })
    const inApp = await handler.handleNotification(notification)
    remove()
    const afterCleanup = await handler.handleNotification(notification)
    return { fallback, inApp, afterCleanup, deliveries }
  })
  assert.equal(delivery.fallback.shouldShowBanner, true)
  assert.equal(delivery.inApp.shouldShowBanner, false)
  assert.equal(delivery.inApp.shouldPlaySound, false)
  assert.equal(delivery.afterCleanup.shouldShowBanner, true)
  assert.equal(delivery.deliveries, 1)
  if ((await page.evaluate(() => window.requests[0].input.questionActions)) !== 1)
    throw new Error('Native answer support was not advertised')
  if ((await page.evaluate(() => window.answerConfigs.at(-1).host.address)) !== 'http://host')
    throw new Error('Native answer cache lost HTTP pairing')
  await page.evaluate(() => window.toggle(false))
  await page.waitForFunction(() => window.state.enabled === false)
  await finish(0)
  await requests(2)
  if ((await page.evaluate(() => window.requests[1].path)) !== '/api/notifications/remove')
    throw new Error('Disabling during registration did not unregister')
  await finish(1)
  await page.waitForFunction(() => !window.state.busy)
  await page.evaluate(() => window.toggle(true))
  await requests(3)
  await finish(2)
  await page.waitForFunction(() => !window.state.busy)
  await page.evaluate(() => window.credential('second'))
  await page.waitForTimeout(50)
  await page.evaluate(() => window.foreground())
  await requests(4)
  await page.evaluate(() => window.rotate('rotated-token'))
  await finish(3)
  await requests(5)
  const rotated = await page.evaluate(() => window.requests[4])
  if (rotated.credential !== 'second' || rotated.input.token !== 'rotated-token')
    throw new Error('Rotation used stale registration or credentials')
  await finish(4)
  await page.evaluate(() => {
    window.permitted = false
    window.foreground()
  })
  await requests(6)
  if ((await page.evaluate(() => window.requests[5].path)) !== '/api/notifications/remove')
    throw new Error('Revoked permission left remote registration enabled')
  await finish(5)
  await page.evaluate(() => {
    window.permitted = true
    window.poll()
  })
  await requests(7)
  await finish(6)
  await page.waitForFunction(() => window.state.error === '')
  await page.evaluate(() => {
    const response = {
      notification: {
        request: {
          identifier: 'question-notification',
          content: {
            data: {
              runtimeId: 'host',
              taskId: 'thread',
              inputType: 'question',
              inputId: 'specific-question',
            },
          },
        },
      },
    }
    window.notification(response)
    window.notification(response)
  })
  const routes = await page.evaluate(() => window.routes)
  if (routes.length !== 1 || routes[0].params.questionId !== 'specific-question')
    throw new Error('Question routing duplicated or lost its identity')
  await page.evaluate(() =>
    window.notification({
      actionIdentifier: 'dovo-reply',
      notification: {
        request: {
          identifier: 'native-reply',
          content: {
            data: {
              runtimeId: 'host',
              taskId: 'thread',
              inputId: 'specific-question',
              inputType: 'question',
            },
          },
        },
      },
    }),
  )
  if ((await page.evaluate(() => window.routes.length)) !== 1)
    throw new Error('Native answer opened the app instead of remaining in background')
  await page.evaluate(() =>
    window.notification({
      notification: {
        request: {
          identifier: 'removed-host',
          content: { data: { runtimeId: 'removed', taskId: 'thread' } },
        },
      },
    }),
  )
  if ((await page.evaluate(() => window.routes.at(-1).params.runtimeId)) !== 'removed')
    throw new Error('Removed computer notification was silently lost')
  await page.evaluate(() => window.signin(true))
  await requests(8)
  const managed = await page.evaluate(() => window.requests[7].input)
  if (
    managed.managedToken !== 'g'.repeat(43) ||
    JSON.stringify(managed).includes('account-session')
  )
    throw new Error('Managed registration did not use its scoped credential')
  await finish(7)
  await page.evaluate(() => window.other(true))
  await requests(9)
  await finish(8)
  await page.evaluate(() => window.connected(false))
  await page.waitForTimeout(50)
  await page.evaluate(() => window.serverToggle('host', false))
  await page.waitForFunction(() => !window.state.busy && !window.state.serverEnabled('host'))
  const allowed = await page.evaluate(() => window.allowed.at(-1))
  if (
    JSON.stringify(await page.evaluate(() => Object.keys(window.answerConfigs.at(-1)))) !==
    JSON.stringify(['other'])
  )
    throw new Error('Offline disabled server retained native answer credentials')
  if (JSON.stringify(allowed) !== JSON.stringify(['other']))
    throw new Error('Disabling an offline server did not revoke only its delivery permission')
  if ((await page.evaluate(() => window.requests.length)) !== 9)
    throw new Error('Per-server changes unexpectedly re-registered another server')
  await page.evaluate(() => window.serverToggle('other', false))
  await requests(10)
  await finish(9)
  await page.waitForFunction(() => !window.state.busy)
  if ((await page.evaluate(() => window.allowed.at(-1).length)) !== 0)
    throw new Error('Disabling all servers left delivery enabled')
  if ((await page.evaluate(() => Object.keys(window.answerConfigs.at(-1)).length)) !== 0)
    throw new Error('Disabling all servers left native credentials')
  if (errors.length) throw new Error(errors.join('\n'))
  console.log(
    'Mobile push: disable during registration, reconnect, token rotation, permission revoke/restore, exact question routing, managed delivery and independent server toggles passed.',
  )
} finally {
  await browser.close()
}
