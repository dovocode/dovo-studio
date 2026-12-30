import { useState } from 'react'
import type { DarkCodeReport, DistinguishingWitness, MeshwareChannel } from '@dovo/protocol'
import {
  attachWitnessToMeshwareChannel,
  compileWitnessChoice,
  listMeshwareChannels,
  listSovereigntyState,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import {
  Button,
  FormField,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import { ReadStatus } from './read-status'
import { useFleetAction } from './use-fleet-action'

/** A check must read a field, so it can fail when the shared data breaks the chosen behavior. */
export const meaningfulCheck = (code: string) =>
  /\b(?:state|op|nextState)\s*(?:\?\.|\.|\[)/.test(code.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""'))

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
  return `${report.coveredBranches}/${report.totalBranches} branches covered (${report.uncoveredBranches} untested)`
}

/** Inputs on which two approaches differ, and the code that no test runs. */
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
  const { busy, error, run } = useFleetAction()
  const canShareChecks = client.snapshot?.proofCarryingProtocolsSupported === true
  const state = useFleetRead(
    'counterfactual-sovereignty',
    taskId,
    (fleet) => listSovereigntyState(fleet, { taskId }),
    { revision },
  )
  const meshware = useFleetRead('meshware', taskId, listMeshwareChannels, {
    active: canShareChecks,
    revision,
  })
  const channels = canShareChecks ? (meshware.data?.channels ?? []) : []
  const disabled = busy || !client.connected
  return (
    <div className="grid gap-4 text-xs">
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      <ReadStatus state={state}>
        {({ witnesses, darkCodeReports }) => (
          <>
            <section className="grid gap-2">
              <h3 className="font-semibold text-ink-primary">{uiText('Different results')}</h3>
              {witnesses.length === 0 && (
                <p className="text-muted-foreground">
                  {uiText(
                    'No input gives different results between approaches in this thread yet.',
                  )}
                </p>
              )}
              {witnesses.map((witness) => (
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
                    {(
                      [
                        [witness.leftCandidateId, 'Prefer left'],
                        [witness.rightCandidateId, 'Prefer right'],
                      ] as const
                    ).map(([candidateId, label]) => (
                      <Button
                        key={label}
                        size="sm"
                        variant={witness.chosenCandidateId === candidateId ? 'default' : 'outline'}
                        aria-pressed={witness.chosenCandidateId === candidateId}
                        disabled={disabled}
                        onClick={() =>
                          void run(
                            () => compileWitnessChoice(client, taskId, witness.id, candidateId),
                            state.reload,
                          )
                        }
                      >
                        {uiText(label)}
                      </Button>
                    ))}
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
                  {channels.length > 0 && (
                    <SharedCheck witness={witness} channels={channels} onSaved={meshware.reload} />
                  )}
                </div>
              ))}
            </section>
            <section className="grid gap-2">
              <h3 className="font-semibold text-ink-primary">{uiText('Untested branches')}</h3>
              {darkCodeReports.length === 0 && (
                <p className="text-muted-foreground">
                  {uiText('No branch coverage recorded yet.')}
                </p>
              )}
              {darkCodeReports.map((report) => (
                <div
                  key={report.id}
                  className="grid gap-1 rounded-md border border-border-hairline p-2.5"
                >
                  <div className="font-medium text-ink-primary">
                    {report.scope}: {summarizeDarkCodeBadge(report)}
                  </div>
                  <div className="text-muted-foreground">{report.honestStatus}</div>
                </div>
              ))}
            </section>
          </>
        )}
      </ReadStatus>
    </div>
  )
}

/** Peers run this check on shared data, so a person picks the channel and writes the rule. */
function SharedCheck({
  witness,
  channels,
  onSaved,
}: {
  witness: DistinguishingWitness
  channels: readonly Pick<MeshwareChannel, 'id' | 'name'>[]
  onSaved: () => void
}) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const { busy, error, run } = useFleetAction()
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState('')
  const [checkCode, setCheckCode] = useState('')
  const [savedVersion, setSavedVersion] = useState<number>()
  const channelId = channels.some(({ id }) => id === picked) ? picked : ''
  const ready = !!channelId && meaningfulCheck(checkCode) && !busy && client.connected
  if (!open)
    return (
      <Button
        size="sm"
        variant="ghost"
        className="justify-self-start"
        onClick={() => setOpen(true)}
      >
        {uiText('Add a check to a shared channel')}
      </Button>
    )
  return (
    <form
      className="grid gap-2 border-t border-border-hairline pt-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready) return
        setSavedVersion(undefined)
        void run(
          () =>
            attachWitnessToMeshwareChannel(client, {
              channelId,
              witnessId: witness.id,
              label: `${witness.leftCandidateId} vs ${witness.rightCandidateId}`,
              checkCode: checkCode.trim(),
            }),
          ({ kernel }) => {
            setSavedVersion(kernel.version)
            onSaved()
          },
        )
      }}
    >
      <FormField label={uiText('Shared channel')}>
        <Select value={channelId} onValueChange={setPicked}>
          <SelectTrigger aria-label={uiText('Shared channel')}>
            <SelectValue placeholder={uiText('Choose a channel')} />
          </SelectTrigger>
          <SelectContent>
            {channels.map(({ id, name }) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <FormField label={uiText('Check expression')}>
        <Input
          className="font-mono"
          placeholder="nextState.total >= 0"
          maxLength={1024}
          autoCapitalize="none"
          spellCheck={false}
          value={checkCode}
          onChange={(event) => setCheckCode(event.target.value)}
        />
      </FormField>
      <p className="text-muted-foreground">
        {uiText(
          'Read a field of state, op or nextState. The channel refuses a change when this is false.',
        )}
      </p>
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      {savedVersion !== undefined && (
        <p role="status" className="text-muted-foreground">
          {uiText('Added the check to channel version {version}.', { version: savedVersion })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="outline" disabled={!ready}>
          {uiText('Add check')}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {uiText('Close')}
        </Button>
      </div>
    </form>
  )
}
