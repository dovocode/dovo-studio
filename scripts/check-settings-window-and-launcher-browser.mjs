import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')

const core = `
export * from '${root}/packages/studio-core/src/shortcuts.ts';
import { createContext, useContext } from 'react';
export { ConfirmationContext, useConfirmation } from '${root}/packages/studio-core/src/confirmation.tsx';
export { useAppPreferences, updateAppPreferences, readAppPreferences, useStudioTheme, useResolvedTheme, useDiffOptions, useAppPreferenceSaveError, retryAppPreferences, formatDateTime } from '${root}/packages/studio-core/src/preferences.ts';
export { importCodeTheme, maxCodeThemeBytes } from '${root}/packages/studio-core/src/code-themes.ts';
export { SettingsTargetProvider, useSettingsTarget, useOptionalSettingsTarget, useSettingsDraft, useConfirmSettingsNavigation } from '${root}/packages/studio-core/src/settings-target.tsx';
export * from '@dovo/protocol';
export * from '${root}/packages/studio-core/src/themes.ts';
export * from '${root}/packages/studio-core/src/skins.ts';
export * from '${root}/packages/studio-core/src/accessibility.ts';
export * from '${root}/packages/studio-core/src/fonts.ts';
export { defineStudioExtension } from '${root}/packages/studio-core/src/frontend.ts';
export const useRuntimeSources = () => window.sources;
export const useStudioHost = () => window.hostApi;
export const useWorkspace = () => window.runtime;
export const useWorkspaceSelector = (select) => select(window.runtime);
export const sameWorkspaceFields = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(b).every((k) => Object.is(a[k], b[k]));
export const useTurnAnnouncements = () => {};
export const useSkinPreviewOverride = () => null;
`

const ui = `
export * as DropdownMenu from '${root}/packages/studio-ui/src/components/ui/dropdown-menu.tsx';
export * as Popover from '${root}/packages/studio-ui/src/components/ui/popover';
export { MenuContent, MenuItem, MenuSeparator } from '${root}/packages/studio-ui/src/components/ui/menu.tsx';
export * from '${root}/packages/studio-ui/src/sidebar-header.tsx';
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
export { Disclosure } from '${root}/packages/studio-ui/src/disclosure.tsx';
export { useSidebarKeyboard } from '${root}/packages/studio-ui/src/use-sidebar-keyboard.ts';
export * from '${root}/packages/studio-ui/src/settings-layout.tsx';
`

const mocks = {
  '@dovo/studio-core': core,
  '@dovo/studio-core/state': `export { useState as useApplicationState } from 'react';`,
  './workspace/context': `export const useWorkspace = () => window.runtime;`,
  './workspace/provider': `export const useWorkspace = () => window.runtime;`,
  './workspace/runtime-sources': `export const useRuntimeSources = () => window.sources;`,
  '@dovo/studio-ui': ui,
}

const built = await build({
  stdin: {
    contents: `
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TooltipProvider, SidebarHeaderLayout, HeaderFallback } from '@dovo/studio-ui';
import { StudioConfirmationProvider } from '${root}/packages/studio-ui/src/confirmation-provider.tsx';
import { SettingsTargetProvider, useConfirmSettingsNavigation, updateAppPreferences, matchesApplicationShortcut, readAppPreferences } from '@dovo/studio-core';
import { reduceSettingsWindowNavigation } from '@dovo/protocol';
import { AppInterfaceLanguage } from '${root}/packages/studio-shell/src/interface-language.tsx';
import { SettingsNav } from '${root}/packages/studio-shell/src/settings-nav.tsx';
import { appSettingsExtension } from '${root}/packages/studio-shell/src/app-extension.ts';
import General from '${root}/packages/studio-shell/src/app-settings/general.tsx';
import Conversation from '${root}/packages/studio-shell/src/app-settings/conversation.tsx';
import SpeechPage from '${root}/packages/studio-shell/src/app-settings/speech-page.tsx';
import LauncherSettings from '${root}/packages/studio-shell/src/app-settings/launcher.tsx';
import Shortcuts from '${root}/packages/studio-shell/src/app-settings/shortcuts.tsx';
import Appearance from '${root}/packages/studio-shell/src/app-settings/appearance.tsx';

window.paletteCalls = [];
window.rawPaletteCalls = [];
window.openSettingsCalls = [];
window.paletteState = {
  apps: [
    { id: '/Applications/Cursor.app', name: 'Cursor', aliases: ['code'] },
    { id: '/Applications/Terminal.app', name: 'Terminal', aliases: ['term'] },
  ],
  history: [],
  machines: [],
  predictions: [],
  canClear: true,
  status: 'Saved locally on this computer.',
  syncId: '',
  settings: {
    shortcut: 'CommandOrControl+Shift+Space',
    historyShortcut: 'Alt+Shift+V',
    aiShortcut: '',
    selectionShortcut: '',
    dictationShortcut: '',
    dictationAutoPaste: true,
    capture: true,
    skipSensitive: true,
    selectiveSync: false,
    days: 7,
    excluded: ['1Password', 'Bitwarden'],
    hidden: [],
    commands: [],
    appKeys: [],
    instantTab: true,
    proactive: true,
    learning: true,
    context: true,
  },
};

window.sources = [
  {
    profile: { id: 'mac-1', name: 'Mac Studio', connection: { address: 'http://mac-1.local', token: 'tok' } },
    name: 'Mac Studio',
    scope: 'mac-1',
    connected: true,
    snapshot: { dictationSupported: true, workspace: { repositories: [], tasks: [], agents: [], planLimits: [] } },
  },
];
window.runtime = {
  ...window.sources[0],
  runtimes: window.sources,
  activeRuntimeId: 'mac-1',
  request: async () => ({}),
  readRuntime: async () => ({}),
  refreshRuntimes: async () => {},
  refreshRuntime: async () => {},
};

const views = appSettingsExtension.views.filter((v) => v.navigationGroup === 'settings');
const pages = {
  general: General,
  'conversation-settings': Conversation,
  'speech-settings': SpeechPage,
  'launcher-settings': LauncherSettings,
  shortcuts: Shortcuts,
  appearance: Appearance,
};

function SettingsWindowApp() {
  const [nav, setNav] = useState({ viewId: 'launcher-settings', entityId: undefined });
  const [navKey, setNavKey] = useState(0);
  const confirmLeave = useConfirmSettingsNavigation();

  window.hostApi = {
    settingsWindow: true,
    appInfo: { version: '0.1.0', channel: 'dev', viewer: { platform: 'linux', architecture: 'x64', processArchitecture: 'x64' } },
    dictation: {
      status: async () => ({ available: true, installed: true, engine: 'whisper', models: [] }),
      install: async () => {},
      start: async () => {},
      feed: async () => {},
      finish: async () => '',
      subscribe: () => () => {},
      cancel: async () => {},
    },
    taskLauncher: {
      configure: async () => ({ registered: true, error: null }),
      showPalette: async () => {},
      palette: async (req) => {
        window.rawPaletteCalls.push(req);
        throw new Error('Settings window must use paletteSettings IPC, not popup palette IPC');
      },
      paletteSettings: async (req) => {
        window.paletteCalls.push(req);
        if (req.action === 'save') {
          window.paletteState = { ...window.paletteState, settings: req.settings };
        } else if (req.action === 'clear') {
          window.paletteState = { ...window.paletteState, canClear: false };
        }
        return structuredClone(window.paletteState);
      },
    },
    navigate: async (next) => {
      if (!(await confirmLeave('settings'))) return false;
      setNav({ viewId: next.viewId, entityId: next.entityId });
      setNavKey((k) => k + 1);
      return true;
    },
  };

  window.pushSettingsNavigate = async (target, dirtyOverride = false) => {
    const allowDiscard = !dirtyOverride && (await confirmLeave('settings'));
    const result = reduceSettingsWindowNavigation(
      { viewId: nav.viewId, entityId: nav.entityId, environmentId: 'mac-1', projectId: '', dirty: dirtyOverride },
      target,
      allowDiscard,
    );
    if (!result.accepted) return false;
    setNav({ viewId: result.state.viewId, entityId: result.state.entityId });
    setNavKey((k) => k + 1);
    return true;
  };

  useEffect(() => {
    const title = views.find((v) => v.id === nav.viewId)?.title ?? 'Settings';
    document.title = 'Settings · ' + title;
  }, [nav.viewId]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (matchesApplicationShortcut(event, 'settings', readAppPreferences().shortcutOverrides)) {
        event.preventDefault();
        window.openSettingsCalls.push({ viewId: 'general' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const Page = pages[nav.viewId] ?? General;
  const brand = (
    <header className="studio-titlebar" data-platform="darwin" data-sidebar-brand="true">
      <span className="studio-titlebar-brand">Settings</span>
    </header>
  );

  return (
    <SidebarHeaderLayout brand={brand} collapsible={false}>
      <div className="studio flex h-dvh w-screen flex-col overflow-hidden bg-background text-foreground" data-platform="darwin" data-settings-window="true">
        <HeaderFallback>
          <header className="studio-titlebar" data-platform="darwin">
            <span className="studio-titlebar-brand">Settings</span>
          </header>
        </HeaderFallback>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
          <SettingsNav
            showHeading={false}
            focusSearchOnFind
            views={views}
            activeId={nav.viewId}
            initialField={nav.entityId?.startsWith('setting:') ? nav.entityId.slice(8) : undefined}
            onSelect={(viewId) => window.hostApi.navigate({ viewId })}
          />
          <main data-settings-content className="flex min-h-0 min-w-0 flex-1 flex-col">
            <Page entityId={nav.entityId} navigationKey={navKey} />
          </main>
        </div>
      </div>
    </SidebarHeaderLayout>
  );
}

updateAppPreferences({ taskLauncherShortcut: 'CommandOrControl+Shift+Space' });
createRoot(document.getElementById('app')).render(
  <AppInterfaceLanguage>
    <StudioConfirmationProvider>
      <SettingsTargetProvider>
        <TooltipProvider>
          <SettingsWindowApp />
        </TooltipProvider>
      </SettingsTargetProvider>
    </StudioConfirmationProvider>
  </AppInterfaceLanguage>,
);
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
        b.onResolve({ filter: /.*/ }, ({ path, kind, importer }) => {
          if (
            kind === 'dynamic-import' &&
            /\/studio-shell\/src\/app-extension\.ts$/.test(importer)
          ) {
            return { path, external: true }
          }
          if (mocks[path]) return { path, namespace: 'mock' }
        })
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
  const page = await browser.newPage({ viewport: { width: 1200, height: 820 } })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (error) => {
    console.error('PAGEERROR:', error.message)
    errors.push(error.message)
  })
  await page.route('http://settings-window.local/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await page.goto('http://settings-window.local/')
  const assetDir = root + '/apps/web/dist/client/assets'
  const cssFiles = (await readdir(assetDir)).filter((file) => file.endsWith('.css'))
  for (const file of cssFiles) {
    await page.addStyleTag({ content: await readFile(assetDir + '/' + file, 'utf8') })
  }
  await page.addScriptTag({ content: built.outputFiles[0].text })

  // 1. Dedicated Settings window chrome, title, macOS traffic-light clearance, and live global shortcut conflict banner in Launcher.
  await page.locator('[data-settings-window="true"]').waitFor()
  const settingsBrandBox = await page
    .locator('.studio-sidebar-brand-row .studio-titlebar-brand')
    .boundingBox()
  assert.ok(
    settingsBrandBox && settingsBrandBox.x >= 90,
    `Settings sidebar brand must clear macOS traffic lights (>= 90px), got ${JSON.stringify(settingsBrandBox)}`,
  )
  const browserWindowInset = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.className = 'studio'
    probe.dataset.platform = 'darwin'
    probe.dataset.browserWindow = 'true'
    document.body.appendChild(probe)
    const inset = getComputedStyle(probe).getPropertyValue('--studio-brand-inset').trim()
    probe.remove()
    return inset
  })
  assert.equal(
    browserWindowInset,
    '96px',
    `Detached macOS browser window must set --studio-brand-inset to 96px, got ${browserWindowInset}`,
  )
  await page.getByRole('heading', { name: 'Launcher', exact: true, level: 1 }).waitFor()
  assert.equal(await page.title(), 'Settings · Launcher')
  await page.getByRole('alert').filter({ hasText: '1 global shortcut conflict detected' }).waitFor()
  assert.equal(
    await page.evaluate(() => window.rawPaletteCalls.length),
    0,
    'Settings must never call popup-only palette IPC',
  )
  assert.equal(
    await page.evaluate(() => window.paletteCalls.some((call) => call.action === 'read')),
    true,
  )

  // 2. Ctrl+F focuses Settings search inside the dedicated Settings window; Ctrl+, matches openSettings shortcut.
  await page.keyboard.press('Control+f')
  const searchFocused = await page.evaluate(
    () => document.activeElement?.getAttribute('aria-label') === 'Search settings',
  )
  assert.equal(searchFocused, true, 'Ctrl+F should focus Search settings')
  await page.keyboard.press('Escape')
  await page.locator('h1').click()
  await page.keyboard.press('Control+,')
  assert.equal(await page.evaluate(() => window.openSettingsCalls.length), 1)

  // 3. Live deep-link navigation with dirty-draft protection + tab switching to Clipboard.
  assert.equal(
    await page.evaluate(() => window.pushSettingsNavigate({ viewId: 'shortcuts' }, true)),
    false,
    'Dirty draft must block live deep-link navigation',
  )
  assert.equal(
    await page.evaluate(() =>
      window.pushSettingsNavigate({ viewId: 'launcher-settings', entityId: 'tab:clipboard' }),
    ),
    true,
  )
  await page.getByRole('button', { name: 'Clear history', exact: true }).click()
  await page.getByText('Clipboard history cleared.', { exact: true }).waitFor()

  // 4. Launcher Commands & Snippets tab: add a snippet and verify save.
  await page.getByRole('tab', { name: /Commands & Snippets/ }).click()
  await page.getByRole('button', { name: 'Add snippet', exact: true }).click()
  await page.getByLabel('Command name').fill('Deploy note')
  await page.getByLabel('Command value').fill('Deployed to production.')
  await page.getByRole('button', { name: 'Save command', exact: true }).click()
  await page.getByText('Deploy note', { exact: true }).waitFor()

  // 5. Unified Keyboard shortcuts: conflict alert, filter search, and scope tabs.
  await page.getByRole('button', { name: 'Keyboard shortcuts', exact: true }).click()
  await page.getByRole('heading', { name: 'Keyboard shortcuts', exact: true, level: 1 }).waitFor()
  assert.equal(await page.title(), 'Settings · Keyboard shortcuts')
  await page.getByRole('alert').filter({ hasText: '1 global shortcut conflict detected' }).waitFor()
  await page.getByLabel('Filter shortcuts').fill('Open settings')
  assert.equal(await page.getByRole('textbox', { name: 'Open settings', exact: true }).count(), 1)
  assert.equal(await page.getByRole('textbox', { name: 'New thread', exact: true }).count(), 0)
  await page.getByLabel('Filter shortcuts').fill('')
  await page.getByRole('tab', { name: 'System-wide', exact: true }).click()
  await page.getByRole('combobox', { name: 'Global new thread shortcut', exact: true }).click()
  await page.getByRole('option', { name: 'Disabled', exact: true }).click()
  await page
    .getByRole('alert')
    .filter({ hasText: 'global shortcut conflict' })
    .waitFor({ state: 'detached' })

  // 6. Speech & dictation sits beside Conversation in the sidebar.
  await page.getByRole('button', { name: 'Conversation', exact: true }).click()
  await page.getByRole('heading', { name: 'Conversation', exact: true, level: 1 }).waitFor()
  await page.getByRole('button', { name: 'Speech & dictation', exact: true }).click()
  await page.getByRole('heading', { name: 'Speech & dictation', exact: true, level: 1 }).waitFor()
  assert.equal(await page.title(), 'Settings · Speech & dictation')

  // 7. Appearance 6-pill section filter bar.
  await page.getByRole('button', { name: 'Appearance', exact: true }).click()
  await page.getByRole('heading', { name: 'Appearance', exact: true, level: 1 }).waitFor()
  const colorScheme = page.getByRole('combobox', { name: 'Color scheme', exact: true })
  assert.equal(await colorScheme.isVisible(), true)
  await page.getByRole('tab', { name: 'Skins & effects', exact: true }).click()
  assert.equal(
    await colorScheme.isVisible(),
    false,
    'Filtering Appearance to Skins & effects should hide Theme & colors',
  )
  await page.getByRole('tab', { name: 'All', exact: true }).click()
  assert.equal(
    await colorScheme.isVisible(),
    true,
    'Resetting Appearance filter to All should restore Theme & colors',
  )

  assert.deepEqual(errors, [])
  console.log(
    'Dedicated Settings window, Launcher 5-tab settings, global shortcut conflict detection, Speech & dictation split, and Appearance section filters passed.',
  )
} finally {
  await browser.close()
}
