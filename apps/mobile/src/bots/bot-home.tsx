import { Children, isValidElement, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Schema } from 'effect'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, StyleSheet, View } from 'react-native'
import { designTokens } from '@dovo/design'
import {
  botResultSchema,
  responses,
  randomUUID,
  silentOrchestratorTurn,
  groupBotItemsForHome,
  mutableStruct,
  projectBotHomeAttention,
  providerAccountProfileSchema,
  usageRosterEntrySchema,
  type BotAskRecord,
  type BotItem,
  type BotItemStatus,
  type Task,
  type UsageRosterEntry,
  approvalRequestText,
  questionRequestText,
} from '@dovo/protocol'
import { MobileBotAsksLedger } from './bot-asks-ledger'
import { useRuntime } from '../runtime/connection/provider'
import { unsupportedFeatureText } from '../runtime/connection/runtime-support'
import { detailDraftStorage } from '../runtime/state/detail-draft-storage'
import {
  computerDraftKey,
  createDetailDrafts,
  useDetailDraft,
} from '../runtime/state/detail-drafts'
import { ListSectionHeader, NeedsInputMarker } from '../tasks/list/list-section'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { SegmentedChoice } from '../ui/controls/choice'
import { Field } from '../ui/controls/field'
import { Icon } from '../ui/controls/icon'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { useTheme } from '../ui/theme'
import { MobileBotItemDecision } from './bot-item-decision'
import { MobileBotRoomsPanel } from './bot-rooms-and-trust'
import { BotTrustPolicy } from './bot-trust-policy'
import { MobileUsageRoster } from '../workspace/usage-roster-and-handoff'

// An item that was not added yet stays on the device after Bot Home closes.
const newItemDrafts = createDetailDrafts({
  persist: {
    name: 'bot-item-new',
    schema: mutableStruct({ title: Schema.String, doneMeans: Schema.String }),
    storage: detailDraftStorage,
  },
})

type HomeSection = 'suggestions' | 'needs-input' | 'working' | 'waiting' | 'planned' | 'settled'

/** Rows of one section, divided by a hairline. */
function HairlineRows({ children }: { children: ReactNode }) {
  const { colors, highContrast } = useTheme()
  return (
    <View>
      {Children.toArray(children).map((row, index) => (
        <View
          key={isValidElement(row) ? row.key : index}
          style={{
            borderTopWidth: !index ? 0 : highContrast ? 1 : StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
          }}
        >
          {row}
        </View>
      ))}
    </View>
  )
}

/** A compact action at the end of a row. A way out reads in muted ink. */
function RowAction({
  label,
  quiet = false,
  disabled = false,
  onPress,
}: {
  label: string
  quiet?: boolean
  disabled?: boolean
  onPress: () => void
}) {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: designTokens.touchTarget,
        minWidth: designTokens.touchTarget,
        paddingHorizontal: 10,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 8,
        opacity: disabled ? 0.4 : 1,
        backgroundColor: pressed ? colors.selection : 'transparent',
      })}
    >
      <Text
        style={{
          color: quiet ? colors.muted : colors.accent,
          fontSize: 13,
          lineHeight: 18,
          fontWeight: '600',
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}

const rowLayout = { paddingHorizontal: 10, paddingVertical: 8, gap: 6 } as const
const rowDetail = { fontSize: 13, lineHeight: 18 } as const

export function MobileBotHome({
  task,
  onOpenTask,
}: {
  task: Task
  onOpenTask?: (taskId: string) => void
}) {
  const uiText = useInterfaceText()
  const runtime = useRuntime()
  const { profile, snapshot, connected, call } = runtime
  const { colors, styles } = useTheme()
  const newItem = useDetailDraft(
    newItemDrafts,
    computerDraftKey(profile, 'bot-item-new', task.id),
    () => ({ title: '', doneMeans: '' }),
  )
  const { title, doneMeans } = newItem.draft
  const [threadFilter, setThreadFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [collapsed, setCollapsed] = useState<ReadonlySet<HomeSection>>(() => new Set(['settled']))
  const pendingAccess =
    snapshot?.botAccessRequests?.filter(
      (request) => request.botId === task.id && request.status === 'pending',
    ).length ?? 0
  const [tab, setTab] = useState<'items' | 'rooms' | 'trust' | 'usage'>('items')
  const [roster, setRoster] = useState<UsageRosterEntry[]>([])
  const [botAsks, setBotAsks] = useState<BotAskRecord[]>([])
  useEffect(() => {
    if (!connected || !snapshot?.botAsksLedgerSupported) return
    let active = true
    void call('/api/bots/asks/list', { botId: task.id }, Schema.Unknown)
      .then((res) => {
        if (!active) return
        const asks = (res as { asks?: BotAskRecord[] })?.asks
        if (Array.isArray(asks)) setBotAsks(asks)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [connected, snapshot?.botAsksLedgerSupported, task.id, call])

  useEffect(() => {
    if (tab !== 'usage' || !connected || !snapshot?.usageRosterSupported) return
    let active = true
    const rosterSchema = Schema.Struct({
      entries: Schema.Array(usageRosterEntrySchema),
    })
    const fallbackSchema = Schema.Struct({
      accounts: Schema.Array(providerAccountProfileSchema),
    })
    void call('/api/usage/roster', {}, rosterSchema)
      .then((res) => {
        if (!active) return
        setRoster([...res.entries])
      })
      .catch(() =>
        call('/api/provider-accounts/list', {}, fallbackSchema)
          .then((res) => {
            if (!active) return
            setRoster(
              res.accounts.map((acc) => ({
                accountId: acc.id,
                provider: acc.provider,
                label: acc.label,
                computers: [profile?.name ?? 'This computer'],
                activeThreadCount: 0,
                isActiveAccount: acc.active,
                isBotBackup: false,
              })),
            )
          })
          .catch(() => {}),
      )
    return () => {
      active = false
    }
  }, [tab, connected, snapshot?.usageRosterSupported, profile?.name, call])

  const supported = snapshot?.botItemsSupported === true
  const items = useMemo(
    () => (snapshot?.botItems ?? []).filter((item) => item.botId === task.id),
    [snapshot?.botItems, task.id],
  )
  const suggestions = useMemo(
    () =>
      (snapshot?.botSuggestions ?? []).filter((s) => s.botId === task.id && s.status === 'open'),
    [snapshot?.botSuggestions, task.id],
  )
  const grouped = useMemo(() => groupBotItemsForHome(items), [items])
  const attention = useMemo(
    () =>
      projectBotHomeAttention(task.id, profile?.id ?? 'local', {
        sources: [
          {
            runtimeId: profile?.id ?? 'local',
            runtimeName: profile?.name ?? '',
            runtimeIdentity: snapshot?.runtimeId,
            offline: !connected,
            tasks: snapshot?.workspace.tasks ?? [],
            automations: snapshot?.workspace.automations ?? [],
            runs: snapshot?.runs ?? [],
            botItems: items,
            pendingApprovals: (snapshot?.approvals ?? []).map((a) => ({
              id: a.id,
              taskId: a.taskId,
              title: a.title,
              subtitle: approvalRequestText(a),
              createdAt: task.updatedAt ?? task.createdAt,
            })),
            pendingQuestions: (snapshot?.questions ?? [])
              .filter((q) => q.routing !== 'parent')
              .map((q) => ({
                id: q.id,
                taskId: q.taskId,
                title: q.prompt.title || uiText('Needs you'),
                subtitle: questionRequestText(q),
                createdAt: q.createdAt ?? task.updatedAt ?? task.createdAt,
              })),
          },
        ],
      }),
    [task, profile, snapshot, connected, items, uiText],
  )

  if (!supported) {
    return (
      <View style={{ padding: 16 }}>
        <Text style={styles.muted}>
          {unsupportedFeatureText(
            runtime,
            uiText('Update this computer’s Dovo runtime to use Bot Home Work Items.'),
            uiText,
          )}
        </Text>
      </View>
    )
  }

  const runAction = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    } finally {
      setBusy(false)
    }
  }

  const createItem = () =>
    runAction(async () => {
      if (!title.trim()) return
      await call(
        '/api/bot-items/create',
        {
          botId: task.id,
          title: title.trim(),
          doneMeans: doneMeans.trim(),
          status: 'planned',
        },
        Schema.Unknown,
      )
      newItem.clear()
      setAddOpen(false)
    })

  const setStatus = (item: BotItem, status: BotItemStatus) =>
    runAction(() =>
      call(
        '/api/bot-items/update',
        {
          id: item.id,
          expectedRevision: item.revision,
          status,
        },
        Schema.Unknown,
      ),
    )

  const resolveItem = (item: BotItem, selectedValues: string[], comment: string) =>
    runAction(() =>
      call(
        '/api/bot-items/resolve',
        {
          id: item.id,
          expectedRevision: item.revision,
          selectedValues,
          comment,
          nextStatus: 'in-progress',
        },
        Schema.Unknown,
      ),
    )

  const renderItem = (item: BotItem) => {
    const isClosed = item.status === 'done' || item.status === 'canceled'
    return (
      <View key={item.id} style={rowLayout}>
        {item.status === 'needs-you' && <NeedsInputMarker />}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={styles.sectionTitle}>{`#${item.number} ${item.title}`}</Text>
            {!!item.doneMeans && (
              <Text style={[styles.muted, rowDetail]}>
                {`${uiText('Done means')}: ${item.doneMeans}`}
              </Text>
            )}
            {!!item.waitState && (
              <Text style={{ ...rowDetail, color: colors.accent, fontWeight: '600' }}>
                {item.waitState.label}
              </Text>
            )}
          </View>
          {item.status === 'planned' && (
            <RowAction
              label={uiText('Start')}
              disabled={!connected || busy}
              onPress={() => void setStatus(item, 'in-progress')}
            />
          )}
          {!isClosed && (
            <RowAction
              label={uiText('Done')}
              disabled={!connected || busy}
              onPress={() => void setStatus(item, 'done')}
            />
          )}
          {isClosed && (
            <RowAction
              label={uiText('Reopen')}
              disabled={!connected || busy}
              onPress={() => void setStatus(item, 'in-progress')}
            />
          )}
        </View>
        {item.status === 'needs-you' && (
          <MobileBotItemDecision
            item={item}
            disabled={!connected || busy}
            onSend={(selectedValues, comment) => resolveItem(item, selectedValues, comment)}
          />
        )}
      </View>
    )
  }

  const section = (id: HomeSection, title: string, count: number, rows: () => ReactNode) => {
    const expanded = !collapsed.has(id)
    return (
      <View>
        <ListSectionHeader
          section={id}
          title={title}
          count={count}
          expanded={expanded}
          accessibilityLabel={uiText('{value0}, {value1} items', { value0: title, value1: count })}
          spaced
          onPress={() =>
            setCollapsed((current) => {
              const next = new Set(current)
              if (!next.delete(id)) next.add(id)
              return next
            })
          }
        />
        {expanded && <HairlineRows>{rows()}</HairlineRows>}
      </View>
    )
  }

  const followed = task.bot?.followedThreadIds
  const changeFollow = (ids: string[] | null) =>
    runAction(() =>
      call(
        '/api/bots/update',
        { id: task.id, expectedRevision: task.bot?.revision, followedThreadIds: ids },
        botResultSchema,
      ),
    )
  return (
    <ScrollView
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      {snapshot?.botOrchestratorSupported && task.bot && (
        <>
          <Action
            secondary
            disabled={!connected || busy || task.status === 'running'}
            label={
              followed ? uiText('Turn off Orchestrator') : uiText('Enable read-only Orchestrator')
            }
            onPress={() => void changeFollow(followed ? null : [])}
          />
          <Text style={styles.muted}>
            {uiText(
              'Following shares only the thread title and status with this Bot. Answer questions and approve in the original thread. Detaching preserves drafts.',
            )}
          </Text>
          {followed && (
            <>
              {silentOrchestratorTurn(task) && (
                <>
                  <Text>{uiText('This turn ended without a reply.')}</Text>
                  <Action
                    secondary
                    label={uiText('View work')}
                    onPress={() => onOpenTask?.(task.id)}
                  />
                  <Action
                    secondary
                    disabled={!connected || busy}
                    label={uiText('Request summary')}
                    onPress={() =>
                      void runAction(() =>
                        call(
                          '/api/tasks/message',
                          {
                            id: task.id,
                            messageId: randomUUID(),
                            text: 'Summarize the last turn and any worker decisions still needed.',
                            attachmentIds: [],
                          },
                          responses.ok,
                        ),
                      )
                    }
                  />
                </>
              )}
              {followed.map((id) => {
                const worker = snapshot.workspace.tasks.find((t) => t.id === id)
                const waiting = [...snapshot.questions, ...snapshot.approvals].some(
                  (item) => item.taskId === id,
                )
                return (
                  <View key={id} style={{ gap: 4 }}>
                    <Action
                      disabled={!worker || !onOpenTask}
                      secondary
                      label={
                        (worker?.title ?? uiText('Unavailable thread')) +
                        ' · ' +
                        (waiting
                          ? uiText('Needs your input')
                          : (worker?.status ?? uiText('Offline')))
                      }
                      onPress={() => onOpenTask?.(id)}
                    />
                    <Action
                      secondary
                      disabled={!connected || busy}
                      label={uiText('Detach')}
                      onPress={() => void changeFollow(followed.filter((i) => i !== id))}
                    />
                  </View>
                )
              })}
              <Field
                hideLabel
                label={uiText('Find a thread to follow')}
                placeholder={uiText('Find a thread to follow')}
                value={threadFilter}
                onChangeText={setThreadFilter}
              />
              {!!threadFilter.trim() &&
                snapshot.workspace.tasks
                  .filter(
                    (t) =>
                      !t.example &&
                      !t.bot &&
                      !t.replica &&
                      !t.archivedAt &&
                      !followed.includes(t.id) &&
                      t.title.toLowerCase().includes(threadFilter.trim().toLowerCase()),
                  )
                  .slice(0, 8)
                  .map((t) => (
                    <Action
                      key={t.id}
                      secondary
                      label={uiText('Follow · {value0}', { value0: t.title })}
                      disabled={!connected || busy || followed.length >= 32}
                      onPress={() => void changeFollow([...followed, t.id])}
                    />
                  ))}
            </>
          )}
        </>
      )}
      {(snapshot?.botRoomsSupported ||
        snapshot?.botExternalTrustSupported ||
        snapshot?.usageRosterSupported) && (
        <SegmentedChoice
          label={uiText('Bot Home')}
          value={tab}
          items={[
            { id: 'items' as const, name: uiText('Home') },
            ...(snapshot?.botRoomsSupported
              ? [{ id: 'rooms' as const, name: uiText('Bot Rooms') }]
              : []),
            ...(snapshot?.botExternalTrustSupported
              ? [
                  {
                    id: 'trust' as const,
                    name: uiText('Security'),
                    accessibilityLabel: uiText('Security and boundaries'),
                    count: pendingAccess || undefined,
                  },
                ]
              : []),
            ...(snapshot?.usageRosterSupported
              ? [
                  {
                    id: 'usage' as const,
                    name: uiText('Usage'),
                    accessibilityLabel: uiText('Usage Roster'),
                  },
                ]
              : []),
          ]}
          onChange={setTab}
        />
      )}
      {tab === 'rooms' && <MobileBotRoomsPanel botId={task.id} section="rooms" embedded />}
      {tab === 'trust' && (
        <>
          <BotTrustPolicy botId={task.id} />
          <MobileBotRoomsPanel botId={task.id} section="trust" embedded />
        </>
      )}
      {tab === 'usage' && (
        <MobileUsageRoster
          entries={roster}
          onActivateAccount={(accountId) =>
            void call('/api/provider-accounts/activate', { accountId }, Schema.Unknown)
          }
        />
      )}
      {tab === 'items' && (
        <>
          {!connected && <Text style={styles.muted}>{uiText('Last saved state')}</Text>}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          <View style={{ gap: 8 }}>
            <Field
              hideLabel
              label={uiText('Add a work item for this Bot…')}
              placeholder={uiText('Add a work item for this Bot…')}
              autoCapitalize="sentences"
              returnKeyType="done"
              value={title}
              onChangeText={(value) => newItem.setField('title', value)}
              onFocus={() => setAddOpen(true)}
              onSubmitEditing={() => {
                if (connected && !busy && title.trim()) void createItem()
              }}
            />
            {(addOpen || !!title || !!doneMeans) && (
              <>
                <Field
                  hideLabel
                  label={uiText('Done means (optional completion bar)…')}
                  placeholder={uiText('Done means (optional completion bar)…')}
                  autoCapitalize="sentences"
                  value={doneMeans}
                  onChangeText={(value) => newItem.setField('doneMeans', value)}
                />
                <View style={[styles.row, { flexWrap: 'wrap' }]}>
                  <Action
                    label={uiText('Add')}
                    disabled={!connected || busy || !title.trim()}
                    onPress={() => void createItem()}
                  />
                </View>
              </>
            )}
          </View>

          {snapshot?.botLookAroundSupported &&
            suggestions.length > 0 &&
            section('suggestions', uiText('Suggestions'), suggestions.length, () =>
              suggestions.map((suggestion) => (
                <View key={suggestion.id} style={rowLayout}>
                  <View style={{ gap: 2 }}>
                    <Text style={styles.sectionTitle}>{suggestion.title}</Text>
                    <Text style={[styles.muted, rowDetail]}>{suggestion.why}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', marginStart: -10 }}>
                    <RowAction
                      label={uiText('Track as item')}
                      disabled={!connected || busy}
                      onPress={() =>
                        void runAction(() =>
                          call(
                            '/api/bot-suggestions/accept',
                            { id: suggestion.id },
                            Schema.Unknown,
                          ),
                        )
                      }
                    />
                    <RowAction
                      quiet
                      label={uiText('Dismiss')}
                      disabled={!connected || busy}
                      onPress={() =>
                        void runAction(() =>
                          call(
                            '/api/bot-suggestions/dismiss',
                            { id: suggestion.id },
                            Schema.Unknown,
                          ),
                        )
                      }
                    />
                  </View>
                </View>
              )),
            )}

          {(attention.length > 0 || grouped.needsYou.length > 0) &&
            section(
              'needs-input',
              uiText('Needs you'),
              Math.max(attention.length, grouped.needsYou.length),
              () => [
                ...attention
                  .filter((entry) => entry.kind !== 'bot-item-decision')
                  .map((entry) => (
                    <Pressable
                      key={entry.key}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !entry.taskId }}
                      disabled={!entry.taskId}
                      onPress={() => entry.taskId && onOpenTask?.(entry.taskId)}
                      style={({ pressed }) => ({
                        ...rowLayout,
                        minHeight: designTokens.touchTarget,
                        flexDirection: 'row',
                        alignItems: 'center',
                        borderRadius: 8,
                        backgroundColor: pressed ? colors.selection : 'transparent',
                      })}
                    >
                      <NeedsInputMarker />
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text style={styles.sectionTitle}>{entry.title}</Text>
                        <Text style={[styles.muted, rowDetail]}>{entry.subtitle}</Text>
                      </View>
                      {!!entry.taskId && <Icon name="next" size={14} color={colors.muted} />}
                    </Pressable>
                  )),
                ...grouped.needsYou.map(renderItem),
              ],
            )}

          {grouped.inProgress.length > 0 &&
            section('working', uiText('In progress'), grouped.inProgress.length, () =>
              grouped.inProgress.map(renderItem),
            )}

          {grouped.waiting.length > 0 &&
            section('waiting', uiText('Waiting'), grouped.waiting.length, () =>
              grouped.waiting.map(renderItem),
            )}

          {grouped.planned.length > 0 &&
            section('planned', uiText('Planned'), grouped.planned.length, () =>
              grouped.planned.map(renderItem),
            )}

          {snapshot?.botAsksLedgerSupported && botAsks.length > 0 && (
            <MobileBotAsksLedger asks={botAsks} />
          )}

          {grouped.closed.length > 0 &&
            section('settled', uiText('Closed'), grouped.closed.length, () =>
              grouped.closed.map(renderItem),
            )}
        </>
      )}
    </ScrollView>
  )
}
