import { useState } from 'react'
import { ArrowDown, ArrowUp, LayoutList, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import {
  addUnifiedWorkspaceSection,
  applyUnifiedWorkspacePreset,
  cloneSectionFilter,
  cloneUnifiedWorkspaceSections,
  defaultUnifiedWorkspaceSections,
  isSectionFilterDraftValid,
  moveUnifiedWorkspaceSection,
  normalizeUnifiedWorkspaceSections,
  removeUnifiedWorkspaceSection,
  sameUnifiedWorkspaceSections,
  statusUnifiedWorkspaceSections,
  summarizeSectionFilter,
  unifiedSectionFilterFieldDefs,
  unifiedSectionItemKindLabels,
  unifiedSectionItemKinds,
  unifiedSectionStatusFilterLabels,
  unifiedSectionStatusFilters,
  updateUnifiedWorkspaceSection,
  type SectionFilterSuggestions,
  type UnifiedSectionFilter,
  type UnifiedSectionFilterField,
  type UnifiedSectionItemKind,
  type UnifiedSectionStatusFilter,
  type UnifiedWorkspaceSection,
  type UnifiedWorkspaceSectionsConfig,
} from '@dovo/protocol'
import { updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { SectionFilterEditor } from '@dovo/studio-ui/section-filter-editor'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from '@dovo/studio-ui'

type SectionDraft = {
  name: string
  kinds: UnifiedSectionItemKind[]
  status: UnifiedSectionStatusFilter
  filter?: UnifiedSectionFilter
}

const emptyDraft = (): SectionDraft => ({
  name: '',
  kinds: ['thread'],
  status: 'all',
  filter: undefined,
})

function toggleKind(
  kinds: readonly UnifiedSectionItemKind[],
  kind: UnifiedSectionItemKind,
  checked: boolean,
): UnifiedSectionItemKind[] {
  if (checked) return kinds.includes(kind) ? [...kinds] : [...kinds, kind]
  return kinds.filter((entry) => entry !== kind)
}

function SectionDraftForm({
  draft,
  submitLabel,
  nameLabel,
  suggestions,
  onChange,
  onSubmit,
  onCancel,
}: {
  draft: SectionDraft
  submitLabel: string
  nameLabel: string
  suggestions?: SectionFilterSuggestions<UnifiedSectionFilterField>
  onChange: (next: SectionDraft) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  const uiText = useInterfaceText()
  const valid =
    draft.name.trim().length > 0 &&
    draft.kinds.length > 0 &&
    isSectionFilterDraftValid(draft.filter, unifiedSectionFilterFieldDefs)
  return (
    <div className="space-y-2.5 rounded-md border border-border-default bg-surface-inset/50 p-3">
      <div className="space-y-1">
        <label className="block text-xs font-medium text-ink-secondary">{uiText('Name')}</label>
        <Input
          aria-label={nameLabel}
          placeholder={uiText('e.g. Dev tools')}
          className="h-8 text-xs"
          value={draft.name}
          onChange={(event) => onChange({ ...draft, name: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && valid) {
              event.preventDefault()
              onSubmit()
            }
          }}
        />
      </div>
      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-ink-secondary">
          {uiText('Included item types')}
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {unifiedSectionItemKinds.map((kind) => {
            const checked = draft.kinds.includes(kind)
            const label = uiText(unifiedSectionItemKindLabels[kind])
            return (
              <label
                key={kind}
                className="flex cursor-pointer items-center gap-2 rounded-md border border-border-hairline px-2.5 py-1.5 text-xs hover:bg-control-active/40"
              >
                <Checkbox
                  aria-label={`${nameLabel}: ${label}`}
                  checked={checked}
                  onCheckedChange={(value) =>
                    onChange({ ...draft, kinds: toggleKind(draft.kinds, kind, value === true) })
                  }
                />
                <span>{label}</span>
              </label>
            )
          })}
        </div>
      </div>
      <div className="space-y-1">
        <span className="block text-xs font-medium text-ink-secondary">
          {uiText('Status filter')}
        </span>
        <Select
          value={draft.status}
          onValueChange={(value) =>
            onChange({ ...draft, status: value as UnifiedSectionStatusFilter })
          }
        >
          <SelectTrigger aria-label={`${nameLabel} status filter`} className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {unifiedSectionStatusFilters.map((status) => (
              <SelectItem key={status} value={status}>
                {uiText(unifiedSectionStatusFilterLabels[status])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <SectionFilterEditor
        fields={unifiedSectionFilterFieldDefs}
        value={draft.filter}
        suggestions={suggestions}
        onChange={(filter) => onChange({ ...draft, filter })}
      />
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {uiText('Cancel')}
        </Button>
        <Button type="button" size="sm" disabled={!valid} onClick={onSubmit}>
          {submitLabel}
        </Button>
      </div>
    </div>
  )
}

export function UnifiedSectionsDialog({
  menuItem = false,
  onOpen,
  suggestions,
}: {
  menuItem?: boolean
  onOpen?: () => void
  suggestions?: SectionFilterSuggestions<UnifiedSectionFilterField>
} = {}) {
  const uiText = useInterfaceText()
  const preferences = useAppPreferences()
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<SectionDraft>(emptyDraft)
  const [adding, setAdding] = useState(false)
  const [addDraft, setAddDraft] = useState<SectionDraft>(emptyDraft)

  const config = normalizeUnifiedWorkspaceSections(preferences.unifiedWorkspaceSections)
  const save = (next: UnifiedWorkspaceSectionsConfig) => {
    updateAppPreferences({ unifiedWorkspaceSections: next })
  }
  const isDefault = sameUnifiedWorkspaceSections(config, defaultUnifiedWorkspaceSections)
  const isByTypePreset = sameUnifiedWorkspaceSections(
    { ...config, pinAllOnTop: defaultUnifiedWorkspaceSections.pinAllOnTop },
    defaultUnifiedWorkspaceSections,
  )
  const isByStatusPreset = sameUnifiedWorkspaceSections(
    { ...config, pinAllOnTop: statusUnifiedWorkspaceSections.pinAllOnTop },
    statusUnifiedWorkspaceSections,
  )

  const openDialog = () => {
    onOpen?.()
    setEditingId(null)
    setAdding(false)
    setOpen(true)
  }

  const startEdit = (section: UnifiedWorkspaceSection) => {
    setAdding(false)
    setEditingId(section.id)
    setEditDraft({
      name: section.name,
      kinds: [...section.kinds],
      status: section.status,
      filter: cloneSectionFilter(section.filter),
    })
  }

  const commitEdit = () => {
    if (!editingId) return
    save(
      updateUnifiedWorkspaceSection(config, editingId, {
        name: editDraft.name,
        kinds: editDraft.kinds,
        status: editDraft.status,
        filter: editDraft.filter,
      }),
    )
    setEditingId(null)
  }

  const commitAdd = () => {
    const next = addUnifiedWorkspaceSection(config, {
      name: addDraft.name,
      kinds: addDraft.kinds,
      status: addDraft.status,
      filter: addDraft.filter,
    })
    if (next !== config) {
      save(next)
      setAddDraft(emptyDraft())
      setAdding(false)
    }
  }

  const describeSection = (section: UnifiedWorkspaceSection) => {
    const kindsText =
      section.kinds.length === unifiedSectionItemKinds.length
        ? uiText('All types')
        : section.kinds.map((kind) => uiText(unifiedSectionItemKindLabels[kind])).join(', ')
    const parts = [kindsText]
    if (section.status !== 'all')
      parts.push(uiText(unifiedSectionStatusFilterLabels[section.status]))
    const filterSummary = summarizeSectionFilter(
      section.filter,
      unifiedSectionFilterFieldDefs,
      uiText,
    )
    if (filterSummary) parts.push(filterSummary)
    return parts.join(' · ')
  }

  return (
    <>
      {menuItem ? (
        <button
          type="button"
          aria-label={uiText('Customize sections')}
          className="flex h-8 w-full cursor-default select-none items-center gap-2 rounded-[var(--radius-inner)] px-2.5 text-left text-xs text-ink-primary outline-none transition-colors duration-[var(--motion-instant)] hover:bg-control-active/65 focus-visible:bg-control-active/65"
          onClick={openDialog}
        >
          <LayoutList size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{uiText('Customize sections')}</span>
        </button>
      ) : (
        <Button
          size="icon"
          variant="ghost"
          className="size-8 shrink-0"
          aria-label={uiText('Customize sections')}
          onClick={openDialog}
        >
          <LayoutList size={15} />
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85dvh] max-w-lg flex-col overflow-hidden">
          <DialogTitle className="shrink-0">{uiText('Customize workspace sections')}</DialogTitle>
          <DialogDescription className="shrink-0">
            {uiText(
              'Choose how Directors, Threads, Browser pages, and Terminals are grouped in the sidebar. Items appear in the first matching section, empty sections stay hidden, and unmatched active items appear in Other.',
            )}
          </DialogDescription>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border-default bg-surface-inset/40 p-3">
              <Checkbox
                aria-label={uiText('Keep pinned items on top')}
                className="mt-0.5"
                checked={config.pinAllOnTop}
                onCheckedChange={(value) => save({ ...config, pinAllOnTop: value === true })}
              />
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-sm font-medium text-ink-primary">
                  {uiText('Keep pinned items on top')}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {uiText(
                    'Group pinned items of every type in one Pinned section at the top. Turn off to keep pinned items at the top of their own section.',
                  )}
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border-default bg-surface-inset/40 p-3">
              <Checkbox
                aria-label={uiText('Nested tabs')}
                className="mt-0.5"
                checked={preferences.browserNestedTabsEnabled !== false}
                onCheckedChange={(value) =>
                  updateAppPreferences({ browserNestedTabsEnabled: value === true })
                }
              />
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-sm font-medium text-ink-primary">
                  {uiText('Nested tabs')}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {uiText(
                    'Show nested browser tabs beneath their parent tab and nest tabs opened from links.',
                  )}
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border-default bg-surface-inset/40 p-3">
              <Checkbox
                aria-label={uiText('Tab groups')}
                className="mt-0.5"
                checked={preferences.browserTabGroupsEnabled !== false}
                onCheckedChange={(value) =>
                  updateAppPreferences({ browserTabGroupsEnabled: value === true })
                }
              />
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-sm font-medium text-ink-primary">
                  {uiText('Tab groups')}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {uiText('Show collapsible colored browser tab groups inside workspace sections.')}
                </span>
              </span>
            </label>

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink-secondary">{uiText('Presets')}</span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={isByTypePreset ? 'secondary' : 'outline'}
                  aria-pressed={isByTypePreset}
                  className="h-7 text-xs"
                  onClick={() => {
                    setEditingId(null)
                    save(applyUnifiedWorkspacePreset(config, 'by-type'))
                  }}
                >
                  {uiText('By type')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={isByStatusPreset ? 'secondary' : 'outline'}
                  aria-pressed={isByStatusPreset}
                  className="h-7 text-xs"
                  onClick={() => {
                    setEditingId(null)
                    save(applyUnifiedWorkspacePreset(config, 'by-status'))
                  }}
                >
                  {uiText('By status')}
                </Button>
              </div>
            </div>

            <ol className="space-y-1.5" aria-label={uiText('Unified workspace sections')}>
              {config.sections.map((section, index) => (
                <li
                  key={section.id}
                  data-section-config={section.id}
                  className={cn(
                    'rounded-md border border-border-default px-2.5 py-2',
                    !section.enabled && 'opacity-65',
                  )}
                >
                  {editingId === section.id ? (
                    <SectionDraftForm
                      draft={editDraft}
                      nameLabel={uiText('Edit section name')}
                      submitLabel={uiText('Save')}
                      suggestions={suggestions}
                      onChange={setEditDraft}
                      onSubmit={commitEdit}
                      onCancel={() => setEditingId(null)}
                    />
                  ) : (
                    <div className="flex items-center gap-2">
                      <Checkbox
                        aria-label={uiText('Show {name} section', { name: section.name })}
                        checked={section.enabled}
                        onCheckedChange={(value) =>
                          save(
                            updateUnifiedWorkspaceSection(config, section.id, {
                              enabled: value === true,
                            }),
                          )
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-ink-primary">
                          {uiText(section.name)}
                        </div>
                        <div className="truncate text-xs text-muted-foreground">
                          {describeSection(section)}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          aria-label={uiText('Move {name} up', { name: section.name })}
                          disabled={index === 0}
                          onClick={() => save(moveUnifiedWorkspaceSection(config, section.id, -1))}
                        >
                          <ArrowUp size={13} />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          aria-label={uiText('Move {name} down', { name: section.name })}
                          disabled={index === config.sections.length - 1}
                          onClick={() => save(moveUnifiedWorkspaceSection(config, section.id, 1))}
                        >
                          <ArrowDown size={13} />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          aria-label={uiText('Edit {name} section', { name: section.name })}
                          onClick={() => startEdit(section)}
                        >
                          <Pencil size={13} />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          aria-label={uiText('Remove {name} section', { name: section.name })}
                          disabled={config.sections.length <= 1}
                          onClick={() => save(removeUnifiedWorkspaceSection(config, section.id))}
                        >
                          <Trash2 size={13} />
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ol>

            {adding ? (
              <SectionDraftForm
                draft={addDraft}
                nameLabel={uiText('New section name')}
                submitLabel={uiText('Add section')}
                suggestions={suggestions}
                onChange={setAddDraft}
                onSubmit={commitAdd}
                onCancel={() => {
                  setAdding(false)
                  setAddDraft(emptyDraft())
                }}
              />
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full gap-1.5 text-xs"
                onClick={() => {
                  setEditingId(null)
                  setAddDraft(emptyDraft())
                  setAdding(true)
                }}
              >
                <Plus size={13} />
                {uiText('Add custom section')}
              </Button>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border-hairline pt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
              disabled={isDefault}
              onClick={() => {
                setEditingId(null)
                setAdding(false)
                save(cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections))
              }}
            >
              <RotateCcw size={13} />
              {uiText('Reset to defaults')}
            </Button>
            <Button type="button" size="sm" onClick={() => setOpen(false)}>
              {uiText('Done')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
