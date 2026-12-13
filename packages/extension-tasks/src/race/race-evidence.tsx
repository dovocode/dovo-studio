import type { ModelRaceSummaryRow } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

export function raceLineChanges(row: ModelRaceSummaryRow) {
  return row.lineCountsKnown ? ' +' + row.insertions + '/−' + row.deletions : ''
}

export function RaceEvidence({ row }: { row: ModelRaceSummaryRow }) {
  const uiText = useInterfaceText()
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
    row.durationMs !== undefined && (row.durationMs / 1000).toFixed(1) + 's',
    row.estimatedCostUsd !== undefined && '~$' + row.estimatedCostUsd.toFixed(3),
  ].filter(Boolean)
  return (
    <span
      className="block text-[11px] tabular-nums text-muted-foreground"
      title={uiText('Last turn duration and estimated cost')}
    >
      {details.join(' · ')}
    </span>
  )
}
