import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useMemo } from 'react'
import { ThreadSuggestions } from '../../ui/content/thread-suggestions'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { useMobileAccount } from '../../runtime/connection/account-provider'
import { useTaskConversation } from '../conversation/state/provider'
import { sharedContentSchema, sharingStatusSchema } from '@dovo/studio-core'
import type { SharingWriterConfig } from '@dovo/protocol'
import { Sheet } from '../../ui/layout/sheet'
import { SharingPanel } from '../../ui/content/sharing-panel'

const selectThreadSharingRuntime = (runtime: Runtime) => ({
  call: runtime.call,
  activeId: runtime.activeId,
  connected: runtime.connected,
})
const selectActiveRuntimeId = (runtime: Runtime) => runtime.activeId

export function ThreadSharing({ onClose }: { onClose: () => void }) {
  const uiText = useInterfaceText()

  const { task } = useTaskConversation()
  const { call, activeId, connected } = useSelectedRuntime(
      runtimeProvider,
      selectThreadSharingRuntime,
    ),
    account = useMobileAccount()
  const runtime = useMemo(
    () =>
      connected
        ? {
            taskId: task.id,
            preview: () => call('/api/sharing/preview', { taskId: task.id }, sharedContentSchema),
            enable: (config: SharingWriterConfig) =>
              call('/api/sharing/enable', config, sharingStatusSchema),
            status: (id: string) =>
              call('/api/sharing/status', { taskId: task.id, id }, sharingStatusSchema),
            stop: (id: string) =>
              call('/api/sharing/stop', { taskId: task.id, id }, sharingStatusSchema),
          }
        : undefined,
    [call, task.id, connected, activeId],
  )
  if (task.example || !account.directory || account.deletionPending) return null
  return (
    <Sheet title={uiText('Share thread')} onClose={onClose}>
      <SharingPanel
        key={`${account.client.sessionId()}:${activeId}:${task.id}`}
        sourceId={`${activeId}:${task.id}`}
        kind="thread"
        runtime={runtime}
      />
    </Sheet>
  )
}

export function InlineThreadSuggestions() {
  const { task, actions, visible } = useTaskConversation()
  const activeId = useSelectedRuntime(runtimeProvider, selectActiveRuntimeId)
  const account = useMobileAccount()
  if (task.example || !account.directory || account.deletionPending) return null
  return (
    <ThreadSuggestions
      client={account.client}
      sourceId={`${activeId}:${task.id}`}
      active={visible}
      onUseSuggestion={(text) =>
        actions.draft.update([actions.draft.text, text].filter(Boolean).join('\n\n'))
      }
    />
  )
}
