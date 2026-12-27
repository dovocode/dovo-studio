import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('../', import.meta.url))
const outDir = process.env.DOVO_R4_SCREENSHOTS
if (outDir) mkdirSync(outDir, { recursive: true })

const desktopCss = readdirSync(root + 'apps/desktop/dist/assets')
  .filter((file) => /^index-.*\.css$/.test(file))
  .map((file) => readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'))
  .join('\n')

// 1. Build real Desktop R4 StartupDraft + Composer + ComposerWorkspace + ComposerSettingsControls
const desktopBuilt = await build({
  stdin: {
    resolveDir: root + 'packages/extension-tasks/',
    loader: 'tsx',
    contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { WorkspaceHarness, createTask, defaultTaskHarness } from '@dovo/studio-core';
      import { TooltipProvider } from '@dovo/studio-ui';
      import { StartupDraft } from './src/task-creation/startup-draft';

      const repos = [
        { id: 'scratch', name: 'No Project', kind: 'scratch', path: '/scratch', branch: '' },
        { id: 'dovo-studio', name: 'dovo-studio', path: '/dev/dovo-studio', branch: 'main', organization: 'Dovo', gitIdentity: 'github.com/dovo/studio' },
        { id: 'bean', name: 'bean', path: '/dev/bean', branch: 'feat/ui', organization: 'Apps', gitIdentity: 'github.com/team/bean' },
        { id: 'milence', name: 'milence-core', path: '/dev/milence', branch: 'develop', organization: 'Client', gitIdentity: 'github.com/client/milence' },
        { id: 'workstation', name: 'workstation-config', path: '/dev/ws', branch: 'main', organization: 'Infra', gitIdentity: 'github.com/dom/ws' },
      ];
      const now = Date.now();
      const historyTasks = [
        { ...createTask({ title: 'T1', objective: '', agentId: '', repositoryId: 'dovo-studio' }), status: 'completed', updatedAt: new Date(now - 60000).toISOString() },
        { ...createTask({ title: 'T2', objective: '', agentId: '', repositoryId: 'dovo-studio' }), status: 'completed', updatedAt: new Date(now - 120000).toISOString() },
        { ...createTask({ title: 'T3', objective: '', agentId: '', repositoryId: 'bean' }), status: 'completed', updatedAt: new Date(now - 180000).toISOString() },
        { ...createTask({ title: 'T4', objective: '', agentId: '', repositoryId: 'milence' }), status: 'completed', updatedAt: new Date(now - 240000).toISOString() },
      ];
      const defaultHarness = { ...defaultTaskHarness('codex'), model: 'gpt-6.1-sol', reasoning: 'high', permission: 'workspace-write' };
      const profiles = [
        { id: 'cod', name: 'cod', connection: { address: 'http://cod.lan', token: 'tok' } },
        { id: 'mac', name: 'mac-mini', connection: { address: 'http://mac.lan', token: 'tok' } },
      ];

      function App() {
        const [workspace, setWorkspace] = useState({
          tasks: historyTasks,
          repositories: repos,
          agents: [],
          skills: [],
          mcpServers: [],
        });
        window.workspace = workspace;
        const snapshot = {
          workspace,
          runtimeHost: 'cod',
          runtimeIcon: 'server',
          owner: true,
          defaults: { harness: defaultHarness },
          questions: [],
          runs: [],
          approvals: [],
          autoProjectSelectionEnabled: true,
          containerSandboxSupported: true,
          containerSandbox: { available: true, threads: [] },
          permissionPolicySupported: true,
          planModeSupported: true,
          smartModelSelectionEnabled: true,
          modelRaceSupported: true,
        };
        const runtimes = [
          { profile: profiles[0], connected: true, snapshot },
          { profile: profiles[1], connected: true, snapshot: { ...snapshot, runtimeHost: 'mac-mini', runtimeIcon: 'laptop' } },
        ];
        const value = {
          workspace,
          setWorkspace,
          request: async (path) => {
            if (path === '/api/scm/branches') return { current: 'main', revision: '1', branches: [{ ref: 'refs/heads/main', name: 'main', checkedOut: true }, { ref: 'refs/heads/feat/r4', name: 'feat/r4', checkedOut: false }] };
            return { ok: true };
          },
          flush: async () => {},
          connected: true,
          activeRuntimeId: 'cod',
          connection: profiles[0].connection,
          snapshot,
          runtimes,
          runtimeRegistry: { profiles, activeId: 'cod' },
          switchRuntime: async () => {},
        };
        return (
          <TooltipProvider>
            <WorkspaceHarness value={value}>
              <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--surface-l0-canvas, var(--background))', color: 'var(--ink-primary, var(--foreground))' }}>
                <StartupDraft onProject={() => {}} onCommit={() => {}} onStartRace={() => {}} />
              </div>
            </WorkspaceHarness>
          </TooltipProvider>
        );
      }
      createRoot(document.getElementById('app')).render(<App />);
    `,
  },
  plugins: [
    {
      name: 'desktop-r4-env',
      setup(builder) {
        const mocks = {
          '@dovo/studio-core': `
            import { createContext, useContext } from 'react';
            export * from '../protocol/src/index';
            export * from '../studio-core/src/skins';
            export { createTask, updateTask } from '../studio-core/src/workspace/actions';
            export { TemporaryTaskWorkspace } from '../studio-core/src/workspace/temporary-task';
            export { recoverStartupComposer, composerRecoveryKey, createComposerRecovery, composerCaretRecoveryKey } from '../studio-core/src/workspace/composer-recovery';
            export { applyQueueOrderOverlay } from '../studio-core/src/composer-queue';
            export { providers } from '../studio-core/src/providers';
            export { studioSyntaxTheme } from '../studio-core/src/themes';
            export { clientScopeKey } from '../client-runtime/src/effects/request-scope';
            const Ctx = createContext(null);
            export const WorkspaceHarness = Ctx.Provider;
            export const useWorkspace = () => useContext(Ctx);
            export const useWorkspaceSelector = (select) => select(useContext(Ctx));
            export const sameWorkspaceFields = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(b).every((k) => Object.is(a[k], b[k]));
            export const WorkspaceScope = ({ children }) => children;
            export const useStudioHost = () => ({ navigate: () => {}, taskNavigationGuard: () => () => true, registerCommand: () => () => {} });
            export const useConfirmation = () => async () => true;
            export const useToast = () => ({ push: () => {} });
            export const useResolvedTheme = () => document.documentElement.classList.contains('dark') ? 'dark' : 'light';
            const prefs = { sendWith: 'enter', showPlanButton: false, showSendOptions: false, minimalComposer: false, markdownComposerPreview: false, shortcutOverrides: {} };
            export const useAppPreferences = () => prefs;
            export const readAppPreferences = () => prefs;
            export const updateAppPreferences = (v) => Object.assign(prefs, v);
            export const reducedMotion = () => false;
            export const matchesApplicationShortcut = () => false;
            export const ConfirmationContext = createContext(() => async () => true);
            export const ToastContext = createContext({ push: () => {} });
            export const useSecretReferenceCheck = () => ({ check: () => [] });
            export const useOptionalSettingsTarget = () => null;
            export const useSettingsDraft = () => ({ draft: {}, update: () => {}, dirty: false, reset: () => {} });
            export const useSettingsTarget = () => ({ target: null, setTarget: () => {} });
            export const useConfirmSettingsNavigation = () => async () => true;
            export const useRuntimeSources = () => ({ sources: [] });
            export const imageEditorDocument = () => '';
            export const parseImageEditorResult = () => null;
          `,
          '@dovo/studio-core/state': `export { useState as useApplicationState } from 'react';`,
          '@dovo/studio-core/next-prompt': `export const useNextPrompt = () => ({ text: '', dismiss: () => {} });`,
          '@dovo/studio-core/scoped-error': `export const useScopedError = () => ['', () => {}];`,
          '@dovo/studio-core/side-thread-creation': `export const prepareSideThread = () => {}; export const finishSideThread = () => {}; export const useSideThreadSource = () => null;`,
          '@dovo/studio-core/skin-audio': `export const playSkinSound = () => {}; export const resolveSkinSoundPack = () => null;`,
          './context': `export { useWorkspace } from '@dovo/studio-core';`,
          './selector': `import { WorkspaceHarness } from '@dovo/studio-core'; export const WorkspaceValueProvider = ({ value, children }) => <WorkspaceHarness value={value}>{children}</WorkspaceHarness>;`,
          './harness-catalog': `export const useHarnessCatalog = () => ({ loading: false, error: '', catalog: { models: [{ id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol', isDefault: true, defaultReasoning: 'high', reasoning: [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }, { id: 'xhigh', name: 'Extra High' }] }], reasoning: [] } });`,
          './use-harness-availability': `export const useHarnessAvailability = () => ({ claudeAutoLimits: new Map(), available: new Set(['harness:codex']), loaded: true, loading: false, error: '', sandboxNotes: [], refresh: () => {} });`,
          '@dovo/extension-scm/project-transfer': `export const ProjectTransferDialog = () => null;`,
          '@dovo/extension-scm/repository-dialog': `export const RepositoryDialog = () => null;`,
          '../../dialogs/harness-dialog': `export const HarnessDialog = () => null;`,
          '../../dialogs/saved-prompts-dialog': `export const SavedPromptsDialog = () => null;`,
          './composer-editor': `import { useSyncExternalStore } from 'react'; export const ComposerEditor = ({ controller, placeholder, input }) => { const text = useSyncExternalStore(controller.subscribe, () => controller.text); return <textarea ref={input} aria-label="Message thread" placeholder={placeholder} value={text} onChange={(e) => controller.update(e.target.value)} className="min-h-[68px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-sm text-foreground outline-none placeholder:text-muted-foreground" />; };`,
        }
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'desktop-r4-env' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'desktop-r4-env' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: root + 'packages/extension-tasks/',
        }))
      },
    },
  ],
  nodePaths: [root + 'packages/studio-ui/node_modules'],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})

// 2. Build real Mobile R4-M4 StartThreadDetailsDrawer + PermissionsSheet + FolderPicker
const mobileControls = `
const flat = (style) => {
  const out = Object.assign({}, ...(Array.isArray(style) ? style : [style]));
  if (typeof out.lineHeight === 'number') out.lineHeight = out.lineHeight + 'px';
  return out;
};
export const View = ({ children, style, testID }) => <div data-testid={testID} style={{ display: 'flex', flexDirection: 'column', boxSizing: 'border-box', ...flat(style) }}>{children}</div>;
export const Surface = ({ children, style, testID, glass, borderRadius }) => <div data-testid={testID} data-glass={glass ? 'true' : undefined} style={{ display: 'flex', flexDirection: 'column', boxSizing: 'border-box', border: '1px solid #2a2d35', background: 'rgba(24,26,31,0.78)', ...(typeof borderRadius === 'number' ? { borderRadius } : {}), ...flat(style) }}>{children}</div>;
export const ScrollView = ({ children, style, contentContainerStyle, accessibilityLabel }) => <div aria-label={accessibilityLabel} style={{ display: 'flex', flexDirection: 'column', overflowY: 'auto', ...flat(style) }}><div style={{ display: 'flex', flexDirection: 'column', ...flat(contentContainerStyle) }}>{children}</div></div>;
export const Keyboard = { dismiss: () => {} };
export const Image = ({ source, style }) => <img src={source.uri} style={flat(style)} alt="" />;
export const Pressable = ({ children, onPress, disabled, accessibilityLabel, accessibilityRole, accessibilityState, testID, style }) => {
  const s = typeof style === 'function' ? style({ pressed: false }) : style;
  return <button type="button" data-testid={testID} role={accessibilityRole === 'radio' ? 'radio' : 'button'} aria-label={accessibilityLabel} aria-expanded={accessibilityState?.expanded} aria-checked={accessibilityState?.checked} aria-pressed={accessibilityState?.selected} disabled={disabled} onClick={onPress} style={{ display: 'flex', alignItems: 'center', border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', color: 'inherit', padding: 0, ...flat(s) }}>{children}</button>;
};
export const Text = ({ children, accessibilityRole, style }) => <span role={accessibilityRole} style={{ ...flat(style) }}>{children}</span>;
export const Icon = ({ name, size = 16, color }) => <span aria-hidden data-icon={name} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: size, height: size, fontSize: Math.max(10, size - 2), color: color ?? '#9aa0a6', fontFamily: 'monospace' }}>{({ scope: '◎', noProject: '◌', folder: '▤', changes: '⎇', down: '▾', next: '▸', check: '✓', lock: '🔒', lockOpen: '🔓', edit: '✎', skill: '✦', preview: '◉', add: '+', sandbox: '▣' })[name] ?? '•'}</span>;
export const Action = ({ label, onPress, disabled, secondary }) => <button type="button" disabled={disabled} onClick={onPress} style={{ padding: '10px 12px', borderRadius: 10, border: '1px solid #2b2d31', background: secondary ? '#1c1e22' : '#3b82f6', color: '#f3f4f6', fontSize: 13, cursor: 'pointer', textAlign: 'left' }}>{label}</button>;
export const SearchField = ({ label, value, onChangeText, placeholder }) => <input aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChangeText(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 10, border: '1px solid #2b2d31', background: '#141518', color: '#f3f4f6', fontSize: 13 }} />;
export const Sheet = ({ title, children, onClose, headerAction }) => (
  <div role="dialog" aria-label={title} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 50 }}>
    <div style={{ width: '100%', maxHeight: '80vh', overflowY: 'auto', background: '#181a1f', borderTopLeftRadius: 20, borderTopRightRadius: 20, borderTop: '1px solid #2c2f36', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <strong style={{ fontSize: 15, color: '#f3f4f6' }}>{title}</strong>
        <div style={{ display: 'flex', gap: 8 }}>
          {headerAction && <button type="button" aria-label={headerAction.label} onClick={headerAction.onPress} style={{ background: '#262930', color: '#f3f4f6', border: 'none', borderRadius: 8, padding: '6px 10px' }}>+</button>}
          <button type="button" onClick={onClose} style={{ background: '#262930', color: '#f3f4f6', border: 'none', borderRadius: 8, padding: '6px 10px' }}>Done</button>
        </div>
      </div>
      {children}
    </div>
  </div>
);
export const useTheme = () => ({
  highContrast: false,
  colors: { background: '#0e1013', surface: '#181a1f', elevated: '#1f2229', border: '#2a2d35', text: '#f3f4f6', muted: '#9ca3af', accent: '#60a5fa', selection: 'rgba(96,165,250,0.14)', onSaturated: '#fff', warning: '#f59e0b', error: '#ef4444' },
  styles: {
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    text: { color: '#f3f4f6', fontSize: 14 },
    muted: { color: '#9ca3af', fontSize: 12 },
    error: { color: '#ef4444', fontSize: 12 },
  },
});
`

const mobileBuilt = await build({
  stdin: {
    resolveDir: root + 'apps/mobile/',
    loader: 'tsx',
    contents: `
      import { useRef, useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { defaultTaskHarness, permissionPolicyLabel } from '@dovo/protocol';
      import { TaskEmptyState } from './src/tasks/creation/task-empty-state';
      import { FolderPicker } from './src/tasks/creation/folder-picker';
      import { StartThreadDetailsDrawer } from './src/tasks/creation/start-thread-details-drawer';
      import { PermissionsSheet } from './src/tasks/composer/permissions-sheet';
      import { ThreadSandboxSheet } from './src/tasks/detail/thread-sandbox';

      const repos = [
        { id: 'scratch', name: 'No Project', kind: 'scratch', path: '/scratch', branch: '' },
        { id: 'dovo-studio', name: 'dovo-studio', path: '/dev/dovo-studio', branch: 'main', organization: 'Dovo', gitIdentity: 'github.com/dovo/studio' },
        { id: 'bean', name: 'bean', path: '/dev/bean', branch: 'feat/ui', organization: 'Apps', gitIdentity: 'github.com/team/bean' },
        { id: 'milence', name: 'milence-core', path: '/dev/milence', branch: 'develop', organization: 'Client', gitIdentity: 'github.com/client/milence' },
      ];
      const now = Date.now();
      const historyTasks = [
        { id: 't1', repositoryId: 'dovo-studio', status: 'completed', updatedAt: new Date(now - 60000).toISOString() },
        { id: 't2', repositoryId: 'dovo-studio', status: 'completed', updatedAt: new Date(now - 120000).toISOString() },
        { id: 't3', repositoryId: 'bean', status: 'completed', updatedAt: new Date(now - 180000).toISOString() },
      ];
      const snapshot = {
        autoProjectSelectionEnabled: true,
        containerSandboxSupported: true,
        permissionPolicySupported: true,
        defaults: {},
        workspace: { repositories: repos, tasks: historyTasks, agents: [] },
      };
      const overviews = [
        { profile: { id: 'cod', name: 'cod', nameIsCustom: true, connection: { address: 'http://cod', token: 't' } }, connected: true, snapshot },
        { profile: { id: 'mac', name: 'mac-mini', nameIsCustom: true, connection: { address: 'http://mac', token: 't' } }, connected: true, snapshot },
      ];
      window.runtime = { connected: true, activeId: 'cod', overviews, profile: overviews[0].profile, snapshot };

      function MobileApp() {
        const [repoId, setRepoId] = useState('scratch');
        const [autoProject, setAutoProject] = useState(false);
        const [focused, setFocused] = useState(false);
        const [draft, setDraft] = useState('Keep mobile draft safe');
        const [sandboxMode, setSandboxMode] = useState('off');
        const [agent, setAgent] = useState({ ...defaultTaskHarness('codex'), id: 'a1', name: 'Codex', model: 'gpt-6.1-sol', reasoning: 'high', permission: 'workspace-write' });
        const [permOpen, setPermOpen] = useState(false);
        const [sandboxOpen, setSandboxOpen] = useState(false);
        const openServersRef = useRef(null);
        window.setFocused = setFocused;
        window.state = { repoId, autoProject, draft, permission: agent.permission, sandboxMode };

        const repository = repos.find((r) => r.id === repoId);
        const task = {
          id: 'draft-1', title: 'New thread', repositoryId: repoId, agentId: '', status: 'draft',
          createdAt: '', messages: [], files: [], draft, example: false,
          autoProject: autoProject || undefined,
          containerSandbox: { mode: sandboxMode },
        };

        return (
          <div style={{ width: 390, height: 844, background: '#0e1013', color: '#f3f4f6', fontFamily: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 14, boxSizing: 'border-box', overflow: 'hidden' }}>
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <TaskEmptyState
                startModes={
                  <FolderPicker
                    prominent={false}
                    repositories={repos}
                    value={repoId}
                    autoProject={autoProject}
                    openServersRef={openServersRef}
                    onAuto={async () => { setAutoProject(true); setRepoId('scratch'); }}
                    onChange={(id, _r, _rt, preserve) => { if (!preserve) setAutoProject(false); setRepoId(id); }}
                    renderControls={(_project, _server, scope) => (
                      <div style={{ width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                        {scope}
                        <div data-testid="Start thread runtime controls" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                          <button type="button" aria-label="Task server" onClick={() => openServersRef.current?.()} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minHeight: 34, padding: '0 12px', borderRadius: 999, border: '1px solid #2a2d35', background: '#181a1f', color: '#9ca3af', fontSize: 12, fontWeight: 500, cursor: 'pointer' }}>
                            🖥 cod ▾
                          </button>
                          <button type="button" aria-label="Container sandbox" onClick={() => setSandboxOpen(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minHeight: 34, padding: '0 12px', borderRadius: 999, border: '1px solid #2a2d35', background: '#181a1f', color: sandboxMode === 'mise' ? '#60a5fa' : '#9ca3af', fontSize: 12, fontWeight: 500, cursor: 'pointer' }}>
                            {sandboxMode === 'mise' ? '▣ Sandbox ▾' : '🖥 Host ▾'}
                          </button>
                        </div>
                      </div>
                    )}
                  />
                }
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <FolderPicker
                prominent={false}
                repositories={repos}
                value={repoId}
                autoProject={autoProject}
                onAuto={async () => { setAutoProject(true); setRepoId('scratch'); }}
                onChange={(id, _r, _rt, preserve) => { if (!preserve) setAutoProject(false); setRepoId(id); }}
                renderControls={(project) => (
                  <StartThreadDetailsDrawer
                    task={task}
                    repository={repository}
                    snapshot={snapshot}
                    connected={true}
                    focused={focused}
                    busy={false}
                    hasGit={Boolean(repository && !repository.kind)}
                    checkoutLabel={'Local checkout · ' + (repository?.branch || 'main')}
                    permissionLabel={permissionPolicyLabel(agent)}
                    projectControl={project}
                    onOpenLinkProjects={() => {}}
                    onOpenCheckout={() => {}}
                    onOpenPermissions={() => setPermOpen(true)}
                    onChangeAutoExecution={() => {}}
                  />
                )}
              />
              <div data-testid="Composer input surface" style={{ borderRadius: 20, border: '1px solid #2a2d35', background: '#181a1f', padding: '12px 14px 8px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <input
                  aria-label="Mobile prompt"
                  value={draft}
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  onChange={(e) => setDraft(e.target.value)}
                  style={{ background: 'transparent', border: 'none', color: '#f3f4f6', fontSize: 15, outline: 'none' }}
                />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ color: '#9ca3af', fontSize: 18 }}>+</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ color: '#9ca3af', fontSize: 13 }}>mic</span>
                    <span style={{ width: 32, height: 32, borderRadius: 16, background: '#60a5fa', color: '#0e1013', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700 }}>↑</span>
                  </div>
                </div>
              </div>
              <div data-testid="Composer AI tray" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 40, padding: '2px 4px', fontSize: 12.5 }}>
                <span style={{ color: '#f3f4f6', fontWeight: 500 }}>6.1 Sol <span style={{ color: '#9ca3af', fontWeight: 400 }}>High</span></span>
                <button type="button" aria-label="Configure thread permissions" onClick={() => setPermOpen(true)} style={{ background: 'transparent', border: 'none', color: agent.permission === 'full-access' ? '#f59e0b' : '#9ca3af', fontSize: 12, fontWeight: 500, cursor: 'pointer' }}>
                  {permissionPolicyLabel(agent)}
                </button>
              </div>
            </div>
            {permOpen && (
              <PermissionsSheet
                task={task}
                agent={agent}
                agents={[]}
                sandboxed={sandboxMode === 'mise'}
                permissionPolicySupported={true}
                disabled={false}
                onChange={(next) => setAgent(next)}
                onClose={() => setPermOpen(false)}
              />
            )}
            {sandboxOpen && (
              <ThreadSandboxSheet
                task={task}
                disabled={false}
                onChange={(v) => setSandboxMode(v.mode)}
                onClose={() => setSandboxOpen(false)}
              />
            )}
          </div>
        );
      }
      createRoot(document.getElementById('app')).render(<MobileApp />);
    `,
  },
  plugins: [
    {
      name: 'mobile-r4-env',
      setup(builder) {
        const mocks = {
          'react-native': mobileControls,
          'expo-router': `export const router = { push: () => {} };`,
          '../../ui/content/text': mobileControls,
          '../../ui/controls/action': mobileControls,
          '../../ui/controls/icon': mobileControls,
          '../controls/icon': mobileControls,
          '../../ui/controls/field': mobileControls,
          '../../ui/layout/sheet': mobileControls,
          '../../ui/layout/surface': mobileControls,
          '../../ui/theme': mobileControls,
          '../ui/content/text': mobileControls,
          '../ui/controls/icon': mobileControls,
          '../ui/controls/choice': `export const Choice = () => null;`,
          '../ui/theme': mobileControls,
          '../../ui/content/runtime-icon': `export const RuntimeIcon = () => <span aria-hidden>🖥</span>;`,
          '../../runtime/state/application-state': `export { useState as useApplicationState } from 'react';`,
          '../../runtime/connection/provider': `export const useRuntime = () => window.runtime; export const RuntimeScope = ({ children }) => children;`,
          '../../runtime/connection/selector': `export const useSelectedRuntime = (_provider, select) => select(window.runtime);`,
          '../../scm/connections/project-transfer': `export const ProjectTransferDialog = () => null;`,
          '../../screens/repositories': `export const AddProject = () => null;`,
          '../composer/native-composer-input': `export const dismissComposerKeyboard = () => {};`,
          '../../agents/use-harness-availability': `export const useHarnessAvailability = () => ({ claudeAutoLimits: new Map(), available: new Set(['harness:codex']), loading: false });`,
          '../../agents/permission-policy-controls': `export const PermissionPolicyControls = () => <div style={{ color: '#9ca3af', fontSize: 12 }}>Approval policy & Sandbox overrides</div>; export const permissionPolicyUIIssue = () => undefined;`,
        }
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'mobile-r4-env' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'mobile-r4-env' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: root + 'apps/mobile/',
        }))
      },
    },
  ],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})

const browser = await chromium.launch({ headless: true })
try {
  // Desktop R4 verification
  const dPage = await browser.newPage({ viewport: { width: 1360, height: 840 } })
  const dErrors = []
  dPage.on('pageerror', (err) => {
    console.error('[desktop pageerror]', err.message)
    dErrors.push(err.message)
  })
  dPage.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[desktop console]', msg.text())
  })
  await dPage.route('http://dovo.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html class="dark" data-theme="dark" data-polarity="dark" data-polarity-base="dark" data-theme-palette="dovo" data-material="solid" data-skin="none" data-density="comfortable" data-high-contrast="false"><body style="margin:0"><div id="app"></div></body></html>',
    }),
  )
  await dPage.route('**/*.woff2', (route) =>
    route.fulfill({
      contentType: 'font/woff2',
      path:
        root +
        'apps/desktop/dist/assets/' +
        new URL(route.request().url()).pathname.split('/').at(-1),
    }),
  )
  await dPage.goto('http://dovo.test/')
  await dPage.addStyleTag({ content: desktopCss })
  await dPage.addScriptTag({ content: desktopBuilt.outputFiles[0].text })

  await dPage.getByRole('textbox', { name: 'Message thread' }).waitFor()
  assert.equal(await dPage.locator('.startup-project-list').count(), 0)
  assert.equal(await dPage.getByRole('group', { name: 'Quick project picks' }).count(), 0)
  await dPage.locator('[data-composer-above]').waitFor()
  const scopePicker = dPage
    .locator('[data-composer-above]')
    .getByRole('group', { name: 'Project scope', exact: true })
  await scopePicker.waitFor()
  const aboveProjectBtn = scopePicker.getByRole('button', { name: 'Thread project', exact: true })
  const autoScopeBtn = scopePicker.getByRole('button', { name: 'Start in Scope', exact: true })
  const noProjectBtn = scopePicker.getByRole('button', {
    name: 'Start without a project',
    exact: true,
  })
  assert.equal(await noProjectBtn.getAttribute('aria-pressed'), 'true')
  assert.equal(await autoScopeBtn.getAttribute('aria-pressed'), 'false')
  assert.equal(await aboveProjectBtn.getAttribute('aria-pressed'), 'false')
  await dPage.locator('[data-composer-below]').waitFor()
  assert.equal(
    await dPage.getByRole('complementary', { name: 'Thread info', exact: true }).count(),
    0,
  )
  assert.equal(
    await dPage
      .locator('[data-composer-above]')
      .getByRole('button', { name: 'Thread info', exact: true })
      .count(),
    0,
  )
  assert.equal(
    await dPage
      .locator('[data-composer-above]')
      .getByRole('button', { name: 'Thread server', exact: true })
      .count(),
    0,
  )
  assert.equal(
    await dPage
      .locator('[data-composer-above]')
      .getByRole('button', { name: 'Container sandbox', exact: true })
      .count(),
    0,
  )
  await dPage
    .locator('[data-composer-below]')
    .getByRole('button', { name: 'Thread server', exact: true })
    .waitFor()
  await dPage
    .locator('[data-composer-below]')
    .getByRole('button', { name: 'Container sandbox', exact: true })
    .waitFor()
  const dAboveBox = await dPage.locator('[data-composer-above]').boundingBox()
  const dComposerBox = await dPage.locator('.studio-composer').boundingBox()
  const dBelowBox = await dPage.locator('[data-composer-below]').boundingBox()
  const dRadii = await dPage.locator('.studio-composer').evaluate((el) => {
    const s = getComputedStyle(el)
    return [
      parseFloat(s.borderTopLeftRadius),
      parseFloat(s.borderTopRightRadius),
      parseFloat(s.borderBottomRightRadius),
      parseFloat(s.borderBottomLeftRadius),
    ]
  })
  assert.ok(
    dRadii.every((r) => r >= 16),
    'Desktop composer keeps all four rounded corners: ' + JSON.stringify(dRadii),
  )
  assert.ok(
    dAboveBox.y + dAboveBox.height <= dComposerBox.y + 1,
    'Desktop project rail sits above the rounded composer',
  )
  assert.ok(
    dBelowBox.y >= dComposerBox.y + dComposerBox.height - 1,
    'Desktop model and access tray sits beneath the rounded composer',
  )
  if (outDir) await dPage.screenshot({ path: outDir + '/desktop-r4-default-dark.png' })

  await autoScopeBtn.click()
  assert.equal(await autoScopeBtn.getAttribute('aria-pressed'), 'true')
  assert.equal(await noProjectBtn.getAttribute('aria-pressed'), 'false')
  if (outDir) await dPage.screenshot({ path: outDir + '/desktop-r4-auto-dark.png' })

  await noProjectBtn.click()
  assert.equal(await noProjectBtn.getAttribute('aria-pressed'), 'true')

  const permBtn = dPage
    .locator('[data-composer-below]')
    .getByRole('button', { name: 'Configure thread permissions', exact: true })
  await permBtn.click()
  await dPage.locator('[role=menuitemradio][data-value=full-access]').waitFor()
  if (outDir) await dPage.screenshot({ path: outDir + '/desktop-r4-permissions-dark.png' })
  await dPage.locator('[role=menuitemradio][data-value=full-access]').click()
  assert.match(await permBtn.innerText(), /Full access/i)

  await aboveProjectBtn.click()
  const dialog = dPage.getByRole('dialog', { name: 'Choose a project', exact: true })
  await dialog.waitFor()
  assert.equal(await dialog.getByRole('heading', { name: 'Dovo' }).count(), 0)
  await dialog.getByRole('button', { name: 'Sort projects', exact: true }).click()
  await dialog.getByRole('heading', { name: 'Dovo', exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'dovo-studio', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await aboveProjectBtn.getAttribute('aria-pressed'), 'true')
  assert.match(await aboveProjectBtn.innerText(), /dovo-studio/)
  if (outDir) await dPage.screenshot({ path: outDir + '/desktop-r4-project-selected-dark.png' })

  const surface = dPage.locator('.studio-composer')
  const rail = dPage.locator('[data-composer-above]')
  const tray = dPage.locator('[data-composer-below]')
  const destination = rail.locator('.startup-destination')
  const runtimeControls = tray.locator('.startup-runtime-controls')
  async function checkLayout(width, scope) {
    const composerBox = await surface.boundingBox()
    const destBox = await destination.boundingBox()
    const runtimeBox = await runtimeControls.boundingBox()
    assert.ok(
      destBox.y + destBox.height <= composerBox.y + 1,
      scope + ' checkout strip must sit above composer at ' + width,
    )
    assert.ok(
      runtimeBox.y >= composerBox.y + composerBox.height - 1,
      scope + ' runtime and sandbox controls must sit below composer at ' + width,
    )
    for (const row of [rail, destination, tray, runtimeControls]) {
      assert.ok(
        await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        scope + ' overflow in ' + row + ' at ' + width,
      )
    }
    return composerBox.y
  }
  assert.equal(
    await dPage.getByRole('complementary', { name: 'Thread info', exact: true }).count(),
    0,
  )
  assert.equal(await rail.getByRole('button', { name: 'Thread info', exact: true }).count(), 0)
  await runtimeControls.getByRole('button', { name: 'Thread server', exact: true }).waitFor()
  await runtimeControls.getByRole('button', { name: 'Container sandbox', exact: true }).waitFor()
  for (const width of [1440, 1100, 900, 640, 390, 320]) {
    await dPage.setViewportSize({ width, height: 840 })
    const projectY = await checkLayout(width, 'Project')
    if (outDir) await dPage.screenshot({ path: outDir + '/desktop-project-' + width + '.png' })
    await autoScopeBtn.click()
    await destination.getByRole('button', { name: 'Scope checkout' }).waitFor()
    assert.ok(
      Math.abs((await checkLayout(width, 'Auto')) - projectY) < 1,
      'Auto moved composer at ' + width,
    )
    await noProjectBtn.click()
    await destination.getByRole('button', { name: 'Link projects' }).waitFor()
    assert.ok(
      Math.abs((await checkLayout(width, 'No project')) - projectY) < 1,
      'No project moved composer at ' + width,
    )
    await aboveProjectBtn.click()
    await dialog.getByRole('button', { name: 'dovo-studio', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await destination.getByRole('button', { name: 'Working directory' }).waitFor()
    assert.ok(
      Math.abs((await checkLayout(width, 'Project')) - projectY) < 1,
      'Project moved composer at ' + width,
    )
  }
  await dPage.setViewportSize({ width: 1360, height: 840 })

  await dPage.evaluate(() => {
    document.documentElement.classList.remove('dark')
    document.documentElement.dataset.theme = 'light'
    document.documentElement.dataset.polarity = 'light'
    document.documentElement.dataset.polarityBase = 'light'
  })
  await dPage.evaluate(() => new Promise((resolve) => setTimeout(resolve, 350)))
  if (outDir) await dPage.screenshot({ path: outDir + '/desktop-r4-project-selected-light.png' })
  assert.ok(await destination.getByRole('button', { name: 'Working directory' }).isEnabled())
  assert.ok(
    await runtimeControls.getByRole('button', { name: 'Thread server', exact: true }).isEnabled(),
  )
  assert.ok(
    await runtimeControls
      .getByRole('button', { name: 'Container sandbox', exact: true })
      .isEnabled(),
  )
  assert.deepEqual(dErrors, [])

  // Mobile R4-M4 verification
  const mPage = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const mErrors = []
  mPage.on('pageerror', (err) => mErrors.push(err.message))
  await mPage.setContent('<body style="margin:0;background:#0e1013"><div id="app"></div></body>')
  await mPage.addScriptTag({ content: mobileBuilt.outputFiles[0].text })

  const drawerToggle = mPage.getByTestId('Start thread details toggle')
  await drawerToggle.waitFor()
  assert.equal(await drawerToggle.getAttribute('aria-expanded'), 'false')
  assert.doesNotMatch(await drawerToggle.innerText(), /\bcod\b|Sandbox/i)
  const mScope = mPage.getByTestId('Thread scope')
  const mRuntimeControls = mPage.getByTestId('Start thread runtime controls')
  const mTray = mPage.getByTestId('Composer AI tray')
  await mScope.waitFor()
  assert.equal(await mScope.getAttribute('data-glass'), 'true')
  await mRuntimeControls.waitFor()
  await mTray.waitFor()
  await mRuntimeControls.getByRole('button', { name: 'Task server', exact: true }).waitFor()
  await mRuntimeControls.getByRole('button', { name: 'Container sandbox', exact: true }).waitFor()
  assert.equal(await mTray.getByRole('button', { name: 'Task server', exact: true }).count(), 0)
  assert.equal(
    await mTray.getByRole('button', { name: 'Container sandbox', exact: true }).count(),
    0,
  )
  const mScopeBox = await mScope.boundingBox()
  const mRuntimeBox = await mRuntimeControls.boundingBox()
  const mDrawerBox = await mPage.getByTestId('Start thread details drawer').boundingBox()
  const mSurfaceBox = await mPage.getByTestId('Composer input surface').boundingBox()
  const mTrayBox = await mTray.boundingBox()
  assert.ok(
    mRuntimeBox.y >= mScopeBox.y + mScopeBox.height - 1,
    'Mobile server and sandbox controls sit beneath the glass scope bar',
  )
  assert.ok(
    mDrawerBox.y + mDrawerBox.height <= mSurfaceBox.y + 1,
    'Mobile project drawer sits above the rounded composer',
  )
  assert.ok(
    mTrayBox.y >= mSurfaceBox.y + mSurfaceBox.height - 1,
    'Mobile model and access rail sits beneath the rounded composer',
  )
  if (outDir) await mPage.screenshot({ path: outDir + '/mobile-r4-m4-collapsed.png' })

  await mRuntimeControls.getByRole('button', { name: 'Container sandbox', exact: true }).click()
  const sandboxSheet = mPage.getByRole('dialog', { name: 'Environment', exact: true })
  await sandboxSheet.waitFor()
  if (outDir) await mPage.screenshot({ path: outDir + '/mobile-r4-m4-sandbox.png' })
  await sandboxSheet.getByRole('radio', { name: 'Mise sandbox', exact: true }).click()
  await sandboxSheet.waitFor({ state: 'hidden' })
  assert.equal(await mPage.evaluate(() => window.state.sandboxMode), 'mise')
  assert.equal(await mPage.evaluate(() => window.state.draft), 'Keep mobile draft safe')

  await mRuntimeControls.getByRole('button', { name: 'Task server', exact: true }).click()
  const serverSheet = mPage.getByRole('dialog', { name: 'Server', exact: true })
  await serverSheet.waitFor()
  await serverSheet.getByRole('button', { name: 'Done', exact: true }).click()
  await serverSheet.waitFor({ state: 'hidden' })

  await drawerToggle.click()
  assert.equal(await drawerToggle.getAttribute('aria-expanded'), 'true')
  if (outDir) await mPage.screenshot({ path: outDir + '/mobile-r4-m4-expanded.png' })

  await mPage.getByRole('button', { name: 'Folder', exact: true }).click()
  const sheet = mPage.getByRole('dialog', { name: 'Project', exact: true })
  await sheet.waitFor()
  assert.equal(await sheet.getByText('Dovo', { exact: true }).count(), 0)
  await sheet.getByRole('button', { name: 'Sort projects', exact: true }).click()
  await sheet.getByText('Dovo', { exact: true }).waitFor()
  await sheet.getByRole('button', { name: 'dovo-studio', exact: true }).click()
  await sheet.waitFor({ state: 'hidden' })
  assert.equal(await mPage.evaluate(() => window.state.repoId), 'dovo-studio')
  assert.equal(await mPage.evaluate(() => window.state.draft), 'Keep mobile draft safe')

  await mPage.getByRole('textbox', { name: 'Mobile prompt' }).focus()
  await mPage.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="Start thread details toggle"]')
        ?.getAttribute('aria-expanded') === 'false',
  )

  await mPage
    .getByTestId('Composer AI tray')
    .getByRole('button', { name: 'Configure thread permissions', exact: true })
    .click()
  const permSheet = mPage.getByRole('dialog', { name: 'Permissions', exact: true })
  await permSheet.waitFor()
  if (outDir) await mPage.screenshot({ path: outDir + '/mobile-r4-m4-permissions.png' })
  await permSheet.getByRole('radio', { name: 'Full access', exact: true }).click()
  assert.equal(await mPage.evaluate(() => window.state.permission), 'full-access')

  assert.deepEqual(mErrors, [])
  console.log(
    'Desktop R4 & Mobile R4-M4 verification: scope and environment above composer, model and permissions below, Popular/A-Z sort, mobile docked drawer auto-collapse, and draft preservation passed.',
  )
} finally {
  await browser.close()
}
