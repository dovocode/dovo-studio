import { useCallback, useEffect, useState } from 'react'
import { Schema } from 'effect'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  browserMutationStorage,
  readWorkspaceOutbox,
  createRuntimeClient,
  type RuntimeConnection,
} from '@dovo/studio-core'
import type { mutationOutboxSchema } from '@dovo/protocol'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@dovo/studio-ui'

type QueuedMutationItem = (typeof mutationOutboxSchema.Type)[number]
type WorkspaceOutboxItem = Awaited<ReturnType<typeof readWorkspaceOutbox>>

const OUTBOX_PATH_LABELS: Readonly<Record<string, string>> = {
  '/api/tasks/message': 'Send thread message',
  '/api/tasks/create': 'Create thread',
  '/api/tasks/archive': 'Archive thread',
  '/api/tasks/unarchive': 'Restore thread',
  '/api/tasks/delete': 'Delete thread',
  '/api/tasks/rename': 'Rename thread',
  '/api/tasks/commit': 'Commit changes',
  '/api/tasks/stage': 'Stage file changes',
  '/api/tasks/feedback': 'Add diff review comment',
  '/api/tasks/files/write': 'Save file edit',
  '/api/tasks/approve': 'Submit approval response',
  '/api/tasks/answer': 'Answer agent question',
  '/api/tasks/draft-sync': 'Sync thread draft',
  '/api/tasks/stop': 'Stop running thread',
  '/api/scm/push': 'Push Git branch',
  '/api/scm/pulls/comment': 'Post pull request comment',
  '/api/scm/pulls/action': 'Run pull request action',
  '/api/settings': 'Save computer settings',
  '/api/repositories/add': 'Add project',
  '/api/repositories/remove': 'Remove project',
}

export function describeOutboxMutation(entry: { method: string; path: string; input?: unknown }): {
  label: string
  detail?: string
} {
  const cleanPath = entry.path.split('?')[0] ?? entry.path
  const mapped = OUTBOX_PATH_LABELS[cleanPath]
  const label =
    mapped ??
    cleanPath
      .replace(/^\/api\//, '')
      .split('/')
      .filter(Boolean)
      .map((segment) => segment.replace(/[-_]+/g, ' '))
      .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
      .join(' · ')
  let detail: string | undefined
  if (entry.input && typeof entry.input === 'object') {
    const obj = entry.input as Record<string, unknown>
    if (typeof obj.text === 'string' && obj.text.trim()) {
      detail = obj.text.trim().slice(0, 120)
    } else if (typeof obj.message === 'string' && obj.message.trim()) {
      detail = obj.message.trim().slice(0, 120)
    } else if (typeof obj.path === 'string' && obj.path.trim()) {
      detail = obj.path.trim()
    } else if (typeof obj.title === 'string' && obj.title.trim()) {
      detail = obj.title.trim().slice(0, 120)
    }
  }
  return { label: label || `${entry.method} ${entry.path}`, detail }
}

function formatOutboxPayload(input: unknown): string {
  try {
    return JSON.stringify(input ?? null, null, 2)
  } catch {
    return String(input)
  }
}

/** Inspects queued offline mutations and workspace outbox entries for the active computer (#74). */
export function OfflineOutboxDrawer({
  open,
  onOpenChange,
  connection,
  connected,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  connection: RuntimeConnection | null
  connected: boolean
}) {
  const uiText = useInterfaceText()
  const [mutations, setMutations] = useState<QueuedMutationItem[]>([])
  const [workspaceOutbox, setWorkspaceOutbox] = useState<WorkspaceOutboxItem>(null)
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [bulkBusy, setBulkBusy] = useState<'' | 'retry' | 'discard-blocked'>('')
  const [status, setStatus] = useState('')

  const refresh = useCallback(async () => {
    if (!connection) {
      setMutations([])
      setWorkspaceOutbox(null)
      return
    }
    setLoading(true)
    try {
      const [queued, ws] = await Promise.all([
        browserMutationStorage
          .read(connection)
          .then((list) => (Array.isArray(list) ? (list as QueuedMutationItem[]) : []))
          .catch(() => [] as QueuedMutationItem[]),
        readWorkspaceOutbox(connection).catch(() => null),
      ])
      setMutations(queued)
      setWorkspaceOutbox(ws)
    } finally {
      setLoading(false)
    }
  }, [connection])

  useEffect(() => {
    if (open) {
      setStatus('')
      void refresh()
    }
  }, [open, refresh])

  const retryMutation = async (entry: QueuedMutationItem) => {
    if (!connection) return
    setBusyId(entry.id)
    setStatus('')
    try {
      const client = createRuntimeClient(connection)
      await client.request(entry.path, entry.input, Schema.Unknown, { method: entry.method })
      await browserMutationStorage.update(connection, (items) =>
        items.filter((item) => item.id !== entry.id),
      )
      setStatus(`Replayed ${describeOutboxMutation(entry).label}.`)
      await refresh()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  const discardMutation = async (id: string) => {
    if (!connection) return
    setBusyId(id)
    setStatus('')
    try {
      await browserMutationStorage.update(connection, (items) =>
        items.filter((item) => item.id !== id),
      )
      setStatus('Discarded queued mutation.')
      await refresh()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  const retryAll = async () => {
    if (!connection || !connected || bulkBusy || mutations.length === 0) return
    setBulkBusy('retry')
    setStatus('')
    const client = createRuntimeClient(connection)
    const succeededIds = new Set<string>()
    let failed = 0
    try {
      for (const entry of mutations) {
        try {
          await client.request(entry.path, entry.input, Schema.Unknown, { method: entry.method })
          succeededIds.add(entry.id)
        } catch {
          failed += 1
        }
      }
      if (succeededIds.size > 0) {
        await browserMutationStorage.update(connection, (items) =>
          items.filter((item) => !succeededIds.has(item.id)),
        )
      }
      setStatus(
        failed === 0
          ? `Replayed all ${succeededIds.size} queued ${succeededIds.size === 1 ? 'action' : 'actions'}.`
          : `Replayed ${succeededIds.size}; ${failed} ${failed === 1 ? 'action' : 'actions'} still failed.`,
      )
      await refresh()
    } finally {
      setBulkBusy('')
    }
  }

  const discardBlocked = async () => {
    if (!connection || bulkBusy) return
    const blockedCount = mutations.filter((item) => item.blocked).length
    if (!blockedCount) return
    setBulkBusy('discard-blocked')
    setStatus('')
    try {
      await browserMutationStorage.update(connection, (items) =>
        items.filter((item) => !item.blocked),
      )
      setStatus(`Discarded ${blockedCount} blocked ${blockedCount === 1 ? 'action' : 'actions'}.`)
      await refresh()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setBulkBusy('')
    }
  }

  const pendingPatchCount = workspaceOutbox?.patches?.length ?? 0
  const blockedCount = mutations.filter((item) => item.blocked).length

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80dvh] max-w-xl flex-col gap-3 overflow-hidden p-4">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2">
            <DialogTitle className="text-sm">Offline Outbox Inspector</DialogTitle>
            <Badge variant={connected ? 'secondary' : 'destructive'}>
              {connected ? 'Connected' : 'Offline'}
            </Badge>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            Review queued edits and actions waiting to sync to the active computer. Retry or discard
            stuck items individually without losing drafts or pairings.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">
            {mutations.length} queued action{mutations.length === 1 ? '' : 's'}
            {pendingPatchCount > 0
              ? ` · ${pendingPatchCount} workspace patch${pendingPatchCount === 1 ? '' : 'es'}`
              : ''}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {mutations.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                disabled={!connected || !!bulkBusy || loading}
                onClick={() => void retryAll()}
              >
                {bulkBusy === 'retry' ? 'Retrying all…' : 'Retry all'}
              </Button>
            )}
            {blockedCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={!!bulkBusy || loading}
                onClick={() => void discardBlocked()}
              >
                {bulkBusy === 'discard-blocked'
                  ? 'Discarding…'
                  : `Discard blocked (${blockedCount})`}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={loading || !!bulkBusy}
              onClick={() => void refresh()}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
          {!connection ? (
            <p className="rounded-md border p-3 text-xs text-muted-foreground">
              Connect to a computer to inspect its offline outbox.
            </p>
          ) : mutations.length === 0 && pendingPatchCount === 0 ? (
            <p className="rounded-md border p-3 text-xs text-muted-foreground">
              All changes are synced. No mutations are waiting in the offline outbox.
            </p>
          ) : (
            <>
              {mutations.map((item) => {
                const summary = describeOutboxMutation(item)
                const blockReason = item.blocked
                  ? 'Blocked because a previous sync attempt failed or conflicted. Inspect the payload before retrying or discarding.'
                  : item.reviewAfterRenewal
                    ? 'Paused after session renewal. Confirm this action should still run before retrying.'
                    : undefined
                return (
                  <div
                    key={item.id}
                    className="space-y-1.5 rounded-md border border-border-hairline bg-surface-l2/60 p-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="truncate font-medium text-ink-primary">{summary.label}</p>
                        <p className="truncate font-mono text-micro text-muted-foreground">
                          {item.method} {item.path}
                        </p>
                        {summary.detail && (
                          <p className="line-clamp-2 text-micro text-ink-secondary">
                            {summary.detail}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {item.blocked && <Badge variant="destructive">Blocked</Badge>}
                        {item.reviewAfterRenewal && <Badge variant="secondary">Needs review</Badge>}
                      </div>
                    </div>
                    {blockReason && (
                      <p className="rounded border border-status-warning/30 bg-status-warning/10 px-2 py-1 text-micro text-status-warning">
                        {blockReason}
                      </p>
                    )}
                    <details className="rounded border border-border-hairline bg-surface-l1/70 px-2 py-1">
                      <summary className="cursor-pointer select-none text-micro text-muted-foreground hover:text-foreground">
                        Inspect payload
                      </summary>
                      <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-micro text-ink-secondary">
                        {formatOutboxPayload(item.input)}
                      </pre>
                    </details>
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!connected || busyId === item.id || !!bulkBusy}
                        onClick={() => void retryMutation(item)}
                      >
                        {busyId === item.id ? 'Retrying…' : 'Retry now'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        disabled={busyId === item.id || !!bulkBusy}
                        onClick={() => void discardMutation(item.id)}
                      >
                        {uiText('Discard')}
                      </Button>
                    </div>
                  </div>
                )
              })}
              {pendingPatchCount > 0 && (
                <div className="rounded-md border border-border-hairline bg-surface-l2/40 p-3 text-xs">
                  <p className="font-medium">
                    {pendingPatchCount} pending workspace snapshot patch
                    {pendingPatchCount === 1 ? '' : 'es'}
                  </p>
                  <p className="mt-0.5 text-muted-foreground">
                    These sync automatically as soon as the computer reconnects.
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        {status && (
          <p role="status" className="text-xs text-muted-foreground">
            {status}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
