import { decodeResult } from '../../shared/schema.js'
import { describe, expect, it } from 'vite-plus/test'
import {
  previewUrl,
  browserCommandSchema,
  desktopBrowserHostSchema,
  isBrowserLoopbackAddress,
  runningVirtualDevices,
  previewPresetSafeAreaInsets,
  hasNonZeroSafeAreaInsets,
  normalizeBrowserThemeColor,
  browserThemeColorTone,
  type PreviewDevice,
} from './previews'

it('includes only booted simulators and emulators in bulk shutdown', () => {
  const device = (
    id: string,
    platform: PreviewDevice['platform'],
    fields: Partial<PreviewDevice> = {},
  ): PreviewDevice => ({
    id,
    name: id,
    platform,
    state: 'booted',
    runtime: 'fixture',
    ...fields,
  })
  expect(
    runningVirtualDevices([
      device('ios-simulator', 'ios'),
      device('android-emulator', 'android'),
      device('physical-android', 'android', { kind: 'physical' }),
      device('starting-ios', 'ios', { state: 'starting' }),
      device('stopped-android', 'android', { state: 'stopped' }),
    ]).map((value) => value.id),
  ).toEqual(['ios-simulator', 'android-emulator'])
})
describe('preview addresses', () => {
  it.each([
    ['http://localhost:3000/page', true],
    ['http://127.0.0.2:3000', true],
    ['http://[::1]:3000', true],
    ['http://0.0.0.0:3000', true],
    ['http://localhost.example.com', false],
    ['http://127.0.0.1.example.com', false],
    ['https://example.com/?next=http://localhost:3000', false],
    ['ftp://localhost', false],
    ['about:blank', false],
    ['', false],
  ])('classifies browser address %s', (address, expected) => {
    expect(isBrowserLoopbackAddress(address)).toBe(expected)
  })
  it('resolves loopback against the task runtime while retaining port, path and query', () => {
    expect(previewUrl('localhost:3000/demo?q=one', 'http://workstation.internal:8787')).toBe(
      'http://workstation.internal:3000/demo?q=one',
    )
    expect(previewUrl('http://[::1]:8081', 'http://[fd00::1]:8787')).toBe('http://[fd00::1]:8081/')
    expect(previewUrl('https://example.com/demo', 'http://remote:8787')).toBe(
      'https://example.com/demo',
    )
  })
  it.each([
    '',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,hello',
    'https://user:secret@example.com',
  ])('rejects unsafe URL %s', (value) => {
    expect(() => previewUrl(value)).toThrow(/HTTP or HTTPS/)
  })
  it('requires bounded integer native view coordinates', () => {
    expect(
      decodeResult(browserCommandSchema, {
        action: 'show',
        key: 'task',
        url: 'https://example.com',
        bounds: {
          x: -1,
          y: 0,
          width: 100,
          height: 100,
        },
      }).success,
    ).toBe(false)
  })
  it('validates layout updates while an overlay covers a native page', () => {
    const input = {
      action: 'hide',
      key: 'tab',
      occluded: true,
      bounds: { x: 0, y: 44, width: 600, height: 400 },
    }
    expect(decodeResult(browserCommandSchema, input)).toMatchObject({ success: true, data: input })
    expect(
      decodeResult(browserCommandSchema, { ...input, bounds: { ...input.bounds, width: NaN } })
        .success,
    ).toBe(false)
    expect(
      decodeResult(browserCommandSchema, { ...input, bounds: { ...input.bounds, x: -1 } }).success,
    ).toBe(false)
  })
  it('validates a retained live opener with bounded coordinates', () => {
    const input = {
      action: 'show',
      key: 'child',
      url: 'https://example.com',
      bounds: { x: 20, y: 80, width: 500, height: 300 },
      background: { key: 'opener', bounds: { x: 0, y: 40, width: 600, height: 400 } },
    }
    expect(decodeResult(browserCommandSchema, input)).toMatchObject({ success: true, data: input })
    expect(
      decodeResult(browserCommandSchema, {
        ...input,
        background: { ...input.background, bounds: { ...input.background.bounds, width: NaN } },
      }).success,
    ).toBe(false)
  })
  it('preserves a typed passive-overlay focus request without changing ordinary hide commands', () => {
    const input = { action: 'hide', key: 'task', preserveFocus: true }
    expect(decodeResult(browserCommandSchema, input)).toMatchObject({ success: true, data: input })
    expect(decodeResult(browserCommandSchema, { action: 'hide', key: 'task' }).success).toBe(true)
    expect(decodeResult(browserCommandSchema, { ...input, preserveFocus: 'true' }).success).toBe(
      false,
    )
  })
  it('computes preset safe-area insets and validates bounded show insets and corner radii', () => {
    expect(previewPresetSafeAreaInsets('phone', false)).toEqual({
      top: 59,
      right: 0,
      bottom: 34,
      left: 0,
    })
    expect(previewPresetSafeAreaInsets('phone', true)).toEqual({
      top: 0,
      right: 59,
      bottom: 21,
      left: 59,
    })
    expect(previewPresetSafeAreaInsets('tablet', false)).toEqual({
      top: 24,
      right: 0,
      bottom: 20,
      left: 0,
    })
    expect(previewPresetSafeAreaInsets('desktop', false)).toEqual({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    })
    expect(hasNonZeroSafeAreaInsets(previewPresetSafeAreaInsets('phone', false))).toBe(true)
    expect(hasNonZeroSafeAreaInsets(previewPresetSafeAreaInsets('fill', false))).toBe(false)
    expect(hasNonZeroSafeAreaInsets(undefined)).toBe(false)

    const show = {
      action: 'show' as const,
      key: 'tab',
      url: 'https://example.com',
      bounds: { x: 0, y: 52, width: 390, height: 844 },
      safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
      borderRadius: 12,
    }
    expect(decodeResult(browserCommandSchema, show)).toMatchObject({ success: true, data: show })
    expect(
      decodeResult(browserCommandSchema, {
        ...show,
        safeAreaInsets: { ...show.safeAreaInsets, top: -1 },
      }).success,
    ).toBe(false)
    expect(
      decodeResult(browserCommandSchema, {
        ...show,
        safeAreaInsets: { ...show.safeAreaInsets, bottom: 257 },
      }).success,
    ).toBe(false)
    expect(decodeResult(browserCommandSchema, { ...show, borderRadius: 65 }).success).toBe(false)
    expect(decodeResult(browserCommandSchema, { ...show, borderRadius: 12.5 }).success).toBe(false)
  })
  it('canonicalizes opaque webpage theme colors and picks the higher-contrast ink tone', () => {
    expect(normalizeBrowserThemeColor('#fff')).toBe('#ffffff')
    expect(normalizeBrowserThemeColor('#0D1117')).toBe('#0d1117')
    expect(normalizeBrowserThemeColor('#1e3a8aff')).toBe('#1e3a8a')
    expect(normalizeBrowserThemeColor('rgb(30, 58, 138)')).toBe('#1e3a8a')
    expect(normalizeBrowserThemeColor('rgba(255, 255, 255, 0.95)')).toBe('#ffffff')
    expect(normalizeBrowserThemeColor('rgb(15 23 42 / 90%)')).toBe('#0f172a')
    expect(normalizeBrowserThemeColor('rgba(0, 0, 0, 0)')).toBeNull()
    expect(normalizeBrowserThemeColor('#00000040')).toBeNull()
    expect(normalizeBrowserThemeColor('url(https://evil.example)')).toBeNull()
    expect(normalizeBrowserThemeColor('red; background: url(x)')).toBeNull()
    expect(normalizeBrowserThemeColor('rgb(300, 0, 0)')).toBeNull()
    expect(browserThemeColorTone('#ffffff')).toBe('light')
    expect(browserThemeColorTone('#f4f6f8')).toBe('light')
    expect(browserThemeColorTone('#0d1117')).toBe('dark')
    expect(browserThemeColorTone('#1e3a8a')).toBe('dark')
    expect(browserThemeColorTone('#2563eb')).toBe('dark')
  })
})

describe('desktop browser CDP discovery', () => {
  const token = 'a1'.repeat(32)
  const endpoint = `ws://127.0.0.1:43210/${token}/devtools/page/7`
  const accepts = (value: string) =>
    decodeResult(desktopBrowserHostSchema, {
      pid: 123,
      targets: [{ taskId: 'studio:browser', tabId: 'tab-1', profileId: 'work', endpoint: value }],
    }).success

  it('accepts authenticated loopback page endpoints with numeric transport IDs', () => {
    expect(accepts(endpoint)).toBe(true)
  })

  it.each([
    endpoint.replace('127.0.0.1', '192.168.1.2'),
    endpoint.replace('127.0.0.1', 'localhost'),
    endpoint.replace('ws://', 'https://'),
    endpoint.replace('127.0.0.1', 'user:secret@127.0.0.1'),
    endpoint.replace(`${token}/`, ''),
    endpoint.replace(token, 'a1'.repeat(31)),
    endpoint.replace(token, 'z'.repeat(64)),
    endpoint.replace('/page/7', '/browser/7'),
    endpoint.replace('/page/7', '/page/[1,"studio:browser:tab-1"]'),
    `${endpoint}?token=extra`,
    `${endpoint}#fragment`,
    `${endpoint}/extra`,
  ])('rejects endpoints outside the loopback capability format: %s', (value) => {
    expect(accepts(value)).toBe(false)
  })
})
