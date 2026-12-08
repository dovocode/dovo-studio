import { useMemo } from 'react'
import { Schema } from 'effect'
import { type AttentionRuntimeSource } from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { taskSources } from '../list/task-collection'
import { UnifiedActivityInbox } from './activity-inbox'

export default function ActivityInboxView() {
  const store = useWorkspace()
  const rawSources = useMemo(
    () => taskSources(store),
    [
      store.workspace,
      store.snapshot,
      store.activeRuntimeId,
      store.connected,
      store.runtimes,
      store.connection,
    ],
  )

  const attentionSources = useMemo<AttentionRuntimeSource[]>(
    () =>
      rawSources.map((source) => ({
        runtimeId: source.runtimeId ?? 'local',
        runtimeName: source.name,
        runtimeIdentity: source.snapshot?.runtimeId,
        offline: !source.online,
        tasks: source.workspace?.tasks ?? [],
        automations: source.snapshot?.workspace.automations ?? [],
        runs: source.snapshot?.runs ?? [],
        botItems: source.snapshot?.botItems ?? [],
        pendingApprovals: (source.snapshot?.approvals ?? []).map((a) => ({
          id: a.id,
          taskId: a.taskId,
          title: a.title,
          subtitle: a.detail,
          createdAt: new Date().toISOString(),
        })),
        pendingQuestions: (source.snapshot?.questions ?? []).map((q) => ({
          id: q.id,
          taskId: q.taskId,
          title: q.prompt.title || 'Question waiting for you',
          createdAt: q.createdAt ?? new Date().toISOString(),
        })),
      })),
    [rawSources],
  )

  return (
    <UnifiedActivityInbox
      sources={attentionSources}
      onSettleTask={async (runtimeId, taskId) => {
        if (runtimeId !== store.activeRuntimeId) await store.switchRuntime(runtimeId)
        await store.request(
          '/api/tasks/list-action',
          { action: 'settle', taskIds: [taskId] },
          Schema.Unknown,
        )
      }}
    />
  )
}
