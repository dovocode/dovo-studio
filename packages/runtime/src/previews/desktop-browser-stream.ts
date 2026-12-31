import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import {
  browserNavigationHistorySchema,
  browserPageCertificateSchema,
  decode,
  previewUrl,
  type RemoteBrowserInput,
} from '@dovo/protocol'
import { HttpError, errorMessage } from '../errors.js'
import type { BrowserFrame, BrowserOutput } from './browser.js'
import { browserScript } from './browser-script.js'
import { DESKTOP_BROWSER_PREFIX, desktopBrowserTarget, desktopKeyInput } from './desktop-browser.js'
import type { BrowserLiveTools } from './browser-live-tools.js'

type Listener = (message: BrowserOutput) => void

type PendingCommand = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

type DesktopStreamSession = {
  id: string
  resourceId: string
  endpoint: string
  certificateSupported: boolean
  socket: WebSocket
  sequence: number
  pending: Map<number, PendingCommand>
  listeners: Set<Listener>
  visibleListeners: Set<Listener>
  streaming: boolean
  width: number
  height: number
  mouseButtons: number
  touching: boolean
  loading: boolean
  loadProgress: number
  mainFrameId: string
  closed: boolean
  frame?: BrowserFrame
  state: Extract<BrowserOutput, { type: 'state' }>
  stateTimer?: ReturnType<typeof setTimeout>
  statePending: boolean
  sharpTimer?: ReturnType<typeof setTimeout>
  sharpVersion: number
  capturingSharpFrame: boolean
  queue: Promise<void>
  queued: number
  /** Adaptive screencast tier & deferred viewer-receipt CDP ack (#66). */
  screencastTier: 'high' | 'medium' | 'low'
  lastTierChangeAt: number
  pendingCdpAck?: number
  pendingCdpAckTimer?: ReturnType<typeof setTimeout>
  /** Emulated phone viewport & page zoom state, cleared on disconnect (#67, #68). */
  phoneLayout: boolean
  zoomFactor: number
  muted: boolean
}

const SCREENCAST_TIERS = {
  high: { quality: 72, everyNthFrame: 1, maxWidth: undefined as number | undefined },
  medium: { quality: 52, everyNthFrame: 2, maxWidth: 1280 as number | undefined },
  low: { quality: 38, everyNthFrame: 3, maxWidth: 960 as number | undefined },
} as const

function chooseScreencastTier(transportMs: number): 'high' | 'medium' | 'low' {
  if (transportMs > 220) return 'low'
  if (transportMs > 80) return 'medium'
  return 'high'
}

const primaryModifier = process.platform === 'darwin' ? 'Meta' : 'Control'

/**
 * Streams a live Desktop Browser workspace tab (`desktop:<tabId>`) over the standard
 * `/ws/browser` protocol via its page-scoped CDP endpoint. Detaching remote viewers
 * stops screencasting without ever closing or resizing the originating desktop tab.
 */
export class DesktopBrowserStream {
  private sessions = new Map<string, Promise<DesktopStreamSession>>()

  constructor(private readonly liveTools?: BrowserLiveTools) {}

  private rewindTabIds(session: DesktopStreamSession): string[] {
    if (!this.liveTools) return []
    const ids: string[] = []
    if (this.liveTools.isRewindEnabled(session.resourceId)) ids.push(session.resourceId)
    if (session.id !== session.resourceId && this.liveTools.isRewindEnabled(session.id)) {
      ids.push(session.id)
    }
    return ids
  }

  private recordRewindFrame(
    session: DesktopStreamSession,
    data: string | Buffer,
    drawnByViewer: boolean,
  ) {
    if (!this.liveTools) return
    const url = session.state.url || ''
    for (const tabId of this.rewindTabIds(session)) {
      this.liveTools.captureRewindFrame(tabId, data, url, drawnByViewer)
    }
  }

  async captureRewindNow(tabId: string): Promise<boolean> {
    if (!this.liveTools?.isRewindEnabled(tabId)) return false
    const pending = this.sessions.get(tabId)
    if (!pending) return false
    const session = await pending.catch(() => undefined)
    if (!session || session.closed) return false
    try {
      const result = (await this.send(session, 'Page.captureScreenshot', {
        format: 'jpeg',
        quality: 85,
        fromSurface: true,
      })) as { data?: string }
      if (!result.data) return false
      return this.liveTools.captureRewindFrame(
        tabId,
        result.data,
        session.state.url || '',
        session.visibleListeners.size > 0,
      )
    } catch {
      return false
    }
  }

  private async sampleSessionRegions(session: DesktopStreamSession): Promise<void> {
    if (!this.liveTools || session.closed) return
    const url = session.state.url || ''
    const bindings = this.liveTools.matchingRegionBindings(url)
    if (!bindings.length) return
    for (const binding of bindings) {
      try {
        const res = (await this.send(session, 'Runtime.evaluate', {
          expression: `(() => { const el = document.querySelector(${JSON.stringify(binding.selector)}); return el ? (el.textContent || '').trim() : null; })()`,
          returnByValue: true,
        })) as { result?: { value?: unknown } }
        const val = res.result?.value
        this.liveTools.recordRegionReading(binding.id, typeof val === 'string' ? val : null)
      } catch {
        // Ignore transient CDP evaluation errors.
      }
    }
  }

  async sampleRegionBindings(): Promise<void> {
    if (!this.liveTools) return
    for (const pending of this.sessions.values()) {
      const session = await pending.catch(() => undefined)
      if (session) await this.sampleSessionRegions(session)
    }
  }

  async open(resourceId: string) {
    if (!resourceId.startsWith(DESKTOP_BROWSER_PREFIX)) {
      throw new HttpError(400, 'Expected a desktop browser target ID.')
    }
    const target = desktopBrowserTarget(resourceId)
    if (!target) {
      throw new HttpError(
        404,
        'Desktop browser tab is not open. Open the tab in the desktop Browser workspace first.',
      )
    }
    let url = ''
    let title = ''
    try {
      const endpoint = new URL(target.endpoint)
      const token = endpoint.pathname.split('/')[1] ?? ''
      const response = await fetch(`http://${endpoint.host}/${token}/json`, {
        signal: AbortSignal.timeout(2000),
      })
      if (response.ok) {
        const list: unknown = await response.json()
        const first = Array.isArray(list) ? (list[0] as { url?: unknown; title?: unknown }) : null
        if (typeof first?.url === 'string') url = first.url
        if (typeof first?.title === 'string') title = first.title
      }
    } catch {
      /* Live CDP attach will publish URL and title immediately. */
    }
    return { url, title }
  }

  private async ensureSession(resourceId: string): Promise<DesktopStreamSession> {
    const existing = this.sessions.get(resourceId)
    if (existing) {
      const session = await existing
      const currentTarget = desktopBrowserTarget(resourceId)
      if (!session.closed && currentTarget?.endpoint === session.endpoint) return session
      this.teardown(session, false)
    }
    const target = desktopBrowserTarget(resourceId)
    if (!target) {
      throw new HttpError(
        404,
        'Desktop browser tab is not open. Open the tab in the desktop Browser workspace first.',
      )
    }
    const pending = this.connect(resourceId, target.endpoint, !!target.certificateSupported).catch(
      (error) => {
        if (this.sessions.get(resourceId) === pending) this.sessions.delete(resourceId)
        throw error
      },
    )
    this.sessions.set(resourceId, pending)
    return pending
  }

  private async connect(
    resourceId: string,
    endpoint: string,
    certificateSupported: boolean,
  ): Promise<DesktopStreamSession> {
    const socket = new WebSocket(endpoint, { maxPayload: 16 * 1024 * 1024 })
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.terminate()
        reject(new HttpError(504, 'Desktop browser connection timed out.'))
      }, 10000)
      socket.once('open', () => {
        clearTimeout(timer)
        resolve()
      })
      socket.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
    })
    const session: DesktopStreamSession = {
      id: randomUUID(),
      resourceId,
      endpoint,
      certificateSupported,
      socket,
      sequence: 0,
      pending: new Map(),
      listeners: new Set(),
      visibleListeners: new Set(),
      streaming: false,
      width: 1280,
      height: 800,
      mouseButtons: 0,
      touching: false,
      loading: false,
      loadProgress: 0,
      mainFrameId: '',
      closed: false,
      state: {
        type: 'state',
        sessionId: '',
        url: '',
        title: '',
        editable: false,
        back: false,
        forward: false,
        loading: false,
        touch: true,
        primaryModifier,
      },
      statePending: false,
      sharpVersion: 0,
      capturingSharpFrame: false,
      queue: Promise.resolve(),
      queued: 0,
      screencastTier: 'high',
      lastTierChangeAt: 0,
      phoneLayout: false,
      zoomFactor: 1,
      muted: false,
    }
    session.state.sessionId = session.id

    socket.on('message', (raw) => {
      let message: {
        id?: number
        method?: string
        params?: Record<string, unknown>
        result?: unknown
        error?: { message?: string }
      }
      try {
        message = JSON.parse(
          (Array.isArray(raw)
            ? Buffer.concat(raw)
            : Buffer.isBuffer(raw)
              ? raw
              : Buffer.from(raw)
          ).toString('utf8'),
        ) as typeof message
      } catch {
        return
      }
      if (message.id !== undefined) {
        const pending = session.pending.get(message.id)
        if (!pending) return
        session.pending.delete(message.id)
        if (message.error) {
          pending.reject(new HttpError(400, message.error.message ?? 'Desktop browser error'))
        } else {
          pending.resolve(message.result)
        }
        return
      }
      if (message.method === 'Page.screencastFrame' && message.params) {
        const data = typeof message.params.data === 'string' ? message.params.data : ''
        const sessionId =
          typeof message.params.sessionId === 'number' ? message.params.sessionId : undefined
        const metadata = message.params.metadata as
          | { deviceWidth?: unknown; deviceHeight?: unknown }
          | undefined
        if (
          typeof metadata?.deviceWidth === 'number' &&
          metadata.deviceWidth > 0 &&
          typeof metadata?.deviceHeight === 'number' &&
          metadata.deviceHeight > 0
        ) {
          session.width = Math.round(metadata.deviceWidth)
          session.height = Math.round(metadata.deviceHeight)
        }
        if (data && (session.visibleListeners.size || this.rewindTabIds(session).length)) {
          this.recordRewindFrame(session, data, session.visibleListeners.size > 0)
        }
        if (data && session.visibleListeners.size) {
          session.frame = {
            type: 'frame',
            data: Buffer.from(data, 'base64'),
            width: session.width,
            height: session.height,
          }
          if (sessionId !== undefined) {
            this.flushPendingCdpAck(session)
            session.pendingCdpAck = sessionId
            session.pendingCdpAckTimer = setTimeout(() => {
              this.flushPendingCdpAck(session)
            }, 450)
          }
          this.emit(session, session.frame)
        } else if (sessionId !== undefined) {
          void this.send(session, 'Page.screencastFrameAck', { sessionId }).catch(() => {})
        }
        return
      }
      if (message.method === 'Page.javascriptDialogOpening' && message.params) {
        const rawType = typeof message.params.type === 'string' ? message.params.type : 'alert'
        const kind =
          rawType === 'confirm' || rawType === 'prompt' || rawType === 'beforeunload'
            ? rawType
            : 'alert'
        this.emit(session, {
          type: 'dialog',
          kind,
          message: typeof message.params.message === 'string' ? message.params.message : '',
          defaultValue:
            typeof message.params.defaultPrompt === 'string' ? message.params.defaultPrompt : '',
        })
        return
      }
      if (message.method === 'Page.frameStartedLoading' && message.params) {
        const frameId = typeof message.params.frameId === 'string' ? message.params.frameId : ''
        if (!session.mainFrameId || !frameId || frameId === session.mainFrameId) {
          session.loading = true
          session.loadProgress = Math.max(
            0.15,
            session.loadProgress < 1 ? session.loadProgress : 0.15,
          )
          this.scheduleState(session)
        }
        return
      }
      if (message.method === 'Page.frameStoppedLoading' && message.params) {
        const frameId = typeof message.params.frameId === 'string' ? message.params.frameId : ''
        if (!session.mainFrameId || !frameId || frameId === session.mainFrameId) {
          session.loading = false
          session.loadProgress = 1
          this.scheduleState(session)
          this.scheduleSharpFrame(session)
        }
        return
      }
      if (
        message.method === 'Page.frameNavigated' ||
        message.method === 'Page.navigatedWithinDocument' ||
        message.method === 'Page.loadEventFired' ||
        message.method === 'Page.domContentEventFired'
      ) {
        if (message.method === 'Page.frameNavigated') {
          const frame = message.params?.frame as { id?: unknown; parentId?: unknown } | undefined
          if (frame && !frame.parentId && typeof frame.id === 'string') {
            session.mainFrameId = frame.id
            session.loadProgress = Math.max(session.loadProgress, 0.55)
          }
        }
        if (message.method === 'Page.domContentEventFired' && session.loading) {
          session.loadProgress = Math.max(session.loadProgress, 0.85)
        }
        if (message.method === 'Page.loadEventFired') {
          session.loading = false
          session.loadProgress = 1
        }
        this.scheduleState(session)
        this.scheduleSharpFrame(session)
        if (
          message.method === 'Page.loadEventFired' ||
          message.method === 'Page.domContentEventFired'
        ) {
          void this.sampleSessionRegions(session)
        }
      }
    })

    socket.once('close', () => {
      if (session.closed) return
      this.teardown(session, true)
    })
    socket.on('error', () => {
      if (!session.closed) socket.close()
    })

    await this.send(session, 'Page.enable').catch(() => {})
    await this.refreshDimensions(session).catch(() => {})
    return session
  }

  private send(
    session: DesktopStreamSession,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<unknown> {
    if (session.closed || session.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new HttpError(503, 'Desktop browser disconnected.'))
    }
    const id = ++session.sequence
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pending.delete(id)
        reject(new HttpError(504, `Desktop browser command timed out: ${method}`))
      }, 10000)
      session.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      session.socket.send(JSON.stringify({ id, method, params }), (error) => {
        if (error) {
          session.pending.delete(id)
          clearTimeout(timer)
          reject(error)
        }
      })
    })
  }

  private cdpAdapter(session: DesktopStreamSession) {
    return {
      send: (method: string, params?: Record<string, unknown>) =>
        this.send(session, method, params),
    }
  }

  private emit(session: DesktopStreamSession, message: BrowserOutput) {
    for (const listener of session.listeners) {
      if (message.type === 'frame' && !session.visibleListeners.has(listener)) continue
      try {
        listener(message)
      } catch (error) {
        console.error('Desktop browser stream client failed', error)
      }
    }
  }

  private async refreshDimensions(session: DesktopStreamSession) {
    const metrics = (await this.send(session, 'Page.getLayoutMetrics')) as {
      cssLayoutViewport?: { clientWidth?: number; clientHeight?: number }
      cssVisualViewport?: { clientWidth?: number; clientHeight?: number }
    }
    const width =
      metrics.cssLayoutViewport?.clientWidth ?? metrics.cssVisualViewport?.clientWidth ?? 0
    const height =
      metrics.cssLayoutViewport?.clientHeight ?? metrics.cssVisualViewport?.clientHeight ?? 0
    if (width > 0 && height > 0) {
      session.width = Math.round(width)
      session.height = Math.round(height)
    }
  }

  private flushPendingCdpAck(session: DesktopStreamSession) {
    if (session.pendingCdpAckTimer) {
      clearTimeout(session.pendingCdpAckTimer)
      session.pendingCdpAckTimer = undefined
    }
    const ackId = session.pendingCdpAck
    if (ackId === undefined) return
    session.pendingCdpAck = undefined
    if (!session.closed && session.socket.readyState === WebSocket.OPEN) {
      void this.send(session, 'Page.screencastFrameAck', { sessionId: ackId }).catch(() => {})
    }
  }

  /** Acknowledge the latest CDP screencast frame when a viewer finishes receiving/decoding it (#66). */
  ackViewerFrame(resourceId: string) {
    const pending = this.sessions.get(resourceId)
    if (!pending) return
    void pending.then((session) => this.flushPendingCdpAck(session)).catch(() => {})
  }

  /** Adapt screencast quality, frame skip, and max width based on measured transport RTT (#66). */
  observeDelivery(resourceId: string, transportMs: number) {
    const pending = this.sessions.get(resourceId)
    if (!pending || !Number.isFinite(transportMs)) return
    void pending
      .then((session) => {
        if (session.closed || !session.streaming) return
        const nextTier = chooseScreencastTier(transportMs)
        const now = Date.now()
        if (nextTier === session.screencastTier || now - session.lastTierChangeAt < 2000) return
        session.screencastTier = nextTier
        session.lastTierChangeAt = now
        const profile = SCREENCAST_TIERS[nextTier]
        void this.send(session, 'Page.startScreencast', {
          format: 'jpeg',
          quality: profile.quality,
          everyNthFrame: profile.everyNthFrame,
          ...(profile.maxWidth ? { maxWidth: profile.maxWidth } : {}),
        }).catch(() => {})
      })
      .catch(() => {})
  }

  private async syncStream(session: DesktopStreamSession) {
    if (session.closed) return
    const wantStream = session.visibleListeners.size > 0
    if (wantStream === session.streaming) return
    session.streaming = wantStream
    if (wantStream) {
      const profile = SCREENCAST_TIERS[session.screencastTier]
      await this.send(session, 'Page.startScreencast', {
        format: 'jpeg',
        quality: profile.quality,
        everyNthFrame: profile.everyNthFrame,
        ...(profile.maxWidth ? { maxWidth: profile.maxWidth } : {}),
      }).catch(() => {
        session.streaming = false
      })
    } else {
      this.flushPendingCdpAck(session)
      await this.send(session, 'Page.stopScreencast').catch(() => {})
    }
  }

  private scheduleSharpFrame(session: DesktopStreamSession, delay = 150) {
    clearTimeout(session.sharpTimer)
    const version = ++session.sharpVersion
    const needsRewind = this.rewindTabIds(session).length > 0
    if ((!session.visibleListeners.size && !needsRewind) || session.closed) return
    session.sharpTimer = setTimeout(() => {
      session.sharpTimer = undefined
      const stillNeedsRewind = this.rewindTabIds(session).length > 0
      if (
        (!session.visibleListeners.size && !stillNeedsRewind) ||
        session.closed ||
        session.capturingSharpFrame
      )
        return
      session.capturingSharpFrame = true
      void (async () => {
        await this.refreshDimensions(session).catch(() => {})
        const result = (await this.send(session, 'Page.captureScreenshot', {
          format: 'jpeg',
          quality: 85,
          fromSurface: true,
        })) as { data?: string }
        if (
          !result.data ||
          version !== session.sharpVersion ||
          (!session.visibleListeners.size && !this.rewindTabIds(session).length)
        )
          return
        this.recordRewindFrame(session, result.data, session.visibleListeners.size > 0)
        if (session.visibleListeners.size) {
          session.frame = {
            type: 'frame',
            data: Buffer.from(result.data, 'base64'),
            width: session.width,
            height: session.height,
            detail: true,
          }
          this.emit(session, session.frame)
        }
      })()
        .catch(() => {})
        .finally(() => {
          session.capturingSharpFrame = false
          if (version !== session.sharpVersion) this.scheduleSharpFrame(session)
        })
    }, delay)
  }

  private scheduleState(session: DesktopStreamSession) {
    if (session.stateTimer || session.closed) return
    session.stateTimer = setTimeout(() => {
      session.stateTimer = undefined
      void this.publishState(session).catch(() => {})
    }, 60)
  }

  private async publishState(session: DesktopStreamSession) {
    if (session.closed) return
    if (session.statePending) {
      this.scheduleState(session)
      return
    }
    session.statePending = true
    try {
      const [historyRaw, infoRaw] = await Promise.all([
        this.send(session, 'Page.getNavigationHistory').catch(() => undefined),
        browserScript(
          this.cdpAdapter(session),
          `(() => {
            let active = document.activeElement;
            while (active && active.shadowRoot && active.shadowRoot.activeElement) {
              active = active.shadowRoot.activeElement;
            }
            const editable =
              (active instanceof HTMLInputElement && !active.disabled && !active.readOnly &&
                ['text', 'search', 'tel', 'url', 'email', 'password', 'number'].includes(active.type)) ||
              (active instanceof HTMLTextAreaElement && !active.disabled && !active.readOnly) ||
              (active instanceof HTMLElement && active.isContentEditable);
            let audible = false;
            for (const el of document.querySelectorAll('audio,video')) {
              if (!el.paused && !el.ended && !el.muted && el.volume > 0) {
                audible = true;
                break;
              }
            }
            return { url: location.href, title: document.title, editable, audible };
          })()`,
        ).catch(() => undefined),
      ])
      const info =
        infoRaw && typeof infoRaw === 'object'
          ? (infoRaw as { url?: unknown; title?: unknown; editable?: unknown; audible?: unknown })
          : undefined
      const history = historyRaw
        ? decode(browserNavigationHistorySchema, historyRaw)
        : { currentIndex: 0, entries: [] }
      const historyStart = Math.max(0, history.currentIndex - 50)
      session.state = {
        type: 'state',
        sessionId: session.id,
        url: typeof info?.url === 'string' ? info.url : session.state.url,
        title: typeof info?.title === 'string' ? info.title : session.state.title,
        editable: Boolean(info?.editable),
        back: history.currentIndex > 0,
        forward: history.currentIndex < history.entries.length - 1,
        navigationHistory: {
          currentIndex: history.currentIndex - historyStart,
          entries: history.entries.slice(historyStart, history.currentIndex + 51),
        },
        loading: session.loading,
        loadProgress: session.loading ? session.loadProgress : 1,
        touch: true,
        primaryModifier,
        zoomFactor: session.zoomFactor,
        phoneLayout: session.phoneLayout,
        audible: session.muted ? false : Boolean(info?.audible),
        muted: session.muted,
      }
      this.emit(session, session.state)
    } finally {
      session.statePending = false
    }
  }

  async attach(resourceId: string, listener: Listener) {
    const session = await this.ensureSession(resourceId)
    session.listeners.add(listener)
    session.visibleListeners.add(listener)
    if (session.frame) listener(session.frame)
    await this.syncStream(session)
    this.scheduleSharpFrame(session, 0)
    await this.publishState(session)
    return () => {
      session.listeners.delete(listener)
      session.visibleListeners.delete(listener)
      void this.syncStream(session).catch(() => {})
      if (!session.listeners.size) {
        // Detach cleanly from the Electron tab without closing it.
        void this.releaseInputsAndDisconnect(session)
      }
    }
  }

  private async releaseInputsAndDisconnect(session: DesktopStreamSession) {
    if (session.closed) return
    try {
      if (session.mouseButtons) {
        session.mouseButtons = 0
        for (const button of ['left', 'middle', 'right'] as const) {
          await this.send(session, 'Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            x: 0,
            y: 0,
            button,
            buttons: 0,
          }).catch(() => {})
        }
      }
      if (session.touching) {
        session.touching = false
        await this.send(session, 'Input.dispatchTouchEvent', {
          type: 'touchCancel',
          touchPoints: [],
        }).catch(() => {})
      }
      if (session.phoneLayout) {
        session.phoneLayout = false
        await this.send(session, 'Emulation.clearDeviceMetricsOverride').catch(() => {})
      }
      if (session.zoomFactor !== 1) {
        session.zoomFactor = 1
        await this.send(session, 'Emulation.setPageScaleFactor', { pageScaleFactor: 1 }).catch(
          () => {},
        )
      }
    } finally {
      if (!session.listeners.size) this.teardown(session, false)
    }
  }

  private teardown(session: DesktopStreamSession, notifyClosed: boolean) {
    if (session.closed) return
    session.closed = true
    clearTimeout(session.stateTimer)
    clearTimeout(session.sharpTimer)
    clearTimeout(session.pendingCdpAckTimer)
    session.pendingCdpAck = undefined
    for (const pending of session.pending.values()) {
      pending.reject(new HttpError(503, 'Desktop browser disconnected.'))
    }
    session.pending.clear()
    const current = this.sessions.get(session.resourceId)
    if (current) {
      void current
        .then((resolved) => {
          if (resolved === session && this.sessions.get(session.resourceId) === current) {
            this.sessions.delete(session.resourceId)
          }
        })
        .catch(() => {})
    }
    if (notifyClosed) {
      this.emit(session, {
        type: 'closed',
        sessionId: session.id,
        reason: 'page',
        byPage: true,
        message: 'Desktop browser tab closed.',
      })
    }
    session.listeners.clear()
    session.visibleListeners.clear()
    if (
      session.socket.readyState === WebSocket.OPEN ||
      session.socket.readyState === WebSocket.CONNECTING
    ) {
      session.socket.close()
    }
  }

  async visibility(resourceId: string, listener: Listener, visible: boolean) {
    const pending = this.sessions.get(resourceId)
    if (!pending) return
    const session = await pending
    if (!session.listeners.has(listener)) return
    if (visible) session.visibleListeners.add(listener)
    else session.visibleListeners.delete(listener)
    await this.syncStream(session)
    if (visible) {
      if (session.frame) listener(session.frame)
      this.scheduleSharpFrame(session, 0)
    }
  }

  async certificate(resourceId: string, authorize: () => void) {
    authorize()
    const pending = this.sessions.get(resourceId)
    if (!pending) throw new HttpError(404, 'Desktop browser stream is not connected.')
    const session = await pending
    if (!session.certificateSupported) {
      throw new HttpError(409, 'Update the desktop app on this computer to view the certificate.')
    }
    return decode(browserPageCertificateSchema, await this.send(session, 'Dovo.getPageCertificate'))
  }

  async input(resourceId: string, input: RemoteBrowserInput, authorize: () => void) {
    const pending = this.sessions.get(resourceId)
    if (!pending) throw new HttpError(404, 'Desktop browser session is not connected.')
    const session = await pending
    if (session.queued >= 100) {
      throw new HttpError(
        429,
        'Browser input is arriving too quickly. Wait for the page to respond.',
      )
    }
    session.queued++
    const operation = session.queue
      .then(async () => {
        authorize()
        await this.applyInput(session, input)
      })
      .finally(() => {
        session.queued--
        this.scheduleSharpFrame(session)
      })
    session.queue = operation.catch(() => {})
    return operation
  }

  private async applyInput(session: DesktopStreamSession, input: RemoteBrowserInput) {
    switch (input.type) {
      case 'status':
        await this.publishState(session)
        return
      case 'resize':
        // Never resize the live Desktop Electron window from a remote viewer; just refresh frame.
        await this.refreshDimensions(session).catch(() => {})
        this.scheduleSharpFrame(session, 0)
        return
      case 'navigate': {
        const url = previewUrl(input.url)
        session.loading = true
        session.loadProgress = 0.15
        session.state = { ...session.state, url, loading: true, loadProgress: 0.15 }
        this.emit(session, session.state)
        await this.send(session, 'Page.navigate', { url })
        this.scheduleState(session)
        return
      }
      case 'back':
      case 'forward': {
        const history = decode(
          browserNavigationHistorySchema,
          await this.send(session, 'Page.getNavigationHistory'),
        )
        const entry = history.entries[history.currentIndex + (input.type === 'back' ? -1 : 1)]
        if (!entry) return
        session.loading = true
        session.loadProgress = 0.15
        await this.send(session, 'Page.navigateToHistoryEntry', { entryId: entry.id })
        this.scheduleState(session)
        return
      }
      case 'navigate-history': {
        await this.send(session, 'Page.navigateToHistoryEntry', { entryId: input.id })
        this.scheduleState(session)
        return
      }
      case 'reload':
        session.loading = true
        session.loadProgress = 0.15
        await this.send(session, 'Page.reload')
        this.scheduleState(session)
        return
      case 'stop':
        session.loading = false
        session.loadProgress = 1
        await this.send(session, 'Page.stopLoading').catch(() => {})
        session.state = { ...session.state, loading: false, loadProgress: 1 }
        this.emit(session, session.state)
        this.scheduleState(session)
        return
      case 'pointer': {
        if (input.pointerType === 'touch') {
          if (input.phase !== 'down' && !session.touching) return
          await this.send(session, 'Input.dispatchTouchEvent', {
            type:
              input.phase === 'down'
                ? 'touchStart'
                : input.phase === 'up'
                  ? 'touchEnd'
                  : 'touchMove',
            touchPoints: input.phase === 'up' ? [] : [{ x: input.x, y: input.y, id: 0 }],
          })
          session.touching = input.phase !== 'up'
          if (input.phase === 'up') this.scheduleState(session)
          return
        }
        const bit = input.button === 'left' ? 1 : input.button === 'right' ? 2 : 4
        if (input.phase === 'down') session.mouseButtons |= bit
        if (input.phase === 'up') session.mouseButtons &= ~bit
        await this.send(session, 'Input.dispatchMouseEvent', {
          type:
            input.phase === 'move'
              ? 'mouseMoved'
              : input.phase === 'down'
                ? 'mousePressed'
                : 'mouseReleased',
          x: input.x,
          y: input.y,
          button: input.phase === 'move' ? 'none' : input.button,
          buttons: session.mouseButtons,
          clickCount: input.phase === 'move' ? 0 : (input.clickCount ?? 1),
          modifiers: (input.modifiers ?? []).reduce(
            (mask, modifier) => mask | { Alt: 1, Control: 2, Meta: 4, Shift: 8 }[modifier],
            0,
          ),
        })
        if (input.phase === 'up') this.scheduleState(session)
        return
      }
      case 'scroll':
        await this.send(session, 'Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: input.x,
          y: input.y,
          deltaX: input.deltaX,
          deltaY: input.deltaY,
        })
        return
      case 'text':
        await this.send(session, 'Input.insertText', { text: input.text })
        return
      case 'key': {
        const keyInput = desktopKeyInput(input.key)
        if (!('code' in keyInput)) {
          await this.send(session, 'Input.insertText', keyInput)
        } else {
          await this.send(session, 'Input.dispatchKeyEvent', { type: 'keyDown', ...keyInput })
          await this.send(session, 'Input.dispatchKeyEvent', {
            type: 'keyUp',
            ...keyInput,
            text: undefined,
          })
        }
        return
      }
      case 'contextMenuHitTest': {
        const hitRaw = await browserScript(
          this.cdpAdapter(session),
          `(() => {
            const target = document.elementFromPoint(${JSON.stringify(input.x)}, ${JSON.stringify(input.y)});
            const link = target?.closest?.('a[href]');
            const img = target instanceof HTMLImageElement ? target : target?.closest?.('img[src]');
            let active = document.activeElement;
            while (active && active.shadowRoot && active.shadowRoot.activeElement) {
              active = active.shadowRoot.activeElement;
            }
            const editable =
              (target instanceof HTMLInputElement && !target.disabled && !target.readOnly) ||
              (target instanceof HTMLTextAreaElement && !target.disabled && !target.readOnly) ||
              (target instanceof HTMLElement && target.isContentEditable) ||
              (active instanceof HTMLInputElement && !active.disabled && !active.readOnly) ||
              (active instanceof HTMLTextAreaElement && !active.disabled && !active.readOnly) ||
              (active instanceof HTMLElement && active.isContentEditable);
            const selectionText = (window.getSelection()?.toString() ?? '').trim().slice(0, 4096);
            return {
              pageUrl: location.href,
              linkUrl: link?.href || undefined,
              imageUrl: img?.currentSrc || img?.src || undefined,
              selectionText: selectionText || undefined,
              editable: Boolean(editable),
            };
          })()`,
        ).catch(() => ({
          pageUrl: session.state.url,
          linkUrl: undefined,
          imageUrl: undefined,
          selectionText: undefined,
          editable: false,
        }))
        const hit = hitRaw as {
          pageUrl?: string
          linkUrl?: string
          imageUrl?: string
          selectionText?: string
          editable?: boolean
        }
        this.emit(session, {
          type: 'contextMenu',
          requestId: input.requestId,
          x: input.x,
          y: input.y,
          pageUrl: (hit.pageUrl ?? session.state.url).slice(0, 4096),
          ...(hit.linkUrl ? { linkUrl: hit.linkUrl.slice(0, 4096) } : {}),
          ...(hit.imageUrl ? { imageUrl: hit.imageUrl.slice(0, 4096) } : {}),
          ...(hit.selectionText ? { selectionText: hit.selectionText } : {}),
          editable: Boolean(hit.editable),
        })
        return
      }
      case 'phoneLayout': {
        if (input.enabled) {
          const width = input.width ?? 390
          const height = input.height ?? 844
          await this.send(session, 'Emulation.setDeviceMetricsOverride', {
            width,
            height,
            deviceScaleFactor: 2,
            mobile: true,
          })
          session.phoneLayout = true
          session.width = width
          session.height = height
        } else {
          await this.send(session, 'Emulation.clearDeviceMetricsOverride')
          session.phoneLayout = false
          await this.refreshDimensions(session).catch(() => {})
        }
        await this.publishState(session)
        this.scheduleSharpFrame(session, 0)
        return
      }
      case 'zoom': {
        const next =
          input.direction === 'reset'
            ? 1
            : input.direction === 'in'
              ? Math.min(2.5, Math.round((session.zoomFactor + 0.15) * 100) / 100)
              : Math.max(0.5, Math.round((session.zoomFactor - 0.15) * 100) / 100)
        session.zoomFactor = next
        await this.send(session, 'Emulation.setPageScaleFactor', { pageScaleFactor: next }).catch(
          async () => {
            await browserScript(
              this.cdpAdapter(session),
              `document.documentElement.style.zoom = ${JSON.stringify(next === 1 ? '' : String(next))}`,
            ).catch(() => {})
          },
        )
        await this.publishState(session)
        this.scheduleSharpFrame(session, 0)
        return
      }
      case 'dialog': {
        await this.send(session, 'Page.handleJavaScriptDialog', {
          accept: input.accept,
          ...(input.text !== undefined ? { promptText: input.text } : {}),
        })
        return
      }
      case 'mute': {
        session.muted = input.muted
        await browserScript(
          this.cdpAdapter(session),
          `(() => { for (const el of document.querySelectorAll('audio,video')) { el.muted = ${JSON.stringify(input.muted)}; } })()`,
        ).catch(() => {})
        await this.publishState(session)
        return
      }
      default: {
        const actionLabels: Record<string, string> = {
          printPdf: 'Print to PDF',
          auth: 'HTTP authentication',
          fileDrop: 'File drop',
          siteSettings: 'Site settings override',
          certBypass: 'TLS certificate bypass',
          openTab: 'Open new tab',
        }
        const label = actionLabels[input.type] ?? input.type
        this.emit(session, {
          type: 'notice',
          message: `${label} is not supported on streamed desktop tabs; perform it directly in the desktop Browser window.`,
        })
        return
      }
    }
  }

  async closeAll() {
    const entries = [...this.sessions.values()]
    this.sessions.clear()
    await Promise.all(
      entries.map((pending) =>
        pending.then((session) => this.teardown(session, false)).catch(() => {}),
      ),
    )
  }

  reportError(error: unknown) {
    return errorMessage(error)
  }
}
