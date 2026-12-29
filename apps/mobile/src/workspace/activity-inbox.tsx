import {
  readMobilePreferences,
  updateMobilePreferences,
  useMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { FlatList, Platform, Pressable, ScrollView, View } from 'react-native'
import {
  attentionDetail,
  inboxStateSyncSchema,
  mergeInboxState,
  needsInboxDecision,
  planAttentionBulkAction,
  projectAttentionInbox,
  responses,
  type AttentionBulkAction,
  type AttentionEntry,
  type AttentionKind,
  type AttentionRuntimeSource,
  type CapabilityLease,
  type DecisionDeckItem,
  type DecisionDeckResolution,
} from '@dovo/protocol'
import { useRuntime } from '../runtime/connection/provider'
import {
  MobileCapabilityLeaseBadges,
  MobileDecisionDeck,
  projectDecisionDeckFromAttention,
} from './decision-deck-mobile'
import { EmptyState } from '../ui/content/empty-state'
import { formatShortDate } from '../ui/content/format-date'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Icon, type IconName } from '../ui/controls/icon'
import { useTheme, type MobileColors } from '../ui/theme'

type InboxFilter = 'all' | 'needs-you' | 'bots' | 'finished'

function entryVisual(
  kind: AttentionKind,
  colors: MobileColors,
  uiText: ReturnType<typeof useInterfaceText>,
): { icon: IconName; color: string; label: string } {
  switch (kind) {
    case 'approval':
      return { icon: 'checkCircle', color: colors.warning, label: uiText('Approval') }
    case 'question':
      return { icon: 'chat', color: colors.accent, label: uiText('Question') }
    case 'access-request':
      return { icon: 'info', color: colors.warning, label: uiText('Access') }
    case 'bot-item-decision':
      return { icon: 'bot', color: colors.accent, label: uiText('Bot') }
    case 'spend-limit-hold':
      return { icon: 'error', color: colors.warning, label: uiText('Spend limit') }
    case 'plan':
    case 'waiting-feedback':
    case 'bot-wakeup':
    case 'routine-review':
    case 'reviewed-action-card':
      return { icon: 'jobs', color: colors.accent, label: uiText('Review') }
    case 'thread-failure':
    case 'ci-failure':
    case 'routine-failure':
      return { icon: 'error', color: colors.error, label: uiText('Failed') }
    case 'pr-ready':
      return { icon: 'check', color: colors.success, label: uiText('Checks passed') }
    case 'finished-turn':
      return { icon: 'check', color: colors.success, label: uiText('Finished') }
  }
}

export function MobileActivityInbox({
  sources,
  onOpenEntry,
  onSettleTask,
  capabilityLeases = [],
  onRevokeLease,
}: {
  sources: readonly AttentionRuntimeSource[]
  onOpenEntry: (entry: AttentionEntry) => void
  onSettleTask?: (runtimeId: string, taskId: string) => Promise<void>
  capabilityLeases?: readonly CapabilityLease[]
  onRevokeLease?: (leaseId: string) => Promise<void>
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const { connected, snapshot, call, profile } = useRuntime()
  const [filter, setFilter] = useState<InboxFilter>('all')
  const [viewMode, setViewMode] = useState<'list' | 'deck'>('list')
  const [deckBusy, setDeckBusy] = useState(false)
  const [revokedLeaseIds, setRevokedLeaseIds] = useState<string[]>([])
  const { inboxReadKeys: readKeys, inboxDismissedKeys: dismissedKeys } = useMobilePreferences()
  const lastSyncSig = useRef('')
  const pendingUnreadKeys = useRef<Set<string>>(new Set())
  const pendingRestoredDismissed = useRef<Set<string>>(new Set())
  const pendingReplaceDismissed = useRef(false)
  useEffect(() => {
    if (!connected || !snapshot?.inboxStateSyncSupported) return
    const runtimeKey = profile?.id ?? ''
    const unreadList = [...pendingUnreadKeys.current]
    const restoredList = [...pendingRestoredDismissed.current]
    const replaceDismissed = pendingReplaceDismissed.current
    const sig = `${runtimeKey}|${readKeys.length}:${dismissedKeys.length}:${readKeys[readKeys.length - 1] ?? ''}:${dismissedKeys[dismissedKeys.length - 1] ?? ''}:${unreadList.length}:${restoredList.length}:${replaceDismissed ? 1 : 0}`
    if (sig === lastSyncSig.current) return
    lastSyncSig.current = sig
    let active = true
    void call(
      '/api/inbox/state/sync',
      {
        readKeys: readKeys.slice(-2000),
        dismissedKeys: dismissedKeys.slice(-2000),
        updatedAt: new Date().toISOString(),
        ...(unreadList.length ? { unreadKeys: unreadList.slice(-2000) } : {}),
        ...(restoredList.length ? { restoredDismissedKeys: restoredList.slice(-2000) } : {}),
        ...(replaceDismissed ? { replaceDismissed: true } : {}),
      },
      inboxStateSyncSchema,
    )
      .then((remote) => {
        if (!active) return
        const currentPrefs = readMobilePreferences()
        const merged = mergeInboxState(
          {
            readKeys: currentPrefs.inboxReadKeys,
            dismissedKeys: currentPrefs.inboxDismissedKeys,
            updatedAt: new Date().toISOString(),
            unreadKeys: unreadList,
            restoredDismissedKeys: restoredList,
            replaceDismissed,
          },
          remote,
        )
        pendingUnreadKeys.current.clear()
        pendingRestoredDismissed.current.clear()
        pendingReplaceDismissed.current = false
        if (
          merged.readKeys.length !== currentPrefs.inboxReadKeys.length ||
          merged.dismissedKeys.length !== currentPrefs.inboxDismissedKeys.length ||
          merged.readKeys.some((k, i) => k !== currentPrefs.inboxReadKeys[i]) ||
          merged.dismissedKeys.some((k, i) => k !== currentPrefs.inboxDismissedKeys[i])
        ) {
          updateMobilePreferences({
            inboxReadKeys: merged.readKeys,
            inboxDismissedKeys: merged.dismissedKeys,
          })
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [connected, snapshot?.inboxStateSyncSupported, call, profile?.id, readKeys, dismissedKeys])
  const setReadKeys = (next: (prev: string[]) => string[]) =>
    updateMobilePreferences({
      inboxReadKeys: next(readMobilePreferences().inboxReadKeys).slice(-2000),
    })
  const setDismissedKeys = (next: (prev: string[]) => string[]) =>
    updateMobilePreferences({
      inboxDismissedKeys: next(readMobilePreferences().inboxDismissedKeys).slice(-2000),
    })
  const markKeysRead = (keys: readonly string[]) => {
    for (const key of keys) pendingUnreadKeys.current.delete(key)
    setReadKeys((prev) => Array.from(new Set([...prev, ...keys])))
  }
  const markKeysUnread = (keys: readonly string[]) => {
    const removeSet = new Set(keys)
    for (const key of keys) pendingUnreadKeys.current.add(key)
    setReadKeys((prev) => prev.filter((k) => !removeSet.has(k)))
  }
  const restoreDismissed = () => {
    const previous = readMobilePreferences().inboxDismissedKeys
    for (const key of previous) pendingRestoredDismissed.current.add(key)
    pendingReplaceDismissed.current = true
    setDismissedKeys(() => [])
  }

  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [notice, setNotice] = useState('')

  const allEntries = useMemo(
    () => projectAttentionInbox({ sources, readKeys, dismissedKeys }),
    [sources, readKeys, dismissedKeys],
  )
  const counts = useMemo(
    () => ({
      all: allEntries.length,
      'needs-you': allEntries.filter((e) => needsInboxDecision(e.kind)).length,
      bots: allEntries.filter((e) => e.isBot || Boolean(e.botFamilyId)).length,
      finished: allEntries.filter((e) => e.kind === 'finished-turn' || e.kind === 'pr-ready')
        .length,
    }),
    [allEntries],
  )
  const visibleEntries = useMemo(() => {
    if (filter === 'needs-you') {
      return allEntries.filter((e) => needsInboxDecision(e.kind))
    }
    if (filter === 'bots') return allEntries.filter((e) => e.isBot || Boolean(e.botFamilyId))
    if (filter === 'finished')
      return allEntries.filter((e) => e.kind === 'finished-turn' || e.kind === 'pr-ready')
    return allEntries
  }, [allEntries, filter])
  const unreadVisible = visibleEntries.filter((entry) => !entry.read)
  const decisionDeckItems = useMemo(
    () => projectDecisionDeckFromAttention(allEntries),
    [allEntries],
  )
  const visibleLeases = useMemo(
    () => capabilityLeases.filter((lease) => !revokedLeaseIds.includes(lease.id)),
    [capabilityLeases, revokedLeaseIds],
  )

  const handleResolveDecisionCard = async (
    item: DecisionDeckItem,
    resolution: DecisionDeckResolution,
  ) => {
    setDeckBusy(true)
    setNotice('')
    try {
      if (connected && snapshot?.decisionDeckSupported === true) {
        await call('/api/decision-deck/resolve', resolution, responses.ok)
      }
      setDismissedKeys((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]))
    } catch (cause: unknown) {
      setNotice(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setDeckBusy(false)
    }
  }

  const handleRevokeLease = async (leaseId: string) => {
    setRevokedLeaseIds((prev) => (prev.includes(leaseId) ? prev : [...prev, leaseId]))
    try {
      if (onRevokeLease) {
        await onRevokeLease(leaseId)
      } else if (connected && snapshot?.capabilityLeasesSupported === true) {
        await call('/api/capability-leases/revoke', { id: leaseId }, responses.ok)
      }
    } catch (cause: unknown) {
      setRevokedLeaseIds((prev) => prev.filter((id) => id !== leaseId))
      setNotice(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const runBulk = async (action: AttentionBulkAction) => {
    const plan = planAttentionBulkAction(visibleEntries, selectedKeys, action)
    if (action === 'mark-read') {
      markKeysRead(plan.appliedKeys)
    } else if (action === 'dismiss') {
      for (const key of plan.appliedKeys) pendingRestoredDismissed.current.delete(key)
      setDismissedKeys((prev) => Array.from(new Set([...prev, ...plan.appliedKeys])))
    } else if (action === 'settle' && onSettleTask) {
      for (const key of plan.appliedKeys) {
        const entry = visibleEntries.find((item) => item.key === key)
        if (entry?.taskId) await onSettleTask(entry.runtimeId, entry.taskId)
      }
    }
    setSelectedKeys([])
    if (plan.skippedKeys.length) {
      setNotice(Object.values(plan.skippedReasons)[0] ?? '')
    } else {
      setNotice('')
    }
  }

  const filters: { id: InboxFilter; label: string }[] = [
    { id: 'all', label: uiText('All') },
    { id: 'needs-you', label: uiText('Needs you') },
    { id: 'bots', label: uiText('Bots') },
    { id: 'finished', label: uiText('Finished') },
  ]

  return (
    <View style={{ flex: 1, gap: 6 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          borderBottomWidth: highContrast ? 1 : 0.5,
          borderBottomColor: colors.border,
          paddingBottom: 6,
        }}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 4, paddingHorizontal: 4, alignItems: 'center' }}
          style={{ flex: 1 }}
        >
          {filters.map((item) => {
            const active = filter === item.id
            const count = counts[item.id]
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setSelectedKeys([])
                  setFilter(item.id)
                }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  minHeight: 44,
                  paddingHorizontal: 10,
                  borderRadius: 8,
                  backgroundColor: active
                    ? colors.selection
                    : pressed
                      ? colors.elevated
                      : 'transparent',
                })}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: active ? '600' : '500',
                    color: active ? colors.text : colors.muted,
                  }}
                >
                  {item.label}
                </Text>
                {count > 0 && (
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '600',
                      color: active ? colors.accent : colors.muted,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {count}
                  </Text>
                )}
              </Pressable>
            )
          })}
        </ScrollView>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: viewMode === 'deck' }}
          accessibilityLabel={
            viewMode === 'deck' ? uiText('Switch to inbox list') : uiText('Switch to Decision Deck')
          }
          onPress={() => setViewMode((current) => (current === 'deck' ? 'list' : 'deck'))}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 10,
            borderRadius: 8,
            justifyContent: 'center',
            backgroundColor: viewMode === 'deck' || pressed ? colors.selection : 'transparent',
          })}
        >
          <Text
            style={{
              fontSize: 12,
              fontWeight: '600',
              color: viewMode === 'deck' ? colors.accent : colors.muted,
            }}
          >
            {viewMode === 'deck' ? uiText('List') : uiText('Deck')}
          </Text>
        </Pressable>
        {unreadVisible.length > 0 && selectedKeys.length === 0 && viewMode === 'list' && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Mark read')}
            onPress={() => markKeysRead(unreadVisible.map((entry) => entry.key))}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 8,
              borderRadius: 8,
              justifyContent: 'center',
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <Text style={{ fontSize: 12, fontWeight: '500', color: colors.accent }}>
              {uiText('Mark read')}
            </Text>
          </Pressable>
        )}
      </View>

      {selectedKeys.length > 0 && (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 8,
            paddingVertical: 8,
            paddingHorizontal: 10,
            borderBottomWidth: highContrast ? 1 : 0.5,
            borderBottomColor: colors.border,
            backgroundColor: colors.elevated,
            alignItems: 'center',
          }}
        >
          <Action label={uiText('Mark read')} onPress={() => void runBulk('mark-read')} />
          <Action
            secondary
            label={uiText('Mark unread')}
            onPress={() => {
              markKeysUnread(selectedKeys)
              setSelectedKeys([])
              setNotice('')
            }}
          />
          <Action secondary label={uiText('Dismiss')} onPress={() => void runBulk('dismiss')} />
          {!!onSettleTask && (
            <Action secondary label={uiText('Settle')} onPress={() => void runBulk('settle')} />
          )}
          <Action secondary label={uiText('Clear')} onPress={() => setSelectedKeys([])} />
        </View>
      )}

      {dismissedKeys.length > 0 && (
        <Action secondary label={uiText('Restore dismissed items')} onPress={restoreDismissed} />
      )}
      {!!notice && (
        <Text style={[styles.muted, { paddingHorizontal: 6, fontSize: 12 }]}>{notice}</Text>
      )}

      <MobileCapabilityLeaseBadges
        supported={snapshot?.capabilityLeasesSupported === true}
        leases={visibleLeases}
        onRevoke={handleRevokeLease}
      />

      {viewMode === 'deck' ? (
        <MobileDecisionDeck
          supported={snapshot?.decisionDeckSupported === true}
          items={decisionDeckItems}
          busy={deckBusy}
          onResolve={handleResolveDecisionCard}
          onOpenItem={(item) => {
            const match = allEntries.find((entry) => entry.key === item.id)
            if (match) onOpenEntry(match)
          }}
          onSwitchToList={() => setViewMode('list')}
        />
      ) : (
        <FlatList
          data={visibleEntries}
          keyExtractor={(item) => item.key}
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          updateCellsBatchingPeriod={60}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
          contentContainerStyle={{ paddingBottom: 24 }}
          ListEmptyComponent={
            sources.some((source) => !source.offline) ? (
              <EmptyState
                icon="checkCircle"
                title={uiText('All caught up')}
                description={uiText(
                  'All caught up. Approvals, Bot decisions, and finished threads appear here.',
                )}
              />
            ) : (
              <EmptyState
                icon="device"
                title={uiText('No computer is connected')}
                description={uiText(
                  'New approvals, questions and results appear when a computer reconnects.',
                )}
              />
            )
          }
          renderItem={({ item }) => {
            const selected = selectedKeys.includes(item.key)
            const visual = entryVisual(item.kind, colors, uiText)
            const dateLabel =
              item.updatedAt && !Number.isNaN(Date.parse(item.updatedAt))
                ? formatShortDate(item.updatedAt)
                : ''
            return (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  borderBottomWidth: highContrast ? 1 : 0.5,
                  borderBottomColor: colors.border,
                  backgroundColor: selected ? colors.selection : 'transparent',
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onLongPress={() =>
                    setSelectedKeys((prev) =>
                      prev.includes(item.key)
                        ? prev.filter((k) => k !== item.key)
                        : [...prev, item.key],
                    )
                  }
                  onPress={() => {
                    if (selectedKeys.length > 0) {
                      setSelectedKeys((prev) =>
                        prev.includes(item.key)
                          ? prev.filter((k) => k !== item.key)
                          : [...prev, item.key],
                      )
                      return
                    }
                    markKeysRead([item.key])
                    onOpenEntry(item)
                  }}
                  style={({ pressed }) => ({
                    flex: 1,
                    minWidth: 0,
                    minHeight: 48,
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: 10,
                    paddingVertical: 10,
                    paddingLeft: 8,
                    paddingRight: 4,
                    borderRadius: 8,
                    backgroundColor: pressed ? colors.selection : 'transparent',
                  })}
                >
                  <View style={{ paddingTop: 2, flexShrink: 0 }}>
                    <Icon name={visual.icon} size={16} color={visual.color} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      {!item.read && (
                        <View
                          style={{
                            width: 5,
                            height: 5,
                            borderRadius: 2.5,
                            backgroundColor: colors.accent,
                            flexShrink: 0,
                          }}
                        />
                      )}
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.text,
                          { flex: 1, fontWeight: item.read ? '400' : '600', fontSize: 15 },
                        ]}
                      >
                        {item.title}
                      </Text>
                      {!!dateLabel && (
                        <Text
                          style={[
                            styles.muted,
                            { fontSize: 12, flexShrink: 0, fontVariant: ['tabular-nums'] },
                          ]}
                        >
                          {dateLabel}
                        </Text>
                      )}
                    </View>
                    {!!attentionDetail(item) && (
                      <Text
                        style={[styles.muted, { fontSize: 13, lineHeight: 17 }]}
                        numberOfLines={1}
                      >
                        {attentionDetail(item)}
                      </Text>
                    )}
                    <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                      {[
                        visual.label,
                        item.runtimeName,
                        item.offline ? uiText('Last saved state') : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                </Pressable>
                {selectedKeys.length === 0 && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Dismiss')}
                    onPress={() =>
                      setDismissedKeys((prev) =>
                        prev.includes(item.key) ? prev : [...prev, item.key],
                      )
                    }
                    style={({ pressed }) => ({
                      width: 44,
                      minHeight: 44,
                      borderRadius: 10,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: pressed ? colors.selection : 'transparent',
                    })}
                  >
                    <Icon name="close" size={14} color={colors.muted} />
                  </Pressable>
                )}
              </View>
            )
          }}
        />
      )}
    </View>
  )
}
