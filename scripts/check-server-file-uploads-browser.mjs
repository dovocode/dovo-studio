import assert from 'node:assert/strict'
import { build } from 'esbuild'
import http from 'node:http'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('../', import.meta.url))
const desktopCss = readdirSync(root + 'apps/desktop/dist/assets')
  .filter((file) => /^index-.*\.css$/.test(file))
  .map((file) => readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'))
  .join('\n')

const uploads = []
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<!doctype html><html class="dark"><body><div id="app"></div></body></html>')
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/tasks/files/upload') {
    assert.equal(req.headers.authorization, 'Bearer test-upload-token')
    const taskId = url.searchParams.get('taskId') ?? ''
    const name = url.searchParams.get('name') ?? ''
    const id = url.searchParams.get('id') ?? 'upload-1'
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
    })
    req.on('end', () => {
      const path = `/home/dovo/.dovo/uploads/${taskId}/${id}/${name}`
      uploads.push({ taskId, name, id, size, path })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ id, name, path, size }))
    })
    return
  }
  res.writeHead(404)
  res.end('Not found')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port

const built = await build({
  stdin: {
    resolveDir: root + 'packages/extension-tasks/',
    loader: 'tsx',
    contents: `
      import { useState, useSyncExternalStore } from 'react';
      import { createRoot } from 'react-dom/client';
      import { WorkspaceHarness, createTask, defaultTaskHarness } from '@dovo/studio-core';
      import { TooltipProvider } from '@dovo/studio-ui';
      import { Composer } from './src/chat/composer/composer';

      const repos = [
        { id: 'repo-1', name: 'dovo-studio', path: '/dev/dovo-studio', branch: 'main' },
      ];
      const defaultHarness = { ...defaultTaskHarness('codex'), model: 'gpt-6.1-sol', reasoning: 'high', permission: 'workspace-write' };
      const initialTask = createTask({
        title: 'Server upload test',
        objective: '',
        agentId: '',
        repositoryId: 'repo-1',
        harness: defaultHarness,
      });

      function App() {
        const [workspace, setWorkspace] = useState({
          tasks: [initialTask],
          repositories: repos,
          agents: [],
          skills: [],
          mcpServers: [],
        });
        const [supported, setSupported] = useState(true);
        window.setServerUploadsSupported = setSupported;
        window.requests = [];
        const task = workspace.tasks[0];
        const snapshot = {
          workspace,
          runtimeHost: 'cod',
          runtimeIcon: 'server',
          owner: true,
          defaults: { harness: defaultHarness },
          questions: [],
          runs: [],
          approvals: [],
          serverFileUploadsSupported: supported ? true : undefined,
        };
        const connection = { address: 'http://127.0.0.1:${port}', token: 'test-upload-token' };
        const value = {
          workspace,
          setWorkspace,
          request: async (path, input) => {
            window.requests.push({ path, input });
            return { ok: true };
          },
          flush: async () => {},
          connected: true,
          activeRuntimeId: 'cod',
          connection,
          snapshot,
          runtimes: [{ profile: { id: 'cod', name: 'cod', connection }, connected: true, snapshot }],
          runtimeRegistry: { profiles: [{ id: 'cod', name: 'cod', connection }], activeId: 'cod' },
          switchRuntime: async () => {},
        };
        return (
          <TooltipProvider>
            <WorkspaceHarness value={value}>
              <div style={{ padding: 24 }}>
                <Composer task={task} onPending={() => {}} />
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
      name: 'upload-browser-env',
      setup(builder) {
        const mocks = {
          '@dovo/studio-core': `
            import { createContext, useContext } from 'react';
            export * from '../protocol/src/index';
            export * from '../studio-core/src/skins';
            export { createTask, updateTask } from '../studio-core/src/workspace/actions';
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
            export const useResolvedTheme = () => 'dark';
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
          './harness-catalog': `export const useHarnessCatalog = () => ({ loading: false, error: '', catalog: { models: [{ id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol', isDefault: true, defaultReasoning: 'high', reasoning: [{ id: 'high', name: 'High' }] }], reasoning: [] } });`,
          './use-harness-availability': `export const useHarnessAvailability = () => ({ claudeAutoLimits: new Map(), available: new Set(['harness:codex']), loaded: true, loading: false, error: '', sandboxNotes: [], refresh: () => {} });`,
          '@dovo/extension-scm/project-transfer': `export const ProjectTransferDialog = () => null;`,
          '@dovo/extension-scm/repository-dialog': `export const RepositoryDialog = () => null;`,
          '../../dialogs/harness-dialog': `export const HarnessDialog = () => null;`,
          '../../dialogs/saved-prompts-dialog': `export const SavedPromptsDialog = () => null;`,
          './composer-editor': `import { useSyncExternalStore } from 'react'; export const ComposerEditor = ({ controller, placeholder, input }) => { const text = useSyncExternalStore(controller.subscribe, () => controller.text); return <textarea ref={input} aria-label="Message thread" placeholder={placeholder} value={text} onChange={(e) => controller.update(e.target.value)} />; };`,
        }
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'upload-browser-env' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'upload-browser-env' }, ({ path }) => ({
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

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (err) => {
    console.error('[pageerror]', err.message)
    errors.push(err.message)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[console]', msg.text())
  })
  await page.goto(`http://127.0.0.1:${port}/`)
  await page.addStyleTag({ content: desktopCss })
  await page.addScriptTag({ content: built.outputFiles[0].text })

  const textbox = page.getByRole('textbox', { name: 'Message thread' })
  await textbox.waitFor()

  // 1. Auto-route a > 5 MB file chosen in the normal attachment input to server upload + @file reference.
  const largeBuffer = Buffer.alloc(6 * 1024 * 1024, 0x41)
  await page.locator('input[aria-label="Choose attachments"]').setInputFiles({
    name: 'big dataset.bin',
    mimeType: 'application/octet-stream',
    buffer: largeBuffer,
  })
  await page.waitForFunction(() =>
    document.querySelector('textarea[aria-label="Message thread"]')?.value.includes('@file:'),
  )
  const afterLarge = await textbox.inputValue()
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].size, largeBuffer.length)
  assert.equal(uploads[0].name, 'big dataset.bin')
  assert.match(afterLarge, /@file:"\/home\/dovo\/\.dovo\/uploads\/[^"]+\/big dataset\.bin" /)
  assert.equal(
    await page.evaluate(() => window.requests.some((r) => r.path === '/api/attachments/upload')),
    false,
    'Large file should not hit base64 inline attachment upload',
  )

  // 2. Explicit "Upload file to server" menu action uploads a small file as a local path reference.
  await page.getByRole('button', { name: 'More composer actions', exact: true }).click()
  const explicitBtn = page.getByRole('button', { name: /Upload file to server/i })
  await explicitBtn.waitFor()
  assert.equal(await explicitBtn.isEnabled(), true)
  const smallBuffer = Buffer.from('small server file contents')
  await page.locator('input[aria-label="Choose files to upload to server"]').setInputFiles({
    name: 'notes.log',
    mimeType: 'text/plain',
    buffer: smallBuffer,
  })
  await page.waitForFunction(() =>
    document.querySelector('textarea[aria-label="Message thread"]')?.value.includes('notes.log'),
  )
  assert.equal(uploads.length, 2)
  assert.equal(uploads[1].name, 'notes.log')
  assert.equal(uploads[1].size, smallBuffer.length)
  const afterExplicit = await textbox.inputValue()
  assert.match(afterExplicit, /@file:\/home\/dovo\/\.dovo\/uploads\/[^\s]+\/notes\.log /)

  // 3. Older runtime fallback when serverFileUploadsSupported is missing.
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.setServerUploadsSupported(false))
  await page.getByRole('button', { name: 'More composer actions', exact: true }).click()
  const disabledBtn = page.getByRole('button', { name: /Upload file to server/i })
  await disabledBtn.waitFor()
  assert.equal(await disabledBtn.isDisabled(), true)
  assert.match(await disabledBtn.innerText(), /Update this computer’s runtime to enable/)
  await page.keyboard.press('Escape')

  await page.locator('input[aria-label="Choose attachments"]').setInputFiles({
    name: 'too-big-legacy.bin',
    mimeType: 'application/octet-stream',
    buffer: largeBuffer,
  })
  const alert = page.getByRole('alert')
  await alert.waitFor()
  assert.match(await alert.innerText(), /Update this computer’s runtime/i)
  assert.equal(uploads.length, 2, 'Older runtime should not attempt server upload')

  assert.deepEqual(errors, [])
  console.log(
    'Desktop server file uploads: >5 MB auto-routing, explicit server upload action, @file path insertion, and older-runtime fallback passed.',
  )
} finally {
  await browser.close()
  await new Promise((resolve) => server.close(resolve))
}
