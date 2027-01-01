import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  decodeRemoteDesktopFrame,
  decodeResult,
  randomUUID,
  remoteDesktopResponseSchema,
  remoteDesktopStreamServerMessageSchema,
  type RemoteDesktopApp,
  type RemoteDesktopCapabilities,
  type RemoteDesktopDisplay,
  type RemoteDesktopFrame,
  type RemoteDesktopInput,
  type RemoteDesktopQuality,
  type RemoteDesktopRequest,
  type RemoteDesktopWindow,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { Button } from '@dovo/web-ui/button'
import { Input } from '@dovo/web-ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@dovo/web-ui/select'
import { copyTextToClipboard, readTextFromClipboard } from '@dovo/studio-ui/clipboard'
import { DesktopUnlock } from './desktop-unlock'
import {
  DESKTOP_ZOOM_PRESETS,
  desktopHotkeyMacros,
  desktopViewerPrefsKey,
  formatRecordingElapsed,
  parseCustomHotkeyKeys,
  pinnedRemoteWindowKey,
  readCustomHotkeyMacros,
  readDesktopViewerPrefs,
  readPinnedRemoteWindows,
  writeCustomHotkeyMacros,
  writeDesktopViewerPrefs,
  writePinnedRemoteWindows,
  type DesktopHotkeyMacro,
  type PinnedRemoteWindow,
} from './desktop-viewer-helpers'
import { appendRttSample, buildSparklinePoints } from './runtime-refinements'

export type DesktopViewerProps = {
  request: WorkspaceContextValue['request']
  connected: boolean
  agentWaitingForUnlock?: boolean
  lockedUseActive?: boolean
  enabled: boolean
  botId?: string
  taskId?: string
  /** Stable identifier for persisting per-host viewer preferences across sessions. */
  hostKey?: string
  /** Optional callback to attach captured PNG screenshots or WebM clips to a thread. */
  onCaptureMedia?: (file: File) => void
  isolation?: 'isolated' | 'shared' | 'unavailable'
  onControlChange?: (control: boolean) => void
  unlockUrl?: (id: string) => Promise<string>
  streamUrl?: (id: string) => Promise<string>
  /** Gate the multi-display switcher on older runtimes without multi-display support. */
  multiDisplaySupported?: boolean
  /** Automatically reconnect once when mounted after returning to foreground (#100). */
  autoResume?: boolean
  /** Show one remote pixel per screen pixel instead of fitting the picture. */
  hiDpi?: boolean
  /** The person already asked to take over, so connect and enable control once. */
  takeover?: boolean
  /** A small floating screen that replaces a viewer the person already opened. */
  mini?: boolean
}

type StreamStats = {
  fps: number
  transportMs: number
  encodeMs: number
  quality: RemoteDesktopQuality
  codec: 'webp' | 'jpeg'
  maxDimension: number
  frameBytes: number
}

const QUALITY_LABELS: Record<RemoteDesktopQuality, string> = {
  auto: 'Auto',
  sharp: 'Sharp',
  balanced: 'Balanced',
  low: 'Fast',
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  return `${Math.round(bytes / 1024)} KB`
}

export function DesktopViewer({
  request,
  connected,
  enabled,
  botId,
  taskId,
  hostKey,
  onCaptureMedia,
  isolation,
  onControlChange,
  unlockUrl,
  streamUrl,
  multiDisplaySupported = true,
  autoResume,
  agentWaitingForUnlock,
  lockedUseActive,
  hiDpi = false,
  takeover = false,
  mini = false,
}: DesktopViewerProps) {
  const uiText = useInterfaceText()
  const isBot = Boolean(botId)
  const isSession = Boolean(taskId)
  const isIsolatedDisplay = isBot || (isSession && isolation === 'isolated')
  const prefsKey = desktopViewerPrefsKey({ hostKey, botId, taskId })
  const getStorage = () => {
    try {
      return typeof window !== 'undefined' ? window.localStorage : null
    } catch {
      return null
    }
  }
  const initialPrefs = useRef(readDesktopViewerPrefs(getStorage(), prefsKey))
  const onControlChangeRef = useRef(onControlChange)
  onControlChangeRef.current = onControlChange

  const [id, setId] = useState<string | null>(null)
  const [control, setControl] = useState(false)
  const [frame, setFrame] = useState<RemoteDesktopFrame | null>(null)
  const [capabilities, setCapabilities] = useState<RemoteDesktopCapabilities | null>(null)
  const [quality, setQuality] = useState<RemoteDesktopQuality>(initialPrefs.current.quality)
  const [displays, setDisplays] = useState<RemoteDesktopDisplay[]>([])
  const [displayId, setDisplayId] = useState<string | undefined>(initialPrefs.current.displayId)
  const [streaming, setStreaming] = useState(false)
  const [pollingFallback, setPollingFallback] = useState(false)
  const [streamRetryCount, setStreamRetryCount] = useState(0)
  const [stats, setStats] = useState<StreamStats | null>(null)
  const [showHud, setShowHud] = useState(false)
  const [rttHistory, setRttHistory] = useState<number[]>([])
  const [pinnedWindows, setPinnedWindows] = useState<PinnedRemoteWindow[]>(() =>
    readPinnedRemoteWindows(getStorage(), prefsKey),
  )
  const [customMacros, setCustomMacros] = useState<DesktopHotkeyMacro[]>(() =>
    readCustomHotkeyMacros(getStorage(), prefsKey),
  )
  const [addingMacro, setAddingMacro] = useState(false)
  const [macroLabelDraft, setMacroLabelDraft] = useState('')
  const [macroKeysDraft, setMacroKeysDraft] = useState('')
  const [liveTyping, setLiveTyping] = useState(false)
  const [stickyMods, setStickyMods] = useState<Array<'cmd' | 'ctrl' | 'alt' | 'shift'>>([])
  const streamRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoResumed = useRef(false)
  const [waiting, setWaiting] = useState(false)
  const [reserved, setReserved] = useState(false)
  const [locked, setLocked] = useState(false)
  const [unlocking, setUnlocking] = useState(false)
  const [unlockUsername, setUnlockUsername] = useState<string | undefined>()
  const [unlockSupported, setUnlockSupported] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [text, setText] = useState('')
  const [fullscreen, setFullscreen] = useState(false)
  const [zoom, setZoom] = useState(initialPrefs.current.zoom)
  const [actualSize, setActualSize] = useState(initialPrefs.current.actualSize)
  const [touchMode, setTouchMode] = useState<'direct' | 'trackpad'>(initialPrefs.current.touchMode)
  const [recording, setRecording] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const recorderRef = useRef<{
    recorder: MediaRecorder
    drawTimer: ReturnType<typeof setInterval>
    tickTimer: ReturnType<typeof setInterval>
  } | null>(null)
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [switcherBusy, setSwitcherBusy] = useState(false)
  const [windows, setWindows] = useState<RemoteDesktopWindow[]>([])
  const [apps, setApps] = useState<RemoteDesktopApp[]>([])
  const [appFilter, setAppFilter] = useState('')
  const [showAllApps, setShowAllApps] = useState(false)
  const [clipboardPreview, setClipboardPreview] = useState<string | null>(null)

  const live = useRef({
    id: null as string | null,
    busy: false,
    stopping: false,
    generation: 0,
    frame: null as RemoteDesktopFrame | null,
    control: false,
    error: false,
    quality: initialPrefs.current.quality as RemoteDesktopQuality,
  })
  const queue = useRef<RemoteDesktopInput[]>([])
  const drain = useRef<() => void>(() => {})
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clickPoint = useRef<{ x: number; y: number; count: number } | null>(null)
  const moveAt = useRef(0)
  const imageElement = useRef<HTMLImageElement>(null)
  const stageElement = useRef<HTMLDivElement>(null)
  const wheelInput = useRef<(event: WheelEvent) => void>(() => {})
  const currentRequest = useRef(request)
  currentRequest.current = request
  const currentStreamUrl = useRef(streamUrl)
  currentStreamUrl.current = streamUrl
  const socketRef = useRef<WebSocket | null>(null)
  const blobUrlRef = useRef<string | null>(null)
  const pendingAckRef = useRef<{ sequence: number; receivedAt: number } | null>(null)
  const pendingWs = useRef(
    new Map<
      string,
      {
        resolve: (value: unknown) => void
        reject: (error: Error) => void
        timer: ReturnType<typeof setTimeout>
      }
    >(),
  )
  const trackpadTouch = useRef<{
    id: number
    startX: number
    startY: number
    lastX: number
    lastY: number
    moved: boolean
    startedAt: number
    twoFinger: boolean
    scrollAccum: number
  } | null>(null)
  const pinchState = useRef<{ distance: number; baseZoom: number } | null>(null)

  const closeStream = () => {
    if (streamRetryTimer.current) {
      clearTimeout(streamRetryTimer.current)
      streamRetryTimer.current = null
    }
    const ws = socketRef.current
    socketRef.current = null
    setStreaming(false)
    setPollingFallback(false)
    setStreamRetryCount(0)
    setStats(null)
    setRttHistory([])
    for (const [key, item] of pendingWs.current) {
      clearTimeout(item.timer)
      item.reject(new Error('Desktop stream disconnected.'))
      pendingWs.current.delete(key)
    }
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      try {
        ws.close(1000, 'Client closed')
      } catch {}
    }
  }

  const revokeBlob = (url: string | null) => {
    if (url && url.startsWith('blob:')) URL.revokeObjectURL(url)
  }

  useEffect(() => {
    writeDesktopViewerPrefs(getStorage(), prefsKey, {
      quality,
      ...(displayId ? { displayId } : {}),
      zoom,
      actualSize,
      touchMode,
    })
  }, [prefsKey, quality, displayId, zoom, actualSize, touchMode])

  useEffect(() => {
    writePinnedRemoteWindows(getStorage(), prefsKey, pinnedWindows)
  }, [prefsKey, pinnedWindows])

  useEffect(() => {
    writeCustomHotkeyMacros(getStorage(), prefsKey, customMacros)
  }, [prefsKey, customMacros])

  const togglePinnedWindow = (win: RemoteDesktopWindow) => {
    const key = pinnedRemoteWindowKey(win)
    setPinnedWindows((current) => {
      if (current.some((item) => item.key === key)) {
        return current.filter((item) => item.key !== key)
      }
      return [...current.slice(-11), { key, app: win.app, title: win.title }]
    })
  }

  const deliverCapturedFile = (file: File, label: string) => {
    if (onCaptureMedia) {
      onCaptureMedia(file)
      setNotice(`${label} attached to thread (${file.name}).`)
      return
    }
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = file.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice(`Saved ${file.name}.`)
  }

  const captureScreenshotPng = () => {
    const img = imageElement.current
    if (!img || !img.naturalWidth || !img.naturalHeight) {
      setNotice('Wait for a desktop frame before capturing a screenshot.')
      return
    }
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      setNotice('Canvas capture is unavailable in this browser.')
      return
    }
    ctx.drawImage(img, 0, 0)
    canvas.toBlob((blob) => {
      if (!blob) {
        setNotice('Could not encode desktop screenshot.')
        return
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const file = new File([blob], `dovo-desktop-${stamp}.png`, { type: 'image/png' })
      deliverCapturedFile(file, 'Screenshot')
    }, 'image/png')
  }

  const stopRecording = () => {
    const active = recorderRef.current
    if (!active) return
    recorderRef.current = null
    clearInterval(active.drawTimer)
    clearInterval(active.tickTimer)
    setRecording(false)
    setRecordingSeconds(0)
    if (active.recorder.state !== 'inactive') {
      try {
        active.recorder.stop()
      } catch {}
    }
  }

  const toggleRecording = () => {
    if (recording) {
      stopRecording()
      return
    }
    const img = imageElement.current
    if (!img || !img.naturalWidth || !img.naturalHeight) {
      setNotice('Wait for a desktop frame before recording a clip.')
      return
    }
    if (typeof MediaRecorder === 'undefined') {
      setNotice('WebM recording is not supported in this browser.')
      return
    }
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    if (!ctx || typeof canvas.captureStream !== 'function') {
      setNotice('Canvas stream recording is unavailable in this browser.')
      return
    }
    ctx.drawImage(img, 0, 0)
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : MediaRecorder.isTypeSupported('video/webm')
        ? 'video/webm'
        : ''
    const chunks: Blob[] = []
    let recorder: MediaRecorder
    try {
      recorder = mimeType
        ? new MediaRecorder(canvas.captureStream(10), { mimeType })
        : new MediaRecorder(canvas.captureStream(10))
    } catch {
      setNotice('Could not start WebM recording in this browser.')
      return
    }
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data)
    }
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType || 'video/webm' })
      if (!blob.size) return
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const file = new File([blob], `dovo-desktop-${stamp}.webm`, { type: 'video/webm' })
      deliverCapturedFile(file, 'WebM clip')
    }
    const drawTimer = setInterval(() => {
      const currentImg = imageElement.current
      if (!currentImg || !currentImg.naturalWidth || !currentImg.naturalHeight) return
      if (canvas.width !== currentImg.naturalWidth || canvas.height !== currentImg.naturalHeight) {
        canvas.width = currentImg.naturalWidth
        canvas.height = currentImg.naturalHeight
      }
      ctx.drawImage(currentImg, 0, 0)
    }, 100)
    const tickTimer = setInterval(() => {
      setRecordingSeconds((seconds) => seconds + 1)
    }, 1000)
    recorder.start(500)
    recorderRef.current = { recorder, drawTimer, tickTimer }
    setRecording(true)
    setRecordingSeconds(0)
    setNotice('Recording desktop clip…')
  }

  useEffect(() => {
    return () => {
      stopRecording()
    }
  }, [])

  const applySession = (
    session:
      | {
          control: boolean
          locked?: boolean
          agentWaitingForUnlock?: boolean
          lockedUseActive?: boolean
          unlockUsername?: string
          unlockSupported?: boolean
          capabilities?: RemoteDesktopCapabilities
          quality?: RemoteDesktopQuality
          displayId?: string
          displays?: RemoteDesktopDisplay[]
        }
      | null
      | undefined,
    hasFrame: boolean,
  ) => {
    const state = live.current
    setWaiting(!isIsolatedDisplay && session?.agentWaitingForUnlock === true)
    setReserved(!isIsolatedDisplay && session?.lockedUseActive === true)
    const isLocked =
      !isIsolatedDisplay && (session?.locked === true || session?.lockedUseActive === true)
    setLocked(isLocked)
    setUnlockUsername(isIsolatedDisplay ? undefined : session?.unlockUsername)
    setUnlockSupported(!isIsolatedDisplay && session?.unlockSupported !== false)
    if (session?.capabilities) setCapabilities(session.capabilities)
    if (session?.displays?.length) setDisplays(session.displays)
    if (session?.displayId) setDisplayId(session.displayId)
    if (session?.quality) {
      state.quality = session.quality
      setQuality(session.quality)
    }
    if (!isLocked && hasFrame) setUnlocking(false)
    state.control = !isLocked && (session?.control ?? false)
    setControl(state.control)
    onControlChangeRef.current?.(state.control)
    if (isLocked) {
      state.frame = null
      queue.current = []
      pointer.current = null
      if (clickTimer.current) clearTimeout(clickTimer.current)
      clickTimer.current = null
      clickPoint.current = null
      setFrame(null)
      revokeBlob(blobUrlRef.current)
      blobUrlRef.current = null
    }
    if (isLocked || hasFrame) {
      state.error = false
      setError('')
    }
  }

  useEffect(() => {
    const onFullscreenChange = () =>
      setFullscreen(
        Boolean(stageElement.current && document.fullscreenElement === stageElement.current),
      )
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [])

  useEffect(() => {
    const state = live.current
    return () => {
      state.generation++
      queue.current = []
      if (clickTimer.current) clearTimeout(clickTimer.current)
      closeStream()
      revokeBlob(blobUrlRef.current)
      blobUrlRef.current = null
      if (state.id)
        void currentRequest
          .current(
            '/api/remote-desktop',
            { action: 'stop', id: state.id },
            remoteDesktopResponseSchema,
          )
          .catch((cause) =>
            console.error(
              'Could not confirm the remote desktop stopped. Idle sessions expire automatically.',
              cause,
            ),
          )
      state.id = null
    }
  }, [])

  const openStream = async (sessionId: string, version: number) => {
    const getUrl = currentStreamUrl.current
    if (!getUrl) return
    closeStream()
    try {
      const url = await getUrl(sessionId)
      if (version !== live.current.generation || live.current.id !== sessionId) return
      const ws = new WebSocket(url)
      ws.binaryType = 'arraybuffer'
      socketRef.current = ws
      ws.addEventListener('open', () => {
        if (socketRef.current !== ws || version !== live.current.generation) {
          ws.close()
          return
        }
        setStreaming(true)
        setPollingFallback(false)
        setStreamRetryCount(0)
        ws.send(JSON.stringify({ type: 'visibility', visible: !document.hidden }))
        if (live.current.quality !== 'auto')
          ws.send(JSON.stringify({ type: 'quality', quality: live.current.quality }))
        queueMicrotask(() => drain.current())
      })
      ws.addEventListener('message', (event) => {
        if (socketRef.current !== ws || version !== live.current.generation) return
        if (event.data instanceof ArrayBuffer) {
          const receivedAt = performance.now()
          try {
            const decoded = decodeRemoteDesktopFrame(event.data)
            const copy = new Uint8Array(decoded.data.byteLength)
            copy.set(decoded.data)
            const blobUrl = URL.createObjectURL(new Blob([copy], { type: decoded.mimeType }))
            const previousBlob = blobUrlRef.current
            blobUrlRef.current = blobUrl
            const nextFrame: RemoteDesktopFrame = {
              id: decoded.frameId,
              width: decoded.width,
              height: decoded.height,
              image: blobUrl,
            }
            live.current.frame = nextFrame
            pendingAckRef.current = { sequence: decoded.sequence, receivedAt }
            setFrame(nextFrame)
            setUnlocking(false)
            live.current.error = false
            setError('')
            // Revoke the prior blob after the browser has had a chance to paint the new image.
            if (previousBlob) setTimeout(() => revokeBlob(previousBlob), 250)
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause))
          }
          return
        }
        if (typeof event.data !== 'string') return
        let raw: unknown
        try {
          raw = JSON.parse(event.data)
        } catch {
          return
        }
        const parsed = decodeResult(remoteDesktopStreamServerMessageSchema, raw)
        if (!parsed.success) return
        const msg = parsed.data
        if (msg.type === 'session') {
          if (
            msg.session &&
            (msg.session.id !== sessionId ||
              msg.session.botId !== botId ||
              msg.session.taskId !== taskId)
          ) {
            closeStream()
            live.current.control = false
            live.current.error = true
            queue.current = []
            setControl(false)
            setError('Unexpected desktop session. Stop sharing and reconnect.')
            return
          }
          applySession(msg.session, Boolean(live.current.frame))
          return
        }
        if (msg.type === 'stats') {
          setStats({
            fps: msg.fps,
            transportMs: msg.transportMs,
            encodeMs: msg.encodeMs,
            quality: msg.quality,
            codec: msg.codec,
            maxDimension: msg.maxDimension,
            frameBytes: msg.frameBytes,
          })
          setRttHistory((prev) => appendRttSample(prev, msg.transportMs))
          return
        }
        if (msg.type === 'clipboard') {
          const entry = pendingWs.current.get(msg.requestId)
          if (entry) {
            clearTimeout(entry.timer)
            pendingWs.current.delete(msg.requestId)
            entry.resolve({ text: msg.text, types: msg.types })
          }
          return
        }
        if (msg.type === 'windows') {
          const entry = pendingWs.current.get(msg.requestId)
          if (entry) {
            clearTimeout(entry.timer)
            pendingWs.current.delete(msg.requestId)
            entry.resolve(msg.windows)
          }
          return
        }
        if (msg.type === 'apps') {
          const entry = pendingWs.current.get(msg.requestId)
          if (entry) {
            clearTimeout(entry.timer)
            pendingWs.current.delete(msg.requestId)
            entry.resolve(msg.apps)
          }
          return
        }
        if (msg.type === 'action-result') {
          const entry = pendingWs.current.get(msg.requestId)
          if (entry) {
            clearTimeout(entry.timer)
            pendingWs.current.delete(msg.requestId)
            if (msg.ok) entry.resolve(true)
            else entry.reject(new Error(msg.error ?? 'Desktop action failed.'))
          }
          return
        }
        if (msg.type === 'error') {
          if (msg.requestId) {
            const entry = pendingWs.current.get(msg.requestId)
            if (entry) {
              clearTimeout(entry.timer)
              pendingWs.current.delete(msg.requestId)
              entry.reject(new Error(msg.message))
            }
          }
          setError(msg.message)
          live.current.control = false
          live.current.error = true
          queue.current = []
          setControl(false)
          if (msg.fatal) closeStream()
          return
        }
        if (msg.type === 'closed') {
          closeStream()
        }
      })
      ws.addEventListener('close', () => {
        if (socketRef.current === ws) {
          socketRef.current = null
          setStreaming(false)
          setStats(null)
          for (const [key, item] of pendingWs.current) {
            clearTimeout(item.timer)
            item.reject(new Error('Desktop stream disconnected.'))
            pendingWs.current.delete(key)
          }
          if (live.current.id && currentStreamUrl.current) {
            setPollingFallback(true)
            setStreamRetryCount((count) => {
              const next = count + 1
              const delayMs = Math.min(30_000, 2000 * 2 ** Math.min(4, count))
              if (streamRetryTimer.current) clearTimeout(streamRetryTimer.current)
              streamRetryTimer.current = setTimeout(() => {
                if (live.current.id && !socketRef.current)
                  void openStream(live.current.id, live.current.generation)
              }, delayMs)
              return next
            })
          }
        }
      })
      ws.addEventListener('error', () => {
        if (socketRef.current === ws) {
          setStreaming(false)
          setStats(null)
          if (live.current.id && currentStreamUrl.current) setPollingFallback(true)
          try {
            ws.close()
          } catch {}
        }
      })
    } catch {
      // Fall back visibly to HTTP polling with exponential backoff stream retry (#76).
      setStreaming(false)
      if (live.current.id && currentStreamUrl.current) {
        setPollingFallback(true)
        setStreamRetryCount((count) => {
          const next = count + 1
          const delayMs = Math.min(30_000, 2000 * 2 ** Math.min(4, count))
          if (streamRetryTimer.current) clearTimeout(streamRetryTimer.current)
          streamRetryTimer.current = setTimeout(() => {
            if (live.current.id && !socketRef.current)
              void openStream(live.current.id, live.current.generation)
          }, delayMs)
          return next
        })
      }
    }
  }

  useEffect(() => {
    const onVisibility = () => {
      const ws = socketRef.current
      if (ws && ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ type: 'visibility', visible: !document.hidden }))
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  const callStream = <T,>(payload: Record<string, unknown>, requestId: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const ws = socketRef.current
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reject(new Error('Desktop stream is not open.'))
        return
      }
      const timer = setTimeout(() => {
        pendingWs.current.delete(requestId)
        reject(new Error('Desktop action timed out.'))
      }, 15_000)
      pendingWs.current.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      })
      ws.send(JSON.stringify({ ...payload, requestId }))
    })

  const send = async (input: RemoteDesktopRequest) => {
    const state = live.current
    if (state.busy || state.stopping) return
    state.busy = true
    setBusy(true)
    const version = state.generation
    const isStart =
      input.action === 'start' || input.action === 'start-bot' || input.action === 'start-session'
    try {
      const result = await request('/api/remote-desktop', input, remoteDesktopResponseSchema)
      if (version !== state.generation) return
      if (
        result.session &&
        (result.session.id !== input.id ||
          result.session.botId !== botId ||
          result.session.taskId !== taskId)
      )
        throw new Error('Unexpected desktop session. Stop sharing and reconnect.')
      const hasFrame = Boolean(result.frame || (result.unchanged && state.frame))
      applySession(result.session, hasFrame)
      if (result.session?.locked !== true && result.frame) {
        state.frame = result.frame
        setFrame(result.frame)
      }
      if (
        isStart &&
        result.session &&
        !result.session.locked &&
        currentStreamUrl.current &&
        !socketRef.current
      ) {
        void openStream(input.id, version)
      }
    } catch (cause) {
      if (version === state.generation) {
        setError(cause instanceof Error ? cause.message : String(cause))
        state.control = false
        state.error = true
        queue.current = []
        setControl(false)
      }
    } finally {
      if (version === state.generation) {
        state.busy = false
        setBusy(false)
        queueMicrotask(() => drain.current())
      }
    }
  }

  const stop = async () => {
    const state = live.current
    if (!state.id || state.stopping) return
    state.stopping = true
    state.control = false
    queue.current = []
    if (clickTimer.current) clearTimeout(clickTimer.current)
    pointer.current = null
    setStopping(true)
    setControl(false)
    setSwitcherOpen(false)
    setClipboardPreview(null)
    closeStream()
    const version = ++state.generation
    try {
      await request(
        '/api/remote-desktop',
        { action: 'stop', id: state.id },
        remoteDesktopResponseSchema,
      )
      if (version !== state.generation) return
      state.id = null
      state.frame = null
      setId(null)
      setReserved(false)
      setWaiting(false)
      setFrame(null)
      revokeBlob(blobUrlRef.current)
      blobUrlRef.current = null
      setCapabilities(null)
      setLocked(false)
      setUnlocking(false)
      setError('')
      setNotice('')
      setZoom(1)
    } catch (cause) {
      if (version === state.generation)
        setError(`Stop not confirmed: ${cause instanceof Error ? cause.message : String(cause)}`)
    } finally {
      if (version === state.generation) {
        state.stopping = false
        state.busy = false
        setStopping(false)
        setBusy(false)
      }
    }
  }

  useEffect(() => {
    if (!id || error || !connected || stopping || streaming) return
    const timer = setInterval(
      () => {
        if (!document.hidden && !pointer.current && !clickTimer.current && !queue.current.length)
          void send({
            action: 'frame',
            id,
            ...(live.current.frame ? { knownFrameId: live.current.frame.id } : {}),
            quality: live.current.quality,
          })
      },
      locked ? 2000 : 750,
    )
    return () => clearInterval(timer)
  }, [id, error, connected, stopping, request, locked, streaming])

  // If the session unlocks while streamUrl is available and stream isn't open yet, upgrade to WS stream.
  useEffect(() => {
    if (id && connected && !stopping && !locked && frame && streamUrl && !socketRef.current) {
      void openStream(id, live.current.generation)
    }
  }, [id, connected, stopping, locked, Boolean(frame), streamUrl])

  drain.current = () => {
    const state = live.current
    if (
      state.busy ||
      state.stopping ||
      state.error ||
      !state.control ||
      !connected ||
      !state.id ||
      !state.frame
    )
      return
    const value = queue.current.shift()
    if (!value) return
    const ws = socketRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      const requestId = randomUUID()
      state.busy = true
      const version = state.generation
      void callStream({ type: 'input', frameId: state.frame.id, input: value }, requestId)
        .catch((cause) => {
          if (version === state.generation) {
            setError(cause instanceof Error ? cause.message : String(cause))
            state.control = false
            state.error = true
            queue.current = []
            setControl(false)
          }
        })
        .finally(() => {
          if (version === state.generation) {
            state.busy = false
            queueMicrotask(() => drain.current())
          }
        })
      return
    }
    void send({
      action: 'input',
      id: state.id,
      requestId: randomUUID(),
      frameId: state.frame.id,
      input: value,
      quality: state.quality,
    })
  }

  const input = (value: RemoteDesktopInput) => {
    const state = live.current
    if (!state.id || !state.frame || !state.control || state.error || !connected) return
    if (value.type !== 'move') queue.current = queue.current.filter((item) => item.type !== 'move')
    const last = queue.current.at(-1)
    if (
      value.type === 'text' &&
      last?.type === 'text' &&
      last.text.length + value.text.length <= 4000
    )
      last.text += value.text
    else if (value.type === 'move' && last?.type === 'move')
      queue.current[queue.current.length - 1] = value
    else if (queue.current.length < 50) queue.current.push(value)
    else {
      queue.current = []
      state.error = true
      state.control = false
      setControl(false)
      setError('Input queue is full. Refresh the desktop before continuing.')
      return
    }
    drain.current()
  }

  const toggleControl = () => {
    if (!id) return
    const ws = socketRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'control', enabled: !control }))
      return
    }
    void send({ action: 'control', id, enabled: !control })
  }

  const changeQuality = (nextQuality: RemoteDesktopQuality) => {
    live.current.quality = nextQuality
    setQuality(nextQuality)
    const ws = socketRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'quality', quality: nextQuality }))
    }
  }

  const refreshDesktop = () => {
    if (!id) return
    live.current.error = false
    setError('')
    const ws = socketRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'refresh' }))
      return
    }
    if (frame || locked) void send({ action: 'frame', id, quality: live.current.quality })
    else start()
  }

  const loadSwitcher = async () => {
    if (!id || !connected) return
    setSwitcherBusy(true)
    setNotice('')
    try {
      const ws = socketRef.current
      const useWs = ws && ws.readyState === WebSocket.OPEN
      const [winList, appList] = await Promise.all([
        capabilities?.windows
          ? useWs
            ? callStream<RemoteDesktopWindow[]>({ type: 'windows' }, randomUUID())
            : request(
                '/api/remote-desktop',
                { action: 'windows', id },
                remoteDesktopResponseSchema,
              ).then((r) => r.windows ?? [])
          : Promise.resolve([]),
        capabilities?.apps
          ? useWs
            ? callStream<RemoteDesktopApp[]>({ type: 'apps' }, randomUUID())
            : request(
                '/api/remote-desktop',
                { action: 'apps', id },
                remoteDesktopResponseSchema,
              ).then((r) => r.apps ?? [])
          : Promise.resolve([]),
      ])
      setWindows(winList)
      setApps(appList)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSwitcherBusy(false)
    }
  }

  const focusWindow = async (win: RemoteDesktopWindow) => {
    if (!id || !control) {
      setNotice('Enable control to switch windows.')
      return
    }
    setNotice('')
    try {
      const ws = socketRef.current
      if (ws && ws.readyState === WebSocket.OPEN) {
        await callStream(
          { type: 'focus-window', pid: win.pid, windowId: win.windowId },
          randomUUID(),
        )
      } else {
        await send({ action: 'focus-window', id, pid: win.pid, windowId: win.windowId })
      }
      setSwitcherOpen(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const launchApp = async (app: RemoteDesktopApp) => {
    if (!id || !control) {
      setNotice('Enable control to launch apps.')
      return
    }
    setNotice('')
    try {
      const payload = {
        name: app.name,
        ...(app.bundleId ? { bundleId: app.bundleId } : {}),
        ...(app.launchPath ? { launchPath: app.launchPath } : {}),
      }
      const ws = socketRef.current
      if (ws && ws.readyState === WebSocket.OPEN) {
        await callStream({ type: 'launch-app', ...payload }, randomUUID())
      } else {
        await send({ action: 'launch-app', id, ...payload })
      }
      setSwitcherOpen(false)
      setNotice(`Launched ${app.name}.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const pullClipboard = async () => {
    if (!id || !connected) return
    setNotice('')
    try {
      const ws = socketRef.current
      const result =
        ws && ws.readyState === WebSocket.OPEN
          ? await callStream<{ text: string | null; types: string[] }>(
              { type: 'clipboard-read' },
              randomUUID(),
            )
          : await request(
              '/api/remote-desktop',
              { action: 'clipboard-read', id },
              remoteDesktopResponseSchema,
            ).then((r) => ({ text: r.clipboardText ?? null, types: r.clipboardTypes ?? [] }))
      if (result.text === null) {
        setClipboardPreview(null)
        setNotice(
          result.types.length
            ? `Remote clipboard has no plain text (${result.types.join(', ')}).`
            : 'Remote clipboard is empty.',
        )
        return
      }
      setClipboardPreview(result.text)
      try {
        await copyTextToClipboard(result.text)
        setNotice('Copied remote clipboard text.')
      } catch {
        setNotice('Read the remote clipboard below or tap to copy.')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const pushClipboard = async (explicitText?: string) => {
    if (!id || !control) {
      setNotice('Enable control before sending clipboard text.')
      return
    }
    setNotice('')
    let value = explicitText
    if (value === undefined) {
      try {
        value = await readTextFromClipboard()
      } catch {
        value = text
      }
    }
    if (!value) {
      setNotice('Enter text below or copy text locally first.')
      return
    }
    try {
      const ws = socketRef.current
      if (ws && ws.readyState === WebSocket.OPEN) {
        await callStream({ type: 'clipboard-write', text: value }, randomUUID())
      } else {
        await request(
          '/api/remote-desktop',
          { action: 'clipboard-write', id, text: value },
          remoteDesktopResponseSchema,
        )
      }
      setNotice('Sent text to the remote clipboard.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const point = (event: { currentTarget: HTMLImageElement; clientX: number; clientY: number }) => {
    if (!frame) return { x: 0, y: 0 }
    const bounds = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.max(
        0,
        Math.min(frame.width - 1, ((event.clientX - bounds.left) * frame.width) / bounds.width),
      ),
      y: Math.max(
        0,
        Math.min(frame.height - 1, ((event.clientY - bounds.top) * frame.height) / bounds.height),
      ),
    }
  }

  const modifiersFromEvent = (event: {
    metaKey: boolean
    ctrlKey: boolean
    altKey: boolean
    shiftKey: boolean
  }) => {
    const modifiers: Array<'cmd' | 'ctrl' | 'alt' | 'shift'> = []
    if (event.metaKey) modifiers.push('cmd')
    if (event.ctrlKey) modifiers.push('ctrl')
    if (event.altKey) modifiers.push('alt')
    if (event.shiftKey) modifiers.push('shift')
    return modifiers
  }

  const key = (event: KeyboardEvent<HTMLImageElement>) => {
    if (
      !control ||
      event.key === 'Tab' ||
      ['Shift', 'Control', 'Alt', 'Meta', 'Dead', 'Unidentified'].includes(event.key)
    )
      return
    event.preventDefault()
    const names: Record<string, string> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      ' ': 'space',
      Escape: 'escape',
      Backspace: 'backspace',
      Enter: 'return',
      Delete: 'delete',
      Home: 'home',
      End: 'end',
      PageUp: 'pageup',
      PageDown: 'pagedown',
    }
    if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      input({ type: 'text', text: event.key })
      return
    }
    const modifiers = modifiersFromEvent(event)
    input({ type: 'key', key: names[event.key] ?? event.key.toLowerCase(), modifiers })
  }

  wheelInput.current = (event: WheelEvent) => {
    const image = imageElement.current
    if (!image || !live.current.control || live.current.error) return
    event.preventDefault()
    input({
      type: 'scroll',
      ...point({ currentTarget: image, clientX: event.clientX, clientY: event.clientY }),
      direction:
        Math.abs(event.deltaX) > Math.abs(event.deltaY)
          ? event.deltaX > 0
            ? 'right'
            : 'left'
          : event.deltaY > 0
            ? 'down'
            : 'up',
      deltaX: Math.max(-4000, Math.min(4000, Math.round(event.deltaX))),
      deltaY: Math.max(-4000, Math.min(4000, Math.round(event.deltaY))),
      amount: Math.max(
        1,
        Math.min(10, Math.ceil(Math.max(Math.abs(event.deltaX), Math.abs(event.deltaY)) / 60)),
      ),
    })
  }
  useEffect(() => {
    const image = imageElement.current
    if (!image) return
    const handle = (event: WheelEvent) => wheelInput.current(event)
    image.addEventListener('wheel', handle, { passive: false })
    return () => image.removeEventListener('wheel', handle)
  }, [id, !!frame])

  const start = () => {
    const next = live.current.id ?? randomUUID()
    live.current.id = next
    live.current.error = false
    setId(next)
    setError('')
    setNotice('')
    void send({
      ...(botId
        ? ({ action: 'start-bot', botId } as const)
        : taskId
          ? ({ action: 'start-session', taskId } as const)
          : ({ action: 'start' } as const)),
      id: next,
      quality: live.current.quality,
      ...(displayId ? { displayId } : {}),
    })
  }

  useEffect(() => {
    if (!autoResume || autoResumed.current || !connected || !enabled || id || busy) return
    autoResumed.current = true
    start()
  }, [autoResume, connected, enabled, id, busy, botId, taskId])

  const takeoverStep = useRef<'connect' | 'control' | 'done'>(takeover || mini ? 'connect' : 'done')
  useEffect(() => {
    if (takeoverStep.current === 'done' || !connected || !enabled || busy) return
    if (takeoverStep.current === 'connect') {
      takeoverStep.current = takeover ? 'control' : 'done'
      if (!id) start()
      return
    }
    // Failing or locked sessions wait for an explicit click instead.
    if (error || locked) takeoverStep.current = 'done'
    else if (id && frame) {
      takeoverStep.current = 'done'
      if (!control) toggleControl()
    }
  }, [connected, enabled, busy, id, Boolean(frame), error, locked])
  // The runtime allows one viewer, and the replaced one needs a moment to stop.
  const [handoverTries, setHandoverTries] = useState(0)
  const handingOver = mini && !!error && !frame && handoverTries < 5
  useEffect(() => {
    if (!handingOver || !connected) return
    const timer = setTimeout(() => {
      setHandoverTries(handoverTries + 1)
      start()
    }, 800)
    return () => clearTimeout(timer)
  }, [handingOver, handoverTries, connected])

  const hostIsMac = !isBot && capabilities?.platform === 'darwin'

  const sendShortcut = (keys: string[]) => {
    if (capabilities?.hotkey) input({ type: 'hotkey', keys })
    else {
      const finalKey = keys[keys.length - 1]
      const mods = keys
        .slice(0, -1)
        .filter((m): m is 'cmd' | 'ctrl' | 'alt' | 'shift' =>
          ['cmd', 'ctrl', 'alt', 'shift'].includes(m),
        )
      if (finalKey) input({ type: 'key', key: finalKey, modifiers: mods })
    }
  }

  const filteredApps = apps.filter(
    (app) => !appFilter.trim() || app.name.toLowerCase().includes(appFilter.trim().toLowerCase()),
  )

  if (!enabled)
    return (
      <p className="text-sm text-muted-foreground">
        {isBot
          ? 'Enable Dedicated computer in this Bot’s settings to open its desktop.'
          : isSession
            ? 'Session desktop streaming is unavailable on this computer right now. Check the status details above or use the Browser tab.'
            : 'Enable experimental remote desktop above to connect. Set up Cua Driver and grant OS screen recording and input permissions in Computer use settings on the host.'}
      </p>
    )
  return (
    <section
      aria-label={isBot ? 'Bot computer' : isSession ? 'Session desktop' : 'Remote desktop'}
      className="space-y-3"
    >
      <p className="text-xs text-muted-foreground">
        {mini ? (
          uiText('The Bot cannot use its computer while this screen is open.')
        ) : isBot ? (
          'Connect within 10 minutes of the last turn. Connecting pauses Bot input. Enable control to sign in or complete verification. Switch back to view only and close to hand control back. Disconnecting during control keeps the Bot paused.'
        ) : isSession ? (
          isolation === 'isolated' ? (
            'Isolated private display for this thread. Opens view-only by default. Enable control or take over to interact directly.'
          ) : (
            'Shared-input host session for this thread. Opens view-only by default. Enabling control pauses agent input until you hand control back.'
          )
        ) : (
          <>
            Primary display · Shared desktop ·{' '}
            {capabilities?.clipboard
              ? 'Explicit clipboard sync & window switching via Cua Driver.'
              : 'No audio or file transfer.'}{' '}
            Enabling control sends input to the host’s visible desktop.
          </>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {!id ? (
          <Button disabled={!connected || busy} onClick={start}>
            {isBot
              ? 'Connect to Bot computer'
              : isSession
                ? 'Watch session desktop'
                : 'Connect to desktop'}
          </Button>
        ) : (
          <>
            <span role="status" className="text-xs font-medium">
              {stopping
                ? uiText('Stopping…')
                : !isIsolatedDisplay && locked
                  ? 'Desktop locked'
                  : !frame
                    ? busy
                      ? uiText('Connecting…')
                      : 'Waiting for desktop'
                    : control
                      ? 'Controlling desktop'
                      : 'Viewing desktop'}
            </span>
            {!mini && streaming && stats && (
              <span className="rounded border bg-muted/40 px-2 py-0.5 text-micro text-muted-foreground">
                Live · {stats.codec.toUpperCase()} · {stats.fps} fps · {stats.transportMs} ms ·{' '}
                {formatBytes(stats.frameBytes)}
              </span>
            )}
            {!streaming && pollingFallback && (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 rounded border border-status-warning/40 bg-status-warning/10 px-2 py-0.5 text-micro text-status-warning"
              >
                Polling fallback{streamRetryCount > 0 ? ` (retry ${streamRetryCount})` : ''}
                <button
                  type="button"
                  className="underline hover:no-underline"
                  onClick={() => {
                    if (live.current.id) {
                      setPollingFallback(false)
                      void openStream(live.current.id, live.current.generation)
                    }
                  }}
                >
                  Retry live stream
                </button>
              </span>
            )}
            {multiDisplaySupported && displays.length > 1 && (
              <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <span>Display</span>
                <Select
                  value={displayId ?? displays[0]!.id}
                  onValueChange={(nextDisplayId) => {
                    setDisplayId(nextDisplayId)
                    if (live.current.id) {
                      void send({
                        action: 'frame',
                        id: live.current.id,
                        quality: live.current.quality,
                        displayId: nextDisplayId,
                      })
                    }
                  }}
                >
                  <SelectTrigger
                    aria-label="Display selector"
                    className="h-7 w-auto gap-1.5 px-2 text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {displays.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name} ({d.width}×{d.height})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <Button
              variant="outline"
              disabled={!connected || busy || stopping || !!error || locked || !frame}
              onClick={toggleControl}
            >
              {control
                ? isBot
                  ? 'Return control on close'
                  : 'Switch to view only'
                : 'Enable control'}
            </Button>
            {mini && error && !handingOver && (
              <Button variant="outline" disabled={!connected || busy} onClick={start}>
                {uiText('Try again')}
              </Button>
            )}
            {!mini && (
              <Button
                variant="outline"
                disabled={!connected || busy || stopping}
                onClick={refreshDesktop}
              >
                Refresh desktop
              </Button>
            )}
            {!mini && frame && !locked && (
              <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <span>Quality</span>
                <Select
                  value={quality}
                  onValueChange={(next) => changeQuality(next as RemoteDesktopQuality)}
                >
                  <SelectTrigger
                    aria-label="Stream quality"
                    className="h-7 w-auto gap-1.5 px-2 text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(['auto', 'sharp', 'balanced', 'low'] as const).map((option) => (
                      <SelectItem key={option} value={option}>
                        {QUALITY_LABELS[option]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {!mini && frame && !locked && (
              <>
                <div
                  role="group"
                  aria-label="Desktop zoom presets"
                  className="inline-flex items-center overflow-hidden rounded-md border"
                >
                  {DESKTOP_ZOOM_PRESETS.map((preset) => {
                    const active = preset.actualSize
                      ? actualSize && zoom === 1
                      : !actualSize && Math.abs(zoom - preset.zoom) < 0.05
                    return (
                      <Button
                        key={preset.id}
                        type="button"
                        size="sm"
                        variant={active ? 'default' : 'ghost'}
                        aria-pressed={active}
                        className="h-7 rounded-none px-2 text-xs"
                        onClick={() => {
                          setZoom(preset.zoom)
                          setActualSize(preset.actualSize)
                        }}
                      >
                        {preset.label}
                      </Button>
                    )
                  })}
                </div>
                <Button variant="outline" onClick={captureScreenshotPng}>
                  {onCaptureMedia ? 'Attach PNG' : 'Capture PNG'}
                </Button>
                <Button
                  variant={recording ? 'destructive' : 'outline'}
                  aria-pressed={recording}
                  onClick={toggleRecording}
                >
                  {recording
                    ? `Stop rec (${formatRecordingElapsed(recordingSeconds)})`
                    : 'Record WebM'}
                </Button>
                <Button
                  variant={showHud ? 'default' : 'outline'}
                  aria-pressed={showHud}
                  onClick={() => setShowHud((value) => !value)}
                >
                  {showHud ? 'HUD on' : 'HUD'}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    const next = touchMode === 'direct' ? 'trackpad' : 'direct'
                    setTouchMode(next)
                    if (next === 'trackpad' && frame && !cursor)
                      setCursor({ x: Math.round(frame.width / 2), y: Math.round(frame.height / 2) })
                  }}
                >
                  {touchMode === 'trackpad' ? 'Trackpad on' : 'Trackpad'}
                </Button>
                {typeof document !== 'undefined' && document.fullscreenEnabled && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      if (document.fullscreenElement) void document.exitFullscreen()
                      else void stageElement.current?.requestFullscreen().catch(() => {})
                    }}
                  >
                    {fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  </Button>
                )}
              </>
            )}
            {!mini && (capabilities?.windows || capabilities?.apps) && !locked && (
              <Button
                variant="outline"
                disabled={!connected || stopping}
                onClick={() => {
                  const next = !switcherOpen
                  setSwitcherOpen(next)
                  if (next) void loadSwitcher()
                }}
              >
                Windows & apps
              </Button>
            )}
            {!mini && capabilities?.clipboard && !locked && (
              <>
                <Button
                  variant="outline"
                  disabled={!connected || stopping}
                  onClick={() => void pullClipboard()}
                >
                  {isBot ? 'Copy from Bot computer' : 'Copy from host'}
                </Button>
                {control && (
                  <Button
                    variant="outline"
                    disabled={!connected || stopping}
                    onClick={() => void pushClipboard()}
                  >
                    Send clipboard
                  </Button>
                )}
              </>
            )}
            {!mini && (
              <Button
                variant="destructive"
                disabled={stopping || !connected}
                onClick={() => void stop()}
              >
                Stop sharing
              </Button>
            )}
          </>
        )}
      </div>
      {notice && (
        <p role="status" className="text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      {clipboardPreview !== null && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 p-2 text-xs">
          <span className="font-medium">
            {isBot ? 'Bot computer clipboard:' : 'Host clipboard:'}
          </span>
          <code className="max-w-full flex-1 overflow-x-auto whitespace-pre-wrap break-all select-text">
            {clipboardPreview.slice(0, 1000)}
          </code>
          <Button variant="outline" onClick={() => setClipboardPreview(null)}>
            {uiText('Dismiss')}
          </Button>
        </div>
      )}
      {!mini && pinnedWindows.length > 0 && !locked && (
        <div
          aria-label="Pinned remote windows"
          className="flex flex-wrap items-center gap-1.5 text-xs"
        >
          <span className="text-muted-foreground">Pinned windows:</span>
          {pinnedWindows.map((pinned) => {
            const matched = windows.find(
              (win) => win.app === pinned.app && (!pinned.title || win.title === pinned.title),
            )
            return (
              <span
                key={pinned.key}
                className="inline-flex items-center overflow-hidden rounded border bg-card"
              >
                <button
                  type="button"
                  disabled={!control}
                  onClick={() => {
                    if (matched) {
                      void focusWindow(matched)
                    } else {
                      setSwitcherOpen(true)
                      void loadSwitcher()
                    }
                  }}
                  className="px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                >
                  {pinned.app}
                  {pinned.title && pinned.title !== pinned.app
                    ? ` · ${pinned.title.slice(0, 22)}`
                    : ''}
                </button>
                <button
                  type="button"
                  aria-label={`Unpin ${pinned.app}`}
                  onClick={() =>
                    setPinnedWindows((current) => current.filter((item) => item.key !== pinned.key))
                  }
                  className="border-l px-1.5 py-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  ×
                </button>
              </span>
            )
          })}
        </div>
      )}
      {switcherOpen && (capabilities?.windows || capabilities?.apps) && (
        <div className="space-y-3 rounded-lg border bg-card p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              {isBot ? 'Bot computer windows & apps' : 'Host windows & apps'}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" disabled={switcherBusy} onClick={() => void loadSwitcher()}>
                {switcherBusy ? uiText('Loading…') : 'Reload'}
              </Button>
              <Button variant="outline" onClick={() => setSwitcherOpen(false)}>
                {uiText('Close')}
              </Button>
            </div>
          </div>
          {capabilities?.windows && (
            <div className="space-y-1.5">
              <p className="text-muted-foreground">
                Open windows ({windows.length})
                {control ? ' · click to focus' : ' · enable control to switch'}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {windows.slice(0, 24).map((win) => {
                  const winKey = pinnedRemoteWindowKey(win)
                  const isPinned = pinnedWindows.some((item) => item.key === winKey)
                  return (
                    <span
                      key={`${win.pid}-${win.windowId ?? win.title}`}
                      className="inline-flex items-center overflow-hidden rounded-md border"
                    >
                      <Button
                        variant="ghost"
                        className="h-7 rounded-none px-2 text-xs"
                        disabled={!control}
                        onClick={() => void focusWindow(win)}
                      >
                        {win.app}
                        {win.title && win.title !== win.app ? ` · ${win.title.slice(0, 32)}` : ''}
                      </Button>
                      <Button
                        type="button"
                        variant={isPinned ? 'secondary' : 'ghost'}
                        className="h-7 rounded-none border-l px-1.5 text-micro"
                        aria-pressed={isPinned}
                        aria-label={`${isPinned ? 'Unpin' : 'Pin'} ${win.app}`}
                        onClick={() => togglePinnedWindow(win)}
                      >
                        {isPinned ? 'Pinned' : 'Pin'}
                      </Button>
                    </span>
                  )
                })}
                {!windows.length && !switcherBusy && (
                  <span className="text-muted-foreground">No visible windows reported.</span>
                )}
              </div>
            </div>
          )}
          {capabilities?.apps && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">Applications ({filteredApps.length})</span>
                <Input
                  type="search"
                  aria-label={isBot ? 'Filter Bot computer apps' : 'Filter host apps'}
                  placeholder="Filter apps…"
                  className="h-7 min-w-36 flex-1 px-2 text-xs"
                  value={appFilter}
                  onChange={(event) => setAppFilter(event.target.value)}
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {filteredApps.slice(0, showAllApps ? 40 : 12).map((app) => (
                  <Button
                    key={`${app.name}-${app.bundleId ?? app.launchPath ?? ''}`}
                    variant="outline"
                    disabled={!control}
                    onClick={() => void launchApp(app)}
                  >
                    {app.running ? '● ' : ''}
                    {app.name}
                  </Button>
                ))}
                {filteredApps.length > 12 && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setShowAllApps((value) => !value)}
                  >
                    {showAllApps ? 'Show fewer' : `Show all (${Math.min(filteredApps.length, 40)})`}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      {!isIsolatedDisplay &&
        (lockedUseActive || reserved ? (
          <p role="status">Locked computer-use session in progress on this Mac</p>
        ) : (
          (agentWaitingForUnlock || waiting) && (
            <div role="status">
              Agent paused waiting for unlock
              {id && !locked && frame && (
                <Button disabled={stopping || !connected} onClick={() => void stop()}>
                  Return control to agent
                </Button>
              )}
            </div>
          )
        ))}
      {!isIsolatedDisplay && locked && !(lockedUseActive || reserved) && (
        <div className="space-y-2 rounded-md border bg-muted/30 p-3">
          <p role="status" className="text-sm">
            {unlockSupported && unlockUrl
              ? 'This Mac is locked.'
              : 'Unlock this desktop on its computer.'}{' '}
            Viewing resumes automatically. Enable control again after unlocking.
          </p>
          {unlockSupported && unlockUrl && !unlocking && (
            <Button
              variant="outline"
              disabled={!connected || stopping}
              onClick={() => setUnlocking(true)}
            >
              Unlock in Studio
            </Button>
          )}
        </div>
      )}
      {!isIsolatedDisplay &&
        unlockUrl &&
        unlocking &&
        !(lockedUseActive || reserved) &&
        id &&
        connected &&
        !stopping && (
          <DesktopUnlock
            id={id}
            username={unlockUsername}
            unlockUrl={unlockUrl}
            onClose={() => setUnlocking(false)}
          />
        )}
      {error && !handingOver && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!connected && id && (
        <p role="alert" className="text-sm text-destructive">
          Computer offline. Control is suspended. Stop is unconfirmed until the computer reconnects
          or the 30-second idle timeout expires.
        </p>
      )}
      {frame && (
        <div
          ref={stageElement}
          className={`relative overflow-auto overscroll-contain rounded-lg border bg-surface-l0 ${fullscreen ? 'flex h-dvh w-dvw items-center justify-center bg-black p-2' : ''}`}
          onTouchStart={(event) => {
            if (event.touches.length === 2) {
              const [a, b] = [event.touches[0]!, event.touches[1]!]
              pinchState.current = {
                distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
                baseZoom: zoom,
              }
            }
          }}
          onTouchMove={(event) => {
            if (event.touches.length === 2 && pinchState.current && touchMode === 'direct') {
              const [a, b] = [event.touches[0]!, event.touches[1]!]
              const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
              if (pinchState.current.distance > 10) {
                const next = Math.max(
                  1,
                  Math.min(3.5, pinchState.current.baseZoom * (dist / pinchState.current.distance)),
                )
                setZoom(next)
              }
            }
          }}
          onTouchEnd={() => {
            pinchState.current = null
          }}
        >
          <div
            className={`relative mx-auto w-fit ${hiDpi || actualSize ? '' : 'max-w-full'}`}
            style={zoom > 1 ? { width: `${Math.round(zoom * 100)}%`, maxWidth: 'none' } : undefined}
          >
            <img
              ref={imageElement}
              src={frame.image}
              data-desktop-frame=""
              width={frame.width}
              height={frame.height}
              alt={isBot ? 'Bot computer display' : 'Remote primary display'}
              draggable={false}
              tabIndex={control ? 0 : undefined}
              style={
                (hiDpi || actualSize) && !fullscreen && zoom === 1
                  ? {
                      width: actualSize
                        ? frame.width
                        : frame.width / (window.devicePixelRatio || 1),
                      height: 'auto',
                    }
                  : undefined
              }
              className={`mx-auto block object-contain outline-offset-2 ${fullscreen ? 'max-h-[94dvh] max-w-[98vw]' : zoom > 1 ? 'w-full h-auto' : hiDpi || actualSize ? 'max-w-none' : 'max-h-[75dvh] max-w-full'}`}
              onLoad={() => {
                const ack = pendingAckRef.current
                const ws = socketRef.current
                if (ack && ws && ws.readyState === WebSocket.OPEN) {
                  pendingAckRef.current = null
                  ws.send(
                    JSON.stringify({
                      type: 'ack',
                      sequence: ack.sequence,
                      decodeMs: Math.max(0, Math.round(performance.now() - ack.receivedAt)),
                    }),
                  )
                }
              }}
              onKeyDown={key}
              onPointerDown={(event) => {
                if (!control) return
                if (event.pointerType === 'touch' && touchMode === 'trackpad') {
                  event.preventDefault()
                  event.currentTarget.focus()
                  event.currentTarget.setPointerCapture(event.pointerId)
                  const active = trackpadTouch.current
                  if (active && active.id !== event.pointerId) {
                    active.twoFinger = true
                    return
                  }
                  trackpadTouch.current = {
                    id: event.pointerId,
                    startX: event.clientX,
                    startY: event.clientY,
                    lastX: event.clientX,
                    lastY: event.clientY,
                    moved: false,
                    startedAt: Date.now(),
                    twoFinger: false,
                    scrollAccum: 0,
                  }
                  return
                }
                if (event.button === 1) {
                  event.preventDefault()
                  const pt = point(event)
                  const mods = modifiersFromEvent(event)
                  input({
                    type: 'click',
                    ...pt,
                    button: 'middle',
                    count: 1,
                    ...(mods.length ? { modifiers: mods } : {}),
                  })
                  return
                }
                if (event.button !== 0) return
                event.preventDefault()
                event.currentTarget.focus()
                event.currentTarget.setPointerCapture(event.pointerId)
                pointer.current = point(event)
              }}
              onPointerMove={(event) => {
                if (
                  event.pointerType === 'touch' &&
                  touchMode === 'trackpad' &&
                  trackpadTouch.current &&
                  control &&
                  frame
                ) {
                  const t = trackpadTouch.current
                  if (t.id !== event.pointerId) return
                  const dx = event.clientX - t.lastX
                  const dy = event.clientY - t.lastY
                  t.lastX = event.clientX
                  t.lastY = event.clientY
                  if (Math.hypot(event.clientX - t.startX, event.clientY - t.startY) > 6)
                    t.moved = true
                  if (t.twoFinger) {
                    t.scrollAccum += dy
                    if (Math.abs(t.scrollAccum) >= 28) {
                      const dir = t.scrollAccum > 0 ? 'down' : 'up'
                      t.scrollAccum = 0
                      const pos = cursor ?? { x: frame.width / 2, y: frame.height / 2 }
                      input({ type: 'scroll', x: pos.x, y: pos.y, direction: dir, amount: 2 })
                    }
                    return
                  }
                  const bounds = event.currentTarget.getBoundingClientRect()
                  const scaleX = frame.width / Math.max(1, bounds.width)
                  const scaleY = frame.height / Math.max(1, bounds.height)
                  const speed = Math.hypot(dx, dy) > 10 ? 1.55 : 1.15
                  setCursor((prev) => {
                    const base = prev ?? { x: frame.width / 2, y: frame.height / 2 }
                    const nx = Math.max(0, Math.min(frame.width - 1, base.x + dx * scaleX * speed))
                    const ny = Math.max(0, Math.min(frame.height - 1, base.y + dy * scaleY * speed))
                    if (Date.now() - moveAt.current >= 90) {
                      moveAt.current = Date.now()
                      input({ type: 'move', x: nx, y: ny })
                    }
                    return { x: nx, y: ny }
                  })
                  return
                }
                if (!control || Date.now() - moveAt.current < 120) return
                moveAt.current = Date.now()
                // Stream continuous cursor updates even during press-move-release drags (#77).
                input({ type: 'move', ...point(event) })
              }}
              onPointerUp={(event) => {
                if (
                  event.pointerType === 'touch' &&
                  touchMode === 'trackpad' &&
                  trackpadTouch.current &&
                  control &&
                  frame
                ) {
                  const t = trackpadTouch.current
                  if (t.id !== event.pointerId) return
                  trackpadTouch.current = null
                  if (!t.moved) {
                    const pos = cursor ?? { x: frame.width / 2, y: frame.height / 2 }
                    input({
                      type: 'click',
                      x: pos.x,
                      y: pos.y,
                      button: t.twoFinger ? 'right' : 'left',
                      count: 1,
                    })
                  }
                  return
                }
                const from = pointer.current
                pointer.current = null
                if (!from || !control) return
                const to = point(event)
                if (Math.hypot(to.x - from.x, to.y - from.y) > 5) {
                  if (clickTimer.current) clearTimeout(clickTimer.current)
                  clickTimer.current = null
                  clickPoint.current = null
                  input({ type: 'drag', ...from, toX: to.x, toY: to.y })
                  return
                }
                const mods = modifiersFromEvent(event)
                const previous = clickPoint.current
                if (
                  clickTimer.current &&
                  previous &&
                  Math.hypot(to.x - previous.x, to.y - previous.y) < 10
                ) {
                  clearTimeout(clickTimer.current)
                  const nextCount = Math.min(3, previous.count + 1) as 2 | 3
                  if (nextCount === 3) {
                    clickTimer.current = null
                    clickPoint.current = null
                    input({
                      type: 'click',
                      ...to,
                      button: 'left',
                      count: 3,
                      ...(mods.length ? { modifiers: mods } : {}),
                    })
                  } else {
                    clickPoint.current = { ...to, count: 2 }
                    clickTimer.current = setTimeout(() => {
                      clickTimer.current = null
                      clickPoint.current = null
                      input({
                        type: 'click',
                        ...to,
                        button: 'left',
                        count: 2,
                        ...(mods.length ? { modifiers: mods } : {}),
                      })
                    }, 220)
                  }
                } else {
                  if (clickTimer.current) {
                    clearTimeout(clickTimer.current)
                    if (previous)
                      input({
                        type: 'click',
                        x: previous.x,
                        y: previous.y,
                        button: 'left',
                        count: previous.count as 1 | 2,
                      })
                  }
                  clickPoint.current = { ...to, count: 1 }
                  clickTimer.current = setTimeout(() => {
                    clickTimer.current = null
                    clickPoint.current = null
                    input({
                      type: 'click',
                      ...to,
                      button: 'left',
                      count: 1,
                      ...(mods.length ? { modifiers: mods } : {}),
                    })
                  }, 250)
                }
              }}
              onPointerCancel={() => {
                pointer.current = null
                trackpadTouch.current = null
              }}
              onContextMenu={(event) => {
                event.preventDefault()
                if (frame) {
                  const pt = point(event)
                  const mods = modifiersFromEvent(event)
                  input({
                    type: 'click',
                    ...pt,
                    button: 'right',
                    count: 1,
                    ...(mods.length ? { modifiers: mods } : {}),
                  })
                }
              }}
            />
            {showHud && (stats || pollingFallback) && (
              <div
                aria-label="Stream telemetry HUD"
                className="pointer-events-none absolute right-2 top-2 z-10 flex items-center gap-2 rounded-md border border-white/15 bg-black/75 px-2.5 py-1 font-mono text-micro tabular-nums text-white shadow backdrop-blur-sm"
              >
                {stats ? (
                  <>
                    <span>{stats.fps} fps</span>
                    <span>RTT {stats.transportMs}ms</span>
                    <span>enc {stats.encodeMs}ms</span>
                    <span className="uppercase">{stats.codec}</span>
                    {rttHistory.length >= 2 && (
                      <svg
                        width={48}
                        height={14}
                        viewBox="0 0 48 14"
                        aria-hidden="true"
                        className="shrink-0"
                      >
                        <polyline
                          fill="none"
                          stroke="#38bdf8"
                          strokeWidth="1.5"
                          points={buildSparklinePoints(rttHistory, 48, 14)}
                        />
                      </svg>
                    )}
                  </>
                ) : (
                  <span>HTTP polling fallback</span>
                )}
                {pollingFallback && stats && (
                  <span className="rounded bg-status-warning-soft px-1 text-status-warning">
                    Polling fallback
                  </span>
                )}
              </div>
            )}
            {touchMode === 'trackpad' && control && cursor && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-primary/80 shadow"
                style={{
                  left: `${(cursor.x / Math.max(1, frame.width)) * 100}%`,
                  top: `${(cursor.y / Math.max(1, frame.height)) * 100}%`,
                }}
              />
            )}
          </div>
        </div>
      )}
      {id && control && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={busy || !!error || !connected}
              onClick={() => input({ type: 'key', key: 'tab' })}
            >
              Tab
            </Button>
            <Button
              variant="outline"
              disabled={busy || !!error || !connected}
              onClick={() => input({ type: 'key', key: 'escape' })}
            >
              Escape
            </Button>
            <Button
              variant="outline"
              disabled={busy || !!error || !connected}
              onClick={() => input({ type: 'scroll', direction: 'up', amount: 3 })}
            >
              Scroll up
            </Button>
            <Button
              variant="outline"
              disabled={busy || !!error || !connected}
              onClick={() => input({ type: 'scroll', direction: 'down', amount: 3 })}
            >
              Scroll down
            </Button>
            <div className="flex flex-wrap items-center gap-1.5">
              {(['cmd', 'ctrl', 'alt', 'shift'] as const).map((mod) => {
                const active = stickyMods.includes(mod)
                return (
                  <Button
                    key={mod}
                    type="button"
                    size="sm"
                    variant={active ? 'default' : 'outline'}
                    aria-pressed={active}
                    disabled={busy || !!error || !connected}
                    onClick={() =>
                      setStickyMods((prev) =>
                        prev.includes(mod) ? prev.filter((item) => item !== mod) : [...prev, mod],
                      )
                    }
                  >
                    {mod === 'cmd' ? '⌘' : mod.toUpperCase()}
                  </Button>
                )
              })}
              <Button
                type="button"
                size="sm"
                variant={liveTyping ? 'default' : 'outline'}
                aria-pressed={liveTyping}
                disabled={busy || !!error || !connected}
                onClick={() => setLiveTyping((value) => !value)}
              >
                {liveTyping ? 'Live typing: On' : 'Live typing: Off'}
              </Button>
            </div>
            <label className="flex min-w-40 flex-1 items-center gap-2 text-xs">
              Text
              <Input
                aria-label={isBot ? 'Text for Bot computer' : 'Text for remote desktop'}
                className="h-8 min-w-0 flex-1 px-2 text-xs"
                value={text}
                maxLength={4000}
                onKeyDown={(event) => {
                  if (!liveTyping) return
                  if (event.key === 'Backspace') {
                    event.preventDefault()
                    input({ type: 'key', key: 'backspace', modifiers: stickyMods })
                    if (stickyMods.length) setStickyMods([])
                  } else if (event.key === 'Enter') {
                    event.preventDefault()
                    input({ type: 'key', key: 'return', modifiers: stickyMods })
                    if (stickyMods.length) setStickyMods([])
                  } else if (event.key === 'Tab') {
                    event.preventDefault()
                    input({ type: 'key', key: 'tab', modifiers: stickyMods })
                    if (stickyMods.length) setStickyMods([])
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    input({ type: 'key', key: 'escape', modifiers: stickyMods })
                    if (stickyMods.length) setStickyMods([])
                  }
                }}
                onChange={(event) => {
                  const next = event.target.value
                  if (liveTyping && next.length > text.length) {
                    const added = next.slice(text.length)
                    if (stickyMods.length && added.length === 1) {
                      input({ type: 'key', key: added.toLowerCase(), modifiers: stickyMods })
                      setStickyMods([])
                    } else {
                      input({ type: 'text', text: added })
                    }
                    setText('')
                    return
                  }
                  setText(next)
                }}
              />
            </label>
            <Button
              disabled={!text || busy || !!error || !connected}
              onClick={() => {
                input({ type: 'text', text })
                setText('')
              }}
            >
              Type text
            </Button>
          </div>
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="OS hotkey macros"
          >
            {desktopHotkeyMacros(hostIsMac).map((macro) => (
              <Button
                key={macro.id}
                variant="outline"
                disabled={busy || !!error || !connected}
                onClick={() => sendShortcut(macro.keys)}
              >
                {macro.label}
              </Button>
            ))}
            {customMacros.map((macro) => (
              <span
                key={macro.id}
                className="inline-flex items-center overflow-hidden rounded-md border"
              >
                <Button
                  type="button"
                  variant="ghost"
                  className="h-8 rounded-none px-2 text-xs"
                  disabled={busy || !!error || !connected}
                  title={macro.keys.join('+')}
                  onClick={() => sendShortcut(macro.keys)}
                >
                  {macro.label}
                </Button>
                <button
                  type="button"
                  aria-label={`Remove macro ${macro.label}`}
                  onClick={() =>
                    setCustomMacros((current) => current.filter((item) => item.id !== macro.id))
                  }
                  className="border-l px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  ×
                </button>
              </span>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-xs"
              onClick={() => setAddingMacro((value) => !value)}
            >
              {addingMacro ? 'Cancel macro' : '+ Custom macro'}
            </Button>
            <Button
              variant="outline"
              disabled={busy || !!error || !connected}
              onClick={() => input({ type: 'key', key: 'return' })}
            >
              Enter
            </Button>
            <Button
              variant="outline"
              disabled={busy || !!error || !connected}
              onClick={() => input({ type: 'key', key: 'backspace' })}
            >
              Backspace
            </Button>
            <Button
              variant="outline"
              disabled={busy || !!error || !connected}
              onClick={() => input({ type: 'key', key: 'left' })}
            >
              ←
            </Button>
            <Button
              variant="outline"
              disabled={busy || !!error || !connected}
              onClick={() => input({ type: 'key', key: 'up' })}
            >
              ↑
            </Button>
            <Button
              variant="outline"
              disabled={busy || !!error || !connected}
              onClick={() => input({ type: 'key', key: 'down' })}
            >
              ↓
            </Button>
            <Button
              variant="outline"
              disabled={busy || !!error || !connected}
              onClick={() => input({ type: 'key', key: 'right' })}
            >
              →
            </Button>
          </div>
          {addingMacro && (
            <form
              className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-2 text-xs"
              onSubmit={(event) => {
                event.preventDefault()
                const keys = parseCustomHotkeyKeys(macroKeysDraft)
                const label = macroLabelDraft.trim() || keys.join('+')
                if (!keys.length) return
                setCustomMacros((current) => [
                  ...current.slice(-11),
                  { id: randomUUID(), label, keys },
                ])
                setMacroLabelDraft('')
                setMacroKeysDraft('')
                setAddingMacro(false)
              }}
            >
              <Input
                aria-label="Custom macro label"
                placeholder="Label (e.g. Palette)"
                value={macroLabelDraft}
                onChange={(event) => setMacroLabelDraft(event.target.value)}
                className="h-7 w-36 text-xs"
              />
              <Input
                aria-label="Custom macro keys"
                placeholder="Keys (e.g. cmd+shift+p)"
                value={macroKeysDraft}
                onChange={(event) => setMacroKeysDraft(event.target.value)}
                className="h-7 min-w-40 flex-1 font-mono text-xs"
              />
              <Button
                type="submit"
                size="sm"
                className="h-7 text-xs"
                disabled={!parseCustomHotkeyKeys(macroKeysDraft).length}
              >
                Save macro
              </Button>
            </form>
          )}
        </div>
      )}
    </section>
  )
}
