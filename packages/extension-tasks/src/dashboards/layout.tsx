import {
  Activity,
  AppWindow,
  ChartNoAxesCombined,
  Clock3,
  Code2,
  Globe,
  GripVertical,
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
    <div className="grid items-start gap-4 @min-[64rem]:min-h-0 @min-[64rem]:flex-1 @min-[64rem]:grid-cols-[minmax(0,1fr)_21rem] @min-[64rem]:items-stretch">
      <div className="@container min-w-0 @min-[64rem]:min-h-0 @min-[64rem]:overflow-y-auto @min-[64rem]:pr-1">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-baseline gap-2">
            <h2 className="font-medium text-ink-primary">Layout</h2>
            <span className="tabular-nums text-ink-tertiary">
              {tiles.length} {tiles.length === 1 ? 'tile' : 'tiles'}
            </span>
          </div>
          {addTile}
        </div>
        <div>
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
                      'relative flex min-w-0 flex-col overflow-hidden border motion-safe:transition-colors',
                      current
                        ? 'studio-nav-selected'
                        : 'rounded-[var(--radius-control)] border-border-hairline hover:border-border-default',
                      dragged === tile.id && 'opacity-55',
                      hovered === tile.id && 'bg-surface-selection',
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
                      className="flex min-h-0 flex-1 flex-col items-start gap-1 p-3 pr-10 text-left text-xs hover:bg-control-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                      onClick={() => select(tile.id)}
                    >
                      <span className="flex w-full items-start gap-2 font-medium text-ink-primary">
                        <Icon
                          className="mt-px size-3.5 shrink-0 text-ink-tertiary"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                          {title}
                        </span>
                      </span>
                      {tile.title && tile.title !== dashboardTileLabels[tile.kind] && (
                        <span className="text-ink-secondary">{dashboardTileLabels[tile.kind]}</span>
                      )}
                      <span className="mt-auto tabular-nums text-ink-tertiary">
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
            <p className="text-xs text-ink-secondary">
              Add a tile to start arranging this dashboard.
            </p>
          )}
        </div>
      </div>
      {settings}
    </div>
  )
}
