import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')

const core = `
export * from '${root}/packages/studio-core/src/shortcuts.ts';
export { useAppPreferences, updateAppPreferences, readAppPreferences, useStudioTheme, useResolvedTheme } from '${root}/packages/studio-core/src/preferences.ts';
export * from '@dovo/protocol';
export * from '${root}/packages/studio-core/src/themes.ts';
export * from '${root}/packages/studio-core/src/skins.ts';
export * from '${root}/packages/studio-core/src/accessibility.ts';
export * from '${root}/packages/studio-core/src/fonts.ts';
export const useStudioHost = () => ({ navigate: () => {}, registerCommand: () => () => {} });
export const useWorkspace = () => window.runtime;
export const useWorkspaceSelector = (select) => select(window.runtime);
export const sameWorkspaceFields = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(b).every((k) => Object.is(a[k], b[k]));
export const LauncherWorkspaceProvider = ({ children }) => children;
export const WorkspaceScope = ({ children }) => children;
`

const ui = `
export * as Popover from '${root}/packages/studio-ui/src/components/ui/popover';
export * from '${root}/packages/studio-ui/src/components/ui/dialog.tsx';
export * from '${root}/packages/studio-ui/src/components/ui/tooltip.tsx';
export { Button } from '${root}/packages/studio-ui/src/components/ui/button.tsx';
export { Badge } from '${root}/packages/studio-ui/src/components/ui/badge.tsx';
export { Kbd } from '@dovo/web-ui';
export { Checkbox } from '${root}/packages/studio-ui/src/components/ui/checkbox.tsx';
export * from '${root}/packages/studio-ui/src/components/ui/select.tsx';
export { Input } from '${root}/packages/studio-ui/src/components/ui/input.tsx';
export { Textarea } from '${root}/packages/studio-ui/src/components/ui/textarea.tsx';
export { ChoicePicker } from '${root}/packages/studio-ui/src/choice-picker.tsx';
export * from '${root}/packages/studio-ui/src/composer-surface.tsx';
export const permissionPolicyUIIssue = () => null;
export const StatusDot = () => null;
export const AgentAvatar = () => null;
export const ChangeSummary = () => null;
export const FileChangeCounts = () => null;
export const FileTypeIcon = () => null;
export const ProjectIcon = () => null;
export const PullRequestIcon = () => null;
export const pullRequestIconTone = () => 'neutral';
export const ComposerSettingsControls = () => null;
export const ModelSettings = () => null;
export const MessageResponse = ({ children }) => <div>{children}</div>;
`

const mocks = {
  '@dovo/studio-core': core,
  '@dovo/studio-core/state': `export { useState as useApplicationState } from 'react';`,
  '@dovo/studio-core/dictation-session': `export const dictationSession = { subscribe: () => () => {}, read: () => null, start: async () => {}, finish: async () => {}, cancel: async () => {}, clear: () => {} }; export const insertDictation = (a, b) => a + b; export const recordDictation = async () => {};`,
  '@dovo/studio-ui': ui,
  '@dovo/studio-ui/clipboard': `export const copyTextToClipboard = async (text) => { window.copiedText = text; }; export const readTextFromClipboard = async () => window.copiedText || '';`,
  '@dovo/studio-ui/dictation-waveform': `export const LiveDictationWaveform = () => null;`,
  '@dovo/studio-ui/runtime-icon': `export const RuntimeIcon = () => null;`,
}

const built = await build({
  stdin: {
    contents: `
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TooltipProvider } from '@dovo/studio-ui';
import { DesktopPaletteView } from '${root}/packages/studio-shell/src/desktop-palette-view.tsx';
import { TaskLauncherForm } from '${root}/packages/studio-shell/src/task-launcher.tsx';

window.resizeCalls = [];
window.blurPolicyCalls = [];
window.entryListeners = new Set();
window.dismissCount = 0;

const registry = {
  version: 1,
  activeId: 'mac-1',
  profiles: [
    { id: 'mac-1', name: 'MacBook Pro', connection: { address: 'http://mac.local', token: 'tok1' } },
    { id: 'linux-1', name: 'Linux Studio', connection: { address: 'http://linux.local', token: 'tok2' } },
  ],
};

window.runtime = {
  runtimeRegistry: registry,
  activeRuntimeId: 'mac-1',
  workspace: { repositories: [], tasks: [], agents: [] },
  snapshot: null,
  request: async () => ({}),
  readRuntime: async (profile) =>
    window.runtime.runtimes.find((r) => r.profile.id === profile?.id)?.snapshot ??
    window.runtime.runtimes[0].snapshot,
  runtimes: [
    {
      profile: registry.profiles[0],
      connected: true,
      snapshot: {
        workspace: { repositories: [{ id: 'r1', name: 'dovo-studio', path: '/repo' }], tasks: [], agents: [] },
        defaults: { harness: { provider: 'claude' } },
      },
    },
    {
      profile: registry.profiles[1],
      connected: true,
      snapshot: {
        workspace: { repositories: [{ id: 'r2', name: 'payments-api', path: '/payments' }], tasks: [], agents: [] },
        defaults: { harness: { provider: 'claude' } },
      },
    },
  ],
};

window.paletteState = {
  apps: [{ id: '/Applications/Cursor.app', name: 'Cursor', aliases: ['code'] }],
  history: [
    {
      id: 'clip-deep-json',
      text: '{\\n  "service": "billing",\\n  "env": "prod",\\n  "secretMarker": "needle_in_line_five"\\n}',
      source: 'Cursor',
      created: Date.now() - 60_000,
      shared: false,
    },
  ],
  machines: [],
  predictions: [],
  canClear: true,
  status: '',
  syncId: '',
  settings: {
    shortcut: 'Alt+Space',
    historyShortcut: 'Alt+Shift+V',
    capture: true,
    days: 7,
    excluded: [],
    hidden: [],
    commands: [],
    appKeys: [],
  },
};

window.studioEntries = [
  {
    id: 't-attn',
    title: 'Review database migration #482',
    detail: 'Linux Studio · payments-api · Waiting for you',
    category: 'Thread',
    runtimeId: 'linux-1',
    taskId: 't-attn',
    reason: 'Waiting for you',
    status: 'Needs input',
    tone: 'attention',
    computerName: 'Linux Studio',
    priority: 3,
  },
  {
    id: 't-fail',
    title: 'Fix checkout tests #482',
    detail: 'MacBook Pro · dovo-studio · Failed',
    category: 'Thread',
    runtimeId: 'mac-1',
    taskId: 't-fail',
    reason: 'PR #482 · Checks failed',
    status: 'Failed',
    tone: 'danger',
    computerName: 'MacBook Pro',
    priority: 2,
  },
];

const bridge = {
  palette: async (req) => {
    if (req.action === 'paste') {
      return {
        ...structuredClone(window.paletteState),
        pasteResult: { status: 'copied-only', reason: 'target-verification-failed' },
      };
    }
    return structuredClone(window.paletteState);
  },
  showPalette: async () => {},
  paletteTarget: async () => 'search',
  syncTargets: async () => {},
  configure: async () => ({ registered: true, error: null }),
  sync: async () => {},
  current: async () => registry,
  open: async () => {},
  dismiss: async () => { window.dismissCount++; },
  subscribe: () => () => {},
  studio: {
    layouts: async () => ({ layouts: [], temporary: false }),
    files: async () => [],
    file: async () => '',
    system: async () => {},
    clips: async () => ({ clips: [], temporary: false }),
    thread: async () => {},
    onQuery: () => () => {},
    onRun: () => () => {},
    publish: async () => {},
    browse: async ({ key, mode }) => {
      window.lastBrowseKey = key;
      const entries = mode === 'hide' ? [] : window.studioEntries;
      queueMicrotask(() => {
        for (const fn of window.entryListeners) fn({ key, entries });
      });
    },
    onEntries: (fn) => {
      window.entryListeners.add(fn);
      return () => window.entryListeners.delete(fn);
    },
    run: async () => {},
    context: async () => ({ app: 'Visual Studio Code' }),
    currency: async () => ({ rate: 1, date: '2026-12-16', source: 'ECB', stale: false }),
    selection: async () => '',
    replace: async () => {},
    window: async () => {},
    capture: async () => '',
    setWindowPreset: async (preset) => { window.resizeCalls.push(preset); },
    setBlurPolicy: async (policy) => { window.blurPolicyCalls.push(policy); },
  },
};

window.pushEntries = (entries) => {
  window.studioEntries = entries;
  for (const fn of window.entryListeners) fn({ key: window.lastBrowseKey, entries });
};

function App() {
  const [mode, setMode] = useState('palette');
  const [prefill, setPrefill] = useState(undefined);
  window.triggerPrefill = (next) => {
    setMode('task');
    setPrefill({ ...next });
  };
  return (
    <TooltipProvider>
      <div className="h-screen w-screen bg-background text-foreground">
        <TaskLauncherForm
          bridge={bridge}
          active={mode === 'task'}
          prefill={prefill}
          back={() => setMode('palette')}
        />
        <div className={mode === 'palette' ? 'flex h-full flex-col' : 'hidden'}>
          <DesktopPaletteView
            isActive={mode === 'palette'}
            bridge={bridge}
            target="search"
            initialQuestion=""
            registry={registry}
            recent={[]}
            remember={() => {}}
            clear={() => {}}
            prompt={(prompt, runtimeId, delegate) => {
              setMode('task');
              setPrefill({ prompt, runtimeId, delegate });
            }}
          />
        </div>
      </div>
    </TooltipProvider>
  );
}

createRoot(document.getElementById('app')).render(<App />);
`,
    loader: 'tsx',
    resolveDir: root,
  },
  bundle: true,
  write: false,
  jsx: 'automatic',
  format: 'iife',
  platform: 'browser',
  alias: {
    react: root + '/packages/studio-ui/node_modules/react',
    '@dovo/protocol': root + '/packages/protocol/src/index.ts',
  },
  nodePaths: [root + '/packages/studio-ui/node_modules', root + '/node_modules'],
  plugins: [
    {
      name: 'mocks',
      setup(b) {
        b.onResolve({ filter: /.*/ }, ({ path }) =>
          mocks[path] ? { path, namespace: 'mock' } : undefined,
        )
        b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: root + '/packages/studio-ui',
        }))
      },
    },
  ],
})

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 680 } })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error('[pageerror]', error.message)
  })
  await page.route('http://launcher-upgrades.local/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await page.goto('http://launcher-upgrades.local/')
  const assetDir = root + '/apps/web/dist/client/assets'
  const cssFiles = (await readdir(assetDir)).filter((file) => file.endsWith('.css'))
  for (const file of cssFiles) {
    await page.addStyleTag({ content: await readFile(assetDir + '/' + file, 'utf8') })
  }
  await page.addScriptTag({ content: built.outputFiles[0].text })

  const searchInput = page.getByRole('combobox', { name: 'Search palette', exact: true })
  await searchInput.waitFor()

  // 1. Attention-first empty root hides static DevTools until searched and surfaces Needs attention.
  await page.getByText('Review database migration #482').waitFor()
  assert.equal(await page.getByText('JWT Decoder', { exact: true }).count(), 0)
  assert.equal(
    await page.evaluate(() => window.resizeCalls.includes('search')),
    true,
    'Root search should request compact search preset',
  )

  // 2. Typing "jwt" finds JWT Decoder immediately.
  await searchInput.fill('jwt')
  await page.getByText('JWT Decoder', { exact: true }).waitFor()

  // 3. Scope-respecting utilities: Threads scope must NOT inject calculator results for "25 * 4".
  const chooseScope = async (name) => {
    await page.getByRole('button', { name: 'Filter category', exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await chooseScope('Threads')
  await searchInput.fill('25 * 4')
  assert.equal(await page.getByText('100', { exact: true }).count(), 0)

  // 4. Empty-filter keyboard trap fixed: Ctrl+P still cycles scope when 0 matches exist.
  await searchInput.focus()
  await page.keyboard.press('Control+p')
  assert.notEqual(
    await page
      .getByRole('button', { name: 'Filter category', exact: true })
      .getAttribute('data-value'),
    'Threads',
  )
  await chooseScope('All')

  // 5. Composable query chips (@linux needs:me) filter threads and render removable chips.
  await searchInput.fill('@linux needs:me')
  await page.getByRole('button', { name: 'Remove filter Computer: linux', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Remove filter Needs input', exact: true }).waitFor()
  await page.getByText('Review database migration #482').waitFor()
  assert.equal(await page.getByText('Fix checkout tests #482').count(), 0)

  // 6. Frozen Action Panel: open Ctrl+K on a live thread, then remove the thread mid-flight.
  await searchInput.focus()
  await page.keyboard.press('Control+k')
  const actionSearch = page.getByRole('combobox', { name: 'Search for actions', exact: true })
  await actionSearch.waitFor()
  assert.ok(await actionSearch.getAttribute('aria-activedescendant'))
  await page.evaluate(() => window.pushEntries([]))
  await page.getByText('This item is no longer available.', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await actionSearch.waitFor({ state: 'hidden' })

  // 7. Navigation stack round-trip: Search "@linux needs:me" -> Clipboard -> full-text deep JSON search -> verified-paste copy-only feedback -> Esc restores Search query!
  await searchInput.fill('clip: needle_in_line_five')
  await page.getByText('Search clipboard history for "needle_in_line_five"').click()
  await page.getByText('Cursor').first().waitFor()
  assert.equal(
    await page.evaluate(() => window.resizeCalls.includes('split')),
    true,
    'Clipboard split view should request split preset',
  )
  // Trigger paste -> mock returns copied-only verification failure -> actionable alert shown.
  await searchInput.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('alert').filter({ hasText: 'could not be verified' }).waitFor()
  // Escape pops back to Search with the previous query preserved!
  await page.keyboard.press('Escape')
  assert.equal(await searchInput.inputValue(), 'clip: needle_in_line_five')

  // 8. Quick Task conflicting draft prefill guard (Mac draft vs incoming Linux delegation).
  await page.evaluate(() =>
    window.triggerPrefill({ prompt: 'Unfinished Mac task', runtimeId: 'mac-1', delegate: false }),
  )
  await page.getByRole('dialog', { name: 'Start a thread', exact: true }).waitFor()
  const promptBox = page.getByRole('textbox', { name: 'Thread prompt', exact: true })
  await promptBox.waitFor()
  assert.equal(await promptBox.inputValue(), 'Unfinished Mac task')
  const launcherOptions = page.getByRole('button', { name: 'Options', exact: true })
  const delegate = page.getByRole('checkbox', { name: 'Delegate in a new Git worktree' })
  const openWindow = page.getByRole('checkbox', { name: 'Open thread window' })
  assert.equal(await delegate.count(), 0)
  await launcherOptions.click()
  await delegate.check()
  await openWindow.check()
  await page.keyboard.press('Escape')
  await delegate.waitFor({ state: 'hidden' })
  await launcherOptions.click()
  assert.ok(await delegate.isChecked())
  assert.ok(await openWindow.isChecked())
  await delegate.uncheck()
  await openWindow.uncheck()
  await launcherOptions.click()
  assert.equal(await promptBox.inputValue(), 'Unfinished Mac task')
  await page.evaluate(() =>
    window.triggerPrefill({
      prompt: 'Investigate Linux worker',
      runtimeId: 'linux-1',
      delegate: true,
    }),
  )
  await page.getByText('You have an unfinished draft on MacBook Pro.').waitFor()
  await page
    .getByRole('button', { name: 'Start separate draft on Linux Studio', exact: true })
    .click()
  await page.getByText('You have an unfinished draft on MacBook Pro.').waitFor({ state: 'hidden' })
  await launcherOptions.click()
  assert.ok(await delegate.isChecked())
  assert.equal(await openWindow.isChecked(), false)

  assert.deepEqual(errors, [])
  console.log(
    'Launcher upgrades: Attention-first root, scope-respecting utilities, empty-filter Ctrl+P, composable chips, frozen Action Panel, full-text clipboard search, verified paste feedback, navigation stack round-trip, and Quick Task draft conflict guard passed.',
  )
} finally {
  await browser.close()
}
