import { describe, expect, it } from 'vite-plus/test'
import { clampWindowBounds, parseWindowBounds } from './window-bounds'

describe('window-bounds', () => {
  it('restores valid saved bounds inside the matching monitor', () => {
    const displays = [
      { x: 0, y: 0, width: 1920, height: 1080 },
      { x: 1920, y: 0, width: 2560, height: 1440 },
    ]
    const clamped = clampWindowBounds(
      { x: 2000, y: 120, width: 1400, height: 900, maximized: true },
      displays,
    )
    expect(clamped).toEqual({
      x: 2000,
      y: 120,
      width: 1400,
      height: 900,
      maximized: true,
    })
  })

  it('clamps off-screen bounds back onto a connected monitor', () => {
    const displays = [{ x: 0, y: 0, width: 1440, height: 900 }]
    const clamped = clampWindowBounds({ x: 3200, y: -400, width: 1800, height: 1100 }, displays)
    expect(clamped.x).toBe(0)
    expect(clamped.y).toBe(0)
    expect(clamped.width).toBe(1440)
    expect(clamped.height).toBe(900)
  })

  it('rejects malformed window bounds payloads', () => {
    expect(parseWindowBounds(null)).toBeUndefined()
    expect(parseWindowBounds({ x: 0, y: 0, width: 10, height: 10 })).toBeUndefined()
  })

  it('fits a disconnected monitor window inside a work area smaller than the usual minimum', () => {
    const display = { x: 24, y: 32, width: 776, height: 480 }
    expect(
      clampWindowBounds({ x: -2200, y: -20, width: 1500, height: 920, maximized: true }, [display]),
    ).toEqual({ ...display, maximized: true })
    expect(clampWindowBounds(undefined, [display])).toMatchObject({ width: 776, height: 480 })
  })

  it('preserves negative coordinates on a connected display and clears its menu bar', () => {
    const displays = [
      { x: 0, y: 24, width: 1920, height: 1056 },
      { x: -1440, y: -176, width: 1440, height: 876 },
    ]
    expect(clampWindowBounds({ x: -980, y: -200, width: 1000, height: 650 }, displays)).toEqual({
      x: -1000,
      y: -176,
      width: 1000,
      height: 650,
      maximized: false,
    })
  })

  it('ignores a disconnected display with no usable area', () => {
    const saved = { x: 2120, y: 170, width: 1200, height: 800 }
    expect(
      clampWindowBounds(saved, [
        { x: 1920, y: 0, width: 0, height: 0 },
        { x: 12, y: 26, width: 1280, height: 900 },
      ]),
    ).toMatchObject({ x: 92, y: 126, width: 1200, height: 800 })
  })
})
