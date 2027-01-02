import { useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard, Platform, Pressable, useWindowDimensions, View } from 'react-native'
import { designTokens } from '@dovo/design'
import {
  approvalActions,
  approvalRequestText,
  isDirector,
  responses,
  type DirectorCrewDecision,
  type QuestionAnswers,
  type QuestionDraft,
  type QuestionOutcomes,
  type QuestionSecretReferences,
  type Task,
} from '@dovo/protocol'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { router } from 'expo-router'
import { useRuntime } from '../../runtime/connection/provider'
import { useForegroundInterval } from '../../runtime/state/app-active'
import { taskHref } from '../../shell/task-route'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Icon } from '../../ui/controls/icon'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { Surface } from '../../ui/layout/surface'
import { useTheme } from '../../ui/theme'
import { QuestionForm } from '../composer/question-form'
import { ApprovalDetails } from '../detail/approval-details'
import { SecureInputCard } from '../detail/task-secure-inputs'
import {
  directorClientFromRuntime,
  findOverviewForRuntime,
  mobileDirectorCrewSources,
  wakeDirector,
} from './director-api'
import {
  collectMobileDirectorDecisions,
  computeDirectorRequestsMaxHeight,
  decisionGraceRemainingSeconds,
  isDecisionInDirectorGrace,
  shouldShowExpiredDirectorDecision,
} from './director-helpers'

type ExpiredNotice = {
  readonly key: string
  readonly threadId: string
  readonly runtimeId: string
  readonly threadTitle: string
  readonly computerName: string
  readonly title: string
}

/**
 * Always-visible paged `1 of N` decision deck mounted above the Director composer.
 * Routes every approval, question, and secure input directly to the owning computer.
 */
export function DirectorRequests({
  task,
  focusKey,
  onClearFocus,
}: {
  task: Task
  focusKey?: string
  onClearFocus?: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const runtime = useRuntime()
  const { height: windowHeight } = useWindowDimensions()
  const hairline = highContrast ? 1 : 0.5

  const [keyboardHeight, setKeyboardHeight] = useState(0)
  const [folded, setFolded] = useState(false)
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [overrideGraceKeys, setOverrideGraceKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [draftsByKey, setDraftsByKey] = useState<Record<string, Record<string, QuestionDraft>>>({})
  const [expired, setExpired] = useState<ExpiredNotice | null>(null)
  const [recoveryBusy, setRecoveryBusy] = useState(false)
  const [recoveryError, setRecoveryError] = useState('')
  const [now, setNow] = useState(() => Date.now())

  const stableOrderRef = useRef<string[]>([])
  const submittedKeysRef = useRef(new Set<string>())
  const prevActiveRef = useRef<DirectorCrewDecision | null>(null)
  const prevDecisionsRef = useRef<readonly DirectorCrewDecision[]>([])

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

  const active = isDirector(task)
  const crewSources = useMemo(
    () => (active ? mobileDirectorCrewSources(runtime) : null),
    [active, runtime],
  )

  const rawDecisions = useMemo(
    () =>
      active && crewSources
        ? collectMobileDirectorDecisions(
            {
              captainTask: task,
              localRuntimeId: crewSources.localRuntimeId,
              localComputerName: crewSources.localComputerName,
              localProfileId: crewSources.localProfileId,
              localSnapshot: runtime.snapshot,
              fleetSources: crewSources.fleetSources,
              includeSelf: false,
              includeWatching: true,
            },
            now,
          )
        : [],
    [active, crewSources, task, runtime.snapshot, now],
  )

  // Preserve stable arrival order so cards never jump while the user is answering.
  const orderedDecisions = useMemo(() => {
    const byKey = new Map<string, DirectorCrewDecision>()
    for (const item of rawDecisions) byKey.set(item.key, item)
    const nextOrder = stableOrderRef.current.filter((key) => byKey.has(key))
    for (const item of rawDecisions) {
      if (!nextOrder.includes(item.key)) nextOrder.push(item.key)
    }
    stableOrderRef.current = nextOrder
    return nextOrder.map((key) => byKey.get(key)!).filter(Boolean)
  }, [rawDecisions])

  const hasGraceCountdown = orderedDecisions.some((item) => isDecisionInDirectorGrace(item, now))
  useForegroundInterval(() => setNow(Date.now()), hasGraceCountdown ? 1000 : null)

  // Focus a specific card when tapped from DirectorThreadsPanel.
  useEffect(() => {
    if (!focusKey) return
    const match = orderedDecisions.find(
      (item) => item.key === focusKey || item.threadId === focusKey,
    )
    if (match) {
      setActiveKey(match.key)
      setFolded(false)
      setExpired(null)
      onClearFocus?.()
    }
  }, [focusKey, orderedDecisions, onClearFocus])

  const currentIndex = useMemo(() => {
    if (!orderedDecisions.length) return 0
    if (activeKey) {
      const idx = orderedDecisions.findIndex((item) => item.key === activeKey)
      if (idx >= 0) return idx
    }
    return 0
  }, [orderedDecisions, activeKey])

  const current = orderedDecisions[currentIndex] ?? null

  // Detect when an open or drafted request vanishes because its thread stopped running.
  useEffect(() => {
    const openKeys = new Set(orderedDecisions.map((item) => item.key))
    const prevActive = prevActiveRef.current
    const candidates: DirectorCrewDecision[] = []
    if (prevActive && !openKeys.has(prevActive.key)) candidates.push(prevActive)
    for (const item of prevDecisionsRef.current) {
      if (!openKeys.has(item.key) && item.key !== prevActive?.key) candidates.push(item)
    }
    let nextExpired: ExpiredNotice | null = null
    for (const prev of candidates) {
      const userSubmitted = submittedKeysRef.current.has(prev.key)
      if (userSubmitted) {
        submittedKeysRef.current.delete(prev.key)
        continue
      }
      const hadDraft = Object.values(draftsByKey[prev.key] ?? {}).some(
        (entry) => entry.text.trim().length > 0 || entry.selected.length > 0,
      )
      const cardOpen = prev.key === prevActive?.key && !folded
      const owner = findOverviewForRuntime(runtime.overviews, prev.runtimeId, prev.profileId)
      const watch = task.threadWatches?.find(
        (entry) => entry.runtimeId === prev.runtimeId && entry.threadId === prev.threadId,
      )
      const ownerOnline = prev.local
        ? runtime.connected
        : owner
          ? owner.connected
          : runtime.connected && Boolean(watch && !watch.offline)
      const ownerTasks = (prev.local ? runtime.snapshot : owner?.snapshot)?.workspace?.tasks
      if (
        !nextExpired &&
        shouldShowExpiredDirectorDecision({
          decision: prev,
          userSubmitted: false,
          hadDraft,
          cardOpen,
          ownerOnline,
          ownerTasks,
          threadWatches: task.threadWatches,
        })
      ) {
        nextExpired = {
          key: prev.key,
          threadId: prev.threadId,
          runtimeId: prev.runtimeId,
          threadTitle: prev.threadTitle,
          computerName: prev.computerName,
          title: prev.title,
        }
      }
    }
    if (nextExpired) setExpired(nextExpired)
    prevActiveRef.current = current
    prevDecisionsRef.current = orderedDecisions
    if (current && current.key !== activeKey) {
      setActiveKey(current.key)
    }
  }, [
    orderedDecisions,
    current,
    activeKey,
    draftsByKey,
    folded,
    runtime.connected,
    runtime.overviews,
    runtime.snapshot,
    task.threadWatches,
  ])

  if (!active) return null
  if (!orderedDecisions.length && !expired) return null

  const maxHeight = computeDirectorRequestsMaxHeight(windowHeight, keyboardHeight)
  const bodyMaxHeight = Math.max(160, maxHeight - 54)

  const handleAskDirectorAgain = async () => {
    if (!expired || recoveryBusy || !runtime.connected) return
    setRecoveryBusy(true)
    setRecoveryError('')
    try {
      await wakeDirector(directorClientFromRuntime(runtime), {
        taskId: task.id,
        ref: { runtimeId: expired.runtimeId, threadId: expired.threadId },
        prompt: `The pending request on "${expired.threadTitle}" expired before I answered. Please review and pick it up again.`,
      })
      if (runtime.profile) await runtime.refreshRuntime(runtime.profile).catch(() => undefined)
      setExpired(null)
    } catch (cause) {
      setRecoveryError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setRecoveryBusy(false)
    }
  }

  return (
    <Surface
      glass
      borderRadius={designTokens.radius.card}
      testID="Director requests deck"
      style={{
        marginBottom: 6,
        borderWidth: hairline,
        borderColor: colors.border,
        overflow: 'hidden',
        maxHeight,
      }}
    >
      {expired && !current ? (
        <View style={{ padding: 12, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="info" size={16} color={colors.warning} />
            <Text numberOfLines={2} style={[styles.text, { flex: 1, fontWeight: '600' }]}>
              {uiText('Request expired on {value0}', { value0: expired.threadTitle })}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Dismiss expired request notice')}
              onPress={() => setExpired(null)}
              style={({ pressed }) => ({
                minWidth: 44,
                minHeight: 44,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 10,
                backgroundColor: pressed ? colors.selection : 'transparent',
              })}
            >
              <Icon name="close" size={16} color={colors.muted} />
            </Pressable>
          </View>
          <Text style={styles.muted}>
            {uiText('This request closed before an answer was sent.')}
          </Text>
          {!!recoveryError && (
            <Text accessibilityRole="alert" style={styles.error}>
              {recoveryError}
            </Text>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Action
              label={uiText('Ask the Director to pick it up again')}
              disabled={recoveryBusy || !runtime.connected}
              onPress={() => void handleAskDirectorAgain()}
            />
            <Action
              secondary
              label={uiText('Dismiss')}
              disabled={recoveryBusy}
              onPress={() => setExpired(null)}
            />
          </View>
        </View>
      ) : current ? (
        <>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingLeft: 12,
              paddingRight: 4,
              minHeight: 48,
              borderBottomWidth: folded ? 0 : hairline,
              borderBottomColor: colors.border,
              gap: 4,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                folded ? uiText('Expand crew requests') : uiText('Collapse crew requests')
              }
              onPress={() => setFolded((value) => !value)}
              style={({ pressed }) => ({
                flex: 1,
                minWidth: 0,
                minHeight: 44,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                borderRadius: 8,
                paddingVertical: 4,
                backgroundColor: pressed ? colors.selection : 'transparent',
              })}
            >
              <Icon
                name={
                  current.kind === 'secure-input'
                    ? 'lock'
                    : current.kind === 'approval'
                      ? 'error'
                      : 'chat'
                }
                size={15}
                color={colors.warning}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>
                  {uiText('{value0} of {value1} · {value2}', {
                    value0: currentIndex + 1,
                    value1: orderedDecisions.length,
                    value2: current.threadTitle,
                  })}
                </Text>
                <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                  {current.tier === 'watching' ? uiText('Watching') : uiText('Crew')} ·{' '}
                  {current.computerName}
                </Text>
              </View>
              <Icon name={folded ? 'next' : 'down'} size={15} color={colors.muted} />
            </Pressable>
            {orderedDecisions.length > 1 && (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Previous request')}
                  onPress={() => {
                    const prevIdx =
                      (currentIndex - 1 + orderedDecisions.length) % orderedDecisions.length
                    setActiveKey(orderedDecisions[prevIdx]!.key)
                    setFolded(false)
                  }}
                  style={({ pressed }) => ({
                    minWidth: 44,
                    minHeight: 44,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: 8,
                    backgroundColor: pressed ? colors.selection : 'transparent',
                  })}
                >
                  <Icon name="back" size={16} color={colors.text} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Next request')}
                  onPress={() => {
                    const nextIdx = (currentIndex + 1) % orderedDecisions.length
                    setActiveKey(orderedDecisions[nextIdx]!.key)
                    setFolded(false)
                  }}
                  style={({ pressed }) => ({
                    minWidth: 44,
                    minHeight: 44,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: 8,
                    backgroundColor: pressed ? colors.selection : 'transparent',
                  })}
                >
                  <Icon name="next" size={16} color={colors.text} />
                </Pressable>
              </View>
            )}
          </View>
          {/* Keep the active form mounted when folded so typed drafts are preserved. */}
          <View style={{ display: folded ? 'none' : 'flex', maxHeight: bodyMaxHeight }}>
            <ScrollView
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ padding: 12, gap: 10 }}
            >
              {expired && (
                <View
                  style={{
                    padding: 10,
                    borderRadius: designTokens.radius.control,
                    borderWidth: hairline,
                    borderColor: colors.border,
                    backgroundColor: colors.elevated,
                    gap: 6,
                  }}
                >
                  <Text style={[styles.muted, { fontSize: 12 }]}>
                    {uiText('Previous request on {value0} expired.', {
                      value0: expired.threadTitle,
                    })}
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <Action
                      compact
                      secondary
                      label={uiText('Ask the Director to pick it up again')}
                      disabled={recoveryBusy || !runtime.connected}
                      onPress={() => void handleAskDirectorAgain()}
                    />
                    <Action
                      compact
                      variant="ghost"
                      label={uiText('Dismiss')}
                      onPress={() => setExpired(null)}
                    />
                  </View>
                </View>
              )}
              <DirectorDecisionBody
                key={current.key}
                decision={current}
                now={now}
                graceOverridden={overrideGraceKeys.has(current.key)}
                onOverrideGrace={() =>
                  setOverrideGraceKeys((prev) => new Set([...prev, current.key]))
                }
                savedDrafts={draftsByKey[current.key]}
                onDraftsChange={(next) =>
                  setDraftsByKey((prev) => ({ ...prev, [current.key]: next }))
                }
                onSubmitted={() => {
                  submittedKeysRef.current.add(current.key)
                  setDraftsByKey((prev) => {
                    if (!(current.key in prev)) return prev
                    const copy = { ...prev }
                    delete copy[current.key]
                    return copy
                  })
                }}
              />
            </ScrollView>
          </View>
        </>
      ) : null}
    </Surface>
  )
}

function DirectorDecisionBody({
  decision,
  now,
  graceOverridden,
  onOverrideGrace,
  savedDrafts,
  onDraftsChange,
  onSubmitted,
}: {
  decision: DirectorCrewDecision
  now: number
  graceOverridden: boolean
  onOverrideGrace: () => void
  savedDrafts?: Record<string, QuestionDraft>
  onDraftsChange: (drafts: Record<string, QuestionDraft>) => void
  onSubmitted: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const runtime = useRuntime()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const owner = findOverviewForRuntime(runtime.overviews, decision.runtimeId, decision.profileId)
  const ownerConnected = Boolean(owner?.connected)

  const openThread = () => {
    const targetRuntimeId = owner?.profile.id ?? decision.profileId ?? runtime.activeId
    if (!targetRuntimeId) return
    router.push(taskHref(targetRuntimeId, decision.threadId))
  }

  const sendDirectToOwner = async (path: string, input: unknown) => {
    if (busy) return
    if (!owner || !owner.connected) {
      setError(
        uiText('{value0} is offline. Reconnect that computer to answer directly.', {
          value0: decision.computerName,
        }),
      )
      return
    }
    setBusy(true)
    setError('')
    try {
      await runtime.readRuntime(owner.profile, path, input, responses.ok)
      onSubmitted()
      await runtime.refreshRuntime(owner.profile).catch(() => undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const inGrace = !graceOverridden && isDecisionInDirectorGrace(decision, now)
  const graceSeconds = decisionGraceRemainingSeconds(decision, now)

  if (inGrace) {
    return (
      <View style={{ gap: 10 }}>
        <View
          style={{
            padding: 10,
            borderRadius: designTokens.radius.control,
            borderWidth: highContrast ? 1 : 0.5,
            borderColor: colors.border,
            backgroundColor: colors.elevated,
            gap: 6,
          }}
        >
          <Text style={[styles.text, { fontWeight: '600' }]}>
            {graceSeconds > 0
              ? uiText('Director is answering ({value0}s)', { value0: graceSeconds })
              : uiText('Director is answering')}
          </Text>
          <Text style={styles.muted}>
            {uiText('Wait for the Director to handle this question, or step in and answer now.')}
          </Text>
          <Text numberOfLines={3} style={styles.text}>
            {decision.title}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Action label={uiText('Answer now')} onPress={onOverrideGrace} />
          <Action secondary label={uiText('Open thread')} onPress={openThread} />
        </View>
      </View>
    )
  }

  // Secure input ALWAYS connects directly to the owning computer and NEVER saves secrets offline.
  if (decision.kind === 'secure-input') {
    if (!owner || !ownerConnected || !decision.secureInput) {
      return (
        <View style={{ gap: 8 }}>
          <Text style={[styles.text, { fontWeight: '600' }]}>
            {uiText('Secure input requested')}
          </Text>
          <Text style={styles.muted}>
            {!owner || !ownerConnected
              ? uiText(
                  '{value0} is offline. Reconnect that computer directly to enter this private value. Secrets are never saved offline or sent through the Director.',
                  { value0: decision.computerName },
                )
              : uiText('Open the thread on its owning computer to provide this private value.')}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Action secondary label={uiText('Open thread')} onPress={openThread} />
          </View>
        </View>
      )
    }
    return (
      <View style={{ gap: 6, marginHorizontal: -12 }}>
        <SecureInputCard
          input={decision.secureInput}
          connection={owner.profile.connection}
          connected={owner.connected}
        />
      </View>
    )
  }

  if (!owner || !ownerConnected) {
    return (
      <View style={{ gap: 8 }}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{decision.title}</Text>
        <Text style={styles.muted}>
          {uiText('{value0} is offline. Reconnect that computer to answer directly.', {
            value0: decision.computerName,
          })}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Action secondary label={uiText('Open thread')} onPress={openThread} />
        </View>
      </View>
    )
  }

  if (decision.kind === 'question' && decision.question) {
    const question = decision.question
    const handleQuestionAnswer = async (
      answers: QuestionAnswers | null,
      outcomes?: QuestionOutcomes,
      references?: QuestionSecretReferences,
    ) => {
      await runtime.readRuntime(
        owner.profile,
        '/api/tasks/answer',
        {
          id: question.id,
          answers,
          outcomes,
          secretReferencesByQuestion: references,
        },
        responses.ok,
      )
      onSubmitted()
      await runtime.refreshRuntime(owner.profile).catch(() => undefined)
    }
    return (
      <View style={{ gap: 8 }}>
        <QuestionForm
          request={question}
          connected={ownerConnected}
          savedDrafts={savedDrafts}
          onDraftsChange={onDraftsChange}
          onAnswer={handleQuestionAnswer}
          runtimeId={owner.profile.id}
          notificationAccessible={false}
          embedded
        />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Action secondary compact label={uiText('Open thread')} onPress={openThread} />
        </View>
      </View>
    )
  }

  if (decision.kind === 'approval' && decision.approval) {
    const approval = decision.approval
    const actions = approvalActions(approval)
    const immediate = actions.filter(
      ({ decision: choice }) => choice === 'approve' || choice === 'deny',
    )
    const scoped = actions.filter(
      ({ decision: choice }) => choice === 'session' || choice === 'always',
    )
    return (
      <View style={{ gap: 8 }}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{approval.title}</Text>
        {approval.detail ? (
          <ApprovalDetails detail={approval.detail} />
        ) : (
          <Text style={styles.muted}>{approvalRequestText(approval)}</Text>
        )}
        <View style={{ gap: 6 }}>
          {[immediate, scoped]
            .filter((group) => group.length > 0)
            .map((group) => (
              <View
                key={group[0]!.decision}
                style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
              >
                {group.map((action) => (
                  <Action
                    key={action.decision}
                    label={uiText(action.label)}
                    variant={action.decision === 'approve' ? 'default' : 'outline'}
                    disabled={busy || !ownerConnected}
                    onPress={() =>
                      void sendDirectToOwner('/api/approvals', {
                        id: approval.id,
                        allow: action.decision !== 'deny',
                        decision: action.decision,
                      })
                    }
                  />
                ))}
              </View>
            ))}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Action secondary compact label={uiText('Open thread')} onPress={openThread} />
          </View>
        </View>
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
      </View>
    )
  }

  return (
    <View style={{ gap: 8 }}>
      <Text style={[styles.text, { fontWeight: '600' }]}>{decision.title}</Text>
      <Text style={styles.muted}>
        <InterfaceText>
          {'Open the owning thread to review and respond to this request.'}
        </InterfaceText>
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Action secondary label={uiText('Open thread')} onPress={openThread} />
      </View>
    </View>
  )
}
