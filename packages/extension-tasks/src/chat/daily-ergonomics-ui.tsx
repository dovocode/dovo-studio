import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import {
  appendWaveformSample,
  formatRightPanelReference,
  parseMcpServerJson,
  stepMruIndex,
  type ReasoningBudgetWarning,
  type ThreadCompletionWatch,
  type ThreadMediaItem,
  type WorktreeCompareFile,
} from '@dovo/protocol'
import {
  Check,
  FolderTree,
  GitBranchPlus,
  GitCompareArrows,
  History,
  Images,
  LayoutGrid,
  Link2,
  MoreHorizontal,
  X,
} from 'lucide-react'
import { Button, IconButton, Input, Popover, cn } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import type { EvidenceAction } from './thread/task-evidence'
import type { CheckpointReviewAction } from '../detail/checkpoint-review'

/** Interactive Ctrl+Tab MRU Thread Switcher overlay (Zed #66951). */
export function MruThreadSwitcherOverlay({
  open,
  items,
  selectedId,
  selectedIndex,
  onSelect,
  onStep,
  onSelectId,
  onClose,
}: {
  open: boolean
  items: ReadonlyArray<{ id: string; title: string; status: string; project?: string }>
  selectedId?: string
  selectedIndex?: number
  onSelect: (id: string) => void
  onStep?: (nextIndex: number) => void
  onSelectId?: (nextId: string) => void
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const resolvedIndex = (() => {
    if (selectedId) {
      const found = items.findIndex((item) => item.id === selectedId)
      if (found >= 0) return found
    }
    if (typeof selectedIndex === 'number' && selectedIndex >= 0 && selectedIndex < items.length) {
      return selectedIndex
    }
    return 0
  })()

  useEffect(() => {
    if (!open) return
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.focus({ preventScroll: true })
    return () => {
      const prior = previousFocusRef.current
      previousFocusRef.current = null
      if (prior && prior.isConnected) prior.focus({ preventScroll: true })
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    dialogRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, resolvedIndex])

  useEffect(() => {
    if (!open) return
    const stepSelection = (delta: 1 | -1) => {
      const nextIdx = stepMruIndex(resolvedIndex, items.length, delta)
      const nextItem = items[nextIdx]
      if (nextItem && onSelectId) onSelectId(nextItem.id)
      onStep?.(nextIdx)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        onClose()
      } else if (
        event.key === 'ArrowDown' ||
        (event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          (event.key === 'n' || (event.key === 'Tab' && !event.shiftKey)))
      ) {
        event.preventDefault()
        event.stopImmediatePropagation()
        stepSelection(1)
      } else if (
        event.key === 'ArrowUp' ||
        (event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          (event.key === 'p' || (event.key === 'Tab' && event.shiftKey)))
      ) {
        event.preventDefault()
        event.stopImmediatePropagation()
        stepSelection(-1)
      } else if (event.key === 'Enter') {
        event.preventDefault()
        event.stopImmediatePropagation()
        const picked = items[resolvedIndex]
        if (picked) onSelect(picked.id)
      }
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Control') {
        const picked = items[resolvedIndex]
        if (picked) onSelect(picked.id)
        else onClose()
      }
    }
    const onBlur = () => onClose()
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [open, items, resolvedIndex, onSelect, onStep, onSelectId, onClose])

  if (!open || items.length === 0) return null
  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-label="Recent threads switcher"
      className="fixed left-1/2 top-20 z-50 w-[26rem] max-w-[92vw] -translate-x-1/2 rounded-[var(--radius-overlay)] border border-border-hairline bg-surface-l4 p-2 text-ink-primary shadow-[var(--skin-shadow-elevation-2)] outline-none"
    >
      <div className="mb-1.5 flex items-center justify-between px-2 text-micro text-muted-foreground">
        <span>Recent threads (MRU)</span>
        <span>Ctrl+Tab / ↑↓ · Release Ctrl to jump</span>
      </div>
      <ul
        role="listbox"
        aria-label="Recent threads"
        className="max-h-[min(18rem,60dvh)] space-y-0.5 overflow-y-auto overscroll-contain"
      >
        {items.map((item, idx) => {
          const selected = idx === resolvedIndex
          return (
            <li key={item.id} role="option" aria-selected={selected}>
              <button
                type="button"
                onClick={() => onSelect(item.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs ${
                  selected
                    ? 'bg-accent text-accent-foreground'
                    : 'text-foreground hover:bg-accent/50'
                }`}
              >
                <span className="truncate font-medium">{item.title}</span>
                <span className="shrink-0 text-micro text-muted-foreground">
                  {item.project ? `${item.project} · ` : ''}
                  {item.status}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** One-button inline-waveform voice composer with zero-friction first-use local setup (T3 Code #52979). */
export function InlineWaveformVoiceBar({
  phase,
  levels,
  elapsedMs,
  needsSetup,
  onStart,
  onStop,
  onEnableLocalSetup,
}: {
  phase: 'idle' | 'recording' | 'transcribing'
  levels: readonly number[]
  elapsedMs: number
  needsSetup?: boolean
  onStart: () => void
  onStop: () => void
  onEnableLocalSetup?: () => void
}) {
  const uiText = useInterfaceText()

  const [showSetup, setShowSetup] = useState(false)
  const bars = levels.length > 0 ? levels : appendWaveformSample([], 0.15, 12)
  const mins = Math.floor(elapsedMs / 60_000)
  const secs = Math.floor((elapsedMs % 60_000) / 1000)
    .toString()
    .padStart(2, '0')

  if (showSetup && needsSetup) {
    return (
      <div
        role="region"
        aria-label="Local dictation setup"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 text-xs"
      >
        <span>Enable 100% local voice dictation (draft stays visible while speaking).</span>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            className="h-6 text-micro"
            onClick={() => {
              setShowSetup(false)
              onEnableLocalSetup?.()
              onStart()
            }}
          >
            Enable &amp; record
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 text-micro"
            onClick={() => setShowSetup(false)}
          >
            {uiText('Dismiss')}
          </Button>
        </div>
      </div>
    )
  }

  if (phase === 'idle') {
    return (
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-7 px-2 text-xs"
        aria-label="Start voice dictation"
        onClick={() => {
          if (needsSetup) setShowSetup(true)
          else onStart()
        }}
      >
        Mic
      </Button>
    )
  }

  return (
    <div
      role="status"
      aria-label="Voice recording waveform"
      className="flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-2.5 py-1 text-xs"
    >
      <div className="flex h-5 items-end gap-0.5" aria-hidden="true">
        {bars.slice(-24).map((lvl, idx) => (
          <span
            key={idx}
            className="h-full w-1 origin-bottom bg-primary transition-transform motion-reduce:transition-none"
            style={{ transform: `scaleY(${Math.max(0.2, lvl)})` }}
          />
        ))}
      </div>
      <span className="font-mono text-micro text-muted-foreground">
        {phase === 'transcribing' ? 'Transcribing…' : `${mins}:${secs}`}
      </span>
      {phase === 'recording' && (
        <Button
          type="button"
          size="sm"
          variant="destructive"
          className="h-6 text-micro"
          onClick={onStop}
        >
          {uiText('Stop')}
        </Button>
      )}
    </div>
  )
}

/** Non-blocking reasoning-budget exhaustion banner with 1-click lower-effort retry (Goose #11551). */
export function ReasoningBudgetWarningBanner({
  warning,
  onRetryLowerEffort,
  onDismiss,
}: {
  warning: ReasoningBudgetWarning | null
  onRetryLowerEffort?: (effort: 'medium' | 'low') => void
  onDismiss?: () => void
}) {
  const uiText = useInterfaceText()

  if (!warning) return null
  return (
    <div
      role="status"
      aria-label="Reasoning budget warning"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warning/40 bg-status-warning/10 px-3 py-2 text-xs"
    >
      <span className="text-foreground">{warning.message}</span>
      <div className="flex items-center gap-1.5">
        {onRetryLowerEffort && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 text-micro"
            onClick={() => onRetryLowerEffort(warning.suggestedEffort)}
          >
            Retry at {warning.suggestedEffort} effort
          </Button>
        )}
        {onDismiss && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 text-micro"
            onClick={onDismiss}
          >
            {uiText('Dismiss')}
          </Button>
        )}
      </div>
    </div>
  )
}

/** Full-session paginated media filmstrip drawer with side-by-side frame compare (OpenCode native preview.4). */
export function ThreadMediaFilmstripDrawer({
  open,
  items,
  total,
  hasMore,
  onLoadMore,
  onAttachToReply,
  onClose,
}: {
  open: boolean
  items: readonly ThreadMediaItem[]
  total: number
  hasMore?: boolean
  onLoadMore?: () => void
  onAttachToReply?: (item: ThreadMediaItem) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const [selectedIds, setSelectedIds] = useState<string[]>([])
  if (!open) return null
  const compared = items.filter((item) => selectedIds.includes(item.id)).slice(0, 2)

  return (
    <section
      aria-label="Thread media filmstrip"
      className="space-y-2 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">
          Session media ({items.length} / {total})
        </span>
        <div className="flex items-center gap-1.5">
          {selectedIds.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 text-micro"
              onClick={() => setSelectedIds([])}
            >
              Clear compare
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 text-micro"
            onClick={onClose}
          >
            {uiText('Close')}
          </Button>
        </div>
      </div>
      {compared.length === 2 && (
        <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/20 p-2">
          {compared.map((item) => (
            <div key={item.id} className="space-y-1">
              <div className="truncate font-mono text-micro">{item.name}</div>
              <div className="text-micro text-muted-foreground">
                {item.kind} · {item.mimeType}
              </div>
            </div>
          ))}
        </div>
      )}
      {items.length === 0 ? (
        <p className="text-muted-foreground">No images or browser clips in this thread yet.</p>
      ) : (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {items.map((item) => {
            const picked = selectedIds.includes(item.id)
            return (
              <div
                key={item.id}
                className={`flex w-44 shrink-0 flex-col justify-between gap-1.5 rounded-lg border p-2 ${
                  picked ? 'border-primary bg-primary/5' : 'border-border bg-muted/15'
                }`}
              >
                <div>
                  <div className="truncate font-medium text-foreground" title={item.name}>
                    {item.name}
                  </div>
                  <div className="text-micro text-muted-foreground">{item.kind}</div>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-5 px-1.5 text-micro"
                    onClick={() =>
                      setSelectedIds((prev) =>
                        prev.includes(item.id)
                          ? prev.filter((id) => id !== item.id)
                          : [...prev.slice(-1), item.id],
                      )
                    }
                  >
                    {picked ? 'Comparing' : 'Compare'}
                  </Button>
                  {onAttachToReply && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-5 px-1.5 text-micro"
                      onClick={() => onAttachToReply(item)}
                    >
                      Attach
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {hasMore && onLoadMore && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6 text-micro"
          onClick={onLoadMore}
        >
          Load older media
        </Button>
      )}
    </section>
  )
}

/** Side-by-side Race/Fork worktree comparison + per-file checkpoint-guarded cherry-pick (Antigravity v2.39.0). */
export function WorktreeCompareAndCherryPickPanel({
  leftLabel,
  rightLabel,
  files,
  busy,
  error,
  onTakeFile,
  onClose,
}: {
  leftLabel: string
  rightLabel: string
  files: readonly WorktreeCompareFile[]
  busy?: boolean
  error?: string
  onTakeFile: (side: 'right', path: string) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  return (
    <section
      aria-label="Worktree comparison and cherry-pick"
      className="space-y-2 rounded-xl border border-border bg-card p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">
          Compare {leftLabel} vs {rightLabel}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 text-micro"
          onClick={onClose}
        >
          {uiText('Close')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-micro text-destructive">
          {error}
        </p>
      )}
      {files.length === 0 ? (
        <p className="text-muted-foreground">No differing files between these worktrees.</p>
      ) : (
        <div className="space-y-1.5">
          {files.map((file) => (
            <div
              key={file.path}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-2.5 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-micro text-foreground">{file.path}</div>
                <div className="text-micro text-muted-foreground">
                  {file.status}
                  {file.overlapLines > 0 ? ` · ${file.overlapLines} overlapping lines` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1">
                {file.status !== 'only-left' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-micro"
                    disabled={busy}
                    onClick={() => onTakeFile('right', file.path)}
                  >
                    Take into this thread
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

/** @deprecated Unused. The title menu, Thread tools and Thread info show these actions. */
export function ThreadErgonomicsToolbar({
  taskId,
  runtimeId,
  activeWatches,
  splitGridMode,
  canSpawnSharedWorktree,
  onToggleSplitGrid,
  onOpenMediaFilmstrip,
  checkpointReview,
  evidenceAction,
  onOpenWorktreeCompare,
  onSpawnSharedWorktree,
  onGroupUnderThread,
  onCancelWatch,
}: {
  taskId: string
  runtimeId?: string
  activeWatches: readonly ThreadCompletionWatch[]
  splitGridMode: boolean
  canSpawnSharedWorktree?: boolean
  onToggleSplitGrid: () => void
  onOpenMediaFilmstrip: () => void
  checkpointReview?: CheckpointReviewAction | null
  evidenceAction?: EvidenceAction | null
  onOpenWorktreeCompare?: () => void
  onSpawnSharedWorktree?: () => void
  onGroupUnderThread?: () => void
  onCancelWatch?: (watchId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [copiedRef, setCopiedRef] = useState(false)
  const hasActiveState = splitGridMode || activeWatches.length > 0

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <IconButton
          label="More thread actions"
          title="Command Center, Media, Copy panel link"
          className={cn(
            'relative size-7 shrink-0',
            splitGridMode && 'bg-accent text-accent-foreground',
          )}
        >
          <MoreHorizontal size={15} aria-hidden="true" />
          {hasActiveState && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-1 top-1 size-1.5 rounded-full bg-primary"
            />
          )}
        </IconButton>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={6}
        className="studio-menu-surface z-50 max-h-[var(--available-height)] w-56 overflow-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
      >
        <div className="flex flex-col gap-0.5" role="group" aria-label="Thread workspace actions">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={splitGridMode}
            className={cn(
              'h-8 w-full justify-start gap-2 px-2 text-xs font-normal',
              splitGridMode && 'bg-accent text-accent-foreground',
            )}
            onClick={() => {
              onToggleSplitGrid()
              setOpen(false)
            }}
          >
            <LayoutGrid className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            {splitGridMode ? 'Exit Command Center' : 'Command Center'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal"
            onClick={() => {
              onOpenMediaFilmstrip()
              setOpen(false)
            }}
          >
            <Images className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            Media
          </Button>
          {[
            { action: checkpointReview, Icon: History },
            { action: evidenceAction, Icon: Check },
          ].map(
            ({ action, Icon }) =>
              action && (
                <Button
                  key={action.label}
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal"
                  onClick={() => {
                    setOpen(false)
                    action.open()
                  }}
                >
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  {action.label}
                </Button>
              ),
          )}
          {onOpenWorktreeCompare && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal"
              onClick={() => {
                onOpenWorktreeCompare()
                setOpen(false)
              }}
            >
              <GitCompareArrows
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              Compare worktrees
            </Button>
          )}
          {canSpawnSharedWorktree && onSpawnSharedWorktree && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal"
              onClick={() => {
                onSpawnSharedWorktree()
                setOpen(false)
              }}
            >
              <GitBranchPlus
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              New thread in worktree
            </Button>
          )}
          {onGroupUnderThread && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal"
              onClick={() => {
                onGroupUnderThread()
                setOpen(false)
              }}
            >
              <FolderTree className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              Group under another thread…
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal"
            onClick={() => {
              const ref = formatRightPanelReference({ kind: 'diff', taskId, runtimeId })
              void copyTextToClipboard(ref).then(() => {
                setCopiedRef(true)
                setTimeout(() => setCopiedRef(false), 1500)
              })
            }}
          >
            {copiedRef ? (
              <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            ) : (
              <Link2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            {copiedRef ? 'Link copied' : 'Copy panel link'}
          </Button>
        </div>
        {activeWatches.length > 0 && (
          <div className="mt-1 space-y-1 border-t border-border/70 pt-1.5">
            <div className="px-2 text-micro font-medium text-muted-foreground">
              Completion watches
            </div>
            {activeWatches.map((watch) => (
              <div
                key={watch.id}
                className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-micro"
              >
                <span className="truncate">Will notify {watch.callerTaskId.slice(0, 8)}</span>
                {onCancelWatch && (
                  <button
                    type="button"
                    aria-label={`Cancel notification for ${watch.callerTaskId.slice(0, 8)}`}
                    className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    onClick={() => onCancelWatch(watch.id)}
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Popover.Content>
    </Popover.Root>
  )
}

/** One-click MCP disable & standard MCP `server.json` paste importer (T3 Code #52997 + Goose #11934). */
export function McpServerJsonImportAndDisableBar({
  failingServerName,
  onDisableServer,
  onImportServers,
}: {
  failingServerName?: string
  onDisableServer?: (serverName: string) => void
  onImportServers?: (servers: ReturnType<typeof parseMcpServerJson>) => void
}) {
  const [rawJson, setRawJson] = useState('')
  const [status, setStatus] = useState('')

  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-2.5 text-xs">
      {failingServerName && onDisableServer && (
        <div className="flex items-center justify-between gap-2">
          <span>MCP server "{failingServerName}" needs sign-in or failed.</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 text-micro"
            onClick={() => onDisableServer(failingServerName)}
          >
            Turn off {failingServerName}
          </Button>
        </div>
      )}
      {onImportServers && (
        <div className="flex items-center gap-1.5">
          <Input
            aria-label="Paste MCP server.json"
            value={rawJson}
            onChange={(e) => setRawJson(e.target.value)}
            placeholder="Paste MCP registry server.json…"
            className="h-7 flex-1 font-mono text-micro"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-micro"
            disabled={!rawJson.trim()}
            onClick={() => {
              try {
                const parsed = parseMcpServerJson(JSON.parse(rawJson))
                if (parsed.length === 0) {
                  setStatus('No valid MCP servers found in JSON.')
                  return
                }
                onImportServers(parsed)
                setStatus(`Imported ${parsed.length} MCP server${parsed.length === 1 ? '' : 's'}.`)
                setRawJson('')
              } catch {
                setStatus('Invalid JSON syntax.')
              }
            }}
          >
            Import server.json
          </Button>
        </div>
      )}
      {status && <p className="text-micro text-muted-foreground">{status}</p>}
    </div>
  )
}
