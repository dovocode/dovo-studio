import { router } from 'expo-router'
import { automationHref } from '../shell/source-route'
import { useMemo } from 'react'
import { View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  taskInputOwner,
  runtimeComputerName,
  type AttentionRuntimeSource,
  approvalRequestText,
} from '@dovo/protocol'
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
          subtitle: approvalRequestText(a),
          createdAt: a.createdAt,
        })),
        accessRequests: owner.snapshot?.botAccessRequests,
        pendingQuestions: (owner.snapshot?.questions ?? [])
          .filter((q) => q.routing !== 'parent')
          .map((q) => ({
            id: q.id,
            taskId: q.taskId,
            title: q.prompt.title || uiText('Needs you'),
            subtitle: q.prompt.questions[0]?.question,
            createdAt: q.createdAt,
          })),
      })),
    [overviews, uiText],
  )

  return (
    <Sheet title={uiText('Activity Inbox')} scrollable={false} onClose={onClose}>
      <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: 8 }}>
        <MobileActivityInbox
          sources={sources}
          onOpenEntry={(entry) => {
            onClose()
            if (entry.automationId)
              router.navigate(automationHref(entry.runtimeId, entry.automationId, entry.runId))
            else if (entry.taskId) {
              const source = sources.find((s) => s.runtimeId === entry.runtimeId)
              navigate('tasks', taskInputOwner(source?.tasks ?? [], entry.taskId), entry.runtimeId)
            }
          }}
        />
      </View>
    </Sheet>
  )
}
