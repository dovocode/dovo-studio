import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { router, useLocalSearchParams } from 'expo-router'
import { InlineThreadInputContext } from './inline-thread-input'
import { useOperationGuard } from '../../runtime/state/use-operation-guard'
import {
  runtimeComputerName,
  activitySchema,
  approvalActions,
  formatApprovalCountdown,
  taskFamilyIds,
  taskInputOwner,
  taskInputVisible,
  taskRemoteHumanInputs,
} from '@dovo/protocol'
import { ScrollView, View } from 'react-native'
import { Effect } from 'effect'
import { Text } from '../../ui/content/text'
import { responses } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useRuntimeLiveRef, useSelectedRuntime } from '../../runtime/connection/selector'
import { Action } from '../../ui/controls/action'
import { triggerNotificationHaptic } from '../../ui/haptics'
import { useTheme } from '../../ui/theme'
import { useAction } from '../../ui/controls/use-action'
import { ApprovalDetails } from './approval-details'
import { useContext, useEffect, useMemo, useState } from 'react'
import { clientScopeKey, runClientEffect } from '@dovo/client-runtime'
import {
  recordedApprovalOutcome,
  selectTaskApprovals,
  type RecordedApprovalOutcome,
} from './approval-selection'
import { useConversationSelector } from '../conversation/state/provider'
import { NotificationInputView } from '../../notifications/viewport-view'
import { remoteInputHref } from '../../notifications/target'
export function TaskApprovals({ taskId }: { taskId: string }) {
  const uiText = useInterfaceText()

  const { styles, colors } = useTheme()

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
    approvalsKey,
    remoteInputsKey,
    familyKey,
  } = useSelectedRuntime(runtimeProvider, (runtime) => {
    const snap = runtime.snapshot
    const tasks = snap?.workspace.tasks ?? []
    const visibleApprovals = snap?.approvals.length
      ? selectTaskApprovals(
          snap.approvals.filter((item) => taskInputVisible(tasks, taskId, item)),
          approvalId,
        )
      : []
    const foundTask = tasks.find((item) => item.id === taskId)
    const remote = !approvalId && foundTask ? taskRemoteHumanInputs(foundTask) : []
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
      approvalsKey: visibleApprovals.length
        ? visibleApprovals
            .map(
              (item) =>
                `${item.id}:${item.taskId}:${item.title}:${item.expiresAt ?? ''}:${item.taskId !== taskId ? (tasks.find((child) => child.id === item.taskId)?.title ?? '') : ''}`,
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
    return selectTaskApprovals(
      snapshot.approvals.filter((item) => taskInputVisible(snapshot.workspace.tasks, taskId, item)),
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
    const familyIds: string[] = familyKey ? (JSON.parse(familyKey) as string[]) : [taskId]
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
  const remoteInputs = !approvalId && task ? taskRemoteHumanInputs(task) : []
  const pendingCount = approvals.length + remoteInputs.length
  const hasApprovalCountdown = approvals.some((item) => Boolean(item.expiresAt))
  const [countdownNow, setCountdownNow] = useState(() => Date.now())
  useEffect(() => {
    if (!hasApprovalCountdown) return
    setCountdownNow(Date.now())
    const timer = setInterval(() => setCountdownNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [hasApprovalCountdown])
  return (
    <>
      {pendingCount > 1 && (
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {uiText('{value0} requests waiting', { value0: pendingCount })}
        </Text>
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
      {approvals.map((item) => {
        const actions = approvalActions(item)
        const countdown = formatApprovalCountdown(item, countdownNow)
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
            <Text
              style={[
                styles.text,
                {
                  fontWeight: '600',
                },
              ]}
            >
              {item.title}
            </Text>
            <Text style={styles.muted}>
              <InterfaceText
                values={{
                  value0: computerName || runtimeComputerName({ profile, snapshot }),
                  value1: `${
                    item.taskId !== taskId
                      ? uiText(' · For child thread: {value0}', {
                          value0:
                            snapshot?.workspace.tasks.find((child) => child.id === item.taskId)
                              ?.title ?? item.taskId,
                        })
                      : ''
                  }${countdown ? ` · ${countdown.label}` : ''}`,
                }}
              >
                {'Permission request · {value0}{value1}'}
              </InterfaceText>
            </Text>
            <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled>
              <ApprovalDetails key={item.id} detail={item.detail} />
            </ScrollView>
            <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: 8, gap: 4 }}>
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
                          triggerNotificationHaptic(
                            action.decision === 'deny' ? 'warning' : 'success',
                          )
                          act(() =>
                            current() && connected
                              ? callEffect(
                                  '/api/approvals',
                                  {
                                    id: item.id,
                                    allow: action.decision !== 'deny',
                                    decision: action.decision,
                                  },
                                  responses.ok,
                                )
                              : Effect.void,
                          )
                        }}
                      />
                    ))}
                  </View>
                ))}
            </View>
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
