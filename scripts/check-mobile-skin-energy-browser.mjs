import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const overlay = `${root}apps/mobile/src/ui/skin-overlay.tsx`
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';import {MobileSkinOverlay} from '${overlay}';
const app=createRoot(document.getElementById('app'));app.render(<MobileSkinOverlay/>);window.unmount=()=>app.unmount();`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: root + 'apps/mobile/node_modules/react',
      '@dovo/design': root + 'packages/design/src/index.ts',
    },
    nodePaths: [root + 'apps/mobile/node_modules', root + 'node_modules'],
  },
  [
    {
      path: 'react-native',
      contents: `
const states=new Set();export const AppState={currentState:'active',addEventListener:(_,listener)=>{states.add(listener);return {remove:()=>states.delete(listener)}}};
window.setAppState=state=>{AppState.currentState=state;for(const listener of states)listener(state)};
export const Platform={OS:'ios'},StyleSheet={absoluteFill:{}},useWindowDimensions=()=>({height:844});
export const View=({children,testID})=><div data-testid={testID}>{children}</div>;
class Value{setValue(){} interpolate(){return 0}}
const idle=()=>({});
export const Animated={Value,View:({children})=><div data-moving="true">{children}</div>,delay:idle,timing:idle,sequence:idle,loop:()=>({start(){window.running++},stop(){window.running--}})};`,
    },
    {
      path: 'expo',
      contents: `
const listeners=new Map([['onLowPowerModeChange',new Set()],['onThermalStateChange',new Set()]]);let enabled=window.startsInLowPower,thermal='nominal';
window.setLowPower=value=>{enabled=value;for(const listener of listeners.get('onLowPowerModeChange'))listener({enabled:value})};
window.setThermalState=value=>{thermal=value;for(const listener of listeners.get('onThermalStateChange'))listener({state:value})};
window.powerListeners=()=>[...listeners.values()].reduce((sum,set)=>sum+set.size,0);
export const requireOptionalNativeModule=()=>window.withoutModule?null:{isLowPowerMode:()=>enabled,getThermalState:()=>thermal,addListener:(event,listener)=>{const set=listeners.get(event)??new Set();listeners.set(event,set);set.add(listener);return {remove:()=>set.delete(listener)}}};`,
    },
    {
      path: './theme',
      importer: overlay,
      contents: `export const useTheme=()=>({skin:'winter',mode:'dark',skinEffects:'lively',reduceMotion:false});`,
    },
  ],
)
const browser = await chromium.launch()
try {
  const open = async (startsInLowPower, withoutModule = false) => {
    const page = await browser.newPage()
    page.on('pageerror', (error) => {
      throw error
    })
    await page.setContent('<div id="app"></div>')
    await page.evaluate((options) => Object.assign(window, { running: 0 }, options), {
      startsInLowPower,
      withoutModule,
    })
    await page.addScriptTag({ content: built.outputFiles[0].text })
    await page.getByTestId('Mobile skin overlay winter').waitFor({ state: 'attached' })
    return page
  }
  const running = (page, count) =>
    page.waitForFunction((expected) => window.running === expected, count)

  const page = await open(false)
  await running(page, 14)
  await page.evaluate(() => window.setLowPower(true))
  await running(page, 0)
  assert.equal(await page.locator('[data-moving]').count(), 0)
  assert.ok(
    (await page.getByTestId('Mobile skin overlay winter').locator('div').count()) >= 14,
    'The static skin keeps its particles',
  )
  await page.evaluate(() => window.setAppState('background'))
  await page.evaluate(() => window.setAppState('active'))
  await page.waitForTimeout(100)
  await running(page, 0)
  await page.evaluate(() => window.setLowPower(false))
  await running(page, 14)
  await page.evaluate(() => window.setThermalState('serious'))
  await running(page, 0)
  await page.evaluate(() => window.setThermalState('nominal'))
  await running(page, 14)
  assert.equal(await page.evaluate(() => window.powerListeners()), 2)
  await page.evaluate(() => window.unmount())
  await running(page, 0)
  assert.equal(await page.evaluate(() => window.powerListeners()), 0)

  const saving = await open(true)
  await saving.waitForTimeout(100)
  await running(saving, 0)
  await saving.evaluate(() => window.setLowPower(false))
  await running(saving, 14)

  await running(await open(false, true), 14)
  console.log(
    'Mobile skin energy: Low Power Mode shows the static skin, normal power resumes motion, and app builds without the power module keep moving.',
  )
} finally {
  await browser.close()
}
