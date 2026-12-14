import { useRaceComparison } from '@dovo/studio-core/race-comparison'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { useSelectedWorkspace } from '../workspace-selector'

export function CheckpointComparison({ raceId }: { raceId: string | undefined }) {
  const { snapshot, connection } = useSelectedWorkspace((s) => ({
    snapshot: s.snapshot,
    connection: s.connected ? s.connection : null,
  }))
  const comparison = useRaceComparison(connection, snapshot, raceId)
  const uiText = useInterfaceText()
  if (!comparison.available) return null
  return (
    <div className="w-full text-xs">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-expanded={comparison.expanded}
        onClick={comparison.toggle}
      >
        {comparison.title}
      </Button>
      {comparison.expanded && (
        <div className="mt-2 space-y-2 rounded-md border p-2">
          <p className="text-muted-foreground">{comparison.description}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={comparison.busy}
              onClick={() => void comparison.run()}
            >
              {comparison.action}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={comparison.busy}
              onClick={() => void comparison.refresh()}
            >
              {uiText('Refresh')}
            </Button>
            {comparison.checkedAt && (
              <time dateTime={comparison.checkedAt}>
                {new Date(comparison.checkedAt).toLocaleString()}
              </time>
            )}
          </div>
          {comparison.error && (
            <p role="alert" className="text-destructive">
              {comparison.error}
            </p>
          )}
          <div aria-live="polite">
            {comparison.recommendation && <p>{comparison.recommendation}</p>}
            {comparison.rows.map((row) => (
              <div key={row.id} className="flex flex-wrap gap-x-3 py-0.5 tabular-nums">
                <span className="min-w-0 flex-1 truncate font-medium" title={row.label}>
                  {row.label}
                </span>
                <code title={row.revision}>{row.revision.slice(0, 8)}</code>
                <span>{row.result}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
