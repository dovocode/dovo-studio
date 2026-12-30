import { useState } from 'react'
import { fleetFeatureAccess } from '@dovo/studio-core/fleet-capabilities'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient } from '@dovo/studio-core/use-fleet'
import { Button } from '@dovo/studio-ui'
import { ProofLedgerBadge } from '@dovo/studio-ui/proof-badge'
import { readTurnProof, signTurnProof, type TurnProof as Proof } from './turn-proof-model'

/** Reads nothing until someone asks, so a long thread stays fast. */
export function TurnProof({ taskId, treeOid }: { taskId: string; treeOid: string }) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const [proof, setProof] = useState<Proof>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!fleetFeatureAccess(client.snapshot, 'proof-ledger', uiText).available) return null

  const run = async (read: () => Promise<Proof>) => {
    setBusy(true)
    setError('')
    try {
      setProof(await read())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const signable = proof?.kind === 'signable' ? proof.commitSha : undefined
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2 border-t border-border/70 pt-1.5 text-micro">
      {proof && <TurnProofStatus proof={proof} />}
      <Button
        size="sm"
        variant="ghost"
        className="h-6 px-2 text-micro"
        disabled={busy || !client.connected}
        onClick={() => void run(() => readTurnProof(client, taskId, treeOid))}
      >
        {uiText('Verify proof')}
      </Button>
      {signable && (
        <Button
          size="sm"
          variant="outline"
          className="h-6 px-2 text-micro"
          disabled={busy || !client.connected}
          onClick={() => void run(() => signTurnProof(client, taskId, treeOid, signable))}
        >
          {uiText('Sign proof')} <code>{signable.slice(0, 7)}</code>
        </Button>
      )}
      {error && (
        <p role="alert" className="min-w-0 basis-full break-words text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

export function TurnProofStatus({ proof }: { proof: Proof }) {
  const uiText = useInterfaceText()
  if (proof.kind === 'signed')
    return (
      <>
        <ProofLedgerBadge verification={proof.verification} />
        {!proof.verification.valid && (
          <span className="text-destructive">{proof.verification.reason}</span>
        )}
      </>
    )
  const text = {
    signable: uiText('No signed proof covers this turn.'),
    uncommitted: uiText(
      'No signed proof covers this turn. Commit the changes before you sign them.',
    ),
    'read-only': uiText('No signed proof covers this turn. Update this computer to sign it here.'),
  }
  return (
    <p role="status" className="text-muted-foreground">
      {text[proof.kind]}
    </p>
  )
}
