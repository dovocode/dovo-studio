import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const controls = `
export const FlatList=({data,renderItem,keyExtractor,ListHeaderComponent,ListFooterComponent})=><div>{ListHeaderComponent}{data.map((item,index)=><div key={keyExtractor(item)}>{renderItem({item,index})}</div>)}{ListFooterComponent}</div>;export const AppFlatList=FlatList;
export const SectionList=({sections=[],renderItem,renderSectionHeader})=><div>{sections.map((section,si)=><div key={si}>{renderSectionHeader?.({section})}{(section.data??[]).map((item,i)=><div key={i}>{renderItem({item,index:i,section})}</div>)}</div>)}</div>;export const AppSectionList=SectionList;
export const StyleSheet={create:s=>s,flatten:s=>s,hairlineWidth:1};
export const Field=({label,value,onChangeText})=><input aria-label={label} value={value} onChange={event=>onChangeText(event.target.value)}/>;

export {Input} from '${root}/packages/studio-ui/src/components/ui/input.tsx';
export const Button=({children,onClick})=><button onClick={onClick}>{children}</button>;
export const Action=({label,onPress})=><button onClick={onPress}>{label}</button>;
export const Pill=({label,onPress,accessibilityLabel})=><button aria-label={accessibilityLabel??label} onClick={onPress}>{label}</button>;
export const Text=({children})=><span>{children}</span>;export const View=({children})=><div>{children}</div>;export const Platform={OS:'ios',Version:'18.0',select:spec=>spec?.ios??spec?.default};
export const ScrollView=View;export const AppScrollView=ScrollView;
export const SettingsPage=({title,description,children})=><section><h1>{title}</h1><p>{description}</p>{children}</section>;
export const PageHeader=({title})=><h1>{title}</h1>;
export const HeaderBackButton=({label='Back',onPress})=><button onClick={onPress}>{label}</button>;export const ScreenHeader=({title,leading})=><header>{leading}<h1>{title}</h1></header>;
export const ActivityIndicator=()=> <span>Loading</span>;export const Keyboard={dismiss:()=>{}};
export const Dialog=()=>null;export const DialogContent=()=>null;export const DialogHeader=()=>null;export const DialogTitle=()=>null;export const DialogDescription=()=>null;
export const useTheme=()=>({styles:{},colors:{}});
`
async function bundle(mobile) {
  const mocks = {
    '@dovo/studio-core': `import {createContext,useContext} from 'react';export {clientScopeKey} from '@dovo/client-runtime';const Scope=createContext(null);export const useWorkspace=()=>useContext(Scope)??window.store;export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));export const useRuntimeSources=()=>window.store.runtimes;export const useStudioHost=()=>window.host;export const WorkspaceScope=({profile,children})=>{const source=window.store.runtimes.find(item=>item.profile.id===profile.id);return <Scope.Provider value={{...window.store,request:(path,input)=>window.readLinked(profile.id,path,input),connected:source.connected,snapshot:source.snapshot,connection:profile.connection}}>{children}</Scope.Provider>};`,
    '@dovo/studio-core/state': `import {useState} from 'react';export const useApplicationState=useState;`,
    '@dovo/studio-ui': controls,
    'react-native': controls,
    'expo-crypto': 'export const randomUUID=()=>"draft-id";',
    'expo-router': `export const Redirect=()=>null;export const useLocalSearchParams=()=>window.params;export const router={setParams:changes=>{window.params={...window.params,...changes};window.render();},replace:target=>window.routes.push(target),push:target=>window.routes.push(target),canGoBack:()=>false};`,
    './account-panel': 'export const AccountPanel=()=>null;',
    './service-url-settings': 'export const ServiceUrlSettings=()=>null;',
    './runtime-icon-settings': 'export const RuntimeIconSettings=()=>null;',
    './runtime-diagnostics': 'export const RuntimeDiagnosticsPanel=()=>null;',
    './settings-views': 'export const runtimeSettings=[];',
    './windows-runtime': 'export const WindowsRuntimeSettings=()=>null;',
    './device-manager': 'export const DeviceManager=()=>null;',
    './pairing-client': `export const PairingClient=({discovered})=>discovered?<div>Pairing credentials required {window.store.runtimeRegistry.profiles.map(p=><span key={p.id}>{p.name}</span>)}</div>:null;`,
    '../../runtime/connection/pair-computer': `export const PairComputer=()=> <div>Pairing credentials required {window.store.profiles.map(p=><span key={p.id}>{p.name}</span>)}</div>;`,
    '../../runtime/connection/provider': `
      import {createContext,useContext} from 'react';
      const Scope=createContext(null);
      export const useRuntime=()=>useContext(Scope)??window.store;export const useRuntimeSelector=(select)=>select(useRuntime());export const sameRuntimeFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));
      export const RuntimeScope=({runtimeId,children})=>{
        const root=useRuntime();
        const entry=root.overviews.find(source=>source.profile.id===runtimeId);
        return entry?<Scope.Provider value={{...root,activeId:runtimeId,profile:entry.profile,connection:entry.profile.connection,snapshot:entry.snapshot,connected:entry.connected,read:(path,input)=>window.readLinked(runtimeId,path,input)}}><section data-runtime-owner={runtimeId}>{children}</section></Scope.Provider>:null;
      };`,
    '../../shell/navigation':
      'export const useNavigation=()=>({focused:window.focused??true,navigate:()=>{}});',
    '../runtime/connection/provider': `export * from '../../runtime/connection/provider';`,
    './navigation': 'export const useNavigation=()=>({focused:window.focused??true});',
    '../runtime/state/application-state': `import {useState} from 'react';export const useApplicationState=useState;`,
    '../runtime/state/native-effect':
      'import {Effect} from "effect";export const nativeEffect=fn=>Effect.tryPromise(fn);',
    '../creation/startup-thread': 'export const StartupThread=()=>null;',
    './task-detail': `import {useRuntime} from '../../runtime/connection/provider';export const TaskDetail=({task,parentNavigation})=><div data-opened-owner={useRuntime().activeId} data-task-runtime={useRuntime().activeId} data-task-runtime-identity={useRuntime().snapshot?.runtimeId}><h2>{task.title}</h2>{parentNavigation}</div>;`,
    '../../ui/controls/use-action':
      'export const useAction=()=>({busy:false,error:"",act:fn=>fn()});',
  }
  const code = `import {createRoot} from 'react-dom/client';import {Effect} from 'effect';
    ${mobile ? `import {TaskRouteScreen as Screen} from '${root}/apps/mobile/src/tasks/detail/task-route-screen.tsx';` : `import Screen from '${root}/packages/extension-runtime/src/view.tsx';`}
    window.destination={runtimeId:'foreign-profile',runtimeIdentity:'child-identity',threadId:'selected-child',title:'Selected child',parent:{runtimeId:'parent-profile',runtimeIdentity:'parent-identity',threadId:'coordinator',title:'Parent thread'}};
    window.params={runtimeId:'foreign-profile',runtimeIdentity:'child-identity',taskId:'selected-child',parentRuntimeId:'parent-profile',parentRuntimeIdentity:'parent-identity',parentTaskId:'coordinator',parentTitle:'Parent thread'};
    window.routes=[];window.switches=[];window.refreshes=[];window.reads=[];window.host={openThread:target=>window.routes.push(target),navigate:target=>window.routes.push(target)};
    window.readLinked=async (runtimeId,path,input)=>{window.reads.push({runtimeId,path,input});return {title:'Linked child',history:{before:input.before?undefined:'first',historyRevision:1,messages:[{id:input.before?'earlier':'first',role:'assistant',text:input.before?'Earlier linked reply':'Reply through parent'}]}}};
    window.store={runtimeRegistry:{profiles:[]},runtimes:[],profiles:[],overviews:[],ready:true,activeId:'local',snapshot:null,connected:true,refreshRuntime:async profile=>{window.refreshes.push(profile.id)},selectRuntime:()=>{},selectRuntimeEffect:id=>Effect.sync(()=>{window.switches.push(id);window.store={...window.store,activeId:id,snapshot:window.store.overviews.find(s=>s.profile.id===id)?.snapshot};window.render()})};
    const root=createRoot(document.getElementById('app'));
    window.render=()=>root.render(${mobile ? '<Screen/>' : '<Screen threadConnection={window.destination}/>'});
    window.pair=(id,identity,name)=>{
      const profile={id,name,connection:{address:'http://computer.lan:51464',token:'pairing-remains-required',runtimeId:identity}};
      const snapshot={runtimeId:identity,linkedThreadReadSupported:identity==='parent-identity',workspace:{tasks:[{id:'selected-child',title:'Opened selected child',repositoryId:'repo',status:'review'}]},questions:[],approvals:[]};
      const source={profile,snapshot,connected:true,name};
      window.store={...window.store,profiles:[...window.store.profiles,profile],runtimeRegistry:{profiles:[...window.store.profiles,profile]},runtimes:[...window.store.runtimes,source],overviews:[...window.store.overviews,source]};window.render();
    };window.render();`
  const result = await build({
    stdin: { contents: code, loader: 'tsx', resolveDir: root },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: root + '/packages/studio-ui/node_modules/react',
      'react-dom': root + '/packages/studio-ui/node_modules/react-dom',
      '@dovo/protocol': root + '/packages/protocol/src/index.ts',
      '@dovo/client-runtime': root + '/packages/client-runtime/src/index.ts',
    },
    nodePaths: [root + '/packages/studio-ui/node_modules'],
    plugins: [
      {
        name: 'boundaries',
        setup(b) {
          b.onResolve({ filter: /.*/ }, ({ path }) => {
            if (mocks[path]) return { path, namespace: 'mock' }
            if (path.startsWith('.') && /\/ui\//.test(path))
              return { path: 'controls', namespace: 'mock' }
          })
          b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
            contents: mocks[path] ?? controls,
            loader: 'tsx',
            resolveDir: root + '/packages/studio-ui',
          }))
        },
      },
    ],
  })
  return result.outputFiles[0].text
}
const browser = await chromium.launch()
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(8000)
    await page.setContent('<div id="app"></div>')
    await page.addScriptTag({ content: await bundle(mobile) })
    await page.evaluate(() => window.pair('parent-profile', 'parent-identity', 'Parent computer'))
    await page.getByText('Reply through parent', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Load earlier messages' }).click()
    await page.getByText('Earlier linked reply', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.reads), [
      {
        runtimeId: 'parent-profile',
        path: '/api/threads/linked/read',
        input: {
          parentTaskId: 'coordinator',
          runtimeIdentity: 'child-identity',
          threadId: 'selected-child',
        },
      },
      {
        runtimeId: 'parent-profile',
        path: '/api/threads/linked/read',
        input: {
          parentTaskId: 'coordinator',
          runtimeIdentity: 'child-identity',
          threadId: 'selected-child',
          before: 'first',
        },
      },
    ])
    await page.getByRole('button', { name: 'Pair thread computer', exact: true }).click()
    await page.getByText(/Pairing credentials required/).waitFor()
    await page.evaluate(() => window.pair('foreign-profile', 'wrong-identity', 'Wrong computer'))
    await page.getByText('Wrong computer', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.routes), [])
    assert.deepEqual(await page.evaluate(() => window.switches), [])
    if (mobile)
      await page.evaluate(() => {
        window.focused = false
      })
    await page.evaluate(() => window.pair('new-profile', 'child-identity', 'Correct computer'))
    if (mobile) {
      await page.locator('[data-runtime-owner="new-profile"]').waitFor()
      assert.equal(await page.getByRole('heading', { name: 'Opened selected child' }).count(), 0)
      assert.equal(await page.evaluate(() => window.params.runtimeId), 'foreign-profile')
      assert.deepEqual(await page.evaluate(() => window.switches), [])
      await page.evaluate(() => {
        window.focused = true
        window.render()
      })
    }
    if (mobile) {
      await page.getByRole('heading', { name: 'Opened selected child' }).waitFor()
      assert.equal(await page.evaluate(() => window.params.runtimeId), 'new-profile')
      assert.equal(
        await page.locator('[data-task-runtime]').getAttribute('data-task-runtime'),
        'new-profile',
      )
      assert.equal(
        await page.locator('[data-task-runtime]').getAttribute('data-task-runtime-identity'),
        'child-identity',
      )
      assert.deepEqual(await page.evaluate(() => window.switches), ['new-profile'])
      assert.equal(await page.locator('[data-opened-owner="new-profile"]').count(), 1)
      assert.ok(await page.evaluate(() => window.refreshes.every((id) => id === 'new-profile')))
      await page
        .getByRole('button', { name: 'Back to parent · Parent thread', exact: true })
        .click()
      assert.deepEqual(await page.evaluate(() => window.routes.at(-1)), {
        pathname: '/(tasks)/thread/[runtimeId]/[taskId]',
        params: {
          runtimeId: 'parent-profile',
          runtimeIdentity: 'parent-identity',
          taskId: 'coordinator',
        },
      })
    } else {
      await page.waitForFunction(() => window.routes.length === 1)
      assert.deepEqual(await page.evaluate(() => window.routes[0]), {
        runtimeId: 'new-profile',
        runtimeIdentity: 'child-identity',
        threadId: 'selected-child',
        title: 'Selected child',
        parent: {
          runtimeId: 'parent-profile',
          runtimeIdentity: 'parent-identity',
          threadId: 'coordinator',
          title: 'Parent thread',
        },
      })
    }
    assert.deepEqual(errors, [])
    console.log(
      `${mobile ? 'Mobile' : 'Desktop'}: contextual pairing, wrong-computer isolation and selected child/parent preservation passed.`,
    )
    await page.close()
  }
} finally {
  await browser.close()
}
