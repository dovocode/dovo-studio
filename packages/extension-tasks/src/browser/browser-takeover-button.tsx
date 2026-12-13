import { useState } from 'react'
import { Schema } from 'effect'
import { Button } from '@dovo/studio-ui'
export { PortForwardToggle } from './port-forward'

/** One-click Take control / Hand back toggle on agent-driven browser tabs. */
export function BrowserTakeoverButton({
  resourceId,
  supported,
  request,
}: {
  resourceId: string
  supported?: boolean
  request: <A, I>(path: string, body: unknown, schema: Schema.Decoder<A, I>) => Promise<A>
}) {
  const [active, setActive] = useState(false)
  const [busy, setBusy] = useState(false)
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
