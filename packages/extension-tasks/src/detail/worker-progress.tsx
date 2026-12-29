import {
  workerNeedsFollowUp,
  workerProgressSchema,
  type WorkerProgress,
  type WorkerProgressRequest,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { useState } from 'react'
import { useSelectedWorkspace } from '../workspace-selector'

const time = (value: string) => new Date(value).toLocaleString()

export function WorkerProgressResult({
  progress,
  now,
  onFollowUp,
}: {
  progress: WorkerProgress
  now: number
  onFollowUp?: () => void
}) {
  const uiText = useInterfaceText()
  return (
    <div role="status" className="space-y-0.5 text-micro text-muted-foreground">
      <p className="break-words">
        {progress.offline && (
          <span className="font-medium text-status-warning">{uiText('Offline')} · </span>
        )}
        {progress.activity || (progress.running ? uiText('Working') : progress.status)}
      </p>
      {progress.lastActivityAt && (
        <p>
          {uiText('Last activity')}: {time(progress.lastActivityAt)}
        </p>
      )}
      <p>
        {uiText('Last confirmed')}:{' '}
        {progress.confirmedAt ? time(progress.confirmedAt) : uiText('Never')}
        {progress.computerName ? ` · ${progress.computerName}` : ''}
      </p>
      {onFollowUp && workerNeedsFollowUp(progress, now) && (
        <Button size="sm" variant="outline" onClick={onFollowUp}>
          {uiText('Open thread to send a follow-up')}
        </Button>
      )}
    </div>
  )
}

/** Reads saved activity from the owning computer. It never starts a model turn. */
export function WorkerProgressCheck({
  taskId,
  worker,
  onFollowUp,
}: WorkerProgressRequest & { onFollowUp?: () => void }) {
  const uiText = useInterfaceText()
  const { supported, connected, request } = useSelectedWorkspace((store) => ({
    supported: store.snapshot?.workerProgressSupported === true,
    connected: store.connected,
    request: store.request,
  }))
  const [checked, setChecked] = useState<{ progress: WorkerProgress; at: number }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  if (!supported) return null
  const check = async () => {
    setBusy(true)
    setError('')
    try {
      const progress = await request(
        '/api/tasks/worker-progress',
        { taskId, worker },
        workerProgressSchema,
      )
      setChecked({ progress, at: Date.now() })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-1.5">
      <Button
        size="sm"
        variant="outline"
        disabled={!connected || busy}
        onClick={() => void check()}
      >
        {busy ? uiText('Checking…') : uiText('Check progress')}
      </Button>
      {checked && (
        <WorkerProgressResult
          progress={checked.progress}
          now={checked.at}
          onFollowUp={onFollowUp}
        />
      )}
      {error && (
        <p role="alert" className="text-micro text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
