import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useInterfaceText } from './interface-language'
import type { FleetClient, FleetResult } from './fleet-client'
import { fleetFeatureAccess, type FleetFeature } from './fleet-capabilities'
import { useWorkspace } from './workspace/context'

/** The client for the computer that owns the surrounding workspace scope. */
export function useFleetClient(): FleetClient & { connected: boolean } {
  const { request, snapshot, connected } = useWorkspace()
  const uiText = useInterfaceText()
  return useMemo(
    () => ({ request, snapshot, connected, uiText }),
    [request, snapshot, connected, uiText],
  )
}

export type FleetRead<T> = {
  /** The last successful answer. It stays visible while the computer is offline. */
  data?: T
  /** Why this computer cannot answer, with the text to show. */
  unavailable: string
  error: string
  loading: boolean
  reload: () => void
}

/**
 * Read one fleet feature. `scope` names what is read, and a change drops the previous answer.
 * A new `revision` reads again and keeps the previous answer on screen.
 */
export function useFleetRead<T>(
  feature: FleetFeature,
  scope: string,
  read: (client: FleetClient) => Promise<FleetResult<T>>,
  { active = true, revision = '' }: { active?: boolean; revision?: string } = {},
): FleetRead<T> {
  const client = useFleetClient()
  const { snapshot, connected, uiText, request } = client
  const access = fleetFeatureAccess(snapshot, feature, uiText)
  const [answer, setAnswer] = useState<{ scope: string; data: T }>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [version, setVersion] = useState(0)
  const generation = useRef(0)
  const enabled = active && connected && access.available

  const load = useEffectEvent(async () => {
    if (!enabled) return
    const current = ++generation.current
    setLoading(true)
    setError('')
    try {
      const result = await read(client)
      if (current !== generation.current) return
      if (result.status === 'ready') setAnswer({ scope, data: result.data })
    } catch (cause) {
      if (current === generation.current)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (current === generation.current) setLoading(false)
    }
  })
  useEffect(() => {
    void load()
    return () => {
      generation.current++
      setLoading(false)
    }
  }, [enabled, scope, request, version, revision])

  const reload = useCallback(() => setVersion((current) => current + 1), [])
  return {
    data: answer?.scope === scope ? answer.data : undefined,
    unavailable: access.available ? '' : access.message,
    error,
    loading,
    reload,
  }
}
