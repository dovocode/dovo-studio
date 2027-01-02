import { useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import {
  addPullOverviewSection,
  applyPullOverviewPreset,
  clonePullOverviewSections,
  cloneSectionFilter,
  defaultPullOverviewSections,
  isSectionFilterDraftValid,
  movePullOverviewSection,
  normalizePullOverviewSections,
  pullSectionFilterFieldDefs,
  pullSectionRoleLabels,
  pullSectionRoles,
  pullSectionStatusFilterLabels,
  pullSectionStatusFilters,
  removePullOverviewSection,
  rolePullOverviewSections,
  samePullOverviewSections,
  summarizeSectionFilter,
  updatePullOverviewSection,
  type PullOverviewSection,
  type PullOverviewSectionsConfig,
  type PullSectionFilter,
  type PullSectionFilterField,
  type PullSectionRole,
  type PullSectionStatusFilter,
  type SectionFilterSuggestions,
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
} from '@dovo/studio-ui'

type SectionDraft = {
  name: string
  roles: PullSectionRole[]
  status: PullSectionStatusFilter
  filter?: PullSectionFilter
}

const emptyDraft = (): SectionDraft => ({
  name: '',
  roles: [...pullSectionRoles],
  status: 'open',
  filter: undefined,
})

function toggleRole(
  roles: readonly PullSectionRole[],
  role: PullSectionRole,
  checked: boolean,
): PullSectionRole[] {
  if (checked) return roles.includes(role) ? [...roles] : [...roles, role]
  return roles.filter((entry) => entry !== role)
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
  suggestions?: SectionFilterSuggestions<PullSectionFilterField>
  onChange: (next: SectionDraft) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  const uiText = useInterfaceText()
  const valid =
    draft.name.trim().length > 0 &&
    draft.roles.length > 0 &&
    isSectionFilterDraftValid(draft.filter, pullSectionFilterFieldDefs)
  return (
    <div className="space-y-2.5 rounded-md border border-border-default bg-surface-inset/50 p-3">
      <div className="space-y-1">
        <label className="block text-xs font-medium text-ink-secondary">{uiText('Name')}</label>
        <Input
          aria-label={nameLabel}
          placeholder={uiText('e.g. My Ready PRs')}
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
          {uiText('Included PR relationships')}
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {pullSectionRoles.map((role) => {
            const checked = draft.roles.includes(role)
            const label = uiText(pullSectionRoleLabels[role])
            return (
              <label
                key={role}
                className="flex cursor-pointer items-center gap-2 rounded-md border border-border-hairline px-2.5 py-1.5 text-xs hover:bg-control-active/40"
              >
                <Checkbox
                  aria-label={`${nameLabel}: ${label}`}
                  checked={checked}
                  onCheckedChange={(value) =>
                    onChange({ ...draft, roles: toggleRole(draft.roles, role, value === true) })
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
            onChange({ ...draft, status: value as PullSectionStatusFilter })
          }
        >
          <SelectTrigger aria-label={`${nameLabel} status filter`} className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {pullSectionStatusFilters.map((status) => (
              <SelectItem key={status} value={status}>
                {uiText(pullSectionStatusFilterLabels[status])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <SectionFilterEditor
        fields={pullSectionFilterFieldDefs}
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

export function PullSectionsDialog({
  suggestions,
}: {
  suggestions?: SectionFilterSuggestions<PullSectionFilterField>
} = {}) {
  const uiText = useInterfaceText()
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<SectionDraft>(emptyDraft)
  const [adding, setAdding] = useState(false)
  const [addDraft, setAddDraft] = useState<SectionDraft>(emptyDraft)
  const preferences = useAppPreferences()

  const config = normalizePullOverviewSections(preferences.pullOverviewSections)
  const save = (next: PullOverviewSectionsConfig) => {
    updateAppPreferences({ pullOverviewSections: next })
  }

  const isDefault = samePullOverviewSections(config, defaultPullOverviewSections)
  const isByStatusPreset = samePullOverviewSections(
    { ...config, pinAllOnTop: defaultPullOverviewSections.pinAllOnTop },
    defaultPullOverviewSections,
  )
  const isByRolePreset = samePullOverviewSections(
    { ...config, pinAllOnTop: rolePullOverviewSections.pinAllOnTop },
    rolePullOverviewSections,
  )

  const openDialog = () => {
    setEditingId(null)
    setAdding(false)
    setOpen(true)
  }

  const startEdit = (section: PullOverviewSection) => {
    setAdding(false)
    setEditingId(section.id)
    setEditDraft({
      name: section.name,
      roles: [...section.roles],
      status: section.status,
      filter: cloneSectionFilter(section.filter),
    })
  }

  const commitEdit = () => {
    if (!editingId) return
    save(
      updatePullOverviewSection(config, editingId, {
        name: editDraft.name,
        roles: editDraft.roles,
        status: editDraft.status,
        filter: editDraft.filter,
      }),
    )
    setEditingId(null)
  }

  const commitAdd = () => {
    const next = addPullOverviewSection(config, {
      name: addDraft.name,
      roles: addDraft.roles,
      status: addDraft.status,
      filter: addDraft.filter,
    })
    if (next !== config) {
      save(next)
      setAddDraft(emptyDraft())
      setAdding(false)
    }
  }

  const describeSection = (section: PullOverviewSection) => {
    const rolesText =
      section.roles.length === pullSectionRoles.length
        ? uiText('All PRs')
        : section.roles.map((role) => uiText(pullSectionRoleLabels[role])).join(', ')
    const parts = [rolesText]
    if (section.status !== 'any') parts.push(uiText(pullSectionStatusFilterLabels[section.status]))
    const filterSummary = summarizeSectionFilter(section.filter, pullSectionFilterFieldDefs, uiText)
    if (filterSummary) parts.push(filterSummary)
    return parts.join(' · ')
  }

  return (
    <>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-8"
        aria-label={uiText('Organize sections')}
        onClick={openDialog}
      >
        <ArrowUpDown className="size-3.5" aria-hidden="true" />
      </Button>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setEditingId(null)
            setAdding(false)
          }
          setOpen(nextOpen)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-lg flex-col overflow-hidden">
          <div className="shrink-0 space-y-1.5">
            <DialogTitle>{uiText('Organize sections')}</DialogTitle>
            <DialogDescription>
              {uiText(
                'Choose how pull requests are grouped in the overview. Each PR appears in the first matching section, and empty sections stay hidden.',
              )}
            </DialogDescription>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain py-1">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border-default px-3 py-2.5 text-sm">
              <span className="min-w-0">
                <span className="block font-medium text-ink-primary">
                  {uiText('Keep pinned items on top')}
                </span>
                <span className="block text-xs text-ink-tertiary">
                  {uiText(
                    'Show all pinned pull requests in a Pinned section at the top instead of inside each section.',
                  )}
                </span>
              </span>
              <Checkbox
                aria-label={uiText('Keep pinned items on top')}
                checked={config.pinAllOnTop}
                onCheckedChange={(checked) => save({ ...config, pinAllOnTop: checked === true })}
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink-secondary">{uiText('Presets')}</span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={isByStatusPreset ? 'secondary' : 'outline'}
                  onClick={() => {
                    setEditingId(null)
                    save(applyPullOverviewPreset(config, 'by-status'))
                  }}
                >
                  {uiText('By status')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={isByRolePreset ? 'secondary' : 'outline'}
                  onClick={() => {
                    setEditingId(null)
                    save(applyPullOverviewPreset(config, 'by-role'))
                  }}
                >
                  {uiText('By role')}
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              {config.sections.map((section, index) => {
                const label = uiText(section.name)
                const editing = editingId === section.id
                return (
                  <div
                    key={section.id}
                    className={`rounded-md border border-border-default p-2.5${section.enabled ? '' : ' opacity-60'}`}
                  >
                    <div className="flex items-center gap-2">
                      <Checkbox
                        aria-label={uiText('Show {value0}', { value0: label })}
                        checked={section.enabled}
                        onCheckedChange={(checked) =>
                          save(
                            updatePullOverviewSection(config, section.id, {
                              enabled: checked === true,
                            }),
                          )
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-ink-primary">{label}</div>
                        <div className="truncate text-xs text-ink-tertiary">
                          {describeSection(section)}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          aria-label={uiText('Move {value0} up', { value0: label })}
                          disabled={index === 0}
                          onClick={() => save(movePullOverviewSection(config, section.id, -1))}
                        >
                          <ArrowUp className="size-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          aria-label={uiText('Move {value0} down', { value0: label })}
                          disabled={index === config.sections.length - 1}
                          onClick={() => save(movePullOverviewSection(config, section.id, 1))}
                        >
                          <ArrowDown className="size-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          aria-label={uiText('Edit {value0}', { value0: label })}
                          onClick={() => (editing ? setEditingId(null) : startEdit(section))}
                        >
                          <Pencil className="size-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          aria-label={uiText('Remove {value0}', { value0: label })}
                          disabled={config.sections.length <= 1}
                          onClick={() => {
                            if (editing) setEditingId(null)
                            save(removePullOverviewSection(config, section.id))
                          }}
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    {editing && (
                      <div className="mt-2.5">
                        <SectionDraftForm
                          draft={editDraft}
                          nameLabel={uiText('Edit section name')}
                          submitLabel={uiText('Save changes')}
                          suggestions={suggestions}
                          onChange={setEditDraft}
                          onSubmit={commitEdit}
                          onCancel={() => setEditingId(null)}
                        />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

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
                className="w-full justify-center gap-1.5"
                onClick={() => {
                  setEditingId(null)
                  setAddDraft(emptyDraft())
                  setAdding(true)
                }}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                {uiText('Add custom section')}
              </Button>
            )}
          </div>
          <div className="flex shrink-0 items-center justify-between border-t border-border-hairline pt-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isDefault}
              onClick={() => {
                setEditingId(null)
                setAdding(false)
                save(clonePullOverviewSections(defaultPullOverviewSections))
              }}
            >
              <RotateCcw className="mr-1.5 size-3.5" aria-hidden="true" />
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
