import { describe, expect, it } from 'vite-plus/test'
import { Osc8LinkTracker, findOsc8UrlAtColumn } from './osc8-links'

const encoder = new TextEncoder()

describe('Osc8LinkTracker', () => {
  it('extracts BEL-terminated and ST-terminated OSC 8 hyperlinks across chunks', () => {
    const tracker = new Osc8LinkTracker()
    const changed1 = tracker.feed(
      encoder.encode('See \x1b]8;;https://docs.dovo.dev/guide\x07the docs\x1b]8;;\x07 for help.\n'),
    )
    expect(changed1).toBe(true)
    expect(tracker.snapshot()).toEqual([{ label: 'the docs', url: 'https://docs.dovo.dev/guide' }])

    // Split ST-terminated sequence across chunks with CSI styling inside the label.
    tracker.feed(encoder.encode('\x1b]8;id=pr;https://github.com/dovo/studio/pull/42\x1b\\'))
    const changed2 = tracker.feed(encoder.encode('\x1b[4mPR #42\x1b[0m\x1b]8;;\x1b\\'))
    expect(changed2).toBe(true)
    expect(tracker.snapshot()).toEqual([
      { label: 'the docs', url: 'https://docs.dovo.dev/guide' },
      { label: 'PR #42', url: 'https://github.com/dovo/studio/pull/42' },
    ])
  })

  it('rejects unsafe javascript: URLs and resolves label hits by column offset', () => {
    const tracker = new Osc8LinkTracker()
    tracker.feed(encoder.encode('\x1b]8;;javascript:alert(1)\x07bad\x1b]8;;\x07'))
    expect(tracker.snapshot()).toEqual([])

    tracker.feed(encoder.encode('\x1b]8;;https://example.com/report\x07Open report\x1b]8;;\x07'))
    const line = 'Build complete: Open report now'
    expect(findOsc8UrlAtColumn(tracker.snapshot(), line, 18)).toBe('https://example.com/report')
    expect(findOsc8UrlAtColumn(tracker.snapshot(), line, 2)).toBeUndefined()
  })
})
