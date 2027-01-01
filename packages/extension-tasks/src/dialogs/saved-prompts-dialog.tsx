import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { randomUUID } from '@dovo/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useConfirmDiscardChanges } from './unsaved-changes'
import { ChevronRight, Copy, Plus, Trash2 } from 'lucide-react'
import type { SavedPrompt } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Input,
  SearchField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@dovo/studio-ui'

export type SavedPromptTemplateContext = {
  branch?: string
  file?: string
  project?: string
  date?: string
}

/** Expand lightweight `{{branch}}`, `{{file}}`, `{{project}}`, `{{date}}` placeholders on insertion. */
export function expandSavedPromptTemplate(
  template: string,
  context: SavedPromptTemplateContext,
): string {
  const date = context.date ?? new Date().toISOString().slice(0, 10)
  return template.replace(/\{\{\s*(branch|file|project|date)\s*\}\}/gi, (full, rawKey: string) => {
    const key = rawKey.toLowerCase()
    if (key === 'branch') return context.branch?.trim() || full
    if (key === 'file') return context.file?.trim() || full
    if (key === 'project') return context.project?.trim() || full
    if (key === 'date') return date
    return full
  })
}

/** Suggest a `#name` slug from user prompt text when saving a message as a prompt. */
export function suggestSavedPromptName(text: string): string {
  const words = text
    .toLowerCase()
    .replace(/[`*_#[\]()]/g, ' ')
    .match(/[a-z0-9]+/g)
  if (!words?.length) return 'saved-prompt'
  return words.slice(0, 3).join('-').slice(0, 40)
}

/** Edits a project's saved prompts, which anyone on its computer can insert with "#name". */
export function SavedPromptsDialog({
  repositoryId,
  initialPrompt,
  onClose,
}: {
  repositoryId: string
  initialPrompt?: { name: string; text: string }
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const { workspace, setWorkspace } = useSelectedWorkspace((store: WorkspaceContextValue) => ({
    workspace: store.workspace,
    setWorkspace: store.setWorkspace,
  }))
  const repository = workspace.repositories.find((item) => item.id === repositoryId)
  const otherRepositories = useMemo(
    () =>
      workspace.repositories.filter((item) => item.id !== repositoryId && item.kind !== 'scratch'),
    [workspace.repositories, repositoryId],
  )
  const [seeded] = useState<{ rows: SavedPrompt[]; expandedId: string | null }>(() => {
    const existing = repository?.prompts ?? []
    if (initialPrompt && initialPrompt.text.trim()) {
      const used = new Set(existing.map((p) => p.name.trim().toLowerCase()))
      let baseName = initialPrompt.name.trim().replace(/\s+/g, '-') || 'saved-prompt'
      if (used.has(baseName.toLowerCase())) {
        let suffix = 2
        while (used.has(`${baseName}-${suffix}`.toLowerCase())) suffix++
        baseName = `${baseName}-${suffix}`.slice(0, 60)
      }
      const added: SavedPrompt = {
        id: randomUUID(),
        name: baseName,
        text: initialPrompt.text.trim(),
      }
      return { rows: [...existing, added], expandedId: added.id }
    }
    const base = existing.length ? existing : [{ id: randomUUID(), name: 'bugfix', text: '' }]
    return { rows: base, expandedId: base[0]?.id ?? null }
  })
  const [rows, setRows] = useState<SavedPrompt[]>(seeded.rows)
  const [initialRows] = useState<SavedPrompt[]>(() => repository?.prompts ?? [])
  const [expandedId, setExpandedId] = useState<string | null>(seeded.expandedId)
  const [searchQuery, setSearchQuery] = useState('')
  const [copyNotice, setCopyNotice] = useState('')
  const [error, setError] = useState('')
  const [validated, setValidated] = useState(false)
  const [focusId, setFocusId] = useState(() => (initialPrompt ? `${seeded.expandedId}:name` : ''))
  const fields = useRef(new Map<string, HTMLInputElement | HTMLTextAreaElement>())
  const filteredRows = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase()
    if (!needle) return rows
    return rows.filter(
      (row) => row.name.toLowerCase().includes(needle) || row.text.toLowerCase().includes(needle),
    )
  }, [rows, searchQuery])
  const copyPromptToProject = (row: SavedPrompt, targetRepoId: string) => {
    const targetRepo = workspace.repositories.find((item) => item.id === targetRepoId)
    if (!targetRepo) return
    const cleanName = row.name.trim().replace(/\s+/g, '-') || 'saved-prompt'
    const cleanText = row.text.trim()
    if (!cleanText) return
    setWorkspace((current) => ({
      ...current,
      repositories: current.repositories.map((item) => {
        if (item.id !== targetRepoId) return item
        const existing = item.prompts ?? []
        const used = new Set(existing.map((p) => p.name.trim().toLowerCase()))
        let nextName = cleanName
        if (used.has(nextName.toLowerCase())) {
          let suffix = 2
          while (used.has(`${cleanName}-${suffix}`.toLowerCase())) suffix++
          nextName = `${cleanName}-${suffix}`.slice(0, 60)
        }
        return {
          ...item,
          prompts: [...existing, { id: randomUUID(), name: nextName, text: cleanText }].slice(
            0,
            40,
          ),
        }
      }),
    }))
    setCopyNotice(`Copied #${cleanName} to ${targetRepo.name}.`)
  }
  const confirmDiscardChanges = useConfirmDiscardChanges(
    repositoryId,
    'saved prompt',
    JSON.stringify(rows),
  )
  const close = async () => {
    if (await confirmDiscardChanges(JSON.stringify(rows) !== JSON.stringify(initialRows))) onClose()
  }
  const normalizedName = (name: string) => name.trim().replace(/\s+/g, '-')
  const issues = new Map<string, string>()
  for (const row of rows) {
    const name = normalizedName(row.name)
    if (
      name &&
      rows.filter((item) => normalizedName(item.name).toLowerCase() === name.toLowerCase()).length >
        1
    )
      issues.set(`${row.id}:name`, 'This name is already used.')
    if (validated && (row.name || row.text) && !name) issues.set(`${row.id}:name`, 'Enter a name.')
    if (validated && name && !/^[\w.-]+$/.test(name))
      issues.set(`${row.id}:name`, 'Use letters, numbers, dots, dashes or underscores.')
    if (validated && (row.name || row.text) && !row.text.trim())
      issues.set(`${row.id}:text`, 'Enter prompt text.')
  }
  useEffect(() => {
    if (!focusId) return
    const field = fields.current.get(focusId)
    if (!field) return
    field.focus()
    field.scrollIntoView({ block: 'nearest' })
    setFocusId('')
  }, [focusId, rows, expandedId])
  const change = (id: string, changes: Partial<SavedPrompt>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...changes } : row)))
  const save = () => {
    setValidated(true)
    const cleaned = rows
      .map((row) => ({ ...row, name: row.name.trim().replace(/\s+/g, '-'), text: row.text.trim() }))
      .filter((row) => row.name || row.text)
    if (cleaned.some((row) => !row.name || !row.text)) {
      const invalid = cleaned.find((row) => !row.name || !row.text)
      if (invalid) {
        setExpandedId(invalid.id)
        setFocusId(`${invalid.id}:${!invalid.name ? 'name' : 'text'}`)
      }
      setError('Give every prompt a name and text, or remove it.')
      return
    }
    if (cleaned.some((row) => !/^[\w.-]+$/.test(row.name))) {
      const invalid = cleaned.find((row) => !/^[\w.-]+$/.test(row.name))
      if (invalid) {
        setExpandedId(invalid.id)
        setFocusId(`${invalid.id}:name`)
      }
      setError('Names may use letters, numbers, dots, dashes and underscores, so #name finds them.')
      return
    }
    if (new Set(cleaned.map((row) => row.name.toLowerCase())).size !== cleaned.length) {
      const invalid = cleaned.find(
        (row) =>
          cleaned.filter((item) => item.name.toLowerCase() === row.name.toLowerCase()).length > 1,
      )
      if (invalid) {
        setExpandedId(invalid.id)
        setFocusId(`${invalid.id}:name`)
      }
      setError('Each prompt needs a different name.')
      return
    }
    try {
      setWorkspace((current) => ({
        ...current,
        repositories: current.repositories.map((item) =>
          item.id === repositoryId
            ? { ...item, prompts: cleaned.length ? cleaned : undefined }
            : item,
        ),
      }))
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex max-w-2xl flex-col overflow-hidden">
        <DialogTitle>Saved prompts</DialogTitle>
        <DialogDescription>
          Reusable prompts for {repository?.name ?? 'this project'}. Type # and the name in the
          composer to insert one. Placeholders like {'{{branch}}'}, {'{{file}}'}, {'{{project}}'},
          and {'{{date}}'} expand automatically.
        </DialogDescription>
        {rows.length > 1 && (
          <SearchField
            aria-label="Filter saved prompts"
            placeholder="Filter saved prompts by name or text…"
            value={searchQuery}
            onValueChange={setSearchQuery}
            clearLabel="Clear saved prompt filter"
            className="text-xs"
          />
        )}
        {copyNotice && (
          <p role="status" className="text-xs text-status-success">
            {copyNotice}
          </p>
        )}
        {rows.length > 0 && (
          <div className="min-h-0 flex-1 divide-y divide-border-hairline overflow-y-auto rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2">
            {filteredRows.length === 0 ? (
              <p className="p-3 text-xs text-muted-foreground">
                No saved prompts match “{searchQuery.trim()}”.
              </p>
            ) : (
              filteredRows.map((row, index) => {
                const expanded = expandedId === row.id
                const rowIssue = issues.get(`${row.id}:name`) ?? issues.get(`${row.id}:text`)
                return (
                  <div key={row.id} className="text-xs">
                    <div className="flex items-center gap-1.5 px-3 py-2">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setExpandedId(expanded ? null : row.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <ChevronRight
                          aria-hidden="true"
                          className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${expanded ? 'rotate-90' : ''}`}
                        />
                        <span className="shrink-0 font-mono font-medium text-foreground">
                          #{row.name.trim() || 'untitled'}
                        </span>
                        {!expanded && row.text.trim() && (
                          <span className="min-w-0 flex-1 truncate text-muted-foreground">
                            {row.text.trim()}
                          </span>
                        )}
                        {!expanded && rowIssue && (
                          <span className="shrink-0 text-micro text-destructive">{rowIssue}</span>
                        )}
                      </button>
                      <IconButton
                        label={`Remove prompt ${index + 1}: ${row.name || 'Untitled'}`}
                        className="size-7 text-muted-foreground hover:text-destructive"
                        onClick={() => {
                          setRows((current) => current.filter((item) => item.id !== row.id))
                          if (expandedId === row.id) setExpandedId(null)
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </IconButton>
                    </div>
                    {expanded && (
                      <div className="space-y-2 border-t border-border-hairline bg-surface-l3/40 px-3.5 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-muted-foreground">#</span>
                          <Input
                            aria-label={`Prompt ${index + 1} name`}
                            ref={(node) => {
                              if (node) fields.current.set(`${row.id}:name`, node)
                              else fields.current.delete(`${row.id}:name`)
                            }}
                            aria-invalid={issues.has(`${row.id}:name`)}
                            aria-describedby={`${row.id}-name-help`}
                            placeholder="name"
                            value={row.name}
                            maxLength={60}
                            onChange={(event) => change(row.id, { name: event.target.value })}
                            className="h-8 flex-1 font-mono text-xs"
                          />
                        </div>
                        <p
                          id={`${row.id}-name-help`}
                          className={
                            issues.has(`${row.id}:name`)
                              ? 'text-micro text-destructive'
                              : 'text-micro text-muted-foreground'
                          }
                        >
                          {issues.get(`${row.id}:name`) ?? `${row.name.length}/60 characters`}
                        </p>
                        <Textarea
                          aria-label={`Prompt ${index + 1} text`}
                          ref={(node) => {
                            if (node) fields.current.set(`${row.id}:text`, node)
                            else fields.current.delete(`${row.id}:text`)
                          }}
                          aria-invalid={issues.has(`${row.id}:text`)}
                          aria-describedby={`${row.id}-text-help`}
                          placeholder="Write the instructions this saved prompt should insert…"
                          value={row.text}
                          maxLength={20000}
                          onChange={(event) => change(row.id, { text: event.target.value })}
                          className="min-h-20 text-xs"
                        />
                        <p
                          id={`${row.id}-text-help`}
                          className={
                            issues.has(`${row.id}:text`)
                              ? 'text-micro text-destructive'
                              : 'text-micro text-muted-foreground'
                          }
                        >
                          {issues.get(`${row.id}:text`) ??
                            `${row.text.length.toLocaleString()}/20,000 characters`}
                        </p>
                        {otherRepositories.length > 0 && row.text.trim() && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <Copy className="size-3 text-muted-foreground" aria-hidden="true" />
                            <span className="text-micro text-muted-foreground">
                              Copy to project:
                            </span>
                            <Select
                              value=""
                              onValueChange={(targetId) => copyPromptToProject(row, targetId)}
                            >
                              <SelectTrigger
                                aria-label={`Copy prompt ${row.name || index + 1} to another project`}
                                className="h-7 w-48 text-micro"
                              >
                                <SelectValue placeholder="Choose project…" />
                              </SelectTrigger>
                              <SelectContent className="z-[80]">
                                {otherRepositories.map((repo) => (
                                  <SelectItem key={repo.id} value={repo.id}>
                                    {repo.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="w-fit gap-1"
          disabled={rows.length >= 40}
          onClick={() => {
            const id = randomUUID()
            setRows((current) => [...current, { id, name: '', text: '' }])
            setExpandedId(id)
            setFocusId(`${id}:name`)
          }}
        >
          <Plus className="size-3.5" /> Add prompt
        </Button>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={close}>
            {uiText('Cancel')}
          </Button>
          <Button onClick={save}>{uiText('Save')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
