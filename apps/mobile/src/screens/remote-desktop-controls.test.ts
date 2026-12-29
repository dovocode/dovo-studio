import type { BotDvrFrame, BotWebRtcSignal } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import {
  applyTrackpadMove,
  computePinchZoomLens,
  computeTrackpadDelta,
  computeTwoFingerScroll,
  defaultLensViewport,
  focusCaptchaLens,
  isTrackpadTap,
  mapLensTapToRemotePixel,
  prepareAutoFillPassThrough,
  selectDvrFrameAtIndex,
  selectRemoteDesktopTransport,
  summarizeDvrPrivacy,
} from './remote-desktop-controls'

describe('remote-desktop-controls', () => {
  const bounds = { width: 1440, height: 900 }

  it('computes accelerated relative trackpad moves clamped to screen bounds', () => {
    const slow = computeTrackpadDelta(4, 0, 100)
    const fast = computeTrackpadDelta(40, 0, 16)
    expect(fast.x / 40).toBeGreaterThan(slow.x / 4)

    const moved = applyTrackpadMove({ x: 1430, y: 10 }, 50, -40, 16, bounds)
    expect(moved).toEqual({ x: 1440, y: 0 })

    expect(isTrackpadTap(3, 120)).toBe(true)
    expect(isTrackpadTap(20, 120)).toBe(false)
    expect(isTrackpadTap(2, 500)).toBe(false)

    expect(computeTwoFingerScroll(10, -20, true)).toEqual({ scrollX: -15, scrollY: 30 })
  })

  it('zooms lens onto CAPTCHA regions and maps magnified taps back to remote pixels', () => {
    const initial = defaultLensViewport(bounds)
    const pinched = computePinchZoomLens(initial, 2.5, { x: 720, y: 450 }, bounds)
    expect(pinched.active).toBe(true)
    expect(pinched.scale).toBe(2.5)

    const captchaLens = focusCaptchaLens({ x: 600, y: 400, width: 240, height: 100 }, bounds, 2.75)
    expect(captchaLens.active).toBe(true)
    expect(captchaLens.centerX).toBe(720)
    expect(captchaLens.centerY).toBe(450)

    const centerHit = mapLensTapToRemotePixel(
      { x: 200, y: 100 },
      { width: 400, height: 200 },
      captchaLens,
      bounds,
    )
    expect(centerHit).toEqual({ x: 720, y: 450 })
  })

  it('prepares zero-persistence AutoFill keystrokes without retaining raw secret previews', () => {
    const payload = prepareAutoFillPassThrough('482910')
    expect(payload).toEqual({
      keystrokes: ['4', '8', '2', '9', '1', '0'],
      maskedPreview: '******',
      characterCount: 6,
      clearedLocalBuffer: true,
      persistedToDisk: false,
    })
    expect(payload?.maskedPreview).not.toContain('4')
    expect(prepareAutoFillPassThrough('')).toBeNull()
  })

  it('selects WebRTC when supported and falls back cleanly to HTTP LAN/VPN otherwise', () => {
    const signal: BotWebRtcSignal = {
      sessionId: 'sess-1',
      botId: 'bot-1',
      transport: 'webrtc',
      codec: 'h264',
      targetFps: 30,
      cdpFastPathEnabled: true,
      takeoverLocked: false,
      warmStandbyState: 'running',
    }

    const webrtc = selectRemoteDesktopTransport(signal, {
      webrtcAvailable: true,
      frontierWorkflowsSupported: true,
    })
    expect(webrtc.transport).toBe('webrtc')
    expect(webrtc.codec).toBe('h264')
    expect(webrtc.preservesHttpLan).toBe(true)

    const olderRuntime = selectRemoteDesktopTransport(signal, {
      webrtcAvailable: true,
      frontierWorkflowsSupported: false,
    })
    expect(olderRuntime.transport).toBe('http-fallback')

    const userOverride = selectRemoteDesktopTransport(signal, {
      webrtcAvailable: true,
      frontierWorkflowsSupported: true,
      preferHttpFallback: true,
    })
    expect(userOverride.transport).toBe('http-fallback')
  })

  it('clamps DVR scrubber indices and counts takeover-redacted frames', () => {
    const frames: BotDvrFrame[] = [
      {
        seq: 1,
        timestamp: '2026-12-29T10:00:00.000Z',
        actionKind: 'navigate',
        label: 'Opened billing dashboard',
        redactedForTakeover: false,
      },
      {
        seq: 2,
        timestamp: '2026-12-29T10:00:08.000Z',
        actionKind: 'takeover_paused',
        label: 'Human takeover active (recording paused)',
        redactedForTakeover: true,
      },
    ]

    expect(selectDvrFrameAtIndex(frames, 99).clampedIndex).toBe(1)
    expect(selectDvrFrameAtIndex(frames, -3).clampedIndex).toBe(0)
    expect(summarizeDvrPrivacy(frames)).toEqual({ totalFrames: 2, redactedCount: 1 })
  })
})
