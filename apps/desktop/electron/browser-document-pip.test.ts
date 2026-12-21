import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

vi.mock('./browser-document-pip-controls.js', () => ({
  DOCUMENT_PIP_HEADER_HEIGHT: 36,
  createDocumentPipWindow: vi.fn<() => void>(),
  dismissDocumentPipWindow: vi.fn<() => void>(),
}))

import {
  DOCUMENT_PIP_NAME,
  documentPipWindowOptions,
  installDocumentPictureInPicture,
} from './browser-document-pip'

type MediaSessionHandler = (details: { action: string; reason?: string }) => unknown

interface FakeChildWindow extends EventTarget {
  window: FakeChildWindow
  closed: boolean
  close: ReturnType<typeof vi.fn<() => void>>
  document: {
    title: string
    head: { append: ReturnType<typeof vi.fn<(node: unknown) => void>> }
    createElement: ReturnType<typeof vi.fn<(tag: string) => { href: string }>>
  }
}

function createFakeChildWindow(autoClose = true): FakeChildWindow {
  const target = new EventTarget() as FakeChildWindow
  target.window = target
  target.closed = false
  target.close = vi.fn<() => void>(() => {
    if (autoClose) target.closed = true
  })
  target.document = {
    title: '',
    head: { append: vi.fn<(node: unknown) => void>() },
    createElement: vi.fn<(tag: string) => { href: string }>(() => ({ href: '' })),
  }
  return target
}

function setupMainWorld(options?: {
  automaticAllowed?: () => Promise<boolean>
  authorize?: (automatic: boolean) => Promise<string | null>
  enterVideo?: () => Promise<boolean>
  openChild?: () => FakeChildWindow
}) {
  const doc = new EventTarget() as EventTarget & {
    hidden: boolean
    baseURI: string
    title: string
    pictureInPictureElement: unknown
    exitPictureInPicture: ReturnType<typeof vi.fn<() => Promise<void>>>
  }
  doc.hidden = false
  doc.baseURI = 'https://teams.microsoft.com/v2/'
  doc.title = 'Teams Call'
  doc.pictureInPictureElement = null
  doc.exitPictureInPicture = vi.fn<() => Promise<void>>(async () => {
    doc.pictureInPictureElement = null
  })

  const openedChildren: FakeChildWindow[] = []
  const win = new EventTarget() as EventTarget & {
    top: unknown
    opener: unknown
    name: string
    isSecureContext: boolean
    setTimeout: typeof setTimeout
    clearTimeout: typeof clearTimeout
    open: ReturnType<typeof vi.fn<() => FakeChildWindow>>
    close: (this: FakeChildWindow) => void
    documentPictureInPicture?: {
      window: FakeChildWindow | null
      requestWindow: (opts?: Record<string, unknown>) => Promise<FakeChildWindow>
    }
  }
  win.top = win
  win.opener = null
  win.name = ''
  win.isSecureContext = true
  win.setTimeout = setTimeout
  win.clearTimeout = clearTimeout
  win.open = vi.fn<() => FakeChildWindow>(() => {
    const child = options?.openChild ? options.openChild() : createFakeChildWindow()
    openedChildren.push(child)
    return child
  })
  win.close = function (this: FakeChildWindow) {
    this.close()
  }

  let nextTicket = 0
  const automaticAllowed =
    options?.automaticAllowed ?? vi.fn<() => Promise<boolean>>(async () => true)
  const authorize =
    options?.authorize ??
    vi.fn<(automatic: boolean) => Promise<string | null>>(async (automatic: boolean) =>
      automatic ? `${DOCUMENT_PIP_NAME}:ticket-${++nextTicket}` : null,
    )
  const enterVideo = options?.enterVideo ?? vi.fn<() => Promise<boolean>>(async () => false)

  const nav = {
    userActivation: { isActive: false },
    mediaSession: {
      setActionHandler: vi.fn<(action: string, callback: MediaSessionHandler | null) => void>(
        () => {},
      ),
    },
  }

  class FakeHTMLVideoElement extends EventTarget {}

  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('location', { protocol: 'https:', href: 'https://teams.microsoft.com/v2/' })
  vi.stubGlobal('navigator', nav)
  vi.stubGlobal('HTMLVideoElement', FakeHTMLVideoElement)

  installDocumentPictureInPicture(automaticAllowed, authorize, enterVideo, DOCUMENT_PIP_NAME)

  const setHidden = (hidden: boolean) => {
    doc.hidden = hidden
    doc.dispatchEvent(new Event('visibilitychange'))
  }

  const flushMicrotasks = async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  }

  return {
    win,
    doc,
    nav,
    openedChildren,
    automaticAllowed,
    authorize,
    enterVideo,
    setHidden,
    flushMicrotasks,
    get pip() {
      if (!win.documentPictureInPicture) throw new Error('Document PiP was not installed')
      return win.documentPictureInPicture
    },
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('documentPipWindowOptions', () => {
  it('configures native PiP window options per platform so workspaces and fullscreen stay intact', () => {
    const options = documentPipWindowOptions(
      {
        url: 'about:blank',
        frameName: `${DOCUMENT_PIP_NAME}:abc`,
        disposition: 'new-window',
        features: 'popup,width=420,height=280',
        referrer: { url: '', policy: 'default' },
      },
      'https://teams.microsoft.com/v2/',
    )
    expect(options).toMatchObject({
      frame: false,
      alwaysOnTop: true,
      width: 420,
      height: 316,
    })
    expect(options?.show).toBe(process.platform === 'linux' ? undefined : false)
    expect(options?.type).toBe(process.platform === 'darwin' ? 'panel' : undefined)
  })
})

describe('installDocumentPictureInPicture', () => {
  it('keeps automatic activation alive for async handlers that do not return a promise', async () => {
    vi.useFakeTimers()
    const env = setupMainWorld()
    let deferredRequest: Promise<FakeChildWindow> | undefined

    env.nav.mediaSession.setActionHandler('enterpictureinpicture', () => {
      setTimeout(() => {
        deferredRequest = env.pip.requestWindow({ width: 320, height: 220 })
      }, 100)
    })

    env.setHidden(true)
    await env.flushMicrotasks()
    expect(env.enterVideo).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(100)
    const child = await deferredRequest
    expect(child).toBe(env.openedChildren[0])
    expect(env.pip.window).toBe(child)
    expect(env.enterVideo).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(500)
    expect(env.enterVideo).not.toHaveBeenCalled()

    env.setHidden(false)
    expect(child?.close).toHaveBeenCalledTimes(1)
    expect(env.pip.window).toBeNull()
  })

  it('allows deferred requestWindow after fallback video PiP returns false, until activation expires', async () => {
    vi.useFakeTimers()
    const env = setupMainWorld()

    env.nav.mediaSession.setActionHandler('enterpictureinpicture', () => {})

    env.setHidden(true)
    await env.flushMicrotasks()
    expect(env.enterVideo).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(350)
    expect(env.enterVideo).toHaveBeenCalledTimes(1)

    // Still inside the 5s transient activation window: Teams can still open Document PiP.
    await vi.advanceTimersByTimeAsync(650)
    const child = await env.pip.requestWindow({ width: 320, height: 220 })
    expect(env.pip.window).toBe(child)

    // Once consumed, another automatic call without user gesture is rejected.
    await expect(env.pip.requestWindow()).rejects.toMatchObject({ name: 'NotAllowedError' })
  })

  it('expires automatic activation after 5 seconds when no PiP window opens', async () => {
    vi.useFakeTimers()
    const env = setupMainWorld()

    env.nav.mediaSession.setActionHandler('enterpictureinpicture', () => {})

    env.setHidden(true)
    await vi.advanceTimersByTimeAsync(5000)
    await expect(env.pip.requestWindow()).rejects.toMatchObject({ name: 'NotAllowedError' })
  })

  it('re-enters automatic PiP on rapid return and leave before the previous popup finishes closing', async () => {
    vi.useFakeTimers()
    // Simulate Electron's async popup teardown where close() does not flip .closed synchronously.
    const env = setupMainWorld({ openChild: () => createFakeChildWindow(false) })

    env.nav.mediaSession.setActionHandler('enterpictureinpicture', () => {
      void env.pip.requestWindow({ width: 320, height: 220 })
    })

    env.setHidden(true)
    await env.flushMicrotasks()
    const first = env.openedChildren[0]
    expect(first).toBeDefined()
    expect(env.pip.window).toBe(first)

    // Return to tab: first.close() is called, but first.closed stays false until Electron finishes teardown.
    env.setHidden(false)
    expect(first?.close).toHaveBeenCalledTimes(1)
    expect(first?.closed).toBe(false)
    expect(env.pip.window).toBeNull()

    // Leave again immediately before first finishes closing.
    env.setHidden(true)
    await env.flushMicrotasks()
    const second = env.openedChildren[1]
    expect(second).toBeDefined()
    expect(env.pip.window).toBe(second)

    // Late pagehide from first must not clear the new window.
    first?.dispatchEvent(new Event('pagehide'))
    expect(env.pip.window).toBe(second)
  })

  it('revokes pending automatic activation and cancels fallback when the tab becomes visible', async () => {
    vi.useFakeTimers()
    const env = setupMainWorld()
    let deferredResult: Promise<FakeChildWindow> | undefined

    env.nav.mediaSession.setActionHandler('enterpictureinpicture', () => {
      setTimeout(() => {
        deferredResult = env.pip.requestWindow()
        void deferredResult.catch(() => {})
      }, 100)
    })

    env.setHidden(true)
    await env.flushMicrotasks()

    await vi.advanceTimersByTimeAsync(50)
    env.setHidden(false)

    await vi.advanceTimersByTimeAsync(400)
    await expect(deferredResult).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(env.enterVideo).not.toHaveBeenCalled()
    expect(env.openedChildren).toHaveLength(0)
  })

  it('rejects a stale awaited enterpictureinpicture handler after returning even when userActivation is active', async () => {
    const authorize = vi.fn<(automatic: boolean) => Promise<string | null>>(
      async () => `${DOCUMENT_PIP_NAME}:ticket-1`,
    )
    const env = setupMainWorld({ authorize })
    let releaseHandler: (() => void) | undefined
    let attempts = 0
    let opened = 0

    env.nav.mediaSession.setActionHandler('enterpictureinpicture', async () => {
      attempts++
      await new Promise<void>((resolve) => {
        releaseHandler = resolve
      })
      await env.pip.requestWindow({ width: 320, height: 220 })
      opened++
    })

    env.setHidden(true)
    await env.flushMicrotasks()
    expect(attempts).toBe(1)

    // User returns to the tab and has active user activation (e.g. clicked back to the tab).
    env.nav.userActivation.isActive = true
    env.setHidden(false)
    releaseHandler?.()
    await env.flushMicrotasks()

    expect(opened).toBe(0)
    expect(env.pip.window).toBeNull()
    expect(authorize).not.toHaveBeenCalled()

    // Leaving again starts a fresh automatic PiP attempt.
    env.setHidden(true)
    await env.flushMicrotasks()
    expect(attempts).toBe(2)
  })
})
