import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const built = await build({
  stdin: {
    contents: `
import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import {RemoteBrowser} from './src/browser/remote-browser.tsx';
window.host={sessions:new Map(),calls:[],states:[],connections:[],closed:0};
function App(){
  const [url,setUrl]=useState('http://localhost:3000/initial');
  const [mount,setMount]=useState(0);
  const [theme,setTheme]=useState('dark');window.theme=theme;window.setTheme=setTheme;
  window.setInitialUrl=setUrl;
  window.remount=()=>setMount(value=>value+1);
  return <><span data-url={url}/><RemoteBrowser key={mount} taskId="task" tabId="tab" profileId="work"
    initialUrl={url} onClosed={()=>window.host.closed++} onConnection={(online,ended)=>window.host.connections.push({online,ended})} onState={state=>{
      window.host.states.push(state.url);
      setUrl(state.url==='about:blank'?'':state.url);
    }}/></>;
}
window.bridge=(data)=>window.dispatchEvent(new MessageEvent('message',{
  source:document.querySelector('iframe').contentWindow,
  data:{channel:'dovo-browser',...data},
}));
window.recover=(url)=>{
  window.bridge({type:'state',sessionId:'00000000-0000-4000-8000-000000000001',url,title:'Current page',editable:false,back:false,forward:false,loading:false});
  // The host has expired the old session or restarted. Its next open uses the supplied URL.
  window.host.sessions.clear();
  // Reconnect immediately, before React can commit the parent's updated tab URL.
  window.bridge({type:'reconnect'});
};
createRoot(document.getElementById('app')).render(<App/>);
`,
    resolveDir: root + 'packages/extension-tasks',
    loader: 'tsx',
  },
  alias: { '@dovo/protocol': root + 'packages/protocol/src/index.ts' },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  plugins: [
    {
      name: 'host-boundary',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/screenshot-attachment$/ }, () => ({
          path: 'screenshot',
          namespace: 'screenshots',
        }))
        builder.onLoad({ filter: /.*/, namespace: 'screenshots' }, () => ({
          contents:
            'export const useScreenshotAttachment=()=>({editor:null,error:"",busy:false,attach:async image=>{window.host.screenshots=(window.host.screenshots??[]).concat(image)}});',
        }))
        builder.onResolve({ filter: /^@dovo\/studio-core$/ }, () => ({
          path: 'core',
          namespace: 'host',
        }))
        builder.onLoad({ filter: /.*/, namespace: 'host' }, () => ({
          resolveDir: root + 'packages/extension-tasks',
          contents: `
export {remoteBrowserTicketSchema,responses} from '@dovo/protocol';
import {decode,remoteBrowserOpenSchema} from '@dovo/protocol';
const request=async(path,input)=>{
  const body=decode(remoteBrowserOpenSchema,input);
  if(path!=='/api/previews/browser/open')throw new Error('Unexpected request: '+path);
  const url=window.host.sessions.get(body.tabId)??(body.url||'about:blank');
  window.host.sessions.set(body.tabId,url);
  window.host.calls.push({body,url});
  return {ticket:'one-use-ticket',tabId:body.tabId,profileId:body.profileId};
};
const connection={address:'http://runtime.lan:4310',token:'device-token'};
export const useWorkspace=()=>({connection,request});export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));
export const useResolvedTheme=()=> window.theme;
export const remoteBrowserHtml='<html><body>Host viewer bridge<script>window.addEventListener("message",event=>{if(event.data.type==="connect")window.connected=event.data})</script></body></html>';
export const readAppPreferences=()=>({browserViewport:'fill'});
`,
        }))
      },
    },
  ],
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const opened = async (count, expected) => {
    await page.waitForFunction((count) => window.host.calls.length === count, count)
    const latest = await page.evaluate(() => window.host.calls.at(-1))
    assert.equal(latest.body.url, expected)
    assert.equal(latest.url, expected || 'about:blank')
    assert.equal(latest.body.tabId, 'tab')
    assert.equal(latest.body.profileId, 'work')
  }
  await opened(1, 'http://localhost:3000/initial')
  const viewer = page.frames()[1]
  await viewer.evaluate(() => {
    window.appearances = []
    window.addEventListener('message', (event) => {
      if (event.data?.type === 'appearance') window.appearances.push(event.data.theme)
    })
  })
  await page.evaluate(() => window.setTheme('light'))
  await viewer.waitForFunction(() => window.appearances.at(-1) === 'light')
  assert.equal(
    await page.evaluate(() => window.host.calls.length),
    1,
    'Theme changes preserve the browser session',
  )
  await page.evaluate(() => window.recover('http://localhost:3000/current'))
  await opened(2, 'http://localhost:3000/current')
  assert.equal(
    await page.evaluate(() => window.host.states.at(-1)),
    'http://localhost:3000/current',
  )
  await page.evaluate(() =>
    window.bridge({
      type: 'closed',
      sessionId: '00000000-0000-4000-8000-000000000001',
      reason: 'context-lost',
      byPage: true,
      message: 'Browser session ended.',
    }),
  )
  assert.deepEqual(await page.evaluate(() => window.host.connections.at(-1)), {
    online: false,
    ended: true,
  })
  assert.equal(await page.evaluate(() => window.host.closed), 0)
  await page.evaluate(() => window.bridge({ type: 'connection', online: true }))
  assert.deepEqual(await page.evaluate(() => window.host.connections.at(-1)), {
    online: true,
    ended: false,
  })

  await page.evaluate(() =>
    window.bridge({ type: 'screenshot', image: 'data:image/png;base64,c2NyZWVu' }),
  )
  await page.waitForFunction(() => window.host.screenshots?.length === 1)
  assert.equal(
    await page.evaluate(() => window.host.screenshots[0]),
    'data:image/png;base64,c2NyZWVu',
  )

  // A remounted iframe (for example after switching profiles) retains the current tab URL.
  await page.evaluate(() => {
    window.host.sessions.clear()
    window.remount()
  })
  await opened(3, 'http://localhost:3000/current')
  await page
    .frames()[1]
    .waitForFunction(
      () => window.connected?.previousSessionId === '00000000-0000-4000-8000-000000000001',
    )

  await page.evaluate(() => window.recover('about:blank'))
  await opened(4, '')
  await page.evaluate(() => {
    window.host.sessions.clear()
    window.remount()
  })
  await opened(5, '')

  // A deliberate URL prop update also changes recovery without remounting the component.
  await page.evaluate(() => window.setInitialUrl('http://localhost:3000/selected'))
  await page.waitForFunction(
    () => document.querySelector('[data-url]').dataset.url === 'http://localhost:3000/selected',
  )
  await page.evaluate(() => {
    window.host.sessions.clear()
    window.bridge({ type: 'reconnect' })
  })
  await opened(6, 'http://localhost:3000/selected')
  assert.deepEqual(errors, [])
  console.log(
    'Production RemoteBrowser: latest-page recovery, remount, blank pages and URL prop updates passed.',
  )
} finally {
  await browser.close()
}
