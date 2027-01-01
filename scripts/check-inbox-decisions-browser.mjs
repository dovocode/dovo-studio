import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'
import { startRuntime } from '../packages/runtime/dist/index.js'
import { decode, questionPromptSchema } from '../packages/protocol/dist/index.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
 import {createRoot} from 'react-dom/client'
 import {decode} from '@dovo/protocol'
 import ActivityInbox from './packages/extension-tasks/src/unified/activity-inbox-view'
 const root=createRoot(document.querySelector('main'))
 window.render=(snapshot,connected=true)=>{
 window.store={snapshot,connected,workspace:snapshot.workspace,activeRuntimeId:'fixture',runtimes:[],runtimeRegistry:{profiles:[]},
 request:async(path,input,schema,method)=>decode(schema,await window.send(path,input,method)),
 refreshRuntimes:async()=>window.render(await window.read())}
 root.render(window.inboxClosed?null:<ActivityInbox entityId={window.link} navigationKey={window.linkKey}/>)
 }
 window.render(awaitSnapshot)
 `,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      'react-dom': root + 'packages/studio-ui/node_modules/react-dom',
      '@dovo/protocol': root + 'packages/protocol/src/index.ts',
    },
    nodePaths: [root + 'packages/studio-ui/node_modules'],
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    {
      path: '@dovo/studio-core',
      contents: `export * from './packages/studio-core/src/needs-you';export const useAppPreferences=()=>({});export const updateAppPreferences=()=>{};export const useWorkspace=()=>window.store;export const useToast=()=>({notify(){}});export const formatDateTime=String;export const useStudioHost=()=>({});`,
    },
    {
      path: '@dovo/studio-core/interface-language',
      contents: 'export const useInterfaceText=()=> (s,v)=>s.replace(/{(\\w+)}/g,(_,k)=>v[k])',
    },
    {
      path: '@dovo/studio-ui',
      contents: `export * from './packages/web-ui/src/dialog';export * from './packages/web-ui/src/button';export * from './packages/web-ui/src/badge';export const Input=props=><input {...props}/>,PageHeader=({children})=><header>{children}</header>,Checkbox=()=>null,ChoicePicker=()=>null,cn=(...x)=>x.filter(Boolean).join(' ')`,
    },
    { path: '@dovo/studio-ui/search-field', contents: 'export const SearchField=()=>null' },
    {
      path: '@dovo/studio-ui/toggle-button',
      contents:
        'export const ToggleButton=({children,pressed,onPressedChange})=><button aria-pressed={pressed} onClick={onPressedChange}>{children}</button>',
    },
  ],
)
const token = randomUUID()
const runtime = await startRuntime({ databasePath: ':memory:', port: 0, ownerToken: randomUUID() })
const { devices, store, approvals, questions } = runtime.services
const controller = new AbortController()
let browser
try {
  devices.add('Fixture', token)
  browser = await chromium.launch()
  {
    const tasks = ['A', 'B', 'C', 'D'].map((name) => ({
      id: name,
      title: 'Thread ' + name,
      agentId: '',
      repositoryId: '',
      status: name === 'D' ? 'failed' : 'draft',
      createdAt: '2026-10-10T00:00:00Z',
      messages: [],
      files: [],
      draft: '',
      example: false,
    }))
    store.update((w) => ({ ...w, tasks }))
    const pending = tasks
      .slice(0, 3)
      .map((task, i) =>
        approvals.request(
          task.id,
          'Run command',
          i === 2 ? 'test cart.ts' : 'test Cart.ts',
          controller.signal,
          undefined,
          i === 2 ? { once: false, always: false, session: true } : undefined,
        ),
      )
    const reply = questions.request(
      tasks[0].id,
      decode(questionPromptSchema, {
        title: 'Branch',
        questions: [{ id: 'branch', header: 'Branch', question: 'Which branch?', custom: true }],
      }),
      controller.signal,
    )
    runtime.services.moonshots.proposeTreaty({
      threadAId: tasks[0].id,
      threadBId: tasks[1].id,
      filePath: 'cart.ts',
      threadAOwnedPaths: ['cart.ts'],
      threadBOwnedPaths: ['cart.test.ts'],
      summary: 'Split cart changes',
    })
    const snapshot = () => ({
      treatiesSupported: true,
      runtimeHost: 'Fixture',
      workspace: { tasks: store.get().tasks, agents: [], repositories: [], automations: [] },
      approvals: approvals.list(),
      questions: questions.list(),
      taskListUndoSupported: true,
    })
    const sent = []
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (err) => console.error(err.message))
    await page.exposeFunction('read', snapshot)
    await page.exposeFunction('send', async (path, input, method) => {
      const response = await fetch('http://127.0.0.1:' + runtime.port + path, {
        method: method ?? 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      })
      sent.push([path, response.status])
      return response.json()
    })
    await page.route('http://inbox.lan/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<main></main>' }),
    )
    await page.goto('http://inbox.lan')
    await page.evaluate((values) => Object.assign(window, values), {
      awaitSnapshot: { ...snapshot(), treatiesSupported: undefined },
    })
    await page.addScriptTag({ content: built.outputFiles[0].text })
    const button = (name) => page.getByRole('button', { name, exact: true })
    await button('Allow once').first().waitFor()
    assert.equal(await button('Allow once').count(), 2)
    assert.equal(await button('Open thread for permissions').count(), 1)
    // Agreements need a computer that supports them.
    assert.equal(await button('Sign').count(), 0)
    assert.deepEqual(sent, [])
    await page.evaluate(async () => window.render(await window.read()))
    await button('Sign').click()
    await page.getByText('signed', { exact: true }).waitFor()
    assert.equal(runtime.services.moonshots.listTreaties()[0].status, 'signed')
    assert.deepEqual(sent.splice(0), [
      ['/api/tasks/treaties', 200],
      ['/api/tasks/treaties/decide', 200],
    ])

    const filters = page.locator('[aria-label="Inbox filters"]')
    await filters.getByRole('button', { name: 'Failures' }).click()
    await button('Mark read (1)').click()
    await filters.getByRole('button', { name: 'All' }).click()
    await button('Mark read (4)').waitFor()

    // Closing the page keeps an unsent reply, and the Needs you link opens its filter again.
    await page.getByRole('textbox').fill('main')
    const reopen = (values) =>
      page.evaluate(async (values) => {
        Object.assign(window, values)
        window.render(await window.read())
      }, values)
    await reopen({ inboxClosed: true })
    await page.getByRole('textbox').waitFor({ state: 'detached' })
    await reopen({ inboxClosed: false, link: 'needs-you', linkKey: 1 })
    assert.equal(await page.getByRole('textbox').inputValue(), 'main')
    const needsYou = (pressed) => filters.getByRole('button', { name: /^Needs you/, pressed })
    await needsYou(true).waitFor()
    await filters.getByRole('button', { name: 'All' }).click()
    await needsYou(false).waitFor()
    await reopen({ linkKey: 2 })
    await needsYou(true).waitFor()
    sent.length = 0

    await page.locator('button:enabled').filter({ hasText: 'Allow once' }).first().click()
    await page.waitForFunction(() => window.store.snapshot.approvals.length === 2)
    for (const remaining of [1, 0]) {
      await page.waitForFunction((n) => {
        const buttons = [...document.querySelectorAll('button')].filter(
          (b) => b.textContent.trim() === 'Deny',
        )
        return buttons.length === n && buttons.every((b) => !b.disabled)
      }, remaining + 1)
      await button('Deny').first().press('Enter')
      await page.waitForFunction((n) => window.store.snapshot.approvals.length === n, remaining)
    }
    assert.deepEqual((await Promise.all(pending)).sort(), ['approve', 'deny', 'deny'])
    await button('Reply').click()
    await page.waitForFunction(() => window.store.snapshot.questions.length === 0)
    await reply
    await button('Settle thread').first().click()
    await page.waitForFunction(
      () => window.store.snapshot.workspace.tasks.find((t) => t.title === 'Thread D').archived,
    )
    assert.deepEqual(
      sent.filter(([path]) => path !== '/api/tasks/treaties').map(([, status]) => status),
      [200, 200, 200, 200, 200],
    )
    await page.close()
    console.log(
      'Inbox approved one, denied two, signed an agreement, kept an unsent reply, answered and settled over paired HTTP',
    )
  }
} finally {
  controller.abort()
  await browser?.close()
  await runtime.close()
}
