import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import type { SideConversation, Task } from '@dovo/protocol'
import {
  MovedWatchResults,
  ScheduledMoveNotice,
  SideConversationsElsewhere,
} from './thread-move-notices'

const store = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useStudioHost: () => ({ openThread: () => undefined }),
}))
vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: unknown) => unknown) => select(store.current),
}))

const conversation = (computerName: string): SideConversation => ({
  kind: 'side-chat',
  runtimeId: `runtime-${computerName}`,
  computerName,
  threadId: `thread-${computerName}`,
  title: `Chat on ${computerName}`,
  pendingQuestions: 1,
  running: false,
  offline: false,
})
const runtime = (computerName: string, connected: boolean) => ({
  profile: {
    id: `profile-${computerName}`,
    name: computerName,
    connection: { runtimeId: `runtime-${computerName}` },
  },
  connected,
  error: connected ? undefined : 'Not reachable',
})
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

beforeEach(() => {
  store.current = { connected: true, activeRuntimeId: 'local', runtimes: [], snapshot: {} }
})

it('shows which conversations of a moved thread need reconnection', () => {
  store.current.runtimes = [runtime('Laptop', true), runtime('Server', false)]
  const task = {
    sideConversationsElsewhere: ['Laptop', 'Server', 'Tablet'].map(conversation),
  } as Task
  const html = renderToStaticMarkup(createElement(SideConversationsElsewhere, { task }))
  expect(text(html)).toContain(
    '3 side conversations stayed on another computer · 2 need reconnection',
  )
  expect(text(html)).toContain('Side chat · stays on Laptop · 1 pending question')
  expect(text(html)).toContain('Reconnect Server to open this.')
  expect(text(html)).toContain('Pair Tablet to open this.')
  const button = (name: string) =>
    html.match(new RegExp(`<button[^>]*aria-label="Open Chat on ${name}"[^>]*>`))![0]
  expect(button('Laptop')).not.toContain('disabled=""')
  expect(button('Server')).toContain('disabled=""')
  expect(button('Tablet')).toContain('disabled=""')
})

it('says what a scheduled move waits for and offers to cancel it', () => {
  const move = {
    id: 'move',
    taskId: 'task',
    targetId: 'target',
    targetName: 'Workstation',
    createdAt: '2026-12-28T10:00:00.000Z',
    waitingFor: ['The current turn to finish', '1 open terminal to close'],
  }
  store.current.snapshot = { scheduledThreadMoves: [move] }
  const html = text(renderToStaticMarkup(createElement(ScheduledMoveNotice, { taskId: 'task' })))
  expect(html).toContain('Moves to Workstation when this thread is idle')
  expect(html).toContain('Waiting for: The current turn to finish, 1 open terminal to close')
  expect(html).toContain('Cancel move')
  expect(renderToStaticMarkup(createElement(ScheduledMoveNotice, { taskId: 'another-task' }))).toBe(
    '',
  )
})

it('explains a result that could not follow the moved thread', () => {
  const task = {
    threadWatches: [
      {
        runtimeId: 'local',
        threadId: 'child',
        computerName: 'Laptop',
        relation: 'linked',
        status: 'watching',
        offline: false,
        movedResult: { state: 'kept', reason: 'Reconnect the destination computer and try again' },
      },
    ],
  } as unknown as Task
  const html = text(renderToStaticMarkup(createElement(MovedWatchResults, { task })))
  expect(html).toContain('stays here: Reconnect the destination computer and try again')
  expect(html).toContain('Open')
})
