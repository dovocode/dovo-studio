import { useCallback, useSyncExternalStore } from 'react'
import { formatTurnDuration, type ModelRaceSummaryRow } from '@dovo/protocol'
import { subscribeClock } from '@dovo/studio-core/clock'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

export function raceLineChanges(row: ModelRaceSummaryRow) {
  return row.lineCountsKnown ? ' +' + row.insertions + '/−' + row.deletions : ''
}

const idle = () => () => {}

/** Counts up while a contender runs. A finished contender shows its last turn's duration. */
export function useRaceElapsed(row: ModelRaceSummaryRow, runningSince?: string) {
  const started = Date.parse(runningSince ?? '')
  const running = row.status === 'running' && Number.isFinite(started)
  const subscribe = useCallback((listener: () => void) => subscribeClock(1000, listener), [])
  const read = () =>
    running
      ? formatTurnDuration(Date.now() - started)
      : row.durationMs === undefined
        ? undefined
        : formatTurnDuration(row.durationMs)
  return useSyncExternalStore(running ? subscribe : idle, read, read)
}

export function RaceDiffStat({ row }: { row: ModelRaceSummaryRow }) {
  const uiText = useInterfaceText()
  if (!row.lineCountsKnown)
    return (
      <span className="shrink-0 tabular-nums text-muted-foreground">
        {uiText('{value0} files', { value0: row.filesChanged })}
      </span>
    )
  return (
    <span
      className="inline-flex shrink-0 gap-1 tabular-nums"
      aria-label={uiText('{value0} files, {value1} lines added, {value2} lines removed', {
        value0: row.filesChanged,
        value1: row.insertions,
        value2: row.deletions,
      })}
    >
      <span className="text-status-success">+{row.insertions}</span>
      <span className="text-status-error">−{row.deletions}</span>
    </span>
  )
}

export function RaceEvidence({
  row,
  runningSince,
}: {
  row: ModelRaceSummaryRow
  runningSince?: string
}) {
  const uiText = useInterfaceText()
  const elapsed = useRaceElapsed(row, runningSince)
  const verdict =
    row.verification === 'passed'
      ? uiText('Checks passed')
      : row.verification === 'failed'
        ? uiText('Checks failed')
        : row.verification === 'stale'
          ? uiText('Stale proof')
          : uiText('Unverified')
  const details = [
    verdict,
    row.revision?.slice(0, 7),
    elapsed,
    row.estimatedCostUsd !== undefined && '~$' + row.estimatedCostUsd.toFixed(3),
  ].filter(Boolean)
  return (
    <span
      className="block text-micro tabular-nums text-muted-foreground"
      title={uiText('Last turn duration and estimated cost')}
    >
      {details.join(' · ')}
    </span>
  )
}
