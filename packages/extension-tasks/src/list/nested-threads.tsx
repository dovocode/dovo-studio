import { memo, useId, useState } from 'react'
import { useStudioHost, type StudioHostApi } from '@dovo/studio-core'
import { threadInputLabel, useInterfaceText } from '@dovo/studio-core/interface-language'
import { ArrowUpRight, ChevronRight, Monitor } from 'lucide-react'
import { ContextMenu, cn } from '@dovo/studio-ui'
import { readTaskListViewState, saveTaskListViewState } from './task-list-view-state'
import { threadDescendants, type NestedThread } from './thread-tree'
import { taskActionClient, useTaskActionStore } from './task-row-actions'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  promoteSubthreadResultSchema,
  threadTreeSummary,
  threadInputSummary,
  threadChildRows,
  visibleThreadChildren,
  nativeOverflowFailures,
  threadNeedsInput,
  threadPhaseLabel,
} from '@dovo/protocol'

import { ThreadRowStatus } from './thread-row-status'
import { useThreadAge } from './task-clock'
import { childEscalations, childRun, runLabel, taskRun } from './child-run'
import { WorkerProgressCheck } from '../detail/worker-progress'
import { remoteChildKey, type RemoteChildFacts } from '../detail/active-subagents-strip'

function ChildStatus({ child, label }: { child: NestedThread; label: string }) {
  const age = useThreadAge(child.statusAt)
  const state = !child.online
    ? 'Offline'
    : child.paused
      ? 'Paused'
      : child.phase === 'needs-input' || threadNeedsInput(child)
        ? 'Needs input'
        : child.phase === 'running'
          ? 'Working'
          : threadPhaseLabel(child)
  const tone =
    state === 'Failed'
      ? 'danger'
      : state === 'Needs input'
        ? 'attention'
        : state === 'Working'
          ? 'active'
          : state === 'Done' || state === 'Settled'
            ? 'success'
            : 'neutral'
  return (
    <ThreadRowStatus
      state={state}
      label={[label, age].filter(Boolean).join(' · ')}
      age={age}
      tone={tone}
    />
  )
}

function ChildRunBadge({ child }: { child: NestedThread }) {
  const own = useSelectedWorkspace((store) => {
    const active = child.runtimeId === store.activeRuntimeId
    const workspace = active
      ? store.workspace
      : store.runtimes.find((entry) => entry.profile.id === child.runtimeId)?.snapshot?.workspace
    return taskRun(
      workspace?.tasks.find((task) => task.id === child.threadId),
      workspace?.agents ?? [],
    )
  })
  const label = runLabel(childRun(child, own))
  return label ? (
    <span
      data-child-run
      className="ml-auto shrink-0 rounded-full border px-1.5 text-micro text-muted-foreground"
    >
      {label}
    </span>
  ) : null
}

type ThreadTarget = Parameters<NonNullable<StudioHostApi['openThread']>>[0]

/** Presentation only: snapshots and watch ownership continue to come from the owning runtime. */
function NestedThreadsView({
  threads,
  parent,
  selectedKey,
  searching = false,
  acknowledgedFailures = [],
  onAcknowledgeFailure,
  className,
  hideSummary = false,
  flat = false,
  showFinished,
  remoteFacts,
}: {
  threads: readonly NestedThread[]
  parent: ThreadTarget
  selectedKey?: string
  searching?: boolean
  acknowledgedFailures?: readonly string[]
  onAcknowledgeFailure?: (key: string) => void
  className?: string
  hideSummary?: boolean
  flat?: boolean
  showFinished?: boolean
  /** Adds access, approval and pause details to child rows. */
  remoteFacts?: ReadonlyMap<string, RemoteChildFacts>
}) {
  const uiText = useInterfaceText()
  threads = threadChildRows({
    runtimeId: parent.runtimeId,
    threadId: parent.threadId,
    title: parent.title,
    children: [...threads],
  })
  const host = useStudioHost()
  const actionStore = useTaskActionStore()
  const runtimePromotionSupport = useSelectedWorkspace((store) => ({
    activeSupported: store.snapshot?.subthreadPromotionSupported === true,
    supportedByRuntime: new Map(
      store.runtimes.map((r) => [r.profile.id, r.snapshot?.subthreadPromotionSupported === true]),
    ),
  }))
  const id = useId()
  const parentKey = JSON.stringify([parent.runtimeId, parent.threadId])
  const [expanded, setExpanded] = useState(
    () => readTaskListViewState(host).threadExpansion?.[parentKey] ?? true,
  )
  const [finishedExpanded, setFinishedExpanded] = useState(false)
  const finishedId = useId()
  if (!threads.length) return null
  const activeChildren = visibleThreadChildren(threads, true, acknowledgedFailures)
  const activeKeys = new Set(activeChildren.map((child) => child.key))
  const activeThreads = threads.filter((child) => activeKeys.has(child.key))
  const finishedThreads = threads.filter((child) => !activeKeys.has(child.key))
  if (showFinished === false && !activeThreads.length) return null
  const finishedOpen = searching || (showFinished ?? finishedExpanded)
  const countedThreads = showFinished === false ? activeChildren : threads
  const descendants = threadDescendants(countedThreads)
  const attention = descendants.filter(
    (child) => child.online && !child.paused && threadNeedsInput(child),
  )
  const running = descendants.filter(
    (child) => child.online && !child.paused && child.phase === 'running',
  ).length
  const summary = threadTreeSummary(countedThreads, acknowledgedFailures)
  const open = hideSummary || searching || expanded
  const navigate = (child: NestedThread) =>
    host.openThread?.({
      runtimeId: child.runtimeId,
      ...(child.runtimeIdentity ? { runtimeIdentity: child.runtimeIdentity } : {}),
      threadId: child.threadId,
      title: child.title,
      ...(child.nativeAgentKey ? { nativeAgentKey: child.nativeAgentKey } : {}),
      ...(child.nativeAgentKey
        ? {}
        : {
            parent: {
              runtimeId: parent.runtimeId,
              ...(parent.runtimeIdentity ? { runtimeIdentity: parent.runtimeIdentity } : {}),
              threadId: parent.threadId,
              title: parent.title,
            },
          }),
    })
  const renderChild = (child: NestedThread, muted = false) => {
    const status = [
      !child.online ? 'Offline' : child.paused ? 'Monitor stopped' : '',
      threadInputLabel(threadInputSummary(child, false), uiText) || threadPhaseLabel(child),
      child.nativeAgentKey && child.activity,
    ]
      .filter(Boolean)
      .join(' · ')
    const facts = remoteFacts?.get(
      remoteChildKey(child.runtimeIdentity ?? child.runtimeId, child.threadId),
    )
    const details =
      remoteFacts && !child.nativeAgentKey
        ? [
            child.paused
              ? uiText(facts?.pauseReason ?? 'Paused')
              : child.online && child.approvals && uiText('Needs approval'),
            facts?.access && uiText(facts.access),
          ]
            .filter(Boolean)
            .join(' · ')
        : ''
    const canPromoteChild =
      !child.nativeAgentKey &&
      child.online &&
      child.phase !== 'running' &&
      (child.runtimeId === actionStore.activeRuntimeId
        ? runtimePromotionSupport.activeSupported
        : runtimePromotionSupport.supportedByRuntime.get(child.runtimeId ?? '') === true)
    const button = (
      <button
        type="button"
        aria-label={`Open child thread ${child.title}`}
        aria-description={status}
        aria-current={child.key === selectedKey ? 'true' : undefined}
        disabled={!host.openThread || child.key === selectedKey}
        className={cn(
          'studio-thread-child w-full min-w-0 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/60',
          child.key === selectedKey && 'bg-accent/70 text-foreground',
          muted && 'opacity-75 hover:opacity-100',
        )}
        onClick={(event) => {
          event.stopPropagation()
          void navigate(child)
        }}
        title={child.title}
      >
        <span className="flex min-w-0 items-center gap-1.5 text-xs">
          <span className="min-w-0 flex-1 truncate font-medium">{child.title}</span>
          {childEscalations(child) > 0 && (
            <span
              data-child-escalations={childEscalations(child)}
              className="shrink-0 rounded-full bg-status-warning/15 px-1.5 text-micro font-medium text-status-warning tabular-nums"
              aria-label={uiText('{value0} requests wait for you', {
                value0: childEscalations(child),
              })}
            >
              {childEscalations(child)}
            </span>
          )}
          <ChildStatus child={child} label={status} />
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1 text-micro text-muted-foreground">
          <Monitor className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {child.computerName}
            {child.projectName ? ` · ${child.projectName}` : ''}
            {child.nativeAgentKey ? ' · Transcript only' : ''}
          </span>
          {!child.nativeAgentKey && <ChildRunBadge child={child} />}
        </span>
        {details && (
          <span className="block truncate text-micro text-muted-foreground">{details}</span>
        )}
        {!child.online && child.lastSuccessAt && (
          <span className="block text-micro text-muted-foreground">
            Updated {new Date(child.lastSuccessAt).toLocaleString()}
          </span>
        )}
        {threadNeedsInput(child) && child.phase !== 'needs-input' && (
          <span className="block text-xs text-status-warning">Needs input in child work</span>
        )}
        {child.partial && (
          <span className="block text-xs text-muted-foreground">
            Some child details unavailable
          </span>
        )}
        {child.activity && !child.nativeAgentKey && (
          <span className="mt-0.5 block truncate text-micro text-muted-foreground">
            {child.activity}
          </span>
        )}
      </button>
    )
    return (
      <li key={child.key} className="min-w-0 py-0.5">
        {!child.nativeAgentKey ? (
          <ContextMenu.Root>
            <ContextMenu.Trigger asChild>{button}</ContextMenu.Trigger>
            <ContextMenu.Content className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-popover-foreground">
              <ContextMenu.Item
                className="flex cursor-default items-center gap-2 rounded-lg px-2.5 py-2 text-xs outline-none data-[highlighted]:bg-accent/65 data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
                disabled={!canPromoteChild}
                title={
                  child.phase === 'running'
                    ? 'Wait for this subthread to finish or stop it before promoting.'
                    : !canPromoteChild
                      ? 'Update this computer to promote subthreads to normal threads.'
                      : 'Remove parent link and move this subthread to the top-level thread list'
                }
                onSelect={() => {
                  if (!canPromoteChild) return
                  const client = taskActionClient(actionStore, {
                    runtimeId: child.runtimeId,
                    name: child.computerName,
                    online: child.online,
                  })
                  void client
                    .request(
                      '/api/tasks/promote-subthread',
                      { taskIds: [child.threadId] },
                      promoteSubthreadResultSchema,
                    )
                    .then(() => client.refresh())
                    .catch(() => undefined)
                }}
              >
                <ArrowUpRight className="size-3.5 text-muted-foreground" />
                Promote to normal thread
              </ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu.Root>
        ) : (
          button
        )}
        {remoteFacts &&
          !child.nativeAgentKey &&
          parent.runtimeId === actionStore.activeRuntimeId &&
          child.phase === 'running' && (
            <div className="ml-2 py-1">
              <WorkerProgressCheck
                taskId={parent.threadId}
                worker={{
                  kind: 'thread',
                  runtimeId: child.runtimeIdentity ?? child.runtimeId ?? undefined,
                  threadId: child.threadId,
                }}
                onFollowUp={() => void navigate(child)}
              />
            </div>
          )}
        {child.phase === 'failed' &&
          child.failureKey &&
          onAcknowledgeFailure &&
          !acknowledgedFailures.includes(child.failureKey) && (
            <button
              type="button"
              className="ml-2 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-accent/50"
              onClick={(event) => {
                event.stopPropagation()
                onAcknowledgeFailure(child.failureKey!)
              }}
            >
              Acknowledge failure
            </button>
          )}
        {!!child.nativeAgentOverflow?.total && (
          <div className="ml-4 py-1 text-xs text-muted-foreground">
            <button
              type="button"
              disabled={!host.openThread}
              className="rounded px-2 py-1 hover:bg-accent/50"
              onClick={(event) => {
                event.stopPropagation()
                void navigate(child)
              }}
            >
              Open {child.nativeAgentOverflow.total} additional agents in {child.title}
            </button>
            {!!child.nativeAgentOverflow.working && (
              <span> · {child.nativeAgentOverflow.working} working</span>
            )}
            {nativeOverflowFailures(child, acknowledgedFailures) > 0 && (
              <span className="text-destructive">
                {' '}
                · {nativeOverflowFailures(child, acknowledgedFailures)} additional failures
              </span>
            )}
            {child.nativeAgentOverflow.failureKey &&
              nativeOverflowFailures(child, acknowledgedFailures) > 0 &&
              onAcknowledgeFailure && (
                <button
                  type="button"
                  className="rounded px-2 py-1 hover:bg-accent/50"
                  onClick={(event) => {
                    event.stopPropagation()
                    onAcknowledgeFailure(child.nativeAgentOverflow!.failureKey!)
                  }}
                >
                  Acknowledge {child.nativeAgentOverflow.failed} additional failures in{' '}
                  {child.title}
                </button>
              )}
          </div>
        )}
        <NestedThreads
          threads={child.children}
          parent={child}
          selectedKey={selectedKey}
          searching={searching}
          showFinished={showFinished}
          remoteFacts={remoteFacts}
          acknowledgedFailures={acknowledgedFailures}
          onAcknowledgeFailure={onAcknowledgeFailure}
        />
      </li>
    )
  }
  return (
    <div
      className={cn('min-w-0', !flat && 'mb-1 px-2', className)}
      aria-label={`Spawned threads for ${parent.title}`}
    >
      {!hideSummary && (
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <button
            type="button"
            className="studio-thread-disclosure flex min-w-0 flex-1 flex-wrap items-center gap-x-1 rounded px-0.5 py-1 text-left hover:bg-accent/50"
            aria-label={`Spawned threads for ${parent.title}`}
            aria-expanded={open}
            aria-controls={id}
            disabled={searching}
            onClick={(event) => {
              event.stopPropagation()
              const next = !open
              setExpanded(next)
              saveTaskListViewState(host, {
                threadExpansion: {
                  ...readTaskListViewState(host).threadExpansion,
                  [parentKey]: next,
                },
              })
            }}
          >
            <ChevronRight
              className={cn('size-3 shrink-0', open && 'rotate-90')}
              aria-hidden="true"
            />
            <span>
              {descendants.length} spawned {descendants.length === 1 ? 'thread' : 'threads'}
            </span>
            {!!running && <span>· {running} running</span>}
            {!!summary.waiting && <span>· {summary.waiting} waiting</span>}
            {!!summary.failed && (
              <span className="text-destructive">· {summary.failed} failed</span>
            )}
            {!!summary.offline && <span>· {summary.offline} offline</span>}
          </button>
          {!!attention.length && (
            <button
              type="button"
              className="shrink-0 rounded px-1 py-0.5 text-status-warning hover:bg-accent/50"
              disabled={!host.openThread}
              aria-label={`Open input request in ${attention[0]!.title}`}
              onClick={(event) => {
                event.stopPropagation()
                // Navigate with the immediate parent even for a deeply nested input request.
                const child = attention[0]!
                const owner = descendants.find((node) =>
                  node.children.some((item) => item.key === child.key),
                )
                void host.openThread?.({
                  runtimeId: child.runtimeId,
                  ...(child.runtimeIdentity ? { runtimeIdentity: child.runtimeIdentity } : {}),
                  threadId: child.threadId,
                  title: child.title,
                  parent: owner
                    ? {
                        runtimeId: owner.runtimeId,
                        ...(owner.runtimeIdentity
                          ? { runtimeIdentity: owner.runtimeIdentity }
                          : {}),
                        threadId: owner.threadId,
                        title: owner.title,
                      }
                    : {
                        runtimeId: parent.runtimeId,
                        ...(parent.runtimeIdentity
                          ? { runtimeIdentity: parent.runtimeIdentity }
                          : {}),
                        threadId: parent.threadId,
                        title: parent.title,
                      },
                })
              }}
            >
              {attention.length} needs input
            </button>
          )}
        </div>
      )}
      {open && (
        <ul id={id} className={cn(!flat && 'ml-2 border-l border-border/60 pl-2')}>
          {activeThreads.map((child) => renderChild(child, false))}
          {showFinished === true && finishedThreads.map((child) => renderChild(child, true))}
          {showFinished === undefined && !!finishedThreads.length && (
            <li className="min-w-0 py-0.5">
              <button
                type="button"
                className="studio-thread-disclosure flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-micro text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
                aria-label={`Finished threads for ${parent.title}`}
                aria-expanded={finishedOpen}
                aria-controls={finishedOpen ? finishedId : undefined}
                disabled={searching}
                onClick={(event) => {
                  event.stopPropagation()
                  setFinishedExpanded(!finishedOpen)
                }}
              >
                <ChevronRight
                  className={cn(
                    'size-3 shrink-0 transition-transform',
                    finishedOpen && 'rotate-90',
                  )}
                  aria-hidden="true"
                />
                <span>Finished threads</span>
                <span className="ml-auto tabular-nums">{finishedThreads.length}</span>
              </button>
              {finishedOpen && (
                <ul id={finishedId} className="mt-0.5 pl-1">
                  {finishedThreads.map((child) => renderChild(child, true))}
                </ul>
              )}
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

export const NestedThreads = memo(NestedThreadsView)
