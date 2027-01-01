import { describe, expect, it } from 'vite-plus/test'
import { TerminalBellDetector } from './bell-detector.js'

const enc = new TextEncoder()

describe('TerminalBellDetector', () => {
  it('detects standalone BEL characters in terminal output', () => {
    const detector = new TerminalBellDetector()
    expect(detector.feed(enc.encode('hello world'))).toBe(false)
    expect(detector.feed(enc.encode('done\x07'))).toBe(true)
  })

  it('ignores BEL used as an OSC terminator, including split across chunks', () => {
    const detector = new TerminalBellDetector()
    expect(detector.feed(enc.encode('\x1b]0;Window Title\x07'))).toBe(false)
    expect(detector.feed(enc.encode('\x1b]133;D;0'))).toBe(false)
    expect(detector.feed(enc.encode('\x07normal text'))).toBe(false)
    expect(detector.feed(enc.encode('\x07'))).toBe(true)
  })

  it('handles OSC terminated with ST (ESC \\) and resets cleanly', () => {
    const detector = new TerminalBellDetector()
    expect(detector.feed(enc.encode('\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\'))).toBe(
      false,
    )
    expect(detector.feed(enc.encode('\x1b]0;unterminated'))).toBe(false)
    detector.reset()
    expect(detector.feed(enc.encode('\x07'))).toBe(true)
  })
})
