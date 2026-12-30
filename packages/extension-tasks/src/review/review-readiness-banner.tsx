import { CircleAlert, CircleCheck, CircleDashed, CircleX, type LucideIcon } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { ReviewReadiness, ReviewReadinessTone } from '@dovo/studio-core/review-readiness'
import { useFleetClient } from '@dovo/studio-core/use-fleet'
import { Button } from '@dovo/studio-ui'
import { signCommitProof } from './commit-proof-model'
import { useFleetAction } from './tools/use-fleet-action'

const tones = {
  ready: {
    Icon: CircleCheck,
    icon: 'text-status-success',
    edge: 'border-l-status-success',
  },
  warning: {
    Icon: CircleAlert,
    icon: 'text-status-warning',
    edge: 'border-l-status-warning',
  },
  danger: {
    Icon: CircleX,
    icon: 'text-status-danger',
    edge: 'border-l-status-danger',
  },
  neutral: {
    Icon: CircleDashed,
    icon: 'text-ink-tertiary',
    edge: 'border-l-border-hairline',
  },
} satisfies Record<ReviewReadinessTone, { Icon: LucideIcon; icon: string; edge: string }>

const actionButton = 'h-7 shrink-0 px-2.5 text-xs'

type Step = { disabled?: boolean; run: () => void }

export type ReadinessSteps = {
  viewFindings: Step
  runReview: Step
  approve: Step
  fixFindings: Step
  /** Absent when no command failed, or where no message can be written. */
  fixChecks?: Step
}

export function readinessAction(
  nextAction: ReviewReadiness['nextAction'],
  { viewFindings, runReview, approve, fixFindings, fixChecks }: ReadinessSteps,
): (Step & { label: string }) | undefined {
  switch (nextAction) {
    case 'view-findings':
      return { label: 'View findings', ...viewFindings }
    case 'fix-findings':
      return { label: 'Ask author to fix', ...fixFindings }
    case 'inspect-failed-checks':
      return fixChecks && { label: 'Ask author to fix', ...fixChecks }
    case 'run-review':
      return { label: 'Run review', ...runReview }
    case 'approve':
      return { label: 'Approve', ...approve }
    // Signing has its own button, because it reports its own progress and error.
    case 'sign-proof':
    case 'none':
      return undefined
  }
}

/** The state of the review, and the one step that moves it forward. */
export function ReviewReadinessBanner({
  taskId,
  readiness: { tone, headline, detail, nextAction },
  steps,
  onSigned,
}: {
  taskId: string
  readiness: ReviewReadiness
  steps: ReadinessSteps
  onSigned: () => void
}) {
  const uiText = useInterfaceText()
  const { Icon, icon, edge } = tones[tone]
  const action = readinessAction(nextAction, steps)
  return (
    <section
      aria-label={uiText('Review readiness')}
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-l-2 py-2 pl-3 ${edge}`}
    >
      <Icon aria-hidden="true" className={`size-4 shrink-0 ${icon}`} />
      <div role="status" className="min-w-0 flex-1 basis-40">
        <p className="font-medium text-ink-primary">{headline}</p>
        <p className="line-clamp-2 break-words text-ink-secondary">{detail}</p>
      </div>
      {nextAction === 'sign-proof' && <SignProofAction taskId={taskId} onSigned={onSigned} />}
      {action && (
        <Button
          size="sm"
          variant="outline"
          className={actionButton}
          disabled={action.disabled}
          onClick={action.run}
        >
          {uiText(action.label)}
        </Button>
      )}
    </section>
  )
}

function SignProofAction({ taskId, onSigned }: { taskId: string; onSigned: () => void }) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const { busy, error, run } = useFleetAction()
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className={actionButton}
        disabled={busy || !client.connected}
        onClick={() =>
          void run(
            async () => ({ status: 'ready', data: await signCommitProof(client, taskId) }),
            onSigned,
          )
        }
      >
        {uiText('Sign proof')}
      </Button>
      {error && (
        <p role="alert" className="basis-full break-words text-status-danger">
          {error}
        </p>
      )}
    </>
  )
}
