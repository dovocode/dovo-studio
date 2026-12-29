import { expect, it } from 'vite-plus/test'
import { archiveTerminalWarning, runningThreadTerminals } from './running-terminals'

type Terminal = Parameters<typeof runningThreadTerminals>[0][number]
const terminal = (id: string, changes: Partial<Terminal> = {}): Terminal => ({
  id,
  taskId: 'api',
  title: 'Terminal',
  exited: false,
  ...changes,
})

it('names the running program of this thread only', () => {
  expect(
    runningThreadTerminals(
      [
        terminal('server', { foregroundProcess: { name: 'pnpm dev', idle: false } }),
        terminal('other', { taskId: 'web', foregroundProcess: { name: 'vite', idle: false } }),
      ],
      'api',
    ),
  ).toEqual([{ id: 'server', command: 'pnpm dev' }])
})

it('ignores an idle shell, an ended terminal and a saved terminal without a process', () => {
  expect(
    runningThreadTerminals(
      [
        terminal('shell', { foregroundProcess: { name: 'zsh', idle: true } }),
        terminal('done', { exited: true }),
        terminal('saved', { dormant: true }),
      ],
      'api',
    ),
  ).toEqual([])
})

it('warns when the computer cannot tell whether the shell is idle', () => {
  expect(
    runningThreadTerminals([terminal('unknown', { terminalTitle: 'migrate' })], 'api'),
  ).toEqual([{ id: 'unknown', command: 'migrate' }])
})

it('adds the thread name when several threads are archived', () => {
  const terminals = [
    terminal('server', { foregroundProcess: { name: 'pnpm dev', idle: false } }),
    terminal('tunnel', { taskId: 'web', customTitle: 'Tunnel' }),
  ]
  const api = { task: { id: 'api', title: 'Fix API' }, terminals }
  const web = { task: { id: 'web', title: 'Site' }, terminals }
  expect(archiveTerminalWarning([api])).toEqual({ count: 1, details: 'pnpm dev' })
  expect(archiveTerminalWarning([api, web])).toEqual({
    count: 2,
    details: 'Fix API: pnpm dev\nSite: Tunnel',
  })
  expect(archiveTerminalWarning([{ task: { id: 'idle', title: 'Idle' }, terminals }])).toBeNull()
})
