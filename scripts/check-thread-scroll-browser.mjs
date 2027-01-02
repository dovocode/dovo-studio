import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'vite-plus'
import tailwindcss from '@tailwindcss/vite'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const mocks = {
  '../task-creation/task-empty-state': 'export const TaskEmptyState=()=>null;',
  './task-pipeline-progress':
    'export const TaskPipelineProgress=()=> <section aria-label="Pipeline progress">Watching pipelines</section>;',
  // Sharing is verified separately from scroll anchoring and composer collapse.
  '../chat/thread-sharing':
    'export const ThreadSharing=()=>null;export const InlineThreadSuggestions=()=>null;',
  '@dovo/studio-core': `export const useConfirmation=()=>async()=>false;export const useStudioHost=()=>({navigate:()=>{}});export const reducedMotion=()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches;export * from '@dovo/protocol';export const useAppPreferences=()=>({minimalComposer:true,collapseComposerOnScroll:true,shortcutOverrides:{}});export const matchesApplicationShortcut=()=>false;export const useWorkspace=()=>({snapshot:null,connected:window.historyConnected!==false,workspace:{repositories:[]},runtimes:[],request:window.request});export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));export const formatDateTime=value=>value;`,
  '@dovo/studio-core/state': `export {useState as useApplicationState} from 'react';`,
  '../chat/composer/chat-image-edit': `export const ChatImageEditProvider=({children})=>children;`,
  '@dovo/studio-ui': `export const ErrorBoundary=({children})=>children;export * from '${root}packages/studio-ui/src/components/ai-elements/conversation.tsx';export const cn=(...values)=>values.filter(Boolean).join(' ');export const Badge=({children,...props})=><span {...props}>{children}</span>;export const Button=({children,...props})=><button {...props}>{children}</button>;export const IconButton=({children,label,...props})=><button aria-label={label} {...props}>{children}</button>;export const Input=props=><input {...props}/>;export const Textarea=props=><textarea {...props}/>;export const Checkbox=({checked,onCheckedChange,...props})=><input type="checkbox" checked={Boolean(checked)} onChange={e=>onCheckedChange?.(e.target.checked)} {...props}/>;const Box=({children,...props})=><div {...props}>{children}</div>;export const ResizablePanel=Box,ResizablePanelGroup=Box,ResizableHandle=()=>null;export const Popover={Root:({open,children})=><div>{children}</div>,Trigger:({children})=>children,Portal:({children})=>children,Content:({children})=>null};export const Dialog=({open,children})=>open?<div role="dialog">{children}</div>:null;export const DialogContent=Box,DialogHeader=Box,DialogFooter=Box,DialogTitle=Box,DialogDescription=Box,Select=Box,SelectTrigger=Box,SelectContent=Box,SelectItem=Box,SelectValue=()=>null;`,
  '@dovo/web-ui/conversation': `export * from '${root}packages/web-ui/src/conversation.tsx';`,
  './approval-details':
    'export const ApprovalDetails=()=>null;export const ApprovalButtons=()=>null;',
  '../chat/thread/use-task-viewed': `export const useTaskViewed=()=>({});`,
  '../chat/thread/chat-thread': `import {Conversation,ConversationContent,ConversationHistory,ConversationRail,ConversationScrollButton} from '@dovo/studio-ui';import {DeferredTurn} from '${root}packages/extension-tasks/src/chat/thread/deferred-turn.tsx';import {useStickToBottomContext} from 'use-stick-to-bottom';function FollowProbe(){window.followProbe=useStickToBottomContext();return null}export function ChatThread({task,onReadingHistory,active,footer}){const indices=Array.from({length:window.turnCount??20},(_,index)=>index);return <Conversation><FollowProbe/><ConversationHistory active={active} settled={task.archived} onReadingHistory={onReadingHistory}><ConversationContent data-conversation-content className="studio-conversation-content mx-auto w-full" style={{paddingBlock:16}}><div className="flex flex-col"><div style={{height:window.olderHeight??0}}>Earlier preloaded history</div>{indices.map(index=><section id={task.id+'-'+index} key={index} style={{contentVisibility:window.staticTurns?"visible":"auto",containIntrinsicSize:"auto 240px"}}><DeferredTurn id={task.id+'-deferred-'+index} pinned={window.staticTurns||index>=indices.length-2}>{()=> <div style={{height:350}}>Turn {task.id} {index+1}</div>}</DeferredTurn></section>)}<div style={{height:window.newHeight??0}}>Latest response</div></div>{footer}</ConversationContent></ConversationHistory><ConversationRail items={indices.map(index=>({id:task.id+'-'+index,label:'Turn '+(index+1),preview:'Request and response for this turn'}))}/><ConversationScrollButton/></Conversation>}`,
  '../chat/composer/composer': `export function Composer({collapsed,queuedMessages}){return <div className="task-composer">{queuedMessages}<form data-collapsed={collapsed} style={{height:collapsed?48:150,maxWidth:'var(--chat-max)',marginInline:'auto'}}><textarea aria-label="Message" style={{width:'100%',height:collapsed?30:100}} onChange={e=>{e.currentTarget.form.style.height=e.target.value.length>20?'300px':'150px'}}/></form></div>}`,
}
mocks['../chat/composer/composer-activity'] =
  `import {providerStartupLabel} from '@dovo/protocol';export const ComposerActivity=({task})=>{const label=providerStartupLabel(task);return label?<div role="status">{label}</div>:null};`
for (const [path, name] of [
  ['../chat/thread/task-questions', 'TaskQuestions'],
  ['../directors/director-requests', 'DirectorRequests'],
  ['../chat/thread/review-comments-tray', 'ReviewCommentsTray'],
  ['../chat/thread/plan-approval', 'PlanApproval'],
  ['../chat/thread/native-todos', 'NativeTodos'],
  ['../chat/thread/review-findings', 'ReviewFindings'],
  ['../review/code-review-card', 'CodeReviewCard'],
  ['../dialogs/task-pull-link-dialog', 'TaskPullLinkDialog'],
])
  mocks[path] = `export const ${name}=()=>null;`
const built = await build({
  stdin: {
    contents: `import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';import {useState} from 'react';window.flushSync=flushSync;import {TaskConversation} from '${root}packages/extension-tasks/src/detail/task-conversation.tsx';function App(){const[history,setHistory]=useState({loaded:true,error:''});const[taskState,setTaskState]=useState({});window.setTaskState=setTaskState;window.setHistory=next=>{window.historyConnected=next.connected;setHistory(next)};const[id,setId]=useState('first');const[settled,setSettled]=useState(true);const[visible,setVisible]=useState(true);const[revision,render]=useState(0);window.openThread=setId;window.setSettled=setSettled;window.setVisible=setVisible;window.setTurnCount=count=>{window.turnCount=count;render(n=>n+1)};window.resizeHistory=(older,newest)=>{window.olderHeight=older;window.newHeight=newest;render(n=>n+1)};return <div style={{height:600,display:'flex',flexDirection:'column'}}><TaskConversation key={id} task={{id,title:id,status:'completed',archived:settled,revision,draft:'',messages:[],queue:[],turns:[],files:[],watchCounts:{pipelines:1},...taskState}} historyLoaded={history.loaded} historyError={history.error} historyRetrying={history.retrying} historyUnauthorized={history.unauthorized} onRetryHistory={()=>{window.historyRetries=(window.historyRetries??0)+1;window.historyConnected=true;setHistory({loaded:false,error:''})}} visible={visible} onReview={()=>{}}/></div>}createRoot(document.getElementById('app')).render(<App/>);`,
    resolveDir: root,
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  jsx: 'automatic',
  format: 'iife',
  platform: 'browser',
  nodePaths: [root + 'packages/studio-ui/node_modules'],
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'scroll-fixture',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'mock' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: root,
        }))
      },
    },
  ],
})
const cssServer = await createServer({
  server: { middlewareMode: true, watch: null },
  configFile: false,
  root,
  plugins: [tailwindcss()],
  logLevel: 'error',
})
let css
try {
  css = (await cssServer.transformRequest('/packages/studio-ui/src/styles.css?direct')).code
} finally {
  await cssServer.close()
}
const browser = await chromium.launch({ headless: true })
let page
try {
  page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent(`<style>${css}</style><div id="app"></div>`)
  // Delay initial scrolling to check the content before its first anchored frame.
  await page.evaluate(() => {
    const requestFrame = window.requestAnimationFrame.bind(window)
    const queued = []
    let holding = true
    window.requestAnimationFrame = (callback) => {
      if (!holding) return requestFrame(callback)
      queued.push(callback)
      return -queued.length
    }
    window.releaseInitialFrames = () => {
      holding = false
      for (const callback of queued) requestFrame(callback)
    }
  })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const content = page.locator('[data-conversation-content]')
  await content.waitFor({ state: 'attached' })
  assert.equal(
    await page.getByRole('region', { name: 'Pipeline progress', includeHidden: true }).count(),
    1,
  )
  assert.equal(
    await content.getByRole('region', { name: 'Pipeline progress', includeHidden: true }).count(),
    1,
  )
  assert.equal(await content.evaluate((e) => getComputedStyle(e).visibility), 'hidden')
  assert.ok(
    (await page
      .locator('[role=log] > div')
      .evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop)) < 3,
  )
  assert.equal(await content.evaluate((e) => getComputedStyle(e).paddingBlock), '16px')
  await page.evaluate(() => window.releaseInitialFrames())
  const bottom = () =>
    page.waitForFunction(
      () => {
        const scroll = document.querySelector('[role=log] > div')
        return scroll && scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 3
      },
      undefined,
      { timeout: 3000 },
    )
  const uncollapsed = async () =>
    assert.equal(await page.locator('form').getAttribute('data-collapsed'), 'false')
  await bottom()
  await content.waitFor({ state: 'visible' })
  assert.equal(await content.evaluate((e) => e.style.visibility), '')
  await uncollapsed()
  // Explicit navigation must release a follow action that ignores passive scroll events.
  // Isolate controller cancellation from deferred mounts: native scroll anchoring
  // can correctly change scrollTop when a placeholder above the reader grows.
  await page.evaluate(() => {
    window.staticTurns = true
    window.flushSync(() => window.resizeHistory(0, 0))
  })
  await bottom()
  await page.evaluate(() => {
    void window.followProbe.scrollToBottom({
      animation: 'instant',
      ignoreEscapes: true,
      duration: 1000,
    })
  })
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
  const stopped = await page.evaluate(() => {
    window.followProbe.stopScroll()
    const root = document.querySelector('[role=log] > div')
    const expected = root.scrollTop - 200
    root.scrollTo({ top: expected, behavior: 'instant' })
    root.dispatchEvent(new Event('scroll'))
    return { expected, animationReleased: window.followProbe.state.animation === undefined }
  })
  assert.equal(
    stopped.animationReleased,
    true,
    'Stop releases an in-flight follow action immediately',
  )
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(
    await page.locator('[role=log] > div').evaluate((node) => node.scrollTop),
    stopped.expected,
    'An old follow action cannot undo explicit navigation',
  )
  await page.evaluate(() => window.followProbe.scrollToBottom({ animation: 'instant' }))
  await bottom()
  // Returning to latest can leave its native scroll event queued after Stop.
  await page.evaluate(() => {
    const root = document.querySelector('[role=log] > div')
    root.scrollTop -= 100
    root.dispatchEvent(new Event('scroll'))
    root.scrollTop = root.scrollHeight
    window.followProbe.stopScroll()
    root.dispatchEvent(new Event('scroll'))
  })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(
    await page.evaluate(() => window.followProbe.state.isAtBottom),
    false,
    'A queued native scroll cannot undo explicit navigation',
  )
  await page.evaluate(() => window.followProbe.scrollToBottom({ animation: 'instant' }))
  await bottom()
  // A shrinking transcript must not resume following after an explicit stop.
  await page.evaluate(() => window.resizeHistory(0, 300))
  await bottom()
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  await page.evaluate(() => {
    window.followProbe.stopScroll()
    window.flushSync(() => window.resizeHistory(0, 200))
  })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(
    await page.evaluate(() => window.followProbe.state.isAtBottom),
    false,
    'A negative resize cannot cancel an explicit stop near the latest message',
  )
  await page.evaluate(() => window.followProbe.scrollToBottom({ animation: 'instant' }))
  await page.evaluate(() => window.resizeHistory(0, 0))
  await bottom()
  // Opening another sidebar thread starts at the latest turn, including deferred layout.
  await page.evaluate(() => {
    window.staticTurns = false
    window.openThread('second')
  })
  await page.waitForSelector('[data-task-conversation=second]')
  await bottom()
  await uncollapsed()
  // A transcript without links remains reachable and scrollable from the keyboard.
  const viewport = page.locator('[role=log] > div')
  assert.equal(await viewport.getAttribute('tabindex'), '0')
  await viewport.focus()
  assert.equal(await viewport.evaluate((node) => node === document.activeElement), true)
  await page.keyboard.press('PageUp')
  await page.waitForFunction(() => {
    const node = document.querySelector('[role=log] > div')
    return node.scrollHeight - node.clientHeight - node.scrollTop > 100
  })
  await page.keyboard.press('End')
  await bottom()
  // Growing only the composer changes the viewport, not the observed content size.
  const input = page.getByRole('textbox', { name: 'Message', exact: true })
  await input.fill('A longer draft that grows the composer viewport')
  await bottom()
  await uncollapsed()
  // Reading old turns suspends following and collapses an unfocused composer.
  await input.blur()
  await page.locator('[role=log]').hover()
  await page.mouse.wheel(0, -700)
  await page.waitForSelector('form[data-collapsed=true]')
  await page.waitForTimeout(200)
  assert.ok(
    (await page
      .locator('[role=log] > div')
      .evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop)) > 120,
  )
  // Refocusing and typing while away from the bottom must not collapse again.
  await input.focus()
  await input.fill('New draft')
  await page.waitForTimeout(200)
  await uncollapsed()
  // A viewport resize while reading must preserve the detached position.
  const before = await page.locator('[role=log] > div').evaluate((e) => e.scrollTop)
  await input.fill('Another longer draft that resizes the composer')
  await page.waitForTimeout(200)
  assert.equal(await page.locator('[role=log] > div').evaluate((e) => e.scrollTop), before)
  // Reopen an already mounted settled thread while reading an older turn.
  await page.evaluate(() => window.setSettled(false))
  await bottom()
  // Earlier pages, late Markdown measurements and new responses preserve following.
  for (const [older, newest] of [
    [4000, 0],
    [8000, 250],
    [8500, 700],
    [5000, 1000],
  ]) {
    const beforePaint = await page.evaluate(
      ([older, newest]) => {
        window.flushSync(() => window.resizeHistory(older, newest))
        const root = document.querySelector('[role=log] > div')
        return root.scrollHeight - root.clientHeight - root.scrollTop
      },
      [older, newest],
    )
    assert.ok(beforePaint < 3, `following must settle before paint, left ${beforePaint}px below`)
    await bottom()
  }
  await input.blur()
  await page.locator('[role=log]').hover()
  await page.mouse.wheel(0, -1000)
  await page.getByRole('button', { name: 'Scroll to latest message' }).waitFor()
  await page.waitForTimeout(200)
  const detached = await page.locator('[role=log] > div').evaluate((e) => e.scrollTop)
  await page.evaluate(() => window.resizeHistory(5000, 1700))
  await page.waitForTimeout(200)
  assert.equal(await page.locator('[role=log] > div').evaluate((e) => e.scrollTop), detached)
  await page.getByRole('button', { name: 'Scroll to latest message' }).click()
  await bottom()
  await page.evaluate(() => window.resizeHistory(9000, 2200))
  await bottom()
  // Returning from another surface restores the latest reply too.
  await page.mouse.wheel(0, -1000)
  await page.getByRole('button', { name: 'Scroll to latest message' }).waitFor()
  await page.evaluate(() => window.setVisible(false))
  await page.waitForTimeout(50)
  await page.evaluate(() => window.setVisible(true))
  await bottom()
  // The plain dash rail fits long conversations without a pill or list icon.
  await page.evaluate(() => window.setTurnCount(80))
  await bottom()
  const rail = page.getByRole('navigation', { name: 'Conversation turns', exact: true })
  const targets = rail.getByRole('button')
  assert.equal(await targets.count(), 80)
  assert.ok(await rail.evaluate((element) => element.scrollHeight <= element.clientHeight))
  assert.equal(await rail.locator('svg').count(), 0)
  assert.equal(
    await rail.evaluate((element) => getComputedStyle(element).backgroundColor),
    'rgba(0, 0, 0, 0)',
  )
  await targets.nth(39).focus()
  await page.getByRole('tooltip').filter({ hasText: 'Turn 40' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('tooltip').waitFor({ state: 'hidden' })
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => {
    const target = document.getElementById('second-39')
    const scroll = document.querySelector('[role=log] > div')
    return (
      Math.abs(target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 16) < 3
    )
  })
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Jump to turn 40: Turn 40"]')
        ?.getAttribute('aria-current') === 'location',
  )
  // A newer explicit jump replaces a smooth jump that is still in flight.
  await targets.nth(9).focus()
  await page.keyboard.press('Enter')
  await targets.nth(59).focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => {
    const target = document.getElementById('second-59')
    const scroll = document.querySelector('[role=log] > div')
    return (
      Math.abs(target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 16) < 3
    )
  })
  // Reader interruption cancels correction, including later deferred-layout signals.
  const interrupted = await page.evaluate(() => {
    const root = document.querySelector('[role=log] > div')
    root.dispatchEvent(new WheelEvent('wheel', { deltaY: 400, bubbles: true }))
    root.scrollTo({ top: root.scrollTop + 400, behavior: 'instant' })
    return root.scrollTop
  })
  await page.evaluate(() => window.resizeHistory(9000, 2700))
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(
    await page.locator('[role=log] > div').evaluate((element) => element.scrollTop),
    interrupted,
  )
  // Returning to latest during a smooth turn jump cancels its native animation and correction.
  await targets.nth(9).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Scroll to latest message' }).click()
  await bottom()
  await page.evaluate(() => window.resizeHistory(9000, 3000))
  await bottom()
  await targets.nth(39).focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => {
    const target = document.getElementById('second-39')
    const scroll = document.querySelector('[role=log] > div')
    return (
      Math.abs(target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 16) < 3
    )
  })
  const screenshots = process.env.DOVO_SCROLL_SCREENSHOTS
  if (screenshots) await mkdir(screenshots, { recursive: true })
  for (const width of [1280, 560, 360]) {
    await page.setViewportSize({ width: width === 560 ? 1280 : width, height: 720 })
    await page.locator('#app').evaluate((element, width) => {
      element.style.width = `${width}px`
    }, width)
    const latest = page.getByRole('button', { name: 'Scroll to latest message' })
    await latest.waitFor()
    const geometry = await latest.evaluate((button) => {
      const action = button.getBoundingClientRect()
      const log = document.querySelector('[role=log]').getBoundingClientRect()
      const composer = document.querySelector('form').getBoundingClientRect()
      const content = document.querySelector('[data-conversation-content]')
      const proseRight =
        content.getBoundingClientRect().right - parseFloat(getComputedStyle(content).paddingRight)
      return {
        action: { left: action.left, right: action.right, bottom: action.bottom },
        logRight: log.right,
        logCenter: log.left + log.width / 2,
        logBottom: log.bottom,
        composerRight: composer.right,
        composerTop: composer.top,
        proseRight,
      }
    })
    assert.ok(
      geometry.action.right <= geometry.logRight - 11,
      'Latest action stays within narrow panes',
    )
    assert.ok(
      geometry.action.bottom <= geometry.logBottom - 11,
      'Latest action clears the conversation edge',
    )
    assert.ok(geometry.action.bottom < geometry.composerTop, 'Latest action clears the composer')
    assert.ok(
      Math.abs((geometry.action.left + geometry.action.right) / 2 - geometry.logCenter) < 1,
      'Latest action stays centered in the conversation pane: ' + JSON.stringify(geometry),
    )
    assert.equal(await rail.isVisible(), width !== 360)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (screenshots) await page.screenshot({ path: `${screenshots}/conversation-${width}.png` })
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.locator('#app').evaluate((element) => {
    element.style.width = '1280px'
  })
  await targets.last().focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => {
    const target = document.getElementById('second-79')
    const scroll = document.querySelector('[role=log] > div')
    return (
      Math.abs(target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 16) < 3
    )
  })
  await page.getByRole('button', { name: 'Scroll to latest message' }).click()
  await bottom()
  assert.equal(await page.getByRole('button', { name: 'Scroll to latest message' }).count(), 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const layoutFrames = () =>
    page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
  const programmaticScroll = () =>
    page.evaluate(async () => {
      const root = document.querySelector('[role=log] > div')
      const expected = root.scrollTop - 1000
      const done = new Promise((resolve) =>
        root.addEventListener(
          'scrollend',
          () => requestAnimationFrame(() => requestAnimationFrame(resolve)),
          { once: true },
        ),
      )
      root.scrollTo({ top: expected, behavior: 'instant' })
      await done
      return { expected, actual: root.scrollTop }
    })
  // A repeated zero-distance jump must not leave a listener for some future scroll.
  await targets.nth(39).focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => {
    const target = document.getElementById('second-39')
    const scroll = document.querySelector('[role=log] > div')
    return (
      Math.abs(target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 16) < 3
    )
  })
  await layoutFrames()
  await page.keyboard.press('Enter')
  await layoutFrames()
  let result = await programmaticScroll()
  assert.equal(result.actual, result.expected, 'An aligned turn jump releases its anchor')
  // A last turn without room below it clamps to the end and also releases its anchor.
  await page.evaluate(() => {
    window.staticTurns = true
    window.resizeHistory(9000, 0)
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Scroll to latest message' }).click()
  await bottom()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await targets.last().focus()
  await page.keyboard.press('Enter')
  await layoutFrames()
  result = await programmaticScroll()
  assert.equal(result.actual, result.expected, 'A clamped last-turn jump releases its anchor')
  // Unmounting a thread cancels an in-flight jump before the new thread follows latest.
  await targets.nth(9).focus()
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.openThread('third'))
  await page.waitForSelector('[data-task-conversation=third]')
  await bottom()
  await page.evaluate(() => window.setHistory({ loaded: false, connected: true, error: '' }))
  await page.getByRole('status').filter({ hasText: 'Loading conversation' }).waitFor()
  assert.equal(await page.locator('.animate-spin').count(), 1)
  assert.equal(await page.getByRole('button', { name: 'Retry', exact: true }).count(), 0)
  await page.evaluate(() => window.setHistory({ loaded: false, connected: false, error: '' }))
  await page.getByRole('button', { name: 'Reconnect', exact: true }).waitFor()
  assert.equal(await page.locator('.animate-spin').count(), 0)
  await page.getByRole('button', { name: 'Reconnect', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Loading conversation' }).waitFor()
  await page.evaluate(() =>
    window.setHistory({ loaded: false, connected: true, error: 'Cache read failed' }),
  )
  await page.getByRole('alert').filter({ hasText: 'Cache read failed' }).waitFor()
  assert.equal(await page.locator('.animate-spin').count(), 0)
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Loading conversation' }).waitFor()
  assert.equal(await page.evaluate(() => window.historyRetries), 2)
  await page.evaluate(() =>
    window.setHistory({ loaded: false, connected: true, error: '', retrying: true }),
  )
  assert.ok(await page.getByRole('button', { name: 'Retrying…', exact: true }).isDisabled())
  await page.evaluate(() =>
    window.setHistory({ loaded: false, connected: false, error: '', unauthorized: true }),
  )
  await page
    .getByText('This computer rejected this device’s pairing. Open Computers to pair it again.', {
      exact: true,
    })
    .waitFor()
  assert.equal(await page.getByRole('button', { name: 'Reconnect', exact: true }).count(), 0)
  const startupError = 'This task uses acp. Choose models within the same provider.'
  await page.evaluate((message) => {
    window.request = async (path, input) => {
      window.retryRequest = { path, input }
      throw new Error(message)
    }
    window.setHistory({ loaded: true, connected: true, error: '' })
    window.setTaskState({
      status: 'failed',
      archived: false,
      error: message,
      preparation: {
        steps: ['models', 'tune', 'agent'],
        current: 'tune',
        startedAt: new Date().toISOString(),
        failed: true,
      },
    })
  }, startupError)
  await page.getByText('Tune stopped', { exact: true }).waitFor()
  const startupRetry = page.getByRole('button', { name: 'Retry', exact: true })
  assert.equal(await startupRetry.count(), 1)
  await startupRetry.click()
  assert.deepEqual(await page.evaluate(() => window.retryRequest), {
    path: '/api/tasks/run',
    input: { id: 'third' },
  })
  assert.equal(await page.getByText(startupError, { exact: true }).count(), 1)
  await page.evaluate(() =>
    window.setTaskState({
      status: 'running',
      runPhase: 'provider',
      archived: false,
      runAttempt: {
        providerStartup: 'resuming-session',
        promptAccepted: false,
        inputMessageIds: [],
      },
    }),
  )
  await page.getByText('Resuming agent session…', { exact: true }).waitFor()
  await page.evaluate(() =>
    window.setTaskState({
      status: 'running',
      runPhase: 'provider',
      archived: false,
      runAttempt: { promptAccepted: true, inputMessageIds: [] },
    }),
  )
  await page.getByText('Resuming agent session…', { exact: true }).waitFor({ state: 'hidden' })
  await page.evaluate(() => window.setTaskState({ status: 'review', archived: false }))
  await startupRetry.waitFor({ state: 'hidden' })
  assert.equal(await page.getByRole('alert').count(), 0)
  assert.deepEqual(errors, [])
  await checkSteerScroll(browser, css)
  await checkSendFollowAndHistoryRetention(browser, css)
  console.log(
    'Thread following, composer resizing, long turn navigation, steer anchoring, send follow and history retention, keyboard previews, reduced motion, reading-column action placement and Tune recovery passed.',
  )
} catch (error) {
  if (page && !page.isClosed())
    console.error(
      'Thread scroll failure state:',
      await page.evaluate(() => {
        const scroll = document.querySelector('[role=log] > div')
        const target = document.getElementById('second-39')
        return {
          scrollTop: scroll?.scrollTop,
          scrollHeight: scroll?.scrollHeight,
          clientHeight: scroll?.clientHeight,
          rootTop: scroll?.getBoundingClientRect().top,
          turnTop: target?.getBoundingClientRect().top,
          focused: document.activeElement?.getAttribute('aria-label'),
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
          following: window.followProbe?.isAtBottom,
          escaped: window.followProbe?.escapedFromLock,
        }
      }),
    )
  throw error
} finally {
  await browser.close()
}

async function checkSteerScroll(browser, css) {
  const steerMocks = {
    '../task-creation/task-empty-state': 'export const TaskEmptyState=()=>null;',
    '../../task-creation/task-empty-state': 'export const TaskEmptyState=()=>null;',
    './task-pipeline-progress': 'export const TaskPipelineProgress=()=>null;',
    '../chat/thread-sharing':
      'export const ThreadSharing=()=>null;export const InlineThreadSuggestions=()=>null;',
    '../chat/thread/use-task-viewed': 'export const useTaskViewed=()=>({});',
    '../chat/composer/chat-image-edit':
      'export const ChatImageEditProvider=({children})=>children;',
    '../chat/composer/composer-activity': 'export const ComposerActivity=()=>null;',
    '../chat/thread/task-questions': 'export const TaskQuestions=()=>null;',
    '../directors/director-requests': 'export const DirectorRequests=()=>null;',
    '../chat/thread/task-secure-inputs': 'export const TaskSecureInputs=()=>null;',
    '../chat/actions/run-controls': 'export const RunControls=()=>null;',
    '../chat/thread/plan-approval': 'export const PlanApproval=()=>null;',
    '../chat/thread/review-findings': 'export const ReviewFindings=()=>null;',
    '../chat/thread/review-comments-tray': 'export const ReviewCommentsTray=()=>null;',
    '../review/code-review-card': 'export const CodeReviewCard=()=>null;',
    '../dialogs/task-pull-link-dialog': 'export const TaskPullLinkDialog=()=>null;',
    './active-subagents-strip': 'export const ActiveSubagentsStrip=()=>null;',
    './machine-handoff-notice': 'export const MachineHandoffNotice=()=>null;',
    './spend-pause-notice': 'export const SpendPauseNotice=()=>null;',
    './decision-deck-pause-notice': 'export const DecisionDeckPauseNotice=()=>null;',
    './quota-resume-notice': 'export const QuotaResumeNotice=()=>null;',
    '../chat/thread/preparation-progress': 'export const PreparationProgress=()=>null;',
    './task-activity':
      'export const TaskActivity=()=>null;export const useTaskActivity=()=>({tools:[],error:""});',
    './mcp-sign-in': 'export const ThreadMcpSignIn=()=>null;',
    './thread-action-card': 'export const ThreadActionCard=()=>null;',
    './turn-announcer': 'export const TurnAnnouncer=()=>null;',
    './pull-link-actions': 'export const PullLinkActions=()=>null;',
    './thread-link-menu': 'export const ThreadLinkMenu=({children})=>children;',
    './use-thread-search':
      'export const useThreadSearch=()=>({matches:[],loading:false,hasMore:false,error:"",loadMore:async()=>{}});',
    './chat-message': `
      import { memo } from 'react';
      export const ChatMessage = memo(function ChatMessage({ message, pending, turn }) {
        if (message.role === 'assistant' && !message.text && turn?.status === 'running') {
          return <article id={'message-steer-' + message.id} data-msg-id={message.id}><span className="sr-only">Working</span></article>;
        }
        return (
          <article id={'message-steer-' + message.id} data-msg-id={message.id} style={{ minHeight: message.role === 'assistant' ? 1400 : 72, boxSizing: 'border-box', padding: 16 }}>
            <div>{message.text}</div>
            {pending && <p role="status" style={{ height: 18 }}>Sending…</p>}
          </article>
        );
      });
    `,
    '../chat/composer/composer': `
      export function Composer({ onPending }) {
        window.sendSteerPending = (pending) => onPending(pending);
        return <div style={{ height: 120 }}>Composer</div>;
      }
    `,
    '@dovo/studio-core/interface-language':
      'export const useInterfaceText=()=>(s)=>s;export const InterfaceText=({children})=>children;',
    '@dovo/studio-core/state': `export { useState as useApplicationState } from 'react';`,
    '@dovo/studio-core/scoped-error': `export const useScopedError = () => ['', () => {}];`,
    '@dovo/studio-ui/clipboard': `export const copyTextToClipboard = async () => {};`,
    '@dovo/studio-core': `
      export * from '@dovo/protocol';
      export const matchesApplicationShortcut = () => false;
      export const useConfirmation = () => async () => true;
      export const useStudioHost = () => ({ navigate: () => {}, openLink: () => {} });
      export const reducedMotion = () => false;
      export const useAppPreferences = () => ({ minimalComposer: false, collapseComposerOnScroll: false });
      const store = {
        snapshot: null,
        connected: true,
        connection: { address: 'http://127.0.0.1:1', token: 't', runtimeId: 1 },
        activeRuntimeId: 1,
        workspace: { repositories: [], tasks: [] },
        runtimes: [],
        request: async () => ({ ok: true }),
        pendingMessages: () => [],
      };
      export const useWorkspace = () => store;
      export const useWorkspaceSelector = (select) => select(store);
      export const sameWorkspaceFields = (a, b) =>
        Object.keys(a).length === Object.keys(b).length &&
        Object.keys(b).every((k) => Object.is(a[k], b[k]));
      export const formatDateTime = (v) => v;
    `,
    '@dovo/studio-ui': `
      export const ErrorBoundary = ({ children }) => children;
      export * from '${root}packages/studio-ui/src/components/ai-elements/conversation.tsx';
      export const cn = (...values) => values.filter(Boolean).join(' ');
      export const Badge = ({ children, ...props }) => <span {...props}>{children}</span>;
      export const Button = ({ children, ...props }) => <button {...props}>{children}</button>;
      export const IconButton = ({ children, label, ...props }) => <button aria-label={label} {...props}>{children}</button>;
      export const Input = props => <input {...props}/>;
      export const Textarea = props => <textarea {...props}/>;
      export const Checkbox = ({checked,onCheckedChange,...props}) => <input type="checkbox" checked={Boolean(checked)} onChange={e=>onCheckedChange?.(e.target.checked)} {...props}/>;
      const Box = ({children,...props}) => <div {...props}>{children}</div>;
      export const ResizablePanel = Box, ResizablePanelGroup = Box, ResizableHandle = () => null;
      export const Popover = { Root: ({children}) => <div>{children}</div>, Trigger: ({children}) => children, Portal: ({children}) => children, Content: () => null };
      export const Dialog = ({open,children}) => open ? <div role="dialog">{children}</div> : null;
      export const DialogContent=Box,DialogHeader=Box,DialogFooter=Box,DialogTitle=Box,DialogDescription=Box,Select=Box,SelectTrigger=Box,SelectContent=Box,SelectItem=Box,SelectValue=()=>null;
    `,
    '@dovo/web-ui/conversation': `export * from '${root}packages/web-ui/src/conversation.tsx';`,
  }
  const steerBuilt = await build({
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client';
        import { useState } from 'react';
        import { TaskConversation } from '${root}packages/extension-tasks/src/detail/task-conversation.tsx';
        const initial = {
          id: 'steer',
          title: 'Steer thread',
          status: 'running',
          activeRunId: 'turn-2',
          archived: false,
          draft: '',
          files: [],
          queue: [],
          messages: [
            { id: 'u0', turnId: 'turn-0', role: 'user', text: 'First prompt', createdAt: '2026-01-01T00:00:00Z' },
            { id: 'a0', turnId: 'turn-0', role: 'assistant', text: 'First answer', createdAt: '2026-01-01T00:00:01Z' },
            { id: 'u1', turnId: 'turn-1', role: 'user', text: 'Second prompt', createdAt: '2026-01-01T00:01:00Z' },
            { id: 'a1', turnId: 'turn-1', role: 'assistant', text: 'Second answer', createdAt: '2026-01-01T00:01:01Z' },
            { id: 'u2', turnId: 'turn-2', role: 'user', text: 'Previous prompt', createdAt: '2026-01-01T00:02:00Z' },
            { id: 'a2', turnId: 'turn-2', role: 'assistant', text: 'Running response', createdAt: '2026-01-01T00:02:01Z' },
          ],
          turns: [
            { id: 'turn-0', runId: 'run-0', assistantId: 'a0', status: 'completed', agentId: 'ag', provider: 'acp', model: 'm', startedAt: '2026-01-01T00:00:00Z' },
            { id: 'turn-1', runId: 'run-1', assistantId: 'a1', status: 'completed', agentId: 'ag', provider: 'acp', model: 'm', startedAt: '2026-01-01T00:01:00Z' },
            { id: 'turn-2', runId: 'run-2', assistantId: 'a2', status: 'running', agentId: 'ag', provider: 'acp', model: 'm', startedAt: '2026-01-01T00:02:00Z' },
          ],
        };
        function App() {
          const [task, setTask] = useState(initial);
          window.setSteerTask = setTask;
          return <div style={{ height: 700, display: 'flex', flexDirection: 'column' }}><TaskConversation task={task} historyLoaded visible onReview={() => {}} /></div>;
        }
        createRoot(document.getElementById('app')).render(<App />);
      `,
      resolveDir: root,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    format: 'iife',
    platform: 'browser',
    nodePaths: [root + 'packages/studio-ui/node_modules'],
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'steer-scroll-fixture',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path }) =>
            Object.hasOwn(steerMocks, path) ? { path, namespace: 'mock' } : undefined,
          )
          builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
            contents: steerMocks[path],
            loader: 'tsx',
            resolveDir: root,
          }))
        },
      },
    ],
  })
  const steerPage = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const steerErrors = []
  steerPage.on('pageerror', (error) => steerErrors.push(error.message))
  try {
    await steerPage.setContent(`<style>${css}</style><div id="app"></div>`)
    await steerPage.addScriptTag({ content: steerBuilt.outputFiles[0].text })
    await steerPage.waitForSelector('#message-steer-a2')
    await steerPage.waitForFunction(() => {
      const root = document.querySelector('[role=log] > div')
      return root && root.scrollHeight - root.clientHeight - root.scrollTop < 3
    })
    // Record the mounted section DOM node for the running turn.
    await steerPage.evaluate(() => {
      window.runningSection = document.getElementById('turn-steer-u2')
    })
    // Scroll up 250px before sending a steer prompt: steering must bring the new steer prompt into view.
    await steerPage.locator('[role=log]').hover()
    await steerPage.mouse.wheel(0, -250)
    await steerPage.waitForFunction(() => {
      const root = document.querySelector('[role=log] > div')
      return root && root.scrollHeight - root.clientHeight - root.scrollTop > 180
    })
    await steerPage.evaluate(() => {
      window.sendSteerPending({
        taskId: 'steer',
        state: 'sending',
        destination: 'thread',
        message: {
          id: 'u-steer',
          role: 'user',
          text: 'Steer to new direction',
          createdAt: '2026-01-01T00:02:10Z',
        },
      })
    })
    await steerPage.waitForSelector('#message-steer-u-steer')
    await steerPage.waitForFunction(() => {
      const root = document.querySelector('[role=log] > div')
      return root && root.scrollHeight - root.clientHeight - root.scrollTop < 3
    })
    assert.equal(
      await steerPage.evaluate(() => document.querySelectorAll('section.studio-chat-turn').length),
      3,
      'Pending steer renders inside the active running turn without a temporary turn section',
    )
    // Detach slightly while the steer is in flight, then accept it from the runtime.
    // The running turn section must stay mounted and scroll anchoring must keep u-steer in view
    // instead of jumping back to the previous prompt u2.
    await steerPage.mouse.wheel(0, -10)
    await steerPage.waitForTimeout(60)
    const steerTopBeforeAccept = await steerPage.evaluate(() => {
      const root = document.querySelector('[role=log] > div')
      const msg = document.getElementById('message-steer-u-steer')
      return msg.getBoundingClientRect().top - root.getBoundingClientRect().top
    })
    await steerPage.evaluate(() => {
      window.setSteerTask((t) => ({
        ...t,
        queue: [],
        messages: [
          ...t.messages,
          {
            id: 'u-steer',
            turnId: 'turn-2',
            role: 'user',
            text: 'Steer to new direction',
            createdAt: '2026-01-01T00:02:10Z',
            steering: true,
          },
          {
            id: 'a3',
            turnId: 'turn-2',
            role: 'assistant',
            text: '',
            createdAt: '2026-01-01T00:02:11Z',
          },
        ],
        turns: t.turns.map((turn) =>
          turn.id === 'turn-2' ? { ...turn, assistantId: 'a3' } : turn,
        ),
      }))
    })
    await steerPage.waitForSelector('#message-steer-a3', { state: 'attached' })
    await steerPage.waitForTimeout(100)
    const afterAccept = await steerPage.evaluate(() => {
      const root = document.querySelector('[role=log] > div')
      const steerMsg = document.getElementById('message-steer-u-steer')
      const prevMsg = document.getElementById('message-steer-u2')
      const rootRect = root.getBoundingClientRect()
      const steerRect = steerMsg.getBoundingClientRect()
      const prevRect = prevMsg.getBoundingClientRect()
      return {
        sameSection: document.getElementById('turn-steer-u2') === window.runningSection,
        distFromBottom: root.scrollHeight - root.clientHeight - root.scrollTop,
        steerTop: steerRect.top - rootRect.top,
        steerVisible: steerRect.bottom > rootRect.top && steerRect.top < rootRect.bottom,
        prevVisible: prevRect.bottom > rootRect.top && prevRect.top < rootRect.bottom,
      }
    })
    assert.equal(afterAccept.sameSection, true, 'Accepting a steer keeps the active turn mounted')
    assert.equal(afterAccept.steerVisible, true, 'Steer prompt stays visible after accept')
    assert.equal(afterAccept.prevVisible, false, 'Viewport does not jump up to the previous prompt')
    assert.ok(
      Math.abs(afterAccept.steerTop - steerTopBeforeAccept) <= 20,
      `Steer prompt stayed anchored instead of jumping (before=${steerTopBeforeAccept}, after=${afterAccept.steerTop})`,
    )
    assert.ok(
      afterAccept.distFromBottom < 30,
      `Scroll stayed near the bottom instead of jumping up (dist=${afterAccept.distFromBottom})`,
    )
    assert.deepEqual(steerErrors, [])
  } finally {
    await steerPage.close()
  }
}

async function checkSendFollowAndHistoryRetention(browser, css) {
  const sendMocks = {
    '../task-creation/task-empty-state': 'export const TaskEmptyState=()=>null;',
    '../../task-creation/task-empty-state': 'export const TaskEmptyState=()=>null;',
    './task-pipeline-progress': 'export const TaskPipelineProgress=()=>null;',
    '../chat/thread-sharing':
      'export const ThreadSharing=()=>null;export const InlineThreadSuggestions=()=>null;',
    '../chat/thread/use-task-viewed': 'export const useTaskViewed=()=>({});',
    '../chat/composer/chat-image-edit':
      'export const ChatImageEditProvider=({children})=>children;',
    '../chat/composer/composer-activity': 'export const ComposerActivity=()=>null;',
    '../chat/thread/task-questions': 'export const TaskQuestions=()=>null;',
    '../directors/director-requests': 'export const DirectorRequests=()=>null;',
    '../chat/thread/task-secure-inputs': 'export const TaskSecureInputs=()=>null;',
    '../chat/actions/run-controls': 'export const RunControls=()=>null;',
    '../chat/thread/plan-approval': 'export const PlanApproval=()=>null;',
    '../chat/thread/review-findings': 'export const ReviewFindings=()=>null;',
    '../chat/thread/review-comments-tray': 'export const ReviewCommentsTray=()=>null;',
    '../review/code-review-card': 'export const CodeReviewCard=()=>null;',
    '../dialogs/task-pull-link-dialog': 'export const TaskPullLinkDialog=()=>null;',
    './active-subagents-strip': 'export const ActiveSubagentsStrip=()=>null;',
    './machine-handoff-notice': 'export const MachineHandoffNotice=()=>null;',
    './spend-pause-notice': 'export const SpendPauseNotice=()=>null;',
    './decision-deck-pause-notice': 'export const DecisionDeckPauseNotice=()=>null;',
    './quota-resume-notice': 'export const QuotaResumeNotice=()=>null;',
    '../chat/thread/preparation-progress': 'export const PreparationProgress=()=>null;',
    './task-activity':
      'export const TaskActivity=()=>null;export const useTaskActivity=()=>({tools:[],error:""});',
    './mcp-sign-in': 'export const ThreadMcpSignIn=()=>null;',
    './thread-action-card': 'export const ThreadActionCard=()=>null;',
    './turn-announcer': 'export const TurnAnnouncer=()=>null;',
    './pull-link-actions': 'export const PullLinkActions=()=>null;',
    './thread-link-menu': 'export const ThreadLinkMenu=({children})=>children;',
    './use-thread-search':
      'export const useThreadSearch=()=>({matches:[],loading:false,hasMore:false,error:"",loadMore:async()=>{}});',
    './chat-message': `
      import { memo } from 'react';
      export const ChatMessage = memo(function ChatMessage({ message, pending }) {
        return (
          <article id={'message-send-' + message.id} data-msg-id={message.id} style={{ minHeight: message.role === 'assistant' ? 420 : 64, boxSizing: 'border-box', padding: 12 }}>
            <div style={{ whiteSpace: 'pre-wrap' }}>{message.text}</div>
            {message.role === 'assistant' && (
              <>
                <pre data-code-block style={{ overflow: 'auto', whiteSpace: 'pre', maxWidth: 320, margin: '8px 0' }}>
                  {'const longHorizontalLine = "' + 'x'.repeat(120) + '";'}
                </pre>
                <button type="button" data-msg-action>Copy</button>
              </>
            )}
            {pending && <p role="status">Sending…</p>}
          </article>
        );
      });
    `,
    '../chat/composer/composer': `
      import { useState } from 'react';
      export function Composer({ onPending }) {
        const [height, setHeight] = useState(210);
        window.animateComposerShrink = () => {
          const steps = [196, 182, 168, 154, 140, 126, 114, 108];
          let index = 0;
          const tick = () => {
            setHeight(steps[index++]);
            if (index < steps.length) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        };
        window.sendMessagePending = (pending) => onPending(pending);
        return <div style={{ height, flexShrink: 0 }}>Composer ({height}px)</div>;
      }
    `,
    '@dovo/studio-core/interface-language':
      'export const useInterfaceText=()=>(s)=>s;export const InterfaceText=({children})=>children;',
    '@dovo/studio-core/state': `export { useState as useApplicationState } from 'react';`,
    '@dovo/studio-core/scoped-error': `export const useScopedError = () => ['', () => {}];`,
    '@dovo/studio-ui/clipboard': `export const copyTextToClipboard = async () => {};`,
    '@dovo/studio-core': `
      export * from '@dovo/protocol';
      export const matchesApplicationShortcut = () => false;
      export const useConfirmation = () => async () => true;
      export const useStudioHost = () => ({ navigate: () => {}, openLink: () => {} });
      export const reducedMotion = () => false;
      export const useAppPreferences = () => ({ minimalComposer: false, collapseComposerOnScroll: false });
      const store = {
        snapshot: { recentHistorySupported: true },
        connected: true,
        connection: { address: 'http://127.0.0.1:1', token: 't', runtimeId: 1 },
        activeRuntimeId: 1,
        workspace: { repositories: [], tasks: [] },
        runtimes: [],
        request: async (path, body) => {
          window.sendHistoryRequests.push({ path, body });
          if (path === '/api/tasks/history') return await window.handleSendHistory(body);
          return { ok: true };
        },
        pendingMessages: () => [],
      };
      export const useWorkspace = () => store;
      export const useWorkspaceSelector = (select) => select(store);
      export const sameWorkspaceFields = (a, b) =>
        Object.keys(a).length === Object.keys(b).length &&
        Object.keys(b).every((k) => Object.is(a[k], b[k]));
      export const formatDateTime = (v) => v;
    `,
    '@dovo/studio-ui': `
      export const ErrorBoundary = ({ children }) => children;
      export * from '${root}packages/studio-ui/src/components/ai-elements/conversation.tsx';
      export const cn = (...values) => values.filter(Boolean).join(' ');
      export const Badge = ({ children, ...props }) => <span {...props}>{children}</span>;
      export const Button = ({ children, ...props }) => <button {...props}>{children}</button>;
      export const IconButton = ({ children, label, ...props }) => <button aria-label={label} {...props}>{children}</button>;
      export const Input = props => <input {...props}/>;
      export const Textarea = props => <textarea {...props}/>;
      export const Checkbox = ({checked,onCheckedChange,...props}) => <input type="checkbox" checked={Boolean(checked)} onChange={e=>onCheckedChange?.(e.target.checked)} {...props}/>;
      const Box = ({children,...props}) => <div {...props}>{children}</div>;
      export const ResizablePanel = Box, ResizablePanelGroup = Box, ResizableHandle = () => null;
      export const Popover = { Root: ({children}) => <div>{children}</div>, Trigger: ({children}) => children, Portal: ({children}) => children, Content: () => null };
      export const Dialog = ({open,children}) => open ? <div role="dialog">{children}</div> : null;
      export const DialogContent=Box,DialogHeader=Box,DialogFooter=Box,DialogTitle=Box,DialogDescription=Box,Select=Box,SelectTrigger=Box,SelectContent=Box,SelectItem=Box,SelectValue=()=>null;
    `,
    '@dovo/web-ui/conversation': `export * from '${root}packages/web-ui/src/conversation.tsx';`,
  }
  const sendBuilt = await build({
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client';
        import { useState } from 'react';
        import { TaskConversation } from '${root}packages/extension-tasks/src/detail/task-conversation.tsx';
        window.sendHistoryRequests = [];
        window.handleSendHistory = async () => ({ messages: [], turns: [], historyRevision: 0 });
        function makeTurn(i) {
          return {
            messages: [
              { id: 'u' + i, turnId: 't' + i, role: 'user', text: 'Prompt ' + i, createdAt: '2026-01-01T00:00:00Z' },
              { id: 'a' + i, turnId: 't' + i, role: 'assistant', text: 'Answer ' + i, createdAt: '2026-01-01T00:00:01Z' },
            ],
            turn: { id: 't' + i, runId: 'r' + i, assistantId: 'a' + i, status: 'completed', agentId: 'ag', provider: 'codex', model: 'm', startedAt: '2026-01-01T00:00:00Z' },
          };
        }
        window.makeSendTurn = makeTurn;
        function makeTask(id, from, to, historyBefore) {
          const messages = [];
          const turns = [];
          for (let i = from; i <= to; i++) {
            const item = makeTurn(i);
            messages.push(...item.messages);
            turns.push(item.turn);
          }
          return { id, title: id, status: 'review', archived: false, draft: '', files: [], queue: [], messages, turns, historyBefore };
        }
        window.makeSendTask = makeTask;
        function App() {
          const [task, setTask] = useState(() => makeTask('send', 1, 10, undefined));
          window.setSendTask = setTask;
          return <div style={{ height: 700, display: 'flex', flexDirection: 'column' }}><TaskConversation key={task.id} task={task} historyLoaded visible onReview={() => {}} /></div>;
        }
        createRoot(document.getElementById('app')).render(<App />);
      `,
      resolveDir: root,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    format: 'iife',
    platform: 'browser',
    nodePaths: [root + 'packages/studio-ui/node_modules'],
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'send-follow-fixture',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path }) =>
            Object.hasOwn(sendMocks, path) ? { path, namespace: 'mock' } : undefined,
          )
          builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
            contents: sendMocks[path],
            loader: 'tsx',
            resolveDir: root,
          }))
        },
      },
    ],
  })
  const sendPage = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const sendErrors = []
  sendPage.on('pageerror', (error) => sendErrors.push(error.message))
  try {
    await sendPage.setContent(`<style>${css}</style><div id="app"></div>`)
    await sendPage.addScriptTag({ content: sendBuilt.outputFiles[0].text })
    await sendPage.waitForSelector('#message-send-a10')
    await sendPage.waitForFunction(() => {
      const root = document.querySelector('[role=log] > div')
      return root && root.scrollHeight - root.clientHeight - root.scrollTop < 3
    })
    // Scroll up first so escapedFromLock is true before sending.
    await sendPage.locator('[role=log]').hover()
    await sendPage.mouse.wheel(0, -400)
    await sendPage.waitForFunction(() => {
      const root = document.querySelector('[role=log] > div')
      return (
        root &&
        root.scrollHeight - root.clientHeight - root.scrollTop > 300 &&
        !!document.querySelector('button[aria-label="Scroll to latest message"]')
      )
    })
    // Send 11th message: composer animates smaller over multiple frames, startup banner mounts,
    // and live window rolls forward from u1..a10 to u2..u11 (historyBefore='u2').
    await sendPage.evaluate(() => {
      window.sendMessagePending({
        taskId: 'send',
        state: 'sending',
        destination: 'thread',
        message: {
          id: 'u11',
          role: 'user',
          text: '11th prompt',
          createdAt: '2026-01-01T00:11:00Z',
        },
      })
      window.animateComposerShrink()
    })
    await sendPage.waitForTimeout(80)
    await sendPage.evaluate(() => {
      window.setSendTask(() => {
        const next = window.makeSendTask('send', 2, 10, 'u2')
        next.messages.push({
          id: 'u11',
          turnId: 't11',
          role: 'user',
          text: '11th prompt',
          createdAt: '2026-01-01T00:11:00Z',
        })
        next.status = 'running'
        next.runPhase = 'provider'
        return next
      })
    })
    await sendPage.waitForTimeout(220)
    // Assistant reply streams in and unmounts the startup banner (growing viewport height again).
    await sendPage.evaluate(() => {
      window.setSendTask((prev) => ({
        ...prev,
        messages: [
          ...prev.messages,
          {
            id: 'a11',
            turnId: 't11',
            role: 'assistant',
            text: 'Streaming reply\n\n'.repeat(30),
            createdAt: '2026-01-01T00:11:01Z',
          },
        ],
        turns: [
          ...prev.turns,
          {
            id: 't11',
            runId: 'r11',
            assistantId: 'a11',
            status: 'running',
            agentId: 'ag',
            provider: 'codex',
            model: 'm',
            startedAt: '2026-01-01T00:11:01Z',
          },
        ],
      }))
    })
    await sendPage.waitForSelector('#message-send-a11')
    await sendPage.waitForTimeout(100)
    const afterSend = await sendPage.evaluate(() => {
      const root = document.querySelector('[role=log] > div')
      return {
        distFromBottom: Math.round(root.scrollHeight - root.clientHeight - root.scrollTop),
        hasScrollButton: !!document.querySelector('button[aria-label="Scroll to latest message"]'),
        historyRequests: window.sendHistoryRequests.filter((r) => r.path === '/api/tasks/history')
          .length,
        turnCount: document.querySelectorAll('section.studio-chat-turn').length,
        hasFirstTurn: !!document.getElementById('turn-send-u1'),
      }
    })
    assert.equal(
      afterSend.historyRequests,
      0,
      'Rolling from 10 to 11 turns retains visible turns without refetching /api/tasks/history',
    )
    assert.equal(afterSend.turnCount, 11, 'All 11 turns remain mounted after live window rollout')
    assert.equal(afterSend.hasFirstTurn, true, 'First turn remains retained in DOM')
    assert.ok(
      afterSend.distFromBottom < 3,
      `Viewport stayed pinned to bottom through composer shrink animation and streaming (dist=${afterSend.distFromBottom})`,
    )
    assert.equal(
      afterSend.hasScrollButton,
      false,
      'Scroll-to-latest button stays hidden while pinned at bottom',
    )
    // Deliberate manual scroll-up must still detach cleanly after send.
    await sendPage.locator('[role=log]').hover()
    await sendPage.mouse.wheel(0, -300)
    await sendPage.waitForTimeout(100)
    await sendPage.evaluate(() => {
      window.setSendTask((prev) => ({
        ...prev,
        messages: prev.messages.map((message) =>
          message.id === 'a11'
            ? { ...message, text: message.text + '\n\nMore streamed output\n\n'.repeat(20) }
            : message,
        ),
      }))
    })
    await sendPage.waitForTimeout(100)
    const afterDetach = await sendPage.evaluate(() => {
      const root = document.querySelector('[role=log] > div')
      return {
        distFromBottom: Math.round(root.scrollHeight - root.clientHeight - root.scrollTop),
        hasScrollButton: !!document.querySelector('button[aria-label="Scroll to latest message"]'),
      }
    })
    assert.ok(
      afterDetach.distFromBottom > 250,
      `Manual wheel-up remains detached during streaming (dist=${afterDetach.distFromBottom})`,
    )
    assert.equal(afterDetach.hasScrollButton, true, 'Scroll-to-latest button appears when detached')

    // Re-attach by sending a 12th message that creates a same-revision gap (e.g. after a >1MB turn);
    // one bridge history page overlapping a11 must rejoin all 11 retained turns and stay at bottom.
    await sendPage.evaluate(() => {
      window.sendHistoryRequests = []
      let dispatchedPreCommitScroll = false
      window.handleSendHistory = async (body) => {
        if (body.before === 'u12') {
          if (!dispatchedPreCommitScroll) {
            dispatchedPreCommitScroll = true
            // Replay a clamp-to-top scroll event arriving after the fetch resolves
            // but before React commits the updated cursor from setLoaded.
            void Promise.resolve()
              .then(() => Promise.resolve())
              .then(() => {
                document.querySelector('[role=log] > div')?.dispatchEvent(new Event('scroll'))
              })
          }
          return {
            messages: [
              {
                id: 'u11',
                turnId: 't11',
                role: 'user',
                text: '11th prompt',
                createdAt: '2026-01-01T00:11:00Z',
              },
              {
                id: 'a11',
                turnId: 't11',
                role: 'assistant',
                text: 'Streaming reply\n\n'.repeat(30),
                createdAt: '2026-01-01T00:11:01Z',
              },
            ],
            turns: [
              {
                id: 't11',
                runId: 'r11',
                assistantId: 'a11',
                status: 'completed',
                agentId: 'ag',
                provider: 'codex',
                model: 'm',
                startedAt: '2026-01-01T00:11:01Z',
              },
            ],
            before: 'u11',
            historyRevision: 0,
          }
        }
        throw new Error('Unexpected extra history fetch after bridge closed: ' + body.before)
      }
      window.sendMessagePending({
        taskId: 'send',
        state: 'sending',
        destination: 'thread',
        message: {
          id: 'u12',
          role: 'user',
          text: '12th prompt',
          createdAt: '2026-01-01T00:12:00Z',
        },
      })
    })
    await sendPage.waitForTimeout(40)
    // Move u12 through task.queue before draining it into messages (matching runtime preparation),
    // so live.messages=[u12] has zero ID overlap with before.live.messages and triggers gap bridging.
    await sendPage.evaluate(() => {
      window.setSendTask((prev) => ({
        ...prev,
        queue: [
          {
            id: 'u12',
            role: 'user',
            text: '12th prompt',
            createdAt: '2026-01-01T00:12:00Z',
          },
        ],
      }))
    })
    await sendPage.waitForTimeout(40)
    await sendPage.evaluate(() => {
      window.setSendTask((prev) => ({
        ...prev,
        queue: [],
        messages: [
          {
            id: 'u12',
            turnId: 't12',
            role: 'user',
            text: '12th prompt',
            createdAt: '2026-01-01T00:12:00Z',
          },
        ],
        turns: [],
        historyBefore: 'u12',
      }))
    })
    await sendPage.waitForFunction(
      () => document.querySelectorAll('section.studio-chat-turn').length === 12,
    )
    await sendPage.waitForTimeout(100)
    const afterBridge = await sendPage.evaluate(() => {
      const root = document.querySelector('[role=log] > div')
      return {
        distFromBottom: Math.round(root.scrollHeight - root.clientHeight - root.scrollTop),
        hasScrollButton: !!document.querySelector('button[aria-label="Scroll to latest message"]'),
        historyRequests: window.sendHistoryRequests.filter((r) => r.path === '/api/tasks/history')
          .length,
        turnCount: document.querySelectorAll('section.studio-chat-turn').length,
      }
    })
    assert.equal(afterBridge.historyRequests, 1, 'Single bridge page rejoins all retained turns')
    assert.equal(afterBridge.turnCount, 12, 'All 12 turns are present after bridging')
    assert.ok(
      afterBridge.distFromBottom < 3,
      `Viewport stays pinned to bottom after bridge rejoin (dist=${afterBridge.distFromBottom})`,
    )
    assert.equal(afterBridge.hasScrollButton, false)

    // Continuous streaming: manual scroll-up preserves position, returning to bottom or
    // clicking Scroll to latest message restores live auto-scroll.
    await sendPage.evaluate(() => {
      window.setSendTask((prev) => ({
        ...prev,
        status: 'running',
        messages: [
          ...prev.messages,
          {
            id: 'a12',
            turnId: 't12',
            role: 'assistant',
            text: 'Live stream start\n\n'.repeat(25),
            createdAt: '2026-01-01T00:12:01Z',
          },
        ],
        turns: [
          ...prev.turns,
          {
            id: 't12',
            runId: 'r12',
            assistantId: 'a12',
            status: 'running',
            agentId: 'ag',
            provider: 'codex',
            model: 'm',
            startedAt: '2026-01-01T00:12:01Z',
          },
        ],
      }))
    })
    await sendPage.waitForSelector('#message-send-a12')
    await sendPage.waitForFunction(() => {
      const root = document.querySelector('[role=log] > div')
      return root && root.scrollHeight - root.clientHeight - root.scrollTop < 3
    })
    await sendPage.evaluate(() => {
      let chunk = 0
      window.startLiveStream = () => {
        clearInterval(window.__liveStream)
        window.__liveStream = setInterval(() => {
          chunk += 1
          window.setSendTask((prev) => ({
            ...prev,
            messages: prev.messages.map((message) =>
              message.id === 'a12'
                ? { ...message, text: message.text + '\n\nStreamed chunk ' + chunk + '\n\nline' }
                : message,
            ),
          }))
        }, 20)
      }
      window.stopLiveStream = () => clearInterval(window.__liveStream)
      window.startLiveStream()
    })
    try {
      const waitForStreamGrowth = (baseline, delta = 160) =>
        sendPage.waitForFunction(
          (minHeight) => document.querySelector('[role=log] > div').scrollHeight >= minHeight,
          baseline + delta,
        )
      const settleFrames = () =>
        sendPage.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        )
      // 1. Mouse wheel up over a horizontally-scrollable overflow:auto code block detaches cleanly.
      const codeBlock = sendPage.locator('#message-send-a12 [data-code-block]')
      await codeBlock.hover()
      await sendPage.mouse.wheel(0, -350)
      await sendPage.waitForSelector('button[aria-label="Scroll to latest message"]')
      await sendPage.waitForFunction(() => {
        const root = document.querySelector('[role=log] > div')
        return root.scrollHeight - root.clientHeight - root.scrollTop > 200
      })
      await settleFrames()
      const wheelDetached = await sendPage.evaluate(() => {
        const root = document.querySelector('[role=log] > div')
        return { scrollTop: root.scrollTop, scrollHeight: root.scrollHeight }
      })
      await waitForStreamGrowth(wheelDetached.scrollHeight)
      await settleFrames()
      const wheelAfterStream = await sendPage.evaluate(() => {
        const root = document.querySelector('[role=log] > div')
        return {
          scrollTop: root.scrollTop,
          scrollHeight: root.scrollHeight,
          distFromBottom: Math.round(root.scrollHeight - root.clientHeight - root.scrollTop),
          hasScrollButton: !!document.querySelector(
            'button[aria-label="Scroll to latest message"]',
          ),
        }
      })
      assert.ok(
        wheelAfterStream.scrollHeight > wheelDetached.scrollHeight + 100,
        'Streaming continued growing content while detached',
      )
      assert.ok(
        Math.abs(wheelAfterStream.scrollTop - wheelDetached.scrollTop) <= 2,
        `Wheel-up over code block kept scroll position while streaming (${wheelDetached.scrollTop} -> ${wheelAfterStream.scrollTop})`,
      )
      assert.equal(wheelAfterStream.hasScrollButton, true)

      // 2. Manual scroll down to the bottom while streaming (even with a collapsed selection) restores auto-scroll.
      await sendPage.evaluate(() => {
        const root = document.querySelector('[role=log] > div')
        const article = document.getElementById('message-send-a12')
        const range = document.createRange()
        range.setStart(article.firstChild, 0)
        range.collapse(true)
        const selection = window.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        root.scrollTop = root.scrollHeight - root.clientHeight
      })
      await sendPage.waitForFunction(
        () => !document.querySelector('button[aria-label="Scroll to latest message"]'),
      )
      const heightAfterReattach = await sendPage.evaluate(
        () => document.querySelector('[role=log] > div').scrollHeight,
      )
      await waitForStreamGrowth(heightAfterReattach)
      await settleFrames()
      const afterBottomRestore = await sendPage.evaluate(() => {
        const root = document.querySelector('[role=log] > div')
        return {
          scrollHeight: root.scrollHeight,
          distFromBottom: Math.round(root.scrollHeight - root.clientHeight - root.scrollTop),
          hasScrollButton: !!document.querySelector(
            'button[aria-label="Scroll to latest message"]',
          ),
        }
      })
      assert.ok(
        afterBottomRestore.scrollHeight > heightAfterReattach + 100,
        'Streaming kept growing after returning to bottom',
      )
      assert.ok(
        afterBottomRestore.distFromBottom < 3,
        `Returning to bottom restored auto-scroll while streaming (dist=${afterBottomRestore.distFromBottom})`,
      )
      assert.equal(afterBottomRestore.hasScrollButton, false)

      // 3. Scrollbar-style upward scroll (without wheel) while streaming detaches and preserves position.
      const thumbDetached = await sendPage.evaluate(() => {
        const root = document.querySelector('[role=log] > div')
        const target = Math.max(0, root.scrollTop - 420)
        root.scrollTop = target
        return { target, scrollHeight: root.scrollHeight }
      })
      await sendPage.waitForSelector('button[aria-label="Scroll to latest message"]')
      await waitForStreamGrowth(thumbDetached.scrollHeight)
      await settleFrames()
      const thumbAfterStream = await sendPage.evaluate(() => {
        const root = document.querySelector('[role=log] > div')
        return {
          scrollTop: root.scrollTop,
          scrollHeight: root.scrollHeight,
          hasScrollButton: !!document.querySelector(
            'button[aria-label="Scroll to latest message"]',
          ),
        }
      })
      assert.ok(thumbAfterStream.scrollHeight > thumbDetached.scrollHeight + 100)
      assert.ok(
        Math.abs(thumbAfterStream.scrollTop - thumbDetached.target) <= 2,
        `Scrollbar-style upward scroll kept position while streaming (${thumbDetached.target} -> ${thumbAfterStream.scrollTop})`,
      )
      assert.equal(thumbAfterStream.hasScrollButton, true)

      // 3b. Passive overflow-anchor growth above a detached reader must not restore auto-scroll.
      const beforeAnchorGrowth = await sendPage.evaluate(
        () => document.querySelector('[role=log] > div').scrollHeight,
      )
      await sendPage.evaluate(() => {
        window.setSendTask((prev) => ({
          ...prev,
          messages: prev.messages.map((message) =>
            message.id === 'a1'
              ? { ...message, text: message.text + '\n\nExpanded earlier turn\n\n'.repeat(25) }
              : message,
          ),
        }))
      })
      await waitForStreamGrowth(beforeAnchorGrowth, 400)
      await settleFrames()
      const afterAnchorShift = await sendPage.evaluate(() => {
        const root = document.querySelector('[role=log] > div')
        return {
          distFromBottom: Math.round(root.scrollHeight - root.clientHeight - root.scrollTop),
          hasScrollButton: !!document.querySelector(
            'button[aria-label="Scroll to latest message"]',
          ),
        }
      })
      assert.ok(
        afterAnchorShift.distFromBottom > 400,
        `Passive growth above detached reader kept auto-scroll paused (dist=${afterAnchorShift.distFromBottom})`,
      )
      assert.equal(afterAnchorShift.hasScrollButton, true)

      // 4. Clicking Scroll to latest message during active streaming restores auto-scroll.
      await sendPage.getByRole('button', { name: 'Scroll to latest message' }).click()
      await sendPage.waitForFunction(() => {
        const root = document.querySelector('[role=log] > div')
        return (
          root &&
          root.scrollHeight - root.clientHeight - root.scrollTop < 3 &&
          !document.querySelector('button[aria-label="Scroll to latest message"]')
        )
      })
      const heightAfterLatest = await sendPage.evaluate(
        () => document.querySelector('[role=log] > div').scrollHeight,
      )
      await waitForStreamGrowth(heightAfterLatest)
      await settleFrames()
      const afterLatestStream = await sendPage.evaluate(() => {
        const root = document.querySelector('[role=log] > div')
        return {
          scrollHeight: root.scrollHeight,
          distFromBottom: Math.round(root.scrollHeight - root.clientHeight - root.scrollTop),
          hasScrollButton: !!document.querySelector(
            'button[aria-label="Scroll to latest message"]',
          ),
        }
      })
      assert.ok(afterLatestStream.scrollHeight > heightAfterLatest + 100)
      assert.ok(
        afterLatestStream.distFromBottom < 3,
        `Clicking Scroll to latest message kept following live stream (dist=${afterLatestStream.distFromBottom})`,
      )
      assert.equal(afterLatestStream.hasScrollButton, false)

      // 5. Keyboard PageUp from a focused non-editable button inside the thread detaches during
      // streaming, and End restores auto-scroll.
      await sendPage.locator('#message-send-a12 [data-msg-action]').focus()
      const heightBeforeKeyDetach = await sendPage.evaluate(
        () => document.querySelector('[role=log] > div').scrollHeight,
      )
      await sendPage.keyboard.press('PageUp')
      await sendPage.waitForSelector('button[aria-label="Scroll to latest message"]')
      await waitForStreamGrowth(heightBeforeKeyDetach)
      await settleFrames()
      const afterKeyDetach = await sendPage.evaluate(() => {
        const root = document.querySelector('[role=log] > div')
        return {
          distFromBottom: Math.round(root.scrollHeight - root.clientHeight - root.scrollTop),
          hasScrollButton: !!document.querySelector(
            'button[aria-label="Scroll to latest message"]',
          ),
        }
      })
      assert.ok(
        afterKeyDetach.distFromBottom > 150,
        `Keyboard PageUp detached while streaming (dist=${afterKeyDetach.distFromBottom})`,
      )
      assert.equal(afterKeyDetach.hasScrollButton, true)
      await sendPage.keyboard.press('End')
      await sendPage.waitForFunction(() => {
        const root = document.querySelector('[role=log] > div')
        return (
          root &&
          root.scrollHeight - root.clientHeight - root.scrollTop < 3 &&
          !document.querySelector('button[aria-label="Scroll to latest message"]')
        )
      })
      const heightAfterEnd = await sendPage.evaluate(
        () => document.querySelector('[role=log] > div').scrollHeight,
      )
      await waitForStreamGrowth(heightAfterEnd)
      await settleFrames()
      const afterEndStream = await sendPage.evaluate(() => {
        const root = document.querySelector('[role=log] > div')
        return {
          scrollHeight: root.scrollHeight,
          distFromBottom: Math.round(root.scrollHeight - root.clientHeight - root.scrollTop),
          hasScrollButton: !!document.querySelector(
            'button[aria-label="Scroll to latest message"]',
          ),
        }
      })
      assert.ok(afterEndStream.scrollHeight > heightAfterEnd + 100)
      assert.ok(
        afterEndStream.distFromBottom < 3,
        `Keyboard End restored auto-scroll while streaming (dist=${afterEndStream.distFromBottom})`,
      )
      assert.equal(afterEndStream.hasScrollButton, false)
    } finally {
      await sendPage.evaluate(() => window.stopLiveStream?.())
    }
    assert.deepEqual(sendErrors, [])
  } finally {
    await sendPage.close()
  }
}
