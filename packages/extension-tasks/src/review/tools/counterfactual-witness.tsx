import { useState } from 'react'
import type {
  CompiledBelief,
  DarkCodeReport,
  DistinguishingWitness,
  EscrowSettlementReceipt,
  MeshwareChannel,
} from '@dovo/protocol'
import {
  attachWitnessToMeshwareChannel,
  bootstrapMilestoneEscrowChannel,
  compileWitnessChoice,
  confirmEscrowSettlement,
  issueMeshwarePeerGrant,
  listEscrowSettlements,
  listMeshwareChannels,
  listSovereigntyState,
  refundEscrowSettlement,
  removeCompiledBelief,
  revokeMeshwarePeerGrant,
  rollbackMeshwareKernel,
  toggleCompiledBelief,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import { Button } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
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

export function formatSettlementSummary(receipt: EscrowSettlementReceipt): string {
  const amount = (receipt.amountCents / 100).toFixed(2)
  return `${receipt.invoiceRef}: ${amount} ${receipt.currency} (${receipt.status})`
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
  const [issuedTokenBanner, setIssuedTokenBanner] = useState<{
    label: string
    token: string
  } | null>(null)
  const [meshStatusNote, setMeshStatusNote] = useState('')
  const state = useFleetRead(
    'counterfactual-sovereignty',
    taskId,
    (fleet) => listSovereigntyState(fleet, { taskId }),
    { revision },
  )
  const meshware = useFleetRead('meshware', taskId, (fleet) => listMeshwareChannels(fleet), {
    revision,
  })
  const settlements = useFleetRead(
    'proof-carrying-protocols',
    taskId,
    (fleet) => listEscrowSettlements(fleet),
    { revision },
  )
  const canUseProofProtocols = client.snapshot?.proofCarryingProtocolsSupported === true

  const reloadMeshware = () => {
    meshware.reload()
    settlements.reload()
  }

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

  const handleAttachWitnessToChannel = async (
    witness: DistinguishingWitness,
    channel: MeshwareChannel,
  ) => {
    setBusyId(`attach:${witness.id}`)
    setError('')
    setMeshStatusNote('')
    try {
      const result = await attachWitnessToMeshwareChannel(client, {
        channelId: channel.id,
        witnessId: witness.id,
        label: `${witness.leftCandidateId} vs ${witness.rightCandidateId}`,
        checkCode: 'nextState !== null && typeof nextState === "object"',
      })
      if (result.status === 'ready') {
        setMeshStatusNote(
          uiText('Compiled witness invariant into kernel v{value0}.', {
            value0: String(result.data.kernel.version),
          }),
        )
        reloadMeshware()
      } else {
        setError(result.message)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId(undefined)
    }
  }

  const handleCreateMilestoneEscrow = async () => {
    setBusyId('bootstrap-milestone')
    setError('')
    setMeshStatusNote('')
    try {
      const result = await bootstrapMilestoneEscrowChannel(client, {
        name: `Milestone Escrow ${taskId.slice(0, 8)}`,
        totalBudgetCents: 250_000,
        currency: 'EUR',
      })
      if (result.status === 'ready') {
        setMeshStatusNote(
          uiText('Created milestone escrow channel {value0}.', {
            value0: result.data.channel.name,
          }),
        )
        reloadMeshware()
      } else {
        setError(result.message)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId(undefined)
    }
  }

  const handleIssueGrant = async (channel: MeshwareChannel) => {
    const clientActor = channel.actorIds[1] ?? channel.actorIds[0] ?? 'client'
    const clientLens =
      channel.lenses.find((lens) => lens.id === 'client-lens')?.id ?? channel.lenses[0]?.id
    if (!clientLens) {
      setError(uiText('Add a schema lens before issuing a counterparty grant.'))
      return
    }
    setBusyId(`grant:${channel.id}`)
    setError('')
    try {
      const result = await issueMeshwarePeerGrant(client, {
        channelId: channel.id,
        actorId: clientActor,
        lensId: clientLens,
        label: `${channel.name} counterparty`,
        durationHours: 72,
      })
      if (result.status === 'ready') {
        setIssuedTokenBanner({
          label: result.data.grant.label,
          token: result.data.grantToken,
        })
        reloadMeshware()
      } else {
        setError(result.message)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId(undefined)
    }
  }

  const handleRevokeGrant = async (grantId: string) => {
    setBusyId(`revoke:${grantId}`)
    setError('')
    try {
      const result = await revokeMeshwarePeerGrant(client, grantId)
      if (result.status === 'ready') reloadMeshware()
      else setError(result.message)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId(undefined)
    }
  }

  const handleRollbackKernel = async (channelId: string) => {
    setBusyId(`rollback:${channelId}`)
    setError('')
    try {
      const result = await rollbackMeshwareKernel(client, channelId)
      if (result.status === 'ready') {
        setMeshStatusNote(
          uiText('Rolled channel back to kernel v{value0}.', {
            value0: String(result.data.kernel.version),
          }),
        )
        reloadMeshware()
      } else {
        setError(result.message)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId(undefined)
    }
  }

  const handleConfirmSettlement = async (receiptId: string) => {
    setBusyId(`confirm:${receiptId}`)
    setError('')
    try {
      const result = await confirmEscrowSettlement(client, receiptId)
      if (result.status === 'ready') reloadMeshware()
      else setError(result.message)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId(undefined)
    }
  }

  const handleRefundSettlement = async (receiptId: string) => {
    setBusyId(`refund:${receiptId}`)
    setError('')
    try {
      const result = await refundEscrowSettlement(client, receiptId)
      if (result.status === 'ready') reloadMeshware()
      else setError(result.message)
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

  const meshChannels = meshware.data?.channels ?? []
  const primaryChannel = meshChannels[0]
  const activeGrants = (meshware.data?.grants ?? []).filter((grant) => !grant.revokedAt)
  const settlementRows = settlements.data?.settlements ?? []

  return (
    <div className="grid gap-4">
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
      {meshStatusNote && (
        <p className="rounded-md border border-border-hairline bg-surface-inset/70 p-2 text-xs text-ink-primary">
          {meshStatusNote}
        </p>
      )}
      {issuedTokenBanner && (
        <div className="grid gap-1.5 rounded-md border border-border-hairline bg-surface-inset/70 p-2.5 text-xs">
          <div className="font-semibold text-ink-primary">
            {uiText('One-time counterparty grant token')} ({issuedTokenBanner.label})
          </div>
          <code className="break-all rounded bg-surface-inset/70 p-1.5 text-micro">
            {issuedTokenBanner.token}
          </code>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void copyTextToClipboard(issuedTokenBanner.token)}
            >
              {uiText('Copy token')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setIssuedTokenBanner(null)}>
              {uiText('Dismiss')}
            </Button>
          </div>
        </div>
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
                      {canUseProofProtocols && primaryChannel && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === `attach:${witness.id}`}
                          onClick={() => void handleAttachWitnessToChannel(witness, primaryChannel)}
                        >
                          {uiText('Compile into channel kernel')}
                        </Button>
                      )}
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

            {canUseProofProtocols && (
              <section className="grid gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold text-ink-primary">
                    {uiText('Milestone escrow and Meshware')}
                  </h3>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyId === 'bootstrap-milestone'}
                    onClick={() => void handleCreateMilestoneEscrow()}
                  >
                    {uiText('New milestone escrow')}
                  </Button>
                </div>
                {meshChannels.length > 0 ? (
                  meshChannels.slice(0, 4).map((channel) => (
                    <div
                      key={channel.id}
                      className="grid gap-1.5 rounded-md border border-border-hairline p-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-ink-primary">{channel.name}</span>
                        <span className="text-muted-foreground">
                          {channel.operationCount} {uiText('ops')} · {channel.lenses.length}{' '}
                          {uiText('lenses')}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === `grant:${channel.id}`}
                          onClick={() => void handleIssueGrant(channel)}
                        >
                          {uiText('Issue counterparty grant')}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busyId === `rollback:${channel.id}`}
                          onClick={() => void handleRollbackKernel(channel.id)}
                        >
                          {uiText('Roll back kernel')}
                        </Button>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-muted-foreground">
                    {uiText(
                      'Create a milestone escrow channel to share encrypted state with a client.',
                    )}
                  </p>
                )}

                {activeGrants.length > 0 && (
                  <div className="grid gap-1.5">
                    <div className="font-medium text-ink-primary">
                      {uiText('Active counterparty grants')}
                    </div>
                    {activeGrants.map((grant) => (
                      <div
                        key={grant.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-hairline p-2"
                      >
                        <span>
                          {grant.label} ({grant.actorId} / {grant.lensId})
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busyId === `revoke:${grant.id}`}
                          onClick={() => void handleRevokeGrant(grant.id)}
                        >
                          {uiText('Revoke')}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}

                {settlementRows.length > 0 && (
                  <div className="grid gap-1.5">
                    <div className="font-medium text-ink-primary">
                      {uiText('Conserved escrow settlements')}
                    </div>
                    {settlementRows.slice(0, 5).map((receipt) => (
                      <div
                        key={receipt.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-hairline p-2"
                      >
                        <span>{formatSettlementSummary(receipt)}</span>
                        <div className="flex gap-1.5">
                          {receipt.status === 'prepared' && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId === `confirm:${receipt.id}`}
                              onClick={() => void handleConfirmSettlement(receipt.id)}
                            >
                              {uiText('Confirm')}
                            </Button>
                          )}
                          {receipt.status !== 'refunded' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busyId === `refund:${receipt.id}`}
                              onClick={() => void handleRefundSettlement(receipt.id)}
                            >
                              {uiText('Refund')}
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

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
