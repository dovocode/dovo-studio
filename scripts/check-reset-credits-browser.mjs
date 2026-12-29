import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { addDesktopStyles, bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {useState} from 'react';import {createRoot} from 'react-dom/client';
import {ResetCredits} from './packages/studio-shell/src/app-settings/reset-credits';
const account={id:'account',label:'Work account'};
const limit={provider:'codex',account,agentId:'agent',bucketId:'codex',windowId:'primary',window:'Session',usedPercent:100,updatedAt:'2026-12-28T10:00:00.000Z'};
window.calls=[];window.credits=2;window.known=true;
function App(){const [supported,setSupported]=useState(true);window.setSupported=setSupported;
 const profile={id:'desktop',name:'Desktop',connection:{}};
 window.store={runtimes:[{profile,connected:true,snapshot:{resetCreditPreviewSupported:supported,workspace:{planLimits:[limit],tasks:[]}}}],refreshRuntime:async()=>{},readRuntime:async(_profile,path,input)=>{window.calls.push({path,input});
  if(path.endsWith('/consume')){await new Promise(resolve=>window.finish=resolve);window.credits--;return {outcome:'reset'}}
  return {supported:true,availableCount:window.credits,credits:[{id:'credit',title:'Full reset'}],...(window.known?{preview:{eligible:['Session'],unaffected:['Reviews'],confirmation:'scope-'+window.credits}}:{})}}};
 return <ResetCredits window={limit}/>}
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
  [
    {
      path: '@dovo/studio-core',
      contents: `export const useWorkspace=()=>window.store;export {resetCreditsSchema,resetCreditResultSchema} from './packages/protocol/src/index';`,
    },
    {
      path: '@dovo/studio-core/interface-language',
      contents: `export const useInterfaceText=()=>text=>text;`,
    },
    {
      path: '@dovo/studio-ui',
      contents: `export {Button} from './packages/studio-ui/src/components/ui/button';export * from './packages/studio-ui/src/components/ui/dialog';export const ChoicePicker=({children})=><select>{children}</select>;`,
    },
  ],
)

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 700, height: 700 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<body><div id="app"></div></body>')
  await addDesktopStyles(page)
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const spent = () =>
    page.evaluate(() => window.calls.filter((call) => call.path.endsWith('/consume')))
  const use = page.getByRole('button', { name: 'Use reset', exact: true })
  const confirm = page.getByRole('button', { name: 'Confirm: use one reset credit', exact: true })

  await page.getByRole('button', { name: 'Reset credits', exact: true }).click()
  await page.getByText('Reset Session · Unaffected Reviews', { exact: true }).waitFor()
  await page.getByText(/^Work account/).waitFor()
  await page.getByText('2 resets available', { exact: true }).waitFor()
  await use.click()
  assert.deepEqual(await spent(), [])
  // Two activations of one confirmation spend one credit.
  await confirm.evaluate((button) => {
    button.click()
    button.click()
  })
  await page.waitForFunction(() => window.finish)
  assert.equal((await spent()).length, 1)
  assert.equal((await spent())[0].input.confirmation, 'scope-2')
  await page.evaluate(() => window.finish())
  await page.getByText('1 resets available', { exact: true }).waitFor()
  assert.equal((await spent()).length, 1)

  // Unknown eligibility, or a computer that cannot report it, never offers a reset.
  const refresh = page.getByRole('button', { name: 'Refresh credits', exact: true })
  await page.evaluate(() => (window.known = false))
  await refresh.click()
  const unknown = page.getByText(/affected limits could not be verified/)
  await unknown.waitFor()
  assert.equal(await use.count(), 0)
  await page.evaluate(() => (window.known = true))
  await refresh.click()
  await use.waitFor()
  await page.evaluate(() => window.setSupported(false))
  await unknown.waitFor()
  assert.equal(await use.count(), 0)
  assert.deepEqual(errors, [])
  console.log('Reset credits: scope preview, one spend per confirmation and unknown limits pass.')
} finally {
  await browser.close()
}
