import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(new URL('../apps/design-system/package.json', import.meta.url))
const axePath = require.resolve('axe-core', {
  paths: [dirname(require.resolve('@storybook/addon-a11y/package.json'))],
})
const built = await bundleBrowser(
  {
    stdin: {
      contents: `
      import {createRoot} from 'react-dom/client';
      import {useState} from 'react';
      import {TaskSearchDialog} from '../extension-tasks/src/dialogs/task-search-dialog';
      import {studioThemes} from '../studio-core/src/themes';
      import {accessibleThemeColors} from '../studio-core/src/accessibility';
      window.studioThemes=studioThemes;window.accessibleThemeColors=accessibleThemeColors;
      import {Select, SelectTrigger, SelectValue, SelectContent, SelectItem} from './src/components/ui/select';
      import {Input} from './src/components/ui/input';
      import {Textarea} from './src/components/ui/textarea';
      import {Button} from './src/components/ui/button';
      import {ChoicePicker} from './src/choice-picker';
      import {PageHeader} from './src/page-header';
      import {SettingsGroup,SettingRow,Segmented} from './src/settings-layout';
      import {ChangeTypeFilters} from './src/review/change-types';
      import {Dialog,DialogTrigger,DialogContent,DialogHeader,DialogTitle,DialogDescription} from './src/components/ui/dialog';
      import {Dialog as WebDialog,DialogTrigger as WebTrigger,DialogContent as WebContent,DialogTitle as WebTitle,DialogDescription as WebDescription} from '../web-ui/src/dialog';
      function Confirmation({kind}){const [open,setOpen]=useState(false);const heading=<><DialogTitle>Delete thread?</DialogTitle><DialogDescription>“Improve the project landing page” and its conversation will be permanently deleted.</DialogDescription></>;return <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger>{kind} dialog</DialogTrigger><DialogContent initialFocus={kind==='Custom focus'?'input':undefined}>
          {kind==='Header confirmation'?<DialogHeader>{heading}</DialogHeader>:heading}
          <Input aria-label="Confirmation note"/><div className="flex justify-end gap-2">
            <Button data-autofocus disabled={kind==='Disabled cancel'} hidden={kind==='Hidden cancel'} variant="outline" onClick={()=>setOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={()=>window.deleteActivations=(window.deleteActivations??0)+1}>Delete thread</Button>
          </div></DialogContent></Dialog>}
      function App(){const [value,setValue]=useState('theme-0'),[density,setDensity]=useState('comfortable'),[filter,setFilter]=useState(),[searchMode,setSearchMode]=useState(null);window.openedThreads??=[];return <main style={{padding:24}}>
        <button onClick={()=>setSearchMode('tasks')}>Search threads</button>
        <TaskSearchDialog mode={searchMode} onModeChange={setSearchMode} entries={[{key:'test-thread',projectName:'Studio',source:{name:'Mac Studio'},task:{id:'test-thread',title:'Repair connection',createdAt:'2026-10-23',messages:[]}}]} onSelect={entry=>window.openedThreads.push(entry.key)} onClose={()=>setSearchMode(null)}/>
        <PageHeader title="Artifacts" description="Saved work across computers"><Button>Refresh artifacts</Button><Button>Manage sharing</Button></PageHeader>
        <section id="read-only-header"><PageHeader title="Settings"><span>{'Saved computer settings · '.repeat(8)}</span><Button disabled>Save settings</Button></PageHeader></section>
        <Input aria-label="Path" className="font-mono text-xs md:text-xs" defaultValue="/work/project"/>
        <Button className="font-medium">Medium weight</Button>
        <section id="button-styles" aria-label="Button styles" className="flex flex-wrap gap-2">
          {['default','secondary','outline','ghost','destructive','link'].map(variant=><Button key={variant} variant={variant} onClick={()=>window.buttonActivations=(window.buttonActivations??0)+1}>{variant} action</Button>)}
          <Button disabled onClick={()=>window.disabledActivation=true}>Disabled action</Button>
          <Button disabled aria-busy="true">Pending action</Button>
          <Button asChild variant="outline"><a href="#button-styles">Styled link</a></Button>
        </section>
        <Select value={value} onValueChange={setValue}><SelectTrigger aria-label="Theme"><SelectValue/></SelectTrigger>
          <SelectContent>{Array.from({length:30},(_,i)=><SelectItem key={i} value={'theme-'+i}>Theme {i}</SelectItem>)}</SelectContent>
        </Select>
        <ChoicePicker aria-label="Computer" value="computer-49" onValueChange={value=>window.chosen=value}>{Array.from({length:50},(_,i)=><option key={i} value={'computer-'+i}>Computer {i}</option>)}</ChoicePicker>
        <ChoicePicker aria-label="Access" value="ask" onValueChange={value=>window.access=value}><option value="ask">Ask first</option><option value="edits">Accept edits</option><option value="locked" disabled>Locked</option><option value="full">Full access</option></ChoicePicker>
        <Dialog><DialogTrigger>Picker dialog</DialogTrigger><DialogContent><DialogTitle>Pick a computer</DialogTitle><DialogDescription>Nested picker</DialogDescription><ChoicePicker aria-label="Nested computer" value="nested-0" onValueChange={value=>window.nested=value}>{Array.from({length:50},(_,i)=><option key={i} value={'nested-'+i}>Nested {i}</option>)}</ChoicePicker></DialogContent></Dialog>
        <Dialog><DialogTrigger>Long dialog</DialogTrigger><DialogContent><DialogTitle>Long content</DialogTitle><DialogDescription>Scroll test</DialogDescription>{Array.from({length:40},(_,i)=><p key={i}>Paragraph {i}</p>)}</DialogContent></Dialog>
        <WebDialog><WebTrigger>Hosted dialog</WebTrigger><WebContent><WebTitle>Hosted content</WebTitle><WebDescription>Scroll test</WebDescription>{Array.from({length:40},(_,i)=><p key={i}>Paragraph {i}</p>)}</WebContent></WebDialog>
        <Dialog><DialogTrigger>Editor dialog</DialogTrigger><DialogContent className="flex h-[400px] flex-col gap-0 overflow-hidden p-0"><DialogTitle>Editor</DialogTitle><DialogDescription>Fixed editor layout</DialogDescription><div className="min-h-0 flex-1 overflow-y-auto">{Array.from({length:40},(_,i)=><p key={i}>Line {i}</p>)}</div></DialogContent></Dialog>
        <Dialog><DialogTrigger>Custom close dialog</DialogTrigger><DialogContent className="gap-0 [&_[data-dialog-close]]:hidden"><DialogTitle>Custom editor</DialogTitle><DialogDescription>Editor owns its close button</DialogDescription><DialogTrigger>Finish editing</DialogTrigger></DialogContent></Dialog>
        {['Confirmation','Header confirmation','Custom focus','Disabled cancel','Hidden cancel'].map(kind=><Confirmation key={kind} kind={kind}/>)}
        <div className="studio-settings-page"><div className="studio-settings-content"><SettingsGroup title="Settings spacing"><SettingRow label="Project folder" description="Choose the initial folder for new projects."><Input aria-label="Project folder value" defaultValue="~/Code"/></SettingRow><SettingRow label="Show details" description="Keep labels and controls inside the rounded card."><input type="checkbox" aria-label="Show details" defaultChecked/></SettingRow></SettingsGroup></div></div>
        <SettingsGroup title="Display"><Segmented label="Density" value={density} options={[['comfortable','Comfortable'],['compact','Compact']]} onChange={setDensity}/></SettingsGroup>
        <SettingsGroup title="Advanced display" advanced description="Optional display settings"><Input aria-label="Advanced option"/></SettingsGroup>
        <ChangeTypeFilters files={[{path:'src/app.ts',changeKind:'normal'},{path:'app.test.ts',changeKind:'tests'},{path:'mock.ts',changeKind:'mocks'},{path:'README.md',changeKind:'docs'},{path:'generated.ts',changeKind:'generated'}]} value={filter} onChange={setFilter}/>
        <form aria-label="Test form" onSubmit={event=>{event.preventDefault();window.formValues=Object.fromEntries(new FormData(event.currentTarget))}}>
          <Input name="title" aria-label="Form title" defaultValue="Initial"/>
          <Textarea name="notes" aria-label="Form notes"/>
          <Button type="button">Preview form</Button>
          <Button>Submit form</Button>
        </form>
      </main>};createRoot(document.getElementById('app')).render(<App/>);
    `,
      resolveDir: root + 'packages/studio-ui',
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    {
      path: '@dovo/studio-core',
      importer: root + 'packages/extension-tasks/src/dialogs',
      contents: 'export const useWorkspace=()=>({runtimeRegistry:{profiles:[]},connection:null});',
    },
    {
      path: '../list/use-task-search',
      importer: root + 'packages/extension-tasks/src/dialogs',
      contents: 'export const useTaskSearch=()=>({hits:[],loading:false,failures:[]});',
    },
  ],
)
const browser = await chromium.launch({ headless: true })
try {
  for (const width of [840, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 560 },
      hasTouch: width === 390,
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('http://localhost/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<html class="dark"><body><div id="app"></div></body></html>',
      }),
    )
    await page.goto('http://localhost/')
    const assets = root + 'apps/desktop/dist/assets/'
    for (const file of readdirSync(assets).filter((file) => file.endsWith('.css'))) {
      await page.addStyleTag({ content: readFileSync(assets + file, 'utf8') })
    }
    const backgrounds = () =>
      page.evaluate(() =>
        [document.documentElement, document.body].map(
          (node) => getComputedStyle(node).backgroundColor,
        ),
      )
    const themedBackgrounds = await backgrounds()
    assert.ok(
      themedBackgrounds.every((color) => color !== 'rgba(0, 0, 0, 0)'),
      'Pages without native browser layers retain their themed canvas',
    )
    await page.evaluate(() => (document.documentElement.dataset.nativeBrowserOverlay = 'true'))
    assert.deepEqual(
      await backgrounds(),
      ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'],
      'Native browser layers can expose live pages through the canvas',
    )
    await page.evaluate(() => delete document.documentElement.dataset.nativeBrowserOverlay)
    assert.deepEqual(await backgrounds(), themedBackgrounds)
    await page.addScriptTag({ content: built.outputFiles[0].text })
    const card = page.locator('[data-setting-label="Settings spacing"] [data-slot="card"]')
    const cardBounds = await card.boundingBox()
    for (const row of await card.locator('.studio-setting-row').all()) {
      const copy = await row.locator('.studio-setting-copy').boundingBox()
      const control = await row.locator('.studio-setting-control').boundingBox()
      assert.ok(copy.x - cardBounds.x >= 16, 'Settings labels clear the card edge')
      assert.ok(
        cardBounds.x + cardBounds.width - control.x - control.width >= 16,
        'Settings controls clear the card edge',
      )
      assert.equal(
        await row.evaluate((node) => node.scrollWidth <= node.clientWidth),
        true,
        'Settings rows fit narrow panes',
      )
    }
    const primaryButton = page.getByRole('button', { name: 'default action', exact: true })
    await primaryButton.scrollIntoViewIfNeeded()
    const resting = await primaryButton.boundingBox()
    await primaryButton.focus()
    assert.equal(await primaryButton.evaluate((node) => node.matches(':focus-visible')), true)
    assert.equal(await primaryButton.evaluate((node) => getComputedStyle(node).outlineWidth), '2px')
    assert.notEqual(
      await primaryButton.evaluate((node) => getComputedStyle(node).boxShadow),
      'none',
    )
    assert.equal(
      await primaryButton.evaluate((node) => getComputedStyle(node).transitionProperty),
      'none',
    )
    await primaryButton.press('Enter')
    await primaryButton.press('Space')
    assert.equal(await page.evaluate(() => window.buttonActivations), 2)
    await page
      .getByRole('button', { name: 'Disabled action', exact: true })
      .evaluate((node) => node.click())
    assert.equal(await page.evaluate(() => window.disabledActivation), undefined)
    await primaryButton.hover()
    assert.deepEqual(
      await primaryButton.boundingBox(),
      resting,
      'Focus and hover do not resize buttons',
    )
    if (width === 390) assert.ok(resting.height >= 44, 'Buttons preserve touch target height')
    assert.equal(
      await page.getByRole('link', { name: 'Styled link' }).getAttribute('data-slot'),
      'button',
    )
    const form = page.getByRole('form', { name: 'Test form' })
    await form.getByLabel('Form title').fill('Edited')
    await form.getByLabel('Form notes').fill('Draft')
    await form.getByRole('button', { name: 'Preview form' }).click()
    assert.equal(await page.evaluate(() => window.formValues), undefined)
    await form.getByRole('button', { name: 'Submit form' }).click()
    assert.deepEqual(await page.evaluate(() => window.formValues), {
      title: 'Edited',
      notes: 'Draft',
    })
    const heading = page.getByRole('heading', { name: 'Artifacts', exact: true })
    assert.equal(
      await heading.evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
      'Page actions must leave room for the page title',
    )
    await page.getByRole('button', { name: 'Manage sharing', exact: true }).focus()
    await page.keyboard.press('Tab')
    const readOnlyActions = page.locator('#read-only-header .studio-page-actions')
    assert.equal(
      await readOnlyActions.evaluate((element) => element === document.activeElement),
      true,
      'Keyboard users can reach overflowing labels and disabled header actions',
    )
    assert.equal(
      await readOnlyActions.evaluate((element) => getComputedStyle(element).outlineWidth),
      '2px',
    )
    assert.equal(
      await readOnlyActions.evaluate((element) => getComputedStyle(element).outlineOffset),
      '-2px',
    )
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(
      () => document.querySelector('#read-only-header .studio-page-actions').scrollLeft > 0,
    )
    await page.getByRole('radio', { name: 'Comfortable', exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    assert.equal(
      await page.getByRole('radio', { name: 'Compact', exact: true }).getAttribute('aria-checked'),
      'true',
    )
    const advanced = page.locator('summary').filter({ hasText: 'Advanced display' })
    await advanced.click()
    await page.getByRole('textbox', { name: 'Advanced option' }).waitFor()
    await advanced.click()
    assert.equal(await page.getByRole('textbox', { name: 'Advanced option' }).isVisible(), false)
    const code = page.getByRole('button', { name: 'Code 1', exact: true })
    await code.click()
    assert.equal(await code.getAttribute('aria-pressed'), 'true')
    if (width === 390)
      assert.ok((await code.boundingBox()).height >= 44, 'Filters retain touch targets')
    await page.evaluate(() => (document.documentElement.dataset.highContrast = 'true'))
    assert.equal(
      await code.evaluate(
        (el) => getComputedStyle(el).borderTopColor === getComputedStyle(el).color,
      ),
      true,
      'High contrast selection keeps an outline',
    )
    await page.evaluate(() => delete document.documentElement.dataset.highContrast)
    await code.click()
    assert.equal(
      await page.getByRole('button', { name: 'All 5', exact: true }).getAttribute('aria-pressed'),
      'true',
    )
    if (width === 390) {
      await page.addScriptTag({ path: axePath })
      for (const palette of await page.evaluate(() => Object.keys(window.studioThemes))) {
        for (const highContrast of [false, true]) {
          for (const mode of ['light', 'dark']) {
            await page.evaluate(
              ({ mode, palette, highContrast }) => {
                const root = document.documentElement
                root.dataset.theme = mode
                root.dataset.highContrast = String(highContrast)
                root.classList.toggle('dark', mode === 'dark')
                const colors = window.accessibleThemeColors(
                  window.studioThemes[palette][mode],
                  mode,
                  highContrast,
                )
                for (const [name, value] of Object.entries(colors))
                  root.style.setProperty('--' + name, value)
                root.style.setProperty('--accent', colors.selection)
                root.style.setProperty('--muted', colors.card)
              },
              { mode, palette, highContrast },
            )
            const buttonViolations = await page.evaluate(async () =>
              (
                await window.axe.run('#button-styles', {
                  runOnly: { type: 'rule', values: ['color-contrast'] },
                })
              ).violations.map((item) => ({
                id: item.id,
                nodes: item.nodes.map((node) => node.failureSummary),
              })),
            )
            assert.deepEqual(
              buttonViolations,
              [],
              `${palette} ${mode}: buttons keep readable contrast`,
            )
            for (const name of ['All 5', 'Code 1', 'Tests 1', 'Mocks 1', 'Docs 1', 'Generated 1']) {
              await page.getByRole('button', { name, exact: true }).click()
              const violations = await page.evaluate(async () =>
                (
                  await window.axe.run('[aria-label="Change types"]', {
                    runOnly: { type: 'rule', values: ['color-contrast'] },
                  })
                ).violations.map((item) => ({
                  id: item.id,
                  nodes: item.nodes.map((node) => node.failureSummary),
                })),
              )
              assert.deepEqual(
                violations,
                [],
                `${palette} ${mode} highContrast=${highContrast} ${name}: category labels keep readable contrast`,
              )
            }
          }
        }
      }
      await page.evaluate(() => {
        document.documentElement.removeAttribute('style')
        delete document.documentElement.dataset.highContrast
      })
    }
    await page.getByRole('button', { name: 'Search threads', exact: true }).click()
    const threadSearch = page.getByRole('combobox', { name: 'Go to thread', exact: true })
    await threadSearch.waitFor()
    const closeBox = await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Close', exact: true })
      .boundingBox()
    const scopes = page.getByRole('group', { name: 'Search scope', exact: true })
    const taskScope = scopes.getByRole('button', { name: 'Threads', exact: true })
    const messageScope = scopes.getByRole('button', { name: 'Messages', exact: true })
    const inputBox = await threadSearch.boundingBox()
    assert.ok(
      inputBox.x + inputBox.width <= closeBox.x,
      `Search input stays clear of close: ${JSON.stringify({ inputBox, closeBox })}`,
    )
    const dialogBox = await page.getByRole('dialog').boundingBox()
    for (const scope of [taskScope, messageScope]) {
      const box = await scope.boundingBox()
      assert.ok(
        box.x >= dialogBox.x && box.x + box.width <= dialogBox.x + dialogBox.width,
        'Search scope controls stay inside the dialog',
      )
      assert.ok(box.y >= closeBox.y + closeBox.height, 'Search scope controls stay below close')
      if (width === 390)
        assert.ok(box.height >= 44, 'Mobile search scopes have touch-sized targets')
    }
    assert.equal(await taskScope.getAttribute('aria-pressed'), 'true')
    assert.equal(await messageScope.getAttribute('aria-pressed'), 'false')
    await threadSearch.press('Tab')
    assert.equal(await taskScope.evaluate((node) => node === document.activeElement), true)
    await page.keyboard.press('Tab')
    assert.equal(await messageScope.evaluate((node) => node === document.activeElement), true)
    assert.equal(
      await taskScope.getAttribute('aria-pressed'),
      'true',
      'Tab moves focus without switching search mode',
    )
    await threadSearch.focus()
    for (const event of [
      { key: 'Enter', isComposing: true },
      { key: 'Enter', keyCode: 229 },
    ]) {
      await threadSearch.evaluate(
        (input, event) =>
          input.dispatchEvent(
            new KeyboardEvent('keydown', { ...event, bubbles: true, cancelable: true }),
          ),
        event,
      )
      assert.deepEqual(
        await page.evaluate(() => window.openedThreads),
        [],
        'IME confirmation must not open a thread',
      )
      assert.equal(await threadSearch.isVisible(), true)
    }
    await threadSearch.press('Enter')
    assert.deepEqual(
      await page.evaluate(() => window.openedThreads),
      ['test-thread'],
      'Normal Enter opens the result',
    )
    const style = await page.getByRole('textbox', { name: 'Path' }).evaluate((input) => {
      const css = getComputedStyle(input)
      return { family: css.fontFamily, size: css.fontSize }
    })
    assert.match(style.family, /mono/i)
    assert.equal(style.size, '12px')
    assert.equal(
      await page
        .getByRole('button', { name: 'Medium weight' })
        .evaluate((el) => getComputedStyle(el).fontWeight),
      '500',
    )
    const triggerWidth = (await page.getByRole('combobox', { name: 'Theme' }).boundingBox()).width
    await page.getByRole('combobox', { name: 'Theme' }).click()
    const menu = page.getByRole('listbox')
    await menu.waitFor()
    await menu.evaluate((node) =>
      Promise.all(node.getAnimations().map((animation) => animation.finished)),
    )
    const menuWidth = (await menu.boundingBox()).width
    assert.ok(
      Math.abs(menuWidth - triggerWidth) <= 2,
      `Select menu aligns with its trigger width: ${menuWidth} / ${triggerWidth}`,
    )
    // Wait for Radix positioning and opening animation before measuring.
    await page.waitForFunction(() => {
      const el = document.querySelector('[role="listbox"]')
      return el && getComputedStyle(el).maxHeight !== 'none'
    })
    const rect = await menu.boundingBox()
    assert.ok(rect.y >= 0 && rect.y + rect.height <= 560, JSON.stringify(rect))
    await page.keyboard.press('End')
    await page.getByRole('option', { name: 'Theme 29', exact: true }).evaluate(
      (option) =>
        new Promise((resolve, reject) => {
          let attempts = 0
          const check = () => {
            if (document.activeElement === option) resolve()
            else if (++attempts > 60) reject(new Error('End did not focus the last option'))
            else requestAnimationFrame(check)
          }
          check()
        }),
    )
    await page.keyboard.press('Enter')
    await page.getByRole('combobox', { name: 'Theme' }).filter({ hasText: 'Theme 29' }).waitFor()
    await page.getByRole('button', { name: 'Computer', exact: true }).click()
    const search = page.getByRole('combobox', { name: 'Search computer' })
    await search.waitFor()
    const offset = await search.evaluate((input) => {
      const icon = input.parentElement.querySelector('svg').getBoundingClientRect()
      const field = input.getBoundingClientRect()
      return Math.abs(icon.y + icon.height / 2 - field.y - field.height / 2)
    })
    assert.ok(offset < 1, `Search icon center offset: ${offset}`)
    const selected = await page
      .getByRole('option', { name: 'Computer 49', exact: true })
      .boundingBox()
    const list = await page.getByRole('listbox').boundingBox()
    assert.ok(
      selected.y >= list.y && selected.y + selected.height <= list.y + list.height,
      `Selected computer must be visible when opening: ${JSON.stringify({ selected, list })}`,
    )
    await search.evaluate((input) => {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    assert.equal(await page.evaluate(() => window.chosen), undefined, 'IME Enter must not select')
    assert.equal(await search.isVisible(), true)
    await search.evaluate((input) =>
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })),
    )
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => window.chosen), 'computer-49')
    await page.getByRole('button', { name: 'Computer', exact: true }).click()
    await page.waitForFunction(() => {
      const field = document.querySelector('[aria-label="Search computer"]')
      const bounds = field?.closest('[role=dialog]')?.getBoundingClientRect()
      return (
        bounds &&
        bounds.top >= 0 &&
        bounds.bottom <= innerHeight &&
        document.activeElement === field
      )
    })
    const anchoredSearch = await search.boundingBox()
    const anchoredList = await page.getByRole('listbox').boundingBox()
    const anchoredScroll = await page.evaluate(() => ({
      page: scrollY,
      popover: document.querySelector('[role=dialog]').scrollTop,
    }))
    for (const query of ['Computer 2', 'Computer 49', 'no matching computer']) {
      await search.fill(query)
      if (query.startsWith('no ')) await page.getByText('No matching options.').waitFor()
      assert.deepEqual(
        await search.boundingBox(),
        anchoredSearch,
        'Filtering keeps the search anchored',
      )
      assert.deepEqual(
        await page.getByRole('listbox').boundingBox(),
        anchoredList,
        'Results reserve their viewport',
      )
    }
    await page.getByRole('button', { name: 'Clear search', exact: true }).click()
    assert.equal(await search.inputValue(), '')
    assert.equal(await search.evaluate((node) => node === document.activeElement), true)
    for (const key of ['End', 'Home', 'ArrowUp', 'ArrowDown']) {
      await search.press(key)
      const active = page.locator(
        '[id="' + (await search.getAttribute('aria-activedescendant')) + '"]',
      )
      const row = await active.boundingBox(),
        viewport = await page.getByRole('listbox').boundingBox()
      assert.ok(
        row.y >= viewport.y - 1 && row.y + row.height <= viewport.y + viewport.height + 1,
        key + ' keeps the active option visible',
      )
      assert.deepEqual(await search.boundingBox(), anchoredSearch)
      assert.deepEqual(
        await page.evaluate(() => ({
          page: scrollY,
          popover: document.querySelector('[role=dialog]').scrollTop,
        })),
        anchoredScroll,
        'Keyboard navigation scrolls only results',
      )
    }
    await page.keyboard.press('Escape')

    const access = page.getByRole('button', { name: 'Access', exact: true })
    await access.scrollIntoViewIfNeeded()
    const field = await access.boundingBox()
    await access.press('Enter')
    const shortList = page.getByRole('listbox', { name: 'Access', exact: true })
    await shortList.waitFor()
    assert.equal(await page.getByRole('combobox', { name: 'Search access' }).count(), 0)
    assert.equal(await shortList.evaluate((node) => node === document.activeElement), true)
    const options = await shortList.boundingBox()
    assert.ok(
      Math.min(
        Math.abs(options.y - field.y - field.height),
        Math.abs(field.y - options.y - options.height),
      ) < 16 && Math.abs(options.x - field.x) < 16,
      `A short list opens beside its field: ${JSON.stringify({ field, options })}`,
    )
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => window.access), 'full', 'Arrows skip a locked option')
    await shortList.waitFor({ state: 'hidden' })
    assert.equal(await access.evaluate((node) => node === document.activeElement), true)
    await access.press('Enter')
    await page.keyboard.press('a')
    await page.keyboard.press('a')
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => window.access), 'ask', 'A letter jumps to its options')

    await page.getByRole('button', { name: 'Picker dialog', exact: true }).click()
    const pickerDialog = page.getByRole('dialog', { name: 'Pick a computer', exact: true })
    await pickerDialog.getByRole('button', { name: 'Nested computer', exact: true }).click()
    const nestedList = page.getByRole('listbox', { name: 'Nested computer', exact: true })
    await nestedList.hover()
    await page.mouse.wheel(0, 400)
    await page.waitForFunction(
      () => document.querySelector('[role=listbox][aria-label="Nested computer"]').scrollTop > 0,
    )
    await page.keyboard.press('Escape')
    await nestedList.waitFor({ state: 'hidden' })
    assert.equal(await pickerDialog.isVisible(), true, 'Escape closes only the picker')
    await pickerDialog.getByRole('button', { name: 'Nested computer', exact: true }).click()
    await page.getByRole('option', { name: 'Nested 3', exact: true }).click()
    assert.equal(await page.evaluate(() => window.nested), 'nested-3')
    assert.equal(await pickerDialog.isVisible(), true)
    await page.keyboard.press('Escape')
    await pickerDialog.waitFor({ state: 'hidden' })
    for (const kind of [
      'Confirmation',
      'Header confirmation',
      'Custom focus',
      'Disabled cancel',
      'Hidden cancel',
    ]) {
      const trigger = page.getByRole('button', { name: kind + ' dialog', exact: true })
      await trigger.focus()
      await trigger.press('Enter')
      const dialog = page.getByRole('dialog', { name: 'Delete thread?', exact: true })
      const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
      const safeConfirmation = kind === 'Confirmation' || kind === 'Header confirmation'
      const initial = safeConfirmation ? cancel : dialog.getByRole('textbox')
      await initial.evaluate(
        (element) =>
          new Promise((resolve, reject) => {
            let frames = 0
            const check = () => {
              if (document.activeElement === element) resolve()
              else if (++frames > 60) reject(new Error('Dialog initial focus did not settle'))
              else requestAnimationFrame(check)
            }
            check()
          }),
      )
      if (safeConfirmation) {
        await page.keyboard.press('Tab')
        assert.equal(
          await dialog
            .getByRole('button', { name: 'Delete thread', exact: true })
            .evaluate((element) => element === document.activeElement),
          true,
        )
        await page.keyboard.press('Tab')
        const close = dialog.getByRole('button', { name: 'Close', exact: true })
        assert.equal(await close.evaluate((element) => element === document.activeElement), true)
        const closeBounds = await close.boundingBox()
        const description = await dialog.locator('[data-slot="dialog-description"]').boundingBox()
        const focusOutset = await close.evaluate((element) => {
          const style = getComputedStyle(element)
          return parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
        })
        assert.ok(
          description.y >= closeBounds.y + closeBounds.height + focusOutset,
          `Focused close must clear description: ${JSON.stringify({ closeBounds, description, focusOutset })}`,
        )
        await page.keyboard.press('Tab')
        assert.equal(
          await dialog
            .getByRole('textbox')
            .evaluate((element) => element === document.activeElement),
          true,
          'Tab wraps within the dialog',
        )
        await page.keyboard.press('Shift+Tab')
        assert.equal(await close.evaluate((element) => element === document.activeElement), true)
        await page.keyboard.press('Escape')
        assert.equal(await dialog.count(), 0)
        await trigger.press('Enter')
        await cancel.press('Enter')
        assert.equal(await dialog.count(), 0, 'Enter on initial Cancel dismisses the confirmation')
        assert.equal(await page.evaluate(() => window.deleteActivations), undefined)
      } else {
        await page.keyboard.press('Escape')
      }
      await trigger.evaluate(
        (element) =>
          new Promise((resolve, reject) => {
            let frames = 0
            const check = () => {
              if (document.activeElement === element) resolve()
              else if (++frames > 60) reject(new Error('Dialog did not restore trigger focus'))
              else requestAnimationFrame(check)
            }
            check()
          }),
      )
    }
    for (const name of ['Long dialog', 'Hosted dialog', 'Editor dialog']) {
      await page.getByRole('button', { name, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.evaluate((el) => (el.scrollTop = el.scrollHeight))
      const close = dialog.getByRole('button', { name: 'Close', exact: true })
      const bounds = await close.boundingBox()
      const panel = await dialog.boundingBox()
      assert.ok(
        bounds.y >= panel.y && bounds.y + bounds.height <= panel.y + panel.height,
        'Close stays inside the scrollable dialog',
      )
      assert.ok(
        bounds.x >= panel.x && bounds.x + bounds.width <= panel.x + panel.width,
        'Close stays within custom dialog widths and padding',
      )
      assert.ok(
        bounds.y >= 0 && bounds.y + bounds.height <= 560,
        `${name} close remains visible: ${JSON.stringify(bounds)}`,
      )
      await close.click()
      assert.equal(await dialog.count(), 0)
    }
    await page.getByRole('button', { name: 'Custom close dialog', exact: true }).click()
    assert.equal(
      await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).count(),
      0,
    )
    await page.keyboard.press('Escape')
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(
    'Shared controls: button focus, keyboard activation, touch targets, theme contrast, constrained select and searchable picker passed at 840px and 390px.',
  )
} finally {
  await browser.close()
}
