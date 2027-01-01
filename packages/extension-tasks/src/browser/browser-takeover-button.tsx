import { useEffect, useState } from 'react'
import { Schema } from 'effect'
import { Button } from '@dovo/studio-ui'
export { PortForwardToggle } from './port-forward'

/** One-click Take control / Hand back toggle on agent-driven browser tabs.
 * Reflects live runtime takeover state when provided so any paired device can hand control back. */
export function BrowserTakeoverButton({
  resourceId,
  supported,
  active: externalActive,
  request,
}: {
  resourceId: string
  supported?: boolean
  active?: boolean
  request: <A, I>(path: string, body: unknown, schema: Schema.Codec<A, I>) => Promise<A>
}) {
  const [active, setActive] = useState(Boolean(externalActive))
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (externalActive !== undefined) setActive(externalActive)
  }, [externalActive])
  if (!supported) return null

  return (
    <Button
      type="button"
      size="sm"
      variant={active ? 'default' : 'outline'}
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          const next = !active
          await request(
            '/api/previews/browser/takeover/set',
            {
              resourceId,
              active: next,
              ...(next ? { reason: 'Human interaction' } : {}),
            },
            Schema.Unknown,
          )
          setActive(next)
        } finally {
          setBusy(false)
        }
      }}
    >
      {active ? 'Hand back to agent' : 'Take control'}
    </Button>
  )
}
