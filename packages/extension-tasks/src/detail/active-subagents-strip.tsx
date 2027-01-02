import { useConfirmStopSubagents } from './confirm-stop'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  captainAttachedRefs,
  indexTaskSubagents,
  isCaptain,
  permissionPolicyLabel,
  pullStatusLabel,
  resolveTaskAgent,
  subagentElapsed,
  taskFamilyIds,
  taskFamilyRunToken,
  taskThreadInputSummary,
  terminalScreenSchema,
  type Agent,
  type RuntimeSnapshot,
  type Subagent,
  type Task,
  type TerminalInfo,
  type ThreadWatchEntry,
  type ThreadWatchSummary,
} from '@dovo/protocol'
import { responses, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button } from '@dovo/studio-ui'
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitPullRequest,
  LoaderCircle,
  Square,
  Terminal,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { runLabel, taskRun, type ChildRun } from '../list/child-run'
import { SubagentRow, subagentControls } from './subagent-row'

const EMPTY_TASKS: readonly Task[] = []
const EMPTY_TERMINALS: readonly TerminalInfo[] = []
const EMPTY_AGENTS: readonly Agent[] = []
const EMPTY_APPROVALS: RuntimeSnapshot['approvals'] = []
const EMPTY_QUESTIONS: RuntimeSnapshot['questions'] = []

export type ChildAttention = 'Needs approval' | 'Needs input'

/** Questions routed to the parent agent are already absent from the input summary. */
export function childAttention(
  inputs: ReturnType<typeof taskThreadInputSummary>,
): ChildAttention | undefined {
  if (inputs?.approvals) return 'Needs approval'
  return inputs?.questions || inputs?.otherInputs ? 'Needs input' : undefined
}

export function childAccessLabel(task: Task, agents: readonly Agent[]) {
  const agent = resolveTaskAgent(task, agents)
  return agent && permissionPolicyLabel(agent)
}

export type RemoteChildFacts = { access?: string; pauseReason?: string }

const pauseReasonLabels: Record<NonNullable<ThreadWatchSummary['pauseReason']>, string> = {
  'studio-tools-disabled': 'Studio Threads turned off',
  'parent-permissions-changed': 'Parent permissions changed',
}

function remoteAccessLabel(
  facts: Pick<ThreadWatchEntry, 'permission' | 'approvalPolicy' | 'sandboxMode'> | undefined,
) {
  if (!facts?.permission) return undefined
  // Snapshots omit the provider. Only Pi names an access mode differently.
  return permissionPolicyLabel({ ...facts, provider: 'codex', permission: facts.permission })
}

export const remoteChildKey = (runtimeId: string | null | undefined, threadId: string) =>
  JSON.stringify([runtimeId ?? null, threadId])

/** Access and pause details that the shared thread tree does not carry. */
export function remoteChildFacts(
  tasks: readonly Task[],
  localRuntimeId: string | null,
  supported = true,
): ReadonlyMap<string, RemoteChildFacts> {
  const facts = new Map<string, RemoteChildFacts>()
  if (!supported) return facts
  const watches = tasks.flatMap((task) => task.threadWatches ?? [])
  for (const { snapshot } of watches)
    for (const entry of snapshot?.threads ?? snapshot?.entries ?? [])
      facts.set(remoteChildKey(entry.runtimeId, entry.threadId), {
        access: remoteAccessLabel(entry),
      })
  for (const watch of watches) {
    const key = remoteChildKey(
      watch.snapshot?.runtimeId ?? (watch.runtimeId === 'local' ? localRuntimeId : watch.runtimeId),
      watch.threadId,
    )
    const known = facts.get(key)
    facts.set(key, {
      access: remoteAccessLabel(watch.snapshot) ?? known?.access,
      pauseReason: watch.pauseReason ? pauseReasonLabels[watch.pauseReason] : known?.pauseReason,
    })
  }
  return facts
}

type ChildRow = {
  key: string
  name: string
  activity?: string
  access?: string
  attention?: ChildAttention
  agent?: Subagent
  computer?: string
  run?: ChildRun
}

/** Children on other computers that wait for a person, grouped by thread. */
function remoteChildrenNeedingUser(
  tasks: readonly Task[],
  taskId: string,
  subagentPermissionMetadataSupported: boolean,
): ChildRow[] {
  const family = taskFamilyIds(tasks, taskId)
  const facts = remoteChildFacts(tasks, null, subagentPermissionMetadataSupported)
  const rows = new Map<string, ChildRow>()
  for (const owner of tasks) {
    if (!family.has(owner.id)) continue
    for (const watch of owner.threadWatches ?? []) {
      if (!watch.delegated || watch.offline || watch.paused || watch.status !== 'watching') continue
      for (const input of watch.snapshot?.humanInputs ?? []) {
        if (family.has(input.taskId)) continue
        const key = remoteChildKey(input.runtimeId, input.taskId)
        rows.set(key, {
          key,
          name: input.threadTitle,
          computer: watch.computerName,
          access: facts.get(key)?.access,
          attention:
            input.kind === 'approval' || rows.get(key)?.attention === 'Needs approval'
              ? 'Needs approval'
              : 'Needs input',
        })
      }
    }
  }
  return [...rows.values()]
}

const attentionRank = (row: ChildRow) =>
  row.attention === 'Needs approval' ? 0 : row.attention ? 1 : 2

const selectActiveSubagentsWorkspace = (store: WorkspaceContextValue) => ({
  connected: store.connected,
  tasks: store.workspace?.tasks ?? EMPTY_TASKS,
  terminals: store.snapshot?.terminals ?? EMPTY_TERMINALS,
  agents: store.workspace?.agents ?? EMPTY_AGENTS,
  approvals: store.snapshot?.approvals ?? EMPTY_APPROVALS,
  questions: store.snapshot?.questions ?? EMPTY_QUESTIONS,
  secureInputs: store.snapshot?.secureInputs,
  computer: store.snapshot?.runtimeHost,
  terminalScreenSupported: store.snapshot?.terminalScreenSupported === true,
  subagentPermissionMetadataSupported: store.snapshot?.subagentPermissionMetadataSupported === true,
  request: store.request,
})

function pullAttentionRank(status: NonNullable<Task['pullStatus']>): number {
  if (status.state === 'open' && status.checks === 'failed') return 0
  if (status.state === 'open' && status.checks === 'pending') return 1
  if (status.state === 'open') return 2
  return 3
}

/** Compact live background-work indicator above the composer with an inline expandable tree for
 * running subagents, active background commands (with live 12-line output tail), and watched PRs. */
export function ActiveSubagentsStrip({
  task,
  onOpenAgents,
  onOpenChild,
  onOpenTerminal,
  onOpenPull,
}: {
  task: Task
  onOpenAgents?: () => void
  onOpenChild?: (child: { taskId: string; agent?: Subagent }) => void
  onOpenTerminal?: (terminalId: string) => void
  onOpenPull?: (url: string) => void
}) {
  const {
    connected,
    tasks,
    agents,
    terminals,
    approvals,
    questions,
    secureInputs,
    computer,
    terminalScreenSupported,
    subagentPermissionMetadataSupported,
    request,
  } = useSelectedWorkspace(selectActiveSubagentsWorkspace)
  const active = useMemo(
    () => (connected ? indexTaskSubagents(tasks)(task, true) : []),
    [connected, tasks, task],
  )
  const remote = useMemo(
    () =>
      connected
        ? remoteChildrenNeedingUser(tasks, task.id, subagentPermissionMetadataSupported)
        : [],
    [connected, tasks, task.id, subagentPermissionMetadataSupported],
  )
  const children = useMemo(() => {
    const inputs = { runtimeId: undefined, approvals, questions, secureInputs }
    const local = active.map((agent, index): ChildRow => {
      const child =
        agent.source === 'dovo'
          ? tasks.find((item) => item.id === (agent.taskId ?? agent.id))
          : undefined
      return {
        key: `${agent.provider}:${agent.id}:${index}`,
        name: agent.name,
        activity: child?.activity ?? agent.activity,
        computer,
        run: child
          ? taskRun(child, agents)
          : { model: agent.executedModel ?? agent.model ?? '', effort: agent.reasoning ?? '' },
        access: child && childAccessLabel(child, agents),
        attention: childAttention(taskThreadInputSummary(inputs, agent.taskId ?? agent.id)),
        agent,
      }
    })
    return [...local, ...remote].sort((a, b) => attentionRank(a) - attentionRank(b))
  }, [active, remote, tasks, agents, approvals, questions, secureInputs, computer])
  const activeTerminals = useMemo(
    () =>
      connected
        ? terminals.filter((term) => !term.exited && term.taskId === task.id)
        : EMPTY_TERMINALS,
    [connected, terminals, task.id],
  )
  const watchedPulls = useMemo(() => {
    const entries = task.pullStatuses?.length
      ? task.pullStatuses
      : task.pullStatus
        ? [task.pullStatus]
        : []
    return [...entries]
      .filter((entry) => entry.state === 'open')
      .sort((a, b) => pullAttentionRank(a) - pullAttentionRank(b))
  }, [task.pullStatuses, task.pullStatus])

  const [now, setNow] = useState(Date.now)
  const [expanded, setExpanded] = useState(false)
  const [tails, setTails] = useState<Record<string, string>>({})
  const [recentFinish, setRecentFinish] = useState<{
    taskId: string
    count: number
    names: string[]
  } | null>(null)
  const prevActiveRef = useRef<{ taskId: string; count: number; names: string[] }>({
    taskId: task.id,
    count: 0,
    names: [],
  })
  const confirmStop = useConfirmStopSubagents(task)
  const uiText = useInterfaceText()
  const [failure, setFailure] = useState<{ taskId: string; message: string }>()
  const error = failure?.taskId === task.id ? failure.message : undefined
  const [stopping, setStopping] = useState(false)

  useEffect(() => {
    const prev = prevActiveRef.current
    const names = active.map((agent) => agent.name)
    if (prev.taskId === task.id && prev.count > 0 && active.length === 0) {
      setRecentFinish({ taskId: task.id, count: prev.count, names: prev.names })
    } else if (active.length > 0 || prev.taskId !== task.id) {
      setRecentFinish((current) =>
        current && (current.taskId !== task.id || active.length > 0) ? null : current,
      )
    }
    prevActiveRef.current = { taskId: task.id, count: active.length, names }
  }, [task.id, active])

  useEffect(() => {
    if (!active.length && !activeTerminals.length) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active.length, activeTerminals.length])

  useEffect(() => {
    if (!expanded || !connected || !terminalScreenSupported || !activeTerminals.length) return
    let alive = true
    const loadTails = () => {
      for (const term of activeTerminals.slice(0, 4)) {
        void request('/api/terminals/screen', { id: term.id, lines: 24 }, terminalScreenSchema)
          .then((screen) => {
            if (!alive) return
            const lines = screen.text
              .split('\n')
              .map((line) => line.trimEnd())
              .filter((line) => line.length > 0)
              .slice(-12)
              .join('\n')
            setTails((prev) => (prev[term.id] === lines ? prev : { ...prev, [term.id]: lines }))
          })
          .catch(() => {})
      }
    }
    loadTails()
    const timer = setInterval(loadTails, 3000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [expanded, connected, terminalScreenSupported, activeTerminals, request])

  const hasSubagents = active.length > 0
  const hasCommands = activeTerminals.length > 0
  const hasFailedPulls = watchedPulls.some((entry) => entry.checks === 'failed')
  const hasPendingPulls = watchedPulls.some((entry) => entry.checks === 'pending')
  const hasAttentionPulls = hasFailedPulls || hasPendingPulls
  const hasWork = children.length > 0 || hasCommands || hasAttentionPulls
  if (!hasWork) {
    if (recentFinish && recentFinish.taskId === task.id) {
      return (
        <div
          role="region"
          aria-label="Finished subagents"
          className="mx-auto mb-1.5 flex w-full max-w-[var(--chat-max)] flex-col gap-1.5 px-5 text-xs"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded-[var(--radius-card)] border border-border-hairline bg-card/80 px-3 py-1.5">
            <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0 text-status-success" />
            <span role="status" className="shrink-0 font-medium text-foreground">
              {recentFinish.count === 1
                ? '1 subagent finished'
                : `${recentFinish.count} subagents finished`}
            </span>
            {recentFinish.names.slice(0, 2).map((name, index) => (
              <span
                key={`${name}:${index}`}
                className="max-w-44 truncate rounded-full bg-control-bg/75 px-2 py-0.5 text-micro text-muted-foreground"
              >
                {name}
              </span>
            ))}
            <div className="ml-auto flex items-center gap-0.5">
              {onOpenAgents && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-micro text-foreground"
                  onClick={() => {
                    setRecentFinish(null)
                    onOpenAgents()
                  }}
                >
                  Review
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={uiText('Dismiss')}
                className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                onClick={() => setRecentFinish(null)}
              >
                <X aria-hidden="true" className="size-3" />
              </Button>
            </div>
          </div>
        </div>
      )
    }
    return error ? <span role="alert">{error}</span> : null
  }

  const openChild = (child: ChildRow) => {
    const childTaskId =
      child.agent?.source === 'dovo' ? (child.agent.taskId ?? child.agent.id) : undefined
    if (childTaskId && onOpenChild) {
      onOpenChild({ taskId: childTaskId, agent: child.agent })
      return
    }
    onOpenAgents?.()
  }

  const stopAll = async () => {
    if (stopping) return
    setStopping(true)
    setFailure(undefined)
    try {
      if (await confirmStop())
        await request(
          '/api/tasks/stop-agents',
          { id: task.id, runToken: taskFamilyRunToken(tasks, task.id) },
          responses.ok,
        )
    } catch (cause) {
      setFailure({
        taskId: task.id,
        message: cause instanceof Error ? cause.message : String(cause),
      })
    } finally {
      setStopping(false)
    }
  }

  const captain = isCaptain(task)
  const watchedCount = captain ? captainAttachedRefs(task).length : 0
  const attentionCount = children.filter((child) => Boolean(child.attention)).length
  const summaryParts: string[] = []
  if (hasSubagents)
    summaryParts.push(
      captain
        ? active.length === 1
          ? '1 crew running'
          : `${active.length} crew running`
        : active.length === 1
          ? '1 subagent running'
          : `${active.length} subagents running`,
    )
  if (remote.length)
    summaryParts.push(
      captain
        ? remote.length === 1
          ? '1 remote crew waiting'
          : `${remote.length} remote crew waiting`
        : remote.length === 1
          ? '1 remote subagent waiting'
          : `${remote.length} remote subagents waiting`,
    )
  if (watchedCount > 0)
    summaryParts.push(watchedCount === 1 ? '1 watching' : `${watchedCount} watching`)
  if (attentionCount > 0)
    summaryParts.push(
      attentionCount === 1 ? '1 needs attention' : `${attentionCount} need attention`,
    )
  if (hasCommands)
    summaryParts.push(
      activeTerminals.length === 1
        ? '1 background command'
        : `${activeTerminals.length} background commands`,
    )
  if (watchedPulls.length)
    summaryParts.push(
      watchedPulls.length === 1
        ? `PR #${watchedPulls[0]!.number}`
        : `${watchedPulls.length} watched PRs`,
    )

  const showWarningIcon =
    !hasSubagents && !hasCommands && !remote.length && hasFailedPulls && !hasPendingPulls

  return (
    <div
      role="region"
      aria-label="Running subagents"
      className="mx-auto mb-1.5 flex w-full max-w-[var(--chat-max)] flex-col gap-1.5 px-5 text-xs"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded-[var(--radius-card)] border border-border-hairline bg-card/80 px-3 py-1.5">
        {showWarningIcon ? (
          <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0 text-status-warning" />
        ) : (
          <LoaderCircle
            aria-hidden="true"
            className="size-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
          />
        )}
        <span role="status" className="shrink-0 font-medium text-foreground">
          {summaryParts.join(' · ')}
        </span>
        {children.slice(0, 3).map((child) => {
          const elapsed = child.agent && subagentElapsed(child.agent, now)
          return (
            <button
              key={child.key}
              type="button"
              onClick={() => openChild(child)}
              className="inline-flex max-w-56 items-center gap-1 truncate rounded-full bg-control-bg/75 px-2 py-0.5 text-micro text-foreground transition-colors hover:bg-control-hover focus-visible:outline-2 focus-visible:outline-primary"
              title={[child.name, child.attention, child.access, child.activity, elapsed]
                .filter(Boolean)
                .join(' · ')}
            >
              <Bot aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate font-medium">{child.name}</span>
              {child.attention ? (
                <span className="shrink-0 font-medium text-status-warning">
                  · {uiText(child.attention)}
                </span>
              ) : (
                child.activity && (
                  <span className="truncate text-muted-foreground">· {child.activity}</span>
                )
              )}
              {elapsed && (
                <span className="shrink-0 tabular-nums text-muted-foreground">{elapsed}</span>
              )}
            </button>
          )
        })}
        {children.length > 3 && (
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="rounded-full px-1.5 py-0.5 text-micro text-muted-foreground transition-colors hover:bg-control-hover hover:text-foreground"
          >
            +{children.length - 3} more
          </button>
        )}
        <div className="ml-auto flex items-center gap-0.5">
          {error && <span role="alert">{error}</span>}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-2 text-micro text-muted-foreground hover:text-foreground"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? (
              <ChevronDown size={12} aria-hidden="true" />
            ) : (
              <ChevronRight size={12} aria-hidden="true" />
            )}
            Details
          </Button>
          {hasSubagents && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-2 text-micro text-muted-foreground hover:text-destructive"
              disabled={stopping}
              onClick={stopAll}
            >
              <Square aria-hidden="true" className="size-2.5 fill-current" />
              {stopping ? uiText('Stopping…') : uiText('Stop all subagents')}
            </Button>
          )}
        </div>
      </div>
      {expanded && (
        <div
          role="region"
          aria-label="Background work details"
          className="ml-3 space-y-2.5 border-l border-border-hairline pl-3 pt-0.5 text-xs"
        >
          {children.length > 0 && (
            <div className="space-y-0.5">
              <div className="flex items-center justify-between gap-2 px-1.5">
                <p className="text-micro font-medium text-muted-foreground">
                  {captain ? 'Crew' : 'Subagents'} · {children.length}
                </p>
                {onOpenAgents && (
                  <button
                    type="button"
                    className="text-micro text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                    onClick={onOpenAgents}
                  >
                    {captain ? 'Open Crew panel' : 'Open Agents panel'}
                  </button>
                )}
              </div>
              {children.map((child) => (
                <SubagentRow
                  key={child.key}
                  name={child.name}
                  facts={[
                    child.computer,
                    child.run && runLabel(child.run),
                    child.access && uiText(child.access),
                  ].filter((fact): fact is string => !!fact)}
                  activity={child.activity}
                  elapsed={child.agent && subagentElapsed(child.agent, now)}
                  attention={child.attention}
                  controls={subagentControls(
                    task,
                    child.agent,
                    child.agent?.source === 'dovo'
                      ? tasks.find((item) => item.id === (child.agent?.taskId ?? child.agent?.id))
                      : undefined,
                    tasks,
                  )}
                  request={request}
                  onOpen={() => openChild(child)}
                />
              ))}
            </div>
          )}
          {activeTerminals.length > 0 && (
            <div className="space-y-1">
              <p className="px-1.5 text-micro font-medium text-muted-foreground">
                Background commands · {activeTerminals.length}
              </p>
              {activeTerminals.map((term) => {
                const tail = tails[term.id]
                return (
                  <div key={term.id} className="space-y-1.5 px-1.5 py-1">
                    <div className="flex items-center gap-2">
                      <Terminal
                        size={12}
                        className="shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        className="min-w-0 flex-1 truncate text-left font-mono text-micro font-medium text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                        onClick={() => onOpenTerminal?.(term.id)}
                      >
                        {term.title}
                      </button>
                    </div>
                    {tail && (
                      <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset/75 px-2.5 py-2 font-mono text-micro leading-relaxed text-muted-foreground">
                        {tail}
                      </pre>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {watchedPulls.length > 0 && (
            <div className="space-y-0.5">
              <p className="px-1.5 text-micro font-medium text-muted-foreground">
                Watched pull requests · {watchedPulls.length}
              </p>
              {watchedPulls.map((pr) => (
                <div
                  key={pr.url}
                  className="flex items-center gap-2 rounded-[var(--radius-sm)] px-1.5 py-1 transition-colors hover:bg-control-hover/65"
                >
                  <GitPullRequest
                    size={12}
                    className={
                      pr.checks === 'failed'
                        ? 'shrink-0 text-destructive'
                        : 'shrink-0 text-muted-foreground'
                    }
                    aria-hidden="true"
                  />
                  <a
                    href={pr.url}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 flex-1 truncate text-foreground hover:underline"
                    onClick={(event) => {
                      if (onOpenPull) {
                        event.preventDefault()
                        onOpenPull(pr.url)
                      }
                    }}
                  >
                    {pullStatusLabel(pr)}
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
