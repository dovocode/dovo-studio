import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Platform, Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { randomUUID } from 'expo-crypto'
import { designTokens } from '@dovo/design'
import {
  IMPLEMENT_PLAN_PROMPT,
  responses,
  runtimeComputerName,
  type RuntimeOverview,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { attentionFixChecksPrompt, questionAnswerPayload } from '@dovo/studio-core/needs-you'
import {
  buildWorkHomeSnapshot,
  type WorkHomeAttentionItem,
  type WorkHomeAttentionKind,
  type WorkHomeFocusFilter,
  type WorkHomeSource,
} from '@dovo/studio-core/work-home'
import { useRuntime } from '../runtime/connection/provider'
import { Text } from '../ui/content/text'
import { Icon, type IconName } from '../ui/controls/icon'
import { useTheme, type MobileColors } from '../ui/theme'

function attentionVisual(
  kind: WorkHomeAttentionKind,
  colors: MobileColors,
  uiText: ReturnType<typeof useInterfaceText>,
): { icon: IconName; color: string; label: string } {
  switch (kind) {
    case 'approval':
      return { icon: 'checkCircle', color: colors.warning, label: uiText('Approval') }
    case 'question':
      return { icon: 'chat', color: colors.accent, label: uiText('Question') }
    case 'secure-input':
      return { icon: 'lock', color: colors.warning, label: uiText('Secure input') }
    case 'ci-failure':
      return { icon: 'error', color: colors.error, label: uiText('CI failed') }
    case 'plan':
      return { icon: 'skill', color: colors.accent, label: uiText('Plan ready') }
    case 'run-failed':
      return { icon: 'error', color: colors.error, label: uiText('Run failed') }
    case 'waiting-feedback':
      return { icon: 'chat', color: colors.warning, label: uiText('Waiting') }
  }
}

/** Touch height above and below each pill. A scroll view clips `hitSlop`, so the touch target is
 * part of the layout. Stacked rows keep it between them and give only the outer height back. */
const pillTouchInset = 7

/** One capsule in the pill rows: a tab of the host screen or a live focus toggle. */
export function WorkHomePill({
  label,
  tone,
  selected,
  onPress,
  role = 'button',
  dot = false,
  fill = false,
}: {
  label: string
  tone: 'warning' | 'accent' | 'success'
  selected: boolean
  onPress: () => void
  role?: 'button' | 'tab'
  dot?: boolean
  /** Share the row width equally, for a row that shows every pill without scrolling. */
  fill?: boolean
}) {
  const { colors } = useTheme()
  const ink = colors[tone]
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        paddingVertical: pillTouchInset,
        ...(fill ? { flexGrow: 1, flexBasis: 0, minWidth: 0 } : { flexShrink: 0 }),
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          minWidth: fill ? 0 : 44,
          paddingHorizontal: fill ? 6 : 11,
          paddingVertical: 6,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: selected ? ink : colors.border,
          backgroundColor: !selected
            ? colors.surface
            : tone === 'accent'
              ? colors.selection
              : ink + '1f',
        }}
      >
        {dot && <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: ink }} />}
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={fill ? 1.2 : undefined}
          style={{
            flexShrink: 1,
            fontSize: 12,
            lineHeight: 18,
            fontWeight: '600',
            color: selected ? ink : colors.text,
          }}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  )
}

/** One action on a card. The 44pt height is part of the layout, and the hint names the thread
 * because every card repeats the same labels. */
function CardAction({
  label,
  hint,
  variant,
  icon,
  trailingIcon,
  disabled = false,
  onPress,
}: {
  label: string
  hint: string
  variant: 'primary' | 'outline' | 'choice' | 'quiet'
  icon?: IconName
  trailingIcon?: IconName
  disabled?: boolean
  onPress: () => void
}) {
  const { colors } = useTheme()
  const ink =
    variant === 'primary' ? colors.onAccent : variant === 'quiet' ? colors.muted : colors.text
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        minHeight: designTokens.touchTarget,
        minWidth: designTokens.touchTarget,
        paddingHorizontal: 12,
        borderRadius: 9,
        borderWidth: variant === 'outline' || variant === 'choice' ? 1 : 0,
        borderColor: colors.border,
        backgroundColor:
          variant === 'primary'
            ? colors.action
            : variant === 'choice'
              ? colors.selection
              : 'transparent',
        marginLeft: variant === 'quiet' ? 'auto' : undefined,
        opacity: disabled ? 0.6 : 1,
      }}
    >
      {icon && <Icon name={icon} size={13} color={variant === 'choice' ? colors.accent : ink} />}
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          fontSize: 12,
          lineHeight: 18,
          fontWeight: variant === 'quiet' ? '500' : '600',
          color: ink,
        }}
      >
        {label}
      </Text>
      {trailingIcon && <Icon name={trailingIcon} size={13} color={ink} />}
    </Pressable>
  )
}

export function MobileWorkHome({
  overviews,
  now,
  focusFilter,
  onFocusFilterChange,
  onOpenThread,
  onOpenInbox,
  leadingPills,
  showThreadWork = true,
}: {
  overviews: readonly RuntimeOverview[]
  now: number
  focusFilter: WorkHomeFocusFilter
  onFocusFilterChange: (next: WorkHomeFocusFilter) => void
  onOpenThread: (runtimeId: string, taskId: string, isBot?: boolean) => void
  onOpenInbox: () => void
  /** Pills of the host screen. They take the full first row and stay visible without live work. */
  leadingPills?: ReactNode
  /** False hides the live pills and cards while the host lists another kind of work. */
  showThreadWork?: boolean
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const { readRuntime, refreshRuntime } = useRuntime()
  const [busyKey, setBusyKey] = useState('')
  const [error, setError] = useState('')

  const ownerByRuntimeId = useMemo(
    () => new Map(overviews.map((owner) => [owner.profile.id, owner])),
    [overviews],
  )

  const sources = useMemo<WorkHomeSource[]>(
    () =>
      overviews.map((owner) => ({
        runtimeId: owner.profile.id,
        runtimeName: runtimeComputerName(owner),
        runtimeIdentity: owner.snapshot?.runtimeId,
        online: owner.connected,
        tasks: owner.snapshot?.workspace.tasks ?? [],
        repositories: owner.snapshot?.workspace.repositories ?? [],
        agents: owner.snapshot?.workspace.agents ?? [],
        approvals: owner.snapshot?.approvals ?? [],
        questions: owner.snapshot?.questions ?? [],
        secureInputs: owner.snapshot?.secureInputs ?? [],
      })),
    [overviews],
  )

  const snapshot = useMemo(() => buildWorkHomeSnapshot(sources, { now }), [sources, now])
  const { pulse, needsYou, inFlight } = snapshot

  useEffect(() => {
    if (focusFilter === 'needs-you' && pulse.needsYouCount === 0) onFocusFilterChange('all')
    else if (focusFilter === 'working' && pulse.workingThreadsCount === 0)
      onFocusFilterChange('all')
    else if (focusFilter === 'ready' && pulse.readyCount === 0) onFocusFilterChange('all')
  }, [
    focusFilter,
    pulse.needsYouCount,
    pulse.workingThreadsCount,
    pulse.readyCount,
    onFocusFilterChange,
  ])

  const runAction = useCallback(async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key)
    setError('')
    try {
      await fn()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyKey('')
    }
  }, [])

  const decideApproval = useCallback(
    (item: WorkHomeAttentionItem, decision: 'approve' | 'deny') => {
      if (!item.approvalId) return
      const owner = ownerByRuntimeId.get(item.runtimeId)
      if (!owner?.connected) return
      void runAction(item.key, async () => {
        await readRuntime(
          owner.profile,
          '/api/approvals',
          { id: item.approvalId, allow: decision !== 'deny', decision },
          responses.ok,
          'POST',
        )
        await refreshRuntime(owner.profile).catch(() => undefined)
      })
    },
    [ownerByRuntimeId, readRuntime, refreshRuntime, runAction],
  )

  const answerChoice = useCallback(
    (item: WorkHomeAttentionItem, value: string) => {
      const owner = ownerByRuntimeId.get(item.runtimeId)
      const payload = questionAnswerPayload(item, value)
      if (!owner?.connected || !payload) return
      void runAction(item.key, async () => {
        await readRuntime(owner.profile, '/api/tasks/answer', payload, responses.ok, 'POST')
        await refreshRuntime(owner.profile).catch(() => undefined)
      })
    },
    [ownerByRuntimeId, readRuntime, refreshRuntime, runAction],
  )

  const sendMessage = useCallback(
    (item: WorkHomeAttentionItem, text: string) => {
      const owner = ownerByRuntimeId.get(item.runtimeId)
      const trimmed = text.trim()
      if (!owner?.connected || !trimmed) return
      void runAction(item.key, async () => {
        await readRuntime(
          owner.profile,
          '/api/tasks/message',
          { id: item.taskId, messageId: randomUUID(), text: trimmed, attachmentIds: [] },
          responses.ok,
          'POST',
        )
        await refreshRuntime(owner.profile).catch(() => undefined)
      })
    },
    [ownerByRuntimeId, readRuntime, refreshRuntime, runAction],
  )

  const showWork = showThreadWork && pulse.hasActivity
  if (!showWork && !leadingPills) return null

  const toggleFilter = (next: WorkHomeFocusFilter) =>
    onFocusFilterChange(focusFilter === next ? 'all' : next)

  const showNeedsCards =
    showWork && needsYou.length > 0 && (focusFilter === 'all' || focusFilter === 'needs-you')
  const showWorkingBanner =
    showWork && inFlight.length > 0 && (focusFilter === 'all' || focusFilter === 'working')
  const topNeeds = showNeedsCards ? needsYou.slice(0, 2) : []
  // A thread with a card above already shows there, so the banner covers only the other threads.
  const workingPreview = showWorkingBanner
    ? inFlight.filter(
        (thread) =>
          !topNeeds.some(
            (item) => item.runtimeId === thread.runtimeId && item.taskId === thread.taskId,
          ),
      )
    : []
  const leadWorking = workingPreview[0]
  const showComputer = pulse.totalComputers > 1

  const workingLabel =
    pulse.workingAgentCount > pulse.workingThreadsCount
      ? uiText('{count} agents working', { count: pulse.workingAgentCount })
      : pulse.workingAgentCount === 1
        ? uiText('1 working')
        : uiText('{count} working', { count: pulse.workingAgentCount })

  return (
    <View
      testID="mobile-work-home"
      accessibilityLabel={uiText('Live work home')}
      style={{ gap: 8, paddingHorizontal: 4, paddingTop: 2, paddingBottom: 6 }}
    >
      <View style={{ marginVertical: -pillTouchInset }}>
        {leadingPills}
        {showWork && (
          <View testID="Live work pills" style={{ flexDirection: 'row', gap: 6 }}>
            <ScrollView
              horizontal
              persistentScrollbar={false}
              style={{ flex: 1 }}
              contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
            >
              {pulse.needsYouCount > 0 && (
                <WorkHomePill
                  dot
                  tone="warning"
                  label={
                    pulse.needsYouCount === 1
                      ? uiText('1 needs you')
                      : uiText('{count} need you', { count: pulse.needsYouCount })
                  }
                  selected={focusFilter === 'needs-you'}
                  onPress={() => toggleFilter('needs-you')}
                />
              )}
              {pulse.workingAgentCount > 0 && (
                <WorkHomePill
                  dot
                  tone="accent"
                  label={workingLabel}
                  selected={focusFilter === 'working'}
                  onPress={() => toggleFilter('working')}
                />
              )}
              {pulse.readyCount > 0 && (
                <WorkHomePill
                  dot
                  tone="success"
                  label={uiText('{count} ready', { count: pulse.readyCount })}
                  selected={focusFilter === 'ready'}
                  onPress={() => toggleFilter('ready')}
                />
              )}
            </ScrollView>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Inbox')}
              onPress={onOpenInbox}
              style={{ flexShrink: 0, paddingVertical: pillTouchInset }}
            >
              <View
                style={{
                  flex: 1,
                  minWidth: 44,
                  paddingVertical: 6,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                }}
              >
                <Icon name="checklist" size={14} color={colors.muted} />
              </View>
            </Pressable>
          </View>
        )}
      </View>

      {showWork && !!error && (
        <Text
          accessibilityRole="alert"
          style={{ fontSize: 12, color: colors.error, paddingHorizontal: 4 }}
        >
          {error}
        </Text>
      )}

      {/* Top inline unblock cards */}
      {showNeedsCards && (
        <View style={{ gap: 8 }}>
          {topNeeds.map((item) => {
            const visual = attentionVisual(item.kind, colors, uiText)
            const busy = busyKey === item.key
            return (
              <View
                key={item.key}
                style={{
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                  padding: 12,
                  gap: 8,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  onPress={() => onOpenThread(item.runtimeId, item.taskId)}
                  style={{ gap: 4 }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Icon name={visual.icon} size={14} color={visual.color} />
                    <Text
                      style={{
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: '600',
                        color: visual.color,
                      }}
                    >
                      {visual.label}
                    </Text>
                    {!!item.childLabel && (
                      <Text
                        numberOfLines={1}
                        style={{ fontSize: 12, lineHeight: 16, color: colors.muted, flexShrink: 1 }}
                      >
                        · {item.childLabel}
                      </Text>
                    )}
                    <Text
                      numberOfLines={1}
                      style={{
                        marginLeft: 'auto',
                        fontSize: 12,
                        lineHeight: 16,
                        color: colors.muted,
                        maxWidth: '45%',
                      }}
                    >
                      {item.projectName}
                      {showComputer ? ` · ${item.runtimeName}` : ''}
                    </Text>
                  </View>
                  <Text
                    numberOfLines={1}
                    style={{ fontSize: 14, fontWeight: '600', color: colors.text }}
                  >
                    {item.title}
                  </Text>
                  {!!item.detail && (
                    <Text
                      numberOfLines={2}
                      style={{
                        fontSize: 12,
                        lineHeight: 17,
                        color: colors.muted,
                        fontFamily:
                          item.kind === 'approval' || item.kind === 'ci-failure'
                            ? Platform.OS === 'ios'
                              ? 'Menlo'
                              : 'monospace'
                            : undefined,
                      }}
                    >
                      {item.detail}
                    </Text>
                  )}
                </Pressable>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {item.kind === 'approval' && !item.offline && (
                    <>
                      <CardAction
                        variant="primary"
                        icon="check"
                        label={uiText('Approve')}
                        hint={item.title}
                        disabled={busy}
                        onPress={() => decideApproval(item, 'approve')}
                      />
                      <CardAction
                        variant="outline"
                        icon="close"
                        label={uiText('Deny')}
                        hint={item.title}
                        disabled={busy}
                        onPress={() => decideApproval(item, 'deny')}
                      />
                    </>
                  )}

                  {item.kind === 'question' &&
                    !item.offline &&
                    item.question?.mode === 'choice' &&
                    item.question.choices
                      .slice(0, 3)
                      .map((choice) => (
                        <CardAction
                          key={choice.value}
                          variant="choice"
                          label={choice.label}
                          hint={item.title}
                          disabled={busy}
                          onPress={() => answerChoice(item, choice.value)}
                        />
                      ))}

                  {item.kind === 'ci-failure' && !item.offline && (
                    <CardAction
                      variant="choice"
                      icon="magic"
                      label={uiText('Fix checks')}
                      hint={item.title}
                      disabled={busy}
                      onPress={() => sendMessage(item, attentionFixChecksPrompt(item))}
                    />
                  )}

                  {item.kind === 'plan' && !item.offline && (
                    <CardAction
                      variant="primary"
                      icon="check"
                      label={uiText('Approve plan')}
                      hint={item.title}
                      disabled={busy}
                      onPress={() => sendMessage(item, IMPLEMENT_PLAN_PROMPT)}
                    />
                  )}

                  <CardAction
                    variant="quiet"
                    trailingIcon="next"
                    label={uiText('Open')}
                    hint={item.title}
                    onPress={() => onOpenThread(item.runtimeId, item.taskId)}
                  />
                </View>
              </View>
            )
          })}

          {needsYou.length > 2 && (
            <Pressable
              accessibilityRole="button"
              onPress={onOpenInbox}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                minHeight: designTokens.touchTarget,
              }}
            >
              <Text
                style={{ fontSize: 12, lineHeight: 18, fontWeight: '600', color: colors.accent }}
              >
                {uiText('See all {count} waiting in Inbox', { count: needsYou.length })}
              </Text>
              <Icon name="next" size={13} color={colors.accent} />
            </Pressable>
          )}
        </View>
      )}

      {/* Compact live working summary */}
      {leadWorking && (
        <Pressable
          accessibilityRole="button"
          onPress={() => onOpenThread(leadWorking.runtimeId, leadWorking.taskId, leadWorking.isBot)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            paddingHorizontal: 12,
            paddingVertical: 9,
          }}
        >
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: colors.accent,
            }}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
              {leadWorking.title}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>
              {leadWorking.activity}
              {workingPreview.length > 1
                ? ` · +${workingPreview.length - 1} ${uiText('more running')}`
                : leadWorking.activeSubagentCount > 0
                  ? ` · ${
                      leadWorking.activeSubagentCount === 1
                        ? uiText('1 worker')
                        : uiText('{count} workers', { count: leadWorking.activeSubagentCount })
                    }`
                  : ''}
            </Text>
          </View>
          <Icon name="next" size={15} color={colors.muted} />
        </Pressable>
      )}
    </View>
  )
}
