import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root + 'apps/desktop',
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';
import {InputPreviewWindow} from './src/input-preview';
const initial={key:'request-1',runtimeId:'local',runtimeName:'This computer',taskTitle:'Review a command',connected:true,waiting:1,request:{kind:'approval',value:{id:'approval-1',taskId:'task',title:'Run project checks?',detail:JSON.stringify({command:'pnpm test',cwd:'/workspace/project',reason:'Verify the change',threadId:'internal-thread-id'})}}};
window.answers=[];window.opens=[];window.dismissals=[];
const bridge={current:()=>new Promise(resolve=>window.finishInitial=()=>resolve(initial)),subscribe:listener=>{window.updatePreview=listener;return ()=>{}},answer:async value=>{window.answers.push(value);if(window.failAnswer)throw Error('Could not reach computer');if(window.holdAnswer)await new Promise(resolve=>window.finishAnswer=resolve)},dismiss:async key=>{window.dismissals.push(key)},openThread:async key=>{window.opens.push(key)}};
window.initialPreview=initial;
createRoot(document.getElementById('app')).render(<InputPreviewWindow bridge={bridge}/>);
`,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    conditions: ['development'],
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [{ path: '@dovo/studio-shell', contents: 'export const useAppearance=()=>{};' }],
)

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 480, height: 560 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent(
    '<html class="dark"><body style="margin:0"><div id="app"></div></body></html>',
  )
  for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
    file.endsWith('.css'),
  ))
    await page.addStyleTag({
      content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
    })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(() => typeof window.finishInitial === 'function')
  await page.evaluate(() => {
    const { request, ...initial } = window.initialPreview
    window.updatePreview({
      ...initial,
      key: 'new-request',
      request: { ...request, value: { ...request.value, title: 'Current request' } },
    })
    window.finishInitial()
  })
  await page.getByRole('heading', { name: 'Current request' }).waitFor()
  await page.evaluate(() => window.updatePreview(window.initialPreview))
  await page.getByRole('heading', { name: 'Run project checks?' }).waitFor()
  await page.locator('dt').getByText('Working folder', { exact: true }).waitFor()
  assert.equal(
    await page.locator('dd').getByText('/workspace/project', { exact: true }).isVisible(),
    true,
  )
  assert.equal(await page.locator('dd').getByText('pnpm test', { exact: true }).isVisible(), true)
  assert.equal(
    await page.locator('dd').getByText('Verify the change', { exact: true }).isVisible(),
    true,
  )
  const raw = page.locator('[data-approval-json]')
  const fullJson = page.getByRole('button', { name: 'Full JSON', exact: true })
  assert.equal(await raw.isVisible(), false, 'Raw JSON is collapsed by default')
  await fullJson.click()
  assert.equal(
    await raw.textContent(),
    await page.evaluate(() => window.initialPreview.request.value.detail),
  )
  assert.equal(await page.getByRole('region', { name: 'Command', exact: true }).count(), 0)
  await fullJson.click()
  await page.evaluate(() => window.updatePreview({ ...window.initialPreview, connected: false }))
  await page.getByRole('status').getByText('Offline · Reconnecting…').waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'Allow once', exact: true }).isDisabled(),
    true,
  )
  assert.equal(await page.getByRole('button', { name: 'Deny', exact: true }).isDisabled(), true)
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('y')
  await page.keyboard.press('Enter')
  assert.equal(
    await page.evaluate(() => window.answers.length),
    0,
    'Offline shortcuts cannot answer',
  )
  await page.evaluate(() => {
    window.failAnswer = true
    window.updatePreview(window.initialPreview)
  })
  await page.getByRole('button', { name: 'Allow once', exact: true }).click()
  await page.getByRole('alert').getByText('Could not reach computer', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.failAnswer = false
    window.holdAnswer = true
  })
  await page.getByRole('button', { name: 'Deny', exact: true }).click()
  await page.waitForFunction(() => typeof window.finishAnswer === 'function')
  await page.getByRole('status').getByText('Sending answer…').waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'Allow once', exact: true }).isDisabled(),
    true,
  )
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('n')
  await page.keyboard.press('Enter')
  assert.equal(
    await page.evaluate(() => window.answers.length),
    2,
    'Busy shortcuts cannot double-answer',
  )
  await page.evaluate(() => window.finishAnswer())
  await page.waitForFunction(() => !document.querySelector('button[disabled]'))
  assert.deepEqual(await page.evaluate(() => window.answers), [
    { key: 'request-1', answer: true, decision: 'approve' },
    { key: 'request-1', answer: false, decision: 'deny' },
  ])
  await page.evaluate(() =>
    window.updatePreview({
      ...window.initialPreview,
      key: 'request-2',
      request: {
        kind: 'approval',
        value: {
          ...window.initialPreview.request.value,
          id: 'approval-2',
          detail: 'Please review <img src=x onerror=alert(1)> before continuing.',
        },
      },
    }),
  )
  await page
    .getByText('Please review <img src=x onerror=alert(1)> before continuing.', { exact: true })
    .waitFor()
  assert.equal(await page.locator('main img').count(), 0, 'Permission content renders as text')
  assert.equal(await fullJson.count(), 0, 'Plain text remains readable without a JSON disclosure')
  await page.evaluate(() =>
    window.updatePreview({
      ...window.initialPreview,
      key: 'request-3',
      request: {
        kind: 'approval',
        value: {
          ...window.initialPreview.request.value,
          scopes: { once: true, session: true, always: true },
          detail: JSON.stringify({
            reason: 'Review this long command',
            command: 'x'.repeat(3000),
            input: { file_path: '/workspace/file.ts', description: 'Update a file' },
          }),
        },
      },
    }),
  )
  await page.getByText('Tool input', { exact: true }).waitFor()
  const minimumHeight = 300
  await page.setViewportSize({ width: 360, height: minimumHeight })
  for (const readingJson of [false, true]) {
    if (readingJson) await fullJson.click()
    for (const label of [
      'Full JSON',
      'Allow once',
      'Deny',
      'Allow for session',
      'Always allow',
      'Open thread',
    ]) {
      const button = page.getByRole('button', { name: label, exact: true })
      const box = await button.boundingBox()
      assert.ok(
        box && box.y >= 0 && box.y + box.height <= minimumHeight,
        `${label} fits without scrolling`,
      )
    }
  }
  await fullJson.click()
  const details = page.getByRole('region', { name: 'Request details', exact: true })
  const command = page.getByRole('region', { name: 'Command', exact: true })
  assert.ok(
    await details.evaluate((element) => element.scrollHeight > element.clientHeight),
    'Long commands scroll inside the preview',
  )
  await command.focus()
  const answersBeforeReading = await page.evaluate(() => window.answers.length)
  for (const key of ['y', 'n', 'Enter']) await page.keyboard.press(key)
  assert.equal(
    await page.evaluate(() => window.answers.length),
    answersBeforeReading,
    'Reading the command cannot answer the request',
  )
  await page.evaluate(() => {
    window.dovoCopyText = async (text) => {
      window.copied = text
    }
  })
  await page.getByRole('button', { name: 'Copy Command', exact: true }).click()
  await page.getByText('Copied', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.copied), 'x'.repeat(3000))
  await page.setViewportSize({ width: 480, height: 560 })
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
    'Details fit the popup width',
  )
  mkdirSync(root + 'work/input-preview', { recursive: true })
  await page.screenshot({ path: root + 'work/input-preview/permission.png' })
  await page.getByRole('button', { name: 'Open thread', exact: true }).click()
  await page.getByRole('button', { name: 'Dismiss for now', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => [window.opens, window.dismissals]), [
    ['request-3'],
    ['request-3'],
  ])
  await page.evaluate(() => {
    window.holdAnswer = false
    window.answers = []
  })
  for (const [key, allow] of [
    ['y', true],
    ['Shift+Y', true],
    ['n', false],
    ['Shift+N', false],
    ['Enter', true],
  ]) {
    await page.evaluate(() => document.activeElement?.blur())
    const count = await page.evaluate(() => window.answers.length)
    await page.keyboard.press(key)
    assert.equal(
      await page.evaluate(() => window.answers.length),
      count,
      'Unfocused approval ignores shortcuts',
    )
    await page.locator('[data-approval-id]').focus()
    await page.keyboard.press(key)
    await page.waitForFunction((count) => window.answers.length === count + 1, count)
    assert.equal(await page.evaluate(() => window.answers.at(-1).answer), allow)
    await page.waitForFunction(() => !document.querySelector('button[disabled]'))
  }
  await page.getByRole('button', { name: 'Deny', exact: true }).focus()
  await page.keyboard.press('y')
  await page.keyboard.press('n')
  assert.equal(
    await page.evaluate(() => window.answers.length),
    5,
    'Focused buttons use their own activation keys',
  )
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.answers.length === 6)
  assert.equal(
    await page.evaluate(() => window.answers.at(-1).answer),
    false,
    'Enter preserves the focused Deny action',
  )
  await page.evaluate(() => {
    document.activeElement?.blur()
    document.body.insertAdjacentHTML(
      'beforeend',
      '<input aria-label="Typing test"><div role="dialog">Another dialog</div>',
    )
  })
  await page.keyboard.press('y')
  assert.equal(
    await page.evaluate(() => window.answers.length),
    6,
    'An unrelated dialog owns the keyboard',
  )
  await page.evaluate(() => document.querySelector('[role="dialog"]').remove())
  await page.getByLabel('Typing test').focus()
  await page.keyboard.press('y')
  await page.keyboard.press('n')
  await page.keyboard.press('Enter')
  assert.equal(
    await page.evaluate(() => window.answers.length),
    6,
    'Typing never answers an approval',
  )
  await page.evaluate(() => {
    document.querySelector('input').remove()
    document.activeElement?.blur()
    for (const options of [
      { repeat: true },
      { isComposing: true },
      { ctrlKey: true },
      { altKey: true },
    ]) {
      document.querySelector('[data-approval-id]').focus()
      document
        .querySelector('[data-approval-id]')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'y', bubbles: true, ...options }))
    }
  })
  assert.equal(
    await page.evaluate(() => window.answers.length),
    6,
    'Composition, held keys and modifiers are ignored',
  )
  // The popup offers the request's own scopes. Each button sends its exact decision.
  await page.evaluate(() =>
    window.updatePreview({
      ...window.initialPreview,
      key: 'request-4',
      request: {
        kind: 'approval',
        value: {
          ...window.initialPreview.request.value,
          id: 'approval-4',
          scopes: { session: true, always: false },
        },
      },
    }),
  )
  await page.getByRole('button', { name: 'Allow for session', exact: true }).click()
  await page.waitForFunction(() => window.answers.length === 7)
  assert.deepEqual(await page.evaluate(() => window.answers.at(-1)), {
    key: 'request-4',
    answer: true,
    decision: 'session',
  })
  assert.equal(await page.getByRole('button', { name: /Always allow/ }).count(), 0)
  await page.waitForFunction(() => !document.querySelector('button[disabled]'))
  // Without a single-use scope, the popup offers no Allow once and Y or Enter sends nothing.
  await page.evaluate(() =>
    window.updatePreview({
      ...window.initialPreview,
      key: 'request-5',
      request: {
        kind: 'approval',
        value: {
          ...window.initialPreview.request.value,
          id: 'approval-5',
          scopes: { once: false, session: true, always: false },
        },
      },
    }),
  )
  await page.locator('[data-approval-id="approval-5"]').waitFor()
  assert.equal(await page.getByRole('button', { name: /^Allow once/ }).count(), 0)
  assert.equal(await page.getByText('Y / Enter', { exact: true }).count(), 0)
  assert.equal(
    await page.locator('[data-approval-id="approval-5"]').getAttribute('aria-keyshortcuts'),
    'N',
  )
  await page.locator('[data-approval-id="approval-5"]').focus()
  await page.keyboard.press('y')
  await page.keyboard.press('Enter')
  assert.equal(
    await page.evaluate(() => window.answers.length),
    7,
    'Y and Enter send nothing without Allow once',
  )
  await page.evaluate(() =>
    window.updatePreview({
      ...window.initialPreview,
      key: 'question-1',
      request: {
        kind: 'question',
        value: {
          id: 'question-1',
          taskId: 'task',
          prompt: {
            title: 'Choose the next step',
            blocking: true,
            questions: [
              {
                id: 'next',
                header: 'Next step',
                question: 'Continue?',
                required: true,
                multiple: false,
                custom: false,
                options: [{ value: 'continue', label: 'Continue' }],
              },
            ],
          },
        },
      },
    }),
  )
  await page.getByRole('form', { name: 'Agent questions' }).waitFor()
  await page.locator('main').evaluate((element) => element.setAttribute('role', 'dialog'))
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('1')
  await page.keyboard.press('Enter')
  assert.equal(
    await page.evaluate(() => window.answers.length),
    7,
    'Unfocused question ignores shortcuts',
  )
  assert.equal(await page.getByRole('alert').count(), 0)
  await page.getByRole('region', { name: 'Questions', exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('alert').waitFor()
  assert.equal(
    await page.evaluate(() => window.answers.length),
    7,
    'Enter in a question dialog still validates required answers',
  )
  await page.keyboard.press('1')
  await page.getByRole('button', { name: /Continue/, pressed: true }).waitFor()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.answers.length === 8)
  assert.deepEqual(await page.evaluate(() => window.answers.at(-1)), {
    key: 'question-1',
    answer: { next: ['continue'] },
  })
  assert.deepEqual(errors, [])
  console.log(
    'Permission popup: formatted fields, Full JSON, plain text, escaping, narrow layout, offline/busy gating, keyboard approvals, exact approval scopes, question submission and answer routing passed.',
  )
} finally {
  await browser.close()
}
