import { useEffect, useMemo, useState } from 'react'
import { Schema } from 'effect'
import { CheckCircle2, Clock, Inbox, Play, Plus, RotateCcw, UserCheck } from 'lucide-react'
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
import { BotAsksLedgerPanel } from '../chat/competitive-workspace-ui'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import { BotRoomsPanel, BotSecurityTransparencyPanel } from './bot-rooms-and-trust'
import { LiveUsageRosterPanel } from './usage-roster-and-handoff'

export function BotHomePanel({
  task,
  onOpenTask,
}: {
  task: Task
  onOpenTask?: (taskId: string) => void
}) {
  const uiText = useInterfaceText()
  const { workspace, snapshot, activeRuntimeId, connected, request } = useWorkspace()
  const supported = snapshot?.botItemsSupported === true
  const [title, setTitle] = useState('')
  const [doneMeans, setDoneMeans] = useState('')
  const [creating, setCreating] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [showClosed, setShowClosed] = useState(false)
  const [botAsks, setBotAsks] = useState<BotAskRecord[]>([])
  useEffect(() => {
    if (!connected || !snapshot?.botAsksLedgerSupported) return
    let live = true
    void request('/api/bots/asks/list', { botId: task.id }, Schema.Unknown)
      .then((res) => {
        if (!live) return
        const list = (res as { asks?: BotAskRecord[] })?.asks
        if (Array.isArray(list)) setBotAsks(list)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [connected, snapshot?.botAsksLedgerSupported, request, task.id])
  const [sectionTab, setSectionTab] = useState<'items' | 'rooms' | 'trust' | 'usage'>('items')
  const [rosterEntries, setRosterEntries] = useState<UsageRosterEntry[]>([])
  const [resolveComments, setResolveComments] = useState<Record<string, string>>({})
  const [selectedChoices, setSelectedChoices] = useState<Record<string, string[]>>({})

  useEffect(() => {
    if (sectionTab !== 'usage' || !connected || !snapshot?.usageRosterSupported) return
    let active = true
    const rosterSchema = Schema.Struct({
      entries: Schema.Array(usageRosterEntrySchema),
    })
    const fallbackSchema = Schema.Struct({
      accounts: Schema.Array(providerAccountProfileSchema),
    })
    void request('/api/usage/roster', {}, rosterSchema)
      .then((res) => {
        if (!active) return
        setRosterEntries([...res.entries])
      })
      .catch(() =>
        request('/api/provider-accounts/list', {}, fallbackSchema)
          .then((res) => {
            if (!active) return
            setRosterEntries(
              res.accounts.map((acc) => ({
                accountId: acc.id,
                provider: acc.provider,
                label: acc.label,
                computers: [snapshot?.runtimeHost ?? 'This computer'],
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
  }, [sectionTab, connected, snapshot?.usageRosterSupported, snapshot?.runtimeHost, request])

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
  const otherBots = useMemo(
    () => workspace.tasks.filter((t) => t.bot && t.id !== task.id && !t.archivedAt && !t.replica),
    [workspace.tasks, task.id],
  )

  const attentionEntries = useMemo(
    () =>
      projectBotHomeAttention(task.id, activeRuntimeId ?? 'local', {
        sources: [
          {
            runtimeId: activeRuntimeId ?? 'local',
            runtimeName: snapshot?.runtimeHost ?? 'This computer',
            runtimeIdentity: snapshot?.runtimeId,
            offline: !connected,
            tasks: workspace.tasks,
            automations: workspace.automations,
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
              title: q.prompt.title || 'Question waiting for you',
              createdAt: q.createdAt ?? task.updatedAt ?? task.createdAt,
            })),
          },
        ],
      }),
    [task, activeRuntimeId, snapshot, connected, workspace, items],
  )

  if (!supported) {
    return (
      <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
        {uiText('Update this computer’s Dovo runtime to use Bot Home Work Items.')}
      </div>
    )
  }

  const createItem = async () => {
    if (!title.trim() || !connected) return
    setCreating(true)
    setError('')
    try {
      await request(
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
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setCreating(false)
    }
  }

  const setStatus = async (item: BotItem, status: BotItemStatus) => {
    if (!connected) return
    setBusyId(item.id)
    setError('')
    try {
      await request(
        '/api/bot-items/update',
        {
          id: item.id,
          expectedRevision: item.revision,
          status,
        },
        Schema.Unknown,
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId('')
    }
  }

  const resolveItem = async (item: BotItem, nextStatus: 'in-progress' | 'done' = 'in-progress') => {
    if (!connected) return
    setBusyId(item.id)
    setError('')
    try {
      await request(
        '/api/bot-items/resolve',
        {
          id: item.id,
          expectedRevision: item.revision,
          selectedValues: selectedChoices[item.id] ?? [],
          comment: resolveComments[item.id] ?? '',
          nextStatus,
        },
        Schema.Unknown,
      )
      setResolveComments((prev) => ({ ...prev, [item.id]: '' }))
      setSelectedChoices((prev) => ({ ...prev, [item.id]: [] }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId('')
    }
  }

  const reassignItem = async (item: BotItem, target: string) => {
    if (!connected) return
    setBusyId(item.id)
    setError('')
    try {
      await request(
        '/api/bot-items/reassign',
        {
          id: item.id,
          expectedRevision: item.revision,
          assignee: target === 'owner' ? { kind: 'owner' } : { kind: 'bot', botId: target },
        },
        Schema.Unknown,
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId('')
    }
  }

  const toggleChoice = (itemId: string, value: string, multi?: boolean) => {
    setSelectedChoices((prev) => {
      const current = prev[itemId] ?? []
      if (!multi) return { ...prev, [itemId]: [value] }
      return {
        ...prev,
        [itemId]: current.includes(value)
          ? current.filter((v) => v !== value)
          : [...current, value],
      }
    })
  }

  const renderItemCard = (item: BotItem) => {
    const busy = busyId === item.id
    const isClosed = item.status === 'done' || item.status === 'canceled'
    return (
      <div
        key={item.id}
        className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-xs"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-medium text-foreground">
              <span className="mr-1.5 text-muted-foreground tabular-nums">#{item.number}</span>
              {item.title}
            </div>
            {!!item.doneMeans && (
              <div className="mt-0.5 text-muted-foreground">
                {uiText('Done means')}: {item.doneMeans}
              </div>
            )}
          </div>
          {item.waitState && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-status-warning-border bg-status-warning-soft px-2 py-0.5 text-[11px] font-medium text-status-warning">
              <Clock className="size-3" />
              {item.waitState.label}
            </span>
          )}
        </div>

        {item.status === 'needs-you' && item.needsYou && (
          <div className="flex flex-col gap-2 rounded-md border border-primary/30 bg-primary/5 p-2.5">
            {!!item.needsYou.comment && <p className="text-foreground">{item.needsYou.comment}</p>}
            {item.needsYou.prompt && (
              <div className="flex flex-col gap-1.5">
                <div className="font-medium text-foreground">{item.needsYou.prompt.ask}</div>
                <div className="flex flex-wrap gap-1.5">
                  {item.needsYou.prompt.options.map((opt) => {
                    const active = (selectedChoices[item.id] ?? []).includes(opt.value)
                    return (
                      <Button
                        key={opt.value}
                        size="sm"
                        variant={active ? 'default' : 'outline'}
                        disabled={!connected || busy}
                        onClick={() =>
                          toggleChoice(item.id, opt.value, item.needsYou?.prompt?.multi)
                        }
                      >
                        {opt.label}
                        {opt.recommended ? ` · ${uiText('Recommended')}` : ''}
                      </Button>
                    )
                  })}
                </div>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <Input
                value={resolveComments[item.id] ?? ''}
                onChange={(e) =>
                  setResolveComments((prev) => ({ ...prev, [item.id]: e.target.value }))
                }
                placeholder={uiText('Add a note or decision…')}
                className="h-7 text-xs"
                disabled={!connected || busy}
              />
              <Button
                size="sm"
                disabled={!connected || busy}
                onClick={() => resolveItem(item, 'in-progress')}
              >
                {uiText('Send decision')}
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1">
            {item.links.map((link) => (
              <button
                key={`${link.kind}:${link.target}`}
                type="button"
                className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                onClick={() => {
                  if ((link.kind === 'worker' || link.kind === 'thread') && onOpenTask) {
                    onOpenTask(link.target)
                  }
                }}
              >
                {link.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {!isClosed && (
              <Select
                disabled={!connected || busy}
                value={item.assignee.kind === 'owner' ? 'owner' : item.assignee.botId}
                onValueChange={(value) => void reassignItem(item, value)}
              >
                <SelectTrigger
                  aria-label={uiText('Reassign item')}
                  className="h-7 w-auto min-w-28 px-2 text-[11px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={task.id}>{task.title}</SelectItem>
                  <SelectItem value="owner">{uiText('Assign to me')}</SelectItem>
                  {otherBots.map((bot) => (
                    <SelectItem key={bot.id} value={bot.id}>
                      {bot.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {item.status === 'planned' && (
              <Button
                size="sm"
                variant="outline"
                disabled={!connected || busy}
                onClick={() => setStatus(item, 'in-progress')}
              >
                <Play className="mr-1 size-3" />
                {uiText('Start')}
              </Button>
            )}
            {!isClosed && (
              <Button
                size="sm"
                variant="ghost"
                disabled={!connected || busy}
                onClick={() => setStatus(item, 'done')}
              >
                <CheckCircle2 className="mr-1 size-3" />
                {uiText('Done')}
              </Button>
            )}
            {isClosed && (
              <Button
                size="sm"
                variant="outline"
                disabled={!connected || busy}
                onClick={() => setStatus(item, 'in-progress')}
              >
                <RotateCcw className="mr-1 size-3" />
                {uiText('Reopen')}
              </Button>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <section aria-label={uiText('Bot Home')} className="flex flex-col gap-3 p-3">
      {(snapshot?.botRoomsSupported ||
        snapshot?.botExternalTrustSupported ||
        snapshot?.usageRosterSupported) && (
        <div className="flex flex-wrap items-center gap-1 border-b border-border pb-2">
          <Button
            size="sm"
            variant={sectionTab === 'items' ? 'default' : 'ghost'}
            onClick={() => setSectionTab('items')}
          >
            {uiText('Work items')}
          </Button>
          {snapshot?.botRoomsSupported && (
            <Button
              size="sm"
              variant={sectionTab === 'rooms' ? 'default' : 'ghost'}
              onClick={() => setSectionTab('rooms')}
            >
              {uiText('Bot Rooms')}
            </Button>
          )}
          {snapshot?.botExternalTrustSupported && (
            <Button
              size="sm"
              variant={sectionTab === 'trust' ? 'default' : 'ghost'}
              onClick={() => setSectionTab('trust')}
            >
              {uiText('Security and boundaries')}
            </Button>
          )}
          {snapshot?.usageRosterSupported && (
            <Button
              size="sm"
              variant={sectionTab === 'usage' ? 'default' : 'ghost'}
              onClick={() => setSectionTab('usage')}
            >
              {uiText('Usage Roster')}
            </Button>
          )}
        </div>
      )}

      {sectionTab === 'rooms' && <BotRoomsPanel rooms={snapshot?.botRooms ?? []} />}
      {sectionTab === 'trust' && (
        <BotSecurityTransparencyPanel
          botId={task.id}
          accessRequests={snapshot?.botAccessRequests ?? []}
        />
      )}
      {sectionTab === 'usage' && (
        <LiveUsageRosterPanel
          entries={rosterEntries}
          onActivateAccount={(accountId) => {
            void request('/api/provider-accounts/activate', { accountId }, Schema.Unknown)
          }}
        />
      )}

      {sectionTab === 'items' && (
        <>
          {!connected && (
            <div className="rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
              {uiText('Last saved state')} — {uiText('Reconnect to update Bot items.')}
            </div>
          )}
          {!!error && (
            <div
              role="alert"
              className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          {/* Quick add item */}
          <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/20 p-2.5">
            <div className="flex items-center gap-1.5">
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={uiText('Add a work item for this Bot…')}
                className="h-8 text-xs"
                disabled={!connected || creating}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && title.trim()) void createItem()
                }}
              />
              <Button
                size="sm"
                disabled={!connected || creating || !title.trim()}
                onClick={createItem}
              >
                <Plus className="mr-1 size-3.5" />
                {uiText('Add')}
              </Button>
            </div>
            <Input
              value={doneMeans}
              onChange={(e) => setDoneMeans(e.target.value)}
              placeholder={uiText('Done means (optional completion bar)…')}
              className="h-7 text-xs"
              disabled={!connected || creating}
            />
          </div>

          {/* Proactive Look Around Suggestions */}
          {snapshot?.botLookAroundSupported && suggestions.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-foreground">
                {uiText('Suggestions')} ({suggestions.length})
              </h3>
              {suggestions.map((suggestion) => (
                <div
                  key={suggestion.id}
                  className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/30 p-3 text-xs"
                >
                  <div className="font-medium text-foreground">{suggestion.title}</div>
                  <div className="text-muted-foreground">{suggestion.why}</div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <Button
                      size="sm"
                      disabled={!connected || busyId === suggestion.id}
                      onClick={async () => {
                        setBusyId(suggestion.id)
                        try {
                          await request(
                            '/api/bot-suggestions/accept',
                            { id: suggestion.id },
                            Schema.Unknown,
                          )
                        } catch (cause) {
                          setError(cause instanceof Error ? cause.message : String(cause))
                        } finally {
                          setBusyId('')
                        }
                      }}
                    >
                      {uiText('Track as item')}
                    </Button>
                    {snapshot?.botDigestSupported && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!connected || busyId === suggestion.id}
                          onClick={async () => {
                            setBusyId(suggestion.id)
                            try {
                              await request(
                                '/api/bots/suggestions/feedback',
                                { id: suggestion.id, feedback: 'useful' },
                                Schema.Unknown,
                              )
                            } catch (cause) {
                              setError(cause instanceof Error ? cause.message : String(cause))
                            } finally {
                              setBusyId('')
                            }
                          }}
                        >
                          {uiText('Useful')}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!connected || busyId === suggestion.id}
                          onClick={async () => {
                            setBusyId(suggestion.id)
                            try {
                              await request(
                                '/api/bots/suggestions/feedback',
                                { id: suggestion.id, feedback: 'not_useful' },
                                Schema.Unknown,
                              )
                            } catch (cause) {
                              setError(cause instanceof Error ? cause.message : String(cause))
                            } finally {
                              setBusyId('')
                            }
                          }}
                        >
                          {uiText('Not useful')}
                        </Button>
                      </>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!connected || busyId === suggestion.id}
                      onClick={async () => {
                        setBusyId(suggestion.id)
                        try {
                          await request(
                            '/api/bot-suggestions/dismiss',
                            { id: suggestion.id },
                            Schema.Unknown,
                          )
                        } catch (cause) {
                          setError(cause instanceof Error ? cause.message : String(cause))
                        } finally {
                          setBusyId('')
                        }
                      }}
                    >
                      {uiText('Dismiss')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Needs you (Unified from shared Attention Projection + Needs-you Bot Items) */}
          {(attentionEntries.length > 0 || grouped.needsYou.length > 0) && (
            <div className="flex flex-col gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Inbox className="size-3.5 text-primary" />
                {uiText('Needs you')} ({Math.max(attentionEntries.length, grouped.needsYou.length)})
              </h3>
              {attentionEntries
                .filter((entry) => entry.kind !== 'bot-item-decision')
                .map((entry) => (
                  <div
                    key={entry.key}
                    className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-foreground">{entry.title}</div>
                      <div className="truncate text-muted-foreground">{entry.subtitle}</div>
                    </div>
                    {entry.taskId && onOpenTask && (
                      <Button size="sm" variant="outline" onClick={() => onOpenTask(entry.taskId!)}>
                        {uiText('Open')}
                      </Button>
                    )}
                  </div>
                ))}
              {grouped.needsYou.map(renderItemCard)}
            </div>
          )}

          {/* In progress */}
          {grouped.inProgress.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-foreground">
                {uiText('In progress')} ({grouped.inProgress.length})
              </h3>
              {grouped.inProgress.map(renderItemCard)}
            </div>
          )}

          {/* Waiting */}
          {grouped.waiting.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Clock className="size-3.5 text-status-warning" />
                {uiText('Waiting')} ({grouped.waiting.length})
              </h3>
              {grouped.waiting.map(renderItemCard)}
            </div>
          )}

          {/* Planned */}
          {grouped.planned.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-foreground">
                {uiText('Planned')} ({grouped.planned.length})
              </h3>
              {grouped.planned.map(renderItemCard)}
            </div>
          )}

          {/* Empty state */}
          {items.length === 0 && attentionEntries.length === 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
              <UserCheck className="size-4" />
              {uiText(
                'No open Bot items yet. Add one above or ask this Bot to track a deliverable.',
              )}
            </div>
          )}

          {snapshot?.botAsksLedgerSupported && botAsks.length > 0 && (
            <BotAsksLedgerPanel supported asks={botAsks} />
          )}

          {/* Closed */}
          {grouped.closed.length > 0 && (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                className="text-left text-xs font-semibold text-muted-foreground hover:text-foreground"
                onClick={() => setShowClosed((prev) => !prev)}
              >
                {showClosed ? uiText('Hide closed') : uiText('Closed')} ({grouped.closed.length})
              </button>
              {showClosed && grouped.closed.map(renderItemCard)}
            </div>
          )}
        </>
      )}
    </section>
  )
}
