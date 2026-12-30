import type { RuntimeSnapshot, Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { botCapabilities, type Capability, type CapabilityTarget } from './capabilities'
import { useNow } from './use-now'

const tones = {
  on: 'text-foreground',
  off: 'text-muted-foreground',
  attention: 'text-status-warning',
} satisfies Record<Capability['state'], string>

/** One row of saved Bot settings. Each fact opens the place that changes it. */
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
    <div
      role="group"
      aria-label={uiText('Bot capabilities')}
      className="-ml-1 flex flex-wrap items-center gap-x-1"
    >
      {botCapabilities(task, snapshot, now).map((item) => (
        <button
          key={item.id}
          type="button"
          data-capability={item.id}
          data-state={item.state}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[var(--radius-control)] px-1.5 text-xs text-muted-foreground transition-colors hover:bg-control-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => onOpen(item.target)}
        >
          {uiText(item.label)}
          <span className={`font-medium tabular-nums ${tones[item.state]}`}>
            {uiText(item.value)}
          </span>
        </button>
      ))}
    </div>
  )
}
