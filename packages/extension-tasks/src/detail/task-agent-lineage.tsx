import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import {
  buildThreadTree,
  threadChildRows,
  visibleThreadChildren,
  watchRuntimeSettled,
  type Task,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, cn } from '@dovo/studio-ui'
import { NestedThreads } from '../list/nested-threads'
import { collectTasks, taskCollectionKey, taskSources } from '../list/task-collection'
import { threadDescendants } from '../list/thread-tree'
import { useThreadInfoContext } from './thread-info-context'

export function TaskAgentLineage({
  task,
  onManageAgents,
}: {
  task: Task
  onManageAgents: () => void
}) {
  const uiText = useInterfaceText()
  const { workspace, snapshot, connected, activeRuntimeId, connection, runtimes } =
    useSelectedWorkspace((store: WorkspaceContextValue) => ({
      workspace: store.workspace,
      snapshot: store.snapshot,
      connected: store.connected,
      activeRuntimeId: store.activeRuntimeId,
      connection: store.connection,
      runtimes: store.runtimes,
    }))
  const connections = JSON.stringify([
    ...new Map(
      [
        ...(connection ? [connection] : []),
        ...runtimes.map((source) => source.profile.connection),
      ].map((entry) => [JSON.stringify(entry), entry]),
    ).values(),
  ])
  const subscribe = useEffectEvent(() => {
    const stops = [
      ...(connection ? [watchRuntimeSettled(connection)] : []),
      ...runtimes
        .filter((source) => source.profile.id !== activeRuntimeId)
        .map((source) => watchRuntimeSettled(source.profile.connection)),
    ]
    return () => stops.forEach((stop) => stop())
  })
  useEffect(() => subscribe(), [connections])
  const selected = taskCollectionKey(activeRuntimeId, task.id)
  const panelOpen = useThreadInfoContext()?.open ?? true
  const [showFinished, setShowFinished] = useState(false)
  useEffect(() => {
    setShowFinished(false)
  }, [selected, panelOpen])
  const tree = useMemo(
    () =>
      buildThreadTree(
        collectTasks(
          taskSources({ workspace, snapshot, connected, connection, runtimes, activeRuntimeId }),
        ),
      ),
    [workspace, snapshot, connected, connection, runtimes, activeRuntimeId],
  )
  const root = tree.nodes.get(tree.rootKeys.get(selected) ?? selected)
  const lineageRows = useMemo(() => (root ? threadChildRows(root) : []), [root])
  const activeRows = useMemo(
    () => visibleThreadChildren(lineageRows, true, task.acknowledgedSubagentFailures),
    [lineageRows, task.acknowledgedSubagentFailures],
  )
  const descendants = useMemo(() => threadDescendants(lineageRows), [lineageRows])
  const totalCount = descendants.length
  const runningCount = descendants.filter(({ phase }) => phase === 'running').length
  const activeCount = useMemo(() => threadDescendants(activeRows).length, [activeRows])
  const finishedCount = Math.max(0, totalCount - activeCount)
  const hasOnlySelf =
    !!root &&
    root.key !== selected &&
    lineageRows.length === 1 &&
    lineageRows[0]?.key === selected &&
    !lineageRows[0].children.length &&
    !lineageRows[0].nativeAgentOverflow?.total
  if (!root || hasOnlySelf || (!lineageRows.length && !root.nativeAgentOverflow?.total)) return null
  const showList = (activeRows.length > 0 || showFinished) && lineageRows.length > 0
  const hasOverflow = !!root.nativeAgentOverflow?.total
  return (
    <section aria-label="Agent lineage" className="studio-project-section min-w-0">
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-x-2 gap-y-1',
          (showList || hasOverflow) && 'mb-1.5',
        )}
      >
        <div className="flex items-baseline gap-1.5">
          <h3 className="text-xs font-medium text-foreground">Agent lineage</h3>
          {runningCount > 0 && (
            <span
              data-agent-lineage-running
              className="text-micro tabular-nums text-status-success"
            >
              {uiText('{value0} running', { value0: runningCount })}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {finishedCount > 0 && (
            <button
              type="button"
              aria-expanded={showFinished}
              className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-micro text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
              onClick={() => setShowFinished((open) => !open)}
            >
              <ChevronRight
                className={cn('size-3 shrink-0 transition-transform', showFinished && 'rotate-90')}
                aria-hidden="true"
              />
              <span>{showFinished ? 'Hide finished' : `${finishedCount} finished`}</span>
            </button>
          )}
          {lineageRows.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-1.5 text-micro text-muted-foreground hover:text-foreground"
              onClick={onManageAgents}
            >
              Manage agents
            </Button>
          )}
        </div>
      </div>
      {showList && (
        <div className="overflow-x-hidden">
          <NestedThreads
            hideSummary
            flat
            showFinished={showFinished}
            threads={lineageRows}
            parent={root}
            selectedKey={selected}
            acknowledgedFailures={task.acknowledgedSubagentFailures}
          />
        </div>
      )}
      {hasOverflow && (
        <p className="mt-1 px-1 text-micro text-muted-foreground">
          {root.nativeAgentOverflow!.total} more native agents
        </p>
      )}
    </section>
  )
}
