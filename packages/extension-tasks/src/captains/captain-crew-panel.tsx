import { useEffect, useMemo, useState } from 'react'
import { Schema } from 'effect'
import {
  CAPTAIN_MAX_ATTACHED,
  CAPTAIN_MAX_RULES_CHARS,
  briefListResponseSchema,
  captainCrewDecisions,
  captainCrewMembers,
  formatCaptainOfflineReason,
  hasCaptainRecord,
  isCaptain,
  sameCaptainCrewRef,
  type BriefSummary,
  type CaptainCrewMember,
  type CaptainWakeMode,
} from '@dovo/protocol'
import { useStudioHost, type Task } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Input,
  Popover,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  Toggle,
  cn,
} from '@dovo/studio-ui'
import {
  ChevronDown,
  ChevronRight,
  Compass,
  Eye,
  Plus,
  Server,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { useFleetSources } from '../bots/orchestrator/use-orchestrator'
import {
  canToggleCaptain,
  canonicalRuntimeIdForSource,
  captainAttachSupported,
  captainsSupported,
  listCaptainPeers,
  localCaptainIdentity,
  openCaptainThread,
  setCaptainMode,
  setCaptainPeerGrant,
  toCaptainCrewSources,
  updateCaptainCrew,
  wakeCaptain,
  type CaptainPeerInfo,
} from './captain-actions'
import { useToggleCaptainMode } from './use-toggle-captain-mode'
import { CaptainDecisionList } from './captain-decision-list'

const NONE_VALUE = '__none__'

type MissionOption = { id: string; title: string; paused: boolean }

function phaseToneClass(phase: CaptainCrewMember['phase']) {
  switch (phase) {
    case 'running':
      return 'bg-primary'
    case 'needs-input':
      return 'bg-status-warning'
    case 'failed':
      return 'bg-status-error'
    case 'completed':
      return 'bg-status-success'
    case 'offline':
      return 'bg-muted-foreground/45'
    default:
      return 'bg-muted-foreground/65'
  }
}

function phaseLabel(phase: CaptainCrewMember['phase']) {
  switch (phase) {
    case 'running':
      return 'Running'
    case 'needs-input':
      return 'Needs input'
    case 'failed':
      return 'Failed'
    case 'completed':
      return 'Done'
    case 'offline':
      return 'Offline'
    case 'stopped':
      return 'Stopped'
    case 'draft':
      return 'Draft'
    default:
      return 'Waiting'
  }
}

/** Cockpit header, Watching list, inline Crew decisions, and Crew Rules rendered inside TaskAgents. */
export function CaptainCrewPanel({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const store = useTaskActionStore()
  const { sources, snapshot, connected, activeRuntimeId } = useFleetSources()
  const [error, setError] = useState('')
  const [busyAction, setBusyAction] = useState('')
  const [rulesDraft, setRulesDraft] = useState(task.captain?.rules ?? '')
  const [rulesOpen, setRulesOpen] = useState(() => Boolean(task.captain?.rules))
  const [attachOpen, setAttachOpen] = useState(false)
  const [attachQuery, setAttachQuery] = useState('')
  const [briefs, setBriefs] = useState<readonly BriefSummary[]>([])
  const [missions, setMissions] = useState<readonly MissionOption[]>([])
  const [peers, setPeers] = useState<readonly CaptainPeerInfo[]>([])
  const [peersOpen, setPeersOpen] = useState(false)

  useEffect(() => {
    setRulesDraft(task.captain?.rules ?? '')
  }, [task.id, task.captain?.revision, task.captain?.rules])

  const activeSource = useMemo(
    () => sources.find((entry) => entry.runtimeId === activeRuntimeId),
    [sources, activeRuntimeId],
  )
  const client = useMemo(
    () =>
      activeSource
        ? taskActionClient(store, activeSource)
        : { request: store.request, refresh: () => store.refreshRuntimes() },
    [store, activeSource],
  )

  const { busy: toggling, toggle } = useToggleCaptainMode(task, client, setError)
  const active = isCaptain(task)
  const canToggle = connected && canToggleCaptain(task, snapshot)
  const canAttach = connected && active && captainAttachSupported(snapshot)

  const { localRuntimeId, localComputerName, localProfileId } = useMemo(
    () => localCaptainIdentity(snapshot, activeRuntimeId, sources),
    [snapshot, activeRuntimeId, sources],
  )
  const crewSources = useMemo(() => toCaptainCrewSources(sources), [sources])
  const roster = useMemo(
    () =>
      captainCrewMembers({
        captainTask: task,
        localRuntimeId,
        localComputerName,
        localProfileId,
        localSnapshot: snapshot,
        fleetSources: crewSources,
      }),
    [task, localRuntimeId, localComputerName, localProfileId, snapshot, crewSources],
  )
  const decisions = useMemo(
    () =>
      active
        ? captainCrewDecisions({
            captainTask: task,
            localRuntimeId,
            localComputerName,
            localProfileId,
            localSnapshot: snapshot,
            fleetSources: crewSources,
          })
        : [],
    [active, task, localRuntimeId, localComputerName, localProfileId, snapshot, crewSources],
  )

  useEffect(() => {
    if (!connected || !active || !rulesOpen) return
    let cancelled = false
    if (snapshot?.briefsSupported) {
      void store
        .request(
          '/api/briefs/list',
          task.repositoryId ? { repositoryId: task.repositoryId } : {},
          briefListResponseSchema,
        )
        .then((res) => {
          if (!cancelled) setBriefs(res.briefs)
        })
        .catch(() => {})
    }
    void store
      .request('/api/missions', undefined, Schema.Unknown, 'GET')
      .then((res) => {
        if (cancelled) return
        const programs = (
          res as {
            programs?: Array<{ id?: string; title?: string; charter?: { paused?: boolean } }>
          }
        )?.programs
        if (Array.isArray(programs)) {
          setMissions(
            programs
              .filter(
                (p): p is { id: string; title?: string; charter?: { paused?: boolean } } =>
                  typeof p?.id === 'string',
              )
              .map((p) => ({
                id: p.id,
                title: p.title || p.id,
                paused: p.charter?.paused === true,
              })),
          )
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [connected, active, rulesOpen, snapshot?.briefsSupported, task.repositoryId, store])

  useEffect(() => {
    if (!connected || !active || !peersOpen) return
    let cancelled = false
    void listCaptainPeers(client)
      .then((res) => {
        if (!cancelled) setPeers(res.peers)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [connected, active, peersOpen, client])

  const attachCandidates = useMemo(() => {
    if (!canAttach) return []
    const attached = task.captain?.attached ?? []
    const q = attachQuery.trim().toLowerCase()
    const list: Array<{
      key: string
      runtimeId: string
      computerName: string
      threadId: string
      title: string
      status: string
    }> = []
    for (const source of sources) {
      if (!source.online) continue
      const sourceRuntimeId = canonicalRuntimeIdForSource(source)
      for (const candidate of source.workspace.tasks) {
        if (candidate.bot || candidate.replica || candidate.archivedAt) continue
        if (sourceRuntimeId === localRuntimeId && candidate.id === task.id) continue
        if (
          attached.some((ref) =>
            sameCaptainCrewRef(ref, { runtimeId: sourceRuntimeId, threadId: candidate.id }),
          )
        )
          continue
        if (
          q &&
          !candidate.title.toLowerCase().includes(q) &&
          !source.name.toLowerCase().includes(q)
        )
          continue
        list.push({
          key: `${sourceRuntimeId}:${candidate.id}`,
          runtimeId: sourceRuntimeId,
          computerName: source.name,
          threadId: candidate.id,
          title: candidate.title,
          status: candidate.status,
        })
      }
    }
    return list.slice(0, 20)
  }, [canAttach, sources, task.id, task.captain?.attached, localRuntimeId, attachQuery])

  if (task.bot || task.replica || task.archivedAt) return null
  if (!captainsSupported(snapshot) && !hasCaptainRecord(task)) return null

  const saveCaptainPatch = async (patch: {
    rules?: string | null
    wake?: CaptainWakeMode
    briefId?: string | null
    missionProgramId?: string | null
  }) => {
    if (!connected || busyAction) return
    setBusyAction('save')
    setError('')
    try {
      await setCaptainMode(client, {
        taskId: task.id,
        enabled: true,
        expectedRevision: task.captain?.revision,
        ...patch,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyAction('')
    }
  }

  const handleAttach = async (runtimeId: string, threadId: string) => {
    if (!canAttach || busyAction) return
    setBusyAction(`attach:${threadId}`)
    setError('')
    try {
      await updateCaptainCrew(client, {
        taskId: task.id,
        expectedRevision: task.captain?.revision,
        action: 'attach',
        ref: { runtimeId, threadId },
      })
      setAttachOpen(false)
      setAttachQuery('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyAction('')
    }
  }

  const handleRemoveWatch = async (member: CaptainCrewMember) => {
    if (!connected || busyAction) return
    setBusyAction(`remove:${member.key}`)
    setError('')
    try {
      await updateCaptainCrew(client, {
        taskId: task.id,
        expectedRevision: task.captain?.revision,
        action: 'remove',
        ref: { runtimeId: member.runtimeId, threadId: member.threadId },
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyAction('')
    }
  }

  const handleWake = async (member?: CaptainCrewMember) => {
    if (!connected || busyAction) return
    setBusyAction(member ? `wake:${member.key}` : 'wake:all')
    setError('')
    try {
      await wakeCaptain(client, {
        taskId: task.id,
        ...(member ? { ref: { runtimeId: member.runtimeId, threadId: member.threadId } } : {}),
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyAction('')
    }
  }

  const togglePeerGrant = async (peer: CaptainPeerInfo) => {
    if (!connected || busyAction) return
    setBusyAction(`peer:${peer.runtimeId}`)
    setError('')
    try {
      const matchingProfile = store.runtimeRegistry.profiles.find(
        (entry) => entry.connection.runtimeId === peer.runtimeId || entry.id === peer.runtimeId,
      )
      const result = await setCaptainPeerGrant(client, {
        runtimeId: peer.runtimeId,
        grant: peer.durable ? 'revoke' : 'enable',
        ...(!peer.durable && matchingProfile
          ? {
              peer: {
                runtimeId: peer.runtimeId,
                name: matchingProfile.name || peer.name,
                address: matchingProfile.connection.address,
                token: matchingProfile.connection.token,
                ...(matchingProfile.connection.alternateAddresses?.length
                  ? { alternateAddresses: [...matchingProfile.connection.alternateAddresses] }
                  : {}),
              },
            }
          : {}),
      })
      setPeers(result.peers)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyAction('')
    }
  }

  const rulesDirty = rulesDraft.trim() !== (task.captain?.rules ?? '').trim()

  if (!active) {
    return (
      <div
        data-captain-panel="inactive"
        className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card)] border border-border-hairline bg-card/70 px-3 py-2 text-xs"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <Compass className="size-3.5 text-primary" aria-hidden="true" />
            <span>{uiText('Captain mode')}</span>
          </div>
          <p className="mt-0.5 text-micro text-muted-foreground">
            {hasCaptainRecord(task)
              ? uiText('Saved rules and watched threads are ready if you turn Captain back on.')
              : uiText('Coordinate parallel subagents and watch other threads in this project.')}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canToggle || toggling}
          onClick={() => void toggle()}
        >
          {toggling ? uiText('Saving…') : uiText('Make Captain')}
        </Button>
        {error && (
          <p role="alert" className="w-full text-micro text-destructive">
            {error}
          </p>
        )}
      </div>
    )
  }

  return (
    <div
      data-captain-panel="active"
      className="space-y-3 border-b border-border-hairline pb-3 pt-3 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2 px-4">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/12 px-2.5 py-0.5 font-medium text-primary">
          <Compass className="size-3.5" aria-hidden="true" />
          {uiText('Captain')}
        </span>
        <span className="text-micro tabular-nums text-muted-foreground">
          {roster.counts.crewTotal} {uiText('crew')} · {roster.counts.watchingTotal}{' '}
          {uiText('watching')}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {(roster.counts.crewTotal > 0 || roster.counts.watchingTotal > 0) && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2 text-micro"
              disabled={!connected || Boolean(busyAction)}
              onClick={() => void handleWake()}
            >
              <Sparkles className="size-3" aria-hidden="true" />
              {busyAction === 'wake:all' ? uiText('Asking…') : uiText('Ask Captain to review')}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-micro text-muted-foreground hover:text-foreground"
            disabled={!canToggle || toggling}
            onClick={() => void toggle()}
          >
            {toggling ? uiText('Saving…') : uiText('Stop being a Captain')}
          </Button>
        </div>
      </div>

      {error && (
        <p role="alert" className="px-4 text-micro text-destructive">
          {error}
        </p>
      )}

      <CaptainDecisionList decisions={decisions} sources={sources} />

      <div className="space-y-1.5 px-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <Eye className="size-3.5 text-muted-foreground" aria-hidden="true" />
            {uiText('Watching')} ({roster.watching.length})
          </span>
          {canAttach && roster.watching.length < CAPTAIN_MAX_ATTACHED && (
            <Popover.Root open={attachOpen} onOpenChange={setAttachOpen}>
              <Popover.Trigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6.5 gap-1 px-2 text-micro"
                >
                  <Plus className="size-3" aria-hidden="true" />
                  {uiText('Watch thread')}
                </Button>
              </Popover.Trigger>
              <Popover.Content
                align="end"
                sideOffset={6}
                className="studio-menu-surface z-50 w-72 space-y-2 rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-2.5 text-xs"
              >
                <Input
                  aria-label={uiText('Search threads to watch')}
                  placeholder={uiText('Search threads across computers…')}
                  value={attachQuery}
                  onChange={(event) => setAttachQuery(event.target.value)}
                  className="h-8 text-xs"
                />
                <div className="max-h-56 space-y-1 overflow-y-auto overscroll-contain">
                  {attachCandidates.length === 0 ? (
                    <p className="py-3 text-center text-micro text-muted-foreground">
                      {uiText('No matching threads to watch.')}
                    </p>
                  ) : (
                    attachCandidates.map((candidate) => (
                      <button
                        key={candidate.key}
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleAttach(candidate.runtimeId, candidate.threadId)}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent/65"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-foreground">
                            {candidate.title}
                          </span>
                          <span className="block truncate text-micro text-muted-foreground">
                            {candidate.computerName} · {candidate.status}
                          </span>
                        </span>
                        <Plus
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      </button>
                    ))
                  )}
                </div>
              </Popover.Content>
            </Popover.Root>
          )}
        </div>

        {roster.watching.length === 0 ? (
          <p className="text-micro text-muted-foreground">
            {uiText(
              'Watched threads keep their own permissions and are never stopped by Stop all subagents.',
            )}
          </p>
        ) : (
          <ul className="space-y-1.5" data-captain-watching-list="">
            {roster.watching.map((member) => {
              const offlineText = member.offline
                ? formatCaptainOfflineReason(member.offlineReason)
                : undefined
              return (
                <li
                  key={member.key}
                  data-captain-watching={member.threadId}
                  className="rounded-lg border border-border-hairline bg-card/65 px-2.5 py-2"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn('size-2 shrink-0 rounded-full', phaseToneClass(member.phase))}
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left font-medium text-foreground hover:underline"
                      onClick={() =>
                        openCaptainThread(host, {
                          runtimeId: member.runtimeId,
                          profileId: member.profileId,
                          threadId: member.threadId,
                          title: member.title,
                          local: member.local,
                        })
                      }
                    >
                      {member.title}
                    </button>
                    <span className="shrink-0 text-micro text-muted-foreground">
                      {uiText(phaseLabel(member.phase))}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-micro text-muted-foreground">
                    <span>{member.computerName}</span>
                    {member.branch && <span className="truncate font-mono">{member.branch}</span>}
                    {member.needsInputCount > 0 && (
                      <span className="font-medium text-status-warning">
                        {member.needsInputCount} {uiText('needs input')}
                      </span>
                    )}
                    <div className="ml-auto flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1.5 text-micro"
                        disabled={!connected || Boolean(busyAction)}
                        onClick={() => void handleWake(member)}
                      >
                        {busyAction === `wake:${member.key}` ? uiText('Asking…') : uiText('Review')}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={uiText('Stop watching {value0}', { value0: member.title })}
                        className="h-6 px-1.5 text-micro text-muted-foreground hover:text-destructive"
                        disabled={!connected || Boolean(busyAction)}
                        onClick={() => void handleRemoveWatch(member)}
                      >
                        <X className="size-3" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                  {offlineText && (
                    <p className="mt-1 inline-flex items-center gap-1 text-micro text-status-warning">
                      <WifiOff className="size-3 shrink-0" aria-hidden="true" />
                      {uiText(offlineText)}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="px-4">
        <button
          type="button"
          className="flex w-full items-center gap-1.5 text-left font-medium text-foreground hover:text-primary"
          aria-expanded={rulesOpen}
          onClick={() => setRulesOpen((value) => !value)}
        >
          {rulesOpen ? (
            <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
          )}
          <span>{uiText('Crew rules and coordination')}</span>
          {task.captain?.rules && !rulesOpen && (
            <span className="ml-auto max-w-32 truncate text-micro font-normal text-muted-foreground">
              {task.captain.rules}
            </span>
          )}
        </button>

        {rulesOpen && (
          <div className="mt-2 space-y-2.5 rounded-lg border border-border-hairline bg-card/55 p-2.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-micro text-muted-foreground">
                <label htmlFor={`captain-rules-${task.id}`}>{uiText('Crew rules')}</label>
                <span className="tabular-nums">
                  {rulesDraft.length}/{CAPTAIN_MAX_RULES_CHARS}
                </span>
              </div>
              <Textarea
                id={`captain-rules-${task.id}`}
                rows={3}
                maxLength={CAPTAIN_MAX_RULES_CHARS}
                placeholder={uiText(
                  'Shared rules for this Captain and its spawned crew (for example: run tests before finishing, keep edits focused).',
                )}
                value={rulesDraft}
                onChange={(event) => setRulesDraft(event.target.value)}
                className="text-xs"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-micro text-muted-foreground">
                  {uiText('Inherited by spawned crew only. Never sent to watched threads.')}
                </span>
                <Button
                  type="button"
                  size="sm"
                  disabled={!connected || !rulesDirty || busyAction === 'save'}
                  onClick={() =>
                    void saveCaptainPatch({
                      rules: rulesDraft.trim() ? rulesDraft.trim() : null,
                    })
                  }
                >
                  {busyAction === 'save' ? uiText('Saving…') : uiText('Save rules')}
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border-hairline pt-2">
              <div>
                <div className="font-medium text-foreground">
                  {uiText('Wake on watched finish')}
                </div>
                <p className="text-micro text-muted-foreground">
                  {uiText(
                    'Ask this Captain to check in automatically when a watched thread completes.',
                  )}
                </p>
              </div>
              <Toggle
                label={uiText('Wake on watched finish')}
                checked={task.captain?.wake === 'on-finish'}
                disabled={!connected || busyAction === 'save'}
                onChange={(checked) =>
                  void saveCaptainPatch({ wake: checked ? 'on-finish' : 'manual' })
                }
              />
            </div>

            {snapshot?.briefsSupported && (
              <div className="space-y-1 border-t border-border-hairline pt-2">
                <label className="block text-micro font-medium text-muted-foreground">
                  {uiText('Shared plan (Brief)')}
                </label>
                <Select
                  value={task.captain?.briefId ?? NONE_VALUE}
                  disabled={!connected || busyAction === 'save'}
                  onValueChange={(value) =>
                    void saveCaptainPatch({ briefId: value === NONE_VALUE ? null : value })
                  }
                >
                  <SelectTrigger
                    aria-label={uiText('Shared plan (Brief)')}
                    className="h-8 w-full text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>{uiText('No Brief attached')}</SelectItem>
                    {briefs.map((entry) => (
                      <SelectItem key={entry.brief.id} value={entry.brief.id}>
                        {entry.brief.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {missions.length > 0 && (
              <div className="space-y-1 border-t border-border-hairline pt-2">
                <label className="block text-micro font-medium text-muted-foreground">
                  {uiText('Mission guardrail')}
                </label>
                <Select
                  value={task.captain?.missionProgramId ?? NONE_VALUE}
                  disabled={!connected || busyAction === 'save'}
                  onValueChange={(value) =>
                    void saveCaptainPatch({
                      missionProgramId: value === NONE_VALUE ? null : value,
                    })
                  }
                >
                  <SelectTrigger
                    aria-label={uiText('Mission guardrail')}
                    className="h-8 w-full text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>{uiText('No Mission guardrail')}</SelectItem>
                    {missions.map((mission) => (
                      <SelectItem key={mission.id} value={mission.id}>
                        {mission.title}
                        {mission.paused ? ` (${uiText('Paused')})` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {sources.length > 1 && (
              <div className="border-t border-border-hairline pt-2">
                <button
                  type="button"
                  className="flex w-full items-center gap-1.5 text-left text-micro font-medium text-muted-foreground hover:text-foreground"
                  aria-expanded={peersOpen}
                  onClick={() => setPeersOpen((value) => !value)}
                >
                  <Server className="size-3" aria-hidden="true" />
                  <span>{uiText('Headless peer grants (LAN and VPN)')}</span>
                  {peersOpen ? (
                    <ChevronDown className="ml-auto size-3" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="ml-auto size-3" aria-hidden="true" />
                  )}
                </button>
                {peersOpen && (
                  <div className="mt-2 space-y-1.5">
                    <p className="text-micro text-muted-foreground">
                      {uiText(
                        'Allow this computer to keep polling paired LAN or VPN peers when Studio is closed. Revoke any peer at any time.',
                      )}
                    </p>
                    {peers.length === 0 ? (
                      <p className="text-micro text-muted-foreground">
                        {uiText('No paired peer computers available.')}
                      </p>
                    ) : (
                      peers.map((peer) => (
                        <div
                          key={peer.runtimeId}
                          className="flex items-center justify-between gap-2 rounded border border-border-hairline px-2 py-1.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium text-foreground">{peer.name}</div>
                            <div className="truncate text-micro text-muted-foreground">
                              {peer.address}
                            </div>
                          </div>
                          <Toggle
                            label={uiText('Headless peer grant for {value0}', {
                              value0: peer.name,
                            })}
                            checked={peer.durable}
                            disabled={!connected || busyAction === `peer:${peer.runtimeId}`}
                            onChange={() => void togglePeerGrant(peer)}
                          />
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
