import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const importer = root + 'apps/mobile/src/workspace/'
const controls = `
export const Text=({children})=><span>{children}</span>,View=({children})=><div>{children}</div>,Sheet=View,ScrollView=View
export const Animated={Value:class{constructor(value=0){this._value=value}interpolate(){return 0}},View,spring:()=>({start:callback=>callback?.()}),timing:()=>({start:callback=>callback?.()})}
export const PanResponder={create:()=>({panHandlers:{}})}
export const Pressable=({children,onPress,accessibilityLabel})=><button aria-label={accessibilityLabel} onClick={onPress}>{children}</button>
export const FlatList=({data,keyExtractor,renderItem,ListEmptyComponent,ListFooterComponent})=><><ul>{data.length?data.map(item=><li key={keyExtractor(item)}>{renderItem({item})}</li>):ListEmptyComponent}</ul><footer>{ListFooterComponent}</footer></>
export const Action=({label,onPress})=><button onClick={onPress}>{label}</button>,Icon=()=>null
export const Chip=({label,count,selected,onPress})=><button role="tab" aria-selected={selected} onClick={onPress}>{label}{count!==undefined&&<span data-count>{count}</span>}</button>
export const EmptyState=({title,description})=><section data-empty><h2>{title}</h2><p>{description}</p></section>,formatShortDate=String,useTheme=()=>({colors:{},styles:{}})
export const Keyboard={dismiss(){}}
`
const build = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
 import {createRoot} from 'react-dom/client'
 import {preferencesReady} from './apps/mobile/src/runtime/preferences/app-preferences'
 import {MobileActivityInboxSheet} from './apps/mobile/src/workspace/activity-inbox-sheet'
 const root=createRoot(document.querySelector('main'))
 window.render=()=>root.render(<MobileActivityInboxSheet onClose={()=>window.closedSheet=true}/>)
 preferencesReady.then(window.render)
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
    nodePaths: [root + 'apps/mobile/node_modules'],
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    {
      path: '@dovo/studio-core/interface-language',
      contents: 'export const useInterfaceText=()=> (s,v)=>s.replace("{value0}",v?.value0)',
    },
    { path: 'react-native', contents: controls },
    {
      path: 'expo-router',
      contents: 'export const router={navigate:route=>window.destination=route}',
    },
    {
      path: '@react-native-async-storage/async-storage',
      contents:
        'export default {getItem:async()=>window.saved,setItem:async(_,value)=>window.saved=value}',
    },
    {
      path: '../runtime/connection/provider',
      importer,
      contents: 'export const useRuntime=()=>({overviews:window.overviews})',
    },
    {
      path: '../shell/navigation',
      importer,
      contents: 'export const useNavigation=()=>({navigate:(...args)=>window.target=args})',
    },
    ...[
      'layout/sheet',
      'content/empty-state',
      'content/format-date',
      'content/text',
      'controls/action',
      'controls/chip',
      'controls/icon',
      'theme',
    ].map((key) => ({ path: '../ui/' + key, importer, contents: controls })),
  ],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err.stack)
  })
  const render = async () => {
    await page.setContent('<main></main>')
    await page.addScriptTag({ content: build.outputFiles[0].text })
  }
  const createdAt = '2026-12-01T10:00:00.000Z'
  await page.evaluate((createdAt) => {
    window.overviews = [
      {
        profile: { id: 'mac', name: 'Mac', connection: { address: 'http://mac.local' } },
        connected: true,
        snapshot: {
          workspace: {
            tasks: [
              { id: 'parent', title: 'Parent', status: 'running', createdAt },
              {
                id: 'thread',
                title: 'Child',
                status: 'running',
                delegation: { parentTaskId: 'parent' },
                createdAt,
              },
            ],
            automations: [],
          },
          approvals: [
            { id: 'approval', taskId: 'thread', title: 'Review npm test', detail: '', createdAt },
          ],
          questions: [
            {
              id: 'hidden',
              routing: 'parent',
              taskId: 'thread',
              prompt: { title: 'Parent only', questions: [{ question: 'Parent only' }] },
              createdAt,
            },
          ],
          runs: [
            {
              id: 'run-a',
              automationId: 'daily',
              createdAt,
              status: 'failed',
              error: 'Build stopped',
            },
          ],
        },
      },
    ]
  }, createdAt)
  await render()
  const button = (name) => page.getByRole('button', { name })
  const tabCount = (name) => page.getByRole('tab', { name }).locator('[data-count]')
  const restore = page.locator('footer').getByRole('button', { name: 'Restore dismissed items' })
  await button('Mark read').waitFor()
  assert.equal(await page.getByText('Parent only').count(), 0)
  assert.equal(await tabCount('All').textContent(), '2')
  assert.equal(await tabCount('Needs you').textContent(), '2')
  assert.equal(await tabCount('Finished').count(), 0, 'An empty filter shows no count')
  assert.equal(await button('Restore dismissed items').count(), 0)
  await button('Dismiss').first().click()
  await page.waitForFunction(
    () => window.saved && JSON.parse(window.saved).inboxDismissedKeys.length === 1,
  )
  await render()
  await button('Mark read').waitFor()
  assert.equal(await button(/Review npm test/).count(), 0)
  await button(/Build stopped/).click()
  assert.deepEqual(await page.evaluate(() => window.destination.params), {
    runtimeId: 'mac',
    automationId: 'daily',
    runId: 'run-a',
  })
  assert.equal(await tabCount('All').textContent(), '1')
  assert.equal(await button('Restore dismissed items').count(), 1)
  await restore.click()
  await button(/Review npm test/).click()
  assert.deepEqual(await page.evaluate(() => window.target), ['tasks', 'parent', 'mac'])
  await page.waitForFunction(() => JSON.parse(window.saved).inboxReadKeys.length === 2)
  await render()
  await button(/Review npm test/).waitFor()
  assert.equal(await button('Mark read').count(), 0)
  await page.evaluate(() => {
    window.overviews[0].snapshot.approvals[0].createdAt = '2026-12-01T10:01:00.000Z'
    window.overviews = [...window.overviews]
    window.render()
  })
  await button('Mark read').waitFor()

  await page.evaluate((createdAt) => {
    const [mac] = window.overviews
    const idle = { status: 'idle', createdAt }
    window.overviews = [
      {
        ...mac,
        snapshot: {
          ...mac.snapshot,
          workspace: {
            ...mac.snapshot.workspace,
            tasks: [
              ...mac.snapshot.workspace.tasks,
              { ...idle, id: 'planned', title: 'Planned work', planAwaitingApproval: true },
              { ...idle, id: 'paused', title: 'Paused work', waitingForFeedback: true },
            ],
          },
        },
      },
    ]
    window.render()
  }, createdAt)
  const kindOf = (title) => button(title).locator('span').last().textContent()
  await button(/Planned work/).waitFor()
  assert.equal(await kindOf(/Review npm test/), 'Approval · Mac')
  assert.equal(await kindOf(/Planned work/), 'Plan ready · Mac')
  assert.equal(await kindOf(/Paused work/), 'Waiting · Mac')

  for (let rows = await button('Dismiss').count(); rows > 0; rows--)
    await button('Dismiss').first().click()
  const empty = page.locator('[data-empty]')
  await empty.waitFor()
  assert.equal(await empty.locator('h2').textContent(), 'All caught up')
  assert.equal(
    await empty.locator('p').textContent(),
    'Approvals, Bot decisions, and finished threads appear here.',
  )
  await restore.click()
  await button(/Planned work/).waitFor()
  assert.equal(await empty.count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Mobile inbox counted filters, restored read and dismissed items from the list footer, opened the exact run, treated a revised approval as unread and named plan and waiting rows like Work Home.',
  )
} finally {
  await browser.close()
}
