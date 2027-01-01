import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import { ArrowLeft, Bell, BellOff, Pause, Play, Plus, Repeat, RotateCcw, Timer } from 'lucide-react'
import { Badge, Button, Input, Kbd } from '@dovo/studio-ui'
import { LAUNCHER_FOOTER_BAR, LAUNCHER_HEADER_BAR } from './launcher-thread-style'
import { nextPomodoroStage, playFocusTimerChime, type PomodoroPhase } from './launcher-refinements'

type TimerState = {
  label: string
  endsAt: number | null
  remainingMs: number
  notifiedEndsAt?: number | null
  pomodoro?: boolean
  phase?: PomodoroPhase
  completedRounds?: number
  chime?: boolean
}

const STORAGE_KEY = 'dovo:launcher:focus-timer'
const FOCUS_TIMER_EVENT = 'dovo:focus-timer-change'

export function readFocusTimer(): TimerState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { label: 'Focus', endsAt: null, remainingMs: 25 * 60_000 }
    const parsed = JSON.parse(raw) as Partial<TimerState>
    return {
      label: typeof parsed.label === 'string' && parsed.label ? parsed.label : 'Focus',
      endsAt: typeof parsed.endsAt === 'number' ? parsed.endsAt : null,
      remainingMs: typeof parsed.remainingMs === 'number' ? Math.max(0, parsed.remainingMs) : 0,
      notifiedEndsAt: typeof parsed.notifiedEndsAt === 'number' ? parsed.notifiedEndsAt : null,
      pomodoro: parsed.pomodoro === true,
      phase:
        parsed.phase === 'short-break' || parsed.phase === 'long-break' ? parsed.phase : 'focus',
      completedRounds:
        typeof parsed.completedRounds === 'number' && parsed.completedRounds >= 0
          ? Math.floor(parsed.completedRounds)
          : 0,
      chime: parsed.chime !== false,
    }
  } catch {
    return { label: 'Focus', endsAt: null, remainingMs: 25 * 60_000 }
  }
}

function saveFocusTimer(state: TimerState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(FOCUS_TIMER_EVENT, { detail: state }))
    }
  } catch {
    // ignore storage errors
  }
}

function triggerFocusTimerNotification(label: string) {
  if (typeof window === 'undefined') return
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Focus timer complete', {
        body: `${label} has finished.`,
        silent: false,
      })
    }
  } catch {
    // ignore notification errors when unsupported
  }
}

export function useBackgroundFocusTimer() {
  const [timer, setTimer] = useState<TimerState>(readFocusTimer)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const sync = () => {
      setTimer(readFocusTimer())
      setNow(Date.now())
    }
    window.addEventListener(FOCUS_TIMER_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(FOCUS_TIMER_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  useEffect(() => {
    if (!timer.endsAt) return
    const delay = timer.endsAt - Date.now()
    if (delay <= 0) {
      if (timer.notifiedEndsAt !== timer.endsAt) {
        const next = { ...timer, notifiedEndsAt: timer.endsAt }
        saveFocusTimer(next)
        setTimer(next)
        triggerFocusTimerNotification(timer.label)
      }
      return
    }
    const completeId = window.setTimeout(() => {
      const latest = readFocusTimer()
      if (latest.endsAt === timer.endsAt && latest.notifiedEndsAt !== latest.endsAt) {
        const next = { ...latest, notifiedEndsAt: latest.endsAt }
        saveFocusTimer(next)
        setTimer(next)
        setNow(Date.now())
        triggerFocusTimerNotification(latest.label)
      }
    }, delay)
    const tickId = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      window.clearTimeout(completeId)
      window.clearInterval(tickId)
    }
  }, [timer])

  const remainingMs = timer.endsAt ? Math.max(0, timer.endsAt - now) : 0
  const running = Boolean(timer.endsAt && remainingMs > 0)
  const finished = Boolean(timer.endsAt && remainingMs === 0)
  const clearFinished = () => {
    const next: TimerState = { label: 'Focus', endsAt: null, remainingMs: 25 * 60_000 }
    saveFocusTimer(next)
    setTimer(next)
  }
  return { timer, remainingMs, running, finished, clearFinished }
}

export function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`
}

export function activeTimerRemaining(now = Date.now()): number | undefined {
  const timer = readFocusTimer()
  if (!timer.endsAt) return undefined
  const remaining = timer.endsAt - now
  return remaining > 0 ? remaining : 0
}

export function LauncherTimer({ back }: { back: () => void }) {
  const uiText = useInterfaceText()

  const [state, setState] = useState<TimerState>(readFocusTimer)
  const [customMinutes, setCustomMinutes] = useState('25')
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    saveFocusTimer(state)
  }, [state])

  useEffect(() => {
    if (!state.endsAt) return
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [state.endsAt])

  const remaining = state.endsAt ? Math.max(0, state.endsAt - now) : state.remainingMs
  const running = !!state.endsAt && remaining > 0
  const finished = !!state.endsAt && remaining === 0

  useEffect(() => {
    if (!finished || !state.endsAt || state.notifiedEndsAt === state.endsAt) return
    if (state.chime !== false) playFocusTimerChime()
    if (state.pomodoro) {
      const stage = nextPomodoroStage(state.phase ?? 'focus', state.completedRounds ?? 0)
      const ms = stage.minutes * 60_000
      const nowMs = Date.now()
      setNow(nowMs)
      setState((prev) => ({
        ...prev,
        label: stage.label,
        phase: stage.phase,
        completedRounds: stage.completedFocusRounds,
        endsAt: nowMs + ms,
        remainingMs: ms,
        notifiedEndsAt: null,
      }))
      return
    }
    setState((prev) => ({ ...prev, notifiedEndsAt: prev.endsAt }))
  }, [
    finished,
    state.endsAt,
    state.notifiedEndsAt,
    state.chime,
    state.pomodoro,
    state.phase,
    state.completedRounds,
  ])

  const extendFiveMinutes = () => {
    const extraMs = 5 * 60_000
    const nowMs = Date.now()
    setNow(nowMs)
    setState((prev) => {
      const baseRemaining = prev.endsAt ? Math.max(0, prev.endsAt - nowMs) : prev.remainingMs
      const nextRemaining = baseRemaining + extraMs
      return {
        ...prev,
        endsAt: nowMs + nextRemaining,
        remainingMs: nextRemaining,
        notifiedEndsAt: null,
      }
    })
  }

  const startPreset = (minutes: number, label = 'Focus') => {
    const ms = Math.max(1, Math.min(240, minutes)) * 60_000
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      void Notification.requestPermission().catch(() => {})
    }
    setNow(Date.now())
    setState((prev) => ({
      ...prev,
      label,
      endsAt: Date.now() + ms,
      remainingMs: ms,
      notifiedEndsAt: null,
    }))
  }

  return (
    <section
      className="flex h-full flex-col"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          back()
        }
      }}
    >
      <header className={LAUNCHER_HEADER_BAR}>
        <Button size="icon-sm" variant="ghost" aria-label={uiText('Back')} onClick={back}>
          <ArrowLeft size={15} />
        </Button>
        <Timer size={15} className="text-ink-accent" />
        <h2 className="flex-1 text-xs font-semibold tracking-tight text-ink-primary">
          Focus Timer
        </h2>
        <Button
          type="button"
          size="sm"
          variant={state.pomodoro ? 'secondary' : 'outline'}
          aria-pressed={Boolean(state.pomodoro)}
          className="h-7 gap-1 px-2 text-micro"
          onClick={() =>
            setState((prev) => ({
              ...prev,
              pomodoro: !prev.pomodoro,
              phase: prev.phase ?? 'focus',
              completedRounds: prev.completedRounds ?? 0,
            }))
          }
        >
          <Repeat size={12} />
          {state.pomodoro ? `Pomodoro · R${(state.completedRounds ?? 0) + 1}` : 'Pomodoro'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={state.chime !== false ? 'ghost' : 'outline'}
          aria-pressed={state.chime !== false}
          title={state.chime !== false ? 'Completion chime on' : 'Completion chime muted'}
          className="h-7 gap-1 px-2 text-micro"
          onClick={() =>
            setState((prev) => ({
              ...prev,
              chime: prev.chime === false,
            }))
          }
        >
          {state.chime !== false ? <Bell size={12} /> : <BellOff size={12} />}
          {state.chime !== false ? 'Chime' : 'Muted'}
        </Button>
        <Badge variant="secondary" className="px-1.5 py-0 text-micro">
          {finished ? uiText('Done') : running ? uiText('Running') : uiText('Paused')}
        </Badge>
      </header>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 p-6">
        <div className="text-center">
          <p className="text-xs font-medium text-ink-tertiary">{state.label}</p>
          <p className="mt-1 font-mono text-5xl font-semibold tabular-nums tracking-tight text-ink-primary">
            {formatCountdown(remaining)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {running ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setState((prev) => ({
                  ...prev,
                  endsAt: null,
                  remainingMs: remaining,
                }))
              }
            >
              <Pause size={14} /> {uiText('Pause')}
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => {
                const ms = remaining > 0 ? remaining : 25 * 60_000
                setNow(Date.now())
                setState((prev) => ({ ...prev, endsAt: Date.now() + ms, remainingMs: ms }))
              }}
            >
              <Play size={14} /> {remaining > 0 && !finished ? uiText('Resume') : uiText('Start')}
            </Button>
          )}
          {(running || finished) && (
            <Button size="sm" variant="outline" onClick={extendFiveMinutes}>
              <Plus size={14} /> 5m
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setState((prev) => ({
                ...prev,
                label: 'Focus',
                endsAt: null,
                remainingMs: 25 * 60_000,
                phase: 'focus',
                completedRounds: 0,
              }))
            }
          >
            <RotateCcw size={14} /> {uiText('Reset')}
          </Button>
        </div>

        <div className="flex flex-wrap justify-center gap-1.5">
          {[5, 10, 15, 25, 45, 60].map((min) => (
            <Button
              key={min}
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              onClick={() => startPreset(min, `${min}m Focus`)}
            >
              {min}m
            </Button>
          ))}
        </div>

        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const mins = Number(customMinutes)
            if (Number.isFinite(mins) && mins > 0) startPreset(mins, `${mins}m Timer`)
          }}
        >
          <Input
            aria-label="Custom minutes"
            type="number"
            min={1}
            max={240}
            className="h-7 w-24 text-center font-mono text-xs"
            value={customMinutes}
            onChange={(e) => setCustomMinutes(e.target.value)}
          />
          <Button size="sm" variant="outline" type="submit" className="h-7 px-2.5 text-xs">
            Start custom
          </Button>
        </form>
      </div>

      <footer className={LAUNCHER_FOOTER_BAR}>
        <span>Keeps running when you hide the launcher</span>
        <span className="inline-flex items-center gap-1">
          <Kbd>Esc</Kbd> {uiText('Back')}
        </span>
      </footer>
    </section>
  )
}
