import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { decideWebViewRecovery, type WebViewRecoveryDecision } from './webview-recovery'

export { decideWebViewRecovery, type WebViewRecoveryDecision }

export function useWebViewRecovery(
  identity: string,
  options?: {
    onAutoReload?: () => void
    onGiveUp?: () => void
  },
) {
  const [generation, setGeneration] = useState(0)
  const [failed, setFailed] = useState(false)
  const recoveredIdentity = useRef<string | null>(null)
  const lastIdentity = useRef(identity)
  const callbacks = useRef(options)
  callbacks.current = options

  useEffect(() => {
    if (lastIdentity.current === identity) return
    lastIdentity.current = identity
    recoveredIdentity.current = null
    setFailed(false)
  }, [identity])

  const reset = useCallback(() => {
    recoveredIdentity.current = null
    setFailed(false)
  }, [])

  const retry = useCallback(() => {
    recoveredIdentity.current = null
    setFailed(false)
    setGeneration((value) => value + 1)
  }, [])

  const handleProcessGone = useCallback(() => {
    const decision = decideWebViewRecovery(
      lastIdentity.current,
      recoveredIdentity.current,
      AppState.currentState ?? 'active',
    )
    recoveredIdentity.current = decision.recoveredIdentity
    if (decision.action === 'reload') {
      setFailed(false)
      setGeneration((value) => value + 1)
      callbacks.current?.onAutoReload?.()
    } else {
      setFailed(true)
      callbacks.current?.onGiveUp?.()
    }
  }, [])

  return {
    generation,
    failed,
    retry,
    reset,
    handleProcessGone,
    webViewProps: {
      onContentProcessDidTerminate: handleProcessGone,
      onRenderProcessGone: handleProcessGone,
    },
  }
}
