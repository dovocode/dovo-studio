import { expect, it } from 'vite-plus/test'
import {
  defaultTaskHarness,
  type LauncherAgent,
  type Repository,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { launcherRepository, launcherSelection } from './launcher-selection'

const scratch: Repository = {
  id: 'scratch',
  name: 'Scratch',
  path: '',
  branch: '',
  kind: 'scratch',
}
const project: Repository = { id: 'dovo', name: 'Dovo', path: '/work/dovo', branch: 'main' }
const snapshot = (model: string, agents: string[] = []) =>
  ({
    defaults: { harness: { ...defaultTaskHarness('codex'), model }, execution: 'main' },
    workspace: {
      repositories: [project, scratch],
      agents: agents.map((id) => ({ ...defaultTaskHarness('claude'), id, name: id })),
      tasks: [],
    },
  }) as unknown as RuntimeSnapshot

it('starts without a project and never moves a removed project elsewhere', () => {
  expect(launcherRepository([project, scratch], '')).toBe(scratch)
  expect(launcherRepository([project], '')).toBe(project)
  expect(launcherRepository([project, scratch], 'dovo')).toBe(project)
  expect(launcherRepository([scratch], 'dovo')).toBeUndefined()
})

it('follows live defaults until the user chooses an agent that still exists', () => {
  const chosen: LauncherAgent = {
    key: 'agent:reviewer',
    name: 'reviewer',
    agentId: 'reviewer',
    provider: 'claude',
  }
  expect(launcherSelection(snapshot('first'), project, false).model).toBe('first')
  expect(launcherSelection(snapshot('second'), project, false).model).toBe('second')
  expect(launcherSelection(snapshot('second', ['reviewer']), project, false, chosen)).toBe(chosen)
  expect(launcherSelection(snapshot('second'), project, false, chosen).model).toBe('second')
})

it('drops an ACP choice only after the computer reports that its installation is gone', () => {
  const chosen: LauncherAgent = {
    key: 'acp:gemini',
    name: 'Gemini',
    provider: 'acp',
    acpInstallationId: 'gemini',
  }
  const current = snapshot('first')
  expect(launcherSelection(current, project, false, chosen)).toBe(chosen)
  expect(
    launcherSelection({ ...current, acpInstallations: [] }, project, false, chosen).provider,
  ).toBe('codex')
})
