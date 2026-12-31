import type { TerminalInfo } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import {
  hearBells,
  mostUrgentCue,
  shortDirectory,
  terminalCue,
  terminalSubtitle,
  terminalTooltip,
} from './terminal-liveliness'
import { terminalStatus } from './terminal-status'

const shell: TerminalInfo = { id: 'shell', taskId: 'task', title: 'Shell', exited: false }
const prompt = { name: 'zsh', idle: true }
const live = { connected: true, bell: false, recentOutput: false }
const cueOf = (session: Partial<TerminalInfo>, signals: Partial<typeof live> = {}) => {
  const terminal = { ...shell, ...session }
  const state = { ...live, ...signals }
  return terminalCue(terminal, terminalStatus(terminal, state.connected), state)
}

it.each([
  ['a blocked agent', { activity: { state: 'blocked' } }, 'attention', 'Needs input'],
  ['paused progress', { progress: { state: 'paused', value: 30 } }, 'attention', 'Paused 30%'],
  ['a failed agent', { activity: { state: 'error' } }, 'failed', 'Failed'],
  ['an unseen finished turn', { activity: { state: 'done' } }, 'done', 'Done'],
  ['a running command', { commandRunning: true }, 'working', 'Running'],
  ['reported progress', { progress: { state: 'normal', value: 42 } }, 'working', 'Working 42%'],
  [
    'a failed command at the prompt',
    { foregroundProcess: prompt, lastCommandExitCode: 127 },
    'command-failed',
    'Last command exited 127',
  ],
] satisfies [string, Partial<TerminalInfo>, string, string][])(
  'shows %s',
  (_name, session, kind, label) => {
    expect(cueOf(session)).toEqual({ kind, label })
  },
)

it('shows a bell and new output only when nothing more important happens', () => {
  expect(cueOf({}, { bell: true, recentOutput: true })?.kind).toBe('bell')
  expect(cueOf({}, { recentOutput: true })?.kind).toBe('output')
  expect(cueOf({ activity: { state: 'blocked' } }, { bell: true })?.kind).toBe('attention')
  expect(cueOf({ commandRunning: true }, { bell: true })?.kind).toBe('bell')
})

it('stays quiet for idle, exited and offline terminals', () => {
  expect(cueOf({ foregroundProcess: prompt, lastCommandExitCode: 0 })).toBeUndefined()
  expect(cueOf({ exited: true, exitCode: 2 }, { bell: true })).toBeUndefined()
  expect(cueOf({ activity: { state: 'blocked' } }, { connected: false })).toBeUndefined()
})

it('shows the most urgent pane of a split tab', () => {
  const working = cueOf({ commandRunning: true })
  const blocked = cueOf({ activity: { state: 'blocked' } })
  expect(mostUrgentCue([undefined, working, blocked])).toBe(blocked)
  expect(mostUrgentCue([undefined, undefined])).toBeUndefined()
})

it.each([
  ['/home/dominic', '~'],
  ['/home/dominic/code/studio', '~/code/studio'],
  ['/Users/dominic/code/studio/packages/ui/', '~/…/packages/ui'],
  ['C:\\Users\\Dominic\\code', '~\\code'],
  ['/var/lib/docker/volumes/data', '/…/volumes/data'],
  ['/homework/notes', '/homework/notes'],
  ['/', '/'],
])('shortens %s to %s', (directory, short) => {
  expect(shortDirectory(directory)).toBe(short)
})

it('describes the command and folder, and leaves them out on older runtimes', () => {
  const session: TerminalInfo = {
    ...shell,
    cwd: '/home/me/app',
    foregroundProcess: { name: 'vite', idle: false },
  }
  const status = terminalStatus(session, true)
  expect(terminalSubtitle(session, status)).toBe('vite · ~/app')
  expect(terminalTooltip('Build computer · main', status, true)).toBe(
    'Build computer · main\nRunning · vite\nRang the bell\n/home/me/app',
  )
  const older = terminalStatus(shell, true)
  expect(terminalSubtitle(shell, older)).toBe('')
  expect(terminalTooltip('Build computer · main', older, false)).toBe(
    'Build computer · main\nLive session',
  )
})

it('keeps a bell until its terminal is focused, and does not replay bells from before', () => {
  const rang = (id: string, bellAt?: string) => ({ ...shell, id, bellAt })
  const opened = hearBells({}, [rang('a', '10:00'), rang('b')], 'a')
  expect(opened).toEqual({ a: '10:00', b: undefined })
  const ringing = [rang('a', '10:05'), rang('b', '10:06')]
  const afterRing = hearBells(opened, ringing, 'a')
  expect(afterRing).toEqual({ a: '10:05', b: undefined })
  expect(hearBells(afterRing, ringing, 'a')).toBe(afterRing)
  expect(hearBells(afterRing, ringing, 'b')).toEqual({ a: '10:05', b: '10:06' })
})
