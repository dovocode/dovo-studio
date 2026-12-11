import { useEffect, useMemo, useState } from 'react'
import { Schema } from 'effect'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import {
  groupBotItemsForHome,
  projectBotHomeAttention,
  providerAccountProfileSchema,
  usageRosterEntrySchema,
  type BotAskRecord,
  type BotItem,
  type BotItemStatus,
  type Task,
  type UsageRosterEntry,
} from '@dovo/protocol'
import { MobileBotAsksLedger } from '../tasks/competitive-mobile-ui'
import { useRuntime } from '../runtime/connection/provider'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'
import { MobileBotRoomsPanel } from './bot-rooms-and-trust'
import { MobileUsageRoster } from '../workspace/usage-roster-and-handoff'

export function MobileBotHome({
  task,
  onOpenTask,
}: {
  task: Task
  onOpenTask?: (taskId: string) => void
}) {
  const uiText = useInterfaceText()
  const { profile, snapshot, connected, call } = useRuntime()
  const { colors, styles } = useTheme()
  const [title, setTitle] = useState('')
  const [doneMeans, setDoneMeans] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showClosed, setShowClosed] = useState(false)
  const [tab, setTab] = useState<'items' | 'rooms' | 'usage'>('items')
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
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [choices, setChoices] = useState<Record<string, string[]>>({})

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
              subtitle: a.detail,
              createdAt: task.updatedAt ?? task.createdAt,
            })),
            pendingQuestions: (snapshot?.questions ?? []).map((q) => ({
              id: q.id,
              taskId: q.taskId,
              title: q.prompt.title || uiText('Needs you'),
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
          {uiText('Update this computer’s Dovo runtime to use Bot Home Work Items.')}
        </Text>
      </View>
    )
  }

  const runAction = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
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
      setTitle('')
      setDoneMeans('')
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

  const resolveItem = (item: BotItem) =>
    runAction(async () => {
      await call(
        '/api/bot-items/resolve',
        {
          id: item.id,
          expectedRevision: item.revision,
          selectedValues: choices[item.id] ?? [],
          comment: notes[item.id] ?? '',
          nextStatus: 'in-progress',
        },
        Schema.Unknown,
      )
      setNotes((prev) => ({ ...prev, [item.id]: '' }))
      setChoices((prev) => ({ ...prev, [item.id]: [] }))
    })

  const renderItem = (item: BotItem) => {
    const isClosed = item.status === 'done' || item.status === 'canceled'
    return (
      <View
        key={item.id}
        style={{
          padding: 12,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          gap: 8,
        }}
      >
        <Text style={{ fontWeight: '600', fontSize: 16, lineHeight: 22 }}>
          {`#${item.number} ${item.title}`}
        </Text>
        {!!item.doneMeans && (
          <Text style={[styles.muted, { fontSize: 14, lineHeight: 19 }]}>
            {`${uiText('Done means')}: ${item.doneMeans}`}
          </Text>
        )}
        {!!item.waitState && (
          <Text style={{ color: colors.accent, fontSize: 13.5, lineHeight: 18, fontWeight: '600' }}>
            {item.waitState.label}
          </Text>
        )}
        {item.status === 'needs-you' && item.needsYou && (
          <View style={{ gap: 8 }}>
            {!!item.needsYou.comment && <Text>{item.needsYou.comment}</Text>}
            {!!item.needsYou.prompt && (
              <View style={{ gap: 6 }}>
                <Text style={{ fontWeight: '600' }}>{item.needsYou.prompt.ask}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {item.needsYou.prompt.options.map((opt) => {
                    const selected = (choices[item.id] ?? []).includes(opt.value)
                    return (
                      <Pressable
                        key={opt.value}
                        disabled={!connected || busy}
                        onPress={() =>
                          setChoices((prev) => ({
                            ...prev,
                            [item.id]: item.needsYou?.prompt?.multi
                              ? selected
                                ? (prev[item.id] ?? []).filter((v) => v !== opt.value)
                                : [...(prev[item.id] ?? []), opt.value]
                              : [opt.value],
                          }))
                        }
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 16,
                          borderWidth: 1,
                          borderColor: selected ? colors.accent : colors.border,
                          backgroundColor: selected ? colors.elevated : colors.surface,
                        }}
                      >
                        <Text style={{ fontSize: 13.5, lineHeight: 18 }}>{opt.label}</Text>
                      </Pressable>
                    )
                  })}
                </View>
              </View>
            )}
            <TextInput
              value={notes[item.id] ?? ''}
              onChangeText={(value) => setNotes((prev) => ({ ...prev, [item.id]: value }))}
              placeholder={uiText('Add a note or decision…')}
              placeholderTextColor={colors.muted}
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                color: colors.text,
              }}
            />
            <Action
              label={uiText('Send decision')}
              disabled={!connected || busy}
              onPress={() => void resolveItem(item)}
            />
          </View>
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {item.status === 'planned' && (
            <Action
              label={uiText('Start')}
              disabled={!connected || busy}
              onPress={() => void setStatus(item, 'in-progress')}
            />
          )}
          {!isClosed && (
            <Action
              label={uiText('Done')}
              disabled={!connected || busy}
              onPress={() => void setStatus(item, 'done')}
            />
          )}
          {isClosed && (
            <Action
              label={uiText('Reopen')}
              disabled={!connected || busy}
              onPress={() => void setStatus(item, 'in-progress')}
            />
          )}
        </View>
      </View>
    )
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      {(snapshot?.botRoomsSupported || snapshot?.usageRosterSupported) && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Action
            secondary={tab !== 'items'}
            label={uiText('Home')}
            onPress={() => setTab('items')}
          />
          {snapshot?.botRoomsSupported && (
            <Action
              secondary={tab !== 'rooms'}
              label={uiText('Bot Rooms')}
              onPress={() => setTab('rooms')}
            />
          )}
          {snapshot?.usageRosterSupported && (
            <Action
              secondary={tab !== 'usage'}
              label={uiText('Usage Roster')}
              onPress={() => setTab('usage')}
            />
          )}
        </View>
      )}
      {tab === 'rooms' && <MobileBotRoomsPanel botId={task.id} />}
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
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder={uiText('Add a work item for this Bot…')}
              placeholderTextColor={colors.muted}
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                color: colors.text,
              }}
            />
            <TextInput
              value={doneMeans}
              onChangeText={setDoneMeans}
              placeholder={uiText('Done means (optional completion bar)…')}
              placeholderTextColor={colors.muted}
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                color: colors.text,
              }}
            />
            <Action
              label={uiText('Add')}
              disabled={!connected || busy || !title.trim()}
              onPress={() => void createItem()}
            />
          </View>

          {snapshot?.botLookAroundSupported && suggestions.length > 0 && (
            <View style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', fontSize: 16.5 }}>
                {`${uiText('Suggestions')} (${suggestions.length})`}
              </Text>
              {suggestions.map((suggestion) => (
                <View
                  key={suggestion.id}
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.surface,
                    gap: 6,
                  }}
                >
                  <Text style={{ fontWeight: '600', fontSize: 16, lineHeight: 22 }}>
                    {suggestion.title}
                  </Text>
                  <Text style={[styles.muted, { fontSize: 14, lineHeight: 19 }]}>
                    {suggestion.why}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Action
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
                    <Action
                      secondary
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
              ))}
            </View>
          )}

          {(attention.length > 0 || grouped.needsYou.length > 0) && (
            <View style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', fontSize: 16.5 }}>
                {`${uiText('Needs you')} (${Math.max(attention.length, grouped.needsYou.length)})`}
              </Text>
              {attention
                .filter((entry) => entry.kind !== 'bot-item-decision')
                .map((entry) => (
                  <Pressable
                    key={entry.key}
                    onPress={() => entry.taskId && onOpenTask?.(entry.taskId)}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: colors.accent,
                      backgroundColor: colors.surface,
                      gap: 4,
                    }}
                  >
                    <Text style={{ fontWeight: '600' }}>{entry.title}</Text>
                    <Text style={styles.muted}>{entry.subtitle}</Text>
                  </Pressable>
                ))}
              {grouped.needsYou.map(renderItem)}
            </View>
          )}

          {grouped.inProgress.length > 0 && (
            <View style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', fontSize: 16.5 }}>
                {`${uiText('In progress')} (${grouped.inProgress.length})`}
              </Text>
              {grouped.inProgress.map(renderItem)}
            </View>
          )}

          {grouped.waiting.length > 0 && (
            <View style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', fontSize: 16.5 }}>
                {`${uiText('Waiting')} (${grouped.waiting.length})`}
              </Text>
              {grouped.waiting.map(renderItem)}
            </View>
          )}

          {grouped.planned.length > 0 && (
            <View style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', fontSize: 16.5 }}>
                {`${uiText('Planned')} (${grouped.planned.length})`}
              </Text>
              {grouped.planned.map(renderItem)}
            </View>
          )}

          {snapshot?.botAsksLedgerSupported && botAsks.length > 0 && (
            <MobileBotAsksLedger asks={botAsks} />
          )}

          {grouped.closed.length > 0 && (
            <View style={{ gap: 8 }}>
              <Pressable onPress={() => setShowClosed((prev) => !prev)}>
                <Text style={styles.muted}>
                  {`${showClosed ? uiText('Hide closed') : uiText('Closed')} (${grouped.closed.length})`}
                </Text>
              </Pressable>
              {showClosed && grouped.closed.map(renderItem)}
            </View>
          )}
        </>
      )}
    </ScrollView>
  )
}
