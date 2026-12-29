import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vite-plus/test'
import type { TaskWaiting } from '@dovo/protocol'
import { TaskWaitingPanel } from './task-waiting-panel'

const waiting = vi.hoisted(() => ({ data: undefined as unknown }))
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useStudioHost: () => ({}),
  useTaskWaiting: () => ({ data: waiting.data, busy: false, refresh: () => undefined }),
}))
vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: () => ({ connected: true, activeRuntimeId: 'local' }),
  useWorkspaceLiveRef: () => ({ current: {} }),
}))

const heldUntil = '2026-12-29T15:00:00.000Z'
const panel = (extra: Partial<TaskWaiting['dependencies'][number]>) => {
  const data: TaskWaiting = {
    dependencies: [
      {
        kind: 'pull',
        repositoryId: 'repo',
        target: 'https://github.com/team/project/pull/7',
        label: 'PR #7',
        project: 'Project',
        url: 'https://github.com/team/project/pull/7',
        status: 'Waiting for PR feedback',
        checkedAt: '2026-12-29T12:00:00.000Z',
        ...extra,
      },
    ],
  }
  waiting.data = data
  return renderToStaticMarkup(createElement(TaskWaitingPanel, { taskId: 'task', panel: true }))
}

it('shows when held PR follow-ups resume and still counts the watch as active', () => {
  const held = panel({ heldUntil, status: 'Follow-ups held until the usage limit resets' })
  const time = new Date(heldUntil).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
  expect(held).toContain(`Held for usage limit · resumes ${time}`)
  expect(held).toContain('aria-label="1 active watchers"')
  expect(held).not.toContain('1 paused')
  const free = panel({})
  expect(free).toContain('Waiting for PR feedback')
  expect(free).not.toContain('Held for usage limit')
})
