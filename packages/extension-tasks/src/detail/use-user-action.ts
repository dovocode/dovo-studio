import { useCallback, useRef, useState } from 'react'

export type UserActionError = {
  scopeKey?: string
  key: string
  label: string
  message: string
  retry: () => Promise<void>
}

function formatActionError(cause: unknown): string {
  if (cause instanceof Error && cause.message.trim()) return cause.message.trim()
  if (typeof cause === 'string' && cause.trim()) return cause.trim()
  return 'Request failed.'
}

/** Coordinates explicit user-triggered async actions so failures surface inline with retry
 * instead of disappearing into empty `.catch(() => {})` handlers. */
export function useUserAction(scopeKey?: string) {
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [failure, setFailure] = useState<UserActionError | null>(null)
  const inFlight = useRef<Set<string>>(new Set())

  const clear = useCallback(() => setFailure(null), [])

  const run = useCallback(
    async (key: string, label: string, action: () => Promise<unknown>): Promise<boolean> => {
      if (inFlight.current.has(key)) return false
      inFlight.current.add(key)
      setBusyKey(key)
      setFailure((prev) => (prev?.key === key ? null : prev))
      try {
        await action()
        setFailure((prev) => (prev?.key === key ? null : prev))
        return true
      } catch (cause) {
        const message = formatActionError(cause)
        setFailure({
          scopeKey,
          key,
          label,
          message,
          retry: async () => {
            await run(key, label, action)
          },
        })
        return false
      } finally {
        inFlight.current.delete(key)
        setBusyKey((current) => (current === key ? null : current))
      }
    },
    [scopeKey],
  )

  const error = failure && failure.scopeKey === scopeKey ? failure : null
  return { busyKey, error, clear, run }
}
