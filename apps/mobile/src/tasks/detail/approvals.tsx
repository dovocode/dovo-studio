import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { router, useLocalSearchParams } from 'expo-router'
import { InlineThreadInputContext } from './inline-thread-input'
import { useForegroundInterval } from '../../runtime/state/app-active'
import { useOperationGuard } from '../../runtime/state/use-operation-guard'
import {
  runtimeComputerName,
  activitySchema,
  approvalActions,
  approvalRemainingMs,
  classifyApprovalFromDetail,
  formatApprovalCountdown,
  isDirector,
  taskFamilyIds,
  taskInputOwner,
  taskRemoteHumanInputs,
  type EditableApprovalField,
} from '@dovo/protocol'
import { isComposerActivityInputVisible } from '../directors/director-api'
import { Pressable, TextInput, useWindowDimensions, View } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { taskHref } from '../../shell/task-route'
import { Effect } from 'effect'
import { Text } from '../../ui/content/text'
import { responses } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useRuntimeLiveRef, useSelectedRuntime } from '../../runtime/connection/selector'
import { Action } from '../../ui/controls/action'
import { copyText } from '../../ui/content/clipboard'
import { triggerImpactHaptic, triggerNotificationHaptic } from '../../ui/haptics'
import { withOutcomeHaptic } from '../../ui/outcome-haptic'
import { useTheme } from '../../ui/theme'
import { useAction } from '../../ui/controls/use-action'
import { ApprovalDetails } from './approval-details'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  clampApprovalStepperIndex,
  shouldTriggerUrgentApprovalHaptic,
} from '../../screens/mobile-refinements'
import { clientScopeKey, runClientEffect } from '@dovo/client-runtime'
import {
  recordedApprovalOutcome,
  selectTaskApprovals,
  type RecordedApprovalOutcome,
} from './approval-selection'
import { useConversationSelector } from '../conversation/state/provider'
import { NotificationInputView } from '../../notifications/viewport-view'
import { remoteInputHref } from '../../notifications/target'
const editableApprovalKeys = [
  'command',
  'path',
  'url',
  'query',
  'branch',
  'recipient',
  'channel',
] as const

function extractEditableFields(detail: string): EditableApprovalField[] {
  try {
    const parsed = JSON.parse(detail) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
    return editableApprovalKeys
      .filter(
        (key) =>
          typeof parsed[key] === 'string' ||
          typeof parsed[key] === 'boolean' ||
          typeof parsed[key] === 'number',
      )
      .map((key) => ({
        key,
        label: key,
        kind:
          typeof parsed[key] === 'boolean'
            ? ('boolean' as const)
            : typeof parsed[key] === 'number'
              ? ('number' as const)
              : ('string' as const),
        value: parsed[key] as string | boolean | number,
      }))
  } catch {
    return []
  }
}

export function TaskApprovals({
  taskId,
  embedded = false,
}: {
  taskId: string
  embedded?: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, styles, typography } = useTheme()

  const route = useLocalSearchParams<{ approvalId?: string }>()
  const inline = useContext(InlineThreadInputContext)
  const approvalId = inline ? inline.approvalId : route.approvalId
  const {
    connected,
    profile,
    connection,
    readEffect,
    callEffect,
    runtimeId,
    computerName,
    hasTask,
    actionApprovalsSupported,
    editableApprovalArgsSupported,
    atomicEditApproveSupported,
    approvalsKey,
    remoteInputsKey,
    familyKey,
  } = useSelectedRuntime(runtimeProvider, (runtime) => {
    const snap = runtime.snapshot
    const tasks = snap?.workspace.tasks ?? []
    const foundTask = tasks.find((item) => item.id === taskId)
    const visibleApprovals = snap?.approvals.length
      ? selectTaskApprovals(
          snap.approvals.filter((item) =>
            isComposerActivityInputVisible(snap, foundTask, item, taskId),
          ),
          approvalId,
        )
      : []
    const remote =
      !approvalId && foundTask && !isDirector(foundTask) ? taskRemoteHumanInputs(foundTask) : []
    const needFamily = !!approvalId && !visibleApprovals.length && !!foundTask
    return {
      connected: runtime.connected,
      profile: runtime.profile,
      connection: runtime.connection,
      readEffect: runtime.readEffect,
      callEffect: runtime.callEffect,
      runtimeId: snap?.runtimeId,
      computerName: visibleApprovals.length
        ? runtimeComputerName({ profile: runtime.profile, snapshot: snap })
        : '',
      hasTask: !!foundTask,
      actionApprovalsSupported:
        visibleApprovals.length > 0 && snap?.actionApprovalsSupported === true,
      editableApprovalArgsSupported:
        visibleApprovals.length > 0 && snap?.editableApprovalArgsSupported === true,
      atomicEditApproveSupported:
        visibleApprovals.length > 0 && snap?.atomicEditApproveSupported === true,
      approvalsKey: visibleApprovals.length
        ? visibleApprovals
            .map(
              (item) =>
                `${item.id}:${item.taskId}:${item.title}:${item.editable ? '1' : '0'}:${item.expiresAt ?? ''}:${item.taskId !== taskId ? (tasks.find((child) => child.id === item.taskId)?.title ?? '') : ''}`,
            )
            .join('\0')
        : '',
      remoteInputsKey: remote.length
        ? remote.map((input) => `${input.runtimeIdentity}:${input.id}:${input.title}`).join('\0')
        : '',
      familyKey: needFamily ? JSON.stringify([...taskFamilyIds(tasks, taskId)]) : '',
    }
  })
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const { height: windowHeight } = useWindowDimensions()
  const approvalDetailMaxHeight = Math.max(140, Math.min(260, Math.round(windowHeight * 0.32)))
  const { busy, error, act } = useAction()
  const scope = JSON.stringify([
    profile?.id,
    clientScopeKey(connection),
    runtimeId,
    taskId,
    approvalId,
  ])
  const current = useOperationGuard(scope)
  const visible = useConversationSelector((conversation) => conversation.visible)
  const snapshot = runtimeRef.current.snapshot
  const approvals = useMemo(() => {
    if (!approvalsKey || !snapshot?.approvals.length) return []
    const foundTask = snapshot.workspace.tasks.find((item) => item.id === taskId)
    return selectTaskApprovals(
      snapshot.approvals.filter((item) =>
        isComposerActivityInputVisible(snapshot, foundTask, item, taskId),
      ),
      approvalId,
    )
  }, [approvalsKey, snapshot, taskId, approvalId])
  const [attempt, setAttempt] = useState(0)
  const [receipt, setReceipt] = useState<{
    scope: string
    attempt: number
    outcome?: RecordedApprovalOutcome
    failed?: true
  }>()
  const result = receipt?.scope === scope && receipt.attempt === attempt ? receipt : undefined
  const outcome = result?.outcome
  // The runtime records an approval under the thread that asked. A child's approval opened from
  // its parent is in the child's scope, so match the exact ID anywhere in the visible family.
  const lookup = hasTask && !!approvalId && !approvals.length && connected && visible && !outcome
  useEffect(() => {
    if (!lookup || !approvalId) return
    const controller = new AbortController()
    setReceipt(undefined)
    let familyIds: string[] = [taskId]
    if (familyKey) {
      try {
        const parsed: unknown = JSON.parse(familyKey)
        if (Array.isArray(parsed))
          familyIds = parsed.filter((id): id is string => typeof id === 'string')
      } catch {
        familyIds = [taskId]
      }
    }
    void runClientEffect(
      readEffect('/api/activity', { kind: 'approval', query: approvalId }, activitySchema),
      controller.signal,
    ).then(
      ({ events }) => {
        if (!controller.signal.aborted)
          setReceipt({
            scope,
            attempt,
            outcome: recordedApprovalOutcome(events, new Set(familyIds), approvalId),
          })
      },
      () => {
        if (!controller.signal.aborted) setReceipt({ scope, attempt, failed: true })
      },
    )
    return () => controller.abort()
  }, [lookup, approvalId, familyKey, scope, attempt, readEffect, taskId])
  const decision = outcome && 'decision' in outcome ? outcome.decision : undefined
  const ended = outcome && 'ended' in outcome ? outcome.ended : undefined
  const decisionLabel =
    ended === 'withdrawn'
      ? uiText('This approval request was withdrawn, or its turn ended. No decision was recorded.')
      : ended === 'expired'
        ? uiText('This approval expired. No decision was recorded.')
        : ended === 'access-changed'
          ? uiText('Access changed, so this approval expired. No decision was recorded.')
          : ended === 'cancelled'
            ? uiText('This approval was cancelled. No decision was recorded.')
            : ended === 'other'
              ? uiText('This approval ended without a decision.')
              : decision === 'deny'
                ? uiText('Recorded decision: Not approved')
                : decision === 'approve'
                  ? uiText('Recorded decision: Approved once')
                  : decision === 'session'
                    ? uiText('Recorded decision: Approved for this session')
                    : decision === 'always'
                      ? uiText('Recorded decision: Always allowed')
                      : undefined
  const receiptStatus =
    decisionLabel ??
    (!connected
      ? uiText('Reconnect to check this approval.')
      : !result
        ? uiText('Checking decision…')
        : result.failed
          ? uiText('Could not check this approval.')
          : uiText('This approval has already been resolved or is no longer pending.'))
  const task =
    remoteInputsKey && snapshot ? snapshot.workspace.tasks.find((t) => t.id === taskId) : undefined
  const remoteInputs = !approvalId && task && !isDirector(task) ? taskRemoteHumanInputs(task) : []
  const pendingCount = approvals.length + remoteInputs.length
  const [editingApprovalId, setEditingApprovalId] = useState<string | null>(null)
  const [draftValues, setDraftValues] = useState<Record<string, Record<string, string | boolean>>>(
    {},
  )
  const clearDraft = (id: string) => {
    setEditingApprovalId((prev) => (prev === id ? null : prev))
    setDraftValues((prev) => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }
  const hasApprovalCountdown = approvals.some((item) => Boolean(item.expiresAt))
  const [countdownNow, setCountdownNow] = useState(() => Date.now())
  const hasUrgentCountdown = approvals.some((item) => {
    const remaining = approvalRemainingMs(item, countdownNow)
    return remaining !== undefined && remaining > 0 && remaining <= 65_000
  })
  useForegroundInterval(
    () => setCountdownNow(Date.now()),
    hasApprovalCountdown ? (hasUrgentCountdown ? 1_000 : 15_000) : null,
  )
  const [stepperIndex, setStepperIndex] = useState(0)
  const [showAllApprovals, setShowAllApprovals] = useState(false)
  const [copiedApprovalId, setCopiedApprovalId] = useState<string | null>(null)
  const urgentWarnedRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    for (const item of approvals) {
      const remaining = approvalRemainingMs(item, countdownNow)
      if (shouldTriggerUrgentApprovalHaptic(item.id, remaining, urgentWarnedRef.current)) {
        urgentWarnedRef.current.add(item.id)
        triggerNotificationHaptic('warning')
      }
    }
  }, [approvals, countdownNow])
  useEffect(() => {
    if (!copiedApprovalId) return
    const timer = setTimeout(() => setCopiedApprovalId(null), 1500)
    return () => clearTimeout(timer)
  }, [copiedApprovalId])
  const clampedStepperIndex = clampApprovalStepperIndex(stepperIndex, approvals.length)
  const displayedApprovals =
    approvals.length > 1 && !showAllApprovals
      ? approvals.slice(clampedStepperIndex, clampedStepperIndex + 1)
      : approvals
  return (
    <>
      {pendingCount > 1 && (
        <View style={{ gap: 6 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 6,
            }}
          >
            <Text style={styles.caption}>
              {approvals.length > 1 && !showAllApprovals
                ? uiText('{value0} of {value1}', {
                    value0: clampedStepperIndex + 1,
                    value1: approvals.length,
                  })
                : uiText('{value0} requests waiting', { value0: pendingCount })}
            </Text>
            {approvals.length > 1 && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {!showAllApprovals && (
                  <>
                    <Action
                      compact
                      secondary
                      label={uiText('Previous')}
                      disabled={clampedStepperIndex <= 0}
                      onPress={() =>
                        setStepperIndex((current) =>
                          clampApprovalStepperIndex(current - 1, approvals.length),
                        )
                      }
                    />
                    <Action
                      compact
                      secondary
                      label={uiText('Next')}
                      disabled={clampedStepperIndex >= approvals.length - 1}
                      onPress={() =>
                        setStepperIndex((current) =>
                          clampApprovalStepperIndex(current + 1, approvals.length),
                        )
                      }
                    />
                  </>
                )}
                <Action
                  compact
                  secondary
                  label={
                    showAllApprovals
                      ? uiText('Collapse')
                      : uiText('Show all {count}', { count: approvals.length })
                  }
                  onPress={() => setShowAllApprovals((current) => !current)}
                />
              </View>
            )}
          </View>
        </View>
      )}
      {!!approvalId && !approvals.length && (
        <View style={styles.card}>
          <Text accessibilityLiveRegion="polite" style={styles.text}>
            {receiptStatus}
          </Text>
          {connected && result?.failed && (
            <Action
              secondary
              label={uiText('Retry')}
              onPress={() => setAttempt((current) => current + 1)}
            />
          )}
          <Action
            secondary
            label={uiText('Show pending approvals')}
            onPress={inline?.clearApproval ?? (() => router.setParams({ approvalId: undefined }))}
          />
        </View>
      )}
      {displayedApprovals.map((item) => {
        const actions = approvalActions(item)
        const countdown = formatApprovalCountdown(item, countdownNow)
        const riskClass = actionApprovalsSupported
          ? classifyApprovalFromDetail(item.title, item.detail)
          : undefined
        const editableFields =
          editableApprovalArgsSupported && item.editable ? extractEditableFields(item.detail) : []
        const editingThis = editingApprovalId === item.id && editableFields.length > 0
        const currentDraft = draftValues[item.id] ?? {}
        const childTaskTitle =
          item.taskId !== taskId
            ? (snapshot?.workspace.tasks.find((child) => child.id === item.taskId)?.title ??
              item.taskId)
            : undefined
        const parentTaskTitle =
          snapshot?.workspace.tasks.find((entry) => entry.id === taskId)?.title ?? taskId
        const immediate = actions.filter(
          ({ decision }) => decision === 'approve' || decision === 'deny',
        )
        const scoped = actions.filter(
          ({ decision }) => decision === 'session' || decision === 'always',
        )
        return (
          <NotificationInputView
            key={item.id}
            style={[styles.card, { gap: 10 }]}
            input={
              profile?.id
                ? {
                    runtimeId: profile.id,
                    taskId: item.taskId,
                    ownerTaskId: snapshot
                      ? taskInputOwner(snapshot.workspace.tasks, item.taskId)
                      : undefined,
                    runtimeIdentity: snapshot?.runtimeId,
                    inputId: item.id,
                    inputType: 'approval',
                  }
                : undefined
            }
            enabled={visible && connected && !busy}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 6,
                  flexShrink: 1,
                }}
              >
                <Text
                  style={[
                    styles.text,
                    {
                      fontWeight: '600',
                      flexShrink: 1,
                    },
                  ]}
                >
                  {item.title}
                </Text>
                {riskClass && riskClass !== 'ordinary' && (
                  <Text
                    style={[
                      styles.caption,
                      {
                        fontWeight: '600',
                        textTransform: 'capitalize',
                      },
                    ]}
                  >
                    {riskClass}
                  </Text>
                )}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                {!!item.detail.trim() && (
                  <Action
                    compact
                    variant="ghost"
                    disabled={busy}
                    label={copiedApprovalId === item.id ? uiText('Copied') : uiText('Copy')}
                    onPress={() => {
                      void copyText(item.detail).then(() => setCopiedApprovalId(item.id))
                    }}
                  />
                )}
                {editableFields.length > 0 && (
                  <Action
                    compact
                    variant="ghost"
                    disabled={busy}
                    label={editingThis ? uiText('Hide edits') : uiText('Edit args')}
                    onPress={() => {
                      if (editingThis) {
                        setEditingApprovalId(null)
                        return
                      }
                      setDraftValues((prev) =>
                        prev[item.id]
                          ? prev
                          : {
                              ...prev,
                              [item.id]: Object.fromEntries(
                                editableFields.map((field) => [
                                  field.key,
                                  field.kind === 'boolean'
                                    ? Boolean(field.value)
                                    : String(field.value),
                                ]),
                              ),
                            },
                      )
                      setEditingApprovalId(item.id)
                    }}
                  />
                )}
              </View>
            </View>
            <View style={{ gap: 2 }}>
              <Text style={styles.muted}>
                <InterfaceText
                  values={{
                    value0: computerName || runtimeComputerName({ profile, snapshot }),
                    value1: countdown ? ` · ${countdown.label}` : '',
                  }}
                >
                  {'Permission request · {value0}{value1}'}
                </InterfaceText>
              </Text>
              {childTaskTitle && profile?.id ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Open child thread {value0}', {
                    value0: childTaskTitle,
                  })}
                  onPress={() =>
                    router.push(
                      taskHref(
                        profile.id,
                        item.taskId,
                        undefined,
                        {
                          runtimeId: profile.id,
                          runtimeIdentity: snapshot?.runtimeId,
                          taskId,
                          title: parentTaskTitle,
                        },
                        snapshot?.runtimeId,
                        undefined,
                        item.id,
                      ),
                    )
                  }
                >
                  <Text style={[styles.muted, { textDecorationLine: 'underline' }]}>
                    {uiText(' · For child thread: {value0}', {
                      value0: childTaskTitle,
                    }).replace(/^\s*·\s*/, '')}
                  </Text>
                </Pressable>
              ) : childTaskTitle ? (
                <Text style={styles.muted}>
                  {uiText(' · For child thread: {value0}', {
                    value0: childTaskTitle,
                  }).replace(/^\s*·\s*/, '')}
                </Text>
              ) : null}
            </View>
            {editingThis ? (
              <View style={{ gap: 10 }}>
                <Text style={styles.caption}>
                  {uiText('Review or edit parameters before approving')}
                </Text>
                {editableFields.map((field) => {
                  const rawValue =
                    field.key in currentDraft
                      ? currentDraft[field.key]
                      : field.kind === 'boolean'
                        ? Boolean(field.value)
                        : String(field.value)
                  const textValue = typeof rawValue === 'string' ? rawValue : String(rawValue)
                  const multiline =
                    field.kind === 'string' && (field.key === 'command' || textValue.includes('\n'))
                  return (
                    <View key={field.key} style={{ gap: 4 }}>
                      <Text style={styles.caption}>{field.label}</Text>
                      {field.kind === 'boolean' ? (
                        <Action
                          compact
                          variant="outline"
                          disabled={busy || !connected}
                          label={rawValue ? uiText('Enabled') : uiText('Disabled')}
                          onPress={() =>
                            setDraftValues((prev) => ({
                              ...prev,
                              [item.id]: {
                                ...(prev[item.id] ?? {}),
                                [field.key]: !rawValue,
                              },
                            }))
                          }
                        />
                      ) : (
                        <TextInput
                          accessibilityLabel={field.label}
                          value={textValue}
                          editable={!busy && connected}
                          multiline={multiline}
                          textAlignVertical={multiline ? 'top' : 'center'}
                          keyboardType={field.kind === 'number' ? 'numeric' : 'default'}
                          autoCorrect={false}
                          autoCapitalize="none"
                          spellCheck={false}
                          style={[
                            styles.input,
                            multiline
                              ? { minHeight: 84, fontFamily: typography?.monospaceFontFamily }
                              : { fontFamily: typography?.monospaceFontFamily },
                            { color: colors.text },
                          ]}
                          onChangeText={(nextText) =>
                            setDraftValues((prev) => ({
                              ...prev,
                              [item.id]: {
                                ...(prev[item.id] ?? {}),
                                [field.key]: nextText,
                              },
                            }))
                          }
                        />
                      )}
                    </View>
                  )
                })}
                <View style={styles.row}>
                  <Action
                    label={uiText('Allow with edits')}
                    variant="default"
                    disabled={busy || !connected}
                    onPress={() => {
                      const editedArgs: Record<string, string | boolean | number> = {}
                      for (const field of editableFields) {
                        const raw =
                          field.key in currentDraft ? currentDraft[field.key] : field.value
                        if (field.kind === 'boolean') {
                          editedArgs[field.key] = Boolean(raw)
                        } else if (field.kind === 'number') {
                          const parsed = Number(raw)
                          editedArgs[field.key] = Number.isFinite(parsed)
                            ? parsed
                            : Number(field.value)
                        } else {
                          editedArgs[field.key] = String(raw)
                        }
                      }
                      triggerImpactHaptic()
                      act(() => {
                        if (!current() || !connected) return Effect.void
                        const operation = atomicEditApproveSupported
                          ? callEffect(
                              '/api/approvals/edit-decide',
                              {
                                approvalId: item.id,
                                decision: 'approve',
                                editedArgs,
                                applyDecision: true,
                              },
                              responses.ok,
                            )
                          : callEffect(
                              '/api/approvals/edit-decide',
                              {
                                approvalId: item.id,
                                decision: 'approve',
                                editedArgs,
                              },
                              responses.ok,
                            ).pipe(
                              Effect.flatMap(() =>
                                callEffect(
                                  '/api/approvals',
                                  {
                                    id: item.id,
                                    allow: true,
                                    decision: 'approve',
                                  },
                                  responses.ok,
                                ),
                              ),
                            )
                        return withOutcomeHaptic(
                          operation.pipe(Effect.tap(() => Effect.sync(() => clearDraft(item.id)))),
                        )
                      })
                    }}
                  />
                  <Action
                    label={uiText('Deny')}
                    variant="outline"
                    disabled={busy || !connected}
                    onPress={() => {
                      clearDraft(item.id)
                      triggerImpactHaptic()
                      act(() =>
                        current() && connected
                          ? withOutcomeHaptic(
                              callEffect(
                                '/api/approvals',
                                {
                                  id: item.id,
                                  allow: false,
                                  decision: 'deny',
                                },
                                responses.ok,
                              ),
                            )
                          : Effect.void,
                      )
                    }}
                  />
                </View>
              </View>
            ) : (
              <>
                {embedded ? (
                  <ApprovalDetails key={item.id} detail={item.detail} />
                ) : (
                  <ScrollView
                    style={{ maxHeight: approvalDetailMaxHeight }}
                    nestedScrollEnabled
                    keyboardShouldPersistTaps="handled"
                  >
                    <ApprovalDetails key={item.id} detail={item.detail} />
                  </ScrollView>
                )}
                <View style={{ gap: 4 }}>
                  {[immediate, scoped]
                    .filter((group) => group.length)
                    .map((group) => (
                      <View key={group[0].decision} style={styles.row}>
                        {group.map((action) => (
                          <Action
                            key={action.decision}
                            label={uiText(action.label)}
                            variant={action.decision === 'approve' ? 'default' : 'outline'}
                            disabled={busy || !connected}
                            onPress={() => {
                              triggerImpactHaptic()
                              act(() =>
                                current() && connected
                                  ? withOutcomeHaptic(
                                      callEffect(
                                        '/api/approvals',
                                        {
                                          id: item.id,
                                          allow: action.decision !== 'deny',
                                          decision: action.decision,
                                        },
                                        responses.ok,
                                      ),
                                    )
                                  : Effect.void,
                              )
                            }}
                          />
                        ))}
                      </View>
                    ))}
                </View>
              </>
            )}
          </NotificationInputView>
        )
      })}
      {remoteInputs.map((input) => (
        <View key={JSON.stringify([input.runtimeIdentity, input.id])} style={styles.card}>
          <Text style={styles.muted}>
            <InterfaceText
              values={{
                value0:
                  input.kind === 'approval'
                    ? uiText('Permission request')
                    : uiText('Input request'),
                value1: input.threadTitle,
                value2: input.computerName,
              }}
            >
              {'{value0} · For child thread: {value1} · {value2}'}
            </InterfaceText>
          </Text>
          <Text>{input.title}</Text>
          <Action
            label={uiText('Review request')}
            secondary
            onPress={() =>
              router.push(
                remoteInputHref(input, runtimeRef.current.profiles, runtimeRef.current.overviews),
              )
            }
          />
        </View>
      ))}
      {!!error && <Text style={styles.error}>{error}</Text>}
    </>
  )
}
