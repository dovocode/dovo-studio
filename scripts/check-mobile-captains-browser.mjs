import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const mobile = root + 'apps/mobile/'

const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: mobile,
      loader: 'tsx',
      contents: `
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CaptainCrewPanel } from './src/tasks/captains/captain-crew-panel';
import { MobileBotHome } from './src/bots/bot-home';

window.calls = [];
const now = '2026-10-01T10:00:00.000Z';
const captainTask = {
  id: 'cap-mobile-1',
  title: 'Mobile Captain',
  repositoryId: 'repo-1',
  agentId: '',
  execution: 'main',
  status: 'review',
  createdAt: now,
  messages: [],
  files: [],
  draft: '',
  example: false,
  captain: {
    enabled: true,
    revision: 'rev-1',
    rules: 'Keep diffs small on mobile.',
    wake: 'manual',
    attached: [
      { runtimeId: 'rt-local', threadId: 'watched-local', addedAt: now },
      { runtimeId: 'rt-remote', threadId: 'watched-remote', addedAt: now },
    ],
    updatedAt: now,
  },
  threadWatches: [
    {
      runtimeId: 'rt-remote',
      threadId: 'watched-remote',
      computerName: 'Build Linux',
      status: 'watching',
      relation: 'linked',
      delegated: false,
      observationOnly: true,
      offline: true,
      offlineReason: 'unauthorized',
    },
  ],
};
const crewChild = {
  id: 'crew-m1',
  title: 'Mobile Crew Worker',
  repositoryId: 'repo-1',
  agentId: '',
  execution: 'worktree',
  status: 'running',
  activeRunId: 'run-m1',
  createdAt: now,
  messages: [],
  files: [],
  draft: '',
  example: false,
  delegation: {
    parentTaskId: 'cap-mobile-1',
    parentRunId: 'run-cap',
    key: 'worker',
    name: 'Mobile Crew Worker',
    createdAt: now,
  },
};
const watchedLocal = {
  id: 'watched-local',
  title: 'iOS Signing Fix',
  repositoryId: 'repo-1',
  agentId: '',
  execution: 'main',
  status: 'review',
  createdAt: now,
  messages: [],
  files: [],
  draft: '',
  example: false,
};
const legacyBot = {
  id: 'bot-mobile-legacy',
  title: 'Mobile Ops Bot',
  repositoryId: 'dovo:scratch',
  agentId: '',
  execution: 'main',
  status: 'review',
  createdAt: now,
  messages: [],
  files: [],
  draft: '',
  example: false,
  bot: {
    revision: 'b1',
    responsibilities: 'Watch iOS builds',
    followedThreadIds: ['watched-local'],
  },
};

const snapshot = {
  revision: 3,
  runtimeId: 'rt-local',
  runtimeHost: 'Mac Studio',
  owner: true,
  captainsSupported: true,
  captainAttachSupported: true,
  botItemsSupported: true,
  briefsSupported: false,
  workspace: {
    version: 1,
    runtimeAddress: 'http://127.0.0.1:4100',
    agents: [],
    repositories: [{ id: 'repo-1', name: 'dovo-studio', path: '/tmp/dovo', branch: 'main' }],
    automations: [],
    tasks: [captainTask, crewChild, watchedLocal, legacyBot],
  },
  approvals: [
    {
      id: 'appr-mobile-1',
      taskId: 'crew-m1',
      runId: 'run-m1',
      title: 'Run Expo prebuild',
      detail: 'Generate native iOS config',
      command: 'npx expo prebuild',
      scopes: { once: true, session: true, always: false },
      createdAt: now,
    },
  ],
  questions: [],
  secureInputs: [],
  botItems: [],
  botSuggestions: [],
  terminals: [],
  runs: [],
  devices: [],
  pendingDevices: [],
};

const profile = {
  id: 'profile-local',
  name: 'Mac Studio',
  connection: { address: 'http://127.0.0.1:4100', token: 'local-tok', runtimeId: 'rt-local' },
};

const call = (path, input) => {
  window.calls.push({ path, input });
  if (path === '/api/tasks/captain/peers') {
    return Promise.resolve({ ok: true, peers: [] });
  }
  if (path === '/api/tasks/captain/migrate-bot') {
    return Promise.resolve({
      ok: true,
      taskId: 'migrated-mobile-cap',
      revision: 'm1',
      captain: captainTask.captain,
      attachedCount: 1,
      skippedRefs: [],
    });
  }
  if (path === '/api/tasks/captain/wake') {
    return Promise.resolve({ ok: true, taskId: 'cap-mobile-1', queued: true });
  }
  if (path === '/api/tasks/captain' || path === '/api/tasks/captain/crew') {
    return Promise.resolve({ ok: true, taskId: 'cap-mobile-1', revision: 'rev-2', captain: captainTask.captain });
  }
  return Promise.resolve({ ok: true });
};

window.runtime = {
  activeId: 'profile-local',
  profile,
  connected: true,
  snapshot,
  overviews: [{ profile, connected: true, snapshot }],
  call,
  readRuntime: (_owner, path, input) => call(path, input),
  refreshRuntime: async () => {},
};
window.openedTasks = [];

function App() {
  const [view, setView] = useState('captain');
  window.setView = (next) => flushSync(() => setView(next));
  if (view === 'bot-home') {
    return (
      <div data-testid="mobile-bot-home" style={{ width: 390, maxWidth: '100%' }}>
        <MobileBotHome task={legacyBot} onOpenTask={(id) => window.openedTasks.push(id)} />
      </div>
    );
  }
  return (
    <div data-testid="mobile-captain-panel" style={{ width: 390, maxWidth: '100%', padding: 12, boxSizing: 'border-box' }}>
      <CaptainCrewPanel task={captainTask} />
    </div>
  );
}

createRoot(document.getElementById('app')).render(<App />);
`,
    },
    bundle: true,
    format: 'iife',
    write: false,
    jsx: 'automatic',
    platform: 'browser',
    conditions: ['development'],
    alias: { react: mobile + 'node_modules/react', 'react-dom': mobile + 'node_modules/react-dom' },
  },
  [
    {
      path: 'react-native',
      contents: `
export const Platform = { OS: 'ios' };
export const StyleSheet = { hairlineWidth: 1, create: (s) => s, flatten: (s) => Object.assign({}, ...(Array.isArray(s) ? s.flat(Infinity) : [s])) };
export const Alert = { alert: (t, m) => window.calls.push({ alert: { t, m } }) };
const flat = (s) => Object.assign({}, ...(Array.isArray(s) ? s.flat(Infinity) : [s]));
export const View = ({ children, style, testID, accessibilityLabel }) => (
  <div data-testid={testID} aria-label={accessibilityLabel} style={{ display: 'flex', flexDirection: 'column', boxSizing: 'border-box', maxWidth: '100%', ...flat(style) }}>{children}</div>
);
export const ScrollView = View;
export const TextInput = ({ value, onChangeText, placeholder, style, accessibilityLabel }) => (
  <input aria-label={accessibilityLabel} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChangeText?.(e.target.value)} style={flat(style)} />
);
export const Pressable = ({ children, onPress, disabled, accessibilityLabel, style }) => (
  <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress} style={{ display: 'flex', alignItems: 'center', font: 'inherit', ...flat(typeof style === 'function' ? style({ pressed: false }) : style) }}>{children}</button>
);
export const Switch = ({ value, onValueChange, disabled, accessibilityLabel }) => (
  <input type="checkbox" aria-label={accessibilityLabel} checked={Boolean(value)} disabled={disabled} onChange={(e) => onValueChange?.(e.target.checked)} />
);
`,
    },
    {
      path: 'expo-router',
      contents: `export const router = { push: (...args) => window.calls.push({ route: args }) };`,
    },
    {
      path: '@dovo/studio-core/interface-language',
      contents: `
export const useInterfaceText = () => (text, values) =>
  values ? text.replace(/\\{(\\w+)\\}/g, (_, k) => String(values[k] ?? '')) : text;
export const InterfaceText = ({ children }) => children;
`,
    },
    {
      path: '@dovo/studio-core/needs-you',
      contents: `export const questionAnswerPayload = (question, answers) => ({ id: question.id, answers });`,
    },
    {
      path: '../../runtime/connection/provider',
      importer: mobile + 'src/tasks/captains/',
      contents: `export const useRuntime = () => window.runtime;`,
    },
    {
      path: '../runtime/connection/provider',
      importer: mobile + 'src/bots/',
      contents: `export const useRuntime = () => window.runtime;`,
    },
    {
      path: '../runtime/connection/runtime-support',
      importer: mobile + 'src/bots/',
      contents: `export const unsupportedFeatureText = (_r, text) => text;`,
    },
    {
      path: '../runtime/state/detail-draft-storage',
      importer: mobile + 'src/bots/',
      contents: `export const detailDraftStorage = { getItem: async () => null, setItem: async () => {}, removeItem: async () => {}, getAllKeys: async () => [] };`,
    },
    {
      path: '../runtime/state/detail-drafts',
      importer: mobile + 'src/bots/',
      contents: `
export const computerDraftKey = (...xs) => xs.join(':');
export const createDetailDrafts = () => ({});
export const useDetailDraft = (_s, _k, init) => ({ draft: init(), set: () => {}, clear: () => {} });
`,
    },
    {
      path: '../../ui/theme',
      importer: mobile + 'src/tasks/captains/',
      contents: `export const useTheme = () => ({ styles: { card: { border: '1px solid #393940', borderRadius: 10 }, text: { color: '#fafafa' }, muted: { color: '#a2a2ad' }, error: { color: '#ff7272' }, sectionTitle: { fontWeight: '600' } }, colors: { border: '#393940', surface: '#242428', accent: '#94aaff', warning: '#fbbf24', muted: '#a2a2ad', text: '#fafafa', selection: '#2e2e36' }, highContrast: false });`,
    },
    {
      path: '../ui/theme',
      importer: mobile + 'src/bots/',
      contents: `export const useTheme = () => ({ styles: { card: { border: '1px solid #393940', borderRadius: 10 }, text: { color: '#fafafa' }, muted: { color: '#a2a2ad' }, error: { color: '#ff7272' }, sectionTitle: { fontWeight: '600' } }, colors: { border: '#393940', surface: '#242428', accent: '#94aaff', warning: '#fbbf24', muted: '#a2a2ad', text: '#fafafa', selection: '#2e2e36' }, highContrast: false });`,
    },
    {
      path: '../../ui/content/text',
      importer: mobile + 'src/tasks/captains/',
      contents: `export const Text = ({ children, style }) => <span style={Object.assign({}, ...(Array.isArray(style) ? style : [style]))}>{children}</span>;`,
    },
    {
      path: '../ui/content/text',
      importer: mobile + 'src/bots/',
      contents: `export const Text = ({ children, style }) => <span style={Object.assign({}, ...(Array.isArray(style) ? style : [style]))}>{children}</span>;`,
    },
    {
      path: '../../ui/controls/action',
      importer: mobile + 'src/tasks/captains/',
      contents: `export const Action = ({ label, onPress, disabled }) => <button disabled={disabled} onClick={onPress}>{label}</button>;`,
    },
    {
      path: '../ui/controls/action',
      importer: mobile + 'src/bots/',
      contents: `export const Action = ({ label, onPress, disabled }) => <button disabled={disabled} onClick={onPress}>{label}</button>;`,
    },
    {
      path: '../../ui/controls/choice',
      importer: mobile + 'src/tasks/captains/',
      contents: `export const Choice = ({ label, value, items, onChange }) => <label>{label}<select value={value} onChange={(e) => onChange(e.target.value)}>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select></label>;`,
    },
    {
      path: '../ui/controls/choice',
      importer: mobile + 'src/bots/',
      contents: `export const SegmentedChoice = () => null;`,
    },
    {
      path: '../../ui/controls/field',
      importer: mobile + 'src/tasks/captains/',
      contents: `export const Field = ({ label, value, onChangeText, placeholder }) => <label>{label}<input aria-label={label} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChangeText?.(e.target.value)} /></label>;`,
    },
    {
      path: '../ui/controls/field',
      importer: mobile + 'src/bots/',
      contents: `export const Field = ({ label, value, onChangeText, placeholder }) => <label>{label}<input aria-label={label} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChangeText?.(e.target.value)} /></label>;`,
    },
    {
      path: '../../ui/controls/icon',
      importer: mobile + 'src/tasks/captains/',
      contents: `export const Icon = () => <span aria-hidden="true" />;`,
    },
    {
      path: '../ui/controls/icon',
      importer: mobile + 'src/bots/',
      contents: `export const Icon = () => <span aria-hidden="true" />;`,
    },
    {
      path: '../../ui/controls/switch',
      importer: mobile + 'src/tasks/captains/',
      contents: `export const Switch = ({ value, onValueChange, disabled, accessibilityLabel }) => <input type="checkbox" aria-label={accessibilityLabel} checked={Boolean(value)} disabled={disabled} onChange={(e) => onValueChange?.(e.target.checked)} />;`,
    },
    {
      path: '../../ui/layout/sheet',
      importer: mobile + 'src/tasks/captains/',
      contents: `export const Sheet = ({ children, title, onClose }) => <section role="dialog" aria-label={title}><h3>{title}</h3>{children}<button onClick={onClose}>Close</button></section>;`,
    },
    {
      path: '../ui/layout/scroll',
      importer: mobile + 'src/bots/',
      contents: `export const AppScrollView = ({ children, style }) => <div style={style}>{children}</div>;`,
    },
    {
      path: '../tasks/list/list-section',
      importer: mobile + 'src/bots/',
      contents: `export const ListSectionHeader = ({ title }) => <h4>{title}</h4>; export const NeedsInputMarker = () => <span>!</span>;`,
    },
    {
      path: '../detail/task-secure-inputs',
      importer: mobile + 'src/tasks/captains/',
      contents: `export const SecureInputCard = ({ input }) => <div>{input.title}</div>;`,
    },
    {
      path: './bot-asks-ledger',
      importer: mobile + 'src/bots/',
      contents: `export const MobileBotAsksLedger = () => null;`,
    },
    {
      path: './bot-item-decision',
      importer: mobile + 'src/bots/',
      contents: `export const MobileBotItemDecision = () => null;`,
    },
    {
      path: './bot-rooms-and-trust',
      importer: mobile + 'src/bots/',
      contents: `export const MobileBotRoomsPanel = () => null;`,
    },
    {
      path: './bot-trust-policy',
      importer: mobile + 'src/bots/',
      contents: `export const BotTrustPolicy = () => null;`,
    },
    {
      path: '../workspace/usage-roster-and-handoff',
      importer: mobile + 'src/bots/',
      contents: `export const MobileUsageRoster = () => null;`,
    },
  ],
)

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors = []
  page.on('pageerror', (error) => {
    console.error('PAGEERROR:', error.stack ?? error.message)
    errors.push(error.message)
  })
  await page.setContent(
    '<style>body{margin:0;background:#141418;color:#f5f5f7;font-family:system-ui;overflow-x:hidden}button,input{font:inherit;color:inherit;background:#22222a;border:1px solid #3c3c46;padding:6px 10px;border-radius:8px}</style><main id="app"></main>',
  )
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(
    () => (document.getElementById('app')?.childElementCount ?? 0) > 0,
    undefined,
    { timeout: 5_000 },
  )
  assert.deepEqual(errors, [], `Page errors on mount: ${errors.join('; ')}`)

  const panelText = await page.getByTestId('mobile-captain-panel').textContent()
  assert.match(panelText ?? '', /Mobile Crew Worker/, 'Expected mobile Crew member')
  assert.match(panelText ?? '', /iOS Signing Fix/, 'Expected mobile Watched thread')
  assert.match(panelText ?? '', /rejected/i, 'Expected unauthorized offline diagnostic text')

  // Inline approval dispatches directly to owning computer
  await page.getByRole('button', { name: 'Approve once' }).click()
  const approvalCall = await page.evaluate(() =>
    window.calls.find((c) => c.path === '/api/approvals'),
  )
  assert.ok(approvalCall, 'Expected mobile inline approval to call /api/approvals')
  assert.equal(approvalCall.input.id, 'appr-mobile-1')
  assert.equal(approvalCall.input.allow, true)

  // Review button calls /api/tasks/captain/wake
  await page.getByRole('button', { name: 'Review' }).first().click()
  const wakeCall = await page.evaluate(() =>
    window.calls.find((c) => c.path === '/api/tasks/captain/wake'),
  )
  assert.ok(wakeCall, 'Expected mobile Review button to call /api/tasks/captain/wake')

  // Verify zero horizontal overflow at 390px mobile width
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  assert.ok(overflow <= 1, `Expected zero horizontal overflow at 390px, got ${overflow}px`)

  // Verify MobileBotHome legacy Orchestrator escape hatch triggers /api/tasks/captain/migrate-bot
  await page.evaluate(() => window.setView('bot-home'))
  await page.getByRole('button', { name: 'Start a Captain with these threads' }).click()
  const migrateCall = await page.evaluate(() =>
    window.calls.find((c) => c.path === '/api/tasks/captain/migrate-bot'),
  )
  assert.ok(
    migrateCall,
    'Expected MobileBotHome migration action to call /api/tasks/captain/migrate-bot',
  )
  assert.equal(migrateCall.input.botTaskId, 'bot-mobile-legacy')

  assert.deepEqual(errors, [], `Unexpected mobile page errors: ${errors.join('; ')}`)
  console.log('check-mobile-captains-browser: PASS (Mobile 390x844)')
} finally {
  await browser.close()
}
