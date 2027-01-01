import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  clearCurrencyRateCache,
  configureCurrencyRateCacheFile,
  convertCurrency,
  getCachedCurrencyRateMetadata,
} from './launcher-rates.js'
import {
  detectLinuxWaylandBackend,
  parseHyprlandActiveWindow,
  parseHyprlandMonitors,
  parseSwayFocusedNode,
  parseSwayOutputs,
} from './launcher-windows.js'

describe('Wave D Electron launcher improvements (#111, #112)', () => {
  it('detects Hyprland, Sway, and KDE KWin Wayland backends and parses compositor state (#111)', () => {
    expect(detectLinuxWaylandBackend({ HYPRLAND_INSTANCE_SIGNATURE: 'sig-1' })).toBe('hyprland')
    expect(detectLinuxWaylandBackend({ SWAYSOCK: '/run/user/1000/sway.sock' })).toBe('sway')
    expect(detectLinuxWaylandBackend({ XDG_CURRENT_DESKTOP: 'KDE' })).toBe('kwin')
    expect(detectLinuxWaylandBackend({ WAYLAND_DISPLAY: 'wayland-0' })).toBeNull()

    const hyprWin = parseHyprlandActiveWindow(
      JSON.stringify({
        address: '0x55a123',
        pid: 9012,
        class: 'Alacritty',
        at: [20, 40],
        size: [900, 600],
        fullscreen: 0,
        floating: true,
      }),
    )
    expect(hyprWin).toMatchObject({
      address: '0x55a123',
      pid: 9012,
      wmClass: 'Alacritty',
      bounds: { x: 20, y: 40, width: 900, height: 600 },
    })

    const hyprMonitors = parseHyprlandMonitors(
      JSON.stringify([
        {
          name: 'DP-1',
          x: 0,
          y: 0,
          width: 2560,
          height: 1440,
          reserved: [0, 32, 0, 0],
          focused: true,
        },
      ]),
    )
    expect(hyprMonitors[0]?.workArea).toEqual({ x: 0, y: 32, width: 2560, height: 1408 })

    const swayNode = parseSwayFocusedNode(
      JSON.stringify({
        id: 1,
        nodes: [
          {
            id: 42,
            pid: 5555,
            app_id: 'foot',
            focused: true,
            fullscreen_mode: 0,
            rect: { x: 0, y: 0, width: 1280, height: 720 },
          },
        ],
      }),
    )
    expect(swayNode).toMatchObject({ id: '42', pid: 5555, wmClass: 'foot' })

    const swayOutputs = parseSwayOutputs(
      JSON.stringify([
        {
          name: 'eDP-1',
          active: true,
          focused: true,
          rect: { x: 0, y: 0, width: 1920, height: 1080 },
        },
      ]),
    )
    expect(swayOutputs[0]?.workArea).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
  })

  describe('disk-persisted exchange rate cache (#112)', () => {
    let dir = ''
    const fetchMock = vi.fn<typeof fetch>()

    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-14T12:00:00.000Z'))
      dir = mkdtempSync(join(tmpdir(), 'dovo-rates-'))
      configureCurrencyRateCacheFile(join(dir, 'rates.json'))
      fetchMock.mockReset()
      vi.stubGlobal('fetch', fetchMock)
    })

    afterEach(() => {
      clearCurrencyRateCache()
      configureCurrencyRateCacheFile(null)
      rmSync(dir, { recursive: true, force: true })
      vi.unstubAllGlobals()
      vi.useRealTimers()
    })

    it('persists rates to disk and serves stale fallback after reload', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ date: '2026-12-11', base: 'EUR', quote: 'USD', rate: 1.09 }]),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      )

      const live = await convertCurrency('EUR', 'USD')
      expect(live.rate).toBe(1.09)
      const meta = getCachedCurrencyRateMetadata('EUR', 'USD')
      expect(meta?.cachedDate).toBe('2026-12-14')
      expect(meta?.stale).toBe(false)

      // Simulate restart by reconfiguring the cache path to force re-hydration from disk.
      configureCurrencyRateCacheFile(join(dir, 'rates.json'))
      vi.advanceTimersByTime(20 * 60 * 1000)
      fetchMock.mockRejectedValueOnce(new Error('offline'))

      const fallback = await convertCurrency('EUR', 'USD')
      expect(fallback).toEqual({
        rate: 1.09,
        date: '2026-12-11',
        source: 'ECB (api.frankfurter.dev)',
        stale: true,
      })
    })
  })
})
