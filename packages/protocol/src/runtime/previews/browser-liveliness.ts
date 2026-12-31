// Shared browser liveliness physics, scroll-folding, readable URL formatting,
// and agent-cursor timing helpers used across browser viewer, desktop, and mobile.

export const BROWSER_LOAD_FLOOR = 0.1
export const BROWSER_LOAD_TRICKLE_CEILING = 0.9
export const BROWSER_LOAD_TRICKLE_RATE = 0.3
export const BROWSER_LOAD_FOLLOW_RATE = 10
export const BROWSER_LOAD_FINISH_RATE = 30
export const BROWSER_LOAD_PULSE_QUIET_MS = 1000
export const BROWSER_LOAD_PULSE_PERIOD_MS = 1800
export const BROWSER_LOAD_PULSE_LOW = 0.87
export const BROWSER_LOAD_FINISH_SETTLE = 0.995
export const BROWSER_LOAD_FADE_DURATION_MS = 220

export const BROWSER_SCROLL_FOLD_THRESHOLD = 24
export const BROWSER_SCROLL_PROJECTION_SECONDS = 0.12
export const BROWSER_SCROLL_RESIZE_SETTLE_MS = 1000
export const BROWSER_SCROLL_TOP_REVEAL_PX = 8

export const BROWSER_AGENT_ACTIVE_WINDOW_MS = 5000
export const BROWSER_AGENT_CURSOR_BRIGHT_MS = 700
export const BROWSER_AGENT_CURSOR_DIM_OPACITY = 0.35

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.max(min, Math.min(max, value))
}

/** Monotonic asymptotic trickle toward 0.9 while a page load makes quiet progress. */
export function trickleLoadProgress(current: number, dtSeconds: number): number {
  const safeCurrent = clamp(current, 0, 1)
  if (safeCurrent >= BROWSER_LOAD_TRICKLE_CEILING) return safeCurrent
  const base = Math.max(safeCurrent, BROWSER_LOAD_FLOOR)
  const dt = Math.max(0, Math.min(dtSeconds, 0.25))
  if (dt === 0) return base
  const remaining = BROWSER_LOAD_TRICKLE_CEILING - base
  return BROWSER_LOAD_TRICKLE_CEILING - remaining * Math.exp(-BROWSER_LOAD_TRICKLE_RATE * dt)
}

/** Exact analytical critically damped spring step with zero overshoot. */
export function stepCriticallyDamped(
  value: number,
  velocity: number,
  target: number,
  rate: number,
  dtSeconds: number,
): { value: number; velocity: number } {
  const dt = Math.max(0, Math.min(dtSeconds, 0.25))
  if (dt === 0 || rate <= 0) return { value, velocity }
  const err = value - target
  const decay = Math.exp(-rate * dt)
  const c2 = velocity + rate * err
  const nextErr = (err + c2 * dt) * decay
  const nextVel = (velocity - rate * c2 * dt) * decay
  return {
    value: target + nextErr,
    velocity: nextVel,
  }
}

/** Calm opacity pulse after a load stalls past the quiet window, disabled for reduced motion. */
export function loadStallPulse(stalledMs: number, reducedMotion: boolean): number {
  if (reducedMotion || stalledMs < BROWSER_LOAD_PULSE_QUIET_MS) return 1
  const elapsed = stalledMs - BROWSER_LOAD_PULSE_QUIET_MS
  const phase = (elapsed % BROWSER_LOAD_PULSE_PERIOD_MS) / BROWSER_LOAD_PULSE_PERIOD_MS
  const wave = 0.5 * (1 + Math.cos(phase * Math.PI * 2))
  return BROWSER_LOAD_PULSE_LOW + (1 - BROWSER_LOAD_PULSE_LOW) * wave
}

export type BrowserLoadProgressPhase = 'idle' | 'loading' | 'finishing' | 'fading'

export type BrowserLoadProgressState = {
  phase: BrowserLoadProgressPhase
  fill: number
  velocity: number
  target: number
  opacity: number
  stalledMs: number
  fadeElapsedMs: number
  lastReported: number
}

export type BrowserLoadProgressInput = {
  loading: boolean
  reportedProgress?: number
  reducedMotion?: boolean
}

export function createBrowserLoadProgressState(): BrowserLoadProgressState {
  return {
    phase: 'idle',
    fill: 0,
    velocity: 0,
    target: 0,
    opacity: 0,
    stalledMs: 0,
    fadeElapsedMs: 0,
    lastReported: 0,
  }
}

export function isBrowserLoadProgressActive(state: BrowserLoadProgressState): boolean {
  return state.phase !== 'idle'
}

/** Advance load progress bar state by `dtMs` using critically damped follow + stall breathing. */
export function stepBrowserLoadProgress(
  state: BrowserLoadProgressState,
  input: BrowserLoadProgressInput,
  dtMs: number,
): BrowserLoadProgressState {
  const dt = Math.max(0, Math.min(dtMs, 250))
  const dtSeconds = dt / 1000
  const reducedMotion = input.reducedMotion === true
  const reported =
    typeof input.reportedProgress === 'number' && Number.isFinite(input.reportedProgress)
      ? clamp(input.reportedProgress, 0, 1)
      : undefined

  if (input.loading) {
    const starting = state.phase === 'idle' || state.phase === 'fading'
    const baseFill = starting ? 0 : state.fill
    const baseVelocity = starting ? 0 : state.velocity
    const baseLastReported = starting ? 0 : state.lastReported
    const baseTarget = starting ? BROWSER_LOAD_FLOOR : Math.max(BROWSER_LOAD_FLOOR, state.target)
    const reportedAdvanced = reported !== undefined && reported > baseLastReported + 0.005
    const nextLastReported =
      reported !== undefined ? Math.max(baseLastReported, reported) : baseLastReported
    const trickled = trickleLoadProgress(baseTarget, dtSeconds)
    const nextTarget =
      reported !== undefined ? Math.max(trickled, reported, BROWSER_LOAD_FLOOR) : trickled
    const nextStalledMs = starting || reportedAdvanced ? 0 : state.stalledMs + dt

    if (reducedMotion) {
      return {
        phase: 'loading',
        fill: clamp(nextTarget, BROWSER_LOAD_FLOOR, 0.99),
        velocity: 0,
        target: nextTarget,
        opacity: 1,
        stalledMs: nextStalledMs,
        fadeElapsedMs: 0,
        lastReported: nextLastReported,
      }
    }

    const stepped = stepCriticallyDamped(
      baseFill,
      baseVelocity,
      nextTarget,
      BROWSER_LOAD_FOLLOW_RATE,
      dtSeconds,
    )
    const fill = clamp(stepped.value, 0, 0.995)
    return {
      phase: 'loading',
      fill,
      velocity: stepped.velocity,
      target: nextTarget,
      opacity: loadStallPulse(nextStalledMs, false),
      stalledMs: nextStalledMs,
      fadeElapsedMs: 0,
      lastReported: nextLastReported,
    }
  }

  if (state.phase === 'idle') return state

  if (reducedMotion) {
    return createBrowserLoadProgressState()
  }

  if (state.phase === 'loading' || state.phase === 'finishing') {
    const stepped = stepCriticallyDamped(
      state.fill,
      state.velocity,
      1,
      BROWSER_LOAD_FINISH_RATE,
      dtSeconds,
    )
    const fill = clamp(stepped.value, 0, 1)
    if (fill >= BROWSER_LOAD_FINISH_SETTLE) {
      return {
        phase: 'fading',
        fill: 1,
        velocity: 0,
        target: 1,
        opacity: 1,
        stalledMs: 0,
        fadeElapsedMs: 0,
        lastReported: 1,
      }
    }
    return {
      phase: 'finishing',
      fill,
      velocity: stepped.velocity,
      target: 1,
      opacity: 1,
      stalledMs: 0,
      fadeElapsedMs: 0,
      lastReported: 1,
    }
  }

  const fadeElapsedMs = state.fadeElapsedMs + dt
  if (fadeElapsedMs >= BROWSER_LOAD_FADE_DURATION_MS) {
    return createBrowserLoadProgressState()
  }
  const opacity = clamp(1 - fadeElapsedMs / BROWSER_LOAD_FADE_DURATION_MS, 0, 1)
  return {
    phase: 'fading',
    fill: 1,
    velocity: 0,
    target: 1,
    opacity,
    stalledMs: 0,
    fadeElapsedMs,
    lastReported: 1,
  }
}

/**
 * Resolve address-bar edits with embedded newlines: strip wrapped line breaks on paste,
 * and signal submit when a single Return key inserted a newline into unchanged text.
 */
export function resolveBrowserAddressEdit(
  previous: string,
  next: string,
): { value: string; shouldSubmit: boolean } {
  if (!next.includes('\n') && !next.includes('\r')) {
    return { value: next, shouldSubmit: false }
  }
  const cleaned = next.replace(/[\r\n]+/g, '')
  const singleReturn =
    cleaned === previous &&
    cleaned.trim().length > 0 &&
    (next === `${previous}\n` || next === `${previous}\r` || next === `${previous}\r\n`)
  if (singleReturn) {
    return { value: cleaned, shouldSubmit: true }
  }
  return { value: cleaned.trim(), shouldSubmit: false }
}

export type BrowserBarHoldReason = {
  editing: boolean
  findOpen: boolean
  loadFailed: boolean
  drawerOpen?: boolean
}

export function browserBarPresentation(
  folded: boolean,
  hold: BrowserBarHoldReason,
): 'expanded' | 'collapsed' {
  if (hold.editing || hold.findOpen || hold.loadFailed || hold.drawerOpen) {
    return 'expanded'
  }
  return folded ? 'collapsed' : 'expanded'
}

export type BrowserScrollSample = {
  scrollY: number
  contentHeight: number
  viewportHeight: number
  velocityY?: number
  nowMs: number
  dragging?: boolean
}

export type BrowserScrollTrackerState = {
  folded: boolean
  lastScrollY: number | undefined
  accumulatedDelta: number
  suppressUntilMs: number
}

export function createBrowserScrollTracker(nowMs = 0): BrowserScrollTrackerState {
  return {
    folded: false,
    lastScrollY: undefined,
    accumulatedDelta: 0,
    suppressUntilMs: nowMs,
  }
}

export function resetBrowserScroll(nowMs = 0): BrowserScrollTrackerState {
  return createBrowserScrollTracker(nowMs)
}

export function markBrowserScrollResized(
  state: BrowserScrollTrackerState,
  nowMs: number,
): BrowserScrollTrackerState {
  return {
    ...state,
    accumulatedDelta: 0,
    suppressUntilMs: Math.max(state.suppressUntilMs, nowMs + BROWSER_SCROLL_RESIZE_SETTLE_MS),
  }
}

export function setBrowserBarFolded(
  state: BrowserScrollTrackerState,
  folded: boolean,
): BrowserScrollTrackerState {
  return {
    ...state,
    folded,
    accumulatedDelta: 0,
  }
}

/**
 * Pure Ardia-style scroll-folding state machine:
 * unfolds near the top, ignores rubber-band bounce at the bottom and layout-resize
 * settle windows, and applies velocity-projected threshold hysteresis.
 */
export function offerBrowserScroll(
  state: BrowserScrollTrackerState,
  sample: BrowserScrollSample,
): BrowserScrollTrackerState {
  const scrollY = Number.isFinite(sample.scrollY) ? sample.scrollY : 0
  const contentHeight = Number.isFinite(sample.contentHeight) ? sample.contentHeight : 0
  const viewportHeight = Number.isFinite(sample.viewportHeight) ? sample.viewportHeight : 0
  const maxScroll = Math.max(0, contentHeight - viewportHeight)

  // Short pages that do not meaningfully scroll always stay expanded.
  if (maxScroll <= BROWSER_SCROLL_FOLD_THRESHOLD) {
    return {
      ...state,
      folded: false,
      lastScrollY: Math.max(0, scrollY),
      accumulatedDelta: 0,
    }
  }

  // Top of page (or rubber-band overscroll above top) always reveals the full bar.
  if (scrollY <= BROWSER_SCROLL_TOP_REVEAL_PX) {
    return {
      ...state,
      folded: false,
      lastScrollY: Math.max(0, scrollY),
      accumulatedDelta: 0,
    }
  }

  // Ignore bottom rubber-band bounce jitter so reaching the footer does not flicker the bar.
  if (scrollY >= maxScroll - 4) {
    return {
      ...state,
      lastScrollY: Math.min(scrollY, maxScroll),
      accumulatedDelta: 0,
    }
  }

  if (state.lastScrollY === undefined) {
    return {
      ...state,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
    }
  }

  if (sample.nowMs < state.suppressUntilMs) {
    return {
      ...state,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
    }
  }

  const deltaY = scrollY - state.lastScrollY
  if (Math.abs(deltaY) < 0.5) {
    return { ...state, lastScrollY: scrollY }
  }

  const velocityProjection =
    typeof sample.velocityY === 'number' && Number.isFinite(sample.velocityY)
      ? sample.velocityY * BROWSER_SCROLL_PROJECTION_SECONDS
      : 0
  const sameDirection =
    state.accumulatedDelta === 0 || Math.sign(state.accumulatedDelta) === Math.sign(deltaY)
  const accumulatedDelta = sameDirection ? state.accumulatedDelta + deltaY : deltaY
  const projected = accumulatedDelta + velocityProjection

  if (!state.folded && projected >= BROWSER_SCROLL_FOLD_THRESHOLD) {
    return {
      ...state,
      folded: true,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
    }
  }

  if (state.folded && projected <= -BROWSER_SCROLL_FOLD_THRESHOLD) {
    return {
      ...state,
      folded: false,
      lastScrollY: scrollY,
      accumulatedDelta: 0,
    }
  }

  return {
    ...state,
    lastScrollY: scrollY,
    accumulatedDelta,
  }
}

export type ReadableBrowserUrl = {
  scheme: 'https' | 'http' | 'other'
  host: string
  path: string
  full: string
  insecureHttp: boolean
  local: boolean
}

function isLocalOrPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.lan') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.ts.net')
  ) {
    return true
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower)
  if (!ipv4) return false
  const a = Number(ipv4[1])
  const b = Number(ipv4[2])
  if (a === 10 || a === 127) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  // RFC 6598 CGNAT (Tailscale / NetBird VPN overlay space)
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

/**
 * Split a URL into bold host + muted path for crisp unfocused address bars.
 * Never upgrades HTTP to HTTPS and flags non-local plain HTTP explicitly.
 */
export function formatReadableBrowserUrl(rawUrl: string): ReadableBrowserUrl {
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed === 'about:blank') {
    return {
      scheme: 'other',
      host: '',
      path: '',
      full: '',
      insecureHttp: false,
      local: false,
    }
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      const scheme = parsed.protocol === 'https:' ? 'https' : 'http'
      const local = isLocalOrPrivateHost(parsed.hostname)
      const host = parsed.host.replace(/^www\./i, '')
      const rawPath = `${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}${parsed.hash}`
      return {
        scheme,
        host,
        path: rawPath,
        full: trimmed,
        insecureHttp: scheme === 'http' && !local,
        local,
      }
    }
    return {
      scheme: 'other',
      host: trimmed,
      path: '',
      full: trimmed,
      insecureHttp: false,
      local: false,
    }
  } catch {
    return {
      scheme: 'other',
      host: trimmed,
      path: '',
      full: trimmed,
      insecureHttp: false,
      local: false,
    }
  }
}

export function isBrowserAgentActive(
  agentActiveAt: number | undefined,
  nowMs = Date.now(),
  windowMs = BROWSER_AGENT_ACTIVE_WINDOW_MS,
): boolean {
  if (typeof agentActiveAt !== 'number' || !Number.isFinite(agentActiveAt)) return false
  const elapsed = nowMs - agentActiveAt
  return elapsed >= -1000 && elapsed < windowMs
}

export function browserAgentPointerOpacity(elapsedMs: number, userControlled: boolean): number {
  if (userControlled || !Number.isFinite(elapsedMs) || elapsedMs < 0) return 0
  if (elapsedMs < BROWSER_AGENT_CURSOR_BRIGHT_MS) return 1
  if (elapsedMs < BROWSER_AGENT_ACTIVE_WINDOW_MS) return BROWSER_AGENT_CURSOR_DIM_OPACITY
  return 0
}
