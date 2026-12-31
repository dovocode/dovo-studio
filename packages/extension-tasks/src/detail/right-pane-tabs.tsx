import { Fragment, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Check, ChevronRight, PanelRightClose, PanelRightOpen, Plus, X } from 'lucide-react'
import { DropdownMenu, IconButton, cn } from '@dovo/studio-ui'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { TaskSurface } from './task-header'
import { RightPaneTabIcon, isToolId, toolCatalogue, type ToolId } from './tool-icons'

export type RightPaneTab = ToolId

export function reorderRightPaneTabs(
  tabs: readonly RightPaneTab[],
  from: RightPaneTab,
  to: RightPaneTab,
) {
  const source = tabs.indexOf(from)
  const destination = tabs.indexOf(to)
  if (source === -1 || destination === -1 || source === destination) return tabs
  const reordered = tabs.filter((tab) => tab !== from)
  reordered.splice(destination, 0, from)
  return reordered
}

export type RightPaneFile = { path: string; line?: number; checkoutId?: string }
type RightPaneLayout = {
  tabs: readonly RightPaneTab[]
  active: TaskSurface
  /** The tab that a hidden pane shows when it opens again. */
  lastActive?: RightPaneTab
  dismissed?: boolean
  file?: RightPaneFile
  width?: number
  sideThread?: string
}

/** Layouts from older versions have no last active tab, so they open the last tab. */
export function tabToRestore({ tabs, lastActive }: Pick<RightPaneLayout, 'tabs' | 'lastActive'>) {
  return lastActive && tabs.includes(lastActive) ? lastActive : tabs.at(-1)
}

function layoutKey(key: string) {
  return `dovo.thread-right-pane.v1:${key}`
}

export function readRightPaneLayout(key: string): RightPaneLayout {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(layoutKey(key)) ?? 'null')
    if (saved && typeof saved === 'object' && 'tabs' in saved && Array.isArray(saved.tabs)) {
      const tabs = [...new Set(saved.tabs.filter(isToolId))]
      const active = 'active' in saved ? saved.active : undefined
      const lastActive = 'lastActive' in saved ? saved.lastActive : undefined
      const file = 'file' in saved ? saved.file : undefined
      return {
        tabs,
        active: isToolId(active) && tabs.includes(active) ? active : 'chat',
        lastActive: isToolId(lastActive) && tabs.includes(lastActive) ? lastActive : undefined,
        dismissed: 'dismissed' in saved && saved.dismissed === true,
        sideThread:
          'sideThread' in saved && typeof saved.sideThread === 'string'
            ? saved.sideThread
            : undefined,
        width:
          'width' in saved && typeof saved.width === 'number' && Number.isFinite(saved.width)
            ? saved.width
            : undefined,
        file:
          file && typeof file === 'object' && 'path' in file && typeof file.path === 'string'
            ? {
                path: file.path,
                line: 'line' in file && typeof file.line === 'number' ? file.line : undefined,
                checkoutId:
                  'checkoutId' in file && typeof file.checkoutId === 'string'
                    ? file.checkoutId
                    : undefined,
              }
            : undefined,
      }
    }
  } catch {
    // Storage can be disabled. Keep the pane usable for the current view.
  }
  return { tabs: [], active: 'chat' }
}

export function saveRightPaneLayout(key: string, layout: RightPaneLayout) {
  try {
    sessionStorage.setItem(layoutKey(key), JSON.stringify(layout))
  } catch {
    // Storage can be disabled or full.
  }
}

export function RightPaneTabs({
  tabs,
  active,
  addable,
  panelId,
  detail,
  detailTitle,
  actions,
  actionsRef,
  onSelect,
  onAdd,
  onDevTools,
  onClose,
  onReorder,
  onHide,
  tabLabels,
}: {
  tabs: readonly RightPaneTab[]
  active: RightPaneTab
  addable: readonly RightPaneTab[]
  panelId: string
  detail?: string
  detailTitle?: string
  actions?: ReactNode
  actionsRef?: (element: HTMLDivElement | null) => void
  onSelect: (tab: RightPaneTab) => void
  onAdd: (tab: RightPaneTab) => void
  onDevTools?: () => void
  onClose: (tab: RightPaneTab) => void
  onReorder: (from: RightPaneTab, to: RightPaneTab) => void
  onHide: () => void
  tabLabels?: Partial<Record<RightPaneTab, string>>
}) {
  const uiText = useInterfaceText()
  const rail = useRef<HTMLDivElement>(null)
  const buttons = useRef<Partial<Record<RightPaneTab, HTMLButtonElement>>>({})
  const dragging = useRef<RightPaneTab | null>(null)
  const reorderFocus = useRef<RightPaneTab | null>(null)
  useLayoutEffect(() => {
    const element = rail.current
    const button = buttons.current[active]
    const tab = button?.parentElement
    if (reorderFocus.current) {
      buttons.current[reorderFocus.current]?.focus({ preventScroll: true })
      reorderFocus.current = null
    }
    if (!element || !tab) return
    const viewport = element.getBoundingClientRect()
    const bounds = tab.getBoundingClientRect()
    if (bounds.left < viewport.left) element.scrollLeft += bounds.left - viewport.left
    else if (bounds.right > viewport.right) element.scrollLeft += bounds.right - viewport.right
  }, [active, tabs])
  const focusTab = (tab: RightPaneTab) => buttons.current[tab]?.focus()
  const select = (tab: RightPaneTab) => {
    onSelect(tab)
    focusTab(tab)
  }
  const close = (tab: RightPaneTab) => {
    if (tab === active) {
      const index = tabs.indexOf(tab)
      const adjacent = tabs[index + 1] ?? tabs[index - 1]
      if (adjacent) focusTab(adjacent)
    } else focusTab(active)
    onClose(tab)
  }
  const keyboard = (event: KeyboardEvent<HTMLButtonElement>, tab: RightPaneTab) => {
    const index = tabs.indexOf(tab)
    if (event.key === 'Delete') {
      event.preventDefault()
      close(tab)
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const destination = event.key === 'Home' ? tabs[0] : tabs.at(-1)
      if (destination) select(destination)
      return
    }
    const offset = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (!offset) return
    event.preventDefault()
    if ((event.ctrlKey || event.metaKey) && event.shiftKey) {
      const adjacent = tabs[index + offset]
      if (adjacent) {
        reorderFocus.current = tab
        onReorder(tab, adjacent)
      }
      return
    }
    select(tabs[(index + tabs.length + offset) % tabs.length])
  }
  return (
    <div className="studio-pane-header flex min-w-0 shrink-0 items-center gap-1">
      <div
        ref={rail}
        aria-label={uiText('Right pane tabs')}
        role="tablist"
        className="flex min-w-0 items-center gap-1 overflow-x-auto"
      >
        {tabs.map((tab) => (
          <div
            key={tab}
            data-active={tab === active || undefined}
            className="studio-pane-tab flex shrink-0 items-center rounded-lg"
            draggable
            onDragStart={(event) => {
              dragging.current = tab
              event.dataTransfer.setData('text/plain', tab)
              event.dataTransfer.effectAllowed = 'move'
            }}
            onDragEnd={() => {
              dragging.current = null
            }}
            onDragOver={(event) => {
              if (dragging.current && dragging.current !== tab) event.preventDefault()
            }}
            onDrop={(event) => {
              if (!dragging.current) return
              event.preventDefault()
              onReorder(dragging.current, tab)
              dragging.current = null
            }}
          >
            <button
              ref={(element) => {
                if (element) buttons.current[tab] = element
                else delete buttons.current[tab]
              }}
              type="button"
              id={`${panelId}-${tab}`}
              role="tab"
              aria-selected={tab === active}
              aria-keyshortcuts="Delete Control+Shift+ArrowLeft Control+Shift+ArrowRight"
              aria-controls={panelId}
              tabIndex={tab === active ? 0 : -1}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-2 py-1 text-xs outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                tab === active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
              onClick={() => select(tab)}
              onKeyDown={(event) => keyboard(event, tab)}
              title={uiText(tabLabels?.[tab] ?? toolCatalogue[tab].label)}
            >
              <RightPaneTabIcon tab={tab} />
              {uiText(tabLabels?.[tab] ?? toolCatalogue[tab].label)}
            </button>
            <IconButton
              label={uiText('Close {value0} tab', {
                value0: uiText(tabLabels?.[tab] ?? toolCatalogue[tab].label),
              })}
              className={cn('size-5 shrink-0', tab !== active && 'studio-tab-reveal')}
              tabIndex={-1}
              onClick={() => close(tab)}
            >
              <X size={12} />
            </IconButton>
          </div>
        ))}
      </div>
      {detail && (
        <span
          className="flex min-w-0 flex-1 items-center gap-1 px-1 text-xs text-muted-foreground"
          title={detailTitle}
        >
          <ChevronRight size={12} className="shrink-0 opacity-60" aria-hidden="true" />
          <span className="min-w-0 truncate text-foreground">{detail}</span>
        </span>
      )}
      <PaneAddMenu
        label="Add pane tab"
        addable={addable}
        onAdd={onAdd}
        onDevTools={onDevTools}
        tabLabels={tabLabels}
      />
      {!detail && <span className="studio-pane-shoulder" aria-hidden="true" />}
      {actions && <div className="flex shrink-0 items-center">{actions}</div>}
      {actionsRef && <div ref={actionsRef} className="flex shrink-0 items-center" />}
      <IconButton label={uiText('Hide right pane')} className="size-7 shrink-0" onClick={onHide}>
        <PanelRightClose size={15} />
      </IconButton>
    </div>
  )
}

export function PaneAddMenu({
  label,
  icon,
  addable,
  open = [],
  pane,
  onAdd,
  onDevTools,
  onNewThread,
  actions = [],
  tabLabels,
}: {
  label: string
  icon?: ReactNode
  addable: readonly RightPaneTab[]
  /** Tools that already have a pane tab. Choosing one shows that tab again. */
  open?: readonly RightPaneTab[]
  /** The pane that holds the tabs. The menu shows its state and can hide or show it. */
  pane?: { expanded: boolean; shortcut?: string; onToggle: () => void }
  onAdd?: (tab: RightPaneTab) => void
  onDevTools?: () => void
  onNewThread?: () => void
  actions?: readonly { label: string; onSelect: () => void }[]
  tabLabels?: Partial<Record<RightPaneTab, string>>
}) {
  const uiText = useInterfaceText()
  const paneState = pane?.expanded ? 'open' : pane && open.length ? 'hidden-tabs' : undefined
  const PaneIcon = pane?.expanded ? PanelRightClose : PanelRightOpen
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <IconButton
          label={uiText(label)}
          aria-description={
            paneState === 'open'
              ? uiText('Open')
              : paneState && uiText('{value0} hidden', { value0: open.length })
          }
          className="relative size-7 shrink-0"
          disabled={!addable.length && !onDevTools && !onNewThread && !actions.length}
        >
          {icon ?? <Plus size={15} />}
          {paneState && (
            <span
              data-tools-pane-state={paneState}
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute right-1 top-1 size-1.5 rounded-full',
                paneState === 'open'
                  ? 'bg-primary'
                  : 'border border-muted-foreground bg-background',
              )}
            />
          )}
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        align="start"
        sideOffset={5}
        className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-32 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-xs text-popover-foreground"
      >
        {pane && (
          <>
            <DropdownMenu.Item
              aria-label={pane.expanded ? 'Hide tools pane' : 'Show tools pane'}
              className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none focus:bg-accent"
              onSelect={pane.onToggle}
            >
              <PaneIcon size={14} aria-hidden="true" className="shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                {pane.expanded ? 'Hide tools pane' : 'Show tools pane'}
              </span>
              {pane.shortcut && (
                <span aria-hidden="true" className="shrink-0 text-micro text-muted-foreground">
                  {pane.shortcut}
                </span>
              )}
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-border/70" />
          </>
        )}
        {onNewThread && (
          <DropdownMenu.Item
            className="cursor-default rounded-md px-2 py-1.5 outline-none focus:bg-accent"
            onSelect={onNewThread}
          >
            {uiText('New thread')}
          </DropdownMenu.Item>
        )}
        {addable.map((tab, index) => (
          <Fragment key={tab}>
            {index > 0 && toolCatalogue[tab].group !== toolCatalogue[addable[index - 1]!].group && (
              <DropdownMenu.Separator className="my-1 h-px bg-border/70" />
            )}
            <DropdownMenu.Item
              // Keep the tool name stable for assistive technology and announce the tab state.
              aria-label={uiText(tabLabels?.[tab] ?? toolCatalogue[tab].label)}
              aria-description={open.includes(tab) ? uiText('Open') : undefined}
              className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none focus:bg-accent"
              onSelect={() => onAdd?.(tab)}
            >
              <span className="text-muted-foreground">
                <RightPaneTabIcon tab={tab} size={14} />
              </span>
              <span className="min-w-0 flex-1 truncate">
                {uiText(tabLabels?.[tab] ?? toolCatalogue[tab].label)}
              </span>
              {open.includes(tab) && (
                <span
                  aria-hidden="true"
                  className="flex shrink-0 items-center gap-1 text-micro text-muted-foreground"
                >
                  <Check size={12} aria-hidden="true" />
                  {uiText('Open')}
                </span>
              )}
            </DropdownMenu.Item>
          </Fragment>
        ))}
        {actions.map(({ label, onSelect }) => (
          <DropdownMenu.Item
            key={label}
            className="cursor-default rounded-md px-2 py-1.5 outline-none focus:bg-accent"
            onSelect={onSelect}
          >
            {uiText(label)}
          </DropdownMenu.Item>
        ))}
        {onDevTools && (
          <DropdownMenu.Item
            className="cursor-default rounded-md px-2 py-1.5 outline-none focus:bg-accent"
            onSelect={onDevTools}
          >
            {uiText('DevTools')}
          </DropdownMenu.Item>
        )}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  )
}
