import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { raceComparisonFixture, scriptedTeam } from './ci/race-comparison-fixture.mjs'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'
import { startRuntime } from '../packages/runtime/dist/index.js'
import { fixture } from '../packages/runtime/dist/testing/fixture.js'

const python = process.platform === 'linux' && process.env.DOVO_OFFLINE_PYTHON_CHECKS === '1'
const docker = process.platform === 'linux' && process.env.DOVO_OFFLINE_NODE_TRIAGE === '1'
const apps = process.platform === 'linux' && process.env.DOVO_CHECKPOINT_APPS === '1'
const root = fileURLToPath(new URL('../', import.meta.url))
const controls = `
export const Dialog=({children,open})=>open?<div>{children}</div>:null
export const DialogContent=({children})=><div>{children}</div>
export const DialogTitle=DialogContent,DialogDescription=DialogContent,Sheet=DialogContent
export const Textarea=(props)=><textarea {...props}/>
export const Action=({onPress,label,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>
export const Field=({label,value,onChangeText})=><textarea aria-label={label} value={value} onChange={event=>onChangeText(event.target.value)} />
export const ChoicePicker=({value,children,onValueChange,disabled})=><select disabled={disabled} value={value} onChange={event=>onValueChange(event.target.value)}>{children}</select>
export const Choice=({value,items,onChange,disabled})=><select disabled={disabled} value={value} onChange={event=>onChange(event.target.value)}>{items.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select>
export const useDictation=()=>({available:true,start:({onFinish})=>onFinish(window.speech||'on phone')})

export const Alert={alert:(_title,_msg,buttons)=>buttons?.find(b=>b.style!=='cancel')?.onPress?.()}
export const View=({children})=><div>{children}</div>
export const ScrollView=View
export const Text=({children})=><span>{children}</span>
export const Button=({children,onClick,disabled})=><button onClick={onClick} disabled={disabled}>{children}</button>
export const Image=({source})=><img alt="" width="234" height="360" src={source.uri}/>
export const Pressable=({children,onPress,disabled,accessibilityLabel,onLayout})=><button aria-label={accessibilityLabel} onClick={(event)=>{
  const {left,top,width,height}=event.currentTarget.getBoundingClientRect()
  onLayout?.({nativeEvent:{layout:{width,height}}})
  onPress({nativeEvent:{locationX:event.clientX-left,locationY:event.clientY-top}})
}} disabled={disabled}>{children}</button>
export const useTheme=()=>({styles:{muted:{}}})
export const Toggle=({label,checked,onChange})=><input type="checkbox" aria-label={label} checked={checked} onChange={()=>onChange(!checked)} />
export const cn=()=>''`
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
 import {createRoot} from 'react-dom/client'
 import {ModelRaceBar} from './packages/extension-tasks/src/race/model-race-bar'
 import {RaceComparison} from './apps/mobile/src/tasks/detail/race-comparison'
 import {CheckpointReview as DesktopReview} from './packages/extension-tasks/src/detail/checkpoint-review'
 import {CheckpointReview as MobileReview} from './apps/mobile/src/tasks/detail/checkpoint-review'
 const root=createRoot(document.getElementById('app'))
 window.render=(supported)=>{
  const task=window.runtime.snapshot.workspace.tasks.find(t=>t.raceId)
  window.runtime.snapshot.modelRaceComparisonSupported=supported
  root.render(window.mobile?<RaceComparison raceId={task.raceId}/>:<ModelRaceBar task={task} onSelectTask={()=>{}}/>)
 }
 window.review=()=>{
 const Review=window.mobile?MobileReview:DesktopReview
 root.render(<Review ref={action=>window.reviewAction=action} pythonSupported={window.runtime.snapshot.checkpointPythonSupported} diagnosisSupported={window.runtime.snapshot.checkpointDiagnosisSupported} teamSupported={window.runtime.snapshot.engineeringTeamSupported} auditSupported={window.runtime.snapshot.checkpointAuditSupported} appSupported={window.runtime.snapshot.checkpointAppSupported} computers={window.computers} taskId={window.runtime.snapshot.workspace.tasks.find(t=>t.raceId).id} connection={window.runtime.connection} artifacts={window.runtime.snapshot.artifactsEnabled} onSelect={id=>window.selected=id}/>)
 }
 window.render(false)
 `,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      'react-dom': root + 'packages/studio-ui/node_modules/react-dom',
      '@dovo/protocol': root + 'packages/protocol/src/index.ts',
      '@dovo/studio-core/checkpoint-review':
        root + 'packages/studio-core/src/use-checkpoint-review.ts',
      '@dovo/studio-core/race-comparison': root + 'packages/studio-core/src/use-race-comparison.ts',
    },
    nodePaths: [root + 'packages/studio-ui/node_modules'],
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    { path: '@dovo/studio-ui', contents: controls },
    {
      path: '@dovo/studio-core',
      contents: `
      export const useWorkspace=()=>window.runtime
      export const useConfirmation=()=>async options=>{ window.confirmation=options;return !!window.accept }
      export const useToast=()=>({notify:result=>window.notice=result})
    `,
    },
    {
      path: '@dovo/studio-core/interface-language',
      contents:
        'export const useInterfaceText=()=> (text,values)=> text.replace(/{(\\w+)}/g,(_,key)=>values[key]);',
    },
    {
      path: './interface-language',
      importer: root + 'packages/studio-core/src/',
      contents: "export {useInterfaceText} from '@dovo/studio-core/interface-language'",
    },
    ...[
      '../../ui/layout/sheet',
      '../../ui/controls/action',
      '../../ui/controls/field',
      '../../ui/controls/choice',
      '../composer/use-dictation',
    ].map((path) => ({ path, importer: root + 'apps/mobile/src/', contents: controls })),
    {
      path: '../../ui/content/artifact-web-view',
      importer: root + 'apps/mobile/src/',
      contents: `import {artifactPreviewHtml} from '@dovo/protocol'
     export const ArtifactWebView=({content})=><iframe sandbox="allow-scripts" srcDoc={artifactPreviewHtml(content)}/>`,
    },
    { path: 'react-native', contents: controls },
    { path: 'expo-router', contents: 'export const router={replace(){},push(){}}' },
    { path: '../../ui/content/text', importer: root + 'apps/mobile/src/', contents: controls },
    { path: '../../ui/theme', importer: root + 'apps/mobile/src/', contents: controls },
    {
      path: '../../runtime/connection/provider',
      importer: root + 'apps/mobile/src/',
      contents: 'export const useRuntime=()=>window.runtime',
    },
  ],
)

const repo = await fixture()
const token = randomUUID()
const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
const other = await fixture()
const otherToken = randomUUID()
const otherRuntime = await startRuntime({
  databasePath: ':memory:',
  ownerToken: otherToken,
  port: 0,
})
let browser
try {
  const address = 'http://127.0.0.1:' + runtime.port
  const s = runtime.services
  s.preferences.save({ enableArtifacts: true })
  s.store.update(() => repo.workspace)
  s.memory.configure({ scope: 'project', repositoryId: 'repo', enabled: true })
  if (python)
    for (const folder of [repo.directory, other.directory])
      await writeFile(
        join(folder, 'test_total.py'),
        'import unittest\nclass TestTotal(unittest.TestCase):\n def test_valid(self): self.assertEqual(4,2+2)\n',
      )
  const { tasks, before } = await raceComparisonFixture(s, repo.directory, 'repo', 'agent')
  s.store.update(() => ({
    ...repo.workspace,
    agents: repo.workspace.agents.map((agent) => ({ ...agent, permission: 'workspace-write' })),
    tasks,
  }))
  scriptedTeam(s)
  const snapshot = await (
    await fetch(address + '/api/snapshot?scope=overview', {
      headers: { authorization: 'Bearer ' + token },
    })
  ).json()
  assert.equal(snapshot.checkpointReviewSupported, true)
  assert.equal(snapshot.engineeringTeamSupported, docker || undefined)
  assert.equal(snapshot.checkpointAuditSupported, apps || undefined)
  assert.equal(snapshot.checkpointAppSupported, apps || undefined)
  assert.equal(snapshot.modelRaceComparisonSupported, docker || undefined)
  const otherHost = 'http://127.0.0.1:' + otherRuntime.port
  const remote = otherRuntime.services
  await raceComparisonFixture(remote, other.directory, 'repo', 'agent')
  await remote.git.command(other.directory, ['add', '.'])
  await remote.git.command(other.directory, ['commit', '-m', 'Fix sum'])
  remote.store.update(() => other.workspace)
  const target = await (
    await fetch(otherHost + '/api/snapshot?scope=overview', {
      headers: { authorization: 'Bearer ' + otherToken },
    })
  ).json()
  const check = await fetch(otherHost + '/api/tasks/checkpoint-test', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + otherToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ runtimeId: target.runtimeId, repositoryId: 'repo', revision: before }),
  })
  assert.equal(check.status, docker ? 409 : 403)
  const computers = [
    {
      connected: true,
      snapshot: target,
      profile: {
        name: 'Second computer',
        id: otherHost,
        connection: { address: otherHost, token: otherToken },
      },
    },
  ]
  let comparison
  const actions = []
  browser = await chromium.launch()
  let desktopPage
  for (const mobile of [false, true]) {
    const page = await browser.newPage({ viewport: { width: mobile ? 390 : 1100, height: 840 } })
    page.setDefaultTimeout(10000)
    await page.context().grantPermissions(['local-network-access'], { origin: address })
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('request', (req) => {
      if (req.url().endsWith('/api/tasks/race/compare')) actions.push(req.postDataJSON().action)
    })
    await page.route(address + '/fixture', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
    )
    if (!docker)
      await page.route(address + '/api/tasks/race/compare', (route) => {
        const { action } = route.request().postDataJSON()
        if (action === 'run') {
          comparison = {
            checkedAt: new Date().toISOString(),
            baseline: { revision: before, passed: 0, failed: 1 },
            candidates: tasks.map((task, i) => ({
              taskId: task.id,
              turnId: task.turns[0].id,
              revision: task.turns[0].checkpoint.after,
              status: i ? 'failed' : 'passed',
              passed: 1 - i,
              failed: i,
            })),
          }
        }
        return route.fulfill({ json: { comparison } })
      })
    await page.goto(address + '/fixture')
    await page.evaluate((values) => Object.assign(window, values), {
      mobile,
      computers,
      runtime: { snapshot, connection: { address, token }, connected: true },
    })
    await page.addScriptTag({ content: built.outputFiles[0].text })
    const button = (name) => page.getByRole('button', { name, exact: true })
    if (!mobile) {
      assert.equal(await page.getByRole('checkbox').isChecked(), false)
      assert.doesNotMatch(await page.locator('#app').innerText(), /undefined|\+0\/−0/)
      await page.getByRole('checkbox').check()
      await button('Keep this and archive others…').click()
      await page.waitForFunction(() => window.confirmation)
      const warning = await page.evaluate(() => window.confirmation)
      assert.match(warning.description, /does not merge/)
      assert.match(warning.description, /uncommitted edits/)
      assert.equal(warning.destructive, true)
      assert.equal(
        s.store.get().tasks.some((task) => task.archivedAt),
        false,
      )
      await page.getByRole('checkbox').uncheck()
    }
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
    assert.equal(await button('Compare Node tests').count(), 0)
    await page.evaluate(() => window.render(true))
    await button('Compare Node tests').click()
    if (!mobile) await button('Run offline tests').click()
    await page.getByText('1 passed · 0 failed', { exact: true }).waitFor({ timeout: 30000 })
    await page
      .getByText('Review Alpha first. Only this version passed the failing suite.', { exact: true })
      .waitFor()
    assert.equal(await page.getByText('0 passed · 1 failed', { exact: true }).count(), 2)
    await button('Compare Node tests').click()
    await page.getByText('Starting checkpoint', { exact: true }).waitFor({ state: 'hidden' })
    await page.evaluate(() => window.review())
    await page.waitForFunction(() => window.reviewAction?.label === 'Review checkpoints')
    assert.equal(
      await button('Review checkpoints').count(),
      0,
      'Checkpoint review is only available in More',
    )
    await page.evaluate(() => {
      if (window.mobile) {
        if (!window.reviewAction.overflow) throw Error('Missing More actions shortcut')
        window.reviewAction.onPress()
      } else window.reviewAction.open()
    })
    if (python) {
      await button('Run Python tests on this checkpoint').click()
      await page.getByText(/^Python · [a-f0-9]{8} · 1 passed · 0 failed$/).waitFor()
    } else assert.equal(await button('Run Python tests on this checkpoint').count(), 0)
    if (docker) {
      await button('Run Node tests on this checkpoint').click()
      await page.getByText(/^Node · [a-f0-9]{8} · 1 passed · 0 failed$/).waitFor()
      if (!mobile) await page.locator('summary').click()
      await button('Second computer · Test').click()
      await page
        .getByText(
          'Second computer · Test · ' +
            tasks[0].turns[0].checkpoint.after.slice(0, 8) +
            ' · 1 passed · 0 failed',
          { exact: true },
        )
        .waitFor()
      await button('Compare with this checkpoint · Second computer · Test').click()
      await page.getByText(/Test names and counts match/).waitFor()
      await button('Add test results to note').click()
      assert.match(await page.getByRole('textbox').inputValue(), /Test names and counts match/)
    } else assert.equal(await button('Second computer · Test').count(), 0)
    if (mobile) {
      await page.evaluate(() => (window.speech = 'Dovo brief me.'))
      await button('Dictate feedback').click()
      await page.evaluate(() => (window.speech = ''))
    } else await button('Last 24 hours on this computer').click()
    await page.getByText(mobile && docker ? /5 completed turns/ : /2 completed turns/).waitFor()
    if (apps) {
      const choose = async (i) => page.getByRole('combobox').selectOption(String(i))
      const title = async (value) => page.getByText('Counter ' + value, { exact: true }).waitFor()
      await button('Start app preview').click()
      await title('42 · 0')
      await button('Check phone and desktop widths').click()
      await page.getByText(/1280px · 0px overflow/).waitFor()
      await button('Add findings to note').click()
      assert.match(
        await page.getByRole('textbox', { name: 'Feedback or steps to reproduce' }).inputValue(),
        /390px.*1280px/,
      )
      if (mobile) {
        await button('Mark a point on the preview').click()
        await button('Mark this point').click()
        assert.match(
          await page.getByRole('textbox', { name: 'Feedback or steps to reproduce' }).inputValue(),
          /Preview 390 × 600 · point/,
        )
      }
      await page.setViewportSize({ width: mobile ? 430 : 920, height: 760 })
      await button('Interact with app preview').click()
      await title('42 · 1')
      await choose(1)
      await button('Start app preview').click()
      await title('1 · 0')
      await button('Interact with app preview').click()
      await title('1 · 1')
      await choose(0)
      await title('42 · 1')
      await button('Stop app preview').click()
      await button('Start app preview').waitFor()
      await choose(1)
      await title('1 · 1')
      await button('Stop app preview').click()
      await button('Start app preview').waitFor()
      await choose(0)
    } else assert.equal(await button('Start app preview').count(), 0)
    await button('Open HTML preview').click()
    const preview = page.frameLocator('#app iframe').frameLocator('#artifact-preview')
    await preview.getByRole('button', { name: 'Try it' }).click()
    await preview.getByText('Clicked').waitFor()
    await page.getByRole('textbox').fill('Review ' + (mobile ? 'mobile' : 'desktop'))
    if (mobile) await button('Dictate feedback').click()
    await button('Save as project correction').click()
    await button('Remove project correction').click()
    await button('Save as project correction').waitFor()
    await page.getByRole('combobox').selectOption('1')
    await page.getByRole('textbox').waitFor()
    assert.equal(await page.getByRole('textbox').inputValue(), '')
    if (docker) {
      await page.getByRole('textbox').fill('Return the answer')
      await button(mobile ? 'Start another team' : 'Start engineering team').click()
      // The previous run can still offer approval while the new start is in flight.
      await button('Stop team').waitFor()
      await button('Approve specialist').waitFor({ timeout: 40000 })
      await button('Approve specialist').click()
      await button('Remove specialist').click()
      await button('Approve specialist').waitFor()
      await button('Last 24 hours on this computer').click()
      await page.getByText(/Review tested repair/).waitFor()
      await page.getByRole('textbox').fill('')
    } else assert.equal(await button('Start engineering team').count(), 0)
    await page.getByRole('combobox').selectOption('0')
    await page.waitForFunction(() =>
      document.querySelector('textarea')?.value.startsWith('Review '),
    )
    await button('Draft a change').click()
    await page.waitForFunction(() => window.selected)
    const fork = s.store.task(await page.evaluate(() => window.selected))
    assert.equal(fork.forkedFrom.snapshot, tasks[0].turns[0].checkpoint.after)
    assert.equal(fork.status, 'draft')
    assert.ok(fork.draft.includes(mobile ? 'Review mobile on phone' : 'Review desktop'))
    assert.deepEqual(errors, [])
    if (mobile) await page.close()
    else desktopPage = page
  }
  assert.deepEqual(actions, ['read', 'run', 'read'])
  await desktopPage.evaluate(() => {
    window.runtime.request = async (path, input) => {
      const response = await fetch(path, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + window.runtime.connection.token,
          'content-type': 'application/json',
        },
        body: JSON.stringify(input),
      })
      if (!response.ok) throw Error('Pick failed')
      return response.json()
    }
    window.accept = true
    window.render(false)
  })
  await desktopPage.getByRole('button', { name: 'Keep this and archive others…' }).click()
  await desktopPage.waitForFunction(() => window.notice)
  const { notice, confirmation } = await desktopPage.evaluate(() => ({
    notice: window.notice,
    confirmation: window.confirmation,
  }))
  assert.doesNotMatch(confirmation.description, /uncommitted edits/)
  assert.match(notice.description, /Archived 1 of 1/)
  assert.match(notice.title, /No changes merged/)
  assert.equal(
    s.store.get().tasks.filter((task) => task.raceId === tasks[0].raceId && task.archivedAt).length,
    1,
  )
  await desktopPage.close()
  if (apps)
    console.log(
      'Two live app counters retained independent state across resize, switching and stop on both layouts.',
    )
  console.log(
    (docker ? 'Local Docker. ' : 'Fixture responses. ') +
      'Desktop ran one comparison. Mobile reopened the saved result. Both layouts hid the controls without capability support.',
  )
} finally {
  await browser?.close()
  await otherRuntime.close()
  await other.cleanup()
  await runtime.close()
  await repo.cleanup()
}
