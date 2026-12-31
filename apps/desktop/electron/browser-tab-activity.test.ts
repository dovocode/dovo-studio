import { expect, it, vi } from 'vite-plus/test'
import { createBrowserTabActivity, installBrowserTabActivity } from './browser-tab-activity'

function createFakeContents() {
  const events = new Map<string, Array<(...args: unknown[]) => void>>()
  const ipcEvents = new Map<string, Array<(...args: unknown[]) => void>>()
  const childFrame = { detached: false }
  const mainFrame = { detached: false, framesInSubtree: [childFrame] }
  const contents = {
    mainFrame,
    getTitle: () => 'Example',
    on(name: string, listener: (...args: unknown[]) => void) {
      const list = events.get(name) ?? []
      list.push(listener)
      events.set(name, list)
    },
    ipc: {
      on(name: string, listener: (...args: unknown[]) => void) {
        const list = ipcEvents.get(name) ?? []
        list.push(listener)
        ipcEvents.set(name, list)
      },
    },
  }
  return {
    contents,
    mainFrame,
    childFrame,
    emit: (name: string, ...args: unknown[]) => {
      for (const listener of events.get(name) ?? []) listener(...args)
    },
    ipc: (name: string, senderFrame: unknown, value: unknown) => {
      for (const listener of ipcEvents.get(name) ?? []) listener({ senderFrame }, value)
    },
  }
}

it('tracks media playback across frames, detached iframes, native events, and navigation resets', () => {
  const { contents, mainFrame, childFrame, emit, ipc } = createFakeContents()
  const onChange = vi.fn<() => void>()
  const read = createBrowserTabActivity(contents as never, onChange)

  expect(read().mediaPlaying).toBe(false)

  // Native Chromium media event marks the page playing even without a DOM report.
  emit('media-started-playing')
  expect(read().mediaPlaying).toBe(true)
  expect(onChange).toHaveBeenCalledTimes(1)

  // A child iframe also reports active playback; native pause alone must not drop mediaPlaying.
  ipc('browser:tab-media', childFrame, true)
  expect(onChange).toHaveBeenCalledTimes(2)
  emit('media-paused')
  expect(read().mediaPlaying).toBe(true)
  expect(onChange).toHaveBeenCalledTimes(3)

  // Detaching the child iframe automatically clears its stale media flag.
  childFrame.detached = true
  expect(read().mediaPlaying).toBe(false)

  // Foreign frames outside the page subtree are ignored.
  ipc('browser:tab-media', { detached: false }, true)
  expect(read().mediaPlaying).toBe(false)

  // Main frame playback clears on top-level navigation and render-process crash.
  ipc('browser:tab-media', mainFrame, true)
  expect(read().mediaPlaying).toBe(true)
  emit('did-navigate')
  expect(read().mediaPlaying).toBe(false)

  emit('media-started-playing')
  expect(read().mediaPlaying).toBe(true)
  emit('render-process-gone')
  expect(read().mediaPlaying).toBe(false)
})

it('tracks active socket connections across frames, detached iframes, and navigation resets', () => {
  const { contents, mainFrame, childFrame, emit, ipc } = createFakeContents()
  const onChange = vi.fn<() => void>()
  const read = createBrowserTabActivity(contents as never, onChange)

  expect(read().activeConnections).toBe(false)

  // Child iframe opens a live WebSocket or SSE connection.
  ipc('browser:tab-connections', childFrame, true)
  expect(read().activeConnections).toBe(true)
  expect(onChange).toHaveBeenCalledTimes(1)

  // Duplicate reports do not re-trigger onChange.
  ipc('browser:tab-connections', childFrame, true)
  expect(onChange).toHaveBeenCalledTimes(1)

  // Foreign frames outside the page subtree are ignored.
  ipc('browser:tab-connections', { detached: false }, true)
  expect(onChange).toHaveBeenCalledTimes(1)

  // Detaching the child iframe clears its connection state automatically.
  childFrame.detached = true
  expect(read().activeConnections).toBe(false)

  // Main frame connection clears on navigation and render-process-gone.
  ipc('browser:tab-connections', mainFrame, true)
  expect(read().activeConnections).toBe(true)
  emit('did-navigate')
  expect(read().activeConnections).toBe(false)

  ipc('browser:tab-connections', mainFrame, true)
  expect(read().activeConnections).toBe(true)
  emit('render-process-gone')
  expect(read().activeConnections).toBe(false)
})

it('instruments WebSocket, EventSource, RTCPeerConnection, and WebTransport with zero timers', async () => {
  class FakeWebSocket extends EventTarget {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSING = 2
    static readonly CLOSED = 3
    private _readyState = 1
    get readyState() {
      return this._readyState
    }
    constructor(readonly url: string) {
      super()
    }
    close() {
      this._readyState = 3
      this.dispatchEvent(new Event('close'))
    }
  }
  class FakeEventSource extends EventTarget {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSED = 2
    private _readyState = 1
    get readyState() {
      return this._readyState
    }
    constructor(readonly url: string) {
      super()
    }
    close() {
      this._readyState = 2
    }
    failTerminal() {
      this._readyState = 2
      this.dispatchEvent(new Event('error'))
    }
  }
  class FakeRTCPeerConnection extends EventTarget {
    private _connectionState = 'new'
    private _iceConnectionState = 'new'
    private _signalingState = 'stable'
    get connectionState() {
      return this._connectionState
    }
    get iceConnectionState() {
      return this._iceConnectionState
    }
    get signalingState() {
      return this._signalingState
    }
    setState(conn: string, ice = conn) {
      this._connectionState = conn
      this._iceConnectionState = ice
      this.dispatchEvent(new Event('connectionstatechange'))
    }
    close() {
      this._connectionState = 'closed'
      this._iceConnectionState = 'closed'
      this._signalingState = 'closed'
    }
  }
  class FakeWebTransport {
    resolveClosed!: () => void
    closed = new Promise<void>((resolve) => {
      this.resolveClosed = resolve
    })
    close() {
      this.resolveClosed()
    }
  }

  const fakeWindow = new EventTarget() as unknown as Record<string, unknown>
  fakeWindow.top = fakeWindow
  fakeWindow.isSecureContext = false
  fakeWindow.WebSocket = FakeWebSocket
  fakeWindow.EventSource = FakeEventSource
  fakeWindow.RTCPeerConnection = FakeRTCPeerConnection
  fakeWindow.WebTransport = FakeWebTransport

  const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const origWebSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket')
  const origEventSource = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  const origRTC = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection')
  const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow })
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: FakeWebSocket })
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: FakeEventSource })
  Object.defineProperty(globalThis, 'RTCPeerConnection', {
    configurable: true,
    value: FakeRTCPeerConnection,
  })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} })

  const intervalSpy = vi.spyOn(globalThis, 'setInterval')
  try {
    const reports: boolean[] = []
    installBrowserTabActivity(
      () => {},
      () => {},
      () => {},
      (active) => reports.push(active),
    )

    const WS = fakeWindow.WebSocket as typeof FakeWebSocket
    const ES = fakeWindow.EventSource as typeof FakeEventSource
    const RTC = fakeWindow.RTCPeerConnection as typeof FakeRTCPeerConnection
    const WT = fakeWindow.WebTransport as typeof FakeWebTransport

    // Static properties and instanceof remain intact.
    expect(WS.OPEN).toBe(1)
    const ws = new WS('wss://example.com/live')
    expect(ws instanceof FakeWebSocket).toBe(true)
    expect(ws instanceof WS).toBe(true)
    expect(reports).toEqual([true])
    ws.close()
    expect(reports).toEqual([true, false])

    // EventSource tracks until explicit close() or terminal error.
    const es = new ES('https://example.com/events')
    expect(reports).toEqual([true, false, true])
    es.close()
    expect(reports).toEqual([true, false, true, false])

    const es2 = new ES('https://example.com/events-2')
    expect(reports.at(-1)).toBe(true)
    es2.failTerminal()
    expect(reports.at(-1)).toBe(false)

    // Throwaway RTCPeerConnection in 'new' state does not falsely report active.
    const probe = new RTC()
    expect(probe.connectionState).toBe('new')
    expect(reports.at(-1)).toBe(false)
    probe.setState('connected', 'connected')
    expect(reports.at(-1)).toBe(true)
    probe.close()
    expect(reports.at(-1)).toBe(false)

    // WebTransport tracks until closed promise settles.
    const wt = new WT()
    expect(reports.at(-1)).toBe(true)
    wt.resolveClosed()
    await Promise.resolve()
    await Promise.resolve()
    expect(reports.at(-1)).toBe(false)

    // pagehide drops any remaining active sockets cleanly.
    new WS('wss://example.com/pagehide')
    expect(reports.at(-1)).toBe(true)
    ;(fakeWindow as unknown as EventTarget).dispatchEvent(new Event('pagehide'))
    expect(reports.at(-1)).toBe(false)

    // Zero polling timers created for socket tracking.
    expect(intervalSpy).not.toHaveBeenCalled()
  } finally {
    intervalSpy.mockRestore()
    const restore = (name: string, descriptor: PropertyDescriptor | undefined) => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
    restore('window', origWindow)
    restore('WebSocket', origWebSocket)
    restore('EventSource', origEventSource)
    restore('RTCPeerConnection', origRTC)
    restore('navigator', origNavigator)
  }
})
