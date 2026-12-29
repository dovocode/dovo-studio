import { BadgeCheck, ShieldAlert, ShieldQuestion } from 'lucide-react'
import type { ProofVerification } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Badge } from '../components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip'

export type ProofBadgeState = 'verified' | 'checks-failed' | 'unverified'

/** A valid signature over failed checks proves the failure. It must not read as verified work. */
export function proofBadgeState(verification: ProofVerification): ProofBadgeState {
  if (!verification.valid) return 'unverified'
  return verification.failed > 0 || !verification.checks ? 'checks-failed' : 'verified'
}

const presentation = {
  verified: { variant: 'success', icon: BadgeCheck },
  'checks-failed': { variant: 'warning', icon: ShieldAlert },
  unverified: { variant: 'outline', icon: ShieldQuestion },
} as const

export function ProofLedgerBadge({ verification }: { verification: ProofVerification }) {
  const uiText = useInterfaceText()
  const state = proofBadgeState(verification)
  const { variant, icon: Icon } = presentation[state]
  const label = !verification.valid
    ? uiText('No valid proof')
    : state === 'verified'
      ? uiText('Signed proof · {value0} checks', { value0: verification.checks })
      : verification.checks
        ? uiText('Signed · {value0} of {value1} checks failed', {
            value0: verification.failed,
            value1: verification.checks,
          })
        : uiText('Signed without checks')
  const detail = verification.valid
    ? uiText('Commit {value0} matches its signature.', {
        value0: verification.commitSha.slice(0, 7),
      })
    : verification.reason
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-proof={state}
          aria-label={`${label}. ${detail}`}
          className="rounded-full focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Badge variant={variant}>
            <Icon aria-hidden="true" className="size-3" />
            {label}
          </Badge>
        </button>
      </TooltipTrigger>
      <TooltipContent>{detail}</TooltipContent>
    </Tooltip>
  )
}
