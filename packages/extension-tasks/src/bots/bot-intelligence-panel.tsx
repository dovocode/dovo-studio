import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import { Schema } from 'effect'
import type {
  BotAutonomyLevel,
  BotAutonomyPolicy,
  BotCalibrationScorecard,
  BotTierConfig,
  BotTrustPromotionCandidate,
  BotWorldStateEntry,
} from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'

type Tab = 'scorecard' | 'tiers' | 'autonomy' | 'world'

type OverviewResponse = {
  signalGate: { quietSkips: number; wakesAllowed: number; lastCheckedAt?: string }
  tierConfig: BotTierConfig
  autonomy: {
    policies: BotAutonomyPolicy[]
    promotionCandidates: BotTrustPromotionCandidate[]
  }
  scorecard: BotCalibrationScorecard
  worldState: BotWorldStateEntry[]
  quietRollup: {
    totalWorkers: number
    actionableCount: number
    quietCount: number
    archivedCount: number
  }
}

type SimulationResponse = {
  wouldWake: number
  quietPollsSkipped: number
  estimatedSuggestions: number
  estimatedCostUsd: number
  usingScoutTier: boolean
}

const DEFAULT_ACTIONS = ['fix_ci', 'open_pr_comment', 'triage_issue', 'update_deps'] as const

/** Signal gate, models, autonomy and saved state of one Bot, inside Bot Settings. */
export function BotIntelligencePanel({ botId }: { botId: string }) {
  const uiText = useInterfaceText()

  const { snapshot, connected, request } = useWorkspace()
  const [tab, setTab] = useState<Tab>('scorecard')
  const [overview, setOverview] = useState<OverviewResponse | null>(null)
  const [sim, setSim] = useState<SimulationResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [stateKey, setStateKey] = useState('')
  const [stateVal, setStateVal] = useState('')

  const supported = snapshot?.smartBotsSupported === true
  const agents = snapshot?.workspace.agents ?? []

  const load = async () => {
    if (!connected || !supported) return
    setBusy(true)
    try {
      const res = (await request(
        '/api/bot-intel/overview',
        { botId },
        Schema.Unknown,
      )) as OverviewResponse
      setOverview(res)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (connected && supported) void load()
  }, [botId, connected, supported])

  if (!supported) return null

  return (
    <section
      aria-label="Bot intelligence"
      className="space-y-2.5 border-t border-border-hairline pt-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-medium text-foreground">Bot intelligence &amp; guardrails</div>
          <p className="text-muted-foreground">
            Signal gate, Scout/Closer routing, autonomy ladder, working state, and 24h dry-run.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2.5 text-xs"
          disabled={!connected || busy}
          onClick={async () => {
            setBusy(true)
            setNotice('')
            try {
              const res = (await request(
                '/api/bot-intel/simulate-24h',
                { botId },
                Schema.Unknown,
              )) as SimulationResponse
              setSim(res)
            } finally {
              setBusy(false)
            }
          }}
        >
          Simulate last 24h
        </Button>
      </div>

      <div className="flex flex-wrap gap-0.5">
        {(
          [
            ['scorecard', 'Scorecard & Gate'],
            ['tiers', 'Scout / Closer'],
            ['autonomy', 'Autonomy Ladder'],
            ['world', 'World State'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            data-active={tab === key || undefined}
            className="studio-pane-tab inline-flex h-7.5 items-center px-2.5 text-xs text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-ring data-[active]:text-foreground"
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {notice && <p className="text-muted-foreground">{notice}</p>}

      {sim && (
        <div className="flex items-center justify-between gap-2 tabular-nums text-muted-foreground">
          <span>
            <strong className="font-medium text-foreground">24h Dry Run:</strong> {sim.wouldWake}{' '}
            wake(s), {sim.quietPollsSkipped} quiet polls skipped ($0), ~{sim.estimatedSuggestions}{' '}
            suggestion(s), est. ${sim.estimatedCostUsd.toFixed(3)}
            {sim.usingScoutTier ? ' (Scout tier)' : ''}.
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={() => setSim(null)}
          >
            {uiText('Close')}
          </Button>
        </div>
      )}

      {overview && tab === 'scorecard' && (
        <div className="space-y-2">
          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            {[
              ['Quiet skips (0 tok)', overview.signalGate.quietSkips],
              ['Acceptance rate', `${Math.round(overview.scorecard.acceptanceRate * 100)}%`],
              ['Cost / accepted', `$${overview.scorecard.costPerAcceptedUsd.toFixed(3)}`],
              ['Quiet Bot runs', overview.quietRollup.quietCount],
            ].map(([label, value]) => (
              <div key={label} className="flex gap-1">
                <dt>{label}</dt>
                <dd className="font-medium tabular-nums text-foreground">{value}</dd>
              </div>
            ))}
          </dl>

          {overview.scorecard.autoThrottleRecommended && overview.scorecard.recommendation && (
            <p className="text-status-warning">{overview.scorecard.recommendation}</p>
          )}

          {overview.quietRollup.quietCount > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">
                {overview.quietRollup.quietCount} completed quiet run(s) with no changes.
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                disabled={!connected || busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    await request(
                      '/api/bot-intel/thread/rollup-quiet',
                      { botId, archiveQuiet: true },
                      Schema.Unknown,
                    )
                    setNotice('Archived quiet Bot runs.')
                    await load()
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                Archive quiet runs
              </Button>
            </div>
          )}
        </div>
      )}

      {overview && tab === 'tiers' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-muted-foreground">
              Scout model (fast/cheap polling &amp; Look Around)
            </span>
            <Select
              value={overview.tierConfig.scoutAgentId || '__default__'}
              disabled={!connected || busy}
              onValueChange={async (value) => {
                setBusy(true)
                try {
                  await request(
                    '/api/bot-intel/tier/set',
                    { botId, scoutAgentId: value === '__default__' ? '' : value },
                    Schema.Unknown,
                  )
                  await load()
                } finally {
                  setBusy(false)
                }
              }}
            >
              <SelectTrigger aria-label="Scout model" className="h-7.5 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__default__">Use Bot default model</SelectItem>
                {agents.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name} ({a.provider})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground">
              Closer model (frontier escalation for fixes/reviews)
            </span>
            <Select
              value={overview.tierConfig.closerAgentId || '__default__'}
              disabled={!connected || busy}
              onValueChange={async (value) => {
                setBusy(true)
                try {
                  await request(
                    '/api/bot-intel/tier/set',
                    { botId, closerAgentId: value === '__default__' ? '' : value },
                    Schema.Unknown,
                  )
                  await load()
                } finally {
                  setBusy(false)
                }
              }}
            >
              <SelectTrigger aria-label="Closer model" className="h-7.5 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__default__">Use Bot default model</SelectItem>
                {agents.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name} ({a.provider})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        </div>
      )}

      {overview && tab === 'autonomy' && (
        <div className="divide-y divide-border-hairline">
          {overview.autonomy.promotionCandidates.map((cand) => (
            <div key={cand.actionKind} className="flex items-center justify-between gap-2 py-2">
              <span>
                <strong className="font-medium text-status-success">Trust promotion ready:</strong>{' '}
                {cand.reason}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                disabled={!connected || busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    await request(
                      '/api/bot-intel/autonomy/set',
                      { botId, actionKind: cand.actionKind, level: cand.recommendedLevel },
                      Schema.Unknown,
                    )
                    await load()
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                Promote to {cand.recommendedLevel}
              </Button>
            </div>
          ))}
          {DEFAULT_ACTIONS.map((actionKind) => {
            const policy = overview.autonomy.policies.find((p) => p.actionKind === actionKind)
            const currentLevel: BotAutonomyLevel = policy?.level ?? 'suggest'
            return (
              <div key={actionKind} className="flex items-center justify-between gap-2 py-1">
                <span className="font-mono text-foreground">{actionKind}</span>
                <Select
                  value={currentLevel}
                  disabled={!connected || busy}
                  onValueChange={async (value) => {
                    setBusy(true)
                    try {
                      await request(
                        '/api/bot-intel/autonomy/set',
                        { botId, actionKind, level: value },
                        Schema.Unknown,
                      )
                      await load()
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  <SelectTrigger
                    aria-label={`Autonomy level for ${actionKind}`}
                    className="h-7.5 w-36 text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="shadow">L0 Shadow</SelectItem>
                    <SelectItem value="suggest">L1 Suggest</SelectItem>
                    <SelectItem value="draft">L2 Draft / Stage</SelectItem>
                    <SelectItem value="auto-act">L3 Auto-Act</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )
          })}
        </div>
      )}

      {overview && tab === 'world' && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            <Input
              value={stateKey}
              onChange={(e) => setStateKey(e.target.value)}
              aria-label="Key (e.g. quiet_hours)"
              placeholder="Key (e.g. quiet_hours)"
              className="h-7.5 w-40 text-xs"
            />
            <Input
              value={stateVal}
              onChange={(e) => setStateVal(e.target.value)}
              aria-label="Value (injected on every wake)"
              placeholder="Value (injected on every wake)"
              className="h-7.5 min-w-40 flex-1 text-xs"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7.5 px-2.5 text-xs"
              disabled={!connected || busy || !stateKey.trim() || !stateVal.trim()}
              onClick={async () => {
                setBusy(true)
                try {
                  await request(
                    '/api/bot-intel/world-state/upsert',
                    {
                      botId,
                      key: stateKey.trim(),
                      value: stateVal.trim(),
                      category: 'world-state',
                    },
                    Schema.Unknown,
                  )
                  setStateKey('')
                  setStateVal('')
                  await load()
                } finally {
                  setBusy(false)
                }
              }}
            >
              {uiText('Save')}
            </Button>
          </div>
          {overview.worldState.length === 0 ? (
            <p className="text-muted-foreground">No working world-state entries yet.</p>
          ) : (
            <div className="divide-y divide-border-hairline">
              {overview.worldState.map((entry) => (
                <div key={entry.key} className="flex items-center justify-between gap-2 py-1">
                  <span className="truncate">
                    <strong className="font-medium text-foreground">{entry.key}</strong>:{' '}
                    {entry.value}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                    disabled={!connected || busy}
                    onClick={async () => {
                      setBusy(true)
                      try {
                        await request(
                          '/api/bot-intel/world-state/delete',
                          { botId, key: entry.key },
                          Schema.Unknown,
                        )
                        await load()
                      } finally {
                        setBusy(false)
                      }
                    }}
                  >
                    {uiText('Remove')}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
