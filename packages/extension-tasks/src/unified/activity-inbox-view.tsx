import { useCallback, useMemo, useState } from 'react'
import { ListChecks } from 'lucide-react'
import { randomUUID, responses, type RuntimeOverview } from '@dovo/protocol'
import {
  questionAnswerPayload,
  useStudioHost,
  useWorkspace,
  type StudioViewProps,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Badge, Button } from '@dovo/studio-ui'
import { taskSources } from '../list/task-collection'
import { settleInboxThread, taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { UnifiedActivityInbox } from './activity-inbox'
import { ComputerRules } from './computer-rules'
import { isInboxFilter, type InboxItem, type InboxRuntimeInput } from './inbox-model'

export default function ActivityInboxView({ entityId, navigationKey }: StudioViewProps) {
  const uiText = useInterfaceText()
  const store = useWorkspace()
  const host = useStudioHost()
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

  const runtimeInputs = useMemo<InboxRuntimeInput[]>(
    () =>
      rawSources.map((source) => {
        const runtimeId = source.runtimeId ?? 'local'
        const rawQuestions = (source.snapshot?.questions ?? []).filter(
          (q) => q.routing !== 'parent',
        )
        return {
          source: {
            runtimeId,
            runtimeName: source.name,
            runtimeIdentity: source.snapshot?.runtimeId,
            offline: !source.online,
            tasks: source.workspace?.tasks ?? [],
            automations: source.snapshot?.workspace.automations ?? [],
            runs: source.snapshot?.runs ?? [],
            botItems: source.snapshot?.botItems ?? [],
            accessRequests: source.snapshot?.botAccessRequests,
            pendingApprovals: (source.snapshot?.approvals ?? []).map((a) => ({
              id: a.id,
              taskId: a.taskId,
              title: a.title,
              subtitle: a.detail,
              revision: a.createdAt,
              createdAt: a.createdAt,
            })),
            pendingQuestions: rawQuestions.map((q) => {
              const firstQuestion = q.prompt.questions[0]?.question
              const title = q.prompt.title || firstQuestion || uiText('Question waiting for you')
              // The row title and the answer buttons already show the rest of the request.
              const explained =
                q.prompt.questions.length === 1
                  ? (q.prompt.questions[0]?.options.filter((option) => option.description) ?? [])
                  : []
              const subtitle =
                firstQuestion && firstQuestion !== title
                  ? firstQuestion
                  : q.prompt.questions.length > 1
                    ? `${q.prompt.questions.length} questions waiting for your reply`
                    : ''
              const lines = [
                subtitle,
                ...explained.map((option) => `${option.label}: ${option.description}`),
              ].filter(Boolean)
              return {
                id: q.id,
                taskId: q.taskId,
                title,
                ...(lines.length ? { subtitle: lines.join('\n') } : {}),
                revision: q.createdAt,
                createdAt: q.createdAt,
              }
            }),
          },
          repositories: (source.workspace?.repositories ?? []).map((repo) => ({
            id: repo.id,
            name: repo.name,
          })),
          rawQuestions: rawQuestions.map((q) => ({
            id: q.id,
            taskId: q.taskId,
            routing: q.routing,
            createdAt: q.createdAt,
            prompt: q.prompt,
          })),
          overview: {
            profile: { id: runtimeId, name: source.name },
            connected: source.online,
            snapshot: source.snapshot,
          } as RuntimeOverview,
        }
      }),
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
      const task = source?.workspace?.tasks.find((t) => t.id === taskId)
      if (!source || !task) throw new Error('Thread is no longer available.')
      await settleInboxThread(actionStore, source, task)
    },
    [actionStore, sourceByRuntimeId],
  )

  const handleSnoozeTask = useCallback(
    async (runtimeId: string, taskId: string, durationMs: number) => {
      const source = sourceByRuntimeId.get(runtimeId)
      const task = source?.workspace?.tasks.find((item) => item.id === taskId)
      if (!source || !task) throw new Error('Thread is no longer available.')
      const snoozedUntil = new Date(Date.now() + durationMs).toISOString()
      await taskActionClient(actionStore, source).patch(task, { snoozedUntil })
    },
    [actionStore, sourceByRuntimeId],
  )

  const handleUnsnoozeTask = useCallback(
    async (runtimeId: string, taskId: string) => {
      const source = sourceByRuntimeId.get(runtimeId)
      const task = source?.workspace?.tasks.find((item) => item.id === taskId)
      if (!source || !task) throw new Error('Thread is no longer available.')
      await taskActionClient(actionStore, source).patch(task, { snoozedUntil: null })
    },
    [actionStore, sourceByRuntimeId],
  )

  const handleDecideApproval = useCallback(
    async (runtimeId: string, approvalId: string, decision: 'approve' | 'deny') => {
      const source = sourceByRuntimeId.get(runtimeId)
      if (!source) throw new Error('Computer is no longer available.')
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

  const handleAnswerQuestion = useCallback(
    async (runtimeId: string, item: InboxItem, value: string) => {
      const source = sourceByRuntimeId.get(runtimeId)
      const payload = questionAnswerPayload(item, value)
      if (!source || !payload) throw new Error('This question is no longer available.')
      const client = taskActionClient(actionStore, source)
      await client.request('/api/tasks/answer', payload, responses.ok)
      try {
        await client.refresh()
      } catch {
        // Reply already applied; connection banner surfaces refresh errors.
      }
    },
    [actionStore, sourceByRuntimeId],
  )

  const handleSendMessage = useCallback(
    async (runtimeId: string, taskId: string, text: string) => {
      const source = sourceByRuntimeId.get(runtimeId)
      const trimmed = text.trim()
      if (!source || !trimmed) throw new Error('Message cannot be sent.')
      const client = taskActionClient(actionStore, source)
      await client.request(
        '/api/tasks/message',
        { id: taskId, messageId: randomUUID(), text: trimmed, attachmentIds: [] },
        responses.ok,
      )
      try {
        await client.refresh()
      } catch {
        // Message already delivered; connection banner surfaces refresh errors.
      }
    },
    [actionStore, sourceByRuntimeId],
  )

  const handleOpenExternal = useCallback(
    (url: string) => {
      if (host.openLink) {
        host.openLink(url)
      } else {
        window.open(url, '_blank', 'noopener,noreferrer')
      }
    },
    [host],
  )

  // The deck lists every online computer, so its count covers the same computers.
  const pendingDecisions = rawSources.reduce(
    (sum, source) => sum + (source.online ? (source.snapshot?.pendingDecisionCount ?? 0) : 0),
    0,
  )
  const activeSource = sourceByRuntimeId.get(store.activeRuntimeId ?? 'local')
  return (
    <UnifiedActivityInbox
      requestedFilter={isInboxFilter(entityId) ? entityId : undefined}
      navigationKey={navigationKey}
      rules={
        activeSource?.online && (
          <ComputerRules key={activeSource.runtimeId ?? 'local'} source={activeSource} />
        )
      }
      actions={
        <Button
          size="sm"
          variant="ghost"
          onClick={() => host.navigate({ viewId: 'decision-deck' })}
        >
          <ListChecks aria-hidden="true" className="size-3.5" />
          {uiText('Decide one by one')}
          {pendingDecisions > 0 && (
            <Badge
              variant="secondary"
              className="tabular-nums"
              aria-label={uiText('{count} waiting', { count: pendingDecisions })}
            >
              {pendingDecisions}
            </Badge>
          )}
        </Button>
      }
      runtimes={runtimeInputs}
      onlineComputersCount={onlineComputersCount}
      refreshing={refreshing}
      onRefresh={handleRefresh}
      onDecideApproval={handleDecideApproval}
      onAnswerQuestion={handleAnswerQuestion}
      onSendMessage={handleSendMessage}
      onSettleTask={handleSettleTask}
      onSnoozeTask={handleSnoozeTask}
      onUnsnoozeTask={handleUnsnoozeTask}
      onOpenExternal={handleOpenExternal}
    />
  )
}
