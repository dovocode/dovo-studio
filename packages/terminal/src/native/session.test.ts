import { expect, it, vi } from 'vite-plus/test'
import {
  applyModifiers,
  isUserKey,
  noModifiers,
  terminalKeys,
  toggleModifier,
} from './terminal-keys'
import { terminalUrlScanner } from './terminal-urls'

it('recognizes keyboard input without mistaking replay replies for keys', () => {
  expect(terminalKeys.every(([, data]) => data === null || isUserKey(data))).toBe(true)
  for (const data of ['hello', '猫', '\x1bx', '\x1b[1;5A', '\x1b[200~x\x1b[201~'])
    expect(isUserKey(data)).toBe(true)
  for (const data of [
    '\x1b[0n',
    '\x1b[?1;2c',
    '\x1b[1;4R',
    '\x1b]10;rgb:ffff/0000/0000\x07',
    '\x1bP>|ghostty\x1b\\',
  ])
    expect(isUserKey(data)).toBe(false)
})

it('arms one key, locks on a double tap, and clears on a third tap or a delayed second tap', () => {
  const armed = toggleModifier(noModifiers, 'Ctrl', 100)
  expect(applyModifiers('c', armed)).toEqual({ data: '\x03', keys: noModifiers })
  expect(toggleModifier(armed, 'Ctrl', 500)).toEqual(noModifiers)
  const locked = toggleModifier(armed, 'Ctrl', 350)
  expect(locked.Ctrl).toBe('locked')
  const both = toggleModifier(locked, 'Alt', 400)
  const arrow = applyModifiers('\x1b[D', both)
  expect(arrow).toEqual({ data: '\x1b[1;7D', keys: locked })
  expect(applyModifiers('d', arrow.keys)).toEqual({ data: '\x04', keys: locked })
  expect(toggleModifier(locked, 'Ctrl', 500)).toEqual(noModifiers)
  expect(applyModifiers('paste', both)).toEqual({ data: 'paste', keys: both })
})

it('throttles split URL detection and never resurrects a dismissed URL on unrelated output', () => {
  vi.useFakeTimers()
  try {
    const publish = vi.fn<(urls: string[]) => void>()
    const scanner = terminalUrlScanner(publish)
    scanner.append('\x1b[36mhttp://')
    vi.advanceTimersByTime(300)
    const bytes = new TextEncoder().encode('lan.local/猫')
    scanner.append(bytes.subarray(0, -1))
    scanner.append(bytes.subarray(-1))
    vi.advanceTimersByTime(299)
    expect(publish).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(publish).toHaveBeenCalledWith(['http://lan.local/猫'])
    scanner.append(' more output')
    vi.advanceTimersByTime(300)
    expect(publish).toHaveBeenCalledTimes(1)
    scanner.append(' https://obsolete.example')
    scanner.reset()
    vi.advanceTimersByTime(300)
    expect(publish).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})
