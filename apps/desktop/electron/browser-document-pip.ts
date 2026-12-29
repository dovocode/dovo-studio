import { randomUUID } from 'node:crypto'
import { DOCUMENT_PIP_HEADER_HEIGHT } from './browser-document-pip-controls.js'
import { enterAutomaticVideoPip } from './browser-video-pip.js'
export {
  createDocumentPipWindow,
  dismissDocumentPipWindow,
} from './browser-document-pip-controls.js'

/** A regular same-origin window avoids Electron's broken native Document PiP owner. */
export const DOCUMENT_PIP_NAME = '__dovo_document_picture_in_picture__'

/** One-use window tickets keep a site's ordinary window.open from creating topmost windows. */
export function authorizeDocumentPip(
  contents: Electron.WebContents,
  automaticAllowed: () => boolean,
) {
  let ticket: { name: string; frame: Electron.WebFrameMain; expires: number } | undefined
  contents.ipc.handle(
    'browser:document-pip-auto',
    (event) => event.senderFrame === contents.mainFrame && automaticAllowed(),
  )
  contents.ipc.handle('browser:video-pip-auto', (event) => {
    if (event.senderFrame !== contents.mainFrame || !automaticAllowed()) return false
    return event.senderFrame.executeJavaScript(
      `(${enterAutomaticVideoPip.toString()})(${JSON.stringify(contents.getURL())})`,
      true,
    )
  })
  contents.ipc.handle(
    'browser:document-pip-authorize',
    (event, active: unknown, automatic: unknown) => {
      if (
        event.senderFrame !== contents.mainFrame ||
        !(active === true || (automatic === true && automaticAllowed()))
      )
        return null
      ticket = {
        name: `${DOCUMENT_PIP_NAME}:${randomUUID()}`,
        frame: contents.mainFrame,
        expires: Date.now() + 1000,
      }
      return ticket.name
    },
  )
  return (details: Electron.HandlerDetails) => {
    if (
      !ticket ||
      details.frameName !== ticket.name ||
      ticket.frame !== contents.mainFrame ||
      Date.now() > ticket.expires
    )
      return
    ticket = undefined
    return documentPipWindowOptions(details, contents.getURL())
  }
}

export function documentPipWindowOptions(
  details: Electron.HandlerDetails,
  opener: string,
): Electron.BrowserWindowConstructorOptions | undefined {
  if (!details.frameName.startsWith(`${DOCUMENT_PIP_NAME}:`) || details.url !== 'about:blank')
    return
  const url = new URL(opener)
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
    return
  const dimension = (name: string, fallback: number, min: number, max: number) => {
    const value = Number(new RegExp(`(?:^|,)${name}=([0-9]+)(?:,|$)`).exec(details.features)?.[1])
    return Math.max(min, Math.min(max, value || fallback))
  }
  return {
    frame: false,
    ...(process.platform === 'darwin'
      ? { show: false, type: 'panel' as const }
      : process.platform === 'win32'
        ? { show: false }
        : {}),
    alwaysOnTop: true,
    useContentSize: true,
    autoHideMenuBar: true,
    width: dimension('width', 480, 240, 1920),
    height: dimension('height', 320, 160, 1080) + DOCUMENT_PIP_HEADER_HEIGHT,
    minWidth: 240,
    minHeight: 160 + DOCUMENT_PIP_HEADER_HEIGHT,
    webPreferences: {
      backgroundThrottling: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      disableBlinkFeatures: 'DocumentPictureInPictureAPI',
    },
  }
}

/** Runs before website scripts in the main world. Keep this function self-contained. */
export function installDocumentPictureInPicture(
  automaticAllowed: () => Promise<boolean>,
  authorize: (automatic: boolean) => Promise<string | null>,
  enterVideo: () => Promise<boolean>,
  pipName: string,
) {
  // Capture the guest identity before a site replaces its document or window name.
  const pipGuest = !!window.opener && window.name.startsWith(`${pipName}:`)
  if (
    window !== window.top ||
    !window.isSecureContext ||
    (!/^https?:$/.test(location.protocol) && !(pipGuest && location.href === 'about:blank'))
  )
    return
  // Chromium exposes the interface in PiP too, but forbids opening another window.
  // Sites use this presence check to register their call-return/close lifecycle.
  type Options = {
    width?: number
    height?: number
    disallowReturnToOpener?: boolean
    preferInitialWindowPlacement?: boolean
  }
  // Capture the real primitives before a website replaces them.
  const open = window.open.bind(window)
  const close = window.close
  const apply = Reflect.apply
  const setTimer = window.setTimeout.bind(window)
  const clearTimer = window.clearTimeout.bind(window)
  // Bind Function.call to each captured native method; receivers are supplied explicitly below.
  const dispatch = EventTarget.prototype.dispatchEvent.call.bind(
    Reflect.get(EventTarget.prototype, 'dispatchEvent'),
  )
  const add = EventTarget.prototype.addEventListener.call.bind(
    Reflect.get(EventTarget.prototype, 'addEventListener'),
  )
  const AUTOMATIC_ACTIVATION_MS = 5000
  const HANDLER_FALLBACK_DELAY_MS = 350
  let current: Window | null = null
  let visibilityRevision = 0
  let handlerRevision: number | undefined
  let automaticRevision: number | undefined
  let automaticActivationTimer: number | undefined
  let automaticFallbackTimer: number | undefined
  let pendingAutomaticRequests = 0
  let automaticWindow: Window | null = null
  let automaticVideo: HTMLVideoElement | null = null
  const clearAutomaticFallback = () => {
    if (automaticFallbackTimer !== undefined) {
      clearTimer(automaticFallbackTimer)
      automaticFallbackTimer = undefined
    }
  }
  const clearAutomaticActivation = () => {
    automaticRevision = undefined
    if (automaticActivationTimer !== undefined) {
      clearTimer(automaticActivationTimer)
      automaticActivationTimer = undefined
    }
    clearAutomaticFallback()
  }
  const grantAutomaticActivation = (revision: number) => {
    clearAutomaticActivation()
    automaticRevision = revision
    automaticActivationTimer = setTimer(() => {
      automaticActivationTimer = undefined
      if (automaticRevision === revision) automaticRevision = undefined
    }, AUTOMATIC_ACTIVATION_MS)
  }
  const exitAutomaticVideo = () => {
    if (automaticVideo && document.pictureInPictureElement === automaticVideo)
      void document
        .exitPictureInPicture()
        .catch((error) => console.warn('Could not return automatic PiP to the tab.', error))
    automaticVideo = null
  }
  const automaticActive = () =>
    automaticRevision !== undefined && automaticRevision === visibilityRevision && document.hidden
  let enterHandler: ((event: Event) => void) | null = null
  const token = Symbol()
  class DocumentPictureInPictureEvent extends Event {
    declare readonly window: Window
    constructor(type: string, init: EventInit & { window: Window }) {
      super(type, init)
      if (!init?.window || init.window.window !== init.window)
        throw new TypeError('A PiP event requires a Window.')
      Object.defineProperty(this, 'window', { value: init.window, enumerable: true })
    }
  }
  class DocumentPictureInPicture extends EventTarget {
    constructor(secret: symbol) {
      super()
      if (secret !== token) throw new TypeError('Illegal constructor')
    }
    async requestWindow(options: Options = {}) {
      if (this !== api) throw new TypeError('Illegal invocation')
      if (pipGuest)
        throw new DOMException(
          'Opening a PiP window from a PiP window is not allowed.',
          'NotAllowedError',
        )
      const revision =
        handlerRevision !== undefined
          ? handlerRevision
          : automaticActive()
            ? automaticRevision
            : undefined
      if (revision !== undefined && (revision !== visibilityRevision || !document.hidden))
        throw new DOMException('The tab became visible before PiP could open.', 'AbortError')
      if (!navigator.userActivation.isActive && revision === undefined)
        throw new DOMException('Document PiP requires a user gesture.', 'NotAllowedError')
      const width = Number(options.width ?? 0)
      const height = Number(options.height ?? 0)
      if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0)
        throw new TypeError('PiP dimensions must be finite non-negative numbers.')
      if (width > 0 !== height > 0)
        throw new RangeError('Provide both a width and a height, or neither.')
      if (revision !== undefined) {
        clearAutomaticFallback()
        pendingAutomaticRequests++
      }
      let name: string | null
      try {
        name = await authorize(revision !== undefined)
      } finally {
        if (revision !== undefined) pendingAutomaticRequests--
      }
      if (revision !== undefined && (revision !== visibilityRevision || !document.hidden))
        throw new DOMException('The tab became visible before PiP could open.', 'AbortError')
      if (!name)
        throw new DOMException(
          'Document PiP requires a user gesture or automatic-PiP approval.',
          'NotAllowedError',
        )
      if (current && !current.closed) apply(close, current, [])
      current = null
      const child = open(
        'about:blank',
        name,
        `popup,width=${Math.min(1920, Math.max(240, width || 480))},height=${Math.min(1080, Math.max(160, height || 320))},dovo-disallow-return=${options.disallowReturnToOpener ? 1 : 0}`,
      )
      if (!child) throw new DOMException('The PiP window could not open.', 'NotAllowedError')
      current = child
      if (revision !== undefined) {
        clearAutomaticActivation()
        exitAutomaticVideo()
        automaticWindow = child
      }
      // Relative links and assets retain the opener's base, just as in Document PiP.
      const base = child.document.createElement('base')
      base.href = document.baseURI
      child.document.head.append(base)
      child.document.title = document.title
      add(
        child,
        'pagehide',
        () => {
          if (current === child) current = null
        },
        { once: true },
      )
      const event = new DocumentPictureInPictureEvent('enter', { window: child })
      dispatch(api, event)
      return child
    }
    get window() {
      return current?.closed ? null : current
    }
    get onenter() {
      return enterHandler
    }
    set onenter(handler: ((event: Event) => void) | null) {
      if (enterHandler) this.removeEventListener('enter', enterHandler)
      enterHandler = typeof handler === 'function' ? handler : null
      if (enterHandler) this.addEventListener('enter', enterHandler)
    }
  }
  const api = new DocumentPictureInPicture(token)
  Object.defineProperties(window, {
    DocumentPictureInPicture: { value: DocumentPictureInPicture, configurable: true },
    DocumentPictureInPictureEvent: { value: DocumentPictureInPictureEvent, configurable: true },
    documentPictureInPicture: { value: api, configurable: true },
  })
  if (pipGuest) return
  add(window, 'pagehide', () => {
    if (current && !current.closed) apply(close, current, [])
    current = null
  })
  // Prefer the site's call UI; ordinary video sites use native video PiP instead.
  // Both paths require the site's explicit automatic-PiP approval.
  if (!navigator.mediaSession) return
  const nativeSet = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession)
  let handler: ((details: { reason: string }) => unknown) | null = null
  navigator.mediaSession.setActionHandler = (action, callback) => {
    if (String(action) === 'enterpictureinpicture') {
      handler = callback ? (details) => callback({ action, ...details }) : null
      return
    }
    nativeSet(action, callback)
  }
  let entering = false
  let wasHidden = document.hidden
  add(
    document,
    'enterpictureinpicture',
    (event: Event) => {
      if (automaticRevision === undefined || !(event.target instanceof HTMLVideoElement)) return
      automaticVideo = event.target
      if (!automaticActive()) exitAutomaticVideo()
    },
    true,
  )
  add(
    document,
    'leavepictureinpicture',
    () => {
      automaticVideo = null
    },
    true,
  )
  const enterAutomatic = async (revision: number) => {
    if (entering || !document.hidden || api.window || document.pictureInPictureElement) return
    entering = true
    try {
      if (
        !(await automaticAllowed()) ||
        revision !== visibilityRevision ||
        !document.hidden ||
        api.window
      )
        return
      grantAutomaticActivation(revision)
      if (handler) {
        try {
          handlerRevision = revision
          await handler({ reason: 'contentoccluded' })
        } catch (error) {
          if (!automaticActive()) return
          // Native video requests from a site's handler lack activation in Electron.
          if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') throw error
          if (api.window || !(await enterVideo())) throw error
        } finally {
          if (handlerRevision === revision) handlerRevision = undefined
        }
        if (
          automaticActive() &&
          !pendingAutomaticRequests &&
          !api.window &&
          !document.pictureInPictureElement
        ) {
          // Sites like Teams may dispatch requestWindow() asynchronously after returning
          // from the MediaSession action handler. Give them a brief grace window before
          // falling back to native video PiP while keeping transient activation alive.
          clearAutomaticFallback()
          automaticFallbackTimer = setTimer(() => {
            automaticFallbackTimer = undefined
            if (
              !automaticActive() ||
              pendingAutomaticRequests ||
              api.window ||
              document.pictureInPictureElement
            )
              return
            void enterVideo().catch((error) => {
              if (revision === visibilityRevision && document.hidden)
                console.warn('Could not enter automatic picture-in-picture.', error)
            })
          }, HANDLER_FALLBACK_DELAY_MS)
        }
        return
      }
      if (automaticActive() && !api.window && !document.pictureInPictureElement) {
        await enterVideo()
        clearAutomaticActivation()
      }
    } catch (error) {
      clearAutomaticActivation()
      if (revision === visibilityRevision && document.hidden)
        console.warn('Could not enter automatic picture-in-picture.', error)
    } finally {
      entering = false
      // A newer leave may have arrived while the previous authorization/handler was pending.
      if (document.hidden && revision !== visibilityRevision)
        void enterAutomatic(visibilityRevision)
    }
  }
  add(document, 'visibilitychange', () => {
    const hidden = document.hidden
    if (hidden === wasHidden) return
    wasHidden = hidden
    visibilityRevision++
    if (!hidden) {
      clearAutomaticActivation()
      if (automaticWindow) {
        const closing = automaticWindow
        automaticWindow = null
        if (current === closing) current = null
        if (!closing.closed) apply(close, closing, [])
      }
      exitAutomaticVideo()
      return
    }
    void enterAutomatic(visibilityRevision)
  })
}

export const DOCUMENT_PIP_PRELOAD = `
if (process.isMainFrame) {
contextBridge.executeInMainWorld({
  func: ${installDocumentPictureInPicture.toString()},
  args: [
    () => ipcRenderer.invoke('browser:document-pip-auto'),
    (automatic) => ipcRenderer.invoke('browser:document-pip-authorize', navigator.userActivation.isActive, automatic),
    () => ipcRenderer.invoke('browser:video-pip-auto'),
    ${JSON.stringify(DOCUMENT_PIP_NAME)},
  ],
})
}
`
