import { expect, it } from 'vite-plus/test'
import { type TerminalInfo, TERMINAL_RECENT_OUTPUT_WINDOW_MS } from '@dovo/protocol'
import { mobileTerminalStatus, terminalSubtitle } from './terminal-liveliness'

const now = Date.parse('2026-04-04T12:00:00Z')
const at = new Date(now).toISOString()
const session: TerminalInfo = { id: 'shell', taskId: 'task', title: 'Shell', exited: false }
const status = (info: Partial<TerminalInfo>, time = now) =>
  mobileTerminalStatus({ ...session, ...info }, [], true, true, time)

it('distinguishes zero progress, indeterminate work, attention, failure and unread completion', () => {
  expect(status({ progress: { state: 'normal', value: 0 } })).toMatchObject({
    label: 'Working 0%',
    tone: 'working',
    progress: 0,
  })
  expect(status({ progress: { state: 'indeterminate' } })).toMatchObject({
    tone: 'working',
    indeterminateProgress: true,
  })
  expect(status({ progress: { state: 'error', value: 12 } })).toMatchObject({
    tone: 'error',
    label: 'Failed 12%',
  })
  expect(status({ activity: { state: 'blocked' } })).toMatchObject({
    tone: 'warning',
    label: 'Needs input',
  })
  expect(status({ lastCommandExitCode: 2 })).toMatchObject({ tone: 'error', label: 'Failed (2)' })
  expect(status({ activity: { state: 'done' }, turn: 2, seenTurn: 1 })).toMatchObject({
    tone: 'success',
  })
  expect(status({ activity: { state: 'done' }, turn: 2, seenTurn: 2 })).toMatchObject({
    tone: 'muted',
  })
  expect(status({ exited: true, progress: { state: 'normal', value: 1 } })).toMatchObject({
    tone: 'muted',
    label: 'Exited',
  })
})

it('expires bell and output cues without hiding failures or keeping idle tabs active', () => {
  const live = { bellAt: at, lastOutputAt: at }
  expect(status(live)).toMatchObject({
    tone: 'warning',
    recent: true,
    label: 'Bell · Live session',
  })
  expect(status({ ...live, lastCommandExitCode: 1 })).toMatchObject({ tone: 'error' })
  expect(status(live, now + TERMINAL_RECENT_OUTPUT_WINDOW_MS + 1)).toMatchObject({
    tone: 'muted',
    recent: false,
  })
  expect(mobileTerminalStatus({ ...session, ...live }, [], false, true, now)).toMatchObject({
    label: 'Offline',
    tone: 'muted',
    recent: false,
  })
})

it('gates new metadata but retains older tool activity and process information', () => {
  const terminal: TerminalInfo = {
    ...session,
    directory: '/src',
    cwd: '/src/ui',
    bellAt: at,
    lastOutputAt: at,
    activity: { state: 'working', progress: 45 },
    foregroundProcess: { idle: false, name: 'pnpm' },
  }
  const legacy = mobileTerminalStatus(terminal, [], true, false, now)
  expect(legacy).toMatchObject({ tone: 'working', recent: false })
  expect(terminalSubtitle(terminal, legacy, 'Studio')).toBe('Working 45% · pnpm · Studio')
  const live = status(terminal)
  expect(terminalSubtitle(terminal, live, 'Studio')).toBe('Bell · Working 45% · ui · pnpm · Studio')
})
