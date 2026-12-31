import { evidenceLines, type useTaskEvidence } from '@dovo/studio-core/task-evidence'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useImperativeHandle, type Ref } from 'react'
import { Button, Dialog, DialogContent, DialogTitle } from '@dovo/studio-ui'
export type EvidenceAction = { label: string; open: () => void }
export function TaskEvidence({
  history,
  ref,
}: {
  history: ReturnType<typeof useTaskEvidence>
  ref?: Ref<EvidenceAction>
}) {
  const uiText = useInterfaceText()
  const { expanded, setExpanded, data, error, saving, unresolved } = history
  const label =
    uiText('Checks and actions') +
    (unresolved ? ' · ' + unresolved + ' ' + uiText('need review') : '')
  useImperativeHandle(ref, () => ({ label, open: () => setExpanded(true) }), [label, setExpanded])
  return (
    <Dialog open={expanded} onOpenChange={setExpanded}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[85dvh] max-w-2xl flex-col overflow-hidden text-sm"
      >
        <DialogTitle className="shrink-0">{label}</DialogTitle>
        <div className="shrink-0">
          <Button size="sm" variant="outline" onClick={history.reload}>
            {uiText('Refresh')}
          </Button>
        </div>
        <div className="min-h-0 min-w-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1 break-words">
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
      </DialogContent>
    </Dialog>
  )
}
