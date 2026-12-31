import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeComputerName } from '@dovo/protocol'
import { randomUUID } from '@dovo/protocol'
import { useRef, useState } from 'react'
import {
  resetCreditsSchema,
  resetCreditResultSchema,
  type PlanLimit,
  useWorkspace,
} from '@dovo/studio-core'
import type { Schema } from 'effect'
import {
  Button,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@dovo/studio-ui'
export function ResetCredits({ window }: { window: PlanLimit & { sourceId?: string } }) {
  const uiText = useInterfaceText()

  const { runtimes, readRuntime, refreshRuntime } = useWorkspace()
  const sources = runtimes.flatMap((entry) => {
    const limit = entry.snapshot?.workspace.planLimits?.find(
      (limit) =>
        limit.provider === window.provider &&
        limit.account?.id === window.account?.id &&
        (!!limit.sourceTaskId || !!limit.agentId),
    )
    return limit && entry.connected
      ? [
          {
            profile: entry.profile,
            previewSupported: entry.snapshot?.resetCreditPreviewSupported === true,
            taskId:
              limit.sourceTaskId &&
              entry.snapshot?.workspace.tasks.some((task) => task.id === limit.sourceTaskId)
                ? limit.sourceTaskId
                : undefined,
            agentId: limit.agentId,
          },
        ]
      : []
  })
  const [runtimeId, setRuntimeId] = useState(window.sourceId ?? '')
  const source = sources.find((source) => source.profile.id === runtimeId) ?? sources[0]
  const profile = source?.profile
  const [open, setOpen] = useState(false)
  const [credits, setCredits] = useState<Schema.Schema.Type<typeof resetCreditsSchema> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [outcome, setOutcome] = useState('')
  const [confirming, setConfirming] = useState(false)
  const attempt = useRef<string | undefined>(undefined)
  const spending = useRef(false)
  const selection = JSON.stringify([
    profile?.id,
    window.provider,
    window.account?.id,
    source?.agentId,
    source?.taskId,
  ])
  const latest = useRef(selection)
  latest.current = selection
  const [checked, setChecked] = useState('')
  const preview = source?.previewSupported && checked === selection ? credits?.preview : undefined
  const input = { taskId: source?.taskId, agentId: source?.agentId, accountId: window.account?.id }
  const load = async () => {
    if (!profile) return
    const data = await readRuntime(
      profile,
      '/api/usage/resets/read',
      input,
      resetCreditsSchema,
      'POST',
    )
    if (latest.current !== selection) return
    attempt.current = data.pendingAttemptId
    setChecked(selection)
    setCredits(data)
    await refreshRuntime(profile)
  }
  const check = async () => {
    setOpen(true)
    setBusy(true)
    setError('')
    setConfirming(false)
    try {
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const consume = async () => {
    if (!profile || busy || spending.current || !preview || latest.current !== selection) return
    spending.current = true
    setBusy(true)
    setError('')
    attempt.current ??= randomUUID()
    try {
      const result = await readRuntime(
        profile,
        '/api/usage/resets/consume',
        {
          ...input,
          creditId: credits?.credits[0]?.id,
          confirmation: preview.confirmation,
          idempotencyKey: attempt.current,
        },
        resetCreditResultSchema,
        'POST',
      )
      setOutcome(`Provider result: ${result.outcome}`)
      attempt.current = undefined
      setCredits(null)
      setConfirming(false)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      spending.current = false
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        disabled={!profile || !window.account || (!source?.taskId && !source?.agentId)}
        onClick={() => void check()}
      >
        Reset credits
      </Button>
      <Dialog open={open} onOpenChange={(value) => !busy && setOpen(value)}>
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Subscription reset credits</DialogTitle>
          <DialogDescription className="shrink-0">
            {window.account?.label} · Redeeming a reset spends one provider credit. It does not
            reset local usage history.
          </DialogDescription>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
            {sources.length > 1 && (
              <ChoicePicker
                aria-label="Computer for reset"
                value={profile?.id ?? ''}
                disabled={busy}
                onValueChange={(id) => {
                  setRuntimeId(id)
                  setCredits(null)
                  setError('')
                  setConfirming(false)
                }}
              >
                {sources.map((source) => (
                  <option key={source.profile.id} value={source.profile.id}>
                    {runtimeComputerName(source)}
                  </option>
                ))}
              </ChoicePicker>
            )}
            {busy && (
              <p role="status" className="text-xs text-muted-foreground">
                {uiText('Contacting provider…')}
              </p>
            )}
            {credits && checked === selection && (
              <div className="space-y-2 text-xs">
                <p>
                  {credits.supported
                    ? `${credits.availableCount} resets available`
                    : credits.reason}
                </p>
                {credits.availableCount > 0 && !credits.credits.length && (
                  <p className="text-xs text-muted-foreground">
                    {uiText('Credit expiry details not reported.')}
                  </p>
                )}
                {credits.credits.map((credit) => (
                  <p key={credit.id}>
                    {credit.title} ·{' '}
                    {credit.expiresAt
                      ? `Expires ${new Date(credit.expiresAt).toLocaleString()}`
                      : uiText('Expiry not reported')}
                  </p>
                ))}
                {credits.availableCount > 0 && (
                  <p>
                    {preview
                      ? 'Reset ' +
                        preview.eligible.join(', ') +
                        ' · Unaffected ' +
                        (preview.unaffected.join(', ') || 'None')
                      : 'The affected limits could not be verified. Reset is unavailable.'}
                  </p>
                )}
                {preview && (
                  <Button
                    disabled={busy}
                    onClick={() => (confirming ? void consume() : setConfirming(true))}
                  >
                    {confirming ? 'Confirm: use one reset credit' : uiText('Use reset')}
                  </Button>
                )}
                {confirming && (
                  <Button variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
                    {uiText('Cancel')}
                  </Button>
                )}
              </div>
            )}
            {!!outcome && (
              <p role="status" className="text-xs">
                {outcome}
              </p>
            )}
            {!!error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end">
            <Button variant="outline" disabled={busy} onClick={() => void check()}>
              Refresh credits
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
