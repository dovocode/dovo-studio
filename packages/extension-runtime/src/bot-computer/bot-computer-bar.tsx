import { useState, type ReactNode } from 'react'
import { ChevronDown, Copy, Info, Play, RotateCw, Square } from 'lucide-react'
import { useConfirmation } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Popover } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  BOT_COMPUTER_EXTEND_MINUTES,
  botComputerGauges,
  botComputerGaugeWarning,
  botComputerIdle,
  filterBotComputerErrorLogs,
  formatRemaining,
  phaseLabels,
  resolutionLabel,
  type BotComputerPhase,
} from './model'
import { useSecondClock, type BotComputer } from './use-bot-computer'

const phaseDot = {
  stopped: 'bg-ink-tertiary',
  building: 'bg-status-info',
  running: 'bg-status-success',
  controlled: 'bg-status-warning',
} satisfies Record<BotComputerPhase, string>

/** Status dot, compact state text, ghost lifecycle controls and optional trailing toolbar items. */
export function BotComputerBar({
  computer,
  compact = false,
  trailing,
}: {
  computer: BotComputer
  /** Leave out idle time and gauges where space is short. */
  compact?: boolean
  trailing?: ReactNode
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
      className="flex h-7.5 min-w-0 flex-1 items-center justify-between gap-2 text-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span role="status" className="inline-flex min-w-0 items-center gap-1.5 font-medium">
          <span
            aria-hidden="true"
            className={`size-1.5 shrink-0 rounded-full ${phaseDot[phase]}`}
          />
          <span className="truncate">{uiText(phaseLabels[phase])}</span>
        </span>
        {!compact && <IdlePill computer={computer} />}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {phase === 'stopped' || (phase === 'building' && !status?.running) ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={blocked}
            onClick={() => void computer.control('start')}
          >
            <Play aria-hidden="true" className="size-3" />
            {uiText(phase === 'building' ? 'Starting…' : 'Start desktop')}
          </Button>
        ) : (
          <>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={blocked}
              onClick={() => void interrupt('stop')}
            >
              <Square aria-hidden="true" className="size-3" />
              {uiText('Stop')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={blocked}
              onClick={() => void interrupt('restart')}
            >
              <RotateCw aria-hidden="true" className="size-3" />
              {uiText('Restart')}
            </Button>
          </>
        )}
        {trailing}
        {!compact && <GaugesPopover computer={computer} />}
      </div>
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
      className="inline-flex min-w-0 items-center gap-1.5 truncate text-micro text-muted-foreground tabular-nums"
    >
      <span aria-hidden="true">·</span>
      <span className="truncate">
        {idle.kind === 'counting'
          ? uiText('Sleeps in {value0}', { value0 })
          : uiText('Stays awake while in use · {value0} left after', { value0 })}
      </span>
      <span
        className="inline-flex shrink-0 items-center gap-1"
        role="group"
        aria-label={uiText('Extend idle timeout')}
      >
        {BOT_COMPUTER_EXTEND_MINUTES.map((minutes) => (
          <button
            key={minutes}
            type="button"
            disabled={!connected || !!busy}
            className="shrink-0 font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
            onClick={() => void computer.control('extend-idle', { extraMinutes: minutes })}
          >
            {minutes === 60 ? '+1h' : `+${minutes}m`}
          </button>
        ))}
      </span>
    </span>
  )
}

function GaugesPopover({ computer }: { computer: BotComputer }) {
  const uiText = useInterfaceText()
  const { status } = computer
  if (!status?.running) return null
  const gauges = botComputerGauges(status)
  const warning = botComputerGaugeWarning(status)
  const facts = [
    ...gauges.map((gauge) => ({
      ...gauge,
      label: uiText(gauge.label),
      high: warning.highIds.includes(gauge.id),
    })),
    ...(status.resolution
      ? [
          {
            id: 'resolution',
            label: uiText('Resolution'),
            value: resolutionLabel(status.resolution),
            high: false,
          },
        ]
      : []),
    ...(status.imageBuiltAt
      ? [
          {
            id: 'image',
            label: uiText('Image built'),
            value: new Date(status.imageBuiltAt).toLocaleDateString(),
            high: false,
          },
        ]
      : []),
  ]
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          className="relative"
          title={warning.reasons.length ? warning.reasons.join(' · ') : undefined}
          aria-label={
            warning.level !== 'normal'
              ? `${uiText('Bot computer details')} (${warning.reasons.join(', ')})`
              : uiText('Bot computer details')
          }
        >
          <Info aria-hidden="true" className="size-3.5" />
          {warning.level !== 'normal' && (
            <span
              aria-hidden="true"
              className={`absolute right-0.5 top-0.5 size-1.5 rounded-full ${
                warning.level === 'critical' ? 'bg-destructive' : 'bg-status-warning'
              }`}
            />
          )}
        </Button>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={6}
        className="studio-menu-surface z-50 max-h-[var(--available-height)] w-60 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline p-3 text-xs"
      >
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          {facts.map((fact) => (
            <div key={fact.id} className="contents">
              <dt className="text-muted-foreground">{fact.label}</dt>
              <dd
                className={`text-right font-medium tabular-nums ${
                  fact.high
                    ? warning.level === 'critical'
                      ? 'text-destructive'
                      : 'text-status-warning'
                    : ''
                }`}
              >
                {fact.value}
              </dd>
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
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [copied, setCopied] = useState(false)
  const errorLogs = filterBotComputerErrorLogs(logs)
  const visibleLogs = errorsOnly ? errorLogs : logs
  return (
    <>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {logs.length > 0 && (
        <details open={computer.phase === 'building'} className="studio-disclosure text-xs">
          <summary className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronDown aria-hidden="true" />
            <span>{uiText('Build log · {value0} lines', { value0: logs.length })}</span>
          </summary>
          <div className="mb-1.5 mt-1 flex flex-wrap items-center justify-end gap-1.5">
            <Button
              type="button"
              size="xs"
              variant={errorsOnly ? 'secondary' : 'ghost'}
              aria-pressed={errorsOnly}
              onClick={() => setErrorsOnly((prev) => !prev)}
            >
              {uiText('Errors only')} ({errorLogs.length})
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                void copyTextToClipboard(visibleLogs.join('\n'))
                  .then(() => {
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1600)
                  })
                  .catch(() => {})
              }}
            >
              <Copy aria-hidden="true" className="mr-1 size-3" />
              {copied ? uiText('Copied') : uiText('Copy log')}
            </Button>
          </div>
          <div className="flex max-h-[min(12rem,30dvh)] flex-col-reverse overflow-y-auto overscroll-contain rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset">
            <pre className="whitespace-pre-wrap break-all p-2 font-mono text-micro">
              {visibleLogs.length > 0
                ? visibleLogs.join('\n')
                : uiText('No error lines in build log.')}
            </pre>
          </div>
        </details>
      )}
    </>
  )
}
