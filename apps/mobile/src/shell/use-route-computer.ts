import { nativeEffect } from '../runtime/state/native-effect'
import { runClientEffect } from '@dovo/client-runtime'
import { Effect } from 'effect'
import { useApplicationState } from '../runtime/state/application-state'
import { useEffect } from 'react'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/context'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { useNavigation } from './navigation'

/** A host-qualified link selects its owner only while that route is in the foreground. */
export function useRouteComputer(runtimeId: string) {
  const { ready, activeId, saved, selectRuntimeEffect } = useSelectedRuntime(
    runtimeProvider,
    (runtime: Runtime) => ({
      ready: runtime.ready,
      activeId: runtime.activeId,
      saved: runtime.profiles.some((profile) => profile.id === runtimeId),
      selectRuntimeEffect: runtime.selectRuntimeEffect,
    }),
  )
  const { focused } = useNavigation()
  const [error, setError] = useApplicationState('')
  const [retry, setRetry] = useApplicationState(0)
  useEffect(() => {
    if (!ready || !focused || !saved || activeId === runtimeId) return
    let current = true
    setError('')
    void runClientEffect(
      selectRuntimeEffect(runtimeId).pipe(
        Effect.catch((cause) =>
          nativeEffect(() => {
            if (current) setError(cause instanceof Error ? cause.message : String(cause))
          }),
        ),
      ),
    )
    return () => {
      current = false
    }
  }, [ready, focused, saved, activeId, runtimeId, selectRuntimeEffect, retry])
  return {
    error,
    retry: () => setRetry((value) => value + 1),
  }
}
