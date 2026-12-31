import type { TerminalInfo } from '@dovo/protocol'
import type { TerminalStatus } from './terminal-status'

/** What a terminal can ask the user to notice, most urgent first. */
const CUE_URGENCY = [
  'attention',
  'failed',
  'bell',
  'done',
  'working',
  'command-failed',
  'output',
] as const
const BELL_LABEL = 'Rang the bell'
export type TerminalCue = { kind: (typeof CUE_URGENCY)[number]; label: string }

/** The one cue to show for a terminal. Offline and exited terminals report nothing live. */
export function terminalCue(
  session: TerminalInfo,
  status: TerminalStatus,
  live: { connected: boolean; bell: boolean; recentOutput: boolean },
): TerminalCue | undefined {
  if (!live.connected || session.exited) return undefined
  if (status.childAttention) return { kind: 'attention', label: status.childAttention }
  if (status.tone === 'warning') return { kind: 'attention', label: status.label }
  if (status.tone === 'error') return { kind: 'failed', label: status.label }
  if (live.bell) return { kind: 'bell', label: BELL_LABEL }
  if (status.tone === 'success') return { kind: 'done', label: status.label }
  if (status.tone === 'working') return { kind: 'working', label: status.label }
  const failure = failedCommandLabel(status)
  if (failure) return { kind: 'command-failed', label: failure }
  return live.recentOutput ? { kind: 'output', label: 'New output' } : undefined
}

export function mostUrgentCue(cues: readonly (TerminalCue | undefined)[]) {
  for (const kind of CUE_URGENCY) {
    const cue = cues.find((candidate) => candidate?.kind === kind)
    if (cue) return cue
  }
  return undefined
}

export function failedCommandLabel(status: TerminalStatus) {
  return status.lastCommandFailed ? `Last command exited ${status.lastCommandExitCode}` : undefined
}

// The home folder of another computer is not known here, so this reads the usual locations.
const HOME_FOLDER =
  /^(?:\/home\/[^/]+|\/Users\/[^/]+|\/root|[A-Za-z]:[\\/]Users[\\/][^\\/]+)(?=[\\/]|$)/

/** `/home/me/code/studio/packages/ui` reads as `~/…/packages/ui`. */
export function shortDirectory(directory: string) {
  const path = directory.replace(HOME_FOLDER, '~')
  const separator = path.includes('/') ? '/' : '\\'
  const [root, ...folders] = path.split(separator).filter((part, index) => part || index === 0)
  if (!folders.length) return root || separator
  const shown = folders.length > 3 ? ['…', ...folders.slice(-2)] : folders
  return [root, ...shown].join(separator)
}

/** What runs in the terminal and where, for the space next to its title. */
export function terminalSubtitle(session: TerminalInfo, status: TerminalStatus) {
  return [status.detail, session.cwd && shortDirectory(session.cwd)].filter(Boolean).join(' · ')
}

export function terminalTooltip(location: string, status: TerminalStatus, bell: boolean) {
  return [
    location,
    [status.label, status.detail].filter(Boolean).join(' · '),
    bell && BELL_LABEL,
    failedCommandLabel(status),
    status.cwd,
  ]
    .filter(Boolean)
    .join('\n')
}

/** The bell each terminal had rung when the user last saw it. */
export type HeardBells = Readonly<Record<string, string | undefined>>

/**
 * Marks the focused terminal's bell as heard. A terminal seen for the first time starts out
 * heard, so opening a pane does not replay old bells. Returns `heard` itself if nothing changed.
 */
export function hearBells(
  heard: HeardBells,
  sessions: readonly TerminalInfo[],
  focusedId: string | undefined,
): HeardBells {
  const changed = sessions.filter(
    ({ id, bellAt }) => !(id in heard) || (id === focusedId && heard[id] !== bellAt),
  )
  if (!changed.length) return heard
  return { ...heard, ...Object.fromEntries(changed.map(({ id, bellAt }) => [id, bellAt])) }
}
