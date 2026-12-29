import assert from 'node:assert/strict'
import { chromium, bundleBrowser } from './browser/harness.mjs'

const root = new URL('../', import.meta.url).pathname.replace(/\/$/, '')

const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root + '/packages/studio-ui',
      loader: 'tsx',
      contents: `
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BotHomePanel } from '${root}/packages/extension-tasks/src/bots/bot-home.tsx';
import { ChatTerminalHandoffBanner } from '${root}/packages/extension-tasks/src/bots/usage-roster-and-handoff.tsx';
import { BrowserDesignAnnotationTray } from '${root}/packages/extension-tasks/src/browser/browser-design-tray.tsx';
import { EditableCsvViewer, InteractiveJupyterViewer } from '${root}/packages/extension-tasks/src/files/rich-data-viewers.tsx';
import { WorkspaceMigrationWizard } from '${root}/packages/extension-scm/src/connections/workspace-migration-wizard.tsx';

window.__requests = [];
window.__mode = 'modern';

const botTask = {
  id: 'bot-1',
  title: 'CI Triage Bot',
  repositoryId: 'dovo:scratch',
  agentId: '',
  status: 'review',
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:05:00.000Z',
  messages: [],
  files: [],
  draft: '',
  bot: {
    role: 'CI analyst',
    responsibilities: 'Triage CI failures',
    state: 'active',
    revision: 'rev-1',
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:05:00.000Z',
  },
};

function App() {
  const [legacy, setLegacy] = useState(false);
  const [owner, setOwner] = useState({ kind: 'structured-chat' });
  const [migrationPath, setMigrationPath] = useState('/tmp/orca-workspace');
  const [trayMode, setTrayMode] = useState('off');
  const [annotations, setAnnotations] = useState([
    {
      id: 'ann-1',
      kind: 'element',
      note: 'Increase padding',
      element: {
        selector: '#save-btn',
        tagName: 'button',
        textExcerpt: 'Save',
        computedCss: { padding: '8px 12px' },
      },
      createdAt: '2026-12-01T09:05:00.000Z',
    },
  ]);

  window.__setLegacy = (flag) => {
    window.__mode = flag ? 'legacy' : 'modern';
    setLegacy(flag);
  };

  return (
    <div style={{ padding: 16, display: 'grid', gap: 16 }}>
      <section data-testid="bot-home-section">
        <BotHomePanel key={legacy ? 'legacy' : 'modern'} task={botTask} />
      </section>
      <section data-testid="handoff-section">
        <ChatTerminalHandoffBanner
          owner={owner}
          computerName="MacBook Pro"
          disabled={false}
          onHandoffToTerminal={() =>
            setOwner({
              kind: 'interactive-pty',
              terminalId: 'pty-99',
              providerSessionId: 'sess-1',
              startedAt: '2026-12-01T09:10:00.000Z',
              transcriptWatermark: 4,
            })
          }
          onOpenTerminal={() => {}}
          onReturnToChat={() => setOwner({ kind: 'structured-chat' })}
        />
      </section>
      <section data-testid="design-tray-section">
        <BrowserDesignAnnotationTray
          snapshot={{
            url: 'http://localhost:3000/settings',
            title: 'Settings',
            viewportWidth: 1280,
            viewportHeight: 800,
            scrollX: 0,
            scrollY: 0,
          }}
          items={annotations}
          mode={trayMode}
          onModeChange={setTrayMode}
          onUpdateNote={(id, note) =>
            setAnnotations((cur) => cur.map((x) => (x.id === id ? { ...x, note } : x)))
          }
          onRemoveItem={(id) => setAnnotations((cur) => cur.filter((x) => x.id !== id))}
          onClear={() => setAnnotations([])}
          onSendBatch={(draftText) => window.__requests.push('/design-tray/send:' + draftText.length)}
        />
      </section>
      <section data-testid="csv-section">
        <EditableCsvViewer
          initialText={'name,status\\nauth,pass\\nbilling,fail\\n'}
          onSave={async (next) => window.__requests.push('csv-save:' + next.length)}
        />
      </section>
      <section data-testid="notebook-section">
        <InteractiveJupyterViewer
          contents={JSON.stringify({
            nbformat: 4,
            nbformat_minor: 5,
            cells: [
              { cell_type: 'markdown', source: ['# Diagnostics'] },
              {
                cell_type: 'code',
                execution_count: 1,
                source: ['print("hello notebook")'],
                outputs: [{ output_type: 'stream', name: 'stdout', text: ['notebook-output-ok'] }],
              },
            ],
          })}
        />
      </section>
      <section data-testid="migration-section">
        <WorkspaceMigrationWizard
          directoryPath={migrationPath}
          onDirectoryPathChange={setMigrationPath}
          onBrowse={() => {}}
          onCancel={() => {}}
        />
      </section>
    </div>
  );
}

createRoot(document.getElementById('app')).render(<App />);
`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: root + '/packages/studio-ui/node_modules/react',
      '@dovo/protocol': root + '/packages/protocol/src/index.ts',
    },
    nodePaths: [root + '/packages/studio-ui/node_modules', root + '/node_modules'],
  },
  [
    {
      path: '@dovo/studio-core/interface-language',
      contents: `export const useInterfaceText = () => (text) => text; export const InterfaceText = ({ children }) => children;`,
    },
    {
      path: '@dovo/studio-core',
      contents: `
const emptyWorkspace = { repositories: [], tasks: [], automations: [], agents: [] };
const legacySnapshot = { runtimeHost: 'Older Mac' };
const modernSnapshot = {
  runtimeHost: 'MacBook Pro',
  runtimeId: 'rt-1',
  botItemsSupported: true,
  botLookAroundSupported: true,
  botRoomsSupported: true,
  externalTrustGateSupported: true,
  usageRosterSupported: true,
  workspaceMigrationSupported: true,
  botItems: [
    {
      id: 'item-1',
      botId: 'bot-1',
      number: 1,
      title: 'Approve staging deploy',
      status: 'needs-you',
      version: 1,
      doneMeans: 'Staging green',
      assignee: { kind: 'bot', botId: 'bot-1' },
      links: [],
      createdAt: '2026-12-01T09:00:00.000Z',
      updatedAt: '2026-12-01T09:01:00.000Z',
      needsYou: {
        comment: 'Ready to ship hotfix.',
        prompt: {
          ask: 'Ship hotfix?',
          options: [
            { value: 'ship', label: 'Ship now', recommended: true },
            { value: 'hold', label: 'Hold' },
          ],
          multi: false,
        },
      },
    },
  ],
  botSuggestions: [
    {
      id: 'sug-1',
      botId: 'bot-1',
      title: 'Clean up 3 stale branches',
      why: 'Merged >14 days ago',
      ask: 'Review branch list',
      status: 'open',
      createdAt: '2026-12-01T09:02:00.000Z',
    },
  ],
  botRooms: [],
  botAccessRequests: [],
  runs: [],
  approvals: [],
  questions: [],
};
const mockRequest = async (path, input) => {
  window.__requests.push(path);
  if (path === '/api/usage/roster') {
    return {
      entries: [
        {
          accountId: 'acc-1',
          provider: 'codex',
          label: 'Work Codex',
          computers: ['MacBook Pro'],
          usedPercent: 42,
          evenPacePercent: 50,
          activeThreadCount: 2,
          isActiveAccount: true,
          isBotBackup: false,
        },
      ],
    };
  }
  if (path === '/api/migration/scan') {
    return {
      plan: {
        source: 'orca',
        sourcePath: input.directoryPath,
        sourceFingerprint: 'fp-1',
        scriptsUntrustedUntilReviewed: true,
        comesOver: ['Existing Git repository linked in place'],
        converted: ['Mapped orca.yaml -> dovo.yaml (scripts stay untrusted until human review).'],
        staysBehind: [{ path: '.env', reason: 'Secrets are never imported.' }],
        pausedRoutinesCount: 2,
      },
    };
  }
  if (path === '/api/migration/commit') {
    return {
      plan: {
        source: 'orca',
        sourcePath: input.directoryPath,
        sourceFingerprint: 'fp-1',
        scriptsUntrustedUntilReviewed: true,
        comesOver: [],
        converted: [],
        staysBehind: [],
        pausedRoutinesCount: 2,
      },
      alreadyImported: false,
      repositoryId: 'repo-1',
      repositoryName: 'orca-workspace',
      botId: 'bot-2',
      pausedRoutinesCreated: 2,
      scriptsUntrustedUntilReviewed: true,
    };
  }
  return { ok: true };
};
export {hasUnviewedTaskCompletion} from '@dovo/protocol';
export const useStudioHost = () => ({});
export const useConfirmation = () => async () => true;
export const useWorkspace = () => ({
  workspace: emptyWorkspace,
  snapshot: window.__mode === 'legacy' ? legacySnapshot : modernSnapshot,
  activeRuntimeId: 'local',
  connected: true,
  request: mockRequest,
});
`,
    },
    {
      path: '@dovo/studio-ui',
      contents: `
export {cn} from './src/lib/utils';
export * from './src/components/ui/dialog';
export {Badge} from './src/components/ui/badge';
export const Button = ({ children, ...props }) => <button {...props}>{children}</button>;
export const Input = (props) => <input {...props} />;
export const Textarea = (props) => <textarea {...props} />;
export const Checkbox = ({ checked, onCheckedChange, ...props }) => <input type="checkbox" checked={Boolean(checked)} onChange={(e) => onCheckedChange?.(e.target.checked)} {...props} />;
export const Select = ({ value, onValueChange, children }) => <div data-select-value={value}>{children}</div>;
export const SelectTrigger = ({ children, ...props }) => <button type="button" {...props}>{children}</button>;
export const SelectValue = () => null;
export const SelectContent = ({ children }) => <div>{children}</div>;
export const SelectItem = ({ value, children }) => <div data-select-item={value}>{children}</div>;
export const FormField = ({ label, children }) => <label><span>{label}</span>{children}</label>;
export const ChoicePicker = ({ value, onValueChange, children, ...props }) => (
  <select value={value} onChange={(e) => onValueChange(e.target.value)} {...props}>{children}</select>
);
`,
    },
  ],
)

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (err) => {
    console.error('PAGEERROR:', err.stack || err.message)
    errors.push(err.message)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error('CONSOLE ERROR:', msg.text())
  })
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })

  // 1. Bot Home renders Needs You item + Suggestion + Usage Roster tab
  await page.getByText('Approve staging deploy').waitFor()
  await page.getByText('Clean up 3 stale branches').waitFor()

  // Closing Bot Home keeps an unsent decision, and sending it clears the draft.
  const botHome = page.getByTestId('bot-home-section')
  const note = botHome.getByLabel('Add a note or decision…')
  await note.fill('Hold until the migration finishes')
  await botHome.getByRole('button', { name: 'Hold', exact: true }).click()
  await page.evaluate(() => window.__setLegacy(true))
  await note.waitFor({ state: 'detached' })
  await page.evaluate(() => window.__setLegacy(false))
  await note.waitFor()
  assert.equal(await note.inputValue(), 'Hold until the migration finishes')
  assert.equal(
    await botHome.getByRole('button', { name: 'Hold', exact: true }).getAttribute('aria-pressed'),
    'true',
  )
  await botHome.getByRole('button', { name: 'Send decision' }).click()
  await page.waitForFunction(
    () => document.querySelector('[aria-label="Add a note or decision…"]').value === '',
  )

  await page.getByRole('button', { name: /Usage Roster/i }).click()
  await page.getByText('Work Codex').waitFor()

  // 2. Chat <-> Interactive Terminal handoff switches ownership cleanly
  const handoffSection = page.getByTestId('handoff-section')
  await handoffSection.getByRole('button', { name: /Continue in terminal/i }).click()
  await handoffSection.getByText(/Active in interactive terminal/i).waitFor()
  await handoffSection.getByRole('button', { name: /Return to chat/i }).click()
  await handoffSection.getByRole('button', { name: /Continue in terminal/i }).waitFor()

  // 3. Browser Design Mode Tray renders annotation & sends batch
  const traySection = page.getByTestId('design-tray-section')
  await traySection.getByText('#save-btn').waitFor()
  await traySection.getByRole('button', { name: /Send/i }).click()

  // 4. CSV & Jupyter viewers render cells and notebook output
  await page.getByTestId('csv-section').locator('input[value="billing"]').waitFor()
  await page.getByTestId('notebook-section').getByText('notebook-output-ok').waitFor()

  // 5. Orca/Conductor Migration Wizard scans 3 buckets & commits
  const migSection = page.getByTestId('migration-section')
  await migSection.getByRole('button', { name: 'Scan workspace' }).click()
  await migSection.getByText(/Comes over \(1\)/).waitFor()
  await migSection.getByText(/Stays behind \(1\)/).waitFor()
  await migSection.getByRole('button', { name: 'Import workspace' }).click()
  await migSection.getByText(/Workspace imported\./).waitFor()

  // 6. Older-runtime fallback renders graceful update message when capability flag is absent
  await page.evaluate(() => window.__setLegacy(true))
  await page.getByText(/Update this computer’s Dovo runtime to use Bot Home Work Items/).waitFor()

  assert.deepEqual(errors, [], 'expected zero browser pageerrors')
  const reqs = await page.evaluate(() => window.__requests)
  assert.ok(reqs.includes('/api/usage/roster'), 'expected /api/usage/roster request')
  assert.ok(reqs.includes('/api/migration/scan'), 'expected /api/migration/scan request')
  assert.ok(reqs.includes('/api/migration/commit'), 'expected /api/migration/commit request')
  console.log('PASS: check-orca-plan-features-browser.mjs (all 6 UI & fallback checks passed)')
} finally {
  await browser.close()
}
