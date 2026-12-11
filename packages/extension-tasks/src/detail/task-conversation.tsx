import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { TaskPipelineProgress } from './task-pipeline-progress'
import type { WorkspaceControls } from '../chat/composer/composer-workspace'
import { InlineThreadSuggestions } from '../chat/thread-sharing'
import { CodeReviewCard } from '../review/code-review-card'
import type { CodeFinding } from '@dovo/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bot, LoaderCircle, GitFork, Folder } from 'lucide-react'
import { useApplicationState } from '@dovo/studio-core/state'
import { useScopedError } from '@dovo/studio-core/scoped-error'
import {
  randomUUID,
  runtimeRecoveryScope,
  taskBudgetUsage,
  taskFailureVersion,
  taskPreparation,
  providerStartupLabel,
  mergePendingMessages,
  pendingMessageQueue,
  startingConversationMessage,
  type PendingMessage,
  type ArtifactReference,
} from '@dovo/protocol'
import { ComposerActivity } from '../chat/composer/composer-activity'
import { TaskQuestions } from '../chat/thread/task-questions'
import { TaskSecureInputs } from '../chat/thread/task-secure-inputs'
import { RunControls } from '../chat/actions/run-controls'
import { ActiveSessionGrantsBanner } from '../chat/approval-action-card'
import { FloatingMiniComposer, SelectiveCompactionBanner } from '../chat/competitive-workspace-ui'
import type { SelectiveCompactionRecord } from '@dovo/protocol'
import { Schema } from 'effect'
import {
  useAppPreferences,
  responses,
  type Task,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { ChatThread } from '../chat/thread/chat-thread'
import { Composer } from '../chat/composer/composer'
import { MachineHandoffNotice } from './machine-handoff-notice'
import { SpendPauseNotice } from './spend-pause-notice'
import { QuotaResumeNotice } from './quota-resume-notice'
import type { SelectRemoteProject } from '../chat/composer/composer-project'
import { TaskEmptyState } from '../task-creation/task-empty-state'
import { PreparationProgress } from '../chat/thread/preparation-progress'
import { ReviewCommentsTray } from '../chat/thread/review-comments-tray'
import { PlanApproval } from '../chat/thread/plan-approval'
import { ReviewFindings } from '../chat/thread/review-findings'
import { ActiveSubagentsStrip } from './active-subagents-strip'
import { useTaskViewed } from '../chat/thread/use-task-viewed'
import { Button } from '@dovo/studio-ui'
import { ArtifactOpenContext } from '../chat/artifact-open-context'
import { TaskPullLinkDialog } from '../dialogs/task-pull-link-dialog'
import { ChatImageEditProvider } from '../chat/composer/chat-image-edit'
import { ConversationVisibilityContext } from '../chat/conversation-visibility'
const conversationPreferenceKeys = ['collapseComposerOnScroll', 'minimalComposer'] as const
const EMPTY_THREAD_PENDING: readonly PendingMessage[] = []

export function TaskConversation({
  task,
  historyLoaded,
  historyError,
  onRetryHistory,
  historyRetrying = false,
  historyRetryError = '',
  historyUnauthorized = false,
  onReview,
  onCodeReview,
  onOpenAgents,
  onTerminal,
  onBrowser,
  onPullLink,
  onArtifact,
  revealMessage,
  approvalId,
  questionId,
  questionNavigation,
  onRevealHandled,
  onAside,
  visible,
  quotaCommand,
  composerInsert,
  onComposerInsertApplied,
  temporary,
  workspaceControls,
  onSelectRemote,
  onStartBackground,
}: {
  task: Task
  temporary?: boolean
  workspaceControls?: WorkspaceControls
  onSelectRemote?: SelectRemoteProject
  onStartBackground?: (task: Task) => void
  historyLoaded?: boolean
  historyError?: string
  onRetryHistory?: () => void
  historyRetrying?: boolean
  historyRetryError?: string
  historyUnauthorized?: boolean
  onReview: () => void
  onCodeReview?: (finding?: CodeFinding) => void
  onOpenAgents?: () => void
  onTerminal?: (terminalId: string) => void
  onBrowser?: (url: string) => void
  onPullLink?: (url: string) => boolean
  onArtifact?: (reference: ArtifactReference) => void
  revealMessage?: string
  approvalId?: string
  questionId?: string
  /** Changes with each explicit navigation to `questionId`, including a repeat of the same one. */
  questionNavigation?: string
  onRevealHandled?: () => void
  /** Opens side chats, showing a newly created draft agent side chat when provided. */
  onAside?: (childId?: string) => void
  visible: boolean
  quotaCommand?: boolean
  composerInsert?: { id: string; text: string; once?: boolean; replaceKey?: string } | null
  onComposerInsertApplied?: () => void
}) {
  const uiText = useInterfaceText()

  const { collapseComposerOnScroll, minimalComposer } = useAppPreferences(
    conversationPreferenceKeys,
  )
  const [templateInsert, setTemplateInsert] = useState<{
    id: string
    text: string
    taskId: string
  } | null>(null)
  const pendingTemplate = templateInsert?.taskId === task.id ? templateInsert : null
  const [recoveryInsert, setRecoveryInsert] = useState<{
    id: string
    text: string
    taskId: string
    scope: string
    once: true
    done: () => void
  } | null>(null)
  const useTemplate = useCallback(
    (text: string) => {
      setComposerCollapsed(false)
      setTemplateInsert({ id: randomUUID(), text, taskId: task.id })
    },
    [task.id],
  )
  const [composerCollapsed, setComposerCollapsed] = useState(false)
  const [projectMoving, setProjectMoving] = useState(false)
  const composer = useRef<HTMLDivElement>(null)
  const readingHistory = useCallback(() => {
    // Typing and focus expansion resize the viewport; they must never collapse the editor.
    if (
      minimalComposer &&
      collapseComposerOnScroll &&
      !composer.current?.contains(document.activeElement)
    )
      setComposerCollapsed(true)
  }, [collapseComposerOnScroll, minimalComposer])
  const [managePullTask, setManagePullTask] = useState<string | null>(null)
  const [followRequest, setFollowRequest] = useState(0)
  const followLatest = useCallback(() => setFollowRequest((revision) => revision + 1), [])
  const [pending, setPending] = useApplicationState<(PendingMessage & { scope: string })[]>([])
  const selectConversationWorkspace = useCallback(
    (store: WorkspaceContextValue) => ({
      pendingMessages: store.pendingMessages,
      connection: store.connection,
      project: store.workspace.repositories.find(
        (repository) => repository.id === task.repositoryId,
      ),
      hasBlockingInput:
        (store.snapshot?.questions ?? []).some((item) => item.taskId === task.id) ||
        (store.snapshot?.secureInputs ?? []).some((item) => item.taskId === task.id) ||
        (store.snapshot?.approvals ?? []).some((item) => item.taskId === task.id),
      detailLoaded:
        !store.snapshot?.detailTaskIds || store.snapshot.detailTaskIds.includes(task.id),
      request: store.request,
      connected: store.connected,
      activeRuntimeId: store.activeRuntimeId,
      actionApprovalsSupported: store.snapshot?.actionApprovalsSupported === true,
      selectiveCompactionSupported: store.snapshot?.selectiveCompactionSupported === true,
      activeSessionGrants: (store.snapshot?.activeSessionGrants ?? []).filter(
        (g) => g.taskId === task.id,
      ),
    }),
    [task.id, task.repositoryId],
  )
  const {
    pendingMessages: savedMessages,
    connection,
    project,
    hasBlockingInput,
    detailLoaded,
    request,
    connected,
    activeRuntimeId,
    actionApprovalsSupported,
    selectiveCompactionSupported,
    activeSessionGrants,
  } = useSelectedWorkspace(selectConversationWorkspace)
  const [compactionRecords, setCompactionRecords] = useState<SelectiveCompactionRecord[]>([])
  useEffect(() => {
    if (!connected || !selectiveCompactionSupported) return
    let live = true
    void request(
      '/api/tasks/selective-compact',
      { action: 'list', taskId: task.id },
      Schema.Unknown,
    )
      .then((res) => {
        if (!live) return
        const records = (res as { records?: SelectiveCompactionRecord[] })?.records
        if (Array.isArray(records)) setCompactionRecords(records)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [connected, selectiveCompactionSupported, request, task.id])
  const pendingRecovery =
    recoveryInsert?.taskId === task.id && recoveryInsert.scope === runtimeRecoveryScope(connection)
      ? recoveryInsert
      : null
  const pendingScope = JSON.stringify([connection?.address, connection?.token, task.id])
  const onPending = useCallback(
    (message: PendingMessage | null) => {
      if (message?.state === 'sending' && message.destination !== 'queue')
        setFollowRequest((revision) => revision + 1)
      setPending((items) =>
        message
          ? [
              ...items.filter(
                (item) => item.scope !== pendingScope || item.message.id !== message.message.id,
              ),
              { ...message, scope: pendingScope },
            ]
          : items,
      )
    },
    [pendingScope],
  )
  const { id, messages, queue, turns, status, compactions } = task
  const savedPending = useMemo(() => savedMessages?.(task) ?? [], [savedMessages, task])
  const visiblePending = useMemo(
    () =>
      mergePendingMessages(
        task,
        savedPending,
        pending.filter((item) => item.scope === pendingScope),
      ),
    [id, messages, queue, pending, savedPending, task, pendingScope],
  )
  useEffect(() => {
    const acceptedJournalIds = new Set(
      savedPending.filter((item) => item.state === 'accepted').map((item) => item.message.id),
    )
    setPending((items) => {
      if (!items.length) return items
      const accepted = new Set([...messages, ...(queue ?? [])].map((item) => item.id))
      let changed = false
      const next: typeof items = []
      for (const item of items) {
        if (item.scope !== pendingScope) {
          next.push(item)
          continue
        }
        if (accepted.has(item.message.id)) {
          changed = true
          continue
        }
        if (item.state === 'sending' && acceptedJournalIds.has(item.message.id)) {
          changed = true
          next.push({ ...item, state: 'saved' })
          continue
        }
        next.push(item)
      }
      return changed ? next : items
    })
  }, [id, messages, queue, pendingScope, savedPending])
  const threadPending = useMemo(() => {
    const filtered = visiblePending.filter((item) => item.destination !== 'queue')
    return filtered.length ? filtered : EMPTY_THREAD_PENDING
  }, [visiblePending])
  const activeRunningTurnId = useMemo(
    () =>
      status === 'running'
        ? [...(turns ?? [])].reverse().find((turn) => turn.status === 'running')?.id
        : undefined,
    [status, turns],
  )
  const startingMessage = startingConversationMessage(task)
  const queueTask = useMemo(
    () => ({
      ...task,
      queue: pendingMessageQueue(task, visiblePending).filter(
        (message) => message.id !== startingMessage?.id,
      ),
    }),
    [task, visiblePending, startingMessage?.id],
  )
  const displayedTask = useMemo(
    () => ({
      id,
      messages:
        startingMessage || threadPending.length
          ? [
              ...messages,
              ...(startingMessage ? [startingMessage] : []),
              ...threadPending.map((item) =>
                activeRunningTurnId && item.state !== 'failed' && !item.message.turnId
                  ? { ...item.message, turnId: activeRunningTurnId }
                  : item.message,
              ),
            ]
          : messages,
      queue,
      turns,
      status,
      compactions,
      archived: task.archived,
      autoProjectFallback: task.autoProjectFallback,
      historyBefore: task.historyBefore,
      historyRevision: task.historyRevision,
    }),
    [
      id,
      messages,
      queue,
      turns,
      status,
      compactions,
      threadPending,
      activeRunningTurnId,
      startingMessage,
      task.archived,
      task.autoProjectFallback,
      task.historyBefore,
      task.historyRevision,
    ],
  )
  const welcome =
    status === 'draft' &&
    !displayedTask.messages.length &&
    !queue?.length &&
    !turns?.length &&
    !task.historyBefore &&
    !compactions?.length &&
    !historyError
  const loaded = historyLoaded ?? detailLoaded
  const viewed = useTaskViewed(task, visible && loaded && !temporary)
  const preparation = taskPreparation(task)
  const startup = providerStartupLabel(task)
  const hasRunningTurnHeader = !!displayedTask.turns?.some(
    (turn) =>
      turn.status === 'running' &&
      displayedTask.messages.some((message) => message.id === turn.assistantId),
  )
  const budget = taskBudgetUsage(task)
  const [retrying, setRetrying] = useApplicationState(false)
  const [retryError, setRetryError] = useScopedError(
    preparation?.failed
      ? JSON.stringify([activeRuntimeId, task.id, taskFailureVersion(task)])
      : undefined,
  )
  const retry = () => {
    if (retrying || task.activeRunId) return
    setRetrying(true)
    setRetryError('')
    void request('/api/tasks/run', { id: task.id }, responses.ok)
      .catch((error: unknown) =>
        setRetryError(error instanceof Error ? error.message : String(error)),
      )
      .finally(() => setRetrying(false))
  }
  if (!loaded)
    return (
      <div
        role={historyError ? 'alert' : 'status'}
        className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground"
      >
        {connected && !historyError && !historyRetryError && !historyUnauthorized && (
          <LoaderCircle className="size-4 animate-spin" />
        )}
        <p>
          {historyUnauthorized
            ? 'This computer rejected this device’s pairing. Open Computers to pair it again.'
            : historyError ||
              (connected
                ? historyRetryError
                  ? 'Could not load the conversation.'
                  : 'Loading conversation…'
                : 'Connect this thread’s computer to load the conversation.')}
        </p>
        {historyRetryError && !historyUnauthorized && (
          <p role="alert" className="text-xs">
            {historyRetryError}
          </p>
        )}
        {onRetryHistory &&
          !historyUnauthorized &&
          (historyError || historyRetryError || historyRetrying || !connected) && (
            <Button variant="outline" size="sm" onClick={onRetryHistory} disabled={historyRetrying}>
              {historyRetrying
                ? connected
                  ? 'Retrying…'
                  : 'Reconnecting…'
                : connected
                  ? 'Retry'
                  : 'Reconnect'}
            </Button>
          )}
      </div>
    )
  return (
    <ConversationVisibilityContext.Provider value={visible}>
      <ChatImageEditProvider
        key={task.id}
        disabled={!!task.archivedAt || !!task.example}
        onEdit={() => setComposerCollapsed(false)}
      >
        <div
          data-task-conversation={task.id}
          data-startup-draft={welcome ? '' : undefined}
          data-conversation-pane
          className={`flex h-full min-h-0 flex-col ${welcome ? 'startup-draft overflow-y-auto' : '[container-type:size]'}`}
        >
          {temporary ? (
            <TaskEmptyState
              task={task}
              disabled={projectMoving}
              onMoving={setProjectMoving}
              onSelectRemote={onSelectRemote}
              welcome
              projectName={project?.kind !== 'scratch' ? project?.name : undefined}
            />
          ) : (
            <ArtifactOpenContext value={onArtifact}>
              <ChatThread
                conversationArchivedAt={task.bot?.conversationArchivedAt}
                emptyState={
                  welcome ? (
                    <TaskEmptyState
                      task={task}
                      disabled={projectMoving}
                      onMoving={setProjectMoving}
                      onSelectRemote={onSelectRemote}
                      welcome
                      projectName={project?.kind !== 'scratch' ? project?.name : undefined}
                    />
                  ) : undefined
                }
                onUseTemplate={useTemplate}
                footer={
                  <>
                    {!!task.watchCounts?.pipelines && (
                      <TaskPipelineProgress key={task.id} taskId={task.id} active={visible} />
                    )}
                    {!task.example && (
                      <InlineThreadSuggestions
                        taskId={task.id}
                        active={visible}
                        onUseSuggestion={(text) => {
                          setTemplateInsert({ id: randomUUID(), text, taskId: task.id })
                          setComposerCollapsed(false)
                        }}
                      />
                    )}
                  </>
                }
                active={visible}
                followRequest={followRequest}
                onReadingHistory={readingHistory}
                onManagePulls={() => setManagePullTask(task.id)}
                task={displayedTask}
                onTerminal={onTerminal}
                onBrowser={onBrowser}
                onPullLink={onPullLink}
                revealMessage={revealMessage}
                onRevealHandled={onRevealHandled}
                pending={threadPending.length ? threadPending : undefined}
              />
            </ArtifactOpenContext>
          )}
          {/* Priority-ordered Attention Slot: blocking decisions take sole focus above the composer. */}
          {preparation ? (
            <PreparationProgress
              preparation={preparation}
              onRetry={connected ? retry : undefined}
              retrying={retrying || !!task.activeRunId}
              retryError={retryError}
            />
          ) : startup && !hasRunningTurnHeader ? (
            <div
              role="status"
              className="mx-auto flex w-full max-w-[var(--chat-max)] items-center gap-2 px-5 py-2 text-xs text-muted-foreground"
            >
              {task.runPhase === 'provider' ? (
                <Bot className="size-4" />
              ) : task.execution === 'worktree' ? (
                <GitFork className="size-4" />
              ) : (
                <Folder className="size-4" />
              )}
              <span className="flex-1">{uiText(startup)}</span>
              <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
            </div>
          ) : null}
          <SpendPauseNotice task={task} />
          <TaskQuestions
            taskId={task.id}
            questionId={questionId}
            questionNavigation={questionNavigation}
            onUseDraft={(text, done) => {
              setComposerCollapsed(false)
              setRecoveryInsert({
                id: randomUUID(),
                taskId: task.id,
                scope: runtimeRecoveryScope(connection),
                text,
                once: true,
                done,
              })
            }}
          />
          {visible && <TaskSecureInputs taskId={task.id} />}
          {actionApprovalsSupported && activeSessionGrants.length > 0 && (
            <div className="mx-auto w-full max-w-[var(--chat-max)] px-5 pb-1.5">
              <ActiveSessionGrantsBanner
                grants={activeSessionGrants}
                onRevoke={(grantId) => {
                  void request(
                    '/api/approvals/session-grants/revoke',
                    { grantId },
                    responses.ok,
                  ).catch(() => {})
                }}
              />
            </div>
          )}
          {selectiveCompactionSupported && compactionRecords.length > 0 && (
            <div className="mx-auto w-full max-w-[var(--chat-max)] px-5 pb-1.5">
              <SelectiveCompactionBanner
                supported
                records={compactionRecords}
                onRestore={(compactionId) => {
                  void request(
                    '/api/tasks/selective-compact',
                    { action: 'restore', taskId: task.id, compactionId },
                    Schema.Unknown,
                  )
                    .then((res) => {
                      const updated = (res as { record?: SelectiveCompactionRecord })?.record
                      if (updated) {
                        setCompactionRecords((prev) =>
                          prev.map((r) => (r.id === updated.id ? updated : r)),
                        )
                      }
                    })
                    .catch(() => {})
                }}
              />
            </div>
          )}
          <RunControls task={task} showFailure={!preparation?.failed} approvalId={approvalId} />
          <PlanApproval task={task} />
          {(task.quotaContinuation || task.turns?.at(-1)?.quotaRetryAt) && (
            <QuotaResumeNotice task={task} command={visible && quotaCommand} />
          )}
          {!hasBlockingInput && (
            <>
              {(budget.tokenExceeded || budget.timeExceeded) && (
                <p
                  role="status"
                  className="mx-auto w-full max-w-[var(--chat-max)] px-5 py-1.5 text-[0.6875rem] text-status-warning"
                >
                  Thread budget reached ·{' '}
                  {budget.tokens !== undefined
                    ? `${budget.tokens.toLocaleString()} tokens`
                    : 'tokens unavailable'}{' '}
                  · {Math.round(budget.minutes)}m
                </p>
              )}
              {viewed.error && (
                <div
                  role="status"
                  className="flex items-center gap-2 px-5 text-xs text-muted-foreground"
                >
                  <span title={viewed.error}>Couldn’t update read status.</span>
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={viewed.retry}>
                    {uiText('Retry')}
                  </Button>
                </div>
              )}
              {onCodeReview && (
                <CodeReviewCard task={task} onOpen={onCodeReview} visible={visible} />
              )}
              <ReviewFindings task={task} className="px-5 pb-2" onOpen={onReview} />
              <ReviewCommentsTray task={task} className="px-5 pb-2" />
              <ActiveSubagentsStrip task={task} onOpenAgents={onOpenAgents} />
            </>
          )}
          <div
            ref={composer}
            className={welcome ? 'mb-auto w-full shrink-0 pb-8' : undefined}
            onFocusCapture={() => setComposerCollapsed(false)}
          >
            {task.machineHandoff ? (
              <MachineHandoffNotice handoff={task.machineHandoff} taskId={task.id} />
            ) : (
              <Composer
                startup={welcome}
                onStartBackground={welcome ? onStartBackground : undefined}
                collapsed={minimalComposer && collapseComposerOnScroll && composerCollapsed}
                key={JSON.stringify([connection?.runtimeId, pendingScope])}
                task={task}
                temporary={temporary}
                workspaceControls={workspaceControls}
                workspaceMoving={projectMoving}
                onWorkspaceMoving={setProjectMoving}
                onSelectRemote={onSelectRemote}
                queuedMessages={
                  <ComposerActivity
                    key={task.id}
                    task={queueTask}
                    pending={visiblePending}
                    onSteer={followLatest}
                  />
                }
                onPending={onPending}
                onAside={onAside}
                composerInsert={pendingRecovery ?? pendingTemplate ?? composerInsert}
                onComposerInsertApplied={
                  pendingRecovery
                    ? () => {
                        pendingRecovery.done()
                        setRecoveryInsert(null)
                      }
                    : pendingTemplate
                      ? () => setTemplateInsert(null)
                      : onComposerInsertApplied
                }
              />
            )}
          </div>
          <FloatingMiniComposer
            visible={Boolean(
              visible &&
              !welcome &&
              !hasBlockingInput &&
              minimalComposer &&
              collapseComposerOnScroll &&
              composerCollapsed,
            )}
            onSend={(text) => {
              if (!connected || !text.trim()) return
              void request(
                '/api/tasks/message',
                { id: task.id, messageId: randomUUID(), text: text.trim(), attachmentIds: [] },
                responses.ok,
              ).catch(() => {})
            }}
          />
          {managePullTask === task.id && (
            <TaskPullLinkDialog key={task.id} task={task} onClose={() => setManagePullTask(null)} />
          )}
        </div>
      </ChatImageEditProvider>
    </ConversationVisibilityContext.Provider>
  )
}
