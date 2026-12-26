import { Shield } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  runtimeComputerName,
  resolveThreadRuntime,
  approvalActions,
  classifyApprovalActionKind,
  formatApprovalCountdown,
  taskInputVisible,
  taskRemoteHumanInputs,
  taskFailureVersion,
  type EditableApprovalField,
} from '@dovo/protocol'
import { EditableApprovalArgsForm } from '../competitive-workspace-ui'
import { randomUUID } from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { useScopedError } from '@dovo/studio-core/scoped-error'
import { useEffect, useRef, useState } from 'react'
import { approvalShortcutKeys, useApprovalShortcuts } from '@dovo/studio-ui/human-input-shortcuts'
import { responses, useStudioHost, type Task, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace, useWorkspaceLiveRef } from '../../workspace-selector'
import { Button } from '@dovo/studio-ui'
import { ApprovalButtons, ApprovalDetails } from './approval-details'
export function RunControls({
  task,
  showFailure = true,
  approvalId,
  mode = 'all',
  embedded = false,
}: {
  task: Task
  showFailure?: boolean
  approvalId?: string
  mode?: 'all' | 'approvals-only' | 'non-approvals'
  embedded?: boolean
}) {
  const uiText = useInterfaceText()

  const host = useStudioHost()
  const remoteInputs = taskRemoteHumanInputs(task)
  const {
    request,
    connected,
    activeRuntimeId,
    hasSnapshot,
    executionHost,
    approvalsKey,
    hasRunForTask,
    actionApprovalsSupported,
    editableApprovalArgsSupported,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => {
    const snap = store.snapshot
    const tasks = snap?.workspace?.tasks ?? []
    const visibleApprovals = snap?.approvals?.length
      ? snap.approvals.filter((approval) => taskInputVisible(tasks, task.id, approval))
      : []
    const activeProfile = (store.runtimes ?? []).find(
      (entry) => entry.profile.id === store.activeRuntimeId,
    )?.profile
    return {
      request: store.request,
      connected: store.connected,
      activeRuntimeId: store.activeRuntimeId,
      hasSnapshot: !!snap,
      executionHost: runtimeComputerName({
        profile: activeProfile,
        snapshot: { runtimeHost: task.turns?.at(-1)?.runtimeHost ?? snap?.runtimeHost },
      }),
      approvalsKey: visibleApprovals.length
        ? visibleApprovals
            .map(
              (a) =>
                `${a.id}:${a.taskId}:${a.title}:${a.expiresAt ?? ''}:${a.taskId !== task.id ? (tasks.find((c) => c.id === a.taskId)?.title ?? '') : ''}`,
            )
            .join('\0')
        : '',
      hasRunForTask:
        (!!task.restartRecovery || (showFailure && task.status === 'failed')) &&
        !!snap?.runs.some((run) => run.taskIds.includes(task.id)),
      actionApprovalsSupported:
        visibleApprovals.length > 0 && snap?.actionApprovalsSupported === true,
      editableApprovalArgsSupported:
        visibleApprovals.length > 0 && snap?.editableApprovalArgsSupported === true,
    }
  })
  const workspaceRef = useWorkspaceLiveRef()
  const [error, setError] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const [approvalResponse, setApprovalResponse] = useApplicationState<{
    id: string
    error?: string
  } | null>(null)
  const approvalInFlight = useRef(false)
  const [retryError, setRetryError] = useScopedError(
    showFailure && task.status === 'failed'
      ? JSON.stringify([activeRuntimeId, task.id, taskFailureVersion(task)])
      : undefined,
  )
  const act = (path: string, input: unknown, reportError: (message: string) => void = setError) => {
    if (!connected || busy) return
    setError('')
    if (reportError !== setError) reportError('')
    setBusy(true)
    return request(path, input, responses.ok)
      .catch((error: unknown) =>
        reportError(error instanceof Error ? error.message : String(error)),
      )
      .finally(() => setBusy(false))
  }
  const [editingApprovalId, setEditingApprovalId] = useApplicationState<string | null>(null)
  const extractEditableFields = (detail: string): EditableApprovalField[] => {
    try {
      const parsed = JSON.parse(detail) as Record<string, unknown>
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
      const keys = ['command', 'path', 'url', 'query', 'branch', 'recipient', 'channel']
      return keys
        .filter(
          (k) =>
            typeof parsed[k] === 'string' ||
            typeof parsed[k] === 'boolean' ||
            typeof parsed[k] === 'number',
        )
        .map((k) => ({
          key: k,
          label: k,
          kind:
            typeof parsed[k] === 'boolean'
              ? ('boolean' as const)
              : typeof parsed[k] === 'number'
                ? ('number' as const)
                : ('string' as const),
          value: parsed[k] as string | boolean | number,
        }))
    } catch {
      return []
    }
  }
  const answerApproval = (
    id: string,
    decision: ReturnType<typeof approvalActions>[number]['decision'],
  ) => {
    if (!connected || busy || approvalInFlight.current) return
    approvalInFlight.current = true
    return act('/api/approvals', { id, allow: decision !== 'deny', decision }, (message) =>
      setApprovalResponse({ id, error: message || undefined }),
    )?.finally(() => {
      approvalInFlight.current = false
    })
  }
  const continueStopped = () => {
    if (!connected || busy) return
    setError('')
    setBusy(true)
    void (async () => {
      if (!task.queue?.length)
        await request(
          '/api/tasks/message',
          {
            id: task.id,
            messageId: randomUUID(),
            text: 'Continue from where you stopped.',
            attachmentIds: [],
          },
          responses.ok,
        )
      await request('/api/tasks/queue', { id: task.id, action: 'resume' }, responses.ok)
    })()
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }
  const snap = workspaceRef.current.snapshot
  const approvals =
    approvalsKey && snap?.approvals.length
      ? snap.approvals.filter((approval) =>
          taskInputVisible(snap.workspace.tasks, task.id, approval),
        )
      : []
  const pendingCount = approvals.length + remoteInputs.length
  const hasApprovalCountdown = approvals.some((approval) => Boolean(approval.expiresAt))
  const [countdownNow, setCountdownNow] = useState(() => Date.now())
  useEffect(() => {
    if (!hasApprovalCountdown) return
    setCountdownNow(Date.now())
    const timer = setInterval(() => setCountdownNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [hasApprovalCountdown])
  const missingApproval = approvalId && !approvals.some((approval) => approval.id === approvalId)
  const controls = useRef<HTMLDivElement>(null)
  useApprovalShortcuts({
    root: controls,
    disabled: !connected || busy || !approvals.length,
    onAnswer: (id, allow) => {
      const approval = approvals.find((approval) => approval.id === id)
      // Y and Enter mean "Allow once". A request without that scope ignores them.
      const decision = allow ? 'approve' : 'deny'
      if (approval && approvalActions(approval).some((action) => action.decision === decision))
        return answerApproval(id, decision)
    },
  })
  const showApprovals = mode !== 'non-approvals'
  const showNonApprovals = mode !== 'approvals-only'
  const failed = showNonApprovals && showFailure && task.status === 'failed'
  const alert = showNonApprovals
    ? error ||
      retryError ||
      (showFailure && (task.status !== 'cancelled' || task.activeRunId) ? task.error : '')
    : error
  const hasApprovalContent = showApprovals && (pendingCount > 0 || Boolean(missingApproval))
  const hasNonApprovalContent =
    showNonApprovals &&
    (!connected ||
      Boolean(alert) ||
      Boolean(task.restartRecovery) ||
      failed ||
      task.status === 'cancelled')
  if (!hasApprovalContent && !hasNonApprovalContent) return null
  return (
    <div
      ref={controls}
      className={embedded ? 'shrink-0 space-y-2' : 'shrink-0 space-y-2 px-5 pb-2'}
      data-human-input={showApprovals && approvals.length ? 'approval' : undefined}
      data-human-input-task={task.id}
    >
      {showNonApprovals && !connected && (
        <p role="status" className="mx-auto max-w-[var(--chat-max)] text-xs text-muted-foreground">
          {executionHost} is offline. Your draft is saved here.
        </p>
      )}
      {showNonApprovals &&
        task.restartRecovery &&
        task.status !== 'running' &&
        !task.archived &&
        !hasRunForTask && (
          <div className="mx-auto max-w-[var(--chat-max)]">
            <Button
              size="sm"
              disabled={busy || !connected}
              onClick={() =>
                act('/api/tasks/run', {
                  id: task.id,
                  ...(task.runPhase === 'finalizing' ? { saveOnly: true } : {}),
                })
              }
            >
              {task.runPhase === 'finalizing' ? 'Retry saving changes' : 'Resume thread'}
            </Button>
          </div>
        )}
      {showNonApprovals &&
        task.status === 'cancelled' &&
        !task.archived &&
        !task.restartRecovery && (
          <div className="mx-auto flex max-w-[var(--chat-max)] items-center justify-between gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-card/70 px-3 py-2">
            <p className="text-xs text-muted-foreground">
              Stopped ·{' '}
              {task.queue?.length
                ? `${task.queue.length} queued ${task.queue.length === 1 ? 'message' : 'messages'} ready`
                : 'continue with a follow-up'}
            </p>
            <Button size="sm" disabled={busy || !connected} onClick={continueStopped}>
              {uiText('Continue')}
            </Button>
          </div>
        )}
      {showApprovals && missingApproval && (
        <p
          role="status"
          tabIndex={-1}
          data-request-kind="approval"
          data-request-id={approvalId}
          className="mx-auto max-w-[var(--chat-max)] rounded-lg border px-3 py-2 text-xs text-muted-foreground"
        >
          {connected && hasSnapshot
            ? uiText('This approval is no longer pending.')
            : uiText('Reconnect to check this approval.')}
        </p>
      )}
      {showApprovals && pendingCount > 0 && (
        <div className={embedded ? 'w-full' : 'mx-auto max-w-[var(--chat-max)]'}>
          {pendingCount > 1 && (
            <p className="pb-1.5 text-xs text-muted-foreground">
              {uiText('{value0} requests waiting', { value0: pendingCount })}
            </p>
          )}
          <section
            aria-label={uiText('Pending requests')}
            tabIndex={0}
            className="max-h-[min(52cqh,24rem)] space-y-2 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            {remoteInputs.map((input) => (
              <div
                key={JSON.stringify([input.runtimeIdentity, input.id])}
                className="mx-auto max-w-[var(--chat-max)] rounded-lg border bg-card p-3"
              >
                <p className="text-xs text-muted-foreground">
                  {input.kind === 'approval'
                    ? uiText('Permission request')
                    : uiText('Input request')}{' '}
                  · For child thread: {input.threadTitle} · {input.computerName}
                </p>
                <p className="py-1 text-xs font-medium">{input.title}</p>
                <Button
                  size="sm"
                  disabled={!host.openThread}
                  onClick={() => {
                    const owner = resolveThreadRuntime(
                      { runtimeId: input.runtimeId, runtimeIdentity: input.ownerRuntimeIdentity },
                      workspaceRef.current.runtimeRegistry.profiles,
                      workspaceRef.current.runtimes,
                    )
                    void host.openThread?.({
                      runtimeId: owner?.id ?? input.runtimeId,
                      runtimeIdentity: owner ? input.ownerRuntimeIdentity : input.runtimeIdentity,
                      threadId: owner ? input.ownerTaskId : input.taskId,
                      title: input.threadTitle,
                    })
                  }}
                >
                  Review request
                </Button>
              </div>
            ))}
            {approvals.map((approval) => {
              const actions = approvalActions(approval)
              const response = approvalResponse?.id === approval.id ? approvalResponse : null
              const riskClass = actionApprovalsSupported
                ? classifyApprovalActionKind({ toolName: approval.title })
                : undefined
              const editableFields = editableApprovalArgsSupported
                ? extractEditableFields(approval.detail)
                : []
              const editingThis = editingApprovalId === approval.id && editableFields.length > 0
              const countdown = formatApprovalCountdown(approval, countdownNow)
              return (
                <section
                  key={approval.id}
                  data-studio-human-only
                  data-approval-id={approval.id}
                  tabIndex={0}
                  aria-label={approval.title}
                  aria-keyshortcuts={approvalShortcutKeys(actions)}
                  aria-busy={busy && !!response}
                  className="mx-auto max-w-[var(--chat-max)] min-w-0 rounded-[var(--radius-card)] border border-border-hairline bg-card shadow-elevation-1 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <header className="flex min-w-0 items-start justify-between gap-2.5 border-b border-border-hairline px-3 py-2.5">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Shield
                        size={17}
                        className="mt-0.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p
                          data-request-kind="approval"
                          data-request-id={approval.id}
                          tabIndex={-1}
                          className="break-words text-sm font-semibold"
                        >
                          {approval.title}
                          {riskClass && riskClass !== 'ordinary' && (
                            <span className="ml-2 inline-flex rounded-full bg-status-warning/12 px-2 py-0.5 text-micro font-medium capitalize text-status-warning">
                              {riskClass}
                            </span>
                          )}
                        </p>
                        <p className="break-words text-xs text-muted-foreground">
                          {uiText('Permission request')} · {executionHost}
                          {countdown && (
                            <span
                              className={
                                countdown.urgent ? 'font-medium text-status-warning' : undefined
                              }
                            >
                              {' '}
                              · {countdown.label}
                            </span>
                          )}
                          {approval.taskId !== task.id && (
                            <>
                              {' '}
                              · For child thread:{' '}
                              {snap?.workspace.tasks.find((child) => child.id === approval.taskId)
                                ?.title ?? approval.taskId}
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                    {approval.editable && editableFields.length > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 shrink-0 px-2 text-micro"
                        onClick={() => setEditingApprovalId(editingThis ? null : approval.id)}
                      >
                        {editingThis ? 'Hide edits' : 'Edit args'}
                      </Button>
                    )}
                  </header>
                  {editingThis ? (
                    <div className="p-2.5">
                      <EditableApprovalArgsForm
                        fields={editableFields}
                        onApproveWithEdits={(editedArgs) => {
                          setEditingApprovalId(null)
                          void act(
                            '/api/approvals/edit-decide',
                            { approvalId: approval.id, decision: 'approve', editedArgs },
                            (message) =>
                              setApprovalResponse({ id: approval.id, error: message || undefined }),
                          )?.then(() => answerApproval(approval.id, 'approve'))
                        }}
                        onDeny={() => {
                          setEditingApprovalId(null)
                          void answerApproval(approval.id, 'deny')
                        }}
                      />
                    </div>
                  ) : (
                    <>
                      <ApprovalDetails detail={approval.detail} />
                      <div className="space-y-2 rounded-b-[var(--radius-card)] border-t border-border-hairline bg-surface-inset/50 px-3 py-2.5">
                        {response?.error && (
                          <p role="alert" className="break-words text-xs text-destructive">
                            {response.error}
                          </p>
                        )}
                        <ApprovalButtons
                          actions={actions}
                          disabled={busy || !connected}
                          onDecision={(decision) => void answerApproval(approval.id, decision)}
                        />
                      </div>
                    </>
                  )}
                </section>
              )
            })}
          </section>
        </div>
      )}
      {showNonApprovals && (alert || failed) && (
        <div className="mx-auto max-w-[var(--chat-max)] space-y-2 rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2.5">
          {alert && (
            <p role="alert" className="break-words text-xs text-destructive">
              {alert}
            </p>
          )}
          {failed && !task.archived && !task.archivedAt && !task.restartRecovery && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!connected || busy || !!task.activeRunId || hasRunForTask}
                onClick={() => act('/api/tasks/retry-failed', { id: task.id }, setRetryError)}
              >
                {busy ? uiText('Retrying…') : uiText('Retry')}
              </Button>
              <span className="text-micro text-muted-foreground">
                Current files are kept. Queued messages stay paused.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
