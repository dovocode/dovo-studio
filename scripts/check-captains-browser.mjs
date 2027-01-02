import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root + 'packages/studio-ui',
      loader: 'tsx',
      contents: `
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CaptainCrewPanel } from '${root}packages/extension-tasks/src/captains/captain-crew-panel';
import { CaptainHeaderBadges } from '${root}packages/extension-tasks/src/captains/captain-header-badges';
import { CaptainDecisionList } from '${root}packages/extension-tasks/src/captains/captain-decision-list';
import { OrchestratorPanel } from '${root}packages/extension-tasks/src/bots/orchestrator/orchestrator-panel';

window.calls = [];
const now = '2026-10-01T10:00:00.000Z';
const captainTask = {
  id: 'cap-1',
  title: 'Release Captain',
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
    rules: 'Run targeted checks before reporting done.',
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
      offlineReason: 'peer-disabled',
    },
  ],
};
const crewChild = {
  id: 'crew-1',
  title: 'Schema Worker',
  repositoryId: 'repo-1',
  agentId: '',
  execution: 'worktree',
  status: 'running',
  activeRunId: 'run-crew-1',
  createdAt: now,
  messages: [],
  files: [],
  draft: '',
  example: false,
  delegation: {
    parentTaskId: 'cap-1',
    parentRunId: 'run-cap-1',
    key: 'schema-worker',
    name: 'Schema Worker',
    createdAt: now,
  },
};
const watchedLocal = {
  id: 'watched-local',
  title: 'Auth Cleanup PR',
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
  id: 'bot-legacy',
  title: 'Ops Bot',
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
    revision: 'bot-r1',
    responsibilities: 'Watch deploys',
    followedThreadIds: ['watched-local'],
  },
};
const cleanBot = {
  ...legacyBot,
  id: 'bot-clean',
  title: 'Regular Bot',
  bot: {
    revision: 'bot-r2',
    responsibilities: 'Normal bot',
  },
};

const snapshot = {
  revision: 5,
  runtimeId: 'rt-local',
  runtimeHost: 'Mac Studio',
  owner: true,
  captainsSupported: true,
  captainAttachSupported: true,
  briefsSupported: false,
  workspace: {
    version: 1,
    runtimeAddress: 'http://127.0.0.1:4100',
    agents: [],
    repositories: [{ id: 'repo-1', name: 'dovo-studio', path: '/tmp/dovo', branch: 'main' }],
    automations: [],
    tasks: [captainTask, crewChild, watchedLocal, legacyBot, cleanBot],
  },
  approvals: [
    {
      id: 'appr-crew-1',
      taskId: 'crew-1',
      runId: 'run-crew-1',
      title: 'Run pnpm check:changed',
      detail: 'Verify schema changes',
      command: 'pnpm check:changed',
      scopes: { once: true, session: true, always: false },
      createdAt: now,
    },
  ],
  questions: [
    {
      id: 'q-watched-1',
      taskId: 'watched-local',
      runId: 'run-w1',
      routing: 'human',
      prompt: {
        title: 'Target branch?',
        questions: [{ id: 'branch', header: 'Branch', question: 'Release branch name?', options: [] }],
      },
      createdAt: now,
    },
  ],
  secureInputs: [],
  terminals: [],
  runs: [],
  devices: [],
  pendingDevices: [],
};

const fleetSource = {
  id: 'profile-local',
  name: 'Mac Studio',
  online: true,
  connected: true,
  profile: { id: 'profile-local', name: 'Mac Studio', connection: { address: 'http://127.0.0.1:4100', token: 'local-tok', runtimeId: 'rt-local' } },
  snapshot,
  request: (path, input) => {
    window.calls.push({ owner: 'profile-local', path, input });
    if (path === '/api/tasks/captain/peers') {
      return Promise.resolve({
        ok: true,
        peers: [{ runtimeId: 'rt-remote', name: 'Build Linux', address: 'http://10.0.0.8:4100', durable: false, updatedAt: now }],
      });
    }
    if (path === '/api/tasks/captain/peer-grant') {
      return Promise.resolve({ ok: true, runtimeId: 'rt-remote', durable: input.grant === 'enable', peers: [] });
    }
    if (path === '/api/tasks/captain/migrate-bot') {
      return Promise.resolve({ ok: true, taskId: 'migrated-cap-1', revision: 'm1', captain: captainTask.captain, attachedCount: 1, skippedRefs: [] });
    }
    if (path === '/api/tasks/captain' || path === '/api/tasks/captain/crew') {
      return Promise.resolve({ ok: true, taskId: 'cap-1', revision: 'rev-2', captain: { ...captainTask.captain, enabled: input.enabled ?? true } });
    }
    if (path === '/api/tasks/captain/wake') {
      return Promise.resolve({ ok: true, taskId: 'cap-1', queued: true });
    }
    return Promise.resolve({ ok: true });
  },
};
const remoteSource = {
  id: 'profile-remote',
  name: 'Build Linux',
  online: false,
  connected: false,
  profile: { id: 'profile-remote', name: 'Build Linux', connection: { address: 'http://10.0.0.8:4100', token: 'remote-tok', runtimeId: 'rt-remote' } },
  snapshot: null,
  request: () => Promise.resolve({ ok: true }),
};

window.store = {
  activeRuntimeId: 'profile-local',
  connected: true,
  connection: fleetSource.profile.connection,
  snapshot,
  workspace: snapshot.workspace,
  runtimes: [
    { profile: fleetSource.profile, snapshot, connected: true, loading: false, error: null },
    { profile: remoteSource.profile, snapshot: null, connected: false, loading: false, error: 'Offline' },
  ],
  runtimeRegistry: {
    profiles: [fleetSource.profile, remoteSource.profile],
  },
  previewTask: (_c, _id, _u, apply) => apply(),
  request: fleetSource.request,
  readRuntime: (_profile, path, input) => fleetSource.request(path, input),
  refreshRuntime: async () => {},
  refreshRuntimes: async () => {},
  setWorkspace: () => {},
};
window.fleet = [fleetSource, remoteSource];
window.navigated = [];

function App() {
  const [mode, setMode] = useState('captain');
  window.setMode = (next) => flushSync(() => setMode(next));
  if (mode === 'legacy-bot') {
    return (
      <div data-testid="legacy-bot-wrap">
        <OrchestratorPanel bot={legacyBot} />
      </div>
    );
  }
  if (mode === 'clean-bot') {
    return (
      <div data-testid="clean-bot-wrap">
        <OrchestratorPanel bot={cleanBot} />
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: 16 }}>
      <header data-testid="header-badges" style={{ display: 'flex', gap: 8 }}>
        <CaptainHeaderBadges task={captainTask} runtimeId="profile-local" onOpenCrew={() => window.calls.push({ openCrew: true })} />
      </header>
      <section data-testid="crew-panel">
        <CaptainCrewPanel task={captainTask} />
      </section>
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
  },
  [
    {
      path: '@dovo/studio-core',
      contents: `
export {
  isCaptain,
  hasCaptainRecord,
  captainAttachedRefs,
  sameCaptainCrewRef,
  captainCrewMembers,
  captainCrewDecisions,
  formatCaptainOfflineReason,
} from '@dovo/protocol';
export const useWorkspace = () => window.store;
export const useWorkspaceSelector = (select) => select(window.store);
export const sameWorkspaceFields = (a, b) => Object.is(a, b);
export const useStudioHost = () => ({
  openThread: (id, rt) => window.navigated.push(['openThread', id, rt]),
  navigate: (to) => window.navigated.push(['navigate', to]),
  toast: (msg) => window.calls.push({ toast: msg }),
});
export const createTask = (o) => ({ id: 'created-task', ...o });
export const resolveTaskDefaults = () => ({});
export const hasUnviewedTaskCompletion = () => false;
export const isSnoozed = () => false;
export const compareTaskActivity = () => 0;
export const useFleetSources = () => window.fleet;
export const useFleetClient = () => ({
  request: (runtimeId, path, input) => {
    const src = window.fleet.find((s) => s.id === runtimeId || s.snapshot?.runtimeId === runtimeId) ?? window.fleet[0];
    return src.request(path, input);
  },
});
export const useNavigation = () => ({
  navigate: (...args) => window.navigated.push(args),
});
export const useToast = () => ({
  show: (msg) => window.calls.push({ toast: msg }),
  toast: (msg) => window.calls.push({ toast: msg }),
});
export const useConfirmation = () => async () => true;
export const useInterfaceText = () => (text, values) =>
  values ? text.replace(/\\{(\\w+)\\}/g, (_, k) => String(values[k] ?? '')) : text;
export const InterfaceText = ({ children }) => children;
`,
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
      contents: `
export const questionAnswerPayload = (question, answers) => ({ id: question.id, answers });
`,
    },
    {
      path: '@dovo/studio-ui',
      contents: `
export const cn = (...xs) => xs.filter(Boolean).join(' ');
export const Badge = ({ children, ...p }) => <span {...p}>{children}</span>;
export const Button = ({ children, variant, size, ...p }) => <button {...p}>{children}</button>;
export const Input = (p) => <input {...p} />;
export const Textarea = (p) => <textarea {...p} />;
export const Checkbox = ({ checked, onCheckedChange, ...p }) => (
  <input type="checkbox" checked={Boolean(checked)} onChange={(e) => onCheckedChange?.(e.target.checked)} {...p} />
);
export const Toggle = ({ checked, onChange, label, disabled, ...p }) => (
  <input type="checkbox" aria-label={label} checked={Boolean(checked)} disabled={disabled} onChange={(e) => onChange?.(e.target.checked)} {...p} />
);
export const Popover = {
  Root: ({ children }) => <>{children}</>,
  Trigger: ({ children }) => <>{children}</>,
  Content: ({ children, ...p }) => <div {...p}>{children}</div>,
};
export const Select = ({ value, onValueChange, children }) => (
  <select value={value} onChange={(e) => onValueChange?.(e.target.value)}>{children}</select>
);
export const SelectTrigger = ({ children }) => <>{children}</>;
export const SelectValue = () => null;
export const SelectContent = ({ children }) => <>{children}</>;
export const SelectItem = ({ value, children }) => <option value={value}>{children}</option>;
export const DropdownMenuItem = ({ children, onSelect, ...p }) => <button onClick={onSelect} {...p}>{children}</button>;
export const DropdownMenuSeparator = () => <hr />;
export const ContextMenuItem = ({ children, onSelect, ...p }) => <button onClick={onSelect} {...p}>{children}</button>;
export const ContextMenuSeparator = () => <hr />;
export const toast = Object.assign((m) => window.calls.push({ toast: m }), {
  success: (m) => window.calls.push({ toast: m }),
  error: (m) => window.calls.push({ toast: m }),
});
`,
    },
  ],
)

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (error) => {
    console.error('PAGEERROR:', error.stack ?? error.message)
    errors.push(error.message)
  })
  await page.setContent(
    '<style>body{margin:0;background:#141418;color:#f5f5f7;font-family:system-ui}button,input,textarea{font:inherit;color:inherit;background:#22222a;border:1px solid #3c3c46;padding:4px 8px;border-radius:6px}</style><main id="app"></main>',
  )
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(
    () => (document.getElementById('app')?.childElementCount ?? 0) > 0,
    undefined,
    { timeout: 5_000 },
  )
  assert.deepEqual(errors, [], `Page errors on mount: ${errors.join('; ')}`)

  // 1. Header badge + Crew vs Watching separation + offline diagnostic text
  const headerText = await page.getByTestId('header-badges').textContent()
  assert.match(headerText ?? '', /Captain/, `Expected Captain header badge, got: ${headerText}`)

  const panelText = await page.getByTestId('crew-panel').textContent()
  assert.match(panelText ?? '', /Schema Worker/, 'Expected spawned Crew member in cockpit')
  assert.match(panelText ?? '', /Auth Cleanup PR/, 'Expected watched thread in cockpit')
  assert.match(
    panelText ?? '',
    /headless sync/i,
    'Expected offline diagnostic reason for remote watched thread',
  )

  // 2. Inline Crew approval dispatches directly to owning computer
  await page.getByRole('button', { name: 'Approve once' }).click()
  const approvalCall = await page.evaluate(() =>
    window.calls.find((c) => c.path === '/api/approvals'),
  )
  assert.ok(approvalCall, 'Expected inline Crew approval to call /api/approvals')
  assert.equal(approvalCall.input.id, 'appr-crew-1')
  assert.equal(approvalCall.input.allow, true)

  // 3. Explicit Review button on watched thread calls /api/tasks/captain/wake
  await page.getByRole('button', { name: 'Review' }).first().click()
  const wakeCall = await page.evaluate(() =>
    window.calls.find((c) => c.path === '/api/tasks/captain/wake'),
  )
  assert.ok(wakeCall, 'Expected Review button to call /api/tasks/captain/wake')

  // 4. Legacy Bot Orchestrator sunset check: hidden for normal bots, migration card for legacy bots
  await page.evaluate(() => window.setMode('clean-bot'))
  const cleanHtml = await page.getByTestId('clean-bot-wrap').innerHTML()
  assert.equal(
    cleanHtml.trim(),
    '',
    'Expected OrchestratorPanel to render nothing for non-legacy bots',
  )

  await page.evaluate(() => window.setMode('legacy-bot'))
  await page.getByRole('button', { name: 'Start a Captain with these threads' }).click()
  const migrateCall = await page.evaluate(() =>
    window.calls.find((c) => c.path === '/api/tasks/captain/migrate-bot'),
  )
  assert.ok(
    migrateCall,
    'Expected legacy Bot migration button to call /api/tasks/captain/migrate-bot',
  )
  assert.equal(migrateCall.input.botTaskId, 'bot-legacy')

  assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join('; ')}`)
  console.log('check-captains-browser: PASS (Desktop 1440x900)')
} finally {
  await browser.close()
}
