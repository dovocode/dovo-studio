import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createServer } from 'vite-plus'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { mkdir } from 'node:fs/promises'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const built = await build({
  stdin: {
    contents: `
      import {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {ApplicationStateProvider,useApplicationState} from '@dovo/studio-core/state';
      import {useDetailTransition} from '@dovo/studio-ui/detail-transition';
      function Collection(){
        const [selected,setSelected]=useApplicationState(null);
        const {transition,style}=useDetailTransition();
        window.openDetail=value=>transition(()=>{window.navigationCount++;setSelected(value)});
        return <div style={{display:'flex',height:400}}>
          <nav><input id="draft" aria-label="Retained input" defaultValue="Keep this draft"/>
            {['PR','Issue','Jira','Artifact'].map(kind=><button key={kind} onClick={()=>window.openDetail(kind)}>Open {kind}</button>)}
          </nav>
          {selected&&<section className="studio-detail-transition" style={{...style,flex:1,background:'var(--background)'}} aria-label="Detail">
            <h1>{selected}</h1><button onClick={()=>transition(()=>setSelected(null),'close')}>Close detail</button>
          </section>}
        </div>;
      }
      function App(){const [show,setShow]=useState(true);window.unmount=()=>setShow(false);return <ApplicationStateProvider>{show&&<Collection/>}</ApplicationStateProvider>}
      window.navigationCount=0;window.trace=[];
      const native=document.startViewTransition.bind(document);
      document.startViewTransition=options=>{
        const next=native(options);window.lastTransition=next;
        next.ready.then(()=>window.trace.push({
          names:document.getAnimations().map(animation=>animation.animationName),
          pointerEvents:getComputedStyle(document.documentElement,'::view-transition').pointerEvents,
          rootAnimation:getComputedStyle(document.documentElement,'::view-transition-new(root)').animationName,
        }),()=>{});
        return next;
      };
      createRoot(document.getElementById('app')).render(<App/>);
    `,
    resolveDir: root + 'packages/studio-ui',
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const cssServer = await createServer({
  configFile: false,
  root,
  plugins: [tailwindcss()],
  server: { middlewareMode: true },
  logLevel: 'error',
})
let css
try {
  const baseCss = (await cssServer.transformRequest('/packages/studio-ui/src/styles.css?direct'))
    .code
  const browserCss = (
    await cssServer.transformRequest('/packages/studio-ui/src/styles/browser.css?direct')
  ).code
  css = `${baseCss}\n${browserCss}`
} finally {
  await cssServer.close()
}
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app"></div>')
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.getByLabel('Retained input').waitFor()
  await page.evaluate(() => {
    window.originalInput = document.getElementById('draft')
  })
  const finish = () => page.evaluate(() => window.lastTransition.finished)
  let traces = 0
  for (const kind of ['PR', 'Issue', 'Jira', 'Artifact']) {
    await page.getByRole('button', { name: `Open ${kind}`, exact: true }).click()
    await page.waitForFunction((count) => window.trace.length > count, traces++)
    const trace = await page.evaluate(() => window.trace.at(-1))
    assert.ok(trace.names.includes('studio-detail-in'), kind)
    assert.equal(trace.rootAnimation, 'none', 'The rest of the app must not crossfade')
    assert.equal(trace.pointerEvents, 'none', 'Animations must not block interaction')
    await page.getByRole('heading', { name: kind, exact: true }).waitFor()
    await finish()
    await page.getByRole('button', { name: 'Close detail', exact: true }).click()
    await page.waitForFunction((count) => window.trace.length > count, traces++)
    assert.ok(
      (await page.evaluate(() => window.trace.at(-1).names)).includes('studio-detail-close'),
    )
    assert.equal(
      await page.getByRole('region', { name: 'Detail', exact: true }).count(),
      0,
      'Closing unmounts live detail immediately',
    )
    await finish()
  }
  // Switching keeps the selected panel's identity but animates the changed content.
  await page.evaluate(() => window.openDetail('PR'))
  await page.getByRole('heading', { name: 'PR', exact: true }).waitFor()
  await finish()
  await page.evaluate(() => window.openDetail('Jira'))
  await page.waitForFunction(() => window.trace.at(-1)?.names.includes('studio-detail-out'))
  await page.getByRole('heading', { name: 'Jira', exact: true }).waitFor()
  await finish()
  await page.evaluate(() => {
    window.openDetail('Issue')
    window.openDetail('Artifact')
  })
  await page.getByRole('heading', { name: 'Artifact', exact: true }).waitFor()
  await finish()
  assert.equal(
    await page.evaluate(() => document.getElementById('draft') === window.originalInput),
    true,
  )
  assert.equal(await page.getByLabel('Retained input').inputValue(), 'Keep this draft')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const count = await page.evaluate(() => window.trace.length)
  await page.getByRole('button', { name: 'Close detail', exact: true }).click()
  await page.getByRole('button', { name: 'Open PR', exact: true }).click()
  await page.getByRole('heading', { name: 'PR', exact: true }).waitFor()
  assert.equal(
    await page.evaluate(() => window.trace.length),
    count,
    'Reduced motion skips capture entirely',
  )
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => {
    document.startViewTransition = undefined
    window.openDetail('Issue')
  })
  await page.getByRole('heading', { name: 'Issue', exact: true }).waitFor()
  assert.deepEqual(errors, [])

  // Match the real shell's nested headers and floating rails in both themes.
  await page.setViewportSize({ width: 1440, height: 900 })
  await mkdir(root + 'work/detail-transitions', { recursive: true })
  for (const mode of ['light', 'dark']) {
    for (const platform of ['linux', 'darwin']) {
      for (const collection of ['Thread sidebar', 'Pull request sidebar']) {
        await page.setContent(
          `<html class="${mode === 'dark' ? 'dark' : ''}" data-theme="${mode}"><body style="margin:0"><div class="studio-header-layout" data-inline-header="true" data-compact="false"><div class="studio" data-platform="${platform}"><div class="studio-header-corner" aria-hidden="true"></div><div class="studio-body"><nav class="studio-navigation" aria-label="Main navigation"><button class="studio-navigation-item">T</button></nav><main class="studio-main"><div style="display:flex;flex:1;min-height:0"><aside class="studio-task-sidebar" aria-label="${collection}" style="display:flex;flex-direction:column;width:320px"><header class="studio-titlebar" data-sidebar-brand="true"><span id="brand">Dovo Studio</span></header><div class="studio-overview-pane" style="flex:1">${collection}</div></aside><div style="display:flex;flex:1;flex-direction:column"><header class="studio-titlebar">Thread</header><div style="display:flex;flex:1"><section style="flex:1">Conversation</section><aside class="studio-thread-tools-panel" style="width:240px">Project</aside><nav class="studio-navigation studio-tools-navigation" aria-label="Thread tools"><button class="studio-navigation-item">F</button></nav></div></div></div></main></div></div></div></body></html>`,
        )
        await page.addStyleTag({ content: css })
        const layout = await page.locator('.studio').evaluate((element) => {
          const corner = element.querySelector('.studio-header-corner'),
            rule = getComputedStyle(corner),
            bounds = corner.getBoundingClientRect(),
            header = document.querySelector('.studio-titlebar'),
            rect = (selector) => document.querySelector(selector).getBoundingClientRect()
          return {
            top: bounds.top,
            width: bounds.width,
            height: bounds.height,
            color: rule.borderBottomColor,
            border: rule.borderBottomWidth,
            headerColor: getComputedStyle(header).borderBottomColor,
            headerTop: header.getBoundingClientRect().top,
            headerHeight: header.getBoundingClientRect().height,
            headerLeft: header.getBoundingClientRect().left,
            appRegion: rule.getPropertyValue('-webkit-app-region'),
            navigationTop: rect('[aria-label="Main navigation"]').top,
            leftGap:
              rect('.studio-overview-pane').left - rect('[aria-label="Main navigation"]').right,
            rightGap:
              rect('.studio-tools-navigation').left - rect('.studio-thread-tools-panel').right,
            brandLeft: rect('#brand').left,
          }
        })
        assert.equal(layout.top, layout.headerTop)
        assert.equal(layout.width, layout.headerLeft, 'Header corner must meet the inline header')
        assert.equal(layout.height, layout.headerHeight)
        assert.equal(layout.border, '1px')
        assert.equal(layout.color, layout.headerColor)
        assert.equal(layout.appRegion, 'drag', 'The header corner retains native window dragging')
        assert.ok(
          layout.top + layout.height <= layout.navigationTop,
          'The header corner must not cover navigation controls',
        )
        assert.equal(layout.leftGap, 6)
        assert.equal(
          layout.rightGap,
          mode === 'light' ? 8 : 6,
          'Tool pane clearance follows the theme rail margins',
        )
        if (platform === 'linux' && collection === 'Thread sidebar')
          await page.screenshot({ path: root + 'work/detail-transitions/' + mode + '.png' })
        // The fallback header retains the same brand origin with the sidebar hidden.
        const fallbackBrand = await page.evaluate(() => {
          document.querySelector('.studio-header-layout').dataset.inlineHeader = 'false'
          const studio = document.querySelector('.studio'),
            header = document.createElement('header')
          header.className = 'studio-titlebar'
          header.innerHTML = '<span id="fallback-brand">Dovo Studio</span>'
          studio.prepend(header)
          return document.getElementById('fallback-brand').getBoundingClientRect().left
        })
        assert.equal(layout.brandLeft, fallbackBrand, 'Brand must not shift on sidebar collapse')
        assert.equal(
          await page
            .locator('.studio-header-corner')
            .evaluate((element) => getComputedStyle(element).display),
          'none',
          'The fallback header hides the separate corner',
        )
      }
    }
  }
  await page.setContent(`
    <div class="studio">
      <div class="studio-thread-pane-body flex">
        <div class="studio-thread-pane-frame flex flex-1 flex-col">
          <header class="studio-task-thread-header studio-pane-header">
            New thread<span class="studio-pane-shoulder"></span>
          </header>
          <div class="studio-thread-stack">
            <div class="studio-work-pane" data-conversation-boundary>Conversation</div>
          </div>
        </div>
        <aside class="studio-thread-tools-panel flex flex-col" style="width: 420px">
          <div class="studio-pane-header flex items-center">
            Files<span class="studio-pane-shoulder"></span>
          </div>
          <div role="tabpanel">Files and Code</div>
        </aside>
      </div>
      <header class="studio-terminal-pane-header studio-pane-header flex h-8 items-center">
        Terminal 1<span class="studio-pane-shoulder"></span>
      </header>
    </div>
  `)
  await page.addStyleTag({ content: css })
  const paneTop = (selector) =>
    page.locator(selector).evaluate((pane) => pane.getBoundingClientRect().top)
  const conversationTop = await paneTop('[data-conversation-boundary]')
  assert.equal(await paneTop('[role="tabpanel"]'), conversationTop, 'The pane tops line up')
  const draft = page.locator('.studio-task-thread-header')
  assert.equal(
    await draft.evaluate((header) => header.getBoundingClientRect().bottom),
    conversationTop,
  )
  const toolsShoulder = page.locator('.studio-thread-tools-panel .studio-pane-shoulder')
  assert.equal(
    await toolsShoulder.evaluate(
      (shoulder) => getComputedStyle(shoulder, '::before').insetBlockEnd,
    ),
    '0px',
    'The Files header curve meets the pane below it',
  )
  const terminalShoulder = page.locator('.studio-terminal-pane-header .studio-pane-shoulder')
  assert.equal(
    await terminalShoulder.evaluate((shoulder) => getComputedStyle(shoulder).borderTopLeftRadius),
    await toolsShoulder.evaluate((shoulder) => getComputedStyle(shoulder).borderTopLeftRadius),
    'Terminal and Files use the same corner radius',
  )
  // With the sidebar hidden, page headers move into the window titlebar beside the toggle.
  const collapsed = await page.evaluate(() => {
    const host = document.createElement('div')
    host.className = 'studio-header-layout'
    host.dataset.inlineHeader = 'false'
    host.dataset.compact = 'false'
    host.innerHTML = `
      <div class="studio">
        <header class="studio-titlebar">
          <span class="studio-titlebar-brand">Dovo Studio</span>
          <div class="studio-window-header-slot">
            <div class="studio-window-header-content">
              <header class="studio-page-header">Inbox</header>
              <header class="studio-task-thread-header studio-pane-header">
                Thread<span class="studio-pane-shoulder"></span>
              </header>
            </div>
          </div>
        </header>
        <button class="studio-sidebar-toggle" data-slot="button" data-fallback="true"></button>
        <nav class="studio-navigation" aria-label="Main navigation"></nav>
        <header class="studio-page-header" data-embedded="true">Embedded</header>
      </div>
    `
    document.body.appendChild(host)
    const find = (selector) => host.querySelector(selector)
    const shoulder = find('.studio-pane-shoulder')
    const result = {
      toggleRight: find('.studio-sidebar-toggle').getBoundingClientRect().right,
      brandLeft: find('.studio-titlebar-brand').getBoundingClientRect().left,
      titlebarRule: getComputedStyle(find('.studio-window-header-content > .studio-page-header'))
        .borderBottomWidth,
      embeddedRule: getComputedStyle(find('[data-embedded]')).borderBottomColor,
      hairline: getComputedStyle(find('.studio-titlebar')).borderBottomColor,
      shoulder: getComputedStyle(shoulder).backgroundColor,
      curves: ['::before', '::after'].map((part) => getComputedStyle(shoulder, part).content),
    }
    host.remove()
    return result
  })
  assert.ok(
    collapsed.brandLeft >= collapsed.toggleRight,
    `The sidebar toggle must not cover the brand: ${JSON.stringify(collapsed)}`,
  )
  assert.equal(collapsed.titlebarRule, '0px', 'A titlebar page header has no rule of its own')
  assert.equal(collapsed.embeddedRule, collapsed.hairline, 'Page headers use the hairline color')
  assert.equal(collapsed.shoulder, 'rgba(0, 0, 0, 0)', 'A titlebar has no pane shoulder')
  assert.deepEqual(collapsed.curves, ['none', 'none'])

  // Every page sits in the same pane, with the same gap to the window edge.
  const panes = await page.evaluate(() => {
    const host = document.createElement('div')
    host.className = 'studio'
    host.style.cssText = 'position: absolute; inset: 0 auto auto 0; width: 1000px'
    host.innerHTML = `
      <div class="studio-page-pane" style="height: 40px"></div>
      <div class="studio-side-panel">
        <div class="studio-page-surface" style="height: 40px"></div>
      </div>
      <div class="studio-thread-pane-frame">
        <div class="studio-thread-stack w-full" style="height: 40px"></div>
      </div>
    `
    document.body.appendChild(host)
    const measure = (selector) => {
      const element = host.querySelector(selector)
      const style = getComputedStyle(element)
      const { left, right } = element.getBoundingClientRect()
      return {
        gap: [left, 1000 - right],
        radius: style.borderTopLeftRadius,
        fill: style.backgroundColor,
      }
    }
    const result = {
      page: measure('.studio-page-pane'),
      list: measure('.studio-page-surface'),
      thread: measure('.studio-thread-stack').gap,
    }
    host.remove()
    return result
  })
  assert.deepEqual(panes.list, panes.page, 'A page without a selection uses the page pane')
  assert.deepEqual(panes.thread, panes.page.gap, 'The thread pane keeps its gap on both sides')

  // The thread search stays usable at every sidebar width.
  const searchLayout = (width) =>
    page.evaluate((width) => {
      const host = document.createElement('div')
      host.className = 'studio'
      host.style.width = `${width}px`
      host.innerHTML = `
        <div class="studio-thread-sidebar-controls studio-sidebar-controls">
          <div class="flex items-center gap-1">
            <div class="studio-search-field relative studio-thread-search flex-1">
              <input class="w-full" />
            </div>
            <div class="studio-thread-toolbar flex shrink-0" style="width: 90px; height: 30px"></div>
          </div>
        </div>
      `
      document.body.appendChild(host)
      const box = (selector) => host.querySelector(selector).getBoundingClientRect()
      const [search, tools] = [box('.studio-thread-search'), box('.studio-thread-toolbar')]
      host.remove()
      return { width: search.width, sameLine: tools.left >= search.right }
    }, width)
  const [narrow, roomy] = [await searchLayout(188), await searchLayout(280)]
  assert.ok(narrow.width >= 136 && !narrow.sameLine, `Narrow search: ${JSON.stringify(narrow)}`)
  assert.ok(roomy.width >= 136 && roomy.sameLine, `Roomy search: ${JSON.stringify(roomy)}`)

  // Disclosures share one chevron. A disclosure with its own icon keeps only that icon.
  const disclosures = await page.evaluate(() => {
    const host = document.createElement('div')
    host.innerHTML =
      '<details><summary>Plain</summary></details><details><summary><svg></svg>Own</summary></details>'
    document.body.appendChild(host)
    const result = [...host.querySelectorAll('summary')].map((summary) => ({
      marker: getComputedStyle(summary).listStyleType,
      chevron: getComputedStyle(summary, '::before').content,
    }))
    host.remove()
    return result
  })
  assert.deepEqual(disclosures[0], { marker: 'none', chevron: '""' })
  assert.equal(disclosures[1].chevron, 'none')

  // The needs-input marker sits in the list gutter, so its titles line up with other sections.
  const measureSections = () =>
    page.evaluate(() => {
      const host = document.createElement('div')
      host.className = 'studio studio-header-layout'
      host.innerHTML = `
      <aside class="studio-task-sidebar"><div class="studio-sidebar-list">
        ${['needs-input', 'open']
          .map(
            (id) => `<section data-section="${id}"><div class="studio-thread-section-card">
              <div class="studio-thread-card">${id}</div></div></section>`,
          )
          .join('')}
      </div></aside>
    `
      document.body.appendChild(host)
      const [waiting, open] = [...host.querySelectorAll('.studio-thread-card')].map(
        (card) => card.getBoundingClientRect().left,
      )
      const marker = getComputedStyle(host.querySelector('.studio-thread-section-card'), '::before')
      const list = parseFloat(
        getComputedStyle(host.querySelector('.studio-sidebar-list')).paddingLeft,
      )
      const probe = document.createElement('i')
      probe.style.cssText = 'forced-color-adjust: none; background-color: CanvasText'
      host.append(probe)
      const result = {
        waiting,
        open,
        color: marker.backgroundColor,
        canvasText: getComputedStyle(probe).backgroundColor,
        width: marker.width,
        inGutter: list + parseFloat(marker.left),
      }
      host.remove()
      return result
    })
  const sections = await measureSections()
  assert.equal(sections.waiting, sections.open, 'Needs-input threads keep the shared left edge')
  assert.equal(sections.width, '2px')
  assert.ok(sections.inGutter >= 0, 'The needs-input marker is not clipped by its list')
  await page.emulateMedia({ forcedColors: 'active' })
  const forced = await measureSections()
  await page.emulateMedia({ forcedColors: 'none' })
  assert.equal(forced.color, forced.canvasText, 'The marker stays visible in forced colors')

  // Verify webpage theme-color tinting flows into the right-pane concave shoulder and flips toolbar ink contrast.
  const tinted = await page.evaluate(() => {
    const panel = document.querySelector('.studio-thread-tools-panel')
    const toolbar = document.createElement('div')
    toolbar.className = 'studio-browser-toolbar'
    panel.querySelector('[role="tabpanel"]').appendChild(toolbar)
    panel.style.setProperty('--studio-browser-theme-color', '#1e3a8a')
    panel.dataset.browserThemeTone = 'dark'
    const darkShoulder = getComputedStyle(
      panel.querySelector('.studio-pane-shoulder'),
    ).backgroundColor
    const darkToolbar = getComputedStyle(toolbar).backgroundColor
    const darkInk = getComputedStyle(toolbar).color
    panel.style.setProperty('--studio-browser-theme-color', '#f5f7fa')
    panel.dataset.browserThemeTone = 'light'
    const lightShoulder = getComputedStyle(
      panel.querySelector('.studio-pane-shoulder'),
    ).backgroundColor
    const lightInk = getComputedStyle(toolbar).color
    document.documentElement.dataset.highContrast = 'true'
    const highContrastShoulder = getComputedStyle(
      panel.querySelector('.studio-pane-shoulder'),
    ).backgroundColor
    delete document.documentElement.dataset.highContrast
    return { darkShoulder, darkToolbar, darkInk, lightShoulder, lightInk, highContrastShoulder }
  })
  assert.equal(tinted.darkShoulder, 'rgb(30, 58, 138)', 'Shoulder adopts dark page theme color')
  assert.equal(tinted.darkToolbar, 'rgb(30, 58, 138)', 'Toolbar matches shoulder seamlessly')
  assert.equal(tinted.lightShoulder, 'rgb(245, 247, 250)', 'Shoulder adopts light page theme color')
  assert.notEqual(
    tinted.darkInk,
    tinted.lightInk,
    'Toolbar ink flips contrast between dark and light page themes',
  )
  assert.notEqual(
    tinted.highContrastShoulder,
    'rgb(245, 247, 250)',
    'High-contrast mode preserves shell colors instead of tinting from untrusted pages',
  )
  // Verify desktop Browser header uses the concave inset safe-area shoulder for webpage theme color
  // while keeping left/right toolbar controls on the recessed shell background.
  const browserHeaderCheck = await page.evaluate(() => {
    const host = document.createElement('div')
    host.className = 'studio-header-layout'
    host.dataset.compact = 'false'
    host.innerHTML = `
      <div class="studio">
        <section data-browser-workspace="true" style="display:flex;height:400px;width:960px">
          <div data-native-browser-layout style="display:flex;flex:1;flex-direction:column;min-width:0">
            <header class="studio-browser-header" data-browser-theme-tone="dark" style="--studio-browser-theme-color:#1e3a8a">
              <form class="studio-browser-toolbar studio-pane-header flex items-center">
                <button type="button">Home</button>
                <div class="studio-browser-address" style="flex:1 1 auto">https://example.com</div>
                <span class="studio-pane-shoulder" aria-hidden="true"></span>
                <button type="button">Reload</button>
              </form>
            </header>
            <div class="studio-browser-work-pane" data-browser-page="true" data-browser-theme-tone="dark" style="--studio-browser-theme-color:#1e3a8a;flex:1">
              Page
            </div>
          </div>
        </section>
      </div>
    `
    document.body.appendChild(host)
    const header = host.querySelector('.studio-browser-header')
    const toolbar = host.querySelector('.studio-browser-toolbar.studio-pane-header')
    const shoulder = host.querySelector('.studio-browser-header .studio-pane-shoulder')
    const workPane = host.querySelector('.studio-browser-work-pane')
    const shoulderStyle = getComputedStyle(shoulder)
    const toolbarStyle = getComputedStyle(toolbar)
    const headerRect = header.getBoundingClientRect()
    const shoulderRect = shoulder.getBoundingClientRect()
    const paneRect = workPane.getBoundingClientRect()
    const result = {
      visibility: shoulderStyle.visibility,
      shoulderBg: shoulderStyle.backgroundColor,
      toolbarBg: toolbarStyle.backgroundColor,
      beforeBottom: getComputedStyle(shoulder, '::before').insetBlockEnd,
      shoulderWidth: shoulderRect.width,
      shoulderBottomDelta: Math.abs(shoulderRect.bottom - paneRect.top),
      headerBottomDelta: Math.abs(headerRect.bottom - paneRect.top),
    }
    host.remove()
    return result
  })
  assert.equal(
    browserHeaderCheck.visibility,
    'visible',
    'Desktop Browser header concave shoulder is visible',
  )
  assert.equal(
    browserHeaderCheck.shoulderBg,
    'rgb(30, 58, 138)',
    'Desktop Browser header shoulder uses the webpage theme color',
  )
  assert.notEqual(
    browserHeaderCheck.toolbarBg,
    'rgb(30, 58, 138)',
    'Desktop Browser toolbar stays on the recessed shell background instead of solid theme fill',
  )
  assert.equal(
    browserHeaderCheck.beforeBottom,
    '0px',
    'Desktop Browser header concave shoulder curve meets the work pane below it',
  )
  assert.ok(
    browserHeaderCheck.shoulderWidth >= 10,
    'Desktop Browser header concave shoulder has visible width',
  )
  assert.ok(
    browserHeaderCheck.shoulderBottomDelta <= 1 && browserHeaderCheck.headerBottomDelta <= 1,
    'Desktop Browser header shoulder sits flush against the work pane top',
  )
  console.log(
    'Detail transitions: opening, switching, closing, rapid selection, retained drafts, immediate unmount, reduced motion, unsupported-browser fallback, light/dark header corners, theme rail clearances and fixed header brands passed.',
  )
} finally {
  await browser.close()
}
