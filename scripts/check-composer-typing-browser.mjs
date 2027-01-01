import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'
const built = await build({
  stdin: {
    contents: `
import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ComposerEditor } from './src/chat/composer/composer-editor.tsx';
import { createComposerDraft } from './src/chat/composer/composer-draft.ts';
const frame = window.requestAnimationFrame.bind(window);
window.heldFrames = [];
window.requestAnimationFrame = callback => window.holdFrames ? window.heldFrames.push(callback) : frame(callback);
const controller = createComposerDraft('', () => {}, console.error);
window.parentRenders = 0; window.defaults=0;window.alternatives=0;
window.latencies = [];
document.addEventListener('input', () => { const start = performance.now(); requestAnimationFrame(() => window.latencies.push(performance.now()-start)); });
function Composer() {
  const hasText = useSyncExternalStore(controller.subscribe, () => !!controller.text.trim());
  window.parentRenders++;
  const input = useRef(null);
  const [submitBusy,setSubmitBusy]=useState(false);window.setSubmitBusy=setSubmitBusy;
  const [composingNextDraft,setComposingNextDraft]=useState(false);window.setComposingNextDraft=setComposingNextDraft;
  const [paged,setPaged]=useState(false);window.setPagedHistory=setPaged;useEffect(()=>{window.pagedHistoryCommitted=paged},[paged]);
  return <form onSubmit={event=>{event.preventDefault();if(!submitBusy)window.defaults++}}><ComposerEditor onCommand={()=>{window.commands=(window.commands??0)+1}} onAlternativeSubmit={()=>window.alternatives++} controller={controller} taskId="test" historyScope={paged?"paged":"recent"} historyBefore={paged?"recent":undefined} loadHistory={paged ? async(signal,before)=>window.loadHistory(signal,before) : undefined} messages={[{role:"user",text:"First message"},{role:"assistant",text:"Reply"},{role:"user",text:"Second message"}]} input={input} resources={{skills:[],mcpServers:[]}} autoFocus={false} hidden={false} disabled={false} submitBusy={submitBusy && !composingNextDraft} submittedText={submitBusy?'Queued first':null} placeholder="Message" />
    <button type="submit" disabled={!hasText||submitBusy}>Send</button>{Array.from({length:500},(_,i)=><span key={i}>Control {i}</span>)}</form>;
}
createRoot(document.getElementById('app')).render(<Composer/>);
window.controller = controller;
`,
    resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
    loader: 'tsx',
  },
  plugins: [
    {
      name: 'editor-environment',
      setup(builder) {
        builder.onResolve({ filter: /^@dovo\/(studio-core|studio-ui)$/ }, ({ path }) => ({
          path,
          namespace: 'editor-environment',
        }))
        builder.onLoad({ filter: /.*/, namespace: 'editor-environment' }, ({ path }) => ({
          contents: path.endsWith('studio-core')
            ? `export {composerCaretRecoveryKey} from '../studio-core/src/workspace/composer-recovery';export const useConfirmation=()=>async()=>true;const workspace = {workspace:{tasks:[]},connected:false,request:()=>Promise.reject(new Error('Unexpected discovery'))}; export const useWorkspace = () => workspace; const preferences={sendWith:'enter'}; export const useAppPreferences=()=>preferences; export const readAppPreferences=()=>preferences; export const updateAppPreferences=value=>Object.assign(preferences,value); export const useWorkspaceSelector=select=>select(workspace); export const sameWorkspaceFields=(a,b)=>Object.keys(b).every(key=>Object.is(a[key],b[key])); export const useResolvedTheme=()=> 'dark'; export {studioSyntaxTheme} from '../studio-core/src/themes';`
            : `export {BotAvatar} from '../studio-ui/src/bot-avatar';export {cn} from '../studio-ui/src/lib/utils'; export {Button} from '../studio-ui/src/components/ui/button'; export {ComposerTextarea} from '../studio-ui/src/composer-surface'; export {Input} from '../studio-ui/src/components/ui/input'; export {Textarea} from '../studio-ui/src/components/ui/textarea'; export {SearchField} from '../studio-ui/src/search-field'; export * from '../studio-ui/src/components/ui/dialog'; export * from '../studio-ui/src/components/ui/select'; export const IconButton=()=>null;`,
          resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
          loader: 'js',
        }))
      },
    },
  ],
  bundle: true,
  format: 'iife',
  write: false,
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('http://typing.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await page.goto('http://typing.test/')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const input = page.getByRole('textbox', { name: 'Message thread' })
  await input.click()
  const text =
    'Smooth typing keeps the surrounding controls stable while the draft is edited. '.repeat(3)
  await input.pressSequentially(text, { delay: 1 })
  await page.waitForFunction(() => window.latencies.length > 0)
  const result = await page.evaluate(() => ({
    renders: window.parentRenders,
    text: window.controller.text,
    latencies: window.latencies.sort((a, b) => a - b),
  }))
  if (result.text !== text || result.renders !== 2 || errors.length)
    throw new Error(JSON.stringify({ result, errors }))
  const p95 = result.latencies[Math.floor(result.latencies.length * 0.95)]
  if (p95 > 100) throw new Error(`Input-to-frame p95 exceeded 100ms: ${p95}`)
  await input.fill('')
  await page.getByRole('button', { name: 'Send' }).waitFor()
  if (!(await page.getByRole('button', { name: 'Send' }).isDisabled()))
    throw new Error('Empty input did not disable Send')
  await input.press('ArrowUp')
  await page.waitForFunction(() => window.controller.text === 'Second message')
  await input.press('ArrowUp')
  await page.waitForFunction(() => window.controller.text === 'First message')
  await input.press('ArrowUp')
  if ((await input.inputValue()) !== 'First message')
    throw new Error('History moved beyond the oldest message')
  await input.press('ArrowDown')
  await page.waitForFunction(() => window.controller.text === 'Second message')
  await input.press('ArrowDown')
  await page.waitForFunction(() => window.controller.text === '')
  await input.fill('Keep my draft')
  await input.evaluate((element) => element.setSelectionRange(0, 0))
  await input.press('ArrowUp')
  if ((await input.inputValue()) !== 'Keep my draft')
    throw new Error('History replaced a typed draft')
  await input.fill('')
  await page.evaluate(() => {
    window.holdFrames = true
  })
  await input.press('ArrowUp')
  await page.waitForFunction(() => window.controller.text === 'Second message')
  await input.fill('Edited recalled message')
  await page.evaluate(() => {
    window.holdFrames = false
    for (const callback of window.heldFrames.splice(0)) callback(performance.now())
  })
  if (
    (await input.evaluate((element) => element.selectionStart)) !== 'Edited recalled message'.length
  )
    throw new Error('A delayed history cursor reset moved the caret after editing')
  await input.evaluate((element) => element.setSelectionRange(0, 0))
  await input.press('ArrowUp')
  if ((await input.inputValue()) !== 'Edited recalled message')
    throw new Error('History replaced an edited message')
  for (const shape of [{ isComposing: true }, { keyCode: 229 }]) {
    await input.fill('')
    await input.evaluate(
      (element, shape) =>
        element.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'ArrowUp',
            bubbles: true,
            cancelable: true,
            ...shape,
          }),
        ),
      shape,
    )
    if ((await input.inputValue()) !== '')
      throw new Error('IME candidate navigation recalled history')
    await input.fill('Candidate')
    for (const altKey of [false, true])
      await input.evaluate(
        (element, options) =>
          element.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Enter',
              bubbles: true,
              cancelable: true,
              ...options,
            }),
          ),
        { ...shape, altKey },
      )
    if ((await page.evaluate(() => window.defaults + window.alternatives)) !== 0)
      throw new Error('IME candidate confirmation submitted')
    await input.fill('/')
    const menu = page.getByRole('listbox', { name: 'Commands and skills' })
    await menu.waitFor()
    const selected = await input.getAttribute('aria-activedescendant')
    for (const key of ['ArrowDown', 'Enter', 'Tab', 'Escape'])
      await input.evaluate(
        (element, options) =>
          element.dispatchEvent(
            new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...options }),
          ),
        { ...shape, key },
      )
    if (
      (await input.inputValue()) !== '/' ||
      (await input.getAttribute('aria-activedescendant')) !== selected ||
      !(await menu.isVisible())
    )
      throw new Error('IME candidate keys changed mentions')
  }
  await input.press('Enter')
  await page.waitForFunction(() => window.commands === 1)
  if ((await page.evaluate(() => window.defaults)) !== 0)
    throw new Error('Mention selection submitted the form')
  await input.fill('Keyboard guidance')
  await input.press('Enter')
  await input.press('Alt+Enter')
  const counts = await page.evaluate(() => ({
    defaults: window.defaults,
    alternatives: window.alternatives,
  }))
  if (counts.defaults !== 1 || counts.alternatives !== 1) throw new Error(JSON.stringify(counts))
  await input.press('Shift+Enter')
  if (!(await input.inputValue()).includes('\n'))
    throw new Error('Shift+Enter did not insert a line')
  await page.evaluate(() => {
    window.controller.update('')
    window.setSubmitBusy(true)
    window.setComposingNextDraft(true)
  })
  await page.waitForFunction(() => {
    const input = document.querySelector('textarea')
    return input && !input.readOnly && input.value === ''
  })
  await input.fill('Second queued prompt')
  if ((await page.evaluate(() => window.controller.text)) !== 'Second queued prompt')
    throw new Error('The real editor did not allow the next draft during a queued send')
  await input.press('Enter')
  if ((await page.evaluate(() => window.defaults)) !== 1)
    throw new Error('Typing the next draft bypassed the pending-send lock')
  await page.evaluate(() => window.setComposingNextDraft(false))
  await page.waitForFunction(() => document.querySelector('textarea').readOnly)
  await page.evaluate(() => window.setSubmitBusy(false))
  if ((await input.inputValue()) !== 'Second queued prompt')
    throw new Error('Completing the send replaced the newer draft')
  await page.evaluate(() => {
    window.historyCalls = []
    window.loadHistory = async () => {
      window.historyCalls.push('latest50')
      if (window.holdHistory) await new Promise((resolve) => (window.releaseHistory = resolve))
      return {
        turns: [],
        historyRevision: 0,
        messages: ['Oldest', 'Earlier 1', 'Earlier 2', 'First message', 'Second message'].map(
          (text) => ({ role: 'user', text }),
        ),
      }
    }
    window.setPagedHistory(true)
  })
  await input.fill('')
  for (const expected of ['Second message', 'First message', 'Earlier 2', 'Earlier 1', 'Oldest']) {
    await input.press('ArrowUp')
    await page.waitForFunction((expected) => window.controller.text === expected, expected)
  }
  if (
    JSON.stringify(await page.evaluate(() => window.historyCalls)) !== JSON.stringify(['latest50'])
  )
    throw new Error('History did not request the latest user messages')
  for (const expected of ['Earlier 1', 'Earlier 2', 'First message', 'Second message', '']) {
    await input.press('ArrowDown')
    await page.waitForFunction((expected) => window.controller.text === expected, expected)
  }
  for (const expected of ['Second message', 'First message', 'Earlier 2', 'Earlier 1', 'Oldest']) {
    await input.press('ArrowUp')
    await page.waitForFunction((expected) => window.controller.text === expected, expected)
  }
  if ((await page.evaluate(() => window.historyCalls.length)) !== 2)
    throw new Error('A new history session did not refresh user messages')
  await input.fill('')
  await page.evaluate(() => {
    window.historyCalls = []
    window.loadHistory = async (_signal, before) => {
      window.historyCalls.push(before ?? 'latest')
      if (window.holdHistory) await new Promise((resolve) => (window.releaseHistory = resolve))
      const end = before ? Number(before) : 120
      const start = Math.max(0, end - 50)
      return {
        turns: [],
        historyRevision: 0,
        before: start ? String(start) : undefined,
        messages: Array.from({ length: end - start }, (_, i) => ({
          role: 'user',
          text: 'Remote ' + (start + i),
        })),
      }
    }
  })
  for (let i = 0; i < 50; i++) {
    await input.press('ArrowUp')
    await page.waitForFunction(
      (expected) => window.controller.text === expected,
      'Remote ' + (119 - i),
    )
  }
  if ((await page.evaluate(() => window.historyCalls.length)) !== 1)
    throw new Error('Older history loaded before reaching the first 50 messages')
  await page.evaluate(() => (window.holdHistory = true))
  await input.press('ArrowUp')
  await page.getByRole('status').filter({ hasText: 'Loading earlier messages' }).waitFor()
  await input.press('ArrowUp')
  if ((await input.inputValue()) !== 'Remote 70')
    throw new Error('Pending history shifted the selection')
  await page.evaluate(() => {
    window.holdHistory = false
    window.releaseHistory()
  })
  await page.waitForFunction(() => window.controller.text === 'Remote 69')
  await input.press('ArrowDown')
  await page.waitForFunction(() => window.controller.text === 'Remote 70')
  for (let i = 69; i >= 0; i--) {
    await input.press('ArrowUp')
    await page.waitForFunction((expected) => window.controller.text === expected, 'Remote ' + i)
  }
  await input.press('ArrowUp')
  if (
    JSON.stringify(await page.evaluate(() => window.historyCalls)) !==
    JSON.stringify(['latest', '70', '20'])
  )
    throw new Error('History did not load bounded pages at the oldest boundary')
  await page.evaluate(() => window.setPagedHistory(false))
  await page.waitForFunction(() => window.pagedHistoryCommitted === false)
  await input.fill('')
  await page.evaluate(() => {
    window.setPagedHistory(true)
    window.holdHistory = true
  })
  await page.waitForFunction(() => window.pagedHistoryCommitted === true)
  await input.press('ArrowUp')
  await input.press('ArrowUp')
  await input.press('ArrowUp')
  await page.getByRole('status').filter({ hasText: 'Loading earlier messages' }).waitFor()
  await input.fill('Keep edits made while history loads')
  await page.evaluate(() => {
    window.holdHistory = false
    window.releaseHistory()
  })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  if ((await input.inputValue()) !== 'Keep edits made while history loads')
    throw new Error('A delayed page overwrote edited text')
  await page.evaluate(() => window.setPagedHistory(false))
  await page.waitForFunction(() => window.pagedHistoryCommitted === false)
  await input.fill('')
  await page.evaluate(() => {
    window.setPagedHistory(true)
    window.holdHistory = true
  })
  await page.waitForFunction(() => window.pagedHistoryCommitted === true)
  await input.press('ArrowUp')
  await input.press('ArrowUp')
  await input.press('ArrowUp')
  await page.getByRole('status').filter({ hasText: 'Loading earlier messages' }).waitFor()
  await input.press('ArrowDown')
  await page.waitForFunction(() => window.controller.text === '')
  await page.evaluate(() => {
    window.holdHistory = false
    window.releaseHistory()
  })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  if ((await input.inputValue()) !== '')
    throw new Error('A delayed response overwrote cancelled history navigation')
  if (errors.length) throw new Error(JSON.stringify(errors))
  console.log(
    'Composer recall requests recent user messages on each session and preserves edits during delayed loads.',
  )
  console.log(
    'Enter submits the default and Alt+Enter submits the alternative without a duplicate submission.',
  )
  console.log(
    `Typed ${text.length} characters without losing text; composer parent rendered twice; input-to-frame p95 ${p95.toFixed(1)}ms.`,
  )
} finally {
  await browser.close()
}
