import { useState } from 'react'
import { Schema } from 'effect'
import { MonitorUp } from 'lucide-react'
import {
  findMachineHandoffJob,
  machineHandoffStatus,
  preservedDraftSummary,
  projectTransferActive,
  projectTransferLabel,
  projectTransferSchema,
  type Task,
} from '@dovo/protocol'
import { useStudioHost, useWorkspace } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'

/**
 * Replaces the composer while a thread moves, or after it moved, to another computer.
 * The source stays read-only, so two computers never run the same thread.
 */
export function MachineHandoffNotice({
  handoff,
  taskId,
}: {
  handoff: NonNullable<Task['machineHandoff']>
  taskId: string
}) {
  const store = useWorkspace()
  const host = useStudioHost()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  // The handoff ID is the transfer job ID; it also survives later copies of this thread.
  const jobs = store.snapshot?.projectTransfers
  const job = findMachineHandoffJob(handoff, taskId, jobs)
  const task = store.workspace.tasks.find((item) => item.id === taskId)
  const draftSummary = handoff.state === 'staged' ? undefined : preservedDraftSummary(task)
  const target = store.runtimes.find(
    (entry) =>
      (entry.profile.connection.runtimeId ?? entry.snapshot?.runtimeId) === handoff.targetRuntimeId,
  )
  const name = job?.targetName ?? target?.profile.name ?? 'another computer'
  const targetTaskId = handoff.targetTaskId ?? job?.targetTaskId
  const active = !!job && projectTransferActive(job)
  const status = machineHandoffStatus(handoff, job, name)
  const act = async (action: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      aria-label="Thread on another computer"
      className="mx-auto flex w-full max-w-[var(--chat-max)] flex-col gap-2 px-5 pb-4"
    >
      <div className="flex items-start gap-3 rounded-xl border bg-muted/40 p-3 text-xs">
        <MonitorUp className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div role="status" className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-medium">{status.title}</p>
          <p className="text-muted-foreground">{status.detail}</p>
          {draftSummary && <p className="text-muted-foreground">{draftSummary}</p>}
          {job && handoff.state !== 'staged' && job.state !== 'completed' && (
            <p className={job.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'}>
              {projectTransferLabel(job)}
            </p>
          )}
          {active && (
            <progress
              className="h-1.5 w-full"
              aria-label="Thread move progress"
              value={job.state === 'preparing' ? undefined : job.bytes}
              max={job.totalBytes || 1}
            />
          )}
          {status.canOpen && targetTaskId && !target && (
            <p className="text-muted-foreground">Pair {name} to open this thread.</p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {status.canOpen && targetTaskId && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !target}
              onClick={() =>
                void act(async () => {
                  if (!target) throw new Error(`Pair ${name} to open this thread.`)
                  await store.switchRuntime(target.profile.id)
                  host.navigate({ viewId: 'tasks', entityId: targetTaskId })
                })
              }
            >
              Open on {name}
            </Button>
          )}
          {status.canRetry && job && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !store.connected}
              onClick={() =>
                void act(() =>
                  store.request(
                    '/api/scm/project-transfer/retry',
                    { id: job.id },
                    projectTransferSchema,
                  ),
                )
              }
            >
              Retry move
            </Button>
          )}
          {status.canCancel && job && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || !store.connected}
              onClick={() =>
                void act(() =>
                  store.request(
                    '/api/scm/project-transfer/cancel',
                    { id: job.id },
                    Schema.Struct({ ok: Schema.Boolean }),
                  ),
                )
              }
            >
              Cancel move
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="px-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
