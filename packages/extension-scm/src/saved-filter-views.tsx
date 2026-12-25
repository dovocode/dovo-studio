import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import {
  randomUUID,
  saveFilterView,
  availableSavedFilterView,
  savedFilterSourceScope,
  type SavedFilterSource,
  type SavedFilterView,
  type SavedFilterValues,
} from '@dovo/protocol'
import { readAppPreferences, updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import { Bookmark, ChevronRight } from 'lucide-react'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'

const EMPTY_SAVED_VIEW = '__empty__'

export function SavedFilterViews({
  kind,
  scope,
  sources,
  value,
  onApply,
  requestedId,
}: {
  kind: SavedFilterView['kind']
  scope: string
  sources: readonly SavedFilterSource[]
  value: SavedFilterValues
  onApply: (filters: SavedFilterValues) => void
  requestedId?: string
}) {
  const uiText = useInterfaceText()

  const { savedFilterViews } = useAppPreferences()
  const views = savedFilterViews.filter(
    (view) => view.kind === kind && availableSavedFilterView(view, scope, sources),
  )
  const [selectedId, setSelected] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const selected = views.find((view) => view.id === selectedId)
  const choose = (id: string) => {
    const view = views.find((view) => view.id === id)
    setSelected(id)
    setName(view?.name ?? '')
    setError('')
    if (view) onApply(view.filters)
  }
  const requestedVersion = JSON.stringify(
    views.find((view) => `saved-view:${view.id}` === requestedId),
  )
  useEffect(() => {
    if (!requestedId?.startsWith('saved-view:')) return
    const id = requestedId.slice('saved-view:'.length)
    if (views.some((view) => view.id === id)) choose(id)
    else setError('This saved view belongs to a different source or account.')
  }, [requestedId, scope, requestedVersion])
  const save = (view: SavedFilterView) => {
    try {
      if (view.filters.source && !savedFilterSourceScope(view.filters.source, sources))
        throw new Error('Choose an available source before saving a view.')
      const next = saveFilterView(readAppPreferences().savedFilterViews, {
        ...view,
        sourceScope: savedFilterSourceScope(view.filters.source, sources),
      })
      if (!updateAppPreferences({ savedFilterViews: next }))
        throw new Error('Could not save this view. Retry in Settings.')
      setSelected(view.id)
      setName(view.name.trim())
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <details className="group min-w-0 text-xs [&[open]]:w-full">
      <summary className="inline-flex h-7 max-w-full cursor-pointer list-none select-none items-center gap-1.5 rounded-[var(--radius-sm)] px-2 font-medium text-ink-secondary motion-safe:transition-colors hover:bg-control-hover hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-ink-tertiary motion-safe:transition-transform group-open:rotate-90"
        />
        <Bookmark aria-hidden="true" className="size-3 shrink-0 text-ink-tertiary" />
        <span className="truncate">Saved views{selected ? ` · ${selected.name}` : ''}</span>
      </summary>
      <div className="mt-2 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={selected?.id || EMPTY_SAVED_VIEW}
            onValueChange={(next) => choose(next === EMPTY_SAVED_VIEW ? '' : next)}
          >
            <SelectTrigger aria-label="Saved view" className="h-8 w-52 max-w-full text-xs">
              <SelectValue placeholder="Choose a saved view" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EMPTY_SAVED_VIEW}>Choose a saved view</SelectItem>
              {views.map((view) => (
                <SelectItem key={view.id} value={view.id}>
                  {view.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            aria-label="View name"
            className="h-8 w-44 max-w-full text-xs"
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="View name"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!name.trim()}
            onClick={() => save({ id: randomUUID(), name, kind, scope, filters: value })}
          >
            Save new view
          </Button>
          {selected && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => save({ ...selected, filters: value })}
              >
                Update filters
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!name.trim()}
                onClick={() => save({ ...selected, name })}
              >
                {uiText('Rename')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (
                    !updateAppPreferences({
                      savedFilterViews: readAppPreferences().savedFilterViews.filter(
                        (view) => view.id !== selected.id,
                      ),
                    })
                  )
                    setError('Could not remove this view. Retry in Settings.')
                  else {
                    setSelected('')
                    setName('')
                    setError('')
                  }
                }}
              >
                Delete view
              </Button>
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="mt-2 text-destructive">
            {error}
          </p>
        )}
      </div>
    </details>
  )
}
