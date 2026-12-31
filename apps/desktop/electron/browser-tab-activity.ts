import { browserTabBadge } from '@dovo/protocol'

type Devices = { camera: boolean; microphone: boolean; screenSharing: boolean }
const idle = (): Devices => ({ camera: false, microphone: false, screenSharing: false })

/** Runs before website scripts in every frame. Keep this function self-contained. */
export function installBrowserTabActivity(
  report: (state: { camera: boolean; microphone: boolean; screenSharing: boolean }) => void,
  badge: (value: number | 'unread' | null) => void,
  media: (playing: boolean) => void,
  connections?: (active: boolean) => void,
) {
  if (window === window.top && window.isSecureContext) {
    const set = navigator.setAppBadge?.bind(navigator)
    const clear = navigator.clearAppBadge?.bind(navigator)
    Object.defineProperties(navigator, {
      setAppBadge: {
        configurable: true,
        value: async (value?: number) => {
          if (value !== undefined && (!Number.isSafeInteger(value) || value < 0))
            throw new TypeError('Badge count must be a non-negative safe integer.')
          await set?.(value)
          badge(value === undefined ? 'unread' : value || null)
        },
      },
      clearAppBadge: {
        configurable: true,
        value: async () => {
          await clear?.()
          badge(null)
        },
      },
    })
  }
  const apply = Reflect.apply
  // Capture native functions before page scripts run. Each call below supplies its receiver.
  const getter = (prototype: object, key: string) => {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key)
    return descriptor && Reflect.get(descriptor, 'get')
  }
  const then = Reflect.get(Promise.prototype, 'then')
  // Event-driven active socket/stream tracking (zero polling timers) so background tabs
  // with live WebSocket, SSE, WebRTC, or WebTransport connections are never evicted/reloaded.
  if (typeof connections === 'function') {
    const activeConnections = new Set<object>()
    let previousConnections = false
    const emitConnections = () => {
      const active = activeConnections.size > 0
      if (active !== previousConnections) {
        previousConnections = active
        connections(active)
      }
    }
    const trackConnection = (handle: object) => {
      activeConnections.add(handle)
      emitConnections()
    }
    const untrackConnection = (handle: object) => {
      if (activeConnections.delete(handle)) emitConnections()
    }
    const addListener =
      typeof EventTarget !== 'undefined'
        ? Reflect.get(EventTarget.prototype, 'addEventListener')
        : undefined
    if (typeof WebSocket === 'function' && typeof addListener === 'function') {
      const NativeWebSocket = WebSocket
      const wsReadyState = getter(NativeWebSocket.prototype, 'readyState')
      const WrappedWebSocket = new Proxy(NativeWebSocket, {
        construct(target, args, newTarget) {
          const ws = Reflect.construct(target, args, newTarget) as WebSocket
          const closed = wsReadyState ? apply(wsReadyState, ws, []) === 3 : false
          if (!closed) {
            trackConnection(ws)
            apply(addListener, ws, ['close', () => untrackConnection(ws), { once: true }])
          }
          return ws
        },
      })
      try {
        Object.defineProperty(window, 'WebSocket', {
          configurable: true,
          writable: true,
          value: WrappedWebSocket,
        })
      } catch {
        // Respect non-configurable overrides if present.
      }
    }
    if (typeof EventSource === 'function' && typeof addListener === 'function') {
      const NativeEventSource = EventSource
      const esReadyState = getter(NativeEventSource.prototype, 'readyState')
      const esClose = Reflect.get(NativeEventSource.prototype, 'close')
      if (typeof esClose === 'function') {
        Object.defineProperty(NativeEventSource.prototype, 'close', {
          configurable: true,
          writable: true,
          value: function (this: EventSource, ...args: unknown[]) {
            untrackConnection(this)
            return apply(esClose, this, args)
          },
        })
      }
      const WrappedEventSource = new Proxy(NativeEventSource, {
        construct(target, args, newTarget) {
          const es = Reflect.construct(target, args, newTarget) as EventSource
          const closed = esReadyState ? apply(esReadyState, es, []) === 2 : false
          if (!closed) {
            trackConnection(es)
            apply(addListener, es, [
              'error',
              () => {
                if (!esReadyState || apply(esReadyState, es, []) === 2) untrackConnection(es)
              },
            ])
          }
          return es
        },
      })
      try {
        Object.defineProperty(window, 'EventSource', {
          configurable: true,
          writable: true,
          value: WrappedEventSource,
        })
      } catch {
        // Respect non-configurable overrides if present.
      }
    }
    if (typeof RTCPeerConnection === 'function' && typeof addListener === 'function') {
      const NativeRTC = RTCPeerConnection
      const rtcConn = getter(NativeRTC.prototype, 'connectionState')
      const rtcIce = getter(NativeRTC.prototype, 'iceConnectionState')
      const rtcSig = getter(NativeRTC.prototype, 'signalingState')
      const rtcClose = Reflect.get(NativeRTC.prototype, 'close')
      const syncRtc = (pc: RTCPeerConnection) => {
        try {
          const sig = rtcSig ? String(apply(rtcSig, pc, [])) : ''
          const conn = rtcConn ? String(apply(rtcConn, pc, [])) : ''
          const ice = rtcIce ? String(apply(rtcIce, pc, [])) : ''
          const isClosed =
            sig === 'closed' || conn === 'closed' || conn === 'failed' || ice === 'closed'
          const isLive =
            !isClosed &&
            (conn === 'connecting' ||
              conn === 'connected' ||
              ice === 'checking' ||
              ice === 'connected' ||
              ice === 'completed')
          if (isLive) trackConnection(pc)
          else untrackConnection(pc)
        } catch {
          untrackConnection(pc)
        }
      }
      if (typeof rtcClose === 'function') {
        Object.defineProperty(NativeRTC.prototype, 'close', {
          configurable: true,
          writable: true,
          value: function (this: RTCPeerConnection, ...args: unknown[]) {
            untrackConnection(this)
            return apply(rtcClose, this, args)
          },
        })
      }
      const WrappedRTC = new Proxy(NativeRTC, {
        construct(target, args, newTarget) {
          const pc = Reflect.construct(target, args, newTarget) as RTCPeerConnection
          const onChange = () => syncRtc(pc)
          apply(addListener, pc, ['connectionstatechange', onChange])
          apply(addListener, pc, ['iceconnectionstatechange', onChange])
          apply(addListener, pc, ['signalingstatechange', onChange])
          return pc
        },
      })
      try {
        Object.defineProperty(window, 'RTCPeerConnection', {
          configurable: true,
          writable: true,
          value: WrappedRTC,
        })
      } catch {
        // Respect non-configurable overrides if present.
      }
    }
    const NativeWebTransport = Reflect.get(window, 'WebTransport') as
      | (new (...args: unknown[]) => { closed?: Promise<unknown>; close?: () => void })
      | undefined
    if (typeof NativeWebTransport === 'function' && NativeWebTransport.prototype) {
      const wtClose = Reflect.get(NativeWebTransport.prototype, 'close')
      if (typeof wtClose === 'function') {
        Object.defineProperty(NativeWebTransport.prototype, 'close', {
          configurable: true,
          writable: true,
          value: function (this: object, ...args: unknown[]) {
            untrackConnection(this)
            return apply(wtClose, this, args)
          },
        })
      }
      const WrappedWebTransport = new Proxy(NativeWebTransport, {
        construct(target, args, newTarget) {
          const wt = Reflect.construct(target, args, newTarget) as { closed?: Promise<unknown> }
          trackConnection(wt)
          const closedPromise = wt.closed
          if (closedPromise && typeof closedPromise.then === 'function') {
            void apply(then, closedPromise, [
              () => untrackConnection(wt),
              () => untrackConnection(wt),
            ])
          }
          return wt
        },
      })
      try {
        Object.defineProperty(window, 'WebTransport', {
          configurable: true,
          writable: true,
          value: WrappedWebTransport,
        })
      } catch {
        // Respect non-configurable overrides if present.
      }
    }
    window.addEventListener('pagehide', () => {
      activeConnections.clear()
      emitConnections()
    })
  }
  // Track HTML media playback in both HTTPS and plain HTTP (LAN/VPN) pages,
  // including muted videos, Shadow DOM players, and detached Audio() instances.
  if (typeof HTMLMediaElement !== 'undefined') {
    const mediaProto = HTMLMediaElement.prototype
    const pausedGetter = getter(mediaProto, 'paused')
    const endedGetter = getter(mediaProto, 'ended')
    const nativePlay = Reflect.get(mediaProto, 'play')
    if (pausedGetter && endedGetter) {
      const playingMedia = new Set<HTMLMediaElement>()
      const watchedMedia = new WeakSet<HTMLMediaElement>()
      let mediaTimer: ReturnType<typeof setInterval> | undefined
      let previousMedia = false
      const isMediaPlaying = (element: HTMLMediaElement) => {
        try {
          return !apply(pausedGetter, element, []) && !apply(endedGetter, element, [])
        } catch {
          return false
        }
      }
      const updateMedia = () => {
        for (const element of playingMedia) {
          if (!isMediaPlaying(element)) playingMedia.delete(element)
        }
        const active = playingMedia.size > 0
        if (active !== previousMedia) {
          previousMedia = active
          media(active)
        }
        if (!playingMedia.size && mediaTimer) {
          clearInterval(mediaTimer)
          mediaTimer = undefined
        }
      }
      const trackMedia = (element: HTMLMediaElement) => {
        if (!watchedMedia.has(element)) {
          watchedMedia.add(element)
          for (const type of ['pause', 'ended', 'emptied', 'abort'] as const)
            element.addEventListener(type, updateMedia)
        }
        if (isMediaPlaying(element)) {
          playingMedia.add(element)
          mediaTimer ??= setInterval(updateMedia, 1000)
        }
        updateMedia()
      }
      const onMediaEvent = (event: Event) => {
        if (event.target instanceof HTMLMediaElement) trackMedia(event.target)
      }
      window.addEventListener('play', onMediaEvent, true)
      window.addEventListener('playing', onMediaEvent, true)
      window.addEventListener('pause', updateMedia, true)
      window.addEventListener('ended', updateMedia, true)
      if (typeof nativePlay === 'function') {
        Object.defineProperty(mediaProto, 'play', {
          configurable: true,
          writable: true,
          value: function (this: HTMLMediaElement, ...args: unknown[]) {
            const result = apply(nativePlay, this, args)
            if (this instanceof HTMLMediaElement) {
              trackMedia(this)
              if (result && typeof (result as Promise<unknown>).then === 'function') {
                void apply(then, result as Promise<unknown>, [
                  () => trackMedia(this),
                  () => updateMedia(),
                ])
              }
            }
            return result
          },
        })
      }
      window.addEventListener('pagehide', () => {
        if (mediaTimer) {
          clearInterval(mediaTimer)
          mediaTimer = undefined
        }
        playingMedia.clear()
        updateMedia()
      })
    }
  }
  if (!navigator.mediaDevices || typeof MediaStreamTrack === 'undefined') return
  const getTracks = Reflect.get(MediaStream.prototype, 'getTracks')
  const prototype = MediaStreamTrack.prototype
  const ready = getter(prototype, 'readyState')!
  const enabled = getter(prototype, 'enabled')!
  const muted = getter(prototype, 'muted')!
  const kind = getter(prototype, 'kind')!
  const clone = Reflect.get(prototype, 'clone')
  const tracks = new Map<MediaStreamTrack, 'camera' | 'microphone' | 'screenSharing'>()
  let timer: ReturnType<typeof setInterval> | undefined
  let previous = ''
  const update = () => {
    const state = { camera: false, microphone: false, screenSharing: false }
    for (const [track, device] of tracks) {
      if (apply(ready, track, []) !== 'live') tracks.delete(track)
      else if (apply(enabled, track, []) && !apply(muted, track, [])) state[device] = true
    }
    const signature = JSON.stringify(state)
    if (signature !== previous) {
      previous = signature
      report(state)
    }
    if (!tracks.size) {
      clearInterval(timer)
      timer = undefined
    }
  }
  prototype.clone = function () {
    const child = apply(clone, this, [])
    const device = tracks.get(this)
    if (device) tracks.set(child, device)
    return child
  }
  const devices = MediaDevices.prototype
  for (const method of ['getUserMedia', 'getDisplayMedia'] as const) {
    const original = devices[method]
    if (typeof original !== 'function') continue
    Object.defineProperty(devices, method, {
      configurable: true,
      writable: true,
      value: function (this: MediaDevices, ...args: unknown[]) {
        return apply(then, apply(original, this, args), [
          (stream: MediaStream) => {
            for (const track of apply(getTracks, stream, []))
              tracks.set(
                track,
                method === 'getDisplayMedia'
                  ? 'screenSharing'
                  : apply(kind, track, []) === 'video'
                    ? 'camera'
                    : 'microphone',
              )
            timer ??= setInterval(update, 500)
            update()
            return stream
          },
        ])
      },
    })
  }
  window.addEventListener('pagehide', () => {
    clearInterval(timer)
    timer = undefined
    tracks.clear()
    update()
  })
  update()
}

// Runs in each frame's isolated preload world. Keep field names and values out of IPC.
function observeFormEdits(report: () => void) {
  let edited = false
  window.addEventListener(
    'input',
    (event) => {
      if (edited || !event.isTrusted) return
      const field = event.composedPath()[0]
      const editable =
        field instanceof HTMLInputElement
          ? !['range', 'button', 'submit', 'reset', 'image', 'hidden'].includes(field.type)
          : field instanceof HTMLTextAreaElement ||
            field instanceof HTMLSelectElement ||
            (field instanceof HTMLElement && field.isContentEditable)
      if (!editable) return
      edited = true
      report()
    },
    true,
  )
  window.addEventListener('pageshow', (event) => {
    if (edited && event.persisted) report()
  })
}

export const BROWSER_TAB_ACTIVITY_PRELOAD = `
;(${observeFormEdits.toString()})(() => ipcRenderer.send('browser:form-edited'))
contextBridge.executeInMainWorld({
  func: ${installBrowserTabActivity.toString()},
  args: [
    state => ipcRenderer.send('browser:tab-devices', state),
    value => ipcRenderer.send('browser:tab-badge', value),
    playing => ipcRenderer.send('browser:tab-media', playing),
    active => ipcRenderer.send('browser:tab-connections', active),
  ],
})
`

/** Per-frame reports are snapshots, independent of permission grants and selected tab. */
export function createBrowserTabActivity(contents: Electron.WebContents, onChange?: () => void) {
  const frames = new Map<Electron.WebFrameMain, Devices>()
  const mediaFrames = new Map<Electron.WebFrameMain, boolean>()
  const connectionFrames = new Map<Electron.WebFrameMain, boolean>()
  let badge: number | 'unread' | undefined
  let nativeMediaPlaying = false
  const notify = () => onChange?.()
  contents.ipc.on('browser:tab-badge', (event, value: unknown) => {
    if (event.senderFrame !== contents.mainFrame) return
    if (value === null) badge = undefined
    else if (
      value === 'unread' ||
      (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
    )
      badge = value
  })
  contents.ipc.on('browser:tab-devices', (event, value: unknown) => {
    const frame = event.senderFrame
    if (
      !frame ||
      (frame !== contents.mainFrame && !contents.mainFrame.framesInSubtree.includes(frame)) ||
      !value ||
      typeof value !== 'object'
    )
      return
    const camera: unknown = Reflect.get(value, 'camera')
    const microphone: unknown = Reflect.get(value, 'microphone')
    const screenSharing: unknown = Reflect.get(value, 'screenSharing')
    if (
      typeof camera !== 'boolean' ||
      typeof microphone !== 'boolean' ||
      typeof screenSharing !== 'boolean'
    )
      return
    const previous = frames.get(frame)
    frames.set(frame, { camera, microphone, screenSharing })
    if (
      !previous ||
      previous.camera !== camera ||
      previous.microphone !== microphone ||
      previous.screenSharing !== screenSharing
    )
      notify()
  })
  contents.ipc.on('browser:tab-media', (event, value: unknown) => {
    const frame = event.senderFrame
    if (
      !frame ||
      (frame !== contents.mainFrame && !contents.mainFrame.framesInSubtree.includes(frame)) ||
      typeof value !== 'boolean'
    )
      return
    const previous = mediaFrames.get(frame) === true
    if (previous === value) return
    if (value) mediaFrames.set(frame, true)
    else mediaFrames.delete(frame)
    notify()
  })
  contents.ipc.on('browser:tab-connections', (event, value: unknown) => {
    const frame = event.senderFrame
    if (
      !frame ||
      (frame !== contents.mainFrame && !contents.mainFrame.framesInSubtree.includes(frame)) ||
      typeof value !== 'boolean'
    )
      return
    const previous = connectionFrames.get(frame) === true
    if (previous === value) return
    if (value) connectionFrames.set(frame, true)
    else connectionFrames.delete(frame)
    notify()
  })
  contents.on('media-started-playing', () => {
    if (nativeMediaPlaying) return
    nativeMediaPlaying = true
    notify()
  })
  contents.on('media-paused', () => {
    if (!nativeMediaPlaying) return
    nativeMediaPlaying = false
    notify()
  })
  const reset = () => {
    const hadActivity =
      frames.size > 0 || mediaFrames.size > 0 || connectionFrames.size > 0 || nativeMediaPlaying
    frames.clear()
    mediaFrames.clear()
    connectionFrames.clear()
    badge = undefined
    nativeMediaPlaying = false
    if (hadActivity) notify()
  }
  contents.on('did-navigate', reset)
  contents.on('render-process-gone', reset)
  return () => {
    const state = idle()
    for (const [frame, devices] of frames) {
      if (frame.detached) {
        frames.delete(frame)
        continue
      }
      state.camera ||= devices.camera
      state.microphone ||= devices.microphone
      state.screenSharing ||= devices.screenSharing
    }
    let mediaPlaying = nativeMediaPlaying
    for (const [frame, playing] of mediaFrames) {
      if (frame.detached) {
        mediaFrames.delete(frame)
        continue
      }
      mediaPlaying ||= playing
    }
    let activeConnections = false
    for (const [frame, connected] of connectionFrames) {
      if (frame.detached) {
        connectionFrames.delete(frame)
        continue
      }
      activeConnections ||= connected
    }
    return {
      ...state,
      mediaPlaying,
      activeConnections,
      badge: badge ?? browserTabBadge(contents.getTitle()),
    }
  }
}
