import { createElement, type ReactNode } from 'react'
import type { Task, WorkspaceContextValue } from '@dovo/studio-core'
import { createWorkspace } from '@dovo/studio-core/testing'
import { mount } from '@dovo/extension-runtime/testing'
import { expect, it, vi } from 'vite-plus/test'
import { StartupDraft } from './startup-draft'

const sandbox = { mode: 'mise' } as const
let store: WorkspaceContextValue
let choice: Task['containerSandbox']
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspace: () => store,
  useStudioHost: () => ({ navigate: () => {} }),
  // The draft lives in a temporary workspace. It starts with the sandbox choice under test.
  TemporaryTaskWorkspace: ({ task, children }: { task: Task; children: ReactNode }) => {
    store = {
      ...store,
      workspace: { ...store.workspace, tasks: [{ ...task, containerSandbox: choice }] },
    }
    return children
  },
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../chat/composer/composer-workspace', () => ({ ComposerWorkspace: () => null }))
vi.mock('../chat/composer/composer', () => ({
  Composer: ({ launch }: { launch?: { content: ReactNode } }) => launch?.content ?? null,
}))
vi.mock('./startup-shelf', () => ({ StartupShelf: () => null }))
vi.mock('./task-empty-state', () => ({ TaskEmptyState: () => null }))
vi.mock('./work-home-desk', () => ({ WorkHomeDesk: () => null }))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  ErrorBoundary: ({ children }: { children: ReactNode }) => children,
  // This computer's only coding agent runs on the host, not in a container.
  useHarnessAvailability: (...[, , , , sandboxed]: unknown[]) => ({
    available: new Set(sandboxed ? [] : ['harness:codex']),
    loaded: true,
    loading: false,
    refresh: () => {},
  }),
}))

it.each([
  ['Host overrides a sandboxed project', { mode: 'off' } as const, true],
  ['the sandbox is chosen for the thread', sandbox, false],
  ['the thread follows a sandboxed project', undefined, false],
])('offers host agents correctly when %s', (_, containerSandbox, available) => {
  choice = containerSandbox
  store = {
    workspace: {
      ...createWorkspace(),
      repositories: [
        {
          id: 'scratch',
          name: 'Scratch',
          kind: 'scratch',
          path: '/scratch',
          branch: 'main',
          taskDefaults: { containerSandbox: sandbox },
        },
      ],
    },
    snapshot: {},
    connected: true,
    connection: null,
    activeRuntimeId: 'desk',
    runtimes: [],
  } as unknown as WorkspaceContextValue
  let launch: { content: ReactNode } | undefined
  mount(
    createElement(StartupDraft, {
      onProject: () => {},
      onCommit: () => {},
      renderThread: (_task, _controls, _temporary, _remote, _background, value) => {
        launch = value
        return null
      },
    }),
  )
  const screen = mount(createElement('main', null, launch?.content))
  // Quick start names the missing agent first, then the missing project.
  expect(screen.get('Quick start').text).toContain(
    available ? 'No project' : 'No coding agent available',
  )
})
