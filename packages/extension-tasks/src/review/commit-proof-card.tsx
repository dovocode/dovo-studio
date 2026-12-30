import { useState } from 'react'
import type { TaskReviewSummary } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient } from '@dovo/studio-core/use-fleet'
import { Button } from '@dovo/studio-ui'
import {
  readCommitProof,
  signCommitProof,
  summaryProof,
  type CommitProof,
} from './commit-proof-model'
import { useFleetAction } from './tools/use-fleet-action'

const statuses = {
  verified: { label: 'Verified', text: 'text-status-success', edge: 'border-l-status-success' },
  failed: { label: 'Failed', text: 'text-status-danger', edge: 'border-l-status-danger' },
  stale: { label: 'Stale', text: 'text-status-warning', edge: 'border-l-status-warning' },
  not_run: { label: 'Not run', text: 'text-ink-tertiary', edge: 'border-l-border-hairline' },
} as const satisfies Record<CommitProof['status'], unknown>

/** The signed check results of the newest commit. Give it a new key when the report changes. */
export function CommitProofCard({
  taskId,
  summary,
  onRefresh,
}: {
  taskId: string
  summary?: TaskReviewSummary
  onRefresh: () => void
}) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const { busy, error, run } = useFleetAction()
  const [checked, setChecked] = useState<CommitProof>()
  const proof = checked ?? (summary && summaryProof(summary))
  const status = statuses[proof?.status ?? 'not_run']
  const canCheck = client.snapshot?.proofIdentityResolutionSupported === true
  const disabled = busy || !client.connected
  const check = (request: () => Promise<CommitProof>) =>
    void run(
      async () => ({ status: 'ready' as const, data: await request() }),
      (next) => {
        setChecked(next)
        onRefresh()
      },
    )
  return (
    <section
      aria-label={uiText('Commit proof')}
      className={`grid gap-1 border-l-2 py-2 pl-3 ${status.edge}`}
    >
      <div className="flex min-h-7 flex-wrap items-center gap-2">
        <h3 className="font-medium text-ink-primary">{uiText('Commit proof')}</h3>
        <span className={status.text}>{uiText(status.label)}</span>
        {proof?.commitSha && (
          <code className="font-mono text-micro text-ink-tertiary">
            {proof.commitSha.slice(0, 8)}
          </code>
        )}
        {canCheck && (
          <div className="ml-auto flex gap-1">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              disabled={disabled}
              onClick={() => check(() => readCommitProof(client, taskId, { previous: proof }))}
            >
              {uiText('Verify')}
            </Button>
            {(!proof || proof.status === 'not_run') && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                disabled={disabled}
                onClick={() => check(() => signCommitProof(client, taskId, checked?.commitSha))}
              >
                {uiText('Sign')}
              </Button>
            )}
          </div>
        )}
      </div>
      {proof?.reason && <p className="break-words text-status-danger">{proof.reason}</p>}
      {proof?.status === 'stale' && (
        <p className="text-ink-secondary">
          {uiText(
            'Files changed after this commit was signed. Commit them and run the checks, then sign the new commit.',
          )}
        </p>
      )}
      {!canCheck && (
        <p className="text-ink-secondary">
          {uiText('Update this computer to verify or sign a commit here.')}
        </p>
      )}
      {error && (
        <p role="alert" className="break-words text-status-danger">
          {error}
        </p>
      )}
    </section>
  )
}
