import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'
import { createServer } from 'vite-plus'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const vite = await createServer({
  configFile: false,
  root,
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0 },
  plugins: [
    {
      name: 'fixture',
      configureServer(server) {
        server.middlewares.use('/terminal-check', (_req, res) => {
          res.setHeader('Content-Type', 'text/html')
          res.end('<div id="app"></div>')
        })
      },
    },
  ],
})
await vite.listen()
const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
const built = await bundleBrowser(
  {
    stdin: {
      contents: `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {TerminalPane} from './packages/extension-tasks/src/terminal/terminal-pane';
import {TerminalDock} from './packages/extension-tasks/src/terminal/terminal-dock';
import {Group,Panel} from 'react-resizable-panels';
const node=createRoot(document.getElementById('app'));
function ScopedPane({anchor}) {return <div data-workspace-anchor={anchor} style={{height:380}}><TerminalPane taskId="studio:terminals" focusId={anchor} sessionScopeId={anchor} autoCreate={false} onClose={()=>{}} onNewSession={()=>window.newWorkspaceRequests.push(anchor)} onSessionsClosed={ids=>{window.closedEvents.push({anchor,ids});if(ids.includes(anchor)){window.hiddenAnchors.push(anchor);window.render()}}}/></div>}
function ThreadTerminal() {
  const [side,setSide]=useState('bottom');
  const [bottom,setBottom]=useState(null);
  const [right,setRight]=useState(null);
  return <>
    <Group orientation="vertical" style={{height:'100vh'}}>
      <Panel defaultSize="60%"><div>Conversation</div></Panel>
      <Panel id="terminal" defaultSize="40%"><div ref={setBottom} data-terminal-dock="bottom" className="h-full"/></Panel>
    </Group>
    <div ref={setRight} data-terminal-dock="right" hidden={side!=='right'} style={{position:'fixed',right:0,top:0,width:440,height:'100vh'}}/>
    <TerminalDock target={side==='bottom'?bottom:right} dock={{side,onMove:()=>setSide(side==='bottom'?'right':'bottom')}} taskId={window.taskId??"task"} focusId={window.focusId??"session"} onOpenFile={file=>window.openedFiles.push(file)} onClose={()=>{}} onAddSelection={(taskId,text)=>window.insertions.push({taskId,text})}/>
  </>;
}
window.render=()=>node.render(window.mounted===false?null:window.twoScopes?<div>{(window.scopeAnchors??['scope-a','scope-b']).filter(id=>!window.hiddenAnchors.includes(id)).map(anchor=><ScopedPane key={anchor} anchor={anchor}/>)}</div>:<ThreadTerminal/>);window.render();`,
      loader: 'tsx',
      resolveDir: root,
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    format: 'iife',
    platform: 'browser',
    define: {
      'import.meta.url': JSON.stringify(`${origin}/packages/terminal/src/browser/terminal.ts`),
    },
    nodePaths: [
      root + '/packages/extension-tasks/node_modules',
      root + '/packages/studio-ui/node_modules',
      root + '/node_modules',
    ],
  },
  [
    {
      path: '@dovo/terminal',
      contents: `import {BrowserTerminal as Base} from '${root}/packages/terminal/src/browser/terminal';
export const openElectronTerminalPort=async()=>undefined;
export {terminalDropPaths} from '${root}/packages/terminal/src/browser/drop';
export class BrowserTerminal extends Base {
constructor(options){super({...options,renderer:'canvas2d'});window.terminals.push(this)}
async connect(url,signal,opened){await this.ready;const channel=new MessageChannel();const socket=this.socket=new WebSocket(url);channel.port1.onmessage=event=>{if(typeof event.data==='string')socket.send(event.data);else if(event.data.type==='close')socket.close()};channel.port1.start();socket.onopen=()=>channel.port1.postMessage({type:'open'});socket.onmessage=event=>channel.port1.postMessage({type:'data',data:event.data});socket.onclose=()=>channel.port1.postMessage({type:'close',message:'Closed'});try{await super.connect(url,signal,opened,channel.port2)}finally{channel.port1.close();socket.close()}}
scrollToTop(){this.post({type:'scroll',lines:-Infinity})}
}`,
    },
    {
      path: '@dovo/studio-core/state',
      contents: `export {useState as useApplicationState} from 'react';`,
    },
    {
      path: '@dovo/studio-core',
      contents: `
export const canChangeTaskCheckout=()=>false;
export const responses={terminal:{},ticket:{}};
export const useWorkspace=()=>window.runtime;
export const useAppPreferences=()=>({terminalFontFamily:'monospace',terminalFontSize:12});
export const updateAppPreferences=()=>{};
export const isNotificationMuted=()=>false;
export const useStudioTheme=()=>({card:'#101113',foreground:'#eeeeee',primary:'#eeeeee',background:'#101113'});
export const statusColors=()=>({info:'#60a5fa',success:'#34d399',warning:'#fbbf24',error:'#f87171',done:'#c084fc'});
export const useResolvedTheme=()=> 'dark';
export const systemMonoFont='monospace'; export const fontStack=()=> 'monospace';
export const terminalInputFrames=data=>[{type:'input',data}];
export const startSocketHeartbeat=()=>({stop(){},receive(){}});
export const isPermanentTerminalError=()=>false;
export const startReconnecting=(connect,onError)=>{const controller=new AbortController();connect(controller.signal,()=>{}).catch(onError);return {stop:()=>controller.abort(),restart(){}}};`,
    },
    {
      path: '@dovo/studio-ui',
      contents: `
export const ErrorBoundary=({children})=>children;
export * from '${root}/packages/studio-ui/src/components/ui/dialog';
export * as ContextMenu from '${root}/packages/studio-ui/src/components/ui/context-menu';
export * as DropdownMenu from '${root}/packages/studio-ui/src/components/ui/dropdown-menu';
export const Tooltip=({children})=><>{children}</>;export const TooltipTrigger=({children})=>children;export const TooltipContent=()=>null;
export const cn=(...parts)=>parts.filter(Boolean).join(' ');
export const Input=props=><input {...props}/>;
export const Checkbox=({checked,onCheckedChange,...props})=><input type="checkbox" checked={!!checked} onChange={event=>onCheckedChange?.(event.target.checked)} {...props}/>;
export const Button=({children,variant,size,...props})=><button {...props}>{children}</button>;
export const IconButton=({label,children,...props})=><button aria-label={label} {...props}>{children}</button>;
export const ChoicePicker=({children,onValueChange,...props})=><select {...props} onChange={event=>onValueChange(event.target.value)}>{children}</select>;`,
    },
  ],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 160 } })
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error('Browser error:', error.message)
  })
  await page.route('**/packages/terminal/src/browser/terminal.worker.ts', (route) =>
    route.continue({ url: route.request().url() + '?worker_file&type=module' }),
  )
  await page.goto(`${origin}/terminal-check`)
  const assets = root + '/apps/desktop/dist/assets'
  for (const file of (await readdir(assets)).filter((file) => file.endsWith('.css')))
    await page.addStyleTag({ content: await readFile(assets + '/' + file, 'utf8') })
  await page.addStyleTag({
    content: await readFile(root + '/packages/terminal/src/browser/styles.css', 'utf8'),
  })
  await page.evaluate(() => {
    window.sockets = []
    window.terminals = []
    window.openedFiles = []
    window.insertions = []
    window.copied = []
    window.clipboardReads = 0
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          if (window.clipboardError) throw new Error('Clipboard permission denied')
          window.copied.push(text)
        },
        readText: async () => {
          window.clipboardReads++
          if (window.clipboardError) throw new Error('Clipboard permission denied')
          if (window.holdClipboard)
            return new Promise((resolve) => {
              window.finishClipboard = resolve
            })
          return 'pasted command'
        },
      },
    })
    window.created = 0
    window.runtime = {
      connected: true,
      connection: { address: 'http://runtime.local', token: 'test' },
      workspace: { tasks: [{ id: 'task', execution: 'local' }], repositories: [] },
      snapshot: { terminals: [{ id: 'session', taskId: 'task', title: 'Shell' }] },
      activeRuntimeId: 'fixture',
      runtimes: [
        {
          profile: {
            id: 'fixture',
            name: 'Build computer',
            connection: { address: 'http://runtime.local', token: 'test' },
          },
        },
      ],
      refreshRuntime: async () => {},
      request: async (path, input) => {
        if (path === '/api/terminals/update') {
          window.renames ??= []
          window.renames.push(input)
          if (window.holdRename)
            await new Promise((resolve) => {
              window.finishRename = resolve
            })
          if (window.failRename) throw Error('Rename failed')
          const terminal = window.runtime.snapshot.terminals.find((t) => t.id === input.id)
          Object.assign(terminal, { customTitle: input.title, title: input.title ?? 'Shell' })
          window.render()
          return terminal
        }
        if (path === '/api/terminals') {
          const session = {
            id: 'session-' + ++window.created,
            taskId: 'task',
            title: 'Shell ' + window.created,
          }
          window.runtime.snapshot = { terminals: [...window.runtime.snapshot.terminals, session] }
          window.render()
          return session
        }
        if (path === '/api/terminals/close') {
          window.closes ??= []
          window.closes.push({ id: input.id, address: window.runtime.connection.address })
          if (window.holdClose)
            await new Promise((resolve) => {
              window.finishClose = resolve
            })
          if (window.failClose) throw new Error('Close rejected')
          window.runtime.snapshot = {
            terminals: window.runtime.snapshot.terminals.filter(
              (session) => session.id !== input.id,
            ),
          }
          window.render()
          return { ok: true }
        }
        if (path === '/api/terminals/file') return { taskId: 'task', path: input.path }
        return { ticket: 'fixture' }
      },
    }
    window.WebSocket = class {
      static OPEN = 1
      readyState = 1
      sent = []
      constructor() {
        window.sockets.push(this)
        setTimeout(() => {
          this.onopen?.()
          this.onmessage?.({
            data: Array.from({ length: 1000 }, (_, i) => 'output ' + i + '\r\n').join(''),
          })
        }, 0)
      }
      send(value) {
        this.sent.push(JSON.parse(value))
      }
      close() {
        this.readyState = 3
      }
    }
  })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const terminal = page.getByRole('region', { name: 'Terminal', exact: true })
  await terminal.locator('.dovo-terminal-canvas').waitFor()
  await terminal.getByText('Build computer · Project · Primary checkout', { exact: true }).waitFor()
  await page.waitForFunction(() =>
    window.sockets[0]?.sent.some((message) => message.type === 'resize'),
  )
  const canvas = await terminal.locator('.dovo-terminal-canvas').elementHandle()
  assert.ok(canvas)
  for (const side of ['right', 'bottom']) {
    await terminal.getByRole('button', { name: `Move terminal to ${side} pane` }).click()
    await page
      .locator(`[data-terminal-dock="${side}"]`)
      .getByRole('region', { name: 'Terminal', exact: true })
      .waitFor()
    assert.equal(
      await canvas.evaluate(
        (node, dock) =>
          node.closest('[data-terminal-dock]')?.getAttribute('data-terminal-dock') === dock,
        side,
      ),
      true,
      'The same terminal canvas moves with the pane',
    )
    assert.deepEqual(
      await page.evaluate(() => [window.sockets.length, window.terminals.length]),
      [1, 1],
      'Docking retains the open connection and renderer',
    )
    assert.equal(
      await terminal
        .getByRole('button', { name: /^Move terminal to (bottom|right) pane$/ })
        .evaluate((button) => button.ownerDocument.activeElement === button),
      true,
      'Docking restores focus to the same action',
    )
  }
  await canvas.dispose()
  const header = terminal.locator('header')
  const before = await header.boundingBox()
  const screen = await terminal.locator('.dovo-terminal-canvas').boundingBox()
  await page.mouse.move(screen.x + screen.width / 2, screen.y + screen.height / 2)
  await page.mouse.wheel(0, -10000)
  await page.waitForTimeout(200)
  await page.mouse.wheel(0, 20000)
  await page.waitForTimeout(300)
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.wheel(0, 20000)
  await page.waitForTimeout(300)
  assert.deepEqual(
    await header.boundingBox(),
    before,
    'Terminal tab bar stays fixed at the bottom of scrollback',
  )
  const scrolls = await terminal.evaluate((element) => {
    const result = []
    for (let parent = element; parent; parent = parent.parentElement)
      if (parent.scrollTop) result.push({ tag: parent.tagName, scrollTop: parent.scrollTop })
    return result
  })
  assert.deepEqual(scrolls, [], 'Terminal output does not scroll its containing panel or page')
  await page.setViewportSize({ width: 1000, height: 360 })
  await page.waitForFunction(() => window.terminals[0].viewport.rows > 2)
  const selectionScreen = await terminal.locator('.dovo-terminal-canvas').boundingBox()
  const metrics = await page.evaluate(() => window.terminals[0].viewport.metrics)
  const selectionY = selectionScreen.y + metrics.cellHeight / 2
  await page.mouse.move(selectionScreen.x + metrics.cellWidth / 2, selectionY)
  await page.mouse.down()
  await page.mouse.move(selectionScreen.x + metrics.cellWidth * 6.5, selectionY, { steps: 8 })
  await page.mouse.up()
  await terminal.getByRole('button', { name: 'Add selection to message' }).click()
  const [selection] = await page.evaluate(() => window.insertions)
  assert.equal(selection.taskId, 'task')
  assert.match(selection.text, /output/)
  const openMenu = async () => {
    await terminal
      .locator('.dovo-terminal-canvas')
      .click({ button: 'right', position: { x: 5, y: 5 } })
    await page.getByRole('menuitem', { name: 'Jump to latest', exact: true }).waitFor()
  }
  await openMenu()
  await page.getByRole('menuitem', { name: 'Copy', exact: true }).click()
  await page.waitForFunction(() => window.copied.length === 1)
  assert.match(await page.evaluate(() => window.copied[0]), /output/)
  await openMenu()
  await page.getByRole('menuitem', { name: 'Paste', exact: true }).click()
  await page.waitForFunction(() =>
    window.sockets[0].sent.some(
      (frame) => frame.type === 'input' && frame.data === 'pasted command',
    ),
  )
  await openMenu()
  await page.getByRole('menuitem', { name: 'Select all', exact: true }).click()
  await openMenu()
  await page.getByRole('menuitem', { name: 'Copy', exact: true }).click()
  await page.waitForFunction(() => window.copied.length === 2)
  assert.match(await page.evaluate(() => window.copied[1]), /output 0\r?\noutput 1/)
  await openMenu()
  await page.getByRole('menuitem', { name: 'Add selection to message', exact: true }).click()
  await page.waitForFunction(() => window.insertions.length === 2)
  await page.evaluate(() => window.terminals[0].scrollToTop())
  await page.waitForFunction(() => window.terminals[0].viewport.top === 0)
  await openMenu()
  await page.getByRole('menuitem', { name: 'Jump to latest', exact: true }).click()
  await page.waitForFunction(() => {
    const viewport = window.terminals[0].viewport
    return viewport.top === viewport.history && viewport.history > 0
  })
  await page.evaluate(() => {
    window.clipboardError = true
  })
  await openMenu()
  await page.getByRole('menuitem', { name: 'Paste', exact: true }).click()
  await terminal.getByRole('alert').filter({ hasText: 'Clipboard permission denied' }).waitFor()
  await page.evaluate(() => {
    window.clipboardError = false
    window.holdClipboard = true
  })
  await openMenu()
  await page.getByRole('menuitem', { name: 'Paste', exact: true }).click()
  await page.waitForFunction(() => !!window.finishClipboard)
  await page.evaluate(() => {
    window.runtime = {
      ...window.runtime,
      connection: { address: 'http://other-runtime.local', token: 'other' },
    }
    window.render()
  })
  await page.waitForFunction(() => window.sockets.length === 2)
  await page.evaluate(() => {
    window.finishClipboard('must not reach another computer')
  })
  await openMenu()
  // macOS right-click can select the word under the pointer. Exercise the empty-selection
  // state explicitly instead of depending on platform-specific pointer selection behavior.
  await page.evaluate(() => window.terminals.at(-1).clearSelection())
  await page
    .getByRole('menuitem', { name: 'Copy', exact: true })
    .and(page.locator('[data-disabled]'))
    .waitFor()
  assert.equal(
    await page.getByRole('menuitem', { name: 'Copy', exact: true }).getAttribute('data-disabled'),
    '',
    'Copy is unavailable without a selection',
  )
  assert.equal(
    await page.evaluate(() =>
      window.sockets
        .flatMap((socket) => socket.sent)
        .some((frame) => frame.data === 'must not reach another computer'),
    ),
    false,
  )
  await page.keyboard.press('Escape')
  const beforeOffline = await terminal.locator('canvas').first().boundingBox()
  await page.evaluate(() => {
    window.runtime = { ...window.runtime, connected: false, snapshot: null }
    window.render()
  })
  await terminal
    .getByRole('status')
    .filter({ hasText: 'Computer offline · Input unavailable' })
    .waitFor()
  assert.deepEqual(await terminal.locator('canvas').first().boundingBox(), beforeOffline)
  await openMenu()
  assert.equal(
    await page.getByRole('menuitem', { name: 'Paste', exact: true }).getAttribute('data-disabled'),
    '',
  )
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    window.runtime = {
      ...window.runtime,
      connected: true,
      snapshot: {
        terminals: [{ id: 'session', taskId: 'task', title: 'Shell', exited: true, exitCode: 2 }],
      },
    }
    window.render()
  })
  await terminal.getByRole('status').filter({ hasText: 'Process exited (2)' }).waitFor()
  await openMenu()
  assert.equal(
    await page.getByRole('menuitem', { name: 'Paste', exact: true }).getAttribute('data-disabled'),
    '',
  )
  await page.keyboard.press('Escape')
  const readOnlyInputs = await page.evaluate(
    () => window.sockets.at(-1).sent.filter((frame) => frame.type === 'input').length,
  )
  await terminal.locator('textarea').focus()
  await page.keyboard.type('must not write')
  await page.evaluate(() => window.terminals.at(-1).paste('nor paste'))
  await page.waitForTimeout(50)
  assert.equal(
    await page.evaluate(
      () => window.sockets.at(-1).sent.filter((frame) => frame.type === 'input').length,
    ),
    readOnlyInputs,
    'Exited sessions reject typing and direct paste',
  )
  await page.evaluate(() => {
    window.runtime = {
      ...window.runtime,
      snapshot: { terminals: [{ id: 'session', taskId: 'task', title: 'Shell' }] },
    }
    window.render()
  })
  const inputsBeforeTyping = await page.evaluate(
    () => window.sockets.at(-1).sent.filter((message) => message.type === 'input').length,
  )
  await terminal.locator('textarea').focus()
  await page.keyboard.type('pwd')
  await page.waitForFunction(
    (count) =>
      window.sockets.at(-1).sent.filter((message) => message.type === 'input').length > count,
    inputsBeforeTyping,
  )
  const beforeControls = await page.evaluate(() => window.runtime.snapshot.terminals.length)
  await page.keyboard.press('Control+d')
  await page.keyboard.press('Control+w')
  await page.keyboard.press('Control+n')
  await page.keyboard.press('Control+v')
  await page.waitForFunction(() =>
    ['\u0004', '\u0017', '\u000e', '\u0016'].every((data) =>
      window.sockets.at(-1).sent.some((frame) => frame.type === 'input' && frame.data === data),
    ),
  )
  assert.equal(
    await page.evaluate(() => window.runtime.snapshot.terminals.length),
    beforeControls,
    'Shell control keys do not split or close terminals',
  )
  await page.setViewportSize({ width: 600, height: 420 })
  await page.waitForTimeout(300)
  assert.ok((await header.boundingBox()).y >= 0, 'Tab bar remains visible after resizing')
  await page.setViewportSize({ width: 1200, height: 850 })
  const enginesBeforeRename = await page.evaluate(() => window.terminals.length)
  const socketsBeforeRename = await page.evaluate(() => window.sockets.length)
  await terminal.getByRole('button', { name: 'Rename Shell', exact: true }).click()
  const renameDialog = page.getByRole('dialog', { name: 'Rename terminal', exact: true })
  const titleInput = renameDialog.getByRole('textbox', { name: 'Terminal title' })
  await titleInput.fill('   ')
  assert.equal(
    await renameDialog.getByRole('button', { name: 'Save', exact: true }).isDisabled(),
    true,
  )
  await titleInput.fill('  Build server  ')
  await page.evaluate(() => {
    window.failRename = true
  })
  await renameDialog.getByRole('button', { name: 'Save', exact: true }).click()
  await renameDialog.getByRole('alert').filter({ hasText: 'Rename failed' }).waitFor()
  assert.equal(await titleInput.inputValue(), '  Build server  ', 'Failed save keeps the name')
  await page.evaluate(() => {
    window.failRename = false
    window.holdRename = true
  })
  await renameDialog.getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForFunction(() => !!window.finishRename)
  assert.equal(
    await renameDialog.getByRole('button', { name: 'Save', exact: true }).isDisabled(),
    true,
  )
  assert.equal(
    await renameDialog.getByRole('button', { name: 'Cancel', exact: true }).isDisabled(),
    true,
  )
  await page.evaluate(() => {
    window.holdRename = false
    window.finishRename()
  })
  await renameDialog.waitFor({ state: 'detached' })
  await terminal.getByRole('button', { name: 'Build server', exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.renames), [
    { id: 'session', title: 'Build server' },
    { id: 'session', title: 'Build server' },
  ])
  assert.equal(
    await page.evaluate(() => window.terminals.length),
    enginesBeforeRename,
    'Rename keeps the terminal engine',
  )
  assert.equal(
    await page.evaluate(() => window.sockets.length),
    socketsBeforeRename,
    'Rename keeps the shell connection',
  )
  await terminal.getByRole('button', { name: 'Rename Build server', exact: true }).click()
  await renameDialog.getByRole('button', { name: 'Use automatic title', exact: true }).click()
  await renameDialog.waitFor({ state: 'detached' })
  await terminal.getByRole('button', { name: 'Shell', exact: true }).waitFor()
  const split = terminal.getByRole('button', {
    name: 'Split terminal left/right (Ctrl+Shift+D, max 4 panes)',
    exact: true,
  })
  await split.click()
  await terminal.locator('.dovo-terminal-canvas:visible').nth(1).waitFor()
  await terminal.getByRole('button', { name: 'Rename Shell 1 pane', exact: true }).click()
  await titleInput.fill('Tests')
  await renameDialog.getByRole('button', { name: 'Save', exact: true }).click()
  await renameDialog.waitFor({ state: 'detached' })
  await terminal.getByRole('button', { name: 'Rename Tests pane', exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.renames.at(-1)), {
    id: 'session-1',
    title: 'Tests',
  })
  await terminal.locator('[data-terminal-session="session"]').click()
  await terminal.getByRole('button', { name: 'Next pane', exact: true }).click()
  await page.waitForFunction(
    () =>
      document.activeElement.closest('[data-terminal-session]')?.dataset.terminalSession ===
      'session-1',
  )
  await terminal.getByRole('button', { name: 'Stack panes', exact: true }).click()
  await terminal.getByRole('button', { name: 'Side by side', exact: true }).waitFor()
  await terminal.locator('[data-terminal-session="session-1"] textarea').focus()
  await page.keyboard.press('Control+Shift+d')
  await terminal.locator('.dovo-terminal-canvas:visible').nth(2).waitFor()
  await terminal.locator('[data-terminal-session="session-2"] textarea').focus()
  await page.keyboard.press('Control+Shift+e')
  await terminal.locator('.dovo-terminal-canvas:visible').nth(3).waitFor()
  assert.equal(await split.isDisabled(), true, 'Split cap prevents fifth pane')
  assert.equal(
    await terminal.getByRole('button', { name: 'New terminal session', exact: true }).isEnabled(),
    true,
  )
  assert.deepEqual(
    await terminal
      .locator('[data-terminal-session]:visible')
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.terminalSession)),
    ['session', 'session-1', 'session-2', 'session-3'],
  )
  await page.evaluate(() => {
    window.focusId = ''
    window.mounted = false
    window.render()
  })
  await terminal.waitFor({ state: 'detached' })
  await page.evaluate(() => {
    window.mounted = true
    window.render()
  })
  await terminal.locator('.dovo-terminal-canvas:visible').nth(3).waitFor()
  await terminal.getByRole('button', { name: 'Side by side', exact: true }).waitFor()
  await page.waitForFunction(
    () =>
      document.activeElement.closest('[data-terminal-session]')?.dataset.terminalSession ===
      'session-3',
  )
  await page.keyboard.press('Control+Shift+w')
  await page.getByRole('dialog').waitFor()
  assert.equal(await page.evaluate(() => window.runtime.snapshot.terminals.length), 4)
  assert.equal(
    await page
      .getByRole('button', { name: 'Cancel', exact: true })
      .evaluate((el) => el === document.activeElement),
    true,
  )
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.waitForFunction(
    () =>
      document.activeElement.closest('[data-terminal-session]')?.dataset.terminalSession ===
      'session-3',
  )
  await page.keyboard.press('Control+Shift+w')
  // A focus change after opening must not change the captured close target.
  await page.evaluate(() => {
    window.focusId = 'session-1'
    window.render()
  })
  await page.getByRole('button', { name: 'Close terminal', exact: true }).click()
  await page.waitForFunction(() => window.runtime.snapshot.terminals.length === 3)
  await page.waitForFunction(
    () =>
      document.activeElement.closest('[data-terminal-session]')?.dataset.terminalSession ===
      'session',
  )
  await page.evaluate(() => {
    window.focusId = 'session-2'
    window.render()
  })
  await page.waitForFunction(
    () =>
      document.activeElement.closest('[data-terminal-session]')?.dataset.terminalSession ===
      'session-2',
  )
  await terminal.getByRole('button', { name: 'New terminal session', exact: true }).click()
  await page.waitForFunction(
    () =>
      document.activeElement.closest('[data-terminal-session]')?.dataset.terminalSession ===
      'session-4',
  )
  await terminal.getByRole('button', { name: 'Close terminal tab 2', exact: true }).click()
  await page.getByRole('button', { name: 'Close terminal', exact: true }).click()
  await page.waitForFunction(
    () =>
      document.activeElement.closest('[data-terminal-session]')?.dataset.terminalSession ===
      'session',
  )
  const path = 'src/' + 'long/'.repeat(30) + 'file.ts'
  await page.evaluate((path) => {
    const term = window.terminals.find((term) =>
      term.element.closest('[data-terminal-session="session"]'),
    )
    term.socket.onmessage({ data: '\x1bc界 ' + path + ':12:3' })
  }, path)
  await page.waitForFunction(() =>
    window.terminals
      .find((term) => term.element.closest('[data-terminal-session="session"]'))
      .viewport?.lines.some((line) => line.text.includes('src/')),
  )
  const point = await page.evaluate(() => {
    const term = window.terminals.find((term) =>
        term.element.closest('[data-terminal-session="session"]'),
      ),
      viewport = term.viewport,
      rect = term.canvas.getBoundingClientRect()
    return {
      x: rect.x + 4.5 * viewport.metrics.cellWidth,
      y: rect.y + viewport.metrics.cellHeight / 2,
    }
  })
  await page.keyboard.down('Control')
  await page.mouse.click(point.x, point.y)
  await page.keyboard.up('Control')
  await page.waitForFunction(() => window.openedFiles.length === 1)
  assert.deepEqual(await page.evaluate(() => window.openedFiles[0]), { path, line: 12, column: 3 })
  await terminal.getByRole('button', { name: 'Close terminal tab 1', exact: true }).click()
  await page.getByRole('heading', { name: 'Close 3 terminal panes?' }).waitFor()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await terminal.getByRole('button', { name: 'Close terminal tab 1', exact: true }).click()
  const beforeScope = await page.evaluate(() => window.closes.length)
  await page.evaluate(() => {
    window.runtime = {
      ...window.runtime,
      connection: { ...window.runtime.connection, token: 'third' },
    }
    window.render()
  })
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.closes.length), beforeScope)
  await terminal.getByRole('button', { name: 'Close terminal tab 1', exact: true }).click()
  await page.evaluate(() => {
    window.taskId = 'other-task'
    window.render()
  })
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.closes.length), beforeScope)
  await page.evaluate(() => {
    window.taskId = 'task'
    window.render()
  })
  await terminal.getByRole('button', { name: 'Close terminal tab 1', exact: true }).click()
  await page.evaluate(() => {
    window.failClose = true
  })
  await page.getByRole('button', { name: 'Close terminal panes', exact: true }).click()
  await terminal.getByRole('alert').filter({ hasText: 'Close rejected' }).waitFor()
  await page.waitForFunction(() => !!document.activeElement.closest('[data-terminal-session]'))
  await page.evaluate(() => {
    window.failClose = false
    window.holdClose = true
  })
  await terminal.getByRole('button', { name: 'Close terminal tab 1', exact: true }).click()
  await page.getByRole('button', { name: 'Close terminal panes', exact: true }).click()
  await page.waitForFunction(() => !!window.finishClose)
  await terminal.locator('textarea').first().focus()
  await page.keyboard.press('Control+Shift+w')
  assert.equal(
    await page.getByRole('dialog').count(),
    0,
    'Pending request cannot open another confirmation',
  )
  await page.evaluate(() => {
    const original = window.runtime.request
    window.replacementCalls = 0
    window.replacementReads = 0
    window.runtime = {
      ...window.runtime,
      request: (...args) => {
        if (args[0] === '/api/terminals/close') window.replacementCalls++
        else window.replacementReads++
        return original(...args)
      },
    }
    window.render()
  })
  await page.waitForFunction(() => window.replacementReads > 0)
  await page.evaluate(() => {
    window.holdClose = false
    window.finishClose()
  })
  await page.waitForFunction(() => window.runtime.snapshot.terminals.length === 2)
  assert.equal(
    await page.evaluate(() => window.replacementCalls),
    0,
    'Scope change stops remaining group requests',
  )
  await terminal.getByRole('button', { name: 'Close terminal tab 1', exact: true }).click()
  await page.getByRole('heading', { name: 'Close 2 terminal panes?' }).waitFor()
  await page.getByRole('button', { name: 'Close terminal panes', exact: true }).click()
  await page.waitForFunction(() => window.runtime.snapshot.terminals.length === 0)
  assert.equal(await page.evaluate(() => window.replacementCalls), 2)
  await page.evaluate(() => {
    window.taskId = 'studio:terminals'
    window.focusId = 'workspace-shell'
    window.runtime.workspace = {
      tasks: [],
      repositories: [{ id: 'workspace-project', name: 'Standalone project' }],
    }
    window.runtime.snapshot = {
      terminals: [
        {
          id: 'workspace-shell',
          taskId: window.taskId,
          repositoryId: 'workspace-project',
          title: 'Standalone shell',
          exited: false,
        },
      ],
    }
    window.workspaceCreates = []
    const request = window.runtime.request
    window.runtime.request = async (path, input) => {
      if (path !== '/api/terminals/workspace') return request(path, input)
      window.workspaceCreates.push(input)
      const session = {
        id: 'workspace-split',
        taskId: window.taskId,
        repositoryId: window.runtime.snapshot.terminals.find(
          (session) => session.id === input.sourceTerminalId,
        )?.repositoryId,
        title: 'Standalone split',
        exited: false,
      }
      window.runtime.snapshot = { terminals: [...window.runtime.snapshot.terminals, session] }
      window.render()
      return session
    }
    window.render()
  })
  await terminal
    .locator('[data-terminal-session="workspace-shell"] .dovo-terminal-canvas')
    .waitFor()
  await terminal.getByRole('button', { name: /Split terminal left\/right/ }).click()
  await terminal
    .locator('[data-terminal-session="workspace-split"] .dovo-terminal-canvas')
    .waitFor()
  assert.deepEqual(
    await page.evaluate(() => window.workspaceCreates),
    [{ sourceTerminalId: 'workspace-shell' }],
    'Standalone splits inherit their source shell and checkout without requiring a thread',
  )
  assert.equal(await terminal.locator('[data-terminal-session]:visible').count(), 2)
  // The actual TerminalPane and canvas renderer must isolate standalone anchors on one owner.
  await page.evaluate(() => {
    window.twoScopes = true
    window.hiddenAnchors = []
    window.closedEvents = []
    window.scopedCreates = []
    window.newWorkspaceRequests = []
    window.scopedCloses = []
    window.runtime.snapshot = {
      terminals: [
        { id: 'scope-a', taskId: 'studio:terminals', title: 'Anchor A' },
        { id: 'scope-b', taskId: 'studio:terminals', title: 'Anchor B' },
        { id: 'unrelated', taskId: 'studio:terminals', title: 'Unrelated shell' },
        { id: 'thread-only', taskId: 'task', title: 'Thread shell' },
      ],
    }
    const previous = window.runtime.request
    window.runtime.request = async (path, input) => {
      if (path === '/api/terminals/workspace') {
        window.scopedCreates.push(input)
        const session = {
          id: 'scope-split-' + window.scopedCreates.length,
          taskId: 'studio:terminals',
          title: 'Scoped split ' + window.scopedCreates.length,
        }
        if (window.delayScopeSnapshot) window.pendingScopedSession = session
        else
          window.runtime.snapshot = { terminals: [...window.runtime.snapshot.terminals, session] }
        window.render()
        return session
      }
      if (path === '/api/terminals/close') {
        if (input.id === window.failScopedClose) throw new Error('Scoped close rejected')
        window.scopedCloses.push(input.id)
        // Deliberately retain the stale snapshot after a confirmed close.
        return { ok: true }
      }
      return previous(path, input)
    }
    window.render()
  })
  const a = page.locator('[data-workspace-anchor="scope-a"]')
  const b = page.locator('[data-workspace-anchor="scope-b"]')
  await a.locator('[data-terminal-session="scope-a"] .dovo-terminal-canvas').waitFor()
  await b.locator('[data-terminal-session="scope-b"] .dovo-terminal-canvas').waitFor()
  assert.equal(await a.locator('[data-terminal-session]').count(), 1)
  assert.equal(await b.locator('[data-terminal-session]').count(), 1)
  assert.equal(
    await a.locator('[data-terminal-tab]').count(),
    0,
    'Standalone shells have no horizontal session tabs',
  )
  assert.equal(await a.getByRole('button', { name: /Close terminal tab/ }).count(), 0)
  await a.getByRole('button', { name: 'New terminal session', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.newWorkspaceRequests), ['scope-a'])
  assert.deepEqual(
    await page.evaluate(() => window.scopedCreates),
    [],
    'New standalone terminals use the workspace starter instead of hidden internal tabs',
  )
  await page.evaluate(() => {
    window.delayScopeSnapshot = true
  })
  await a.getByRole('button', { name: /Split terminal left\/right/ }).click()
  await page.waitForFunction(() => !!window.pendingScopedSession)
  // Layout membership is retained even before the create response reaches the snapshot.
  await page.waitForFunction(() =>
    Object.entries(localStorage).some(
      ([key, value]) => key.includes('scope-a') && value.includes('scope-split-1'),
    ),
  )
  // Reselect before the new peer appears: persistence must keep both its ID and selection.
  await page.evaluate(() => {
    window.mounted = false
    window.render()
  })
  await a.waitFor({ state: 'detached' })
  await page.evaluate(() => {
    window.mounted = true
    window.render()
  })
  await a.locator('[data-terminal-session="scope-a"] .dovo-terminal-canvas').waitFor()
  const pendingLayout = await page.evaluate(() => {
    const entry = Object.entries(localStorage).find(([key]) => key.includes('scope-a'))
    return JSON.parse(entry[1])
  })
  assert.equal(pendingLayout.selected, 'scope-split-1')
  assert.ok(pendingLayout.groups.some((group) => group.sessions.includes('scope-split-1')))
  await page.evaluate(() => {
    window.runtime.snapshot = {
      terminals: [...window.runtime.snapshot.terminals, window.pendingScopedSession],
    }
    window.render()
  })
  await a.locator('[data-terminal-session="scope-split-1"] .dovo-terminal-canvas').waitFor()
  assert.equal(await a.locator('[data-terminal-session]:visible').count(), 2)
  assert.equal(await b.locator('[data-terminal-session]').count(), 1)
  await page.evaluate(() => {
    window.mounted = false
    window.render()
  })
  await a.waitFor({ state: 'detached' })
  await page.evaluate(() => {
    window.mounted = true
    window.render()
  })
  await a.locator('[data-terminal-session="scope-split-1"] .dovo-terminal-canvas').waitFor()
  assert.equal(await a.locator('[data-terminal-session]:visible').count(), 2)
  assert.equal(await b.locator('[data-terminal-session]').count(), 1)
  assert.deepEqual(await page.evaluate(() => window.scopedCreates), [
    { sourceTerminalId: 'scope-a' },
  ])
  // Changing orientation must preserve a third pane that has not reached the snapshot yet.
  await a.getByRole('button', { name: /Split terminal left\/right/ }).click()
  await page.waitForFunction(() => window.pendingScopedSession?.id === 'scope-split-2')
  await a.getByRole('button', { name: 'Stack panes', exact: true }).click()
  const rotatedLayout = await page.evaluate(() => {
    const entry = Object.entries(localStorage).find(([key]) => key.includes('scope-a'))
    return JSON.parse(entry[1])
  })
  assert.ok(
    rotatedLayout.groups.some(
      (group) => group.layout === 'rows' && group.sessions.includes('scope-split-2'),
    ),
    'Orientation changes retain pending pane membership',
  )
  await page.evaluate(() => {
    window.runtime.snapshot = {
      terminals: [...window.runtime.snapshot.terminals, window.pendingScopedSession],
    }
    window.render()
  })
  await a.locator('[data-terminal-session="scope-split-2"] .dovo-terminal-canvas').waitFor()
  assert.equal(await a.locator('[data-terminal-session]:visible').count(), 3)
  assert.equal(await b.locator('[data-terminal-session]').count(), 1)
  await a.getByRole('button', { name: 'Close Scoped split 2 pane', exact: true }).click()
  await page.getByRole('button', { name: 'Close terminal', exact: true }).click()
  await a.locator('[data-terminal-session="scope-split-2"]').waitFor({ state: 'detached' })
  await page.evaluate(() => {
    window.scopedCloses = []
    window.closedEvents = []
  })
  // Close the split, then fail the anchor close: successful subset is reported and anchor survives.
  await page.evaluate(() => {
    window.failScopedClose = 'scope-a'
  })
  await a.getByRole('button', { name: 'Close terminal session', exact: true }).click()
  await page.getByRole('button', { name: 'Close terminal panes', exact: true }).click()
  await a.getByRole('alert').filter({ hasText: 'Scoped close rejected' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.scopedCloses), ['scope-split-1'])
  assert.deepEqual(await page.evaluate(() => window.closedEvents), [
    { anchor: 'scope-a', ids: ['scope-split-1'] },
  ])
  assert.equal(await a.locator('[data-terminal-session="scope-split-1"]').count(), 0)
  assert.equal(await b.locator('[data-terminal-session]').count(), 1)
  // Successful anchor close hides only A despite a still-stale global snapshot.
  await page.evaluate(() => {
    window.failScopedClose = undefined
  })
  await a.getByRole('button', { name: 'Close terminal session', exact: true }).click()
  await page.getByRole('button', { name: 'Close terminal', exact: true }).click()
  await a.waitFor({ state: 'detached' })
  assert.equal(await b.locator('[data-terminal-session="scope-b"]').count(), 1)
  assert.deepEqual(await page.evaluate(() => window.hiddenAnchors), ['scope-a'])
  await page.evaluate(() => {
    window.scopeAnchors = ['legacy-anchor']
    window.runtime.snapshot = {
      terminals: [
        { id: 'legacy-anchor', taskId: 'studio:terminals', title: 'Legacy anchor' },
        { id: 'legacy-split', taskId: 'studio:terminals', title: 'Legacy split' },
        { id: 'legacy-unrelated', taskId: 'studio:terminals', title: 'Unrelated' },
      ],
    }
    const sharedScope = JSON.stringify([
      window.runtime.connection.runtimeId ?? window.runtime.connection.address,
      'studio:terminals',
    ])
    localStorage.setItem(
      'dovo.terminal-layout:' + sharedScope,
      JSON.stringify({
        selected: 'legacy-split',
        groups: [
          { id: 'legacy-anchor', sessions: ['legacy-anchor', 'legacy-split'], layout: 'rows' },
          { id: 'legacy-unrelated', sessions: ['legacy-unrelated'], layout: 'columns' },
        ],
      }),
    )
    window.render()
  })
  const legacy = page.locator('[data-workspace-anchor="legacy-anchor"]')
  await legacy.locator('[data-terminal-session="legacy-split"] .dovo-terminal-canvas').waitFor()
  assert.equal(await legacy.locator('[data-terminal-session]:visible').count(), 2)
  assert.equal(await legacy.locator('[data-terminal-session="legacy-unrelated"]').count(), 0)

  assert.deepEqual(errors, [])
  console.log(
    'Terminal: dock moves with retained renderer, socket and focus, tab/split rename, failed-save draft, automatic title, scrollback, fixed tab bar, parent scroll containment, typing, resizing, copy/paste, select-all, jump, clipboard errors, connection/exited guards stale paste isolation, split focus/orientation/shortcuts/cap, layout restoration, wrapped file locations, standalone anchor isolation, delayed split membership, partial/successful close events and legacy split restoration passed.',
  )
} finally {
  await browser.close()
  await vite.close()
}
