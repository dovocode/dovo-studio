import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = await readFile(root + 'packages/protocol/src/generated/browser-viewer.ts', 'utf8')
const marker = 'export const remoteBrowserHtml = '
const html = JSON.parse(source.slice(source.indexOf(marker) + marker.length))
// Only the transport is simulated: exercise the actual viewer, controls and styles.
const shim = `<script>
window.outbox=[];window.bridges=[];window.shortcuts=[];window.clipboardBridges=[];
window.WebSocket=class {static OPEN=1;readyState=1;constructor(){window.socket=this;queueMicrotask(()=>this.onopen?.())}send(data){window.outbox.push(JSON.parse(data))}close(){this.readyState=3}};
window.addEventListener('message',event=>{if(event.data?.channel==='dovo-browser'&&['ready','reconnect','close','focusAddress','performance'].includes(event.data.type)){window.bridges.push(event.data.type);if(event.data.type==='reconnect')event.stopImmediatePropagation()}});
window.addEventListener('message',event=>{if(event.data?.channel==='dovo-browser'&&['copyText','requestPaste'].includes(event.data.type))window.clipboardBridges.push(event.data)});
window.addEventListener('message',event=>{if(event.data?.channel==='dovo-browser'&&event.data.type==='shortcut')window.shortcuts.push(event.data)});
</script>`
const browser = await chromium.launch()
await mkdir('/tmp/dovo-browser-redesign', { recursive: true })
try {
  for (const [width, height, touch, native] of [
    [320, 600, true],
    [390, 844, true],
    [844, 390, true],
    [768, 1024, true],
    [1100, 760, false],
    [1024, 768, false, true],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('http://viewer.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: html.replace(
          '<head>',
          '<head>' +
            shim +
            (native ? '<script>window.ReactNativeWebView={postMessage(){}};</script>' : ''),
        ),
      }),
    )
    await page.goto('http://viewer.test/')
    const post = (message) =>
      page.evaluate(
        (message) => window.postMessage({ channel: 'dovo-browser', ...message }, '*'),
        message,
      )
    const address = page.getByRole('textbox', { name: 'Host browser URL', exact: true })
    await address.waitFor()
    assert.equal(
      await page.getByRole('button', { name: 'localhost:3000', exact: true }).isDisabled(),
      true,
    )
    await post({ type: 'connect', url: 'ws://fixture/browser' })
    await page.getByText('Connected', { exact: true }).waitFor()
    if (width === 1100) {
      await page.evaluate(() =>
        window.socket.onmessage({
          data: JSON.stringify({
            type: 'state',
            url: 'https://older-host.example/',
            title: 'Older host',
            back: false,
            forward: false,
            loading: false,
            editable: false,
          }),
        }),
      )
      await page.getByRole('button', { name: 'Site information', exact: true }).click()
      await page.getByText('Update the paired computer to inspect website certificates.').waitFor()
      assert.ok(
        await page.evaluate(
          () => !window.outbox.some((item) => item.type === 'certificateRequest'),
        ),
      )
      await page
        .getByRole('dialog', { name: 'Site information' })
        .getByRole('button', { name: 'Close' })
        .click()
    }
    await page.evaluate(() =>
      window.socket.onmessage({
        data: JSON.stringify({
          type: 'state',
          url: 'about:blank',
          title: 'New tab',
          back: false,
          forward: false,
          loading: false,
          editable: false,
        }),
      }),
    )
    assert.ok(
      (await address.boundingBox()).width >= (width <= 520 ? 200 : 150),
      'Roomy address at ' + width,
    )
    if (touch)
      for (const name of ['Reload', 'Keyboard']) {
        const box = await page.getByRole('button', { name, exact: true }).boundingBox()
        assert.ok(box.width >= 44 && box.height >= 44, 'Touch target ' + name + ' at ' + width)
      }
    // The stream diagnostics no longer reserve an extra row below navigation.
    assert.equal(await page.locator('#streamPerformance').isVisible(), false)
    const viewportBefore = await page.locator('#viewport').boundingBox()
    const toolbar = await page.locator('#browserBar').boundingBox()
    if (touch || native) {
      assert.ok(viewportBefore.y + viewportBefore.height <= toolbar.y, 'Mobile toolbar below page')
      assert.equal(toolbar.y + toolbar.height, height, 'Mobile toolbar anchored to bottom')
    } else {
      assert.ok(toolbar.y + toolbar.height <= viewportBefore.y, 'Desktop toolbar above page')
    }
    await page.getByRole('button', { name: 'localhost:3000', exact: true }).click()
    assert.equal(await page.evaluate(() => window.outbox.at(-1).url), 'http://localhost:3000')
    await page.keyboard.press('Control+l')
    assert.equal(await address.evaluate((node) => node === document.activeElement), true)
    await address.fill('http://100.64.0.2:4310')
    await address.press('Enter')
    assert.equal(
      await page.evaluate(() => window.outbox.at(-1).url),
      'http://100.64.0.2:4310',
      'HTTP VPN addresses remain HTTP',
    )
    await page.evaluate(() =>
      window.socket.onmessage({
        data: JSON.stringify({
          type: 'state',
          url: 'http://100.64.0.2:4310',
          title: 'Project',
          back: true,
          forward: false,
          loading: true,
          editable: false,
        }),
      }),
    )
    assert.equal(
      await page.getByRole('button', { name: 'Reload', exact: true }).getAttribute('aria-busy'),
      'true',
    )
    await page.keyboard.press('Control+r')
    assert.equal(await page.evaluate(() => window.outbox.at(-1).type), 'reload')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    assert.equal(await page.evaluate(() => window.outbox.at(-1).type), 'back')
    await page.evaluate(() =>
      window.socket.onmessage({
        data: JSON.stringify({
          type: 'state',
          url: 'about:blank',
          title: 'New tab',
          back: false,
          forward: false,
          loading: false,
          editable: false,
        }),
      }),
    )
    for (const theme of ['dark', 'light']) {
      await post({ type: 'appearance', theme })
      await page.waitForFunction((theme) => document.documentElement.dataset.theme === theme, theme)
      await page.getByLabel('Browser options', { exact: true }).click()
      const menu = page.locator('#menu')
      assert.equal(await menu.isVisible(), true)
      const box = await menu.boundingBox()
      assert.ok(
        box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height,
        'Options fit ' + width + '/' + theme + ': ' + JSON.stringify(box),
      )
      if (touch || native) assert.ok(box.y + box.height <= toolbar.y, 'Mobile options open upward')
      assert.equal(await page.locator('#streamPerformance').isVisible(), true)
      await page.getByLabel('Viewport', { exact: true }).selectOption('phone')
      const portrait = await page.evaluate(
        () => window.outbox.filter((message) => message.type === 'resize').at(-1).width,
      )
      await page.getByRole('button', { name: 'Rotate viewport', exact: true }).click()
      assert.equal(
        await page.evaluate(
          () => window.outbox.filter((message) => message.type === 'resize').at(-1).width,
        ),
        portrait === 390 ? 844 : 390,
      )
      await page.getByLabel('Viewport', { exact: true }).selectOption('fill')
      await page.keyboard.press('Escape')
      assert.equal(await menu.isVisible(), false)
      assert.equal(
        await page
          .getByLabel('Browser options', { exact: true })
          .evaluate((node) => node === document.activeElement),
        true,
      )
      assert.deepEqual(
        await page.locator('#viewport').boundingBox(),
        viewportBefore,
        'Opening options never resizes the page',
      )
      if (width === 390 || width === 1100)
        await page.screenshot({ path: `/tmp/dovo-browser-redesign/viewer-${width}-${theme}.png` })
      await page.getByLabel('Browser options', { exact: true }).click()
      await address.click()
      assert.equal(await menu.isVisible(), false, 'Outside press closes the menu')
    }
    await post({ type: 'presentation', expanded: true, externalNavigation: true })
    await page.locator('#browserBar').waitFor({ state: 'hidden' })
    await page.keyboard.press('Control+l')
    if (!native) await page.waitForFunction(() => window.bridges.includes('focusAddress'))
    await post({
      type: 'input',
      input: { type: 'navigate', url: 'http://runtime.lan:4310/shared' },
    })
    await page.waitForFunction(() =>
      window.outbox.some(
        (message) =>
          message.type === 'navigate' && message.url === 'http://runtime.lan:4310/shared',
      ),
    )
    await post({ type: 'viewport', preset: 'tablet', landscape: true })
    await page.waitForFunction(
      () => window.outbox.filter((message) => message.type === 'resize').at(-1).width === 1180,
    )
    await post({ type: 'performance' })
    if (!native) await page.waitForFunction(() => window.bridges.includes('performance'))

    await page.locator('#browserBar').waitFor({ state: 'hidden' })
    await post({ type: 'presentation', expanded: false })
    await page.locator('#browserBar').waitFor({ state: 'visible' })
    if (width === 1100) {
      await post({ type: 'presentation', externalNavigation: true, workspaceShortcuts: true })
      await page.locator('#page').evaluate((node) => {
        node.hidden = false
        node.focus()
      })
      for (const modifier of ['Control', 'Meta']) {
        for (const chord of ['t', 'w', 'd', 'Shift+t'])
          await page.keyboard.press(`${modifier}+${chord}`)
      }
      await page.waitForFunction(() => window.shortcuts.length === 8)
      assert.deepEqual(
        await page.evaluate(() => window.shortcuts.map(({ key, shift }) => [key, shift])),
        Array.from({ length: 2 }, () => [
          ['t', false],
          ['w', false],
          ['d', false],
          ['t', true],
        ]).flat(),
      )
      await post({ type: 'presentation', externalNavigation: true, workspaceShortcuts: false })
      await page.locator('#page').evaluate((node) => node.focus())
      await page.keyboard.press('Control+d')
      assert.equal(
        await page.evaluate(() => window.shortcuts.length),
        8,
        'Thread previews retain page shortcuts',
      )
      await post({ type: 'presentation', expanded: false })
      const websiteDialog = (kind = 'confirm') =>
        page.evaluate((kind) => {
          window.socket.onmessage({
            data: JSON.stringify({
              type: 'dialog',
              kind,
              message: 'Website question',
              defaultValue: '',
            }),
          })
        }, kind)
      await websiteDialog()
      await page.locator('#dialog button[value="accept"]').click()
      await page.waitForFunction(() => window.outbox.at(-1)?.type === 'dialog')
      assert.equal(await page.evaluate(() => window.outbox.at(-1).accept), true)
      const answers = await page.evaluate(
        () => window.outbox.filter((item) => item.type === 'dialog').length,
      )
      await websiteDialog()
      await page.keyboard.press('Escape')
      await page.waitForFunction(
        (answers) => window.outbox.filter((item) => item.type === 'dialog').length > answers,
        answers,
      )
      assert.equal(
        await page.evaluate(() => window.outbox.at(-1).accept),
        false,
        'Escape rejects a new confirm after accepting the previous one',
      )
      await websiteDialog('prompt')
      await page.locator('#dialog').waitFor({ state: 'visible' })
      const beforeDisconnect = await page.evaluate(() => window.outbox.length)
      await page.evaluate(() => {
        window.socket.readyState = 3
        window.socket.onclose({ code: 1000 })
      })
      await page.locator('#dialog').waitFor({ state: 'hidden' })
      await post({ type: 'connect', url: 'ws://fixture/reconnected' })
      await page.getByText('Connected', { exact: true }).waitFor()
      assert.equal(
        await page.evaluate(
          (before) => window.outbox.slice(before).some((item) => item.type === 'dialog'),
          beforeDisconnect,
        ),
        false,
        'Discarded dialogs never send an answer to the reconnected session',
      )
      await websiteDialog('prompt')
      await page
        .getByRole('textbox', { name: 'Website prompt response', exact: true })
        .fill('Fresh answer')
      await page.locator('#dialog button[value="accept"]').click()
      await page.waitForFunction(() => window.outbox.at(-1)?.text === 'Fresh answer')
      assert.equal(await page.evaluate(() => window.outbox.at(-1).accept), true)
    }
    if (width === 390) {
      const viewerSize = await page.locator('#viewport').boundingBox()
      await page.evaluate(() =>
        window.socket.onmessage({
          data: JSON.stringify({
            type: 'error',
            operation: 'navigation',
            message: 'Fixture load error',
          }),
        }),
      )
      const failure = page.getByRole('alert', { name: '', exact: true }).filter({
        hasText: 'Could not load this page.',
      })
      await failure.waitFor()
      assert.deepEqual(await page.locator('#viewport').boundingBox(), viewerSize)
      const reloadPage = page.getByRole('button', { name: 'Reload page', exact: true })
      assert.ok((await reloadPage.boundingBox()).height >= 44)
      await reloadPage.click()
      await page.waitForFunction(() => window.outbox.at(-1).type === 'reload')
      await failure.waitFor({ state: 'hidden' })
      assert.equal(
        await page.evaluate(() => {
          const previous = window.socket
          Object.defineProperty(document, 'hidden', { value: true, configurable: true })
          try {
            document.dispatchEvent(new Event('visibilitychange'))
            window.dispatchEvent(
              new MessageEvent('message', {
                source: window.parent,
                data: { channel: 'dovo-browser', type: 'connect', url: 'ws://fixture/late-ticket' },
              }),
            )
            return previous === window.socket
          } finally {
            delete document.hidden
          }
        }),
        true,
        'A ticket received after the preview was hidden must not open a socket',
      )
      await post({ type: 'connect', url: 'ws://fixture/visible-again' })
      await page.getByText('Connected', { exact: true }).waitFor()
      await page.evaluate(() => window.socket.onclose({ code: 1008 }))
      await page.getByText('Connection lost. Reconnect to the browser session.').waitFor()
      const reconnects = await page.evaluate(
        () => window.bridges.filter((type) => type === 'reconnect').length,
      )
      await page.evaluate(async () => {
        document.dispatchEvent(new Event('visibilitychange'))
        await new Promise((resolve) => {
          const barrier = (event) => {
            if (event.data !== 'after-visibility') return
            window.removeEventListener('message', barrier)
            resolve()
          }
          window.addEventListener('message', barrier)
          window.postMessage('after-visibility', '*')
        })
      })
      assert.equal(
        await page.evaluate(() => window.bridges.filter((type) => type === 'reconnect').length),
        reconnects,
        'Showing the viewer after a policy close waits for manual reconnect',
      )
      await page.getByRole('button', { name: 'Reconnect', exact: true }).click()
      await page.waitForFunction(
        (count) => window.bridges.filter((type) => type === 'reconnect').length > count,
        reconnects,
      )
      await post({ type: 'connect', url: 'ws://fixture/reconnected' })
      await page.waitForFunction(
        () => document.querySelector('#sessionState').dataset.state === 'online',
      )
      await page.evaluate(() => {
        window.socket.onmessage({
          data: JSON.stringify({
            type: 'state',
            url: 'http://runtime.lan:4310/shared',
            title: 'Local preview',
            back: false,
            forward: false,
            loading: false,
            editable: false,
          }),
        })
        window.socket.onmessage({
          data: JSON.stringify({ type: 'closed', message: 'Fixture ended' }),
        })
        window.socket.onclose({ code: 1000 })
      })
      await page.getByText('Browser session ended.', { exact: true }).waitFor()
      const reopen = page.getByRole('button', { name: 'Open URL in a new session', exact: true })
      await page.screenshot({ path: '/tmp/dovo-browser-redesign/viewer-session-ended.png' })
      await reopen.click()
      await page.getByText('Connecting to host browser…', { exact: true }).waitFor()
      await post({ type: 'connect', url: 'ws://fixture/reopened', previousEndReason: 'expired' })
      await page.waitForFunction(
        () => document.querySelector('#sessionState').dataset.state === 'online',
      )
      await page.evaluate(() =>
        window.socket.onmessage({
          data: JSON.stringify({
            type: 'state',
            url: 'http://runtime.lan:4310/shared',
            title: 'Reopened',
            back: false,
            forward: false,
            loading: false,
            editable: false,
          }),
        }),
      )
      await page
        .getByText(
          'The browser session expired. Reopened in a new browser session. Unsaved changes may be missing.',
          { exact: true },
        )
        .waitFor()
    }
    if (width === 1100) {
      const initialSession = '00000000-0000-4000-8000-000000000001'
      const replacementSession = '00000000-0000-4000-8000-000000000002'
      const reopenedSession = '00000000-0000-4000-8000-000000000003'
      const state = async (title, sessionId) => {
        await page.evaluate(
          ({ title, sessionId }) =>
            window.socket.onmessage({
              data: JSON.stringify({
                type: 'state',
                sessionId,
                title,
                url: 'https://example.test/doc',
                back: false,
                forward: false,
                loading: false,
                editable: false,
              }),
            }),
          { title, sessionId },
        )
        assert.equal(await page.title(), title)
      }
      const reconnectAfterHiding = async () => {
        const count = await page.evaluate(
          () => window.bridges.filter((type) => type === 'reconnect').length,
        )
        await page.evaluate(() => {
          Object.defineProperty(document, 'hidden', { value: true, configurable: true })
          document.dispatchEvent(new Event('visibilitychange'))
          Object.defineProperty(document, 'hidden', { value: false, configurable: true })
          document.dispatchEvent(new Event('visibilitychange'))
        })
        await page.waitForFunction(
          (count) => window.bridges.filter((type) => type === 'reconnect').length === count + 1,
          count,
        )
        await post({ type: 'connect', url: 'ws://fixture/reconnected' })
        await page.getByText('Connected', { exact: true }).waitFor()
      }
      const replacement = page.getByText(
        'Reconnected in a new browser session. Unsaved changes may be missing.',
      )
      await state('Original document', initialSession)
      await reconnectAfterHiding()
      await state('Same document', initialSession)
      assert.equal(await replacement.isVisible(), false)
      await reconnectAfterHiding()
      await state('New document', replacementSession)
      await replacement.waitFor()
      await state('New document updated', replacementSession)
      assert.equal(await replacement.isVisible(), true)

      await page.evaluate(
        (sessionId) =>
          window.socket.onmessage({
            data: JSON.stringify({
              type: 'closed',
              sessionId,
              reason: 'expired',
              message: 'Fixture ended',
            }),
          }),
        replacementSession,
      )
      await page.getByRole('button', { name: 'Open URL in a new session', exact: true }).click()
      await post({ type: 'connect', url: 'ws://fixture/reopened-on-purpose' })
      await page.getByText('Connected', { exact: true }).waitFor()
      await state('Deliberately reopened document', reopenedSession)
      assert.equal(await replacement.isVisible(), false)
      await reconnectAfterHiding()
      await state('Older runtime without a session ID', undefined)
      assert.equal(await replacement.isVisible(), false)

      const connectFreshViewer = async (previousSessionId) => {
        await page.goto('http://viewer.test/')
        await post({ type: 'connect', url: 'ws://fixture/remounted', previousSessionId })
        await page.getByText('Connected', { exact: true }).waitFor()
      }
      await connectFreshViewer(initialSession)
      await state('Same host page after remount', initialSession)
      assert.equal(await replacement.isVisible(), false)
      await connectFreshViewer(initialSession)
      await state('Replacement host page after remount', replacementSession)
      await replacement.waitFor()
      await connectFreshViewer(replacementSession)
      await state('Older runtime after remount', undefined)
      assert.equal(await replacement.isVisible(), false)
    }
    if (width === 390 && touch) {
      // Render a non-blank frame so the canvas is visible and interactive for keyboard/long-press/paste checks.
      await page.evaluate(() => {
        window.outbox.length = 0
        window.clipboardBridges.length = 0
        window.socket.onmessage({
          data: JSON.stringify({
            type: 'state',
            url: 'https://sign-in.example/',
            title: 'Sign in',
            back: true,
            forward: false,
            loading: false,
            editable: true,
            touch: true,
          }),
        })
        const canvas = document.getElementById('page')
        canvas.hidden = false
        canvas.width = 390
        canvas.height = 600
      })
      // 1. Keyboard stays open across keystrokes even when host reports editable: false (e.g. iframe inputs).
      await page.getByRole('button', { name: 'Keyboard', exact: true }).click()
      assert.equal(
        await page.evaluate(() => document.activeElement === document.getElementById('editor')),
        true,
        'Keyboard toggle focuses editor',
      )
      await page.keyboard.type('a')
      await page.evaluate(() =>
        window.socket.onmessage({
          data: JSON.stringify({
            type: 'state',
            url: 'https://sign-in.example/',
            title: 'Sign in',
            back: true,
            forward: false,
            loading: false,
            editable: false,
            touch: true,
          }),
        }),
      )
      assert.equal(
        await page.evaluate(() => document.activeElement === document.getElementById('editor')),
        true,
        'Keyboard must not dismiss after keystroke when editable turns false',
      )
      // 2. Paste directly on editor forwards clipboard text to remote page.
      await page.evaluate(() => {
        const editor = document.getElementById('editor')
        const dt = new DataTransfer()
        dt.setData('text/plain', 'pasted-from-mobile')
        editor.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
        )
      })
      assert.equal(
        await page.evaluate(() =>
          window.outbox.some((m) => m.type === 'text' && m.text === 'pasted-from-mobile'),
        ),
        true,
        'Editor paste forwards text to host browser',
      )
      // 3. Touch long-press triggers contextMenuHitTest and renders Copy + Paste bridged through host.
      await page.evaluate(() => {
        window.outbox.length = 0
        const canvas = document.getElementById('page')
        canvas.setPointerCapture = () => {}
        canvas.dispatchEvent(
          new PointerEvent('pointerdown', {
            pointerId: 42,
            pointerType: 'touch',
            clientX: 120,
            clientY: 200,
            bubbles: true,
          }),
        )
      })
      await page.waitForTimeout(540)
      const hitTest = await page.evaluate(() =>
        window.outbox.find((m) => m.type === 'contextMenuHitTest'),
      )
      assert.ok(hitTest?.requestId, 'Touch long-press sends contextMenuHitTest')
      await page.evaluate((requestId) => {
        window.socket.onmessage({
          data: JSON.stringify({
            type: 'contextMenu',
            requestId,
            x: 120,
            y: 200,
            pageUrl: 'https://sign-in.example/',
            selectionText: 'selected-remote-text',
            editable: true,
          }),
        })
      }, hitTest.requestId)
      const copyBtn = page.getByRole('menuitem', { name: 'Copy', exact: true })
      const pasteBtn = page.getByRole('menuitem', { name: 'Paste', exact: true })
      await copyBtn.waitFor()
      await pasteBtn.waitFor()
      await copyBtn.click()
      await page.waitForFunction(() =>
        window.clipboardBridges.some(
          (m) => m.type === 'copyText' && m.text === 'selected-remote-text',
        ),
      )
      await page.evaluate(() => {
        const canvas = document.getElementById('page')
        canvas.dispatchEvent(
          new PointerEvent('pointerup', {
            pointerId: 42,
            pointerType: 'touch',
            clientX: 120,
            clientY: 200,
            bubbles: true,
          }),
        )
      })
    }
    if (width === 1100) {
      await post({ type: 'opening' })
      await page.getByRole('button', { name: 'Cancel wait' }).click()
      await page.getByText('Stopped waiting for this preview.').waitFor()
      await post({ type: 'connect', url: 'ws://fixture/late' })
      await post({ type: 'opening' })
      await post({ type: 'connect', url: 'ws://fixture/second', viewerControl: true })
      const take = page.getByRole('button', { name: 'Take control', exact: true })
      await take.click()
      assert.deepEqual(await page.evaluate(() => window.outbox.at(-1)), {
        type: 'viewerControl',
        take: true,
      })
      await page.evaluate(() =>
        window.socket.onmessage({
          data: JSON.stringify({ type: 'viewerControl', owned: true, busy: true }),
        }),
      )
      await page.getByRole('button', { name: 'Release control' }).click()
      await page.evaluate(() =>
        window.socket.onmessage({
          data: JSON.stringify({ type: 'viewerControl', owned: false, busy: false }),
        }),
      )
      await take.waitFor()
      await page.evaluate(() => {
        window.outbox.length = 0
      })
      await post({ type: 'input', input: { type: 'text', text: 'observer' } })
      await page.getByText('Take control to interact with this tab.').waitFor()
      assert.deepEqual(
        await page.evaluate(() => window.outbox.filter((m) => m.type === 'text')),
        [],
      )
      await page.getByRole('button', { name: 'Cancel wait' }).click()
      await page.getByText('Stopped waiting for this preview.').waitFor()
      await post({ type: 'opening' })
      await post({ type: 'connect', url: 'ws://fixture/recovered', viewerControl: true })
      await take.waitFor()
    }
    // Device previews keep hardware actions, without irrelevant browser viewport settings.
    await post({ type: 'configure', device: { platform: 'ios', kind: 'physical' } })
    await page.getByRole('button', { name: 'Home', exact: true }).waitFor()
    assert.equal(await address.isVisible(), false)
    await page.getByLabel('Browser options', { exact: true }).click()
    assert.equal(await page.getByLabel('Viewport', { exact: true }).isVisible(), false)
    await page.getByRole('button', { name: 'Close device preview', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    )
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(
    'Shared browser viewer: phone/tablet/desktop, portrait/landscape, 44px touch controls, light/dark appearance, HTTP navigation, start shortcuts, loading state, anchored/dismissible menus, diagnostics, expanded and device modes passed.',
  )
} finally {
  await browser.close()
}
