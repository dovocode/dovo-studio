import { Shield } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  runtimeComputerName,
  resolveThreadRuntime,
  approvalActions,
  approvalRemainingMs,
  approvalSummary,
  approvalVisibleText,
  turnEndLabel,
  classifyApprovalFromDetail,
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
  ownOnly = false,
}: {
  task: Task
  /** Leaves out child threads. A Director answers those in its request deck. */
  ownOnly?: boolean
  showFailure?: boolean
  approvalId?: string
  mode?: 'all' | 'approvals-only' | 'non-approvals'
  embedded?: boolean
}) {
  const uiText = useInterfaceText()

  const host = useStudioHost()
  const remoteInputs = ownOnly ? [] : taskRemoteHumanInputs(task)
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
    atomicEditApproveSupported,
    decisionDeckSupported,
    otherWaitingCount,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => {
    const snap = store.snapshot
    const tasks = snap?.workspace?.tasks ?? []
    const visibleApprovals = snap?.approvals?.length
      ? snap.approvals.filter((approval) =>
          ownOnly ? approval.taskId === task.id : taskInputVisible(tasks, task.id, approval),
        )
      : []
    const otherWaitingTaskIds = new Set<string>()
    for (const item of snap?.approvals ?? []) {
      if (!taskInputVisible(tasks, task.id, item)) otherWaitingTaskIds.add(item.taskId)
    }
    for (const item of snap?.questions ?? []) {
      if (item.routing !== 'parent' && !taskInputVisible(tasks, task.id, item))
        otherWaitingTaskIds.add(item.taskId)
    }
    for (const item of snap?.secureInputs ?? []) {
      if (!taskInputVisible(tasks, task.id, item)) otherWaitingTaskIds.add(item.taskId)
    }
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
      atomicEditApproveSupported:
        visibleApprovals.length > 0 && snap?.atomicEditApproveSupported === true,
      decisionDeckSupported: snap?.decisionDeckSupported === true,
      otherWaitingCount: otherWaitingTaskIds.size,
    }
  })
  const workspaceRef = useWorkspaceLiveRef()
  const [error, setError] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const [approvalResponse, setApprovalResponse] = useApplicationState<{
    id: string
    error?: string
  } | null>(null)
  const approvalsInFlight = useRef(new Set<string>())
  const [busyApprovalIds, setBusyApprovalIds] = useState<string[]>([])
  const [retryError, setRetryError] = useScopedError(
    showFailure && task.status === 'failed'
      ? JSON.stringify([activeRuntimeId, task.id, taskFailureVersion(task)])
      : undefined,
  )
  const act = (
    path: string,
    input: unknown,
    reportError: (message: string) => void = setError,
  ): Promise<boolean> => {
    if (!connected || busy) return Promise.resolve(false)
    setError('')
    if (reportError !== setError) reportError('')
    setBusy(true)
    return request(path, input, responses.ok)
      .then(() => true)
      .catch((error: unknown) => {
        reportError(error instanceof Error ? error.message : String(error))
        return false
      })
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
  const runApprovalMutation = (id: string, work: () => Promise<void>) => {
    if (!connected || approvalsInFlight.current.has(id)) return Promise.resolve(false)
    approvalsInFlight.current.add(id)
    setBusyApprovalIds((current) => (current.includes(id) ? current : [...current, id]))
    setError('')
    setApprovalResponse({ id, error: undefined })
    return work()
      .then(() => {
        requestAnimationFrame(() => {
          const activeEl = document.activeElement
          const typing =
            activeEl instanceof HTMLElement &&
            Boolean(
              activeEl.closest(
                'input, textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]',
              ),
            )
          if (typing) return
          const remaining = controls.current?.querySelectorAll<HTMLElement>('[data-approval-id]')
          const nextCard = remaining
            ? [...remaining].find((el) => el.dataset.approvalId !== id)
            : undefined
          nextCard?.focus({ preventScroll: true })
        })
        return true
      })
      .catch((cause: unknown) => {
        setApprovalResponse({
          id,
          error: cause instanceof Error ? cause.message : String(cause),
        })
        return false
      })
      .finally(() => {
        approvalsInFlight.current.delete(id)
        setBusyApprovalIds((current) => current.filter((entry) => entry !== id))
      })
  }
  const answerApproval = (
    id: string,
    decision: ReturnType<typeof approvalActions>[number]['decision'],
  ) =>
    runApprovalMutation(id, async () => {
      await request('/api/approvals', { id, allow: decision !== 'deny', decision }, responses.ok)
    })
  const approveApprovalWithEdits = (
    id: string,
    editedArgs: Record<string, string | boolean | number>,
  ) =>
    runApprovalMutation(id, async () => {
      if (atomicEditApproveSupported) {
        await request(
          '/api/approvals/edit-decide',
          { approvalId: id, decision: 'approve', editedArgs, applyDecision: true },
          responses.ok,
        )
      } else {
        await request(
          '/api/approvals/edit-decide',
          { approvalId: id, decision: 'approve', editedArgs },
          responses.ok,
        )
        await request('/api/approvals', { id, allow: true, decision: 'approve' }, responses.ok)
      }
      setEditingApprovalId((current) => (current === id ? null : current))
    })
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
          ownOnly
            ? approval.taskId === task.id
            : taskInputVisible(snap.workspace.tasks, task.id, approval),
        )
      : []
  const pendingCount = approvals.length + remoteInputs.length
  const hasApprovalCountdown = approvals.some((approval) => Boolean(approval.expiresAt))
  const [countdownNow, setCountdownNow] = useState(() => Date.now())
  const hasUrgentCountdown = approvals.some((approval) => {
    const remaining = approvalRemainingMs(approval, countdownNow)
    return remaining !== undefined && remaining > 0 && remaining <= 65_000
  })
  useEffect(() => {
    if (!hasApprovalCountdown) return
    setCountdownNow(Date.now())
    const timer = setInterval(
      () => setCountdownNow(Date.now()),
      hasUrgentCountdown ? 1_000 : 15_000,
    )
    return () => clearInterval(timer)
  }, [hasApprovalCountdown, hasUrgentCountdown])
  const missingApproval = approvalId && !approvals.some((approval) => approval.id === approvalId)
  const controls = useRef<HTMLDivElement>(null)
  useApprovalShortcuts({
    root: controls,
    disabled: !connected || !approvals.length,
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
  const latestTurn = task.turns?.at(-1)
  const stoppedLabel = latestTurn && turnEndLabel(latestTurn)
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
              {uiText(stoppedLabel ?? 'Stopped')} ·{' '}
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
          {(pendingCount > 1 || otherWaitingCount > 0) && (
            <div className="flex items-center justify-between gap-2 pb-1.5 text-xs text-muted-foreground">
              <span>
                {pendingCount > 1
                  ? uiText('{value0} requests waiting', { value0: pendingCount })
                  : ''}
              </span>
              {otherWaitingCount > 0 && (
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent('dovo:next-waiting'))}
                  className="text-micro font-medium text-primary underline decoration-dotted underline-offset-2 hover:text-primary/80"
                >
                  Next waiting ({otherWaitingCount})
                </button>
              )}
            </div>
          )}
          <section
            aria-label={uiText('Pending requests')}
            tabIndex={0}
            className={
              embedded || pendingCount <= 1
                ? 'space-y-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'
                : 'max-h-[min(52cqh,24rem)] space-y-2 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'
            }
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
              const summary = approvalSummary(approval)
              const heading = uiText(summary.heading)
              const response = approvalResponse?.id === approval.id ? approvalResponse : null
              const approvalBusy = busyApprovalIds.includes(approval.id)
              const riskClass = actionApprovalsSupported
                ? classifyApprovalFromDetail(approval.title, approval.detail)
                : undefined
              const editableFields = editableApprovalArgsSupported
                ? extractEditableFields(approval.detail)
                : []
              const editingThis = editingApprovalId === approval.id && editableFields.length > 0
              const countdown = formatApprovalCountdown(approval, countdownNow)
              const childTaskTitle =
                approval.taskId !== task.id
                  ? (snap?.workspace.tasks.find((child) => child.id === approval.taskId)?.title ??
                    approval.taskId)
                  : undefined
              return (
                <section
                  key={approval.id}
                  data-studio-human-only
                  data-approval-id={approval.id}
                  tabIndex={0}
                  aria-label={'host' in summary ? `${heading}: ${summary.host}` : heading}
                  aria-keyshortcuts={approvalShortcutKeys(actions)}
                  aria-busy={approvalBusy}
                  className="group/approval mx-auto max-w-[var(--chat-max)] min-w-0 rounded-[var(--radius-card)] border border-border-hairline bg-card shadow-elevation-1 focus-visible:outline-2 focus-visible:outline-ring"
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
                          {approvalVisibleText(heading)}
                          {riskClass && riskClass !== 'ordinary' && (
                            <span className="ml-2 inline-flex rounded-full bg-status-warning/12 px-2 py-0.5 text-micro font-medium capitalize text-status-warning">
                              {riskClass}
                            </span>
                          )}
                        </p>
                        {'host' in summary && (
                          <p className="break-words font-mono text-xs [overflow-wrap:anywhere]">
                            {approvalVisibleText(summary.host)}
                          </p>
                        )}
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
                          {childTaskTitle && (
                            <>
                              {' '}
                              · For child thread:{' '}
                              {host.openThread ? (
                                <button
                                  type="button"
                                  className="underline decoration-dotted underline-offset-2 hover:text-foreground"
                                  onClick={() =>
                                    void host.openThread?.({
                                      runtimeId: activeRuntimeId ?? null,
                                      threadId: approval.taskId,
                                      title: childTaskTitle,
                                    })
                                  }
                                >
                                  {childTaskTitle}
                                </button>
                              ) : (
                                childTaskTitle
                              )}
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
                        disabled={approvalBusy}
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
                        busy={approvalBusy || !connected}
                        error={response?.error}
                        onApproveWithEdits={(editedArgs) => {
                          void approveApprovalWithEdits(approval.id, editedArgs)
                        }}
                        onDeny={() => {
                          setEditingApprovalId(null)
                          void answerApproval(approval.id, 'deny')
                        }}
                      />
                    </div>
                  ) : (
                    <>
                      <ApprovalDetails detail={approval.detail} embedded={pendingCount > 1} />
                      <div className="space-y-2 rounded-b-[var(--radius-card)] border-t border-border-hairline bg-surface-inset/50 px-3 py-2.5">
                        {response?.error && (
                          <p role="alert" className="break-words text-xs text-destructive">
                            {response.error}
                          </p>
                        )}
                        <ApprovalButtons
                          actions={actions}
                          disabled={approvalBusy || !connected}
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
          {alert &&
            decisionDeckSupported &&
            !task.decisionDeckPause &&
            alert.includes('Decision Deck') && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => host.navigate({ viewId: 'decision-deck' })}
                >
                  {uiText('Open Decision Deck')}
                </Button>
              </div>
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
