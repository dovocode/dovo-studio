import { CalendarClock, Compass, Monitor, Users, Wallet, type LucideIcon } from 'lucide-react'
import type { RuntimeSnapshot, Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { botCapabilities, type CapabilityId, type CapabilityTarget } from './capabilities'
import { useNow } from './use-now'

const icons = {
  desktop: Monitor,
  mode: Compass,
  wakeups: CalendarClock,
  budget: Wallet,
  rooms: Users,
} satisfies Record<CapabilityId, LucideIcon>

const tones = {
  on: 'border-border bg-secondary text-secondary-foreground',
  off: 'border-dashed border-border text-muted-foreground',
  attention: 'border-status-warning-border bg-status-warning-soft text-status-warning',
}

/** One row of saved Bot settings. Each pill opens the place that changes it. */
export function BotCapabilityBar({
  task,
  snapshot,
  onOpen,
}: {
  task: Task
  snapshot: RuntimeSnapshot | null
  onOpen: (target: CapabilityTarget) => void
}) {
  const uiText = useInterfaceText()
  const now = useNow(60_000)
  return (
    <div role="group" aria-label={uiText('Bot capabilities')} className="flex flex-wrap gap-1.5">
      {botCapabilities(task, snapshot, now).map((item) => {
        const Icon = icons[item.id]
        return (
          <button
            key={item.id}
            type="button"
            data-capability={item.id}
            data-state={item.state}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-micro transition-colors hover:border-foreground/30 focus-visible:outline-2 focus-visible:outline-ring ${tones[item.state]}`}
            onClick={() => onOpen(item.target)}
          >
            <Icon aria-hidden="true" className="size-3" />
            <span>{uiText(item.label)}</span>
            <span className="font-medium">{uiText(item.value)}</span>
          </button>
        )
      })}
    </div>
  )
}
