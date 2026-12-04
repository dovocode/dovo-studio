import { expect, it } from 'vite-plus/test'
import {
  builtInAgentPresets,
  decode,
  defaultTaskHarness,
  taskSchema,
  type Task,
} from '@dovo/protocol'
import { threadHeaderHarness } from './thread-header-harness'

const baseTask = (overrides: Partial<Task> = {}): Task => ({
  ...decode(taskSchema, {
    id: 'task-1',
    title: 'Thread',
    repositoryId: '',
    agentId: '',
    status: 'review',
    createdAt: '2026-12-04T00:00:00Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
  }),
  ...overrides,
})

it('preserves Antigravity iconProvider and name in the mobile thread header', () => {
  const preset = builtInAgentPresets().find((agent) => agent.id === 'dovo:antigravity')!
  const withHarness = baseTask({
    agentId: preset.id,
    harness: { ...defaultTaskHarness('acp'), endpoint: 'agy', args: ['acp'] },
  })
  expect(threadHeaderHarness(withHarness, null)).toEqual({
    provider: 'acp',
    iconProvider: 'antigravity',
    name: 'Antigravity',
  })

  const presetOnly = baseTask({ agentId: preset.id })
  expect(threadHeaderHarness(presetOnly, null)).toEqual({
    provider: 'acp',
    iconProvider: 'antigravity',
    name: 'Antigravity',
  })

  const registryAntigravity = baseTask({
    harness: { ...defaultTaskHarness('acp'), acpInstallationId: 'antigravity-acp' },
  })
  expect(threadHeaderHarness(registryAntigravity, null)).toEqual({
    provider: 'acp',
    iconProvider: 'antigravity',
    name: 'Antigravity',
  })

  const kiro = baseTask({
    harness: { ...defaultTaskHarness('acp'), acpInstallationId: 'kiro' },
  })
  expect(threadHeaderHarness(kiro, null)).toEqual({
    provider: 'acp',
    iconProvider: 'acp',
    name: 'kiro',
  })
})
