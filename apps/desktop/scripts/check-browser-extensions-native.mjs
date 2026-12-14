#!/usr/bin/env node
/**
 * Real Electron smoke for shared-browser Chrome extensions.
 *
 * Builds a harness around the production `registerBrowser` and drives it through the same IPC a
 * trusted Studio window uses (`preview:browser`, `browser:extensions`, `app:settings-write`).
 * Only Electron's folder picker and message boxes are scripted, because no person answers them.
 *
 * Covers a small MV3 fixture, not arbitrary extensions: review before load, nativeMessaging
 * permission review, content script and popup messaging, tabs/windows/storage/action APIs, extension tab
 * adoption, runtime permission prompts, profile isolation, opt-out stopping workers, restart
 * persistence and removal with an open popup. Run after upgrading electron-chrome-extensions
 * or Electron.
 *
 * Pass --1password to check the signed 1Password extension in a clean profile.
 * Usage: node apps/desktop/scripts/check-browser-extensions-native.mjs [--keep] [--1password]
 * Linux without a display needs `xvfb-run`. The Chromium sandbox must be available.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { chromium } from 'playwright'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  symlinkSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(join(desktop, 'package.json'))
const keep = process.argv.includes('--keep')
const websites = process.argv.includes('--websites')
const store = process.argv.includes('--store')
const proton = process.argv.includes('--proton')
const onePassword = process.argv.includes('--1password')
const work = mkdtempSync(join(tmpdir(), 'dovo-browser-extensions-native-'))
// Keep native image dependencies in their installed packages rather than bundling their loaders.
symlinkSync(join(desktop, 'node_modules'), join(work, 'node_modules'), 'junction')

const write = (path, contents) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, contents)
}
// Chromium signs both releases using one temporary test key. Only the Store's
// network response is substituted in this fixture; Dovo verifies the real CRX3.
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const signedFixtureId = createHash('sha256')
  .update(publicKey.export({ type: 'spki', format: 'der' }))
  .digest('hex')
  .slice(0, 32)
  .replace(/[0-9a-f]/g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)))
const signingKey = join(work, 'fixture-signing-key.pem')
write(signingKey, privateKey.export({ type: 'pkcs8', format: 'pem' }))
try {
  for (const version of ['1', '2']) {
    const folder = join(work, 'release-' + version)
    write(
      join(folder, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Signed update fixture',
        version,
        permissions: ['storage'],
      }),
    )
    write(join(folder, 'probe.html'), '<!doctype html><title>Signed extension storage</title>')
    execFileSync(
      chromium.executablePath(),
      [
        '--headless',
        '--disable-background-networking',
        '--user-data-dir=' + join(work, 'pack-profile'),
        '--pack-extension=' + folder,
        '--pack-extension-key=' + signingKey,
      ],
      { timeout: 30_000 },
    )
  }
} finally {
  rmSync(signingKey, { force: true })
}
if (process.platform !== 'win32') {
  write(
    join(work, 'native-echo.py'),
    `#!/usr/bin/env python3
import json,struct,sys
header=sys.stdin.buffer.read(4)
if len(header)==4:
    message=sys.stdin.buffer.read(struct.unpack('<I',header)[0])
    data=json.dumps({'echo':json.loads(message)}).encode('utf-8')
    sys.stdout.buffer.write(struct.pack('<I',len(data))+data)
    sys.stdout.buffer.flush()
`,
  )
  chmodSync(join(work, 'native-echo.py'), 0o700)
}
const fixture = join(work, 'fixture')
const manifest = {
  manifest_version: 3,
  name: 'Dovo native smoke',
  options_ui: { page: 'settings.html', open_in_tab: true },
  version: '1.0.0',
  action: { default_popup: 'popup.html', default_title: 'Smoke' },
  background: { service_worker: 'sw.js' },
  permissions: ['storage', 'tabs', 'downloads', 'history', 'identity'],
  optional_permissions: ['bookmarks', 'nativeMessaging'],
  content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['cs.js'] }],
}
write(join(fixture, 'manifest.json'), JSON.stringify(manifest, null, 2))
write(
  join(fixture, 'sw.js'),
  `chrome.runtime.onMessage.addListener((message, sender, reply) => {
  ;(async () => {
    if (message.preloadCheck) {
      return reply({
        browserAliasMatches: globalThis.browser === globalThis.chrome,
        browserWindowIdNone: globalThis.browser?.windows?.WINDOW_ID_NONE,
      })
    }
    if (message.browserAPI) {
      const { namespace, method, args = [] } = message.browserAPI
      return reply({ value: await chrome[namespace][method](...args) })
    }
    const result = { from: message.from, workerHasCurrentTab: (await chrome.tabs.getCurrent()) !== undefined }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    result.activeTab = tab && tab.url
    result.window = (await chrome.windows.getCurrent()).id
    const { runs = 0 } = await chrome.storage.local.get('runs')
    await chrome.storage.local.set({ runs: runs + 1 })
    result.runs = runs + 1
    await chrome.action.setBadgeText({ text: 'ok' })
    result.badge = await chrome.action.getBadgeText({})
    if (message.openTab) {
      await chrome.tabs.create({ url: chrome.runtime.getURL('page.html') })
      result.tabCreated = true
    }
    reply(result)
  })().catch((error) => reply({ error: String(error) }))
  return true
})
`,
)
write(
  join(fixture, 'popup.html'),
  '<!doctype html><meta charset="utf-8"><p>smoke</p><script src="popup.js"></script>',
)
write(
  join(fixture, 'popup.js'),
  `chrome.runtime.sendMessage({ from: 'popup', openTab: true }, async (result) => {
  result.popupHasCurrentTab = (await chrome.tabs.getCurrent()) !== undefined
  const request = async (name, permissions) => {
    try { result[name] = await chrome.permissions.request(permissions) }
    catch (error) { result[name] = 'error: ' + String(error.message || error) }
  }
  await request('bookmarks', { permissions: ['bookmarks'] })
  await request('undeclaredSite', { origins: ['https://undeclared.example/*'] })
  await request('nativeMessaging', { permissions: ['nativeMessaging'] })
  if (navigator.platform !== 'Win32') {
    try { result.nativeEcho = await chrome.runtime.sendNativeMessage('com.dovo.smoke', {text:'Dovo naïve 🔑'}) }
    catch(error) { result.nativeEcho = String(error) }
  }
  document.title = 'POPUP:' + JSON.stringify(result)
})
`,
)
write(join(fixture, 'page.html'), '<!doctype html><title>extension page</title>')
write(
  join(fixture, 'settings.html'),
  '<!doctype html><title>Extension settings</title><p>Import backup</p>',
)
write(
  join(fixture, 'cs.js'),
  `chrome.runtime.sendMessage({ from: 'content' }, (result) => { document.title = 'CS:' + JSON.stringify(result) })`,
)

write(join(work, 'studio', 'index.html'), '<!doctype html><title>Studio</title>')
write(
  join(work, 'studio', 'preload.js'),
  `const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('bridge', {
  pageOnly: process.argv.includes('--dovo-browser-page'),
  browser: (command) => ipcRenderer.invoke('preview:browser', command),
  extensions: (command) => ipcRenderer.invoke('browser:extensions', command),
  settingsWritten: () => ipcRenderer.send('app:settings-write', '{}'),
  collectFrames: () => {
    window.nativeFrames = []
    ipcRenderer.removeAllListeners('browser:frame')
    ipcRenderer.on('browser:frame', (_event, frame) => window.nativeFrames.push(frame))
  },
  frames: () => window.nativeFrames,

})
`,
)
const browserModule = join(desktop, 'electron', 'browser.ts')
write(
  join(work, 'harness', 'main.ts'),
  `import assert from 'node:assert/strict'
import { app, BrowserWindow, dialog, nativeImage, session, webContents } from 'electron'
import { createServer } from 'node:http'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerBrowser } from ${JSON.stringify(browserModule)}
import { registerBrowserWindows } from ${JSON.stringify(join(desktop, 'electron', 'browser-window.ts'))}
import { studioContents } from ${JSON.stringify(join(desktop, 'electron', 'studio-window.ts'))}
import { workspacePartition } from ${JSON.stringify(join(desktop, 'electron', 'browser-extensions.ts'))}

const work = process.env.SMOKE_DIR!
const run = process.env.SMOKE_RUN!
const settings = process.env.DOVO_SETTINGS_PATH!
app.setPath('userData', join(work, 'user-data'))
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const setBrowser = (enabled: boolean, route = false) =>
  writeFileSync(settings, JSON.stringify({ app: { browserWorkspaceEnabled: enabled, browserProfiles: [{id:"default",name:"Default"},{id:"work",name:"Work",language:"nl-NL"},{id:"personal",name:"Personal",linkDomains:route?["127.0.0.1"]:[]}] } }))
const prompts: { message: string; detail?: string }[] = []
const loads: string[] = []
const report: Record<string, unknown> = { run }
const stage = (name: string) => { report.stage=name; writeFileSync(join(work,'progress-'+run+'.json'),JSON.stringify(report)) }
process.on('uncaughtException',(error)=>{report.error=error.stack??error.message;report.liveWindows=BrowserWindow.getAllWindows().map(w=>({id:w.id,title:w.getTitle(),url:studioContents(w).getURL()}));writeFileSync(join(work,'result-'+run+'.json'),JSON.stringify(report));app.exit(1)})
const watchdog = setTimeout(()=>{report.error='Native browser smoke timed out at '+report.stage;writeFileSync(join(work,'result-'+run+'.json'),JSON.stringify(report));app.exit(1)},90_000)
watchdog.unref()
const submissions: {method?:string,body:string}[] = []
const server = createServer((request, response) => {
  if (request.url?.startsWith('/routing-post')) {
    let body='';request.setEncoding('utf8');request.on('data',chunk=>{body+=chunk});
    request.on('end',()=>{submissions.push({method:request.method,body});response.end('<title>submitted</title>done')});return
  }
  if(request.url==='/profile-icon.svg') {
    response.setHeader('content-type','image/svg+xml')
    const color=request.headers.cookie?.includes('icon=work')?'red':'blue'
    response.end('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="'+color+'"/></svg>')
    return
  }
  if(request.url?.startsWith('/auth?')) { const id = new URL(request.url,'http://localhost').searchParams.get('id'); response.writeHead(302,{location:'https://'+id+'.chromiumapp.org/callback#code=native-smoke'});response.end();return }
  if(request.url==='/slow-download') { response.setHeader('content-type','application/octet-stream');response.setHeader('content-length',1024*1024);response.write(Buffer.alloc(16384));const timer=setInterval(()=>response.write(Buffer.alloc(16384)),50);request.on('close',()=>clearInterval(timer));return }
  if(request.url==='/download') { response.setHeader('content-type','text/plain'); response.setHeader('content-disposition','attachment; filename=smoke.txt'); response.end('Dovo browser download'); return }
  if(request.url==='/language') { response.end(request.headers['accept-language']||''); return }
  response.setHeader('content-type', 'text/html')
  response.end('<title>page</title><link rel="icon" href="/profile-icon.svg">hello')
}).listen(0, '127.0.0.1')

app.whenReady().then(async () => {
  try {
    setBrowser(true)
    app.setPath('downloads', join(work, 'downloads'))
    mkdirSync(app.getPath('downloads'), {recursive:true})
    // No person answers these during the smoke; everything else is production code.
    Object.assign(dialog, {
      showOpenDialog: async () => ({ canceled: false, filePaths: [join(work, 'fixture')] }),
      showMessageBox: async (...args: unknown[]) => {
        const options = args.at(-1) as { message: string; detail?: string }
        prompts.push({ message: options.message, detail: options.detail })
        return { response: 0, checkboxChecked: false }
      },
    })
    const index = join(work, 'studio', 'index.html')
    const browserWindows = registerBrowserWindows(index, join(work, 'studio', 'preload.js'))
    const bridge = registerBrowser(index, undefined, undefined, browserWindows)
    const studio = new BrowserWindow({
      width: 1100,
      height: 760,
      webPreferences: {
        preload: join(work, 'studio', 'preload.js'),
        sandbox: true,
        contextIsolation: true,
      },
    })
    await studio.loadFile(index)
    const call = (kind: 'browser' | 'extensions', command: object) =>
      studio.webContents.executeJavaScript(
        \`window.bridge.\${kind}(\${JSON.stringify(command)})\`,
      ) as Promise<any>
    const port = (server.address() as { port: number }).port
    const page = \`http://127.0.0.1:\${port}/\`
    const bounds = { x: 0, y: 40, width: 1100, height: 720 }
    const show = (key: string, profileId: string, url = page) =>
      call('browser', { action: 'show', key, url, profileId, workspaceBrowser: true, bounds })
    const tab = 'studio:browser:tab-1'
    const work_ = session.fromPartition('persist:dovo-browser-workspace:work')
    const preloadErrors: string[] = []
    work_.serviceWorkers.on('console-message', (_event, details) => {
      if (
        details.message.includes('Unable to load preload script') ||
        details.message.includes('Cannot bind an API on top of an existing property')
      ) {
        preloadErrors.push(details.message)
      }
    })
    work_.extensions.on('extension-loaded', (_event, extension) => loads.push(extension.name))
    const contentTitle = async () => {
      await call('browser', { action: 'reload', key: tab })
      for (let attempt = 0; attempt < 40; attempt++) {
        const status = await call('browser', { action: 'status', key: tab })
        if (status?.title?.startsWith('CS:')) return JSON.parse(status.title.slice(3))
        await wait(250)
      }
      throw new Error('The content script never reported back.')
    }

    if (process.env.SMOKE_1PASSWORD === '1') {
      stage('1Password toolbar setup')
      const profileId = 'one-password-proof'
      const key = 'studio:browser:one-password-tab'
      const id = 'aeblfdkhhhdcdjpifhhbdiojplfjncoa'
      const origin = 'chrome-extension://' + id
      const extensionSession = session.fromPartition(workspacePartition(profileId))
      // 1Password replaces its manifest popup with a setup action in the signed-out state.
      // Wait for the worker's real action change rather than assuming the manifest still applies.
      let actionReady = false
      extensionSession.serviceWorkers.on('console-message', (_event, details) => {
        if (details.message.startsWith('browserAction.setPopup (result)')) actionReady = true
      })
      await show(key, profileId)
      if (run === '1') {
        const installed = await call('extensions', {
          action: 'installStore',
          profileId,
          url: 'https://chromewebstore.google.com/detail/1password/' + id,
        })
        assert.equal(installed.installed, id)
      }
      const catalog = await call('extensions', { action: 'list', profileId })
      const extension = catalog.extensions.find((item: { id: string }) => item.id === id)
      assert.ok(extension?.loaded)
      for (let attempt = 0; attempt < 150 && !actionReady; attempt++) await wait(100)
      assert.ok(actionReady, '1Password did not initialize its signed-out toolbar action.')
      const click = () => call('extensions', {
        action: 'open',
        profileId,
        id,
        key,
        anchor: { x: 800, y: 8, width: 32, height: 32 },
      })
      await click()
      let setup: { key: string; url: string; profileId: string; active?: boolean } | undefined
      for (let attempt = 0; attempt < 100 && !setup; attempt++) {
        const state = await call('browser', { action: 'status', key, tabCount: 1 })
        setup = state?.createdTabs?.find((tab: { url: string }) => tab.url.startsWith(origin + '/app/'))
        if (!setup) await wait(100)
      }
      assert.ok(setup, '1Password did not open its setup tab.')
      assert.equal(setup.profileId, profileId)
      assert.equal(setup.active, true, 'The toolbar action must foreground the setup tab.')
      await show(setup.key, profileId, setup.url)
      const setupView = studio.contentView.children.find(view =>
        'webContents' in view && view.webContents.getURL() === setup.url)
      assert.ok(setupView?.getVisible(), 'The setup tab must be visible.')
      const setupContents = setupView.webContents
      let content = ''
      for (let attempt = 0; attempt < 100; attempt++) {
        content = await setupContents.executeJavaScript('document.body?.innerText || ""')
        if (/Welcome to 1Password|Get started|Continue/i.test(content)) break
        await wait(100)
      }
      assert.match(content, /Welcome to 1Password|Get started|Continue/i)
      await show(key, profileId)
      await call('browser', { action: 'status', key, tabCount: 2 })
      await click()
      let focusedTabKey: string | undefined
      for (let attempt = 0; attempt < 100 && !focusedTabKey; attempt++) {
        const state = await call('browser', { action: 'status', key, tabCount: 2 })
        assert.ok(!state?.createdTabs?.some((tab: { url: string }) => tab.url === setup.url))
        focusedTabKey = state?.focusedTabKey
        if (!focusedTabKey) await wait(100)
      }
      assert.equal(focusedTabKey, setup.key, 'Clicking again must select the existing setup tab.')
      for (let index = 0; index < 5; index++) await show(key + '-idle-' + index, profileId)
      assert.ok(setupContents.isDestroyed(), 'The inactive-view limit must release setup.')
      await show(setup.key, profileId, setup.url)
      const restoredView = studio.contentView.children.find(view =>
        'webContents' in view && view.webContents.getURL() === setup.url)
      assert.ok(restoredView?.getVisible(), 'Selecting the setup tab must reload its page.')
      report.onePassword = { version: extension.version, setupUrl: setup.url }
    } else if (run === '1') {
      stage('show work')
      await work_.cookies.set({url:page,name:'icon',value:'work'})
      await show(tab, 'work')
      const contents = () => studio.contentView.children.map((view: any) => view.webContents).find((contents: any) => contents?.getURL() === page)
      const main = contents()!
      stage('live frames behind overlays')
      await main.executeJavaScript("window.frameCounter=0;window.frameAnimation=setInterval(()=>{document.body.style.backgroundColor=(++window.frameCounter%2)?'red':'blue'},70)")
      await studio.webContents.executeJavaScript('window.bridge.collectFrames()')
      await call('browser',{action:'watch-frames',key:tab,enabled:true})
      await call('browser',{action:'hide',key:tab})
      await wait(800)
      const frames = await studio.webContents.executeJavaScript('window.bridge.frames()')
      assert.ok(frames.length >= 4, 'Hidden pages must keep sending compositor frames.')
      assert.ok(new Set(frames.map((frame:any)=>frame.image)).size > 1, 'Hidden animations must remain live.')
      assert.ok(frames.every((frame:any)=>frame.key===tab&&frame.url===page), 'Frames stay scoped to their owning tab.')
      await call('browser',{action:'watch-frames',key:tab,enabled:false})
      // Drain any IPC queued before unsubscribe, then confirm it stays stopped.
      await wait(100)
      const stoppedCount=(await studio.webContents.executeJavaScript('window.bridge.frames()')).length
      await wait(200)
      assert.equal((await studio.webContents.executeJavaScript('window.bridge.frames()')).length,stoppedCount)
      await main.executeJavaScript("clearInterval(window.frameAnimation);document.body.style.backgroundColor='white'")
      await show(tab,'work')
      report.liveFrames=true
      stage('profile-scoped favicons')
      const readFavicon=async(key:string)=>{
        for(let attempt=0;attempt<60;attempt++) {
          const state=await call('browser',{action:'status',key,tabCount:2})
          if(typeof state?.favicon==='string')return state.favicon
          await wait(50)
        }
        throw new Error('The native favicon was not decoded.')
      }
      const workIcon=await readFavicon(tab)
      assert.ok(workIcon.startsWith('data:image/png;base64,'))
      await show('favicon-personal','personal')
      const personalIcon=await readFavicon('favicon-personal')
      assert.notEqual(workIcon,personalIcon,'Icons must use their own profile cookies.')
      await call('browser',{action:'close',key:'favicon-personal'})
      await show(tab,'work')
      await main.executeJavaScript(\`document.querySelector('link[rel="icon"]').href='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle r="16" cx="16" cy="16" fill="green"/></svg>')\`)
      let dynamicIcon=workIcon
      for(let attempt=0;attempt<60&&dynamicIcon===workIcon;attempt++) {
        dynamicIcon=await readFavicon(tab)
        if(dynamicIcon===workIcon)await wait(50)
      }
      assert.notEqual(dynamicIcon,workIcon,'Dynamic inline favicons must replace the previous icon.')
      stage('high resolution Apple icons')
      await main.executeJavaScript(\`const apple=document.createElement('link');apple.rel='apple-touch-icon-precomposed';apple.sizes='180x180';apple.href='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180"><rect width="180" height="180" fill="purple"/></svg>');document.head.append(apple)\`)
      let appleIcon=dynamicIcon
      for(let attempt=0;attempt<60&&appleIcon===dynamicIcon;attempt++) {
        appleIcon=await readFavicon(tab)
        if(appleIcon===dynamicIcon)await wait(50)
      }
      assert.notEqual(appleIcon,dynamicIcon,'The larger Apple icon must replace the regular icon.')
      const decodedApple=nativeImage.createFromDataURL(appleIcon)
      assert.deepEqual(decodedApple.getSize(),{width:128,height:128})
      assert.ok(appleIcon.length<100_000,'High resolution icons must fit the transport limit.')
      await main.executeJavaScript(\`document.querySelector('link[rel="icon"]').remove();document.querySelector('link[rel="apple-touch-icon-precomposed"]').href='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180"><rect width="180" height="180" fill="orange"/></svg>')\`)
      let changedApple=appleIcon
      for(let attempt=0;attempt<60&&changedApple===appleIcon;attempt++) {
        changedApple=await readFavicon(tab)
        if(changedApple===appleIcon)await wait(50)
      }
      assert.notEqual(changedApple,appleIcon,'Apple-only pages must publish dynamic icon updates.')
      report.favicons=true
      stage('language')
      assert.deepEqual(await main.executeJavaScript('({language:navigator.language,languages:navigator.languages})'), {language:'nl-NL',languages:['nl-NL','nl']})
      stage('language header')
      assert.match(await main.executeJavaScript("fetch('/language').then(response=>response.text())"), /^nl-NL,nl/)
      stage('site permission controls')
      const origin = new URL(page).origin
      const readSite = () => call('browser', {action:'site-permissions', key:tab})
      assert.equal((await readSite()).sitePermissions.permissions.notifications, 'ask')
      const requestNotification = async (decision: 'allow' | 'deny') => {
        const asked = call('browser', {action:'request-site-permission', key:tab, origin, permission:'notifications'})
        let request: any
        for(let attempt=0;attempt<40&&!request;attempt++) {
          request = (await call('browser',{action:'media-status',key:tab}))?.mediaRequests?.find((item:any)=>item.kind==='notifications')
          if (!request) await wait(50)
        }
        assert.ok(request, 'Website controls must create a real notification permission request.')
        await call('browser',{action:'media',key:tab,requestId:request.id,decision})
        await asked
      }
      await requestNotification('allow')
      assert.equal((await readSite()).sitePermissions.permissions.notifications, 'allow')
      await requestNotification('deny')
      assert.equal((await readSite()).sitePermissions.permissions.notifications, 'block')
      report.sitePermissionControls = true
      stage('move page between windows')
      const marker = await main.executeJavaScript('window.moveMarker = Math.random()')
      const moving = {id:'native-moving',title:'Moving page',url:page,kind:'web',profileId:'work',pinned:true}
      await call('browser', {action:'move-tab',key:tab,tab:moving})
      const destination = browserWindows.list()[0]!
      assert.ok(destination, 'Moving to a new window must create a browser window.')
      const destinationCall = (command: object) => studioContents(destination).executeJavaScript(\`window.bridge.browser(\${JSON.stringify(command)})\`)
      const moved = await destinationCall({action:'status',key:'blank',tabCount:0})
      assert.equal(moved.movedTabs[0].tab.pinned, true)
      await destinationCall({action:'show',key:tab,url:page,profileId:'work',workspaceBrowser:true,bounds})
      assert.ok(destination.contentView.children.some((view:any)=>view.webContents===main), 'Move must reparent the existing native view.')
      assert.equal(await main.executeJavaScript('window.moveMarker'), marker, 'Moving must retain live page state.')
      await destinationCall({action:'move-tab',key:tab,tab:moving,targetWindowId:studio.id})
      await call('browser', {action:'status',key:tab})
      await show(tab, 'work')
      destination.destroy()
      assert.equal(await main.executeJavaScript('window.moveMarker'), marker, 'Closing the former window must not close the moved page.')
      report.windowMoves = true
      stage('automatic external rule while Browser is disabled')
      setBrowser(false,true)
      const automaticUrl=page+'work/call#meeting'
      assert.equal(await bridge.openRoutedLink(studio,automaticUrl),true,'An explicit OS link must follow its matching rule, including before Browser is enabled.')
      assert.equal((await call('browser',{action:'status',key:'thread-preview'}))?.movedTabs,undefined)
      const automatic=await call('browser',{action:'status',key:tab,tabCount:1})
      assert.equal(automatic.movedTabs.length,1,'An automatic external link must survive thread preview polling.')
      assert.equal(automatic.movedTabs[0].tab.url,automaticUrl)
      assert.equal(automatic.movedTabs[0].tab.profileId,'personal')
      setBrowser(true)
      await call('browser',{action:'close',key:automatic.movedTabs[0].key})
      report.automaticExternalRouting=true
      stage('external destination handoff')
      const external = [
        {key:'external:local-work',tab:{id:'local-work',title:'',url:page+'?external=work#call',kind:'web',profileId:'work'}},
        {key:'external:local-personal',tab:{id:'local-personal',title:'',url:page+'?external=personal#call',kind:'web',profileId:'personal'}},
        {key:'external:remote',tab:{id:'remote',title:'',url:'http://remote.local/call#meeting',kind:'remote',profileId:'remote-work',runtimeId:'paired-computer'}},
      ]
      for(const item of external.slice(0,2)) await call('browser',{action:'open-tab',...item})
      const nativeBeforeRemote=webContents.getAllWebContents().length
      await call('browser',{action:'open-tab',...external[2]})
      assert.equal(webContents.getAllWebContents().length,nativeBeforeRemote,'A remote choice must not create a local browser page.')
      assert.equal((await call('browser',{action:'status',key:'thread-preview'}))?.movedTabs,undefined,'Thread previews must not consume queued links.')
      const handoff=await call('browser',{action:'status',key:tab,tabCount:1})
      assert.deepEqual(handoff.movedTabs,external,'Every external link retains its URL, profile and computer through workspace adoption.')
      await show(external[0].key,'work',external[0].tab.url)
      const workPage=studio.contentView.children.map((view:any)=>view.webContents).find((contents:any)=>contents?.getURL()===external[0].tab.url)!
      await show(external[1].key,'personal',external[1].tab.url)
      const personalPage=studio.contentView.children.map((view:any)=>view.webContents).find((contents:any)=>contents?.getURL()===external[1].tab.url)!
      assert.equal(workPage.session,work_)
      assert.notEqual(personalPage.session,workPage.session,'Explicit profile choices must keep their sessions isolated.')
      assert.equal(await workPage.executeJavaScript('document.cookie'),'icon=work')
      assert.equal(await personalPage.executeJavaScript('document.cookie'),'','A personal destination must not receive Work cookies.')
      for(const item of external) await call('browser',{action:'close',key:item.key})
      assert.equal(main.isDestroyed(),false,'Opening external links must preserve the existing page.')
      await show(tab,'work')
      report.externalDestinations=true
      stage('open blank')
      await main.executeJavaScript(\`window.child = window.open('', 'new'); setTimeout(() => child.location.href = '\${page}?child=1', 50)\`)
      let createdChild: any
      for (let i=0;i<60&&!createdChild;i++) { createdChild = (await call('browser',{action:'status',key:tab}))?.createdTabs?.[0]; if(!createdChild) await wait(50) }
      assert.ok(createdChild, 'Deferred named window must become a native tab.')
      assert.equal(createdChild.openerKey, tab, 'Preview records its native opener.')
      stage('show child')
      await show(createdChild.key, 'work', page+'?child=1')
      const child = studio.contentView.children.map((view: any) => view.webContents).find((contents: any) => contents?.getURL() === page+'?child=1')!
      stage('opener')
      await child.executeJavaScript('window.opener.document.title = "opener retained"')
      assert.equal(main.getTitle(), 'opener retained')
      stage('named reuse')
      await main.executeJavaScript(\`window.reused = window.open('\${page}?child=2', 'new'); window.sameChild = reused === child\`)
      assert.equal(await main.executeJavaScript('window.sameChild'), true, 'Named target must reuse its original page.')
      assert.equal((await call('browser',{action:'status',key:tab}))?.createdTabs, undefined)
      stage('close child')
      await new Promise<void>((resolve)=> { if(child.isLoading()) child.once('did-stop-loading',()=>resolve()); else resolve() })
      report.childId=child.id; report.mainId=main.id;report.studioId=studio.webContents.id
      stage('close child javascript')
      await main.executeJavaScript('window.child.close(); true')
      stage('close child status')
      let childClosed=false
      for(let i=0;i<60&&!childClosed;i++) { childClosed=!!(await call('browser',{action:'status',key:tab}))?.closedTabs?.includes(createdChild.key); if(!childClosed) await wait(50) }
      assert.ok(childClosed, 'window.close must release a page-created tab')
      stage('command-click preview')
      await show(tab, 'work')
      const linkPoint = await main.executeJavaScript(\`(() => {
        const link = document.createElement('a'); link.href = '\${page}?command-click=1';
        link.textContent = 'Quick navigation'; link.style.cssText = 'position:fixed;left:20px;top:20px;padding:20px;background:white;z-index:9999';
        document.body.append(link); const rect = link.getBoundingClientRect();
        return {x:Math.round(rect.x+rect.width/2),y:Math.round(rect.y+rect.height/2)}
      })()\`)
      const linkModifiers = [process.platform === 'darwin' ? 'meta' : 'control']
      main.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,modifiers:linkModifiers,...linkPoint})
      main.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,modifiers:linkModifiers,...linkPoint})
      let linkChild: any
      for(let i=0;i<60&&!linkChild;i++) { linkChild=(await call('browser',{action:'status',key:tab}))?.createdTabs?.[0]; if(!linkChild) await wait(50) }
      assert.ok(linkChild, 'Command/control-click creates a page for the preview.')
      assert.equal(linkChild.openerKey, tab)
      assert.equal(linkChild.profileId, 'work')
      await call('browser',{action:'close',key:linkChild.key})
      stage('profile routing preserves same-window POST')
      setBrowser(true,true)
      await show(tab, 'work')
      await main.executeJavaScript(\`const form=document.createElement('form');form.method='POST';form.action='\${page}routing-post';const field=document.createElement('input');field.name='proof';field.value='retained';form.append(field);document.body.append(form);form.submit();true\`)
      for(let i=0;i<60&&!submissions.length;i++) await wait(50)
      assert.deepEqual(submissions,[{method:'POST',body:'proof=retained'}],'Same-window POST must keep its method and body in its source profile.')
      assert.equal((await call('browser',{action:'status',key:tab}))?.createdTabs,undefined,'Form submissions must not become routed GET tabs.')
      await main.loadURL(page)
      stage('profile routing keeps GET links')
      await main.executeJavaScript(\`const link=document.createElement('a');link.href='\${page}?routed-get=1#call';document.body.append(link);setTimeout(()=>link.click(),0);true\`)
      let routedGet: any
      for(let i=0;i<60&&!routedGet;i++) {routedGet=(await call('browser',{action:'status',key:tab}))?.createdTabs?.[0];if(!routedGet) await wait(50)}
      assert.equal(routedGet?.profileId,'personal','An ordinary same-window GET link must still use its routed profile.')
      assert.equal(routedGet.url,page+'?routed-get=1#call','Routing must preserve URL fragments.')
      await show(routedGet.key,'personal',page+'?routed-get=1#call')
      assert.equal(await main.executeJavaScript('document.querySelector("a")?.href'),page+'?routed-get=1#call','Routing preserves the opener document.')
      await call('browser',{action:'close',key:routedGet.key})
      setBrowser(true)
      await main.loadURL(page)
      report.profilePost=true
      const privateId = 'private-00000000-0000-4000-8000-000000000001'
      assert.ok(!workspacePartition(privateId).startsWith('persist:'))
      stage('private profile')
      await show('private-proof', privateId)
      const privateSession = session.fromPartition(workspacePartition(privateId))
      assert.equal(privateSession.isPersistent(), false)
      await privateSession.cookies.set({url:page,name:'private',value:'temporary'})
      assert.equal((await work_.cookies.get({name:'private'})).length,0)
      await call('browser',{action:'close',key:'private-proof'})
      for(let i=0;i<60&&(await privateSession.cookies.get({name:'private'})).length;i++) await wait(50)
      assert.equal((await privateSession.cookies.get({name:'private'})).length,0,'Closing the last private tab must clear website data.')
      stage('show work')
      await show(tab, 'work')
      stage('install extension')
      const installed = await call('extensions', { action: 'install', profileId: 'work' })
      const [extension] = installed.extensions
      assert.equal(installed.installed, extension.id)
      assert.equal(extension.loaded, true)
      assert.deepEqual(extension.removedPermissions, [])
      assert.deepEqual(installed.capabilities, {
        unpackedFolders: true,
        nativeMessaging: true,
        chromeWebStore: true,
        remoteRuntimes: false,
      })
      assert.match(prompts[0]!.message, /^Add “Dovo native smoke” to this browser profile\\?$/)
      assert.match(prompts[0]!.detail!, /Desktop app access/)
      assert.ok(
        readFileSync(join(work, 'fixture', 'manifest.json'), 'utf8').includes('nativeMessaging'),
        'The chosen folder must stay unchanged.',
      )
      stage('content script')
      const content = await contentTitle()
      assert.equal(content.activeTab, page)
      assert.equal(content.workerHasCurrentTab, false, 'A service worker has no current tab.')
      assert.equal(typeof content.window, 'number')
      assert.equal(content.badge, 'ok')
      report.contentRuns = content.runs
      if (process.env.SMOKE_WEBSITES === '1') {
        await show('teams-proof','teams-proof','https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=5e3ce6c0-2b1f-4285-8d4b-75ee78787346&scope=openid%20profile%20offline_access&redirect_uri=https%3A%2F%2Fteams.microsoft.com%2Fv2%2Fauthv2&response_type=code&response_mode=fragment&code_challenge=SdIrOLcdSCEDAnJHmbRAR-UBd62i4fJ8CSVKngOlGF4&code_challenge_method=S256')
        let status
        for(let i=0;i<100;i++) {
          status=await call('browser',{action:'status',key:'teams-proof'})
          if(status?.url?.startsWith('https://login.microsoftonline.com/')) break
          await wait(300)
        }
        assert.ok(status?.url?.startsWith('https://login.microsoftonline.com/'), 'Teams must reach Microsoft sign-in; got '+status?.url)
        const login = studio.contentView.children.map((view: any) => view.webContents).find((contents: any) => contents?.getURL().startsWith('https://login.microsoftonline.com/'))
        assert.ok(login, 'The native sign-in view must exist.')
        let rect
        for (let attempt=0; attempt<100; attempt++) {
          rect = await login.executeJavaScript(\`(() => { const input=document.querySelector('input[type=email]'); if(!input || !input.checkVisibility() || input.disabled)return null; const box=input.getBoundingClientRect(); if(!box.width || !box.height)return null; return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)} })()\`)
          if (rect) break
          await wait(100)
        }
        assert.ok(rect, 'Microsoft sign-in must show its email input.')
        if (process.platform === 'linux' && process.env.SMOKE_NATIVE_INPUT === '1') {
          const { execFile } = await import('node:child_process')
          const { promisify } = await import('node:util')
          const inputCommand = promisify(execFile)
          studio.show(); studio.focus(); studio.webContents.focus()
          const nativeView = studio.contentView.children.find((view: any) => view.webContents === login)
          const content = studio.getContentBounds(), bounds = nativeView.getBounds()
          await inputCommand('xdotool', ['mousemove','--sync',String(content.x+bounds.x+rect.x),String(content.y+bounds.y+rect.y),'click','1'])
          await inputCommand('xdotool', ['type','--clearmodifiers','a'])
        } else {
        studio.show(); app.focus({steal:true}); studio.focus(); studio.webContents.focus()
        await wait(250)
        // Send genuine Chromium pointer/key events; do not fill or focus using page JavaScript.
        login.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...rect})
        login.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...rect})
        login.sendInputEvent({type:'keyDown',keyCode:'a'})
        login.sendInputEvent({type:'char',keyCode:'a'})
        login.sendInputEvent({type:'keyUp',keyCode:'a'})
        }
        await wait(200)
        report.teamsInput = { rect, windowFocus: studio.isFocused(), focus: login.isFocused(), active: await login.executeJavaScript(\`document.activeElement?.outerHTML\`) }
        writeFileSync(join(work,'result-'+run+'.json'),JSON.stringify(report,null,2))
        assert.ok(studio.isFocused(), 'Native input requires an active desktop window.')
        assert.equal(await login.executeJavaScript(\`document.querySelector('input[type=email]').value\`), 'a', 'Mouse and keyboard must enter text on Microsoft sign-in.')
        report.teamsSignIn=true
      }

      if (process.platform !== 'win32') {
        const hostDirectory = join(app.getPath('userData'), 'NativeMessagingHosts')
        mkdirSync(hostDirectory, {recursive:true})
        writeFileSync(join(hostDirectory,'com.dovo.smoke.json'), JSON.stringify({name:'com.dovo.smoke',type:'stdio',path:join(work,'native-echo.py'),allowed_origins:[\`chrome-extension://\${extension.id}/\`]}))
      }
      const screenshot = await call('browser',{action:'screenshot',key:tab})
      assert.ok(screenshot?.image?.startsWith('data:image/png;base64,'))
      const before = new Set(BrowserWindow.getAllWindows())
      await call('extensions', {
        action: 'open',
        profileId: 'work',
        id: extension.id,
        key: tab,
        anchor: { x: 1000, y: 0, width: 32, height: 32 },
      })
      let popup: Record<string, unknown> | undefined
      for (let attempt = 0; attempt < 40 && !popup; attempt++) {
        await wait(250)
        const title = BrowserWindow.getAllWindows()
          .find((window) => !before.has(window))
          ?.webContents.getTitle()
        if (title?.startsWith('POPUP:')) popup = JSON.parse(title.slice(6))
      }
      assert.ok(popup, 'The action popup never reported back.')
      assert.equal(popup.tabCreated, true)
      assert.equal(popup.popupHasCurrentTab, false, 'An action popup has no current tab.')
      assert.equal(popup.workerHasCurrentTab, false, 'A service worker has no current tab.')
      assert.equal(popup.bookmarks, true)
      assert.equal(popup.undeclaredSite, false)
      // The library refuses it as undeclared (no grant, no prompt); how it reports that varies.
      assert.equal(popup.nativeMessaging, true)
      if (process.platform !== 'win32') assert.deepEqual(popup.nativeEcho,{echo:{text:'Dovo naïve 🔑'}})
      const permissionPrompts = prompts.filter((p) => p.message.includes('more access in browser profile'))
      assert.deepEqual(
        permissionPrompts.map((p) => p.message),
        ['Allow “Dovo native smoke” more access in browser profile “Work”?', 'Allow “Dovo native smoke” more access in browser profile “Work”?'],
      )

      const helperPrompts = prompts.filter((prompt) => prompt.detail?.includes('Desktop helper:'))
      if (process.platform !== 'win32') assert.equal(helperPrompts.length, 1)
      const popupWindow = BrowserWindow.getAllWindows().find((window) => !before.has(window))!
      popupWindow.emit('blur')
      assert.equal(popupWindow.isDestroyed(), true, 'Popup must dismiss when focus moves outside Studio.')
      const status = await call('browser', { action: 'status', key: tab, tabCount: 1 })
      const created = status?.createdTabs?.[0]
      assert.ok(created, 'The extension-created tab was not reported.')
      assert.equal(created.profileId, 'work')
      assert.equal(created.active, true, 'chrome.tabs.create defaults to a foreground tab.')
      assert.equal(created.url, \`chrome-extension://\${extension.id}/page.html\`)
      await show(created.key, 'work', created.url)
      const adopted = await call('browser', { action: 'status', key: created.key })
      assert.equal(adopted.url, created.url)
      assert.equal(adopted.title, 'extension page')
      await call('extensions',{action:'openOptions',profileId:'work',id:extension.id,key:created.key})
      const settingsTab=(await call('browser',{action:'status',key:created.key}))?.createdTabs?.[0]
      assert.equal(settingsTab?.url,'chrome-extension://'+extension.id+'/settings.html')
      assert.equal(settingsTab.profileId,'work')
      await show(settingsTab.key,'work',settingsTab.url)
      assert.equal((await call('browser',{action:'status',key:settingsTab.key})).title,'Extension settings')
      await call('browser',{action:'close',key:settingsTab.key})
      await show(created.key,'work',created.url)
      stage('browser extension APIs')
      const extensionContents = webContents.getAllWebContents().find(contents => contents.getURL() === created.url)!
      const api = (source: string) => extensionContents.executeJavaScript(source, true)
      const workerAPI = (namespace: string, method: string, args: unknown[] = []) => api('chrome.runtime.sendMessage('+JSON.stringify({browserAPI:{namespace,method,args}})+')')
      const backgroundUrl = created.url + '?mode=background'
      await workerAPI('tabs', 'create', [{ url: backgroundUrl + '#example', active: false }])
      const browserStatus = () => call('browser', { action: 'status', key: created.key, tabCount: 2 })
      const backgroundTab = (await browserStatus())?.createdTabs?.[0]
      assert.equal(backgroundTab?.active, false, 'An explicitly inactive tab stays in the background.')
      const tabs = (query: object) => workerAPI('tabs', 'query', [query])
      for (let attempt = 0; attempt < 100; attempt++) {
        if ((await tabs({ url: backgroundUrl })).value?.length) break
        await wait(100)
      }
      assert.deepEqual((await tabs({ url: backgroundUrl })).value.map((tab: {url: string}) => tab.url), [backgroundUrl + '#example'])
      assert.deepEqual((await tabs({ url: [created.url + '?mode=*'] })).value.map((tab: {url: string}) => tab.url), [backgroundUrl + '#example'])
      assert.deepEqual((await tabs({ url: created.url + '?mode=different' })).value, [])
      assert.equal((await tabs({ active: true, currentWindow: true })).value[0]?.url, created.url)
      assert.equal((await browserStatus()).focusedTabKey, undefined)
      await call('browser', { action: 'close', key: backgroundTab.key })
      assert.equal(await api('chrome.identity.getRedirectURL("callback")'), 'https://'+extension.id+'.chromiumapp.org/callback')
      assert.equal(await api('typeof chrome.identity.getAuthToken'), 'undefined')
      const auth = await workerAPI('identity','launchWebAuthFlow',[{url:page+'auth?id='+extension.id,interactive:false}])
      assert.equal(auth.value,'https://'+extension.id+'.chromiumapp.org/callback#code=native-smoke')
      const interaction = await workerAPI('identity','launchWebAuthFlow',[{url:page,interactive:false}])
      assert.match(interaction.error,/requires interaction/)
      // Website auth uses the control-less browser, with extensions and the real opener.
      stage('website auth popups')
      // Keep the WindowProxy in the page; Electron can only return cloneable values.
      await main.executeJavaScript('void(window.authPopup=window.open('+JSON.stringify(page+'sign-in')+',"auth-fixture","popup,width=620,height=760"))')
      let authWindow: BrowserWindow | undefined
      let authPage: Electron.WebContents | undefined
      for(let i=0;i<100;i++) {
        authPage=webContents.getAllWebContents().find(contents=>contents.getURL()===page+'sign-in')
        authWindow=BrowserWindow.getAllWindows().find(window=>browserWindows.pageOnly(window)&&window.contentView.children.some((view:any)=>view.webContents===authPage))
        if(authWindow&&authPage?.getTitle().startsWith('CS:'))break
        await wait(50)
      }
      assert.ok(authWindow&&authPage,'Website sign-in must open.')
      assert.equal(authPage.session,work_,'Sign-in must keep the Work profile.')
      assert.equal(await studioContents(authWindow).executeJavaScript('window.bridge.pageOnly'),true,'Auth must use the control-less shell.')
      assert.ok(authPage.getTitle().startsWith('CS:'),'Extensions must load in sign-in windows.')
      assert.equal(await authPage.executeJavaScript('window.opener!==null'),true,'Auth must keep the real opener.')
      const authTabs=await api('chrome.tabs.query({url:'+JSON.stringify(page+'sign-in')+'})')
      assert.equal(authTabs.length,1,'The auth page must have an extension tab identity.')
      await authPage.executeJavaScript('window.close()')
      for(let i=0;i<100&&!authWindow.isDestroyed();i++)await wait(20)
      assert.equal(authWindow.isDestroyed(),true,'Site window.close must close the sign-in shell.')
      assert.equal((await api('chrome.tabs.query({url:'+JSON.stringify(page+'sign-in')+'})')).length,0,'Closing sign-in must remove its extension tab.')
      report.websiteAuthPopup=true
      await workerAPI('history','addUrl',[{url:page+'history-proof'}])
      const history = await api('chrome.history.search({text:"history-proof",startTime:0})')
      assert.equal(history.length,1)
      assert.equal(history[0].visitCount,1)
      assert.equal((await workerAPI('history','getVisits',[{url:page+'history-proof'}])).value.length,1)
      await workerAPI('history','deleteUrl',[{url:page+'history-proof'}])
      assert.deepEqual(await api('chrome.history.search({text:"history-proof",startTime:0})'),[])
      assert.ok((await api('chrome.history.search({text:'+JSON.stringify(page)+',startTime:0})')).length > 0,'Real web tab visits must be recorded.')
      await call('browser', {action:'clear-history',key:created.key})
      assert.deepEqual(await api('chrome.history.search({text:"",startTime:0})'),[],'Clear history must remove extension-visible visits.')
      await api('window.createdDownloads=[];window.downloadChanges=[];chrome.downloads.onCreated.addListener(item=>createdDownloads.push(item));chrome.downloads.onChanged.addListener(delta=>downloadChanges.push(delta));true')
      const downloaded = await workerAPI('downloads','download',[{url:page+'download',filename:'native-smoke-'+run+'.txt'}])
      assert.equal(typeof downloaded.value,'number')
      let download: any
      for(let i=0;i<80;i++) {
        download=(await api('chrome.downloads.search({id:'+downloaded.value+'})'))[0]
        if(download?.state==='complete')break
        await wait(50)
      }
      assert.equal(download.state,'complete')
      assert.equal(readFileSync(download.filename,'utf8'),'Dovo browser download')
      assert.equal(download.byExtensionId,extension.id)
      assert.ok((await api('window.createdDownloads')).some((item:any)=>item.id===download.id))
      assert.ok((await api('window.downloadChanges')).some((item:any)=>item.id===download.id&&item.state?.current==='complete'))
      assert.match((await workerAPI('downloads','download',[{url:page+'download',filename:'../escape.txt'}])).error,/filename/)
      assert.match(await api('new Promise(resolve=>chrome.downloads.pause(999999,()=>resolve(chrome.runtime.lastError?.message)))'),/Invalid download ID/)
      assert.equal(await api('chrome.runtime.lastError === undefined'),true)
      assert.match(await api('chrome.downloads.pause(999999).then(()=>"bad",error=>error.message)'),/Invalid download ID/)
      await workerAPI('downloads','removeFile',[download.id])
      assert.equal((await api('chrome.downloads.search({id:'+download.id+'})'))[0].exists,false)
      assert.deepEqual((await workerAPI('downloads','erase',[{id:download.id}])).value,[download.id])
      const concurrent = await Promise.all([1,2].map(()=>workerAPI('downloads','download',[{url:page+'slow-download',filename:'concurrent.bin'}])))
      const ids = concurrent.map(result=>result.value)
      assert.equal(new Set(ids).size,2)
      const records = await api('chrome.downloads.search({state:"in_progress"})')
      assert.equal(new Set(records.map((item:any)=>item.filename)).size,2)
      await workerAPI('downloads','pause',[ids[0]])
      await wait(50)
      assert.equal((await api('chrome.downloads.search({id:'+ids[0]+'})'))[0].paused,true)
      await workerAPI('downloads','resume',[ids[0]])
      await Promise.all(ids.map(id=>workerAPI('downloads','cancel',[id])))
      await wait(50)
      for (const id of ids) assert.equal((await api('chrome.downloads.search({id:'+id+'})'))[0].error,'USER_CANCELED')

      await api('chrome.permissions.remove({permissions:["history"]})')
      assert.equal(await api('chrome.permissions.contains({permissions:["history"]})'),false)
      assert.match(await api('chrome.history.search({text:""}).then(()=>"bad",error=>error.message)'),/permission/)
      // Reload restores required manifest permissions, as in Chrome.
      report.browserAPIs=true

      stage('extension preload alias')
      assert.deepEqual(preloadErrors, [], 'Extension preloads must load without duplicate contextBridge binding errors.')
      assert.equal(await api('globalThis.browser === globalThis.chrome'), true, 'Extension pages must alias browser to chrome.')
      assert.equal(await api('globalThis.browser.windows.WINDOW_ID_NONE'), -1, 'browser.windows.WINDOW_ID_NONE must be exposed in extension pages.')
      const workerPreload = await api('chrome.runtime.sendMessage({ preloadCheck: true })')
      assert.equal(workerPreload?.browserAliasMatches, true, 'Service workers must alias browser to chrome.')
      assert.equal(workerPreload?.browserWindowIdNone, -1, 'Service workers must expose browser.windows.WINDOW_ID_NONE.')
      report.preloadAlias = true

      await show('studio:browser:tab-personal', 'personal')
      const personal = await call('extensions', { action: 'list', profileId: 'personal' })
      assert.deepEqual(personal.extensions, [])
      const personalSession = session.fromPartition('persist:dovo-browser-workspace:personal')
      assert.equal(personalSession.extensions.getAllExtensions().length, 0)
      const preview = session.fromPartition('persist:dovo-preview:work')
      assert.equal(preview.extensions.getAllExtensions().length, 0)

      stage('show work')
      await show(tab, 'work')
      await contentTitle()
      assert.ok(Object.keys(work_.serviceWorkers.getAllRunning()).length > 0)
      setBrowser(false)
      await studio.webContents.executeJavaScript('window.bridge.settingsWritten()')
      await wait(2000)
      assert.equal(work_.extensions.getAllExtensions().length, 0)
      assert.equal(Object.keys(work_.serviceWorkers.getAllRunning()).length, 0)
      assert.equal(await call('browser', { action: 'status', key: tab }), undefined)
      setBrowser(true)
      await studio.webContents.executeJavaScript('window.bridge.settingsWritten()')
      await wait(1000)
      const restored = await call('extensions', { action: 'list', profileId: 'work' })
      assert.equal(restored.extensions[0].loaded, true)
      report.extension = extension.id
    } else {
      stage('show work')
      await show(tab, 'work')
      const listed = await call('extensions', { action: 'list', profileId: 'work' })
      assert.equal(listed.extensions.length, 1)
      assert.equal(listed.extensions[0].loaded, true)
      assert.deepEqual(loads, ['Dovo native smoke'])
      stage('content script')
      const content = await contentTitle()
      assert.ok(content.runs > 2, 'chrome.storage.local did not persist across restarts.')
      const beforePopup = new Set(BrowserWindow.getAllWindows())
      await call('extensions', {action:'open',profileId:'work',id:listed.extensions[0].id,key:tab,anchor:{x:1000,y:0,width:32,height:32}})
      let reconnect: any
      for(let i=0;i<60&&!reconnect;i++) {
        const title=BrowserWindow.getAllWindows().find((window)=>!beforePopup.has(window))?.webContents.getTitle()
        if(title?.startsWith('POPUP:')) reconnect=JSON.parse(title.slice(6))
        else await wait(100)
      }
      assert.ok(reconnect, 'Restarted extension must connect to its desktop helper.')
      const reconnectPopup = BrowserWindow.getAllWindows().find((window) => !beforePopup.has(window))!
      if(process.platform!=='win32') assert.deepEqual(reconnect.nativeEcho,{echo:{text:'Dovo naïve 🔑'}})
      assert.equal(prompts.filter((prompt)=>prompt.detail?.includes('Desktop helper:')).length,0,'Helper approval must survive restart for this profile.')
      const removed = await call('extensions', {
        action: 'remove',
        profileId: 'work',
        id: listed.extensions[0].id,
      })
      assert.deepEqual(removed.extensions, [])
      assert.equal(reconnectPopup.isDestroyed(), true, 'Removing an extension must close its open action popup.')
      assert.equal(work_.extensions.getAllExtensions().length, 0)
      const copies = readdirSync(
        join(work, 'user-data', 'browser-extensions', 'profiles', 'work', 'installed'),
      )
      assert.deepEqual(copies, [])
      report.contentRuns = content.runs
      if (process.env.SMOKE_WEBSITES === '1') {
        await show('teams-proof','teams-proof','https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=5e3ce6c0-2b1f-4285-8d4b-75ee78787346&scope=openid%20profile%20offline_access&redirect_uri=https%3A%2F%2Fteams.microsoft.com%2Fv2%2Fauthv2&response_type=code&response_mode=fragment&code_challenge=SdIrOLcdSCEDAnJHmbRAR-UBd62i4fJ8CSVKngOlGF4&code_challenge_method=S256')
        let status
        for(let i=0;i<100;i++) {
          status=await call('browser',{action:'status',key:'teams-proof'})
          if(status?.url?.startsWith('https://login.microsoftonline.com/')) break
          await wait(300)
        }
        assert.ok(status?.url?.startsWith('https://login.microsoftonline.com/'), 'Teams must reach Microsoft sign-in; got '+status?.url)
        const login = studio.contentView.children.map((view: any) => view.webContents).find((contents: any) => contents?.getURL().startsWith('https://login.microsoftonline.com/'))
        assert.ok(login, 'The native sign-in view must exist.')
        let rect
        for (let attempt=0; attempt<100; attempt++) {
          rect = await login.executeJavaScript(\`(() => { const input=document.querySelector('input[type=email]'); if(!input || !input.checkVisibility() || input.disabled)return null; const box=input.getBoundingClientRect(); if(!box.width || !box.height)return null; return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)} })()\`)
          if (rect) break
          await wait(100)
        }
        assert.ok(rect, 'Microsoft sign-in must show its email input.')
        if (process.platform === 'linux' && process.env.SMOKE_NATIVE_INPUT === '1') {
          const { execFile } = await import('node:child_process')
          const { promisify } = await import('node:util')
          const inputCommand = promisify(execFile)
          studio.show(); studio.focus(); studio.webContents.focus()
          const nativeView = studio.contentView.children.find((view: any) => view.webContents === login)
          const content = studio.getContentBounds(), bounds = nativeView.getBounds()
          await inputCommand('xdotool', ['mousemove','--sync',String(content.x+bounds.x+rect.x),String(content.y+bounds.y+rect.y),'click','1'])
          await inputCommand('xdotool', ['type','--clearmodifiers','a'])
        } else {
        studio.show(); app.focus({steal:true}); studio.focus(); studio.webContents.focus()
        await wait(250)
        // Send genuine Chromium pointer/key events; do not fill or focus using page JavaScript.
        login.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...rect})
        login.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...rect})
        login.sendInputEvent({type:'keyDown',keyCode:'a'})
        login.sendInputEvent({type:'char',keyCode:'a'})
        login.sendInputEvent({type:'keyUp',keyCode:'a'})
        }
        await wait(200)
        report.teamsInput = { rect, windowFocus: studio.isFocused(), focus: login.isFocused(), active: await login.executeJavaScript(\`document.activeElement?.outerHTML\`) }
        writeFileSync(join(work,'result-'+run+'.json'),JSON.stringify(report,null,2))
        assert.ok(studio.isFocused(), 'Native input requires an active desktop window.')
        assert.equal(await login.executeJavaScript(\`document.querySelector('input[type=email]').value\`), 'a', 'Mouse and keyboard must enter text on Microsoft sign-in.')
        report.teamsSignIn=true
      }
    }
    stage('signed version replacement')
    const fixtureId = process.env.SMOKE_SIGNED_ID!
    const fixtureProfile = 'signed-update'
    const fixtureSession = session.fromPartition(workspacePartition(fixtureProfile))
    async function storedValue(save = false) {
      const probe = new BrowserWindow({
        show: false, webPreferences: {session:fixtureSession, sandbox:true, contextIsolation:true, nodeIntegration:false},
      })
      try {
        await probe.loadURL('chrome-extension://' + fixtureId + '/probe.html')
        if (save) await probe.webContents.executeJavaScript("chrome.storage.local.set({saved:'before update'})")
        return await probe.webContents.executeJavaScript("chrome.storage.local.get('saved').then(data=>({saved:data.saved,version:chrome.runtime.getManifest().version}))")
      } finally { probe.destroy() }
    }
    if (run === '1') {
      const fetch = globalThis.fetch
      const requests: string[] = []
      globalThis.fetch = async (...args) => {
        const [input] = args
        if (input instanceof URL && input.origin === 'https://clients2.google.com' &&
            input.pathname === '/service/update2/crx') {
          const parameters = new URLSearchParams(input.searchParams.get('x') ?? '')
          if (parameters.get('id') === fixtureId) {
            const version = parameters.get('v')
            assert.ok(version === null || version === '1')
            requests.push(version || 'install')
            return new Response(readFileSync(join(work,version ? 'release-2.crx' : 'release-1.crx')))
          }
        }
        return fetch(...args)
      }
      try {
        const added = await call('extensions',{action:'installStore',profileId:fixtureProfile,url:fixtureId})
        assert.equal(added.installed, fixtureId)
        assert.deepEqual(await storedValue(true), {saved:'before update',version:'1'})
        const promptCount = prompts.length
        const updated = await call('extensions',{action:'checkUpdate',profileId:fixtureProfile,id:fixtureId})
        assert.equal(updated.extensions[0].id, fixtureId)
        assert.equal(updated.extensions[0].version, '2')
        assert.equal(updated.extensions[0].storeUpdates?.error, undefined)
        assert.equal(prompts.length, promptCount, 'Unchanged access can update without review.')
        assert.deepEqual(requests, ['install','1'])
      } finally { globalThis.fetch = fetch }
    } else {
      const list = await call('extensions',{action:'list',profileId:fixtureProfile})
      assert.equal(list.extensions[0].version, '2')
      assert.equal(list.extensions[0].loaded, true)
    }
    assert.deepEqual(await storedValue(), {saved:'before update',version:'2'})
    report.signedUpdate = true
    if (process.env.SMOKE_STORE === '1') {
      stage('Chrome Web Store update check')
      const id = 'eimadpbcbfnmbkopoojfekhnkhdbieeh'
      const profileId = 'store-proof'
      if (run === '1') {
        const added = await call('extensions', {action:'installStore', profileId, url:id})
        assert.equal(added.installed, id)
        assert.equal(added.extensions[0].storeUpdates?.automatic, true)
        await call('extensions', {action:'disableAutoUpdates', profileId, id})
      }
      const checked = await call('extensions', {action:'checkUpdate', profileId, id})
      const item = checked.extensions.find((entry: { id: string }) => entry.id === id)
      assert.ok(item?.loaded)
      assert.equal(item.storeUpdates.automatic, false)
      assert.ok(item.storeUpdates.checkedAt)
      assert.equal(item.storeUpdates.error, undefined)
      if (run === '2') {
        await call('extensions', {action:'pin', profileId, id})
        await call('extensions', {action:'disable', profileId, id})
        const reinstall = await call('extensions', {action:'installStore', profileId, url:id})
        assert.equal(reinstall.installed, id)
        const replaced = reinstall.extensions.find((entry: { id: string }) => entry.id === id)
        assert.ok(replaced.pinned)
        assert.equal(replaced.enabled, false)
        assert.equal(replaced.loaded, false)
        assert.equal(replaced.storeUpdates.automatic, false)
        await call('extensions', {action:'remove', profileId, id})
      }
      report.chromeWebStore = { version: item.version, checkedAt: item.storeUpdates.checkedAt }
    }
    if (process.env.SMOKE_PROTON === '1') {
      stage('Proton Pass')
      const profileId='proton-proof', key='proton-tab', id='ghmbeldphafepmbegfdlkpapadhbakde'
      const proof=session.fromPartition(workspacePartition(profileId))
      const messages: unknown[]=[]
      proof.serviceWorkers.on('console-message',(_event,details)=>messages.push(details))
      await show(key,profileId)
      const listed=await call('extensions',{action:'list',profileId})
      if (!listed.extensions.some((item:any)=>item.id===id)) {
        const added=await call('extensions',{action:'installStore',profileId,url:'https://chromewebstore.google.com/detail/proton-pass-free-password-manager/'+id})
        assert.ok(added.extensions.find((item:any)=>item.id===id)?.loaded)
      }
      const before=new Set(BrowserWindow.getAllWindows())
      await call('extensions',{action:'open',profileId,id,key,anchor:{x:1000,y:0,width:32,height:32}})
      let popup: BrowserWindow|undefined, body=''
      for(let i=0;i<100;i++) {
        popup=BrowserWindow.getAllWindows().find(window=>!before.has(window))
        if(popup&&!popup.isDestroyed()) body=await popup.webContents.executeJavaScript('document.body?.innerText')
        if(body?.match(/Sign in|Log in|Create.*account/i)) break
        await wait(100)
      }
      report.proton={body,messages,workers:proof.serviceWorkers.getAllRunning()}
      writeFileSync(join(work,'result-'+run+'.json'),JSON.stringify(report,null,2))
      assert.match(body,/Sign in|Log in|Create.*account/i,'Real Proton Pass popup must reach its signed-out screen.')
      assert.doesNotMatch(body,/Grant permissions/,'Required broad web grants must cover Proton sign-in hosts.')
      assert.ok(popup)
      assert.notEqual(await popup.webContents.executeJavaScript('document.documentElement.style.getPropertyValue("--popup-width")'), '100%', 'An action popup must not be treated as a full browser tab.')
      const popupSize = await popup.webContents.executeJavaScript(\`(() => {
        const defaults = [...document.querySelector('style').sheet.cssRules].find(rule => rule.selectorText === ':root').style
        return { width: parseFloat(defaults.getPropertyValue('--popup-width')), height: parseFloat(defaults.getPropertyValue('--popup-height')) }
      })()\`)
      report.proton.size = { requested: popupSize, actual: popup.getContentBounds() }
      writeFileSync(join(work,'result-'+run+'.json'),JSON.stringify(report,null,2))
      assert.ok(popup.getContentBounds().width >= popupSize.width, 'Proton popup must fit its requested width.')
      assert.ok(popup.getContentBounds().height >= popupSize.height, 'Proton popup must fit its requested height.')
      await popup.webContents.executeJavaScript(\`[...document.querySelectorAll('button')].find(button=>button.innerText==='Sign in with Proton')?.click()\`)
      let signIn:any
      for(let i=0;i<60&&!signIn;i++) {
        const status=await call('browser',{action:'status',key,tabCount:1})
        signIn=status.createdTabs?.find((tab:any)=>tab.url.startsWith('https://account.proton.me/'))
        if(!signIn) await wait(100)
      }
      assert.ok(signIn,'Proton sign-in must create a browser tab in its own profile.')
      assert.equal(signIn.profileId,profileId)
      report.protonSignIn=true
      if(!popup.isDestroyed())popup.destroy()
    }
    report.ok = true
    await bridge.dispose()
  } catch (error) {
    report.error = error instanceof Error ? (error.stack ?? error.message) : String(error)
  }
  writeFileSync(join(work, \`result-\${run}.json\`), JSON.stringify(report, null, 2))
  app.exit(report.ok ? 0 : 1)
})
`,
)

const { build } = await import(require.resolve('vite'))
await build({
  configFile: false,
  root: desktop,
  logLevel: 'warn',
  build: {
    ssr: join(work, 'harness', 'main.ts'),
    outDir: join(work, 'out'),
    emptyOutDir: true,
    minify: false,
    target: 'node22',
    rollupOptions: {
      external: ['electron', '@dovo/runtime/browser-favicon'],
      output: { format: 'cjs', entryFileNames: 'main.cjs' },
    },
  },
  ssr: { noExternal: true, target: 'node' },
})

const electron = require('electron')
const display = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY
let failed = false
for (const run of ['1', '2']) {
  const args = [electron, '--disable-gpu', join(work, 'out', 'main.cjs')]
  const child = spawnSync(
    display ? 'xvfb-run' : args[0],
    display ? ['-a', ...args] : args.slice(1),
    {
      env: {
        ...process.env,
        SMOKE_DIR: work,
        SMOKE_RUN: run,
        SMOKE_SIGNED_ID: signedFixtureId,
        SMOKE_WEBSITES: websites ? '1' : '0',
        SMOKE_STORE: store ? '1' : '0',
        SMOKE_PROTON: proton ? '1' : '0',
        SMOKE_1PASSWORD: onePassword ? '1' : '0',
        DOVO_SETTINGS_PATH: join(work, 'settings.json'),
        VITE_DEV_SERVER_URL: '',
        ELECTRON_ENABLE_LOGGING: '',
      },
      encoding: 'utf8',
      timeout: 120_000,
    },
  )
  let result
  try {
    result = JSON.parse(readFileSync(join(work, `result-${run}.json`), 'utf8'))
  } catch {
    result = {
      error: child.error?.message ?? 'No result was written.',
      output: child.stderr?.slice(-4000),
    }
  }
  console.log(`run ${run}: ${result.ok ? 'passed' : 'FAILED'}`)
  if (!result.ok) {
    console.error(result.error)
    if (child.stderr) console.error(child.stderr.slice(-6000))
    if (result.output) console.error(result.output)
    failed = true
    break
  }
}
if (keep || failed) console.log(`Smoke files kept in ${work}`)
else rmSync(work, { recursive: true, force: true })
process.exit(failed ? 1 : 0)
