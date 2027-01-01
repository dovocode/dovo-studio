import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'
import { startRuntime } from '../packages/runtime/dist/index.js'
import { defaultTaskHarness, SCRATCH_PROJECT_ID } from '../packages/protocol/dist/index.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const controls = `
export const Disclosure=({title,children})=><details><summary>{title}</summary>{children}</details>
export const SettingsGroup=({title,description,children})=><section>{title&&<h3>{title}</h3>}{description&&<p>{description}</p>}{children}</section>
export const SettingRow=({label,description,children})=><div><div>{label}</div>{description&&<div>{description}</div>}{children}</div>
export const View=({children})=><div>{children}</div>, ScrollView=View, Text=View
export const Button=({children,onClick,disabled,'aria-label':name})=><button aria-label={name} onClick={onClick} disabled={disabled}>{children}</button>
export const Action=({label,onPress,disabled})=><Button onClick={onPress} disabled={disabled}>{label}</Button>
export const Input=({value,onChange,placeholder,disabled})=><input {...{value,onChange,placeholder,disabled}}/>
export const TextInput=({value,onChangeText,placeholder,editable})=><Input value={value} onChange={e=>onChangeText(e.target.value)} placeholder={placeholder} disabled={editable===false}/>
export const useTheme=()=>({styles:{},colors:{}})
export const Pressable=({children,onPress})=><button onClick={onPress}>{children}</button>
`
const mobileRoot = root + 'apps/mobile/src/'
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
 import {createRoot} from 'react-dom/client'
 import {decode} from '@dovo/protocol'
 import {RuntimeDiagnosticsPanel} from './packages/extension-runtime/src/runtime-diagnostics'
 import {BotSecurityTransparencyPanel} from './packages/extension-tasks/src/bots/bot-rooms-and-trust'
 import {CredentialEditor} from './packages/studio-ui/src/resources/credential-editor'
 import {MobileExternalSecretPicker} from './apps/mobile/src/resources/external-secret-picker'
 import {MobileBotRoomsPanel} from './apps/mobile/src/bots/bot-rooms-and-trust'
 const request=async(path,input,schema)=>decode(schema,await window.post(path,input))
 window.runtime={request,call:request,connected:true,runtimes:[],snapshot:{localConnectorsSupported:true,connectorReviewSupported:true,connectorDeliveryReportSupported:true,telegramConnectorSupported:true,workspace:{tasks:[]}}}
 const root=createRoot(document.getElementById('app'))
 window.updateRequests=rows=>{
  window.runtime.snapshot.botAccessRequests=rows
  root.render(window.mobile?<MobileBotRoomsPanel botId={window.botId}/>:<BotSecurityTransparencyPanel botId={window.botId} accessRequests={rows}/>)
 }
 window.updateRequests([])
 window.checkReference=()=>{
 window.runtime.snapshot.externalSecretsSupported=true
 root.render(window.mobile?<MobileExternalSecretPicker onSelect={()=>{}}/>:<CredentialEditor fields={[]} onChange={()=>{}} disabled={false}/>)
 }
 window.diagnostics=(supported)=>{
   window.runtime.snapshot.runtimeTimingsSupported=supported
   root.render(<RuntimeDiagnosticsPanel/>)
 }
 `,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      'react-dom': root + 'packages/studio-ui/node_modules/react-dom',
      '@dovo/protocol': root + 'packages/protocol/src/index.ts',
      '@dovo/studio-core/local-connectors':
        root + 'packages/studio-core/src/use-local-connectors.ts',
    },
    nodePaths: [root + 'packages/studio-ui/node_modules'],
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    { path: '@dovo/studio-ui', contents: controls },
    {
      path: '@dovo/studio-core',
      contents:
        'export const useWorkspace=()=>window.runtime;export const useWorkspaceSelector=(select)=>select(window.runtime);export const sameWorkspaceFields=(a,b)=>Object.keys(b).every(key=>Object.is(a[key],b[key]));',
    },
    {
      path: '@dovo/studio-core/interface-language',
      contents: 'export const useInterfaceText=()=>text=>text',
    },
    { path: 'react-native', contents: controls },
    ...['../ui/content/text', '../ui/controls/action', '../ui/theme'].map((path) => ({
      path,
      importer: mobileRoot,
      contents: controls,
    })),
    {
      path: '../runtime/connection/provider',
      importer: mobileRoot,
      contents: 'export const useRuntime=()=>window.runtime',
    },
  ],
)
const ownerToken = randomUUID()
const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
runtime.services.externalSecrets.testReference = async (ref) => {
  assert.deepEqual(ref, { provider: '1password', reference: 'op://Fixture/Read/field' })
  return {
    ok: true,
    provider: ref.provider,
    length: 24,
    hint: 'fixture-hint',
    resolvedAt: new Date().toISOString(),
  }
}
const upstream = createServer((req, res) => {
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify([{ id: 1, title: 'New issue', user: { login: 'octocat' } }]))
})
const post = async (path, input) => {
  const response = await fetch('http://127.0.0.1:' + runtime.port + path, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ownerToken, 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  assert.equal(response.status, 200, path)
  return response.json()
}
let browser
try {
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  browser = await chromium.launch()
  for (const mobile of [false, true]) {
    const { id: botId } = await post('/api/bots/create', {
      requestId: randomUUID(),
      role: 'Release manager',
      responsibilities: 'Watch releases.',
      createTask: {
        id: randomUUID(),
        repositoryId: SCRATCH_PROJECT_ID,
        title: 'Connector fixture',
        agentId: '',
        harness: defaultTaskHarness('codex'),
        execution: 'main',
        status: 'draft',
        createdAt: new Date().toISOString(),
        messages: [],
        files: [],
        draft: '',
        example: false,
      },
    })
    const page = await browser.newPage({ viewport: { width: mobile ? 390 : 1100, height: 840 } })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    await page.setContent('<div id="app"></div>')
    await page.exposeFunction('post', post)
    await page.evaluate((values) => Object.assign(window, values), { mobile, botId })
    await page.addScriptTag({ content: built.outputFiles[0].text })
    const button = (name) => page.getByRole('button', { name, exact: true })
    await button('Use a secret reference').click()
    await button('1Password').click()
    await page.getByPlaceholder('op://Vault/Item/field').fill('op://Fixture/Read/field')
    if (mobile) await button('Save').click()
    await button('Remove secret reference').click()
    await page.getByPlaceholder('Connector label…').fill('Releases')
    await page
      .getByPlaceholder(
        mobile ? 'API endpoint URL' : 'https://api.github.com/repos/owner/repo/issues',
      )
      .fill('http://127.0.0.1:' + upstream.address().port + '/issues')
    await button('Add connector').click()
    await button('Poll now').click()
    await page.getByText(/Queued for review 0 .*Access requested 1 .*Started 0/).waitFor()
    await button('Pause').click()
    await button('Resume').waitFor()
    assert.equal(await button('Poll now').isDisabled(), true)
    await button('Resume').click()
    await button('Poll now').click()
    await page.getByText(/Queued for review 0 .*Access requested 0 .*Started 0/).waitFor()
    assert.equal(
      runtime.services.externalTrust.listAccessRequests().filter((row) => row.botId === botId)
        .length,
      1,
    )
    const requests = runtime.services.externalTrust.listAccessRequests(botId)
    await page.evaluate((rows) => window.updateRequests(rows), requests)
    await button('Review this message only').waitFor()
    await button('Allow future messages for review').click()
    await button('Revoke access').waitFor()
    assert.equal(runtime.services.botItems.list(botId).length, 1)
    assert.equal(
      runtime.services.localConnectors.listIngestedEvents(
        runtime.services.localConnectors.list(botId)[0].id,
      )[0].status,
      'review-queued',
    )
    await button('Revoke access').click()
    await button('Revoke access').waitFor({ state: 'detached' })
    assert.deepEqual(runtime.services.externalTrust.getPolicy(botId).allowedSenders, [])
    assert.equal(
      runtime.services.store.get().tasks.some((t) => t.botJob?.botId === botId),
      false,
    )
    const remove = button(mobile ? 'Remove' : 'Remove Releases')
    await remove.click()
    await page.getByText(/deletes its local event history/).waitFor()
    await button('Cancel').click()
    assert.equal(runtime.services.localConnectors.list(botId).length, 1)
    await remove.click()
    await button('Remove connector').click()
    await button('Poll now').waitFor({ state: 'detached' })
    assert.deepEqual(runtime.services.localConnectors.list(botId), [])
    if (!mobile) {
      await runtime.services.pushNotifications.flush()
      await page.evaluate(() => window.diagnostics(true))
      await page.getByText('Runtime memory', { exact: true }).click()
      await page.getByText(/Notification preparation before delivery.*p95.*p99/).waitFor()
      await page.evaluate(() => window.diagnostics(false))
      await page
        .getByText(/Notification preparation before delivery/)
        .waitFor({ state: 'detached' })
    }
    await page.evaluate(() => window.checkReference())
    if (!mobile) await button('Use reference').click()
    await button('1Password').click()
    const reference = page.getByPlaceholder('op://Vault/Item/field')
    await reference.fill('op://Fixture/Read/field')
    await button('Test resolution').click()
    await page.getByText(/fixture-hint/).waitFor()
    await reference.fill('op://Fixture/Changed/field')
    await page.getByText(/fixture-hint/).waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(
    'Both connector panels passed add, poll, pause, resume, deduplication and removal against a paired runtime with a local upstream and fixture controls.',
  )
} finally {
  await browser?.close()
  upstream.close()
  await runtime.close()
}
