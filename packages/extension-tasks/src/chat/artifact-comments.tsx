import { useEffect, useState } from 'react'
import {
  artifactCommentDeleteResponseSchema,
  artifactCommentsListResponseSchema,
  artifactCommentThreadResponseSchema,
  type Artifact,
  type ArtifactCommentAnchor,
  type ArtifactCommentThread,
} from '@dovo/protocol'
import type { useWorkspace } from '@dovo/studio-core'
import { Button, IconButton, Textarea, cn } from '@dovo/studio-ui'
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  CornerDownRight,
  LoaderCircle,
  MessageSquare,
  RotateCcw,
  Trash2,
  User,
  X,
} from 'lucide-react'

type WorkspaceRequest = ReturnType<typeof useWorkspace>['request']

export interface ArtifactCommentsSummary {
  openCount: number
  resolvedCount: number
  orphanedCount: number
}

export function ArtifactCommentsPanel({
  artifact,
  request,
  connected,
  selectedAnchor,
  onClearSelectedAnchor,
  onLocateAnchor,
  onSummaryChange,
  onClose,
}: {
  artifact: Artifact
  request: WorkspaceRequest
  connected: boolean
  selectedAnchor?: ArtifactCommentAnchor
  onClearSelectedAnchor: () => void
  onLocateAnchor?: (thread: ArtifactCommentThread) => void
  onSummaryChange?: (summary: ArtifactCommentsSummary) => void
  onClose: () => void
}) {
  const [filter, setFilter] = useState<'open' | 'resolved' | 'all'>('open')
  const [threads, setThreads] = useState<ArtifactCommentThread[]>([])
  const [summary, setSummary] = useState<ArtifactCommentsSummary>({
    openCount: 0,
    resolvedCount: 0,
    orphanedCount: 0,
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const [manualQuote, setManualQuote] = useState('')
  const [draftBody, setDraftBody] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [replyOpenId, setReplyOpenId] = useState<string | null>(null)
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [busyThreadId, setBusyThreadId] = useState<string | null>(null)

  const refresh = async () => {
    if (!connected) return
    setLoading(true)
    setError('')
    try {
      const response = await request(
        '/api/artifacts/comments/list',
        {
          taskId: artifact.taskId,
          id: artifact.id,
          revision: artifact.revision,
          status: 'all',
        },
        artifactCommentsListResponseSchema,
      )
      setThreads(response.threads)
      const nextSummary = {
        openCount: response.openCount,
        resolvedCount: response.resolvedCount,
        orphanedCount: response.orphanedCount,
      }
      setSummary(nextSummary)
      onSummaryChange?.(nextSummary)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let disposed = false
    if (!connected) return
    setLoading(true)
    setError('')
    void request(
      '/api/artifacts/comments/list',
      {
        taskId: artifact.taskId,
        id: artifact.id,
        revision: artifact.revision,
        status: 'all',
      },
      artifactCommentsListResponseSchema,
    )
      .then((response) => {
        if (disposed) return
        setThreads(response.threads)
        const nextSummary = {
          openCount: response.openCount,
          resolvedCount: response.resolvedCount,
          orphanedCount: response.orphanedCount,
        }
        setSummary(nextSummary)
        onSummaryChange?.(nextSummary)
      })
      .catch((cause: unknown) => {
        if (!disposed) setError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (!disposed) setLoading(false)
      })
    return () => {
      disposed = true
    }
  }, [request, connected, artifact.taskId, artifact.id, artifact.revision, onSummaryChange])

  const activeAnchor: ArtifactCommentAnchor | undefined = selectedAnchor
    ? selectedAnchor
    : manualQuote.trim()
      ? { exact: manualQuote.trim() }
      : undefined

  const handleCreate = async () => {
    if (!connected || submitting || !activeAnchor || !draftBody.trim()) return
    setSubmitting(true)
    setError('')
    try {
      await request(
        '/api/artifacts/comments/create',
        {
          taskId: artifact.taskId,
          id: artifact.id,
          revision: artifact.revision,
          anchor: activeAnchor,
          body: draftBody.trim(),
        },
        artifactCommentThreadResponseSchema,
      )
      setDraftBody('')
      setManualQuote('')
      onClearSelectedAnchor()
      setFilter('open')
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSubmitting(false)
    }
  }

  const handleReply = async (threadId: string) => {
    const body = (replyDrafts[threadId] ?? '').trim()
    if (!connected || !body || busyThreadId) return
    setBusyThreadId(threadId)
    setError('')
    try {
      await request(
        '/api/artifacts/comments/reply',
        {
          taskId: artifact.taskId,
          id: artifact.id,
          threadId,
          revision: artifact.revision,
          body,
        },
        artifactCommentThreadResponseSchema,
      )
      setReplyDrafts((prev) => ({ ...prev, [threadId]: '' }))
      setReplyOpenId(null)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyThreadId(null)
    }
  }

  const handleToggleResolve = async (thread: ArtifactCommentThread) => {
    if (!connected || busyThreadId) return
    setBusyThreadId(thread.id)
    setError('')
    try {
      if (thread.status === 'open') {
        await request(
          '/api/artifacts/comments/resolve',
          {
            taskId: artifact.taskId,
            id: artifact.id,
            threadId: thread.id,
            revision: artifact.revision,
            resolvedInRevision: artifact.revision,
          },
          artifactCommentThreadResponseSchema,
        )
      } else {
        await request(
          '/api/artifacts/comments/reopen',
          {
            taskId: artifact.taskId,
            id: artifact.id,
            threadId: thread.id,
            revision: artifact.revision,
          },
          artifactCommentThreadResponseSchema,
        )
      }
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyThreadId(null)
    }
  }

  const handleDeleteComment = async (threadId: string, commentId: string) => {
    if (!connected || busyThreadId) return
    setBusyThreadId(threadId)
    setError('')
    try {
      await request(
        '/api/artifacts/comments/delete',
        {
          taskId: artifact.taskId,
          id: artifact.id,
          threadId,
          commentId,
          revision: artifact.revision,
        },
        artifactCommentDeleteResponseSchema,
      )
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyThreadId(null)
    }
  }

  const visibleThreads =
    filter === 'all' ? threads : threads.filter((thread) => thread.status === filter)

  return (
    <aside
      aria-label="Artifact comments"
      className="flex w-full shrink-0 flex-col border-t border-border-hairline bg-surface-l2/70 lg:w-88 lg:border-t-0 lg:border-l"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-hairline px-3 py-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
          <MessageSquare className="size-3.5 text-ink-secondary" />
          <span>Comments</span>
          <span className="rounded-full border border-border-hairline bg-surface-l3 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-ink-secondary">
            v{artifact.revision}
          </span>
        </div>
        <IconButton label="Close comments" className="size-6" onClick={onClose}>
          <X className="size-3.5" />
        </IconButton>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border-hairline px-3 py-1.5">
        {(
          [
            { value: 'open', label: `Open (${summary.openCount})` },
            { value: 'resolved', label: `Resolved (${summary.resolvedCount})` },
            { value: 'all', label: `All (${summary.openCount + summary.resolvedCount})` },
          ] as const
        ).map((item) => (
          <Button
            key={item.value}
            type="button"
            size="sm"
            variant={filter === item.value ? 'secondary' : 'ghost'}
            className="h-6 px-2 text-[11px]"
            onClick={() => setFilter(item.value)}
          >
            {item.label}
          </Button>
        ))}
        {summary.orphanedCount > 0 && (
          <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-status-warning/30 bg-status-warning/10 px-2 py-0.5 text-[10px] font-medium text-status-warning">
            <AlertTriangle className="size-2.5" />
            {summary.orphanedCount} orphaned
          </span>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="shrink-0 border-b border-status-error/20 bg-status-error/[0.06] px-3 py-2 text-xs text-status-error"
        >
          {error}
        </p>
      )}

      <div className="shrink-0 space-y-2 border-b border-border-hairline bg-surface-l1/60 p-3">
        {selectedAnchor ? (
          <div className="rounded-[var(--radius-control)] border border-accent-primary/30 bg-accent-primary/[0.06] px-2.5 py-2">
            <div className="mb-1 flex items-center justify-between gap-2 text-[11px] font-medium text-ink-secondary">
              <span>
                Selected quote
                {selectedAnchor.section ? ` · #${selectedAnchor.section}` : ''}
              </span>
              <button
                type="button"
                className="text-ink-tertiary hover:text-ink-primary"
                onClick={onClearSelectedAnchor}
              >
                Clear
              </button>
            </div>
            <p className="line-clamp-3 font-mono text-[11px] text-ink-primary">
              “{selectedAnchor.exact}”
            </p>
          </div>
        ) : (
          <div className="space-y-1">
            <label
              htmlFor="artifact-comment-quote-input"
              className="block text-[11px] font-medium text-ink-secondary"
            >
              Quote from artifact (or select text in the viewer)
            </label>
            <input
              id="artifact-comment-quote-input"
              type="text"
              value={manualQuote}
              onChange={(event) => setManualQuote(event.target.value)}
              placeholder="Paste exact passage to anchor…"
              className="h-7 w-full rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-2.5 text-xs text-ink-primary placeholder:text-ink-tertiary focus:outline-none focus:ring-1 focus:ring-accent-primary"
            />
          </div>
        )}
        <Textarea
          aria-label="New artifact comment"
          value={draftBody}
          onChange={(event) => setDraftBody(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault()
              void handleCreate()
            }
          }}
          rows={2}
          placeholder="Add a review comment anchored to this quote…"
          className="min-h-14 resize-none text-xs"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-ink-tertiary">Anchored by quote across revisions</span>
          <Button
            type="button"
            size="sm"
            className="h-7 px-2.5 text-xs"
            disabled={!connected || submitting || !activeAnchor || !draftBody.trim()}
            onClick={() => void handleCreate()}
          >
            {submitting ? 'Adding…' : 'Add comment'}
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-3">
        {loading && threads.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-ink-secondary">
            <LoaderCircle className="size-3.5 animate-spin" />
            Loading comments…
          </div>
        ) : visibleThreads.length === 0 ? (
          <p className="py-6 text-center text-xs text-ink-tertiary">
            {filter === 'open'
              ? 'No open comment threads on this artifact. Select text in the viewer to start one.'
              : filter === 'resolved'
                ? 'No resolved comment threads yet.'
                : 'No comments yet. Select text in the viewer to anchor the first thread.'}
          </p>
        ) : (
          visibleThreads.map((thread) => {
            const orphaned = thread.anchorState.status === 'orphaned'
            const quoteText = thread.anchorState.matchedText ?? thread.anchor.exact
            const section = thread.anchorState.section ?? thread.anchor.section
            const isBusy = busyThreadId === thread.id
            return (
              <div
                key={thread.id}
                className={cn(
                  'rounded-[var(--radius-card)] border bg-surface-l3 p-2.5 shadow-2xs',
                  orphaned
                    ? 'border-status-warning/40'
                    : thread.status === 'resolved'
                      ? 'border-border-hairline/70 opacity-85'
                      : 'border-border-hairline',
                )}
              >
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  {orphaned ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-status-warning/30 bg-status-warning/10 px-1.5 py-0.5 text-[10px] font-medium text-status-warning">
                      <AlertTriangle className="size-2.5" />
                      Orphaned in v{artifact.revision}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-status-success/25 bg-status-success/10 px-1.5 py-0.5 text-[10px] font-medium text-status-success">
                      Anchored
                    </span>
                  )}
                  {section && (
                    <span className="truncate rounded-full border border-border-hairline bg-surface-l2 px-1.5 py-0.5 font-mono text-[10px] text-ink-tertiary">
                      #{section}
                    </span>
                  )}
                  {thread.status === 'resolved' && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border-hairline bg-surface-l2 px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
                      <CheckCircle2 className="size-2.5 text-status-success" />
                      Resolved
                      {thread.resolvedInRevision ? ` in v${thread.resolvedInRevision}` : ''}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  disabled={orphaned || !onLocateAnchor}
                  onClick={() => onLocateAnchor?.(thread)}
                  className={cn(
                    'mb-2 block w-full rounded-[var(--radius-sm)] border-l-2 px-2 py-1 text-left font-mono text-[11px] leading-relaxed',
                    orphaned
                      ? 'cursor-default border-status-warning bg-status-warning/[0.06] text-ink-secondary'
                      : 'cursor-pointer border-accent-primary bg-surface-l2/80 text-ink-primary hover:bg-control-hover',
                  )}
                  aria-label={
                    orphaned
                      ? 'Quoted passage does not match this revision'
                      : 'Highlight passage in artifact'
                  }
                >
                  <span className="line-clamp-3">“{quoteText}”</span>
                </button>

                <div className="space-y-2">
                  {thread.comments.map((comment, idx) => (
                    <div
                      key={comment.id}
                      className={cn(
                        'group rounded-[var(--radius-sm)] px-1.5 py-1',
                        idx > 0 && 'border-t border-border-hairline/60 pt-2',
                      )}
                    >
                      <div className="mb-0.5 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-secondary">
                          {comment.author.kind === 'agent' ? (
                            <Bot className="size-3 text-accent-primary" />
                          ) : (
                            <User className="size-3 text-ink-tertiary" />
                          )}
                          <span>{comment.author.label}</span>
                          <span className="text-[10px] font-normal text-ink-tertiary">
                            ·{' '}
                            {new Date(comment.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </span>
                        <IconButton
                          label={idx === 0 ? 'Delete thread' : 'Delete reply'}
                          className="size-5 opacity-60 hover:opacity-100"
                          disabled={!connected || isBusy}
                          onClick={() => void handleDeleteComment(thread.id, comment.id)}
                        >
                          <Trash2 className="size-3" />
                        </IconButton>
                      </div>
                      <p className="whitespace-pre-wrap break-words text-xs text-ink-primary">
                        {comment.body}
                      </p>
                    </div>
                  ))}
                </div>

                {replyOpenId === thread.id && (
                  <div className="mt-2 space-y-1.5 border-t border-border-hairline/70 pt-2">
                    <Textarea
                      aria-label="Reply to comment thread"
                      rows={2}
                      value={replyDrafts[thread.id] ?? ''}
                      onChange={(event) =>
                        setReplyDrafts((prev) => ({ ...prev, [thread.id]: event.target.value }))
                      }
                      onKeyDown={(event) => {
                        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                          event.preventDefault()
                          void handleReply(thread.id)
                        }
                      }}
                      placeholder="Write a reply…"
                      className="min-h-12 resize-none text-xs"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setReplyOpenId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={!connected || isBusy || !(replyDrafts[thread.id] ?? '').trim()}
                        onClick={() => void handleReply(thread.id)}
                      >
                        Reply
                      </Button>
                    </div>
                  </div>
                )}

                <div className="mt-2 flex items-center justify-between gap-1 border-t border-border-hairline/60 pt-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 gap-1 px-1.5 text-[11px] text-ink-secondary"
                    disabled={!connected || isBusy}
                    onClick={() =>
                      setReplyOpenId((current) => (current === thread.id ? null : thread.id))
                    }
                  >
                    <CornerDownRight className="size-3" />
                    Reply
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 gap-1 px-1.5 text-[11px] text-ink-secondary"
                    disabled={!connected || isBusy}
                    onClick={() => void handleToggleResolve(thread)}
                  >
                    {thread.status === 'open' ? (
                      <>
                        <CheckCircle2 className="size-3" />
                        Resolve
                      </>
                    ) : (
                      <>
                        <RotateCcw className="size-3" />
                        Reopen
                      </>
                    )}
                  </Button>
                </div>
              </div>
            )
          })
        )}
      </div>
    </aside>
  )
}
