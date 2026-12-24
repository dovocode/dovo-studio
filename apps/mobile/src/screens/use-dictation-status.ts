import { useEffect, useState } from 'react'
import { dictationStatusSchema, type DictationStatus, type RuntimeProfile } from '@dovo/protocol'
import type { Runtime } from '../runtime/connection/context'
import { useScreenActive } from '../runtime/state/app-active'

const downloadInterval = 2_000
const idleInterval = 15_000

/** Follows a model download closely; an idle computer changes rarely, so it is checked less often. */
export function useDictationStatus({
  profile,
  enabled,
  modelId,
  installing,
  readRuntime,
}: {
  profile: RuntimeProfile
  enabled: boolean
  modelId: string | undefined
  installing: boolean
  readRuntime: Runtime['readRuntime']
}) {
  const [status, setStatus] = useState<DictationStatus>()
  const [statusError, setStatusError] = useState('')
  const screenActive = useScreenActive()
  const interval = installing || status?.downloading ? downloadInterval : idleInterval
  useEffect(() => {
    if (!enabled || !screenActive) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      try {
        const result = await readRuntime(
          profile,
          '/api/dictation/status',
          modelId ? { modelId } : {},
          dictationStatusSchema,
        )
        if (!stopped) {
          setStatus(result)
          setStatusError('')
        }
      } catch (cause) {
        if (!stopped) setStatusError(String(cause))
      } finally {
        if (!stopped) timer = setTimeout(refresh, interval)
      }
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [readRuntime, profile, enabled, modelId, screenActive, interval])
  return { status, statusError, setStatus }
}
