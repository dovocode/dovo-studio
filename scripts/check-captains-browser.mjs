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
import { RegistryProvider } from '@effect/atom-react';
import { decode, pendingQuestionSchema } from '@dovo/protocol';
import { WorkspaceContext } from '../studio-core/src/workspace/context';
import { directorDrafts, directorStartIntent, projectDirectorThread } from '@dovo/studio-core/directors';
import { DirectorRequests } from '${root}packages/extension-tasks/src/directors/director-requests';
import { DirectorStatusLine } from '${root}packages/extension-tasks/src/directors/director-status-line';
import { DirectorUpdates } from '${root}packages/extension-tasks/src/directors/director-update-chip';
import { DirectorWorkerBar } from '${root}packages/extension-tasks/src/directors/director-worker-bar';
import { DirectorPromotion } from '${root}packages/extension-tasks/src/directors/director-promotion';
import { DirectorStart } from '${root}packages/extension-tasks/src/chat/composer/director-start';
import { OrchestratorPanel } from '${root}packages/extension-tasks/src/bots/orchestrator/orchestrator-panel';

window.calls = [];
const now = new Date().toISOString();
const captainTask = {
  id: 'cap-1',
  title: 'Release Director',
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
    status: { text: 'Checking the release branch', updatedAt: now },
    attached: [
      { runtimeId: 'rt-local', threadId: 'managed', addedAt: now, mode: 'managed', claimId: 'claim-1' },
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
  pullRequest: { number: 42, url: 'https://github.com/example/demo/pull/42' },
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
const managed = {
  ...watchedLocal, id: 'managed', title: 'Build Worker', status: 'running', activeRunId: 'run-build',
  directorClaim: {
    claimId: 'claim-1', generation: 1, directorTaskId: captainTask.id,
    directorRuntimeId: 'rt-local', claimedAt: now,
  },
};
function worker(id, title, running = false) {
  return {
    ...watchedLocal, id, title,
    delegation: { ...crewChild.delegation, key: id, name: title },
    ...(running ? { status: 'running', activeRunId: 'run-' + id } : {}),
  };
}
const tests = worker('tests', 'Test Worker', true);
const done = [worker('docs', 'Write docs'), worker('lint', 'Lint packages')];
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
  directorV2Supported: true,
  directorTakeoverSupported: true,
  briefsSupported: false,
  workspace: {
    version: 1,
    runtimeAddress: 'http://127.0.0.1:4100',
    agents: [],
    repositories: [{ id: 'repo-1', name: 'dovo-studio', path: '/tmp/dovo', branch: 'main' }],
    automations: [],
    tasks: [captainTask, crewChild, tests, ...done, managed, { ...watchedLocal, status: 'running', activeRunId: 'run-auth' }, legacyBot, cleanBot],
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

const local = {
  id: 'profile-local', name: 'Mac Studio',
  connection: { address: 'http://127.0.0.1:4100', token: 'local-tok', runtimeId: 'rt-local' },
};
const remote = {
  id: 'profile-remote', name: 'Build Linux',
  connection: { address: 'http://10.0.0.8:4100', token: 'remote-tok', runtimeId: 'rt-remote' },
};
const peer = { runtimeId: 'rt-remote', name: remote.name, address: remote.connection.address, updatedAt: now };
let durable = false;

function reply(path, input) {
  switch (path) {
    case '/api/missions': return { programs: [] };
    case '/api/tasks/director/notes': return { ok: true, taskId: input.taskId, revision: 0, markdown: '' };
    case '/api/tasks/captain/peers': return { ok: true, peers: [{ ...peer, durable }] };
    case '/api/tasks/captain/peer-grant': {
      // The write returns only durable peers. The list also includes other paired computers.
      durable = input.grant === 'enable';
      return { ok: true, runtimeId: peer.runtimeId, durable, peers: durable ? [{ ...peer, durable }] : [] };
    }
    case '/api/tasks/captain/migrate-bot':
      return { ok: true, taskId: 'migrated-cap-1', revision: 'm1', captain: { ...captainTask.captain, revision: 'm1' }, attachedCount: 1, skippedRefs: [] };
    case '/api/tasks/captain/wake': return { ok: true, taskId: input.taskId, queued: true };
    case '/api/tasks/director/release': return { ok: true, released: true };
    case '/api/tasks/director/claim':
      return {
        ok: true, taskId: input.taskId, revision: 'rev-2',
        captain: { ...remoteDirector.captain, revision: 'rev-2',
          attached: input.targets.map(ref => ({ ...ref, mode: 'managed', addedAt: now, claimId: 'claim-2' })) },
        results: input.targets.map(ref => ({ ...ref, ok: true, claimId: 'claim-2', generation: 2 })),
      };
    case '/api/tasks/captain':
    case '/api/tasks/captain/crew':
      return { ok: true, taskId: input.taskId, revision: 'rev-2',
        captain: { ...captainTask.captain, revision: 'rev-2', enabled: input.enabled ?? true } };
    case '/api/tasks/stop-agents':
    case '/api/tasks/answer':
    case '/api/approvals': return { ok: true };
    default: throw new Error('Unexpected request: ' + path);
  }
}
async function readRuntime(profile, path, input, schema) {
  window.calls.push({ owner: profile.id, path, input });
  try {
    return decode(schema, reply(path, input));
  } catch (error) {
    console.error(path, error.message);
    throw error;
  }
}
const request = (...args) => readRuntime(local, ...args);
const remoteDirector = {
  ...captainTask, id: 'remote-director', title: 'Build Director', threadWatches: [],
  captain: { ...captainTask.captain, attached: [captainTask.captain.attached[0]] },
};
window.navigated = [];
const openCrew = () => window.navigated.push('crew');
const startTask = { ...watchedLocal, id: 'new-thread', status: 'draft' };
window.startIntent = (v2Supported) => directorStartIntent(directorDrafts.get(startTask.id), { v2Supported });

function question(taskId, header) {
  return decode(pendingQuestionSchema, {
    id: 'q-' + taskId, taskId, routing: 'parent', createdAt: now,
    directorAnswering: true, graceEndsAt: new Date(Date.now() + 30_000).toISOString(),
    prompt: { title: header, questions: [{ id: 'branch', header, question: header + '?' }] },
  });
}
const remoteQuestion = question('remote-work', 'Release branch');
const localQuestion = question('tests', 'Test branch');
const conversationTask = {
  ...captainTask, captain: { ...captainTask.captain, attached: [] },
  threadWatches: [{ runtimeId: 'rt-remote', threadId: 'remote-work', computerName: remote.name, status: 'watching', delegated: true }],
};
const notice = { id: 'captain-wake:1', role: 'user', text: 'Review watched local thread "Schema Worker" (crew-1)', createdAt: now };
function Conversation() {
  const [shown, setShown] = useState(false);
  const { rows } = projectDirectorThread([{ messages: [notice] }]);
  return (
    <>
      {shown ? <p>{notice.text}</p> : rows.map(row =>
        row.kind === 'updates' && <DirectorUpdates key={row.key} updates={row.updates} onOpen={() => setShown(true)} />
      )}
      <DirectorStatusLine task={conversationTask} activityShown={shown} onActivityShown={setShown} />
      <DirectorRequests task={conversationTask} />
      <textarea aria-label="Message thread" />
    </>
  );
}

function Surface({ mode, workerTask }) {
  if (mode === 'legacy-bot' || mode === 'clean-bot') {
    return <div data-testid={mode + '-wrap'}><OrchestratorPanel bot={mode === 'legacy-bot' ? legacyBot : cleanBot} /></div>;
  }
  if (mode === 'conversation') return <Conversation />;
  if (workerTask) return <DirectorWorkerBar task={workerTask} />;
  if (mode === 'start' || mode === 'v1') {
    return <DirectorStart task={startTask} v2={mode === 'start'} request={request} disabled={false} onError={console.error} />;
  }
  if (mode === 'promotion' || mode === 'promoted') {
    return <DirectorPromotion task={mode === 'promoted' ? captainTask : watchedLocal} request={request} connected onOpenDirector={openCrew} />;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: 16 }}>
      <header data-testid="header-badges">
        <CaptainHeaderBadges task={captainTask} runtimeId={local.id} onOpenCrew={openCrew} />
        <CaptainHeaderBadges task={watchedLocal} runtimeId={local.id} onOpenCrew={openCrew} />
      </header>
      <section data-testid="crew-panel">
        <CaptainCrewPanel task={captainTask} />
      </section>
    </div>
  );
}

const root = createRoot(document.getElementById('app'));
window.show = (mode, { arrival = false, offline = false, stopped = false } = {}) => {
  const chat = mode === 'conversation';
  const workerTask = mode === 'worker' || mode === 'paused' ? {
    ...managed, directorClaim: {
      ...managed.directorClaim, directorTaskId: remoteDirector.id,
      directorRuntimeId: 'rt-remote', pausedByUser: mode === 'paused',
    },
  } : undefined;
  let tasks = snapshot.workspace.tasks;
  if (chat) tasks = [conversationTask, crewChild, tests];
  if (workerTask) tasks = [workerTask];
  if (mode === 'eight') tasks = [...tasks, worker('smoke', 'Smoke checks')];
  if (mode === 'attached-only') tasks = tasks.filter(task => !task.delegation);
  const workspace = { ...snapshot.workspace, tasks };
  const current = {
    ...snapshot, workspace,
    approvals: workerTask || mode === 'attached-only' ? [] : snapshot.approvals,
    questions: chat ? (arrival ? [localQuestion] : []) : snapshot.questions,
  };
  const remoteWorker = {
    ...watchedLocal, id: 'remote-work', title: 'Package release', status: stopped ? 'cancelled' : 'running',
  };
  const remoteSnapshot = {
    ...snapshot, runtimeId: 'rt-remote', runtimeHost: remote.name,
    workspace: { ...workspace, tasks: workerTask ? [remoteDirector] : [remoteWorker] },
    approvals: [], questions: chat && !stopped ? [remoteQuestion] : [],
  };
  const store = {
    activeRuntimeId: local.id, connected: true, connection: local.connection, snapshot: current, workspace,
    runtimes: [
      { profile: local, snapshot: current, connected: true },
      { profile: remote, snapshot: remoteSnapshot, connected: (chat || !!workerTask) && !offline },
    ],
    runtimeRegistry: { profiles: [local, remote] },
    request, readRuntime, refreshRuntime: async () => {}, refreshRuntimes: async () => {},
  };
  flushSync(() => root.render(
    <RegistryProvider>
      <WorkspaceContext.Provider value={store}><Surface mode={mode} workerTask={workerTask} /></WorkspaceContext.Provider>
    </RegistryProvider>
  ));
};
window.show('panel');
`,
    },
    bundle: true,
    nodePaths: [root + 'packages/studio-core/node_modules'],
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
export * from '@dovo/protocol';
export { useWorkspace } from '../studio-core/src/workspace/context';
export { useWorkspaceSelector, sameWorkspaceFields } from '../studio-core/src/workspace/selector';
export { useQuestionRecovery } from '../studio-core/src/workspace/question-recovery';
export { useSecretReferenceCheck } from '../studio-core/src/use-secret-reference-check';
export { imageEditorDocument, parseImageEditorResult } from '../client-runtime/src/index';
export const readAppPreferences = () => ({});
export const useStudioHost = () => ({
  navigate: (to) => window.navigated.push(to),
  openPullLink: (url) => window.navigated.push(url),
});
export const useToast = () => ({ notify: ({ title }) => window.calls.push({ toast: title }) });
export const useConfirmation = () => async options => {
  window.confirmation = options;
  return true;
};
export { useInterfaceText, InterfaceText } from '@dovo/studio-core/interface-language';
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
      path: '@dovo/studio-ui',
      contents: `
export { cn } from '../studio-ui/src/lib/utils';
export { QuestionForm } from '../studio-ui/src/question-form';
export { Button } from '../studio-ui/src/components/ui/button';
export { Checkbox } from '../studio-ui/src/components/ui/checkbox';
export { Input } from '../studio-ui/src/components/ui/input';
export { Textarea } from '../studio-ui/src/components/ui/textarea';
export { Dialog, DialogContent, DialogTitle } from '../studio-ui/src/components/ui/dialog';
export * as Popover from '../studio-ui/src/components/ui/popover';
export { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../studio-ui/src/components/ui/select';
export { Toggle } from '../studio-ui/src/settings-layout';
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
  page.setDefaultTimeout(5000)
  page.on('console', (message) => {
    if (message.type() === 'error') {
      console.error(message.text())
      errors.push(message.text())
    }
  })
  await page.route('http://directors.local/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<style>body{margin:0;background:#141418;color:#f5f5f7;font-family:system-ui}button,input,textarea{font:inherit;color:inherit;background:#22222a;border:1px solid #3c3c46;padding:4px 8px;border-radius:6px}</style><main id="app"></main>',
    }),
  )
  await page.goto('http://directors.local/')
  await page.clock.install({ time: new Date('2026-10-01T09:59:50Z') })
  await page.clock.pauseAt(new Date('2026-10-01T10:00:00Z'))
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(
    () => (document.getElementById('app')?.childElementCount ?? 0) > 0,
    undefined,
    { timeout: 5_000 },
  )
  assert.deepEqual(errors, [], `Page errors on mount: ${errors.join('; ')}`)

  const show = (mode, options) =>
    page.evaluate(([mode, options]) => window.show(mode, options), [mode, options])
  const button = (name, within = page) => within.getByRole('button', { name, exact: true })
  const calls = (path) => page.evaluate((path) => window.calls.filter((c) => c.path === path), path)
  const lastInput = async (path, owner = 'profile-local') => {
    const call = (await calls(path)).at(-1)
    assert.equal(call?.owner, owner, path)
    return call.input
  }
  const lastNavigation = () => page.evaluate(() => window.navigated.at(-1))

  const badge = page.locator('[data-header-captain]')
  assert.match(await badge.innerText(), /Director\s*· 7\s*2/)
  await badge.click()
  assert.equal(await lastNavigation(), 'crew')
  assert.ok(await button('Stop watching in Release Director').isVisible())

  const threads = page.getByRole('region', { name: 'Threads' })
  const member = (id) => threads.locator(`[data-director-member="${id}"]`)
  const groups = threads.locator('[data-director-group] > button')
  assert.deepEqual(
    await groups.evaluateAll((nodes) =>
      nodes.map((node) => [node.textContent.replace(/\s*\d+$/, ''), node.ariaExpanded]),
    ),
    [
      ['Needs you', 'true'],
      ['Working', 'true'],
      ['Waiting', 'true'],
      ['Done', 'false'],
    ],
  )
  for (const [id, role, title] of [
    ['crew-1', 'crew', 'Schema Worker'],
    ['managed', 'managed', 'Build Worker'],
    ['watched-local', 'watching', 'Auth Cleanup PR'],
  ]) {
    assert.equal(await member(id).getAttribute('data-director-role'), role)
    assert.ok(await button(title, member(id)).isVisible())
  }
  assert.match(
    await member('watched-remote').innerText(),
    /Peer connection is not enabled for headless sync/,
  )
  const pull = button('Open pull request #42', member('crew-1'))
  assert.ok(
    await pull.evaluate((node) =>
      [...node.parentElement.querySelectorAll(':scope > button')].some(
        (sibling) => sibling !== node && sibling.textContent === 'Schema Worker',
      ),
    ),
  )
  await pull.click()
  assert.equal(await lastNavigation(), 'https://github.com/example/demo/pull/42')

  await button('Approve once').click()
  const approval = await lastInput('/api/approvals')
  assert.equal(approval.id, 'appr-crew-1')
  assert.equal(approval.allow, true)
  await button('Review', member('watched-local')).click()
  assert.deepEqual(await lastInput('/api/tasks/captain/wake'), {
    taskId: 'cap-1',
    ref: { runtimeId: 'rt-local', threadId: 'watched-local' },
  })

  const grant = page.getByLabel('Headless peer grant for Build Linux')
  await grant.click()
  assert.ok(await grant.isChecked())
  const enabled = await lastInput('/api/tasks/captain/peer-grant')
  assert.equal(enabled.grant, 'enable')
  assert.equal(enabled.runtimeId, 'rt-remote')
  assert.equal(enabled.peer.address, 'http://10.0.0.8:4100')
  await grant.click()
  assert.deepEqual(await lastInput('/api/tasks/captain/peer-grant'), {
    runtimeId: 'rt-remote',
    grant: 'revoke',
  })

  await show('clean-bot')
  assert.equal(await page.getByTestId('clean-bot-wrap').innerHTML(), '')
  await show('panel')
  assert.equal(await grant.isChecked(), false)

  const search = threads.getByRole('searchbox', { name: 'Search crew and watched threads' })
  assert.equal(await search.count(), 0)
  assert.equal(await member('docs').count(), 0)
  await show('eight')
  await search.fill('smoke')
  assert.ok(await button('Smoke checks', threads).isVisible())
  assert.equal(await threads.getByRole('listitem').count(), 1)
  await search.clear()
  assert.equal(await member('smoke').count(), 0)
  await threads.getByRole('button', { name: /^Done/ }).click()
  assert.ok(await button('Write docs', threads).isVisible())

  // Only the two live delegated workers should be counted. The token also guards finished family members.
  await button('Stop all crew').click()
  assert.match(await page.evaluate(() => window.confirmation.description), /stops 2 crew threads/)
  const stop = await lastInput('/api/tasks/stop-agents')
  assert.equal(stop.id, 'cap-1')
  assert.deepEqual(
    JSON.parse(stop.runToken).map(([id]) => id),
    ['cap-1', 'crew-1', 'docs', 'lint', 'smoke', 'tests'],
  )
  assert.equal((await calls('/api/tasks/cancel')).length, 0)

  await show('attached-only')
  assert.ok(await button('Build Worker', threads).isVisible())
  assert.ok(await button('Auth Cleanup PR', threads).isVisible())
  assert.equal(await button('Stop all crew').count(), 0)
  await button('Stop watching in Release Director').click()
  assert.deepEqual(await lastInput('/api/tasks/captain/crew'), {
    taskId: 'cap-1',
    action: 'remove',
    expectedRevision: 'rev-1',
    ref: { runtimeId: 'rt-local', threadId: 'watched-local' },
  })

  await show('legacy-bot')
  await button('Start a Director with these threads').click()
  assert.deepEqual(await lastInput('/api/tasks/captain/migrate-bot'), { botTaskId: 'bot-legacy' })
  assert.deepEqual(await lastNavigation(), { viewId: 'tasks', entityId: 'migrated-cap-1' })

  await show('conversation')
  const status = page.locator('[data-director-status="live"]')
  assert.ok(await status.getByText('Checking the release branch').isVisible())
  const chip = button('You asked the Director to review Schema Worker')
  assert.ok(await chip.isVisible())
  await button('Show Director activity', status).click()
  assert.ok(await page.getByText(/^Review watched local thread/).isVisible())
  assert.equal(await chip.count(), 0)
  await button('Hide Director activity', status).click()
  assert.ok(await chip.isVisible())

  const deck = page.getByRole('region', { name: 'Requests from crew' })
  const picked = deck.locator('[data-picked="true"]')
  const checkPage = async (position, id) => {
    assert.ok(await deck.getByText(position, { exact: true }).isVisible(), position)
    assert.equal(await picked.getAttribute('data-director-request'), id)
  }
  const next = button('Next request', deck)
  const previous = button('Previous request', deck)
  const answer = picked.getByLabel('Answer: Release branch')
  const send = button('Send answers', picked)
  const waiting = picked.getByText('Director is answering')
  const composer = page.getByLabel('Message thread')
  const deckBox = await deck.boundingBox()
  const composerBox = await composer.boundingBox()
  assert.ok(deckBox && composerBox && deckBox.y + deckBox.height <= composerBox.y)
  await composer.fill('Release draft')
  await checkPage('1 of 2', 'appr-crew-1')
  assert.ok(await previous.isDisabled())
  assert.ok(await button('Allow once', picked).isVisible())
  await next.click()
  await checkPage('2 of 2', 'q-remote-work')
  assert.ok(await waiting.isVisible())
  assert.ok(await answer.isHidden())
  await button('Answer now', picked).click()
  await answer.fill('release/3b')

  // The new local question precedes the remote one in the snapshot, but must go last in the deck.
  await show('conversation', { arrival: true })
  await checkPage('2 of 3', 'q-remote-work')
  assert.equal(await answer.inputValue(), 'release/3b')
  await previous.click()
  await checkPage('1 of 3', 'appr-crew-1')
  await next.click()
  await next.click()
  await checkPage('3 of 3', 'q-tests')
  await page.clock.fastForward(29_999)
  assert.ok(await waiting.isVisible())
  await page.clock.fastForward(101)
  await picked.getByLabel('Answer: Test branch').waitFor()
  assert.ok(await waiting.isHidden())
  await previous.click()
  assert.equal(await answer.inputValue(), 'release/3b')
  assert.ok(await send.isEnabled())
  await show('conversation', { arrival: true, offline: true })
  await checkPage('2 of 3', 'q-remote-work')
  assert.ok(await picked.getByText('Build Linux is offline').isVisible())
  assert.ok(await send.isDisabled())
  assert.equal(await answer.inputValue(), 'release/3b')
  await show('conversation', { arrival: true })
  assert.ok(await send.isEnabled())
  assert.equal(await answer.inputValue(), 'release/3b')
  await show('conversation', { arrival: true, stopped: true })
  await checkPage('2 of 3', 'q-remote-work')
  assert.ok(await picked.getByText('Package release stopped before you answered.').isVisible())
  await button('Ask the Director to pick it up again', picked).click()
  const recovery = await lastInput('/api/tasks/captain/wake')
  assert.equal(recovery.taskId, 'cap-1')
  assert.deepEqual(recovery.ref, { runtimeId: 'rt-remote', threadId: 'remote-work' })
  assert.match(recovery.prompt, /Release branch/)
  await checkPage('2 of 2', 'q-tests')
  assert.equal(await composer.inputValue(), 'Release draft')
  assert.equal((await calls('/api/tasks/answer')).length, 0)

  await picked.getByLabel('Answer: Test branch').fill('main')
  await send.click()
  const sent = await lastInput('/api/tasks/answer')
  assert.equal(sent.id, 'q-tests')
  assert.deepEqual(sent.answers, { branch: ['main'] })

  // A worker can give itself back locally. Only the Director's computer can resume it.
  await show('worker', { offline: true })
  const bar = page.getByRole('region', { name: 'Build Director · Runs this thread' })
  assert.ok(await bar.getByText(/Runs this thread/).isVisible())
  assert.equal(await button('Resume', bar).count(), 0)
  await button('Give back', bar).click()
  const target = { runtimeId: 'rt-local', threadId: 'managed' }
  assert.deepEqual(await lastInput('/api/tasks/director/release'), { target, claimId: 'claim-1' })
  await show('paused', { offline: true })
  assert.ok(await bar.getByText('Paused by you').isVisible())
  assert.ok(await button('Resume', bar).isDisabled())
  await show('paused')
  await button('Resume', bar).click()
  assert.deepEqual(await lastInput('/api/tasks/director/claim', 'profile-remote'), {
    taskId: 'remote-director',
    targets: [target],
  })

  await page.clock.resume()
  await show('start')
  const start = button('Director')
  await start.click()
  assert.equal(await start.getAttribute('aria-pressed'), 'true')
  await button('Setup').click()
  await page.getByLabel('Director instructions').fill('Review the release')
  await page.getByLabel('Crew rules').fill('Run tests')
  await page.getByLabel('Coordinates only').click()
  await page.keyboard.press('Escape')
  const intent = await page.evaluate(() => window.startIntent(true))
  assert.equal(intent.instructions, 'Review the release')
  assert.equal(intent.executionMode, 'coordinator')
  assert.equal(intent.rules, 'Run tests')
  await show('v1')
  await button('Setup added').click()
  assert.equal(await page.getByLabel('Crew rules').inputValue(), 'Run tests')
  assert.equal(await page.getByLabel('Director instructions').count(), 0)
  assert.deepEqual(await page.evaluate(() => window.startIntent(false)), {
    enabled: true,
    rules: 'Run tests',
  })
  await page.keyboard.press('Escape')
  await start.click()
  assert.equal(await start.getAttribute('aria-pressed'), 'false')
  assert.equal(await page.evaluate(() => window.startIntent(true)), undefined)

  await show('promotion')
  await button('Promote to Director').click()
  const promotion = await lastInput('/api/tasks/captain')
  assert.equal(promotion.taskId, 'watched-local')
  assert.equal(promotion.enabled, true)
  await show('promoted')
  await button('Crew and settings').click()
  assert.equal(await lastNavigation(), 'crew')

  assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join('; ')}`)
  console.log('check-captains-browser: PASS (Desktop 1440x900)')
} finally {
  await browser.close()
}
