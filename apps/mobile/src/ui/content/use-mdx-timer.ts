import { useState } from 'react'
import { useForegroundInterval } from '../../runtime/state/app-active'

type Timer = { startedAt: number | null; elapsedBefore: number }

/** Counts whole seconds from timestamps, so time spent suspended or covered is never lost. */
export function useMdxTimer(autoStart: boolean, limitSeconds = Infinity) {
  const [now, setNow] = useState(() => Date.now())
  const [timer, setTimer] = useState<Timer>({ startedAt: autoStart ? now : null, elapsedBefore: 0 })
  const elapsedAt = (time: number) =>
    timer.elapsedBefore + (timer.startedAt === null ? 0 : Math.max(0, time - timer.startedAt))
  const seconds = Math.min(limitSeconds, Math.floor(elapsedAt(now) / 1000))
  const running = timer.startedAt !== null
  useForegroundInterval(() => setNow(Date.now()), running && seconds < limitSeconds ? 1000 : null)
  return {
    seconds,
    running,
    toggle: () => {
      const time = Date.now()
      setNow(time)
      setTimer({ startedAt: running ? null : time, elapsedBefore: elapsedAt(time) })
    },
    reset: () => setTimer({ startedAt: null, elapsedBefore: 0 }),
  }
}
