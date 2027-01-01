import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useConfirmation } from '@dovo/studio-core'
import { Checkbox, MessageResponse, SearchField } from '@dovo/studio-ui'
import { Download, Eye, FolderTree, Trash2, Upload } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  groupMemoryEntriesByPrefix,
  inspectMemoryNoteSize,
  sortMemoryEntries,
  type MemorySortMode,
} from './runtime-refinements'
import { useApplicationState } from '@dovo/studio-core/state'
import { responses, useSettingsDraft } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import {
  memoryBulkDeleteResultSchema,
  memoryEntrySchema,
  memoryPageSize,
  memoryListSchema,
  memoryProjectsSchema,
  memorySettingsSchema,
  mutableStruct,
  type MemoryEntry,
  type MemoryScopeRequest,
  type MemorySettings,
} from '@dovo/protocol'
import {
  Button,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  FormField,
  Input,
  SettingRow,
  SettingsGroup,
  Textarea,
  Toggle,
} from '@dovo/studio-ui'
import { HostPage } from './host-page'

export default function MemoryView({ entityId }: { entityId?: string }) {
  const uiText = useInterfaceText()

  return (
    <HostPage
      initialRuntimeId={entityId}
      title={uiText('Memory')}
      description="Optional saved notes for agents on this computer. Every scope starts off."
    >
      <MemorySettings />
    </HostPage>
  )
}

function MemorySettings() {
  const uiText = useInterfaceText()

  const { request, connected } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
  }))
  const [settings, setSettings] = useApplicationState<MemorySettings | null>(null)
  const [projects, setProjects] = useApplicationState<typeof memoryProjectsSchema.Type.projects>([])
  const [selection, setSelection] = useApplicationState('system')
  const [result, setResult] = useApplicationState<typeof memoryListSchema.Type | null>(null)
  const [query, setQuery] = useApplicationState('')
  const [offset, setOffset] = useApplicationState(0)
  const [editing, setEditing] = useApplicationState<MemoryEntry | null>(null)
  const [key, setKey] = useApplicationState('')
  const [content, setContent] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [deleting, setDeleting] = useApplicationState<MemoryEntry | null>(null)
  const [listError, setListError] = useApplicationState('')
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set())
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [previewMarkdown, setPreviewMarkdown] = useState(false)
  const [expandedPreviewKey, setExpandedPreviewKey] = useState('')
  const [sortMode, setSortMode] = useState<MemorySortMode>('updated')
  const [groupByPrefix, setGroupByPrefix] = useState(false)
  const [importStatus, setImportStatus] = useState('')
  const importInputRef = useRef<HTMLInputElement>(null)
  const loadGeneration = useRef(0)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const noteId = useId()
  const dirty = editing ? content !== editing.content : !!key || !!content
  useSettingsDraft(dirty, busy)
  const confirm = useConfirmation(JSON.stringify([selection, editing?.key, key, content, busy]))
  const discardEditor = async () =>
    !dirty ||
    (await confirm({
      title: 'Discard memory changes?',
      description: 'Your unsaved note will be lost.',
      confirmLabel: 'Discard changes',
      destructive: true,
    }))
  const targets: Array<MemoryScopeRequest & { value: string; label: string; registered: boolean }> =
    [
      { value: 'system', scope: 'system', label: 'System-wide', registered: true },
      { value: 'projectless', scope: 'projectless', label: 'No project', registered: true },
      ...projects.map((project) => ({
        value: `project:${project.id}`,
        scope: 'project' as const,
        repositoryId: project.id,
        label: project.name,
        registered: project.registered,
      })),
    ]
  const target = targets.find((item) => item.value === selection) ?? targets[0]
  const { scope, repositoryId } = target
  const enabled =
    !!settings &&
    (scope === 'system'
      ? settings.systemEnabled
      : scope === 'projectless'
        ? settings.projectlessEnabled
        : !!repositoryId && settings.projectRepositoryIds.includes(repositoryId))
  const disabled = !connected || busy || !settings
  const clearEditor = () => {
    setEditing(null)
    setKey('')
    setContent('')
  }
  useEffect(() => {
    let active = true
    setSettings(null)
    setProjects([])
    setError('')
    if (connected)
      void Promise.all([
        request('/api/memory/settings/read', {}, memorySettingsSchema),
        request('/api/memory/projects/read', {}, memoryProjectsSchema),
      ])
        .then(([value, library]) => {
          if (active) {
            setSettings(value)
            setProjects(library.projects)
          }
        })
        .catch((cause: unknown) => {
          if (active) setError(cause instanceof Error ? cause.message : String(cause))
        })
    return () => {
      active = false
    }
  }, [request, connected])
  const ready = connected && !!settings
  const applyResult = useCallback(
    (value: typeof memoryListSchema.Type) => {
      const lastOffset = Math.max(0, Math.ceil(value.total / memoryPageSize) - 1) * memoryPageSize
      if (offset > lastOffset) setOffset(lastOffset)
      else setResult(value)
    },
    [offset, setOffset, setResult],
  )
  const load = useCallback(
    () => request('/api/memory/list', { scope, repositoryId, query, offset }, memoryListSchema),
    [request, scope, repositoryId, query, offset],
  )
  useEffect(() => {
    let active = true
    const generation = ++loadGeneration.current
    if (!ready) setResult(null)
    setListError('')
    if (ready)
      void load()
        .then((value) => {
          if (active && generation === loadGeneration.current) {
            setListError('')
            applyResult(value)
          }
        })
        .catch((cause: unknown) => {
          if (active && generation === loadGeneration.current)
            setListError(cause instanceof Error ? cause.message : String(cause))
        })
    return () => {
      active = false
    }
  }, [ready, load, applyResult, setResult, setListError])
  const run = async (action: () => Promise<void>) => {
    ++loadGeneration.current
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const visibleEntries = useMemo(
    () => sortMemoryEntries(result?.entries ?? [], sortMode),
    [result?.entries, sortMode],
  )
  const groupedEntries = useMemo(
    () =>
      groupByPrefix
        ? groupMemoryEntriesByPrefix(visibleEntries)
        : [{ prefix: '', entries: visibleEntries }],
    [groupByPrefix, visibleEntries],
  )
  const selectedEntries = visibleEntries.filter((entry) => selectedKeys.has(entry.key))
  const allVisibleSelected =
    visibleEntries.length > 0 && visibleEntries.every((entry) => selectedKeys.has(entry.key))
  const toggleSelectedKey = (entryKey: string, checked: boolean) => {
    setSelectedKeys((current) => {
      const next = new Set(current)
      if (checked) next.add(entryKey)
      else next.delete(entryKey)
      return next
    })
  }
  const downloadText = (filename: string, body: string, mime: string) => {
    const blob = new Blob([body], { type: mime })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const exportEntries = (format: 'json' | 'md') => {
    const entries = selectedEntries.length > 0 ? selectedEntries : visibleEntries
    if (!entries.length) return
    const slug = target.label.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'memory'
    if (format === 'json') {
      downloadText(
        `dovo-memory-${slug}.json`,
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            scope: target.label,
            entries: entries.map((entry) => ({
              key: entry.key,
              content: entry.content,
              updatedAt: entry.updatedAt,
              referenceCount: entry.referenceCount,
              lastReferencedAt: entry.lastReferencedAt,
            })),
          },
          null,
          2,
        ) + '\n',
        'application/json;charset=utf-8',
      )
    } else {
      const md = entries
        .map((entry) => `## ${entry.key}\n\n${entry.content.trim()}\n`)
        .join('\n---\n\n')
      downloadText(
        `dovo-memory-${slug}.md`,
        `# Memory Notes (${target.label})\n\n${md}`,
        'text/markdown;charset=utf-8',
      )
    }
  }
  const importEntriesFromFile = async (file: File) => {
    setImportStatus('')
    await run(async () => {
      const raw = await file.text()
      const parsed = JSON.parse(raw) as unknown
      const rows = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === 'object' &&
            Array.isArray((parsed as { entries?: unknown[] }).entries)
          ? (parsed as { entries: unknown[] }).entries
          : []
      let imported = 0
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue
        const item = row as { key?: unknown; content?: unknown }
        if (typeof item.key !== 'string' || typeof item.content !== 'string') continue
        const cleanKey = item.key.trim().slice(0, 120)
        const cleanContent = item.content.slice(0, 16000)
        if (!cleanKey || !cleanContent.trim()) continue
        const existing = visibleEntries.find((entry) => entry.key === cleanKey)
        await request(
          '/api/memory/write',
          {
            scope,
            repositoryId,
            key: cleanKey,
            content: cleanContent,
            expectedRevision: existing?.revision,
          },
          mutableStruct({ memory: memoryEntrySchema }),
        )
        imported += 1
      }
      applyResult(await load())
      setImportStatus(
        imported > 0
          ? `Imported ${imported} ${imported === 1 ? 'note' : 'notes'}.`
          : 'No valid memory entries found in file.',
      )
    })
  }
  return (
    <div className="space-y-5">
      {ready && !error && (
        <p className="text-control leading-normal text-foreground/80">
          Enable switches save automatically on this computer. Use Save note to apply note edits.
        </p>
      )}
      <SettingsGroup
        title={uiText('Agent memory')}
        description="Each scope is enabled independently. Notes stay on this computer and survive thread deletion."
      >
        <SettingRow
          label={uiText('Memory scope')}
          description="System-wide notes reach all threads. Project notes stay within that project; No project notes reach only threads without a project."
        >
          <ChoicePicker
            aria-label={uiText('Memory scope')}
            value={target.value}
            disabled={disabled}
            onValueChange={async (value) => {
              if (value === selection || !(await discardEditor())) return
              setResult(null)
              setSelection(value)
              setOffset(0)
              setQuery('')
              setError('')
              setSelectedKeys(new Set())
              setImportStatus('')
              clearEditor()
              setDeleting(null)
            }}
          >
            {targets.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </ChoicePicker>
        </SettingRow>
        <SettingRow
          label={uiText('Enable memory for this scope')}
          description={
            target.registered
              ? 'Changes apply on the next agent turn. Turning memory off keeps saved notes and stops agent access. Agents save notes explicitly; conversations are never mined automatically.'
              : 'This project was removed. Its saved notes remain available; register the project again to enable memory.'
          }
        >
          <Toggle
            label={uiText('Enable memory for this scope')}
            checked={enabled}
            disabled={disabled || (!target.registered && !enabled)}
            onChange={(value) =>
              void run(async () => {
                setSettings(
                  await request(
                    '/api/memory/settings/save',
                    { scope, repositoryId, enabled: value },
                    memorySettingsSchema,
                  ),
                )
                applyResult(await load())
              })
            }
          />
        </SettingRow>
      </SettingsGroup>
      {(error || listError) && !deleting && (
        <p role="alert" className="text-sm text-destructive">
          {error || listError}
        </p>
      )}
      {!settings && !error && (
        <p role="status" className="text-xs text-muted-foreground">
          {connected ? 'Loading memory settings…' : 'Reconnect this computer to manage memory.'}
        </p>
      )}
      <section className="space-y-3" aria-label="Saved memory notes">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">Saved notes {result ? `(${result.total})` : ''}</h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedEntries.length > 0 && (
              <Button
                size="sm"
                variant="destructive"
                className="h-7 gap-1 px-2 text-xs"
                disabled={disabled}
                onClick={() => setBulkDeleteOpen(true)}
              >
                <Trash2 aria-hidden="true" className="size-3" />
                Delete selected ({selectedEntries.length})
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2 text-xs"
              disabled={disabled || !visibleEntries.length}
              onClick={() => exportEntries('json')}
            >
              <Download aria-hidden="true" className="size-3" />
              Export JSON
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2 text-xs"
              disabled={disabled || !visibleEntries.length}
              onClick={() => exportEntries('md')}
            >
              <Download aria-hidden="true" className="size-3" />
              Export MD
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2 text-xs"
              disabled={disabled || !target.registered}
              onClick={() => importInputRef.current?.click()}
            >
              <Upload aria-hidden="true" className="size-3" />
              Import JSON
            </Button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void importEntriesFromFile(file)
              }}
            />
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              disabled={disabled}
              onClick={() =>
                void run(async () => {
                  applyResult(await load())
                })
              }
            >
              {uiText('Refresh')}
            </Button>
          </div>
        </div>
        {importStatus && (
          <p role="status" className="text-xs text-muted-foreground">
            {importStatus}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            containerClassName="min-w-44 flex-1"
            aria-label="Search memory"
            placeholder="Search notes"
            value={query}
            disabled={disabled}
            onValueChange={(value) => {
              setQuery(value)
              setOffset(0)
            }}
            maxLength={200}
          />
          <ChoicePicker
            aria-label="Sort memory notes"
            className="h-8 w-auto text-xs"
            value={sortMode}
            disabled={disabled}
            onValueChange={(value) => {
              if (value === 'updated' || value === 'key' || value === 'size') setSortMode(value)
            }}
          >
            <option value="updated">Sort: Updated</option>
            <option value="key">Sort: Key</option>
            <option value="size">Sort: Size</option>
          </ChoicePicker>
          <Button
            type="button"
            size="sm"
            variant={groupByPrefix ? 'secondary' : 'outline'}
            aria-pressed={groupByPrefix}
            className="h-8 gap-1.5 px-2.5 text-xs"
            disabled={disabled}
            onClick={() => setGroupByPrefix((value) => !value)}
          >
            <FolderTree aria-hidden="true" className="size-3.5" />
            Group by prefix
          </Button>
        </div>
        {ready && !result && !listError && (
          <p role="status" className="text-xs text-muted-foreground">
            Loading saved notes…
          </p>
        )}
        {result?.entries.length === 0 && (
          <p
            role="status"
            className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-4 text-xs text-muted-foreground"
          >
            {query.trim() ? 'No saved notes match your search.' : 'No saved notes in this scope.'}
          </p>
        )}
        {!!result?.entries.length && (
          <>
            <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <Checkbox
                  aria-label="Select all notes on this page"
                  checked={allVisibleSelected}
                  disabled={disabled}
                  onCheckedChange={(checked) => {
                    if (checked === true)
                      setSelectedKeys(new Set(visibleEntries.map((entry) => entry.key)))
                    else setSelectedKeys(new Set())
                  }}
                />
                <span>Select page ({visibleEntries.length})</span>
              </label>
              {selectedEntries.length > 0 && <span>{selectedEntries.length} selected</span>}
            </div>
            <div className="space-y-3">
              {groupedEntries.map((group) => (
                <div key={group.prefix || '__flat__'} className="space-y-1.5">
                  {groupByPrefix && (
                    <h3 className="px-1 font-mono text-xs font-medium text-muted-foreground">
                      {group.prefix} ({group.entries.length})
                    </h3>
                  )}
                  <ul className="divide-y divide-border-hairline rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3">
                    {group.entries.map((entry) => {
                      const previewOpen = expandedPreviewKey === entry.key
                      const sizeInfo = inspectMemoryNoteSize(entry.content)
                      return (
                        <li key={entry.key} className="space-y-2 px-4 py-3">
                          <div className="flex items-start gap-3">
                            <Checkbox
                              aria-label={`Select ${entry.key}`}
                              className="mt-1"
                              checked={selectedKeys.has(entry.key)}
                              disabled={disabled}
                              onCheckedChange={(checked) =>
                                toggleSelectedKey(entry.key, checked === true)
                              }
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="break-words text-sm font-medium">{entry.key}</p>
                                {sizeInfo.large && (
                                  <span
                                    title={`${sizeInfo.chars} characters`}
                                    className="rounded bg-status-warning/15 px-1.5 py-0.5 text-micro font-medium tabular-nums text-status-warning"
                                  >
                                    Large context · ~{sizeInfo.approxTokens} tokens
                                  </span>
                                )}
                                {(entry.referenceCount ?? 0) > 0 && (
                                  <span className="rounded bg-surface-l2 px-1.5 py-0.5 text-micro tabular-nums text-muted-foreground">
                                    Used {entry.referenceCount}×
                                  </span>
                                )}
                                {entry.lastReferencedAt && (
                                  <span className="text-micro text-muted-foreground">
                                    Last used{' '}
                                    {new Date(entry.lastReferencedAt).toLocaleDateString()}
                                  </span>
                                )}
                              </div>
                              {previewOpen ? (
                                <div className="mt-2 rounded-md border border-border-hairline bg-background/70 p-2.5 text-xs">
                                  <MessageResponse>{entry.content}</MessageResponse>
                                </div>
                              ) : (
                                <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                                  {entry.content}
                                </p>
                              )}
                            </div>
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-pressed={previewOpen}
                              aria-label={`Preview markdown for ${entry.key}`}
                              onClick={() => setExpandedPreviewKey(previewOpen ? '' : entry.key)}
                            >
                              <Eye aria-hidden="true" className="size-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Edit ${entry.key}`}
                              disabled={disabled}
                              onClick={async () => {
                                if (!(await discardEditor())) return
                                setEditing(entry)
                                setKey(entry.key)
                                setContent(entry.content)
                                setError('')
                                noteRef.current?.focus()
                              }}
                            >
                              {uiText('Edit')}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={disabled}
                              aria-label={`Delete ${entry.key}`}
                              onClick={() => setDeleting(entry)}
                            >
                              {uiText('Delete')}
                            </Button>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </>
        )}
        {!!result && (result.total > memoryPageSize || offset > 0) && (
          <div className="flex items-center justify-between">
            <Button
              variant="outline"
              size="sm"
              disabled={disabled || offset === 0}
              onClick={() => setOffset(Math.max(0, offset - memoryPageSize))}
            >
              {uiText('Previous')}
            </Button>
            <span className="text-xs text-muted-foreground">
              {offset + 1}–{Math.min(offset + memoryPageSize, result.total)} of {result.total}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={disabled || offset + memoryPageSize >= result.total}
              onClick={() => setOffset(offset + memoryPageSize)}
            >
              {uiText('Next')}
            </Button>
          </div>
        )}
      </section>
      <Dialog
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open && !busy) setDeleting(null)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Delete memory note?</DialogTitle>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
            <DialogDescription>
              “{deleting?.key}” will be permanently deleted from this scope.
            </DialogDescription>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="shrink-0">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setDeleting(null)}>
              {uiText('Cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={disabled || !deleting}
              onClick={() => {
                const entry = deleting
                if (!entry) return
                void run(async () => {
                  await request(
                    '/api/memory/delete',
                    { scope, repositoryId, key: entry.key, expectedRevision: entry.revision },
                    responses.ok,
                  )
                  if (editing?.key === entry.key) clearEditor()
                  setDeleting(null)
                  applyResult(await load())
                })
              }}
            >
              Delete note
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={bulkDeleteOpen}
        onOpenChange={(open) => {
          if (!open && !busy) setBulkDeleteOpen(false)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogTitle className="shrink-0">
            Delete {selectedEntries.length} memory {selectedEntries.length === 1 ? 'note' : 'notes'}
            ?
          </DialogTitle>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain">
            <DialogDescription>
              The selected notes will be permanently removed from {target.label}.
            </DialogDescription>
            <ul className="max-h-40 space-y-1 overflow-y-auto font-mono text-xs text-muted-foreground">
              {selectedEntries.map((entry) => (
                <li key={entry.key}>{entry.key}</li>
              ))}
            </ul>
          </div>
          <DialogFooter className="shrink-0">
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setBulkDeleteOpen(false)}
            >
              {uiText('Cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={disabled || !selectedEntries.length}
              onClick={() => {
                const items = selectedEntries.map((entry) => ({
                  key: entry.key,
                  expectedRevision: entry.revision,
                }))
                void run(async () => {
                  const res = await request(
                    '/api/memory/bulk-delete',
                    { scope, repositoryId, items },
                    memoryBulkDeleteResultSchema,
                  )
                  if (editing && res.deleted.includes(editing.key)) clearEditor()
                  setSelectedKeys(new Set())
                  setBulkDeleteOpen(false)
                  setImportStatus(
                    `Deleted ${res.deleted.length} ${res.deleted.length === 1 ? 'note' : 'notes'}${res.skipped.length ? ` (${res.skipped.length} skipped)` : ''}.`,
                  )
                  applyResult(await load())
                })
              }}
            >
              Delete {selectedEntries.length}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <form
        className="grid gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-4"
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            await request(
              '/api/memory/write',
              {
                scope,
                repositoryId,
                key: key.trim(),
                content,
                expectedRevision: editing?.revision,
              },
              mutableStruct({ memory: memoryEntrySchema }),
            )
            clearEditor()
            applyResult(await load())
          })
        }}
      >
        <div>
          <h2 className="text-sm font-semibold">{editing ? 'Edit note' : 'New note'}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Saved in {target.label}
            {!enabled ? ' · Agent access is off' : ''}.
          </p>
        </div>
        <FormField label="Note key">
          <Input
            aria-label="Key"
            value={key}
            disabled={disabled || !!editing || !target.registered}
            onChange={(event) => setKey(event.currentTarget.value)}
            maxLength={120}
            placeholder="e.g. testing-conventions"
          />
        </FormField>
        <div className="space-y-2 text-xs font-medium text-muted-foreground">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={previewMarkdown ? undefined : noteId}>Note</label>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6.5 gap-1 px-2 text-xs"
              aria-pressed={previewMarkdown}
              onClick={() => setPreviewMarkdown((value) => !value)}
            >
              <Eye aria-hidden="true" className="size-3" />
              {previewMarkdown ? 'Edit Markdown' : 'Preview Markdown'}
            </Button>
          </div>
          {previewMarkdown ? (
            <div className="min-h-28 rounded-md border border-border-hairline bg-background p-3 text-xs">
              {content.trim() ? (
                <MessageResponse>{content}</MessageResponse>
              ) : (
                <p className="italic text-muted-foreground">Nothing to preview yet.</p>
              )}
            </div>
          ) : (
            <Textarea
              id={noteId}
              ref={noteRef}
              value={content}
              disabled={disabled || (!target.registered && !editing)}
              onChange={(event) => setContent(event.currentTarget.value)}
              maxLength={16000}
              rows={5}
            />
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Save durable preferences, decisions and useful facts. Avoid credentials, secrets and
          temporary progress. Notes remain after threads are deleted.
        </p>
        <div className="flex justify-end gap-2">
          {editing && (
            <Button
              type="button"
              variant="ghost"
              disabled={disabled}
              onClick={async () => {
                if (await discardEditor()) clearEditor()
              }}
            >
              {uiText('Cancel edit')}
            </Button>
          )}
          <Button
            type="submit"
            disabled={
              disabled || !key.trim() || !content.trim() || (!target.registered && !editing)
            }
          >
            {busy ? uiText('Saving…') : 'Save note'}
          </Button>
        </div>
      </form>
    </div>
  )
}
