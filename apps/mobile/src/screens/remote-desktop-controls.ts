import type { BotDvrFrame, BotWebRtcSignal } from '@dovo/protocol'

export type RemoteInputMode = 'direct-tap' | 'trackpad'

export type ScreenBounds = {
  width: number
  height: number
}

export type CursorPoint = {
  x: number
  y: number
}

export type TrackpadConfig = {
  sensitivity: number
  acceleration: number
  tapDistancePx: number
  tapDurationMs: number
}

export const DEFAULT_TRACKPAD_CONFIG: TrackpadConfig = {
  sensitivity: 1.35,
  acceleration: 0.45,
  tapDistancePx: 8,
  tapDurationMs: 220,
}

export type LensViewport = {
  active: boolean
  scale: number
  centerX: number
  centerY: number
}

export type RemoteRegion = {
  x: number
  y: number
  width: number
  height: number
}

export type AutoFillPassThroughResult = {
  keystrokes: string[]
  maskedPreview: string
  characterCount: number
  clearedLocalBuffer: true
  persistedToDisk: false
}

export type RemoteTransportSelection = {
  transport: 'webrtc' | 'http-fallback'
  codec: BotWebRtcSignal['codec']
  targetFps: number
  reason: string
  preservesHttpLan: true
}

export function clampRemoteCursor(point: CursorPoint, bounds: ScreenBounds): CursorPoint {
  const maxX = Math.max(0, bounds.width)
  const maxY = Math.max(0, bounds.height)
  return {
    x: Math.min(maxX, Math.max(0, Math.round(point.x))),
    y: Math.min(maxY, Math.max(0, Math.round(point.y))),
  }
}

/** Velocity-sensitive relative trackpad delta for precise pixel targeting on touch screens. */
export function computeTrackpadDelta(
  dx: number,
  dy: number,
  dtMs: number,
  config: TrackpadConfig = DEFAULT_TRACKPAD_CONFIG,
): CursorPoint {
  const safeDt = Math.max(8, Number.isFinite(dtMs) ? dtMs : 16)
  const distance = Math.hypot(dx, dy)
  if (!Number.isFinite(distance) || distance === 0) {
    return { x: 0, y: 0 }
  }
  const speedPxPerMs = distance / safeDt
  const gain = config.sensitivity * (1 + Math.min(2.5, speedPxPerMs * config.acceleration))
  return {
    x: dx * gain,
    y: dy * gain,
  }
}

export function applyTrackpadMove(
  cursor: CursorPoint,
  dx: number,
  dy: number,
  dtMs: number,
  bounds: ScreenBounds,
  config: TrackpadConfig = DEFAULT_TRACKPAD_CONFIG,
): CursorPoint {
  const delta = computeTrackpadDelta(dx, dy, dtMs, config)
  return clampRemoteCursor({ x: cursor.x + delta.x, y: cursor.y + delta.y }, bounds)
}

export function isTrackpadTap(
  totalDistancePx: number,
  durationMs: number,
  config: TrackpadConfig = DEFAULT_TRACKPAD_CONFIG,
): boolean {
  return (
    Number.isFinite(totalDistancePx) &&
    Number.isFinite(durationMs) &&
    totalDistancePx <= config.tapDistancePx &&
    durationMs >= 0 &&
    durationMs <= config.tapDurationMs
  )
}

export function computeTwoFingerScroll(
  dx: number,
  dy: number,
  naturalScroll = true,
): { scrollX: number; scrollY: number } {
  const direction = naturalScroll ? -1 : 1
  return {
    scrollX: Math.round(dx * direction * 1.5),
    scrollY: Math.round(dy * direction * 1.5),
  }
}

export function clampLensScale(scale: number, minScale = 1, maxScale = 4): number {
  if (!Number.isFinite(scale)) return minScale
  return Math.min(maxScale, Math.max(minScale, Number(scale.toFixed(2))))
}

export function defaultLensViewport(bounds: ScreenBounds): LensViewport {
  return {
    active: false,
    scale: 1,
    centerX: Math.round(bounds.width / 2),
    centerY: Math.round(bounds.height / 2),
  }
}

/** Update the pinch-zoom lens centered around a focal point on the remote canvas. */
export function computePinchZoomLens(
  current: LensViewport,
  pinchFactor: number,
  focalPoint: CursorPoint,
  bounds: ScreenBounds,
): LensViewport {
  const nextScale = clampLensScale(current.scale * pinchFactor)
  const clampedFocal = clampRemoteCursor(focalPoint, bounds)
  return {
    active: nextScale > 1.05,
    scale: nextScale,
    centerX: nextScale > 1.05 ? clampedFocal.x : Math.round(bounds.width / 2),
    centerY: nextScale > 1.05 ? clampedFocal.y : Math.round(bounds.height / 2),
  }
}

/** Center and zoom the lens directly onto a CAPTCHA or small control region. */
export function focusCaptchaLens(
  region: RemoteRegion,
  bounds: ScreenBounds,
  zoomScale = 2.75,
): LensViewport {
  const target = clampRemoteCursor(
    {
      x: region.x + region.width / 2,
      y: region.y + region.height / 2,
    },
    bounds,
  )
  const scale = clampLensScale(zoomScale)
  return {
    active: scale > 1.05,
    scale,
    centerX: target.x,
    centerY: target.y,
  }
}

/** Map a touch inside the magnified viewport back to exact remote screen coordinates. */
export function mapLensTapToRemotePixel(
  tap: CursorPoint,
  viewBounds: ScreenBounds,
  lens: LensViewport,
  remoteBounds: ScreenBounds,
): CursorPoint {
  const safeViewW = Math.max(1, viewBounds.width)
  const safeViewH = Math.max(1, viewBounds.height)
  const normalizedX = tap.x / safeViewW
  const normalizedY = tap.y / safeViewH

  if (!lens.active || lens.scale <= 1) {
    return clampRemoteCursor(
      {
        x: normalizedX * remoteBounds.width,
        y: normalizedY * remoteBounds.height,
      },
      remoteBounds,
    )
  }

  const visibleWidth = remoteBounds.width / lens.scale
  const visibleHeight = remoteBounds.height / lens.scale
  const left = Math.min(
    Math.max(0, lens.centerX - visibleWidth / 2),
    Math.max(0, remoteBounds.width - visibleWidth),
  )
  const top = Math.min(
    Math.max(0, lens.centerY - visibleHeight / 2),
    Math.max(0, remoteBounds.height - visibleHeight),
  )

  return clampRemoteCursor(
    {
      x: left + normalizedX * visibleWidth,
      y: top + normalizedY * visibleHeight,
    },
    remoteBounds,
  )
}

/**
 * Convert an OS AutoFill or OTP pass-through value into one-shot keystrokes with zero persistence.
 * Callers must clear their local input state immediately after dispatching the returned keystrokes.
 */
export function prepareAutoFillPassThrough(rawValue: string): AutoFillPassThroughResult | null {
  if (!rawValue || rawValue.length === 0) return null
  const keystrokes = Array.from(rawValue)
  return {
    keystrokes,
    maskedPreview: '*'.repeat(Math.min(keystrokes.length, 12)),
    characterCount: keystrokes.length,
    clearedLocalBuffer: true,
    persistedToDisk: false,
  }
}

/**
 * Choose WebRTC video transport when supported by both device and runtime,
 * falling back cleanly to HTTP/WS streaming over LAN/VPN on older runtimes or constrained networks.
 */
export function selectRemoteDesktopTransport(
  signal: BotWebRtcSignal | null | undefined,
  opts: {
    webrtcAvailable: boolean
    preferHttpFallback?: boolean
    frontierWorkflowsSupported?: boolean
  },
): RemoteTransportSelection {
  if (opts.preferHttpFallback) {
    return {
      transport: 'http-fallback',
      codec: 'jpeg-fallback',
      targetFps: Math.min(signal?.targetFps ?? 15, 20),
      reason: 'HTTP LAN/VPN fallback selected by user.',
      preservesHttpLan: true,
    }
  }
  if (!opts.frontierWorkflowsSupported) {
    return {
      transport: 'http-fallback',
      codec: 'jpeg-fallback',
      targetFps: 15,
      reason: 'Connected computer uses HTTP/WS fallback stream.',
      preservesHttpLan: true,
    }
  }
  if (!opts.webrtcAvailable) {
    return {
      transport: 'http-fallback',
      codec: 'jpeg-fallback',
      targetFps: Math.min(signal?.targetFps ?? 15, 20),
      reason: 'WebRTC receiver unavailable on this device; using HTTP fallback.',
      preservesHttpLan: true,
    }
  }
  if (signal && signal.transport === 'webrtc') {
    return {
      transport: 'webrtc',
      codec: signal.codec === 'jpeg-fallback' ? 'vp8' : signal.codec,
      targetFps: signal.targetFps,
      reason: 'Low-latency WebRTC video channel active.',
      preservesHttpLan: true,
    }
  }
  return {
    transport: 'http-fallback',
    codec: signal?.codec ?? 'jpeg-fallback',
    targetFps: signal?.targetFps ?? 15,
    reason: 'Runtime offered HTTP/WS stream fallback.',
    preservesHttpLan: true,
  }
}

export function selectDvrFrameAtIndex(
  frames: readonly BotDvrFrame[],
  index: number,
): { frame: BotDvrFrame | null; clampedIndex: number } {
  if (frames.length === 0) return { frame: null, clampedIndex: 0 }
  const clampedIndex = Math.min(frames.length - 1, Math.max(0, Math.round(index)))
  return { frame: frames[clampedIndex] ?? null, clampedIndex }
}

export function summarizeDvrPrivacy(frames: readonly BotDvrFrame[]): {
  totalFrames: number
  redactedCount: number
} {
  let redactedCount = 0
  for (const frame of frames) {
    if (frame.redactedForTakeover) redactedCount += 1
  }
  return { totalFrames: frames.length, redactedCount }
}
