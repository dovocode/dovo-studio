import { useCallback, useState } from 'react'
import { isCaptain, type Task } from '@dovo/protocol'
import { useToast } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { setCaptainMode, type CaptainRequestClient } from './captain-actions'

/** Toggle Captain mode with an immediate reversible Undo toast. Works mid-run. */
export function useToggleCaptainMode(
  task: Task,
  client: CaptainRequestClient,
  onError?: (message: string) => void,
) {
  const uiText = useInterfaceText()
  const toast = useToast()
  const [busy, setBusy] = useState(false)

  const toggle = useCallback(async () => {
    if (busy) return
    const nextEnabled = !isCaptain(task)
    setBusy(true)
    onError?.('')
    try {
      const updated = await setCaptainMode(client, {
        taskId: task.id,
        enabled: nextEnabled,
        expectedRevision: task.captain?.revision,
      })
      toast.notify({
        title: nextEnabled ? uiText('Thread is now a Captain') : uiText('Captain mode turned off'),
        description: nextEnabled
          ? uiText('Rules and watched threads are ready in the Crew panel.')
          : uiText('Rules and watched threads stay saved if you turn it back on.'),
        durationMs: 8000,
        action: {
          label: uiText('Undo'),
          onClick: () => {
            void setCaptainMode(client, {
              taskId: task.id,
              enabled: !nextEnabled,
              expectedRevision: updated.revision,
            }).catch((cause) => {
              onError?.(cause instanceof Error ? cause.message : String(cause))
            })
          },
        },
      })
    } catch (cause) {
      onError?.(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [busy, task, client, onError, toast, uiText])

  return { busy, toggle }
}
