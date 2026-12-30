import { useCallback, useEffect, useState } from 'react'
import { Schema } from 'effect'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  autonomyLabels,
  intelligenceOverviewSchema,
  intelligenceSummary,
  type IntelligenceOverview,
} from './intelligence-summary'

/** Autonomy, saved wakes and pending promotions, without opening Settings. */
export function BotIntelligenceSummary({
  botId,
  onSettings,
}: {
  botId: string
  onSettings?: () => void
}) {
  const uiText = useInterfaceText()
  const { request, connected, supported } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    supported: store.snapshot?.smartBotsSupported === true,
  }))
  const [overview, setOverview] = useState<IntelligenceOverview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const load = useCallback(
    () => request('/api/bot-intel/overview', { botId }, intelligenceOverviewSchema),
    [request, botId],
  )
  useEffect(() => {
    if (!connected || !supported) return
    let live = true
    void load()
      .then((next) => {
        if (live) setOverview(next)
      })
      // Bot Home stays usable without this summary. Settings shows the full error.
      .catch(() => {})
    return () => {
      live = false
    }
  }, [connected, supported, load])
  if (!supported || !overview) return null
  const summary = intelligenceSummary(overview)
  const promote = async (candidate: (typeof summary.promotions)[number]) => {
    setBusy(true)
    setError('')
    try {
      await request(
        '/api/bot-intel/autonomy/set',
        { botId, actionKind: candidate.actionKind, level: candidate.recommendedLevel },
        Schema.Unknown,
      )
      setOverview(await load())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    // The facts join the line of the parent. An open review takes its own full row.
    <section aria-label={uiText('Bot intelligence summary')} className="contents">
      <span className="text-muted-foreground">
        {uiText('Autonomy')}{' '}
        <span className="font-medium text-foreground">{uiText(autonomyLabels[summary.level])}</span>
      </span>
      <span className="text-muted-foreground tabular-nums">
        {uiText('Quiet skips')}{' '}
        <span className="font-medium text-foreground">{summary.quietSkips}</span>
      </span>
      {summary.savedTokens > 0 && (
        <span className="tabular-nums text-muted-foreground">
          {uiText('About {value0} tokens saved', {
            value0: summary.savedTokens.toLocaleString(),
          })}
        </span>
      )}
      <span className="ml-auto flex items-center gap-1">
        {summary.promotions.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-status-info"
            aria-expanded={reviewing}
            onClick={() => setReviewing(!reviewing)}
          >
            {uiText('Review promotions ({value0})', { value0: summary.promotions.length })}
          </Button>
        )}
        {onSettings && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={onSettings}
          >
            {uiText('Details')}
          </Button>
        )}
      </span>
      {reviewing && summary.promotions.length > 0 && (
        <ul className="basis-full divide-y divide-border-hairline border-t border-border-hairline">
          {summary.promotions.map((candidate) => (
            <li
              key={candidate.actionKind}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <p className="min-w-0 flex-1">{candidate.reason}</p>
              <Button
                size="sm"
                variant="outline"
                disabled={!connected || busy}
                onClick={() => void promote(candidate)}
              >
                {uiText('Allow {value0}', {
                  value0: uiText(autonomyLabels[candidate.recommendedLevel]),
                })}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="basis-full text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
