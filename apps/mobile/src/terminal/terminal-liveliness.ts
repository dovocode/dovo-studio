import { useEffect, useState } from 'react'
import {
  isTerminalRecentlyActive,
  terminalStatus,
  TERMINAL_RECENT_OUTPUT_WINDOW_MS,
  type TerminalInfo,
  type TerminalStatus,
} from '@dovo/protocol'

export function mobileTerminalStatus(
  terminal: TerminalInfo,
  terminals: readonly TerminalInfo[],
  connected: boolean,
  liveliness: boolean,
  now: number,
) {
  const session = liveliness
    ? terminal
    : {
        ...terminal,
        cwd: undefined,
        progress: undefined,
        bellAt: undefined,
        lastOutputAt: undefined,
        commandRunning: undefined,
        lastCommandExitCode: undefined,
      }
  const status = terminalStatus(session, connected, terminals)
  const recent = isTerminalRecentlyActive(status.lastOutputAt, now)
  const bell = isTerminalRecentlyActive(status.bellAt, now)
  const failed = status.tone === 'error' || status.lastCommandFailed
  const tone: TerminalStatus['tone'] = failed
    ? 'error'
    : status.childAttention || bell
      ? 'warning'
      : status.tone
  const label = status.lastCommandFailed
    ? `Failed (${status.lastCommandExitCode})`
    : status.childAttention && !failed
      ? 'Needs input'
      : status.label
  const progress = status.progress
  const withPercent =
    progress !== undefined && !label.includes('%') ? `${label} ${progress}%` : label
  const process =
    connected &&
    !terminal.exited &&
    !terminal.dormant &&
    terminal.foregroundProcess &&
    !terminal.foregroundProcess.idle
      ? terminal.foregroundProcess.name
      : undefined
  return { ...status, tone, recent, process, label: bell ? `Bell · ${withPercent}` : withPercent }
}

/** Expire transient cues even if the last output was the final snapshot update. */
export function useTerminalClock(terminals: readonly TerminalInfo[], live: boolean) {
  const [, tick] = useState(0)
  const now = Date.now()
  let expires = Infinity
  if (live) {
    for (const terminal of terminals) {
      for (const timestamp of [terminal.lastOutputAt, terminal.bellAt]) {
        if (timestamp && isTerminalRecentlyActive(timestamp, now))
          expires = Math.min(expires, Date.parse(timestamp) + TERMINAL_RECENT_OUTPUT_WINDOW_MS + 1)
      }
    }
  }
  useEffect(() => {
    if (!Number.isFinite(expires)) return
    const timeout = setTimeout(() => tick((value) => value + 1), Math.max(0, expires - Date.now()))
    return () => clearTimeout(timeout)
  }, [expires])
  return now
}

export function terminalSubtitle(
  terminal: TerminalInfo,
  status: ReturnType<typeof mobileTerminalStatus>,
  computer: string,
) {
  const cwd =
    status.cwd && status.cwd !== terminal.directory
      ? (status.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? status.cwd)
      : undefined
  return [status.label, cwd, status.process, computer].filter(Boolean).join(' · ')
}
