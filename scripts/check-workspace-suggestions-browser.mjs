import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { createTask } from '@dovo/studio-core'
import { WorkspaceInput } from './packages/extension-tasks/src/unified/workspace-input'
import { decode, snapshotSchema, defaultTaskHarness } from '@dovo/protocol'
window.calls = []
window.opened = []
window.pages = []
window.preferences = {}
window.mount = 0
const task = (id, title, overrides = {}) => ({
  ...createTask({ title, objective: '', repositoryId: 'general-' + id, agentId: '' }),
  id,
  createdAt: '2026-01-03T00:00:00.000Z',
  ...overrides,
})
const state = (id) =>
  decode(snapshotSchema, {
    workspaceRoutingSelectionsSupported: true,
    terminalChildrenSupported: true,
    workspaceTerminalRequestIdSupported: true,
    terminalRecoverySupported: true,
    revision: 0,
    owner: true,
    approvals: [],
    terminals: [
      { id: 'parent-' + id, taskId: 'studio:terminals', title: 'Parent shell', exited: false },
    ],
    runs: [],
    devices: [],
    pendingDevices: [],
    defaults: { harness: defaultTaskHarness('codex') },
    workspace: {
      version: 1,
      runtimeAddress: '',
      repositories: [
        { id: 'general-' + id, kind: 'scratch', name: 'General', path: '/home', branch: '' },
        {
          id: 'project-' + id,
          name: id === 'remote' ? 'Remote App' : 'Local App',
          path: '/app',
          branch: 'main',
        },
      ],
      agents: [],
      tasks: [
        task(id, 'Recent ' + id),
        task('old-' + id, 'Older ' + id, { createdAt: '2025-01-01T00:00:00.000Z' }),
        task('archived-' + id, 'Archived', { archivedAt: '2026-01-04T00:00:00.000Z' }),
      ],
      automations: [],
    },
  })
const owners = ['local', 'remote'].map((id) => ({
  profile: {
    id,
    name: id === 'remote' ? 'Mac Studio' : 'This computer',
    connection: { address: 'http://' + id + '.lan', token: 'token' },
  },
  connected: true,
  snapshot: state(id),
}))
window.store = {
  runtimes: owners,
  activeRuntimeId: 'local',
  localRuntimeId: 'local',
  connected: true,
  snapshot: owners[0].snapshot,
  workspace: owners[0].snapshot.workspace,
  readRuntime: async (profile, path, input, schema) => {
    window.calls.push({ owner: profile.id, path, input })
    let result
    if (path === '/api/agents/availability')
      result = [
        { id: 'harness:codex', available: true },
        { id: 'agent:dovo:codex', available: true },
        { id: 'agent:dovo:claude', available: true },
      ]
    else if (path === '/api/agents/models/cached')
      result = {
        models: [
          {
            id: input.provider === 'claude' ? 'claude-opus-5-5' : 'gpt-6.1-sol',
            name: input.provider === 'claude' ? 'Opus 5.5' : 'Sol 6.1',
          },
        ],
        reasoning: [],
      }
    else if (path === '/api/previews/browser/profiles/read')
      result = {
        profiles: [
          { id: 'default', name: 'Default' },
          { id: 'work', name: 'Work' },
        ],
      }
    else if (path === '/api/terminals/shells') {
      if (window.shellGate && profile.id === window.shellOwner) await window.shellGate
      if (window.shellError) throw Error('Shell catalog unavailable')
      result = {
        shells: [
          { id: 'default', label: 'Default', path: '/bin/zsh', args: [] },
          {
            id: profile.id === 'remote' ? 'fish' : 'bash',
            label: profile.id === 'remote' ? 'Fish' : 'Bash',
            path: '/bin/shell',
            args: [],
          },
        ],
      }
    } else if (path === '/api/scm/worktrees/choices')
      result = {
        worktrees: window.trees ?? [
          { path: '/first', branch: 'first', dirty: false },
          { path: '/saved', branch: 'feature', dirty: false },
        ],
      }
    else if (path === '/api/scm/branches')
      result = {
        current: 'main',
        revision: 'fixture',
        branches: (window.branches ?? ['main', 'feature']).map((name) => ({
          name,
          ref: 'refs/heads/' + name,
          remote: false,
          checkedOut: name === 'main',
        })),
      }
    else if (path === '/api/terminals/workspace') {
      if (window.loseTerminalResponse) throw Error('Lost launch response')
      if (window.terminalGate) await window.terminalGate
      result = { id: 'shell', taskId: 'studio:terminals', title: 'Shell', exited: false }
    } else if (path === '/api/workspace') {
      if (window.createGate) await window.createGate
      result = { revision: 1, applied: true, outcome: 'applied', conflicts: [] }
    } else if (path === '/api/tasks/message') result = { ok: true }
    else if (path.startsWith('/api/snapshot')) result = state(profile.id)
    else {
      console.error('Unexpected endpoint ' + path)
      throw Error('Unexpected endpoint ' + path)
    }
    return decode(schema, result)
  },
}
const root = createRoot(document.getElementById('app'))
window.refresh = () =>
  flushSync(() =>
    root.render(
      <WorkspaceInput
        key={window.mount}
        active={window.active}
        onOpen={(tab) => window.opened.push(tab)}
        onBrowser={async (url, target) => {
          if (window.browserError) throw Error('Browser full')
          window.pages.push({ url, target })
        }}
      >
        {({ mode, hasText }) => <output data-mode={mode} data-has-text={hasText} />}
      </WorkspaceInput>,
    ),
  )
window.refresh()
`,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      '@dovo/protocol': root + 'packages/protocol/src/index.ts',
    },
    nodePaths: [
      root + 'packages/extension-tasks/node_modules',
      root + 'packages/studio-ui/node_modules',
      root + 'node_modules',
    ],
  },
  [
    {
      path: '@dovo/studio-core',
      contents: `
export { createTask } from '${root}packages/studio-core/src/workspace/actions'
export { resolveTaskDefaults, responses } from '@dovo/protocol'
export const useWorkspace = () => window.store
export const useAppPreferences = () => ({
  minimalComposer: true,
  ...window.preferences,
  browserProfiles: [{ id: 'default', name: 'Default' }],
})
`,
    },
    {
      path: '@dovo/studio-ui',
      contents: `
export {
  ComposerSurface,
  ComposerSubmit,
  ComposerTextarea,
  ComposerWorkspaceBar,
} from '${root}packages/studio-ui/src/composer-surface'
export * as Popover from '${root}packages/studio-ui/src/components/ui/popover'
export { SegmentedControl } from '${root}packages/web-ui/src/primitives'
export { cn } from '${root}packages/studio-ui/src/lib/utils'
export { Button } from '${root}packages/studio-ui/src/components/ui/button'
export const ChoicePicker = ({ children, onValueChange, icons, ...props }) => (
  <select {...props} onChange={(e) => onValueChange(e.target.value)}>
    {children}
  </select>
)
export const HarnessIcon = () => null
export const ProjectIcon = () => null
`,
    },
    {
      path: './components/ai-elements/message',
      importer: root + 'packages/studio-ui/src/composer-surface',
      contents: 'export const MessageResponse=({children})=>children;',
    },
  ],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('http://workspace.lan/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  const mount = async ({ restore = false } = {}) => {
    await page.goto('http://workspace.lan/')
    if (!restore) await page.evaluate(() => sessionStorage.clear())
    await page.addScriptTag({ content: built.outputFiles[0].text })
    await request.waitFor()
  }
  const request = page.getByLabel('Workspace request', { exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const mode = (name) =>
    page
      .getByRole('radiogroup', { name: 'Workspace mode' })
      .getByRole('radio', { name, exact: true })
  const options = button('Options')
  const computer = page.getByLabel('Workspace input computer')
  const project = page.getByLabel('Workspace input project')
  const target = page.getByLabel('Workspace thread target')
  const hint = button('Open in Browser')
  const calls = (path) =>
    page.evaluate((path) => window.calls.filter((call) => call.path === path), path)
  const opened = () => page.waitForFunction(() => window.opened.length === 1)
  const remount = () =>
    page.evaluate(() => {
      window.mount++
      window.refresh()
    })
  const terminalPath = '/api/terminals/workspace'

  await mount()
  await page.setViewportSize({ width: 375, height: 720 })
  const styles = readFileSync(root + 'packages/studio-ui/src/styles/base.css', 'utf8')
  await page.addStyleTag({ content: styles.slice(styles.indexOf('@layer base')) })
  await request.blur()
  await page.locator('form[data-idle]').waitFor()
  assert.equal(
    await mode('Terminal').isVisible(),
    true,
    'Idle mode controls remain visible on narrow screens',
  )
  await mode('Thread').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await mode('Browser').isChecked(), true)
  await page.keyboard.press('ArrowLeft')
  await page.setViewportSize({ width: 1280, height: 900 })
  assert.equal(await mode('Thread').isChecked(), true)
  assert.equal(await target.count(), 0)
  assert.equal(await options.getAttribute('aria-expanded'), 'false')
  await page.getByRole('button', { name: /Map codebase/ }).click()
  assert.equal(await request.inputValue(), 'Map this codebase and its key entry points')
  assert.equal(await request.evaluate((node) => node === document.activeElement), true)
  assert.equal(await page.locator('.startup-shelf').getAttribute('data-hidden'), 'true')
  assert.equal(await page.locator('output').getAttribute('data-has-text'), 'true')
  const threadText = 'Use Opus on Mac Studio in Remote App to fix the build'
  await request.fill(threadText)
  for (const modifiers of [{}, { metaKey: true }, { ctrlKey: true }]) {
    await request.dispatchEvent('keydown', { key: 'Enter', ...modifiers, isComposing: true })
    await request.dispatchEvent('keydown', { key: 'Enter', ...modifiers, repeat: true })
  }
  await request.press('Shift+Enter')
  assert.equal(await request.inputValue(), threadText + '\n')
  assert.deepEqual(await page.evaluate(() => window.calls), [])
  await request.fill(threadText)
  await request.press('Enter')
  await opened()
  const first = await page.evaluate(() => window.calls)
  assert.deepEqual(
    first.map(({ owner, path }) => [owner, path]),
    [
      ['local', '/api/workspace'],
      ['local', '/api/tasks/message'],
    ],
  )
  assert.equal(first[0].input.create.repositoryId, 'general-local')
  assert.equal(first[1].input.text, threadText)
  assert.equal(first[1].input.id, first[0].input.id)
  assert.equal(await request.inputValue(), '')

  await mount()
  await page.evaluate(() => {
    window.preferences.sendWith = 'mod-enter'
    window.refresh()
  })
  await request.fill('ls -la')
  await request.press('Enter')
  assert.equal(await request.inputValue(), 'ls -la\n')
  assert.deepEqual(await page.evaluate(() => window.calls), [])
  await request.press('Control+Enter')
  await opened()
  assert.equal((await calls('/api/tasks/message')).length, 1)
  assert.deepEqual(await calls(terminalPath), [])

  await mount()
  const address = 'http://100.64.0.1:3000/?lol=1'
  for (const text of ['README.md', 'open ' + address, 'https://user:pass@example.org']) {
    await request.fill(text)
    assert.equal(await hint.count(), 0)
  }
  await request.fill(address)
  assert.equal(await hint.getAttribute('type'), 'button')
  await request.press('Enter')
  await opened()
  assert.equal((await calls('/api/tasks/message'))[0].input.text, address)
  assert.deepEqual(await page.evaluate(() => window.pages), [])

  await mount()
  await computer.selectOption('remote')
  await request.fill(address)
  await page.evaluate(() => {
    window.browserError = true
  })
  await hint.click()
  await page.getByRole('alert').filter({ hasText: 'Browser full' }).waitFor()
  assert.equal(await request.inputValue(), address)
  await page.evaluate(() => {
    window.browserError = false
  })
  await hint.click()
  assert.deepEqual(await page.evaluate(() => window.pages), [
    { url: address, target: { runtimeId: 'remote', profileId: 'default' } },
  ])
  assert.equal(await request.inputValue(), '')
  assert.deepEqual(await page.evaluate(() => window.calls), [])

  await mount()
  await computer.selectOption('remote')
  await project.selectOption('project-remote')
  await request.fill(threadText)
  const beforeOptions = await request.boundingBox()
  await options.click()
  const optionsDialog = page.getByRole('dialog', { name: 'Options', exact: true })
  await optionsDialog.waitFor()
  assert.deepEqual(await request.boundingBox(), beforeOptions)
  await page.keyboard.press('Escape')
  await optionsDialog.waitFor({ state: 'hidden' })
  assert.equal(await options.evaluate((node) => node === document.activeElement), true)
  await options.click()
  await page.getByLabel('Workspace thread model').selectOption({ label: 'Opus 5.5' })
  await options.click()
  assert.match(await options.innerText(), /opus/i)
  await mount({ restore: true })
  assert.equal(await computer.inputValue(), 'remote')
  assert.equal(await project.inputValue(), 'project-remote')
  await request.press('Meta+Enter')
  await opened()
  const [created] = await calls('/api/workspace')
  assert.equal(created.owner, 'remote')
  assert.equal(created.input.create.repositoryId, 'project-remote')
  assert.equal(created.input.create.harness.model, 'claude-opus-5-5')
  assert.equal((await calls('/api/tasks/message'))[0].owner, 'remote')

  await mount()
  await computer.selectOption('remote')
  await options.click()
  assert.deepEqual(await target.locator('option').allTextContents(), [
    'Continue existing thread',
    'Recent remote',
    'Older remote',
  ])
  await target.selectOption('remote')
  assert.equal(await project.count(), 0)
  await button('Remove thread target').click()
  assert.equal(await project.inputValue(), '')
  await options.click()
  await target.selectOption('remote')
  await options.click()
  await request.fill(address)
  assert.equal(await hint.count(), 0)
  await button('Send to thread').click()
  await opened()
  assert.deepEqual(await calls('/api/workspace'), [])
  assert.equal((await calls('/api/tasks/message'))[0].input.id, 'remote')
  assert.equal(await project.inputValue(), '')

  await mount()
  await computer.selectOption('remote')
  await request.fill('open ' + address + ' in Work')
  await mode('Browser').click()
  assert.equal(await project.count(), 0)
  assert.equal(await request.inputValue(), 'open ' + address + ' in Work')
  assert.deepEqual(await page.evaluate(() => window.calls), [])
  await options.click()
  await page.getByLabel('Workspace browser profile').selectOption('work')
  await options.click()
  assert.match(await options.innerText(), /Work/)
  await request.press('Control+Enter')
  await page.waitForFunction(() => window.pages.length === 1)
  assert.deepEqual(await page.evaluate(() => window.pages), [
    { url: address, target: { runtimeId: 'remote', profileId: 'work' } },
  ])
  assert.equal(await mode('Thread').isChecked(), true)

  await mount()
  await page.evaluate(() => {
    window.shellOwner = 'remote'
    window.shellGate = new Promise((resolve) => {
      window.releaseShells = resolve
    })
  })
  await computer.selectOption('remote')
  await project.selectOption('project-remote')
  await mode('Terminal').click()
  const run = button('Run command')
  const shell = page.getByLabel('Workspace terminal shell')
  await request.fill('ls -la')
  await page.waitForFunction(() =>
    window.calls.some((item) => item.path === '/api/terminals/shells'),
  )
  assert.equal(await run.isDisabled(), true)
  await request.press('Meta+Enter')
  assert.equal(await shell.count(), 0)
  await computer.selectOption('local')
  assert.equal(await project.inputValue(), '')
  await options.click()
  await shell.selectOption('bash')
  await page.evaluate(() => window.releaseShells())
  assert.equal(await shell.inputValue(), 'bash')
  assert.equal(await request.inputValue(), 'ls -la')
  assert.deepEqual(await calls(terminalPath), [])
  await mode('Thread').click()
  assert.equal(await request.inputValue(), 'ls -la')
  assert.equal(await shell.count(), 0)
  assert.equal(await options.getAttribute('aria-expanded'), 'false')

  await mount()
  await page.evaluate(() => {
    window.shellError = true
  })
  await mode('Terminal').click()
  await request.fill('printf hello')
  await page.getByText(/Could not load shells: Shell catalog unavailable/).waitFor()
  assert.equal(await run.isDisabled(), true)
  await page.evaluate(() => {
    window.shellError = false
  })
  await button('Retry shells').click()
  await page.waitForFunction(() => !document.querySelector('button[type=submit]').disabled)
  assert.equal(await request.inputValue(), 'printf hello')
  assert.deepEqual(await calls(terminalPath), [])
  await page.evaluate(() => {
    window.terminalGate = new Promise((resolve) => {
      window.finishTerminal = resolve
    })
  })
  await request.press('Control+Enter')
  await page.waitForFunction(() =>
    window.calls.some((item) => item.path === '/api/terminals/workspace'),
  )
  await remount()
  await run.click()
  await page.evaluate(() => window.finishTerminal())
  await page.waitForFunction(() => !document.querySelector('textarea').value)
  assert.equal((await calls(terminalPath)).length, 1)

  await mount()
  const command = '  printf "typed text"  '
  await computer.selectOption('remote')
  await mode('Terminal').click()
  await project.selectOption('project-remote')
  await options.click()
  await shell.selectOption('fish')
  await page.getByLabel('Parent terminal').selectOption('parent-remote')
  await button('Remember session').click()
  await page.getByLabel('Terminal checkout').selectOption('existing')
  const worktree = page.getByLabel('Terminal existing worktree')
  await worktree.selectOption('/saved')
  await options.click()
  await request.fill(command)
  assert.match(await options.innerText(), /Fish.*saved.*Parent shell.*Recovery off/)
  await mount({ restore: true })
  assert.equal(await mode('Terminal').isChecked(), true)
  assert.equal(await request.inputValue(), command)
  await page.evaluate(() => {
    window.trees = [{ path: '/first', branch: 'first', dirty: false }]
  })
  await remount()
  await page.getByRole('alert').filter({ hasText: 'Check Options' }).waitFor()
  await options.click()
  await worktree
    .locator('option:checked')
    .filter({ hasText: 'Worktree unavailable' })
    .waitFor({ state: 'attached' })
  assert.equal(await run.isDisabled(), true)
  await request.press('Meta+Enter')
  assert.deepEqual(await calls(terminalPath), [])
  await page.evaluate(() => {
    window.trees = undefined
    window.loseTerminalResponse = true
  })
  await remount()
  await run.click()
  await page.getByRole('alert').filter({ hasText: 'Lost launch response' }).waitFor()
  await mode('Thread').click()
  await mode('Terminal').click()
  await remount()
  await page.evaluate(() => {
    window.loseTerminalResponse = false
  })
  await run.click()
  await opened()
  const launches = await calls(terminalPath)
  assert.equal(launches.length, 2)
  assert.equal(launches[0].owner, 'remote')
  assert.ok(launches[0].input.requestId)
  assert.deepEqual(launches[0], launches[1])
  assert.deepEqual(launches[0].input, {
    command,
    repositoryId: 'project-remote',
    shellId: 'fish',
    parentTerminalId: 'parent-remote',
    execution: 'worktree',
    existingWorktreePath: '/saved',
    rememberSession: false,
    requestId: launches[0].input.requestId,
  })

  await mount()
  await project.selectOption('project-local')
  await mode('Terminal').click()
  await request.fill('printf on-feature')
  await options.click()
  await page.getByLabel('Terminal checkout').selectOption('worktree')
  const branch = page.getByLabel('Terminal base branch')
  await branch.selectOption('refs/heads/feature')
  await page.evaluate(() => {
    window.branches = ['main']
  })
  await remount()
  await options.click()
  await branch
    .locator('option:checked')
    .filter({ hasText: 'Base branch unavailable' })
    .waitFor({ state: 'attached' })
  assert.equal(await run.isDisabled(), true)
  await branch.selectOption('refs/heads/main')
  await run.click()
  await opened()
  assert.equal((await calls(terminalPath))[0].input.worktreeBaseBranch, 'refs/heads/main')

  await mount()
  await page.evaluate(() => {
    window.store.snapshot.workspaceTerminalRequestIdSupported = undefined
    window.refresh()
  })
  await mode('Terminal').click()
  await button('Open terminal').click()
  await opened()
  const [emptyLaunch] = await calls(terminalPath)
  assert.equal(emptyLaunch.input.command, undefined)
  assert.equal(emptyLaunch.input.requestId, undefined)

  await mount()
  await request.fill('Keep this draft')
  await computer.selectOption('remote')
  await page.evaluate(() => {
    window.active = { kind: 'thread', runtimeId: 'local', id: 'local' }
    window.store.runtimes[1].connected = false
    window.refresh()
  })
  await page.evaluate(() => {
    window.active = undefined
    window.refresh()
  })
  assert.equal(await button('Start thread').isDisabled(), true)
  await request.press('Meta+Enter')
  assert.deepEqual(await page.evaluate(() => window.calls), [])
  assert.equal(await computer.inputValue(), 'remote')
  assert.equal(await request.inputValue(), 'Keep this draft')
  await page.evaluate(() => {
    window.store.runtimes[1].connected = true
    window.createGate = new Promise((resolve) => {
      window.finishCreate = resolve
    })
    window.refresh()
  })
  await request.press('Enter')
  await page.waitForFunction(() => window.calls.some((item) => item.path === '/api/workspace'))
  await remount()
  await request.fill('Newer draft')
  await page.evaluate(() => window.finishCreate())
  await page.waitForFunction(() => window.calls.some((item) => item.path === '/api/tasks/message'))
  const [sent] = await calls('/api/tasks/message')
  assert.equal(sent.owner, 'remote')
  assert.equal(sent.input.text, 'Keep this draft')
  assert.equal(await request.inputValue(), 'Newer draft')
  assert.deepEqual(await page.evaluate(() => window.opened), [])

  // The saved view can miss a project the computer already has. Reading it needs no conversations.
  await mount()
  await page.evaluate(() => {
    const { workspace } = window.store
    window.store.workspace = {
      ...workspace,
      repositories: workspace.repositories.filter((repo) => repo.kind !== 'scratch'),
    }
    window.refresh()
  })
  await request.fill('Start without a cached project')
  await page.getByRole('button', { name: 'Start thread', exact: true }).click()
  await page.waitForFunction(() => window.opened.length === 1)
  const uncached = await page.evaluate(() => ({
    scopes: window.calls
      .filter((call) => call.path.startsWith('/api/snapshot'))
      .map((call) => new URL(call.path, 'http://workspace.lan').searchParams.get('scope')),
    projects: window.calls
      .filter((call) => call.path === '/api/workspace')
      .map((call) => call.input.create.repositoryId),
  }))
  assert.deepEqual(uncached, { scopes: ['threads'], projects: ['general-local'] })
  assert.deepEqual(errors, [])
  console.log(
    'Workspace Home passed direct thread submission, explicit targets, URL hints, shortcuts, checkout recovery and retry checks.',
  )
} finally {
  await browser.close()
}
