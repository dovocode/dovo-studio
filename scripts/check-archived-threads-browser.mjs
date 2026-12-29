import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const resolveDir = root + 'packages/studio-ui/'

const built = await bundleBrowser(
  {
    stdin: {
      resolveDir,
      loader: 'tsx',
      contents: `
        import { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import ArchivedTasksView from '../extension-tasks/src/list/archived-view';

        const makeProfile = (id, name) => ({
          id,
          name,
          connection: { address: 'http://' + id + '.local', token: 'token-' + id },
        });
        const modernProfile = makeProfile('modern', 'Studio Mac');
        const legacyProfile = makeProfile('legacy', 'Older Linux');
        const offlineProfile = makeProfile('offline', 'Offline Laptop');

        const initialRuntimes = [
          {
            profile: modernProfile,
            connected: true,
            snapshot: {
              runtimeName: 'Studio Mac',
              worktreeDeletionOverrideSupported: true,
              workspace: {
                repositories: [{ id: 'repo-1', name: 'Dovo' }],
                tasks: [
                  {
                    id: 'modern-1',
                    title: 'Fix archived cleanup',
                    repositoryId: 'repo-1',
                    status: 'completed',
                    archivedAt: '2026-12-08T10:00:00.000Z',
                  },
                  {
                    id: 'modern-moved',
                    title: 'Transferred thread',
                    repositoryId: 'repo-1',
                    status: 'completed',
                    archivedAt: '2026-12-07T10:00:00.000Z',
                    machineHandoff: { id: 'transfer-1', state: 'moved', peerName: 'Older Linux' },
                  },
                  {
                    id: 'modern-2',
                    title: 'Retryable thread',
                    repositoryId: 'repo-1',
                    status: 'completed',
                    archivedAt: '2026-12-06T10:00:00.000Z',
                  },
                  {
                    id: 'modern-bulk',
                    title: 'Modern bulk thread',
                    repositoryId: 'repo-1',
                    status: 'completed',
                    archivedAt: '2026-12-05T12:00:00.000Z',
                  },
                ],
              },
            },
          },
          {
            profile: legacyProfile,
            connected: true,
            snapshot: {
              runtimeName: 'Older Linux',
              workspace: {
                repositories: [{ id: 'repo-2', name: 'API' }],
                tasks: [
                  {
                    id: 'legacy-1',
                    title: 'Legacy archived thread',
                    repositoryId: 'repo-2',
                    status: 'completed',
                    archivedAt: '2026-12-05T10:00:00.000Z',
                  },
                  {
                    id: 'legacy-2',
                    title: 'Legacy bulk thread',
                    repositoryId: 'repo-2',
                    status: 'completed',
                    archivedAt: '2026-12-04T10:00:00.000Z',
                  },
                ],
              },
            },
          },
          {
            profile: offlineProfile,
            connected: false,
            snapshot: {
              runtimeName: 'Offline Laptop',
              worktreeDeletionOverrideSupported: true,
              workspace: {
                repositories: [{ id: 'repo-3', name: 'Notes' }],
                tasks: [
                  {
                    id: 'offline-1',
                    title: 'Offline archived thread',
                    repositoryId: 'repo-3',
                    status: 'completed',
                    archivedAt: '2026-12-03T10:00:00.000Z',
                  },
                ],
              },
            },
          },
        ];

        window.calls = [];
        window.refreshes = [];
        window.confirmDelete = true;
        window.failNextDelete = false;
        window.runtimeRemoveWorktreesDefault = true;

        function App() {
          const [runtimes, setRuntimes] = useState(initialRuntimes);
          window.store = {
            runtimes,
            activeRuntimeId: 'modern',
            connection: modernProfile.connection,
            connected: true,
            readRuntime: async (profile, path, input) => {
              window.calls.push({ runtimeId: profile.id, path, input });
              if (path === '/api/runtime/preferences/read') {
                return { removeWorktreesOnThreadDelete: window.runtimeRemoveWorktreesDefault };
              }
              if (path === '/api/tasks/lifecycle' && input.action === 'delete') {
                if (window.failNextDelete) {
                  window.failNextDelete = false;
                  throw new Error('Close this thread’s terminals before deleting it.');
                }
                setRuntimes((current) =>
                  current.map((entry) =>
                    entry.profile.id === profile.id
                      ? {
                          ...entry,
                          snapshot: {
                            ...entry.snapshot,
                            workspace: {
                              ...entry.snapshot.workspace,
                              tasks: entry.snapshot.workspace.tasks.filter((task) => task.id !== input.id),
                            },
                          },
                        }
                      : entry,
                  ),
                );
                return { ok: true };
              }
              if (path === '/api/tasks/lifecycle' && input.action === 'restore') {
                setRuntimes((current) =>
                  current.map((entry) =>
                    entry.profile.id === profile.id
                      ? {
                          ...entry,
                          snapshot: {
                            ...entry.snapshot,
                            workspace: {
                              ...entry.snapshot.workspace,
                              tasks: entry.snapshot.workspace.tasks.map((task) =>
                                task.id === input.id ? { ...task, archivedAt: undefined } : task,
                              ),
                            },
                          },
                        }
                      : entry,
                  ),
                );
                return { ok: true };
              }
              throw new Error('Unexpected call: ' + path);
            },
            refreshRuntime: async (profile) => {
              window.refreshes.push(profile.id);
            },
          };
          return <ArchivedTasksView />;
        }

        createRoot(document.getElementById('app')).render(<App />);
      `,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    {
      path: '@dovo/studio-core',
      contents: `
        export { responses } from '@dovo/protocol';
        export { useRuntimeSources } from '../studio-core/src/workspace/runtime-sources';
        export const useWorkspace = () => window.store;
        export const readAppPreferences = () => ({ confirmDelete: window.confirmDelete });
      `,
    },
    {
      path: './provider',
      importer: root + 'packages/studio-core/src/workspace/runtime-sources.ts',
      contents: `export const useWorkspace = () => window.store;`,
    },
    {
      path: '@dovo/studio-core/state',
      contents: `export { useState as useApplicationState } from 'react';`,
    },
    {
      path: '@dovo/studio-core/interface-language',
      contents: `export const useInterfaceText = () => (text) => text;`,
    },
    {
      path: '@dovo/studio-ui',
      contents: `
        export { Button } from './src/components/ui/button';
        export { Checkbox } from './src/components/ui/checkbox';
        export { Input } from './src/components/ui/input';
        export * from './src/components/ui/dialog';
        export const MessageResponse = ({ children }) => <p>{children}</p>;
        export const SettingsPage = ({ title, description, children }) => (
          <section>
            <h1>{title}</h1>
            <p>{description}</p>
            {children}
          </section>
        );
      `,
    },
  ],
)

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error(error.message)
  })
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })

  // Offline thread cannot be restored or deleted; moved thread cannot be restored but can be deleted.
  assert.equal(
    await page.getByRole('button', { name: 'Restore Offline archived thread' }).isDisabled(),
    true,
  )
  assert.equal(
    await page.getByRole('button', { name: 'Delete Offline archived thread' }).isDisabled(),
    true,
  )
  assert.equal(
    await page.getByRole('button', { name: 'Restore Transferred thread' }).isDisabled(),
    true,
  )
  assert.equal(
    await page.getByRole('button', { name: 'Delete Transferred thread' }).isDisabled(),
    false,
  )

  // Modern runtime delete with confirmation reads runtime worktree default and honors checkbox override.
  await page.getByRole('button', { name: 'Delete Fix archived cleanup' }).click()
  const singleDialog = page.getByRole('dialog', { name: 'Delete thread?' })
  await singleDialog.waitFor()
  const worktreeCheckbox = singleDialog.getByRole('checkbox')
  assert.equal(await worktreeCheckbox.getAttribute('aria-checked'), 'true')
  await worktreeCheckbox.click()
  assert.equal(await worktreeCheckbox.getAttribute('aria-checked'), 'false')
  await singleDialog.getByRole('button', { name: 'Delete thread' }).click()
  await singleDialog.waitFor({ state: 'hidden' })
  await page
    .getByRole('button', { name: 'Delete Fix archived cleanup' })
    .waitFor({ state: 'detached' })

  assert.deepEqual(await page.evaluate(() => window.calls), [
    { runtimeId: 'modern', path: '/api/runtime/preferences/read', input: {} },
    {
      runtimeId: 'modern',
      path: '/api/tasks/lifecycle',
      input: { id: 'modern-1', action: 'delete', removeWorktrees: false },
    },
  ])
  assert.deepEqual(await page.evaluate(() => window.refreshes), ['modern'])

  // Older runtime without worktreeDeletionOverrideSupported skips preference read and omits removeWorktrees.
  await page.evaluate(() => {
    window.calls = []
    window.refreshes = []
  })
  await page.getByRole('button', { name: 'Delete Legacy archived thread' }).click()
  await singleDialog.waitFor()
  assert.equal(await singleDialog.getByRole('checkbox').count(), 0)
  await singleDialog.getByRole('button', { name: 'Delete thread' }).click()
  await singleDialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.calls), [
    {
      runtimeId: 'legacy',
      path: '/api/tasks/lifecycle',
      input: { id: 'legacy-1', action: 'delete' },
    },
  ])
  assert.deepEqual(await page.evaluate(() => window.refreshes), ['legacy'])

  // Error handling keeps dialog open with alert and allows retry.
  await page.evaluate(() => {
    window.calls = []
    window.refreshes = []
    window.failNextDelete = true
    window.runtimeRemoveWorktreesDefault = false
  })
  await page.getByRole('button', { name: 'Delete Retryable thread' }).click()
  await singleDialog.waitFor()
  await singleDialog.getByRole('button', { name: 'Delete thread' }).click()
  assert.equal(
    await singleDialog.getByRole('alert').textContent(),
    'Close this thread’s terminals before deleting it.',
  )
  await singleDialog.getByRole('button', { name: 'Delete thread' }).click()
  await singleDialog.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Delete Retryable thread' }).waitFor({ state: 'detached' })

  // Direct delete when confirmDelete preference is disabled.
  await page.evaluate(() => {
    window.calls = []
    window.refreshes = []
    window.confirmDelete = false
  })
  await page.getByRole('button', { name: 'Delete Transferred thread' }).click()
  await page
    .getByRole('button', { name: 'Delete Transferred thread' })
    .waitFor({ state: 'detached' })
  assert.equal(await singleDialog.count(), 0)
  assert.deepEqual(await page.evaluate(() => window.calls), [
    {
      runtimeId: 'modern',
      path: '/api/tasks/lifecycle',
      input: { id: 'modern-moved', action: 'delete' },
    },
  ])

  // Bulk selection deletes remaining online archived threads across computers via confirmation dialog.
  await page.evaluate(() => {
    window.calls = []
    window.refreshes = []
    window.confirmDelete = true
  })
  await page.getByRole('button', { name: 'Select all' }).click()
  await page.getByRole('button', { name: 'Clear selection' }).waitFor()
  await page.getByRole('button', { name: 'Delete selected' }).click()
  const bulkDialog = page.getByRole('dialog', { name: 'Delete 2 archived threads?' })
  await bulkDialog.waitFor()
  await bulkDialog.getByRole('button', { name: 'Delete threads' }).click()
  await bulkDialog.waitFor({ state: 'hidden' })
  await page
    .getByRole('button', { name: 'Delete Modern bulk thread' })
    .waitFor({ state: 'detached' })
  await page
    .getByRole('button', { name: 'Delete Legacy bulk thread' })
    .waitFor({ state: 'detached' })
  assert.deepEqual(await page.evaluate(() => window.calls), [
    {
      runtimeId: 'modern',
      path: '/api/tasks/lifecycle',
      input: { id: 'modern-bulk', action: 'delete' },
    },
    {
      runtimeId: 'legacy',
      path: '/api/tasks/lifecycle',
      input: { id: 'legacy-2', action: 'delete' },
    },
  ])
  assert.deepEqual((await page.evaluate(() => window.refreshes)).sort(), ['legacy', 'modern'])

  // Verify mobile TaskRowMenu exposes Restore and Delete for archived threads on another computer.
  const mobileBuilt = await bundleBrowser(
    {
      stdin: {
        resolveDir: root + 'apps/mobile/src/tasks/list/',
        loader: 'tsx',
        contents: `
          import { useState } from 'react';
          import { createRoot } from 'react-dom/client';
          import { TaskRowMenu } from './task-row-menu';

          window.mobileActions = [];
          function MobileApp() {
            const [scenario, setScenario] = useState('remote-archived');
            window.setScenario = setScenario;
            const task =
              scenario === 'remote-archived'
                ? { id: 'a1', title: 'Remote archived', archivedAt: '2026-12-08T10:00:00.000Z', status: 'completed', messages: [], files: [], turns: [], draft: '' }
                : scenario === 'remote-moved'
                  ? { id: 'a2', title: 'Remote moved', archivedAt: '2026-12-08T10:00:00.000Z', status: 'completed', machineHandoff: { id: 't1', state: 'moved' }, messages: [], files: [], turns: [], draft: '' }
                  : { id: 'a3', title: 'Remote active', status: 'completed', messages: [], files: [], turns: [], draft: '' };
            const actions = {
              busy: false,
              error: '',
              enabled: true,
              onCurrentRuntime: false,
              readStateEnabled: false,
              unread: false,
              toggleRead: () => {},
              toggleArchived: () => window.mobileActions.push('restore:' + task.id),
              deleteThread: () => window.mobileActions.push('delete:' + task.id),
              togglePinned: () => {},
              toggleSettled: () => {},
              snooze: () => {},
            };
            return (
              <TaskRowMenu
                task={task}
                actions={actions}
                selected={false}
                onOpen={() => {}}
                onDetails={() => {}}
                onClose={() => {}}
              />
            );
          }
          createRoot(document.getElementById('app')).render(<MobileApp />);
        `,
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
    },
    [
      {
        path: '@dovo/studio-core/interface-language',
        contents: `export const useInterfaceText = () => (text) => text;`,
      },
      {
        path: '../../ui/controls/action',
        importer: root + 'apps/mobile/src/tasks/list/task-row-menu.tsx',
        contents: `export const Action = ({ label, disabled, onPress }) => <button type="button" disabled={!!disabled} onClick={onPress}>{label}</button>;`,
      },
      {
        path: '../../ui/layout/sheet',
        importer: root + 'apps/mobile/src/tasks/list/task-row-menu.tsx',
        contents: `
          import { forwardRef, useImperativeHandle } from 'react';
          export const Sheet = forwardRef(({ title, children }, ref) => {
            useImperativeHandle(ref, () => ({ dismiss: (fn) => fn?.() }));
            return <div role="dialog" aria-label={title}>{children}</div>;
          });
        `,
      },
      {
        path: '../detail/copy-thread-studio-id',
        importer: root + 'apps/mobile/src/tasks/list/task-row-menu.tsx',
        contents: `export const useCopyThreadStudioId = () => null;`,
      },
      {
        path: '../detail/use-task-lifecycle',
        importer: root + 'apps/mobile/src/tasks/list/task-row-menu.tsx',
        contents: `export const chooseSnoozeDuration = () => {};`,
      },
    ],
  )
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: mobileBuilt.outputFiles[0].text })
  await page.getByRole('button', { name: 'Restore thread' }).click()
  await page.getByRole('button', { name: 'Delete thread…' }).click()
  assert.deepEqual(await page.evaluate(() => window.mobileActions), ['restore:a1', 'delete:a1'])

  await page.evaluate(() => window.setScenario('remote-moved'))
  await page.getByRole('dialog', { name: 'Remote moved' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Restore thread' }).isDisabled(), true)
  assert.equal(await page.getByRole('button', { name: 'Delete thread…' }).isDisabled(), false)

  await page.evaluate(() => window.setScenario('remote-active'))
  await page.getByRole('dialog', { name: 'Remote active' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Delete thread…' }).count(), 0)

  assert.deepEqual(errors, [])
  console.log(
    'Archived threads view and mobile row menu delete archived threads across modern and older runtimes.',
  )
} finally {
  await browser.close()
}
