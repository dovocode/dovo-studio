import { useEffect, useMemo, useState } from 'react'
import { Schema } from 'effect'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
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
import { detailDraftStorage } from '../runtime/state/detail-draft-storage'
import {
  computerDraftKey,
  createDetailDrafts,
  useDetailDraft,
} from '../runtime/state/detail-drafts'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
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

export function MobileBotHome({
  task,
  onOpenTask,
}: {
  task: Task
  onOpenTask?: (taskId: string) => void
}) {
  const uiText = useInterfaceText()
  const { profile, snapshot, connected, call } = useRuntime()
  const { colors, styles, highContrast } = useTheme()
  const newItem = useDetailDraft(
    newItemDrafts,
    computerDraftKey(profile, 'bot-item-new', task.id),
    () => ({ title: '', doneMeans: '' }),
  )
  const { title, doneMeans } = newItem.draft
  const [threadFilter, setThreadFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showClosed, setShowClosed] = useState(false)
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
      <View
        key={item.id}
        style={{
          padding: 12,
          borderRadius: 12,
          borderWidth: highContrast ? 1 : 0,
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
          <Text style={{ color: colors.accent, fontSize: 14, lineHeight: 18, fontWeight: '600' }}>
            {item.waitState.label}
          </Text>
        )}
        {item.status === 'needs-you' && (
          <MobileBotItemDecision
            item={item}
            disabled={!connected || busy}
            onSend={(selectedValues, comment) => resolveItem(item, selectedValues, comment)}
          />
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
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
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
              <TextInput
                style={styles.text}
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
          {snapshot?.botExternalTrustSupported && (
            <Action
              secondary={tab !== 'trust'}
              label={
                pendingAccess
                  ? uiText('Security and boundaries ({value0})', { value0: pendingAccess })
                  : uiText('Security and boundaries')
              }
              onPress={() => setTab('trust')}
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
      {tab === 'rooms' && <MobileBotRoomsPanel botId={task.id} section="rooms" />}
      {tab === 'trust' && (
        <>
          <BotTrustPolicy botId={task.id} />
          <MobileBotRoomsPanel botId={task.id} section="trust" />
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
            <TextInput
              value={title}
              onChangeText={(value) => newItem.setField('title', value)}
              accessibilityLabel={uiText('Add a work item for this Bot…')}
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
              onChangeText={(value) => newItem.setField('doneMeans', value)}
              accessibilityLabel={uiText('Done means (optional completion bar)…')}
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
              <Text style={{ fontWeight: '700', fontSize: 17 }}>
                {`${uiText('Suggestions')} (${suggestions.length})`}
              </Text>
              {suggestions.map((suggestion) => (
                <View
                  key={suggestion.id}
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    borderWidth: highContrast ? 1 : 0,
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
              <Text style={{ fontWeight: '700', fontSize: 17 }}>
                {`${uiText('Needs you')} (${Math.max(attention.length, grouped.needsYou.length)})`}
              </Text>
              {attention
                .filter((entry) => entry.kind !== 'bot-item-decision')
                .map((entry) => (
                  <Pressable
                    key={entry.key}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !entry.taskId }}
                    disabled={!entry.taskId}
                    onPress={() => entry.taskId && onOpenTask?.(entry.taskId)}
                    style={({ pressed }) => ({
                      padding: 12,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: colors.accent,
                      backgroundColor: pressed ? colors.selection : colors.surface,
                      gap: 4,
                    })}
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
              <Text style={{ fontWeight: '700', fontSize: 17 }}>
                {`${uiText('In progress')} (${grouped.inProgress.length})`}
              </Text>
              {grouped.inProgress.map(renderItem)}
            </View>
          )}

          {grouped.waiting.length > 0 && (
            <View style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', fontSize: 17 }}>
                {`${uiText('Waiting')} (${grouped.waiting.length})`}
              </Text>
              {grouped.waiting.map(renderItem)}
            </View>
          )}

          {grouped.planned.length > 0 && (
            <View style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', fontSize: 17 }}>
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
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showClosed }}
                onPress={() => setShowClosed((prev) => !prev)}
                style={{ minHeight: 44, justifyContent: 'center' }}
              >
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
