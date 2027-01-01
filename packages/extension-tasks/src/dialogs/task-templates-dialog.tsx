import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { useConfirmDiscardChanges } from './unsaved-changes'
import { ChevronRight, Trash2 } from 'lucide-react'
import type { TaskTemplate } from '@dovo/protocol'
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
  Textarea,
} from '@dovo/studio-ui'

/** Renames, edits or removes a project's task templates. Create them with "Save as template…"
 * on a task. */
export function TaskTemplatesDialog({
  repositoryId,
  onClose,
}: {
  repositoryId: string
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const { workspace, setWorkspace } = useSelectedWorkspace((store: WorkspaceContextValue) => ({
    workspace: store.workspace,
    setWorkspace: store.setWorkspace,
  }))
  const repository = workspace.repositories.find((item) => item.id === repositoryId)
  const [rows, setRows] = useState<TaskTemplate[]>(() => repository?.templates ?? [])
  const [initialRows] = useState(rows)
  const [expandedId, setExpandedId] = useState<string | null>(() => rows[0]?.id ?? null)
  const [error, setError] = useState('')
  const [validated, setValidated] = useState(false)
  const [focusId, setFocusId] = useState('')
  const fields = useRef(new Map<string, HTMLInputElement | HTMLTextAreaElement>())
  const confirmDiscardChanges = useConfirmDiscardChanges(
    repositoryId,
    'thread template',
    JSON.stringify(rows),
  )
  const close = async () => {
    if (await confirmDiscardChanges(JSON.stringify(rows) !== JSON.stringify(initialRows))) onClose()
  }
  const normalizedName = (name: string) => name.trim()
  const issues = new Map<string, string>()
  for (const row of rows) {
    const name = normalizedName(row.name)
    if (
      name &&
      rows.filter((item) => normalizedName(item.name).toLowerCase() === name.toLowerCase()).length >
        1
    )
      issues.set(`${row.id}:name`, 'This name is already used.')
    if (validated && !name) issues.set(`${row.id}:name`, 'Enter a name.')
  }
  useEffect(() => {
    if (!focusId) return
    const field = fields.current.get(focusId)
    if (!field) return
    field.focus()
    field.scrollIntoView({ block: 'nearest' })
    setFocusId('')
  }, [focusId, rows, expandedId])
  const change = (id: string, changes: Partial<TaskTemplate>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...changes } : row)))
  const save = () => {
    setValidated(true)
    const cleaned = rows.map((row) => ({ ...row, name: row.name.trim() }))
    const unnamed = cleaned.find((row) => !row.name)
    if (unnamed) {
      setExpandedId(unnamed.id)
      setFocusId(`${unnamed.id}:name`)
      setError('Give every template a name.')
      return
    }
    const duplicate = cleaned.find(
      (row) =>
        cleaned.filter((item) => item.name.toLowerCase() === row.name.toLowerCase()).length > 1,
    )
    if (duplicate) {
      setExpandedId(duplicate.id)
      setFocusId(`${duplicate.id}:name`)
      setError('Each template needs a different name.')
      return
    }
    try {
      setWorkspace((current) => ({
        ...current,
        repositories: current.repositories.map((item) =>
          item.id === repositoryId
            ? { ...item, templates: cleaned.length ? cleaned : undefined }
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
        <DialogTitle>Thread templates</DialogTitle>
        <DialogDescription>
          Starting points for new threads in {repository?.name ?? 'this project'}. Right-click a
          thread and choose Save as template to add one.
        </DialogDescription>
        {rows.length > 0 ? (
          <div className="min-h-0 flex-1 divide-y divide-border-hairline overflow-y-auto rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2">
            {rows.map((row, index) => {
              const expanded = expandedId === row.id
              const rowIssue = issues.get(`${row.id}:name`) ?? issues.get(`${row.id}:objective`)
              const meta = `${row.execution === 'worktree' ? 'Worktree' : 'Project folder'}${row.harness ? ` · ${row.harness.provider}` : ''}`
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
                      <span className="truncate font-medium text-foreground">
                        {row.name.trim() || 'Untitled'}
                      </span>
                      <span className="ml-auto shrink-0 text-micro text-muted-foreground">
                        {meta}
                      </span>
                      {!expanded && rowIssue && (
                        <span className="shrink-0 text-micro text-destructive">{rowIssue}</span>
                      )}
                    </button>
                    <IconButton
                      label={`Remove template ${index + 1}: ${row.name || 'Untitled'}`}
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
                      <Input
                        aria-label={`Template ${index + 1} name`}
                        ref={(node) => {
                          if (node) fields.current.set(`${row.id}:name`, node)
                          else fields.current.delete(`${row.id}:name`)
                        }}
                        aria-invalid={issues.has(`${row.id}:name`)}
                        aria-describedby={`${row.id}-name-help`}
                        value={row.name}
                        maxLength={80}
                        onChange={(event) => change(row.id, { name: event.target.value })}
                        className="h-8 text-xs"
                      />
                      <p
                        id={`${row.id}-name-help`}
                        className={
                          issues.has(`${row.id}:name`)
                            ? 'text-micro text-destructive'
                            : 'text-micro text-muted-foreground'
                        }
                      >
                        {issues.get(`${row.id}:name`) ?? `${row.name.length}/80 characters`}
                      </p>
                      <Textarea
                        aria-label={`Template ${index + 1} goal`}
                        ref={(node) => {
                          if (node) fields.current.set(`${row.id}:objective`, node)
                          else fields.current.delete(`${row.id}:objective`)
                        }}
                        aria-invalid={issues.has(`${row.id}:objective`)}
                        aria-describedby={`${row.id}-text-help`}
                        value={row.objective}
                        maxLength={20000}
                        onChange={(event) => change(row.id, { objective: event.target.value })}
                        className="min-h-16 text-xs"
                      />
                      <p
                        id={`${row.id}-text-help`}
                        className={
                          issues.has(`${row.id}:objective`)
                            ? 'text-micro text-destructive'
                            : 'text-micro text-muted-foreground'
                        }
                      >
                        {issues.get(`${row.id}:objective`) ??
                          `${row.objective.length.toLocaleString()}/20,000 characters`}
                      </p>
                      {!!row.linkedCheckouts?.length && (
                        <div className="grid gap-1 pt-1 text-xs text-muted-foreground">
                          {row.linkedCheckouts.map((link) => (
                            <span key={link.id}>
                              {workspace.repositories.find(({ id }) => id === link.repositoryId)
                                ?.name ?? link.repositoryId}
                              {' · '}
                              {link.access === 'edit' ? uiText('Edit') : 'Read-only'}
                            </span>
                          ))}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="justify-self-start"
                            onClick={() => change(row.id, { linkedCheckouts: undefined })}
                          >
                            Remove linked checkouts
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <p className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 py-6 text-center text-xs text-muted-foreground">
            No templates yet. Open a thread’s menu and choose “Save as template…” to create your
            first starting point.
          </p>
        )}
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
