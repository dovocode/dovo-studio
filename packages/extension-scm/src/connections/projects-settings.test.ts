import { createElement, type ReactNode } from 'react'
import { createWorkspace } from '@dovo/studio-core/testing'
import { mount } from '../../../extension-runtime/src/testing'
import { expect, it, vi } from 'vite-plus/test'
import ProjectsSettingsPage from './projects-settings'

let store: object
vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: object) => unknown) => select(store),
}))
vi.mock('@dovo/studio-core', () => ({ useStudioHost: () => ({}) }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('./project-deletion', () => ({ ProjectDeletion: () => null }))
vi.mock('./projects-menu', () => ({ ProjectSettings: () => null }))
vi.mock('./repository-dialog', () => ({ RepositoryDialog: () => null }))
vi.mock('@dovo/studio-ui/clipboard', () => ({ copyTextToClipboard: async () => {} }))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  ChoicePicker: 'select',
  Dialog: () => null,
  DialogContent: 'div',
  DialogDescription: 'p',
  DialogHeader: 'header',
  DialogTitle: 'h2',
  HostSettingsPage: ({ children }: { children: ReactNode }) => children,
  Input: 'input',
  ProjectIcon: () => null,
  SettingsGroup: 'section',
}))

const empty = 'No projects on this computer yet.'
it.each([
  [
    'offline',
    { connected: false, syncError: 'Connection refused', snapshot: null },
    'Reconnect this computer to see its projects.',
  ],
  ['waking', { connected: false, syncError: null, snapshot: null }, 'Connecting…'],
  ['loaded without projects', { connected: true, syncError: null, snapshot: {} }, empty],
])('describes the project list of a computer that is %s', (_, state, message) => {
  store = {
    ...state,
    workspace: { ...createWorkspace(), repositories: [], tasks: [] },
    runtimes: [],
    activeRuntimeId: 'desk',
  }
  const text = mount(createElement(ProjectsSettingsPage)).text()
  expect(text).toContain(message)
  expect(text.includes(empty)).toBe(message === empty)
})
