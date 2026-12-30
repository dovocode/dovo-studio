import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const mobile = root + 'apps/mobile'
const require = createRequire(new URL('../apps/design-system/package.json', import.meta.url))
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: mobile,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';
import {Text} from './src/ui/content/text';import {MobileThemeContext,createMobileTheme} from './src/ui/theme';
import {ScrollView,View} from 'react-native';import {Chip,chipRow} from './src/ui/controls/chip';
import {ListSectionHeader,NeedsInputMarker} from './src/tasks/list/list-section';
import {ThreadFindBar} from './src/tasks/conversation/components/thread-find-bar';
const messages=[{id:'one',role:'user',text:'Fix the pairing flow'},{id:'two',role:'assistant',text:'The pairing flow works'}];
function Controls(){const [selected,setSelected]=useState(false);const [open,setOpen]=useState(true);return <View testID="controls" style={{width:390}}>
<View testID="chip row"><ScrollView horizontal style={chipRow}><Chip label="All" selected={selected} onPress={()=>setSelected(!selected)}/><Chip label="Drafts" count={2} role="tab" disabled onPress={()=>{throw Error('disabled')}}/></ScrollView></View>
<ListSectionHeader section="needs-input" title="Needs input" count={1} expanded={open} accessibilityLabel="Needs input, 1 tasks" spaced={false} onPress={()=>setOpen(!open)}/>
<View><Text testID="waiting">Waiting thread</Text><NeedsInputMarker/></View><View><Text testID="other">Other thread</Text></View>
<ThreadFindBar messages={messages} onSelectMessage={hit=>{window.found=hit.messageId}} onClose={()=>{window.findClosed=true}}/>
</View>}
function App(){const [dark,setDark]=useState(true);window.setDark=setDark;const theme=createMobileTheme('dovo',dark?'dark':'light');return <MobileThemeContext.Provider value={theme}><Controls/><Text testID="bare">Active. This Bot keeps one conversation.</Text><Text style={{color:'#ff0000'}} testID="parent">Error <Text testID="nested">inherits red</Text><Text testID="explicit" style={{color:'#00ff00'}}>explicit green</Text></Text><Text testID="sized" style={{fontSize:20,lineHeight:24}}>Sized</Text><Text testID="button" style={{color:'#000000'}}>Explicit button label</Text></MobileThemeContext.Provider>};createRoot(document.getElementById('app')).render(<App/>);`,
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    format: 'iife',
    platform: 'browser',
    alias: {
      'react-native': require.resolve('react-native-web'),
      react: mobile + '/node_modules/react',
      'react-dom': mobile + '/node_modules/react-dom',
      '@dovo/protocol': root + 'packages/protocol/src/index.ts',
    },
    define: { 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
  },
  [
    { path: 'expo', contents: 'export const requireOptionalNativeModule=()=>null;' },
    {
      path: '../../runtime/preferences/app-preferences',
      importer: mobile + '/src/ui/content/',
      contents: 'export const carZoom=1.4;export const useCarMode=()=>false;',
    },
    ...[
      ['./icon', 'ui/controls/'],
      ['../../ui/controls/icon', 'tasks/list/list-section'],
      ['../../../ui/controls/icon', 'tasks/conversation/components/thread-find-bar'],
    ].map(([path, importer]) => ({
      path,
      importer: mobile + '/src/' + importer,
      contents: 'export const Icon=()=>null;',
    })),
  ],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.getByTestId('bare').waitFor()
  const color = (id) => page.getByTestId(id).evaluate((node) => getComputedStyle(node).color)
  const dark = await color('bare')
  assert.notEqual(dark, 'rgb(0, 0, 0)')
  assert.equal(await color('nested'), 'rgb(255, 0, 0)')
  assert.equal(await color('explicit'), 'rgb(0, 255, 0)')
  assert.equal(await color('button'), 'rgb(0, 0, 0)')

  const box = (locator) => locator.boundingBox()
  const all = page.getByRole('button', { name: 'All', exact: true })
  const drafts = page.getByRole('tab', { name: 'Drafts', exact: true })
  assert.ok((await box(all)).width >= 44)
  assert.equal((await box(drafts)).height, 44, 'A chip owns its full touch target')
  assert.equal(
    (await box(page.getByTestId('chip row'))).height,
    32,
    'A chip row takes only its visible height',
  )
  await all.click()
  assert.equal(await all.getAttribute('aria-selected'), 'true')
  await all.click()
  assert.equal(await all.getAttribute('aria-selected'), 'false')
  assert.equal(await drafts.getAttribute('aria-disabled'), 'true')

  assert.equal(
    (await box(page.getByTestId('waiting'))).x,
    (await box(page.getByTestId('other'))).x,
    'The needs-input marker does not indent its row',
  )
  assert.equal((await box(page.getByTestId('Needs input marker'))).width, 3)
  const section = page.getByRole('button', { name: 'Needs input, 1 tasks', exact: true })
  const sectionBox = await box(section)
  const sectionTitle = await box(section.getByText('Needs input', { exact: true }))
  const sectionCount = await box(section.getByText('1', { exact: true }))
  assert.deepEqual(
    [
      Math.round(sectionTitle.x - sectionBox.x),
      Math.round(sectionBox.x + sectionBox.width - sectionCount.x - sectionCount.width),
    ],
    [21, 10],
    'A section title starts after the 10pt inset and the dot, and the count ends at the right inset',
  )
  assert.equal(await section.getAttribute('aria-expanded'), 'true')
  await section.click()
  assert.equal(await section.getAttribute('aria-expanded'), 'false')

  const find = page.getByLabel('Search', { exact: true })
  const previous = page.getByRole('button', { name: 'Previous', exact: true })
  const next = page.getByRole('button', { name: 'Next', exact: true })
  for (const button of [previous, next, page.getByRole('button', { name: 'Close', exact: true })]) {
    const { width, height } = await box(button)
    assert.deepEqual([width, height], [44, 44])
  }
  assert.equal(await next.getAttribute('aria-disabled'), 'true')
  await find.fill('pairing')
  await page.getByText('1/2', { exact: true }).waitFor()
  assert.notEqual(await next.getAttribute('aria-disabled'), 'true')
  await next.click()
  await page.getByText('2/2', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.found), 'two')
  await previous.click()
  await page.getByText('1/2', { exact: true }).waitFor()
  await find.fill('absent')
  await page.getByText('0/0', { exact: true }).waitFor()
  assert.equal(await previous.getAttribute('aria-disabled'), 'true')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  assert.equal(await page.evaluate(() => window.findClosed), true)

  await page.evaluate(() => window.setDark(false))
  await page.waitForFunction(
    (previous) =>
      getComputedStyle(document.querySelector('[data-testid="bare"]')).color !== previous,
    dark,
  )
  assert.equal(await color('nested'), 'rgb(255, 0, 0)')
  assert.equal(
    await page.getByTestId('sized').evaluate((node) => getComputedStyle(node).fontSize),
    '20px',
  )
  console.log(
    'Shared mobile Text: live light/dark theme, explicit colors and nested inheritance pass with real RN Web.\nShared mobile controls: 44pt chips in a 32pt row, left-aligned section titles with right-aligned counts, aligned needs-input rows and find navigation pass.',
  )
} finally {
  await browser.close()
}
