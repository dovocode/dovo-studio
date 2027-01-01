import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Copy, Shield } from 'lucide-react'
import { Schema } from 'effect'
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
  approvalRequestText,
  questionRequestText,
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
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { BotItemDecision, useBotHomeDraft } from './bot-item-decision'
import { BotCapabilityBar } from './bot-capability-bar'
import { BotIntelligenceSummary } from './bot-intelligence-summary'
import {
  filterBotItems,
  formatBotStatusBriefMarkdown,
  readBotHomeTab,
  summarizeBotEffectivePermissions,
  writeBotHomeTab,
  type BotHomeTabId,
  type BotItemStatusFilter,
} from './bot-refinements'
import { BotSecurityTransparencyPanel } from './bot-rooms-and-trust'
import { BotRoomsPanel } from './rooms/bot-rooms-panel'
import { unreadRooms } from './rooms/room-model'
import { useSeenRooms } from './rooms/use-seen-rooms'
import { OrchestratorPanel } from './orchestrator/orchestrator-panel'
import { LiveUsageRosterPanel } from './usage-roster-and-handoff'

type HomeTab = BotHomeTabId

/** A heading with its count, then flat rows. */
function HomeSection({
  title,
  count,
  children,
}: {
  title: string
  count: number
  children: ReactNode
}) {
  return (
    <div>
      <h3 className="flex items-baseline gap-1.5 text-xs font-medium text-foreground">
        {title}
        <span className="text-micro font-normal tabular-nums text-muted-foreground">{count}</span>
      </h3>
      <div className="divide-y divide-border-hairline">{children}</div>
    </div>
  )
}

export function BotHomePanel({
  task,
  onOpenTask,
  onOpenSettings,
  onOpenRoutines,
}: {
  task: Task
  onOpenTask?: (taskId: string) => void
  onOpenSettings?: () => void
  onOpenRoutines?: () => void
}) {
  const uiText = useInterfaceText()
  const { workspace, snapshot, activeRuntimeId, connected, request } = useWorkspace()
  const supported = snapshot?.botItemsSupported === true
  const [title, setTitle] = useBotHomeDraft(task.id, 'new-item', 'title')
  const [doneMeans, setDoneMeans] = useBotHomeDraft(task.id, 'new-item', 'done-means')
  const [creating, setCreating] = useState(false)
  const [quickAddFocused, setQuickAddFocused] = useState(false)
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
  const getStorage = (): Storage | undefined => {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : undefined
    } catch {
      return undefined
    }
  }
  const [sectionTab, setSectionTabState] = useState<HomeTab>(() =>
    readBotHomeTab(getStorage(), task.id),
  )
  const setSectionTab = (next: HomeTab) => {
    setSectionTabState(next)
    writeBotHomeTab(getStorage(), task.id, next)
  }
  useEffect(() => {
    setSectionTabState(readBotHomeTab(getStorage(), task.id))
  }, [task.id])
  const [itemQuery, setItemQuery] = useState('')
  const [itemStatusFilter, setItemStatusFilter] = useState<BotItemStatusFilter>('all')
  const [copiedBrief, setCopiedBrief] = useState(false)
  const [rosterEntries, setRosterEntries] = useState<UsageRosterEntry[]>([])
  const { seen } = useSeenRooms()
  const unread = unreadRooms(snapshot?.botRooms ?? [], seen)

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
  const filteredItems = useMemo(
    () => filterBotItems(items, itemQuery, itemStatusFilter),
    [items, itemQuery, itemStatusFilter],
  )
  const grouped = useMemo(() => groupBotItemsForHome(filteredItems), [filteredItems])
  const repoName = useMemo(
    () => workspace.repositories.find((repo) => repo.id === task.repositoryId)?.name,
    [workspace.repositories, task.repositoryId],
  )
  const effectivePermissions = useMemo(
    () => summarizeBotEffectivePermissions(task, snapshot, repoName),
    [task, snapshot, repoName],
  )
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
              subtitle: approvalRequestText(a),
              createdAt: task.updatedAt ?? task.createdAt,
            })),
            pendingQuestions: (snapshot?.questions ?? [])
              .filter((q) => q.routing !== 'parent')
              .map((q) => ({
                id: q.id,
                taskId: q.taskId,
                title: q.prompt.title || uiText('Question waiting for you'),
                subtitle: questionRequestText(q),
                createdAt: q.createdAt ?? task.updatedAt ?? task.createdAt,
              })),
          },
        ],
      }),
    [task, activeRuntimeId, snapshot, connected, workspace, items, uiText],
  )

  if (!supported) {
    return (
      <p className="p-3 text-xs text-muted-foreground">
        {uiText('Update this computer’s Dovo runtime to use Bot Home Work Items.')}
      </p>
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

  const resolveItem = async (item: BotItem, selectedValues: string[], comment: string) => {
    if (!connected) return false
    setBusyId(item.id)
    setError('')
    try {
      await request(
        '/api/bot-items/resolve',
        {
          id: item.id,
          expectedRevision: item.revision,
          selectedValues,
          comment,
          nextStatus: 'in-progress',
        },
        Schema.Unknown,
      )
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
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

  const answerSuggestion = async (id: string, path: string, body: object = {}) => {
    setBusyId(id)
    setError('')
    try {
      await request(path, { id, ...body }, Schema.Unknown)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId('')
    }
  }

  const tabs: { id: HomeTab; label: string; supported: boolean | undefined }[] = [
    { id: 'items', label: uiText('Work items'), supported: true },
    { id: 'rooms', label: uiText('Bot Rooms'), supported: snapshot?.botRoomsSupported },
    {
      id: 'trust',
      label: uiText('Security and boundaries'),
      supported: snapshot?.botExternalTrustSupported,
    },
    { id: 'usage', label: uiText('Usage Roster'), supported: snapshot?.usageRosterSupported },
  ]
  const supportedTabs = tabs.filter((tab) => tab.supported)
  const activeTab: HomeTab = supportedTabs.some((t) => t.id === sectionTab) ? sectionTab : 'items'
  const copyStatusBrief = () => {
    const brief = formatBotStatusBriefMarkdown({
      task,
      items,
      attentionCount: attentionEntries.length,
      runtimeName: snapshot?.runtimeHost ?? undefined,
    })
    void copyTextToClipboard(brief)
      .then(() => {
        setCopiedBrief(true)
        setTimeout(() => setCopiedBrief(false), 1800)
      })
      .catch(() => {})
  }
  // A saved draft keeps its second field visible, so its text is never hidden.
  const showDoneMeans = quickAddFocused || !!title.trim() || !!doneMeans.trim()

  const renderItemRow = (item: BotItem) => {
    const busy = busyId === item.id
    const isClosed = item.status === 'done' || item.status === 'canceled'
    return (
      <div key={item.id} className="flex flex-col gap-1.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1 basis-56">
            <div className="break-words font-medium text-foreground">
              <span className="mr-1.5 font-normal text-muted-foreground tabular-nums">
                #{item.number}
              </span>
              {item.title}
            </div>
            {!!item.doneMeans && (
              <div className="mt-0.5 text-muted-foreground">
                {uiText('Done means')}: {item.doneMeans}
              </div>
            )}
            {(item.waitState || item.links.length > 0) && (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-muted-foreground">
                {item.waitState && (
                  <span className="text-status-warning">{item.waitState.label}</span>
                )}
                {item.links.map((link) => (
                  <button
                    key={`${link.kind}:${link.target}`}
                    type="button"
                    className="rounded-[var(--radius-control)] hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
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
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!isClosed && (
              <Select
                disabled={!connected || busy}
                value={item.assignee.kind === 'owner' ? 'owner' : item.assignee.botId}
                onValueChange={(value) => void reassignItem(item, value)}
              >
                <SelectTrigger
                  aria-label={uiText('Reassign item')}
                  className="h-7 w-auto max-w-36 border-transparent bg-transparent px-2 text-xs text-muted-foreground shadow-none"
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
            {!isClosed && (
              <Button
                size="sm"
                variant={item.status === 'planned' ? 'ghost' : 'outline'}
                className="h-7 px-2.5 text-xs"
                disabled={!connected || busy}
                onClick={() => setStatus(item, 'done')}
              >
                {uiText('Done')}
              </Button>
            )}
            {(item.status === 'planned' || isClosed) && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                disabled={!connected || busy}
                onClick={() => setStatus(item, 'in-progress')}
              >
                {isClosed ? uiText('Reopen') : uiText('Start')}
              </Button>
            )}
          </div>
        </div>
        {item.status === 'needs-you' && (
          <BotItemDecision
            item={item}
            disabled={!connected || busy}
            onSend={(selectedValues, comment) => resolveItem(item, selectedValues, comment)}
          />
        )}
      </div>
    )
  }

  return (
    <section aria-label={uiText('Bot Home')} className="flex flex-col gap-2.5 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-border-hairline pb-2 text-xs">
        <BotCapabilityBar
          task={task}
          snapshot={snapshot}
          onOpen={(target) => {
            if (target === 'rooms') setSectionTab('rooms')
            else if (target === 'routines') onOpenRoutines?.()
            else onOpenSettings?.()
          }}
        />
        <BotIntelligenceSummary botId={task.id} onSettings={onOpenSettings} />
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="ml-auto gap-1 text-muted-foreground hover:text-foreground"
          onClick={copyStatusBrief}
        >
          <Copy aria-hidden="true" className="size-3" />
          {copiedBrief ? uiText('Copied') : uiText('Copy status brief')}
        </Button>
      </div>
      <details className="rounded-lg border border-border-hairline bg-muted/20 px-2.5 py-1.5 text-xs">
        <summary className="flex cursor-pointer items-center justify-between gap-2 text-muted-foreground hover:text-foreground">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <Shield aria-hidden="true" className="size-3.5 text-muted-foreground" />
            {uiText('Effective permissions')}
          </span>
          <span className="text-micro tabular-nums">
            {effectivePermissions.fileScope} · {effectivePermissions.activeWakeups}/
            {effectivePermissions.totalWakeups} {uiText('wake-ups')} ·{' '}
            {effectivePermissions.enabledMcpServers} MCP · {effectivePermissions.enabledSkills}{' '}
            {uiText('skills')}
          </span>
        </summary>
        <div className="mt-2 grid gap-1 border-t border-border-hairline pt-2 text-micro text-muted-foreground">
          <div className="flex justify-between gap-2">
            <span>{uiText('File scope')}</span>
            <span className="font-medium text-foreground">{effectivePermissions.fileScope}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>{uiText('Environment')}</span>
            <span className="font-medium text-foreground">{effectivePermissions.desktopMode}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>{uiText('Network boundary')}</span>
            <span className="font-medium text-foreground">
              {effectivePermissions.networkBoundary}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span>{uiText('Tools & wake-ups')}</span>
            <span className="font-medium tabular-nums text-foreground">
              {effectivePermissions.enabledMcpServers} MCP · {effectivePermissions.enabledSkills}{' '}
              {uiText('skills')} · {effectivePermissions.activeWakeups} {uiText('active wake-ups')}
            </span>
          </div>
          {onOpenSettings && (
            <div className="pt-1">
              <Button type="button" size="xs" variant="outline" onClick={onOpenSettings}>
                {uiText('Review Bot settings')}
              </Button>
            </div>
          )}
        </div>
      </details>
      <OrchestratorPanel bot={task} onOpenTask={onOpenTask} onChangeHarness={onOpenSettings} />
      {supportedTabs.length > 1 && (
        <div
          role="group"
          aria-label={uiText('Bot Home sections')}
          className="flex flex-wrap items-center gap-0.5"
        >
          {supportedTabs.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={activeTab === id}
              data-active={activeTab === id || undefined}
              className="studio-pane-tab inline-flex h-7.5 items-center gap-1.5 px-2.5 text-xs text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-ring data-[active]:text-foreground"
              onClick={() => setSectionTab(id)}
            >
              {label}
              {id === 'rooms' && unread > 0 && (
                <span
                  aria-label={uiText('{value0} unread rooms', { value0: unread })}
                  className="text-micro tabular-nums text-status-info"
                >
                  {unread}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {activeTab === 'rooms' && <BotRoomsPanel rooms={snapshot?.botRooms ?? []} />}
      {activeTab === 'trust' && (
        <BotSecurityTransparencyPanel
          botId={task.id}
          accessRequests={snapshot?.botAccessRequests ?? []}
        />
      )}
      {activeTab === 'usage' && (
        <LiveUsageRosterPanel
          entries={rosterEntries}
          onActivateAccount={(accountId) => {
            void request('/api/provider-accounts/activate', { accountId }, Schema.Unknown)
          }}
        />
      )}

      {activeTab === 'items' && (
        <>
          {!connected && (
            <p role="status" className="text-xs text-muted-foreground">
              {uiText('Last saved state')} · {uiText('Reconnect to update Bot items.')}
            </p>
          )}
          {!!error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}

          <div
            className="flex flex-col gap-1.5"
            onFocus={() => setQuickAddFocused(true)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setQuickAddFocused(false)
            }}
          >
            <div className="flex items-center gap-1.5">
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                aria-label={uiText('Add a work item for this Bot…')}
                placeholder={uiText('Add a work item for this Bot…')}
                className="h-7.5 text-xs"
                disabled={!connected || creating}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && title.trim()) void createItem()
                }}
              />
              <Button
                size="sm"
                variant="outline"
                className="h-7.5 px-2.5 text-xs"
                disabled={!connected || creating || !title.trim()}
                onClick={createItem}
              >
                {uiText('Add')}
              </Button>
            </div>
            {showDoneMeans && (
              <Input
                value={doneMeans}
                onChange={(e) => setDoneMeans(e.target.value)}
                aria-label={uiText('Done means (optional completion bar)…')}
                placeholder={uiText('Done means (optional completion bar)…')}
                className="h-7.5 text-xs"
                disabled={!connected || creating}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && title.trim()) void createItem()
                }}
              />
            )}
          </div>

          {items.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Input
                type="search"
                value={itemQuery}
                onChange={(e) => setItemQuery(e.target.value)}
                aria-label={uiText('Search Bot work items')}
                placeholder={uiText('Filter work items…')}
                className="h-7 min-w-36 flex-1 text-xs"
              />
              <div
                className="flex flex-wrap items-center gap-1"
                role="group"
                aria-label={uiText('Filter by status')}
              >
                {(
                  [
                    ['all', 'All'],
                    ['needs-you', 'Needs you'],
                    ['in-progress', 'In progress'],
                    ['waiting', 'Waiting'],
                    ['planned', 'Planned'],
                    ['closed', 'Closed'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={itemStatusFilter === value}
                    onClick={() => {
                      setItemStatusFilter(value)
                      if (value === 'closed') setShowClosed(true)
                    }}
                    className={`rounded-full border px-2 py-0.5 text-micro ${
                      itemStatusFilter === value
                        ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                        : 'border-border-hairline text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {uiText(label)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {snapshot?.botLookAroundSupported && suggestions.length > 0 && (
            <HomeSection title={uiText('Suggestions')} count={suggestions.length}>
              {suggestions.map((suggestion) => {
                const disabled = !connected || busyId === suggestion.id
                const quiet = 'h-7 px-2 text-xs text-muted-foreground hover:text-foreground'
                const feedback = (value: 'useful' | 'not_useful') =>
                  void answerSuggestion(suggestion.id, '/api/bots/suggestions/feedback', {
                    feedback: value,
                  })
                return (
                  <div
                    key={suggestion.id}
                    className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1 basis-56">
                      <div className="break-words font-medium text-foreground">
                        {suggestion.title}
                      </div>
                      <div className="mt-0.5 text-muted-foreground">{suggestion.why}</div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      {snapshot?.botDigestSupported && (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            className={quiet}
                            disabled={disabled}
                            onClick={() => feedback('useful')}
                          >
                            {uiText('Useful')}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className={quiet}
                            disabled={disabled}
                            onClick={() => feedback('not_useful')}
                          >
                            {uiText('Not useful')}
                          </Button>
                        </>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className={quiet}
                        disabled={disabled}
                        onClick={() =>
                          void answerSuggestion(suggestion.id, '/api/bot-suggestions/dismiss')
                        }
                      >
                        {uiText('Dismiss')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        disabled={disabled}
                        onClick={() =>
                          void answerSuggestion(suggestion.id, '/api/bot-suggestions/accept')
                        }
                      >
                        {uiText('Track as item')}
                      </Button>
                    </div>
                  </div>
                )
              })}
            </HomeSection>
          )}

          {/* The shared attention projection and this Bot's own decisions. */}
          {(attentionEntries.length > 0 || grouped.needsYou.length > 0) && (
            <HomeSection
              title={uiText('Needs you')}
              count={Math.max(attentionEntries.length, grouped.needsYou.length)}
            >
              {attentionEntries
                .filter((entry) => entry.kind !== 'bot-item-decision')
                .map((entry) => (
                  <div
                    key={entry.key}
                    className="flex items-center justify-between gap-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-foreground">{entry.title}</div>
                      <div className="truncate text-muted-foreground">{entry.subtitle}</div>
                    </div>
                    {entry.taskId && onOpenTask && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => onOpenTask(entry.taskId!)}
                      >
                        {uiText('Open')}
                      </Button>
                    )}
                  </div>
                ))}
              {grouped.needsYou.map(renderItemRow)}
            </HomeSection>
          )}

          {(
            [
              ['In progress', grouped.inProgress],
              ['Waiting', grouped.waiting],
              ['Planned', grouped.planned],
            ] as const
          ).map(
            ([label, group]) =>
              group.length > 0 && (
                <HomeSection key={label} title={uiText(label)} count={group.length}>
                  {group.map(renderItemRow)}
                </HomeSection>
              ),
          )}

          {items.length === 0 && attentionEntries.length === 0 && (
            <p className="text-xs text-muted-foreground">
              {uiText(
                'No open Bot items yet. Add one above or ask this Bot to track a deliverable.',
              )}
            </p>
          )}

          {snapshot?.botAsksLedgerSupported && botAsks.length > 0 && (
            <BotAsksLedgerPanel supported asks={botAsks} />
          )}

          {grouped.closed.length > 0 && (
            <div>
              <button
                type="button"
                aria-expanded={showClosed}
                className="flex items-baseline gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => setShowClosed((prev) => !prev)}
              >
                {showClosed ? uiText('Hide closed') : uiText('Closed')}
                <span className="text-micro tabular-nums">{grouped.closed.length}</span>
              </button>
              {showClosed && (
                <div className="divide-y divide-border-hairline">
                  {grouped.closed.map(renderItemRow)}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
