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
})
