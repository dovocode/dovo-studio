import { useMemo } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeComputerName, type AttentionRuntimeSource } from '@dovo/protocol'
import { sameRuntimeFields, useRuntimeSelector } from '../runtime/connection/provider'
import { useNavigation } from '../shell/navigation'
import { Sheet } from '../ui/layout/sheet'
import { MobileActivityInbox } from './activity-inbox'

export function MobileActivityInboxSheet({ onClose }: { onClose: () => void }) {
  const uiText = useInterfaceText()
  const { overviews } = useRuntimeSelector(
    (runtime) => ({ overviews: runtime.overviews }),
    sameRuntimeFields,
  )
  const { navigate } = useNavigation()

  const sources = useMemo<AttentionRuntimeSource[]>(
    () =>
      overviews.map((owner) => ({
        runtimeId: owner.profile.id,
        runtimeName: runtimeComputerName(owner),
        runtimeIdentity: owner.snapshot?.runtimeId,
        offline: !owner.connected,
        tasks: owner.snapshot?.workspace.tasks ?? [],
        automations: owner.snapshot?.workspace.automations ?? [],
        runs: owner.snapshot?.runs ?? [],
        botItems: owner.snapshot?.botItems ?? [],
        pendingApprovals: (owner.snapshot?.approvals ?? []).map((a) => ({
          id: a.id,
          taskId: a.taskId,
          title: a.title,
          subtitle: a.detail,
          createdAt: new Date().toISOString(),
        })),
        pendingQuestions: (owner.snapshot?.questions ?? []).map((q) => ({
          id: q.id,
          taskId: q.taskId,
          title: q.prompt.title || uiText('Needs you'),
          createdAt: q.createdAt ?? new Date().toISOString(),
        })),
      })),
    [overviews, uiText],
  )

  return (
    <Sheet title={uiText('Activity Inbox')} onClose={onClose}>
      <MobileActivityInbox
        sources={sources}
        onOpenEntry={(entry) => {
          onClose()
          if (entry.taskId) {
            navigate('tasks', entry.taskId, entry.runtimeId)
          }
        }}
      />
    </Sheet>
  )
}
