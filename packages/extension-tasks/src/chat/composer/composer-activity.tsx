import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  CircleAlert,
  ClipboardCheck,
  Compass,
  ListChecks,
  ListOrdered,
  Lock,
  MessageCircleQuestion,
  Pause,
  Shield,
  Target,
} from 'lucide-react'
import {
  buildComposerPillModel,
  formatComposerPillElapsed,
  resolveComposerPillOpen,
  type ComposerPillEntry,
  type ComposerPillKind,
  type ComposerPillToggle,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  captainCrewDecisions,
  captainCrewMembers,
  isCaptain,
  latestPlanMarkdown,
  nativeTodoSummary,
  parsePlanSteps,
  planAwaitingApproval,
  providerStartupLabel,
  responses,
  taskInputVisible,
  taskRemoteHumanInputs,
  type PendingMessage,
  type Task,
} from '@dovo/protocol'
import { useSelectedWorkspace } from '../../workspace-selector'
import { useFleetSources } from '../../bots/orchestrator/use-orchestrator'
import { localCaptainIdentity, toCaptainCrewSources } from '../../captains/captain-actions'
import { CaptainDecisionList } from '../../captains/captain-decision-list'
import { RunControls } from '../actions/run-controls'
import { MessageQueue } from '../thread/message-queue'
import { NativeTodos } from '../thread/native-todos'
import { PlanApproval } from '../thread/plan-approval'
import { TaskQuestions } from '../thread/task-questions'
import { TaskSecureInputs } from '../thread/task-secure-inputs'
import { NativeGoal } from './native-goal'

function PillSpinner() {
  return (
    <span aria-hidden="true" className="studio-composer-pill-spark text-muted-foreground">
      {Array.from({ length: 10 }, (_, index) => (
        <i
          key={index}
          style={{
            transform: `rotate(${index * 36}deg)`,
            opacity: 0.22 + index * 0.086,
          }}
        />
      ))}
    </span>
  )
}

function PillElapsed({ startedAtMs }: { startedAtMs: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [startedAtMs])
  return (
    <span className="shrink-0 tabular-nums text-muted-foreground">
      {formatComposerPillElapsed(now - startedAtMs)}
    </span>
  )
}

function PillEntryIcon({ entry, paused }: { entry: ComposerPillEntry; paused?: boolean }) {
  switch (entry.kind) {
    case 'question':
      return (
        <MessageCircleQuestion
          aria-hidden="true"
          className="size-3.5 shrink-0 text-status-warning"
        />
      )
    case 'secure-input':
      return <Lock aria-hidden="true" className="size-3.5 shrink-0 text-status-warning" />
    case 'approval':
      return <Shield aria-hidden="true" className="size-3.5 shrink-0 text-status-warning" />
    case 'plan':
      return <ClipboardCheck aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
    case 'status':
      return <PillSpinner />
    case 'checklist':
      return entry.tone === 'warning' ? (
        <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-status-warning" />
      ) : (
        <ListChecks aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      )
    case 'queue':
      return paused ? (
        <Pause aria-hidden="true" className="size-3.5 shrink-0 text-status-warning" />
      ) : (
        <ListOrdered aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      )
    case 'goal':
      return <Target aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
    case 'crew':
      return (
        <Compass
          aria-hidden="true"
          className={`size-3.5 shrink-0 ${entry.tone === 'warning' ? 'text-status-warning' : 'text-primary'}`}
        />
      )
  }
}

export interface ComposerActivityProps {
  task: Task
  pending?: readonly PendingMessage[]
  onSteer?: () => void
  visible?: boolean
  questionId?: string
  questionNavigation?: string
  approvalId?: string
  onUseDraft?: (text: string, done: () => void) => void
}

/**
 * Unified floating composer activity pill inspired by Maria's ComposerActivityPill.
 * Combines live status, pending questions, secure inputs, approvals, plan approval,
 * checklists, queue, and active goals into one centered pill above the composer.
 */
export function ComposerActivity({
  task,
  pending,
  onSteer,
  visible = true,
  questionId,
  questionNavigation,
  approvalId,
  onUseDraft,
}: ComposerActivityProps) {
  const uiText = useInterfaceText()
  const frameRef = useRef<HTMLElement>(null)
  const panelId = useId()
  const [toggle, setToggle] = useState<ComposerPillToggle | null>(null)
  const [selectedKind, setSelectedKind] = useState<ComposerPillKind | null>(null)

  const {
    request,
    connected,
    firstQuestionId,
    questionCount,
    firstSecureInputId,
    secureInputCount,
    firstApprovalId,
    approvalCount,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => {
    const snap = store.snapshot
    const tasks = snap?.workspace.tasks ?? []
    const visibleQuestions = snap?.questions.length
      ? snap.questions.filter((item) => taskInputVisible(tasks, task.id, item))
      : []
    const targetedQuestion = questionId
      ? visibleQuestions.find((item) => item.id === questionId)
      : (visibleQuestions.find((item) => item.prompt.blocking !== false) ?? visibleQuestions[0])
    const visibleSecureInputs =
      visible && snap?.secureInputs?.length
        ? snap.secureInputs.filter((item) => taskInputVisible(tasks, task.id, item))
        : []
    const visibleApprovals = snap?.approvals?.length
      ? snap.approvals.filter((item) => taskInputVisible(tasks, task.id, item))
      : []
    const targetedApproval = approvalId
      ? visibleApprovals.find((item) => item.id === approvalId)
      : visibleApprovals[0]
    return {
      request: store.request,
      connected: store.connected,
      firstQuestionId: targetedQuestion?.id ?? (questionId || ''),
      questionCount: visibleQuestions.length,
      firstSecureInputId: visibleSecureInputs[0]?.id ?? '',
      secureInputCount: visibleSecureInputs.length,
      firstApprovalId: targetedApproval?.id ?? (approvalId || ''),
      approvalCount: visibleApprovals.length,
    }
  })

  const remoteInputCount = taskRemoteHumanInputs(task).length
  const totalApprovals = approvalCount + remoteInputCount
  const hasQuestion = questionCount > 0 || Boolean(questionId)
  const hasSecureInput = secureInputCount > 0
  const hasApproval = totalApprovals > 0 || Boolean(approvalId)

  const planPending = planAwaitingApproval(task)
  const planSteps = useMemo(() => {
    if (!planPending) return []
    const md = latestPlanMarkdown(task.messages)
    return md ? parsePlanSteps(md) : []
  }, [planPending, task.messages])

  const summary = nativeTodoSummary(task)
  const activeChecklistItem = summary
    ? task.nativeTodos?.find((item) => item.status === 'in-progress')?.text
    : undefined
  const queueCount = task.queue?.length ?? 0
  const pausedCount = task.queuePaused
    ? queueCount
    : (task.queue?.filter((message) => message.paused).length ?? 0)
  const goal =
    task.nativeGoal && task.nativeGoal.sessionId === task.sessionId ? task.nativeGoal : null

  const startup = providerStartupLabel(task)
  let runningTurn: NonNullable<Task['turns']>[number] | undefined
  if (task.turns) {
    for (let i = task.turns.length - 1; i >= 0; i--) {
      if (task.turns[i]?.status === 'running') {
        runningTurn = task.turns[i]
        break
      }
    }
  }
  const isRunning = task.status === 'running' || Boolean(startup)
  const startedAtMs = runningTurn?.startedAt ? Date.parse(runningTurn.startedAt) : null

  const { sources, snapshot: fleetSnapshot, activeRuntimeId } = useFleetSources()
  const captainActive = isCaptain(task)
  const { localRuntimeId, localComputerName, localProfileId } = useMemo(
    () => localCaptainIdentity(fleetSnapshot, activeRuntimeId, sources),
    [fleetSnapshot, activeRuntimeId, sources],
  )
  const crewSources = useMemo(() => toCaptainCrewSources(sources), [sources])
  const captainRoster = useMemo(
    () =>
      captainActive
        ? captainCrewMembers({
            captainTask: task,
            localRuntimeId,
            localComputerName,
            localProfileId,
            localSnapshot: fleetSnapshot,
            fleetSources: crewSources,
          })
        : null,
    [
      captainActive,
      task,
      localRuntimeId,
      localComputerName,
      localProfileId,
      fleetSnapshot,
      crewSources,
    ],
  )
  const crewDecisions = useMemo(
    () =>
      captainActive
        ? captainCrewDecisions({
            captainTask: task,
            localRuntimeId,
            localComputerName,
            localProfileId,
            localSnapshot: fleetSnapshot,
            fleetSources: crewSources,
          })
        : [],
    [
      captainActive,
      task,
      localRuntimeId,
      localComputerName,
      localProfileId,
      fleetSnapshot,
      crewSources,
    ],
  )
  const hasCrewActivity =
    captainActive &&
    (crewDecisions.length > 0 ||
      (captainRoster?.counts.crewRunning ?? 0) > 0 ||
      (captainRoster?.counts.watchingTotal ?? 0) > 0)

  const model = useMemo(
    () =>
      buildComposerPillModel({
        question: hasQuestion
          ? {
              id: firstQuestionId || task.id,
              count: Math.max(questionCount, 1),
              label: uiText('Question'),
              targeted: Boolean(questionId),
            }
          : null,
        secureInput: hasSecureInput
          ? {
              id: firstSecureInputId || task.id,
              count: secureInputCount,
              label: uiText('Needs input'),
            }
          : null,
        approval: hasApproval
          ? {
              id: firstApprovalId || task.id,
              count: Math.max(totalApprovals, 1),
              label: uiText('Permission request'),
              targeted: Boolean(approvalId),
            }
          : null,
        plan: planPending
          ? {
              id: `${task.id}:${planSteps.length}`,
              stepCount: planSteps.length,
              label: uiText('Plan'),
            }
          : null,
        crew: hasCrewActivity
          ? {
              id: `${task.id}:crew:${crewDecisions[0]?.requestId ?? captainRoster?.counts.crewRunning ?? 0}:${captainRoster?.counts.watchingTotal ?? 0}`,
              running: captainRoster?.counts.crewRunning ?? 0,
              needsInput: crewDecisions.length,
              total:
                (captainRoster?.counts.crewTotal ?? 0) + (captainRoster?.counts.watchingTotal ?? 0),
              label: crewDecisions.length > 0 ? uiText('Crew needs you') : uiText('Crew'),
            }
          : null,
        status: isRunning
          ? {
              id: task.activeRunId ?? runningTurn?.id ?? task.id,
              label: startup ? uiText(startup) : uiText('Working'),
              startedAtMs: startedAtMs && Number.isFinite(startedAtMs) ? startedAtMs : null,
              detail: activeChecklistItem,
            }
          : null,
        checklist: summary
          ? {
              id: task.id,
              completed: summary.completed,
              total: summary.total,
              unfinished: summary.unfinished,
              label: uiText('Checklist'),
            }
          : null,
        queue:
          queueCount > 0
            ? {
                id: task.id,
                count: queueCount,
                pausedCount,
                label: uiText('Queue'),
              }
            : null,
        goal: goal
          ? {
              id: `${task.id}:${goal.sessionId}`,
              status: goal.status,
              rounds: goal.rounds,
              label: uiText('Goal'),
            }
          : null,
      }),
    [
      hasQuestion,
      firstQuestionId,
      questionCount,
      questionId,
      hasSecureInput,
      firstSecureInputId,
      secureInputCount,
      hasApproval,
      firstApprovalId,
      totalApprovals,
      approvalId,
      planPending,
      planSteps.length,
      isRunning,
      task.id,
      task.activeRunId,
      runningTurn?.id,
      startup,
      startedAtMs,
      activeChecklistItem,
      summary,
      queueCount,
      pausedCount,
      goal,
      hasCrewActivity,
      crewDecisions,
      captainRoster,
      uiText,
    ],
  )

  const face = model.face
  const open = resolveComposerPillOpen(model, toggle)

  const activeEntry = useMemo(() => {
    if (!face) return null
    if (selectedKind) {
      const picked = model.entries.find((entry) => entry.kind === selectedKind && entry.expandable)
      if (picked) return picked
    }
    if (face.expandable) return face
    return model.secondary.find((entry) => entry.expandable) ?? face
  }, [face, model.entries, model.secondary, selectedKind])

  const prevFaceId = useRef<string | null>(null)
  useEffect(() => {
    const nextId = face?.id ?? null
    if (prevFaceId.current !== nextId) {
      prevFaceId.current = nextId
      setSelectedKind(null)
    }
  }, [face?.id])

  const closesOnOutside = Boolean(open && face?.closesOnOutsidePress)
  useEffect(() => {
    if (!closesOnOutside || !face) return
    let startedInside = false
    const isExemptTarget = (target: EventTarget | null) =>
      target instanceof Element &&
      Boolean(
        frameRef.current?.contains(target) ||
        target.closest('[role="listbox"], [role="dialog"], [role="menu"]'),
      )
    const handlePointerDown = (event: PointerEvent) => {
      startedInside =
        isExemptTarget(event.target) ||
        Boolean(frameRef.current && event.composedPath().includes(frameRef.current))
    }
    const handleClick = (event: MouseEvent) => {
      const inside =
        startedInside ||
        isExemptTarget(event.target) ||
        Boolean(frameRef.current && event.composedPath().includes(frameRef.current))
      startedInside = false
      if (inside) return
      setToggle({ key: face.id, open: false })
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (
        (event.target instanceof Element &&
          event.target.closest('[role="listbox"], [role="dialog"], [role="menu"]')) ||
        document.querySelector(
          '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]',
        )
      )
        return
      event.preventDefault()
      setToggle({ key: face.id, open: false })
    }
    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('click', handleClick)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('click', handleClick)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [closesOnOutside, face])

  // Keep TaskQuestions mounted even when nothing else is active so RecoveredAnswers can render.
  if (!face) {
    return onUseDraft ? (
      <TaskQuestions
        taskId={task.id}
        questionId={questionId}
        questionNavigation={questionNavigation}
        onUseDraft={onUseDraft}
      />
    ) : null
  }

  const expandableEntries = model.entries.filter((entry) => entry.expandable)
  const wide = Boolean(
    activeEntry &&
    (activeEntry.kind === 'question' ||
      activeEntry.kind === 'secure-input' ||
      activeEntry.kind === 'approval' ||
      activeEntry.kind === 'plan' ||
      (activeEntry.kind === 'crew' && crewDecisions.length > 0)),
  )
  const toggleOpen = () => {
    if (!model.expandable) return
    setToggle({ key: face.id, open: !open })
  }

  const showQuestionPanel = open && activeEntry?.kind === 'question'
  const showSecureInputPanel = open && activeEntry?.kind === 'secure-input'
  const showApprovalPanel = open && activeEntry?.kind === 'approval'
  const showPlanPanel = open && activeEntry?.kind === 'plan'
  const showStatusPanel = open && activeEntry?.kind === 'status'
  const showChecklistPanel = open && activeEntry?.kind === 'checklist'
  const showQueuePanel = open && activeEntry?.kind === 'queue'
  const showGoalPanel = open && activeEntry?.kind === 'goal'
  const showCrewPanel = open && activeEntry?.kind === 'crew'

  return (
    <div className="studio-composer-activity-anchor">
      <section
        ref={frameRef}
        aria-label={uiText('Composer activity')}
        data-expanded={open ? 'true' : 'false'}
        data-wide={wide ? 'true' : 'false'}
        className="studio-composer-activity text-control"
      >
        {queueCount > 0 && (
          <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
            {`${queueCount} queued ${queueCount === 1 ? 'message' : 'messages'}${pausedCount ? `, ${pausedCount} paused` : ''}`}
          </span>
        )}

        {open && expandableEntries.length > 1 && (
          <div
            role="tablist"
            aria-label={uiText('Composer activity')}
            className="studio-composer-activity-tabs"
          >
            {expandableEntries.map((entry) => {
              const isSelected = activeEntry?.kind === entry.kind
              return (
                <button
                  key={entry.kind}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className="studio-composer-activity-tab"
                  onClick={() => setSelectedKind(entry.kind)}
                >
                  <PillEntryIcon entry={entry} paused={pausedCount > 0} />
                  <span>{entry.label}</span>
                  {entry.badge && <span className="tabular-nums opacity-75">{entry.badge}</span>}
                </button>
              )
            })}
          </div>
        )}

        {model.expandable && (
          <div
            id={panelId}
            hidden={!open}
            data-self-scroll={
              showQuestionPanel || (showApprovalPanel && totalApprovals === 1) ? 'true' : undefined
            }
            className={`studio-composer-activity-panel ${showQueuePanel || showQuestionPanel ? 'p-0' : ''}`}
          >
            {/* Keep blocking forms mounted while collapsed so partial answers and edits persist. */}
            {onUseDraft && (hasQuestion || showQuestionPanel) && (
              <div hidden={!showQuestionPanel}>
                <TaskQuestions
                  taskId={task.id}
                  questionId={questionId}
                  questionNavigation={questionNavigation}
                  onUseDraft={onUseDraft}
                  embedded
                />
              </div>
            )}
            {hasSecureInput && (
              <div hidden={!showSecureInputPanel}>
                <TaskSecureInputs taskId={task.id} embedded />
              </div>
            )}
            {hasApproval && (
              <div hidden={!showApprovalPanel}>
                <RunControls task={task} approvalId={approvalId} mode="approvals-only" embedded />
              </div>
            )}
            {planPending && (
              <div hidden={!showPlanPanel}>
                <PlanApproval task={task} embedded />
              </div>
            )}
            {showStatusPanel && activeEntry?.detail && (
              <div className="flex items-start gap-2 text-xs text-muted-foreground">
                <ListChecks aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 break-words text-foreground">
                  {activeEntry.detail}
                </span>
              </div>
            )}
            {summary && (
              <div hidden={!showChecklistPanel}>
                <NativeTodos
                  key={task.id}
                  task={task}
                  embedded
                  clearDisabled={!connected}
                  onClear={(expectedItems) =>
                    request(
                      '/api/tasks/checklist/clear',
                      { id: task.id, expectedItems },
                      responses.ok,
                    )
                  }
                />
              </div>
            )}
            {queueCount > 0 && (
              <div hidden={!showQueuePanel}>
                <MessageQueue task={task} pending={pending} onSteer={onSteer} embedded />
              </div>
            )}
            {goal && (
              <div hidden={!showGoalPanel}>
                <NativeGoal key={`${task.id}:${task.sessionId}`} task={task} embedded />
              </div>
            )}
            {hasCrewActivity && (
              <div hidden={!showCrewPanel} className="space-y-2">
                {crewDecisions.length > 0 ? (
                  <CaptainDecisionList decisions={crewDecisions} sources={sources} embedded />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {captainRoster?.counts.crewRunning ?? 0} {uiText('crew running')} ·{' '}
                    {captainRoster?.counts.watchingTotal ?? 0} {uiText('watching')}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          className="studio-composer-activity-face"
          disabled={!model.expandable}
          aria-expanded={model.expandable ? open : undefined}
          aria-controls={model.expandable ? panelId : undefined}
          aria-label={
            model.expandable
              ? open
                ? uiText('Collapse composer activity')
                : uiText('Expand composer activity')
              : face.label
          }
          onClick={toggleOpen}
        >
          <PillEntryIcon entry={face} paused={pausedCount > 0} />
          <span className="max-w-56 truncate">{face.label}</span>
          {face.badge && (
            <span className="shrink-0 tabular-nums text-muted-foreground">{face.badge}</span>
          )}
          {face.kind === 'status' && startedAtMs && Number.isFinite(startedAtMs) && (
            <PillElapsed startedAtMs={startedAtMs} />
          )}
          {!open && model.suffix && (
            <span className="flex min-w-0 items-center gap-1 truncate text-muted-foreground">
              <span aria-hidden="true">·</span>
              <span className="truncate">{model.suffix.label}</span>
              {model.suffix.badge && (
                <span className="shrink-0 tabular-nums">{model.suffix.badge}</span>
              )}
            </span>
          )}
          {model.expandable && (
            <span className="ml-auto flex shrink-0 items-center text-muted-foreground">
              {open ? (
                <ChevronDown aria-hidden="true" className="size-3.5" />
              ) : (
                <ChevronUp aria-hidden="true" className="size-3.5" />
              )}
            </span>
          )}
        </button>
      </section>
    </div>
  )
}
