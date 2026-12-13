import { evidenceLines, type useTaskEvidence } from '@dovo/studio-core/task-evidence'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
export function TaskEvidence({ history }: { history: ReturnType<typeof useTaskEvidence> }) {
  const uiText = useInterfaceText()
  const { expanded, data, error, saving } = history
  const unresolved =
    data?.unresolved ??
    data?.receipts.filter(
      (r) => r.status === 'outcome_unknown' && !data.reviewed.includes(r.actionId),
    ).length
  return (
    <section className="text-xs text-muted-foreground">
      <Button
        size="sm"
        variant="ghost"
        aria-expanded={expanded}
        onClick={() => history.setExpanded(!expanded)}
      >
        {uiText('Checks and actions')}
        {unresolved ? ' · ' + unresolved + ' ' + uiText('need review') : ''}
      </Button>
      {expanded && (
        <div className="max-h-72 overflow-auto rounded-md border p-3">
          <Button size="sm" variant="outline" onClick={history.reload}>
            {uiText('Refresh')}
          </Button>
          {error && <p role="alert">{uiText(error)}</p>}
          {!data && !error && <p role="status">{uiText('Loading…')}</p>}
          {data && (
            <>
              {!data.priorFailures.length &&
                !data.receipts.length &&
                !data.events.length &&
                !data.checks.length &&
                !data.connectors.length && <p>{uiText('No checks or actions recorded.')}</p>}
              {data.receipts.map((r) => {
                const reviewed = data.reviewed.includes(r.actionId)
                return (
                  <div key={r.actionId} className="border-b py-2">
                    <p>
                      {r.server} · {r.tool} · {r.updatedAt} ·{' '}
                      {r.status === 'outcome_unknown' ? uiText('Outcome unknown') : r.status}
                    </p>
                    {r.status === 'outcome_unknown' && (
                      <>
                        <p>{uiText('Check the external service before trying again.')}</p>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={saving}
                          onClick={() => void history.review(r.actionId, !reviewed)}
                        >
                          {reviewed ? uiText('Undo review') : uiText('Mark reviewed')}
                        </Button>
                      </>
                    )}
                  </div>
                )
              })}
              {evidenceLines(data).map((text, index) => (
                <p key={index} className="break-words border-b py-1">
                  {text}
                </p>
              ))}
              {data.hasMore && (
                <Button size="sm" variant="outline" onClick={history.loadMore}>
                  {uiText('Load more')}
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
