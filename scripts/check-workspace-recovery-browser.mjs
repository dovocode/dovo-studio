import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const built = await bundleBrowser(
  {
    stdin: {
      contents: `
import React,{useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {Schema} from 'effect';
import {decode,runtimeProfile,runtimeSyncOnline,snapshotSchema,removeRuntime,upsertRuntime} from '@dovo/protocol';
import {StudioConfirmationProvider,TooltipProvider} from '@dovo/studio-ui';
import DeviceHostsView from './packages/extension-runtime/src/device-hosts-view.tsx';
import {PairingClient} from './packages/extension-runtime/src/pairing-client.tsx';
import {WorkspaceProvider,useWorkspace} from './packages/studio-core/src/workspace/provider.tsx';
import {WorkspaceScope} from './packages/studio-core/src/workspace/scope.tsx';
import {ApplicationStateProvider} from './packages/studio-core/src/runtime/application-state.ts';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex,utf8ToBytes} from '@noble/hashes/utils.js';
import {browserMutationStorage,readWorkspaceDocument,writeWorkspaceDocument} from './packages/studio-core/src/workspace/read-cache.ts';
import {updateAppPreferences} from './packages/studio-core/src/preferences.ts';
import {LauncherWorkspaceProvider} from './packages/studio-core/src/workspace/launcher-provider.tsx';
import {readRuntimeRegistry,writeRuntimeRegistry} from './packages/studio-core/src/workspace/runtime-registry.ts';
window.calls=[];
window.liveListeners=new Set();
window.dovo={runtimeSync:{subscribe:(input,listener)=>{const entry={input,listener};window.liveListeners.add(entry);return()=>window.liveListeners.delete(entry)},update(){},refresh(){}}};
window.streamStatus=online=>{for(const {input,listener} of window.liveListeners){if(input.connection.address!==window.profiles[0].connection.address)continue;if(online)listener({type:'snapshot',snapshot:window.server,epoch:'live',sequence:1});listener({type:'status',status:online?'live':'reconnecting',online})}};

window.profiles=Array.from({length:6},(_,i)=>runtimeProfile({address:'http://host'+i+'.lan:8787',token:'test-token-for-host-'+i},'Computer '+i));
window.streamOnline=()=>runtimeSyncOnline(window.profiles[0].connection);
localStorage.setItem('dovo.runtimes.v1',JSON.stringify({version:1,activeId:window.profiles[0].id,profiles:window.profiles}));
const workspace={version:1,runtimeAddress:'',agents:[{id:'agent',name:'Before',instructions:'',provider:'codex',model:'',permission:'ask',endpoint:''}],tasks:[],repositories:[],automations:[]};
window.server=decode(snapshotSchema,{revision:1,runtimeInstanceId:'test-instance',owner:false,workspace,approvals:[],questions:[],terminals:[],runs:[],devices:[],pendingDevices:[],settingsScopesSupported:true,defaults:{scopedSettings:{environment:{},shared:[]}}});
window.failWorkspace=true;
window.fetch=async(url,init={})=>{
  const parsed=new URL(url);const path=parsed.pathname;const input=init.body?JSON.parse(init.body):undefined;
  window.calls.push({host:parsed.host,path,query:parsed.search,input});
  if(path==='/api/snapshot' && window.authFailed && parsed.hostname==='host0.lan')return Response.json({error:'Invalid device token'},{status:401});
  if(path==='/api/snapshot' && window.failSnapshot && parsed.hostname==='host0.lan')throw new Error('No connection to selected computer');
  if(path==='/api/snapshot')return Response.json({...window.server,settingsScopesSupported:parsed.hostname==='host0.lan'});
  if(path==='/api/mutations/status')return Response.json({version:1});
  if(path==='/api/tasks/message'){if(window.deliverMessage===input.messageId)return Response.json({ok:true});throw new Error('Message delivery offline');}
  if(path==='/api/tasks/cancel')return Response.json({ok:true});
  if(path==='/api/workspace') {
    if(window.offlineWorkspace && parsed.hostname==='host0.lan')throw new Error('Computer A is offline');
    if(window.autoReconcile)return Response.json({revision:window.server.revision,runtimeInstanceId:'test-instance',reconciled:true});
    if(window.failWorkspace)return Response.json({error:'Workspace conflict'},{status:409});
    const agent=window.server.workspace.agents.find(agent=>agent.id===input.id);
    for(const[field,change]of Object.entries(input.changes)) {
      if(agent[field]!==change.before&&agent[field]!==change.after)return Response.json({error:'Another client changed '+field},{status:409});
    }
    window.server={...window.server,revision:window.server.revision+1,workspace:{...window.server.workspace,agents:window.server.workspace.agents.map(agent=>agent.id===input.id?{...agent,...Object.fromEntries(Object.entries(input.changes).map(([field,change])=>[field,change.after]))}:agent)}};
    return Response.json({ok:true,revision:window.server.revision,runtimeInstanceId:'test-instance'});
  }
  if(path==='/api/agents/settings/sync') {
    window.server={...window.server,defaults:{scopedSettings:{environment:{},shared:input.shared}}};
    return Response.json({shared:input.shared});
  }
  if(path==='/api/workspace/recovered-edits' && parsed.searchParams.has('cursor'))return Response.json({edits:[{id:'older',createdAt:'2026-10-01',patch:{collection:'agents',id:'agent',changes:{}},host:null}]});
  if(path==='/api/workspace/recovered-edits')return Response.json({edits:[{id:'saved',createdAt:'2026-10-13T00:00:00Z',patch:{collection:'agents',id:'agent',changes:{name:{before:'Before',after:'Recovered local name'}}},host:{name:'Runtime name'}}],nextCursor:'100'});
  if(path==='/api/device-hosts')return Response.json({enabled:true,hosts:[]});
 if(path==='/api/devices/revoke-self')return Response.json({ok:true});
  throw new Error('Unexpected request '+url);
};
function LauncherProbe(){window.launcherContext=useWorkspace();return null}
window.mountLauncher=()=>{
  const element=document.body.appendChild(document.createElement('div'));
  window.launcherRoot=createRoot(element);
  window.launcherRoot.render(<LauncherWorkspaceProvider registry={window.workspaceContext.runtimeRegistry}><LauncherProbe/></LauncherWorkspaceProvider>);
};
window.checkCacheFactories=async()=>{
  const profile=window.profiles[0];
  const workspaceCache=window.workspaceContext.runtimeReadCache(profile), launcherCache=window.launcherContext.runtimeReadCache(profile);
  // Neither handle has to read before rotation; their creation-time fence is enough.
  const registry=await readRuntimeRegistry();
  await writeRuntimeRegistry(removeRuntime(registry,profile.id));
  await writeRuntimeRegistry(upsertRuntime(await readRuntimeRegistry(),profile));
  const closed=[workspaceCache.closed,launcherCache.closed];
  const workspaceNext=window.workspaceContext.runtimeReadCache(profile), launcherNext=window.launcherContext.runtimeReadCache(profile);
  await workspaceNext.write('factory-probe','workspace recovered');
  await launcherNext.write('factory-probe','launcher recovered');
  return {closed,recreated:[workspaceNext!==workspaceCache,launcherNext!==launcherCache],value:(await workspaceNext.read('factory-probe',Schema.String))?.value};
};
window.scopeStarts=0;window.scopeStops=0;
function ScopedProbe(){const{connection,request}=useWorkspace();window.scopedRequest=request;useEffect(()=>{window.scopeStarts++;return()=>window.scopeStops++},[connection,request]);return null}
function ScopedHost(){const{runtimeRegistry}=useWorkspace();const profile=runtimeRegistry.profiles.find(profile=>profile.id===window.profiles[1].id);return profile?<WorkspaceScope profile={profile}><ScopedProbe/></WorkspaceScope>:null}
window.publishRegistry=async index=>{
 const saved=await readRuntimeRegistry();
 await writeRuntimeRegistry({...saved,profiles:saved.profiles.map((profile,i)=>i===index?{...profile,name:profile.name+' renamed'}:profile)});
 window.dispatchEvent(new StorageEvent('storage',{key:'dovo.runtimes.changed'}));
};
window.callOldScope=()=>window.oldScopedRequest('/api/device-hosts',undefined,Schema.Struct({enabled:Schema.Boolean,hosts:Schema.Array(Schema.Unknown)}),'GET');
window.replaceScopedToken=async token=>{
 const saved=await readRuntimeRegistry();
 await writeRuntimeRegistry({...saved,profiles:saved.profiles.map((profile,i)=>i===1?{...profile,connection:{...profile.connection,token}}:profile)});
 window.dispatchEvent(new StorageEvent('storage',{key:'dovo.runtimes.changed'}));
};
function Probe(){const value=useWorkspace();window.workspaceContext=value;return <div>{value.ready?'Ready':'Loading'}</div>}
createRoot(document.getElementById('app')).render(<ApplicationStateProvider><StudioConfirmationProvider><WorkspaceProvider><Probe/><ScopedHost/><TooltipProvider><DeviceHostsView/><PairingClient onManage={()=>{}}/></TooltipProvider></WorkspaceProvider></StudioConfirmationProvider></ApplicationStateProvider>);
window.pendingCommands=()=>browserMutationStorage.read(window.profiles[0].connection);
const saveRecovery=browserMutationStorage.recoverWorkspaceEdit.bind(browserMutationStorage);
browserMutationStorage.recoverWorkspaceEdit=(connection,edit)=>window.failRecoveryStorage?Promise.reject(new Error('Recovery storage temporarily unavailable')):saveRecovery(connection,edit);

window.seedLegacyRecoveries=async()=>{
  const connection=window.profiles[0].connection;
  const key='dovo.workspace-recoveries.v1.'+bytesToHex(sha256(utf8ToBytes(new URL(connection.address).origin)))+'.'+bytesToHex(sha256(utf8ToBytes(connection.token)));
  window.corruptLocalRecoveries=()=>writeWorkspaceDocument(key,'corrupt');
  const edit={id:'legacy-local',createdAt:'2026-10-13',patch:{collection:'agents',id:'agent',changes:{name:{before:'Before',after:'Legacy local'}}},host:null};
  await writeWorkspaceDocument(key,JSON.stringify({edits:[edit]}));
  const migrated=await browserMutationStorage.workspaceRecoveries(connection);
  const newer={...edit,id:'new-local'};
  await browserMutationStorage.recoverWorkspaceEdit(connection,newer);
  await browserMutationStorage.recoverWorkspaceEdit(connection,newer);
  return {migrated,all:await browserMutationStorage.workspaceRecoveries(connection)};
};
window.seedReviewedAction=async()=>{
 await browserMutationStorage.update(window.profiles[0].connection,pending=>[...pending,{id:'review-second',path:'/api/tasks/message',method:'POST',input:{id:'another-thread',messageId:'second-message',text:'Review this second message'},blocked:true,reviewAfterRenewal:true,receiptToken:'previous-device'}]);
 await window.workspaceContext.retryMutations(window.profiles[0]).catch(()=>{});
};
window.stopTask=()=>window.workspaceContext.request('/api/tasks/cancel',{id:'running-task',runId:'frozen-run'},Schema.Struct({ok:Schema.Boolean}));
window.saveMessage=()=>window.workspaceContext.request('/api/tasks/message',{taskId:'task',messageId:'saved-message',text:'Do not lose this command'},Schema.Struct({ok:Schema.Boolean}));
window.editWorkspace=()=>window.workspaceContext.setWorkspace(value=>({...value,agents:value.agents.map(agent=>({...agent,name:'Edited'}))}));
window.changeSettings=()=>updateAppPreferences({sharedScopedSettings:[{key:'global',updatedAt:10,changeId:'retry-settings',value:{taskDefaults:{setupCommand:'echo retry'}}}]});
window.readDeviceHub=()=>window.workspaceContext.request('/api/device-hosts',undefined,Schema.Struct({enabled:Schema.Boolean,hosts:Schema.Array(Schema.Unknown)}),'GET');
window.recoveryCopy=index=>readWorkspaceDocument('dovo.workspace.v1.unsent-backup.'+encodeURIComponent(window.profiles[index].id));
`,
      loader: 'tsx',
      resolveDir: root,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    conditions: ['development'],
    alias: {
      '@dovo/studio-ui/runtime-icon': root + 'packages/studio-ui/src/runtime-icon.tsx',
      '@dovo/studio-ui/image-viewer': root + 'packages/studio-ui/src/image-viewer.tsx',
      '@dovo/studio-ui/clipboard': root + 'packages/studio-ui/src/clipboard.ts',
      '@dovo/studio-ui/tooltip': root + 'packages/studio-ui/src/components/ui/tooltip.tsx',
      '@dovo/studio-ui': root + 'packages/studio-ui/src/index.ts',
    },
    nodePaths: [
      root + 'packages/studio-core/node_modules',
      root + 'packages/studio-ui/node_modules',
    ],
  },
  [{ path: '@dovo/protocol', contents: `export * from '${root}packages/protocol/src/index.ts';` }],
)
const browser = await chromium.launch()
try {
  const context = await browser.newContext()
  await context.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('http://localhost/')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(() => window.workspaceContext?.connected)
  await page.waitForFunction(() => window.workspaceContext.runtimes.length === 6)
  await page.waitForFunction(() => window.scopeStarts === 1)
  await page.evaluate(() => window.publishRegistry(5))
  await page.waitForFunction(() =>
    window.workspaceContext.runtimeRegistry.profiles[5].name.endsWith('renamed'),
  )
  assert.deepEqual(
    await page.evaluate(() => [window.scopeStarts, window.scopeStops]),
    [1, 0],
    'An unrelated decoded registry write must keep scoped terminal/request effects mounted',
  )
  await page.evaluate(() => window.publishRegistry(1))
  await page.waitForFunction(() =>
    window.workspaceContext.runtimeRegistry.profiles[1].name.endsWith('renamed'),
  )
  assert.deepEqual(
    await page.evaluate(() => [window.scopeStarts, window.scopeStops]),
    [1, 0],
    'Renaming the scoped computer must keep its transport mounted',
  )
  await page.evaluate(async () => {
    window.oldScopedRequest = window.scopedRequest
    await window.replaceScopedToken('replacement-fixture-token')
  })
  await page.waitForFunction(() => window.scopedRequest !== window.oldScopedRequest)
  const oldRequestError = await page.evaluate(() =>
    window.callOldScope().then(
      () => '',
      (error) => String(error),
    ),
  )
  assert.match(
    oldRequestError,
    /connection changed/,
    'Old async callers must not be retargeted to new credentials',
  )
  await page.evaluate(() => window.replaceScopedToken(window.profiles[1].connection.token))
  await page.evaluate(() => window.workspaceContext.refreshRuntimes())
  const reads = await page.evaluate(() =>
    window.calls.filter((call) => call.path === '/api/snapshot'),
  )
  assert.ok(
    reads.every((read) => read.query.includes('scope=')),
    'No unrestricted fleet snapshots',
  )
  assert.ok(
    reads
      .filter((read) => read.host !== 'host0.lan:8787')
      .every((read) => read.query === '?scope=overview'),
  )
  assert.ok(
    reads
      .filter((read) => read.host === 'host0.lan:8787')
      .every((read) => read.query.includes('history=paged')),
  )
  assert.deepEqual(await page.evaluate(() => window.readDeviceHub()), { enabled: true, hosts: [] })

  await page.getByRole('switch', { name: 'Enable Device Hub', exact: true }).waitFor()
  await page.evaluate(async () => {
    window.failSnapshot = true
    await window.workspaceContext.refreshRuntime(window.profiles[0]).catch(() => {})
  })
  await page.getByRole('button', { name: 'Retry connection', exact: true }).waitFor()
  await page.evaluate(() => {
    window.failSnapshot = false
  })
  await page.getByRole('button', { name: 'Retry connection', exact: true }).click()
  await page.getByRole('switch', { name: 'Enable Device Hub', exact: true }).waitFor()
  await page.evaluate(() => window.streamStatus(true))
  assert.equal(
    await page.evaluate(() => window.streamOnline()),
    true,
    'Stream must be live before the failed read',
  )
  const liveBefore = await page.evaluate(() => ({
    active: window.workspaceContext.activeRuntimeId,
    revision: window.workspaceContext.snapshot.revision,
  }))
  await page.evaluate(async () => {
    window.failSnapshot = true
    await window.workspaceContext.refreshRuntime(window.profiles[0]).catch(() => {})
  })
  assert.deepEqual(
    await page.evaluate(() => ({
      active: window.workspaceContext.activeRuntimeId,
      revision: window.workspaceContext.snapshot.revision,
    })),
    liveBefore,
  )
  assert.equal(
    await page.evaluate(() => window.workspaceContext.connected),
    true,
    'An auxiliary read failure must keep the healthy stream connected',
  )
  assert.equal(await page.getByRole('button', { name: 'Retry connection', exact: true }).count(), 0)
  await page.evaluate(async () => {
    window.failSnapshot = false
    window.authFailed = true
    await window.workspaceContext.refreshRuntime(window.profiles[0]).catch(() => {})
  })
  await page.waitForFunction(() => !window.workspaceContext.connected)
  await page.getByRole('button', { name: 'Retry connection', exact: true }).waitFor()
  await page.evaluate(async () => {
    window.authFailed = false
    window.streamStatus(false)
    await window.workspaceContext.refreshRuntime(window.profiles[0])
  })
  await page.getByRole('switch', { name: 'Enable Device Hub', exact: true }).waitFor()

  await page.evaluate(() => window.editWorkspace())
  await page.waitForFunction(() =>
    window.workspaceContext.syncError?.includes('Workspace conflict'),
  )
  assert.deepEqual(
    await page.evaluate(() => window.readDeviceHub()),
    { enabled: true, hosts: [] },
    'Device Hub reads must not wait for conflicting workspace writes',
  )
  assert.deepEqual(
    await page.evaluate(() => window.stopTask()),
    { ok: true },
    'Stop must bypass failing desktop workspace flushes',
  )
  await page.evaluate(() => window.changeSettings())
  await page.waitForFunction(() =>
    window.calls.some((call) => call.path === '/api/agents/settings/sync'),
  )
  assert.match(
    await page.evaluate(() => window.workspaceContext.syncError),
    /Workspace conflict/,
    'Shared settings must sync while unrelated workspace edits await recovery',
  )
  await page.evaluate(() => {
    window.failWorkspace = false
  })
  await page.evaluate(() => window.workspaceContext.retrySync())
  await page.waitForFunction(() => !window.workspaceContext.syncError)

  // A legacy receipt runtime automatically keeps competing host values while
  // applying independent fields and durably retaining the superseded intent.
  await page.evaluate(() => {
    window.failRecoveryStorage = true
    window.server = {
      ...window.server,
      revision: window.server.revision + 1,
      workspace: {
        ...window.server.workspace,
        agents: window.server.workspace.agents.map((agent) => ({
          ...agent,
          name: 'Competing host name',
        })),
      },
    }
    window.workspaceContext.setWorkspace((value) => ({
      ...value,
      agents: value.agents.map((agent) => ({
        ...agent,
        name: 'My local name',
        instructions: 'Preserve these local instructions',
      })),
    }))
  })
  await page.waitForFunction(() =>
    window.workspaceContext.syncError?.includes('Recovery storage temporarily unavailable'),
  )
  await page.evaluate(() => {
    window.failRecoveryStorage = false
  })
  await page.waitForFunction(
    () =>
      !window.workspaceContext.pendingSync &&
      window.workspaceContext.workspace.agents[0].instructions ===
        'Preserve these local instructions',
  )
  const agent = await page.evaluate(() => window.workspaceContext.workspace.agents[0])
  assert.equal(agent.name, 'Competing host name')
  assert.equal(await page.getByRole('button', { name: 'Keep my edit', exact: true }).count(), 0)

  await page.evaluate(async () => {
    window.autoReconcile = true
    window.server = { ...window.server, workspaceReconciliationSupported: true }
    await window.workspaceContext.refreshRuntime(window.profiles[0])
    window.editWorkspace()
  })
  await page.waitForFunction(
    () =>
      !window.workspaceContext.pendingSync &&
      window.workspaceContext.workspace.agents[0].name === window.server.workspace.agents[0].name,
  )
  const recoveries = await page.evaluate(() => window.seedLegacyRecoveries())
  assert.ok(recoveries.migrated.some((edit) => edit.id === 'legacy-local'))
  assert.equal(recoveries.all.filter((edit) => edit.id === 'new-local').length, 1)
  const more = page.getByRole('button', { name: 'More actions for Computer 0', exact: true })
  await more.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('menuitem', { name: 'Update address for Computer 0', exact: true }).waitFor()
  await page.getByRole('menuitem', { name: 'Reconnect Computer 0', exact: true }).waitFor()
  const forget = page.getByRole('menuitem', { name: 'Forget Computer 0', exact: true })
  assert.match(await forget.getAttribute('class'), /text-destructive/)
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === 'More actions for Computer 0',
  )
  assert.equal(await more.evaluate((button) => button === document.activeElement), true)
  await more.click()
  await page.getByRole('menuitem', { name: 'Recovered edits', exact: true }).click()
  await page
    .getByRole('dialog')
    .getByText('2026-10-13T00:00:00Z · agents/agent', { exact: true })
    .click()
  await page
    .getByRole('dialog')
    .getByText(/Recovered local name/)
    .waitFor()
  await page.getByRole('button', { name: 'Load older edits', exact: true }).click()
  await page.getByRole('dialog').getByText('2026-10-01 · agents/agent', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.corruptLocalRecoveries())
  await more.click()
  await page.getByRole('menuitem', { name: 'Recovered edits', exact: true }).click()
  await page
    .getByRole('dialog')
    .getByText('Local recovered edits could not be read. They remain preserved on this device.', {
      exact: true,
    })
    .waitFor()
  await page
    .getByRole('dialog')
    .getByText('2026-10-13T00:00:00Z · agents/agent', { exact: true })
    .waitFor()
  await page.keyboard.press('Escape')

  await more.click()
  await page.getByRole('menuitem', { name: 'Update address for Computer 0', exact: true }).click()
  const addressDialog = page.getByRole('dialog', { name: 'Update connection address', exact: true })
  await addressDialog.getByRole('textbox', { name: 'Runtime address', exact: true }).waitFor()
  const codeField = addressDialog.getByLabel('Pairing code', { exact: true })
  assert.equal(await codeField.inputValue(), '')
  for (const code of ['12345678', '1234 5678', '1234-5678']) {
    await codeField.fill('')
    await codeField.focus()
    await page.keyboard.insertText(code)
    assert.equal(await codeField.inputValue(), '12345678', `Accept pairing code ${code}`)
    assert.equal(await codeField.evaluate((input) => input.checkValidity()), true)
  }
  await addressDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(
    await page.evaluate(
      () => window.workspaceContext.runtimeRegistry.profiles[0].connection.address,
    ),
    'http://host0.lan:8787',
    'Opening address pairing keeps the existing HTTP connection until pairing succeeds',
  )

  await page.evaluate(() => window.saveMessage())
  assert.equal((await page.evaluate(() => window.pendingCommands())).length, 1)
  await more.click()
  await page.getByRole('menuitem', { name: 'Discard saved actions (1)', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.workspaceContext.discardAndReload())
  const pending = await page.evaluate(() => window.pendingCommands())
  assert.equal(pending.length, 1, 'Workspace reload must retain saved commands')
  assert.equal(pending[0].input.text, 'Do not lose this command')
  await page.evaluate(() => window.seedReviewedAction())
  await page.getByRole('button', { name: 'Review saved actions', exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: /Saved actions/ })
  await dialog.getByText('Do not lose this command', { exact: true }).waitFor()
  const selected = dialog.locator('li').filter({ hasText: 'Review this second message' })
  await selected.getByText('Thread: another-thread', { exact: true }).waitFor()
  // Declining credential replay does not send or remove anything.
  await selected.getByRole('button', { name: 'Retry action', exact: true }).click()
  const retryConfirm = page.getByRole('dialog', { name: 'Retry this saved action?' })
  await retryConfirm.getByRole('button', { name: 'Cancel', exact: true }).click()
  await retryConfirm.waitFor({ state: 'hidden' })
  assert.equal((await page.evaluate(() => window.pendingCommands())).length, 2)
  await page.evaluate(() => {
    window.deliverMessage = 'second-message'
  })
  await selected.getByRole('button', { name: 'Retry action', exact: true }).click()
  await retryConfirm.getByRole('button', { name: 'Retry action', exact: true }).click()
  await page.waitForFunction(async () => (await window.pendingCommands()).length === 1)
  await selected.waitFor({ state: 'detached' })
  assert.equal(
    (await page.evaluate(() => window.pendingCommands()))[0].input.text,
    'Do not lose this command',
  )
  await dialog.getByRole('button', { name: 'Discard action', exact: true }).click()
  const discardConfirm = page.getByRole('dialog', { name: 'Discard this saved action?' })
  await discardConfirm.getByRole('button', { name: 'Cancel', exact: true }).click()
  await discardConfirm.waitFor({ state: 'hidden' })
  assert.equal((await page.evaluate(() => window.pendingCommands())).length, 1)
  await dialog.getByRole('button', { name: 'Discard action', exact: true }).click()
  await discardConfirm.getByRole('button', { name: 'Discard action', exact: true }).click()
  await dialog.getByText('No saved actions remain.', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click()
  await page.evaluate(() => window.mountLauncher())
  await page.waitForFunction(() => !!window.launcherContext)
  assert.deepEqual(await page.evaluate(() => window.checkCacheFactories()), {
    closed: [true, true],
    recreated: [true, true],
    value: 'launcher recovered',
  })
  assert.deepEqual(errors, [])
  const offline = await browser.newPage()
  await offline.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await offline.goto('http://localhost/')
  await offline.addScriptTag({ content: built.outputFiles[0].text })
  await offline.waitForFunction(
    () => window.workspaceContext?.connected && window.workspaceContext.runtimes[1]?.connected,
  )
  await offline.evaluate(async () => {
    window.offlineWorkspace = true
    window.failSnapshot = true
    window.editWorkspace()
    await window.workspaceContext.switchRuntime(window.profiles[1].id)
  })
  await offline.waitForFunction(
    () => window.workspaceContext.activeRuntimeId === window.profiles[1].id,
  )
  await offline.evaluate(async () => {
    await window.workspaceContext.refreshRuntime(window.profiles[0]).catch(() => {})
    await window.workspaceContext.switchRuntime(window.profiles[0].id)
  })
  await offline.waitForFunction(
    () =>
      window.workspaceContext.activeRuntimeId === window.profiles[0].id &&
      !window.workspaceContext.connected &&
      window.workspaceContext.workspace.agents[0]?.name === 'Edited',
  )
  await offline.evaluate(async () => {
    window.offlineWorkspace = false
    window.failSnapshot = false
    window.failWorkspace = false
    await window.workspaceContext.refreshRuntime(window.profiles[0])
    await window.workspaceContext.flush()
  })
  assert.equal(
    await offline.evaluate(() => window.server.workspace.agents[0].name),
    'Edited',
    'The original computer receives its queued edit after reconnect',
  )
  assert.equal(
    await offline.evaluate(async () => {
      await window.workspaceContext.switchRuntime(window.profiles[1].id)
      window.authFailed = true
      await window.workspaceContext.refreshRuntime(window.profiles[0]).catch(() => {})
      try {
        await window.workspaceContext.switchRuntime(window.profiles[0].id)
      } catch (error) {
        return error.status
      }
    }),
    401,
    'A rejected pairing does not open using the offline fallback',
  )
  const shared = await browser.newContext()
  await shared.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  const tabs = await Promise.all([shared.newPage(), shared.newPage()])
  for (const tab of tabs) {
    await tab.goto('http://localhost/')
    await tab.addScriptTag({ content: built.outputFiles[0].text })
    await tab.waitForFunction(() => window.workspaceContext?.connected)
  }
  await tabs[0].evaluate(async () => {
    await window.workspaceContext.switchRuntime(window.profiles[1].id)
    await window.publishRegistry(4)
  })
  await tabs[1].waitForFunction(() =>
    window.workspaceContext.runtimeRegistry.profiles[4].name.endsWith('renamed'),
  )
  assert.deepEqual(
    await tabs[1].evaluate(async () => {
      await window.readDeviceHub()
      return [
        window.workspaceContext.activeRuntimeId === window.profiles[0].id,
        window.workspaceContext.connection.address,
        window.calls.filter(({ path }) => path === '/api/device-hosts').at(-1).host,
      ]
    }),
    [true, 'http://host0.lan:8787', 'host0.lan:8787'],
  )
  await tabs[1].evaluate(() => window.workspaceContext.discardAndReload())
  assert.equal(await tabs[1].evaluate(async () => !!(await window.recoveryCopy(0))), true)
  assert.equal(await tabs[1].evaluate(() => window.recoveryCopy(1)), null)
  const computerName = 'Computer 5 renamed'
  const selectForget = async () => {
    await page
      .getByRole('button', { name: `More actions for ${computerName}`, exact: true })
      .click()
    await page.getByRole('menuitem', { name: `Forget ${computerName}`, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: `Forget ${computerName}?`, exact: true })
    await dialog.waitFor()
    return dialog
  }
  const revocations = () =>
    page.evaluate(() => window.calls.filter(({ path }) => path === '/api/devices/revoke-self'))
  const forgetDialog = await selectForget()
  assert.equal((await revocations()).length, 0)
  await forgetDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await forgetDialog.waitFor({ state: 'hidden' })
  assert.equal((await revocations()).length, 0)
  await selectForget()
  await forgetDialog.getByRole('button', { name: 'Forget computer', exact: true }).click()
  await forgetDialog.waitFor({ state: 'hidden' })
  const forgotten = await revocations()
  assert.deepEqual(
    forgotten.map(({ host }) => host),
    ['host5.lan:8787'],
  )
  assert.equal(
    await page.getByRole('button', { name: `Manage ${computerName}`, exact: true }).count(),
    0,
  )
  await shared.close()
  console.log(
    'Workspace recovery: six HTTP hosts, offline switching and edit recovery, scoped polling, Device Hub reads, settings retry, automatic conflict reconciliation, Stop bypass and selective action recovery passed.',
  )
} finally {
  await browser.close()
}
