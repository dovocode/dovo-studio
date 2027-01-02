import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, FolderCog, Unlink2 } from 'lucide-react'
import {
  Checkbox,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Input,
  cn,
} from '@dovo/studio-ui'
import {
  isPrivateBrowserProfile,
  listBrowserTabGroups,
  partitionBrowserTabGroups,
  type BrowserTabGroupColor,
  type BrowserTabTreeRow,
} from '@dovo/protocol'
import { browserPageKey, type BrowserTab } from './shared-browser-tabs'

/** People pick these by name, so a blue group stays blue in every theme. */
export const groupColors: Record<BrowserTabGroupColor, string> = {
  blue: 'bg-blue-500',
  green: 'bg-green-500',
  purple: 'bg-purple-500',
  orange: 'bg-orange-500',
}

export function GroupedTabs({
  tabs,
  render,
  tabGroupsEnabled = true,
  nestedTabsEnabled = true,
  collapsedGroups,
  onToggleGroup,
  onUngroup,
  onOrganizeGroup,
  collapsedTabs,
  expandAll = false,
  revealTabId,
}: {
  tabs: BrowserTab[]
  render: (row: BrowserTabTreeRow<BrowserTab>) => ReactNode
  tabGroupsEnabled?: boolean
  nestedTabsEnabled?: boolean
  collapsedGroups?: ReadonlySet<string>
  onToggleGroup?: (name: string) => void
  onUngroup?: (name: string) => void
  onOrganizeGroup?: (name: string) => void
  collapsedTabs?: ReadonlySet<string>
  expandAll?: boolean
  revealTabId?: string
}) {
  const uiText = useInterfaceText()
  const [localCollapsed, setLocalCollapsed] = useState<Set<string>>(() => new Set())
  const partition = partitionBrowserTabGroups(tabs, {
    tabGroupsEnabled,
    nestedTabsEnabled,
    collapsedTabIds: collapsedTabs,
    expandAll,
    revealTabId,
  })

  const isCollapsed = (name: string) =>
    !expandAll && (collapsedGroups ? collapsedGroups.has(name) : localCollapsed.has(name))

  const toggleGroup = (name: string) => {
    if (onToggleGroup) {
      onToggleGroup(name)
      return
    }
    setLocalCollapsed((previous) => {
      const next = new Set(previous)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  return (
    <>
      {partition.namedGroups.map((group) => {
        const collapsed = isCollapsed(group.name)
        return (
          <div
            key={group.name}
            data-browser-tab-group={group.name}
            className="studio-browser-tab-group-folder mb-1"
          >
            <div className="studio-browser-tab-group-header group/tabgroup flex items-center gap-1 rounded-[var(--radius-control)] px-1.5 py-1 text-xs font-medium text-ink-secondary hover:bg-control-hover">
              <button
                type="button"
                aria-expanded={!collapsed}
                aria-label={
                  collapsed
                    ? uiText('Expand tab group {value0}', { value0: group.name })
                    : uiText('Collapse tab group {value0}', { value0: group.name })
                }
                onClick={() => toggleGroup(group.name)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {collapsed ? (
                  <ChevronRight size={12} className="shrink-0 text-ink-tertiary" aria-hidden />
                ) : (
                  <ChevronDown size={12} className="shrink-0 text-ink-tertiary" aria-hidden />
                )}
                <span
                  aria-hidden="true"
                  className={cn(
                    'inline-block size-2 shrink-0 rounded-full',
                    groupColors[group.color],
                  )}
                />
                <span className="min-w-0 flex-1 truncate text-ink-primary">{group.name}</span>
                <span className="shrink-0 text-micro tabular-nums text-ink-tertiary">
                  {group.tabs.length}
                </span>
              </button>
              {(onOrganizeGroup || onUngroup) && (
                <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/tabgroup:opacity-100 group-focus-within/tabgroup:opacity-100 [@media(hover:none)]:opacity-100">
                  {onOrganizeGroup && (
                    <IconButton
                      type="button"
                      label={uiText('Manage group {value0}', { value0: group.name })}
                      className="size-5"
                      onClick={() => onOrganizeGroup(group.name)}
                    >
                      <FolderCog size={11} />
                    </IconButton>
                  )}
                  {onUngroup && (
                    <IconButton
                      type="button"
                      label={uiText('Ungroup {value0}', { value0: group.name })}
                      className="size-5"
                      onClick={() => onUngroup(group.name)}
                    >
                      <Unlink2 size={11} />
                    </IconButton>
                  )}
                </div>
              )}
            </div>
            {!collapsed && (
              <div className="studio-browser-tab-group-body mt-0.5 flex flex-col gap-0.5">
                {group.rows.map(render)}
              </div>
            )}
          </div>
        )
      })}
      {partition.ungroupedRows.map(render)}
    </>
  )
}

export function BrowserGroups({
  tabs,
  active,
  initialGroupName,
  onClose,
  onApply,
}: {
  tabs: BrowserTab[]
  active: string
  initialGroupName?: string
  onClose: () => void
  onApply: (ids: Set<string>, name: string, color: BrowserTabGroupColor) => void
}) {
  const uiText = useInterfaceText()

  const available = tabs.filter(
    (tab) =>
      !tab.pinned && !tab.previewOf && !tab.detached && !isPrivateBrowserProfile(tab.profileId),
  )
  const existingGroups = listBrowserTabGroups(available)
  const initialGroup = initialGroupName
    ? existingGroups.find((group) => group.name === initialGroupName)
    : undefined
  const current = available.find((tab) => tab.id === active)
  const [selected, setSelected] = useState(
    () =>
      new Set(
        initialGroup
          ? available.filter((tab) => tab.groupName === initialGroup.name).map((tab) => tab.id)
          : current
            ? [current.id]
            : [],
      ),
  )
  const [name, setName] = useState(initialGroup?.name ?? current?.groupName ?? '')
  const [color, setColor] = useState<BrowserTabGroupColor>(
    initialGroup?.color ?? current?.groupColor ?? 'blue',
  )
  const [query, setQuery] = useState('')
  const seen = new Set<string>()
  const duplicates = new Set(
    available
      .filter((tab) => {
        if (!tab.url) return false
        const key = browserPageKey(tab)
        if (seen.has(key)) return true
        seen.add(key)
        return false
      })
      .map((tab) => tab.id),
  )
  const matches = available.filter((tab) =>
    [tab.url, tab.title, tab.groupName]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  function apply(group: string) {
    onApply(selected, group, color)
    onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-lg">
        <DialogTitle>Organize tabs</DialogTitle>
        <DialogDescription>
          Group regular tabs in this window. Pinned and private tabs stay separate.
        </DialogDescription>
        <Input
          aria-label="Filter open tabs"
          placeholder="Search titles, URLs or groups"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="flex flex-wrap gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSelected(new Set(matches.map((tab) => tab.id)))}
          >
            Select matches
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!duplicates.size}
            onClick={() => {
              setQuery('')
              setSelected(duplicates)
            }}
          >
            Select duplicates ({duplicates.size})
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
            {uiText('Clear selection')}
          </Button>
        </div>
        {existingGroups.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {existingGroups.map((group) => (
              <Button
                key={group.name}
                type="button"
                variant={name.trim() === group.name ? 'secondary' : 'outline'}
                size="sm"
                className="h-7 gap-1.5 px-2 text-xs"
                onClick={() => {
                  setName(group.name)
                  setColor(group.color)
                }}
              >
                <span className={cn('size-2 rounded-full', groupColors[group.color])} />
                <span className="max-w-32 truncate">{group.name}</span>
                <span className="text-micro text-muted-foreground">{group.count}</span>
              </Button>
            ))}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {matches.map((tab) => (
            <label
              key={tab.id}
              className="flex cursor-pointer items-center gap-2 rounded-md p-2 text-sm hover:bg-accent"
            >
              <Checkbox
                checked={selected.has(tab.id)}
                onCheckedChange={(checked) => {
                  const next = new Set(selected)
                  if (checked === true) next.add(tab.id)
                  else next.delete(tab.id)
                  setSelected(next)
                }}
              />
              <span className="min-w-0">
                <span className="block truncate">{tab.title || tab.url || 'New tab'}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {tab.groupName && tab.groupName + ' · '}
                  {tab.url}
                </span>
              </span>
            </label>
          ))}
        </div>
        <Input
          aria-label="Tab group name"
          maxLength={60}
          placeholder="New or existing group name"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="flex flex-wrap items-center gap-1">
          {(Object.keys(groupColors) as BrowserTabGroupColor[]).map((value) => (
            <Button
              key={value}
              aria-label={value + ' group'}
              aria-pressed={color === value}
              variant={color === value ? 'outline' : 'ghost'}
              size="sm"
              onClick={() => setColor(value)}
            >
              <span className={'size-3 rounded-full ' + groupColors[value]} />
            </Button>
          ))}
          <Button
            size="sm"
            className="ml-auto"
            variant="ghost"
            disabled={!selected.size}
            onClick={() => apply('')}
          >
            Ungroup
          </Button>
          <Button
            size="sm"
            disabled={!selected.size || !name.trim()}
            onClick={() => apply(name.trim())}
          >
            Group selected ({selected.size})
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
