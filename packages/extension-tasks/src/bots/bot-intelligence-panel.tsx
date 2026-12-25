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

/** Neat, tabbed Smart Bot Intelligence card inside Bot Settings. */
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
      className="space-y-3 rounded-lg border border-border bg-muted/15 p-3 text-xs"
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
          className="h-6 px-2 text-micro"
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

      <div className="flex flex-wrap gap-1 border-b border-border/60 pb-2">
        {(
          [
            ['scorecard', 'Scorecard & Gate'],
            ['tiers', 'Scout / Closer'],
            ['autonomy', 'Autonomy Ladder'],
            ['world', 'World State'],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            type="button"
            size="sm"
            variant={tab === key ? 'default' : 'ghost'}
            className="h-6 px-2 text-micro"
            onClick={() => setTab(key)}
          >
            {label}
          </Button>
        ))}
      </div>

      {notice && <p className="text-micro text-muted-foreground">{notice}</p>}

      {sim && (
        <div className="flex items-center justify-between gap-2 rounded border border-border bg-background px-2.5 py-1.5 text-micro">
          <span>
            <strong>24h Dry Run:</strong> {sim.wouldWake} wake(s), {sim.quietPollsSkipped} quiet
            polls skipped ($0), ~{sim.estimatedSuggestions} suggestion(s), est. $
            {sim.estimatedCostUsd.toFixed(3)}
            {sim.usingScoutTier ? ' (Scout tier)' : ''}.
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-5 px-1.5 text-micro"
            onClick={() => setSim(null)}
          >
            {uiText('Close')}
          </Button>
        </div>
      )}

      {overview && tab === 'scorecard' && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded border border-border/60 bg-background p-2">
              <div className="text-micro text-muted-foreground">Quiet skips (0 tok)</div>
              <div className="text-sm font-semibold text-foreground">
                {overview.signalGate.quietSkips}
              </div>
            </div>
            <div className="rounded border border-border/60 bg-background p-2">
              <div className="text-micro text-muted-foreground">Acceptance rate</div>
              <div className="text-sm font-semibold text-foreground">
                {Math.round(overview.scorecard.acceptanceRate * 100)}%
              </div>
            </div>
            <div className="rounded border border-border/60 bg-background p-2">
              <div className="text-micro text-muted-foreground">Cost / accepted</div>
              <div className="text-sm font-semibold text-foreground">
                ${overview.scorecard.costPerAcceptedUsd.toFixed(3)}
              </div>
            </div>
            <div className="rounded border border-border/60 bg-background p-2">
              <div className="text-micro text-muted-foreground">Quiet Bot runs</div>
              <div className="text-sm font-semibold text-foreground">
                {overview.quietRollup.quietCount}
              </div>
            </div>
          </div>

          {overview.scorecard.autoThrottleRecommended && overview.scorecard.recommendation && (
            <div className="rounded border border-status-warning/40 bg-status-warning/10 px-2.5 py-1.5 text-micro text-status-warning">
              {overview.scorecard.recommendation}
            </div>
          )}

          {overview.quietRollup.quietCount > 0 && (
            <div className="flex items-center justify-between rounded border border-border/60 bg-background px-2.5 py-1.5">
              <span className="text-muted-foreground">
                {overview.quietRollup.quietCount} completed quiet run(s) with no changes.
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-micro"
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
            <span className="text-micro text-muted-foreground">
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
              <SelectTrigger aria-label="Scout model" className="h-7 w-full text-xs">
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
            <span className="text-micro text-muted-foreground">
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
              <SelectTrigger aria-label="Closer model" className="h-7 w-full text-xs">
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
        <div className="space-y-2">
          {overview.autonomy.promotionCandidates.map((cand) => (
            <div
              key={cand.actionKind}
              className="flex items-center justify-between gap-2 rounded border border-status-success/40 bg-status-success/10 px-2.5 py-1.5"
            >
              <span>
                <strong>Trust promotion ready:</strong> {cand.reason}
              </span>
              <Button
                type="button"
                size="sm"
                className="h-6 px-2 text-micro"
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
          <div className="space-y-1">
            {DEFAULT_ACTIONS.map((actionKind) => {
              const policy = overview.autonomy.policies.find((p) => p.actionKind === actionKind)
              const currentLevel: BotAutonomyLevel = policy?.level ?? 'suggest'
              return (
                <div
                  key={actionKind}
                  className="flex items-center justify-between gap-2 rounded border border-border/60 bg-background px-2.5 py-1"
                >
                  <span className="font-mono text-micro text-foreground">{actionKind}</span>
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
                      className="h-6 w-36 text-micro"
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
        </div>
      )}

      {overview && tab === 'world' && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            <input
              type="text"
              value={stateKey}
              onChange={(e) => setStateKey(e.target.value)}
              placeholder="Key (e.g. quiet_hours)"
              className="h-7 w-36 rounded border border-border bg-background px-2 text-xs"
            />
            <input
              type="text"
              value={stateVal}
              onChange={(e) => setStateVal(e.target.value)}
              placeholder="Value (injected on every wake)"
              className="h-7 flex-1 rounded border border-border bg-background px-2 text-xs"
            />
            <Button
              type="button"
              size="sm"
              className="h-7 px-2.5 text-xs"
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
            overview.worldState.map((entry) => (
              <div
                key={entry.key}
                className="flex items-center justify-between gap-2 rounded border border-border/60 bg-background px-2.5 py-1"
              >
                <span className="truncate">
                  <strong className="text-foreground">{entry.key}</strong>: {entry.value}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-5 px-1.5 text-micro"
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
            ))
          )}
        </div>
      )}
    </section>
  )
}
