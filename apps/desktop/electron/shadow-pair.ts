import type { DesktopDictationBridge } from '@dovo/protocol'
import type { recordDictation } from '@dovo/studio-core/dictation-session'

export type Investigation = Readonly<{
  intent: 'root-cause'
  access: 'read-only'
  narration: string
  observations: readonly string[]
}>
export type ShadowState =
  | { phase: 'idle' | 'starting' | 'recording' | 'finishing' }
  | { phase: 'review'; investigation: Investigation }
  | { phase: 'error'; message: string }

type LocalCapture = {
  speech: Pick<DesktopDictationBridge, 'start' | 'feed' | 'finish' | 'cancel'>
  record: typeof recordDictation
  readAlert: (signal: AbortSignal) => Promise<string | undefined>
  safeToRecord: () => boolean
  publish: (state: ShadowState) => void
}

export const sensitiveText =
  /password|passphrase|passcode|secret|api[ _-]?key|bearer\s|token|authorization|cookie|one.time.code|[●•]{3}/i
export const sensitiveFields =
  'input[type=password], [autocomplete*=password i], [autocomplete="one-time-code" i], [data-sensitive]'
const evidence = (text: string) => (sensitiveText.test(text) ? '' : text.trim().slice(0, 4000))

function session() {
  return {
    id: crypto.randomUUID(),
    controller: new AbortController(),
    screen: new AbortController(),
    observations: new Set<string>(),
    pending: Promise.resolve(),
    recorder: undefined as Awaited<ReturnType<typeof recordDictation>> | undefined,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    nextFrame: undefined as ReturnType<typeof setTimeout> | undefined,
    finishing: false,
  }
}

export function shadowPair(local: LocalCapture) {
  let active: ReturnType<typeof session> | undefined
  function cancel(message?: string) {
    const current = active
    if (!current) return
    active = undefined
    clearTimeout(current.timer)
    clearTimeout(current.nextFrame)
    current.controller.abort()
    current.screen.abort()
    void local.speech.cancel(current.id).catch(() => {})
    local.publish(message ? { phase: 'error', message } : { phase: 'idle' })
  }
  function safe(current: ReturnType<typeof session>) {
    if (active !== current) return false
    if (local.safeToRecord()) return true
    cancel('Recording discarded. Keep Studio focused and close sensitive fields.')
    return false
  }
  async function observe(current: ReturnType<typeof session>) {
    if (!safe(current) || current.finishing) return
    try {
      const text = await local.readAlert(current.screen.signal)
      if (!safe(current) || current.finishing) return
      const snippet = text && evidence(text)
      if (snippet) current.observations.add(snippet)
      current.nextFrame = setTimeout(() => void observe(current), 3000)
    } catch {
      if (active === current && !current.finishing)
        cancel('Local screen recognition is unavailable.')
    }
  }
  async function stop() {
    const current = active
    if (!current || current.finishing || !safe(current)) return
    if (!current.recorder) return cancel()
    current.finishing = true
    current.screen.abort()
    clearTimeout(current.timer)
    clearTimeout(current.nextFrame)
    local.publish({ phase: 'finishing' })
    try {
      await current.recorder.stop()
      await current.pending
      if (active !== current) return
      const transcript = await local.speech.finish(current.id)
      if (active !== current) return
      active = undefined
      current.controller.abort()
      local.publish({
        phase: 'review',
        investigation: Object.freeze({
          intent: 'root-cause',
          access: 'read-only',
          narration: evidence(transcript),
          observations: Object.freeze([...current.observations]),
        }),
      })
    } catch {
      if (active === current) cancel('Could not finish local transcription.')
    }
  }
  async function start() {
    if (active) return
    const current = session()
    active = current
    local.publish({ phase: 'starting' })
    if (!safe(current)) return
    const fail = () => {
      if (active === current)
        cancel('Check microphone access and install Whisper Large v3 Turbo in Speech settings.')
    }
    try {
      await local.speech.start(current.id, 'auto', 'nemotron', 'whisper-v3-turbo')
      if (!safe(current)) return
      current.recorder = await local.record(
        current.controller.signal,
        () => {
          if (active === current) void stop()
        },
        fail,
        (pcm) => {
          if (!safe(current)) return
          current.pending = current.pending
            .then(async () => {
              if (active === current) await local.speech.feed(current.id, pcm)
            })
            .catch(fail)
        },
      )
      if (!safe(current)) return
      local.publish({ phase: 'recording' })
      current.timer = setTimeout(() => void stop(), 60_000)
      void observe(current)
    } catch {
      fail()
    }
  }
  return { start, stop, cancel }
}
