import { useEffect, useState } from 'react'
import { subscribeClock } from '@dovo/studio-core/clock'

/** The current time, refreshed at one shared interval. */
export function useNow(interval: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => subscribeClock(interval, () => setNow(Date.now())), [interval])
  return now
}
