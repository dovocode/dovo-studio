import {
  Activity,
  AppWindow,
  ChartNoAxesCombined,
  Clock3,
  Code2,
  Globe,
  GripVertical,
  LayoutGrid,
  MessageSquare,
  type LucideIcon,
  Monitor,
  PanelsTopLeft,
  Plug,
  Puzzle,
  Terminal,
} from 'lucide-react'
import { createContext, useContext, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { DashboardTile } from '@dovo/protocol'
import { dashboardTileLabels, moveDashboardTile } from '@dovo/studio-core'
import { cn } from '@dovo/studio-ui'

export const tileIcons = {
  api: ChartNoAxesCombined,
  cli: Code2,
  mcp: Plug,
  command: Terminal,
  tui: Terminal,
  terminal: Terminal,
  iframe: PanelsTopLeft,
  browser: Globe,
  gui: Monitor,
  app: AppWindow,
  extension: Puzzle,
  pipelines: Activity,
  threads: MessageSquare,
  jobs: Clock3,
} satisfies Record<DashboardTile['kind'], LucideIcon>

export const TileHeaderPortalContext = createContext<HTMLDivElement | null>(null)

export function TileHeaderActions({ children }: { children: ReactNode }) {
  const host = useContext(TileHeaderPortalContext)
  if (!host) return null
  return createPortal(children, host)
}

export const grid =
  'grid grid-cols-1 auto-rows-[176px] gap-3.5 @min-[30rem]:grid-cols-2 @min-[44rem]:grid-cols-4 @min-[96rem]:auto-rows-[204px]'
export const tileCell =
  'col-span-1 [grid-row:span_var(--tile-height)] @min-[30rem]:[grid-column:span_var(--tile-half-span)] @min-[44rem]:[grid-column:span_var(--tile-span)]'

export function isFullCanvasTile(tile: DashboardTile): boolean {
  return (
    tile.kind === 'extension' ||
    tile.kind === 'app' ||
    tile.kind === 'browser' ||
    tile.kind === 'iframe' ||
    tile.kind === 'gui' ||
    tile.kind === 'tui' ||
    tile.kind === 'terminal' ||
    tile.span >= 4
  )
}

type TileStyle = CSSProperties & {
  '--tile-span': number
  '--tile-half-span': number
  '--tile-height': number
}

export function tileLayout(tile: DashboardTile, expanded = false): TileStyle {
  return {
    '--tile-span': expanded ? 4 : tile.span,
    '--tile-half-span': expanded ? 2 : Math.ceil(tile.span / 2),
    '--tile-height': expanded ? 4 : tile.height,
  }
}

export function LayoutEditor({
  tiles,
  selected,
  select,
  reorder,
  addTile,
  settings,
}: {
  tiles: DashboardTile[]
  selected: string | undefined
  select: (id: string) => void
  reorder: (tiles: DashboardTile[]) => void
  addTile: ReactNode
  settings: ReactNode
}) {
  const [dragged, setDragged] = useState('')
  const [hovered, setHovered] = useState('')
  const clearDrag = () => {
    setDragged('')
    setHovered('')
  }
  return (
    <div className="grid items-start gap-4 @min-[64rem]:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="@container min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/60">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-hairline bg-surface-l3 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <LayoutGrid className="size-4 text-ink-tertiary" aria-hidden="true" />
            <h2 className="text-sm font-medium text-ink-primary">Layout</h2>
            <span className="rounded-full border border-border-hairline bg-surface-l2 px-2 py-px text-[11px] tabular-nums text-ink-secondary">
              {tiles.length} {tiles.length === 1 ? 'tile' : 'tiles'}
            </span>
          </div>
          {addTile}
        </div>
        <div className="bg-[radial-gradient(var(--border-hairline)_1px,transparent_1px)] [background-size:16px_16px] p-3.5">
          {tiles.length ? (
            <div aria-label="Dashboard layout" role="group" className={grid}>
              {tiles.map((tile, index) => {
                const Icon = tileIcons[tile.kind]
                const current = selected === tile.id
                const title = tile.title || dashboardTileLabels[tile.kind]
                return (
                  <div
                    key={tile.id}
                    data-layout-tile
                    style={tileLayout(tile)}
                    className={cn(
                      tileCell,
                      'relative flex min-w-0 flex-col overflow-hidden rounded-[var(--radius-card)] border bg-surface-l3 motion-safe:transition-colors',
                      current
                        ? 'border-primary bg-surface-selection/35 ring-1 ring-primary/50'
                        : 'border-border-hairline hover:border-border-default',
                      dragged === tile.id && 'opacity-55',
                      hovered === tile.id && 'border-primary bg-surface-selection/60',
                    )}
                    onDragOver={(event) => {
                      if (!dragged || dragged === tile.id) return
                      event.preventDefault()
                      event.dataTransfer.dropEffect = 'move'
                      setHovered(tile.id)
                    }}
                    onDragLeave={(event) => {
                      if (
                        event.relatedTarget instanceof Node &&
                        event.currentTarget.contains(event.relatedTarget)
                      )
                        return
                      setHovered((id) => (id === tile.id ? '' : id))
                    }}
                    onDrop={(event) => {
                      if (!dragged) return
                      event.preventDefault()
                      const from = tiles.findIndex(({ id }) => id === dragged)
                      if (from >= 0 && from !== index)
                        reorder(moveDashboardTile(tiles, from, index - from))
                      clearDrag()
                    }}
                  >
                    <button
                      type="button"
                      aria-pressed={current}
                      aria-label={title}
                      className="flex min-h-0 flex-1 flex-col items-start gap-2 rounded-[var(--radius-card)] p-3.5 pr-10 text-left hover:bg-control-hover/45 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                      onClick={() => select(tile.id)}
                    >
                      <span
                        className={cn(
                          'flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-control)] border',
                          current
                            ? 'border-ink-accent/35 bg-surface-selection text-ink-accent'
                            : 'border-border-hairline bg-surface-l2 text-ink-secondary',
                        )}
                      >
                        <Icon className="size-3.5" aria-hidden="true" />
                      </span>
                      <span className="w-full break-words text-sm font-medium leading-snug text-ink-primary [overflow-wrap:anywhere]">
                        {title}
                      </span>
                      {tile.title && tile.title !== dashboardTileLabels[tile.kind] && (
                        <span className="text-xs text-ink-secondary">
                          {dashboardTileLabels[tile.kind]}
                        </span>
                      )}
                      <span className="mt-auto inline-flex items-center rounded-[var(--radius-sm)] border border-border-hairline bg-surface-l2 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-ink-tertiary">
                        {tile.span} × {tile.height}
                      </span>
                    </button>
                    {tiles.length > 1 && (
                      <span
                        aria-hidden="true"
                        title="Drag to reorder"
                        draggable
                        className="absolute right-2 top-2 cursor-grab rounded-[var(--radius-sm)] p-1.5 text-ink-tertiary hover:bg-control-hover hover:text-ink-primary active:cursor-grabbing"
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = 'move'
                          event.dataTransfer.setData('text/plain', tile.id)
                          setDragged(tile.id)
                        }}
                        onDragEnd={clearDrag}
                      >
                        <GripVertical size={15} />
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="flex min-h-40 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-card)] border border-dashed border-border-default bg-surface-l3/70 px-4 text-center">
              <p className="text-sm font-medium text-ink-primary">
                Add a tile to start arranging this dashboard.
              </p>
              <p className="text-xs text-ink-secondary">
                Choose a data source, live activity stream, or interactive tool from Add tile above.
              </p>
            </div>
          )}
        </div>
      </div>
      {settings}
    </div>
  )
}
