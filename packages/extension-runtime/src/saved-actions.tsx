import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useState } from 'react'
import { useConfirmation, type RuntimeProfile, type WorkspaceContextValue } from '@dovo/studio-core'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'
import { useSelectedWorkspace } from './workspace-selector'

type SavedActionsSelection = {
  status: ReturnType<WorkspaceContextValue['mutationStatus']>
  retryMutations: WorkspaceContextValue['retryMutations']
  discardMutations: WorkspaceContextValue['discardMutations']
  taskTitles: Record<string, string>
}

function sameSavedActions(
  left: ReturnType<WorkspaceContextValue['mutationStatus']>['actions'],
  right: ReturnType<WorkspaceContextValue['mutationStatus']>['actions'],
): boolean {
  if (left === right) return true
  const a = left ?? []
  const b = right ?? []
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const la = a[i]!
    const ra = b[i]!
    if (
      la !== ra &&
      (la.id !== ra.id ||
        la.label !== ra.label ||
        la.taskId !== ra.taskId ||
        la.preview !== ra.preview ||
        la.reviewRequired !== ra.reviewRequired)
    )
      return false
  }
  return true
}

function sameSavedActionsSelection(
  left: SavedActionsSelection,
  right: SavedActionsSelection,
): boolean {
  if (
    left.retryMutations !== right.retryMutations ||
    left.discardMutations !== right.discardMutations ||
    left.status.pending !== right.status.pending ||
    left.status.error !== right.status.error ||
    !sameSavedActions(left.status.actions, right.status.actions)
  )
    return false
  const leftKeys = Object.keys(left.taskTitles)
  const rightKeys = Object.keys(right.taskTitles)
  if (leftKeys.length !== rightKeys.length) return false
  for (const key of leftKeys) {
    if (left.taskTitles[key] !== right.taskTitles[key]) return false
  }
  return true
}

export function SavedActions({
  profile,
  connected,
}: {
  profile: RuntimeProfile
  connected: boolean
}) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation(profile.id)

  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const selectSavedActions = useCallback(
    (store: WorkspaceContextValue): SavedActionsSelection => {
      const status = store.mutationStatus(profile)
      const taskTitles: Record<string, string> = {}
      if (open && status.actions?.length) {
        const tasks =
          store.runtimes.find((entry) => entry.profile.id === profile.id)?.snapshot?.workspace
            .tasks ?? []
        for (const action of status.actions) {
          if (action.taskId && !(action.taskId in taskTitles)) {
            const title = tasks.find((task) => task.id === action.taskId)?.title
            if (title) taskTitles[action.taskId] = title
          }
        }
      }
      return {
        status,
        retryMutations: store.retryMutations,
        discardMutations: store.discardMutations,
        taskTitles,
      }
    },
    [open, profile],
  )
  const { status, retryMutations, discardMutations, taskTitles } = useSelectedWorkspace(
    selectSavedActions,
    sameSavedActionsSelection,
  )
  const act = async (run: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await run()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {status.pending > 0 && (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          Review saved actions
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value)
        }}
      >
        <DialogContent className="flex max-h-[80dvh] max-w-lg flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Saved actions · {profile.name}</DialogTitle>
          <DialogDescription className="shrink-0">
            Review each action before retrying or discarding it. Discarding cannot undo work already
            applied on the computer. Message previews show up to 500 characters.
          </DialogDescription>
          {(error || status.error) && (
            <p role="alert" className="shrink-0 text-xs text-destructive">
              {error || status.error}
            </p>
          )}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
            <ul className="space-y-3">
              {(status.actions ?? []).map((action) => (
                <li key={action.id} className="rounded-md border p-3 space-y-2">
                  <p className="text-sm font-medium">{action.label}</p>
                  {action.taskId && (
                    <p className="text-xs text-muted-foreground">
                      Thread: {taskTitles[action.taskId] || action.taskId}
                    </p>
                  )}
                  {action.preview && (
                    <p className="whitespace-pre-wrap break-words text-sm">{action.preview}</p>
                  )}
                  {action.reviewRequired && (
                    <p className="text-xs text-destructive">
                      Computer access changed. This action may already have run; retrying could
                      repeat it.
                    </p>
                  )}
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={busy || !connected}
                      onClick={async () => {
                        if (
                          action.reviewRequired &&
                          !(await confirm({
                            title: uiText('Retry this saved action?'),
                            description: uiText(
                              'Computer access changed. This action may already have run. Check its current state before retrying.',
                            ),
                            confirmLabel: uiText('Retry action'),
                          }))
                        )
                          return
                        void act(() => retryMutations(profile, action.reviewRequired, action.id))
                      }}
                    >
                      {uiText('Retry action')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={async () => {
                        if (
                          !(await confirm({
                            title: uiText('Discard this saved action?'),
                            description: uiText(
                              'Unsent work will be removed from this device. Work already applied on the computer remains applied.',
                            ),
                            confirmLabel: uiText('Discard action'),
                            destructive: true,
                          }))
                        )
                          return
                        void act(() => discardMutations(profile, action.id))
                      }}
                    >
                      {uiText('Discard action')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            {!status.pending && (
              <p className="text-sm text-muted-foreground">No saved actions remain.</p>
            )}
          </div>
          <Button
            variant="ghost"
            className="shrink-0"
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            {uiText('Close')}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  )
}
