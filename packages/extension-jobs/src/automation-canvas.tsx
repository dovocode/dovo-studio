import { useApplicationState } from '@dovo/studio-core/state'
import { useMemo, useState } from 'react'
import { canConnect } from './graph'
import {
  addEdge,
  EdgeChangeset,
  NodeChangeset,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react'
import type { Automation } from '@dovo/studio-core'
import { Button, Input } from '@dovo/studio-ui'
import { Canvas, Controls, MiniMap } from '@dovo/studio-ui/canvas'
import { Map as MapIcon, Search } from 'lucide-react'
import { AutomationNodeView, type FlowNode } from './automation-node'
import type { RunStep } from './run-progress'
const fitViewOptions = {
  maxZoom: 1,
  padding: 0.2,
}
const nodeTypes = {
  automation: AutomationNodeView,
}
export function AutomationCanvas({
  flow,
  steps,
  selectedNode,
  onSelect,
  update,
}: {
  flow: Automation
  steps: RunStep[]
  selectedNode: string | null
  onSelect: (id: string | null) => void
  update: (transform: (flow: Automation) => Automation) => void
}) {
  const [positions, setPositions] = useApplicationState<
    Record<
      string,
      {
        x: number
        y: number
      }
    >
  >({})
  const [measurements, setMeasurements] = useApplicationState<
    Record<
      string,
      {
        width: number
        height: number
      }
    >
  >({})
  const [selectedEdges, setSelectedEdges] = useApplicationState<Set<string>>(new Set())
  const [showMinimap, setShowMinimap] = useState(true)
  const nodes = useMemo(
    () =>
      flow.nodes.map((node) => ({
        ...node,
        data: {
          ...node.data,
          runStep: steps.find((step) => step.nodeId === node.id),
        },
        position: positions[node.id] ?? node.position,
        measured: measurements[node.id],
        selected: node.id === selectedNode,
      })),
    [flow.nodes, positions, measurements, selectedNode, steps],
  )
  return (
    <ReactFlowProvider key={flow.id}>
      <Canvas<FlowNode>
        nodes={nodes}
        edges={flow.edges.map((edge) => ({
          ...edge,
          selected: selectedEdges.has(edge.id),
        }))}
        isValidConnection={(connection) => canConnect(flow, connection.source, connection.target)}
        nodeTypes={nodeTypes}
        className="[&_[class*=attribution]]:!bg-transparent [&_[class*=attribution]_a]:!text-muted-foreground"
        fitViewOptions={fitViewOptions}
        onNodesChange={(changeset) => {
          const changes = changeset.toArray()
          const selection = changes.find((change) => change.type === 'select' && change.selected)
          if (selection?.type === 'select') onSelect(selection.id)
          else if (
            changes.some(
              (change) =>
                change.type === 'select' && !change.selected && change.id === selectedNode,
            )
          )
            onSelect(null)
          if (changes.some((change) => change.type === 'dimensions'))
            setMeasurements((current) => {
              const next = {
                ...current,
              }
              let changed = false
              for (const change of changes)
                if (
                  change.type === 'dimensions' &&
                  change.dimensions &&
                  (current[change.id]?.width !== change.dimensions.width ||
                    current[change.id]?.height !== change.dimensions.height)
                ) {
                  next[change.id] = change.dimensions
                  changed = true
                }
              return changed ? next : current
            })
          if (changes.some((change) => change.type === 'position' || change.type === 'remove'))
            setPositions((current) => {
              const next = {
                ...current,
              }
              for (const change of changes)
                if (change.type === 'position' && change.position) {
                  if (change.dragging) next[change.id] = change.position
                  else delete next[change.id]
                } else if (change.type === 'remove') delete next[change.id]
              return next
            })
          const edits = changes.filter(
            (change) =>
              change.type !== 'select' &&
              change.type !== 'dimensions' &&
              !(change.type === 'position' && change.dragging),
          )
          if (!edits.length) return
          update((current) => {
            const nodes = new NodeChangeset<FlowNode>(edits)
              .applyTo(current.nodes)
              .map(({ id, position, data }) => ({
                id,
                type: 'automation' as const,
                position,
                data,
              }))
            const ids = new Set(nodes.map((node) => node.id))
            return {
              ...current,
              nodes,
              edges: current.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
            }
          })
        }}
        onEdgesChange={(changeset) => {
          const changes = changeset.toArray()
          setSelectedEdges((current) => {
            const next = new Set(current)
            for (const change of changes) {
              if (change.type === 'select') {
                if (change.selected) next.add(change.id)
                else next.delete(change.id)
              } else if (change.type === 'remove') next.delete(change.id)
            }
            return next
          })
          const edits = changes.filter((change) => change.type !== 'select')
          if (edits.length)
            update((current) => ({
              ...current,
              edges: new EdgeChangeset(edits)
                .applyTo(current.edges)
                .map(({ id, source, target }) => ({
                  id,
                  source,
                  target,
                })),
            }))
        }}
        onConnect={(connection) => {
          if (canConnect(flow, connection.source, connection.target))
            update((current) => ({
              ...current,
              edges: addEdge(connection, current.edges).map(({ id, source, target }) => ({
                id,
                source,
                target,
              })),
            }))
        }}
        onNodeClick={(_, node) => onSelect(node.id)}
        onPaneClick={() => onSelect(null)}
      >
        <Controls fitViewOptions={fitViewOptions} />
        <CanvasToolbar
          nodes={flow.nodes}
          showMinimap={showMinimap}
          onToggleMinimap={() => setShowMinimap((value) => !value)}
          onJump={(nodeId) => onSelect(nodeId)}
        />
        {showMinimap && (
          <MiniMap
            pannable
            zoomable
            className="!rounded-md !border !border-border-hairline !bg-card/90"
            maskColor="color-mix(in srgb, var(--background) 65%, transparent)"
          />
        )}
      </Canvas>
    </ReactFlowProvider>
  )
}

function CanvasToolbar({
  nodes,
  showMinimap,
  onToggleMinimap,
  onJump,
}: {
  nodes: Automation['nodes']
  showMinimap: boolean
  onToggleMinimap: () => void
  onJump: (nodeId: string) => void
}) {
  const reactFlow = useReactFlow()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return nodes.slice(0, 8)
    return nodes
      .filter((node) => `${node.data.label} ${node.data.kind}`.toLowerCase().includes(q))
      .slice(0, 8)
  }, [nodes, query])

  const jumpTo = (nodeId: string) => {
    onJump(nodeId)
    void reactFlow.fitView({ nodes: [{ id: nodeId }], padding: 0.5, duration: 250 })
    setOpen(false)
    setQuery('')
  }

  return (
    <div className="pointer-events-auto absolute left-3 top-3 z-10 flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 rounded-md border border-border-hairline bg-card/95 p-1 shadow-sm backdrop-blur">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Jump to canvas step"
            placeholder="Jump to step…"
            className="h-7 w-40 pl-7 text-xs"
            value={query}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onChange={(event) => {
              setQuery(event.target.value)
              setOpen(true)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && matches[0]) {
                event.preventDefault()
                jumpTo(matches[0].id)
              } else if (event.key === 'Escape') {
                setOpen(false)
                setQuery('')
              }
            }}
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant={showMinimap ? 'secondary' : 'ghost'}
          aria-pressed={showMinimap}
          className="h-7 gap-1 px-2 text-xs"
          onClick={onToggleMinimap}
        >
          <MapIcon className="size-3.5" aria-hidden="true" />
          {showMinimap ? 'Hide map' : 'Show map'}
        </Button>
      </div>
      {open && matches.length > 0 && (
        <ul
          role="listbox"
          aria-label="Canvas steps"
          className="max-h-48 w-56 overflow-y-auto rounded-md border border-border-hairline bg-card p-1 text-xs shadow-md"
        >
          {matches.map((node) => (
            <li key={node.id}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left hover:bg-control-hover"
                onMouseDown={(event) => {
                  event.preventDefault()
                  jumpTo(node.id)
                }}
              >
                <span className="truncate font-medium">{node.data.label}</span>
                <span className="shrink-0 text-micro text-muted-foreground">{node.data.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
