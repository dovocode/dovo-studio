import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { bundleBrowser, chromium } from './browser/harness.mjs'
import { fileURLToPath } from 'node:url'
import { readFileSync, readdirSync, mkdirSync } from 'node:fs'
const root = fileURLToPath(new URL('../', import.meta.url))
const built = await build({
  stdin: {
    contents: `import {StudioConfirmationProvider} from '${root}packages/studio-ui/src/confirmation-provider.tsx';import {createRoot} from 'react-dom/client';import Settings from '../studio-shell/src/app-settings/browser.tsx';import {ExternalBrowserLinkChooser} from '../studio-shell/src/external-browser-link-chooser.tsx';import {TooltipProvider} from '@dovo/studio-ui';import {SettingsTargetProvider} from '${root}packages/studio-core/src/settings-target.tsx';createRoot(document.getElementById('app')).render(<StudioConfirmationProvider><TooltipProvider><SettingsTargetProvider><Settings/><ExternalBrowserLinkChooser subscribe={listener=>{window.sendExternal=listener;return()=>{window.sendExternal=undefined}}} onOpen={()=>window.openedBrowser=(window.openedBrowser??0)+1}/></SettingsTargetProvider></TooltipProvider></StudioConfirmationProvider>);`,
    resolveDir: root + 'packages/extension-tasks',
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  conditions: ['development'],
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'fixture',
      setup(builder) {
        builder.onResolve(
          { filter: /^\.\/runtime\/application-state$|^\.\/workspace\/runtime-sources$/ },
          ({ path }) => ({ path, namespace: 'profile-draft-deps' }),
        )
        builder.onLoad({ filter: /.*/, namespace: 'profile-draft-deps' }, ({ path }) => ({
          loader: 'js',
          resolveDir: root + 'packages/studio-ui',
          contents: path.includes('application-state')
            ? "export {useState as useApplicationState} from 'react'"
            : 'export const useRuntimeSources=()=>[]',
        }))

        builder.onResolve({ filter: /^@dovo\/studio-ui$/ }, () => ({
          path: 'ui',
          namespace: 'app-settings-ui',
        }))
        builder.onLoad({ filter: /.*/, namespace: 'app-settings-ui' }, () => ({
          loader: 'tsx',
          resolveDir: root + 'packages/studio-ui',
          contents: `
export * from '${root}packages/studio-ui/src/settings-layout.tsx';
export * from '${root}packages/studio-ui/src/components/ui/button.tsx';
export * from '${root}packages/studio-ui/src/components/ui/checkbox.tsx';
export * from '${root}packages/studio-ui/src/components/ui/input.tsx';
export * from '${root}packages/studio-ui/src/components/ui/select.tsx';
export * from '${root}packages/studio-ui/src/components/ui/tooltip.tsx';
export * from '${root}packages/studio-ui/src/components/ui/dialog.tsx';
export * from '${root}packages/studio-ui/src/choice-picker.tsx';
`,
        }))
        builder.onResolve(
          { filter: /^@dovo\/studio-core$|^\.\/workspace\/(?:context|provider)$/ },
          () => ({
            path: 'core',
            namespace: 'fixture',
          }),
        )
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          loader: 'js',
          resolveDir: root + 'packages/extension-tasks',
          contents: `
import {useSyncExternalStore} from 'react';
export {ConfirmationContext,useConfirmation} from '${root}packages/studio-core/src/confirmation.tsx';
export {ToastContext,useToast} from '${root}packages/studio-core/src/toast.tsx';
export * from '@dovo/protocol';export {useRemoteBrowserProfiles} from '${root}packages/studio-core/src/browser-profiles.ts';
export {useSettingsDraft,useConfirmSettingsNavigation,useOptionalSettingsTarget} from '${root}packages/studio-core/src/settings-target.tsx';export const providers=[];export const useResolvedTheme=()=> 'dark';
let preferences={browserAutoSettleMinutes:0,browserCloseSettledMinutes:0,browserViewport:'fill',browserProfiles:[{id:'default',name:'Local Default'}]};const listeners=new Set();
export const useAppPreferences=()=>useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>preferences);
export const updateAppPreferences=changes=>{preferences={...preferences,...changes};window.preferences=preferences;for(const notify of listeners)notify();return true};window.injectPreferences=updateAppPreferences;
export const resetPreferenceSection=keys=>{const previous={};for(const key of keys)previous[key]=preferences[key];return previous};
window.defaultStatus={supported:true,isDefault:false};window.defaultRequests=0;window.openedTabs=[];
const defaultBrowser={status:async()=>window.defaultStatus,request:async()=>{window.defaultRequests++;if(window.defaultFailure)throw Error('System settings unavailable')}};
const nativeBrowser=async(command)=>{if(window.browserFailure)throw Error('Could not open tab');window.openedTabs.push(command)};
export const useStudioHost=()=>({browser:nativeBrowser,defaultBrowser});
const allRuntimes=[{profile:{id:'one',name:'Mac',connection:{address:'http://one',token:'token-one'}},connected:true,snapshot:{browserTimezoneSupported:true}},{profile:{id:'two',name:'Server',connection:{address:'http://two',token:'token-two'}},connected:true}];
let runtimes=allRuntimes;window.setRuntimeCount=count=>{runtimes=allRuntimes.slice(0,count);updateAppPreferences({})};
window.calls=[];const profiles={one:[{id:'default',name:'Remote Default'}],two:[{id:'default',name:'Server Default'}]};
const call=async(id,path,input)=>{window.calls.push({id,path,input});if(path.endsWith('/save'))profiles[id]=input.profiles;if(path.endsWith('/apply')){if(window.failApply)throw Error('Connection lost during retry');window.profileApplyError=undefined}return {profiles:profiles[id],applyError:window.profileApplyError}};
const readRuntime=(profile,path,input)=>call(profile.id,path,input);const request=(path,input)=>call('one',path,input);
export const useWorkspace=()=>({runtimes,activeRuntimeId:'one',connection:runtimes[0].profile.connection,connected:true,readRuntime,request});
`,
        }))
      },
    },
  ],
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 1000 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))

  await page.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html class="dark"><body style="margin:0"><div id="app"></div></body></html>',
    }),
  )
  await page.goto('http://localhost/')
  for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
    file.endsWith('.css'),
  ))
    await page.addStyleTag({
      content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
    })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page
    .getByText('Close settled tabs manually on computers running an older Dovo runtime.')
    .waitFor()
  await page.getByRole('button', { name: 'Configure profile Local Default', exact: true }).click()
  const draftName = page.getByRole('textbox', { name: 'Name for Local Default', exact: true })
  await draftName.fill('Unsaved local name')
  await page.evaluate(() => {
    window.injectPreferences({})
    window.injectPreferences({
      browserProfiles: window.preferences.browserProfiles.map((profile) => ({
        ...profile,
        language: 'nl-NL',
      })),
    })
  })
  assert.equal(await draftName.inputValue(), 'Unsaved local name')
  assert.equal(
    await page
      .getByRole('textbox', { name: 'Language for Local Default', exact: true })
      .inputValue(),
    'nl-NL',
  )
  // A dirty form participates in the shared unload guard.
  assert.equal(
    await page.evaluate(
      () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
    ),
    true,
  )
  await page
    .getByRole('form', { name: 'Browser profile Local Default' })
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  await page.getByRole('textbox', { name: 'Name for Unsaved local name' }).waitFor()
  await page.evaluate(() =>
    window.injectPreferences({
      browserProfiles: window.preferences.browserProfiles.map((profile) => ({
        ...profile,
        name: 'Local Default',
      })),
    }),
  )

  const makeDefault = page.getByRole('button', { name: 'Set as default browser', exact: true })
  await makeDefault.click()
  assert.equal(await page.evaluate(() => window.defaultRequests), 1)
  await page.evaluate(() => {
    window.defaultStatus = { supported: true, isDefault: true }
    window.dispatchEvent(new Event('focus'))
  })
  await page.getByText('Dovo Studio is your default browser for HTTP and HTTPS links.').waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'Default browser', exact: true }).isDisabled(),
    true,
  )
  await page.evaluate(() => {
    window.defaultStatus = { supported: true, isDefault: false }
    window.defaultFailure = true
    window.dispatchEvent(new Event('focus'))
  })
  await makeDefault.click()
  await page.getByRole('alert').filter({ hasText: 'System settings unavailable' }).waitFor()
  await page.evaluate(() => {
    window.defaultFailure = false
    window.dispatchEvent(new Event('focus'))
  })
  for (const label of [
    'Auto-settle unused tabs after (minutes)',
    'Close settled tabs after (minutes)',
  ]) {
    const timer = page.getByRole('spinbutton', { name: label, exact: true })
    assert.equal(await timer.inputValue(), '0')
    await timer.fill('45')
    assert.equal(await timer.inputValue(), '45')
    await timer.fill('0')
  }
  const local = page
    .getByRole('heading', { name: 'Local browser profiles', exact: true })
    .locator('xpath=ancestor::section[1]')
  const remote = page
    .getByRole('heading', { name: 'Remote browser profiles', exact: true })
    .locator('xpath=ancestor::section[1]')
  await local.getByRole('textbox', { name: 'New profile name' }).fill('Local Work')
  await local.getByRole('button', { name: 'Add profile', exact: true }).click()
  await local.getByRole('textbox', { name: 'Name for Local Work' }).waitFor()
  const localPersistence = local.getByRole('checkbox', {
    name: 'Keep signed in across restarts for Local Work',
    exact: true,
  })
  assert.equal(await localPersistence.isChecked(), false)
  const localDnt = local.getByRole('checkbox', {
    name: 'Send Do Not Track for Local Work',
    exact: true,
  })
  assert.equal(await localDnt.isChecked(), false)
  await localDnt.check()
  await localPersistence.check()
  await local
    .getByRole('form', { name: 'Browser profile Local Work' })
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  assert.equal(
    await page.evaluate(
      () =>
        window.preferences.browserProfiles.find((profile) => profile.name === 'Local Work')
          .keepSessionCookies,
    ),
    true,
  )
  assert.equal(
    await page.evaluate(
      () => window.preferences.browserProfiles.find((p) => p.name === 'Local Work').doNotTrack,
    ),
    true,
  )
  await localDnt.uncheck()
  await localPersistence.uncheck()
  await local
    .getByRole('form', { name: 'Browser profile Local Work' })
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  assert.equal(
    await page.evaluate(
      () =>
        window.preferences.browserProfiles.find((profile) => profile.name === 'Local Work')
          .keepSessionCookies,
    ),
    false,
  )
  assert.equal(
    await page.evaluate(
      () => window.preferences.browserProfiles.find((p) => p.name === 'Local Work').doNotTrack,
    ),
    false,
  )
  const language = local.getByRole('textbox', { name: 'Language for Local Work' })
  assert.equal(await language.inputValue(), 'en-US')
  await language.fill('not_a_locale')
  assert.equal(
    await local.getByRole('button', { name: 'Save', exact: true }).last().isDisabled(),
    true,
  )
  await language.fill('nl-NL')
  await local.getByRole('button', { name: 'Save', exact: true }).last().click()
  assert.equal(
    await local.getByRole('textbox', { name: 'Language for Local Work' }).inputValue(),
    'nl-NL',
  )
  await local.getByRole('button', { name: 'Emoji for Local Work', exact: true }).click()
  mkdirSync(root + 'work/shared-browser', { recursive: true })
  await page
    .getByRole('dialog', { name: 'Emoji for Local Work', exact: true })
    .evaluate(async (element) => {
      await Promise.all(
        element.getAnimations({ subtree: true }).map((animation) => animation.finished),
      )
    })
  await page.screenshot({ path: root + 'work/shared-browser/profile-emoji-picker.png' })
  await page.getByRole('option', { name: '💼 Work', exact: true }).click()
  await local
    .getByRole('form', { name: 'Browser profile Local Work' })
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  assert.equal(
    await page.evaluate(
      () =>
        window.preferences.browserProfiles.find((profile) => profile.name === 'Local Work').emoji,
    ),
    '💼',
  )
  const searchForm = local.getByRole('form', { name: 'Browser profile Local Work' })
  const selectSearch = async (name) => {
    await local.getByRole('button', { name: 'Search engine for Local Work', exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await selectSearch('DuckDuckGo')
  await searchForm.getByRole('button', { name: 'Save', exact: true }).click()
  assert.deepEqual(
    await page.evaluate(
      () =>
        window.preferences.browserProfiles.find((profile) => profile.name === 'Local Work').search,
    ),
    { engine: 'duckduckgo' },
  )
  await selectSearch('Custom URL')
  const searchUrl = local.getByRole('textbox', { name: 'Search URL for Local Work' })
  await searchUrl.fill('https://example.com/search')
  assert.equal(
    await searchForm.getByRole('button', { name: 'Save', exact: true }).isDisabled(),
    true,
  )
  await searchUrl.fill('http://search.lan/find?q=%s')
  await searchForm.getByRole('button', { name: 'Save', exact: true }).click()
  assert.deepEqual(
    await page.evaluate(
      () =>
        window.preferences.browserProfiles.find((profile) => profile.name === 'Local Work').search,
    ),
    { engine: 'custom', url: 'http://search.lan/find?q=%s' },
  )
  await page.screenshot({
    path: root + 'work/shared-browser/search-engine-settings.png',
    fullPage: true,
  })
  const domains = local.getByRole('textbox', { name: 'Link domains for Local Work' })
  await domains.fill('https://invalid.example/path')
  assert.equal(await domains.getAttribute('aria-invalid'), 'true')
  await domains.fill('TEAMS.MICROSOFT.COM, *.example.com, example.com/Work/')
  await local.getByRole('button', { name: 'Save', exact: true }).last().click()
  assert.deepEqual(
    await page.evaluate(
      () => window.preferences.browserProfiles.find((p) => p.name === 'Local Work').linkDomains,
    ),
    ['teams.microsoft.com', '*.example.com', 'example.com/Work'],
  )
  assert.equal(
    await local.getByRole('textbox', { name: 'Link domains for Local Work' }).inputValue(),
    'teams.microsoft.com, *.example.com, example.com/Work',
  )
  assert.equal(
    await remote.getByRole('textbox', { name: /Link domains for/ }).count(),
    0,
    'Rules belong to local desktop profiles',
  )
  await local.getByRole('button', { name: 'Configure profile Local Default', exact: true }).click()
  await local
    .getByRole('textbox', { name: 'Link domains for Local Default' })
    .fill('teams.microsoft.com')
  await local
    .getByRole('form', { name: 'Browser profile Local Default' })
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  await local
    .getByRole('alert')
    .getByText(/assigned to only one profile/)
    .waitFor()
  assert.equal(
    await page.evaluate(
      () => window.preferences.browserProfiles.find((p) => p.id === 'default').linkDomains?.length,
    ),
    0,
  )
  await local
    .getByRole('textbox', { name: 'Link domains for Local Default' })
    .fill('support.example.com')
  await local
    .getByRole('form', { name: 'Browser profile Local Default' })
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  assert.equal(await local.getByRole('alert').count(), 0)

  await remote
    .getByRole('button', { name: 'Configure profile Remote Default', exact: true })
    .click()
  await remote.getByRole('textbox', { name: 'Name for Remote Default' }).waitFor()
  await remote.getByRole('textbox', { name: 'New profile name' }).fill('Remote Work')
  await remote.getByRole('button', { name: 'Add profile', exact: true }).click()
  await remote.getByRole('textbox', { name: 'Name for Remote Work' }).waitFor()
  const timezone = remote.getByRole('textbox', { name: 'Time zone for Remote Work', exact: true })
  const timezoneForm = remote.getByRole('form', { name: 'Browser profile Remote Work' })
  await timezone.fill('Invalid/Zone')
  assert.equal(await timezone.getAttribute('aria-invalid'), 'true')
  assert.equal(
    await timezoneForm.getByRole('button', { name: 'Save', exact: true }).isDisabled(),
    true,
  )
  await timezone.fill('Pacific/Auckland')
  await timezoneForm.getByRole('button', { name: 'Save', exact: true }).click()
  assert.equal(
    await page.evaluate(
      () =>
        window.calls
          .filter((call) => call.path.endsWith('/save'))
          .at(-1)
          .input.profiles.find((profile) => profile.name === 'Remote Work').timezone,
    ),
    'Pacific/Auckland',
  )
  await timezone.fill('')
  await timezoneForm.getByRole('button', { name: 'Save', exact: true }).click()
  assert.equal(
    await page.evaluate(
      () =>
        window.calls
          .filter((call) => call.path.endsWith('/save'))
          .at(-1)
          .input.profiles.find((profile) => profile.name === 'Remote Work').timezone,
    ),
    undefined,
  )

  await remote
    .getByRole('checkbox', { name: 'Keep signed in across restarts for Remote Work', exact: true })
    .check()
  await remote
    .getByRole('checkbox', { name: 'Send Do Not Track for Remote Work', exact: true })
    .check()
  await remote.getByRole('textbox', { name: 'Name for Remote Work' }).fill('Remote Personal')
  await remote.getByRole('button', { name: 'Emoji for Remote Work', exact: true }).click()
  await page.getByRole('option', { name: '🏠 Home', exact: true }).click()
  await remote.getByRole('button', { name: 'Save', exact: true }).last().click()
  await remote.getByRole('textbox', { name: 'Name for Remote Personal' }).waitFor()
  assert.equal(
    await remote
      .getByRole('checkbox', { name: 'Send Do Not Track for Remote Personal', exact: true })
      .isChecked(),
    true,
  )
  assert.equal(
    await remote
      .getByRole('checkbox', {
        name: 'Keep signed in across restarts for Remote Personal',
        exact: true,
      })
      .isChecked(),
    true,
  )
  assert.equal(
    await page.evaluate(
      () =>
        window.calls
          .filter((call) => call.path.endsWith('/save'))
          .at(-1)
          .input.profiles.find((profile) => profile.name === 'Remote Personal').keepSessionCookies,
    ),
    true,
  )
  assert.equal(
    await page.evaluate(
      () =>
        window.calls
          .filter((call) => call.path.endsWith('/save'))
          .at(-1)
          .input.profiles.find((profile) => profile.name === 'Remote Personal').emoji,
    ),
    '🏠',
  )
  await remote
    .getByRole('button', { name: 'Search engine for Remote Personal', exact: true })
    .click()
  await page.getByRole('option', { name: 'Kagi', exact: true }).click()
  await remote
    .getByRole('form', { name: 'Browser profile Remote Personal' })
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  await page.waitForFunction(
    () =>
      window.calls
        .filter((call) => call.path.endsWith('/save'))
        .at(-1)
        .input.profiles.find((profile) => profile.name === 'Remote Personal')?.search?.engine ===
      'kagi',
  )
  assert.equal(
    await page.evaluate(() => window.calls.filter((call) => call.path.endsWith('/save')).at(-1).id),
    'one',
  )
  // A committed catalog clears the form even when an open browser cannot apply it yet.
  await page.evaluate(() => {
    window.profileApplyError = 'Open browser unavailable'
  })
  const profileForm = remote.getByRole('form', { name: 'Browser profile Remote Personal' })
  await profileForm.getByRole('textbox', { name: 'Language for Remote Personal' }).fill('de-DE')
  await profileForm.getByRole('button', { name: 'Save', exact: true }).click()
  const applyNotice = remote.getByRole('alert').filter({ hasText: 'Profiles are saved.' })
  await applyNotice.waitFor()
  assert.equal(
    await profileForm.getByRole('button', { name: 'Save', exact: true }).isDisabled(),
    true,
  )
  assert.equal(
    await page.evaluate(
      () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
    ),
    false,
  )
  const committedSaves = await page.evaluate(
    () => window.calls.filter((call) => call.path.endsWith('/save')).length,
  )
  await page.evaluate(() => {
    window.failApply = true
  })
  await remote.getByRole('button', { name: 'Retry browser settings' }).click()
  await remote.getByRole('alert').filter({ hasText: 'Connection lost during retry' }).waitFor()
  await applyNotice.waitFor()
  await page.evaluate(() => {
    window.failApply = false
  })
  await remote.getByRole('button', { name: 'Retry browser settings' }).click()
  await applyNotice.waitFor({ state: 'detached' })
  assert.equal(
    await page.evaluate(() => window.calls.filter((call) => call.path.endsWith('/save')).length),
    committedSaves,
  )
  const savesBeforeRemoval = await page.evaluate(
    () => window.calls.filter((call) => call.path.endsWith('/save')).length,
  )
  await remote.getByRole('textbox', { name: 'Name for Remote Personal' }).fill('Unsaved rename')
  await remote.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(
    await remote.getByRole('textbox', { name: 'Name for Remote Personal' }).inputValue(),
    'Unsaved rename',
  )
  assert.equal(
    await page.evaluate(() => window.calls.filter((c) => c.path.endsWith('/save')).length),
    savesBeforeRemoval,
  )
  await remote.getByRole('button', { name: 'Remove', exact: true }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Remove profile', exact: true })
    .click()
  await page.waitForFunction(
    (count) => window.calls.filter((c) => c.path.endsWith('/save')).length === count + 1,
    savesBeforeRemoval,
  )
  await remote.getByRole('button', { name: 'Computer for browser profiles' }).click()
  await page.getByRole('option', { name: 'Server', exact: true }).click()
  await remote
    .getByRole('button', { name: 'Configure profile Server Default', exact: true })
    .click()
  await remote.getByRole('textbox', { name: 'Name for Server Default' }).waitFor()
  assert.equal(
    await remote
      .getByRole('textbox', { name: 'Time zone for Server Default', exact: true })
      .isDisabled(),
    true,
  )
  await remote
    .getByText('Update this runtime to set a browser time zone.', { exact: true })
    .waitFor()
  if (
    await remote
      .getByRole('button', { name: 'Configure profile Remote Default', exact: true })
      .count()
  )
    throw new Error('Profiles leaked between runtimes')
  if (
    !(await local
      .getByRole('button', { name: 'Configure profile Local Work', exact: true })
      .count())
  )
    throw new Error('Local profiles changed with remote profiles')
  const calls = await page.evaluate(() => window.calls)
  if (calls.filter((c) => c.path.endsWith('/save')).some((c) => c.id !== 'one') || errors.length)
    throw new Error(JSON.stringify({ calls, errors }))
  await page.evaluate(() => window.setRuntimeCount(1))
  await remote
    .getByRole('button', { name: 'Configure profile Remote Default', exact: true })
    .waitFor()
  assert.equal(
    await remote.getByRole('button', { name: 'Computer for browser profiles' }).count(),
    0,
  )
  await page.evaluate(() => {
    window.sendExternal('https://unmatched.example/one#anchor')
    window.sendExternal('http://unmatched.example/two')
  })
  const chooser = page.getByRole('dialog', { name: 'Open external link' })
  await chooser.getByText('https://unmatched.example/one#anchor', { exact: true }).waitFor()
  await chooser.getByRole('button', { name: 'Local Work · This computer', exact: true }).click()
  await chooser.getByText('http://unmatched.example/two', { exact: true }).waitFor()
  await page.evaluate(() => (window.browserFailure = true))
  await chooser.getByRole('button', { name: 'Remote Default · Mac', exact: true }).click()
  await chooser.getByRole('alert').filter({ hasText: 'Could not open tab' }).waitFor()
  await page.evaluate(() => (window.browserFailure = false))
  await chooser.getByRole('button', { name: 'Remote Default · Mac', exact: true }).click()
  await chooser.waitFor({ state: 'detached' })
  const opened = await page.evaluate(() => window.openedTabs)
  assert.equal(opened.length, 2)
  assert.equal(opened[0].tab.kind, 'web')
  assert.equal(
    opened[0].tab.profileId,
    await page.evaluate(
      () => window.preferences.browserProfiles.find((profile) => profile.name === 'Local Work').id,
    ),
  )
  assert.equal(opened[0].tab.url, 'https://unmatched.example/one#anchor')
  assert.equal(opened[1].tab.kind, 'remote')
  assert.equal(opened[1].tab.runtimeId, 'one')
  assert.equal(opened[1].tab.url, 'http://unmatched.example/two')
  mkdirSync('/tmp/dovo-settings-screenshots/browser-profiles-polished', { recursive: true })
  await page.screenshot({
    path: '/tmp/dovo-settings-screenshots/browser-profiles-polished/settings.png',
    fullPage: true,
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({
    path: '/tmp/dovo-settings-screenshots/browser-profiles-polished/settings-narrow.png',
    fullPage: true,
  })
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth))
    throw new Error('Browser settings overflowed a narrow window')
  await page.evaluate(() => {
    window.sendExternal('https://unmatched.example/' + 'long-path'.repeat(40))
    window.sendExternal('https://unmatched.example/next')
  })
  await chooser.waitFor()
  assert.equal(
    await chooser.evaluate((element) => element.scrollWidth > element.clientWidth),
    false,
    'The external-link chooser must fit a narrow window.',
  )
  await chooser.getByRole('button', { name: 'Cancel this link', exact: true }).click()
  await chooser.getByText('https://unmatched.example/next', { exact: true }).waitFor()
  await chooser.getByRole('button', { name: 'Cancel this link', exact: true }).click()
  await chooser.waitFor({ state: 'detached' })
  assert.equal(
    await page.evaluate(() => window.openedTabs.length),
    2,
    'Cancelling one queued link must not open it or lose the next link.',
  )
  await checkRemoteProfileConcurrency(browser)
  console.log(
    'Browser settings: profiles, time-zone save/reset and older-runtime fallback, domain/path rules, default-browser setup and queued local/remote external links passed.',
  )
} finally {
  await browser.close()
}

// Use the real hook. Only the authenticated request boundary is controlled.
async function checkRemoteProfileConcurrency(browser) {
  const bundle = await bundleBrowser(
    {
      stdin: {
        contents: `import {createRoot} from 'react-dom/client';import {useRemoteBrowserProfiles} from './packages/studio-core/src/browser-profiles';
const root=createRoot(document.getElementById('app'));function App(){const state=useRemoteBrowserProfiles(window.profile);window.catalog=state;return <pre>{JSON.stringify(state)}</pre>}window.render=()=>root.render(<App/>);window.render();`,
        resolveDir: root,
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      conditions: ['development'],
      alias: { react: root + 'packages/studio-ui/node_modules/react' },
      nodePaths: [root + 'packages/studio-ui/node_modules'],
    },
    [
      {
        path: './workspace/context',
        importer: root + 'packages/studio-core/src',
        contents: 'export const useWorkspace=()=>window.workspace',
      },
    ],
  )
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app"></div>')
  await page.evaluate(() => {
    window.calls = []
    window.pending = []
    window.profile = {
      id: 'host',
      name: 'Computer',
      connection: { address: 'http://same.lan:8787', token: 'old-pairing' },
    }
    const readRuntime = (profile, path, input) => {
      window.calls.push({ profile, path, input })
      return new Promise((resolve, reject) => window.pending.push({ resolve, reject }))
    }
    window.workspace = { runtimes: [{ profile: window.profile, connected: true }], readRuntime }
  })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.waitForFunction(() => window.pending.length === 1)
  await page.evaluate(() =>
    window.pending[0].resolve({ profiles: [{ id: 'default', name: 'Original' }] }),
  )
  await page.waitForFunction(() => window.catalog.profiles?.[0].name === 'Original')
  // A read started while saving must join that save, with no stale follow-up publish.
  await page.evaluate(() => {
    window.saving = window.catalog.save([{ id: 'default', name: 'Saved' }])
  })
  await page.waitForFunction(() => window.calls.length === 2)
  await page.evaluate(() => {
    window.refreshing = window.catalog.refresh()
  })
  assert.equal(await page.evaluate(() => window.calls.length), 2)
  assert.deepEqual(await page.evaluate(() => window.calls[1].input.expected), [
    { id: 'default', name: 'Original' },
  ])
  await page.evaluate(() =>
    window.pending[1].resolve({ profiles: [{ id: 'default', name: 'Saved' }] }),
  )
  await page.evaluate(() => Promise.all([window.saving, window.refreshing]))
  await page.waitForFunction(() => window.catalog.profiles[0].name === 'Saved')
  // Do not send a stale whole-list replacement after a pending refresh changes its base.
  await page.evaluate(() => {
    window.refreshing = window.catalog.refresh()
  })
  await page.waitForFunction(() => window.calls.length === 3)
  await page.evaluate(() => {
    window.saving = window.catalog
      .save([{ id: 'default', name: 'My edit' }])
      .catch((error) => error.message)
  })
  await page.evaluate(() =>
    window.pending[2].resolve({
      profiles: [
        { id: 'default', name: 'Saved' },
        { id: 'external', name: 'Other device' },
      ],
    }),
  )
  assert.match(await page.evaluate(() => window.saving), /profiles changed/)
  assert.equal(await page.evaluate(() => window.calls.length), 3)
  assert.equal(await page.evaluate(() => window.catalog.profiles.length), 2)
  // A failed save must also release the catalog; a waiting refresh cannot reject an effect.
  await page.evaluate(() => {
    window.saving = window.catalog
      .save([{ id: 'default', name: 'Retry' }])
      .catch((error) => error.message)
  })
  await page.waitForFunction(() => window.calls.length === 4)
  await page.evaluate(() => {
    window.refreshing = window.catalog.refresh()
    window.pending[3].reject(Error('Save rejected'))
  })
  assert.equal(await page.evaluate(() => window.saving), 'Save rejected')
  await page.evaluate(() => window.refreshing)
  // Re-pairing at the same address gets its own state and read even while the old read waits.
  await page.evaluate(() => {
    window.refreshing = window.catalog.refresh()
  })
  await page.waitForFunction(() => window.calls.length === 5)
  await page.evaluate(() => {
    window.profile = {
      ...window.profile,
      connection: { ...window.profile.connection, token: 'new-pairing' },
    }
    window.workspace = {
      ...window.workspace,
      runtimes: [{ profile: window.profile, connected: true }],
    }
    window.render()
  })
  await page.waitForFunction(() => window.calls.length === 6)
  assert.equal(await page.evaluate(() => window.catalog.profiles), undefined)
  assert.equal(await page.evaluate(() => window.calls[5].profile.connection.token), 'new-pairing')
  await page.evaluate(() => {
    window.pending[4].resolve({ profiles: [{ id: 'default', name: 'Late old pairing' }] })
    window.pending[5].resolve({ profiles: [{ id: 'default', name: 'New pairing' }] })
  })
  await page.waitForFunction(() => window.catalog.profiles?.[0].name === 'New pairing')
  assert.deepEqual(errors, [])
  await page.close()
  console.log(
    'Remote profile concurrency: ordered saves, refreshed-base conflicts, failed-save recovery and isolated pairings passed.',
  )
}
