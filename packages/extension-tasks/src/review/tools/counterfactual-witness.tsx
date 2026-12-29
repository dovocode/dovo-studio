import { useState } from 'react'
import type { CompiledBelief, DarkCodeReport, DistinguishingWitness } from '@dovo/protocol'
import {
  compileWitnessChoice,
  listSovereigntyState,
  removeCompiledBelief,
  toggleCompiledBelief,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import { Button } from '@dovo/studio-ui'
import { ReadStatus } from './read-status'

export function formatWitnessDraft(witness: DistinguishingWitness): string {
  const lines = [
    `Distinguishing witness (${witness.leftCandidateId} vs ${witness.rightCandidateId}):`,
    `Input: ${witness.inputJson}`,
    `Left output: ${witness.leftOutputJson}`,
    `Right output: ${witness.rightOutputJson}`,
  ]
  if (witness.compiledTestCode) {
    lines.push('', 'Compiled invariant test:', '```ts', witness.compiledTestCode, '```')
  }
  return lines.join('\n')
}

export function summarizeDarkCodeBadge(report: DarkCodeReport): string {
  return `${report.coveredBranches}/${report.totalBranches} branches covered (${report.uncoveredBranches} dark)`
}

export function CounterfactualReview({
  taskId,
  revision,
  onReference,
}: {
  taskId: string
  revision: string
  onReference?: (text: string) => void
}) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const [busyId, setBusyId] = useState<string>()
  const [error, setError] = useState('')
  const state = useFleetRead(
    'counterfactual-sovereignty',
    taskId,
    (fleet) => listSovereigntyState(fleet, { taskId }),
    { revision },
  )

  const handleChoose = async (witnessId: string, chosenCandidateId: string) => {
    setBusyId(witnessId)
    setError('')
    try {
      const result = await compileWitnessChoice(client, taskId, witnessId, chosenCandidateId)
      if (result.status === 'ready') {
        state.reload()
      } else {
        setError(result.message)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId(undefined)
    }
  }

  const handleToggleBelief = async (belief: CompiledBelief) => {
    setBusyId(belief.id)
    setError('')
    try {
      const result = await toggleCompiledBelief(client, belief.id, !belief.active)
      if (result.status === 'ready') state.reload()
      else setError(result.message)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId(undefined)
    }
  }

  const handleRemoveBelief = async (beliefId: string) => {
    setBusyId(beliefId)
    setError('')
    try {
      const result = await removeCompiledBelief(client, beliefId)
      if (result.status === 'ready') state.reload()
      else setError(result.message)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId(undefined)
    }
  }

  return (
    <div className="grid gap-4">
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
      <ReadStatus state={state}>
        {({ witnesses, beliefs, darkCodeReports }) => (
          <div className="grid gap-4 text-xs">
            <section className="grid gap-2">
              <h3 className="font-semibold text-ink-primary">
                {uiText('Distinguishing witnesses')}
              </h3>
              {witnesses.length === 0 ? (
                <p className="text-muted-foreground">
                  {uiText('No competing model race witnesses recorded for this thread yet.')}
                </p>
              ) : (
                witnesses.map((witness) => (
                  <div
                    key={witness.id}
                    className="grid gap-2 rounded-md border border-border-hairline p-2.5"
                  >
                    <div className="font-medium text-ink-primary">
                      {witness.leftCandidateId} vs {witness.rightCandidateId}
                    </div>
                    <pre className="overflow-x-auto rounded bg-surface-inset/70 p-2 text-micro">
                      {`input: ${witness.inputJson}\nleft:  ${witness.leftOutputJson}\nright: ${witness.rightOutputJson}`}
                    </pre>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant={
                          witness.chosenCandidateId === witness.leftCandidateId
                            ? 'default'
                            : 'outline'
                        }
                        disabled={busyId === witness.id}
                        onClick={() => void handleChoose(witness.id, witness.leftCandidateId)}
                      >
                        {uiText('Prefer left')}
                      </Button>
                      <Button
                        size="sm"
                        variant={
                          witness.chosenCandidateId === witness.rightCandidateId
                            ? 'default'
                            : 'outline'
                        }
                        disabled={busyId === witness.id}
                        onClick={() => void handleChoose(witness.id, witness.rightCandidateId)}
                      >
                        {uiText('Prefer right')}
                      </Button>
                      {onReference && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onReference(formatWitnessDraft(witness))}
                        >
                          {uiText('Add to draft')}
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </section>

            <section className="grid gap-2">
              <h3 className="font-semibold text-ink-primary">
                {uiText('Compiled deny and ask rules')}
              </h3>
              {beliefs.length === 0 ? (
                <p className="text-muted-foreground">
                  {uiText('No deny or ask rules saved yet. Rules never auto-approve actions.')}
                </p>
              ) : (
                beliefs.map((belief) => (
                  <div
                    key={belief.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-hairline p-2.5"
                  >
                    <div className="grid gap-0.5">
                      <span className="font-medium text-ink-primary">
                        {belief.label} ({belief.effect})
                      </span>
                      <span className="text-muted-foreground">
                        {belief.matcherKind}: {belief.pattern}
                      </span>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === belief.id}
                        onClick={() => void handleToggleBelief(belief)}
                      >
                        {belief.active ? uiText('Pause') : uiText('Resume')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyId === belief.id}
                        onClick={() => void handleRemoveBelief(belief.id)}
                      >
                        {uiText('Remove')}
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </section>

            <section className="grid gap-2">
              <h3 className="font-semibold text-ink-primary">{uiText('Dark code coverage')}</h3>
              {darkCodeReports.length === 0 ? (
                <p className="text-muted-foreground">
                  {uiText('No dark code coverage reports recorded yet.')}
                </p>
              ) : (
                darkCodeReports.map((report) => (
                  <div
                    key={report.id}
                    className="grid gap-1 rounded-md border border-border-hairline p-2.5"
                  >
                    <div className="font-medium text-ink-primary">
                      {report.scope}: {summarizeDarkCodeBadge(report)}
                    </div>
                    <div className="text-muted-foreground">{report.honestStatus}</div>
                  </div>
                ))
              )}
            </section>
          </div>
        )}
      </ReadStatus>
    </div>
  )
}
