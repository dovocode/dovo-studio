import { expect, it } from 'vite-plus/test'
import { decode, decodeResult } from '../../shared/schema.js'
import {
  snapshotSchema,
  terminalSchema,
  updateTerminalSchema,
  terminalActivitySchema,
} from './runtime.js'

it('keeps terminals without reported activity compatible and validates explicit reports', () => {
  expect(
    decodeResult(terminalSchema, {
      id: 't',
      taskId: 'studio:terminals',
      title: 'Terminal 1',
      exited: false,
    }).success,
  ).toBe(true)
  for (const state of ['idle', 'working', 'done', 'blocked', 'error'])
    expect(decodeResult(terminalActivitySchema, { state }).success).toBe(true)
  const tagged = { state: 'working', turnId: 'Review/4+2' }
  expect(decode(terminalActivitySchema, tagged)).toEqual(tagged)
  for (const value of [
    { state: 'done', turnId: 'x'.repeat(129) },
    { state: 'done', turnId: 'review 42' },
    { state: 'running' },
    { state: 'waiting' },
    { state: 'working', progress: 101 },
    { state: 'working', progress: 1.5 },
    { state: 'blocked', app: 'not a name' },
    { state: 'blocked', message: 'one\ntwo' },
    { state: 'idle', title: '\u202eSpoof' },
  ])
    expect(decodeResult(terminalActivitySchema, value).success).toBe(false)
})

it('allows renaming and restoring automatic names, rejecting unsafe and oversized titles', () => {
  for (const title of ['Build', '项目 🙂', null])
    expect(decodeResult(updateTerminalSchema, { id: 't', title }).success).toBe(true)
  for (const title of ['', '   ', '\x1b]2;spoof', 'a\nb', '\u202eSpoof', '\ud800', 'x'.repeat(257)])
    expect(decodeResult(updateTerminalSchema, { id: 't', title }).success).toBe(false)
})

it('recognizes live terminal recovery only when the runtime advertises it', async () => {
  const { terminalRecoveryDescription } = await import('./terminal-status.js')
  const input = {
    revision: 1,
    owner: false,
    approvals: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
    workspace: {
      version: 1,
      runtimeAddress: '',
      automations: [],
      repositories: [],
      agents: [],
      tasks: [],
    },
  }
  const old = decode(snapshotSchema, { ...input, terminalRecoverySupported: true })
  expect(old.terminalTurnIdsSupported).toBeUndefined()
  expect(
    decode(snapshotSchema, { ...old, terminalTurnIdsSupported: true }).terminalTurnIdsSupported,
  ).toBe(true)
  const live = decode(snapshotSchema, { ...old, terminalLiveRecoverySupported: true })
  expect(live.terminalLiveRecoverySupported).toBe(true)
  expect(old.terminalLiveRecoverySupported).toBeUndefined()
  expect(old.terminalLivelinessSupported).toBeUndefined()
  expect(
    decode(snapshotSchema, { ...old, terminalLivelinessSupported: true })
      .terminalLivelinessSupported,
  ).toBe(true)
  expect(terminalRecoveryDescription(decode(snapshotSchema, input))).toContain(
    'Update this computer',
  )
  expect(terminalRecoveryDescription(old)).toContain('Other running commands stop')
  expect(terminalRecoveryDescription(live)).toContain('running commands alive')
})

it('validates optional terminal liveliness metadata and keeps older records compatible', () => {
  const valid = decode(terminalSchema, {
    id: 't',
    taskId: 'studio:terminals',
    title: 'Shell',
    exited: false,
    cwd: '/tmp/my repo',
    progress: { state: 'normal', value: 65 },
    bellAt: '2026-12-31T01:00:00.000Z',
    lastOutputAt: '2026-12-31T01:00:01.000Z',
    commandRunning: true,
    lastCommandExitCode: 0,
  })
  expect(valid.cwd).toBe('/tmp/my repo')
  expect(valid.progress).toEqual({ state: 'normal', value: 65 })
  expect(valid.commandRunning).toBe(true)

  expect(
    decodeResult(terminalSchema, {
      id: 't',
      taskId: 'studio:terminals',
      title: 'Shell',
      exited: false,
      progress: { state: 'normal', value: 150 },
    }).success,
  ).toBe(false)
  expect(
    decodeResult(terminalSchema, {
      id: 't',
      taskId: 'studio:terminals',
      title: 'Shell',
      exited: false,
      cwd: '/tmp/\nspoof',
    }).success,
  ).toBe(false)
})

it('derives terminalStatus from OSC 9;4 progress, OSC 133 command state, and output recency', async () => {
  const { terminalStatus, isTerminalRecentlyActive } = await import('./terminal-status.js')
  const base = {
    id: 't',
    taskId: 'studio:terminals',
    title: 'Shell',
    exited: false,
  }
  expect(
    terminalStatus({ ...base, progress: { state: 'normal', value: 45 }, cwd: '/work' }, true),
  ).toMatchObject({
    label: 'Working 45%',
    tone: 'working',
    section: 'working',
    progress: 45,
    cwd: '/work',
  })
  expect(terminalStatus({ ...base, progress: { state: 'indeterminate' } }, true)).toMatchObject({
    label: 'Working',
    tone: 'working',
    section: 'working',
    indeterminateProgress: true,
  })
  expect(terminalStatus({ ...base, progress: { state: 'paused', value: 60 } }, true)).toMatchObject(
    {
      label: 'Paused 60%',
      tone: 'warning',
      section: 'needs-input',
      progress: 60,
    },
  )
  expect(terminalStatus({ ...base, commandRunning: true }, true)).toMatchObject({
    label: 'Running',
    tone: 'working',
    section: 'working',
  })
  expect(
    terminalStatus(
      { ...base, foregroundProcess: { name: 'zsh', idle: true }, lastCommandExitCode: 127 },
      true,
    ),
  ).toMatchObject({
    label: 'Idle',
    lastCommandFailed: true,
    lastCommandExitCode: 127,
  })
  expect(
    isTerminalRecentlyActive('2026-12-31T01:00:00.000Z', Date.parse('2026-12-31T01:00:01.500Z')),
  ).toBe(true)
  expect(
    isTerminalRecentlyActive('2026-12-31T01:00:00.000Z', Date.parse('2026-12-31T01:00:04.000Z')),
  ).toBe(false)
})
