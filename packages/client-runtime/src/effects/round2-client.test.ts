import { describe, expect, it } from 'vite-plus/test'
import {
  createLiveAnnouncementQueue,
  CustomFrontendOverrideState,
  exportTableAsAlignedText,
  exportTableAsSvg,
  formatRetryCountdown,
  normalizeSubtaskEndState,
  parseMarkdownTable,
  ScrollFreezeListOrder,
  selectNotificationsToAutoClear,
} from '../index.js'

describe('Round 2 client runtime helpers', () => {
  it('formats live retry countdown and normalizes distinct subtask end states', () => {
    const view = formatRetryCountdown({
      nextRetryAtMs: 10_000,
      nowMs: 2_400,
      attempt: 2,
      maxAttempts: 10,
      reason: 'Rate limited',
    })
    expect(view.label).toBe('Retrying in 8s · attempt 2/10')
    expect(view.ready).toBe(false)

    expect(normalizeSubtaskEndState({ status: 'cancelled', startedAt: undefined }).label).toBe(
      'Not started',
    )
    expect(
      normalizeSubtaskEndState({ status: 'cancelled', startedAt: '2026-12-11T00:00:00Z' }).label,
    ).toBe('Stopped')
    expect(normalizeSubtaskEndState({ interruptedByRestart: true }).label).toBe('Interrupted')
  })

  it('debounces aria-live progress announcements and delivers completion immediately', () => {
    const queue = createLiveAnnouncementQueue({ minIntervalMs: 1000 })
    const seen: string[] = []
    queue.subscribe((item) => seen.push(`${item.politeness}:${item.text}`))

    queue.announceProgress('Fix auth', 'Running tests', 1000)
    queue.announceProgress('Fix auth', 'Still running', 1400) // throttled
    queue.announceCompletion('Fix auth', 'done', 1500) // assertive always fires

    expect(seen).toEqual([
      'polite:Fix auth: Running tests',
      'assertive:Fix auth finished responding.',
    ])
  })

  it('validates custom frontend targets (including LAN HTTP) and restores bundled cleanly', () => {
    const state = new CustomFrontendOverrideState()
    expect(state.apply('http://127.0.0.1:5173').ok).toBe(true)
    expect(state.get().kind).toBe('http-dev-server')
    expect(state.apply('/tmp/my-web-dist').ok).toBe(true)
    expect(state.get().kind).toBe('local-folder')
    expect(state.apply('ftp://invalid.example').ok).toBe(false)
    expect(state.restoreBundled().kind).toBe('bundled')
  })

  it('exports markdown tables as aligned plain text and crisp SVG', () => {
    const parsed = parseMarkdownTable(
      '| Name | Latency |\n| --- | --- |\n| API | 12ms |\n| DB | 4ms |',
    )
    expect(parsed?.rows).toHaveLength(2)
    const aligned = exportTableAsAlignedText(parsed!)
    expect(aligned).toContain('Name')
    expect(aligned).toContain('--+--')
    const svg = exportTableAsSvg(parsed!)
    expect(svg).toContain('<svg')
    expect(svg).toContain('12ms')
  })

  it('freezes mobile thread list order while scrolling and auto-clears read notifications', () => {
    const list = new ScrollFreezeListOrder<{ id: string; title: string }>()
    const initial = list.setItems([
      { id: 'a', title: 'Alpha' },
      { id: 'b', title: 'Beta' },
    ])
    expect(initial.map((x) => x.id)).toEqual(['a', 'b'])

    list.onScrollStart()
    // Reorder arrives mid-scroll: visible order stays frozen!
    const whileScrolling = list.setItems([
      { id: 'b', title: 'Beta updated' },
      { id: 'a', title: 'Alpha' },
      { id: 'c', title: 'Charlie' },
    ])
    expect(whileScrolling.map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(whileScrolling[1]?.title).toBe('Beta updated')

    const released = list.onScrollEnd()
    expect(released.map((x) => x.id)).toEqual(['b', 'a', 'c'])

    const clearIds = selectNotificationsToAutoClear(
      [
        { id: 'n1', taskId: 't1', turnId: 'turn-5' },
        { id: 'n2', taskId: 't2', viewedRevision: 10 },
        { id: 'n3', taskId: 't3', viewedRevision: 12 },
      ],
      new Map([
        ['t1', { lastViewedTurnId: 'turn-5' }],
        ['t2', { viewedRevision: 11 }],
        ['t3', { viewedRevision: 9 }],
      ]),
    )
    expect(clearIds).toEqual(['n1', 'n2'])
  })
})
