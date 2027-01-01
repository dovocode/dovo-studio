import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFileSync, readdirSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const built = await build({
  stdin: {
    contents: `
import {createRoot} from 'react-dom/client';import Usage from '../studio-shell/src/app-settings/usage.tsx';
createRoot(document.getElementById('app')).render(<Usage/>);`,
    resolveDir: root + 'packages/extension-tasks',
    loader: 'tsx',
  },
  plugins: [
    {
      name: 'usage-fixture',
      setup(builder) {
        builder.onResolve({ filter: /^@dovo\/studio-ui$/ }, () => ({
          path: 'usage-ui',
          namespace: 'fixture',
        }))
        builder.onResolve({ filter: /^@dovo\/studio-core$/ }, ({ path }) => ({
          path,
          namespace: 'fixture',
        }))
        builder.onResolve({ filter: /^\.\/reset-credits$/ }, ({ path }) => ({
          path,
          namespace: 'fixture',
        }))
        builder.onResolve({ filter: /^\.\/layout$/ }, () => ({
          path: root + 'packages/studio-ui/src/settings-layout.tsx',
        }))
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
          contents:
            path === 'usage-ui'
              ? `export {Badge} from '${root}packages/studio-ui/src/components/ui/badge.tsx';export {Disclosure} from '${root}packages/studio-ui/src/disclosure.tsx';export {Button} from '${root}packages/studio-ui/src/components/ui/button.tsx';export {Checkbox} from '${root}packages/studio-ui/src/components/ui/checkbox.tsx';export {Input} from '${root}packages/studio-ui/src/components/ui/input.tsx';export * from '${root}packages/studio-ui/src/components/ui/select.tsx';export {ChoicePicker} from '${root}packages/studio-ui/src/choice-picker.tsx';export const Tooltip=({children})=><>{children}</>;export const TooltipTrigger=({children})=>children;export const TooltipContent=()=>null;`
              : path === './reset-credits'
                ? 'export const ResetCredits=()=>null;'
                : `
import {useSyncExternalStore} from 'react';
export * from '@dovo/protocol';
export {formatUsageHistoryCsv,formatUsageHistoryJson} from '${root}packages/studio-core/src/usage-export-format.ts';
const now=Date.now();
const turn=(id,age)=>({id,assistantId:id,agentId:'agent',provider:'codex',model:'gpt-6.1-sol',status:'completed',startedAt:new Date(now-age*86400000).toISOString(),finishedAt:new Date(now-age*86400000+60000).toISOString(),usageAccount:{id:'account',label:'Personal',subscription:'Pro'}});
const tasks=[{id:'task',title:'Improve composer',example:false,turns:[{...turn('recent',1),tokens:12000,estimatedCostUsd:.035},turn('partial',2),turn('older',20)]}];
const reading={provider:'codex',updatedAt:new Date(now).toISOString(),usedPercent:92,window:'5-hour',durationMins:300,resetsAt:Math.floor(now/1000)+3600,account:{id:'account',label:'Personal',subscription:'Pro'}};
const initialRuntimes=[{connected:true,profile:{id:'mac',name:'Mac',connection:{address:'http://runtime',token:'test-token'}},snapshot:{usageRetentionSupported:true,unattendedSpendLimitSupported:true,unattendedSpendLimitUsd:null,workspace:{tasks,planLimits:[reading,{...reading,window:'Weekly',usedPercent:40,resetsAt:Math.floor(now/1000)-10}]}}}];
let runtimes=initialRuntimes;
const cache={read:async()=>null,write:async()=>{}};
window.storedUsage={days:null,count:300,oldest:'2025-01-01T00:00:00.000Z',newest:new Date(now).toISOString()};window.retentionWrites=[];window.exportReads=[];window.usageProbes=0;window.usageWrites=[];window.usageReads=[];window.hubWrites=[];window.hubEntries=[];window.failHubWrite=false;
const hubRead=(path,input)=>{
 if(path==='/api/usage/hubs/read')return window.hubEntries;
 if(path==='/api/usage/hubs/remove'){window.hubEntries=window.hubEntries.filter(h=>h.id!==input.id);return window.hubEntries}
 if(path==='/api/usage/hubs/write'){
  window.hubWrites.push(input);
  if(window.failHubWrite)throw new Error('Hub unavailable');
  const old=window.hubEntries.find(h=>h.id===input.id);
  if((!old||old.url!==input.url)&&!input.managementKey)throw new Error('Missing management key');
  const value={id:input.id||'hub',label:input.label,url:input.url,enabled:input.enabled,checkedAt:new Date().toISOString(),limits:[{provider:'claude',window:'Session',windowId:'five_hour',usedPercent:25,updatedAt:new Date().toISOString(),account:{id:'hub-account',label:'Hub account'}}]};
  window.hubEntries=[...window.hubEntries.filter(h=>h.id!==value.id),value];return window.hubEntries;
 }
};

const readRuntime=async(profile,path,input)=>{window.usageReads.push(path);if(path==='/api/agents/availability')return [];if(path==='/api/usage/storage/read')return window.storedUsage;if(path==='/api/usage/storage/write'){window.retentionWrites.push(input);window.storedUsage={...window.storedUsage,days:input.days,count:input.days===null?window.storedUsage.count:1};return window.storedUsage};if(path==='/api/usage/storage/export'){window.exportReads.push(input);return {sourceId:'stable',records:input.cursor?[{id:'last-old-record'}]:Array.from({length:256},(_,i)=>({id:'old-record-'+i})),...(input.cursor?{}:{next:{at:'2025-01-01T00:00:00.000Z',id:'old-record-255'}})}};if(path.startsWith('/api/usage/hubs/'))return hubRead(path,input);if(path==='/api/usage/limits/read'){window.usageProbes++;return {checkedAt:new Date().toISOString(),accounts:[{agentId:'agent',provider:'codex',status:'ok'}],hubs:window.hubEntries.map(hub=>window.partialHub?{...hub,error:'1 of 2 accounts could not report limits.',accounts:[{id:'good',provider:'claude',account:{id:'hub-account',label:'Hub account'},status:'ok'},{id:'bad',provider:'claude',account:{id:'unreported',label:'Failed hub account'},status:'failed'}]}:hub)}};if(path==='/api/usage/prices/write'){window.usageWrites.push(input);return {ok:true}};if(path==='/api/runtime/preferences/save'){(window.limitWrites??=[]).push(input);return {unattendedSpendLimitUsd:input.unattendedSpendLimitUsd}};return {sourceId:'stable',records:[],notices:[]}};
const listeners=new Set();const subscribe=callback=>{listeners.add(callback);return ()=>listeners.delete(callback)};
window.changeUsageScenario=scenario=>{runtimes=scenario==='unpaired'?[]:initialRuntimes.map(entry=>({...entry,snapshot:{workspace:{tasks:scenario==='empty'?[]:scenario==='zero'?[{...tasks[0],turns:[{...turn('zero',1),tokens:0,estimatedCostUsd:0}]}]:scenario==='missing'?[{...tasks[0],turns:[turn('missing',1)]}]:tasks,planLimits:[]}}}));listeners.forEach(callback=>callback())};
window.reportSpendLimit=value=>{runtimes=runtimes.map(entry=>({...entry,snapshot:{...entry.snapshot,unattendedSpendLimitUsd:value}}));listeners.forEach(callback=>callback())};
export const useWorkspace=()=>{useSyncExternalStore(subscribe,()=>runtimes);return {runtimes,readRuntime,refreshRuntime:async()=>{},runtimeReadCache:()=>cache}};export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));`,
          resolveDir: root + 'packages/studio-shell',
          loader: 'tsx',
        }))
      },
    },
  ],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  conditions: ['development'],
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 1000 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent(
    '<html class="dark"><body style="margin:0"><div id="app" style="height:100vh"></div></body></html>',
  )
  const assets = root + 'apps/desktop/dist/assets'
  for (const file of readdirSync(assets).filter((file) => file.endsWith('.css')))
    await page.addStyleTag({ content: readFileSync(assets + '/' + file, 'utf8') })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.getByText('Activity overview', { exact: true }).waitFor()
  await page.getByText('1 of 2 turns reported', { exact: true }).waitFor()
  await page.waitForFunction(() => window.usageReads.includes('/api/usage/history/read'))
  assert.equal(
    await page.evaluate(() => window.usageProbes),
    0,
    'Opening Costs must not probe subscription accounts',
  )
  const historyReads = await page.evaluate(
    () => window.usageReads.filter((path) => path === '/api/usage/history/read').length,
  )
  await page.getByRole('radio', { name: 'Limits', exact: true }).click()
  await page.waitForFunction(() => window.usageProbes === 2)
  assert.equal(
    await page.evaluate(
      () => window.usageReads.filter((path) => path === '/api/usage/history/read').length,
    ),
    historyReads,
    'Opening Limits must not download history',
  )
  if ((await page.getByRole('progressbar').count()) !== 1)
    throw new Error('Expired limits appeared as a live progress bar')
  assert.equal(
    await page.getByRole('progressbar').getAttribute('aria-valuetext'),
    '8% left. Even pace: 80% of window elapsed',
  )
  await page.getByText(/· Even pace: 80% of window elapsed/).waitFor()
  const mark = await page.locator('[data-pace-mark]').boundingBox()
  const track = await page.getByRole('progressbar').boundingBox()
  assert.ok(
    mark && track && Math.abs(mark.x + mark.width / 2 - (track.x + track.width * 0.2)) < 2,
    'The pace mark sits at the even-use point of the remaining bar',
  )
  const limitField = page.getByLabel(/^Limit in USD for /)
  // An empty field never turns the limit off; that stays the Turn off action.
  await page.getByRole('button', { name: 'Save limit', exact: true }).click()
  await page
    .getByText('Enter an amount in USD above 0 and up to 10,000.', { exact: true })
    .waitFor()
  // A snapshot that arrives after the page opened fills the untouched field.
  await page.evaluate(() => window.reportSpendLimit(3))
  await page.getByText('$3.00 per thread family', { exact: true }).waitFor()
  assert.equal(await limitField.inputValue(), '3')
  await limitField.fill('20000')
  await page.getByRole('button', { name: 'Save limit', exact: true }).click()
  await page
    .getByText('Enter an amount in USD above 0 and up to 10,000.', { exact: true })
    .waitFor()
  await limitField.fill('5')
  await page.getByRole('button', { name: 'Save limit', exact: true }).click()
  await page.getByText('Limit saved.', { exact: true }).waitFor()
  await page.getByText('$5.00 per thread family', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.limitWrites), [{ unattendedSpendLimitUsd: 5 }])
  // Another device changes the limit: the field follows it.
  await page.evaluate(() => window.reportSpendLimit(7))
  await page.getByText('$7.00 per thread family', { exact: true }).waitFor()
  assert.equal(await limitField.inputValue(), '7')
  mkdirSync(root + 'work/usage-preview', { recursive: true })
  await page.screenshot({ path: root + 'work/usage-preview/limits.png', fullPage: true })
  await page.getByText(/300 records · 2025-01-01/).waitFor()
  for (const [index, label] of ['first', 'next'].entries()) {
    const downloadPromise = page.waitForEvent('download')
    await page
      .getByRole('button', { name: `Export ${label} page, up to 256 records`, exact: true })
      .click()
    const download = await downloadPromise
    assert.equal(download.suggestedFilename(), `dovo-usage-stable-${index + 1}.json`)
    const exported = JSON.parse(readFileSync(await download.path(), 'utf8'))
    assert.equal(exported.sourceId, 'stable')
    assert.equal(exported.records.length, index === 0 ? 256 : 1)
    assert.equal(!!exported.next, index === 0)
  }
  assert.deepEqual(await page.evaluate(() => window.exportReads), [
    { cursor: undefined },
    { cursor: { at: '2025-01-01T00:00:00.000Z', id: 'old-record-255' } },
  ])
  await page
    .getByText('Last page exported. The next export starts again.', { exact: true })
    .waitFor()
  const retention = page.getByRole('spinbutton', { name: 'Usage retention days', exact: true })
  await retention.fill('0')
  await page.getByRole('button', { name: 'Save retention and clean up', exact: true }).click()
  await page
    .getByText('Enter 1 to 36500 days, or leave blank to keep all.', { exact: true })
    .waitFor()
  assert.deepEqual(await page.evaluate(() => window.retentionWrites), [])
  await retention.fill('30')
  await page.getByRole('button', { name: 'Save retention and clean up', exact: true }).click()
  await page.getByText(/1 records .*Keep 30 days/).waitFor()
  await retention.fill('')
  await page.getByRole('button', { name: 'Save retention and clean up', exact: true }).click()
  await page.getByText(/1 records .*Keep all/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.retentionWrites), [
    { days: 30 },
    { days: null },
  ])
  await page.getByRole('radio', { name: 'Costs', exact: true }).click()
  await page.getByRole('radio', { name: 'Models', exact: true }).click()
  await page.getByText('Models by agent time', { exact: true }).waitFor()
  await page.getByRole('radio', { name: 'Threads', exact: true }).click()
  await page.getByText('Improve composer', { exact: true }).waitFor()
  await page.getByRole('combobox', { name: 'Period', exact: true }).click()
  await page.getByRole('option', { name: 'Last 30 days', exact: true }).click()
  await page.getByText('1 of 3 turns reported', { exact: true }).waitFor()
  await page.getByRole('combobox', { name: 'Period', exact: true }).click()
  await page.getByRole('option', { name: 'Last 90 days', exact: true }).click()
  for (const [width, scale] of [
    [320, 1],
    [390, 1],
    [768, 1],
    [1100, 1],
    [390, 2],
    [768, 2],
  ]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.evaluate(
      (scale) => (document.documentElement.style.fontSize = 16 * scale + 'px'),
      scale,
    )
    const bars = page.getByRole('region', { name: 'Daily usage', exact: true }).getByRole('img')
    assert.ok((await bars.count()) >= 90)
    assert.equal(
      await bars.evaluateAll((nodes) =>
        nodes.every((node) => node.getBoundingClientRect().width >= 1),
      ),
      true,
      'Quarterly chart keeps visible bars at ' + width,
    )
    assert.equal(
      await bars.evaluateAll((nodes) =>
        nodes.every((node) => {
          const box = node.getBoundingClientRect(),
            parent = node.parentElement.getBoundingClientRect()
          return box.left >= parent.left && box.right <= parent.right
        }),
      ),
      true,
      'Quarterly bars stay inside the chart at ' + width,
    )
  }
  await page.setViewportSize({ width: 1100, height: 1000 })
  await page.evaluate(() => (document.documentElement.style.fontSize = ''))
  await page.getByText('Custom API-equivalent prices', { exact: true }).click()
  await page.getByRole('spinbutton', { name: 'Input', exact: true }).fill('2')
  await page.getByRole('spinbutton', { name: 'Output', exact: true }).fill('10')
  await page.getByRole('button', { name: 'Save prices', exact: true }).click()
  await page.waitForFunction(() => window.usageWrites.length === 1)
  const write = await page.evaluate(() => window.usageWrites[0])
  if (write.model !== 'gpt-6.1-sol' || write.price.cacheRead !== 2)
    throw new Error('Custom prices did not preserve the exact model ID and default cache rate')
  mkdirSync(root + 'work/usage-preview', { recursive: true })
  await page.screenshot({ path: root + 'work/usage-preview/desktop.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: root + 'work/usage-preview/narrow.png', fullPage: true })
  await page.getByRole('radio', { name: 'Tokens', exact: true }).click()
  const chart = page.getByRole('region', { name: 'Daily usage', exact: true })
  assert.ok(
    (await chart.getByRole('img', { name: /Tokens not reported/ }).count()) > 0,
    'Missing token reports must not be labeled zero',
  )
  await page.evaluate(() => window.changeUsageScenario('missing'))
  await chart
    .getByRole('status')
    .filter({ hasText: 'No tokens reported in this period.' })
    .waitFor()
  assert.equal(await chart.getByRole('img').count(), 0)
  await page.getByRole('radio', { name: 'Costs', exact: true }).click()
  await chart.getByRole('status').filter({ hasText: 'No priced usage in this period.' }).waitFor()
  await page.evaluate(() => window.changeUsageScenario('zero'))
  await chart
    .getByRole('status')
    .filter({ hasText: 'Reported cost is $0.00 in this period.' })
    .waitFor()
  await page.getByRole('radio', { name: 'Tokens', exact: true }).click()
  await chart
    .getByRole('status')
    .filter({ hasText: 'Reported token usage is zero in this period.' })
    .waitFor()
  await page.evaluate(() => window.changeUsageScenario('empty'))
  await chart.getByRole('status').filter({ hasText: 'No usage in this period.' }).waitFor()
  assert.equal(
    await chart.getByRole('img').count(),
    0,
    'Empty chart has no invisible bars beside its message',
  )
  const message = await chart.getByRole('status').boundingBox()
  const chartBox = await chart.boundingBox()
  assert.ok(
    Math.abs(message.x + message.width / 2 - chartBox.x - chartBox.width / 2) < 1,
    'Empty chart message is centered',
  )
  await page.getByRole('radio', { name: 'Limits', exact: true }).click()
  await page.getByText(/No account limits reported/).waitFor()
  await page.getByRole('button', { name: 'Manage usage hubs', exact: true }).click()
  await page.getByLabel('Hub name', { exact: true }).fill('Home hub')
  await page.getByLabel('Hub URL', { exact: true }).fill('http://hub.internal:8317')
  await page.getByLabel('Management key', { exact: true }).fill('test-management-key')
  await page.evaluate(() => (window.failHubWrite = true))
  await page.getByRole('button', { name: 'Save hub', exact: true }).click()
  await page.getByText(/Could not save hubs/).waitFor()
  assert.equal(
    await page.getByLabel('Management key', { exact: true }).inputValue(),
    'test-management-key',
    'Failed saves preserve the draft',
  )
  await page.evaluate(() => (window.failHubWrite = false))
  await page.getByRole('button', { name: 'Save hub', exact: true }).click()
  await page.getByRole('button', { name: 'Edit Home hub', exact: true }).waitFor()
  assert.equal(
    await page.getByLabel('Management key', { exact: true }).inputValue(),
    '',
    'Saved keys leave the form',
  )
  await page.getByText('Pooled availability', { exact: true }).waitFor()
  assert.ok(await page.getByRole('img', { name: /Hub account: 75% left/ }).count())
  await page.evaluate(() => (window.partialHub = true))
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.getByText(/1 of 2 accounts available/).waitFor()
  assert.equal(
    await page.getByRole('img', { name: 'Failed hub account: unknown', exact: true }).count(),
    1,
  )
  assert.ok(
    await page.getByRole('img', { name: /Hub account: 75% left/ }).count(),
    'A failed sibling must not disable healthy quota',
  )
  await page.evaluate(() => (window.partialHub = false))
  await page.screenshot({ path: root + 'work/usage-preview/hubs-narrow.png', fullPage: true })
  await page.getByRole('button', { name: 'Edit Home hub', exact: true }).click()
  assert.equal(
    await page.getByLabel('Management key', { exact: true }).inputValue(),
    '',
    'Edit never retrieves the stored key',
  )
  await page.getByLabel('Hub name', { exact: true }).fill('Renamed hub')
  await page.getByRole('button', { name: 'Save hub', exact: true }).click()
  await page.getByRole('button', { name: 'Remove Renamed hub', exact: true }).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: 'Confirm removal', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Remove Renamed hub', exact: true }).click()
  await page.getByRole('button', { name: 'Confirm removal', exact: true }).click()
  await page.waitForFunction(() => window.hubEntries.length === 0)
  await page.getByRole('button', { name: 'Save hub', exact: true }).waitFor()
  await page.evaluate(() => window.changeUsageScenario('unpaired'))
  await page
    .getByText('Connect a computer to see recorded usage and account limits.', { exact: true })
    .waitFor()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  )
  if (overflow || errors.length) throw new Error(JSON.stringify({ overflow, errors }))
  console.log(
    'Usage cards, partial coverage, period and breakdown controls, expired quota readings, and quarterly narrow charts, missing-report and empty states, retention validation and downloaded JSON pages passed. Screenshots: work/usage-preview/.',
  )
} finally {
  await browser.close()
}
