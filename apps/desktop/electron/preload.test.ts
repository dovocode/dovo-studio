import { expect, it, vi } from 'vite-plus/test'

const zoom = vi.hoisted(() => ({
  getZoomFactor: vi.fn<() => number>(() => 1),
  setZoomFactor: vi.fn<(factor: number) => void>(),
}))
const expose = vi.hoisted(() => vi.fn<(name: string, api: unknown) => void>())

vi.mock('electron', () => ({
  webFrame: zoom,
  contextBridge: { exposeInMainWorld: expose },
  ipcRenderer: {
    sendSync: vi.fn<() => unknown>(() => ({ value: { theme: 'dark' } })),
    invoke: vi.fn<() => Promise<unknown>>(async () => ({ ok: true })),
    on: vi.fn<() => void>(),
  },
}))

it.each([false, true])(
  'exposes the correct tooltip bridge with DOM mode set to %s',
  async (dom) => {
    const argv = process.argv
    process.argv = [...argv, '--dovo-browser-page', ...(dom ? ['--dovo-dom-tooltips'] : [])]
    vi.stubGlobal('window', new EventTarget())
    expose.mockClear()
    vi.resetModules()
    try {
      await import('./preload')
      const api = expose.mock.calls.find(([name]) => name === 'dovo')?.[1]
      expect(api).toMatchObject({
        browserPageOnly: true,
        onNativeTooltipDismiss: expect.any(Function),
      })
      const hasNativeTooltip = typeof api === 'object' && api !== null && 'nativeTooltip' in api
      expect(hasNativeTooltip).toBe(!dom)
    } finally {
      process.argv = argv
      vi.unstubAllGlobals()
    }
  },
)

it('zooms in single steps from 8 to 32px and leaves handled terminal shortcuts alone', async () => {
  vi.stubGlobal('window', new EventTarget())
  vi.resetModules()
  try {
    await import('./preload')
    const press = (key: string, factor: number, handled = false) => {
      zoom.getZoomFactor.mockReturnValue(factor)
      const event = Object.assign(new Event('keydown', { cancelable: true }), {
        key,
        metaKey: process.platform === 'darwin',
        ctrlKey: process.platform !== 'darwin',
      })
      if (handled) event.preventDefault()
      window.dispatchEvent(event)
    }
    press('=', 1)
    press('+', 2)
    press('-', 0.5)
    press('_', 1)
    press('0', 2)
    press('=', 1, true)
    press('a', 1)
    expect(zoom.setZoomFactor.mock.calls).toEqual([[17 / 16], [2], [0.5], [15 / 16], [1]])
  } finally {
    vi.unstubAllGlobals()
  }
})
