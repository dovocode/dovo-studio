import { describe, expect, it } from 'vite-plus/test'
import {
  BROWSER_AGENT_ACTIVE_WINDOW_MS,
  BROWSER_AGENT_CURSOR_DIM_OPACITY,
  BROWSER_LOAD_FADE_DURATION_MS,
  BROWSER_LOAD_FLOOR,
  BROWSER_LOAD_PULSE_LOW,
  BROWSER_LOAD_PULSE_QUIET_MS,
  BROWSER_LOAD_TRICKLE_CEILING,
  BROWSER_SCROLL_FOLD_THRESHOLD,
  BROWSER_SCROLL_RESIZE_SETTLE_MS,
  browserAgentPointerOpacity,
  browserBarPresentation,
  createBrowserLoadProgressState,
  createBrowserScrollTracker,
  formatReadableBrowserUrl,
  isBrowserAgentActive,
  isBrowserLoadProgressActive,
  loadStallPulse,
  markBrowserScrollResized,
  offerBrowserScroll,
  resetBrowserScroll,
  resolveBrowserAddressEdit,
  setBrowserBarFolded,
  stepBrowserLoadProgress,
  stepCriticallyDamped,
  trickleLoadProgress,
} from './browser-liveliness.js'

describe('browser load progress physics', () => {
  it('trickles monotonically from the floor toward the 0.9 ceiling without overshooting', () => {
    let value = 0
    for (let i = 0; i < 60; i++) {
      const next = trickleLoadProgress(value, 0.2)
      expect(next).toBeGreaterThanOrEqual(BROWSER_LOAD_FLOOR)
      expect(next).toBeGreaterThanOrEqual(value)
      expect(next).toBeLessThanOrEqual(BROWSER_LOAD_TRICKLE_CEILING)
      value = next
    }
    expect(trickleLoadProgress(0.95, 0.2)).toBe(0.95)
  })

  it('steps critically damped spring smoothly with zero overshoot', () => {
    let value = 0
    let velocity = 0
    for (let i = 0; i < 120; i++) {
      const next = stepCriticallyDamped(value, velocity, 1, 10, 1 / 60)
      expect(next.value).toBeGreaterThanOrEqual(value)
      expect(next.value).toBeLessThanOrEqual(1.0001)
      value = next.value
      velocity = next.velocity
    }
    expect(value).toBeGreaterThan(0.99)
  })

  it('pulses calmly only after the stall quiet period and honors reduced motion', () => {
    expect(loadStallPulse(0, false)).toBe(1)
    expect(loadStallPulse(BROWSER_LOAD_PULSE_QUIET_MS - 1, false)).toBe(1)
    const midPulse = loadStallPulse(BROWSER_LOAD_PULSE_QUIET_MS + 900, false)
    expect(midPulse).toBeCloseTo(BROWSER_LOAD_PULSE_LOW, 2)
    expect(loadStallPulse(BROWSER_LOAD_PULSE_QUIET_MS + 900, true)).toBe(1)
  })

  it('transitions loading -> finishing -> fading -> idle cleanly', () => {
    let state = createBrowserLoadProgressState()
    expect(isBrowserLoadProgressActive(state)).toBe(false)

    state = stepBrowserLoadProgress(state, { loading: true, reportedProgress: 0.35 }, 16)
    expect(state.phase).toBe('loading')
    expect(state.target).toBeGreaterThanOrEqual(0.35)
    expect(state.opacity).toBe(1)

    for (let i = 0; i < 40; i++) {
      state = stepBrowserLoadProgress(state, { loading: false }, 16)
      if (state.phase === 'idle') break
    }
    expect(state.phase).toBe('idle')
    expect(state.opacity).toBe(0)

    // Reduced motion hides immediately once loading completes.
    let reduced = createBrowserLoadProgressState()
    reduced = stepBrowserLoadProgress(
      reduced,
      { loading: true, reportedProgress: 0.5, reducedMotion: true },
      16,
    )
    expect(reduced.fill).toBeGreaterThanOrEqual(0.5)
    reduced = stepBrowserLoadProgress(
      reduced,
      { loading: false, reducedMotion: true },
      BROWSER_LOAD_FADE_DURATION_MS,
    )
    expect(reduced.phase).toBe('idle')
  })
})

describe('resolveBrowserAddressEdit', () => {
  it('strips embedded line breaks from pasted URLs without auto-submitting', () => {
    expect(resolveBrowserAddressEdit('', 'https://example.com/\npath\r\n?q=1')).toEqual({
      value: 'https://example.com/path?q=1',
      shouldSubmit: false,
    })
  })

  it('detects a single trailing Return key on unchanged non-empty text', () => {
    expect(resolveBrowserAddressEdit('http://localhost:3000', 'http://localhost:3000\n')).toEqual({
      value: 'http://localhost:3000',
      shouldSubmit: true,
    })
  })
})

describe('mobile scroll-driven browser bar folding', () => {
  it('folds on downward scroll past threshold, unfolds on upward scroll and near top', () => {
    let tracker = createBrowserScrollTracker(0)
    tracker = offerBrowserScroll(tracker, {
      scrollY: 100,
      contentHeight: 2000,
      viewportHeight: 700,
      nowMs: 100,
    })
    expect(tracker.folded).toBe(false)

    tracker = offerBrowserScroll(tracker, {
      scrollY: 100 + BROWSER_SCROLL_FOLD_THRESHOLD + 6,
      contentHeight: 2000,
      viewportHeight: 700,
      nowMs: 120,
    })
    expect(tracker.folded).toBe(true)

    tracker = offerBrowserScroll(tracker, {
      scrollY: 100,
      contentHeight: 2000,
      viewportHeight: 700,
      nowMs: 140,
    })
    expect(tracker.folded).toBe(false)

    tracker = setBrowserBarFolded(tracker, true)
    tracker = offerBrowserScroll(tracker, {
      scrollY: 4,
      contentHeight: 2000,
      viewportHeight: 700,
      nowMs: 160,
    })
    expect(tracker.folded).toBe(false)
  })

  it('ignores resize settle windows and bottom rubber-band bounce', () => {
    let tracker = createBrowserScrollTracker(0)
    tracker = offerBrowserScroll(tracker, {
      scrollY: 200,
      contentHeight: 2000,
      viewportHeight: 700,
      nowMs: 100,
    })
    tracker = markBrowserScrollResized(tracker, 200)
    tracker = offerBrowserScroll(tracker, {
      scrollY: 320,
      contentHeight: 2000,
      viewportHeight: 700,
      nowMs: 200 + BROWSER_SCROLL_RESIZE_SETTLE_MS - 50,
    })
    expect(tracker.folded).toBe(false)

    tracker = offerBrowserScroll(tracker, {
      scrollY: 420,
      contentHeight: 2000,
      viewportHeight: 700,
      nowMs: 200 + BROWSER_SCROLL_RESIZE_SETTLE_MS + 10,
    })
    expect(tracker.folded).toBe(true)

    // Bottom rubber-band bounce does not flip folded state.
    tracker = offerBrowserScroll(tracker, {
      scrollY: 1302,
      contentHeight: 2000,
      viewportHeight: 700,
      nowMs: 1400,
    })
    expect(tracker.folded).toBe(true)

    expect(resetBrowserScroll(1500).folded).toBe(false)
  })

  it('keeps the bar expanded while editing, searching, or showing a load failure', () => {
    expect(
      browserBarPresentation(true, { editing: false, findOpen: false, loadFailed: false }),
    ).toBe('collapsed')
    expect(
      browserBarPresentation(true, { editing: true, findOpen: false, loadFailed: false }),
    ).toBe('expanded')
    expect(
      browserBarPresentation(true, { editing: false, findOpen: true, loadFailed: false }),
    ).toBe('expanded')
    expect(
      browserBarPresentation(true, { editing: false, findOpen: false, loadFailed: true }),
    ).toBe('expanded')
  })
})

describe('formatReadableBrowserUrl and agent activity timing', () => {
  it('preserves HTTP for LAN/VPN addresses and flags public HTTP explicitly', () => {
    const vpn = formatReadableBrowserUrl('http://100.64.0.2:4310/preview')
    expect(vpn.scheme).toBe('http')
    expect(vpn.host).toBe('100.64.0.2:4310')
    expect(vpn.path).toBe('/preview')
    expect(vpn.local).toBe(true)
    expect(vpn.insecureHttp).toBe(false)

    const pubHttp = formatReadableBrowserUrl('http://example.com/docs')
    expect(pubHttp.scheme).toBe('http')
    expect(pubHttp.local).toBe(false)
    expect(pubHttp.insecureHttp).toBe(true)

    const https = formatReadableBrowserUrl('https://www.github.com/pingdotgg/t3code')
    expect(https.scheme).toBe('https')
    expect(https.host).toBe('github.com')
    expect(https.path).toBe('/pingdotgg/t3code')
    expect(https.insecureHttp).toBe(false)
  })

  it('computes active agent window and calm pointer opacity', () => {
    expect(isBrowserAgentActive(1000, 3000)).toBe(true)
    expect(isBrowserAgentActive(1000, 1000 + BROWSER_AGENT_ACTIVE_WINDOW_MS)).toBe(false)
    expect(browserAgentPointerOpacity(200, false)).toBe(1)
    expect(browserAgentPointerOpacity(1200, false)).toBe(BROWSER_AGENT_CURSOR_DIM_OPACITY)
    expect(browserAgentPointerOpacity(200, true)).toBe(0)
    expect(browserAgentPointerOpacity(6000, false)).toBe(0)
  })
})
