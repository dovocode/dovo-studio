import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { TerminalInfo } from '@dovo/protocol'
import { cn } from '@dovo/studio-ui'
import {
  hearBells,
  mostUrgentCue,
  terminalCue,
  type HeardBells,
  type TerminalCue,
} from './terminal-liveliness'
import {
  isTerminalRecentlyActive,
  TERMINAL_RECENT_OUTPUT_WINDOW_MS,
  terminalStatus,
  type TerminalStatus,
  type TerminalStatusTone,
} from './terminal-status'

const cueStyles: Record<TerminalCue['kind'], string> = {
  attention: 'bg-status-warning motion-safe:animate-pulse',
  failed: 'bg-status-error',
  bell: 'bg-status-warning',
  done: 'bg-status-success',
  working: 'bg-primary motion-safe:animate-pulse',
  'command-failed': 'border border-status-error',
  output: 'bg-muted-foreground motion-safe:animate-pulse',
}

/** Always takes the same space, so a tab does not move when its status changes. */
export function TerminalCueDot({ cue }: { cue: TerminalCue | undefined }) {
  const announced = cue && cue.kind !== 'output'
  return (
    <span
      data-terminal-cue={cue?.kind ?? 'quiet'}
      role={announced ? 'img' : undefined}
      aria-label={announced ? cue.label : undefined}
      aria-hidden={announced ? undefined : true}
      className={cn(
        'size-1.5 shrink-0 rounded-full',
        cue ? cueStyles[cue.kind] : 'bg-muted-foreground/30',
      )}
    />
  )
}

const progressStyles: Record<TerminalStatusTone, string> = {
  muted: 'bg-muted-foreground',
  working: 'bg-primary',
  warning: 'bg-status-warning',
  success: 'bg-status-success',
  error: 'bg-status-error',
}

/** Shows progress the program reported. Most programs report none, and then nothing renders. */
export function TerminalProgressBar({
  status,
  className,
}: {
  status: TerminalStatus
  className?: string
}) {
  const { progress, indeterminateProgress, tone } = status
  if (progress === undefined && !indeterminateProgress) return null
  return (
    <span
      role="progressbar"
      aria-label="Terminal progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress}
      className={cn('block h-0.5 overflow-hidden rounded-full bg-foreground/10', className)}
    >
      <span
        className={cn(
          'block h-full rounded-full',
          progressStyles[tone],
          progress === undefined && 'w-full motion-safe:animate-pulse',
        )}
        style={progress === undefined ? undefined : { width: `${progress}%` }}
      />
    </span>
  )
}

/** Status dot, title, progress and exit state for a tab or a split pane header. */
export function TerminalLabel({
  sessions,
  terminals,
  connected,
  visible,
  unheardBells,
  children,
}: {
  /** The panes behind this label. The first one owns the title, progress and exit state. */
  sessions: readonly [TerminalInfo, ...TerminalInfo[]]
  terminals: readonly TerminalInfo[]
  connected: boolean
  visible: boolean
  unheardBells: ReadonlySet<string>
  children: ReactNode
}) {
  const [session] = sessions
  const status = terminalStatus(session, connected, terminals)
  const lastOutputAt = sessions
    .map((item) => item.lastOutputAt)
    .filter((at) => at !== undefined)
    .sort()
    .at(-1)
  const recentOutput = useRecentOutput(lastOutputAt, visible && connected)
  const cue = mostUrgentCue(
    sessions.map((item) =>
      terminalCue(item, terminalStatus(item, connected, terminals), {
        connected,
        bell: unheardBells.has(item.id),
        recentOutput,
      }),
    ),
  )
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <TerminalCueDot cue={cue} />
      <span className="truncate">{children}</span>
      {status.progress !== undefined && (
        <span aria-hidden className="shrink-0 text-micro tabular-nums text-muted-foreground">
          {status.progress}%
        </span>
      )}
      {session.exited && (
        <span
          className={cn(
            'shrink-0 rounded px-1 text-micro',
            session.exitCode
              ? 'bg-status-error/15 text-status-error'
              : 'bg-foreground/10 text-muted-foreground',
          )}
        >
          {session.exitCode ? `Exited ${session.exitCode}` : 'Exited'}
        </span>
      )}
      <TerminalProgressBar status={status} className="absolute inset-x-1.5 bottom-0" />
    </span>
  )
}

/**
 * Whether output arrived in the last few seconds. The runtime reports output times by its own
 * clock, so a new report counts from when it arrives here. One timer runs, only while active.
 */
export function useRecentOutput(lastOutputAt: string | undefined, visible: boolean) {
  const [active, setActive] = useState(() => visible && isTerminalRecentlyActive(lastOutputAt))
  const reported = useRef(lastOutputAt)
  useEffect(() => {
    const isNew = reported.current !== lastOutputAt
    reported.current = lastOutputAt
    if (!visible || !lastOutputAt || !(isNew || isTerminalRecentlyActive(lastOutputAt))) {
      setActive(false)
      return
    }
    setActive(true)
    const timer = setTimeout(() => setActive(false), TERMINAL_RECENT_OUTPUT_WINDOW_MS)
    return () => clearTimeout(timer)
  }, [lastOutputAt, visible])
  return active
}

/** Terminals that rang the bell since the user last focused them. */
export function useUnheardBells(
  sessions: readonly TerminalInfo[],
  focusedId: string | undefined,
): ReadonlySet<string> {
  const [heard, setHeard] = useState<HeardBells>({})
  const next = hearBells(heard, sessions, focusedId)
  if (next !== heard) setHeard(next)
  return new Set(
    sessions.filter(({ id, bellAt }) => bellAt && next[id] !== bellAt).map(({ id }) => id),
  )
}
