import { designTokens } from '@dovo/design'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  useWindowDimensions,
  View,
} from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { useLocalSearchParams } from 'expo-router'
import {
  buildComposerPillModel,
  formatComposerPillElapsed,
  resolveComposerPillOpen,
  type ComposerPillEntry,
  type ComposerPillKind,
  type ComposerPillToggle,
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
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/provider'
import { useRuntime } from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { mobileCrewSourcesFromRuntime } from '../captains/captain-crew-panel'
import { CaptainDecisionList } from '../captains/captain-decision-list'
import { useForegroundInterval } from '../../runtime/state/app-active'
import { usePowerConstrained } from '../../runtime/state/power'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { Surface } from '../../ui/layout/surface'
import { touchTarget } from '../../ui/touch-target'
import { useTheme } from '../../ui/theme'
import { NativeTodos } from '../conversation/components/native-todos'
import { PlanApproval } from '../conversation/components/plan-approval'
import { useTaskConversation } from '../conversation/state/provider'
import { TaskApprovals } from '../detail/approvals'
import { InlineThreadInputContext } from '../detail/inline-thread-input'
import { TaskQuestions } from '../detail/task-questions'
import { TaskSecureInputs } from '../detail/task-secure-inputs'
import { ActivityIconColumn, COMPOSER_PADDING } from './composer-columns'
import { MessageQueue } from './message-queue'
import { NativeGoal } from './native-goal'
import { pendingQueue } from './pending-send'

function MobilePillElapsed({ startedAtMs }: { startedAtMs: number }) {
  const { colors, styles } = useTheme()
  const powerConstrained = usePowerConstrained()
  const [now, setNow] = useState(() => Date.now())
  const elapsedMs = Math.max(0, now - startedAtMs)
  useForegroundInterval(
    () => setNow(Date.now()),
    powerConstrained || elapsedMs >= 60_000 ? 15_000 : 1000,
  )
  return (
    <Text
      numberOfLines={1}
      style={[
        styles.muted,
        {
          fontSize: 12,
          lineHeight: 16,
          fontVariant: ['tabular-nums'],
          color: colors.muted,
          flexShrink: 0,
        },
      ]}
    >
      {formatComposerPillElapsed(now - startedAtMs)}
    </Text>
  )
}

function MobilePillIcon({ entry, paused }: { entry: ComposerPillEntry; paused?: boolean }) {
  const { colors } = useTheme()
  switch (entry.kind) {
    case 'question':
      return <Icon name="chat" size={14} color={colors.warning} />
    case 'secure-input':
      return <Icon name="lock" size={14} color={colors.warning} />
    case 'approval':
      return <Icon name="error" size={14} color={colors.warning} />
    case 'plan':
      return <Icon name="fileText" size={14} color={colors.accent} />
    case 'status':
      return (
        <ActivityIndicator
          accessibilityLabel={entry.label}
          size="small"
          color={colors.muted}
          style={{ transform: [{ scale: 0.72 }] }}
        />
      )
    case 'checklist':
      return (
        <Icon
          name={entry.tone === 'warning' ? 'error' : 'checklist'}
          size={14}
          color={entry.tone === 'warning' ? colors.warning : colors.muted}
        />
      )
    case 'queue':
      return (
        <Icon
          name={paused ? 'pause' : 'queue'}
          size={14}
          color={paused ? colors.warning : colors.muted}
        />
      )
    case 'goal':
      return (
        <Icon
          name="star"
          size={14}
          color={entry.tone === 'warning' ? colors.warning : colors.muted}
        />
      )
    case 'crew':
      return (
        <Icon
          name="agents"
          size={14}
          color={entry.tone === 'warning' ? colors.warning : colors.accent}
        />
      )
  }
}

export function ComposerActivity({
  task,
  attached = false,
  questionId: propQuestionId,
  secureInputActive = true,
}: {
  task: Task
  /** Sits on the composer and takes its width, instead of standing alone in the thread. */
  attached?: boolean
  questionId?: string
  secureInputActive?: boolean
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const { height: windowHeight } = useWindowDimensions()
  const { actions } = useTaskConversation()
  const route = useLocalSearchParams<{ approvalId?: string }>()
  const inline = useContext(InlineThreadInputContext)
  const questionId = inline ? inline.questionId : propQuestionId
  const approvalId = inline ? inline.approvalId : route.approvalId

  const [toggle, setToggle] = useState<ComposerPillToggle | null>(null)
  const [selectedKind, setSelectedKind] = useState<ComposerPillKind | null>(null)
  const [keyboardHeight, setKeyboardHeight] = useState(0)
  useEffect(() => {
    if (typeof Keyboard.addListener !== 'function') return
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates?.height ?? 0)
    })
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0))
    return () => {
      showSub?.remove()
      hideSub?.remove()
    }
  }, [])

  const {
    call,
    connected,
    firstQuestionId,
    questionCount,
    firstSecureInputId,
    secureInputCount,
    firstApprovalId,
    approvalCount,
  } = useSelectedRuntime(runtimeProvider, (runtime: Runtime) => {
    const snap = runtime.snapshot
    const tasks = snap?.workspace.tasks ?? []
    const visibleQuestions = snap?.questions.length
      ? snap.questions.filter((item) => taskInputVisible(tasks, task.id, item))
      : []
    const targetedQuestion = questionId
      ? visibleQuestions.find((item) => item.id === questionId)
      : (visibleQuestions.find((item) => item.prompt.blocking !== false) ?? visibleQuestions[0])
    const visibleSecureInputs =
      secureInputActive && snap?.secureInputs?.length
        ? snap.secureInputs.filter((item) => taskInputVisible(tasks, task.id, item))
        : []
    const visibleApprovals = snap?.approvals?.length
      ? snap.approvals.filter((item) => taskInputVisible(tasks, task.id, item))
      : []
    const targetedApproval = approvalId
      ? visibleApprovals.find((item) => item.id === approvalId)
      : visibleApprovals[0]
    return {
      call: runtime.call,
      connected: runtime.connected,
      firstQuestionId: targetedQuestion?.id ?? (questionId || ''),
      questionCount: visibleQuestions.length,
      firstSecureInputId: visibleSecureInputs[0]?.id ?? '',
      secureInputCount: visibleSecureInputs.length,
      firstApprovalId: targetedApproval?.id ?? (approvalId || ''),
      approvalCount: visibleApprovals.length,
    }
  })

  const remoteInputCount = !approvalId ? taskRemoteHumanInputs(task).length : 0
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
  const queue = pendingQueue(task, actions.pendingMessages)
  const queueCount = queue.length
  const pausedCount = task.queuePaused
    ? queueCount
    : queue.filter((message) => message.paused).length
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

  const runtime = useRuntime()
  const captainActive = isCaptain(task)
  const crewContext = useMemo(
    () => (captainActive ? mobileCrewSourcesFromRuntime(runtime) : null),
    [captainActive, runtime],
  )
  const captainRoster = useMemo(
    () =>
      captainActive && crewContext
        ? captainCrewMembers({
            captainTask: task,
            localRuntimeId: crewContext.localRuntimeId,
            localComputerName: crewContext.localComputerName,
            localProfileId: crewContext.localProfileId,
            localSnapshot: runtime.snapshot,
            fleetSources: crewContext.fleetSources,
          })
        : null,
    [captainActive, crewContext, task, runtime.snapshot],
  )
  const crewDecisions = useMemo(
    () =>
      captainActive && crewContext
        ? captainCrewDecisions({
            captainTask: task,
            localRuntimeId: crewContext.localRuntimeId,
            localComputerName: crewContext.localComputerName,
            localProfileId: crewContext.localProfileId,
            localSnapshot: runtime.snapshot,
            fleetSources: crewContext.fleetSources,
          })
        : [],
    [captainActive, crewContext, task, runtime.snapshot],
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

  if (!face) {
    return <TaskQuestions taskId={task.id} questionId={questionId} />
  }

  const expandableEntries = model.entries.filter((entry) => entry.expandable)
  const hairline = highContrast ? 1 : 0.5
  const radius = open ? designTokens.radius.composer : touchTarget / 2
  const visibleHeight = Math.max(220, windowHeight - keyboardHeight)
  const maxPanelHeight = Math.min(Math.round(visibleHeight * 0.46), 380)
  const maxQuestionPanelHeight = Math.max(
    220,
    Math.min(Math.round(visibleHeight * 0.68), visibleHeight - 140, 560),
  )

  const showQuestionPanel = open && activeEntry?.kind === 'question'
  const showSecureInputPanel = open && activeEntry?.kind === 'secure-input'
  const showApprovalPanel = open && activeEntry?.kind === 'approval'
  const showPlanPanel = open && activeEntry?.kind === 'plan'
  const showStatusPanel = open && activeEntry?.kind === 'status'
  const showChecklistPanel = open && activeEntry?.kind === 'checklist'
  const showQueuePanel = open && activeEntry?.kind === 'queue'
  const showGoalPanel = open && activeEntry?.kind === 'goal'
  const showCrewPanel = open && activeEntry?.kind === 'crew'
  // These panels are lists with an icon column, which runs to the edge of the card.
  const lined = showStatusPanel || showChecklistPanel || showQueuePanel

  const faceIcon = <MobilePillIcon entry={face} paused={pausedCount > 0} />
  const chevron = (
    <View style={{ transform: [{ rotate: open ? '0deg' : '180deg' }], flexShrink: 0 }}>
      <Icon name="down" size={14} color={colors.muted} />
    </View>
  )

  return (
    <View
      pointerEvents="box-none"
      accessibilityLabel={uiText('Composer activity')}
      style={{
        alignItems: 'center',
        paddingHorizontal: attached ? 0 : 12,
        marginBottom: 8,
      }}
    >
      <Surface
        testID="Composer activity card"
        glass
        interactive={!open}
        borderRadius={radius}
        style={{
          width: open ? '100%' : undefined,
          maxWidth: '100%',
          borderRadius: radius,
          borderWidth: hairline,
          borderColor: colors.border,
          overflow: 'hidden',
        }}
      >
        {open && expandableEntries.length > 1 && (
          <ScrollView
            horizontal
            persistentScrollbar={false}
            contentContainerStyle={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 10,
            }}
            style={{
              flexGrow: 0,
              borderBottomWidth: hairline,
              borderBottomColor: colors.border,
            }}
          >
            {expandableEntries.map((entry) => {
              const selected = activeEntry?.kind === entry.kind
              return (
                <Pressable
                  key={entry.kind}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => setSelectedKind(entry.kind)}
                  style={({ pressed }) => ({
                    minHeight: touchTarget,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    paddingHorizontal: 9,
                    borderRadius: 999,
                    backgroundColor: pressed || selected ? colors.selection : 'transparent',
                  })}
                >
                  <MobilePillIcon entry={entry} paused={pausedCount > 0} />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.muted,
                      {
                        fontSize: 12,
                        fontWeight: '500',
                        color: selected ? colors.text : colors.muted,
                      },
                    ]}
                  >
                    {entry.label}
                  </Text>
                  {entry.badge ? (
                    <Text
                      style={[
                        styles.muted,
                        {
                          fontSize: 12,
                          fontVariant: ['tabular-nums'],
                          color: colors.muted,
                        },
                      ]}
                    >
                      {entry.badge}
                    </Text>
                  ) : null}
                </Pressable>
              )
            })}
          </ScrollView>
        )}

        {model.expandable && (
          <View
            style={{
              display: open ? 'flex' : 'none',
              maxHeight: showQuestionPanel ? maxQuestionPanelHeight : maxPanelHeight,
              flexShrink: 1,
              overflow: 'hidden',
              borderBottomWidth: hairline,
              borderBottomColor: colors.border,
            }}
          >
            {/* QuestionForm and MessageQueue own their single internal ScrollView so mobile never nests scrollbars. */}
            {(hasQuestion || showQuestionPanel) && (
              <View
                style={{
                  display: showQuestionPanel ? 'flex' : 'none',
                  flexShrink: 1,
                  minHeight: 0,
                }}
              >
                <TaskQuestions taskId={task.id} questionId={questionId} embedded />
              </View>
            )}
            {queueCount > 0 && (
              <View style={{ display: showQueuePanel ? 'flex' : 'none' }}>
                <MessageQueue task={task} visible={showQueuePanel} />
              </View>
            )}
            <ScrollView
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              style={showQuestionPanel || showQueuePanel ? { display: 'none' } : undefined}
              contentContainerStyle={lined ? undefined : { padding: 10, gap: 8 }}
            >
              {/* Keep blocking forms mounted while collapsed so partial answers and edits persist. */}
              {hasSecureInput && (
                <View style={{ display: showSecureInputPanel ? 'flex' : 'none' }}>
                  <TaskSecureInputs taskId={task.id} />
                </View>
              )}
              {hasApproval && (
                <View style={{ display: showApprovalPanel ? 'flex' : 'none' }}>
                  <TaskApprovals taskId={task.id} embedded />
                </View>
              )}
              {planPending && (
                <View style={{ display: showPlanPanel ? 'flex' : 'none' }}>
                  <PlanApproval task={task} embedded />
                </View>
              )}
              {showStatusPanel && activeEntry?.detail ? (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    paddingVertical: 10,
                    paddingLeft: COMPOSER_PADDING,
                    paddingRight: 14,
                  }}
                >
                  <ActivityIconColumn>
                    <Icon name="checklist" size={14} color={colors.muted} />
                  </ActivityIconColumn>
                  <Text style={[styles.text, { flex: 1, fontSize: 13, lineHeight: 18 }]}>
                    {activeEntry.detail}
                  </Text>
                </View>
              ) : null}
              {summary && (
                <View style={{ display: showChecklistPanel ? 'flex' : 'none' }}>
                  <NativeTodos
                    key={task.id}
                    task={task}
                    embedded
                    clearDisabled={!connected}
                    onClear={(expectedItems) =>
                      call(
                        '/api/tasks/checklist/clear',
                        { id: task.id, expectedItems },
                        responses.ok,
                      )
                    }
                  />
                </View>
              )}
              {goal && (
                <View style={{ display: showGoalPanel ? 'flex' : 'none' }}>
                  <NativeGoal key={`${task.id}:${task.sessionId}`} task={task} embedded />
                </View>
              )}
              {hasCrewActivity && (
                <View style={{ display: showCrewPanel ? 'flex' : 'none' }}>
                  {crewDecisions.length > 0 ? (
                    <CaptainDecisionList decisions={crewDecisions} embedded />
                  ) : (
                    <Text style={styles.muted}>
                      {captainRoster?.counts.crewRunning ?? 0} {uiText('crew running')} ·{' '}
                      {captainRoster?.counts.watchingTotal ?? 0} {uiText('watching')}
                    </Text>
                  )}
                </View>
              )}
            </ScrollView>
          </View>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            model.expandable
              ? open
                ? uiText('Collapse composer activity')
                : uiText('Expand composer activity')
              : face.label
          }
          accessibilityState={model.expandable ? { expanded: open } : undefined}
          disabled={!model.expandable}
          onPress={() => {
            if (!model.expandable) return
            setToggle({ key: face.id, open: !open })
          }}
          style={({ pressed }) => ({
            minHeight: touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: open ? COMPOSER_PADDING : 14,
            gap: open ? 0 : 7,
            backgroundColor: pressed && model.expandable ? colors.selection : 'transparent',
          })}
        >
          {open ? <ActivityIconColumn>{faceIcon}</ActivityIconColumn> : faceIcon}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 7,
              flexGrow: open ? 1 : 0,
              flexShrink: 1,
              minWidth: 0,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                fontSize: 13,
                lineHeight: 18,
                fontWeight: '600',
                color: colors.text,
                flexShrink: 1,
              }}
            >
              {face.label}
            </Text>
            {face.badge ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.muted,
                  {
                    fontSize: 12,
                    lineHeight: 16,
                    fontVariant: ['tabular-nums'],
                    color: face.tone === 'warning' ? colors.warning : colors.muted,
                    flexShrink: 0,
                  },
                ]}
              >
                {face.badge}
              </Text>
            ) : null}
            {face.kind === 'status' && startedAtMs && Number.isFinite(startedAtMs) ? (
              <MobilePillElapsed startedAtMs={startedAtMs} />
            ) : null}
            {!open && model.suffix ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.muted,
                  {
                    fontSize: 12,
                    lineHeight: 16,
                    fontVariant: ['tabular-nums'],
                    color: colors.muted,
                    flexShrink: 1,
                  },
                ]}
              >
                {model.suffix.badge
                  ? `· ${model.suffix.label} ${model.suffix.badge}`
                  : `· ${model.suffix.label}`}
              </Text>
            ) : null}
          </View>
          {model.expandable &&
            (open ? <ActivityIconColumn>{chevron}</ActivityIconColumn> : chevron)}
        </Pressable>
      </Surface>
    </View>
  )
}
