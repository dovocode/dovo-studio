import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useMemo, useState } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
} from '@dovo/studio-ui'

export interface LinkParentCandidate {
  taskId: string
  runtimeId?: string
  title: string
  status: string
  project?: string
}

/** Dialog to link 1 or more normal threads as subthreads under a chosen parent thread. */
export function LinkSubthreadsDialog({
  open,
  onOpenChange,
  childTitles,
  candidates,
  busy = false,
  error = '',
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  childTitles: readonly string[]
  candidates: readonly LinkParentCandidate[]
  busy?: boolean
  error?: string
  onConfirm: (input: { parentTaskId: string; parentRuntimeId?: string; label?: string }) => void
}) {
  const uiText = useInterfaceText()

  const [search, setSearch] = useState('')
  const [selectedParentId, setSelectedParentId] = useState('')
  const [label, setLabel] = useState('')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return candidates
    return candidates.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.project ?? '').toLowerCase().includes(q) ||
        c.status.toLowerCase().includes(q),
    )
  }, [candidates, search])

  const selected = candidates.find((c) => c.taskId === selectedParentId)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-w-md flex-col gap-3 overflow-hidden">
        <DialogTitle>
          Group {childTitles.length === 1 ? 'thread' : `${childTitles.length} threads`} under a
          parent thread
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">
          Nested threads stay full independent threads with their own worktrees and history. You can
          unlink them back to top-level anytime.
        </DialogDescription>

        <Input
          aria-label="Search parent thread"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search parent thread…"
          className="h-8 text-xs"
        />

        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-lg border border-border p-1.5">
          {filtered.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              No eligible parent threads.
            </p>
          ) : (
            filtered.map((candidate) => {
              const active = candidate.taskId === selectedParentId
              return (
                <button
                  key={`${candidate.runtimeId ?? ''}:${candidate.taskId}`}
                  type="button"
                  onClick={() => setSelectedParentId(candidate.taskId)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs ${
                    active
                      ? 'bg-accent font-medium text-accent-foreground'
                      : 'text-foreground hover:bg-accent/50'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{candidate.title}</span>
                  <span className="shrink-0 text-micro text-muted-foreground">
                    {candidate.project ? `${candidate.project} · ` : ''}
                    {candidate.status}
                  </span>
                </button>
              )
            })
          )}
        </div>

        <Input
          aria-label="Optional subthread label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Optional role label (e.g. UI, API, Tests)…"
          className="h-8 text-xs"
          maxLength={80}
        />

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}

        <DialogFooter className="flex items-center justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {uiText('Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!selected || busy}
            onClick={() => {
              if (!selected) return
              onConfirm({
                parentTaskId: selected.taskId,
                ...(selected.runtimeId ? { parentRuntimeId: selected.runtimeId } : {}),
                ...(label.trim() ? { label: label.trim() } : {}),
              })
            }}
          >
            {busy ? 'Linking…' : 'Link under thread'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
