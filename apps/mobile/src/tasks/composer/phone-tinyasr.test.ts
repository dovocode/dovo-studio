import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

let mockModule: unknown = null

vi.mock('expo', () => ({
  requireOptionalNativeModule: () => mockModule,
}))

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
}))

describe('phone-tinyasr native boundary', () => {
  beforeEach(() => {
    vi.resetModules()
    mockModule = null
  })

  it('ignores partial or unrelated native module objects without throwing', async () => {
    mockModule = { getSupportedLocales: async () => ({ locales: ['en-US'] }) }
    const mod = await import('./phone-tinyasr')

    expect(mod.getPhoneTinyAsrModule()).toBeNull()
    expect(mod.isPhoneTinyAsrAvailable()).toBe(false)
    expect(await mod.getPhoneTinyAsrStatus()).toEqual({
      engine: false,
      model: false,
      installedTinyAsrPacks: [],
      downloading: false,
      downloaded: 0,
      downloadTotalBytes: 0,
    })

    const unsubscribe = mod.subscribePhoneTinyAsrDownloadProgress(() => {})
    expect(() => unsubscribe()).not.toThrow()
  })

  it('exposes a complete DovoTinyAsr native module and unsubscribes progress listeners', async () => {
    const remove = vi.fn<() => void>()
    const status = {
      engine: true,
      model: true,
      installedTinyAsrPacks: ['en', 'es'],
      downloading: false,
      downloaded: 0,
      downloadTotalBytes: 0,
    }
    const addListener = vi.fn<
      (eventName: string, listener: (event: never) => void) => { remove: () => void }
    >(() => ({ remove }))
    mockModule = {
      isAvailable: () => true,
      getStateAsync: async () => 'inactive',
      getStatusAsync: async () => status,
      requestPermissionsAsync: async () => ({ granted: true }),
      downloadPacksAsync: async () => status,
      cancelDownload: () => {},
      start: () => {},
      stop: () => {},
      abort: () => {},
      addListener,
    }

    const mod = await import('./phone-tinyasr')

    expect(mod.getPhoneTinyAsrModule()).toBe(mockModule)
    expect(mod.isPhoneTinyAsrAvailable()).toBe(true)
    expect(await mod.getPhoneTinyAsrStatus()).toEqual(status)

    const listener = vi.fn<() => void>()
    const unsubscribe = mod.subscribePhoneTinyAsrDownloadProgress(listener)
    expect(addListener).toHaveBeenCalledWith('downloadProgress', listener)
    unsubscribe()
    expect(remove).toHaveBeenCalledOnce()
  })
})
