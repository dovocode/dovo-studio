import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from '../../../scripts/browser/harness.mjs'

const require = createRequire(new URL('../../web-ui/package.json', import.meta.url))
const { compile } = require('@tailwindcss/node')
const { Scanner } = require('@tailwindcss/oxide')
const ui = new URL('../../studio-ui/src/', import.meta.url)
const compiler = await compile(await readFile(new URL('styles.css', ui), 'utf8'), {
  base: fileURLToPath(ui),
  onDependency() {},
})
const css = compiler.build(new Scanner({ sources: compiler.sources }).scan())

const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      loader: 'tsx',
      contents: `
import { createRoot } from 'react-dom/client'
import { OfflineOutboxDrawer } from './offline-outbox-drawer'
import { profile } from '@dovo/studio-core'
createRoot(document.body).render(
  <OfflineOutboxDrawer open connected connection={profile.connection} onOpenChange={() => {}} />
)`,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    jsx: 'automatic',
    conditions: ['development'],
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    {
      path: '@dovo/studio-core',
      contents: `
export const profile = { id: 'one', connection: { address: 'http://computer.lan', token: 'test' } }
const message = id => ({ id, label: 'Send message', preview: id, blocked: false, reviewRequired: false })
window.calls = []
window.prompts = []
window.queue = [
  message('pending'),
  { ...message('held'), reviewRequired: true },
  { id: 'settings', label: 'Save agent settings', blocked: true, reviewRequired: false },
  { ...message('blocked'), blocked: true },
]
window.uploads = 1
window.patches = [{}]
export const browserMutationStorage = { read: async () => [
  { id: 'settings', path: '/api/agents/settings/save', input: { token: 'private-test-value' } },
  { id: 'upload', path: '/api/tasks/attachment' },
  { id: 'delivered', messageReceipt: { revision: 1, runtimeInstanceId: 'one' } },
] }
export const readWorkspaceOutbox = async () => {
  if (window.failRead) throw Error('Storage unavailable')
  return { patches: window.patches }
}
export const useConfirmation = () => async options => {
  window.prompts.push(options)
  return window.allow
}
export const useWorkspace = () => ({
  runtimeRegistry: { profiles: [profile], activeId: profile.id },
  mutationStatus: () => ({ pending: window.queue.length + window.uploads, actions: window.queue, error: null }),
  retryMutations: async (target, confirm = false, id) => {
    window.calls.push(['retry', target.id, confirm, id ?? null])
    window.queue = window.queue.filter(item => id ? item.id !== id : item.reviewRequired)
    if (!id) throw Error('Review held actions')
  },
  discardMutations: async (target, id) => {
    window.calls.push(['discard', target.id, id])
    window.queue = window.queue.filter(item => item.id !== id)
  },
})`,
    },
    {
      path: '@dovo/studio-core/interface-language',
      contents: 'export const useInterfaceText = () => text => text',
    },
    {
      path: '@dovo/studio-ui',
      contents: `
export { Button } from '../../studio-ui/src/components/ui/button'
export { Badge } from '../../studio-ui/src/components/ui/badge'
export * from '../../studio-ui/src/components/ui/dialog'`,
    },
  ],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    viewport: { width: 320, height: 680 },
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(4000)
  await page.setContent('<!doctype html><body></body>')
  await page.addStyleTag({ content: css })
  const allow = (value) =>
    page.evaluate((answer) => {
      window.allow = answer
    }, value)
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Retry all').waitFor()
  const close = await button('Close').boundingBox()
  const badge = await page.getByText('Connected', { exact: true }).boundingBox()
  assert.ok(close && badge && close.y + close.height <= badge.y, 'Close clears the status badge')
  assert.ok(await page.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
  assert.equal(await button('Retry now').count(), 4)
  assert.equal(await button('Discard').count(), 4)
  assert.equal(await page.getByText('Send message', { exact: true }).count(), 3)
  await page.getByText('pending', { exact: true }).waitFor()
  await page.getByText('Save agent settings').waitFor()
  await page.getByText('1 pending workspace snapshot patch').waitFor()
  assert.doesNotMatch(
    await page.getByRole('dialog').innerHTML(),
    /Inspect payload|private-test-value|\/api\/agents\/settings/,
  )
  assert.equal(await page.locator('pre').count(), 0)
  assert.ok(
    await page.getByRole('dialog').evaluate((el) =>
      [...el.querySelectorAll('button')].every((button) => {
        const rect = button.getBoundingClientRect()
        return rect.left >= 0 && rect.right <= innerWidth
      }),
    ),
  )
  await allow(false)
  await button('Discard blocked (2)').click()
  assert.deepEqual(await page.evaluate(() => window.calls), [])
  assert.equal(await page.evaluate(() => window.prompts.at(-1).destructive), true)
  await allow(true)
  await button('Discard blocked (2)').click()
  await page.getByText(/2 queued actions/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.calls.splice(0)), [
    ['discard', 'one', 'settings'],
    ['discard', 'one', 'blocked'],
  ])
  await button('Retry all').click()
  await page.getByText('Review held actions').waitFor()
  assert.deepEqual(await page.evaluate(() => window.calls), [['retry', 'one', false, null]])
  await allow(false)
  await button('Retry now').click()
  assert.equal(await page.evaluate(() => window.calls.length), 1)
  await allow(true)
  await button('Retry now').click()
  await page.getByText(/0 queued actions/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), ['retry', 'one', true, 'held'])
  await page.getByText('1 saved upload', { exact: true }).waitFor()
  assert.equal(await button('Retry all').count(), 0)
  assert.equal(await button('Discard').count(), 0)
  assert.equal(await page.getByText(/All changes are synced/).count(), 0)
  await page.evaluate(() => {
    window.failRead = true
    window.patches = []
    window.uploads = 0
  })
  await button('Refresh').click()
  await page.getByRole('alert').waitFor()
  assert.equal(await page.getByText(/All changes are synced/).count(), 0)
  await page.evaluate(() => {
    window.failRead = false
    window.queue.push({ id: 'stuck', label: 'Save workspace edit', blocked: true })
  })
  await button('Refresh').click()
  await allow(false)
  await button('Discard').click()
  assert.equal(await page.evaluate(() => window.calls.length), 2)
  assert.equal(await page.evaluate(() => window.prompts.at(-1).destructive), true)
  await allow(true)
  await button('Discard').click()
  await page.getByText(/All changes are synced/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), ['discard', 'one', 'stuck'])
  assert.deepEqual(await page.evaluate(() => window.queue), [])
} finally {
  await browser.close()
}
