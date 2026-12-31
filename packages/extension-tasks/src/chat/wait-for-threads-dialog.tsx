import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useMemo, useState } from 'react'
import { Clock } from 'lucide-react'
import {
  THREAD_DESIRED_STATE_LABELS,
  formatThreadBarrierSummary,
  type ThreadBarrierMode,
  type ThreadBarrierTargetInput,
  type ThreadDesiredState,
  type ThreadWaitBarrier,
} from '@dovo/protocol'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@dovo/studio-ui'

const DESIRED_STATE_OPTIONS: readonly ThreadDesiredState[] = [
  'done',
  'review',
  'settled',
  'waiting',
  'failed',
  'pr-merged',
  'checks-passed',
]

export interface WaitForCandidateThread {
  taskId: string
  runtimeId?: string
  title: string
  status: string
  project?: string
}

export interface AttachedWaitCondition {
  mode: ThreadBarrierMode
  targets: ThreadBarrierTargetInput[]
}

/**
 * Filters initial wait targets down to threads present in the dialog's visible candidate list
 * so excluded archived or replica threads cannot remain hidden, unremovable wait targets.
 */
export function initialWaitSelection(
  initialTargets: readonly ThreadBarrierTargetInput[] | undefined,
  candidates: readonly WaitForCandidateThread[],
): Record<string, ThreadDesiredState> {
  const candidateIds = new Set(candidates.map((c) => c.taskId))
  const map: Record<string, ThreadDesiredState> = {}
  for (const t of initialTargets ?? []) {
    if (!candidateIds.has(t.taskId)) continue
    map[t.taskId] = t.desiredStates[0] ?? 'done'
  }
  return map
}

export function resolveSelectedWaitTargets(
  selectedMap: Readonly<Record<string, ThreadDesiredState>>,
  candidates: readonly WaitForCandidateThread[],
): ThreadBarrierTargetInput[] {
  const byId = new Map(candidates.map((c) => [c.taskId, c]))
  const targets: ThreadBarrierTargetInput[] = []
  for (const [taskId, state] of Object.entries(selectedMap)) {
    const candidate = byId.get(taskId)
    if (!candidate) continue
    targets.push({
      taskId,
      ...(candidate.runtimeId ? { runtimeId: candidate.runtimeId } : {}),
      ...(candidate.title ? { title: candidate.title } : {}),
      desiredStates: [state],
    })
  }
  return targets
}

/**
 * Unified dialog used from both:
 * 1. Sidebar multi-select ("When all done, start prompt…") with `showPromptInput = true`
 * 2. Composer `+` menu ("Wait for threads…") with `showPromptInput = false`
 */
export function WaitForThreadsDialog({
  open,
  onOpenChange,
  candidates,
  initialTargets,
  initialMode = 'all',
  showPromptInput = false,
  defaultDestination = 'new-thread',
  defaultDestinationTaskId,
  busy = false,
  error = '',
  onConfirmCondition,
  onSchedulePrompt,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  candidates: readonly WaitForCandidateThread[]
  initialTargets?: readonly ThreadBarrierTargetInput[]
  initialMode?: ThreadBarrierMode
  showPromptInput?: boolean
  defaultDestination?: 'new-thread' | 'send'
  defaultDestinationTaskId?: string
  busy?: boolean
  error?: string
  onConfirmCondition?: (condition: AttachedWaitCondition) => void
  onSchedulePrompt?: (input: {
    mode: ThreadBarrierMode
    targets: ThreadBarrierTargetInput[]
    destination: 'new-thread' | 'send'
    destinationTaskId?: string
    title?: string
    prompt: string
  }) => void
}) {
  const uiText = useInterfaceText()

  const [search, setSearch] = useState('')
  const [mode, setMode] = useState<ThreadBarrierMode>(initialMode)
  const [selectedMap, setSelectedMap] = useState<Record<string, ThreadDesiredState>>(() =>
    initialWaitSelection(initialTargets, candidates),
  )
  const [destination, setDestination] = useState<'new-thread' | 'send'>(defaultDestination)
  const [destinationTaskId, setDestinationTaskId] = useState(defaultDestinationTaskId ?? '')
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')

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

  const selectedTargets = useMemo<ThreadBarrierTargetInput[]>(
    () => resolveSelectedWaitTargets(selectedMap, candidates),
    [selectedMap, candidates],
  )

  const toggleCandidate = (taskId: string, checked: boolean) => {
    setSelectedMap((prev) => {
      if (!checked) {
        const next = { ...prev }
        delete next[taskId]
        return next
      }
      return { ...prev, [taskId]: prev[taskId] ?? 'done' }
    })
  }

  const canSubmit =
    selectedTargets.length > 0 &&
    !busy &&
    (!showPromptInput ||
      (prompt.trim().length > 0 && (destination === 'new-thread' || !!destinationTaskId)))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-w-lg flex-col gap-3 overflow-hidden">
        <DialogTitle>
          {showPromptInput ? 'When selected threads finish, start prompt' : 'Wait for threads'}
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">
          {showPromptInput
            ? 'Your follow-up prompt is stored durably on this runtime and fires automatically once the selected threads reach their target states.'
            : 'Hold your next composer message until these threads reach their chosen states.'}
        </DialogDescription>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Filter threads"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter threads…"
            className="h-8 flex-1 text-xs"
          />
          <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode('all')}
              className={`rounded-md px-2.5 py-1 ${
                mode === 'all'
                  ? 'bg-background font-medium text-foreground shadow-sm'
                  : 'text-muted-foreground'
              }`}
            >
              All ready
            </button>
            <button
              type="button"
              onClick={() => setMode('any')}
              className={`rounded-md px-2.5 py-1 ${
                mode === 'any'
                  ? 'bg-background font-medium text-foreground shadow-sm'
                  : 'text-muted-foreground'
              }`}
            >
              Any ready
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
          {filtered.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">No matching threads.</p>
          ) : (
            filtered.map((candidate) => {
              const checked = candidate.taskId in selectedMap
              const state = selectedMap[candidate.taskId] ?? 'done'
              return (
                <div
                  key={candidate.taskId}
                  className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-accent/40"
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(v) => toggleCandidate(candidate.taskId, Boolean(v))}
                    />
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                      {candidate.title}
                    </span>
                    <span className="shrink-0 text-micro text-muted-foreground">
                      {candidate.status}
                    </span>
                  </label>
                  {checked && (
                    <Select
                      value={state}
                      onValueChange={(value) =>
                        setSelectedMap((prev) => ({
                          ...prev,
                          [candidate.taskId]: value as ThreadDesiredState,
                        }))
                      }
                    >
                      <SelectTrigger
                        aria-label={`Desired state for ${candidate.title}`}
                        className="h-7 w-auto min-w-[110px] px-2 text-micro"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {DESIRED_STATE_OPTIONS.map((opt) => (
                          <SelectItem key={opt} value={opt}>
                            {THREAD_DESIRED_STATE_LABELS[opt]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              )
            })
          )}
        </div>

        {showPromptInput && (
          <div className="space-y-2 border-t border-border pt-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">Then:</span>
              <Button
                type="button"
                size="sm"
                variant={destination === 'new-thread' ? 'secondary' : 'ghost'}
                className="h-7 text-xs"
                onClick={() => setDestination('new-thread')}
              >
                Start new thread
              </Button>
              <Button
                type="button"
                size="sm"
                variant={destination === 'send' ? 'secondary' : 'ghost'}
                className="h-7 text-xs"
                onClick={() => setDestination('send')}
              >
                Send to existing thread
              </Button>
            </div>
            {destination === 'new-thread' ? (
              <Input
                aria-label="Follow-up thread title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Optional title for the new thread…"
                className="h-8 text-xs"
              />
            ) : (
              <Select
                value={destinationTaskId || '__none__'}
                onValueChange={(value) => setDestinationTaskId(value === '__none__' ? '' : value)}
              >
                <SelectTrigger aria-label="Destination thread" className="h-8 w-full text-xs">
                  <SelectValue placeholder="Choose destination thread…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Choose destination thread…</SelectItem>
                  {candidates.map((c) => (
                    <SelectItem key={c.taskId} value={c.taskId}>
                      {c.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Textarea
              aria-label="Follow-up prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Write the prompt to start once these threads reach their desired states…"
              className="min-h-20 text-xs"
            />
          </div>
        )}

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}

        <DialogFooter className="flex items-center justify-between gap-2">
          <span className="text-micro text-muted-foreground">
            {selectedTargets.length > 0
              ? formatThreadBarrierSummary(selectedTargets, mode)
              : 'Select 1 or more threads'}
          </span>
          <div className="flex items-center gap-2">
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
              disabled={!canSubmit}
              onClick={() => {
                if (showPromptInput && onSchedulePrompt) {
                  onSchedulePrompt({
                    mode,
                    targets: selectedTargets,
                    destination,
                    ...(destination === 'send' ? { destinationTaskId } : {}),
                    ...(title.trim() ? { title: title.trim() } : {}),
                    prompt: prompt.trim(),
                  })
                } else if (onConfirmCondition) {
                  onConfirmCondition({ mode, targets: selectedTargets })
                  onOpenChange(false)
                }
              }}
            >
              {busy ? 'Scheduling…' : showPromptInput ? 'Schedule prompt' : 'Attach wait condition'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Pill chip shown above the composer when a Wait For condition is attached to the next Send. */
export function ComposerWaitForChip({
  condition,
  onEdit,
  onClear,
}: {
  condition: AttachedWaitCondition | null
  onEdit: () => void
  onClear: () => void
}) {
  const uiText = useInterfaceText()

  if (!condition || condition.targets.length === 0) return null
  return (
    <div
      role="status"
      aria-label="Pending wait condition"
      className="flex items-center justify-between gap-2 rounded-lg border border-primary/35 bg-primary/5 px-2.5 py-1.5 text-xs"
    >
      <span className="flex min-w-0 items-center gap-1.5 truncate text-foreground">
        <Clock className="size-3.5 shrink-0 text-primary" />
        <span className="truncate">
          {formatThreadBarrierSummary(condition.targets, condition.mode)}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-1.5 text-micro"
          onClick={onEdit}
        >
          {uiText('Edit')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-1.5 text-micro"
          onClick={onClear}
        >
          {uiText('Clear')}
        </Button>
      </span>
    </div>
  )
}

/** Live waiting barriers banner showing target progress with reversible Run now / Cancel controls. */
export function ActiveThreadBarriersBanner({
  barriers,
  onTriggerNow,
  onCancel,
}: {
  barriers: readonly ThreadWaitBarrier[]
  onTriggerNow: (barrierId: string) => void
  onCancel: (barrierId: string) => void
}) {
  const uiText = useInterfaceText()

  const waiting = barriers.filter((b) => b.status === 'waiting')
  if (waiting.length === 0) return null
  return (
    <section
      aria-label="Waiting thread barriers"
      className="space-y-2 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/45 p-3 text-xs"
    >
      <div className="flex items-center gap-2 font-medium text-ink-primary">
        <span className="flex size-5 shrink-0 items-center justify-center rounded-md border border-border-hairline bg-surface-l3 text-ink-accent">
          <Clock className="size-3" aria-hidden="true" />
        </span>
        <span>Waiting to run</span>
        <span className="rounded-full border border-border-hairline bg-surface-l3 px-1.5 py-0.5 text-micro font-medium leading-none tabular-nums text-ink-secondary">
          {waiting.length}
        </span>
      </div>
      <div className="space-y-1.5">
        {waiting.map((barrier) => {
          const doneCount = barrier.targets.filter((t) => t.satisfied).length
          return (
            <div
              key={barrier.id}
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-border-hairline bg-surface-l1/90 px-3 py-2"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div
                  className="truncate text-xs font-medium text-ink-primary"
                  title={barrier.action.prompt}
                >
                  {barrier.action.prompt}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-micro text-ink-tertiary">
                  <span className="tabular-nums text-ink-secondary">
                    {doneCount}/{barrier.targets.length} ready ({barrier.mode})
                  </span>
                  {barrier.targets.map((t) => (
                    <span
                      key={t.taskId}
                      className={`max-w-full truncate rounded-full border px-2 py-0.5 text-micro leading-tight ${
                        t.satisfied
                          ? 'border-status-success-border bg-status-success-soft text-status-success'
                          : 'border-border-hairline bg-surface-l2/70 text-ink-secondary'
                      }`}
                    >
                      {t.title || t.taskId.slice(0, 8)} →{' '}
                      {t.desiredStates.map((s) => THREAD_DESIRED_STATE_LABELS[s]).join('/')}
                      {t.satisfied ? ' ✓' : t.observedState ? ` (${t.observedState})` : ''}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 rounded-[var(--radius-control)] px-2.5 text-micro"
                  onClick={() => onTriggerNow(barrier.id)}
                >
                  Run now
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 rounded-[var(--radius-control)] px-2 text-micro text-ink-secondary hover:text-ink-primary"
                  onClick={() => onCancel(barrier.id)}
                >
                  {uiText('Cancel')}
                </Button>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
