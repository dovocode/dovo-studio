import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, type ReactNode } from 'react'
import {
  Checkbox,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
} from '@dovo/studio-ui'
import { isPrivateBrowserProfile, type BrowserTabGroupColor } from '@dovo/protocol'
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
}: {
  tabs: BrowserTab[]
  render: (tab: BrowserTab) => ReactNode
}) {
  const groups = new Map<string | undefined, BrowserTab[]>()
  for (const tab of tabs) {
    const group = groups.get(tab.groupName)
    if (group) group.push(tab)
    else groups.set(tab.groupName, [tab])
  }
  return (
    <>
      {[...groups].map(([name, group]) =>
        name ? (
          <details key={name} open className="mb-1">
            <summary className="cursor-pointer truncate px-2 py-1 text-xs font-medium">
              <span
                className={
                  'mr-1 inline-block size-2 rounded-full ' +
                  groupColors[group[0]?.groupColor ?? 'blue']
                }
              />
              {name} · {group.length}
            </summary>
            {group.map(render)}
          </details>
        ) : (
          group.map(render)
        ),
      )}
    </>
  )
}

export function BrowserGroups({
  tabs,
  active,
  onClose,
  onApply,
}: {
  tabs: BrowserTab[]
  active: string
  onClose: () => void
  onApply: (ids: Set<string>, name: string, color: BrowserTabGroupColor) => void
}) {
  const uiText = useInterfaceText()

  const available = tabs.filter(
    (tab) =>
      !tab.pinned && !tab.previewOf && !tab.detached && !isPrivateBrowserProfile(tab.profileId),
  )
  const current = available.find((tab) => tab.id === active)
  const [selected, setSelected] = useState(new Set(current ? [current.id] : []))
  const [name, setName] = useState(current?.groupName ?? '')
  const [color, setColor] = useState<BrowserTabGroupColor>(current?.groupColor ?? 'blue')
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
