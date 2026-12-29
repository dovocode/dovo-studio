import { Info, Play, RotateCw, Square } from 'lucide-react'
import { useConfirmation } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Badge, Button, Popover } from '@dovo/studio-ui'
import {
  botComputerGauges,
  botComputerIdle,
  formatRemaining,
  phaseLabels,
  resolutionLabel,
  type BotComputerPhase,
} from './model'
import { useSecondClock, type BotComputer } from './use-bot-computer'

const phaseVariant = {
  stopped: 'secondary',
  building: 'info',
  running: 'success',
  controlled: 'warning',
} satisfies Record<BotComputerPhase, 'secondary' | 'info' | 'success' | 'warning'>

/** Badge, Start or Stop and Restart, idle time and gauges. Older computers show nothing. */
export function BotComputerBar({
  computer,
  compact = false,
}: {
  computer: BotComputer
  /** Leave out idle time and gauges where space is short. */
  compact?: boolean
}) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation()
  const { phase, busy, connected, status } = computer
  if (!computer.supported) return null
  const blocked = !connected || !!busy || phase === 'building'
  const interrupt = async (action: 'stop' | 'restart') => {
    const confirmed = await confirm({
      title: uiText(action === 'stop' ? 'Stop the Bot computer?' : 'Restart the Bot computer?'),
      description: uiText(
        'Open apps close and unsaved work in them is lost. Files and the Chrome profile stay.',
      ),
      confirmLabel: uiText(action === 'stop' ? 'Stop' : 'Restart'),
    })
    if (confirmed) await computer.control(action)
  }
  return (
    <div
      role="group"
      aria-label={uiText('Bot computer state')}
      className="flex min-w-0 flex-wrap items-center gap-1.5"
    >
      <Badge role="status" variant={phaseVariant[phase]}>
        {uiText(phaseLabels[phase])}
      </Badge>
      {!compact && <IdlePill computer={computer} />}
      {phase === 'stopped' || (phase === 'building' && !status?.running) ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={blocked}
          onClick={() => void computer.control('start')}
        >
          <Play aria-hidden="true" className="size-3.5" />
          {uiText(phase === 'building' ? 'Starting…' : 'Start desktop')}
        </Button>
      ) : (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={blocked}
            onClick={() => void interrupt('stop')}
          >
            <Square aria-hidden="true" className="size-3.5" />
            {uiText('Stop')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={blocked}
            onClick={() => void interrupt('restart')}
          >
            <RotateCw aria-hidden="true" className="size-3.5" />
            {uiText('Restart')}
          </Button>
        </>
      )}
      {!compact && <GaugesPopover computer={computer} />}
    </div>
  )
}

function IdlePill({ computer }: { computer: BotComputer }) {
  const uiText = useInterfaceText()
  const { status, readAt, busy, connected } = computer
  const counting = !!status?.running && !!status.idleDeadlineAt && !status.viewerConnected
  const now = useSecondClock(counting)
  if (!status) return null
  const idle = botComputerIdle(status, readAt, now)
  if (idle.kind === 'none') return null
  const value0 = formatRemaining(idle.remainingMs)
  return (
    <span
      data-idle={idle.kind}
      className="inline-flex items-center gap-1 rounded-full border border-border/70 px-2 py-0.5 text-micro text-muted-foreground tabular-nums"
    >
      {idle.kind === 'counting'
        ? uiText('Sleeps in {value0}', { value0 })
        : uiText('Stays awake while in use · {value0} left after', { value0 })}
      <button
        type="button"
        disabled={!connected || !!busy}
        className="font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
        onClick={() => void computer.control('extend-idle', { extraMinutes: 10 })}
      >
        {uiText('Extend +10m')}
      </button>
    </span>
  )
}

function GaugesPopover({ computer }: { computer: BotComputer }) {
  const uiText = useInterfaceText()
  const { status } = computer
  if (!status?.running) return null
  const gauges = botComputerGauges(status)
  const facts = [
    ...gauges.map((gauge) => ({ ...gauge, label: uiText(gauge.label) })),
    ...(status.resolution
      ? [
          {
            id: 'resolution',
            label: uiText('Resolution'),
            value: resolutionLabel(status.resolution),
          },
        ]
      : []),
    ...(status.imageBuiltAt
      ? [
          {
            id: 'image',
            label: uiText('Image built'),
            value: new Date(status.imageBuiltAt).toLocaleDateString(),
          },
        ]
      : []),
  ]
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label={uiText('Bot computer details')}
        >
          <Info aria-hidden="true" className="size-3.5" />
        </Button>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={6}
        className="studio-menu-surface z-50 w-60 rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-3 text-xs"
      >
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          {facts.map((fact) => (
            <div key={fact.id} className="contents">
              <dt className="text-muted-foreground">{fact.label}</dt>
              <dd className="text-right font-medium tabular-nums">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </Popover.Content>
    </Popover.Root>
  )
}

/** Keeps the newest build lines in view. */
export function BotComputerLog({ computer }: { computer: BotComputer }) {
  const uiText = useInterfaceText()
  const { error, logs } = computer
  return (
    <>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {logs.length > 0 && (
        <details open={computer.phase === 'building'} className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {uiText('Build log · {value0} lines', { value0: logs.length })}
          </summary>
          <div className="mt-1 flex max-h-40 flex-col-reverse overflow-y-auto rounded-md border border-border/70 bg-muted/30">
            <pre className="whitespace-pre-wrap break-all p-2 font-mono text-micro">
              {logs.join('\n')}
            </pre>
          </div>
        </details>
      )}
    </>
  )
}
