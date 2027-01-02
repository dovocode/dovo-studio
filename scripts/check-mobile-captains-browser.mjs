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
import { isDirectorBlockingQuestion } from './src/tasks/directors/director-api';
import { DirectorRequests } from './src/tasks/directors/director-requests';
import { DirectorStatusLine } from './src/tasks/directors/director-status-line';
import { DirectorWorkerBar } from './src/tasks/directors/director-worker-bar';
import { MobileBotHome } from './src/bots/bot-home';

window.calls = [];
const now = '2026-10-01T10:00:00.000Z';
const directorTask = {
  id: 'cap-mobile-1',
  title: 'Mobile Director',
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
const claimedWorker = {
  id: 'worker-claimed-1',
  title: 'Claimed Mobile Worker',
  repositoryId: 'repo-1',
  agentId: '',
  execution: 'worktree',
  status: 'running',
  activeRunId: 'run-w1',
  createdAt: now,
  messages: [],
  files: [],
  draft: '',
  example: false,
  directorClaim: {
    claimId: 'claim-mobile-1',
    generation: 1,
    directorRuntimeId: 'rt-local',
    directorTaskId: 'cap-mobile-1',
    directorTitle: 'Mobile Director',
    claimedAt: now,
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

const crewBlockingQuestion = {
  id: 'q-crew-1',
  taskId: 'crew-m1',
  runId: 'run-m1',
  prompt: {
    title: 'Pick target API',
    blocking: true,
    questions: [
      {
        id: 'api',
        header: 'API',
        question: 'Which endpoint should the crew target?',
        options: [
          { label: 'v2', description: 'Use v2 endpoint' },
          { label: 'v1', description: 'Keep v1 endpoint' },
        ],
      },
    ],
  },
  createdAt: now,
};

const snapshot = {
  revision: 3,
  runtimeId: 'rt-local',
  runtimeHost: 'Mac Studio',
  owner: true,
  captainsSupported: true,
  captainAttachSupported: true,
  directorV2Supported: true,
  directorTakeoverSupported: true,
  botItemsSupported: true,
  briefsSupported: false,
  workspace: {
    version: 1,
    runtimeAddress: 'http://127.0.0.1:4100',
    agents: [],
    repositories: [{ id: 'repo-1', name: 'dovo-studio', path: '/tmp/dovo', branch: 'main' }],
    automations: [],
    tasks: [directorTask, crewChild, claimedWorker, watchedLocal, legacyBot],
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
  questions: [crewBlockingQuestion],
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
      captain: directorTask.captain,
      attachedCount: 1,
      skippedRefs: [],
    });
  }
  if (path === '/api/tasks/captain/wake') {
    return Promise.resolve({ ok: true, taskId: 'cap-mobile-1', queued: true });
  }
  if (path === '/api/tasks/director/release') {
    return Promise.resolve({ ok: true, released: true });
  }
  if (path === '/api/tasks/captain' || path === '/api/tasks/captain/crew') {
    return Promise.resolve({ ok: true, taskId: 'cap-mobile-1', revision: 'rev-2', captain: directorTask.captain });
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

function DirectorChatView() {
  const [showActivity, setShowActivity] = useState(false);
  const [draft, setDraft] = useState('');
  const blockingForComposer = snapshot.questions.some((question) =>
    isDirectorBlockingQuestion(snapshot, directorTask, question),
  );
  return (
    <div
      data-testid="mobile-director-chat"
      style={{ width: 390, maxWidth: '100%', padding: 12, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <DirectorStatusLine
        task={directorTask}
        showActivity={showActivity}
        onToggleActivity={() => setShowActivity((value) => !value)}
      />
      {showActivity && (
        <div data-testid="director-activity-feed">Director activity trace visible</div>
      )}
      <DirectorRequests task={directorTask} />
      <div data-testid="director-composer-box">
        {blockingForComposer ? (
          <div>Composer replaced by blocking question</div>
        ) : (
          <textarea
            aria-label="Director composer input"
            placeholder="Message Director"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            style={{ width: '100%', boxSizing: 'border-box', minHeight: 44 }}
          />
        )}
      </div>
    </div>
  );
}

function App() {
  const [view, setView] = useState('director');
  window.setView = (next) => flushSync(() => setView(next));
  if (view === 'director-chat') {
    return <DirectorChatView />;
  }
  if (view === 'worker-bar') {
    return (
      <div data-testid="mobile-worker-view" style={{ width: 390, maxWidth: '100%', boxSizing: 'border-box' }}>
        <DirectorWorkerBar task={claimedWorker} />
      </div>
    );
  }
  if (view === 'bot-home') {
    return (
      <div data-testid="mobile-bot-home" style={{ width: 390, maxWidth: '100%', boxSizing: 'border-box' }}>
        <MobileBotHome task={legacyBot} onOpenTask={(id) => window.openedTasks.push(id)} />
      </div>
    );
  }
  return (
    <div data-testid="mobile-director-panel" style={{ width: 390, maxWidth: '100%', padding: 12, boxSizing: 'border-box' }}>
      <CaptainCrewPanel task={directorTask} />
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
export const Keyboard = { addListener: () => ({ remove() {} }) };
export const useWindowDimensions = () => ({ width: innerWidth || 390, height: innerHeight || 844, fontScale: 1, scale: 1 });
export const ActivityIndicator = () => <span aria-hidden="true" />;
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
      path: '../../runtime/connection/provider',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const useRuntime = () => window.runtime;`,
    },
    {
      path: '../../runtime/state/app-active',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const useForegroundInterval = () => {};`,
    },
    {
      path: '../../shell/task-route',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const taskHref = (runtimeId, taskId) => '/task/' + runtimeId + '/' + taskId;`,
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
      importer: mobile + 'src/tasks/directors/',
      contents: `export const useTheme = () => ({ styles: { card: { border: '1px solid #393940', borderRadius: 10 }, text: { color: '#fafafa' }, muted: { color: '#a2a2ad' }, error: { color: '#ff7272' }, sectionTitle: { fontWeight: '600' } }, colors: { border: '#393940', surface: '#242428', elevated: '#2b2b32', accent: '#94aaff', warning: '#fbbf24', error: '#ff7272', success: '#6cbd82', muted: '#a2a2ad', text: '#fafafa', selection: '#2e2e36' }, highContrast: false });`,
    },
    {
      path: '../ui/theme',
      importer: mobile + 'src/bots/',
      contents: `export const useTheme = () => ({ styles: { card: { border: '1px solid #393940', borderRadius: 10 }, text: { color: '#fafafa' }, muted: { color: '#a2a2ad' }, error: { color: '#ff7272' }, sectionTitle: { fontWeight: '600' } }, colors: { border: '#393940', surface: '#242428', elevated: '#2b2b32', accent: '#94aaff', warning: '#fbbf24', error: '#ff7272', success: '#6cbd82', muted: '#a2a2ad', text: '#fafafa', selection: '#2e2e36' }, highContrast: false });`,
    },
    {
      path: '../../ui/content/text',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const Text = ({ children, style }) => <span style={Object.assign({}, ...(Array.isArray(style) ? style : [style]))}>{children}</span>;`,
    },
    {
      path: '../ui/content/text',
      importer: mobile + 'src/bots/',
      contents: `export const Text = ({ children, style }) => <span style={Object.assign({}, ...(Array.isArray(style) ? style : [style]))}>{children}</span>;`,
    },
    {
      path: '../../ui/controls/action',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const Action = ({ label, onPress, disabled }) => <button disabled={disabled} onClick={onPress}>{label}</button>;`,
    },
    {
      path: '../ui/controls/action',
      importer: mobile + 'src/bots/',
      contents: `export const Action = ({ label, onPress, disabled }) => <button disabled={disabled} onClick={onPress}>{label}</button>;`,
    },
    {
      path: '../../ui/controls/choice',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const Choice = ({ label, value, items, onChange }) => <label>{label}<select value={value} onChange={(e) => onChange(e.target.value)}>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select></label>;`,
    },
    {
      path: '../ui/controls/choice',
      importer: mobile + 'src/bots/',
      contents: `export const SegmentedChoice = () => null;`,
    },
    {
      path: '../../ui/controls/field',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const Field = ({ label, value, onChangeText, placeholder }) => <label>{label}<input aria-label={label} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChangeText?.(e.target.value)} /></label>;`,
    },
    {
      path: '../ui/controls/field',
      importer: mobile + 'src/bots/',
      contents: `export const Field = ({ label, value, onChangeText, placeholder }) => <label>{label}<input aria-label={label} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChangeText?.(e.target.value)} /></label>;`,
    },
    {
      path: '../../ui/controls/icon',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const Icon = () => <span aria-hidden="true" />;`,
    },
    {
      path: '../ui/controls/icon',
      importer: mobile + 'src/bots/',
      contents: `export const Icon = () => <span aria-hidden="true" />;`,
    },
    {
      path: '../../ui/controls/switch',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const Switch = ({ value, onValueChange, disabled, accessibilityLabel }) => <input type="checkbox" aria-label={accessibilityLabel} checked={Boolean(value)} disabled={disabled} onChange={(e) => onValueChange?.(e.target.checked)} />;`,
    },
    {
      path: '../../ui/layout/sheet',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const Sheet = ({ children, title, onClose }) => <section role="dialog" aria-label={title}><h3>{title}</h3>{children}<button onClick={onClose}>Close</button></section>;`,
    },
    {
      path: '../../ui/layout/scroll',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const AppScrollView = ({ children, style, contentContainerStyle }) => <div style={{ display: 'flex', flexDirection: 'column', boxSizing: 'border-box', maxWidth: '100%', ...style, ...contentContainerStyle }}>{children}</div>;`,
    },
    {
      path: '../../ui/layout/surface',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const Surface = ({ children, style, testID }) => <div data-testid={testID} style={{ display: 'flex', flexDirection: 'column', boxSizing: 'border-box', maxWidth: '100%', ...style }}>{children}</div>;`,
    },
    {
      path: '../composer/question-form',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const QuestionForm = ({ request, onAnswer }) => (
        <div data-testid="director-question-form">
          <div>{request.prompt.title}</div>
          <div>{request.prompt.questions[0]?.question}</div>
          <button onClick={() => onAnswer({ [request.prompt.questions[0]?.id ?? 'q']: 'v2' })}>Submit crew answer</button>
        </div>
      );`,
    },
    {
      path: '../detail/approval-details',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const ApprovalDetails = ({ detail }) => <div>{detail}</div>;`,
    },
    {
      path: '../detail/task-secure-inputs',
      importer: mobile + 'src/tasks/directors/',
      contents: `export const SecureInputCard = ({ input }) => <div>{input.title}</div>;`,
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
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (error) => {
    console.error('PAGEERROR:', error.stack ?? error.message)
    errors.push(error.message)
  })
  const assertNoOverflow = async (label) => {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    assert.ok(
      overflow <= 1,
      `Expected zero horizontal overflow at 390px (${label}), got ${overflow}px`,
    )
  }

  await page.setContent(
    '<style>body{margin:0;background:#141418;color:#f5f5f7;font-family:system-ui}button,input,textarea{font:inherit;color:inherit;background:#22222a;border:1px solid #3c3c46;padding:6px 10px;border-radius:8px}</style><main id="app"></main>',
  )
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(
    () => (document.getElementById('app')?.childElementCount ?? 0) > 0,
    undefined,
    { timeout: 5_000 },
  )
  assert.deepEqual(errors, [], `Page errors on mount: ${errors.join('; ')}`)

  const panel = page.getByTestId('mobile-director-panel')
  const initialPanelText = await panel.textContent()
  assert.match(initialPanelText ?? '', /Mobile Crew Worker/, 'Expected mobile Crew member')
  assert.doesNotMatch(
    initialPanelText ?? '',
    /iOS Signing Fix/,
    'Expected completed watched thread to be auto-folded during live work',
  )
  await panel.getByRole('button', { name: 'Done (1)', exact: true }).click()
  await panel.getByRole('button', { name: 'Stopped (1)', exact: true }).click()
  const expandedPanelText = await panel.textContent()
  assert.match(expandedPanelText ?? '', /iOS Signing Fix/, 'Expected mobile Watched thread')
  assert.match(
    expandedPanelText ?? '',
    /rejected/i,
    'Expected unauthorized offline diagnostic text',
  )

  // Open Director settings and confirm removed dead field is absent
  await panel.getByRole('button', { name: 'Director settings', exact: true }).click()
  const settingsDialog = page.getByRole('dialog', { name: 'Director settings', exact: true })
  await settingsDialog.waitFor()
  assert.doesNotMatch(
    (await settingsDialog.textContent()) ?? '',
    /Crew checkout default/i,
    'Expected unused Crew checkout default field to be removed',
  )
  await assertNoOverflow('director-settings')
  await settingsDialog.getByRole('button', { name: 'Close', exact: true }).click()

  // Ask Director to review calls /api/tasks/captain/wake
  await page.getByRole('button', { name: 'Ask Director to review' }).click()
  const wakeCall = await page.evaluate(() =>
    window.calls.find((c) => c.path === '/api/tasks/captain/wake'),
  )
  assert.ok(wakeCall, 'Expected Ask Director to review button to call /api/tasks/captain/wake')
  await assertNoOverflow('director-panel')

  // DirectorStatusLine + Show Director activity toggle + DirectorRequests above editable composer
  await page.evaluate(() => window.setView('director-chat'))
  const statusLine = page.getByTestId('Director status line')
  await statusLine.waitFor()
  assert.equal(await page.getByTestId('director-activity-feed').count(), 0)
  await page.getByRole('button', { name: 'Show Director activity', exact: true }).click()
  await page.getByTestId('director-activity-feed').waitFor()
  await page.getByRole('button', { name: 'Hide Director activity', exact: true }).click()
  assert.equal(await page.getByTestId('director-activity-feed').count(), 0)

  const requestsDeck = page.getByTestId('Director requests deck')
  await requestsDeck.waitFor()
  const composerInput = page.getByRole('textbox', { name: 'Director composer input', exact: true })
  await composerInput.waitFor()
  const deckBox = await requestsDeck.boundingBox()
  const composerBox = await composerInput.boundingBox()
  assert.ok(deckBox && composerBox, 'Expected deck and composer bounding boxes')
  assert.ok(
    deckBox.y + deckBox.height <= composerBox.y + 1,
    'Expected DirectorRequests to render above the composer',
  )

  // Inline approval inside DirectorRequests dispatches directly to owning computer
  await requestsDeck.getByRole('button', { name: 'Allow once', exact: true }).click()
  const approvalCall = await page.evaluate(() =>
    window.calls.find((c) => c.path === '/api/approvals'),
  )
  assert.ok(approvalCall, 'Expected mobile inline approval to call /api/approvals')
  assert.equal(approvalCall.input.id, 'appr-mobile-1')
  assert.equal(approvalCall.input.allow, true)

  // Advance to the blocking crew question and confirm the composer remains editable
  await requestsDeck.getByRole('button', { name: 'Next request', exact: true }).click()
  await requestsDeck.getByTestId('director-question-form').waitFor()
  assert.match(
    (await requestsDeck.textContent()) ?? '',
    /Pick target API/,
    'Expected blocking crew question in DirectorRequests',
  )
  assert.equal(await composerInput.isEditable(), true)
  await composerInput.fill('Continue shipping while crew asks')
  assert.equal(await composerInput.inputValue(), 'Continue shipping while crew asks')
  await assertNoOverflow('director-chat')

  // DirectorWorkerBar renders on a claimed worker and Give back calls /api/tasks/director/release
  await page.evaluate(() => window.setView('worker-bar'))
  const workerBar = page.getByTestId('Director worker bar')
  await workerBar.waitFor()
  assert.match(
    (await workerBar.textContent()) ?? '',
    /Mobile Director/,
    'Expected Director title in DirectorWorkerBar',
  )
  await workerBar
    .getByRole('button', { name: 'Give thread back from Director', exact: true })
    .click()
  const releaseCall = await page.evaluate(() =>
    window.calls.find((c) => c.path === '/api/tasks/director/release'),
  )
  assert.ok(releaseCall, 'Expected Give back to call /api/tasks/director/release')
  assert.equal(releaseCall.input.claimId, 'claim-mobile-1')
  assert.equal(releaseCall.input.target.threadId, 'worker-claimed-1')
  await assertNoOverflow('worker-bar')

  // MobileBotHome legacy Orchestrator escape hatch triggers /api/tasks/captain/migrate-bot
  await page.evaluate(() => window.setView('bot-home'))
  await page.getByRole('button', { name: 'Start a Director with these threads' }).click()
  const migrateCall = await page.evaluate(() =>
    window.calls.find((c) => c.path === '/api/tasks/captain/migrate-bot'),
  )
  assert.ok(
    migrateCall,
    'Expected MobileBotHome migration action to call /api/tasks/captain/migrate-bot',
  )
  assert.equal(migrateCall.input.botTaskId, 'bot-mobile-legacy')
  await assertNoOverflow('bot-home')

  assert.deepEqual(errors, [], `Unexpected mobile page errors: ${errors.join('; ')}`)
  console.log('check-mobile-captains-browser: PASS (Mobile 390x844)')
} finally {
  await browser.close()
}
