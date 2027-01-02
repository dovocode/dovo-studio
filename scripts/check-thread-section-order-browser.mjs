import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createServer } from 'vite-plus'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const mocks = {
  './workspace/context': 'export const useWorkspace=()=>window.store;',
  '@dovo/studio-core': `export * from '${root}packages/studio-core/src/index.ts';export const useWorkspace=()=>window.store;export const useWorkspaceSelector=select=>select(window.store);export const useStudioHost=()=>window.host;`,
  '@dovo/extension-scm/project-transfer': 'export const ProjectTransferDialog=()=>null;',
  '@dovo/extension-scm/projects': 'export const ProjectsMenu=()=>null;',
  './use-task-search': 'export const useTaskSearch=()=>({keys:new Set(),failures:[]});',
  '../detail/task-context-menu': 'export const TaskContextMenu=({children})=>children;',
  './task-row':
    'export const TaskRow=({task,onSelect})=><button onClick={onSelect}>{task.title}</button>;',
}
const built = await build({
  stdin: {
    contents: `import {settledSummaryPage,settledThreadKey,preferredThreadCopies} from '@dovo/protocol';window.pageSettled=settledSummaryPage;window.settledKey=settledThreadKey;window.preferredCopies=preferredThreadCopies;import {createRoot} from 'react-dom/client';import {TaskList} from './src/list/task-list.tsx';import {ApplicationStateProvider} from '@dovo/studio-core/state';import {TooltipProvider} from '@dovo/studio-ui';import {readAppPreferences,updateAppPreferences} from '@dovo/studio-core';window.savedOrder=()=>readAppPreferences().threadSectionOrder;window.collapsedSections=()=>readAppPreferences().collapsedThreadSections;window.groupBy=taskGrouping=>updateAppPreferences({taskGrouping});const render=()=>root.render(<ApplicationStateProvider><TooltipProvider><TaskList projectId="" onProjectChange={()=>{}} selectedId={window.selectedId??""} temporaryEntry={window.temporary} onSelect={()=>{}} onCreate={()=>{}} onNewThread={()=>{}} onDeselect={()=>{}} onOrderChange={entries=>window.keyboardOrder=entries.map(entry=>entry.task.id)} sources={window.sources??[window.source]} activeRuntimeId="runtime" busy={false} error=""/></TooltipProvider></ApplicationStateProvider>);const root=createRoot(document.getElementById('app'));window.render=render;window.remount=async()=>{root.render(null);await new Promise(resolve=>requestAnimationFrame(resolve));render()};render();`,
    loader: 'tsx',
    resolveDir: root + 'packages/extension-tasks/',
  },
  conditions: ['development'],
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  loader: { '.css': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'section-fixtures',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'fixture' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: root + 'packages/studio-ui/',
        }))
      },
    },
  ],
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
  css = (await cssServer.transformRequest('/packages/studio-ui/src/styles.css?direct')).code
} finally {
  await cssServer.close()
}
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('https://dovo.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app" style="height:700px"></div>' }),
  )
  await page.goto('https://dovo.test')
  await page.evaluate(() => {
    localStorage.setItem(
      'dovo.app-preferences.v1',
      JSON.stringify({ taskGrouping: 'status', workingSection: true }),
    )
    const base = {
      repositoryId: 'repo',
      agentId: '',
      createdAt: new Date().toISOString(),
      draft: '',
      files: [],
      messages: [],
      turns: [],
      status: 'done',
    }
    window.source = {
      runtimeId: 'runtime',
      name: 'Runtime',
      online: true,
      workspace: {
        tasks: [
          { ...base, id: 'active', title: 'Active thread' },
          { ...base, id: 'working', title: 'Working thread', status: 'running' },
          { ...base, id: 'waiting', title: 'Waiting thread', waitingForFeedback: true },
        ],
        repositories: [{ id: 'repo', name: 'Project', path: '/project' }],
        agents: [],
      },
    }
    window.host = {
      navigate: (target) => {
        window.lastNavigation = target
      },
    }
    window.store = {
      request: async () => {
        throw Error('Reordering must not send runtime mutations')
      },
      refreshRuntimes: async () => {},
    }
  })
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const chevron = async (summary, open) => {
    await page.waitForFunction(
      ({ element, open }) => {
        const icon = element.querySelector('.studio-list-section-chevron')
        if (!icon) return false
        const matrix = new DOMMatrixReadOnly(getComputedStyle(icon).transform)
        return (
          Math.abs(matrix.a - (open ? 1 : 0)) < 0.001 &&
          Math.abs(matrix.b - (open ? 0 : -1)) < 0.001
        )
      },
      { element: await summary.elementHandle(), open },
    )
  }
  const headings = () => page.locator('summary').allTextContents()
  const names = async () => (await headings()).map((text) => text.replace(/\d+$/, '').trim())
  await page.getByText('Active thread', { exact: true }).waitFor()
  assert.deepEqual(await names(), ['Working', 'Waiting'])
  const lastSection = await page.locator('details').last().boundingBox()
  const activeRow = await page.getByText('Active thread', { exact: true }).boundingBox()
  // Sections anchor to the inset overview pane, inside the sidebar's outer spacing.
  const pane = await page.locator('.studio-overview-pane').boundingBox()
  assert.ok(
    Math.abs(lastSection.y + lastSection.height - pane.y - pane.height) < 10,
    'Trailing collapsed sections stay at the bottom',
  )
  const waitingSummary = page.locator('summary').filter({ hasText: 'Waiting' })
  await waitingSummary.click()
  await page.getByText('Waiting thread', { exact: true }).waitFor()
  assert.deepEqual(await names(), ['Working', 'Waiting'], 'Opening a section preserves its order')
  const firstSection = await page.locator('details').first().boundingBox()
  assert.ok(
    firstSection.y - activeRow.y - activeRow.height < 12,
    'An opened section and the sections preceding it follow the thread list',
  )
  await waitingSummary.click()
  assert.deepEqual(await names(), ['Working', 'Waiting'], 'Closing a section preserves its order')
  const workingSummary = page.locator('summary').filter({ hasText: 'Working' })
  await chevron(workingSummary, true)
  await workingSummary.click()
  await page.waitForFunction(() => window.collapsedSections().includes('working'))
  const savedCollapse = await page.evaluate(() => window.collapsedSections())
  await page.evaluate(() => {
    window.temporary = {
      key: JSON.stringify(['runtime', 'working']),
      task: window.source.workspace.tasks.find((task) => task.id === 'working'),
      source: window.source,
      needsInput: false,
      projectKey: JSON.stringify(['runtime', 'repo']),
      projectName: 'Project',
    }
    window.render()
  })
  await page.getByText('Working thread', { exact: true }).waitFor()
  assert.deepEqual(
    await names(),
    ['Working', 'Waiting'],
    'Automatic reveals preserve section order',
  )
  const waitingSection = await waitingSummary.locator('..').boundingBox()
  assert.ok(
    Math.abs(waitingSection.y + waitingSection.height - pane.y - pane.height) < 10,
    'Trailing collapsed sections stay at the bottom while an earlier section is open',
  )
  assert.deepEqual(
    await page.evaluate(() => window.collapsedSections()),
    savedCollapse,
    'Automatic reveal must not persist section state',
  )
  await page.evaluate(() => {
    window.temporary = undefined
    window.render()
  })
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('details')].find((element) =>
        element.querySelector('summary').textContent.includes('Working'),
      ).open,
  )
  assert.deepEqual(await page.evaluate(() => window.collapsedSections()), savedCollapse)
  // Keyboard activation is a user toggle and must persist, just like a pointer click.
  await chevron(workingSummary, false)
  await workingSummary.focus()
  await page.keyboard.press('Enter')
  await page.getByText('Working thread', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.collapsedSections().includes('working')), false)
  await chevron(workingSummary, true)
  assert.deepEqual(
    await names(),
    ['Working', 'Waiting'],
    'Keyboard expansion preserves section order',
  )
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.collapsedSections().includes('working'))
  await chevron(workingSummary, false)
  // Collapsing the open thread keeps a location cue without changing the user's section choice.
  await page.evaluate(() => {
    window.selectedId = JSON.stringify(['runtime', 'working'])
    window.render()
  })
  await workingSummary.getByText('Current', { exact: true }).waitFor()
  assert.equal(await workingSummary.locator('..').getAttribute('open'), null)
  await workingSummary.click()
  await workingSummary.getByText('Current', { exact: true }).waitFor({ state: 'hidden' })
  await page.getByText('Working thread', { exact: true }).waitFor()
  await workingSummary.click()
  await workingSummary.getByText('Current', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.selectedId = ''
    window.render()
  })
  await workingSummary.getByText('Current', { exact: true }).waitFor({ state: 'hidden' })
  if (!(await page.getByRole('button', { name: 'Organize sections', exact: true }).isVisible()))
    await page.getByRole('button', { name: 'Display options', exact: true }).click()
  const densityGroup = page.getByRole('radiogroup', { name: 'Thread density', exact: true })
  await densityGroup.waitFor()
  await densityGroup.getByRole('radio', { name: 'Comfortable', exact: true }).click()
  assert.equal(
    await densityGroup
      .getByRole('radio', { name: 'Comfortable', exact: true })
      .getAttribute('aria-checked'),
    'true',
  )
  await densityGroup.getByRole('radio', { name: 'Compact', exact: true }).click()
  await page.getByRole('button', { name: 'Organize sections', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Organize sections', exact: true })
  const resetOrder = dialog.getByRole('button', { name: 'Reset to defaults', exact: true })
  assert.equal(await resetOrder.isDisabled(), true, 'Reset is disabled at the default config')
  assert.equal(
    await dialog
      .getByRole('checkbox', { name: 'Keep pinned items on top', exact: true })
      .getAttribute('aria-checked'),
    'true',
  )
  await dialog.getByRole('button', { name: 'Move Waiting up', exact: true }).click()
  assert.equal(await resetOrder.isEnabled(), true, 'Reset is available after reordering')
  await dialog.getByRole('button', { name: 'Move Waiting up', exact: true }).click()
  assert.deepEqual(await names(), ['Waiting', 'Open', 'Working'])
  assert.equal(
    await page
      .locator('details')
      .filter({ has: page.getByText('Waiting', { exact: true }) })
      .getAttribute('open'),
    null,
    'Reordering must preserve collapsed state',
  )
  await page.keyboard.press('Escape')
  await page.locator('summary').filter({ hasText: 'Waiting' }).click()
  await page.getByText('Waiting thread', { exact: true }).waitFor()
  await chevron(page.locator('summary').filter({ hasText: 'Waiting' }), true)
  assert.deepEqual(
    await names(),
    ['Waiting', 'Open', 'Working'],
    'Expansion preserves custom order',
  )
  await page.waitForFunction(() => window.keyboardOrder[0] === 'waiting')
  const savedTasks = await page.evaluate(() => window.source.workspace.tasks)
  await page.evaluate(async () => {
    window.source.workspace.tasks = []
    await window.remount()
  })
  await page.waitForFunction(() => !document.querySelector('summary'))
  await page.reload()
  // Preferences survive a cold page reload; reconstruct only the UI fixture.
  await page.evaluate(() => {
    window.source = {
      runtimeId: 'runtime',
      name: 'Runtime',
      online: true,
      workspace: { tasks: [], repositories: [], agents: [] },
    }
    window.host = {}
    window.store = {}
  })
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  assert.deepEqual(await page.evaluate(() => window.savedOrder()), [
    'pinned',
    'waiting',
    'active',
    'working',
    'snoozed',
    'settled',
  ])
  await page.evaluate(async (tasks) => {
    window.source.workspace.tasks = tasks
    window.source.workspace.repositories = [{ id: 'repo', name: 'Project', path: '/project' }]
    await window.remount()
  }, savedTasks)
  await page.getByText('Waiting thread', { exact: true }).waitFor()
  assert.equal(
    await page
      .locator('details')
      .filter({ has: page.getByText('Waiting', { exact: true }) })
      .evaluate((element) => element.open),
    true,
    'Empty sections retain their expanded state across cold starts',
  )
  assert.equal(
    await page
      .locator('details')
      .filter({ has: page.getByText('Working', { exact: true }) })
      .evaluate((element) => element.open),
    false,
    'Collapsed sections retain their state across cold starts',
  )
  if (!(await page.getByRole('button', { name: 'Organize sections', exact: true }).isVisible()))
    await page.getByRole('button', { name: 'Display options', exact: true }).click()
  await page.getByRole('button', { name: 'Organize sections', exact: true }).click()
  assert.equal(
    await dialog.getByRole('button', { name: 'Move Needs input up', exact: true }).isDisabled(),
    true,
  )
  assert.equal(
    await dialog.getByRole('button', { name: 'Move Settled down', exact: true }).isDisabled(),
    true,
  )
  const orderBeforeSettings = await page.evaluate(() => window.savedOrder())
  const collapsedBeforeSettings = await page.evaluate(() => window.collapsedSections())
  await page.evaluate(() => {
    window.host.navigate = (target) => {
      window.lastNavigation = target
    }
  })
  await dialog.getByRole('button', { name: 'Grouping and sorting…', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.lastNavigation), {
    viewId: 'task-list-settings',
  })
  assert.deepEqual(await page.evaluate(() => window.savedOrder()), orderBeforeSettings)
  assert.deepEqual(await page.evaluate(() => window.collapsedSections()), collapsedBeforeSettings)
  if (!(await page.getByRole('button', { name: 'Organize sections', exact: true }).isVisible()))
    await page.getByRole('button', { name: 'Display options', exact: true }).click()
  await page.getByRole('button', { name: 'Organize sections', exact: true }).click()
  await resetOrder.click()
  assert.equal(
    await resetOrder.isDisabled(),
    true,
    'Reset becomes disabled after restoring defaults',
  )
  assert.deepEqual(await page.evaluate(() => window.savedOrder()), [
    'pinned',
    'active',
    'working',
    'waiting',
    'snoozed',
    'settled',
  ])
  await page.keyboard.press('Escape')
  const restart = async () => {
    const source = await page.evaluate(() => window.source)
    await page.reload()
    await page.evaluate((source) => {
      window.source = source
      window.host = {}
      window.store = {}
    }, source)
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ content: built.outputFiles[0].text })
  }
  await page.evaluate(() => window.groupBy('project'))
  const projectSummary = page.locator('summary').filter({ hasText: 'Project' })
  await projectSummary.click()
  const projectSection = projectSummary.locator('..')
  const projectId = await projectSection.getAttribute('data-section')
  assert.equal(await projectSection.evaluate((element) => element.open), false)
  assert.ok((await page.evaluate(() => window.collapsedSections())).includes(projectId))
  await restart()
  await projectSummary.waitFor()
  assert.equal(
    await projectSection.evaluate((element) => element.open),
    false,
    'Project collapse survives a full restart',
  )
  await projectSummary.click()
  await restart()
  await projectSummary.waitFor()
  assert.equal(
    await projectSection.evaluate((element) => element.open),
    true,
    'Project expansion survives a full restart',
  )
  await page.evaluate(async () => {
    window.source.workspace.tasks = window.source.workspace.tasks.map((task) =>
      task.id === 'active' ? { ...task, pinned: true } : task,
    )
    window.groupBy('status')
    await window.remount()
  })
  const pinnedSummary = page.locator('summary').filter({ hasText: 'Pinned' })
  await pinnedSummary.click()
  await restart()
  await pinnedSummary.waitFor()
  assert.equal(
    await pinnedSummary.locator('..').evaluate((element) => element.open),
    false,
    'Pinned task groups survive a full restart',
  )
  await page.evaluate(async () => {
    window.source.workspace.tasks = window.source.workspace.tasks.map((task) => ({
      ...task,
      pinned: false,
    }))
    await window.remount()
  })
  if (!(await page.getByRole('button', { name: 'Organize sections', exact: true }).isVisible()))
    await page.getByRole('button', { name: 'Display options', exact: true }).click()
  await page.getByRole('button', { name: 'Organize sections', exact: true }).click()
  await dialog.getByRole('button', { name: 'Move Waiting up', exact: true }).click()
  await dialog.getByRole('button', { name: 'Move Waiting up', exact: true }).click()
  await page.keyboard.press('Escape')
  const openSummary = page.locator('summary').filter({ hasText: 'Open' })
  await openSummary.click()
  await page.evaluate(async () => {
    window.source.workspace.tasks = window.source.workspace.tasks.filter(
      (task) => task.id !== 'waiting',
    )
    await window.remount()
  })
  await restart()
  await openSummary.waitFor()
  assert.equal(
    await openSummary.locator('..').evaluate((element) => element.open),
    false,
    'A collapsed Open group stays collapsed when earlier sections disappear across restart',
  )
  await openSummary.click()
  await page.getByText('Active thread', { exact: true }).waitFor()
  await page.evaluate(async () => {
    const base = window.source.workspace.tasks[0]
    window.source.workspace.tasks = [
      { ...base, id: 'attention', title: 'Attention thread' },
      ...['running', 'waiting', 'snoozed', 'settled', 'attention'].map((state) => ({
        ...base,
        id: 'pin-' + state,
        title: 'Pinned ' + state,
        pinned: true,
        status: state === 'running' ? 'running' : 'done',
        waitingForFeedback: state === 'waiting',
        snoozedUntil: state === 'snoozed' ? new Date(Date.now() + 3600000).toISOString() : null,
        archived: state === 'settled',
      })),
    ]
    window.source.snapshot = {
      questions: [
        {
          taskId: 'attention',
          prompt: { title: 'Build', questions: [{ question: 'Which build?' }] },
        },
        {
          taskId: 'pin-attention',
          prompt: { title: 'Build', questions: [{ question: 'Which build?' }] },
        },
      ],
    }
    await window.remount()
  })
  for (const grouping of ['status', 'project', 'none']) {
    await page.evaluate((grouping) => window.groupBy(grouping), grouping)
    await pinnedSummary.waitFor()
    if (!(await pinnedSummary.locator('..').evaluate((element) => element.open)))
      await pinnedSummary.click()
    assert.equal((await names())[0], 'Pinned')
    for (const state of ['running', 'waiting', 'snoozed', 'settled', 'attention']) {
      const row = page.getByRole('button', { name: 'Pinned ' + state, exact: true })
      assert.equal(await row.count(), 1, 'Pinned rows are never duplicated')
      assert.equal(
        await row.locator('xpath=ancestor::details').getAttribute('data-section'),
        'pinned',
      )
    }
    assert.equal(
      (await page.evaluate(() => window.keyboardOrder)).filter((id) => id.startsWith('pin-'))
        .length,
      5,
    )
  }
  // Real pager and sidebar: hidden rows and replicas must not change the root count.
  await page.evaluate(async () => {
    const base = {
      agentId: '',
      repositoryId: 'repo',
      status: 'review',
      archived: true,
      createdAt: '2026-10-01T00:00:00Z',
      draft: '',
      files: [],
      messages: [],
      turns: [],
      example: false,
    }
    const originals = Array.from({ length: 40 }, (_, index) => ({
      ...base,
      id: `settled-${index}`,
      title: `Settled ${index}`,
      createdAt: new Date(Date.UTC(2026, 9, 1, 0, index)).toISOString(),
    }))
    const family = [
      { ...base, id: 'parent', title: 'Settled parent' },
      {
        ...base,
        id: 'child',
        title: 'Settled child',
        delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'child' },
      },
      {
        ...base,
        id: 'side',
        title: 'Unsent side chat',
        status: 'draft',
        sideThread: { parentTaskId: 'parent', contextMessageCount: 0 },
      },
      { ...base, id: 'sample', title: 'Sample thread', example: true },
    ]
    const copies = originals.map((task) => ({
      ...task,
      id: `copy-${task.id}`,
      replica: { ownerRuntimeId: 'owner', threadId: task.id },
    }))
    window.applySettledPage = (limit) => {
      const makeSource = (runtimeId, tasks, selected = []) => {
        const page = window.pageSettled(tasks, limit, selected)
        const workspace = { ...window.source.workspace, tasks: page.tasks }
        return {
          runtimeId,
          name: runtimeId,
          online: true,
          workspace,
          snapshot: {
            runtimeId,
            workspace,
            questions: [],
            approvals: [],
            olderSettled: {
              limit,
              omitted: page.omitted,
              threadKeys: page.omittedTasks.map((task) => window.settledKey(task, runtimeId)),
            },
          },
        }
      }
      const sources = [
        makeSource('owner', [...originals, ...family]),
        makeSource('replica', copies, ['copy-settled-0']),
      ]
      const preferred = window.preferredCopies(
        sources.map((source) => ({
          runtimeId: source.runtimeId,
          connected: true,
          tasks: source.workspace.tasks,
        })),
      )
      window.sources = sources.map((source) => ({
        ...source,
        workspace: {
          ...source.workspace,
          tasks: source.workspace.tasks.filter((task) => preferred.has(task)),
        },
      }))
      window.render()
    }
    window.groupBy('status')
    window.applySettledPage(25)
    await window.remount()
  })
  const settledSummary = page.locator('[data-section="settled"] > summary')
  await settledSummary.filter({ hasText: /^Settled41$/ }).waitFor()
  if (!(await settledSummary.locator('..').evaluate((element) => element.open)))
    await settledSummary.click()
  await page.getByRole('button', { name: 'Show more settled threads', exact: true }).click()
  await page.getByRole('button', { name: 'Load more settled threads', exact: true }).click()
  await page.evaluate(() => window.applySettledPage(50))
  await page.getByRole('button', { name: 'Show fewer settled threads', exact: true }).waitFor()
  assert.equal(await settledSummary.textContent(), 'Settled41')
  const settledRows = page
    .locator('[data-section="settled"]')
    .getByRole('button', { name: /^Settled/ })
  assert.equal(await settledRows.count(), 41, 'The full Settled count matches its root rows')
  assert.equal(await page.getByRole('button', { name: 'Settled child', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Unsent side chat', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Sample thread', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Show fewer settled threads', exact: true }).click()
  await page.evaluate(() => window.applySettledPage(25))
  assert.equal(await settledSummary.textContent(), 'Settled41')

  // Verify custom Thread Overview sections, default Captains separation, presets, and Keep pinned items on top.
  await page.evaluate(async () => {
    const base = {
      repositoryId: 'repo',
      agentId: '',
      createdAt: '2026-11-03T10:00:00Z',
      draft: '',
      files: [],
      messages: [],
      turns: [],
      status: 'done',
      archived: false,
    }
    window.sources = undefined
    window.source = {
      runtimeId: 'runtime',
      name: 'Runtime',
      online: true,
      workspace: {
        tasks: [
          {
            ...base,
            id: 'pin-cap',
            title: 'Pinned Captain',
            pinned: true,
            captain: { enabled: true, revision: '1', updatedAt: '2026-11-03T10:00:00Z' },
          },
          { ...base, id: 'pin-thr', title: 'Pinned thread', pinned: true },
          {
            ...base,
            id: 'cap-open',
            title: 'Release Captain',
            captain: { enabled: true, revision: '1', updatedAt: '2026-11-03T10:00:00Z' },
          },
          {
            ...base,
            id: 'cap-work',
            title: 'Running Captain',
            status: 'running',
            captain: { enabled: true, revision: '1', updatedAt: '2026-11-03T10:00:00Z' },
          },
          { ...base, id: 'thr-open', title: 'Normal thread', checkoutBranch: 'release/2.0' },
          {
            ...base,
            id: 'thr-work',
            title: 'Working thread',
            status: 'running',
            checkoutBranch: 'feat/other',
          },
        ],
        repositories: [{ id: 'repo', name: 'Project', path: '/project' }],
        agents: [],
      },
      snapshot: { runtimeId: 'runtime', questions: [], approvals: [] },
    }
    await window.remount()
  })
  const sectionIds = () =>
    page
      .locator('[data-section]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-section')))
  await page.locator('[data-section="captains"]').waitFor()
  assert.deepEqual(
    await sectionIds(),
    ['pinned', 'captains', 'active', 'working'],
    'Default Thread Overview preset separates Captains from Open and Working threads with Pinned on top',
  )
  assert.deepEqual(await page.locator('[data-section="captains"] button').allTextContents(), [
    'Release Captain',
    'Running Captain',
  ])
  if (!(await page.getByRole('button', { name: 'Organize sections', exact: true }).isVisible()))
    await page.getByRole('button', { name: 'Display options', exact: true }).click()
  await page.getByRole('button', { name: 'Organize sections', exact: true }).click()
  const pinToggle = dialog.getByRole('checkbox', {
    name: 'Keep pinned items on top',
    exact: true,
  })
  await pinToggle.click()
  assert.deepEqual(
    await sectionIds(),
    ['captains', 'active', 'working'],
    'Turning off Keep pinned items on top removes the top Pinned section',
  )
  assert.deepEqual(
    await page.locator('[data-section="captains"] button').allTextContents(),
    ['Pinned Captain', 'Release Captain', 'Running Captain'],
    'Pinned Captain sorts first inside Captains when Keep pinned items on top is off',
  )
  assert.deepEqual(
    await page.locator('[data-section="active"] button').allTextContents(),
    ['Pinned thread', 'Normal thread'],
    'Pinned thread sorts first inside Open when Keep pinned items on top is off',
  )
  await pinToggle.click()
  assert.equal((await sectionIds())[0], 'pinned')

  // Add a custom section matching working Captains and move it above Captains.
  await dialog.getByRole('button', { name: 'Add section', exact: true }).click()
  await dialog.getByLabel('New section name', { exact: true }).fill('Running Captains')
  await dialog.getByRole('checkbox', { name: 'New section name: Threads', exact: true }).click()
  await dialog.getByRole('checkbox', { name: 'New section name: Directors', exact: true }).click()
  await dialog.getByRole('combobox', { name: 'New section name status filter' }).click()
  await page.getByRole('option', { name: 'Working', exact: true }).click()
  await dialog.getByRole('button', { name: 'Add section', exact: true }).click()
  for (let i = 0; i < 6; i++) {
    await dialog.getByRole('button', { name: 'Move Running Captains up', exact: true }).click()
  }
  assert.deepEqual(
    await sectionIds(),
    ['pinned', 'custom-running-captains', 'captains', 'active', 'working'],
    'Custom Running Captains section claims working Captains before Captains',
  )
  assert.deepEqual(
    await page.locator('[data-section="custom-running-captains"] button').allTextContents(),
    ['Running Captain'],
  )
  assert.deepEqual(await page.locator('[data-section="captains"] button').allTextContents(), [
    'Release Captain',
  ])

  // Disabling all Captain sections routes unmatched active Captains into Other.
  await dialog.getByRole('checkbox', { name: 'Show Running Captains section', exact: true }).click()
  await dialog.getByRole('checkbox', { name: 'Show Directors section', exact: true }).click()
  assert.deepEqual(
    await sectionIds(),
    ['pinned', 'active', 'working', 'other'],
    'Unmatched active Captains appear in Other instead of disappearing',
  )

  // By status preset merges Captains and Threads into Open and Working; Reset restores By type.
  await dialog.getByRole('button', { name: 'By status', exact: true }).click()
  assert.deepEqual(
    await sectionIds(),
    ['pinned', 'active', 'working'],
    'By status preset groups Captains and Threads together by status',
  )
  await dialog.getByRole('button', { name: 'Reset to defaults', exact: true }).click()
  assert.deepEqual(
    await sectionIds(),
    ['pinned', 'captains', 'active', 'working'],
    'Reset to defaults restores the By type preset',
  )

  // Advanced filter rule builder: empty value blocks submit, wildcard branch rule re-groups live.
  await dialog.getByRole('button', { name: 'Add section', exact: true }).click()
  await dialog.getByLabel('New section name', { exact: true }).fill('Release Branches')
  await dialog.getByRole('button', { name: 'Add filter', exact: true }).click()
  const addSubmit = dialog.getByRole('button', { name: 'Add section', exact: true })
  assert.equal(
    await addSubmit.isDisabled(),
    true,
    'Empty filter value blocks saving custom section',
  )
  const ruleRow = dialog.locator('[data-filter-rule="0"]')
  await ruleRow.getByRole('combobox', { name: 'Filter field', exact: true }).click()
  await page.getByRole('option', { name: 'Branch', exact: true }).click()
  await ruleRow.getByRole('button', { name: 'release/2.0', exact: true }).waitFor()
  await ruleRow.getByRole('combobox', { name: 'Filter operator', exact: true }).click()
  await page.getByRole('option', { name: 'matches', exact: true }).click()
  await ruleRow.getByLabel('Filter value', { exact: true }).fill('release/*')
  assert.equal(await addSubmit.isEnabled(), true, 'Filled filter value enables saving')
  await addSubmit.click()
  await dialog.getByText('Branch matches release/*', { exact: false }).waitFor()
  for (let i = 0; i < 6; i++) {
    await dialog.getByRole('button', { name: 'Move Release Branches up', exact: true }).click()
  }
  assert.deepEqual(
    await sectionIds(),
    ['pinned', 'custom-release-branches', 'captains', 'working'],
    'Advanced branch wildcard filter claims release/2.0 thread before Open',
  )
  assert.deepEqual(
    await page.locator('[data-section="custom-release-branches"] button').allTextContents(),
    ['Normal thread'],
  )
  await dialog.getByRole('button', { name: 'Reset to defaults', exact: true }).click()
  assert.deepEqual(
    await sectionIds(),
    ['pinned', 'captains', 'active', 'working'],
    'Reset to defaults removes custom filtered sections',
  )
  await page.keyboard.press('Escape')

  assert.deepEqual(errors, [])
  console.log(
    'Thread categories: overview organizer, custom sections, presets, pin toggle, live reordering, collapse state, keyboard task order, cold-start persistence, hidden/empty sections, boundaries, reset and stable settled counts across paging and replicas verified.',
  )
} finally {
  await browser.close()
}
