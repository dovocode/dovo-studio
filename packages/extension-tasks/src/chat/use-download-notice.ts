import { useCallback } from 'react'
import { useToast } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

/** Large files need time before the first byte arrives, so answer the click at once. */
export function useDownloadNotice() {
  const toast = useToast()
  const uiText = useInterfaceText()
  return useCallback(
    (name: string) =>
      toast.notify({
        title: uiText('Preparing download…'),
        description: name,
        durationMs: 4000,
      }),
    [toast, uiText],
  )
}
