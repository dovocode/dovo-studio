#!/usr/bin/env node
/** Real Electron coverage of find IPC, native shortcuts, cross-origin frames and JSON responses. */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(join(desktop, 'package.json'))
const work = mkdtempSync(join(tmpdir(), 'dovo-page-tools-'))
const screenshots = fileURLToPath(new URL('../../../work/browser-page-tools/', import.meta.url))
mkdirSync(screenshots, { recursive: true })
symlinkSync(join(desktop, 'node_modules'), join(work, 'node_modules'), 'junction')
mkdirSync(join(work, 'studio'))
symlinkSync(
  join(desktop, '../../tools/chrome-tab-export'),
  join(work, 'studio', 'chrome-tab-export'),
  'junction',
)
writeFileSync(join(work, 'studio', 'index.html'), '<!doctype html><title>Studio</title>')
writeFileSync(
  join(work, 'studio', 'preload.cjs'),
  `const {contextBridge,ipcRenderer}=require('electron');const actions=[];ipcRenderer.on('browser:context-action',(_event,action)=>actions.push(action));contextBridge.exposeInMainWorld('bridge',{browser:command=>ipcRenderer.invoke('preview:browser',command),actions:()=>actions});`,
)
writeFileSync(
  join(work, 'main.ts'),
  String.raw`
import assert from 'node:assert/strict'
import { app, BrowserWindow, WebContentsView, clipboard, dialog, Menu } from 'electron'
import { createServer } from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { registerBrowser } from ${JSON.stringify(join(desktop, 'electron/browser.ts'))}
import { registerBrowserWindows } from ${JSON.stringify(join(desktop, 'electron/browser-window.ts'))}
import { studioContents } from ${JSON.stringify(join(desktop, 'electron/studio-window.ts'))}
void (async () => {
const work = process.env.SMOKE_DIR!
app.setPath('userData', join(work, 'user-data'))
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const payload = '{"id":900719925474099312345,"html":"<script>window.pwned=true</script>","ok":true,"items":[1,2]}'
let jsonRequests = 0
const server = createServer((request,response) => {
  if(request.url==='/manifest.json')response.writeHead(200,{'Content-Type':'application/manifest+json'}).end(JSON.stringify({name:'Sample',start_url:'/start',display:'standalone'}))
  else if(request.url==='/start-check') response.writeHead(200,{'Set-Cookie':'isolated=1; Path=/'}).end('<p>Start</p>')
  else if(request.url==='/end-check')response.end(request.headers.cookie==='isolated=1'?'<p>Isolated replay</p>':'<p>Wrong session</p>')
  else if(request.url==='/missing')response.writeHead(404).end('Missing')
  else if (request.url === '/json') {
    jsonRequests++
    response.writeHead(200, {'Content-Type':'application/problem+json','Content-Security-Policy':"default-src 'none'; style-src 'none'"}).end(payload)
  } else if (request.url === '/invalid') response.writeHead(200, {'Content-Type':'application/json'}).end('{broken')
  else if (request.url === '/download') {
    response.writeHead(200, {'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="native-test.bin"','Content-Length':655360})
    let sent = 0
    const timer = setInterval(() => {response.write(Buffer.alloc(65536));if (++sent === 10) {clearInterval(timer);response.end()}},100)
    response.on('close', () => clearInterval(timer))
  }
  else if (request.url === '/call') response.end('<!doctype html><title>Teams-style call</title><video id="call" autoplay muted></video><script>' +
    "const canvas=document.createElement('canvas');const context=canvas.getContext('2d');window.callColor='green';" +
    "function draw(){context.fillStyle=window.callColor;context.fillRect(0,0,300,150);requestAnimationFrame(draw)}draw();" +
    "window.callReady=(async()=>{const stream=canvas.captureStream(30);const sender=new RTCPeerConnection();const receiver=new RTCPeerConnection();window.callPeers=[sender,receiver];" +
    "receiver.ontrack=event=>{call.srcObject=event.streams[0]};for(const track of stream.getTracks())sender.addTrack(track,stream);" +
    "const gathered=peer=>new Promise(resolve=>{if(peer.iceGatheringState==='complete')return resolve();const ready=()=>{if(peer.iceGatheringState==='complete'){peer.removeEventListener('icegatheringstatechange',ready);resolve()}};peer.addEventListener('icegatheringstatechange',ready)});" +
    "await sender.setLocalDescription(await sender.createOffer());await gathered(sender);await receiver.setRemoteDescription(sender.localDescription);" +
    "await receiver.setLocalDescription(await receiver.createAnswer());await gathered(receiver);await sender.setRemoteDescription(receiver.localDescription)})();" +
    "navigator.mediaSession.setActionHandler('enterpictureinpicture',async()=>{const child=await documentPictureInPicture.requestWindow({width:420,height:280,disallowReturnToOpener:!!window.disallowReturn});child.document.body.append(document.getElementById('call'));child.addEventListener('pagehide',()=>{window.closedWhileHidden=document.hidden;if(!document.hidden)document.body.append(child.document.getElementById('call'))},{once:true})});</script>")
  else if (request.url === '/draft-form') response.end('<!doctype html><script>window.addEventListener("message",event=>{if(event.source===document.querySelector("iframe").contentWindow)window.draftState=event.data})</script><iframe src="http://localhost:'+port+'/draft-field"></iframe>')
  else if (request.url === '/draft-field') response.end('<!doctype html><textarea></textarea><script>const field=document.querySelector("textarea");window.addEventListener("message",event=>{if(event.data==="focus-draft"){field.focus();field.dispatchEvent(new InputEvent("input",{bubbles:true}))}else if(event.data==="read-draft")parent.postMessage(field.value,"*")});field.oninput=()=>parent.postMessage(field.value,"*");parent.postMessage("ready","*")</script>')
  else if (request.url === '/frame') response.end('<!doctype html><p>frame world</p>')
  else response.end('<!doctype html><p>Hello <b>world</b> world</p><p hidden>world hidden</p><div id="shadow"></div><iframe src="http://localhost:'+port+'/frame"></iframe><script>document.getElementById("shadow").attachShadow({mode:"open"}).innerHTML="<p>shadow world</p>"</script>')
})
await new Promise<void>(resolve => server.listen(0,'0.0.0.0',resolve))
const port = (server.address() as {port:number}).port
const origin = 'http://127.0.0.1:'+port
process.env.DOVO_BROWSER_POLICY_PATH=join(work,'browser-policy.json')
writeFileSync(process.env.DOVO_BROWSER_POLICY_PATH,JSON.stringify({version:1,navigation:{urlBlocklist:[origin+'/managed-deny']},chromeLaunch:{blockedProfiles:['restricted']}}))
await app.whenReady()
const index = join(work,'studio','index.html')
writeFileSync(process.env.DOVO_SETTINGS_PATH!,JSON.stringify({app:{browserWorkspaceEnabled:true,browserProfiles:[{id:'default',name:'Default'}]}}))
const studio = new BrowserWindow({width:1000,height:800,webPreferences:{preload:join(work,'studio','preload.cjs'),sandbox:true,contextIsolation:true}})
const windows = registerBrowserWindows(index,join(work,'studio','preload.cjs'))
const placeholder = {action:'sync-tabs',key:'workspace',activeId:'empty',tabs:[{key:'empty-key',tab:{id:'empty',url:'',title:'',kind:'web',profileId:'default'}}]}
const bridge = registerBrowser(index,undefined,undefined,{
  ...windows,
  main:async()=>studio,
  create:async()=>{
    const target=await windows.create()
    await studioContents(target).executeJavaScript('window.bridge.browser('+JSON.stringify(placeholder)+')')
    return target
  },
})
windows.onClose(bridge.returnWindowTabs)
const previousClipboard = await clipboard.readText()
try {
  await studio.loadFile(index)
  const call = (command: object) => studio.webContents.executeJavaScript('window.bridge.browser('+JSON.stringify(command)+')')
  await call({action:'show',key:'page',url:origin+'/page',workspaceBrowser:true,bounds:{x:0,y:40,width:1000,height:760}})
  const history=join(work,'History')
  const db=new DatabaseSync(history)
  db.exec("CREATE TABLE urls(id INTEGER PRIMARY KEY,url TEXT,title TEXT,last_visit_time INTEGER,hidden INTEGER DEFAULT 0); INSERT INTO urls VALUES(1,'https://history.example/path','Example history',13370000000000000,0)")
  db.close()
  const originalDialog=dialog.showOpenDialog
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[history]})
  try{
    const selected=await call({action:'import-chrome',key:'page',profileId:'default'})
    assert.equal(selected.importedChrome.history[0].url,'https://history.example/path')
    await assert.rejects(call({action:'import-chrome',key:'page',profileId:'private-00000000-0000-4000-8000-000000000000'}),/regular profile/)
    const helper={action:'save-chrome-helper',key:'page',profileId:'default'}
    dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]})
    assert.equal(await call(helper),undefined)
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[work]})
    const saved=await call(helper)
    const again=await call(helper)
    assert.notEqual(saved.chromeHelperFolder,again.chromeHelperFolder)
    for (const name of ['manifest.json','popup.js','popup.html','popup.css','exporter.js'])
      assert.deepEqual(readFileSync(join(saved.chromeHelperFolder,name)),readFileSync(join(work,'studio','chrome-tab-export',name)))
  }finally{dialog.showOpenDialog=originalDialog}
  const view = studio.contentView.children.find(child => child instanceof WebContentsView) as WebContentsView
  const page = view.webContents
  for(let i=0;i<100 && (page.isLoading() || page.mainFrame.framesInSubtree.length < 2);i++) await wait(20)
  assert.equal((await call({action:'browser-reader',key:'page'})).article,'Hello world world')
  assert.equal((await call({action:'start-error-tracking',key:'page'})).trackedErrors,0)
  await page.executeJavaScript('console.error("private console detail")')
  await page.executeJavaScript("document.head.insertAdjacentHTML('beforeend','<link rel=manifest href=/manifest.json>')")
  const manage=(operation:string,app?:object)=>call({action:'web-apps',operation,app,key:'page',profileId:'default'})
  const {candidate}=await manage('inspect')
  assert.deepEqual(candidate,{name:'Sample',url:origin+'/start',manifestId:origin+'/start'})
  await assert.rejects(manage('install',{...candidate,url:origin+'/changed'}),/changed/)
  await assert.rejects(manage('install-system',{...candidate,manifestId:origin+'/other'}),/changed/)
  const originalMessage=dialog.showMessageBox
  dialog.showMessageBox=async()=>({response:0,checkboxChecked:false})
  try {
    const canceled = await manage('install-system',candidate)
    assert.equal(canceled.webAppCanceled,true)
    assert.deepEqual(canceled.webApps,[])
  }
  finally {dialog.showMessageBox=originalMessage}
  assert.equal((await manage('install',candidate)).webApps.length,1)
  assert.equal((await manage('install',candidate)).webApps.length,1)
  assert.deepEqual((await manage('list')).webApps,[{name:candidate.name,url:candidate.url}])
  assert.equal((await manage('remove',{name:candidate.name,url:candidate.url})).webApps.length,0)
  const workflow={action:'replay-browser',key:'page',profileId:'default',origin,paths:['/start-check','/end-check'],expected:'Isolated replay'}
  await page.executeJavaScript("document.cookie='existing=1; Path=/'")
  const replay=await call(workflow)
  assert.match(replay.image,/^data:image\/png;base64,/)
  assert.equal(await page.executeJavaScript('document.cookie'),'existing=1')
  await assert.rejects(call({...workflow,paths:['/end-check']}),/expected text/)
  await assert.rejects(call({...workflow,paths:['/managed-deny']}),/Could not load/)
  await assert.rejects(call({...workflow,paths:['/missing']}),/HTTP 404/)
  await assert.rejects(call({...workflow,paths:['//another.test/']}),/paths on this site/)
  await assert.rejects(call({...workflow,profileId:'other'}),/regular tab/)
  const investigation=await call({action:'browser-investigation',key:'page'})
  assert.ok(investigation.health.timeline.some(sample=>sample.errors>0))
  assert.ok((await call({action:'status',key:'page'})).trackedErrors>0)
  assert.ok(!JSON.stringify(investigation.health).includes('private console detail'))
  await call({action:'clear-error-tracking',key:'page'})
  assert.equal((await call({action:'status',key:'page'})).trackedErrors,undefined)
  assert.match(investigation.image,/^data:image\/png;base64,/)
  assert.equal(investigation.health.chromium,process.versions.chrome)
  assert.equal(investigation.health.width,view.getBounds().width)
  await page.executeJavaScript("document.body.insertAdjacentHTML('beforeend','<section id=\"contact\" style=\"position:fixed;inset:0;z-index:999999;background:white\"><input type=password autocomplete=name><input autocomplete=email hidden><input autocomplete=email value=\"existing\"><input autocomplete=email><input autocomplete=tel disabled><input autocomplete=\"shipping address-line1\"><input autocomplete=cc-number></section>')")
  const contact={action:'fill-contact',key:'page',profileId:'default',url:origin+'/page',revision:(await call({action:'status',key:'page'})).documentRevision,fields:[{field:'name',value:'Example'},{field:'email',value:'mail@example.test'},{field:'tel',value:'1234'},{field:'address-line1',value:'Main Street'}]}
  await assert.rejects(call({...contact,action:'fill-payment',fields:[{field:'cc-name',value:'Example'}]}),/HTTPS/)
  await assert.rejects(call({...contact,url:origin+'/stale'}),/review the contact/)
  await assert.rejects(call({...contact,revision:contact.revision+1}),/review the contact/)
  await assert.rejects(call({...contact,profileId:'other'}),/review the contact/)
  await assert.rejects(call({...contact,fields:[{field:'cc-number',value:'0000'}]}))
  assert.equal((await call(contact)).filledFields,2)
  assert.deepEqual(await page.executeJavaScript('Array.from(document.querySelectorAll("#contact input"),el=>el.value)'),['','','existing','mail@example.test','','Main Street',''])
  assert.equal((await call(contact)).filledFields,0)
  await page.executeJavaScript('document.getElementById("contact").remove()')
  // The trusted HTTPS fixture exists only inside this temporary Electron session.
  const checkout='https://checkout.example.test/'
  page.session.protocol.handle('https',request=>new Response(request.url===checkout?'<form><input autocomplete=cc-name><input autocomplete=cc-csc><input autocomplete=cc-exp value="existing"></form>':'',{headers:{'content-type':'text/html'}}))
  try{
    await page.loadURL(checkout)
    const pageOrigin=await page.executeJavaScriptInIsolatedWorld(1006,[{code:"[window===window.top,isSecureContext,location.href,location.origin]"}])
    assert.deepEqual(pageOrigin,[true,true,checkout,new URL(checkout).origin])
    const pay={action:'fill-payment',key:'page',profileId:'default',url:checkout,revision:(await call({action:'status',key:'page'})).documentRevision,fields:[{field:'cc-name',value:'Example'},{field:'cc-exp',value:'12/29'}]}
    await assert.rejects(call({...pay,revision:pay.revision+1}),/HTTPS/)
    assert.equal((await call(pay)).filledFields,1)
    assert.deepEqual(await page.executeJavaScript('Array.from(document.querySelectorAll("input"),el=>el.value)'),['Example','','existing'])
    assert.equal((await call(pay)).filledFields,0)
    assert.equal(page.getURL(),checkout)
    // CDP keeps the test authenticator in memory. Nothing is enrolled with the host's provider.
    page.focus()
    const attached=page.debugger.isAttached()
    if(!attached)page.debugger.attach('1.3')
    try {
      await page.debugger.sendCommand('WebAuthn.enable')
      const {authenticatorId}=await page.debugger.sendCommand('WebAuthn.addVirtualAuthenticator',{
        options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true},
      })
      const proof=await page.executeJavaScript('('+ (async function(){
        const random=()=>crypto.getRandomValues(new Uint8Array(32))
        const created=await navigator.credentials.create({publicKey:{
          rp:{name:'Dovo fixture'},user:{id:random(),name:'test',displayName:'Test'},
          challenge:random(),pubKeyCredParams:[{type:'public-key',alg:-7}],
          authenticatorSelection:{residentKey:'required',userVerification:'required'},timeout:10000,
        }}) as PublicKeyCredential
        const challenge=random()
        const used=await navigator.credentials.get({publicKey:{challenge,userVerification:'required',
          allowCredentials:[{type:'public-key',id:created.rawId}],timeout:10000,
        }}) as PublicKeyCredential
        const result=used.response as AuthenticatorAssertionResponse
        const bytes=(value:ArrayBuffer)=>Array.from(new Uint8Array(value))
        return {same:created.id===used.id,challenge:Array.from(challenge),client:bytes(result.clientDataJSON),
          authenticator:bytes(result.authenticatorData),signature:bytes(result.signature),
          key:bytes((created.response as AuthenticatorAttestationResponse).getPublicKey()!)}
      }).toString()+')()',true)
      assert.equal(proof.same,true)
      const client=JSON.parse(Buffer.from(proof.client).toString())
      assert.equal(client.origin,new URL(checkout).origin)
      assert.equal(client.challenge,Buffer.from(proof.challenge).toString('base64url'))
      assert.equal(client.type,'webauthn.get')
      const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest()
      assert.deepEqual(Buffer.from(proof.authenticator).subarray(0,32),hash(new URL(checkout).hostname))
      assert.equal(proof.authenticator[32]&5,5)
      assert.ok(verify('sha256',Buffer.concat([Buffer.from(proof.authenticator),hash(Buffer.from(proof.client))]),
        createPublicKey({key:Buffer.from(proof.key),type:'spki',format:'der'}),Buffer.from(proof.signature)))
      await page.debugger.sendCommand('WebAuthn.removeVirtualAuthenticator',{authenticatorId})
    } finally {
      await page.debugger.sendCommand('WebAuthn.disable')
      if(!attached)page.debugger.detach()
    }
  }finally{page.session.protocol.unhandle('https')}
  await page.loadURL(origin+'/page')
  // Editing accelerators must follow the focused native page, then return to Studio's thread.
  Menu.setApplicationMenu(Menu.buildFromTemplate([{role:'editMenu'}]))
  const copyModifiers = [process.platform === 'darwin' ? 'meta' : 'control']
  await page.executeJavaScript("const draft=document.createElement('textarea');draft.id='copy-draft';draft.value='Browser selection ✓ '+ 'long text '.repeat(4000);document.body.append(draft);draft.focus();draft.select()")
  page.focus()
  page.sendInputEvent({type:'keyDown',keyCode:'c',modifiers:copyModifiers})
  page.sendInputEvent({type:'keyUp',keyCode:'c',modifiers:copyModifiers})
  const browserCopy = 'Browser selection ✓ '+ 'long text '.repeat(4000)
  for(let i=0;i<50 && (await clipboard.readText())!==browserCopy;i++) await wait(20)
  assert.equal(await clipboard.readText(),browserCopy,'Copy shortcut uses the full focused browser selection')
  await call({action:'hide',key:'page'})
  await studio.webContents.executeJavaScript("const text=document.createElement('p');text.textContent='Thread selection ✓';document.body.append(text);const range=document.createRange();range.selectNodeContents(text);getSelection().removeAllRanges();getSelection().addRange(range)")
  studio.webContents.focus()
  studio.webContents.sendInputEvent({type:'keyDown',keyCode:'c',modifiers:copyModifiers})
  studio.webContents.sendInputEvent({type:'keyUp',keyCode:'c',modifiers:copyModifiers})
  for(let i=0;i<50 && (await clipboard.readText())!=='Thread selection ✓';i++) await wait(20)
  assert.equal(await clipboard.readText(),'Thread selection ✓','Copy follows focus back from browser to thread')
  await call({action:'show',key:'page',url:origin+'/page',workspaceBrowser:true,bounds:{x:0,y:40,width:1000,height:760}})
  await page.executeJavaScript("document.getElementById('copy-draft').remove()")
  // Zoom applies from native focus, follows same-site navigation, and persists per profile.
  assert.equal((await call({action:'zoom',key:'page',direction:'in'})).zoomFactor,1.1)
  page.focus()
  page.sendInputEvent({type:'keyDown',keyCode:'=',modifiers:[process.platform==='darwin'?'meta':'control']})
  page.sendInputEvent({type:'keyUp',keyCode:'=',modifiers:[process.platform==='darwin'?'meta':'control']})
  await wait(100)
  assert.equal(page.getZoomFactor(),1.25)
  await page.loadURL(origin+'/page?again')
  assert.equal(page.getZoomFactor(),1.25)
  assert.equal(JSON.parse(readFileSync(join(work,'user-data','browser-zoom','default.json'),'utf8'))[origin],1.25)
  await call({action:'show',key:'other-profile',url:origin+'/page',profileId:'other',workspaceBrowser:true,bounds:{x:0,y:40,width:1000,height:760}})
  assert.equal((await call({action:'status',key:'other-profile'})).zoomFactor,1)
  await call({action:'close',key:'other-profile'})
  await call({action:'show',key:'page',url:origin+'/page?again',workspaceBrowser:true,bounds:{x:0,y:40,width:1000,height:760}})
  const privateProfile='private-00000000-0000-4000-8000-000000000008'
  await call({action:'show',key:'private-page',url:origin+'/page',profileId:privateProfile,workspaceBrowser:true,bounds:{x:0,y:40,width:1000,height:760}})
  await assert.rejects(call({action:'start-error-tracking',key:'private-page'}),/regular website tab/)
  await assert.rejects(call({action:'browser-reader',key:'private-page'}),/regular website tab/)
  await assert.rejects(call({action:'browser-investigation',key:'private-page'}),/regular website tab/)
  assert.equal((await call({action:'zoom',key:'private-page',direction:'in'})).zoomFactor,1.1)
  assert.equal(existsSync(join(work,'user-data','browser-zoom',privateProfile+'.json')),false)
  await call({action:'close',key:'private-page'})
  await call({action:'show',key:'private-page',url:origin+'/page',profileId:privateProfile,workspaceBrowser:true,bounds:{x:0,y:40,width:1000,height:760}})
  assert.equal((await call({action:'status',key:'private-page'})).zoomFactor,1,'Private zoom is forgotten with its last tab')
  await call({action:'close',key:'private-page'})
  await call({action:'show',key:'page',url:origin+'/page?again',workspaceBrowser:true,bounds:{x:0,y:40,width:1000,height:760}})
  await call({action:'zoom',key:'page',direction:'reset'})
  assert.equal(page.getZoomFactor(),1)
  let printed = 0
  const originalPrint = page.print.bind(page)
  page.print = (_options, callback) => {printed++; callback?.(true,'')}
  await call({action:'print',key:'page'})
  page.focus()
  page.sendInputEvent({type:'keyDown',keyCode:'p',modifiers:[process.platform==='darwin'?'meta':'control']})
  page.sendInputEvent({type:'keyUp',keyCode:'p',modifiers:[process.platform==='darwin'?'meta':'control']})
  await wait(100)
  assert.equal(printed,2)
  page.print = originalPrint
  const originalSave = dialog.showSaveDialog
  dialog.showSaveDialog = async () => ({canceled:false,filePath:join(work,'page.pdf')})
  await call({action:'save-pdf',key:'page'})
  assert.equal(readFileSync(join(work,'page.pdf')).subarray(0,5).toString(),'%PDF-')
  dialog.showSaveDialog = originalSave
  const downloads = (operation = 'list', id?: number, profileId = 'default') => call({action:'downloads',key:'page',profileId,operation,...(id===undefined?{}:{id})})
  page.session.on('will-download', (_event,item) => item.setSavePath(join(work,'download-'+Date.now()+'.bin')))
  page.downloadURL(origin+'/download')
  let download
  for(let i=0;i<100;i++) {download = (await downloads()).downloads[0];if(download?.bytesReceived>0)break;await wait(30)}
  assert.equal((await downloads()).downloads.length,1,'Native and extension APIs share one download tracker')
  assert.equal(download.state,'in_progress')
  await downloads('pause',download.id)
  assert.equal((await downloads()).downloads[0].paused,true)
  await downloads('cancel',download.id)
  for(let i=0;i<50 && (await downloads()).downloads[0].state==='in_progress';i++)await wait(20)
  assert.equal((await downloads()).downloads[0].state,'interrupted')
  assert.equal((await downloads('list',undefined,'other')).downloads.length,0,'Downloads stay in their profile')
  await downloads('retry',download.id)
  let completed
  for(let i=0;i<100;i++){completed=(await downloads()).downloads.find(item=>item.id!==download.id);if(completed?.state==='complete')break;await wait(30)}
  assert.equal(completed.state,'complete')
  assert.equal(completed.bytesReceived,655360)
  assert.equal(completed.exists,true)
  assert.equal((await downloads('require-scan')).requireDownloadScan,true)
  assert.equal((await downloads('list',undefined,'other')).requireDownloadScan,true)
  const checked=(await downloads('scan',completed.id)).downloads.find(item=>item.id===completed.id)
  assert.ok(['clean','error','timeout','unavailable'].includes(checked.malwareScan.status))
  assert.equal((await downloads('disable-scan')).requireDownloadScan,false)
  const find = (text: string, options: object = {}) => call({action:'find',key:'page',text,regex:false,matchCase:false,...options})
  assert.equal((await find('world')).find.total,4)
  assert.equal(await page.executeJavaScript('CSS.highlights.get("dovo-find").size'),3)
  assert.equal((await find('world',{direction:'next'})).find.active,2)
  assert.equal((await find('world',{direction:'previous'})).find.active,1)
  assert.equal((await find('world',{direction:'previous'})).find.active,4)
  assert.equal((await find('Hello\\s+world',{regex:true})).find.total,1)
  assert.equal((await find('WORLD',{matchCase:true})).find.total,0)
  assert.ok((await find('[',{regex:true})).find.error)
  assert.equal((await find('world')).find.total,4)
  await call({action:'stop-find',key:'page'})
  assert.equal(await page.executeJavaScript('CSS.highlights.has("dovo-find")'),false)
  page.focus()
  const modifiers = [process.platform==='darwin'?'meta':'control']
  page.sendInputEvent({type:'keyDown',keyCode:'f',modifiers})
  page.sendInputEvent({type:'keyUp',keyCode:'f',modifiers})
  for(let i=0;i<50 && !(await studio.webContents.executeJavaScript('window.bridge.actions().length'));i++) await wait(20)
  assert.equal(await studio.webContents.executeJavaScript('window.bridge.actions().at(-1).action'),'find')
  page.focus()
  page.sendInputEvent({type:'keyDown',keyCode:'Escape'})
  page.sendInputEvent({type:'keyUp',keyCode:'Escape'})
  for(let i=0;i<50 && (await studio.webContents.executeJavaScript('window.bridge.actions().at(-1).action'))!=='close-find';i++) await wait(20)
  assert.equal(await studio.webContents.executeJavaScript('window.bridge.actions().at(-1).action'),'close-find')
  const overlapping = await Promise.all([find('Hello'),find('world')])
  assert.equal(overlapping[1].find.total,4)
  await page.loadURL(origin+'/json',{postData:[{type:'rawData',bytes:Buffer.from('request=original')}],extraHeaders:'Content-Type: application/x-www-form-urlencoded'})
  for(let i=0;i<100 && !(await page.executeJavaScript('document.documentElement.hasAttribute("data-dovo-json")'));i++) await wait(20)
  assert.equal(await page.executeJavaScript('document.querySelector("code")?.textContent'),'{\n  "id": 900719925474099312345,\n  "html": "<script>window.pwned=true</script>",\n  "ok": true,\n  "items": [\n    1,\n    2\n  ]\n}')
  assert.equal(jsonRequests,1,'JSON must use the response already loaded, including POST bodies')
  assert.equal(await page.executeJavaScript('!!window.pwned'),false)
  assert.ok(await page.executeJavaScript('document.querySelectorAll("code span").length>5'))
  assert.equal(await page.executeJavaScript('new Set([...document.querySelectorAll("code span")].map(node=>getComputedStyle(node).color)).size>1'),true,'Token colors must survive strict CSP')
  writeFileSync(join(process.env.SMOKE_SCREENSHOT_DIR!, 'json.png'), (await page.capturePage()).toPNG())
  assert.equal((await find('900719925474099312345')).find.total,1)
  await page.executeJavaScript("document.querySelector('[aria-label=\"Show raw JSON\"]').click()")
  assert.equal(await page.executeJavaScript('document.querySelector("code").textContent'),payload)
  await page.executeJavaScript("document.querySelector('[aria-label=\"Show formatted JSON\"]').click()")
  assert.equal((await find('"ok"')).find.total,1)
  const filterJson = (path: string) => page.executeJavaScript('(() => {const input=document.querySelector("input");input.value='+JSON.stringify(path)+';input.closest("form").requestSubmit()})()')
  await filterJson('$.items[*]')
  assert.equal(await page.executeJavaScript('document.querySelector("code").textContent'),'[\n  1,\n  2\n]')
  assert.equal(await page.executeJavaScript('document.querySelector("[role=status]").textContent'),'2 matches')
  assert.ok(await page.executeJavaScript('document.querySelectorAll("code span").length>0'))
  await filterJson('$.id')
  assert.equal(await page.executeJavaScript('document.querySelector("code").textContent'),'900719925474099312345')
  page.focus()
  await page.executeJavaScript("document.querySelector('[aria-label=\"Copy JSON\"]').click()", true)
  for(let i=0;i<50 && (await page.executeJavaScript('document.querySelector("[aria-label=\\"Copy JSON\\"]").textContent'))!=='Copied';i++) await wait(20)
  assert.equal(await clipboard.readText(),'900719925474099312345','Copy uses the filtered result, preserving the original number')
  await filterJson('$.items[')
  assert.equal(await page.executeJavaScript('document.querySelector("input").getAttribute("aria-invalid")'),'true')
  assert.equal(await page.executeJavaScript('document.querySelector("code").textContent'),'900719925474099312345')
  await filterJson('$.missing')
  assert.equal(await page.executeJavaScript('document.querySelector("code").textContent'),'[]')
  assert.equal(await page.executeJavaScript('document.querySelector("[role=status]").textContent'),'No matches')
  await filterJson('$.html')
  assert.equal(await page.executeJavaScript('!!window.pwned'),false,'Filtered strings remain escaped')
  assert.equal(await page.executeJavaScript('document.querySelector("code").textContent'),'"<script>window.pwned=true</script>"')
  const fullBounds = view.getBounds()
  view.setBounds({...fullBounds,width:320})
  await wait(30)
  assert.equal(await page.executeJavaScript('document.querySelector("header").scrollWidth<=document.querySelector("header").clientWidth'),true,'JSONPath toolbar fits narrow tabs')
  view.setBounds(fullBounds)
  await page.executeJavaScript("document.querySelector('[aria-label=\"Clear JSONPath filter\"]').click()")
  assert.equal(await page.executeJavaScript('document.querySelector("input").value'),'')
  assert.equal(await page.executeJavaScript('document.querySelector("input").getAttribute("aria-invalid")'),null)
  assert.equal(jsonRequests,1,'Filtering never repeats the original request')
  await page.loadURL(origin+'/invalid')
  await wait(100)
  assert.equal(await page.executeJavaScript('document.documentElement.hasAttribute("data-dovo-json")'),false)
  await call({action:'show',key:'call',url:origin+'/call',workspaceBrowser:true,bounds:{x:0,y:40,width:1000,height:760}})
  const callPage = studio.contentView.children.find(child => child instanceof WebContentsView && child.webContents.getURL()===origin+'/call').webContents
  await callPage.executeJavaScript('window.callReady')
  await call({action:'set-site-permission',key:'call',origin,permission:'automatic-pip',setting:'allow'})
  const expectVideoColor = async (contents: Electron.WebContents, color: string, channel: number) => {
    await callPage.executeJavaScript('window.callColor='+JSON.stringify(color))
    for(let i=0;i<50;i++) {
      const pixel=(await contents.capturePage({x:20,y:20,width:1,height:1})).toBitmap()
      // NativeImage uses BGRA; allow the small color shifts from WebRTC video encoding.
      if(pixel[channel]>200 && pixel[(channel+2)%4]<40 && pixel[1]<40) return
      await wait(20)
    }
    assert.fail('PiP did not paint the incoming '+color+' WebRTC frame')
  }
  for (let cycle=0;cycle<2;cycle++) {
    await callPage.executeJavaScript('window.disallowReturn='+String(cycle===1))
    const control=cycle===1?'close':'return'
    await call({action:'hide',key:'call'})
    let header
    for(let i=0;i<100;i++){header=BrowserWindow.getAllWindows().find(window=>window.isAlwaysOnTop());if(header && !header.webContents.isLoading() && (await header.webContents.executeJavaScript("!!document.querySelector('[data-action="+control+"]')")))break;await wait(20)}
    assert.ok(header,'Automatic call PiP opens when leaving its tab')
    if(cycle===1) {
      assert.equal(await header.webContents.executeJavaScript("!!document.querySelector('[data-action=return]')"),false,'Teams-style restricted PiP only exposes Close')
      await call({action:'show',key:'page',url:origin+'/invalid',workspaceBrowser:true,bounds:{x:0,y:40,width:1000,height:760}})
    }
    const pipPage=header.contentView.children.find(child=>child instanceof WebContentsView).webContents
    assert.equal(pipPage.getBackgroundThrottling(),false,'The adopted PiP guest itself must be unthrottled')
    assert.equal(callPage.getBackgroundThrottling(),false,'The hidden call owner must remain unthrottled')
    await expectVideoColor(pipPage,'blue',0)
    const frames=await pipPage.executeJavaScript('document.getElementById("call").getVideoPlaybackQuality().totalVideoFrames')
    studio.hide()
    await expectVideoColor(pipPage,'red',2)
    assert.ok(await pipPage.executeJavaScript('document.getElementById("call").getVideoPlaybackQuality().totalVideoFrames')>frames,'Incoming video keeps decoding while the main window is hidden')
    if(cycle===0) studio.show()
    const point = await header.webContents.executeJavaScript("(()=>{const rect=document.querySelector('[data-action="+control+"]').getBoundingClientRect();return {x:Math.round(rect.x+rect.width/2),y:Math.round(rect.y+rect.height/2)}})()")
    header.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point})
    header.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point})
    for(let i=0;i<100 && !(await callPage.executeJavaScript('!document.hidden && !!document.getElementById("call")'));i++)await wait(20)
    assert.equal(await callPage.executeJavaScript('window.closedWhileHidden'),false,'Production PiP dismissal makes Teams visible before the PiP pagehide')
    assert.equal(await callPage.executeJavaScript('document.getElementById("call").srcObject.getTracks()[0].readyState'),'live')
    const callView=studio.contentView.children.find(child=>child instanceof WebContentsView && child.webContents===callPage)
    assert.equal(studio.isVisible(),true,'Closing PiP also restores a hidden main window')
    assert.equal(callView.getVisible(),true,'Closing PiP must actually reveal the native call view, not only change document.visibilityState')
    assert.equal(studio.contentView.children.at(-1),callView,'The restored call must paint above retained pages')
    if(cycle===1) assert.equal(view.getVisible(),false,'Returning to the call hides the previously selected page')
    assert.equal((await call({action:'status',key:'call',tabCount:2})).focusedTabKey,'call','The renderer must select the restored call tab')
  }
  await call({action:'close',key:'call'})
  await call({action:'close',key:'page'})
  await call({action:'show',key:'workspace-live',url:origin+'/workspace',workspaceBrowser:true,keepAwake:true,bounds:{x:0,y:40,width:1000,height:760}})
  const live = studio.contentView.children.find(child=>child instanceof WebContentsView && child.webContents.getURL()===origin+'/workspace') as WebContentsView
  const liveId = live.webContents.id
  await live.webContents.executeJavaScript('window.unsentDraft="keep this exact document"')
  const leftBounds={x:0,y:40,width:480,height:700}
  const rightBounds={x:500,y:40,width:480,height:700}
  const splitCommand={action:'show',key:'workspace-right',url:origin+'/right',workspaceBrowser:true,bounds:rightBounds,background:{key:'workspace-live',split:true,bounds:leftBounds}}
  await call(splitCommand)
  const right = studio.contentView.children.find(child=>child instanceof WebContentsView && child.webContents.getURL()===origin+'/right') as WebContentsView
  assert.ok(right.getVisible() && live.getVisible())
  assert.ok(live.getBounds().x+live.getBounds().width<=right.getBounds().x)
  for(const page of [live,right]){
    await page.webContents.executeJavaScript('window.clickCount=0;document.addEventListener("click",event=>{if(event.isTrusted)window.clickCount++},true);true')
    for(const type of ['mouseDown','mouseUp'] as const)page.webContents.sendInputEvent({type,button:'left',clickCount:1,x:40,y:40})
    for(let i=0;i<100 && !(await page.webContents.executeJavaScript('window.clickCount'));i++)await wait(20)
    assert.equal(await page.webContents.executeJavaScript('window.clickCount'),1,'Both sides receive real clicks')
  }
  await call({action:'hide',key:'workspace-right',occluded:true,background:splitCommand.background,bounds:rightBounds})
  await call(splitCommand)
  assert.deepEqual(studio.contentView.children.slice(-2).map(view=>view===live?'left':view===right?'right':'other'),['left','right'])
  await call({action:'show',key:'workspace-live',url:origin+'/workspace',workspaceBrowser:true,keepAwake:true,bounds:{x:0,y:40,width:1000,height:760}})
  assert.equal(right.getVisible(),false)
  assert.equal(await live.webContents.executeJavaScript('window.unsentDraft'),'keep this exact document')
  await call({action:'close',key:'workspace-right'})
  const tabs = [
    {key:'workspace-live',tab:{id:'live',url:origin+'/workspace',title:'Pinned app',kind:'web',profileId:'default',pinned:true,homeUrl:origin+'/workspace',keepAwake:true}},
    {key:'workspace-sleeping',tab:{id:'sleeping',url:origin+'/later',title:'Read later',kind:'web',profileId:'default',settledAt:Date.now()}},
    {key:'workspace-remote',tab:{id:'remote',url:'http://lan.local/',title:'Remote app',kind:'remote',profileId:'default',runtimeId:'server',snoozedUntil:Date.now()+60000}},
  ]
  await call({action:'sync-tabs',key:'workspace',tabs,activeId:'live'})
  await call({action:'detach-tabs',key:'workspace',tabs,activeId:'live'})
  const detached = windows.list()[0]
  assert.ok(detached)
  assert.ok(detached.contentView.children.includes(live),'Detaching reparents the existing native view')
  assert.equal(live.webContents.id,liveId)
  assert.equal(await live.webContents.executeJavaScript('window.unsentDraft'),'keep this exact document')
  const moved = await studioContents(detached).executeJavaScript('window.bridge.browser('+JSON.stringify({action:'status',key:'workspace-live',tabCount:1})+')')
  assert.deepEqual(moved.movedTabs.map(item=>item.tab.id),['live','sleeping','remote'])
  assert.equal(moved.movedTabs[0].tab.pinned,true)
  assert.equal(moved.focusedTabKey,'workspace-live')
  await call(placeholder)
  await studioContents(detached).executeJavaScript('window.bridge.browser('+JSON.stringify({action:'sync-tabs',key:'workspace',tabs:moved.movedTabs,activeId:'live'})+')')
  const closed = new Promise<void>(resolve=>detached.once('closed',()=>resolve()))
  detached.close()
  for(let i=0;i<100 && !studio.contentView.children.includes(live);i++) await wait(20)
  assert.ok(studio.contentView.children.includes(live),'Closing returns the native page to the main window')
  assert.equal(live.webContents.id,liveId)
  assert.equal(await live.webContents.executeJavaScript('window.unsentDraft'),'keep this exact document')
  const returned = await call({action:'status',key:'workspace-live',tabCount:1})
  assert.equal(detached.isDestroyed(),false,'Source waits until main-window persistence is acknowledged')
  await call({action:'sync-tabs',key:'workspace',tabs:returned.movedTabs,activeId:'live',persisted:true})
  await closed
  assert.deepEqual(returned.movedTabs.map(item=>item.tab.id),['live','sleeping','remote'])
  assert.equal(returned.movedTabs[0].tab.pinned,true)
  assert.equal(returned.movedTabs[1].tab.settledAt,tabs[1].tab.settledAt)
  assert.equal(returned.movedTabs[2].tab.runtimeId,'server')
  // App quit/update use the same save-confirmed return, without closing windows prematurely.
  await call({action:'detach-tabs',key:'workspace',tabs:returned.movedTabs,activeId:'live'})
  await call(placeholder)
  const consolidating = windows.returnAll()
  for(let i=0;i<100 && !studio.contentView.children.includes(live);i++) await wait(20)
  const onQuit = await call({action:'status',key:'workspace-live',tabCount:1})
  await call({action:'sync-tabs',key:'workspace',tabs:onQuit.movedTabs,activeId:'live',persisted:true})
  await consolidating
  assert.ok(studio.contentView.children.includes(live),'Shutdown returns the live page before destroying any windows')
  assert.deepEqual(onQuit.movedTabs.map(item=>item.tab.id),['live','sleeping','remote'])
  // Explicit sleep releases a regular page immediately instead of keeping it in the five-minute cache.
  await call({action:'show',key:'workspace-live',url:origin+'/workspace',workspaceBrowser:true,keepAwake:true,bounds:{x:0,y:40,width:1000,height:760}})
  await call({action:'hide',key:'workspace-live'})
  const liveContents = live.webContents
  const destroyed = new Promise<void>(resolve=>liveContents.once('destroyed',()=>resolve()))
  await call({action:'sleep',key:'workspace-live'})
  await destroyed
  assert.equal(liveContents.isDestroyed(),true)
  const showDraftTab = (key:string,url:string) => call({action:'show',key,url,workspaceBrowser:true,bounds:{x:0,y:40,width:1000,height:760}})
  await showDraftTab('form-draft',origin+'/draft-form')
  const draftView = studio.contentView.children.find(child => child instanceof WebContentsView && child.webContents.getURL()===origin+'/draft-form') as WebContentsView
  const draftPage = draftView.webContents
  const waitForDraftState = async (state:string) => {
    for(let i=0;i<150;i++) {
      if(await draftPage.executeJavaScript('window.draftState')===state) return
      await wait(20)
    }
    assert.fail('The form frame reported '+JSON.stringify(await draftPage.executeJavaScript('window.draftState'))+' instead of '+JSON.stringify(state))
  }
  await waitForDraftState('ready')
  draftPage.focus()
  await draftPage.executeJavaScript('document.querySelector("iframe").contentWindow.postMessage("focus-draft","*")')
  await waitForDraftState('')
  const draftProtected = async () => (await call({action:'tab-activity',key:'activity'})).protectedKeys.includes('form-draft')
  assert.equal(await draftProtected(),false,'Script-generated input does not keep a tab alive')
  draftPage.debugger.attach('1.3')
  try {
    const {targetInfos} = await draftPage.debugger.sendCommand('Target.getTargets')
    const target = targetInfos.find(item=>item.type==='iframe' && item.url.endsWith('/draft-field'))
    assert.ok(target,'Chromium isolated the form iframe')
    const {sessionId} = await draftPage.debugger.sendCommand('Target.attachToTarget',{targetId:target.targetId,flatten:true})
    await draftPage.debugger.sendCommand('Input.insertText',{text:'unsent reply'},sessionId)
  } finally { draftPage.debugger.detach() }
  await waitForDraftState('unsent reply')
  assert.ok(await draftProtected(),'Trusted typing in the iframe protects the tab')
  for(let i=0;i<6;i++) await showDraftTab('form-pressure-'+i,origin+'/frame?'+i)
  assert.equal(draftPage.isDestroyed(),false,'Inactive tab pressure keeps the live form')
  await draftPage.executeJavaScript('window.draftState=null;document.querySelector("iframe").contentWindow.postMessage("read-draft","*")')
  await waitForDraftState('unsent reply')
  const slept = new Promise<void>(resolve=>draftPage.once('destroyed',()=>resolve()))
  await call({action:'sleep',key:'form-draft'})
  await slept
  assert.equal(draftPage.isDestroyed(),true,'Explicit sleep still releases an edited page')
  writeFileSync(join(work,'result.json'),JSON.stringify({ok:true}))
  console.log('Native browser page tools: virtual passkey registration and signature verification, find, JSON, zoom, print/PDF, downloads, unthrottled PiP guests and incoming WebRTC video pixels across repeated opens and hidden main windows, workspace detach/return and sleep passed.')
} catch(error) {
  writeFileSync(join(work,'result.json'),JSON.stringify({ok:false,error:error instanceof Error?error.stack:String(error)}))
} finally { await clipboard.writeText(previousClipboard);await bridge.dispose();windows.dispose();studio.destroy();server.close();app.exit() }
})().catch(error=>{console.error(error);app.exit(1)})
`,
)
const { build } = await import(require.resolve('vite'))
await build({
  configFile: false,
  root: desktop,
  logLevel: 'warn',
  build: {
    ssr: join(work, 'main.ts'),
    outDir: join(work, 'out'),
    minify: false,
    emptyOutDir: true,
    target: 'node22',
    rollupOptions: {
      external: ['electron', '@dovo/runtime/browser-favicon'],
      output: { format: 'cjs', entryFileNames: 'main.cjs' },
    },
  },
  ssr: { noExternal: true, target: 'node' },
})
const electron = require('electron')
const useDisplay =
  process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY
const args = [electron, '--disable-gpu', join(work, 'out', 'main.cjs')]
const child = spawnSync(
  useDisplay ? 'xvfb-run' : args[0],
  useDisplay ? ['-a', ...args] : args.slice(1),
  {
    env: {
      ...process.env,
      SMOKE_DIR: work,
      SMOKE_SCREENSHOT_DIR: screenshots,
      DOVO_SETTINGS_PATH: join(work, 'settings.json'),
      VITE_DEV_SERVER_URL: '',
    },
    encoding: 'utf8',
    timeout: 90000,
  },
)
let result
try {
  result = JSON.parse(readFileSync(join(work, 'result.json'), 'utf8'))
} catch {
  result = { ok: false, error: child.error?.message ?? 'No native result' }
}
if (!result.ok) {
  console.error(result, child.stdout?.slice(-3000), child.stderr?.slice(-3000))
  console.error('Harness retained:', work)
  process.exitCode = 1
} else {
  console.log(child.stdout.trim())
  rmSync(work, { recursive: true, force: true })
}
