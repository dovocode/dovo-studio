import { describe, expect, it } from 'vite-plus/test'
import { decode } from '@dovo/protocol'
import {
  addUbuntuPackages,
  base64ToBytes,
  botComputerGauges,
  botComputerIdle,
  botComputerPhase,
  botComputerStatusSchema,
  bytesToBase64,
  clipboardIssue,
  formatRemaining,
  uploadIssue,
} from './model'

const minute = 60_000
const running = {
  running: true,
  status: 'running',
  idleRemainingMs: 8 * minute,
  idleDeadlineAt: '2026-12-29T10:08:00.000Z',
  viewerConnected: false,
}

describe('Bot computer state (#130)', () => {
  it('names each lifecycle state from the runtime status', () => {
    expect(botComputerPhase(undefined)).toBe('stopped')
    expect(botComputerPhase({ running: false, status: 'stopped' })).toBe('stopped')
    expect(botComputerPhase({ running: false, status: 'building' })).toBe('building')
    expect(botComputerPhase({ running: true, status: 'running' })).toBe('running')
    expect(botComputerPhase({ running: true, status: 'controlled' })).toBe('controlled')
  })

  it('decodes a stopped computer that has no gauges or image yet', () => {
    const status = decode(botComputerStatusSchema, {
      running: false,
      containerName: 'dovo-bot-1',
      status: 'stopped',
      resolution: '1920x1080',
      idleRemainingMs: null,
      idleDeadlineAt: null,
      viewerConnected: false,
      pidCount: 0,
      memoryMb: 0,
      diskMb: null,
      imageTag: null,
      imageBuiltAt: null,
      selectedApps: [],
    })
    expect(botComputerGauges(status)).toEqual([])
    expect(botComputerIdle(status, 0, 0)).toEqual({ kind: 'none' })
  })
})

describe('idle countdown (#133)', () => {
  it('counts down from the last reading', () => {
    expect(botComputerIdle(running, 1000, 1000 + 3 * minute)).toEqual({
      kind: 'counting',
      remainingMs: 5 * minute,
    })
    expect(botComputerIdle(running, 1000, 1000 + 60 * minute)).toEqual({
      kind: 'counting',
      remainingMs: 0,
    })
  })

  it('holds while a viewer is connected or the Bot works', () => {
    const held = { kind: 'held', remainingMs: 8 * minute }
    expect(botComputerIdle({ ...running, viewerConnected: true }, 0, 5 * minute)).toEqual(held)
    expect(botComputerIdle({ ...running, idleDeadlineAt: null }, 0, 5 * minute)).toEqual(held)
  })

  it('shows minutes, then seconds in the last minute', () => {
    expect(formatRemaining(8 * minute)).toBe('8m')
    expect(formatRemaining(minute + 1)).toBe('2m')
    expect(formatRemaining(59_000)).toBe('59s')
    expect(formatRemaining(0)).toBe('0s')
  })
})

describe('Ubuntu app selection (#134, #135)', () => {
  it('adds several names once', () => {
    expect(addUbuntuPackages(['gimp'], ' VLC, gimp  inkscape ')).toEqual({
      ok: true,
      packages: ['gimp', 'vlc', 'inkscape'],
    })
  })

  it('rejects shell text, an empty entry and a 21st app', () => {
    expect(addUbuntuPackages([], 'gimp;reboot')).toMatchObject({ ok: false })
    expect(addUbuntuPackages([], '  ')).toMatchObject({ ok: false })
    const twenty = Array.from({ length: 20 }, (_, index) => `app-${index}`)
    expect(addUbuntuPackages(twenty, 'one-more')).toEqual({
      ok: false,
      reason: 'Choose at most 20 Ubuntu apps.',
    })
    expect(addUbuntuPackages(twenty, 'app-3')).toEqual({ ok: true, packages: twenty })
  })
})

describe('files and clipboard (#143)', () => {
  it('accepts a plain file and rejects paths and large files', () => {
    expect(uploadIssue({ name: 'invoice.pdf', size: 16 * 1024 ** 2 })).toBeUndefined()
    expect(uploadIssue({ name: '../invoice.pdf', size: 1 })).toBeDefined()
    expect(uploadIssue({ name: '..', size: 1 })).toBeDefined()
    expect(uploadIssue({ name: 'big.iso', size: 16 * 1024 ** 2 + 1 })).toBe(
      'Files can be up to 16.0 MB.',
    )
  })

  it('counts clipboard bytes, not characters', () => {
    expect(clipboardIssue('https://example.com/verify')).toBeUndefined()
    expect(clipboardIssue('é'.repeat(32 * 1024))).toBeUndefined()
    expect(clipboardIssue('é'.repeat(32 * 1024 + 1))).toBeDefined()
    expect(clipboardIssue('')).toBeDefined()
  })

  it('round-trips binary data larger than one chunk', () => {
    const bytes = Uint8Array.from({ length: 100_000 }, (_, index) => index % 256)
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes)
  })
})

describe('gauges (#144)', () => {
  it('shows processes, memory and disk only for the values the runtime sent', () => {
    const status = { running: true, status: 'running', pidCount: 312, memoryMb: 1536, diskMb: null }
    expect(botComputerGauges(status)).toEqual([
      { id: 'processes', label: 'Processes', value: '312 / 4096' },
      { id: 'memory', label: 'Memory', value: '1.5 GB' },
    ])
  })
})
