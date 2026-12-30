import { useState } from 'react'
import type { FleetResult } from '@dovo/studio-core/fleet-client'

/** One busy and error state for the commands of a panel. `run` answers whether it succeeded. */
export function useFleetAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async <T>(request: () => Promise<FleetResult<T>>, onReady?: (data: T) => unknown) => {
    setBusy(true)
    setError('')
    try {
      const result = await request()
      if (result.status === 'unavailable') {
        setError(result.message)
        return false
      }
      await onReady?.(result.data)
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}
