import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium, bundleBrowser } from './browser/harness.mjs'
import { startRuntime } from '../packages/runtime/dist/index.js'
import { fixture } from '../packages/runtime/dist/testing/fixture.js'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const f = await fixture()
const token = 'settings-browser-owner-token-at-least-32-characters'
const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
runtime.services.store.update(() => f.workspace)
const ui = `${root}/packages/studio-ui/src`
// Exercise actual Radix controls. Only runtime context and the surrounding host shell are adapted.
const mocks = {
  './workspace/context': `export {useWorkspace} from '@dovo/studio-core';`,
  '@dovo/studio-core': `const quietToast={notify:()=>'',dismiss:()=>{}};export const useToast=()=>quietToast;export {ConfirmationContext,useConfirmation} from '${root}/packages/studio-core/src/confirmation.tsx';export const reducedMotion=()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches;import {useEffect} from 'react';export {responses} from '@dovo/protocol';export {clientTaskScope} from '@dovo/client-runtime';export const useStudioHost=()=>({navigate:target=>window.navigations.push(target)});export const useWorkspace=()=>window.runtime;export const useWorkspaceSelector=select=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(b).every(key=>Object.is(a[key],b[key]));export const useAppPreferences=()=>({themePalette:'dovo',...window.localPreferences});export const updateAppPreferences=changes=>{Object.assign(window.localPreferences,changes);window.show('creation')};export const useResolvedTheme=()=> 'dark';export function useSettingsDraft(dirty){useEffect(()=>{window.dirty=dirty},[dirty])}`,
  '@dovo/studio-core/state': `export {useState as useApplicationState} from 'react';`,
  '@dovo/studio-ui':
    ['badge', 'button', 'input', 'textarea', 'dialog', 'select', 'checkbox']
      .map((name) => `export * from '${ui}/components/ui/${name}.tsx';`)
      .join('\n') +
    `\nexport {Disclosure} from '${ui}/disclosure.tsx';export {SearchField} from '${ui}/search-field.tsx';export {cn} from '${ui}/lib/utils.ts';export {IconButton} from '${ui}/components/icon-button.tsx';export * from '${ui}/file-tree.tsx';export * from '${ui}/repository-open-items.tsx';export * from '${ui}/settings-layout.tsx';export * from '${ui}/choice-picker.tsx';export * from '${ui}/components/form-field.tsx';export * from '${ui}/components/ai-elements/conversation.tsx';export * as DropdownMenu from '${ui}/components/ui/dropdown-menu';export * as Popover from '${ui}/components/ui/popover';export const MessageResponse=({children})=>children;`,
  './host-page': `export const HostPage=({children,saveInfo})=><>{saveInfo&&<p>{saveInfo}</p>}{children}</>;`,
}
const built = await bundleBrowser(
  {
    stdin: {
      contents: `import {StudioConfirmationProvider} from '${root}/packages/studio-ui/src/confirmation-provider.tsx';import React from 'react';import {createRoot} from 'react-dom/client';import {Effect} from 'effect';import {decode} from '@dovo/protocol';import {SideQuestion} from '${root}/packages/extension-tasks/src/chat/thread/side-question.tsx';import Memory from '${root}/packages/extension-runtime/src/memory-view.tsx';import Worktrees from '${root}/packages/extension-runtime/src/worktrees-view.tsx';import RunningTasksView from '${root}/packages/extension-runtime/src/running-tasks-view.tsx';import {PullRequestPreferences,ArtifactPreferences} from '${root}/packages/extension-runtime/src/runtime-preferences.tsx';import {PullRequestCreationDefaults} from '${root}/packages/extension-runtime/src/pull-request-creation-defaults.tsx';import {Segmented} from '${ui}/settings-layout.tsx';import {RuntimeDiagnosticsPanel} from '${root}/packages/extension-runtime/src/runtime-diagnostics.tsx';window.navigations=[];window.localPreferences={pullDraft:false,mergeMethod:'auto'};const components={diagnostics:RuntimeDiagnosticsPanel,creation:PullRequestCreationDefaults,memory:Memory,worktrees:Worktrees,running:RunningTasksView,pulls:PullRequestPreferences,artifacts:ArtifactPreferences};const app=createRoot(document.getElementById('app'));window.runtime={activeRuntimeId:'computer',runtimeRegistry:{profiles:[]},runtimes:[],connected:true,snapshot:window.initialSnapshot,request:async(path,input,schema)=>{if(path==='/api/runtime/preferences/save'&&window.preferenceSaveFailure)throw new Error(window.preferenceSaveFailure);return decode(schema,await window.callRuntime(path,input))},requestEffect:(path,input,schema)=>Effect.tryPromise({try:()=>window.runtime.request(path,input,schema),catch:error=>error})};window.show=name=>{const Component=components[name];app.render(<StudioConfirmationProvider><Component key={name}/></StudioConfirmationProvider>)};window.showSide=task=>{function SideDemo(){const [open,setOpen]=React.useState(true);const [drafts,setDrafts]=React.useState({});return <><button onClick={()=>setOpen(!open)}>Toggle panel</button>{open&&<SideQuestion task={task} drafts={drafts} setDrafts={setDrafts} onAddToComposer={()=>setOpen(false)}/>}</>};app.render(<SideDemo/>)};window.show('memory');window.showSegmented=()=>{function Demo(){const [value,set]=React.useState('one');return <Segmented label="Display" value={value} options={[['one','One'],['two','Two'],['three','Three']]} onChange={set}/>};app.render(<Demo/>)};`,
      loader: 'tsx',
      resolveDir: root,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: `${root}/packages/studio-ui/node_modules/react`,
      '@dovo/protocol': `${root}/packages/protocol/src/index.ts`,
      '@dovo/client-runtime': `${root}/packages/client-runtime/src/index.ts`,
    },
    nodePaths: [`${root}/packages/studio-ui/node_modules`],
  },
  Object.entries(mocks).map(([path, contents]) => ({
    path,
    contents,
    ...(path.startsWith('.')
      ? {
          importer:
            path === './workspace/context'
              ? `${root}/packages/studio-core/src/confirmation.tsx`
              : `${root}/packages/extension-runtime/src/`,
        }
      : {}),
  })),
)

const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))

  await page.exposeFunction('callRuntime', async (path, input) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const value = await response.json()
    if (!response.ok) throw new Error(value.error)
    return value
  })
  const snapshot = await fetch(`http://127.0.0.1:${runtime.port}/api/snapshot`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then((response) => response.json())
  await page.evaluate((snapshot) => {
    window.initialSnapshot = snapshot
  }, snapshot)
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const chooseScope = async (name) => {
    await page.getByRole('button', { name: 'Memory scope', exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  const enabled = page.getByRole('switch', { name: 'Enable memory for this scope' })
  await enabled.waitFor()
  await page.waitForFunction(() => !document.querySelector('[role="switch"]').disabled)
  assert.equal(await enabled.isChecked(), false)
  await enabled.click()
  await page.waitForFunction(
    () =>
      document.querySelector('[role="switch"]').getAttribute('aria-checked') === 'true' &&
      !document.querySelector('[role="switch"]').disabled,
  )
  assert.equal(runtime.services.memory.settings().systemEnabled, true)
  await page.getByLabel('Key', { exact: true }).fill('testing')
  await page.getByLabel('Note', { exact: true }).fill('Use pnpm')
  await page.waitForFunction(() => window.dirty === true)
  await chooseScope('No project')
  await page
    .getByRole('dialog', { name: 'Discard memory changes?', exact: true })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click()
  assert.equal(await page.getByLabel('Note', { exact: true }).inputValue(), 'Use pnpm')
  assert.equal(await enabled.isChecked(), true)
  await page.getByRole('button', { name: 'Save note', exact: true }).click()
  await page.getByRole('button', { name: 'Edit testing', exact: true }).waitFor()
  await page.waitForFunction(() => window.dirty === false)
  await page.getByRole('button', { name: 'Edit testing', exact: true }).click()
  assert.equal(
    await page
      .getByLabel('Note', { exact: true })
      .evaluate((element) => element === document.activeElement),
    true,
  )
  const current = runtime.services.memory.read({ scope: 'system', key: 'testing' })
  runtime.services.memory.write({
    scope: 'system',
    key: 'testing',
    content: 'Concurrent edit',
    expectedRevision: current.revision,
  })
  await page.getByLabel('Note', { exact: true }).fill('My stale edit')
  await page.getByRole('button', { name: 'Save note', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Memory changed' }).waitFor()
  await page.getByRole('button', { name: 'Cancel edit' }).click()
  await page
    .getByRole('dialog', { name: 'Discard memory changes?', exact: true })
    .getByRole('button', { name: 'Discard changes', exact: true })
    .click()
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.getByText('Concurrent edit', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Delete testing', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(
    runtime.services.memory.read({ scope: 'system', key: 'testing' }).content,
    'Concurrent edit',
  )
  await page.getByRole('button', { name: 'Delete testing', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete note', exact: true }).click()
  await page.getByText('No saved notes in this scope.', { exact: true }).waitFor()
  // Regression: deleting entry 51 must return to the first page, retaining access to earlier notes.
  for (let index = 0; index < 51; index++)
    runtime.services.memory.write({
      scope: 'system',
      key: `note-${String(index).padStart(2, '0')}`,
      content: 'Durable note',
    })
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await page.getByRole('button', { name: 'Delete note-50', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete note', exact: true }).click()
  await page.getByRole('button', { name: 'Edit note-00', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: /^Edit note-/ }).count(), 50)
  await page.evaluate(() => window.show('running'))
  await page.locator('[data-setting-label="Model modes (experimental)"] > summary').click()
  await page.locator('[data-setting-label="Project mode (experimental)"] > summary').click()
  const linkedTool = page.getByRole('switch', { name: 'Linked projects tool', exact: true })
  await linkedTool.waitFor()
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="Linked projects tool"]').disabled,
  )
  assert.equal(await linkedTool.isChecked(), true)
  await page
    .getByText('Saved automatically. Text fields save on Enter or when you leave the field.', {
      exact: true,
    })
    .waitFor()
  assert.equal(
    await page
      .getByText('Saved automatically. Text fields save on Enter or when you leave the field.', {
        exact: true,
      })
      .evaluate((element) =>
        Boolean(
          element.compareDocumentPosition(
            [...document.querySelectorAll('p')].find((node) =>
              node.textContent.startsWith('These are computer defaults.'),
            ),
          ) & Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      ),
    true,
    'Running-thread save feedback precedes its scope explanation and navigation',
  )
  await page.getByRole('button', { name: 'Open scoped thread lifecycle', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.navigations.at(-1)), {
    viewId: 'task-behavior',
    entityId: 'computer',
  })
  await page.evaluate(() => {
    window.preferenceSaveFailure = 'Could not save computer preferences'
  })
  await linkedTool.click()
  const saveError = page
    .getByRole('alert')
    .filter({ hasText: 'Could not save computer preferences' })
  await saveError.waitFor()
  assert.equal(runtime.services.preferences.get().enableLinkedProjectsTool, true)
  assert.equal(
    await saveError.evaluate((element) =>
      Boolean(
        element.compareDocumentPosition(document.querySelector('[data-setting-label]')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ),
    true,
    'Save feedback stays before the form controls',
  )
  await page.evaluate(() => {
    window.preferenceSaveFailure = ''
  })
  await linkedTool.click()
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Linked projects tool"]').getAttribute('aria-checked') ===
        'false' && !document.querySelector('[aria-label="Linked projects tool"]').disabled,
  )
  assert.equal(runtime.services.preferences.get().enableLinkedProjectsTool, false)
  const auto = page.getByRole('switch', {
    name: 'Scope mode (experimental)',
    exact: true,
  })
  await auto.waitFor()
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="Scope mode (experimental)"]').disabled,
  )
  assert.equal(await auto.isChecked(), false)
  await auto.click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Scope mode (experimental)"]')
        .getAttribute('aria-checked') === 'true' &&
      !document.querySelector('[aria-label="Scope mode (experimental)"]').disabled,
  )
  assert.equal(runtime.services.preferences.get().enableAutoProjectSelection, true)
  const modelFlag = page.getByRole('switch', {
    name: 'Tune & Maestro modes (experimental)',
    exact: true,
  })
  assert.equal(await modelFlag.isChecked(), false)
  const projectModel = page.getByRole('combobox', { name: 'Scope model mode', exact: true })
  await projectModel.waitFor()
  assert.match(await projectModel.textContent(), /Inherit/)
  await modelFlag.click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Tune & Maestro modes (experimental)"]')
        .getAttribute('aria-checked') === 'true' &&
      !document.querySelector('[aria-label="Tune & Maestro modes (experimental)"]').disabled,
  )
  await projectModel.click()
  await page.getByRole('option', { name: 'Maestro', exact: true }).click()
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="Scope model mode"]').disabled,
  )
  assert.equal(runtime.services.preferences.get().autoProjectModelSelection, 'smart')
  await projectModel.click()
  await page.getByRole('option', { name: 'Inherit', exact: true }).click()
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="Scope model mode"]').disabled,
  )
  await modelFlag.click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Tune & Maestro modes (experimental)"]')
        .getAttribute('aria-checked') === 'false' &&
      !document.querySelector('[aria-label="Tune & Maestro modes (experimental)"]').disabled,
  )
  assert.equal(runtime.services.preferences.get().enableSmartModelSelection, false)
  assert.equal(runtime.services.preferences.get().autoProjectModelSelection, 'inherit')
  await auto.click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Scope mode (experimental)"]')
        .getAttribute('aria-checked') === 'false' &&
      !document.querySelector('[aria-label="Scope mode (experimental)"]').disabled,
  )
  assert.equal(runtime.services.preferences.get().enableAutoProjectSelection, false)
  const web = page.getByRole('switch', {
    name: 'Always allow web requests on this computer',
    exact: true,
  })
  await web.waitFor()
  await page.waitForFunction(
    () =>
      !document.querySelector('[aria-label="Always allow web requests on this computer"]').disabled,
  )
  assert.equal(await web.isChecked(), false)
  await web.click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Always allow web requests on this computer"]')
        .getAttribute('aria-checked') === 'true',
  )
  assert.equal(runtime.services.preferences.get().allowWebRequests, true)
  await page.waitForFunction(
    () =>
      !document.querySelector('[aria-label="Always allow web requests on this computer"]').disabled,
  )
  await web.click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Always allow web requests on this computer"]')
        .getAttribute('aria-checked') === 'false',
  )
  assert.equal(runtime.services.preferences.get().allowWebRequests, false)
  const limit = page.getByRole('spinbutton', { name: 'Maximum concurrent child agents' })
  await limit.waitFor()
  await limit.fill('0')
  await limit.press('Tab')
  await page.getByRole('alert').filter({ hasText: 'Enter a whole number' }).waitFor()
  assert.equal(runtime.services.preferences.get().maxActiveChildAgents, 4)
  await limit.fill('13')
  await limit.press('Enter')
  await page.waitForFunction(
    () =>
      document.querySelector('input[type="number"]')?.value === '13' &&
      !document.querySelector('input[type="number"]').disabled,
  )
  assert.equal(runtime.services.preferences.get().maxActiveChildAgents, 13)
  assert.equal(await page.getByRole('switch', { name: /watcher/ }).count(), 0)
  await page.evaluate(() => window.show('pulls'))
  const codeReviews = page.getByRole('switch', {
    name: 'Independent code reviews (experimental)',
    exact: true,
  })
  await codeReviews.waitFor()
  await page.waitForFunction(
    () =>
      !document.querySelector('[aria-label="Independent code reviews (experimental)"]').disabled,
  )
  assert.equal(await codeReviews.isChecked(), false)
  await codeReviews.click()
  await page.waitForFunction(() => {
    const toggle = document.querySelector('[aria-label="Independent code reviews (experimental)"]')
    return toggle.getAttribute('aria-checked') === 'true' && !toggle.disabled
  })
  assert.equal(runtime.services.preferences.get().enableCodeReviews, true)
  await page.getByText('Changes save automatically on this computer.', { exact: true }).waitFor()
  const streams = page.getByRole('switch', {
    name: 'GitHub Event Streams (experimental)',
    exact: true,
  })
  assert.equal(await streams.isChecked(), false)
  for (const enabled of [true, false]) {
    await streams.click()
    await page.waitForFunction((expected) => {
      const control = document.querySelector('[aria-label="GitHub Event Streams (experimental)"]')
      return !control.disabled && control.getAttribute('aria-checked') === String(expected)
    }, enabled)
    assert.equal(runtime.services.preferences.get().enableGithubEventStreams, enabled)
    assert.equal(runtime.services.preferences.get().enablePullRequestWatching, false)
  }
  await page.evaluate(() => {
    delete window.runtime.snapshot.githubEventStreamsSupported
    window.show('pulls')
  })
  await page
    .getByText('Update this runtime to use GitHub Event Streams. PR watches use periodic checks.')
    .waitFor()
  assert.equal(await streams.isDisabled(), true)
  const care = page.getByRole('switch', { name: 'PR babysitting', exact: true })
  await care.waitFor()
  assert.equal(await care.isChecked(), false)
  await care.click()
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="PR babysitting"]').getAttribute('aria-checked') ===
        'true' && !document.querySelector('[aria-label="PR babysitting"]').disabled,
  )
  assert.equal(runtime.services.preferences.get().enablePullRequestBabysitting, true)
  assert.equal(runtime.services.preferences.get().enablePullRequestWatching, true)
  await care.click()
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="PR babysitting"]').getAttribute('aria-checked') ===
        'false' && !document.querySelector('[aria-label="PR babysitting"]').disabled,
  )
  assert.equal(runtime.services.preferences.get().enablePullRequestBabysitting, false)
  assert.equal(runtime.services.preferences.get().enablePullRequestWatching, true)
  const watcher = page.getByRole('switch', {
    name: 'Pipeline watcher (experimental)',
    exact: true,
  })
  await watcher.waitFor()
  await watcher.click()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[role="switch"]')].some(
      (el) =>
        el.getAttribute('aria-label') === 'Pipeline watcher (experimental)' &&
        el.getAttribute('aria-checked') === 'true' &&
        !el.disabled,
    ),
  )
  assert.equal(runtime.services.preferences.get().enablePipelineWatching, true)
  await page.evaluate(() => {
    window.runtime.connected = false
    window.show('creation')
  })
  const draftDefault = page.getByRole('switch', {
    name: 'Create pull requests as drafts',
    exact: true,
  })
  await page
    .getByText('These defaults save automatically on this device.', { exact: true })
    .waitFor()
  assert.equal(
    await page.getByText('Changes save automatically on this computer.', { exact: true }).count(),
    0,
  )
  await draftDefault.click()
  assert.equal(await page.evaluate(() => window.localPreferences.pullDraft), true)
  await page.getByRole('button', { name: 'Merge method', exact: true }).click()
  await page.getByRole('option', { name: 'Squash and merge', exact: true }).click()
  assert.equal(await page.evaluate(() => window.localPreferences.mergeMethod), 'squash')
  await page
    .getByRole('heading', { name: 'Creating and merging · This device', exact: true })
    .waitFor()
  await page.evaluate(() => {
    window.runtime.connected = true
    window.show('artifacts')
  })
  const retention = page.getByRole('combobox', { name: 'Artifacts when settled', exact: true })
  await retention.click()
  await page.getByRole('option').filter({ hasText: '7 days' }).click()
  await page.waitForFunction(
    () =>
      document.querySelector('[role="combobox"]').textContent.includes('7 days') &&
      !document.querySelector('[role="combobox"]').disabled,
  )
  assert.equal(runtime.services.preferences.get().settledArtifactRetention, '7-days')
  await page.evaluate(() => window.show('worktrees'))
  const cowToggle = page.getByRole('switch', {
    name: 'Copy-on-Write worktrees',
    exact: true,
  })
  await cowToggle.waitFor()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[role="switch"]')].some(
      (el) =>
        el.getAttribute('aria-label') === 'Copy-on-Write worktrees' &&
        el.getAttribute('aria-checked') === 'true' &&
        !el.disabled,
    ),
  )
  assert.equal(runtime.services.preferences.get().enableWorktreeCopyOnWrite, true)
  if (snapshot.worktreeCowStatus?.supported !== undefined) {
    await page.getByText('Detected on worktree volume:', { exact: false }).waitFor()
  }
  await cowToggle.click()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[role="switch"]')].some(
      (el) =>
        el.getAttribute('aria-label') === 'Copy-on-Write worktrees' &&
        el.getAttribute('aria-checked') === 'false' &&
        !el.disabled,
    ),
  )
  assert.equal(runtime.services.preferences.get().enableWorktreeCopyOnWrite, false)
  await cowToggle.click()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[role="switch"]')].some(
      (el) =>
        el.getAttribute('aria-label') === 'Copy-on-Write worktrees' &&
        el.getAttribute('aria-checked') === 'true' &&
        !el.disabled,
    ),
  )
  assert.equal(runtime.services.preferences.get().enableWorktreeCopyOnWrite, true)
  await page.evaluate(() => {
    window.runtime.snapshot = { ...window.initialSnapshot, worktreeCopyOnWriteSupported: undefined }
    window.show('artifacts')
    window.show('worktrees')
  })
  await page
    .getByText(
      "Update this runtime to configure Copy-on-Write worktrees. New worktrees continue using this computer's default checkout.",
      { exact: true },
    )
    .waitFor()
  assert.equal(
    await page.getByRole('switch', { name: 'Copy-on-Write worktrees', exact: true }).isDisabled(),
    true,
  )
  await page.evaluate(() => {
    window.runtime.snapshot = window.initialSnapshot
    window.show('artifacts')
    window.show('worktrees')
  })
  await page.getByRole('checkbox', { name: 'Show orphaned only', exact: true }).click()
  await page.getByText('No orphaned worktrees on this computer.', { exact: true }).waitFor()
  await page.evaluate(() => window.showSegmented())
  await page.getByRole('radio', { name: 'One', exact: true }).focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(
    await page.getByRole('radio', { name: 'Two', exact: true }).getAttribute('aria-checked'),
    'true',
  )
  assert.equal(
    await page
      .getByRole('radio', { name: 'Two', exact: true })
      .evaluate((element) => element === document.activeElement),
    true,
  )
  const sideTask = runtime.services.tasks.create({
    title: 'Side chat browser',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Work',
  })
  runtime.services.titles.saveSideChat({ id: sideTask.id, title: 'Review idea' })
  await page.evaluate((task) => window.showSide(task), runtime.services.store.task(sideTask.id))
  await page.getByLabel('Side question', { exact: true }).fill('Unfinished question')
  await page.getByRole('button', { name: 'Toggle panel', exact: true }).click()
  await page.getByRole('button', { name: 'Toggle panel', exact: true }).click()
  assert.equal(
    await page.getByLabel('Side question', { exact: true }).inputValue(),
    'Unfinished question',
  )
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await page.getByText('Draft saved with this thread.', { exact: true }).waitFor()
  assert.equal(runtime.services.store.task(sideTask.id).sideChats[0].draft, 'Unfinished question')
  await page.evaluate(() => window.show('diagnostics'))
  const internetDiagnostics = page.getByText('Internet connection diagnostics', { exact: true })
  await internetDiagnostics.waitFor()
  const emptyConnections = page.getByText(
    'No WebRTC connections observed since this runtime started.',
    { exact: false },
  )
  assert.equal(await emptyConnections.isVisible(), false)
  await internetDiagnostics.click()
  await emptyConnections.waitFor()
  await page.getByText('Signaling: 0 / 0 online', { exact: false }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Runtime settings: real Radix Switch/Select/Dialog/Checkbox, memory scopes/drafts/conflicts/pagination, child limit, watcher placement, segmented keyboard navigation and side-chat draft retention/save passed.',
  )
} finally {
  await browser.close()
  await runtime.close()
  await f.cleanup()
}
