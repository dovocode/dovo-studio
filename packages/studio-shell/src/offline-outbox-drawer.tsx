import { useCallback, useEffect, useState } from 'react'
import { useSelectedWorkspace } from './workspace-selector'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { readWorkspaceOutbox, useConfirmation, type RuntimeConnection } from '@dovo/studio-core'
import type { SavedMutationAction } from '@dovo/protocol'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@dovo/studio-ui'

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
  const { profile, mutationStatus, retryMutations, discardMutations } = useSelectedWorkspace(
    (store) => {
      const profile = store.runtimeRegistry.profiles.find(
        (candidate) =>
          candidate.id === store.runtimeRegistry.activeId &&
          candidate.connection.address === connection?.address &&
          candidate.connection.token === connection.token,
      )
      return {
        profile,
        mutationStatus: open && profile ? store.mutationStatus(profile) : undefined,
        retryMutations: store.retryMutations,
        discardMutations: store.discardMutations,
      }
    },
  )
  const confirm = useConfirmation(profile?.id)
  const [outbox, setOutbox] = useState<{
    connection: RuntimeConnection
    patchCount: number
    error?: string
  }>()
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const refresh = useCallback(() => {
    setOutbox(undefined)
    setRevision((value) => value + 1)
  }, [])

  useEffect(() => {
    if (!open || !connection) {
      setOutbox(undefined)
      setStatus('')
      return
    }
    let current = true
    void readWorkspaceOutbox(connection)
      .then((workspace) => {
        if (current) setOutbox({ connection, patchCount: workspace?.patches.length ?? 0 })
      })
      .catch(() => {
        if (current)
          setOutbox({
            connection,
            patchCount: 0,
            error: 'Could not read saved workspace edits. Refresh to check your saved changes.',
          })
      })
    return () => {
      current = false
    }
  }, [open, connection, revision])

  const loaded = outbox?.connection === connection ? outbox : undefined
  const loading = !!connection && !loaded
  const mutations = mutationStatus?.actions ?? []
  const uploads = (mutationStatus?.pending ?? 0) - mutations.length
  const pendingPatchCount = loaded?.patchCount ?? 0
  const blocked = mutations.filter((item) => item.blocked && !item.reviewRequired)
  const act = async (run: () => Promise<void>) => {
    setBusy(true)
    setStatus('')
    try {
      await run()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      refresh()
      setBusy(false)
    }
  }

  const retryMutation = async (entry: SavedMutationAction) => {
    if (!profile || !connected) return
    if (
      entry.reviewRequired &&
      !(await confirm({
        title: uiText('Retry this saved action?'),
        description: uiText(
          'Computer access changed. This action may already have run. Check its current state before retrying.',
        ),
        confirmLabel: uiText('Retry action'),
      }))
    )
      return
    await act(() => retryMutations(profile, entry.reviewRequired, entry.id))
  }

  const discard = async (actions: readonly SavedMutationAction[]) => {
    if (!profile) return
    const single = actions.length === 1
    const accepted = await confirm({
      title: single ? uiText('Discard this saved action?') : uiText('Discard saved actions?'),
      description: uiText(
        'Unsent work will be removed from this device. Work already applied on the computer remains applied.',
      ),
      details: actions.map((action) => action.label).join('\n'),
      confirmLabel: single ? uiText('Discard action') : uiText('Discard saved actions'),
      destructive: true,
    })
    if (!accepted) return
    await act(async () => {
      for (const action of actions) await discardMutations(profile, action.id)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80dvh] max-w-xl flex-col gap-3 overflow-hidden p-4">
        <DialogHeader className="text-start sm:text-start">
          <DialogTitle className="flex min-h-12 items-center pr-14 text-sm max-sm:pr-14">
            Offline Outbox Inspector
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Review queued edits and actions waiting to sync to the active computer. Retry or discard
            stuck items individually without losing drafts or pairings.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={connected ? 'secondary' : 'destructive'}>
              {connected ? 'Connected' : 'Offline'}
            </Badge>
            <span className="text-muted-foreground">
              {mutations.length} queued action{mutations.length === 1 ? '' : 's'}
              {pendingPatchCount > 0
                ? ` · ${pendingPatchCount} workspace patch${pendingPatchCount === 1 ? '' : 'es'}`
                : ''}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {profile && mutations.some((item) => !item.reviewRequired) && (
              <Button
                variant="outline"
                size="sm"
                disabled={!connected || busy}
                onClick={() => void act(() => retryMutations(profile))}
              >
                Retry all
              </Button>
            )}
            {profile && blocked.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={busy}
                onClick={() => void discard(blocked)}
              >
                Discard blocked ({blocked.length})
              </Button>
            )}
            <Button variant="outline" size="sm" disabled={loading || busy} onClick={refresh}>
              {loading ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pe-1">
          {!connection ? (
            <p className="rounded-md border p-3 text-xs text-muted-foreground">
              Connect to a computer to inspect its offline outbox.
            </p>
          ) : !profile ? (
            <p role="alert">Reconnect to this computer to manage saved actions.</p>
          ) : (
            <>
              {loading && <p role="status">Reading saved changes…</p>}
              {loaded?.error && <p role="alert">{loaded.error}</p>}
              {mutationStatus?.error && <p role="alert">{mutationStatus.error}</p>}
              {uploads > 0 && (
                <p className="text-xs">
                  {uploads} saved upload{uploads === 1 ? '' : 's'}
                </p>
              )}
              {!loading &&
                !loaded?.error &&
                !mutationStatus?.error &&
                !mutationStatus?.pending &&
                pendingPatchCount === 0 && (
                  <p className="rounded-md border p-3 text-xs text-muted-foreground">
                    All changes are synced. No mutations are waiting in the offline outbox.
                  </p>
                )}
              {mutations.map((item) => {
                const blockReason = item.reviewRequired
                  ? 'Paused after session renewal. Confirm this action should still run before retrying.'
                  : item.blocked
                    ? 'A previous sync attempt failed or conflicted.'
                    : undefined
                return (
                  <div
                    key={item.id}
                    className="space-y-1.5 rounded-md border border-border-hairline bg-surface-l2/60 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="font-medium text-ink-primary">{item.label}</p>
                      {item.blocked && <Badge variant="destructive">Blocked</Badge>}
                      {item.reviewRequired && <Badge variant="secondary">Needs review</Badge>}
                    </div>
                    {item.preview && (
                      <p className="whitespace-pre-wrap break-words text-ink-secondary">
                        {item.preview}
                      </p>
                    )}
                    {blockReason && (
                      <p className="rounded border border-status-warning/30 bg-status-warning/10 px-2 py-1 text-micro text-status-warning">
                        {blockReason}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!connected || busy}
                        onClick={() => void retryMutation(item)}
                      >
                        Retry now
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        disabled={busy}
                        onClick={() => void discard([item])}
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
