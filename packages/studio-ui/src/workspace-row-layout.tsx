import { useMemo, useState } from 'react'
import {
  addWorkspaceRowSpacer,
  canPlaceWorkspaceRowItem,
  isWorkspaceRowSpacer,
  moveWorkspaceRowItem,
  normalizeWorkspaceRowLayout,
  removeWorkspaceRowSpacer,
  stepWorkspaceRowItem,
  workspaceRowFields,
  workspaceRowExamples,
  workspaceRowPreviews,
  workspaceRowPreviewSources,
  type WorkspaceRowField,
  type WorkspaceRowPreview,
  type WorkspaceRowPreviewTab,
  workspaceRowKindLabels,
  workspaceRowKinds,
  workspaceRowLineLabels,
  workspaceRowLines,
  workspaceRowStatusFormats,
  workspaceRowStatusFormatLabels,
  workspaceRowSupportsIconOnly,
  type WorkspaceRowItem,
  type WorkspaceRowKind,
  type WorkspaceRowLayout,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  formatDateTime,
  updateAppPreferences,
  useAppPreferences,
} from '@dovo/studio-core/preferences'
import { useStudioHost, useWorkspace } from '@dovo/studio-core'
import { cachedRemoteBrowserProfiles } from '@dovo/studio-core/browser-profiles'
import { providers } from '@dovo/studio-core/providers'
import { readSharedBrowserTabs } from '@dovo/studio-core/shared-browser-tabs'
import { Button } from './components/ui/button'
import { Checkbox } from './components/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './components/ui/select'
import { WorkspaceRowContent, type WorkspaceRowValues } from './workspace-row-content'
import { cn } from './lib/utils'
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Bot,
  CircleDot,
  CircleUser,
  Clock,
  FolderOpen,
  GitBranch,
  GitPullRequest,
  Globe,
  GripVertical,
  LayoutList,
  Link,
  MessagesSquare,
  Monitor,
  Network,
  Plus,
  SquareTerminal,
  type LucideIcon,
} from 'lucide-react'

const fieldIcons: Partial<Record<WorkspaceRowField, LucideIcon>> = {
  branch: GitBranch,
  computer: Monitor,
  provider: CircleUser,
  terminals: SquareTerminal,
  subthreads: Network,
  subagents: Bot,
  pulls: GitPullRequest,
  issues: CircleDot,
  time: Clock,
  site: Globe,
  url: Link,
  profile: CircleUser,
  thread: MessagesSquare,
  directory: FolderOpen,
  activity: Activity,
  children: Network,
}

export function WorkspaceRowLayoutSettings({
  initialKind = 'thread',
  compact = false,
  trigger,
  onTriggerClick,
  tabs,
  activeTabId,
}: {
  initialKind?: WorkspaceRowKind
  compact?: boolean
  trigger?: 'button' | 'icon' | 'menu-item'
  onTriggerClick?: () => void
  tabs?: readonly WorkspaceRowPreviewTab[]
  activeTabId?: string
}) {
  const uiText = useInterfaceText()
  const [open, setOpen] = useState(false)
  const label = uiText('Customize workspace rows')
  const triggerKind = trigger ?? (compact ? 'icon' : 'button')
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {triggerKind === 'menu-item' ? (
          <button
            type="button"
            aria-label={label}
            className="flex h-8 w-full cursor-default select-none items-center gap-2 rounded-[var(--radius-inner)] px-2.5 text-left text-xs text-ink-primary outline-none transition-colors duration-[var(--motion-instant)] hover:bg-control-active/65 focus-visible:bg-control-active/65"
            onClick={() => onTriggerClick?.()}
          >
            <LayoutList size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{label}</span>
          </button>
        ) : triggerKind === 'icon' ? (
          <Button
            size="icon"
            variant="ghost"
            className="size-8 shrink-0"
            aria-label={label}
            title={label}
            onClick={() => onTriggerClick?.()}
          >
            <LayoutList size={14} aria-hidden />
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={() => onTriggerClick?.()}>
            {label}
          </Button>
        )}
      </DialogTrigger>
      {open && (
        <WorkspaceRowLayoutEditor initialKind={initialKind} tabs={tabs} activeTabId={activeTabId} />
      )}
    </Dialog>
  )
}

function WorkspaceRowLayoutEditor({
  initialKind,
  tabs,
  activeTabId,
}: {
  initialKind: WorkspaceRowKind
  tabs?: readonly WorkspaceRowPreviewTab[]
  activeTabId?: string
}) {
  const uiText = useInterfaceText()
  const { workspaceRowLayouts, threadSidebarWidth, browserSidebarWidth } = useAppPreferences()
  const [kind, setKind] = useState(initialKind)
  const [previewMode, setPreviewMode] = useState<'workspace' | 'examples'>('workspace')
  const [selected, setSelected] = useState<WorkspaceRowItem>('title')
  const [dragging, setDragging] = useState<WorkspaceRowItem | null>(null)
  const layout = normalizeWorkspaceRowLayout(kind, workspaceRowLayouts[kind])
  const line = workspaceRowLines.find((line) => layout.lines[line].includes(selected)) ?? 'top'
  const selectedLabel = isWorkspaceRowSpacer(selected)
    ? uiText('Spacer')
    : uiText(workspaceRowFields[selected].label)
  const save = (value: WorkspaceRowLayout | undefined) => {
    if (value !== layout)
      updateAppPreferences((current) => ({
        workspaceRowLayouts: { ...current.workspaceRowLayouts, [kind]: value },
      }))
  }
  const chooseKind = (value: string) => {
    const kind = workspaceRowKinds.find((item) => item === value)
    if (!kind) return
    setKind(kind)
    setSelected('title')
    setDragging(null)
  }
  const spacer = addWorkspaceRowSpacer(layout, line === 'hidden' ? 'top' : line)
  return (
    <DialogContent className="flex max-h-[90dvh] max-w-2xl flex-col gap-4 overflow-hidden">
      <DialogHeader>
        <DialogTitle>{uiText('Customize workspace rows')}</DialogTitle>
        <DialogDescription>
          {uiText('Choose which details each row shows and where they appear.')}
        </DialogDescription>
      </DialogHeader>
      <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
        <div className="flex items-center gap-2 text-sm">
          <span>{uiText('Row type')}</span>
          <Select value={kind} onValueChange={chooseKind}>
            <SelectTrigger aria-label={uiText('Row type')} className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {workspaceRowKinds.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {uiText(workspaceRowKindLabels[kind])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2" aria-label={uiText('Row preview')} role="region">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-medium text-muted-foreground">{uiText('Row preview')}</div>
            <div className="flex gap-1">
              <Button
                size="sm"
                variant={previewMode === 'workspace' ? 'secondary' : 'ghost'}
                aria-pressed={previewMode === 'workspace'}
                onClick={() => setPreviewMode('workspace')}
              >
                {uiText('My rows')}
              </Button>
              <Button
                size="sm"
                variant={previewMode === 'examples' ? 'secondary' : 'ghost'}
                aria-pressed={previewMode === 'examples'}
                onClick={() => setPreviewMode('examples')}
              >
                {uiText('Examples')}
              </Button>
            </div>
          </div>
          <div className="flex justify-center rounded-lg border bg-muted/25 p-3">
            <div
              className="grid max-w-full gap-1 rounded-lg border bg-sidebar p-1.5"
              style={{ width: kind === 'website' ? browserSidebarWidth : threadSidebarWidth }}
            >
              {previewMode === 'workspace' ? (
                <MyRows kind={kind} layout={layout} tabs={tabs} activeTabId={activeTabId} />
              ) : (
                <PreviewRows kind={kind} layout={layout} samples={workspaceRowExamples(kind)} />
              )}
            </div>
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {uiText('Drag fields or select a field to move it.')}
            </p>
            <Button
              size="sm"
              variant="ghost"
              disabled={!spacer}
              onClick={() => {
                if (!spacer) return
                save(spacer.layout)
                setSelected(spacer.spacer)
              }}
            >
              <Plus size={14} />
              {uiText('Add spacer')}
            </Button>
          </div>
          {workspaceRowLines.map((target) => (
            <div
              key={target}
              data-layout-line={target}
              className={cn(
                'flex min-h-10 items-center gap-2 rounded-md border px-2 py-1.5',
                target === 'hidden' && 'border-dashed bg-muted/25',
                line === target && 'border-primary/40',
              )}
              onDragOver={(event) => {
                if (dragging && canPlaceWorkspaceRowItem(dragging, target)) event.preventDefault()
              }}
              onDrop={(event) => {
                if (!dragging) return
                event.preventDefault()
                save(moveWorkspaceRowItem(layout, dragging, target))
                setDragging(null)
              }}
            >
              <span className="w-14 shrink-0 text-xs text-muted-foreground">
                {uiText(workspaceRowLineLabels[target])}
              </span>
              <div className="flex min-h-6 min-w-0 flex-1 flex-wrap gap-1">
                {layout.lines[target].map((item) => (
                  <button
                    key={item}
                    type="button"
                    draggable
                    aria-pressed={selected === item}
                    className={cn(
                      'flex items-center gap-1 rounded border px-1.5 py-1 text-xs hover:bg-accent',
                      selected === item && 'border-primary/60 bg-accent',
                      isWorkspaceRowSpacer(item) &&
                        'min-w-16 justify-center border-dashed text-muted-foreground',
                    )}
                    onClick={() => setSelected(item)}
                    onDragStart={(event) => {
                      event.dataTransfer.setData('text/plain', item)
                      setDragging(item)
                      setSelected(item)
                    }}
                    onDragEnd={() => setDragging(null)}
                    onDrop={(event) => {
                      if (!dragging) return
                      event.preventDefault()
                      event.stopPropagation()
                      save(moveWorkspaceRowItem(layout, dragging, target, item))
                      setDragging(null)
                    }}
                  >
                    <GripVertical size={12} aria-hidden />
                    {isWorkspaceRowSpacer(item)
                      ? uiText('Spacer')
                      : uiText(workspaceRowFields[item].label)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-md border p-2">
          <span className="mr-1 text-xs font-medium">{selectedLabel}</span>
          <Select
            value={line}
            onValueChange={(value) => {
              const target = workspaceRowLines.find((line) => line === value)
              if (target) save(moveWorkspaceRowItem(layout, selected, target))
            }}
          >
            <SelectTrigger aria-label={uiText('Field position')} className="w-36 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {workspaceRowLines
                .filter((line) => canPlaceWorkspaceRowItem(selected, line))
                .map((line) => (
                  <SelectItem key={line} value={line}>
                    {uiText(workspaceRowLineLabels[line])}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            aria-label={uiText('Move field earlier')}
            disabled={layout.lines[line].indexOf(selected) <= 0}
            onClick={() => save(stepWorkspaceRowItem(layout, line, selected, -1))}
          >
            <ArrowLeft size={14} />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            aria-label={uiText('Move field later')}
            disabled={layout.lines[line].indexOf(selected) >= layout.lines[line].length - 1}
            onClick={() => save(stepWorkspaceRowItem(layout, line, selected, 1))}
          >
            <ArrowRight size={14} />
          </Button>
          {isWorkspaceRowSpacer(selected) ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                save(removeWorkspaceRowSpacer(layout, line, selected))
                setSelected('title')
              }}
            >
              {uiText('Remove spacer')}
            </Button>
          ) : (
            workspaceRowSupportsIconOnly(selected) && (
              <label className="flex items-center gap-1.5 text-xs">
                <Checkbox
                  checked={layout.iconOnly.includes(selected)}
                  onCheckedChange={(checked) =>
                    save({
                      ...layout,
                      iconOnly:
                        checked === true
                          ? [...layout.iconOnly, selected]
                          : layout.iconOnly.filter((field) => field !== selected),
                    })
                  }
                />
                {uiText('Icon only')}
              </label>
            )
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {kind === 'thread' && (
            <div className="flex items-center gap-2 text-xs">
              <span>{uiText('Status format')}</span>
              <Select
                value={layout.statusFormat ?? 'icon-label-time'}
                onValueChange={(value) => {
                  const statusFormat = workspaceRowStatusFormats.find((format) => format === value)
                  if (statusFormat) save({ ...layout, statusFormat })
                }}
              >
                <SelectTrigger aria-label={uiText('Status format')} className="w-44 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {workspaceRowStatusFormats.map((format) => (
                    <SelectItem key={format} value={format}>
                      {uiText(workspaceRowStatusFormatLabels[format])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex items-center gap-2 text-xs">
            <span>{uiText('Title lines')}</span>
            <Select
              value={String(layout.titleLines)}
              onValueChange={(value) => save({ ...layout, titleLines: value === '2' ? 2 : 1 })}
            >
              <SelectTrigger aria-label={uiText('Title lines')} className="w-32 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">{uiText('One line')}</SelectItem>
                <SelectItem value="2">{uiText('Two lines')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span>{uiText('Row height')}</span>
            <Select
              value={layout.height}
              onValueChange={(value) =>
                save({ ...layout, height: value === 'uniform' ? 'uniform' : 'fit' })
              }
            >
              <SelectTrigger aria-label={uiText('Row height')} className="w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="fit">{uiText('Fit each row')}</SelectItem>
                <SelectItem value="uniform">{uiText('Same height')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
      <DialogFooter>
        <Button
          variant="ghost"
          disabled={!workspaceRowLayouts[kind]}
          onClick={() => {
            save(undefined)
            setSelected('title')
          }}
        >
          {uiText('Reset to default')}
        </Button>
        <DialogClose asChild>
          <Button>{uiText('Done')}</Button>
        </DialogClose>
      </DialogFooter>
    </DialogContent>
  )
}

function MyRows({
  kind,
  layout,
  tabs,
  activeTabId,
}: {
  kind: WorkspaceRowKind
  layout: WorkspaceRowLayout
  tabs?: readonly WorkspaceRowPreviewTab[]
  activeTabId?: string
}) {
  const uiText = useInterfaceText()
  const { browserWindowId, threadWindow } = useStudioHost()
  const { activeRuntimeId, connected, runtimes, snapshot, workspace } = useWorkspace()
  const { browserProfiles } = useAppPreferences()
  const samples = useMemo(() => {
    const sources = workspaceRowPreviewSources(runtimes ?? [])
    const active = sources.find((source) => source.runtimeId === activeRuntimeId)
    const localComputer = uiText('This computer')
    const draftSource = {
      runtimeId: activeRuntimeId ?? null,
      name: active?.name ?? snapshot?.runtimeHost ?? localComputer,
      online: connected,
      snapshot: snapshot ?? active?.snapshot ?? null,
      workspace,
    }
    const saved =
      !tabs && kind === 'website' && (!threadWindow || browserWindowId)
        ? readSharedBrowserTabs(browserWindowId, { migrateLibrary: false }).state
        : undefined
    return workspaceRowPreviews(
      kind,
      active
        ? sources.map((source) => (source === active ? draftSource : source))
        : [draftSource, ...sources],
      {
        tabs: tabs ?? saved?.tabs,
        activeTabId: activeTabId ?? saved?.active,
        localComputer,
        now: Date.now(),
        formatTime: formatDateTime,
        profile: (tab) => {
          const owner =
            tab.kind === 'remote' && runtimes.find(({ profile }) => profile.id === tab.runtimeId)
          const profiles = owner
            ? cachedRemoteBrowserProfiles(owner.profile)
            : tab.kind === 'web'
              ? browserProfiles
              : undefined
          return profiles?.find(({ id }) => id === tab.profileId)
        },
        providerName: (provider) => providers[provider].name,
      },
    )
  }, [
    kind,
    tabs,
    activeTabId,
    activeRuntimeId,
    connected,
    runtimes,
    snapshot,
    workspace,
    browserProfiles,
    browserWindowId,
    threadWindow,
    uiText,
  ])
  if (!samples.length)
    return (
      <p className="p-2 text-xs text-muted-foreground">{uiText('No rows of this type yet.')}</p>
    )
  return <PreviewRows kind={kind} layout={layout} samples={samples} />
}

function PreviewRows({
  kind,
  layout,
  samples,
}: {
  kind: WorkspaceRowKind
  layout: WorkspaceRowLayout
  samples: WorkspaceRowPreview[]
}) {
  const uiText = useInterfaceText()
  return samples.map(({ key, fields, statusTime, profileEmoji }, index) => {
    const values: WorkspaceRowValues = {}
    for (const field of Object.keys(fields) as WorkspaceRowField[]) {
      const text = fields[field]
      if (!text && field !== 'icon') continue
      const Icon =
        field === 'icon'
          ? kind === 'website'
            ? Globe
            : kind === 'terminal'
              ? SquareTerminal
              : FolderOpen
          : field === 'status' && kind === 'thread'
            ? CircleDot
            : fieldIcons[field]
      values[field] = {
        text,
        time: field === 'status' ? statusTime : undefined,
        label:
          field === 'subagents' && text
            ? uiText('Running subagents, {value0}', { value0: text })
            : undefined,
        icon:
          field === 'profile' && profileEmoji ? (
            <span className="shrink-0 leading-none" aria-hidden="true">
              {profileEmoji}
            </span>
          ) : (
            Icon && <Icon size={13} className="shrink-0" aria-hidden />
          ),
      }
    }
    return (
      <WorkspaceRowContent
        key={key}
        className={cn('px-2 py-1.5', index === 0 && 'rounded-md bg-accent/50')}
        layout={layout}
        values={values}
      />
    )
  })
}
