import { useEffect, useState } from 'react'
import { ShieldCheck, ShieldOff, X } from 'lucide-react'
import type { CapabilityLease } from '@dovo/protocol'
import { subscribeClock } from '@dovo/studio-core/clock'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Badge } from '../components/ui/badge'
import { formatCountdown, leaseState } from './lease-state'

/** Re-render once per second only while a lease still counts down. */
function useCountdownNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    return subscribeClock(1000, () => setNow(Date.now()))
  }, [active])
  return now
}

export function CapabilityLeaseBadge({
  lease,
  onRevoke,
  busy = false,
  now: fixedNow,
}: {
  lease: Pick<CapabilityLease, 'label' | 'expiresAt' | 'revokedAt'>
  /** Leave out where this device cannot revoke. */
  onRevoke?: () => void
  busy?: boolean
  now?: number
}) {
  const uiText = useInterfaceText()
  const clock = useCountdownNow(fixedNow === undefined && !lease.revokedAt)
  const state = leaseState(lease, fixedNow ?? clock)
  if (state.kind !== 'active')
    return (
      <Badge variant="secondary" data-lease={state.kind}>
        <ShieldOff aria-hidden="true" className="size-3" />
        <span className="max-w-48 truncate">{lease.label}</span>
        {uiText(state.kind === 'revoked' ? 'Revoked' : 'Expired')}
      </Badge>
    )
  const value0 = formatCountdown(state.remainingMs)
  return (
    <Badge variant={state.endingSoon ? 'warning' : 'info'} data-lease="active">
      <ShieldCheck aria-hidden="true" className="size-3" />
      <span className="max-w-48 truncate">{lease.label}</span>
      <span role="timer" aria-label={uiText('{value0} left', { value0 })} className="tabular-nums">
        {value0}
      </span>
      {onRevoke && (
        <button
          type="button"
          disabled={busy}
          onClick={onRevoke}
          aria-label={uiText('Revoke {value0}', { value0: lease.label })}
          className="-mr-1 inline-flex min-h-5 items-center gap-0.5 rounded-full px-1 font-semibold hover:bg-control-hover focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
        >
          <X aria-hidden="true" className="size-3" />
          {uiText('Revoke')}
        </button>
      )}
    </Badge>
  )
}
