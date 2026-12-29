import { useMemo, useState } from 'react'
import { Bot, ChevronRight, Hourglass, MessageSquare, Trophy } from 'lucide-react'
import { useStudioHost, type Task } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { cn } from '@dovo/studio-ui'
import { useFleetSources } from '../bots/orchestrator/use-orchestrator'
import { WorkerDot } from '../bots/orchestrator/worker-list'
import { workerStateLabels } from '../bots/orchestrator/workers'
import { executionGraph, graphCounts, type GraphNode, type GraphRelation } from './execution-graph'

const relationLabels = {
  follows: 'Follows',
  spawned: 'Spawned',
  waits: 'Waits for',
  races: 'Races',
} satisfies Record<GraphRelation, string>

const barrierModes: Record<string, string> = {
  all: 'All of these threads',
  any: 'Any of these threads',
  'all-ready-now': 'All of these threads, now',
}

const icons = { thread: MessageSquare, agent: Bot, barrier: Hourglass, race: Trophy }

function GraphRow({ node, onOpen }: { node: GraphNode; onOpen: (node: GraphNode) => void }) {
  const uiText = useInterfaceText()
  const Icon = icons[node.kind]
  const title =
    node.kind === 'race'
      ? uiText('Model race')
      : node.kind === 'barrier'
        ? uiText(barrierModes[node.title] ?? node.title)
        : node.title || uiText('Unavailable thread')
  const state = uiText(node.state === 'waiting' ? 'Waiting' : workerStateLabels[node.state])
  return (
    <li data-graph-node={node.key} data-graph-state={node.state} className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5 py-0.5">
        <WorkerDot state={node.state} />
        <Icon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        {node.relation && (
          <span className="shrink-0 text-micro text-muted-foreground">
            {uiText(relationLabels[node.relation])}
          </span>
        )}
        {node.target ? (
          <button
            type="button"
            className="min-w-0 truncate text-left font-medium text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-primary"
            title={title}
            onClick={() => onOpen(node)}
          >
            {title}
          </button>
        ) : (
          <span className="min-w-0 truncate font-medium text-foreground">{title}</span>
        )}
        <span className="ml-auto shrink-0 text-micro text-muted-foreground">
          {[node.detail, state].filter(Boolean).join(' · ')}
        </span>
      </div>
      {!!node.children.length && (
        <ul className="ml-1 border-l border-border pl-3">
          {node.children.map((child) => (
            <GraphRow key={child.key} node={child} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </li>
  )
}

/** The live map of a thread's workers, subagents, wait barriers and model races. */
export function ExecutionGraphPanel({ task, className }: { task: Task; className?: string }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const [open, setOpen] = useState(false)
  const { sources, activeRuntimeId, snapshot } = useFleetSources()
  const barriers = snapshot?.activeBarriers
  const graph = useMemo(
    () => executionGraph({ task, sources, runtimeId: activeRuntimeId, barriers: barriers ?? [] }),
    [task, sources, activeRuntimeId, barriers],
  )
  if (!graph) return null
  const counts = graphCounts(graph)
  return (
    <section aria-label={uiText('Execution graph')} className={cn('min-w-0 text-xs', className)}>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 rounded-md py-1 text-left font-medium text-foreground hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-primary"
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRight
          aria-hidden="true"
          className={cn('size-3 shrink-0 transition-transform', open && 'rotate-90')}
        />
        {uiText('Execution graph')}
        <span className="ml-auto text-micro font-normal text-muted-foreground tabular-nums">
          {uiText('{value0} active of {value1}', { value0: counts.active, value1: counts.nodes })}
        </span>
      </button>
      {open && (
        <ul className="max-h-80 overflow-auto pt-1">
          <GraphRow
            node={graph}
            onOpen={(node) => {
              if (node.target) void host.openThread?.(node.target)
            }}
          />
        </ul>
      )}
    </section>
  )
}
