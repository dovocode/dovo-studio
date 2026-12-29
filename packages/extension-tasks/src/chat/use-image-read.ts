import {
  classifyImageReadError,
  imageReadRetryKey,
  planImageRead,
  type ImageErrorKind,
} from '@dovo/protocol'
import { useEffect, useEffectEvent, useRef, useState } from 'react'

type ImageRead = { key: string; uri?: string; error?: string; errorKind?: ImageErrorKind }

export function useImageRead({
  identity,
  connected,
  enabled = true,
  load,
}: {
  identity: string
  connected: boolean
  enabled?: boolean
  load: () => Promise<string>
}) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<ImageRead>()
  const key = imageReadRetryKey(identity, revision)
  const current = result?.key === key ? result : undefined
  const previous = useRef(connected)
  const retried = useRef(new Set<string>())
  const read = useEffectEvent(load)
  const errorKind = current?.errorKind
  const hasLoadedUri = !!current?.uri
  useEffect(() => {
    const reconnected = connected && !previous.current
    previous.current = connected
    if (!enabled) return
    const plan = planImageRead({
      connected,
      identity,
      revision,
      reconnected,
      hasLoadedUri,
      lastAttempt: errorKind ? { retryKey: key, errorKind } : undefined,
      autoRetriedKeys: retried.current,
    })
    if (!plan.shouldFetch) return
    if (plan.isAutoReconnectRetry) {
      retried.current.clear()
      retried.current.add(key)
    }
    let active = true
    void read().then(
      (uri) => {
        if (active) setResult({ key, uri })
      },
      (cause: unknown) => {
        if (!active) return
        const error = cause instanceof Error ? cause.message : String(cause)
        setResult({ key, error, errorKind: classifyImageReadError(error) })
      },
    )
    return () => {
      active = false
    }
  }, [key, enabled, connected, identity, revision, hasLoadedUri, errorKind])
  return {
    uri: current?.uri,
    error: current?.error,
    retry: () => setRevision((value) => value + 1),
    displayFailed: (error: string) => setResult({ key, error, errorKind: 'permanent' }),
  }
}
