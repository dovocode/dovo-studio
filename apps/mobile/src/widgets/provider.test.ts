import { describe, expect, it, vi } from 'vite-plus/test'
import { decode, taskSchema, type RuntimeOverview } from '@dovo/protocol'

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }))
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }))
vi.mock('../runtime/state/application-state', () => ({
  useApplicationState: <T>(init: () => T) => [init(), () => {}],
}))
vi.mock('../runtime/state/app-active', () => ({ useAppActive: () => true }))
vi.mock('../runtime/connection/provider', () => ({ useRuntimeSelector: () => ({ overviews: [] }) }))
vi.mock('../runtime/preferences/app-preferences', () => ({
  useMobilePreferences: () => ({ widgetUpdates: false }),
}))

import { buildAndroidShortcutsPayload, selectActiveWidgetRows } from './provider'

function overviewWithTasks(): RuntimeOverview[] {
  const running = decode(taskSchema, {
    id: 'task-run',
    title: 'Build release package',
    agentId: 'codex',
    repositoryId: 'repo-1',
    status: 'running',
    createdAt: '2026-12-26T10:00:00.000Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
  })
  const waiting = decode(taskSchema, {
    id: 'task-wait',
    title: 'Approve migration plan',
    agentId: 'claude',
    repositoryId: 'repo-1',
    status: 'review',
    createdAt: '2026-12-26T09:00:00.000Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
  })
  return [
    {
      profile: {
        id: 'rt-1',
        name: 'Studio Mac',
        connection: { runtimeId: 'rt-1', address: 'http://100.64.0.1:8787' },
      },
      connected: true,
      snapshot: {
        runtimeId: 'rt-1',
        runtimeHost: 'studio-mac',
        workspace: {
          repositories: [{ id: 'repo-1', name: 'dovo-studio', path: '/repo' }],
          tasks: [running, waiting],
        },
        questions: [],
        approvals: [{ id: 'appr-1', taskId: 'task-wait', title: 'Approve migration' }],
      },
    } as unknown as RuntimeOverview,
  ]
}

describe('Android widget and shortcut rows (022-b2)', () => {
  it('populates Direct Share targets and waiting count when Android shortcuts are enabled', () => {
    const rows = selectActiveWidgetRows(overviewWithTasks(), true, Date.now())
    const payload = buildAndroidShortcutsPayload(rows)

    expect(payload.waitingCount).toBe(1)
    expect(JSON.parse(payload.targetsJson)).toEqual([
      { id: 'task-wait', title: 'Approve migration plan' },
      { id: 'task-run', title: 'Build release package' },
    ])
  })

  it('returns an empty payload when widget and shortcut updates are both disabled', () => {
    const rows = selectActiveWidgetRows(overviewWithTasks(), false, Date.now())
    const payload = buildAndroidShortcutsPayload(rows)

    expect(payload.waitingCount).toBe(0)
    expect(payload.targetsJson).toBe('[]')
  })
})
