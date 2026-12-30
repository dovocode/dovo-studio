import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Schema } from 'effect'
import { randomUUID } from 'expo-crypto'
import { designTokens } from '@dovo/design'
import {
  IMPLEMENT_PLAN_PROMPT,
  responses,
  runtimeComputerName,
  taskIsWorking,
  workspacePatchResultSchema,
  type RuntimeOverview,
  type Task,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { attentionFixChecksPrompt, questionAnswerPayload } from '@dovo/studio-core/needs-you'
import {
  buildWorkHomeSnapshot,
  type WorkHomeActiveItem,
  type WorkHomeAttentionItem,
  type WorkHomeAttentionKind,
  type WorkHomeFocusFilter,
  type WorkHomeSource,
} from '@dovo/studio-core/work-home'
import { useRuntime } from '../runtime/connection/provider'
import { chooseSnoozeDuration } from '../tasks/detail/use-task-lifecycle'
import { Text } from '../ui/content/text'
import { Icon, type IconName } from '../ui/controls/icon'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { Sheet, type SheetHandle } from '../ui/layout/sheet'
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

/** One capsule in the pill rows: a tab of the host screen or a filter tab inside the sheet. */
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
            fontVariant: ['tabular-nums'],
            color: selected ? ink : colors.text,
          }}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  )
}

/** One action on a card inside the overview sheet. The 44pt height is part of the layout, and the
 * hint names the thread because cards repeat the same labels. */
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
      style={({ pressed }) => ({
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
            : pressed || variant === 'choice'
              ? colors.selection
              : 'transparent',
        marginLeft: variant === 'quiet' ? 'auto' : undefined,
        opacity: disabled ? 0.6 : 1,
      })}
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

function SectionHeader({
  title,
  count,
  filterActive,
  onToggleFilter,
  extraAction,
}: {
  title: string
  count: number
  filterActive: boolean
  onToggleFilter: () => void
  extraAction?: { label: string; disabled?: boolean; onPress: () => void }
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 2,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.muted }}
      >
        {title}
      </Text>
      <Text
        style={{
          fontSize: 12,
          lineHeight: 16,
          color: colors.muted,
          fontVariant: ['tabular-nums'],
        }}
      >
        {count}
      </Text>
      <View
        style={{
          marginLeft: 'auto',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
        }}
      >
        {extraAction && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={extraAction.label}
            accessibilityState={{ disabled: !!extraAction.disabled }}
            disabled={extraAction.disabled}
            onPress={extraAction.onPress}
            style={({ pressed }) => ({
              minHeight: designTokens.touchTarget,
              paddingHorizontal: 8,
              borderRadius: 8,
              justifyContent: 'center',
              backgroundColor: pressed ? colors.selection : 'transparent',
              opacity: extraAction.disabled ? 0.5 : 1,
            })}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
              {extraAction.label}
            </Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={filterActive ? uiText('Clear filters') : uiText('Filter threads')}
          accessibilityState={{ selected: filterActive }}
          onPress={onToggleFilter}
          style={({ pressed }) => ({
            minHeight: designTokens.touchTarget,
            paddingHorizontal: 8,
            borderRadius: 8,
            justifyContent: 'center',
            backgroundColor: filterActive || pressed ? colors.selection : 'transparent',
          })}
        >
          <Text
            style={{
              fontSize: 12,
              fontWeight: '600',
              color: filterActive ? colors.accent : colors.muted,
            }}
          >
            {filterActive ? uiText('Clear filters') : uiText('Filter threads')}
          </Text>
        </Pressable>
      </View>
    </View>
  )
}

function canSettleTask(task: Task | undefined, online: boolean): boolean {
  return Boolean(
    online &&
    task &&
    !task.bot &&
    !task.replica &&
    !task.archived &&
    !task.archivedAt &&
    !taskIsWorking(task),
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
  /** False hides the live overview line while the host lists another kind of work. */
  showThreadWork?: boolean
}) {
  const uiText = useInterfaceText()
  const { colors, typography, highContrast } = useTheme()
  const { readRuntime, refreshRuntime } = useRuntime()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetTab, setSheetTab] = useState<WorkHomeFocusFilter>('all')
  const [busyKey, setBusyKey] = useState('')
  const [error, setError] = useState('')
  const sheetRef = useRef<SheetHandle>(null)

  const ownerByRuntimeId = useMemo(
    () => new Map(overviews.map((owner) => [owner.profile.id, owner])),
    [overviews],
  )

  const taskByKey = useMemo(() => {
    const map = new Map<string, Task>()
    for (const owner of overviews) {
      for (const task of owner.snapshot?.workspace.tasks ?? []) {
        map.set(`${owner.profile.id}:${task.id}`, task)
      }
    }
    return map
  }, [overviews])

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
  const { pulse, needsYou, inFlight, readyToReview } = snapshot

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

  useEffect(() => {
    if (sheetTab === 'needs-you' && needsYou.length === 0) setSheetTab('all')
    else if (sheetTab === 'working' && inFlight.length === 0) setSheetTab('all')
    else if (sheetTab === 'ready' && readyToReview.length === 0) setSheetTab('all')
  }, [sheetTab, needsYou.length, inFlight.length, readyToReview.length])

  useEffect(() => {
    if (!showThreadWork && sheetOpen) setSheetOpen(false)
  }, [showThreadWork, sheetOpen])

  const dismissThen = useCallback((after: () => void) => {
    if (sheetRef.current) sheetRef.current.dismiss(after)
    else {
      setSheetOpen(false)
      after()
    }
  }, [])

  const openOverview = useCallback(() => {
    setError('')
    setSheetTab(focusFilter)
    setSheetOpen(true)
  }, [focusFilter])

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

  const settleOne = useCallback(
    async (runtimeId: string, taskId: string) => {
      const owner = ownerByRuntimeId.get(runtimeId)
      const task = taskByKey.get(`${runtimeId}:${taskId}`)
      if (!owner?.connected || !canSettleTask(task, true) || !task) return
      if (owner.snapshot?.taskListUndoSupported) {
        await readRuntime(
          owner.profile,
          '/api/tasks/list-action',
          {
            action: 'settle',
            id: task.id,
            expectedArchived: task.archived ?? null,
            expectedSnoozedUntil: task.snoozedUntil ?? null,
            snoozedUntil: null,
          },
          Schema.Unknown,
          'POST',
        )
      } else {
        await readRuntime(
          owner.profile,
          '/api/workspace',
          {
            collection: 'tasks',
            id: task.id,
            changes: {
              archived: { before: task.archived ?? null, after: true },
              snoozedUntil: { before: task.snoozedUntil ?? null, after: null },
            },
          },
          workspacePatchResultSchema,
          'PATCH',
        )
      }
      await refreshRuntime(owner.profile).catch(() => undefined)
    },
    [ownerByRuntimeId, taskByKey, readRuntime, refreshRuntime],
  )

  const settleTask = useCallback(
    (key: string, runtimeId: string, taskId: string) => {
      void runAction(key, () => settleOne(runtimeId, taskId))
    },
    [runAction, settleOne],
  )

  const settleAllReady = useCallback(() => {
    const settleable = readyToReview.filter((item) => item.canSettle)
    if (!settleable.length) return
    void runAction('settle-all-ready', async () => {
      for (const item of settleable) {
        await settleOne(item.runtimeId, item.taskId)
      }
    })
  }, [readyToReview, runAction, settleOne])

  const snoozeTask = useCallback(
    (item: WorkHomeAttentionItem) => {
      const owner = ownerByRuntimeId.get(item.runtimeId)
      const task = taskByKey.get(`${item.runtimeId}:${item.taskId}`)
      if (!owner?.connected || !task || task.replica) return
      chooseSnoozeDuration(uiText('Snooze'), (until) => {
        void runAction(item.key, async () => {
          await readRuntime(
            owner.profile,
            '/api/workspace',
            {
              collection: 'tasks',
              id: task.id,
              changes: {
                snoozedUntil: { before: task.snoozedUntil ?? null, after: until },
              },
            },
            workspacePatchResultSchema,
            'PATCH',
          )
          await refreshRuntime(owner.profile).catch(() => undefined)
        })
      })
    },
    [ownerByRuntimeId, taskByKey, uiText, runAction, readRuntime, refreshRuntime],
  )

  const stopTask = useCallback(
    (item: WorkHomeActiveItem) => {
      const owner = ownerByRuntimeId.get(item.runtimeId)
      const task = taskByKey.get(`${item.runtimeId}:${item.taskId}`)
      if (!owner?.connected || !task?.activeRunId) return
      void runAction(item.key, async () => {
        await readRuntime(
          owner.profile,
          '/api/tasks/cancel',
          { id: task.id, runId: task.activeRunId },
          responses.ok,
          'POST',
        )
        await refreshRuntime(owner.profile).catch(() => undefined)
      })
    },
    [ownerByRuntimeId, taskByKey, runAction, readRuntime, refreshRuntime],
  )

  const showWork = showThreadWork && pulse.hasActivity
  if (!showWork && !leadingPills && !sheetOpen) return null

  const needsYouLabel =
    pulse.needsYouCount === 1
      ? uiText('1 needs you')
      : uiText('{count} need you', { count: pulse.needsYouCount })
  const workingLabel =
    pulse.workingAgentCount > pulse.workingThreadsCount
      ? uiText('{count} agents working', { count: pulse.workingAgentCount })
      : pulse.workingAgentCount === 1
        ? uiText('1 working')
        : uiText('{count} working', { count: pulse.workingAgentCount })
  const readyLabel = uiText('{count} ready', { count: pulse.readyCount })

  const summarySegments: {
    id: Exclude<WorkHomeFocusFilter, 'all'>
    label: string
    color: string
  }[] = []
  if (pulse.needsYouCount > 0) {
    summarySegments.push({ id: 'needs-you', label: needsYouLabel, color: colors.warning })
  }
  if (pulse.workingAgentCount > 0) {
    summarySegments.push({ id: 'working', label: workingLabel, color: colors.accent })
  }
  if (pulse.readyCount > 0) {
    summarySegments.push({ id: 'ready', label: readyLabel, color: colors.success })
  }

  const summaryAccessibilityLabel = summarySegments.map((segment) => segment.label).join(' · ')
  const showComputer = pulse.totalComputers > 1
  const borderWidth = highContrast ? 1 : StyleSheet.hairlineWidth

  const needsThreadKeys = new Set(needsYou.map((item) => `${item.runtimeId}:${item.taskId}`))
  const visibleWorking =
    sheetTab === 'all'
      ? inFlight.filter((item) => !needsThreadKeys.has(`${item.runtimeId}:${item.taskId}`))
      : inFlight

  const showNeedsSection = needsYou.length > 0 && (sheetTab === 'all' || sheetTab === 'needs-you')
  const showWorkingSection =
    visibleWorking.length > 0 && (sheetTab === 'all' || sheetTab === 'working')
  const showReadySection = readyToReview.length > 0 && (sheetTab === 'all' || sheetTab === 'ready')
  const settleableReadyCount = readyToReview.filter((item) => item.canSettle).length
  const nonEmptyCategories =
    Number(needsYou.length > 0) + Number(inFlight.length > 0) + Number(readyToReview.length > 0)

  const toggleMainFilter = (category: Exclude<WorkHomeFocusFilter, 'all'>) => {
    if (focusFilter === category) {
      onFocusFilterChange('all')
    } else {
      dismissThen(() => onFocusFilterChange(category))
    }
  }

  return (
    <View
      testID="mobile-work-home"
      accessibilityLabel={uiText('Live work home')}
      style={{ gap: 6, paddingHorizontal: 4, paddingTop: 2, paddingBottom: 4 }}
    >
      {leadingPills && <View style={{ marginVertical: -pillTouchInset }}>{leadingPills}</View>}

      {showWork && summarySegments.length > 0 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Pressable
            testID="Live work overview"
            accessibilityRole="button"
            accessibilityLabel={summaryAccessibilityLabel}
            accessibilityState={{ expanded: sheetOpen, selected: focusFilter !== 'all' }}
            onPress={openOverview}
            style={({ pressed }) => ({
              flex: 1,
              minWidth: 0,
              minHeight: designTokens.touchTarget,
              paddingHorizontal: 12,
              paddingVertical: 8,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              borderRadius: designTokens.radius.card,
              borderWidth,
              borderColor: focusFilter !== 'all' ? colors.accent : colors.border,
              backgroundColor: pressed || focusFilter !== 'all' ? colors.selection : colors.surface,
            })}
          >
            <View
              style={{
                flex: 1,
                minWidth: 0,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                overflow: 'hidden',
              }}
            >
              {summarySegments.map((segment, index) => {
                const active = focusFilter === segment.id
                return (
                  <View
                    key={segment.id}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      flexShrink: index === 0 ? 0 : 1,
                      minWidth: 0,
                    }}
                  >
                    <View
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 3,
                        backgroundColor: segment.color,
                        flexShrink: 0,
                      }}
                    />
                    <Text
                      numberOfLines={1}
                      style={{
                        flexShrink: 1,
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: active || index === 0 ? '600' : '500',
                        fontVariant: ['tabular-nums'],
                        color: active ? segment.color : index === 0 ? colors.text : colors.muted,
                      }}
                    >
                      {segment.label}
                    </Text>
                  </View>
                )
              })}
            </View>
            <Icon name="next" size={14} color={colors.muted} />
          </Pressable>

          {focusFilter !== 'all' && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Clear filters')}
              onPress={() => onFocusFilterChange('all')}
              style={({ pressed }) => ({
                width: designTokens.touchTarget,
                height: designTokens.touchTarget,
                borderRadius: designTokens.radius.card,
                borderWidth,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.selection : colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              })}
            >
              <Icon name="close" size={15} color={colors.muted} />
            </Pressable>
          )}
        </View>
      )}

      {sheetOpen && (
        <Sheet
          ref={sheetRef}
          title={uiText('Overview')}
          headerAction={{
            label: uiText('Inbox'),
            icon: 'checklist',
            onPress: () => dismissThen(onOpenInbox),
          }}
          onClose={() => setSheetOpen(false)}
        >
          <View style={{ gap: 14 }}>
            {nonEmptyCategories > 1 && (
              <View style={{ marginVertical: -pillTouchInset }}>
                <ScrollView
                  horizontal
                  persistentScrollbar={false}
                  accessibilityRole="tablist"
                  contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
                >
                  <WorkHomePill
                    role="tab"
                    tone="accent"
                    label={uiText('All')}
                    selected={sheetTab === 'all'}
                    onPress={() => setSheetTab('all')}
                  />
                  {pulse.needsYouCount > 0 && (
                    <WorkHomePill
                      role="tab"
                      dot
                      tone="warning"
                      label={needsYouLabel}
                      selected={sheetTab === 'needs-you'}
                      onPress={() => setSheetTab('needs-you')}
                    />
                  )}
                  {pulse.workingAgentCount > 0 && (
                    <WorkHomePill
                      role="tab"
                      dot
                      tone="accent"
                      label={workingLabel}
                      selected={sheetTab === 'working'}
                      onPress={() => setSheetTab('working')}
                    />
                  )}
                  {pulse.readyCount > 0 && (
                    <WorkHomePill
                      role="tab"
                      dot
                      tone="success"
                      label={readyLabel}
                      selected={sheetTab === 'ready'}
                      onPress={() => setSheetTab('ready')}
                    />
                  )}
                </ScrollView>
              </View>
            )}

            {!!error && (
              <Text
                accessibilityRole="alert"
                style={{ fontSize: 12, color: colors.error, paddingHorizontal: 4 }}
              >
                {error}
              </Text>
            )}

            {!pulse.hasActivity && (
              <View style={{ alignItems: 'center', gap: 8, paddingVertical: 28 }}>
                <Icon name="checkCircle" size={28} color={colors.success} />
                <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text }}>
                  {uiText('All caught up')}
                </Text>
              </View>
            )}

            {showNeedsSection && (
              <View style={{ gap: 8 }}>
                <SectionHeader
                  title={uiText('Needs you')}
                  count={needsYou.length}
                  filterActive={focusFilter === 'needs-you'}
                  onToggleFilter={() => toggleMainFilter('needs-you')}
                />
                {needsYou.map((item) => {
                  const visual = attentionVisual(item.kind, colors, uiText)
                  const busy = busyKey === item.key
                  const task = taskByKey.get(`${item.runtimeId}:${item.taskId}`)
                  const settleable =
                    (item.kind === 'waiting-feedback' || item.kind === 'run-failed') &&
                    canSettleTask(task, !item.offline)
                  const snoozable =
                    item.kind === 'waiting-feedback' &&
                    !item.offline &&
                    Boolean(task && !task.replica)
                  return (
                    <View
                      key={item.key}
                      style={{
                        borderRadius: designTokens.radius.card,
                        borderWidth,
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                        padding: 12,
                        gap: 8,
                      }}
                    >
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => dismissThen(() => onOpenThread(item.runtimeId, item.taskId))}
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
                              style={{
                                fontSize: 12,
                                lineHeight: 16,
                                color: colors.muted,
                                flexShrink: 1,
                              }}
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
                          numberOfLines={2}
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
                                  ? typography?.monospaceFontFamily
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

                        {settleable && (
                          <CardAction
                            variant="outline"
                            icon="check"
                            label={uiText('Settle')}
                            hint={item.title}
                            disabled={busy}
                            onPress={() => settleTask(item.key, item.runtimeId, item.taskId)}
                          />
                        )}

                        {snoozable && (
                          <CardAction
                            variant="outline"
                            icon="snooze"
                            label={uiText('Snooze')}
                            hint={item.title}
                            disabled={busy}
                            onPress={() => snoozeTask(item)}
                          />
                        )}

                        <CardAction
                          variant="quiet"
                          trailingIcon="next"
                          label={uiText('Open')}
                          hint={item.title}
                          onPress={() =>
                            dismissThen(() => onOpenThread(item.runtimeId, item.taskId))
                          }
                        />
                      </View>
                    </View>
                  )
                })}
              </View>
            )}

            {showWorkingSection && (
              <View style={{ gap: 8 }}>
                <SectionHeader
                  title={uiText('Working')}
                  count={visibleWorking.length}
                  filterActive={focusFilter === 'working'}
                  onToggleFilter={() => toggleMainFilter('working')}
                />
                {visibleWorking.map((item) => {
                  const busy = busyKey === item.key
                  const task = taskByKey.get(`${item.runtimeId}:${item.taskId}`)
                  const canStop = !item.offline && Boolean(task?.activeRunId)
                  return (
                    <View
                      key={item.key}
                      style={{
                        borderRadius: designTokens.radius.card,
                        borderWidth,
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                        flexDirection: 'row',
                        alignItems: 'center',
                        overflow: 'hidden',
                      }}
                    >
                      <Pressable
                        accessibilityRole="button"
                        onPress={() =>
                          dismissThen(() => onOpenThread(item.runtimeId, item.taskId, item.isBot))
                        }
                        style={({ pressed }) => ({
                          flex: 1,
                          minWidth: 0,
                          minHeight: designTokens.touchTarget,
                          paddingHorizontal: 12,
                          paddingVertical: 10,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 10,
                          backgroundColor: pressed ? colors.selection : 'transparent',
                        })}
                      >
                        <View
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: 3.5,
                            backgroundColor: colors.accent,
                            flexShrink: 0,
                          }}
                        />
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text
                              numberOfLines={1}
                              style={{
                                flex: 1,
                                minWidth: 0,
                                fontSize: 14,
                                fontWeight: '600',
                                color: colors.text,
                              }}
                            >
                              {item.title}
                            </Text>
                            {item.activeSubagentCount > 0 && (
                              <Text
                                style={{
                                  fontSize: 12,
                                  color: colors.muted,
                                  fontVariant: ['tabular-nums'],
                                  flexShrink: 0,
                                }}
                              >
                                {item.activeSubagentCount === 1
                                  ? uiText('1 worker')
                                  : uiText('{count} workers', { count: item.activeSubagentCount })}
                              </Text>
                            )}
                          </View>
                          <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>
                            {item.activity}
                          </Text>
                          <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>
                            {[
                              item.projectName,
                              item.agentLabel,
                              showComputer ? item.runtimeName : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </Text>
                        </View>
                        {!canStop && <Icon name="next" size={14} color={colors.muted} />}
                      </Pressable>
                      {canStop && (
                        <View style={{ paddingRight: 8 }}>
                          <CardAction
                            variant="outline"
                            icon="stop"
                            label={uiText('Stop')}
                            hint={item.title}
                            disabled={busy}
                            onPress={() => stopTask(item)}
                          />
                        </View>
                      )}
                    </View>
                  )
                })}
              </View>
            )}

            {showReadySection && (
              <View style={{ gap: 8 }}>
                <SectionHeader
                  title={uiText('Ready')}
                  count={readyToReview.length}
                  filterActive={focusFilter === 'ready'}
                  onToggleFilter={() => toggleMainFilter('ready')}
                  extraAction={
                    settleableReadyCount > 1
                      ? {
                          label: uiText('Settle all'),
                          disabled: busyKey === 'settle-all-ready',
                          onPress: settleAllReady,
                        }
                      : undefined
                  }
                />
                {readyToReview.map((item) => {
                  const busy = busyKey === item.key || busyKey === 'settle-all-ready'
                  return (
                    <View
                      key={item.key}
                      style={{
                        borderRadius: designTokens.radius.card,
                        borderWidth,
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                        flexDirection: 'row',
                        alignItems: 'center',
                        overflow: 'hidden',
                      }}
                    >
                      <Pressable
                        accessibilityRole="button"
                        onPress={() =>
                          dismissThen(() => onOpenThread(item.runtimeId, item.taskId, item.isBot))
                        }
                        style={({ pressed }) => ({
                          flex: 1,
                          minWidth: 0,
                          minHeight: designTokens.touchTarget,
                          paddingHorizontal: 12,
                          paddingVertical: 10,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 10,
                          backgroundColor: pressed ? colors.selection : 'transparent',
                        })}
                      >
                        <Icon
                          name={item.pull?.state === 'open' ? 'pulls' : 'checkCircle'}
                          size={15}
                          color={colors.success}
                        />
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text
                              numberOfLines={1}
                              style={{
                                flex: 1,
                                minWidth: 0,
                                fontSize: 14,
                                fontWeight: '600',
                                color: colors.text,
                              }}
                            >
                              {item.title}
                            </Text>
                            {item.hasDiff && (item.additions > 0 || item.deletions > 0) && (
                              <View style={{ flexDirection: 'row', gap: 4, flexShrink: 0 }}>
                                <Text
                                  style={{
                                    fontSize: 12,
                                    color: colors.success,
                                    fontVariant: ['tabular-nums'],
                                  }}
                                >
                                  +{item.additions}
                                </Text>
                                <Text
                                  style={{
                                    fontSize: 12,
                                    color: colors.error,
                                    fontVariant: ['tabular-nums'],
                                  }}
                                >
                                  -{item.deletions}
                                </Text>
                              </View>
                            )}
                          </View>
                          <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>
                            {[item.projectName, item.summary, showComputer ? item.runtimeName : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </Text>
                        </View>
                        {!item.canSettle && <Icon name="next" size={14} color={colors.muted} />}
                      </Pressable>
                      {item.canSettle && (
                        <View style={{ paddingRight: 8 }}>
                          <CardAction
                            variant="outline"
                            icon="check"
                            label={uiText('Settle')}
                            hint={item.title}
                            disabled={busy}
                            onPress={() => settleTask(item.key, item.runtimeId, item.taskId)}
                          />
                        </View>
                      )}
                    </View>
                  )
                })}
              </View>
            )}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Activity Inbox')}
              onPress={() => dismissThen(onOpenInbox)}
              style={({ pressed }) => ({
                minHeight: designTokens.touchTarget,
                paddingHorizontal: 12,
                borderRadius: designTokens.radius.card,
                borderWidth,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.selection : colors.surface,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
              })}
            >
              <Icon name="checklist" size={15} color={colors.muted} />
              <Text style={{ flex: 1, fontSize: 13, fontWeight: '500', color: colors.text }}>
                {uiText('Activity Inbox')}
              </Text>
              <Icon name="next" size={14} color={colors.muted} />
            </Pressable>
          </View>
        </Sheet>
      )}
    </View>
  )
}
