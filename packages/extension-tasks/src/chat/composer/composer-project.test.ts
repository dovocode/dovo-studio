import { createElement, type ReactNode } from 'react'
import { runtimeProfile, type Repository } from '@dovo/protocol'
import { createTask } from '@dovo/studio-core'
import { createWorkspace } from '@dovo/studio-core/testing'
import { mount } from '@dovo/extension-runtime/testing'
import { expect, it, vi } from 'vite-plus/test'
import { ComposerProject } from './composer-project'

let store: object
vi.mock('../../workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: object) => unknown) => select(store),
  useWorkspaceLiveRef: () => ({ current: store }),
}))
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useConfirmation: () => async () => true,
  useStudioHost: () => ({}),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('@dovo/extension-scm/project-transfer', () => ({ ProjectTransferDialog: () => null }))
vi.mock('@dovo/extension-scm/repository-dialog', () => ({ RepositoryDialog: () => null }))
vi.mock('@dovo/studio-ui/runtime-icon', () => ({ RuntimeIcon: () => null }))
vi.mock('@dovo/studio-ui', () => {
  const Trigger = ({ children }: { children: ReactNode }) => children
  return {
    Button: 'button',
    Input: 'input',
    Popover: { Root: 'div', Trigger, Content: () => null },
    ProjectIcon: () => null,
    Tooltip: 'div',
    TooltipContent: () => null,
    TooltipTrigger: Trigger,
  }
})

const project = (gitIdentityError?: string): Repository => ({
  id: 'api',
  name: 'api',
  path: '/api',
  branch: 'main',
  gitIdentity: 'github.com/team/api',
  gitIdentityError,
})
const computer = (name: string, connected: boolean, repository: Repository) => ({
  profile: runtimeProfile(
    { address: `http://${name}.lan:51464`, token: `${name}-device-token-123456` },
    name,
  ),
  connected,
  error: connected ? null : 'Connection refused',
  snapshot: { workspace: { ...createWorkspace(), repositories: [repository], tasks: [] } },
})

it.each([
  ['an online copy has a Git problem', true, 'Unavailable'],
  ['every copy is offline', false, 'Offline'],
])('labels a project correctly when %s', (_, online, label) => {
  const desk = computer('desk', online, project('Two remotes use this name.'))
  const laptop = computer('laptop', false, project('Two remotes use this name.'))
  store = {
    activeRuntimeId: desk.profile.id,
    connected: online,
    connection: desk.profile.connection,
    snapshot: desk.snapshot,
    workspace: desk.snapshot.workspace,
    runtimes: [desk, laptop],
    runtimeRegistry: { profiles: [desk.profile, laptop.profile] },
  }
  const screen = mount(
    createElement(ComposerProject, {
      task: createTask({ repositoryId: 'other', title: '', agentId: '', objective: '' }),
      disabled: false,
      prominent: true,
      controls: 'project',
    }),
  )
  const row = screen
    .nodes()
    .find((node) => node.type === 'button' && node.props['aria-label'] === 'api')!
  expect(row.props.disabled).toBe(true)
  expect(row.text).toContain(`· ${label}`)
  expect(row.text).not.toContain(label === 'Offline' ? 'Unavailable' : 'Offline')
})
