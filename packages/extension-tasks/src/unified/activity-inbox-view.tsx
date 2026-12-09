import { useCallback, useMemo, useState } from 'react'
import { Schema } from 'effect'
import { responses, type AttentionRuntimeSource } from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { taskSources } from '../list/task-collection'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { UnifiedActivityInbox } from './activity-inbox'

export default function ActivityInboxView() {
  const store = useWorkspace()
  const actionStore = useTaskActionStore()
  const [refreshing, setRefreshing] = useState(false)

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

  const sourceByRuntimeId = useMemo(
    () => new Map(rawSources.map((source) => [source.runtimeId ?? 'local', source])),
    [rawSources],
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
          revision: a.createdAt,
          createdAt: a.createdAt,
        })),
        pendingQuestions: (source.snapshot?.questions ?? []).map((q) => {
          const firstQuestion = q.prompt.questions[0]?.question
          const title = q.prompt.title || firstQuestion || 'Question waiting for you'
          const subtitle =
            firstQuestion && firstQuestion !== title
              ? firstQuestion
              : q.prompt.questions.length > 1
                ? `${q.prompt.questions.length} questions waiting for your reply`
                : undefined
          return {
            id: q.id,
            taskId: q.taskId,
            title,
            ...(subtitle ? { subtitle } : {}),
            revision: q.createdAt,
            createdAt: q.createdAt,
          }
        }),
      })),
    [rawSources],
  )

  const runningCount = useMemo(
    () =>
      rawSources.reduce(
        (total, source) =>
          total +
          (source.workspace?.tasks ?? []).filter(
            (task) =>
              !task.archivedAt &&
              !task.settledAt &&
              !task.replica &&
              !task.delegation &&
              !task.botJob &&
              (Boolean(task.activeRunId) || task.status === 'running'),
          ).length,
        0,
      ),
    [rawSources],
  )

  const onlineComputersCount = useMemo(
    () => rawSources.filter((source) => source.online).length,
    [rawSources],
  )

  const handleRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await store.refreshRuntimes()
    } finally {
      setRefreshing(false)
    }
  }, [store])

  const handleSettleTask = useCallback(
    async (runtimeId: string, taskId: string) => {
      const source = sourceByRuntimeId.get(runtimeId)
      if (!source) return
      const client = taskActionClient(actionStore, source)
      await client.request(
        '/api/tasks/list-action',
        { action: 'settle', taskIds: [taskId] },
        Schema.Unknown,
      )
      try {
        await client.refresh()
      } catch {
        // Mutation already succeeded; connection banner surfaces refresh errors.
      }
    },
    [actionStore, sourceByRuntimeId],
  )

  const handleSnoozeTask = useCallback(
    async (runtimeId: string, taskId: string, durationMs: number) => {
      const source = sourceByRuntimeId.get(runtimeId)
      const task = source?.workspace?.tasks.find((item) => item.id === taskId)
      if (!source || !task) return
      const snoozedUntil = new Date(Date.now() + durationMs).toISOString()
      await taskActionClient(actionStore, source).patch(task, { snoozedUntil })
    },
    [actionStore, sourceByRuntimeId],
  )

  const handleDecideApproval = useCallback(
    async (runtimeId: string, approvalId: string, decision: 'approve' | 'deny') => {
      const source = sourceByRuntimeId.get(runtimeId)
      if (!source) return
      const client = taskActionClient(actionStore, source)
      await client.request(
        '/api/approvals',
        { id: approvalId, allow: decision !== 'deny', decision },
        responses.ok,
      )
      try {
        await client.refresh()
      } catch {
        // Decision already applied; connection banner surfaces refresh errors.
      }
    },
    [actionStore, sourceByRuntimeId],
  )

  return (
    <UnifiedActivityInbox
      sources={attentionSources}
      runningCount={runningCount}
      onlineComputersCount={onlineComputersCount}
      refreshing={refreshing}
      onRefresh={handleRefresh}
      onDecideApproval={handleDecideApproval}
      onSettleTask={handleSettleTask}
      onSnoozeTask={handleSnoozeTask}
    />
  )
}
