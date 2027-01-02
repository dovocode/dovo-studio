import { useCallback, useState } from 'react'
import { captainAttachedRefs, isCaptain, type Task } from '@dovo/protocol'
import { useToast } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { claimDirectorThreads, setCaptainMode, type CaptainRequestClient } from './captain-actions'

/** Toggle Director mode with an immediate reversible Undo toast. Works mid-run. */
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
    // Turning Director mode off gives managed threads back, so Undo has to take them again.
    const managed = nextEnabled
      ? []
      : captainAttachedRefs(task).filter((ref) => ref.mode === 'managed')
    setBusy(true)
    onError?.('')
    try {
      const updated = await setCaptainMode(client, {
        taskId: task.id,
        enabled: nextEnabled,
        expectedRevision: task.captain?.revision,
      })
      toast.notify({
        title: nextEnabled
          ? uiText('Thread is now a Director')
          : uiText('Director mode turned off'),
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
            })
              .then(async () => {
                if (!managed.length) return
                const { results } = await claimDirectorThreads(client, {
                  taskId: task.id,
                  targets: managed.map(({ runtimeId, threadId }) => ({ runtimeId, threadId })),
                })
                const failed = results.find((result) => !result.ok)
                if (failed && !failed.ok) throw new Error(failed.reason)
              })
              .catch((cause) => {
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
