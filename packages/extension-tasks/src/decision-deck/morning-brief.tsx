import { useEffect, useEffectEvent, useState } from 'react'
import { formatSpendUsd, type MorningExecutiveBrief } from '@dovo/protocol'
import { readMorningBrief } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  SegmentedControl,
} from '@dovo/studio-ui'
import { UnifiedBlockView, unifiedBlock } from '@dovo/studio-ui/unified-block'
import type { TaskSource } from '../list/task-collection'
import { deckRuntimeId, type useFleetClients } from './use-decision-decks'

const periods = ['12', '24', '168'] as const
type Period = (typeof periods)[number]
type BriefState = { brief?: MorningExecutiveBrief; message?: string; failed?: boolean }

export function MorningBriefDrawer({
  sources,
  clients,
  onClose,
}: {
  sources: readonly TaskSource[]
  clients: ReturnType<typeof useFleetClients>
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const [period, setPeriod] = useState<Period>('12')
  return (
    <Drawer open onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className="overflow-y-auto">
        <DrawerHeader>
          <DrawerTitle>{uiText('Morning brief')}</DrawerTitle>
          <DrawerDescription>
            {uiText('Results and open decisions, per computer.')}
          </DrawerDescription>
        </DrawerHeader>
        <SegmentedControl
          size="sm"
          label={uiText('Period')}
          value={period}
          onValueChange={setPeriod}
          options={[
            { value: '12', label: uiText('12 hours') },
            { value: '24', label: uiText('24 hours') },
            { value: '168', label: uiText('7 days') },
          ]}
        />
        {sources.map((source) => (
          <ComputerBrief
            key={`${deckRuntimeId(source)}:${period}`}
            source={source}
            client={clients.get(deckRuntimeId(source))}
            periodHours={Number(period)}
          />
        ))}
      </DrawerContent>
    </Drawer>
  )
}

function ComputerBrief({
  source,
  client,
  periodHours,
}: {
  source: TaskSource
  client: Parameters<typeof readMorningBrief>[0] | undefined
  periodHours: number
}) {
  const uiText = useInterfaceText()
  const [state, setState] = useState<BriefState>({})
  const read = useEffectEvent(async (): Promise<BriefState> => {
    if (!client) return {}
    try {
      const result = await readMorningBrief(client, periodHours)
      return result.status === 'ready' ? { brief: result.data.brief } : { message: result.message }
    } catch (cause) {
      return { failed: true, message: cause instanceof Error ? cause.message : String(cause) }
    }
  })
  useEffect(() => {
    if (!source.online) return
    let current = true
    void read().then((next) => {
      // Keep the last brief when a later read fails.
      if (current) setState((previous) => ({ ...previous, ...next }))
    })
    return () => {
      current = false
    }
  }, [source.online])
  return (
    <section aria-label={source.name} className="grid gap-2">
      <h3 className="text-sm font-semibold">{source.name}</h3>
      {state.brief ? (
        <MorningBriefContent brief={state.brief} />
      ) : (
        !state.message && (
          <p role="status" className="text-xs text-muted-foreground">
            {uiText(source.online ? 'Loading…' : 'This computer is offline.')}
          </p>
        )
      )}
      {state.message && (
        <p
          role={state.failed ? 'alert' : 'status'}
          className={state.failed ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
        >
          {state.message}
        </p>
      )}
    </section>
  )
}

export function MorningBriefContent({ brief }: { brief: MorningExecutiveBrief }) {
  const uiText = useInterfaceText()
  const metrics = unifiedBlock(
    'MetricGrid',
    [
      { label: uiText('Merged pull requests'), value: brief.shippedPrs },
      { label: uiText('Verified revisions'), value: brief.verifiedTurns },
      {
        label: uiText('Waiting for you'),
        value: brief.blockedCount,
        tone: brief.blockedCount ? 'warning' : 'neutral',
      },
      { label: uiText('Estimated spend'), value: formatSpendUsd(brief.totalSpendUsd) },
      ...(brief.savedByLocalLlmUsd > 0
        ? [
            {
              label: uiText('Saved by local models'),
              value: formatSpendUsd(brief.savedByLocalLlmUsd),
            },
          ]
        : []),
      ...(brief.loopBreakerPauses > 0
        ? [{ label: uiText('Paused loops'), value: brief.loopBreakerPauses }]
        : []),
    ],
    { title: uiText('Last {value0} hours', { value0: brief.periodHours }) },
  )
  return (
    <div className="grid gap-2">
      <UnifiedBlockView spec={metrics} className="[&_.grid]:grid-cols-2" />
      {brief.highlights.length > 0 && (
        <UnifiedBlockView
          spec={unifiedBlock(
            'Checklist',
            brief.highlights.map((label) => ({ label, status: 'pending' as const })),
            { title: uiText('Open decisions') },
          )}
        />
      )}
    </div>
  )
}
