import { useState } from 'react'
import { directorWorkerClaim, threadReferenceLink, type DirectorClaim } from '@dovo/protocol'
import { useStudioHost, type Task } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { Compass } from 'lucide-react'
import { useFleetSources } from '../bots/orchestrator/use-orchestrator'
import {
  claimDirectorThreads,
  localCaptainIdentity,
  openCaptainThread,
  releaseDirectorThread,
} from '../captains/captain-actions'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { askDirector } from './ask-director'
import { ownerSource } from './use-director-crew'

/** Tells the user which Director runs this thread, and gives control back in one click. */
export function DirectorWorkerBar({ task }: { task: Task }) {
  const claim = directorWorkerClaim(task)
  // Another Director can take the thread over while the user gives it back. Keep that error visible.
  return claim ? <ClaimBar key={task.id} task={task} claim={claim} /> : null
}

function ClaimBar({ task, claim }: { task: Task; claim: DirectorClaim }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const store = useTaskActionStore()
  const { sources, snapshot, connected, activeRuntimeId } = useFleetSources()
  const [busy, setBusy] = useState<'resume' | 'release'>()
  const [error, setError] = useState('')
  const { localRuntimeId } = localCaptainIdentity(snapshot, activeRuntimeId, sources)
  const local = sources.find((source) => source.runtimeId === activeRuntimeId)
  const owner = ownerSource(sources, { runtimeId: claim.directorRuntimeId })
  const ref = { runtimeId: localRuntimeId, threadId: task.id }
  const name =
    owner?.workspace.tasks.find((item) => item.id === claim.directorTaskId)?.title ??
    claim.directorTitle ??
    uiText('Director')

  const run = async (action: 'resume' | 'release', work: () => Promise<unknown>) => {
    if (busy) return
    setBusy(action)
    setError('')
    try {
      await work()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(undefined)
    }
  }
  const resume = () =>
    run('resume', async () => {
      if (!owner) return
      const { results } = await claimDirectorThreads(taskActionClient(store, owner), {
        taskId: claim.directorTaskId,
        targets: [ref],
      })
      const reasons = results.flatMap((result) => (result.ok ? [] : [result.reason]))
      if (reasons.length || !results.length)
        throw new Error(reasons.join(' ') || uiText('Could not update thread'))
    })
  // This computer holds the claim, so it can end it while the Director's computer is away.
  const release = () =>
    run('release', async () => {
      if (!local) return
      const { released } = await releaseDirectorThread(taskActionClient(store, local), {
        target: ref,
        claimId: claim.claimId,
      })
      if (!released) throw new Error(uiText('Could not update thread'))
    })
  const openDirector = () =>
    openCaptainThread(host, {
      runtimeId: claim.directorRuntimeId,
      profileId: owner?.runtimeId ?? undefined,
      threadId: claim.directorTaskId,
      title: name,
      local: claim.directorRuntimeId === localRuntimeId,
    })
  const ask = () => {
    const title = task.title.replace(/[[\]]/g, '')
    askDirector(
      claim.directorTaskId,
      `[${title}](${threadReferenceLink(localRuntimeId, task.id)}) `,
    )
    openDirector()
  }
  return (
    <section
      aria-label={uiText('{value0} · Runs this thread', { value0: name })}
      data-director-worker-bar={claim.pausedByUser ? 'paused' : 'active'}
      className="shrink-0 border-b border-border-hairline bg-card/60 text-xs"
    >
      <div className="mx-auto flex w-full max-w-[var(--chat-max)] flex-wrap items-center gap-x-2 gap-y-1 px-5 py-1.5">
        <Compass aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        <p className="flex min-w-0 flex-1 items-center gap-1 text-muted-foreground">
          <button
            type="button"
            className="min-w-0 truncate font-medium text-foreground hover:underline"
            onClick={openDirector}
          >
            {name}
          </button>
          <span className="shrink-0">· {uiText('Runs this thread')}</span>
          {!owner?.online && (
            <span className="shrink-0">
              ·{' '}
              {owner
                ? uiText('{value0} is offline', { value0: owner.name })
                : uiText('Not connected here')}
            </span>
          )}
        </p>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {claim.pausedByUser && (
            <>
              <span role="status" className="text-status-warning">
                {uiText('Paused by you')}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                disabled={Boolean(busy) || !owner?.online}
                onClick={() => void resume()}
              >
                {busy === 'resume' ? uiText('Resuming…') : uiText('Resume')}
              </Button>
            </>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            disabled={Boolean(busy) || !connected || !local}
            onClick={() => void release()}
          >
            {busy === 'release' ? uiText('Giving back…') : uiText('Give back')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            disabled={!owner?.online}
            onClick={ask}
          >
            {uiText('Ask the Director')}
          </Button>
        </div>
        {error && (
          <p role="alert" className="w-full break-words text-destructive">
            {error}
          </p>
        )}
      </div>
    </section>
  )
}
